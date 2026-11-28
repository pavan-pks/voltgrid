"""Tests for the Dijkstra journey planner (optimal charging-path search)."""

from __future__ import annotations

import itertools
import math

import pytest

from backend.journey_planner import plan_journey
from simulator.config import CHARGING_HUBS, CHARGING_HUBS_BY_ID


def straight_geometry(a, b, c, d):
    return [(a, b), (c, d)]


def make_plan(**kw):
    defaults = dict(
        start_lat=12.950,
        start_lon=77.610,
        dest_lat=12.965,
        dest_lon=77.650,
        soc_pct=80.0,
        usable_kwh=40.5,
        wh_per_km=145.0,
        drain_scale=1.0,
        geometry_fn=straight_geometry,
    )
    defaults.update(kw)
    return plan_journey(**defaults)


class TestDirectPlans:
    def test_feasible_short_trip_is_direct(self):
        plan = make_plan(soc_pct=80.0)
        assert plan.feasible
        assert plan.charge_stops == 0
        assert plan.via_label == "Direct"
        assert plan.states_explored > 0
        assert len(plan.legs) == 1
        assert plan.legs[0].kind == "drive"
        assert plan.legs[0].to_name == "Delivery dock"
        assert plan.direct_feasible is True
        assert plan.total_min == pytest.approx(plan.direct_min)

    def test_direct_reported_infeasible_on_long_trip(self):
        plan = make_plan(dest_lat=13.10, dest_lon=77.78, soc_pct=25.0, drain_scale=3.0)
        assert plan.direct_feasible is False
        assert plan.direct_shortfall_km > 0


class TestChargingPlans:
    def test_infeasible_trip_inserts_charge_stop(self):
        # 3x drain: the trip needs ~31% SoC; starting at 30% a charge stop is
        # the only way through.
        plan = make_plan(soc_pct=30.0, drain_scale=3.0, dest_lat=13.10, dest_lon=77.78)
        assert plan.feasible
        assert plan.charge_stops >= 1
        kinds = [leg.kind for leg in plan.legs]
        assert kinds[0] == "drive"
        assert "charge" in kinds
        assert kinds[-1] == "drive"
        assert kinds[-1] and plan.legs[-1].to_name == "Delivery dock"
        # the charge leg is at a real hub
        charge_legs = [leg for leg in plan.legs if leg.kind == "charge"]
        assert all(leg.hub_id in CHARGING_HUBS_BY_ID for leg in charge_legs)

    def test_charge_leg_energy_bookkeeping(self):
        plan = make_plan(soc_pct=30.0, drain_scale=3.0, dest_lat=13.10, dest_lon=77.78)
        charge = next(leg for leg in plan.legs if leg.kind == "charge")
        assert charge.soc_end_pct > charge.soc_start_pct
        assert charge.charge_min is not None and charge.charge_min > 0
        # SoC flows continuously across consecutive legs.
        for a, b in zip(plan.legs, plan.legs[1:]):
            assert a.soc_end_pct == pytest.approx(b.soc_start_pct, abs=2.1)

    def test_health_aware_partial_charge_wins_when_enough(self):
        """Charging only what the onward leg needs beats topping to 80% on
        time — and pushes less energy through the pack (less wear)."""
        plan = make_plan(soc_pct=30.0, drain_scale=3.0, dest_lat=13.10, dest_lon=77.78)
        assert plan.charge_stops == 1
        charge = next(leg for leg in plan.legs if leg.kind == "charge")
        assert charge.soc_end_pct < 80.0
        assert charge.soc_end_pct >= charge.soc_start_pct + 2.0

    def test_multi_stop_for_extreme_journey(self, monkeypatch):
        """Synthetic hub chain along a 130 km hall: the pack cannot skip any
        hub, so Dijkstra must chain two charging stops."""

        class FakeHub:
            def __init__(self, hub_id, name, lat, lon):
                self.hub_id = hub_id
                self.name = name
                self.latitude = lat
                self.longitude = lon
                self.max_power_kw = 50.0
                self.available_ports = 5

        # 1 km ~ 0.009 deg latitude; the search inflates great-circle by the
        # road factor (1.25), so plan the hall spacing in road-km:
        # start(0) -> A(25 road-km) -> B(87 road-km) -> dest(156 road-km)
        fake_hubs = [
            FakeHub("HUB_A", "Hall Hub A", 12.900 + 20 * 0.009, 77.600),
            FakeHub("HUB_B", "Hall Hub B", 12.900 + 70 * 0.009, 77.600),
        ]
        monkeypatch.setattr("backend.journey_planner.CHARGING_HUBS", fake_hubs)
        plan = plan_journey(
            12.900,
            77.600,
            12.900 + 125 * 0.009,
            77.600,
            soc_pct=30.0,
            usable_kwh=40.5,
            wh_per_km=145.0,
            drain_scale=3.0,
            queue_min_fn=lambda hub: 0.0,
            geometry_fn=straight_geometry,
        )
        assert plan.feasible
        assert plan.charge_stops == 2
        charged_at = [leg.hub_id for leg in plan.legs if leg.kind == "charge"]
        assert charged_at == ["HUB_A", "HUB_B"]

    def test_geometry_attached_to_drive_legs(self):
        plan = make_plan(soc_pct=35.0, drain_scale=3.0, dest_lat=13.05, dest_lon=77.75)
        for leg in plan.legs:
            if leg.kind == "drive":
                assert len(leg.waypoints) >= 2


