"""Door-to-door journey planning with charging stops (EVRP-lite).

The planner scans the *whole* journey — not just the next detour — and finds
the minimum door-to-door time path from the vehicle's current position to its
delivery dock, freely inserting charging stops at any hub. The search is
Dijkstra over a small graph whose state is ``(location, state-of-charge)``:

*   nodes  — current position, the delivery dock, and every charging hub;
*   drive edges — street-time cost, energy drawn from the pack (a leg is only
    traversable if the van can arrive with charge left);
*   charge edges — available at hubs: time cost of replenishment (plus the
    hub's queue estimate) in exchange for a higher SoC, capped at 80% to
    avoid the CV taper.

Cost = drive time + charge time + queue time, exactly the delay model used by
the hub scorer. With at most a handful of hubs the state space is tiny and
Dijkstra returns the provably optimal charging sequence.

Geometry for the winning legs is fetched from the street router (with the
usual curved fallback) so the map draws roads, not straight lines. The search
itself uses great-circle estimates so it never blocks on the network.
"""

from __future__ import annotations

import heapq
import logging
import math
from dataclasses import dataclass, field
from typing import Any, Callable, List, Optional, Sequence, Tuple

from backend.charger_router import haversine_km
from simulator.config import CHARGING_HUBS

logger = logging.getLogger("voltgrid.journey_planner")

Waypoint = Tuple[float, float]

# Planning constants (urban Bengaluru delivery profile).
ROAD_FACTOR = 1.25  # street distance vs great-circle
URBAN_SPEED_KMH = 36.0
CHARGE_TARGET_SOC_PCT = 80.0
CHARGE_EFFICIENCY = 0.85  # DC fast-charge effective power fraction
SOC_STEP_PCT = 2.0  # SoC quantisation for the search graph
MIN_ARRIVAL_SOC_PCT = 1.0  # a drive leg must arrive with some charge left
DEFAULT_CAPACITY_KWH = 40.5
DEFAULT_WH_PER_KM = 145.0

GeometryFn = Callable[[float, float, float, float], List[Waypoint]]


@dataclass
class JourneyLeg:
    kind: str  # "drive" | "charge"
    from_name: str
    to_name: str
    from_latlon: Waypoint
    to_latlon: Waypoint
    hub_id: Optional[str] = None
    distance_km: float = 0.0
    drive_min: Optional[float] = None
    charge_min: Optional[float] = None
    queue_min: Optional[float] = None
    soc_start_pct: float = 0.0
    soc_end_pct: float = 0.0
    waypoints: List[Waypoint] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "from_name": self.from_name,
            "to_name": self.to_name,
            "from_latlon": [self.from_latlon[0], self.from_latlon[1]],
            "to_latlon": [self.to_latlon[0], self.to_latlon[1]],
            "hub_id": self.hub_id,
            "distance_km": round(self.distance_km, 2),
            "drive_min": round(self.drive_min, 1) if self.drive_min is not None else None,
            "charge_min": round(self.charge_min, 1) if self.charge_min is not None else None,
            "queue_min": round(self.queue_min, 1) if self.queue_min is not None else None,
            "soc_start_pct": round(self.soc_start_pct, 1),
            "soc_end_pct": round(self.soc_end_pct, 1),
            "waypoints": [[round(lat, 6), round(lon, 6)] for lat, lon in self.waypoints],
        }


@dataclass
class JourneyPlan:
    feasible: bool
    legs: List[JourneyLeg]
    total_min: float
    total_km: float
    charge_stops: int
    direct_feasible: bool
    direct_min: Optional[float]
    direct_shortfall_km: float
    via_label: str  # human summary of the charging sequence
    states_explored: int = 0  # (location, battery) states settled by the search
    state_space: int = 0  # total (location, battery) states the search could reach

    def to_dict(self) -> dict[str, Any]:
        return {
            "algorithm": "dijkstra",
            "feasible": self.feasible,
            "total_min": round(self.total_min, 1),
            "total_km": round(self.total_km, 2),
            "charge_stops": self.charge_stops,
            "states_explored": self.states_explored,
            "state_space": self.state_space,
            "via_label": self.via_label,
            "direct": {
                "feasible": self.direct_feasible,
                "minutes": round(self.direct_min, 1) if self.direct_min is not None else None,
                "shortfall_km": round(self.direct_shortfall_km, 2),
            },
            "legs": [leg.to_dict() for leg in self.legs],
        }


def _queue_min_for(hub: Any) -> float:
    """Queue estimate from free-port scarcity (same model as the hub scorer)."""
    return round(max(0.0, (5.0 - hub.available_ports) * 2.5), 1)


