"""Predictive thermal detection in the enrichment pipeline: warming trend and
THERMAL_WATCH forecast ETA."""

from __future__ import annotations

import copy

from condense_pipeline.transform_enrichment import EnrichmentPipeline

BASE_PAYLOAD = {
    "schema_version": "1.0",
    "event_type": "ev_battery_telemetry",
    "timestamp_utc": "2026-11-28T09:00:00Z",
    "asset_id": "EV_051",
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


def _payload(ts: str, temp_max: float) -> dict:
    p = copy.deepcopy(BASE_PAYLOAD)
    p["timestamp_utc"] = ts
    p["battery"]["battery_temp_max_c"] = temp_max
    p["battery"]["battery_temp_avg_c"] = temp_max - 1.5
    return p


class TestThermalForecast:
    def test_warming_trend_yields_watch_eta(self):
        pipe = EnrichmentPipeline()
        first = pipe.process(_payload("2026-11-28T09:00:00Z", 38.0))
        second = pipe.process(_payload("2026-11-28T09:01:00Z", 40.0))
        assert first is not None and second is not None
        # +2.0 °C/min over the window -> (42.0 - 40.0) / 2.0 = 1.0 min to WATCH
        assert second["temp_trend_c_per_min"] > 1.5
        assert second["thermal_watch_eta_min"] is not None
        assert abs(second["thermal_watch_eta_min"] - 1.0) < 0.3

    def test_cooling_or_flat_trend_has_no_eta(self):
        pipe = EnrichmentPipeline()
        pipe.process(_payload("2026-11-28T09:00:00Z", 38.0))
        second = pipe.process(_payload("2026-11-28T09:01:00Z", 37.0))
        assert second is not None
        assert second["temp_trend_c_per_min"] < 0.0
        assert second["thermal_watch_eta_min"] is None

    def test_reset_asset_clears_temp_history(self):
        pipe = EnrichmentPipeline()
        pipe.process(_payload("2026-11-28T09:00:00Z", 38.0))
        pipe.reset_asset("EV_051")
        second = pipe.process(_payload("2026-11-28T09:02:00Z", 41.0))
        assert second is not None
        assert second["temp_trend_c_per_min"] == 0.0  # history was cleared
        assert second["thermal_watch_eta_min"] is None

    def test_charge_policy_fields_survive_normalization(self):
        pipe = EnrichmentPipeline()
        p = _payload("2026-11-28T09:00:00Z", 38.0)
        p["charging"] = {
            "is_charging": True,
            "charging_station_id": "HUB_01",
            "charging_power_kw": 50.0,
            "target_soc_pct": 57.5,
            "thermal_gated": True,
        }
        out = pipe.process(p)
        assert out is not None
        assert out["charging"]["target_soc_pct"] == 57.5
        assert out["charging"]["thermal_gated"] is True
