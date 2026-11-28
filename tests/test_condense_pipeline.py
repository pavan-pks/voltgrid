"""Unit tests for the Condense pipeline: normalization, enrichment, and alert rules."""

import math

import pytest

from condense_pipeline.alert_rules import AlertEvaluator, evaluate_alerts
from condense_pipeline.transform_enrichment import (
    DEFAULT_WH_PER_KM,
    EnrichmentPipeline,
    classify_fleet_state,
    is_valid_bengaluru_coords,
    normalize_ev_payload,
)


def make_raw(**overrides):
    """Build a valid raw ev_battery_telemetry payload with sensible defaults."""
    payload = {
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
        "cooling": {
            "battery_coolant_inlet_temp_c": 28.5,
            "battery_coolant_outlet_temp_c": 31.3,
        },
        "location": {
            "latitude": 12.9569,
            "longitude": 77.7011,
            "speed_kmh": 38.0,
            "heading_deg": 65.0,
            "remaining_route_km": 14.5,
        },
    }
    for key, value in overrides.items():
        if isinstance(value, dict) and isinstance(payload.get(key), dict):
            payload[key] = {**payload[key], **value}
        else:
            payload[key] = value
    return payload


# ---------------------------------------------------------------------------
# normalize_ev_payload
# ---------------------------------------------------------------------------

class TestNormalizeEvPayload:
    def test_valid_payload_round_trips(self):
        normalized = normalize_ev_payload(make_raw())
        assert normalized is not None
        assert normalized["asset_id"] == "EV_041"
        assert normalized["battery"]["state_of_charge_pct"] == 78.0
        assert normalized["location"]["latitude"] == 12.9569

    def test_rejects_non_dict(self):
        assert normalize_ev_payload("junk") is None
        assert normalize_ev_payload(None) is None

    def test_rejects_wrong_event_type(self):
        assert normalize_ev_payload(make_raw(event_type="generic_gps_ping")) is None

    def test_accepts_missing_event_type(self):
        payload = make_raw()
        del payload["event_type"]
        assert normalize_ev_payload(payload) is not None

    def test_rejects_blank_asset_id(self):
        assert normalize_ev_payload(make_raw(asset_id="  ")) is None
        assert normalize_ev_payload(make_raw(asset_id=42)) is None

    def test_rejects_out_of_bengaluru_coords(self):
        assert normalize_ev_payload(make_raw(location={"latitude": 13.55, "longitude": 77.70})) is None
        assert normalize_ev_payload(make_raw(location={"latitude": 12.95, "longitude": 78.5})) is None

    def test_rejects_non_finite_coords(self):
        assert normalize_ev_payload(make_raw(location={"latitude": float("nan"), "longitude": 77.7})) is None
        assert normalize_ev_payload(make_raw(location={"latitude": 12.95, "longitude": float("inf")})) is None

    def test_rejects_invalid_soc_soh_capacity(self):
        assert normalize_ev_payload(make_raw(battery={"state_of_charge_pct": 120.0})) is None
        assert normalize_ev_payload(make_raw(battery={"state_of_health_pct": 0.0})) is None
        assert normalize_ev_payload(make_raw(battery_capacity_kwh=0.0)) is None

    def test_rejects_negative_speed_or_remaining(self):
        assert normalize_ev_payload(make_raw(location={"speed_kmh": -5.0})) is None
        assert normalize_ev_payload(make_raw(location={"remaining_route_km": -1.0})) is None

    def test_rejects_missing_required_numbers(self):
        payload = make_raw()
        del payload["battery"]["battery_voltage"]
        assert normalize_ev_payload(payload) is None

    def test_normalizes_heading_modulo_360(self):
        normalized = normalize_ev_payload(make_raw(location={"heading_deg": 450.0}))
        assert normalized is not None
        assert normalized["location"]["heading_deg"] == 90.0

    def test_charging_station_id_coerced_to_string(self):
        normalized = normalize_ev_payload(make_raw(charging={"charging_station_id": 123}))
        assert normalized is not None
        assert normalized["charging"]["charging_station_id"] == "123"


def test_is_valid_bengaluru_coords_bounds():
    assert is_valid_bengaluru_coords(12.80, 77.45)
    assert is_valid_bengaluru_coords(13.20, 77.80)
    assert not is_valid_bengaluru_coords(12.79, 77.6)
    assert not is_valid_bengaluru_coords(12.95, 77.81)
    assert not is_valid_bengaluru_coords(float("nan"), 77.6)


# ---------------------------------------------------------------------------
# EnrichmentPipeline
# ---------------------------------------------------------------------------

