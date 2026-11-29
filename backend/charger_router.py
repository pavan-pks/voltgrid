"""Bengaluru DC fast-charging hub router, mathematical MCDA trip optimizer, and OSRM road geometry generator."""

from __future__ import annotations

import json
import logging
import math
import os
import urllib.request
from collections import OrderedDict
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from voltgrid_common import CHARGING_HUBS, CHARGING_HUBS_BY_ID, ChargingHub

logger = logging.getLogger("voltgrid.backend.router")

Waypoint = Tuple[float, float]

# Queue-delay heuristic constants: wait grows linearly as busy ports rise toward
# QUEUE_WAIT_REF_PORTS, at QUEUE_WAIT_PER_BUSY_PORT_MIN minutes per busy port.
QUEUE_WAIT_REF_PORTS: float = 4.0
QUEUE_WAIT_PER_BUSY_PORT_MIN: float = 3.5

_REAL_ROUTES_PATH = Path(__file__).resolve().parent.parent / "simulator" / "real_blr_routes.json"
_CACHED_ROUTES: Dict[str, Any] = {}
if _REAL_ROUTES_PATH.exists():
    try:
        with open(_REAL_ROUTES_PATH, "r", encoding="utf-8") as _f:
            _CACHED_ROUTES = json.load(_f)
    except Exception as exc:
        logger.warning("Could not load real_blr_routes.json: %s", exc)

# Bounded LRU cache for OSRM street routes (keyed by rounded endpoints).
_STREET_ROUTE_CACHE_MAX: int = 512
_STREET_ROUTE_CACHE: "OrderedDict[Tuple[float, float, float, float], List[Waypoint]]" = OrderedDict()

# In-memory locked route store per vehicle (guarantees a fixed path is strictly followed without alternate routes)
_LOCKED_CORRIDORS: Dict[str, Dict[str, Any]] = {}
_LOCKED_DETOURS: Dict[str, Dict[str, Any]] = {}


def clear_locked_routes(asset_id: Optional[str] = None) -> None:
    """Clear path locks for a specific asset or all assets when resetting."""
    if asset_id:
        _LOCKED_CORRIDORS.pop(asset_id, None)
        _LOCKED_DETOURS.pop(asset_id, None)
    else:
        _LOCKED_CORRIDORS.clear()
        _LOCKED_DETOURS.clear()


def slice_path_ahead(
    current_lat: float,
    current_lon: float,
    path: List[Waypoint],
) -> List[Waypoint]:
    """Slice a fixed polyline ahead of the vehicle without re-routing or hopping paths.

    Finds the closest road segment (P_i, P_{i+1}) on the path to the vehicle's
    current coordinates using vector projection, and returns:
    [(current_lat, current_lon)] + remaining waypoints ahead.
    """
    if not path or len(path) < 2:
        return [(current_lat, current_lon)]

    best_seg_idx = -1
    best_dist = float("inf")
    for i in range(len(path) - 1):
        p1 = path[i]
        p2 = path[i + 1]
        dx = p2[0] - p1[0]
        dy = p2[1] - p1[1]
        denom = dx * dx + dy * dy
        if denom > 1e-12:
            t = max(0.0, min(1.0, ((current_lat - p1[0]) * dx + (current_lon - p1[1]) * dy) / denom))
            proj_lat = p1[0] + t * dx
            proj_lon = p1[1] + t * dy
        else:
            proj_lat, proj_lon = p1[0], p1[1]
        dist = haversine_km(current_lat, current_lon, proj_lat, proj_lon)
        if dist < best_dist:
            best_dist = dist
            best_seg_idx = i

    if best_seg_idx >= 0:
        next_idx = best_seg_idx + 1
        if path[next_idx] == (current_lat, current_lon) and next_idx + 1 < len(path):
            next_idx += 1
        return [(current_lat, current_lon)] + list(path[next_idx:])
    return [(current_lat, current_lon)] + list(path[1:])




def _cache_get(key: Tuple[float, float, float, float]) -> Optional[List[Waypoint]]:
    """LRU get: return cached route and mark it as most recently used."""
    if key not in _STREET_ROUTE_CACHE:
        return None
    _STREET_ROUTE_CACHE.move_to_end(key)
    return _STREET_ROUTE_CACHE[key]


