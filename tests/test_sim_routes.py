"""Unit tests for simulator route math and the vehicle state machine."""

import threading

import pytest

from condense_pipeline.transform_enrichment import normalize_ev_payload
from simulator.config import CHARGING_HUBS_BY_ID
from simulator.ev_telemetry_sim import VehicleSimState, _stable_asset_phase
from simulator.routes_blr import (
    DELIVERY_DESTINATIONS,
    VEHICLE_PROFILES,
    compute_bearing_deg,
    compute_segment_lengths_km,
    generate_detour_waypoints,
    haversine_km,
    interpolate_along_route,
)

WAYPOINTS = [(12.9000, 77.6000), (12.9100, 77.6000), (12.9100, 77.6200)]


class TestRouteMath:
    def test_haversine_known_distance(self):
        # ~1 degree of latitude is about 111.2 km on a spherical earth
        dist = haversine_km(12.0, 77.0, 13.0, 77.0)
        assert dist == pytest.approx(111.2, abs=1.0)

    def test_haversine_zero_for_same_point(self):
        assert haversine_km(12.95, 77.61, 12.95, 77.61) == 0.0

    def test_bearing_cardinal_directions(self):
        assert compute_bearing_deg(12.9, 77.6, 13.0, 77.6) == pytest.approx(0.0, abs=0.5)  # north
        assert compute_bearing_deg(12.9, 77.6, 12.9, 77.7) == pytest.approx(90.0, abs=0.5)  # east
        assert compute_bearing_deg(13.0, 77.6, 12.9, 77.6) == pytest.approx(180.0, abs=0.5)  # south

    def test_segment_lengths(self):
        segs = compute_segment_lengths_km(WAYPOINTS)
        assert len(segs) == 2
        assert segs[0] == pytest.approx(haversine_km(*WAYPOINTS[0], *WAYPOINTS[1]), abs=0.001)
        assert all(s > 0 for s in segs)

    def test_segment_lengths_empty_for_single_point(self):
        assert compute_segment_lengths_km([(12.9, 77.6)]) == []

    def test_interpolate_midpoint(self):
        segs = compute_segment_lengths_km(WAYPOINTS)
        lat, lon, heading, remaining = interpolate_along_route(WAYPOINTS, segs, 0, segs[0] / 2)
        assert lat == pytest.approx(12.9050, abs=0.001)
        assert lon == pytest.approx(77.6000, abs=0.001)
        assert heading == pytest.approx(0.0, abs=1.0)  # heading north
        assert remaining > 0

    def test_interpolate_at_route_end(self):
        segs = compute_segment_lengths_km(WAYPOINTS)
        _, _, _, remaining = interpolate_along_route(WAYPOINTS, segs, 1, segs[1])
        assert remaining == pytest.approx(0.0, abs=0.01)

    def test_generate_detour_waypoints_shape_and_bounds(self):
        pts = generate_detour_waypoints((12.93, 77.58), (12.845, 77.66), num_intermediate=6)
        assert len(pts) == 8
        assert pts[0] == (12.93, 77.58)
        assert pts[-1] == (12.845, 77.66)
        for lat, lon in pts:
            assert 12.80 <= lat <= 13.20
            assert 77.45 <= lon <= 77.80


class TestVehicleSimState:
    def test_step_emits_valid_contract_payload(self):
        state = VehicleSimState(profile=VEHICLE_PROFILES["EV_041"])
        event = state.step(1.0)
        assert event["schema_version"] == "1.0"
        assert event["event_type"] == "ev_battery_telemetry"
        assert event["asset_id"] == "EV_041"
        # The simulator's output must satisfy the Condense ingestion contract
        assert normalize_ev_payload(event) is not None

    def test_reset_to_profile_restores_initial_values(self):
        profile = VEHICLE_PROFILES["EV_044"]
        state = VehicleSimState(profile=profile)
        for _ in range(5):
            state.step(1.0)
        state.reset_to_profile()
        assert state.soc_pct == profile.initial_soc_pct
        assert state.mode == "DRIVING"
        assert state.segment_idx == 0

    def test_reroute_to_unknown_hub_fails_cleanly(self):
        state = VehicleSimState(profile=VEHICLE_PROFILES["EV_044"])
        assert state.reroute_to_hub("HUB_XYZ") is False
        assert state.mode == "DRIVING"

    def test_reroute_to_known_hub_switches_mode(self):
        state = VehicleSimState(profile=VEHICLE_PROFILES["EV_044"])
        with pytest.MonkeyPatch.context() as mp:
            mp.setattr(
                "backend.charger_router.get_osrm_street_route",
                lambda *a: [(12.93, 77.58), (12.89, 77.62), (12.8452, 77.6602)],
            )
            assert state.reroute_to_hub("HUB_04") is True
        assert state.mode == "REROUTING"
        assert state.target_hub_id == "HUB_04"

    def test_advance_route_does_not_hang_on_zero_length_segments(self):
        state = VehicleSimState(profile=VEHICLE_PROFILES["EV_045"])
        state.segment_lengths = [0.0, 0.0, 0.0]

        done = threading.Event()

        def _run():
            state._advance_route(1.0)
            done.set()

        worker = threading.Thread(target=_run, daemon=True)
        worker.start()
        worker.join(timeout=5.0)
        assert done.is_set(), "_advance_route hung on zero-length segments"

    def test_advance_route_consumes_distance_across_segments(self):
        state = VehicleSimState(profile=VEHICLE_PROFILES["EV_045"])
        state.segment_idx = 0
        state.segment_progress_km = 0.0
        total = sum(state.segment_lengths)
        state._advance_route(total * 0.5)
        progressed = state.segment_idx > 0 or state.segment_progress_km > 0
        assert progressed

    def test_route_end_stops_at_delivery_instead_of_wrapping(self):
        state = VehicleSimState(profile=VEHICLE_PROFILES["EV_045"])
        first = (state.current_lat, state.current_lon)
        state._advance_route(1e9)
        assert state.mission_complete is True
        assert state.segment_idx == len(state.segment_lengths) - 1
        last = state.current_waypoints[-1]
        lat, lon, _, _ = interpolate_along_route(
            state.current_waypoints,
            state.segment_lengths,
            state.segment_idx,
            state.segment_progress_km,
        )
        assert (lat, lon) == last
        assert (lat, lon) != first

    def test_next_mission_starts_from_delivery_spot(self):
        state = VehicleSimState(profile=VEHICLE_PROFILES["EV_041"])
        prev_dest = state.current_dest
        state._advance_route(1e9)
        spot = interpolate_along_route(
            state.current_waypoints,
            state.segment_lengths,
            state.segment_idx,
            state.segment_progress_km,
        )[:2]
        # Mirror the production tick: position is refreshed at the delivery end
        state.current_lat, state.current_lon = spot
        dests = {wp for _, wp in DELIVERY_DESTINATIONS}

        state.step(1.0)  # chains the next mission from the delivery spot to another destination

        assert state.mission_count == 1
        assert state.mission_complete is False
        assert state.mode == "DRIVING"
        assert state.extra_remaining_km == 0.0
        assert state.current_waypoints[0] == spot
        assert state.current_dest in dests
        assert state.current_dest != prev_dest

    def test_reset_to_profile_restores_mission_fields(self):
        state = VehicleSimState(profile=VEHICLE_PROFILES["EV_041"])
        state._advance_route(1e9)
        state.step(1.0)
        state.reset_to_profile()
        assert state.mission_count == 0
        assert state.mission_complete is False
        assert state.current_dest == state.profile.waypoints[-1]
        assert state.extra_remaining_km == state.profile.extra_remaining_km