class TestEnrichmentPipeline:
    def test_window_sec_validation(self):
        with pytest.raises(ValueError):
            EnrichmentPipeline(window_sec=5.0)
        with pytest.raises(ValueError):
            EnrichmentPipeline(window_sec=60.0)
        EnrichmentPipeline(window_sec=20.0)  # ok

    def test_enriched_field_formulas(self):
        pipeline = EnrichmentPipeline(window_sec=20.0)
        enriched = pipeline.process(make_raw())
        assert enriched is not None
        # power_kw = V * A / 1000
        assert enriched["power_kw"] == round((340.1 * 16.5) / 1000.0, 3)
        # coolant_delta_c = outlet - inlet
        assert enriched["coolant_delta_c"] == round(31.3 - 28.5, 2)
        # usable_energy_kwh = capacity * soh% * soc%
        expected_usable = round(40.5 * 0.975 * 0.78, 3)
        assert enriched["usable_energy_kwh"] == expected_usable
        # default rolling consumption while the window is still small
        assert enriched["wh_per_km_rolling"] == DEFAULT_WH_PER_KM
        expected_range = round((expected_usable * 1000.0) / DEFAULT_WH_PER_KM, 2)
        assert enriched["effective_range_km"] == expected_range
        expected_ratio = round(min(1.0, expected_range / 14.5), 4)
        assert enriched["reachable_ratio"] == expected_ratio
        assert enriched["fleet_state"] in (
            "HEALTHY", "WATCH", "CRITICAL_RANGE", "CRITICAL_THERMAL", "CHARGING", "REROUTING",
        )

    def test_rolling_wh_per_km_computes_from_moving_samples(self):
        pipeline = EnrichmentPipeline(window_sec=20.0)
        wh_per_km = None
        for i in range(6):
            raw = make_raw(
                timestamp_utc=f"2026-11-28T09:00:0{i}Z",
                battery={"battery_voltage": 340.0, "battery_current_amp": 20.0},
                location={"speed_kmh": 40.0},
            )
            enriched = pipeline.process(raw)
            wh_per_km = enriched["wh_per_km_rolling"]
        # 340 V * 20 A = 6.8 kW at 40 km/h -> 170 Wh/km
        assert wh_per_km == pytest.approx(170.0, abs=1.0)

    def test_rolling_wh_per_km_defaults_when_stationary(self):
        pipeline = EnrichmentPipeline(window_sec=20.0)
        for i in range(6):
            raw = make_raw(
                timestamp_utc=f"2026-11-28T09:00:0{i}Z",
                location={"speed_kmh": 0.0},
            )
            enriched = pipeline.process(raw)
            assert enriched["wh_per_km_rolling"] == DEFAULT_WH_PER_KM

    def test_rolling_wh_per_km_clamped_to_bounds(self):
        pipeline = EnrichmentPipeline(window_sec=20.0)
        # Absurd power draw at low speed must clamp at MAX_WH_PER_KM (450)
        for i in range(6):
            raw = make_raw(
                timestamp_utc=f"2026-11-28T09:00:0{i}Z",
                battery={"battery_voltage": 400.0, "battery_current_amp": 500.0},
                location={"speed_kmh": 10.0},
            )
            enriched = pipeline.process(raw)
        assert enriched["wh_per_km_rolling"] <= 450.0

    def test_rejects_out_of_bounds_events(self):
        pipeline = EnrichmentPipeline(window_sec=20.0)
        assert pipeline.process(make_raw(location={"latitude": 13.9, "longitude": 77.6})) is None

    def test_reset_asset_clears_state(self):
        pipeline = EnrichmentPipeline(window_sec=20.0)
        pipeline.set_rerouting("EV_041", True)
        pipeline.reset_asset("EV_041")
        enriched = pipeline.process(make_raw())
        assert enriched["fleet_state"] != "REROUTING"


# ---------------------------------------------------------------------------
# classify_fleet_state
# ---------------------------------------------------------------------------

def _classify(**overrides):
    base = dict(
        is_charging=False,
        is_rerouting=False,
        temp_avg_c=32.0,
        temp_max_c=33.0,
        coolant_delta_c=2.5,
        reachable_ratio=1.0,
        soc_pct=78.0,
        effective_range_km=120.0,
        remaining_route_km=14.5,
    )
    base.update(overrides)
    return classify_fleet_state(**base)


