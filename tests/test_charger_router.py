"""Unit tests for the charger router: hub scoring, split polylines, and route cache."""

from backend import charger_router
from backend.charger_router import (
    build_split_polylines,
    haversine_km,
    score_hubs_for_vehicle,
)

# A synthetic 12-point corridor starting exactly at the vehicle position so the
# no-network corridor-slicing path is exercised (no OSRM call).
CORRIDOR = [(12.9300 + i * 0.01, 77.5800 + i * 0.01) for i in range(12)]


class TestScoreHubs:
    def test_returns_all_hubs_sorted_by_score(self):
        scored = score_hubs_for_vehicle(12.9308, 77.5838, 30.0)
        assert len(scored) == 4
        scores = [h["score"] for h in scored]
        assert scores == sorted(scores)

    def test_unreachable_hubs_get_penalty(self):
        # Tiny range: every hub is unreachable -> all carry the 1000-minute penalty
        scored = score_hubs_for_vehicle(12.9308, 77.5838, 1.0)
        assert all(h["is_reachable"] is False for h in scored)
        assert all(h["score"] >= 1000.0 for h in scored)

    def test_battery_capacity_affects_arrival_soc(self):
        small = score_hubs_for_vehicle(12.9308, 77.5838, 30.0, battery_capacity_kwh=20.0)
        large = score_hubs_for_vehicle(12.9308, 77.5838, 30.0, battery_capacity_kwh=80.0)
        small_by_id = {h["hub_id"]: h for h in small}
        large_by_id = {h["hub_id"]: h for h in large}
        for hub_id in small_by_id:
            assert large_by_id[hub_id]["arr_soc_pct"] >= small_by_id[hub_id]["arr_soc_pct"]

    def test_queue_wait_is_never_negative(self):
        scored = score_hubs_for_vehicle(12.9308, 77.5838, 30.0)
        assert all(h["queue_wait_min"] >= 0.0 for h in scored)


class TestBuildSplitPolylines:
    def test_colors_follow_design_spec(self):
        result = build_split_polylines(
            current_lat=CORRIDOR[0][0],
            current_lon=CORRIDOR[0][1],
            effective_range_km=100.0,
            remaining_corridor_waypoints=CORRIDOR,
            recommended_hub=None,
        )
        assert result["reachable"]["color"] == "#2563EB"
        assert result["shortfall"]["color"] == "#94A3B8"
        assert result["detour"]["color"] == "#D97706"
        assert result["continuation"]["color"] == "#16A34A"

    def test_short_range_creates_shortfall_segment(self):
        result = build_split_polylines(
            current_lat=CORRIDOR[0][0],
            current_lon=CORRIDOR[0][1],
            effective_range_km=0.5,
            remaining_corridor_waypoints=CORRIDOR,
            recommended_hub=None,
        )
        reachable = result["reachable"]["coordinates"]
        shortfall = result["shortfall"]["coordinates"]
        assert len(reachable) >= 2
        assert len(shortfall) >= 2
        # The split point must be shared between the two segments
        assert reachable[-1] == shortfall[0]

    def test_long_range_keeps_full_route_reachable(self):
        result = build_split_polylines(
            current_lat=CORRIDOR[0][0],
            current_lon=CORRIDOR[0][1],
            effective_range_km=500.0,
            remaining_corridor_waypoints=CORRIDOR,
            recommended_hub=None,
        )
        assert result["shortfall"]["coordinates"] == []
        assert len(result["reachable"]["coordinates"]) == len(CORRIDOR)

    def test_empty_corridor_degrades_to_single_point(self, monkeypatch):
        monkeypatch.setattr(
            "backend.charger_router.get_osrm_street_route",
            lambda *a: [(12.93, 77.58), (12.93, 77.58)],
        )
        result = build_split_polylines(
            current_lat=12.93,
            current_lon=77.58,
            effective_range_km=50.0,
            remaining_corridor_waypoints=[],
            recommended_hub=None,
        )
        assert len(result["reachable"]["coordinates"]) >= 1


