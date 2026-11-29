"""Tests for the offline street graph that keeps vans on real roads."""

import math

import pytest

from simulator.street_network import StreetNetwork, get_street_network, street_route


def _hav(a, b):
    r = 6371.0
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp = math.radians(b[0] - a[0])
    dl = math.radians(b[1] - a[1])
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2 * math.atan2(math.sqrt(h), math.sqrt(1 - h))


class TestStreetNetwork:
    def test_route_follows_polyline_not_straight_line(self):
        """Two points on a winding polyline route along the polyline vertices."""
        zigzag = [
            (12.90, 77.60),
            (12.91, 77.62),
            (12.90, 77.64),
            (12.91, 77.66),
            (12.90, 77.68),
        ]
        net = StreetNetwork([zigzag])
        path = net.route((12.90, 77.60), (12.90, 77.68))
        assert len(path) >= 5  # it must keep the intermediate zig vertices
        assert (12.91, 77.62) in path and (12.90, 77.64) in path
        total = sum(_hav(path[i], path[i + 1]) for i in range(len(path) - 1))
        straight = _hav((12.90, 77.60), (12.90, 77.68))
        assert total > straight * 1.1  # visibly longer than the straight line

    def test_endpoints_are_included_exactly(self):
        line = [(12.90 + i * 0.01, 77.60) for i in range(5)]
        net = StreetNetwork([line])
        start = (12.905, 77.601)
        end = (12.935, 77.599)
        path = net.route(start, end)
        assert path[0] == start
        assert path[-1] == end

    def test_unsnappable_endpoints_return_empty(self):
        line = [(12.90 + i * 0.01, 77.60) for i in range(5)]
        net = StreetNetwork([line])
        assert net.route((12.90, 77.60), (11.0, 77.0)) == []
        assert net.route((11.0, 77.0), (12.92, 77.60)) == []

    def test_bridged_components_are_routable(self):
        """Disconnected polylines get gap-closing bridges and route end to end."""
        left = [(12.90, 77.50 + i * 0.005) for i in range(5)]
        right = [(12.90, 77.54 + i * 0.005) for i in range(5)]
        net = StreetNetwork([left, right])
        path = net.route((12.90, 77.50), (12.90, 77.56))
        assert path  # bridged, so routable
        assert path[0] == (12.90, 77.50)
        assert path[-1] == (12.90, 77.56)

    def test_extra_bus_edges_are_used(self):
        stops = [(12.90, 77.60), (12.905, 77.61), (12.91, 77.62)]
        net = StreetNetwork([], extra_nodes=stops, extra_edges=[(0, 1), (1, 2)])
        path = net.route((12.90, 77.60), (12.91, 77.62))
        assert len(path) >= 3
        assert path[0] == (12.90, 77.60)
        assert path[-1] == (12.91, 77.62)


class TestRealBengaluruData:
    """The real cached data must produce street-following routes."""

    def test_network_is_connected(self):
        net = get_street_network()
        assert net._coords  # data loaded
        assert len(net._components()) == 1

    def test_cross_city_routes_follow_streets(self):
        pairs = [
            ((12.9756, 77.6068), (13.1005, 77.5963)),  # MG Road -> Yelahanka
            ((12.8385, 77.6790), (13.0452, 77.6205)),  # E-City -> Manyata
            ((12.9398, 77.6105), (12.9850, 77.7350)),  # Koramangala -> Whitefield
        ]
        for start, end in pairs:
            pts = street_route(*start, *end)
            assert len(pts) >= 8, f"too few points for {start}->{end}"
            total = sum(_hav(pts[i], pts[i + 1]) for i in range(len(pts) - 1))
            straight = _hav(start, end)
            # Real street routes are longer than the straight line but not
            # absurdly so; the sine-wave fallback would hug ~1.0-1.1.
            assert 1.05 < total / straight < 2.2, f"ratio off for {start}->{end}"

    def test_far_off_network_points_fall_back_honestly(self):
        # Middle of the Arabian Sea: must return [] so callers can fall back.
        assert street_route(12.0, 70.0, 12.1, 70.1) == []
