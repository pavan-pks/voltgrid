"""Kafka producer for VoltGrid dispatcher commands (loner_ev_commands)."""

from __future__ import annotations

import json
import logging
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_PROJECT_ROOT / ".env", override=False)

from confluent_kafka import Producer

logger = logging.getLogger("voltgrid.backend.producer")

KAFKA_BOOTSTRAP = os.getenv("KAFKA_BOOTSTRAP", "20.219.168.118:9093")
KAFKA_USERNAME = os.getenv("KAFKA_USERNAME", "loner")
KAFKA_PASSWORD = os.getenv("KAFKA_PASSWORD", "")
KAFKA_COMMANDS_TOPIC = os.getenv("KAFKA_COMMANDS_TOPIC", "loner_ev_commands")

_producer: Producer | None = None


def get_command_producer() -> Producer:
    """Return singleton Kafka producer for dispatch commands."""
    global _producer
    if _producer is None:
        cfg = {
            "bootstrap.servers": KAFKA_BOOTSTRAP,
            "security.protocol": "SASL_PLAINTEXT",
            "sasl.mechanism": "SCRAM-SHA-512",
            "sasl.username": KAFKA_USERNAME,
            "sasl.password": KAFKA_PASSWORD,
            "client.id": "loner_backend_dispatcher",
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
    """Publish a command event to loner_ev_commands."""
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
        p.flush(timeout=2.0)
        return True
    except Exception as exc:
        logger.exception("Failed publishing command to Kafka: %s", exc)
        return False


def dispatch_reroute(asset_id: str, target_hub_id: str, reason: str = "Operator approved reroute") -> Dict[str, Any]:
    """Emit REROUTE_TO_CHARGER command to Kafka."""
    cmd = {
        "schema_version": "1.0",
        "command_id": f"cmd-{uuid.uuid4().hex[:10]}",
        "command_type": "REROUTE_TO_CHARGER",
        "asset_id": asset_id,
        "target_hub_id": target_hub_id,
        "reason": reason,
        "timestamp_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    publish_command(cmd)
    return cmd


def dispatch_reset_demo() -> Dict[str, Any]:
    """Emit RESET_DEMO command to Kafka."""
    cmd = {
        "schema_version": "1.0",
        "command_id": f"cmd-{uuid.uuid4().hex[:10]}",
        "command_type": "RESET_DEMO",
        "timestamp_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    publish_command(cmd)
    return cmd
