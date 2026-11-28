"""Tests for the live route store and live-route-aware vehicle detail."""

from __future__ import annotations

from unittest import mock

from fastapi.testclient import TestClient

from backend import live_routes
from backend.main import app
from backend.charger_router import build_split_polylines

client = TestClient(app)


def _telemetry(asset_id: str, lat: float, lon: float, remaining_km: float = 4.0) -> dict:
    return {
        "asset_id": asset_id,
        "battery_capacity_kwh": 40.5,
        "location": {
            "latitude": lat,
            "longitude": lon,
            "speed_kmh": 32.0,
            "heading_deg": 90.0,
            "remaining_route_km": remaining_km,
        },
        "battery": {
            "state_of_charge_pct": 55.0,
            "state_of_health_pct": 97.0,
            "battery_voltage": 360.0,
            "battery_current_amp": 40.0,
            "battery_temp_avg_c": 33.0,
            "battery_temp_max_c": 35.0,
        },
        "cooling": {"battery_coolant_inlet_temp_c": 28.0, "battery_coolant_outlet_temp_c": 31.0},
        "charging": {"is_charging": False, "charging_station_id": None, "charging_power_kw": 0.0},
        "effective_range_km": 90.0,
        "wh_per_km_rolling": 145.0,
        "fleet_state": "ON_ROUTE",
    }


class TestLiveRouteStore:
    def setup_method(self) -> None:
        live_routes.clear_routes()

    def teardown_method(self) -> None:
        live_routes.clear_routes()

    def test_roundtrip_and_rounding(self):
        live_routes.set_route("EV_041", [(12.9500004, 77.61), (12.96, 77.62)], dest=(12.96, 77.62))
        route = live_routes.get_route("EV_041")
        assert route is not None
        assert route.waypoints[0] == (12.95, 77.61)
        assert route.dest == (12.96, 77.62)

    def test_rejects_short_routes(self):
        live_routes.set_route("EV_041", [(12.95, 77.61)])
        assert live_routes.get_route("EV_041") is None

    def test_get_route_returns_a_copy(self):
        live_routes.set_route("EV_041", [(12.95, 77.61), (12.96, 77.62)])
        route = live_routes.get_route("EV_041")
        route.waypoints.append((0.0, 0.0))
        assert len(live_routes.get_route("EV_041").waypoints) == 2

    def test_missing_asset_is_none(self):
        assert live_routes.get_route("EV_999") is None


class TestDetailUsesLiveRoute:
    def setup_method(self) -> None:
        live_routes.clear_routes()

    def teardown_method(self) -> None:
        live_routes.clear_routes()

    def test_polylines_follow_live_route_not_profile_corridor(self):
        # Live route: a chained post-charge leg that is NOT the profile corridor.
        live_routes.set_route(
            "EV_041",
            [(12.950, 77.610), (12.955, 77.620), (12.960, 77.635), (12.965, 77.650)],
            dest=(12.965, 77.650),
        )
        fake = _telemetry("EV_041", 12.950, 77.610)

        with mock.patch("backend.main.get_fleet_snapshot", return_value=[fake]):
            resp = client.get("/api/fleet/EV_041")
        assert resp.status_code == 200
        coords = resp.json()["polylines"]["reachable"]["coordinates"]
        # [lat, lon] pairs: the drawn path starts at the vehicle and follows the live route
        assert coords[0] == [12.950, 77.610]
        assert [12.965, 77.650] in coords

    def test_falls_back_to_profile_corridor_without_live_route(self):
        from simulator.routes_blr import VEHICLE_PROFILES

        profile_start = VEHICLE_PROFILES["EV_041"].waypoints[0]
        fake = _telemetry("EV_041", profile_start[0], profile_start[1])

        with (
            mock.patch("backend.main.get_fleet_snapshot", return_value=[fake]),
            mock.patch(
                "backend.charger_router.get_osrm_street_route",
                return_value=[profile_start, VEHICLE_PROFILES["EV_041"].waypoints[-1]],
            ),
        ):
            resp = client.get("/api/fleet/EV_041")
        assert resp.status_code == 200
        coords = resp.json()["polylines"]["reachable"]["coordinates"]
        assert coords[0] == [profile_start[0], profile_start[1]]


