"""Kafka producer for VoltGrid dispatcher commands (loner_ev_commands)."""

from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_PROJECT_ROOT / ".env", override=False)

from confluent_kafka import Producer

from voltgrid_common import KAFKA_COMMANDS_TOPIC, get_sasl_config, require_loner_prefix

logger = logging.getLogger("voltgrid.backend.producer")

_producer: Optional[Producer] = None


def get_command_producer() -> Producer:
    """Return singleton Kafka producer for dispatch commands."""
    global _producer
    if _producer is None:
        require_loner_prefix(KAFKA_COMMANDS_TOPIC, kind="KAFKA_COMMANDS_TOPIC")
        cfg = {
            **get_sasl_config("loner_backend_dispatcher"),
            "acks": "all",
            "linger.ms": 5,
        }
        _producer = Producer(cfg)
        logger.info("Kafka command producer initialized on topic '%s'", KAFKA_COMMANDS_TOPIC)
    return _producer


def _delivery_cb(err: Any, msg: Any) -> None:
    if err is not None:
        logger.error("Command delivery failed for %s: %s", msg.topic() if msg else "unknown", err)
    else:
        logger.info("Command delivered to %s [offset %s]", msg.topic(), msg.offset())


def publish_command(command_payload: Dict[str, Any]) -> bool:
    """Publish a command event to loner_ev_commands. Returns True only when the
    message was accepted by the client library and flushed to the broker."""
    try:
        p = get_command_producer()
        val_bytes = json.dumps(command_payload, separators=(",", ":")).encode("utf-8")
        key_bytes = str(command_payload.get("asset_id", "DISPATCH")).encode("utf-8")
        p.produce(
            topic=KAFKA_COMMANDS_TOPIC,
            key=key_bytes,
            value=val_bytes,
            on_delivery=_delivery_cb,
        )
        p.poll(0)
        remaining = p.flush(timeout=2.0)
        if remaining > 0:
            logger.error("Command flush timed out with %d message(s) still in queue", remaining)
            return False
        return True
    except Exception as exc:
        logger.exception("Failed publishing command to Kafka: %s", exc)
        return False


def _new_command(command_type: str, **fields: Any) -> Dict[str, Any]:
    cmd: Dict[str, Any] = {
        "schema_version": "1.0",
        "command_id": f"cmd-{uuid.uuid4().hex[:10]}",
        "command_type": command_type,
        "timestamp_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    cmd.update(fields)
    return cmd


def dispatch_reroute(
    asset_id: str, target_hub_id: str, reason: str = "Operator approved reroute"
) -> Tuple[bool, Dict[str, Any]]:
    """Emit REROUTE_TO_CHARGER command to Kafka. Returns (published, command)."""
    cmd = _new_command(
        "REROUTE_TO_CHARGER",
        asset_id=asset_id,
        target_hub_id=target_hub_id,
        reason=reason,
    )
    return publish_command(cmd), cmd


def dispatch_reset_demo() -> Tuple[bool, Dict[str, Any]]:
    """Emit RESET_DEMO command to Kafka. Returns (published, command)."""
    cmd = _new_command("RESET_DEMO")
    return publish_command(cmd), cmd


def dispatch_clear_alert(
    asset_id: str, alert_type: Optional[str] = None, reason: str = "Operator cleared alert"
) -> Tuple[bool, Dict[str, Any]]:
    """Emit CLEAR_ALERT command to Kafka. Returns (published, command)."""
    cmd = _new_command("CLEAR_ALERT", asset_id=asset_id, alert_type=alert_type, reason=reason)
    return publish_command(cmd), cmd
