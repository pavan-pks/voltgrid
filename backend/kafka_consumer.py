"""Kafka background consumer subscribing to enriched telemetry and alerts."""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any, Callable, Deque, Dict, List, Optional, Tuple

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_PROJECT_ROOT / ".env", override=False)

from confluent_kafka import Consumer, KafkaError, KafkaException

from backend.ws_manager import ws_manager
from condense_pipeline.alert_rules import evaluate_alerts
from voltgrid_common import (
    KAFKA_ALERTS_TOPIC,
    KAFKA_BOOTSTRAP,
    KAFKA_COMMANDS_TOPIC,
    KAFKA_ENRICHED_TOPIC,
    get_sasl_config,
)

logger = logging.getLogger("voltgrid.backend.consumer")

GROUP_ID = os.getenv("KAFKA_BACKEND_GROUP_ID", "loner_backend_consumer_v1")

# In-memory operational store (guarded by state_lock: the consumer thread writes
# while request handlers and WebSocket snapshots read).
state_lock = threading.RLock()
fleet_state: Dict[str, Dict[str, Any]] = {}
active_alerts: Dict[str, Dict[str, Any]] = {}
alerts_history: Deque[Dict[str, Any]] = deque(maxlen=200)

_consumer_thread: Optional[threading.Thread] = None
_stop_event = threading.Event()

# Set while the Condense stream is live (any consumed message). Observability
# only: movement and planning run in the local fleet simulator (hybrid demo
# architecture) — Condense contributes alerts and dispatch commands.
kafka_live = threading.Event()

# Decision sink: the local fleet simulator registers a handler here so Condense
# dispatch commands (reroute / charge / reset) execute live on the fleet.
_decision_sink: Optional[Callable[[Dict[str, Any]], bool]] = None


def set_decision_sink(fn: Optional[Callable[[Dict[str, Any]], bool]]) -> None:
    """Register the handler that executes Condense dispatch commands."""
    global _decision_sink
    _decision_sink = fn


def normalize_command(record: Dict[str, Any], *, allow_loose: bool = False) -> Optional[Dict[str, Any]]:
    """Tolerant parser for Condense dispatch commands.

    Strict mode accepts only records carrying ``command_type`` (the VoltGrid
    producer schema). On the commands topic ``allow_loose=True`` also accepts
    ``action``/``type`` and ``vehicle_id``/``hub_id`` style variants. Returns
    None for anything that is not a recognizable reroute / charge / reset
    instruction.
    """
    if "command_type" in record:
        ctype = str(record.get("command_type") or "")
    elif allow_loose:
        ctype = str(record.get("action") or record.get("type") or "")
    else:
        return None
    ctype = ctype.upper()
    if not any(k in ctype for k in ("REROUTE", "CHARGE", "RESET")):
        return None
    asset = record.get("asset_id") or record.get("vehicle_id") or record.get("van_id")
    target = record.get("target_hub_id") or record.get("hub_id") or record.get("target_hub")
    if target is None and isinstance(record.get("target"), dict):
        target = record["target"].get("hub_id")
    if asset is None and "RESET" not in ctype:
        return None
    return {
        "command_type": ctype,
        "asset_id": str(asset) if asset is not None else "",
        "target_hub_id": str(target) if target is not None else "",
        "reason": str(record.get("reason") or record.get("message") or "Condense decision"),
    }


def get_fleet_snapshot() -> List[Dict[str, Any]]:
    """Return a consistent copy of the latest telemetry records."""
    with state_lock:
        return list(fleet_state.values())