class TestShortRouteSlice:
    def test_two_point_route_is_followed_exactly(self):
        polylines = build_split_polylines(
            current_lat=12.950,
            current_lon=77.610,
            effective_range_km=80.0,
            remaining_corridor_waypoints=[(12.950, 77.610), (12.965, 77.650)],
            recommended_hub=None,
        )
        assert polylines["reachable"]["coordinates"] == [(12.950, 77.610), (12.965, 77.650)]


class TestChargeBranchConditional:
    def setup_method(self) -> None:
        live_routes.clear_routes()

    def teardown_method(self) -> None:
        live_routes.clear_routes()

    def _detail(self, fake: dict, query: str = "") -> dict:
        live_routes.set_route(
            "EV_041",
            [(12.950, 77.610), (12.955, 77.620), (12.960, 77.635), (12.965, 77.650)],
            dest=(12.965, 77.650),
        )
        with mock.patch("backend.main.get_fleet_snapshot", return_value=[fake]):
            resp = client.get(f"/api/fleet/EV_041{query}")
        assert resp.status_code == 200
        return resp.json()["polylines"]

    def test_healthy_vehicle_has_no_charge_branch(self):
        polys = self._detail(_telemetry("EV_041", 12.950, 77.610, remaining_km=4.0))
        assert polys["detour"]["coordinates"] == []
        assert polys["continuation"]["coordinates"] == []
        assert len(polys["reachable"]["coordinates"]) >= 2

    def test_range_deficit_delivery_shows_delivery_path_only(self):
        polys = self._detail(_telemetry("EV_041", 12.950, 77.610, remaining_km=120.0))
        assert len(polys["reachable"]["coordinates"]) >= 2
        assert polys["detour"]["coordinates"] == []
        assert polys["continuation"]["coordinates"] == []

    def test_rerouting_shows_only_charging_path(self):
        t = _telemetry("EV_041", 12.950, 77.610, remaining_km=4.0)
        t["fleet_state"] = "REROUTING"
        polys = self._detail(t)
        assert len(polys["detour"]["coordinates"]) >= 2
        assert polys["reachable"]["coordinates"] == []
        assert polys["shortfall"]["coordinates"] == []

    def test_charging_leg_shows_green_continuation_to_dock(self):
        """Headed to a charger: amber branch to the hub + green leg from the hub
        to the mission dock. Regression: on a reroute the live route ends at the
        hub, and the splitter treated the hub as the destination — suppressing
        the green 'after charging' line exactly when it matters."""
        live_routes.set_route(
            "EV_041",
            [(12.950, 77.610), (12.942, 77.608), (12.9351, 77.6056)],
            dest=(12.965, 77.650),
            target_hub_id="HUB_02",
        )
        t = _telemetry("EV_041", 12.950, 77.610, remaining_km=4.0)
        t["fleet_state"] = "REROUTING"
        straight = [(12.9351, 77.6056), (12.965, 77.650)]
        with (
            mock.patch("backend.main.get_fleet_snapshot", return_value=[t]),
            mock.patch("backend.charger_router.get_osrm_street_route", return_value=straight),
        ):
            body = client.get("/api/fleet/EV_041").json()
        polys = body["polylines"]
        assert polys["reachable"]["coordinates"] == []
        assert len(polys["detour"]["coordinates"]) >= 2
        cont = polys["continuation"]["coordinates"]
        assert len(cont) >= 2
        dock = cont[-1]
        assert abs(dock[0] - 12.965) < 1e-3 and abs(dock[1] - 77.650) < 1e-3

    def test_hub_preview_forces_charge_branch(self):
        polys = self._detail(_telemetry("EV_041", 12.950, 77.610, remaining_km=4.0), query="?hub_id=HUB_02")
        assert len(polys["detour"]["coordinates"]) >= 2