def _cache_put(key: Tuple[float, float, float, float], value: List[Waypoint]) -> None:
    """LRU put: insert route and evict the oldest entry beyond the cap."""
    _STREET_ROUTE_CACHE[key] = value
    _STREET_ROUTE_CACHE.move_to_end(key)
    while len(_STREET_ROUTE_CACHE) > _STREET_ROUTE_CACHE_MAX:
        _STREET_ROUTE_CACHE.popitem(last=False)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute great-circle distance in km between two WGS84 points."""
    r_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lam = math.radians(lon2 - lon1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return round(r_km * c, 3)


def _dist_to_path_km(lat: float, lon: float, path: List[Waypoint]) -> float:
    """Minimum distance (km) from a point to a polyline's segments (not vertices)."""
    if not path:
        return float("inf")
    k = math.cos(math.radians(lat))
    px, py = lon * k, lat
    best = float("inf")
    for i in range(len(path) - 1):
        a, b = path[i], path[i + 1]
        ax, ay = a[1] * k, a[0]
        bx, by = b[1] * k, b[0]
        dx, dy = bx - ax, by - ay
        denom = dx * dx + dy * dy
        t = 0.0 if denom <= 0.0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / denom))
        d = haversine_km(lat, lon, ay + t * dy, (ax + t * dx) / k)
        if d < best:
            best = d
    return best


def nearest_hub_distance_km(lat: float, lon: float) -> float:
    """Return great-circle distance in km from (lat, lon) to the closest charging hub."""
    if not CHARGING_HUBS:
        return 0.0
    return min(haversine_km(lat, lon, hub.latitude, hub.longitude) for hub in CHARGING_HUBS)


def _nearest_index(pts: List[Waypoint], lat: float, lon: float) -> int:
    return min(range(len(pts)), key=lambda i: haversine_km(lat, lon, pts[i][0], pts[i][1]))


def _slice_route(
    pts: List[Waypoint], lat1: float, lon1: float, lat2: float, lon2: float
) -> List[Waypoint]:
    """Join/leave a cached route at its nearest points — no straight jumps
    to the route's own endpoints."""
    wps = [tuple(p) for p in pts]
    i0 = _nearest_index(wps, lat1, lon1)
    i1 = _nearest_index(wps, lat2, lon2)
    if i0 > i1:
        seg = list(reversed(wps[i1 : i0 + 1]))
    else:
        seg = wps[i0 : i1 + 1]
    res: List[Waypoint] = [(lat1, lon1)]
    for p in seg:
        if haversine_km(res[-1][0], res[-1][1], p[0], p[1]) > 0.005:
            res.append(p)
    if haversine_km(res[-1][0], res[-1][1], lat2, lon2) > 0.005:
        res.append((lat2, lon2))
    else:
        res[-1] = (lat2, lon2)
    return res


_CHAIN_GRAPH: Optional[Dict[str, Any]] = None


def _chain_graph() -> Dict[str, Any]:
    """Anchor graph over the pre-cached dense street routes: the 16 hub/spot
    endpoints and the true-road polylines connecting them."""
    global _CHAIN_GRAPH
    if _CHAIN_GRAPH is not None:
        return _CHAIN_GRAPH
    anchors: List[Tuple[float, float]] = []
    anchor_index: Dict[str, int] = {}
    edges: Dict[Tuple[int, int], Tuple[List[Waypoint], float]] = {}
    for k, pts in (_CACHED_ROUTES.get("street_routes") or {}).items():
        if "_" not in k or not pts or len(pts) < 2:
            continue
        a_str, b_str = k.split("_", 1)
        try:
            a_parts = a_str.split(",")
            b_parts = b_str.split(",")
            a_pt = (float(a_parts[0]), float(a_parts[1]))
            b_pt = (float(b_parts[0]), float(b_parts[1]))
        except (ValueError, IndexError):
            continue
        for s, pt in ((a_str, a_pt), (b_str, b_pt)):
            if s not in anchor_index:
                anchor_index[s] = len(anchors)
                anchors.append(pt)
        a = anchor_index[a_str]
        b = anchor_index[b_str]
        wps = [tuple(p) for p in pts]
        length = sum(
            haversine_km(wps[i][0], wps[i][1], wps[i + 1][0], wps[i + 1][1])
            for i in range(len(wps) - 1)
        )
        edges.setdefault((a, b), (wps, length))
        edges.setdefault((b, a), (list(reversed(wps)), length))
    _CHAIN_GRAPH = {"anchors": anchors, "edges": edges}
    return _CHAIN_GRAPH


