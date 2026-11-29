"""Shared configuration, geospatial bounds, and charging-hub registry for VoltGrid.

Single source of truth for the Kafka connection settings, the Bengaluru
operational bounding box, and the DC fast-charging hub catalog used by both the
simulator and the backend. The Condense pipeline modules under
``condense_pipeline/`` intentionally stay self-contained so they can be deployed
standalone to Condense Cloud.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parent
load_dotenv(_PROJECT_ROOT / ".env", override=False)

# ---------------------------------------------------------------------------
# Kafka connection and topic configuration
# ---------------------------------------------------------------------------
KAFKA_BOOTSTRAP: str = os.getenv("KAFKA_BOOTSTRAP", "20.219.168.118:9093")
KAFKA_SECURITY_PROTOCOL: str = "SASL_PLAINTEXT"
KAFKA_SASL_MECHANISM: str = "SCRAM-SHA-512"
KAFKA_USERNAME: str = os.getenv("KAFKA_USERNAME", "loner")
KAFKA_PASSWORD: str = os.getenv("KAFKA_PASSWORD", "")

KAFKA_RAW_TOPIC: str = os.getenv("KAFKA_RAW_TOPIC", "loner_ev_telemetry")
KAFKA_ENRICHED_TOPIC: str = os.getenv("KAFKA_ENRICHED_TOPIC", "loner_ev_enriched")
KAFKA_ALERTS_TOPIC: str = os.getenv("KAFKA_ALERTS_TOPIC", "loner_ev_alerts")
KAFKA_COMMANDS_TOPIC: str = os.getenv("KAFKA_COMMANDS_TOPIC", "loner_ev_commands")


def require_loner_prefix(value: str, kind: str = "topic") -> str:
    """Validate the mandatory ``loner_`` prefix rule for topics and consumer groups."""
    if not value.startswith("loner_"):
        raise ValueError(f"{kind} must use the 'loner_' prefix, got '{value}'.")
    return value


# ---------------------------------------------------------------------------
# Bengaluru operational bounding box
# ---------------------------------------------------------------------------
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


def is_within_bengaluru(latitude: float, longitude: float) -> bool:
    """Return True if coordinates fall within the configured Bengaluru bounding box."""
    return (
        BLR_LAT_MIN <= latitude <= BLR_LAT_MAX
        and BLR_LON_MIN <= longitude <= BLR_LON_MAX
    )


# ---------------------------------------------------------------------------
# Charging hub registry
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class ChargingHub:
    """Represents a DC fast-charging hub in Bengaluru."""

    hub_id: str
    name: str
    latitude: float
    longitude: float
    max_power_kw: float
    available_ports: int
    pricing_inr_kwh: float = 18.5


CHARGING_HUBS: tuple[ChargingHub, ...] = (
    ChargingHub(
        hub_id="HUB_01",
        name="Hub 01 - Indiranagar 100ft Rd",
        latitude=12.9718,
        longitude=77.6412,
        max_power_kw=60.0,
        available_ports=3,
        pricing_inr_kwh=19.0,
    ),
    ChargingHub(
        hub_id="HUB_02",
        name="Hub 02 - Koramangala 80ft Rd",
        latitude=12.9352,
        longitude=77.6245,
        max_power_kw=50.0,
        available_ports=2,
        pricing_inr_kwh=18.0,
    ),
    ChargingHub(
        hub_id="HUB_03",
        name="Hub 03 - Hebbal Outer Ring Rd",
        latitude=13.0358,
        longitude=77.5970,
        max_power_kw=60.0,
        available_ports=4,
        pricing_inr_kwh=17.5,
    ),
    ChargingHub(
        hub_id="HUB_04",
        name="Hub 04 - Electronic City Phase 1",
        latitude=12.8452,
        longitude=77.6602,
        max_power_kw=50.0,
        available_ports=2,
        pricing_inr_kwh=18.5,
    ),
)

CHARGING_HUBS_BY_ID: dict[str, ChargingHub] = {hub.hub_id: hub for hub in CHARGING_HUBS}

# Convenient aliases (e.g. HUB_ECITY -> HUB_04)
_HUB_ALIASES: dict[str, str] = {
    "HUB_INDIRANAGAR": "HUB_01",
    "HUB_KORAMANGALA": "HUB_02",
    "HUB_HEBBAL": "HUB_03",
    "HUB_ECITY": "HUB_04",
    "HUB_ELECTRONIC_CITY": "HUB_04",
    "HUB_WHITEFIELD": "HUB_01",  # nearest fallback
}
for _alias, _primary in _HUB_ALIASES.items():
    if _primary in CHARGING_HUBS_BY_ID:
        CHARGING_HUBS_BY_ID[_alias] = CHARGING_HUBS_BY_ID[_primary]



def get_sasl_config(client_id: str | None = None) -> dict[str, Any]:
    """Build the common SASL/SCRAM connection dict shared by producers and consumers."""
    cfg: dict[str, Any] = {
        "bootstrap.servers": KAFKA_BOOTSTRAP,
        "security.protocol": KAFKA_SECURITY_PROTOCOL,
        "sasl.mechanism": KAFKA_SASL_MECHANISM,
        "sasl.username": KAFKA_USERNAME,
        "sasl.password": KAFKA_PASSWORD,
    }
    if client_id:
        cfg["client.id"] = client_id
    return cfg
