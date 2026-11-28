"""Tests for the VoltGrid Autopilot dispatcher (charge/temperature based dispatch)."""

from __future__ import annotations

from typing import Any

import pytest

from backend import autopilot as ap
from backend.autopilot import Autopilot, AutopilotDecision, decide_action
from simulator.config import CHARGING_HUBS_BY_ID


def make_enriched(
    fleet_state: str = "ON_ROUTE",
    soc: float = 55.0,
    remaining_km: float = 5.0,
    effective_range_km: float = 120.0,
    is_charging: bool = False,
    lat: float = 12.95,
    lon: float = 77.61,
) -> dict[str, Any]:
    return {
        "fleet_state": fleet_state,
        "battery": {
            "state_of_charge_pct": soc,
            "state_of_health_pct": 97.0,
            "battery_temp_max_c": 36.0,
        },
        "charging": {"is_charging": is_charging},
        "location": {
            "latitude": lat,
            "longitude": lon,
            "remaining_route_km": remaining_km,
        },
        "effective_range_km": effective_range_km,
        "battery_capacity_kwh": 40.5,
        "wh_per_km_rolling": 145.0,
    }


@pytest.fixture(autouse=True)
def _autopilot_enabled():
    ap.set_enabled(True)
    yield
    ap.set_enabled(True)


class TestDecideAction:
    def test_no_action_for_empty_payload(self):
        assert decide_action("EV_041", {}) is None

    def test_no_action_when_healthy(self):
        assert decide_action("EV_041", make_enriched()) is None

    def test_no_action_while_rerouting_or_charging(self):
        assert decide_action("EV_041", make_enriched(fleet_state="REROUTING")) is None
        assert decide_action("EV_041", make_enriched(fleet_state="CHARGING", is_charging=True)) is None
        assert decide_action("EV_041", make_enriched(fleet_state="ON_ROUTE", is_charging=True)) is None

    def test_no_action_when_parked_at_hub_with_full_pack(self, monkeypatch):
        # Just charged at a hub (pack >= 78%): dispatching to the same hub adds
        # nothing and would only rebuild the route.
        monkeypatch.setattr(ap, "nearest_hub_distance_km", lambda lat, lon: 0.2)
        e = make_enriched(soc=82.0, remaining_km=40.0, effective_range_km=30.0)
        e["projected_arrival_soc_pct"] = 5.0  # trip still infeasible...
        assert decide_action("EV_041", e) is None  # ...but charging cannot add more
        monkeypatch.setattr(ap, "nearest_hub_distance_km", lambda lat, lon: 3.0)
        assert decide_action("EV_041", e) is not None  # en route, away from hubs -> act

    def test_range_deficit_picks_best_hub(self):
        decision = decide_action(
            "EV_044",
            make_enriched(fleet_state="CRITICAL_RANGE", soc=12.0, remaining_km=18.0, effective_range_km=8.0),
        )
        assert decision is not None
        assert decision.action == "REROUTE_TO_CHARGER"
        assert decision.target_hub_id in CHARGING_HUBS_BY_ID
        assert "Range deficit" in decision.reason

    def test_watch_state_triggers_dispatch_when_below_reserve(self):
        decision = decide_action("EV_043", make_enriched(fleet_state="WATCH", soc=18.0, remaining_km=12.0))
        assert decision is not None
        assert decision.target_hub_id in CHARGING_HUBS_BY_ID
        assert "Low battery" in decision.reason

    def test_finishes_trip_first_when_arrival_above_reserve(self):
        # At 22% SoC with 3 km left, projected arrival is ~20.5% (>= 15% reserve), so finish first
        decision = decide_action("EV_043", make_enriched(fleet_state="WATCH", soc=22.0, remaining_km=3.0))
        assert decision is None

    def test_escape_floor_dispatches_when_post_delivery_margin_thin(self, monkeypatch):
        from backend import live_routes

        live_routes.clear_routes()
        live_routes.set_route(
            "EV_041", [(12.95, 77.61), (12.96, 77.63)], dest=(12.96, 77.63), target_hub_id=None
        )
        monkeypatch.setattr(ap, "nearest_hub_distance_km", lambda lat, lon: 30.0)
        try:
            # Escape to the nearest hub from the dock costs ~11% SoC.
            e = make_enriched()
            e["projected_arrival_soc_pct"] = 18.5  # above 15% reserve...
            decision = decide_action("EV_041", e)  # ...but only 7.4% escape margin (< 8%)
            assert decision is not None
            assert "escape margin" in decision.reason

            e["projected_arrival_soc_pct"] = 20.0  # 8.9% escape margin -> finish first
            assert decide_action("EV_041", e) is None
        finally:
            live_routes.clear_routes()

    def test_thermal_critical_picks_nearest_hub(self):
        decision = decide_action(
            "EV_042",
            make_enriched(fleet_state="CRITICAL_THERMAL", soc=40.0, lat=12.9784, lon=77.6408),
        )
        assert decision is not None
        assert decision.target_hub_id in CHARGING_HUBS_BY_ID
        assert "Thermal" in decision.reason

    def test_thermal_watch_dispatches_for_cooling_not_range(self):
        payload = make_enriched(fleet_state="WATCH", soc=60.0, remaining_km=5.0, effective_range_km=150.0)
        payload["battery"]["battery_temp_max_c"] = 46.5
        decision = decide_action("EV_042", payload)
        assert decision is not None
        assert "Thermal" in decision.reason

    def test_no_action_for_plain_watch_with_healthy_metrics(self):
        payload = make_enriched(fleet_state="WATCH", soc=60.0, remaining_km=5.0, effective_range_km=150.0)
        # A WATCH with no thermal issue and no range deficit should not dispatch
        # (matches classify_fleet_state: this combination is not reachable, but
        # the decision function must stay conservative).
        decision = decide_action("EV_041", payload)
        assert decision is None

    def test_silent_on_unusable_location(self):
        payload = make_enriched(fleet_state="CRITICAL_RANGE")
        del payload["location"]["latitude"]
        assert decide_action("EV_041", payload) is None