class TestPlanDirectConsistency:
    def test_plan_never_contradicts_direct_verdict(self):
        """Screenshot bug regression: 'Direct · no charge needed' shown next to
        'falls 0.9 km short'. Quantisation used to round 3% SoC up to 4%, so the
        search claimed a direct run the direct check rejected. The plan verdict
        and the direct verdict must now agree exactly."""
        for soc in (3.0, 3.5, 4.0, 25.0, 55.0):
            plan = make_plan(soc_pct=soc, dest_lat=12.99, dest_lon=77.63)
            if plan.feasible and plan.charge_stops == 0:
                assert plan.direct_feasible is True, soc
            if plan.direct_feasible:
                assert plan.feasible and plan.charge_stops == 0, soc

    def test_low_soc_short_trip_reports_shortfall_not_direct(self):
        plan = make_plan(soc_pct=3.0, dest_lat=12.99, dest_lon=77.63)
        assert plan.direct_feasible is False
        assert plan.direct_shortfall_km > 0
        if plan.charge_stops == 0:
            assert plan.feasible is False


class TestOptimality:
    def test_dijkstra_single_stop_matches_brute_force(self):
        """The chosen charging stop must be the fastest single-stop option."""
        from backend.charger_router import haversine_km
        from backend.journey_planner import (
            ROAD_FACTOR,
            URBAN_SPEED_KMH,
            _charge_min_for,
            _queue_min_for,
        )

        kw = dict(soc_pct=30.0, drain_scale=3.0, dest_lat=13.10, dest_lon=77.78)
        plan = make_plan(**kw)
        assert plan.charge_stops == 1

        wh = 145.0 * 3.0
        usable = 40.5
        start = (12.950, 77.610)
        dest = (13.10, 77.78)
        brute_best = float("inf")
        for hub in CHARGING_HUBS:
            d1 = haversine_km(start[0], start[1], hub.latitude, hub.longitude) * ROAD_FACTOR
            d2 = haversine_km(hub.latitude, hub.longitude, dest[0], dest[1]) * ROAD_FACTOR
            e1 = (d1 * wh / 1000.0) / usable * 100.0
            e2 = (d2 * wh / 1000.0) / usable * 100.0
            if 30.0 - e1 < 1.0:
                continue  # cannot reach this hub
            arrival = 30.0 - e1
            # Health-aware targets: the 80% taper cap, or just enough for the
            # final hop + arrival margin (quantised like the planner's buckets).
            just_enough = min(80.0, math.ceil(max(e2 + 1.0, arrival) / 2.0) * 2.0)
            for target in {80.0, just_enough}:
                if target < e2 + 1.0 or target <= arrival:
                    continue
                t = (
                    d1 / URBAN_SPEED_KMH * 60.0
                    + _charge_min_for(arrival, target, usable, hub)
                    + _queue_min_for(hub)
                    + d2 / URBAN_SPEED_KMH * 60.0
                )
                brute_best = min(brute_best, t)

        assert brute_best < float("inf")
        assert plan.total_min == pytest.approx(brute_best, abs=0.6)

    def test_queue_penalised_hub_loses_to_free_hub(self):
        """Identical geography, but a busy hub must not win on time."""
        free_hub = CHARGING_HUBS_BY_ID["HUB_01"]
        busy_hub = CHARGING_HUBS_BY_ID["HUB_02"]

        def queue_fn(hub):
            return 0.0 if hub.hub_id == free_hub.hub_id else 45.0

        plan = make_plan(
            soc_pct=30.0,
            drain_scale=3.0,
            dest_lat=13.10,
            dest_lon=77.78,
            queue_min_fn=queue_fn,
        )
        charged_at = [leg.hub_id for leg in plan.legs if leg.kind == "charge"]
        assert free_hub.hub_id in charged_at
        assert busy_hub.hub_id not in charged_at
