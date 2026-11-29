"""VoltGrid Autopilot: automatic fleet dispatch based on charge and temperature.

Watches enriched telemetry and decides, per vehicle, when a charging reroute is
needed:

- CRITICAL_THERMAL  -> nearest hub (active cooling on the DC charger).
- CRITICAL_RANGE / WATCH (range deficit) -> best hub by MCDA score
  (``score_hubs_for_vehicle``: detour overhead + charge time + queue delay).
- Already REROUTING / CHARGING / charging -> hands off, no re-dispatch.

Decisions are pure and unit-tested (``decide_action``); the ``Autopilot`` class
adds a per-asset cooldown and invokes a dispatch callback (demo: direct
simulator reroute; production: the Kafka dispatch publisher).

The module-level enabled flag is shared with the REST API
(``GET/POST /api/autopilot``) so the console can toggle autopilot at runtime.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from typing import Any, Callable, Optional

from backend.charger_router import nearest_hub_distance_km, score_hubs_for_vehicle
from backend.live_routes import get_route as get_live_route

logger = logging.getLogger("voltgrid.autopilot")

# How long to wait before re-dispatching the same asset (seconds). Long enough
# that a van which just left a charger is not immediately sent back.
DEFAULT_COOLDOWN_SEC: float = 60.0
BASE_ARRIVAL_RESERVE_PCT: float = 15.0
POST_DELIVERY_ESCAPE_FLOOR_PCT: float = 8.0

_lock = threading.Lock()
_enabled: bool = True


def is_enabled() -> bool:
    with _lock:
        return _enabled


def set_enabled(value: bool) -> None:
    global _enabled
    with _lock:
        _enabled = bool(value)
    logger.info("Autopilot %s", "enabled" if _enabled else "disabled")


@dataclass
class AutopilotDecision:
    """Mutable so dispatch layers can relabel the reason with provenance
    (e.g. "— awaiting Condense", "Condense: …") before it is broadcast."""

    asset_id: str
    action: str  # "REROUTE_TO_CHARGER"
    target_hub_id: str
    reason: str


def _nearest_hub(lat: float, lon: float) -> Optional[dict[str, Any]]:
    scored = score_hubs_for_vehicle(lat, lon, effective_range_km=999.0, current_soc_pct=50.0)
    if not scored:
        return None
    return min(scored, key=lambda h: h.get("distance_km", 0.0))


def decide_action(asset_id: str, enriched: dict[str, Any]) -> Optional[AutopilotDecision]:
    """Pure decision function: what should autopilot do with this vehicle now?

    ``enriched`` is a Condense-pipeline enriched telemetry payload. Returns
    None when no intervention is needed.
    """
    if not enriched:
        return None

    fleet_state = enriched.get("fleet_state") or ""
    charging = enriched.get("charging") or {}
    battery = enriched.get("battery") or {}
    location = enriched.get("location") or {}

    # Hands-off states: already executing a plan or mid-charge.
    if fleet_state in ("REROUTING", "CHARGING") or charging.get("is_charging"):
        return None

    try:
        lat = float(location["latitude"])
        lon = float(location["longitude"])
        soc = float(battery.get("state_of_charge_pct", 0.0))
    except (KeyError, TypeError, ValueError):
        return None

    effective_range_km = float(enriched.get("effective_range_km") or 0.0)
    remaining_route_km = float(location.get("remaining_route_km") or 0.0)
    capacity_kwh = float(enriched.get("battery_capacity_kwh") or 40.5)
    wh_per_km = float(enriched.get("wh_per_km_rolling") or 145.0)
    soh = float(battery.get("state_of_health_pct", 100.0))
    speed_kmh = float(location.get("speed_kmh") or 30.0)

    # Arrived (or about to): let the charge/mission-chaining handoff take over.
    if remaining_route_km <= 0.5:
        return None

    # Already parked at a hub with a full-ish pack: a reroute can add no charge
    # and would only rebuild the route. Let the vehicle finish its business.
    if soc >= 78.0 and nearest_hub_distance_km(lat, lon) <= 0.5:
        return None

    temp_max_c = float(battery.get("battery_temp_max_c") or 0.0)
    coolant_delta_c = float(enriched.get("coolant_delta_c") or 0.0)
    thermal_issue = temp_max_c >= 42.0 or coolant_delta_c >= 5.5

    # 1. Thermal emergency override: never wait until delivery end when overheating.
    if fleet_state == "CRITICAL_THERMAL" or (fleet_state == "WATCH" and thermal_issue):
        hub = _nearest_hub(lat, lon)
        if not hub:
            return None
        return AutopilotDecision(
            asset_id=asset_id,
            action="REROUTE_TO_CHARGER",
            target_hub_id=hub["hub_id"],
            reason=(
                f"Thermal stress ({temp_max_c:.1f}°C pack): "
                f"routing to nearest hub {hub['name']} for active cooling"
            ),
        )

    # Resolve the van's actual destination for corridor-aware detour & escape checks.
    live_route = get_live_route(asset_id)
    corridor_dest = live_route.dest if live_route and live_route.dest else None

    # 2. Trip feasibility check: 15% dynamic reserve + post-delivery escape buffer.
    reserve_pct = float(enriched.get("dynamic_reserve_pct") or BASE_ARRIVAL_RESERVE_PCT)
    if "projected_arrival_soc_pct" in enriched:
        projected_arrival_soc = float(enriched["projected_arrival_soc_pct"])
    else:
        usable_kwh = max(capacity_kwh * (soh / 100.0), 1.0)
        aux_kw = float(enriched.get("aux_power_kw") or 1.2)
        eta_hours = remaining_route_km / max(speed_kmh, 24.0)
        trip_energy_kwh = (remaining_route_km * wh_per_km) / 1000.0 + eta_hours * aux_kw
        projected_arrival_soc = max(0.0, soc - (trip_energy_kwh / usable_kwh) * 100.0)

    escape_soc_pct = 0.0
    if corridor_dest is not None:
        usable_kwh = max(capacity_kwh * (soh / 100.0), 1.0)
        escape_km = nearest_hub_distance_km(corridor_dest[0], corridor_dest[1])
        escape_soc_pct = ((escape_km * wh_per_km) / 1000.0 / usable_kwh) * 100.0

    can_finish_safely = (
        projected_arrival_soc >= reserve_pct
        and (projected_arrival_soc - escape_soc_pct) >= POST_DELIVERY_ESCAPE_FLOOR_PCT
        and effective_range_km >= remaining_route_km
    )

    if can_finish_safely:
        return None

    # Autopilot only intervenes to prevent a dead-battery / stranding situation.
    needs_charge = (
        projected_arrival_soc < reserve_pct
        or (projected_arrival_soc - escape_soc_pct) < POST_DELIVERY_ESCAPE_FLOOR_PCT
        or effective_range_km + 0.5 < remaining_route_km
        or fleet_state == "CRITICAL_RANGE"
    )
    if not needs_charge:
        return None

    scored = score_hubs_for_vehicle(
        lat,
        lon,
        effective_range_km,
        current_soc_pct=soc,
        current_soh_pct=soh,
        wh_per_km=wh_per_km,
        corridor_dest=corridor_dest,
        battery_capacity_kwh=capacity_kwh,
    )
    if not scored:
        return None

    reachable = [h for h in scored if h.get("is_reachable")]
    if reachable:
        best = reachable[0]
        if effective_range_km + 0.5 < remaining_route_km:
            reason = (
                f"Range deficit: {effective_range_km:.0f} km range for {remaining_route_km:.0f} km "
                f"(proj {projected_arrival_soc:.0f}% < {reserve_pct:.0f}% reserve) -> {best['name']}"
            )
        elif projected_arrival_soc < reserve_pct:
            reason = (
                f"Low battery ({soc:.0f}% SoC, proj {projected_arrival_soc:.0f}% at dock < {reserve_pct:.0f}%): "
                f"en-route charge at {best['name']}"
            )
        else:
            reason = (
                f"Low battery ({soc:.0f}% SoC, post-delivery escape margin "
                f"{projected_arrival_soc - escape_soc_pct:.0f}% < {POST_DELIVERY_ESCAPE_FLOOR_PCT:.0f}%): "
                f"en-route charge at {best['name']}"
            )
    else:
        # Emergency limp fallback: pick closest hub by distance if none meets the escape floor
        best = min(scored, key=lambda h: h.get("distance_km", 0.0))
        reason = (
            f"Zero-margin emergency ({soc:.0f}% SoC): "
            f"proceed to closest hub {best['name']}"
        )

    return AutopilotDecision(
        asset_id=asset_id,
        action="REROUTE_TO_CHARGER",
        target_hub_id=best["hub_id"],
        reason=reason,
    )


class Autopilot:
    """Stateful dispatcher: applies ``decide_action`` with a per-asset cooldown."""

    def __init__(
        self,
        dispatch: Callable[[AutopilotDecision], bool],
        cooldown_sec: float = DEFAULT_COOLDOWN_SEC,
    ) -> None:
        self.dispatch = dispatch
        self.cooldown_sec = cooldown_sec
        self._last_dispatch: dict[str, float] = {}
        self._lock = threading.Lock()

    def on_telemetry(self, asset_id: str, enriched: dict[str, Any]) -> Optional[AutopilotDecision]:
        """Evaluate one enriched telemetry event; dispatch when warranted."""
        if not is_enabled():
            return None

        decision = decide_action(asset_id, enriched)
        if decision is None:
            return None

        now = time.monotonic()
        with self._lock:
            last = self._last_dispatch.get(asset_id)
            if last is not None and now - last < self.cooldown_sec:
                return None

        try:
            ok = self.dispatch(decision)
        except Exception as exc:  # noqa: BLE001 - dispatch must never kill the feed loop
            logger.warning("Autopilot dispatch failed for %s: %s", asset_id, exc)
            return None
        if not ok:
            return None

        with self._lock:
            self._last_dispatch[asset_id] = now

        logger.info(
            "[autopilot] %s -> %s (%s)",
            decision.asset_id,
            decision.target_hub_id,
            decision.reason,
        )
        return decision

    def mark_manual_dispatch(self, asset_id: str) -> None:
        """Refresh cooldown when a human operator dispatches a manual reroute."""
        with self._lock:
            self._last_dispatch[asset_id] = time.monotonic()

    def reset(self) -> None:
        with self._lock:
            self._last_dispatch.clear()