class TestStreetRouteCache:
    def test_cache_is_bounded_lru(self):
        cache = charger_router._STREET_ROUTE_CACHE
        cache.clear()
        try:
            max_size = charger_router._STREET_ROUTE_CACHE_MAX
            for i in range(max_size + 25):
                key = (12.0 + i * 0.001, 77.0, 13.0, 77.5)
                charger_router._cache_put(key, [(12.0, 77.0), (13.0, 77.5)])
            assert len(cache) == max_size
            # Oldest entries were evicted
            assert (12.0, 77.0, 13.0, 77.5) not in cache
            # Newest entry is present
            newest = (12.0 + (max_size + 24) * 0.001, 77.0, 13.0, 77.5)
            assert charger_router._cache_get(newest) is not None
        finally:
            cache.clear()

    def test_cache_get_marks_recently_used(self):
        cache = charger_router._STREET_ROUTE_CACHE
        cache.clear()
        try:
            key_a = (1.0, 2.0, 3.0, 4.0)
            key_b = (5.0, 6.0, 7.0, 8.0)
            charger_router._cache_put(key_a, [(0.0, 0.0), (1.0, 1.0)])
            charger_router._cache_put(key_b, [(0.0, 0.0), (1.0, 1.0)])
            charger_router._cache_get(key_a)  # refresh A
            assert next(iter(cache)) == key_b  # B is now the oldest
        finally:
            cache.clear()


    def test_path_locking_reuses_fixed_route(self):
        charger_router.clear_locked_routes()
        res1 = build_split_polylines(
            current_lat=CORRIDOR[0][0],
            current_lon=CORRIDOR[0][1],
            effective_range_km=100.0,
            remaining_corridor_waypoints=CORRIDOR,
            asset_id="EV_041",
        )
        assert len(res1["reachable"]["coordinates"]) == len(CORRIDOR)
        # Advance vehicle along segment 0 to midway
        mid_lat = (CORRIDOR[0][0] + CORRIDOR[1][0]) / 2.0
        mid_lon = (CORRIDOR[0][1] + CORRIDOR[1][1]) / 2.0
        res2 = build_split_polylines(
            current_lat=mid_lat,
            current_lon=mid_lon,
            effective_range_km=100.0,
            remaining_corridor_waypoints=[],  # empty corridor wps: must reuse locked path!
            asset_id="EV_041",
        )
        coords = res2["reachable"]["coordinates"]
        assert coords[0] == (mid_lat, mid_lon)
        # Remaining forward waypoints match CORRIDOR[1:] exactly
        assert coords[1:] == CORRIDOR[1:]
        charger_router.clear_locked_routes()

    def test_detour_locking_keeps_same_route(self):
        charger_router.clear_locked_routes()
        hub = {"hub_id": "HUB_ECITY", "name": "Electronic City", "latitude": 12.8399, "longitude": 77.6770}
        res1 = build_split_polylines(
            current_lat=12.9100,
            current_lon=77.6200,
            effective_range_km=50.0,
            remaining_corridor_waypoints=CORRIDOR,
            recommended_hub=hub,
            asset_id="EV_042",
        )
        detour1 = res1["detour"]["coordinates"]
        assert len(detour1) >= 2
        # Slight position advance
        res2 = build_split_polylines(
            current_lat=detour1[1][0],
            current_lon=detour1[1][1],
            effective_range_km=50.0,
            remaining_corridor_waypoints=CORRIDOR,
            recommended_hub=hub,
            asset_id="EV_042",
        )
        detour2 = res2["detour"]["coordinates"]
        # Detour is sliced ahead along the same locked path, destination matches hub
        assert detour2[-1] == detour1[-1]
        assert len(detour2) == len(detour1) - 1
        charger_router.clear_locked_routes()

    def test_degenerate_hub_stub_is_not_drawn_as_delivery_leg(self):
        # Route ends can be snapped hub points ~1 m off the raw hub coordinates.
        # The hub→dest continuation must not become a 1 m stub ending at the hub
        # (it put the delivery dock marker on top of the charging hub).
        charger_router.clear_locked_routes()
        hub = {"hub_id": "HUB_T", "name": "Test Hub", "latitude": 12.9000, "longitude": 77.6000}
        snapped_hub_end = (12.900003, 77.600012)
        wps = [(12.9100, 77.6100), (12.9050, 77.6050), snapped_hub_end]
        res = build_split_polylines(
            current_lat=12.9100,
            current_lon=77.6100,
            effective_range_km=100.0,
            remaining_corridor_waypoints=wps,
            recommended_hub=hub,
            asset_id="EV_T9",
        )
        assert res["continuation"]["coordinates"] == []
        assert len(res["detour"]["coordinates"]) >= 2
        charger_router.clear_locked_routes()


def test_haversine_shared_helper():
    assert haversine_km(12.0, 77.0, 12.0, 77.0) == 0.0
    assert haversine_km(12.0, 77.0, 13.0, 77.0) == haversine_km(13.0, 77.0, 12.0, 77.0)


def test_slice_path_preserves_nearby_turn():
    path = [(12.95, 77.60), (12.9501, 77.60), (12.9501, 77.601)]
    result = charger_router.slice_path_ahead(12.95005, 77.60, path)
    assert result[1:] == path[1:]