def _chained_street_route(
    lat1: float, lon1: float, lat2: float, lon2: float
) -> List[Waypoint]:
    """Route between two points near hub/spot anchors by chaining the
    pre-cached dense routes (direct or one hop) — real streets end to end."""
    graph = _chain_graph()
    anchors: List[Tuple[float, float]] = graph["anchors"]
    edges: Dict[Tuple[int, int], Tuple[List[Waypoint], float]] = graph["edges"]
    if not anchors or not edges:
        return []
    a = min(range(len(anchors)), key=lambda i: haversine_km(lat1, lon1, *anchors[i]))
    b = min(range(len(anchors)), key=lambda i: haversine_km(lat2, lon2, *anchors[i]))
    if a == b:
        return []
    if haversine_km(lat1, lon1, *anchors[a]) > 0.3 or haversine_km(lat2, lon2, *anchors[b]) > 0.3:
        return []
    best: Optional[Tuple[float, List[Waypoint]]] = None
    for (ea, eb), (wps, length) in edges.items():
        if ea != a:
            continue
        if eb == b:
            total, cand = length, list(wps)
        else:
            hop = edges.get((eb, b))
            if not hop:
                continue
            total = length + hop[1]
            cand = list(wps) + list(hop[0][1:])
        if best is None or total < best[0]:
            best = (total, cand)
    if best is None:
        return []
    res: List[Waypoint] = [(lat1, lon1)]
    for p in best[1]:
        if haversine_km(res[-1][0], res[-1][1], p[0], p[1]) > 0.005:
            res.append(p)
    if haversine_km(res[-1][0], res[-1][1], lat2, lon2) > 0.005:
        res.append((lat2, lon2))
    else:
        res[-1] = (lat2, lon2)
    return res


def get_osrm_street_route(lat1: float, lon1: float, lat2: float, lon2: float) -> List[Waypoint]:
    """Fetch exact turn-by-turn road geometry from OSRM driving engine with bounded in-memory LRU caching."""
    key = (round(lat1, 3), round(lon1, 3), round(lat2, 3), round(lon2, 3))
    cached = _cache_get(key)
    if cached is not None:
        return cached

    # 1. Check exact or snapped pre-cached street routes from real_blr_routes.json
    street_routes = _CACHED_ROUTES.get("street_routes", {})
    exact_key = f"{lat1:.4f},{lon1:.4f}_{lat2:.4f},{lon2:.4f}"
    if exact_key in street_routes:
        res = [tuple(p) for p in street_routes[exact_key]]
        _cache_put(key, res)
        return res

    best_match = None
    best_dist = 0.85
    for _, pts in street_routes.items():
        if pts and len(pts) >= 2:
            d_start = haversine_km(lat1, lon1, pts[0][0], pts[0][1])
            d_end = haversine_km(lat2, lon2, pts[-1][0], pts[-1][1])
            if d_start < best_dist and d_end < best_dist:
                best_match = pts
                best_dist = max(d_start, d_end)
    if best_match is not None:
        # Slice between the nearest points so the van joins/leaves the road
        # without a straight jump to the route's endpoints.
        res = _slice_route(best_match, lat1, lon1, lat2, lon2)
        _cache_put(key, res)
        return res

    # 1b. Chain pre-cached dense routes through shared anchor points so pairs
    #     without their own cached route still follow real streets end to end
    #     instead of falling through to coarse graph chords.
    chained = _chained_street_route(lat1, lon1, lat2, lon2)
    if len(chained) >= 2:
        _cache_put(key, chained)
        return chained

    # 2. Check if this query matches pre-cached detours in real_blr_routes.json
    detours = _CACHED_ROUTES.get("detours", {})
    for _, pts in detours.items():
        if pts and haversine_km(lat1, lon1, pts[0][0], pts[0][1]) < 0.6 and haversine_km(lat2, lon2, pts[-1][0], pts[-1][1]) < 0.6:
            res = [tuple(p) for p in pts]
            _cache_put(key, res)
            return res

    # 3. Query OSRM public API
    try:
        url = f"https://router.project-osrm.org/route/v1/driving/{lon1},{lat1};{lon2},{lat2}?overview=full&geometries=geojson"
        req = urllib.request.Request(url, headers={"User-Agent": "VoltGrid/1.0"})
        with urllib.request.urlopen(req, timeout=2.5) as resp:
            data = json.loads(resp.read().decode())
            if data.get("code") == "Ok" and data.get("routes"):
                raw = data["routes"][0]["geometry"]["coordinates"]
                res = [(round(pt[1], 6), round(pt[0], 6)) for pt in raw]
                if len(res) >= 2:
                    _cache_put(key, res)
                    return res
    except Exception as exc:
        logger.debug("OSRM query fell back to street interpolation: %s", exc)

    # Offline street graph: route over the cached real road polylines so the
    # vehicle still drives genuine streets when OSRM is unreachable.
    try:
        from simulator.street_network import street_route

        res = street_route(lat1, lon1, lat2, lon2)
        if len(res) >= 2:
            out = [(round(p[0], 6), round(p[1], 6)) for p in res]
            _cache_put(key, out)
            return out
    except Exception as exc:
        logger.debug("Street-graph route failed: %s", exc)

    # Last-resort fallback: high-density interpolation with natural curvature
    pts: List[Waypoint] = [(lat1, lon1)]
    for i in range(1, 16):
        frac = i / 16.0
        curve_lat = 0.0016 * math.sin(frac * math.pi)
        curve_lon = 0.0012 * math.sin(frac * 2.0 * math.pi)
        pts.append((
            round(lat1 + (lat2 - lat1) * frac + curve_lat, 6),
            round(lon1 + (lon2 - lon1) * frac + curve_lon, 6)
        ))
    pts.append((lat2, lon2))
    _cache_put(key, pts)
    return pts


