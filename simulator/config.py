"""Configuration, Bengaluru geospatial bounds, and charging hubs for VoltGrid simulator."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

# Load .env from project root if present without overriding existing environment variables.
_PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_PROJECT_ROOT / ".env", override=False)

# Kafka connection and topic configuration
KAFKA_BOOTSTRAP: str = os.getenv("KAFKA_BOOTSTRAP", "20.219.168.118:9093")
KAFKA_SECURITY_PROTOCOL: str = "SASL_PLAINTEXT"
KAFKA_SASL_MECHANISM: str = "SCRAM-SHA-512"
KAFKA_USERNAME: str = os.getenv("KAFKA_USERNAME", "loner")
KAFKA_PASSWORD: str = os.getenv("KAFKA_PASSWORD", "")

KAFKA_RAW_TOPIC: str = os.getenv("KAFKA_RAW_TOPIC", "loner_ev_telemetry")
KAFKA_ENRICHED_TOPIC: str = os.getenv("KAFKA_ENRICHED_TOPIC", "loner_ev_enriched")
KAFKA_ALERTS_TOPIC: str = os.getenv("KAFKA_ALERTS_TOPIC", "loner_ev_alerts")
KAFKA_COMMANDS_TOPIC: str = os.getenv("KAFKA_COMMANDS_TOPIC", "loner_ev_commands")

TICK_INTERVAL_SEC: float = float(os.getenv("TICK_INTERVAL_SEC", "1.0"))

# Bengaluru operational bounding box
BLR_LAT_MIN: float = 12.80
BLR_LAT_MAX: float = 13.20
BLR_LON_MIN: float = 77.45
BLR_LON_MAX: float = 77.80

BLR_BBOX: dict[str, float] = {
    "lat_min": BLR_LAT_MIN,
    "lat_max": BLR_LAT_MAX,
    "lon_min": BLR_LON_MIN,
    "lon_max": BLR_LON_MAX,
}


@dataclass(frozen=True)
class ChargingHub:
    """Represents a DC fast-charging hub in Bengaluru."""

    hub_id: str
    name: str
    latitude: float
    longitude: float
    max_power_kw: float
    available_ports: int


CHARGING_HUBS: tuple[ChargingHub, ...] = (
    ChargingHub(
        hub_id="HUB_01",
        name="Hub 01 - Indiranagar 100ft Rd",
        latitude=12.9718,
        longitude=77.6412,
        max_power_kw=60.0,
        available_ports=3,
    ),
    ChargingHub(
        hub_id="HUB_02",
        name="Hub 02 - Koramangala 80ft Rd",
        latitude=12.9352,
        longitude=77.6245,
        max_power_kw=50.0,
        available_ports=2,
    ),
    ChargingHub(
        hub_id="HUB_03",
        name="Hub 03 - Hebbal Outer Ring Rd",
        latitude=13.0358,
        longitude=77.5970,
        max_power_kw=60.0,
        available_ports=4,
    ),
    ChargingHub(
        hub_id="HUB_04",
        name="Hub 04 - Electronic City Phase 1",
        latitude=12.8452,
        longitude=77.6602,
        max_power_kw=50.0,
        available_ports=2,
    ),
)

CHARGING_HUBS_BY_ID: dict[str, ChargingHub] = {hub.hub_id: hub for hub in CHARGING_HUBS}


def is_within_bengaluru(latitude: float, longitude: float) -> bool:
    """Return True if coordinates fall within the configured Bengaluru bounding box."""
    return (
        BLR_LAT_MIN <= latitude <= BLR_LAT_MAX
        and BLR_LON_MIN <= longitude <= BLR_LON_MAX
    )


def get_kafka_producer_config(client_id: str = "loner_voltgrid_sim") -> dict[str, Any]:
    """Build confluent-kafka Producer config using SASL_PLAINTEXT / SCRAM-SHA-512."""
    password = os.getenv("KAFKA_PASSWORD", KAFKA_PASSWORD)
    if not password:
        raise RuntimeError(
            "KAFKA_PASSWORD is not set. Set it in .env or environment variables before connecting to Kafka."
        )
    if not KAFKA_RAW_TOPIC.startswith("loner_"):
        raise ValueError(
            f"KAFKA_RAW_TOPIC must use the 'loner_' prefix, got '{KAFKA_RAW_TOPIC}'."
        )
    return {
        "bootstrap.servers": KAFKA_BOOTSTRAP,
        "security.protocol": KAFKA_SECURITY_PROTOCOL,
        "sasl.mechanism": KAFKA_SASL_MECHANISM,
        "sasl.username": KAFKA_USERNAME,
        "sasl.password": password,
        "client.id": client_id,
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
    if not group_id.startswith("loner_"):
        raise ValueError(
            f"Consumer group.id must use the 'loner_' prefix, got '{group_id}'."
        )
    return {
        "bootstrap.servers": KAFKA_BOOTSTRAP,
        "security.protocol": KAFKA_SECURITY_PROTOCOL,
        "sasl.mechanism": KAFKA_SASL_MECHANISM,
        "sasl.username": KAFKA_USERNAME,
        "sasl.password": password,
        "group.id": group_id,
        "client.id": client_id,
        "auto.offset.reset": "latest",
        "enable.auto.commit": True,
    }
