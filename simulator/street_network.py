"""Offline Bengaluru street graph built from real road data.

Live OSRM is not always reachable (demo and offline environments), so route
requests used to fall back to straight-line S-curve approximations and
vehicles cut across the city instead of driving on roads. This module builds
a routable street graph from two real-data sources already available offline:

- ``real_blr_routes.json`` — dense OSRM road geometry for the five demo
  corridors and their charge detours (true turn-by-turn streets).
- ``blr_bus_network.json`` — BMTC bus-route stop chains (source:
  geohacker/bmtc), i.e. ordered stops along real bus routes citywide.

Routing is Dijkstra over the combined graph; the exact endpoints snap to the
nearest on-road node and get a short last-mile connection to their coordinate.
Disconnected corridor pieces are bridged with the shortest possible connector
edges so any two points in the city remain routable.
"""

from __future__ import annotations

import heapq
import json
import math
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Set, Tuple

Waypoint = Tuple[float, float]  # (lat, lon)

_HERE = Path(__file__).resolve().parent
_REAL_ROUTES_FILE = _HERE / "real_blr_routes.json"
_BUS_NETWORK_FILE = _HERE / "blr_bus_network.json"

_NODE_SNAP_MAX_KM = 4.5  # endpoints must lie within 4.5 km of the road network
_LINK_MAX_KM = 0.14  # shared-road/junction connection threshold
_BRIDGE_MAX_KM = 6.0  # longest acceptable gap-closing bridge between components
_DEDUP_MIN_KM = 0.008  # drop output points closer than ~8 m to the previous


def _haversine_km(a: Waypoint, b: Waypoint) -> float:
    """Great-circle distance in km between two WGS84 points."""
    r_km = 6371.0
    phi1 = math.radians(a[0])
    phi2 = math.radians(b[0])
    d_phi = math.radians(b[0] - a[0])
    d_lam = math.radians(b[1] - a[1])
    h = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2.0) ** 2
    )
    return r_km * 2.0 * math.atan2(math.sqrt(h), math.sqrt(max(0.0, 1.0 - h)))