class TestChargingLegPathSource:
    def setup_method(self) -> None:
        live_routes.clear_routes()

    def teardown_method(self) -> None:
        live_routes.clear_routes()

    def test_rerouting_path_follows_live_route_not_re_solved_osrm(self):
        """The drawn charging leg must be the route the van is driving, not a
        fresh origin-based solve that wobbles as the van moves."""
        driven = [(12.950, 77.610), (12.955, 77.620), (12.960, 77.635), (12.965, 77.650)]
        live_routes.set_route("EV_041", driven, dest=(12.965, 77.650), target_hub_id="HUB_02")
        t = _telemetry("EV_041", 12.950, 77.610)
        t["fleet_state"] = "REROUTING"
        divergent = [(12.95, 77.61), (12.80, 77.50)]  # what a fresh solve could return

        with (
            mock.patch("backend.main.get_fleet_snapshot", return_value=[t]),
            mock.patch("backend.charger_router.get_osrm_street_route", return_value=divergent),
        ):
            polys = client.get("/api/fleet/EV_041").json()["polylines"]

        assert polys["detour"]["coordinates"] == [[12.950, 77.610], [12.955, 77.620], [12.960, 77.635], [12.965, 77.650]]
        assert polys["reachable"]["coordinates"] == []
        assert polys["shortfall"]["coordinates"] == []

    def test_unknown_hub_on_charging_leg_never_fabricates_one(self):
        live_routes.set_route("EV_041", [(12.950, 77.610), (12.965, 77.650)], dest=(12.965, 77.650))
        t = _telemetry("EV_041", 12.950, 77.610)
        t["fleet_state"] = "REROUTING"

        with mock.patch("backend.main.get_fleet_snapshot", return_value=[t]):
            body = client.get("/api/fleet/EV_041").json()

        assert body["target_hub_id"] is None
        assert body["polylines"]["continuation"]["coordinates"] == []
        # The driven path still shows, sourced from the live route.
        assert len(body["polylines"]["detour"]["coordinates"]) >= 2


class TestJourneyInDetail:
    def setup_method(self) -> None:
        live_routes.clear_routes()

    def teardown_method(self) -> None:
        live_routes.clear_routes()

    def test_detail_includes_dijkstra_journey(self):
        live_routes.set_route("EV_041", [(12.950, 77.610), (12.965, 77.650)], dest=(12.965, 77.650))
        t = _telemetry("EV_041", 12.950, 77.610)

        with mock.patch("backend.main.get_fleet_snapshot", return_value=[t]):
            body = client.get("/api/fleet/EV_041").json()

        journey = body["journey"]
        assert journey["algorithm"] == "dijkstra"
        assert journey["feasible"] is True
        assert journey["legs"][0]["kind"] == "drive"
        assert journey["direct"]["feasible"] is True
        assert journey["states_explored"] > 0

    def test_planned_charge_branch_drawn_when_trip_infeasible(self):
        # A 10% pack cannot finish a ~30 km trip: the optimal plan inserts a
        # charge stop and the map shows the planned branch (amber + green).
        live_routes.set_route(
            "EV_041",
            [(12.950, 77.610), (13.020, 77.700), (13.100, 77.780)],
            dest=(13.100, 77.780),
        )
        t = _telemetry("EV_041", 12.950, 77.610)
        t["battery"]["state_of_charge_pct"] = 10.0

        with mock.patch("backend.main.get_fleet_snapshot", return_value=[t]):
            body = client.get("/api/fleet/EV_041").json()

        assert body["journey"]["charge_stops"] >= 1
        polys = body["polylines"]
        assert polys["reachable"]["coordinates"] == []
        assert len(polys["detour"]["coordinates"]) >= 2
        assert len(polys["continuation"]["coordinates"]) >= 2