class TestPreJobChargeGate:
    """The pre-job feasibility detour is autopilot behaviour and its projection
    must match the pack's accelerated drain (DRAIN_ACCEL)."""

    @staticmethod
    def _chain(state: VehicleSimState) -> None:
        state._advance_route(1e9)
        spot = interpolate_along_route(
            state.current_waypoints,
            state.segment_lengths,
            state.segment_idx,
            state.segment_progress_km,
        )[:2]
        state.current_lat, state.current_lon = spot
        state.step(1.0)

    def test_pre_job_projection_is_drain_aware(self, monkeypatch):
        # ~15 km leg at 30% SoC: physics projection says 24% on arrival (fine),
        # but the pack drains 3x faster -> the van would arrive below the floor.
        monkeypatch.setattr(
            "backend.charger_router.get_osrm_street_route",
            lambda *a: [(12.95, 77.61), (12.95, 77.76)],
        )
        state = VehicleSimState(profile=VEHICLE_PROFILES["EV_041"])
        state.soc_pct = 30.0
        self._chain(state)
        assert state.mode == "REROUTING"
        assert state.target_hub_id is not None
        # The delivery destination survives the detour (route/dock sync): after
        # charging the van resumes to the dock, not to the hub.
        hub = CHARGING_HUBS_BY_ID[state.target_hub_id]
        assert state.current_dest != (hub.latitude, hub.longitude)

    def test_pre_job_reroute_respects_autopilot_off(self, monkeypatch):
        monkeypatch.setattr(
            "backend.charger_router.get_osrm_street_route",
            lambda *a: [(12.95, 77.61), (12.95, 77.76)],
        )
        monkeypatch.setattr("simulator.ev_telemetry_sim._autopilot_enabled", lambda: False)
        state = VehicleSimState(profile=VEHICLE_PROFILES["EV_041"])
        state.soc_pct = 30.0
        self._chain(state)
        # With Auto off the operator is in charge: no silent auto-detour.
        assert state.mode == "DRIVING"
        assert state.target_hub_id is None


def test_stable_asset_phase_is_deterministic():
    assert _stable_asset_phase("EV_041") == _stable_asset_phase("EV_041")
    assert 0 <= _stable_asset_phase("EV_041") <= 6
    # hash() randomization must not leak into the simulator
    assert _stable_asset_phase("EV_042") == sum(ord(c) for c in "EV_042") % 7


def test_step_emits_traversed_turn_through_normalization():
    state = VehicleSimState(profile=VEHICLE_PROFILES["EV_044"])
    state.current_waypoints = [(12.95, 77.60), (12.9501, 77.60), (12.9501, 77.601)]
    state.segment_lengths = compute_segment_lengths_km(state.current_waypoints)
    state.segment_idx = 0
    state.segment_progress_km = 0
    state.current_lat, state.current_lon = state.current_waypoints[0]
    event = state.step(1.0)
    path = event["location"]["traversed_path"]
    assert path[0] == (12.95, 77.60)
    assert (12.9501, 77.60) in path
    assert path[-1] == (state.current_lat, state.current_lon)
    normalized = normalize_ev_payload(event)
    assert normalized["location"]["traversed_path"][1] == [12.9501, 77.60]


def test_invalid_traversed_path_is_not_partially_preserved():
    state = VehicleSimState(profile=VEHICLE_PROFILES["EV_044"])
    event = state.step(1.0)
    event["location"]["traversed_path"] = [[12.95, 77.6], [float('nan'), 77.6], [12.96, 77.6]]
    assert "traversed_path" not in normalize_ev_payload(event)["location"]