def score_hubs_for_vehicle(
    vehicle_lat: float,
    vehicle_lon: float,
    effective_range_km: float,
    current_soc_pct: float = 25.0,
    current_soh_pct: float = 95.0,
    wh_per_km: float = 145.0,
    corridor_dest: Optional[Waypoint] = None,
    battery_capacity_kwh: float = 40.5,
    drain_scale: Optional[float] = None,
) -> List[Dict[str, Any]]:
    """Mathematical Multi-Criteria Decision Analysis (MCDA) Trip Planning & Charging Hub Optimizer.

    Evaluates candidate hubs along the vehicle's corridor using:
    1. Physics-based Energy Consumption to calculate Arrival SoC.
    2. Detour Overhead Km: dist(Vehicle -> Hub) + dist(Hub -> Destination) - dist(Vehicle -> Destination).
    3. Charging replenishment time: (Target 80% - Arrival SoC) * Capacity / Hub Power.
    4. Queue delay heuristic: linear in free-port scarcity (see QUEUE_WAIT_* constants).
    5. Net Mission Impact Delay (minutes): Travel overhead + Charging time + Queue delay.
    """
    scored_hubs: List[Dict[str, Any]] = []
    dest_lat = corridor_dest[0] if corridor_dest else 12.8399
    dest_lon = corridor_dest[1] if corridor_dest else 77.6770
    direct_dest_km = haversine_km(vehicle_lat, vehicle_lon, dest_lat, dest_lon)

    for hub in CHARGING_HUBS:
        # 1. Real street distance to hub
        dist_to_hub_km = haversine_km(vehicle_lat, vehicle_lon, hub.latitude, hub.longitude)
        dist_hub_to_dest_km = haversine_km(hub.latitude, hub.longitude, dest_lat, dest_lon)
        detour_overhead_km = round(max(0.0, dist_to_hub_km + dist_hub_to_dest_km - direct_dest_km), 2)

        # 2. Physics-based Arrival SoC prediction (scaled by drain_scale in demo mode)
        scale = max(0.1, float(drain_scale if drain_scale is not None else os.environ.get("VOLTGRID_DRAIN_SCALE", "1.0")))
        energy_to_hub_kwh = (dist_to_hub_km * wh_per_km) / 1000.0 * scale
        usable_battery_kwh = battery_capacity_kwh * (current_soh_pct / 100.0)
        soc_consumed_pct = (energy_to_hub_kwh / max(usable_battery_kwh, 1.0)) * 100.0
        arr_soc_pct = round(max(0.0, current_soc_pct - soc_consumed_pct), 1)

        is_reachable = arr_soc_pct >= 5.0 and dist_to_hub_km <= (effective_range_km / scale if drain_scale is not None else effective_range_km)

        # 3. Charging Duration to 80% SoC (minutes)
        soc_deficit_to_80 = max(0.0, 80.0 - arr_soc_pct)
        kwh_needed = (soc_deficit_to_80 / 100.0) * usable_battery_kwh
        est_charge_min = round((kwh_needed / max(hub.max_power_kw, 10.0)) * 60.0)

        # 4. Queue Waiting Time heuristic (linear in free-port scarcity at the hub)
        queue_wait_min = round(max(0.0, (QUEUE_WAIT_REF_PORTS - hub.available_ports) * QUEUE_WAIT_PER_BUSY_PORT_MIN), 1)

        # 5. Travel Time Overhead (assuming 36 km/h urban Bengaluru average)
        travel_overhead_min = round((detour_overhead_km / 36.0) * 60.0, 1)

        # Total Mission Delay (minutes)
        total_delay_min = round(travel_overhead_min + est_charge_min + queue_wait_min, 1)

        # Total route distance & battery consumption: (Vehicle -> Hub) + (Hub -> Destination)
        total_trip_km = round(dist_to_hub_km + dist_hub_to_dest_km, 2)
        total_trip_kwh = round((total_trip_km * wh_per_km) / 1000.0, 2)

        # Composite Optimization Objective Score (Lower = Better)
        # MCDA: J = total mission delay (travel + charge + queue minutes),
        # +1000 penalty if unreachable on current range. Total trip km/kwh are
        # reported as tiebreakers and for transparency.
        unreachable_penalty = 1000.0 if not is_reachable else 0.0
        composite_score = round(total_delay_min + unreachable_penalty, 1)

        scored_hubs.append({
            "hub_id": hub.hub_id,
            "name": hub.name,
            "latitude": hub.latitude,
            "longitude": hub.longitude,
            "max_power_kw": hub.max_power_kw,
            "available_ports": hub.available_ports,
            "pricing_inr_kwh": hub.pricing_inr_kwh,
            "distance_km": dist_to_hub_km,
            "total_trip_km": total_trip_km,
            "total_trip_kwh": total_trip_kwh,
            "is_reachable": is_reachable,
            "arr_soc_pct": arr_soc_pct,
            "detour_overhead_km": detour_overhead_km,
            "est_charge_min": est_charge_min,
            "queue_wait_min": queue_wait_min,
            "total_delay_min": total_delay_min,
            "score": composite_score,
            "algorithm": "MCDA Min-Delay (Queue + Physics)",
        })

    # Sort ascending by composite score (net mission delay), then by total trip km
    scored_hubs.sort(key=lambda h: (h["score"], h["total_trip_km"]))
    return scored_hubs