class StreetNetwork:
    """Routable graph over real road polylines and bus-route stop chains."""

    def __init__(
        self,
        polylines: Sequence[Sequence[Waypoint]],
        extra_nodes: Sequence[Waypoint] = (),
        extra_edges: Sequence[Tuple[int, int]] = (),
        dense_polyline_ids: Optional[Set[int]] = None,
    ):
        self._coords: List[Waypoint] = []
        self._adj: List[List[Tuple[int, float]]] = []
        self._owner: List[int] = []  # polyline id per node, -1 for bus stops
        self._dense: Set[int] = dense_polyline_ids or set()

        # 1. Polyline nodes: consecutive vertices are edges.
        for poly_idx, polyline in enumerate(polylines):
            if len(polyline) < 2:
                continue
            first_idx = len(self._coords)
            for pt in polyline:
                self._coords.append((float(pt[0]), float(pt[1])))
                self._adj.append([])
                self._owner.append(poly_idx)
            for i in range(first_idx, len(self._coords) - 1):
                self._add_edge(i, i + 1)

        # 2. Bus-route stop nodes and their route-following edges.
        offset = len(self._coords)
        for pt in extra_nodes:
            self._coords.append((float(pt[0]), float(pt[1])))
            self._adj.append([])
            self._owner.append(-1)
        for a, b in extra_edges:
            self._add_edge(offset + int(a), offset + int(b))

        self._connect_shared_roads()
        self._bridge_components()

    # -- graph construction -------------------------------------------------

    def _add_edge(self, a: int, b: int) -> None:
        w = _haversine_km(self._coords[a], self._coords[b])
        if w <= 0.0:
            return
        self._adj[a].append((b, w))
        self._adj[b].append((a, w))

    @staticmethod
    def _cell(coord: Waypoint, size_deg: float) -> Tuple[int, int]:
        return (int(coord[0] / size_deg), int(coord[1] / size_deg))

    def _near_pairs(self, size_deg: float, limit_km: float):
        """Yield node pairs (i < j) within ``limit_km`` via a uniform grid,
        skipping pairs that would create chord shortcuts (same polyline, or
        two dense true-road polylines overlapping on an arterial)."""
        grid: Dict[Tuple[int, int], List[int]] = {}
        for idx, coord in enumerate(self._coords):
            grid.setdefault(self._cell(coord, size_deg), []).append(idx)
        for idx, coord in enumerate(self._coords):
            cx, cy = self._cell(coord, size_deg)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for other in grid.get((cx + dx, cy + dy), ()):
                        if other <= idx:
                            continue
                        if self._owner[idx] == self._owner[other] and self._owner[idx] != -1:
                            continue
                        if self._owner[idx] in self._dense and self._owner[other] in self._dense:
                            continue
                        d = _haversine_km(coord, self._coords[other])
                        if d <= limit_km:
                            yield idx, other, d

    def _connect_shared_roads(self) -> None:
        """Link nodes of different polylines (or bus stops) within ~140 m:
        shared road stretches, junctions and nearby stops become transfers.
        Dense true-road polylines never link to each other (they overlap along
        shared arterials and would explode the pair count); they transfer at
        their shared anchors and through bus stops instead."""
        for a, b, d in self._near_pairs(_LINK_MAX_KM / 111.0, _LINK_MAX_KM):
            self._adj[a].append((b, d))
            self._adj[b].append((a, d))

    def _bridge_components(self) -> None:
        """Connect disconnected components with the shortest gap-closing
        edges (sampled Boruvka rounds), so any two points in the city are
        routable."""
        while True:
            comps = self._components()
            if len(comps) <= 1:
                return
            comp_of: Dict[int, int] = {}
            for cid, nodes in enumerate(comps):
                for n in nodes:
                    comp_of[n] = cid
            # Each component contributes its cheapest outgoing edge, found by
            # scanning a bounded sample of its nodes.
            added = 0
            for comp in comps:
                step = max(1, len(comp) // 30)
                sample = comp[::step][:30]
                best: Optional[Tuple[int, int, float]] = None  # (a, b, dist)
                for node in sample:
                    hit = self._nearest_external(node, comp_of, _BRIDGE_MAX_KM)
                    if hit is not None and (best is None or hit[1] < best[2]):
                        best = (node, hit[0], hit[1])
                if best is not None:
                    self._add_edge(best[0], best[1])
                    moved = comp_of[best[1]]
                    keep = comp_of[best[0]]
                    for n, c in comp_of.items():
                        if c == moved:
                            comp_of[n] = keep
                    added += 1
            if added == 0:
                return  # nothing left to bridge within a plausible distance

    def _nearest_external(
        self, node: int, comp_of: Dict[int, int], max_km: float = 6.0
    ) -> Optional[Tuple[int, float]]:
        """Nearest node belonging to a different component, via the snap grid."""
        grid = self._snap_grid()
        coord = self._coords[node]
        cell = self._cell(coord, 0.0013)
        max_ring = int(max_km / 0.144) + 1
        best: Optional[Tuple[int, float]] = None
        for r in range(0, max_ring + 1):
            if best is not None and best[1] <= r * 0.14:
                break
            for dx in range(-r, r + 1):
                for dy in range(-r, r + 1):
                    if max(abs(dx), abs(dy)) != r:
                        continue
                    for other in grid.get((cell[0] + dx, cell[1] + dy), ()):
                        if comp_of[other] == comp_of[node]:
                            continue
                        d = _haversine_km(coord, self._coords[other])
                        if d <= max_km and (best is None or d < best[1]):
                            best = (other, d)
        return best

    def _components(self) -> List[List[int]]:
        seen: Set[int] = set()
        comps: List[List[int]] = []
        for start in range(len(self._coords)):
            if start in seen:
                continue
            stack = [start]
            comp: List[int] = []
            seen.add(start)
            while stack:
                node = stack.pop()
                comp.append(node)
                for nb, _w in self._adj[node]:
                    if nb not in seen:
                        seen.add(nb)
                        stack.append(nb)
            comps.append(comp)
        return comps

    # -- queries ------------------------------------------------------------

    def nearest_node(self, wp: Waypoint) -> Tuple[Optional[int], float]:
        """Closest graph node to ``wp`` and its distance in km."""
        best_idx: Optional[int] = None
        best_d = float("inf")
        for idx, coord in enumerate(self._coords):
            d = _haversine_km(wp, coord)
            if d < best_d:
                best_d = d
                best_idx = idx
        return best_idx, best_d

    _snap: Optional[Dict[Tuple[int, int], List[int]]] = None

    def _snap_grid(self) -> Dict[Tuple[int, int], List[int]]:
        if self._snap is None:
            grid: Dict[Tuple[int, int], List[int]] = {}
            for idx, coord in enumerate(self._coords):
                grid.setdefault(self._cell(coord, 0.0013), []).append(idx)
            self._snap = grid
        return self._snap

    def route(self, start: Waypoint, end: Waypoint) -> List[Waypoint]:
        """Street-following route between two points near the network.

        Returns ``[start, ...road vertices..., end]`` or ``[]`` when either
        endpoint is too far from the network to snap honestly.
        """
        start_idx, start_d = self.nearest_node(start)
        end_idx, end_d = self.nearest_node(end)
        if start_idx is None or end_idx is None:
            return []
        if max(start_d, end_d) > _NODE_SNAP_MAX_KM:
            return []
        if start_idx == end_idx:
            return [start, end]

        # Dijkstra from start_idx to end_idx.
        dist: Dict[int, float] = {start_idx: 0.0}
        prev: Dict[int, int] = {}
        heap: List[Tuple[float, int]] = [(0.0, start_idx)]
        visited: Set[int] = set()
        while heap:
            d, node = heapq.heappop(heap)
            if node in visited:
                continue
            visited.add(node)
            if node == end_idx:
                break
            for nb, w in self._adj[node]:
                nd = d + w
                if nd < dist.get(nb, float("inf")):
                    dist[nb] = nd
                    prev[nb] = node
                    heapq.heappush(heap, (nd, nb))
        if end_idx not in dist:
            return []

        nodes: List[int] = [end_idx]
        while nodes[-1] != start_idx:
            nodes.append(prev[nodes[-1]])
        nodes.reverse()

        path: List[Waypoint] = [start]
        for idx in nodes:
            pt = self._coords[idx]
            if _haversine_km(path[-1], pt) > _DEDUP_MIN_KM:
                path.append(pt)
        if _haversine_km(path[-1], end) > _DEDUP_MIN_KM:
            path.append(end)
        else:
            path[-1] = end
        return path


# -- module-level singleton + public API -----------------------------------

_network: Optional[StreetNetwork] = None
_polylines: Optional[List[List[Waypoint]]] = None
_dense_ids: Optional[Set[int]] = None
_bus: Optional[Tuple[List[Waypoint], List[Tuple[int, int]]]] = None


def _load_polylines() -> Tuple[List[List[Waypoint]], Set[int]]:
    polylines: List[List[Waypoint]] = []
    dense_ids: Set[int] = set()
    if not _REAL_ROUTES_FILE.exists():
        return polylines, dense_ids
    with open(_REAL_ROUTES_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    for key, value in data.items():
        if isinstance(value, dict) and value.get("coordinates"):
            polylines.append([(float(p[0]), float(p[1])) for p in value["coordinates"]])
    for pts in (data.get("detours") or {}).values():
        if pts and len(pts) >= 2:
            polylines.append([(float(p[0]), float(p[1])) for p in pts])
    # Dense pre-cached true-road routes (sampled every 3rd point to keep the
    # graph light while preserving the real street shape).
    for pts in (data.get("street_routes") or {}).values():
        if pts and len(pts) >= 2:
            sampled = [tuple(map(float, p)) for p in pts][::3]
            if len(sampled) >= 2 and sampled[-1] != tuple(map(float, pts[-1])):
                sampled.append(tuple(map(float, pts[-1])))
            dense_ids.add(len(polylines))
            polylines.append(sampled)
    return polylines, dense_ids


def _load_bus_network() -> Tuple[List[Waypoint], List[Tuple[int, int]]]:
    if not _BUS_NETWORK_FILE.exists():
        return [], []
    with open(_BUS_NETWORK_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    stops = [(float(p[0]), float(p[1])) for p in data.get("stops", [])]
    edges = [(int(e[0]), int(e[1])) for e in data.get("edges", [])]
    return stops, edges


def get_street_network() -> StreetNetwork:
    """Lazily build (and cache) the graph over the real road data."""
    global _network, _polylines, _dense_ids, _bus
    if _network is None:
        _polylines, _dense_ids = _load_polylines()
        _bus = _load_bus_network()
        if not _polylines and not _bus[0]:
            return StreetNetwork([])
        _network = StreetNetwork(
            _polylines, _bus[0], _bus[1], dense_polyline_ids=_dense_ids
        )
    return _network


def street_route(lat1: float, lon1: float, lat2: float, lon2: float) -> List[Waypoint]:
    """Street-following route between two coordinates, or ``[]`` if unsnappable."""
    net = get_street_network()
    if not net._coords:
        return []
    return net.route((lat1, lon1), (lat2, lon2))
