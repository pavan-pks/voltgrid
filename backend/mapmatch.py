"""Map-matching for incoming fleet telemetry.

Raw producer fixes move in straight chords between waypoints, which cuts
corners and crosses city blocks on the map. Real telematics dashboards fix
this with map matching: each fix is projected onto the nearest street within
a small radius. Fixes farther than the radius from any street pass through
unmodified — genuinely off-network vehicles are not falsified.
"""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional, Tuple

from backend.charger_router import haversine_km
from simulator.street_network import Waypoint, _load_polylines

SNAP_RADIUS_KM = 0.15
_HISTORY_CAP = 400

_segments: Optional[List[Tuple[Waypoint, Waypoint]]] = None
_history: Dict[str, List[Tuple[float, float]]] = {}


def _ensure_segments() -> List[Tuple[Waypoint, Waypoint]]:
    global _segments
    if _segments is None:
        polys, _ = _load_polylines()
        segs: List[Tuple[Waypoint, Waypoint]] = []
        for poly in polys:
            for i in range(len(poly) - 1):
                segs.append((poly[i], poly[i + 1]))
        _segments = segs
    return _segments


def _project(lat: float, lon: float, a: Waypoint, b: Waypoint) -> Waypoint:
    """Equirectangular projection of (lat, lon) onto segment a-b (street scale)."""
    lat0 = math.radians((a[0] + b[0]) / 2.0)
    k = math.cos(lat0)
    ax, ay = a[1] * k, a[0]
    bx, by = b[1] * k, b[0]
    px, py = lon * k, lat
    dx, dy = bx - ax, by - ay
    denom = dx * dx + dy * dy
    if denom <= 0.0:
        return (a[0], a[1])
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / denom))
    return (ay + t * dy, (ax + t * dx) / k)


def snap_fix(lat: float, lon: float) -> Tuple[float, float]:
    """Nearest point on the nearest street within SNAP_RADIUS_KM, else the raw fix."""
    margin = 0.002  # ~220 m bbox slack before any projection math
    best_pt: Optional[Waypoint] = None
    best_d = SNAP_RADIUS_KM
    for a, b in _ensure_segments():
        min_lat, max_lat = (a[0], b[0]) if a[0] <= b[0] else (b[0], a[0])
        min_lon, max_lon = (a[1], b[1]) if a[1] <= b[1] else (b[1], a[1])
        if lat < min_lat - margin or lat > max_lat + margin or lon < min_lon - margin or lon > max_lon + margin:
            continue
        pt = _project(lat, lon, a, b)
        d = haversine_km(lat, lon, pt[0], pt[1])
        if d < best_d:
            best_d = d
            best_pt = pt
    return (best_pt[0], best_pt[1]) if best_pt is not None else (lat, lon)


def mapmatch_record(record: Dict[str, Any]) -> Dict[str, Any]:
    """Snap the record's fix onto the street network and extend the driven trail.

    Handles both telemetry location key styles (``lat``/``lon`` and
    ``latitude``/``longitude``). The accumulated trail is published as
    ``traversed_path`` — the same field the demo feed produces — so the API
    and map show the road-following path the vehicle actually drove.
    """
    tele = record.get("telemetry") or {}
    loc = tele.get("location") or {}
    if not isinstance(loc, dict):
        return record

    lat: Optional[float] = None
    lon: Optional[float] = None
    if loc.get("lat") is not None and loc.get("lon") is not None:
        lat, lon, lkey, okey = float(loc["lat"]), float(loc["lon"]), "lat", "lon"
    elif loc.get("latitude") is not None and loc.get("longitude") is not None:
        lat, lon, lkey, okey = float(loc["latitude"]), float(loc["longitude"]), "latitude", "longitude"
    if lat is None or lon is None:
        return record

    slat, slon = snap_fix(lat, lon)
    loc[lkey], loc[okey] = slat, slon

    asset = str(record.get("asset_id", "UNKNOWN"))
    hist = _history.setdefault(asset, [])
    if not hist or abs(hist[-1][0] - slat) > 1e-7 or abs(hist[-1][1] - slon) > 1e-7:
        hist.append((slat, slon))
        if len(hist) > _HISTORY_CAP:
            del hist[: len(hist) - _HISTORY_CAP]
    loc["traversed_path"] = [(p[0], p[1]) for p in hist]
    return record


def clear_history(asset_id: Optional[str] = None) -> None:
    """Drop accumulated trails (all assets, or one) — used by tests and resets."""
    if asset_id is None:
        _history.clear()
    else:
        _history.pop(asset_id, None)