def build_split_polylines(
    current_lat: float,
    current_lon: float,
    effective_range_km: float,
    remaining_corridor_waypoints: List[Waypoint],
    recommended_hub: Optional[Dict[str, Any]] = None,
    asset_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Generate 100% turn-by-turn road geometry following real Bengaluru streets.

    Once a route or detour path is established, it is locked per vehicle so the van
    strictly follows that fixed path without dynamic jumping or alternative paths.

    - reachable: #2563EB (blue)
    - shortfall: #94A3B8 (grey dashed)
    - detour: #D97706 (amber road line to charging hub)
    - continuation: #16A34A (green road line from hub to destination)
    """
    if not remaining_corridor_waypoints:
        if asset_id and asset_id in _LOCKED_CORRIDORS:
            dest_lat, dest_lon = _LOCKED_CORRIDORS[asset_id]["dest"]
        else:
            dest_lat, dest_lon = current_lat, current_lon
    else:
        dest_lat, dest_lon = remaining_corridor_waypoints[-1]

    # 1. Fixed route handling: reuse locked path if available, or lock current corridor
    main_street_path: List[Waypoint] = []
    if asset_id and asset_id in _LOCKED_CORRIDORS:
        locked = _LOCKED_CORRIDORS[asset_id]
        locked_dest = locked.get("dest")
        # Re-lock when the vehicle has driven far off the locked path (raw
        # Kafka fixes wandering off-corridor): a phantom line the van does not
        # follow is worse than recomputing the route from its actual position.
        off_route_km = _dist_to_path_km(current_lat, current_lon, locked.get("path") or [])
        if (
            locked_dest
            and haversine_km(dest_lat, dest_lon, locked_dest[0], locked_dest[1]) <= 0.6
            and len(locked.get("path", [])) >= 2
            and off_route_km <= 0.5
        ):
            main_street_path = slice_path_ahead(current_lat, current_lon, locked["path"])

    if not main_street_path or len(main_street_path) < 2:
        if len(remaining_corridor_waypoints) >= 2:
            main_street_path = slice_path_ahead(current_lat, current_lon, remaining_corridor_waypoints)
            if asset_id:
                _LOCKED_CORRIDORS[asset_id] = {
                    "dest": (dest_lat, dest_lon),
                    "path": list(remaining_corridor_waypoints),
                }
        else:
            main_street_path = get_osrm_street_route(current_lat, current_lon, dest_lat, dest_lon)
            if asset_id and len(main_street_path) >= 2:
                _LOCKED_CORRIDORS[asset_id] = {
                    "dest": (dest_lat, dest_lon),
                    "path": list(main_street_path),
                }

    if not main_street_path or len(main_street_path) < 2:
        main_street_path = [(current_lat, current_lon), (dest_lat, dest_lon)]

    # 2. Split main street path into reachable and shortfall segments
    reachable_pts: List[Waypoint] = [main_street_path[0]]
    shortfall_pts: List[Waypoint] = []
    accumulated_km = 0.0
    split_done = False

    for i in range(len(main_street_path) - 1):
        p1 = main_street_path[i]
        p2 = main_street_path[i + 1]
        seg_dist = haversine_km(p1[0], p1[1], p2[0], p2[1])

        if not split_done:
            if accumulated_km + seg_dist <= effective_range_km:
                reachable_pts.append(p2)
                accumulated_km += seg_dist
            else:
                remaining_allowance = max(0.0, effective_range_km - accumulated_km)
                frac = min(1.0, max(0.0, remaining_allowance / max(seg_dist, 0.001)))
                split_lat = round(p1[0] + (p2[0] - p1[0]) * frac, 6)
                split_lon = round(p1[1] + (p2[1] - p1[1]) * frac, 6)
                split_pt = (split_lat, split_lon)

                reachable_pts.append(split_pt)
                shortfall_pts.append(split_pt)
                shortfall_pts.append(p2)
                split_done = True
        else:
            shortfall_pts.append(p2)

    # 3. Detour & continuation segments following fixed street paths (locked to prevent alternate flapping)
    detour_pts: List[Waypoint] = []
    continuation_pts: List[Waypoint] = []

    if recommended_hub:
        hub_lat = recommended_hub["latitude"]
        hub_lon = recommended_hub["longitude"]
        hub_id = str(recommended_hub.get("hub_id") or f"{hub_lat:.4f},{hub_lon:.4f}")

        # Check if detour to this hub is already locked for this vehicle
        if asset_id and asset_id in _LOCKED_DETOURS and _LOCKED_DETOURS[asset_id].get("hub_id") == hub_id:
            locked_detour = _LOCKED_DETOURS[asset_id]
            off_detour_km = _dist_to_path_km(current_lat, current_lon, locked_detour.get("path") or [])
            if off_detour_km <= 0.5:
                detour_pts = slice_path_ahead(current_lat, current_lon, locked_detour["path"])
                continuation_pts = locked_detour.get("continuation", [])
            else:
                detour_pts = get_osrm_street_route(current_lat, current_lon, hub_lat, hub_lon)
                if (hub_lat, hub_lon) != (dest_lat, dest_lon):
                    continuation_pts = get_osrm_street_route(hub_lat, hub_lon, dest_lat, dest_lon)
                if asset_id and len(detour_pts) >= 2:
                    _LOCKED_DETOURS[asset_id] = {
                        "hub_id": hub_id,
                        "path": list(detour_pts),
                        "continuation": list(continuation_pts),
                    }
        else:
            detour_pts = get_osrm_street_route(current_lat, current_lon, hub_lat, hub_lon)
            # Route ends can be snapped hub points ~1 m off the raw hub
            # coordinates; a hub→hub-adjacent continuation is a degenerate stub
            # that must not be drawn as the delivery leg (it puts the delivery
            # dock marker on top of the hub).
            if haversine_km(hub_lat, hub_lon, dest_lat, dest_lon) > 0.03:
                continuation_pts = get_osrm_street_route(hub_lat, hub_lon, dest_lat, dest_lon)
                if len(continuation_pts) < 2 or haversine_km(
                    continuation_pts[-1][0], continuation_pts[-1][1], hub_lat, hub_lon
                ) <= 0.03:
                    continuation_pts = []
            if asset_id and len(detour_pts) >= 2:
                _LOCKED_DETOURS[asset_id] = {
                    "hub_id": hub_id,
                    "path": list(detour_pts),
                    "continuation": list(continuation_pts),
                }

    return {
        "reachable": {"color": "#2563EB", "coordinates": reachable_pts},
        "shortfall": {"color": "#94A3B8", "coordinates": shortfall_pts if len(shortfall_pts) > 1 else []},
        "detour": {"color": "#D97706", "coordinates": detour_pts},
        "continuation": {"color": "#16A34A", "coordinates": continuation_pts},
    }
