"""Configuration, Bengaluru geospatial bounds, and charging hubs for VoltGrid simulator.

The canonical definitions live in ``voltgrid_common``; this module re-exports
them so existing imports keep working and adds simulator-specific Kafka
config builders.
"""

from __future__ import annotations

import os
from typing import Any

from voltgrid_common import (
    BLR_BBOX,
    BLR_LAT_MAX,
    BLR_LAT_MIN,
    BLR_LON_MAX,
    BLR_LON_MIN,
    CHARGING_HUBS,
    CHARGING_HUBS_BY_ID,
    KAFKA_BOOTSTRAP,
    KAFKA_COMMANDS_TOPIC,
    KAFKA_ENRICHED_TOPIC,
    KAFKA_ALERTS_TOPIC,
    KAFKA_RAW_TOPIC,
    KAFKA_SASL_MECHANISM,
    KAFKA_SECURITY_PROTOCOL,
    KAFKA_USERNAME,
    ChargingHub,
    get_sasl_config,
    is_within_bengaluru,
    require_loner_prefix,
)

__all__ = [
    "BLR_BBOX",
    "BLR_LAT_MAX",
    "BLR_LAT_MIN",
    "BLR_LON_MAX",
    "BLR_LON_MIN",
    "CHARGING_HUBS",
    "CHARGING_HUBS_BY_ID",
    "KAFKA_ALERTS_TOPIC",
    "KAFKA_BOOTSTRAP",
    "KAFKA_COMMANDS_TOPIC",
    "KAFKA_ENRICHED_TOPIC",
    "KAFKA_RAW_TOPIC",
    "KAFKA_SASL_MECHANISM",
    "KAFKA_SECURITY_PROTOCOL",
    "KAFKA_USERNAME",
    "TICK_INTERVAL_SEC",
    "ChargingHub",
    "get_kafka_consumer_config",
    "get_kafka_producer_config",
    "is_within_bengaluru",
]

KAFKA_PASSWORD: str = os.getenv("KAFKA_PASSWORD", "")

TICK_INTERVAL_SEC: float = float(os.getenv("TICK_INTERVAL_SEC", "1.0"))


def get_kafka_producer_config(client_id: str = "loner_voltgrid_sim") -> dict[str, Any]:
    """Build confluent-kafka Producer config using SASL_PLAINTEXT / SCRAM-SHA-512."""
    password = os.getenv("KAFKA_PASSWORD", KAFKA_PASSWORD)
    if not password:
        raise RuntimeError(
            "KAFKA_PASSWORD is not set. Set it in .env or environment variables before connecting to Kafka."
        )
    require_loner_prefix(KAFKA_RAW_TOPIC, kind="KAFKA_RAW_TOPIC")
    return {
        **get_sasl_config(client_id),
        "sasl.password": password,
        "acks": "all",
        "linger.ms": 20,
    }


def get_kafka_consumer_config(
    group_id: str = "loner_voltgrid_sim_cmd_group",
    client_id: str = "loner_sim_cmd_consumer",
) -> dict[str, Any]:
    """Build confluent-kafka Consumer config for listening to loner_ev_commands."""
    password = os.getenv("KAFKA_PASSWORD", KAFKA_PASSWORD)
    if not password:
        raise RuntimeError(
            "KAFKA_PASSWORD is not set. Set it in .env or environment variables before connecting to Kafka."
        )
    require_loner_prefix(group_id, kind="Consumer group.id")
    return {
        **get_sasl_config(client_id),
        "sasl.password": password,
        "group.id": group_id,
        "auto.offset.reset": "latest",
        "enable.auto.commit": True,
    }
