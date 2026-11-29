"""Stream normalization, geospatial filtering, and enrichment for VoltGrid EV telemetry."""

from __future__ import annotations

import json
import math
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Literal

FleetState = Literal[
    "HEALTHY",
    "WATCH",
    "CRITICAL_RANGE",
    "CRITICAL_THERMAL",
    "CHARGING",
    "REROUTING",
]

BLR_LAT_MIN: float = 12.80
BLR_LAT_MAX: float = 13.20
BLR_LON_MIN: float = 77.45
BLR_LON_MAX: float = 77.80

DEFAULT_WH_PER_KM: float = 145.0
MIN_WH_PER_KM: float = 60.0
MAX_WH_PER_KM: float = 450.0

# Thresholds aligned with alert_rules.py
THERMAL_WATCH_TEMP_MAX_C: float = 42.0
THERMAL_WATCH_TEMP_AVG_C: float = 40.0
THERMAL_WATCH_COOLANT_DELTA_C: float = 5.5

THERMAL_CRIT_TEMP_MAX_C: float = 48.0
THERMAL_CRIT_TEMP_AVG_C: float = 45.0
THERMAL_CRIT_COOLANT_DELTA_C: float = 8.0

RANGE_WATCH_RATIO: float = 1.0
RANGE_WATCH_SOC_PCT: float = 22.0
RANGE_CRIT_RATIO: float = 0.85
RANGE_CRIT_SOC_PCT: float = 15.0


@dataclass(frozen=True)
class _SamplePoint:
    ts_sec: float
    energy_wh: float
    distance_km: float


