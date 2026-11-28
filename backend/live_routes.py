"""In-process store of each vehicle's active driving route.

The demo/self-hosted simulator knows the exact route a van is following (its
mission waypoints, the detour to a charging hub, or the continuation after a
charge). Publishing that route here lets the REST API draw the *actual* path
the vehicle is on instead of the static profile corridor — so the map follows
the vehicle after reroutes, charging stops, and chained delivery missions.

In production deployments without this store, callers fall back to the profile
corridor, which keeps the previous behaviour.
"""

from __future__ import annotations

import threading
from typing import List, Optional, Tuple

Waypoint = Tuple[float, float]


class LiveRoute:
    __slots__ = ("waypoints", "dest", "target_hub_id")

    def __init__(
        self,
        waypoints: List[Waypoint],
        dest: Optional[Waypoint],
        target_hub_id: Optional[str] = None,
    ) -> None:
        self.waypoints = waypoints
        self.dest = dest
        self.target_hub_id = target_hub_id


_lock = threading.Lock()
_routes: dict[str, LiveRoute] = {}


def set_route(
    asset_id: str,
    waypoints: List[Tuple[float, float]],
    dest: Optional[Tuple[float, float]] = None,
    target_hub_id: Optional[str] = None,
) -> None:
    """Record the route a vehicle is currently following (copied, rounded)."""
    pts: List[Waypoint] = [
        (round(float(lat), 6), round(float(lon), 6)) for lat, lon in waypoints
    ]
    if len(pts) < 2:
        return
    dest_pt: Optional[Waypoint] = None
    if dest is not None:
        dest_pt = (round(float(dest[0]), 6), round(float(dest[1]), 6))
    with _lock:
        _routes[asset_id] = LiveRoute(pts, dest_pt, target_hub_id)


def get_route(asset_id: str) -> Optional[LiveRoute]:
    """Return the vehicle's active route, or None when no live route is tracked."""
    with _lock:
        route = _routes.get(asset_id)
    if route is None:
        return None
    return LiveRoute(list(route.waypoints), route.dest, route.target_hub_id)


def clear_routes() -> None:
    with _lock:
        _routes.clear()