class TestClassifyFleetState:
    def test_healthy(self):
        assert _classify() == "HEALTHY"

    def test_plan_in_progress_wins_over_critical(self):
        # The executing plan outranks the triggering condition: re-dispatching a
        # van that is already charging / heading to a charger only churns routes.
        assert _classify(temp_max_c=49.0, is_charging=True, reachable_ratio=0.2) == "CHARGING"
        assert _classify(temp_max_c=49.0, is_rerouting=True, reachable_ratio=0.2) == "REROUTING"

    def test_critical_range(self):
        assert _classify(reachable_ratio=0.5) == "CRITICAL_RANGE"
        assert _classify(soc_pct=10.0, remaining_route_km=80.0, effective_range_km=40.0) == "CRITICAL_RANGE"

    def test_charging_and_rerouting(self):
        assert _classify(is_charging=True) == "CHARGING"
        assert _classify(is_rerouting=True) == "REROUTING"

    def test_watch_thresholds(self):
        assert _classify(temp_max_c=43.0) == "WATCH"
        assert _classify(coolant_delta_c=6.0) == "WATCH"
        assert _classify(soc_pct=18.0) == "WATCH"
        assert _classify(reachable_ratio=0.95) == "WATCH"


# ---------------------------------------------------------------------------
# alert_rules
# ---------------------------------------------------------------------------

def make_enriched(**overrides):
    record = {
        "timestamp_utc": "2026-11-28T09:05:00Z",
        "asset_id": "EV_041",
        "fleet_state": "HEALTHY",
        "coolant_delta_c": 2.8,
        "effective_range_km": 212.5,
        "reachable_ratio": 1.0,
        "wh_per_km_rolling": 145.0,
        "battery": {
            "state_of_charge_pct": 78.0,
            "battery_temp_avg_c": 32.0,
            "battery_temp_max_c": 33.4,
        },
        "charging": {"is_charging": False},
        "location": {"remaining_route_km": 14.5},
    }
    for key, value in overrides.items():
        if isinstance(value, dict) and isinstance(record.get(key), dict):
            record[key] = {**record[key], **value}
        else:
            record[key] = value
    return record


class TestEvaluateAlerts:
    def test_healthy_produces_no_alerts(self):
        assert evaluate_alerts(make_enriched()) == []

    def test_range_watch(self):
        alerts = evaluate_alerts(make_enriched(reachable_ratio=0.92, fleet_state="WATCH"))
        assert len(alerts) == 1
        assert alerts[0]["alert_type"] == "RANGE_DEFICIT"
        assert alerts[0]["severity"] == "WATCH"

    def test_range_critical(self):
        alerts = evaluate_alerts(
            make_enriched(reachable_ratio=0.69, fleet_state="CRITICAL_RANGE")
        )
        assert len(alerts) == 1
        assert alerts[0]["alert_type"] == "RANGE_DEFICIT"
        assert alerts[0]["severity"] == "CRITICAL"
        assert alerts[0]["alert_id"]  # deterministic id present

    def test_thermal_watch_and_critical(self):
        watch = evaluate_alerts(make_enriched(coolant_delta_c=6.1))
        assert [a["alert_type"] for a in watch] == ["THERMAL_SURGE"]
        assert watch[0]["severity"] == "WATCH"

        crit = evaluate_alerts(make_enriched(coolant_delta_c=8.8))
        assert [a["alert_type"] for a in crit] == ["THERMAL_SURGE"]
        assert crit[0]["severity"] == "CRITICAL"

    def test_both_alert_types_can_fire(self):
        alerts = evaluate_alerts(
            make_enriched(coolant_delta_c=9.0, reachable_ratio=0.5)
        )
        assert {a["alert_type"] for a in alerts} == {"THERMAL_SURGE", "RANGE_DEFICIT"}

    def test_range_alert_suppressed_while_charging(self):
        alerts = evaluate_alerts(
            make_enriched(reachable_ratio=0.3, charging={"is_charging": True})
        )
        assert alerts == []


class TestAlertEvaluator:
    def test_emits_once_then_suppresses_duplicates(self):
        evaluator = AlertEvaluator()
        record = make_enriched(reachable_ratio=0.5)
        first = evaluator.evaluate(record)
        assert len(first) == 1
        assert evaluator.evaluate(record) == []

    def test_emits_on_severity_change(self):
        evaluator = AlertEvaluator()
        assert len(evaluator.evaluate(make_enriched(reachable_ratio=0.92))) == 1
        upgraded = evaluator.evaluate(make_enriched(reachable_ratio=0.5))
        assert len(upgraded) == 1
        assert upgraded[0]["severity"] == "CRITICAL"

    def test_clears_state_on_recovery(self):
        evaluator = AlertEvaluator()
        assert len(evaluator.evaluate(make_enriched(reachable_ratio=0.5))) == 1
        assert evaluator.evaluate(make_enriched()) == []
        # After recovery, the same condition triggers a fresh alert
        assert len(evaluator.evaluate(make_enriched(reachable_ratio=0.5))) == 1


def test_alert_id_is_deterministic_for_same_event():
    record = make_enriched(reachable_ratio=0.5)
    a = evaluate_alerts(make_enriched(reachable_ratio=0.5))[0]
    b = evaluate_alerts(record)[0]
    assert a["alert_id"] == b["alert_id"]
