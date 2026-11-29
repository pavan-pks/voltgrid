"""Kafka background consumer subscribing to enriched telemetry and alerts."""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Tuple

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_PROJECT_ROOT / ".env", override=False)

from confluent_kafka import Consumer, KafkaError, KafkaException

from backend.mapmatch import mapmatch_record
from backend.ws_manager import ws_manager
from condense_pipeline.alert_rules import evaluate_alerts
from voltgrid_common import (
    KAFKA_ALERTS_TOPIC,
    KAFKA_BOOTSTRAP,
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

# Set while the live Kafka stream is delivering fleet telemetry. The built-in
# demo feed steps aside while this is set — two feeds writing the same asset
# ids make vans jump between positions — and resumes automatically if the
# consumer thread stops.
kafka_live = threading.Event()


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
        "Starting Kafka consumer thread on bootstrap=%s topics=[%s, %s] group=%s",
        KAFKA_BOOTSTRAP,
        KAFKA_ENRICHED_TOPIC,
        KAFKA_ALERTS_TOPIC,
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
        consumer.subscribe([KAFKA_ENRICHED_TOPIC, KAFKA_ALERTS_TOPIC])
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
            record = mapmatch_record(record)  # snap raw fixes onto streets
            asset_id = str(record.get("asset_id", "UNKNOWN")).strip()

            if topic == KAFKA_ENRICHED_TOPIC:
                kafka_live.set()
                with state_lock:
                    fleet_state[asset_id] = record
                reconcile_active_alerts(asset_id, record)
                ws_manager.broadcast_sync({
                    "type": "telemetry",
                    "asset_id": asset_id,
                    "data": record,
                })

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