class TestAutopilotRunner:
    def test_dispatch_called_and_decision_returned(self):
        calls: list[AutopilotDecision] = []
        runner = Autopilot(dispatch=lambda d: calls.append(d) or True, cooldown_sec=60.0)
        payload = make_enriched(fleet_state="CRITICAL_RANGE", soc=10.0, remaining_km=20.0, effective_range_km=5.0)

        decision = runner.on_telemetry("EV_044", payload)
        assert decision is not None
        assert len(calls) == 1

        # Cooldown suppresses immediate re-dispatch
        assert runner.on_telemetry("EV_044", payload) is None
        assert len(calls) == 1

    def test_disabled_autopilot_never_dispatches(self):
        calls: list[AutopilotDecision] = []
        runner = Autopilot(dispatch=lambda d: calls.append(d) or True, cooldown_sec=0.0)
        ap.set_enabled(False)
        payload = make_enriched(fleet_state="CRITICAL_RANGE", soc=10.0, remaining_km=20.0, effective_range_km=5.0)
        assert runner.on_telemetry("EV_044", payload) is None
        assert calls == []

    def test_dispatch_failure_is_swallowed(self):
        def _boom(_d: AutopilotDecision) -> bool:
            raise RuntimeError("kafka down")

        runner = Autopilot(dispatch=_boom, cooldown_sec=0.0)
        payload = make_enriched(fleet_state="CRITICAL_RANGE", soc=10.0, remaining_km=20.0, effective_range_km=5.0)
        assert runner.on_telemetry("EV_044", payload) is None

    def test_failed_dispatch_allows_retry(self):
        attempts: list[AutopilotDecision] = []
        runner = Autopilot(dispatch=lambda d: attempts.append(d) and False or False, cooldown_sec=60.0)
        payload = make_enriched(fleet_state="CRITICAL_RANGE", soc=10.0, remaining_km=20.0, effective_range_km=5.0)
        assert runner.on_telemetry("EV_044", payload) is None
        assert runner.on_telemetry("EV_044", payload) is None
        assert len(attempts) == 2  # cooldown only applies after a successful dispatch

    def test_first_dispatch_works_from_a_fresh_monotonic_epoch(self, monkeypatch):
        # Regression: time.monotonic() starts near 0 on freshly booted CI VMs;
        # an asset that was never dispatched must not look "inside cooldown".
        monkeypatch.setattr("backend.autopilot.time.monotonic", lambda: 3.0)
        calls: list[AutopilotDecision] = []
        runner = Autopilot(dispatch=lambda d: calls.append(d) or True, cooldown_sec=60.0)
        payload = make_enriched(fleet_state="CRITICAL_RANGE", soc=10.0, remaining_km=20.0, effective_range_km=5.0)
        assert runner.on_telemetry("EV_044", payload) is not None
        assert len(calls) == 1