def _as_finite_float(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _num(value: Any, default: float) -> float:
    """Safe numeric coercion returning default on missing/non-numeric input."""
    val = _as_finite_float(value)
    return default if val is None else val


def _parse_timestamp_sec(timestamp_utc: Any) -> float:
    if isinstance(timestamp_utc, str) and timestamp_utc.strip():
        raw = timestamp_utc.strip()
        if raw.endswith("Z"):
            raw = raw[:-1] + "+00:00"
        try:
            return datetime.fromisoformat(raw).timestamp()
        except (ValueError, TypeError):
            pass
    return datetime.now(timezone.utc).timestamp()


def is_valid_bengaluru_coords(latitude: float, longitude: float) -> bool:
    """Return True if coordinates are finite and inside Bengaluru bounds."""
    return (
        math.isfinite(latitude)
        and math.isfinite(longitude)
        and BLR_LAT_MIN <= latitude <= BLR_LAT_MAX
        and BLR_LON_MIN <= longitude <= BLR_LON_MAX
    )


def normalize_ev_payload(raw: Any) -> dict[str, Any] | None:
    """Validate and normalize an incoming ev_battery_telemetry v1.0 payload.

    Returns None for non-EV payloads, missing required fields, or out-of-Bengaluru coordinates.
    """
    if not isinstance(raw, dict):
        return None

    event_type = raw.get("event_type")
    if event_type is not None and event_type != "ev_battery_telemetry":
        return None

    asset_id = raw.get("asset_id")
    if not isinstance(asset_id, str) or not asset_id.strip():
        return None
    asset_id = asset_id.strip()

    battery = raw.get("battery")
    location = raw.get("location")
    if not isinstance(battery, dict) or not isinstance(location, dict):
        return None

    charging = raw.get("charging") if isinstance(raw.get("charging"), dict) else {}
    cooling = raw.get("cooling") if isinstance(raw.get("cooling"), dict) else {}

    latitude = _as_finite_float(location.get("latitude"))
    longitude = _as_finite_float(location.get("longitude"))
    if latitude is None or longitude is None:
        return None
    if not is_valid_bengaluru_coords(latitude, longitude):
        return None

    capacity_kwh = _as_finite_float(raw.get("battery_capacity_kwh"))
    soc_pct = _as_finite_float(battery.get("state_of_charge_pct"))
    soh_pct = _as_finite_float(battery.get("state_of_health_pct"))
    voltage = _as_finite_float(battery.get("battery_voltage"))
    current_amp = _as_finite_float(battery.get("battery_current_amp"))
    temp_avg_c = _as_finite_float(battery.get("battery_temp_avg_c"))
    temp_max_c = _as_finite_float(battery.get("battery_temp_max_c"))

    speed_kmh = _as_finite_float(location.get("speed_kmh"))
    heading_deg = _as_finite_float(location.get("heading_deg"))
    remaining_route_km = _as_finite_float(location.get("remaining_route_km"))

    inlet_c = _as_finite_float(cooling.get("battery_coolant_inlet_temp_c"))
    outlet_c = _as_finite_float(cooling.get("battery_coolant_outlet_temp_c"))

    required_numbers = (
        capacity_kwh,
        soc_pct,
        soh_pct,
        voltage,
        current_amp,
        temp_avg_c,
        temp_max_c,
        speed_kmh,
        heading_deg,
        remaining_route_km,
        inlet_c,
        outlet_c,
    )
    if any(v is None for v in required_numbers):
        return None

    # Narrow types after None check
    assert capacity_kwh is not None and soc_pct is not None and soh_pct is not None
    assert voltage is not None and current_amp is not None
    assert temp_avg_c is not None and temp_max_c is not None
    assert speed_kmh is not None and heading_deg is not None and remaining_route_km is not None
    assert inlet_c is not None and outlet_c is not None

    if capacity_kwh <= 0.0 or not (0.0 <= soc_pct <= 100.0) or not (0.0 < soh_pct <= 100.0):
        return None
    if voltage <= 0.0 or speed_kmh < 0.0 or remaining_route_km < 0.0:
        return None

    is_charging = bool(charging.get("is_charging", False))
    is_rerouting = bool(charging.get("is_rerouting", False))
    charging_station_id = charging.get("charging_station_id")
    if charging_station_id is not None and not isinstance(charging_station_id, str):
        charging_station_id = str(charging_station_id)
    target_hub_id = charging.get("target_hub_id")
    if target_hub_id is not None and not isinstance(target_hub_id, str):
        target_hub_id = str(target_hub_id)
    charging_power_kw = _as_finite_float(charging.get("charging_power_kw"))
    if charging_power_kw is None or charging_power_kw < 0.0:
        charging_power_kw = 0.0
    target_soc_pct = _as_finite_float(charging.get("target_soc_pct"))
    if target_soc_pct is not None:
        target_soc_pct = round(min(100.0, max(0.0, target_soc_pct)), 1)
    thermal_gated = bool(charging.get("thermal_gated", False))

    timestamp_utc = raw.get("timestamp_utc")
    if not isinstance(timestamp_utc, str) or not timestamp_utc.strip():
        timestamp_utc = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    vehicle_model = raw.get("vehicle_model")
    if not isinstance(vehicle_model, str) or not vehicle_model.strip():
        vehicle_model = "Tata Nexon EV"

    trip_hub_id = charging.get("trip_hub_id")
    if trip_hub_id is not None and not isinstance(trip_hub_id, str):
        trip_hub_id = str(trip_hub_id)
    mission_count = _as_finite_float(location.get("mission_count"))
    dest_lat = _as_finite_float(location.get("dest_lat"))
    dest_lon = _as_finite_float(location.get("dest_lon"))

    normalized_charging: dict[str, Any] = {
        "is_charging": is_charging,
        "charging_station_id": charging_station_id,
        "charging_power_kw": round(charging_power_kw, 2),
        "target_soc_pct": target_soc_pct,
        "thermal_gated": thermal_gated,
    }
    if is_rerouting:
        normalized_charging["is_rerouting"] = True
    if target_hub_id is not None:
        normalized_charging["target_hub_id"] = target_hub_id
    if trip_hub_id is not None:
        normalized_charging["trip_hub_id"] = trip_hub_id

    normalized_location: dict[str, Any] = {
        "latitude": round(latitude, 6),
        "longitude": round(longitude, 6),
        "speed_kmh": round(speed_kmh, 2),
        "heading_deg": round(heading_deg % 360.0, 1),
        "remaining_route_km": round(remaining_route_km, 2),
    }
    # Optional simulator geometry for the movement since the previous sample.
    # Reject the entire path if any point is malformed; never bridge missing vertices.
    path = location.get("traversed_path")
    if isinstance(path, list) and 2 <= len(path) <= 2048:
        points = []
        for point in path:
            if not isinstance(point, (list, tuple)) or len(point) != 2:
                break
            lat, lon = _as_finite_float(point[0]), _as_finite_float(point[1])
            if lat is None or lon is None or not (12.8 <= lat <= 13.2 and 77.45 <= lon <= 77.8):
                break
            points.append([round(lat, 6), round(lon, 6)])
        else:
            normalized_location["traversed_path"] = points
    if mission_count is not None:
        normalized_location["mission_count"] = int(mission_count)
    if dest_lat is not None and dest_lon is not None:
        normalized_location["dest_lat"] = round(dest_lat, 6)
        normalized_location["dest_lon"] = round(dest_lon, 6)
    dest_name = location.get("dest_name")
    if isinstance(dest_name, str) and dest_name.strip():
        normalized_location["dest_name"] = dest_name.strip()

    return {
        "schema_version": str(raw.get("schema_version", "1.0")),
        "event_type": "ev_battery_telemetry",
        "timestamp_utc": timestamp_utc,
        "asset_id": asset_id,
        "vehicle_model": vehicle_model,
        "battery_capacity_kwh": round(capacity_kwh, 3),
        "battery": {
            "state_of_charge_pct": round(soc_pct, 2),
            "state_of_health_pct": round(soh_pct, 2),
            "battery_voltage": round(voltage, 2),
            "battery_current_amp": round(current_amp, 2),
            "battery_temp_avg_c": round(temp_avg_c, 2),
            "battery_temp_max_c": round(temp_max_c, 2),
        },
        "charging": normalized_charging,
        "cooling": {
            "battery_coolant_inlet_temp_c": round(inlet_c, 2),
            "battery_coolant_outlet_temp_c": round(outlet_c, 2),
        },
        "location": normalized_location,
    }


def classify_fleet_state(
    *,
    is_charging: bool,
    is_rerouting: bool,
    temp_avg_c: float,
    temp_max_c: float,
    coolant_delta_c: float,
    reachable_ratio: float,
    soc_pct: float,
    effective_range_km: float,
    remaining_route_km: float,
) -> FleetState:
    """Determine deterministic fleet_state from enriched telemetry metrics."""
    # A plan in progress outranks the condition that triggered it: the vehicle
    # is already charging or en route to a charger, so the operational fact is
    # the mitigation, not the severity. Severe findings still surface through
    # the alert channel; re-dispatching an executing plan only causes churn.
    if is_charging:
        return "CHARGING"

    if is_rerouting:
        return "REROUTING"

    if (
        temp_max_c >= THERMAL_CRIT_TEMP_MAX_C
        or temp_avg_c >= THERMAL_CRIT_TEMP_AVG_C
        or coolant_delta_c >= THERMAL_CRIT_COOLANT_DELTA_C
    ):
        return "CRITICAL_THERMAL"

    if (
        reachable_ratio < RANGE_CRIT_RATIO
        or (soc_pct <= RANGE_CRIT_SOC_PCT and remaining_route_km > effective_range_km)
    ):
        return "CRITICAL_RANGE"

    if (
        temp_max_c >= THERMAL_WATCH_TEMP_MAX_C
        or temp_avg_c >= THERMAL_WATCH_TEMP_AVG_C
        or coolant_delta_c >= THERMAL_WATCH_COOLANT_DELTA_C
        or reachable_ratio < RANGE_WATCH_RATIO
        or soc_pct <= RANGE_WATCH_SOC_PCT
    ):
        return "WATCH"

    return "HEALTHY"


class EnrichmentPipeline:
    """Stateful Condense-compatible stream enrichment processor."""

    def __init__(self, window_sec: float = 20.0) -> None:
        if not (15.0 <= window_sec <= 30.0):
            raise ValueError("window_sec must be between 15.0 and 30.0 seconds.")
        self.window_sec = window_sec
        self._samples: dict[str, deque[_SamplePoint]] = defaultdict(deque)
        self._last_ts: dict[str, float] = {}
        self._aux_kw: dict[str, float] = {}
        self._temp_history: dict[str, deque[tuple[float, float]]] = defaultdict(deque)
        self.rerouting_assets: set[str] = set()

    def set_rerouting(self, asset_id: str, active: bool) -> None:
        """Mark or unmark an asset as actively rerouting to a charger."""
        if active:
            self.rerouting_assets.add(asset_id)
        else:
            self.rerouting_assets.discard(asset_id)

    def reset_asset(self, asset_id: str) -> None:
        """Clear rolling window state for an asset."""
        self._samples.pop(asset_id, None)
        self._last_ts.pop(asset_id, None)
        self._aux_kw.pop(asset_id, None)
        self._temp_history.pop(asset_id, None)
        self.rerouting_assets.discard(asset_id)

    def process(self, raw_payload: dict[str, Any]) -> dict[str, Any] | None:
        """Normalize, filter, and enrich one raw telemetry event.

        Returns None if the event is non-EV, malformed, or outside Bengaluru bounds.
        """
        normalized = normalize_ev_payload(raw_payload)
        if normalized is None:
            return None

        asset_id: str = normalized["asset_id"]
        battery = normalized["battery"]
        cooling = normalized["cooling"]
        charging = normalized["charging"]
        location = normalized["location"]

        power_kw = round(
            (battery["battery_voltage"] * battery["battery_current_amp"]) / 1000.0, 3
        )
        coolant_delta_c = round(
            cooling["battery_coolant_outlet_temp_c"] - cooling["battery_coolant_inlet_temp_c"],
            2,
        )
        usable_energy_kwh = round(
            normalized["battery_capacity_kwh"]
            * (battery["state_of_health_pct"] / 100.0)
            * (battery["state_of_charge_pct"] / 100.0),
            3,
        )

        ts_sec = _parse_timestamp_sec(normalized["timestamp_utc"])
        wh_per_km_rolling = self._update_rolling_wh_per_km(
            asset_id=asset_id,
            ts_sec=ts_sec,
            power_kw=power_kw,
            speed_kmh=location["speed_kmh"],
            is_charging=charging["is_charging"],
        )
        aux_power_kw = self._update_aux_power_kw(
            asset_id=asset_id,
            power_kw=power_kw,
            speed_kmh=location["speed_kmh"],
            is_charging=charging["is_charging"],
        )

        # Predictive thermal detection: warming trend (°C/min) and minutes until
        # the pack reaches the THERMAL_WATCH threshold if the trend holds.
        temp_trend_c_per_min = self._update_temp_trend(
            asset_id=asset_id,
            ts_sec=ts_sec,
            temp_max_c=battery["battery_temp_max_c"],
        )
        thermal_watch_eta_min: float | None = None
        if temp_trend_c_per_min > 0.05 and battery["battery_temp_max_c"] < THERMAL_WATCH_TEMP_MAX_C:
            thermal_watch_eta_min = round(
                (THERMAL_WATCH_TEMP_MAX_C - battery["battery_temp_max_c"]) / temp_trend_c_per_min,
                1,
            )

        effective_range_km = round(
            (usable_energy_kwh * 1000.0) / max(wh_per_km_rolling, MIN_WH_PER_KM), 2
        )
        reachable_ratio = round(
            min(
                1.0,
                max(0.0, effective_range_km / max(location["remaining_route_km"], 0.1)),
            ),
            4,
        )

        # Dynamic safety reserve widens under heavy load, thermal stress, or battery aging
        reserve_pct = 15.0
        if wh_per_km_rolling >= 185.0:
            reserve_pct += 2.0
        if battery["battery_temp_max_c"] >= THERMAL_WATCH_TEMP_MAX_C or coolant_delta_c >= THERMAL_WATCH_COOLANT_DELTA_C:
            reserve_pct += 2.0
        if battery["state_of_health_pct"] <= 88.0:
            reserve_pct += 1.0
        dynamic_reserve_pct = round(min(20.0, reserve_pct), 1)

        # Two-part trip energy projection: traction (distance * Wh/km) + auxiliary/HVAC (ETA * aux_kw)
        eta_hours = location["remaining_route_km"] / max(location["speed_kmh"], 24.0)
        trip_energy_kwh = (location["remaining_route_km"] * wh_per_km_rolling) / 1000.0 + eta_hours * aux_power_kw
        pack_capacity_kwh = max(normalized["battery_capacity_kwh"] * (battery["state_of_health_pct"] / 100.0), 1.0)
        projected_arrival_soc_pct = round(
            max(0.0, battery["state_of_charge_pct"] - (trip_energy_kwh / pack_capacity_kwh) * 100.0),
            2,
        )

        fleet_state = classify_fleet_state(
            is_charging=charging["is_charging"],
            is_rerouting=(asset_id in self.rerouting_assets) or bool(charging.get("is_rerouting", False)),
            temp_avg_c=battery["battery_temp_avg_c"],
            temp_max_c=battery["battery_temp_max_c"],
            coolant_delta_c=coolant_delta_c,
            reachable_ratio=reachable_ratio,
            soc_pct=battery["state_of_charge_pct"],
            effective_range_km=effective_range_km,
            remaining_route_km=location["remaining_route_km"],
        )

        enriched = dict(normalized)
        enriched["event_type"] = "ev_battery_enriched"
        enriched["power_kw"] = power_kw
        enriched["coolant_delta_c"] = coolant_delta_c
        enriched["usable_energy_kwh"] = usable_energy_kwh
        enriched["wh_per_km_rolling"] = wh_per_km_rolling
        enriched["aux_power_kw"] = aux_power_kw
        enriched["dynamic_reserve_pct"] = dynamic_reserve_pct
        enriched["projected_arrival_soc_pct"] = projected_arrival_soc_pct
        enriched["effective_range_km"] = effective_range_km
        enriched["reachable_ratio"] = reachable_ratio
        enriched["temp_trend_c_per_min"] = temp_trend_c_per_min
        enriched["thermal_watch_eta_min"] = thermal_watch_eta_min
        enriched["fleet_state"] = fleet_state
        return enriched

    def _update_temp_trend(
        self,
        *,
        asset_id: str,
        ts_sec: float,
        temp_max_c: float,
    ) -> float:
        """Warming trend of pack max temperature in °C/min over a 2-minute window."""
        hist = self._temp_history[asset_id]
        hist.append((ts_sec, temp_max_c))
        cutoff = ts_sec - 120.0
        while hist and hist[0][0] < cutoff:
            hist.popleft()
        if len(hist) < 2:
            return 0.0
        dt_min = (hist[-1][0] - hist[0][0]) / 60.0
        if dt_min <= 0.0:
            return 0.0
        return round((hist[-1][1] - hist[0][1]) / dt_min, 3)

    def _update_aux_power_kw(
        self,
        *,
        asset_id: str,
        power_kw: float,
        speed_kmh: float,
        is_charging: bool,
    ) -> float:
        """Track cabin HVAC / auxiliary draw (kW) from idle periods or baseline."""
        prev = self._aux_kw.get(asset_id, 1.2)
        if not is_charging and speed_kmh < 2.0 and 0.2 <= power_kw <= 6.0:
            prev = round(prev * 0.7 + power_kw * 0.3, 2)
            self._aux_kw[asset_id] = prev
        return prev

    def _update_rolling_wh_per_km(
        self,
        *,
        asset_id: str,
        ts_sec: float,
        power_kw: float,
        speed_kmh: float,
        is_charging: bool,
    ) -> float:
        window = self._samples[asset_id]
        prev_ts = self._last_ts.get(asset_id)
        dt_sec = 1.0 if prev_ts is None else min(5.0, max(0.2, ts_sec - prev_ts))
        self._last_ts[asset_id] = ts_sec

        if not is_charging and speed_kmh >= 2.0:
            energy_wh = power_kw * (dt_sec / 3600.0) * 1000.0
            distance_km = speed_kmh * (dt_sec / 3600.0)
            window.append(_SamplePoint(ts_sec=ts_sec, energy_wh=energy_wh, distance_km=distance_km))

        cutoff = ts_sec - self.window_sec
        while window and window[0].ts_sec < cutoff:
            window.popleft()

        if len(window) < 3 or speed_kmh < 2.0:
            return DEFAULT_WH_PER_KM

        total_dist_km = sum(p.distance_km for p in window)
        if total_dist_km < 0.02:
            return DEFAULT_WH_PER_KM

        total_energy_wh = sum(p.energy_wh for p in window)
        raw_wh_per_km = total_energy_wh / total_dist_km
        clamped = min(MAX_WH_PER_KM, max(MIN_WH_PER_KM, raw_wh_per_km))
        return round(clamped, 2)


if __name__ == "__main__":
    pipeline = EnrichmentPipeline(window_sec=20.0)

    sample_healthy = {
        "schema_version": "1.0",
        "event_type": "ev_battery_telemetry",
        "timestamp_utc": "2026-11-28T09:00:00Z",
        "asset_id": "EV_041",
        "vehicle_model": "Tata Nexon EV",
        "battery_capacity_kwh": 40.5,
        "battery": {
            "state_of_charge_pct": 78.0,
            "state_of_health_pct": 97.5,
            "battery_voltage": 340.1,
            "battery_current_amp": 16.5,
            "battery_temp_avg_c": 32.0,
            "battery_temp_max_c": 33.4,
        },
        "charging": {"is_charging": False, "charging_station_id": None, "charging_power_kw": 0.0},
        "cooling": {"battery_coolant_inlet_temp_c": 28.5, "battery_coolant_outlet_temp_c": 31.3},
        "location": {
            "latitude": 12.9569,
            "longitude": 77.7011,
            "speed_kmh": 38.0,
            "heading_deg": 65.0,
            "remaining_route_km": 14.5,
        },
    }

    sample_out_of_bounds = {
        **sample_healthy,
        "asset_id": "EV_999",
        "location": {**sample_healthy["location"], "latitude": 13.55, "longitude": 77.70},
    }

    sample_non_ev = {
        "event_type": "generic_gps_ping",
        "device_id": "TRUCK_01",
        "lat": 12.95,
        "lon": 77.60,
    }

    sample_range_deficit = {
        **sample_healthy,
        "asset_id": "EV_044",
        "timestamp_utc": "2026-11-28T09:00:01Z",
        "battery": {
            **sample_healthy["battery"],
            "state_of_charge_pct": 18.0,
            "state_of_health_pct": 94.0,
            "battery_voltage": 313.0,
            "battery_current_amp": 28.0,
        },
        "location": {
            **sample_healthy["location"],
            "latitude": 12.9166,
            "longitude": 77.6101,
            "speed_kmh": 44.0,
            "remaining_route_km": 62.0,
        },
    }

    sample_thermal_critical = {
        **sample_healthy,
        "asset_id": "EV_042",
        "timestamp_utc": "2026-11-28T09:00:02Z",
        "battery": {
            **sample_healthy["battery"],
            "state_of_charge_pct": 63.0,
            "battery_temp_avg_c": 46.2,
            "battery_temp_max_c": 49.1,
        },
        "cooling": {
            "battery_coolant_inlet_temp_c": 36.0,
            "battery_coolant_outlet_temp_c": 44.8,
        },
    }

    print("=== transform_enrichment.py smoke test ===")
    print("Out-of-bounds rejected:", pipeline.process(sample_out_of_bounds) is None)
    print("Non-EV rejected:", pipeline.process(sample_non_ev) is None)
    for label, payload in (
        ("EV_041 healthy", sample_healthy),
        ("EV_044 range deficit", sample_range_deficit),
        ("EV_042 thermal critical", sample_thermal_critical),
    ):
        result = pipeline.process(payload)
        print(f"\n[{label}]")
        print(json.dumps(result, indent=2))