def _charge_min_for(soc_from_pct: float, soc_to_pct: float, usable_kwh: float, hub: Any) -> float:
    delta_kwh = max(0.0, (soc_to_pct - soc_from_pct)) / 100.0 * usable_kwh
    power_kw = max(float(getattr(hub, "max_power_kw", 50.0)), 10.0) * CHARGE_EFFICIENCY
    return round((delta_kwh / power_kw) * 60.0, 1)


def plan_journey(
    start_lat: float,
    start_lon: float,
    dest_lat: float,
    dest_lon: float,
    soc_pct: float,
    *,
    usable_kwh: float = DEFAULT_CAPACITY_KWH,
    wh_per_km: float = DEFAULT_WH_PER_KM,
    drain_scale: float = 1.0,
    queue_min_fn: Optional[Callable[[Any], float]] = None,
    geometry_fn: Optional[GeometryFn] = None,
    include_geometry: bool = True,
) -> JourneyPlan:
    """Minimum door-to-door time journey, inserting charging stops as needed.

    ``drain_scale`` > 1 models accelerated demo drain (production uses 1.0);
    ``geometry_fn`` fetches street geometry for the winning drive legs.
    """
    usable_kwh = max(float(usable_kwh), 1.0)
    wh_per_km = max(float(wh_per_km), 60.0) * max(float(drain_scale), 0.1)

    start: Waypoint = (float(start_lat), float(start_lon))
    dest: Waypoint = (float(dest_lat), float(dest_lon))
    hubs = list(CHARGING_HUBS)
    queue_of = queue_min_fn or _queue_min_for

    # Node layout: 0 = start, 1 = dest, 2.. = hubs.
    nodes: List[Tuple[str, Waypoint, Optional[Any]]] = [
        ("Current position", start, None),
        ("Delivery dock", dest, None),
        *((h.name, (h.latitude, h.longitude), h) for h in hubs),
    ]
    n = len(nodes)

    # Pairwise estimates (great-circle x road factor) — no network in the search.
    dist = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(i + 1, n):
            d = haversine_km(nodes[i][1][0], nodes[i][1][1], nodes[j][1][0], nodes[j][1][1]) * ROAD_FACTOR
            dist[i][j] = dist[j][i] = d

    def drive_energy_pct(i: int, j: int) -> float:
        return (dist[i][j] * wh_per_km / 1000.0) / usable_kwh * 100.0

    def drive_min(i: int, j: int) -> float:
        return dist[i][j] / URBAN_SPEED_KMH * 60.0

    # ---- direct (no-charge) reference -----------------------------------
    # Feasibility uses the SAME bucket-quantised predicate as the search edges
    # below, so "plan is direct" and "direct is feasible" can never disagree.
    def bucket(soc: float) -> int:
        return int(math.floor(min(100.0, max(0.0, soc)) / SOC_STEP_PCT))

    direct_energy = drive_energy_pct(0, 1)
    direct_feasible = bucket(soc_pct) * SOC_STEP_PCT - direct_energy >= MIN_ARRIVAL_SOC_PCT
    direct_min = drive_min(0, 1) if direct_feasible else None
    direct_shortfall_km = 0.0
    if not direct_feasible:
        deficit_pct = direct_energy - max(0.0, soc_pct - MIN_ARRIVAL_SOC_PCT)
        direct_shortfall_km = round(deficit_pct / 100.0 * usable_kwh / (wh_per_km / 1000.0), 2)

    # ---- Dijkstra over (node, soc bucket) -------------------------------
    start_state = (0, bucket(soc_pct))
    # cost_minutes, node, soc_bucket, predecessor
    pq: List[Tuple[float, int, int, Optional[Tuple[int, int]]]] = [(0.0, start_state[0], start_state[1], None)]
    best: dict[Tuple[int, int], float] = {start_state: 0.0}
    pred: dict[Tuple[int, int], Optional[Tuple[int, int]]] = {start_state: None}
    goal_state: Optional[Tuple[int, int]] = None
    states_explored = 0
    state_space = n * (round(100.0 / SOC_STEP_PCT) + 1)

    while pq:
        cost, i, b, _ = heapq.heappop(pq)
        if best.get((i, b), math.inf) < cost - 1e-9:
            continue
        states_explored += 1
        if i == 1:  # arrived at the dock
            goal_state = (i, b)
            break
        soc_here = b * SOC_STEP_PCT

        # Drive edges: must arrive with charge left.
        for j in range(n):
            if j == i:
                continue
            e = drive_energy_pct(i, j)
            if soc_here - e < MIN_ARRIVAL_SOC_PCT:
                continue
            nb = bucket(soc_here - e)
            ncost = cost + drive_min(i, j)
            key = (j, nb)
            if ncost < best.get(key, math.inf) - 1e-9:
                best[key] = ncost
                pred[key] = (i, b)
                heapq.heappush(pq, (ncost, j, nb, (i, b)))

        # Charge edge (hubs only): pay time + queue. Targets are battery-health
        # aware — besides topping to the 80% taper cap, the search may take a
        # "just enough for one onward hop + arrival margin" charge: less time at
        # high power means faster turnaround and less pack wear. Dijkstra picks
        # whichever target is actually fastest door-to-door.
        hub = nodes[i][2]
        if hub is not None and soc_here < CHARGE_TARGET_SOC_PCT:
            target_buckets = {bucket(CHARGE_TARGET_SOC_PCT)}
            for j in range(n):
                if j == i:
                    continue
                need = drive_energy_pct(i, j) + MIN_ARRIVAL_SOC_PCT
                tb = math.ceil(max(need, soc_here) / SOC_STEP_PCT)
                if tb <= bucket(CHARGE_TARGET_SOC_PCT):
                    target_buckets.add(tb)
            for tb in sorted(target_buckets):
                target_soc = tb * SOC_STEP_PCT
                if target_soc <= soc_here + 1e-9:
                    continue
                ncost = cost + _charge_min_for(soc_here, target_soc, usable_kwh, hub) + queue_of(hub)
                key = (i, tb)
                if ncost < best.get(key, math.inf) - 1e-9:
                    best[key] = ncost
                    pred[key] = (i, b)
                    heapq.heappush(pq, (ncost, i, tb, (i, b)))

    # ---- reconstruct ----------------------------------------------------
    def _nearest_geometry(a: Waypoint, b: Waypoint) -> List[Waypoint]:
        fn = geometry_fn
        if fn is None:
            from backend.charger_router import get_osrm_street_route as fn  # default street router
        try:
            pts = fn(a[0], a[1], b[0], b[1])
            return list(pts) if len(pts) >= 2 else [a, b]
        except Exception:
            return [a, b]

    if goal_state is None:
        # No feasible path even with charging (e.g. SoC 0): return an empty plan
        # with the direct shortfall so the UI can say why.
        return JourneyPlan(
            feasible=False,
            legs=[],
            total_min=0.0,
            total_km=0.0,
            charge_stops=0,
            direct_feasible=direct_feasible,
            direct_min=direct_min,
            direct_shortfall_km=direct_shortfall_km,
            via_label="No feasible route",
            states_explored=states_explored,
            state_space=state_space,
        )

    chain: List[Tuple[int, int]] = []
    state: Optional[Tuple[int, int]] = goal_state
    while state is not None:
        chain.append(state)
        state = pred[state]
    chain.reverse()

    legs: List[JourneyLeg] = []
    for (i, b), (j, b_next) in zip(chain, chain[1:]):
        soc_i = b * SOC_STEP_PCT
        soc_j = b_next * SOC_STEP_PCT
        if i == j:
            # Charge stop at hub i.
            hub = nodes[i][2]
            legs.append(
                JourneyLeg(
                    kind="charge",
                    from_name=nodes[i][0],
                    to_name=nodes[i][0],
                    from_latlon=nodes[i][1],
                    to_latlon=nodes[i][1],
                    hub_id=getattr(hub, "hub_id", None),
                    charge_min=_charge_min_for(soc_i, soc_j, usable_kwh, hub),
                    queue_min=queue_of(hub),
                    soc_start_pct=soc_i,
                    soc_end_pct=soc_j,
                )
            )
        else:
            legs.append(
                JourneyLeg(
                    kind="drive",
                    from_name=nodes[i][0],
                    to_name=nodes[j][0],
                    from_latlon=nodes[i][1],
                    to_latlon=nodes[j][1],
                    hub_id=getattr(nodes[j][2], "hub_id", None) if nodes[j][2] is not None else None,
                    distance_km=dist[i][j],
                    drive_min=drive_min(i, j),
                    soc_start_pct=soc_i,
                    soc_end_pct=soc_j,
                    waypoints=(
                        _nearest_geometry(nodes[i][1], nodes[j][1])
                        if include_geometry
                        else [nodes[i][1], nodes[j][1]]
                    ),
                )
            )

    total_min = best[goal_state]
    total_km = sum(leg.distance_km for leg in legs)
    charge_stops = sum(1 for leg in legs if leg.kind == "charge")
    via_names = [leg.to_name for leg in legs if leg.kind == "charge"]
    via_label = "Direct" if charge_stops == 0 else " via " + " → ".join(via_names)

    return JourneyPlan(
        feasible=True,
        legs=legs,
        total_min=total_min,
        total_km=total_km,
        charge_stops=charge_stops,
        direct_feasible=direct_feasible,
        direct_min=direct_min,
        direct_shortfall_km=direct_shortfall_km,
        via_label=via_label,
        states_explored=states_explored,
        state_space=state_space,
    )