def get_alerts_snapshot() -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Return consistent copies of (active alerts, alerts history)."""
    with state_lock:
        return list(active_alerts.values()), list(alerts_history)


def clear_active_alerts(
    asset_id: Optional[str] = None,
    alert_type: Optional[str] = None,
    broadcast: bool = True,
) -> List[str]:
    """Remove matching alerts from the active store (and optionally notify clients).

    A None asset_id clears for all assets; a None alert_type clears all types.
    Returns the list of cleared alert keys.
    """
    cleared: List[str] = []
    with state_lock:
        for key in list(active_alerts.keys()):
            key_asset, key_type = key.split(":", 1)
            if asset_id is not None and key_asset != asset_id:
                continue
            if alert_type is not None and key_type != alert_type:
                continue
            del active_alerts[key]
            cleared.append(key)
            if broadcast:
                ws_manager.broadcast_sync({
                    "type": "alert_clear",
                    "asset_id": key_asset,
                    "alert_type": key_type,
                })
    if cleared:
        logger.info("Cleared active alert(s): %s", ", ".join(cleared))
    return cleared


def reconcile_active_alerts(asset_id: str, enriched_record: Dict[str, Any]) -> None:
    """Drop active alerts whose condition no longer holds in the latest telemetry.

    Reuses the exact Condense alert thresholds so recovery semantics match
    emission semantics.
    """
    firing_types = {a["alert_type"] for a in evaluate_alerts(enriched_record)}
    with state_lock:
        for key in list(active_alerts.keys()):
            key_asset, key_type = key.split(":", 1)
            if key_asset == asset_id and key_type not in firing_types:
                del active_alerts[key]
                ws_manager.broadcast_sync({
                    "type": "alert_clear",
                    "asset_id": key_asset,
                    "alert_type": key_type,
                })
                logger.info("Alert recovered and cleared: %s", key)


def _consume_loop() -> None:
    logger.info(
        "Starting Kafka consumer thread on bootstrap=%s topics=[%s, %s, %s] group=%s",
        KAFKA_BOOTSTRAP,
        KAFKA_ENRICHED_TOPIC,
        KAFKA_ALERTS_TOPIC,
        KAFKA_COMMANDS_TOPIC,
        GROUP_ID,
    )

    conf = {
        **get_sasl_config(),
        "group.id": GROUP_ID,
        "auto.offset.reset": "latest",
        "enable.auto.commit": True,
        "socket.timeout.ms": 10000,
        "session.timeout.ms": 30000,
    }

    try:
        consumer = Consumer(conf)
        consumer.subscribe([KAFKA_ENRICHED_TOPIC, KAFKA_ALERTS_TOPIC, KAFKA_COMMANDS_TOPIC])
    except Exception as exc:
        logger.error("Failed to start Kafka consumer (check KAFKA_* credentials): %s", exc)
        return

    while not _stop_event.is_set():
        try:
            msg = consumer.poll(timeout=1.0)
            if msg is None:
                continue

            err = msg.error()
            if err:
                if err.code() == KafkaError._PARTITION_EOF:
                    continue
                logger.error("Kafka consumer error: %s", err)
                continue

            topic = msg.topic()
            raw_val = msg.value()
            if not raw_val:
                continue

            record = json.loads(raw_val.decode("utf-8"))

            # Dispatch commands from Condense execute live on the local fleet
            # (recognizable on any topic; loose variants only on the commands
            # topic itself).
            command = normalize_command(record, allow_loose=(topic == KAFKA_COMMANDS_TOPIC))
            if command is not None:
                kafka_live.set()
                sink = _decision_sink
                if sink is not None:
                    ok = sink(command)
                    logger.info(
                        "Condense command %s for %s -> %s",
                        command["command_type"],
                        command["asset_id"] or "-",
                        "executed" if ok else "not applied",
                    )
                else:
                    logger.info("Condense command received but no decision sink is registered.")
                continue

            asset_id = str(record.get("asset_id", "UNKNOWN")).strip()

            if topic == KAFKA_ENRICHED_TOPIC:
                # Hybrid architecture: movement, planning and chained missions
                # run in the local fleet simulator — the enriched stream is
                # Condense health signal (commands handled above), not positions.
                kafka_live.set()

            elif topic == KAFKA_ALERTS_TOPIC:
                alert_key = f"{asset_id}:{record.get('alert_type', 'GENERAL')}"
                with state_lock:
                    active_alerts[alert_key] = record
                    alerts_history.appendleft(record)
                ws_manager.broadcast_sync({
                    "type": "alert",
                    "asset_id": asset_id,
                    "data": record,
                })

        except KafkaException as k_err:
            logger.error("Kafka exception in poll loop: %s", k_err)
            time.sleep(1.0)
        except Exception as exc:
            logger.exception("Unexpected error in consumer loop: %s", exc)
            time.sleep(0.5)

    kafka_live.clear()
    try:
        consumer.close()
        logger.info("Kafka consumer closed gracefully.")
    except Exception as exc:
        logger.error("Error closing Kafka consumer: %s", exc)


def ENRICHED_TOPIC() -> str:
    """Module-level topic accessor kept as a function for test monkeypatching."""
    return KAFKA_ENRICHED_TOPIC


def start_consumer_thread() -> None:
    """Start background Kafka consumer thread."""
    global _consumer_thread
    if _consumer_thread is not None and _consumer_thread.is_alive():
        return
    _stop_event.clear()
    _consumer_thread = threading.Thread(target=_consume_loop, daemon=True, name="VoltGridKafkaConsumer")
    _consumer_thread.start()


def stop_consumer_thread() -> None:
    """Signal consumer thread to stop and wait for termination."""
    global _consumer_thread
    _stop_event.set()
    if _consumer_thread is not None and _consumer_thread.is_alive():
        _consumer_thread.join(timeout=3.0)
        _consumer_thread = None
