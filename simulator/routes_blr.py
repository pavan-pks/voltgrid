"""Bengaluru driving corridors, vehicle profiles, and route geometry helpers for EV_041..EV_045."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

ScenarioType = Literal["normal", "thermal_stress", "range_deficit"]

VEHICLE_MODEL: str = "Tata Nexon EV"
BATTERY_CAPACITY_KWH: float = 40.5

Waypoint = tuple[float, float]


@dataclass(frozen=True)
class VehicleRouteProfile:
    """Static route and initial telemetry profile for a simulated EV."""

    asset_id: str
    corridor_name: str
    vehicle_model: str
    battery_capacity_kwh: float
    scenario: ScenarioType
    initial_soc_pct: float
    initial_soh_pct: float
    initial_temp_c: float
    base_speed_kmh: float
    wh_per_km_factor: float
    extra_remaining_km: float
    waypoints: tuple[Waypoint, ...]


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance in kilometers between two WGS84 points."""
    r_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lam = math.radians(lon2 - lon1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return r_km * c


def compute_bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute initial compass bearing in degrees [0, 360) from point 1 to point 2."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_lam = math.radians(lon2 - lon1)
    y = math.sin(d_lam) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(d_lam)
    bearing = (math.degrees(math.atan2(y, x)) + 360.0) % 360.0
    return round(bearing, 1)


def compute_segment_lengths_km(waypoints: tuple[Waypoint, ...] | list[Waypoint]) -> list[float]:
    """Return list of segment distances in km between consecutive waypoints."""
    if len(waypoints) < 2:
        return []
    return [
        haversine_km(waypoints[i][0], waypoints[i][1], waypoints[i + 1][0], waypoints[i + 1][1])
        for i in range(len(waypoints) - 1)
    ]


def interpolate_along_route(
    waypoints: tuple[Waypoint, ...] | list[Waypoint],
    segment_lengths: list[float],
    segment_idx: int,
    segment_progress_km: float,
) -> tuple[float, float, float, float]:
    """Return (lat, lon, heading_deg, remaining_corridor_km) at the current route offset."""
    if not segment_lengths:
        lat, lon = waypoints[0]
        return lat, lon, 0.0, 0.0

    idx = min(segment_idx, len(segment_lengths) - 1)
    seg_len = max(segment_lengths[idx], 1e-6)
    frac = min(1.0, max(0.0, segment_progress_km / seg_len))

    lat1, lon1 = waypoints[idx]
    lat2, lon2 = waypoints[idx + 1]
    lat = lat1 + (lat2 - lat1) * frac
    lon = lon1 + (lon2 - lon1) * frac
    heading = compute_bearing_deg(lat1, lon1, lat2, lon2)

    remaining_in_seg = max(0.0, seg_len - segment_progress_km)
    remaining_after = sum(segment_lengths[idx + 1 :])
    return round(lat, 6), round(lon, 6), heading, round(remaining_in_seg + remaining_after, 2)


def generate_detour_waypoints(
    start: Waypoint,
    hub: Waypoint,
    num_intermediate: int = 6,
) -> tuple[Waypoint, ...]:
    """Generate realistic intermediate road waypoints following natural road curves to charging hub."""
    lat1, lon1 = start
    lat2, lon2 = hub
    points: list[Waypoint] = [start]
    for i in range(1, num_intermediate + 1):
        frac = i / (num_intermediate + 1)
        # Add S-curve and natural road turn offsets
        curve_lat = 0.0018 * math.sin(frac * math.pi)
        curve_lon = 0.0014 * math.sin(frac * 2.0 * math.pi)
        points.append((
            round(lat1 + (lat2 - lat1) * frac + curve_lat, 6),
            round(lon1 + (lon2 - lon1) * frac + curve_lon, 6)
        ))
    points.append(hub)
    return tuple(points)


# All waypoints are verified inside Bengaluru bounds: lat 12.80..13.20, lon 77.45..77.80.

# Delivery destinations for chained missions: after completing a drop, the van
# starts its next route from the delivery spot itself (it never respawns at the
# original corridor start).
DELIVERY_DESTINATIONS: tuple[tuple[str, Waypoint], ...] = (
    ("MG Road", (12.9756, 77.6068)),
    ("Indiranagar HAL 2nd Stage", (12.9784, 77.6565)),
    ("Koramangala Sony World", (12.9398, 77.6105)),
    ("Whitefield ITPL", (12.9850, 77.7350)),
    ("JP Nagar Phase 2", (12.9063, 77.5857)),
    ("Jayanagar 4th Block", (12.9250, 77.5938)),
    ("Manyata Tech Park", (13.0452, 77.6205)),
    ("Yelahanka New Town", (13.1005, 77.5963)),
    ("Electronic City Phase 2", (12.8385, 77.6790)),
    ("Marathahalli Bridge", (12.9591, 77.6974)),
    ("Rajajinagar 1st Block", (12.9916, 77.5522)),
    ("Banashankari 2nd Stage", (12.9250, 77.5468)),
)

VEHICLE_PROFILES: dict[str, VehicleRouteProfile] = {
    "EV_041": VehicleRouteProfile(
        asset_id="EV_041",
        corridor_name="Outer Ring Road: Silk Board to Whitefield ITPL",
        vehicle_model=VEHICLE_MODEL,
        battery_capacity_kwh=BATTERY_CAPACITY_KWH,
        scenario="normal",
        initial_soc_pct=78.0,
        initial_soh_pct=97.5,
        initial_temp_c=32.0,
        base_speed_kmh=38.0,
        wh_per_km_factor=1.0,
        extra_remaining_km=8.0,
        waypoints=(
            (12.9177, 77.6238),  # Central Silk Board Flyover
            (12.9152, 77.6360),  # HSR 5th Main
            (12.9125, 77.6440),  # HSR Sector 2
            (12.9160, 77.6520),  # Agara Lake south
            (12.9212, 77.6582),  # Agara Junction Flyover
            (12.9268, 77.6685),  # Bellandur Petrol Bunk
            (12.9320, 77.6775),  # RMZ EcoWorld tech corridor
            (12.9385, 77.6852),  # Devarabeesanahalli Flyover
            (12.9460, 77.6930),  # Kadubeesanahalli Junction
            (12.9535, 77.7005),  # Marathahalli Multiplex
            (12.9592, 77.7042),  # Marathahalli Bridge
            (12.9680, 77.7145),  # Kundalahalli Gate Curve
            (12.9755, 77.7240),  # Brookefield Main Rd
            (12.9798, 77.7312),  # Vydehi Hospital Curve
            (12.9850, 77.7365),  # Whitefield ITPL Main Gate
        ),
    ),
    "EV_042": VehicleRouteProfile(
        asset_id="EV_042",
        corridor_name="Old Madras Road: MG Road to KR Puram (Thermal Stress)",
        vehicle_model=VEHICLE_MODEL,
        battery_capacity_kwh=BATTERY_CAPACITY_KWH,
        scenario="thermal_stress",
        initial_soc_pct=66.0,
        initial_soh_pct=95.0,
        initial_temp_c=40.5,
        base_speed_kmh=42.0,
        wh_per_km_factor=1.18,
        extra_remaining_km=6.0,
        waypoints=(
            (12.9756, 77.6066),  # MG Road Metro
            (12.9734, 77.6190),  # Trinity Circle
            (12.9760, 77.6295),  # Halasuru Police Station
            (12.9784, 77.6408),  # 100ft Rd Indiranagar Signal
            (12.9815, 77.6490),  # Binnamangala
            (12.9860, 77.6545),  # Swami Vivekananda Metro
            (12.9916, 77.6602),  # Baiyappanahalli Railway curve
            (12.9960, 77.6685),  # NGEF Signal
            (13.0005, 77.6740),  # Benniganahalli Flyover
            (13.0035, 77.6820),  # Tin Factory Bottleneck
            (13.0075, 77.6890),  # KR Puram Cable-Stayed Bridge
            (13.0108, 77.6955),  # KR Puram Station
        ),
    ),
    "EV_043": VehicleRouteProfile(
        asset_id="EV_043",
        corridor_name="Bellary Road: Yeshwanthpur to Yelahanka NES",
        vehicle_model=VEHICLE_MODEL,
        battery_capacity_kwh=BATTERY_CAPACITY_KWH,
        scenario="normal",
        initial_soc_pct=84.0,
        initial_soh_pct=98.2,
        initial_temp_c=31.0,
        base_speed_kmh=46.0,
        wh_per_km_factor=0.96,
        extra_remaining_km=5.0,
        waypoints=(
            (13.0285, 77.5409),  # Yeshwanthpur
            (13.0225, 77.5550),  # IISc Gymkhana turn
            (13.0160, 77.5720),  # Sadashivanagar
            (13.0135, 77.5855),  # Mehkri Circle Underpass
            (13.0240, 77.5910),  # Bellary Road North
            (13.0358, 77.5970),  # Hebbal Flyover
            (13.0505, 77.5968),  # Kodigehalli Gate
            (13.0623, 77.5964),  # Sahakara Nagar Cross
            (13.0740, 77.5955),  # Byatarayanapura
            (13.0850, 77.5945),  # Jakkur Aerodrome
            (13.0945, 77.5952),  # Kogilu Cross
            (13.1007, 77.5963),  # Yelahanka NES
        ),
    ),
    "EV_044": VehicleRouteProfile(
        asset_id="EV_044",
        corridor_name="Hosur Road: Jayanagar to Electronic City (Range Deficit)",
        vehicle_model=VEHICLE_MODEL,
        battery_capacity_kwh=BATTERY_CAPACITY_KWH,
        scenario="range_deficit",
        initial_soc_pct=21.5,
        initial_soh_pct=94.0,
        initial_temp_c=35.0,
        base_speed_kmh=44.0,
        wh_per_km_factor=1.35,
        extra_remaining_km=55.0,
        waypoints=(
            (12.9308, 77.5838),  # Jayanagar 4th Block
            (12.9280, 77.5915),  # Southend Circle
            (12.9225, 77.5995),  # East End Circle
            (12.9166, 77.6101),  # BTM Layout 29th Main
            (12.9140, 77.6175),  # Udupi Garden Signal
            (12.9177, 77.6238),  # Silk Board Hosur Ramp
            (12.9080, 77.6310),  # Roopena Agrahara
            (12.8995, 77.6380),  # Bommanahalli Junction
            (12.8890, 77.6445),  # Garvebhavipalya
            (12.8765, 77.6520),  # Kudlu Gate
            (12.8640, 77.6585),  # Singasandra
            (12.8520, 77.6645),  # Hosa Road Junction
            (12.8440, 77.6710),  # Electronic City Tollgate
            (12.8399, 77.6770),  # Electronic City Phase 1 Infosys
        ),
    ),
    "EV_045": VehicleRouteProfile(
        asset_id="EV_045",
        corridor_name="Koramangala 80ft Rd to Ecospace Bellandur",
        vehicle_model=VEHICLE_MODEL,
        battery_capacity_kwh=BATTERY_CAPACITY_KWH,
        scenario="normal",
        initial_soc_pct=72.0,
        initial_soh_pct=97.0,
        initial_temp_c=32.5,
        base_speed_kmh=34.0,
        wh_per_km_factor=1.02,
        extra_remaining_km=4.0,
        waypoints=(
            (12.9352, 77.6245),  # Koramangala 80ft Road
            (12.9315, 77.6320),  # Sony World Signal
            (12.9270, 77.6385),  # Maharaja Signal
            (12.9215, 77.6430),  # 100ft Rd BDA Complex
            (12.9160, 77.6480),  # HSR Sector 3 Turn
            (12.9188, 77.6598),  # Agara Lake North
            (12.9279, 77.6762),  # Bellandur Gate
            (12.9410, 77.6845),  # Ecospace Tech Park
        ),
    ),
}

# Automatically load high-fidelity OSRM real road coordinates if cached
import json
from pathlib import Path

_REAL_ROUTES_FILE = Path(__file__).resolve().parent / "real_blr_routes.json"
if _REAL_ROUTES_FILE.exists():
    try:
        with open(_REAL_ROUTES_FILE, "r", encoding="utf-8") as _f:
            _cached = json.load(_f)
        for _a_id, _prof in list(VEHICLE_PROFILES.items()):
            if _a_id in _cached and _cached[_a_id].get("coordinates"):
                _real_pts = [tuple(p) for p in _cached[_a_id]["coordinates"]]
                if len(_real_pts) > 10:
                    VEHICLE_PROFILES[_a_id] = VehicleRouteProfile(
                        asset_id=_prof.asset_id,
                        corridor_name=_prof.corridor_name,
                        vehicle_model=_prof.vehicle_model,
                        battery_capacity_kwh=_prof.battery_capacity_kwh,
                        scenario=_prof.scenario,
                        initial_soc_pct=_prof.initial_soc_pct,
                        initial_soh_pct=_prof.initial_soh_pct,
                        initial_temp_c=_prof.initial_temp_c,
                        base_speed_kmh=_prof.base_speed_kmh,
                        wh_per_km_factor=_prof.wh_per_km_factor,
                        extra_remaining_km=_prof.extra_remaining_km,
                        waypoints=tuple(_real_pts),
                    )
    except Exception:
        pass

