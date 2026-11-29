"""Closed-loop 1 Hz EV battery telemetry simulator for VoltGrid Bengaluru fleet (EV_041..EV_045).

Supports:
- Closed-loop rerouting to DC fast-charging hubs upon receiving REROUTE_TO_CHARGER commands.
- Realistic DC fast-charging state machine: speed=0, negative charging current, climbing SoC, active cooling.
- Background Kafka consumer listening to `loner_ev_commands`.
- Scripted `--demo` mode and interactive terminal triggers.
"""

from __future__ import annotations

import argparse
import json
import logging
import math
import os
import random
import signal
import sys
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from confluent_kafka import Consumer, Producer

from simulator.config import (
    CHARGING_HUBS_BY_ID,
    KAFKA_COMMANDS_TOPIC,
    KAFKA_RAW_TOPIC,
    TICK_INTERVAL_SEC,
    ChargingHub,
    get_kafka_consumer_config,
    get_kafka_producer_config,
)
from simulator.routes_blr import (
    DELIVERY_DESTINATIONS,
    VEHICLE_PROFILES,
    VehicleRouteProfile,
    Waypoint,
    compute_segment_lengths_km,
    generate_detour_waypoints,
    haversine_km,
    interpolate_along_route,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("voltgrid.simulator")

# Demo energy compression: the pack visibly drains DRAIN_ACCEL times faster than
# physics so charging / rerouting cycles play out within a short demo session.
# Every arrival-SoC projection (this module, the demo feed, autopilot) must use
# the same factor or reserve checks fire far too late.
DRAIN_ACCEL = 3.0
THERMAL_GATE_MAX_C = 42.0  # no fast charge above a hot pack — pre-condition first


def _autopilot_enabled() -> bool:
    """Whether the console's Autopilot (Auto toggle) is currently on.

    The simulator's pre-job charge detours are autopilot behaviour: with Auto
    off the operator is in charge, so the vehicle takes the job as-is and may
    limp to its floor — the operator can dispatch a charge manually.
    """
    try:
        from backend.autopilot import is_enabled

        return bool(is_enabled())
    except Exception:
        return True

VehicleMode = Literal["DRIVING", "REROUTING", "CHARGING", "RESUMED"]


def _stable_asset_phase(asset_id: str) -> int:
    """Deterministic per-asset phase offset (0..6) for the speed wave.

    Unlike ``hash()``, this is stable across processes so simulator runs are
    reproducible regardless of PYTHONHASHSEED.
    """
    return sum(ord(ch) for ch in asset_id) % 7


@dataclass
class VehicleSimState:
    """Mutable per-vehicle state machine updated at 1 Hz."""

    profile: VehicleRouteProfile
    mode: VehicleMode = "DRIVING"
    current_waypoints: list[Waypoint] = field(init=False)
    segment_lengths: list[float] = field(init=False)
    segment_idx: int = 0
    segment_progress_km: float = 0.0

    current_lat: float = field(init=False)
    current_lon: float = field(init=False)
    current_heading: float = 0.0

    soc_pct: float = field(init=False)
    soh_pct: float = field(init=False)
    temp_avg_c: float = field(init=False)
    temp_max_c: float = field(init=False)
    coolant_inlet_c: float = 28.5
    coolant_outlet_c: float = 31.5

    # Charging state fields
    is_charging: bool = False
    target_hub_id: str | None = None
    trip_hub_id: str | None = None
    charging_power_kw: float = 0.0
    target_soc_pct: float = 80.0
    charging_ticks: int = 0

    tick_count: int = 0

    # Chained-delivery mission state: after each drop the van continues from the
    # delivery spot with a fresh destination instead of respawning at the start.
    mission_count: int = 0
    mission_complete: bool = False
    delivery_pause_ticks: int = 0
    current_dest: Waypoint = field(init=False)
    current_dest_name: str = ""
    extra_remaining_km: float = field(init=False)
    _mission_rng: random.Random = field(init=False, repr=False)

    def __post_init__(self) -> None:
        self._mission_rng = random.Random(f"{self.profile.asset_id}:chained-missions")
        self.reset_to_profile()

    def reset_to_profile(self) -> None:
        """Reset vehicle to its initial profile values."""
        self.mode = "DRIVING"
        self.current_waypoints = list(self.profile.waypoints)
        self.segment_lengths = compute_segment_lengths_km(self.current_waypoints)
        self.segment_idx = 0
        self.segment_progress_km = 0.0
        self.current_lat, self.current_lon = self.current_waypoints[0]
        self.current_heading = 0.0

        self.soc_pct = self.profile.initial_soc_pct
        self.soh_pct = self.profile.initial_soh_pct
        self.temp_avg_c = self.profile.initial_temp_c
        self.temp_max_c = round(self.profile.initial_temp_c + 1.5, 2)
        self.is_charging = False
        self.target_hub_id = None
        self.trip_hub_id = None
        self.charging_power_kw = 0.0
        self.charging_ticks = 0
        self.thermal_gated = False

        self.mission_count = 0
        self.mission_complete = False
        self.delivery_pause_ticks = 0
        self.current_dest = self.profile.waypoints[-1]
        self.current_dest_name = ""
        self.extra_remaining_km = self.profile.extra_remaining_km

        if self.profile.scenario == "thermal_stress":
            self.coolant_inlet_c = 34.0
            self.coolant_outlet_c = 39.8
        else:
            self.coolant_inlet_c = 28.5
            self.coolant_outlet_c = 31.3

    def reroute_to_hub(self, hub_id: str) -> bool:
        """Steer the vehicle towards the designated charging hub."""
        hub = CHARGING_HUBS_BY_ID.get(hub_id)
        if not hub:
            logger.warning("Reroute failed: unknown hub_id '%s'", hub_id)
            return False

        logger.info(
            "[%s] Executing REROUTE_TO_CHARGER towards %s (%s)",
            self.profile.asset_id,
            hub.hub_id,
            hub.name,
        )
        try:
            from backend.charger_router import get_osrm_street_route

            detour_pts = get_osrm_street_route(
                self.current_lat, self.current_lon, hub.latitude, hub.longitude
            )
            detour = tuple(detour_pts) if len(detour_pts) >= 2 else generate_detour_waypoints(
                (self.current_lat, self.current_lon),
                (hub.latitude, hub.longitude),
                num_intermediate=6,
            )
        except Exception:
            detour = generate_detour_waypoints(
                (self.current_lat, self.current_lon),
                (hub.latitude, hub.longitude),
                num_intermediate=6,
            )
        # Anchor the route at current van position so it never cuts across blocks
        if not detour or detour[0] != (self.current_lat, self.current_lon):
            detour = [(self.current_lat, self.current_lon), *detour]
        self.current_waypoints = list(detour)
        self.segment_lengths = compute_segment_lengths_km(self.current_waypoints)
        self.segment_idx = 0
        self.segment_progress_km = 0.0
        _, _, detour_heading, _ = interpolate_along_route(
            self.current_waypoints,
            self.segment_lengths,
            0,
            0.0,
        )
        self.current_heading = detour_heading
        self.target_hub_id = hub.hub_id
        self.trip_hub_id = hub.hub_id
        self.mode = "REROUTING"

        # Health-aware charge target: just enough energy to finish the remaining
        # mission with reserve and post-delivery escape margin — quantised up,
        # floored at +8% over arrival, and never past the 80% DC fast-charge
        # taper cap. Chained deliveries are covered by the pre-job feasibility
        # check and the <=25% SoC hard guard.
        try:
            from backend.charger_router import nearest_hub_distance_km

            wh_per_km = 145.0 * self.profile.wh_per_km_factor
            usable_kwh = max(self.profile.battery_capacity_kwh * (self.soh_pct / 100.0), 1.0)
            dest_lat, dest_lon = self.current_dest
            mission_km = haversine_km(hub.latitude, hub.longitude, dest_lat, dest_lon) * 1.25
            escape_km = nearest_hub_distance_km(dest_lat, dest_lon)
            need_pct = (
                ((mission_km + escape_km) * wh_per_km) / 1000.0 / usable_kwh * 100.0 * DRAIN_ACCEL
            )
            self.target_soc_pct = min(80.0, max(self.soc_pct + 8.0, need_pct + 15.0))
        except Exception:
            self.target_soc_pct = 80.0
        return True

    def start_next_mission(self) -> None:
        """Chain the next delivery to a fixed deterministic destination for this van.

        Each van cycles through a fixed pair of Bengaluru destinations (excluding
        its current spot) so routes never bounce randomly. If current SoC cannot
        complete the next job while staying above the 15% reserve + 8% post-delivery
        escape floor, route to the best charging hub first.
        """
        self.mission_count += 1
        fixed_loops: dict[str, tuple[int, ...]] = {
            "EV_041": (3, 0, 2),   # Whitefield ITPL -> MG Road -> Koramangala
            "EV_042": (8, 5, 1),   # Electronic City -> Jayanagar -> Indiranagar
            "EV_043": (6, 9, 7),   # Hebbal -> Marathahalli -> Yelahanka
            "EV_044": (10, 4, 11), # Rajajinagar -> JP Nagar -> Banashankari
            "EV_045": (7, 1, 3),   # Yelahanka -> Indiranagar -> Whitefield
        }
        loop_indices = fixed_loops.get(self.profile.asset_id, tuple(range(len(DELIVERY_DESTINATIONS))))
        ordered = [DELIVERY_DESTINATIONS[i % len(DELIVERY_DESTINATIONS)] for i in loop_indices]
        candidates = [
            d for d in ordered
            if haversine_km(self.current_lat, self.current_lon, d[1][0], d[1][1]) > 1.0
        ] or [
            d for d in DELIVERY_DESTINATIONS
            if haversine_km(self.current_lat, self.current_lon, d[1][0], d[1][1]) > 1.0
        ] or list(DELIVERY_DESTINATIONS)
        dest_name, (dest_lat, dest_lon) = candidates[(self.mission_count - 1) % len(candidates)]
        next_dest: Waypoint = (dest_lat, dest_lon)
        start: Waypoint = (self.current_lat, self.current_lon)

        try:
            from backend.charger_router import get_osrm_street_route

            pts = get_osrm_street_route(start[0], start[1], dest_lat, dest_lon)
            waypoints = (
                list(pts)
                if len(pts) >= 2
                else generate_detour_waypoints(start, next_dest, num_intermediate=8)
            )
        except Exception:
            waypoints = list(generate_detour_waypoints(start, next_dest, num_intermediate=8))
        if not waypoints or waypoints[0] != start:
            waypoints.insert(0, start)

        self.current_dest = next_dest
        self.current_dest_name = dest_name
        self.extra_remaining_km = 0.0
        self.mission_complete = False
        self.trip_hub_id = None

        # Pre-job feasibility check: ensure we can finish the new job above 15% + escape buffer.
        # Projections use DRAIN_ACCEL so they match the pack's actual drain rate.
        seg_lens = compute_segment_lengths_km(waypoints)
        next_route_km = sum(seg_lens)
        wh_per_km = 145.0 * self.profile.wh_per_km_factor
        usable_kwh = max(self.profile.battery_capacity_kwh * (self.soh_pct / 100.0), 1.0)
        trip_energy_kwh = (next_route_km * wh_per_km) / 1000.0 * DRAIN_ACCEL
        proj_arr_soc = self.soc_pct - (trip_energy_kwh / usable_kwh) * 100.0

        try:
            from backend.charger_router import nearest_hub_distance_km, score_hubs_for_vehicle

            escape_km = nearest_hub_distance_km(dest_lat, dest_lon)
            escape_soc = ((escape_km * wh_per_km) / 1000.0 / usable_kwh) * 100.0 * DRAIN_ACCEL
            if (self.soc_pct < 35.0 or proj_arr_soc < 22.0 or (proj_arr_soc - escape_soc) < 12.0) and _autopilot_enabled():
                effective_range = (usable_kwh * (self.soc_pct / 100.0) * 1000.0) / max(wh_per_km, 60.0)
                scored = score_hubs_for_vehicle(
                    self.current_lat,
                    self.current_lon,
                    effective_range,
                    current_soc_pct=self.soc_pct,
                    current_soh_pct=self.soh_pct,
                    wh_per_km=wh_per_km,
                    corridor_dest=self.current_dest,
                    battery_capacity_kwh=self.profile.battery_capacity_kwh,
                    drain_scale=DRAIN_ACCEL,
                )
                best_hub = next((h for h in scored if h.get("is_reachable")), scored[0] if scored else None)
                if best_hub and self.reroute_to_hub(best_hub["hub_id"]):
                    logger.info(
                        "[%s] Pre-job charge needed before %s (proj arrival %.1f%%). Routing to %s.",
                        self.profile.asset_id,
                        dest_name,
                        proj_arr_soc,
                        scored[0]["hub_id"],
                    )
                    return
        except Exception:
            pass

        self.current_waypoints = waypoints
        self.segment_lengths = seg_lens
        self.segment_idx = 0
        self.segment_progress_km = 0.0
        _, _, next_heading, _ = interpolate_along_route(
            self.current_waypoints,
            self.segment_lengths,
            0,
            0.0,
        )
        self.current_heading = next_heading
        self.mode = "DRIVING"
        self.delivery_pause_ticks = 0
        logger.info(
            "[%s] Delivery complete (drop #%d). New mission from delivery spot -> %s",
            self.profile.asset_id,
            self.mission_count,
            dest_name,
        )

    def step(self, dt_sec: float) -> dict[str, Any]:
        """Advance vehicle state by dt_sec and return an ev_battery_telemetry v1.0 payload."""
        self.tick_count += 1
        traversed_path = None
        usable_capacity_kwh = self.profile.battery_capacity_kwh * (self.soh_pct / 100.0)

        # Chain the next delivery from the current position (no respawn at start)
        if self.mission_complete and self.mode in ("DRIVING", "RESUMED"):
            self.start_next_mission()

        # ---------------------------------------------------------
        # 1. State Machine: CHARGING AT HUB
        # ---------------------------------------------------------
        if self.mode == "CHARGING":
            self.charging_ticks += 1
            speed_kmh = 0.0
            self.is_charging = True
            hub = CHARGING_HUBS_BY_ID.get(self.target_hub_id or "HUB_01")
            self.charging_power_kw = hub.max_power_kw if hub else 50.0

            # Thermal gate: never push high current into a hot pack. The session
            # pre-conditions (chills) first; power ramps only below the gate.
            self.thermal_gated = self.temp_max_c > THERMAL_GATE_MAX_C
            if self.thermal_gated:
                self.charging_power_kw = 0.0
                self.temp_avg_c = max(30.0, self.temp_avg_c - 3.0)
                self.temp_max_c = max(31.5, round(self.temp_avg_c + 1.2, 2))
                self.coolant_inlet_c = max(24.0, self.coolant_inlet_c - 1.5)
                self.coolant_outlet_c = max(27.5, round(self.coolant_inlet_c + 3.0, 2))
                logger.info(
                    "[%s] Thermal gate: pre-conditioning pack before fast charge.",
                    self.profile.asset_id,
                )
                battery_voltage = round(355.0 + (self.soc_pct / 100.0) * 35.0, 2)
                battery_current_amp = 0.0
                remaining_route_km = 0.0
            else:
                # Battery voltage during DC fast charge (360V - 390V)
                battery_voltage = round(355.0 + (self.soc_pct / 100.0) * 35.0, 2)
                # Negative current denotes DC fast charging into pack
                battery_current_amp = -round((self.charging_power_kw * 1000.0) / max(battery_voltage, 1.0), 2)

                # Accelerated charging rate for demo pacing (~3.5% SoC per tick)
                soc_gain_pct = (self.charging_power_kw * (dt_sec / 3600.0) / usable_capacity_kwh) * 100.0 * 2.8
                self.soc_pct = min(100.0, self.soc_pct + max(3.5, soc_gain_pct))

                # Active chiller cooling during fast charge (strong: pack recovers
                # to nominal within one short charge session)
                self.temp_avg_c = max(30.0, self.temp_avg_c - 2.5)
                self.temp_max_c = max(31.5, round(self.temp_avg_c + 1.2, 2))
                self.coolant_inlet_c = max(24.0, self.coolant_inlet_c - 1.2)
                self.coolant_outlet_c = max(27.5, round(self.coolant_inlet_c + 3.0, 2))

                remaining_route_km = 0.0

            # Check if charge target reached (e.g. 80%)
            if self.soc_pct >= self.target_soc_pct or self.charging_ticks >= 25:
                logger.info(
                    "[%s] Fast charging complete at %s (SoC: %.1f%%). Resuming mission.",
                    self.profile.asset_id,
                    self.target_hub_id,
                    self.soc_pct,
                )
                self.mode = "RESUMED"
                self.is_charging = False
                self.charging_power_kw = 0.0
                self.thermal_gated = False
                self.target_hub_id = None
                # The resume route is exact street geometry; the original
                # corridor's display extra must not inflate remaining distance.
                self.extra_remaining_km = 0.0
                # Route from charging hub to the current mission destination along shortest OSRM streets
                dest_lat, dest_lon = self.current_dest
                start: Waypoint = (self.current_lat, self.current_lon)
                try:
                    from backend.charger_router import get_osrm_street_route

                    cont_pts = get_osrm_street_route(
                        self.current_lat, self.current_lon, dest_lat, dest_lon
                    )
                    waypoints = (
                        list(cont_pts)
                        if len(cont_pts) >= 2
                        else list(generate_detour_waypoints((self.current_lat, self.current_lon), (dest_lat, dest_lon), num_intermediate=8))
                    )
                except Exception:
                    waypoints = list(generate_detour_waypoints((self.current_lat, self.current_lon), (dest_lat, dest_lon), num_intermediate=8))
                if not waypoints or waypoints[0] != (self.current_lat, self.current_lon):
                    waypoints.insert(0, (self.current_lat, self.current_lon))
                self.current_waypoints = waypoints
                self.segment_lengths = compute_segment_lengths_km(self.current_waypoints)
                self.segment_idx = 0
                self.segment_progress_km = 0.0
                _, _, next_heading, _ = interpolate_along_route(
                    self.current_waypoints,
                    self.segment_lengths,
                    0,
                    0.0,
                )
                self.current_heading = next_heading

        # ---------------------------------------------------------
        # 2. State Machine: DRIVING OR REROUTING
        # ---------------------------------------------------------
        else:
            self.is_charging = False
            self.charging_power_kw = 0.0

            speed_wave = math.sin(self.tick_count * 0.25 + _stable_asset_phase(self.profile.asset_id))
            speed_kmh = round(max(14.0, self.profile.base_speed_kmh + 4.5 * speed_wave), 2)

            if self.delivery_pause_ticks > 0 and self.mode == "DRIVING":
                self.delivery_pause_ticks -= 1
                speed_kmh = 0.0
                distance_km = 0.0
            else:
                # Calm 8x pacing keeps 1-second interpolation tightly aligned with street curves
                distance_km = (speed_kmh / 3600.0) * dt_sec * 8.0
                start_point = (self.current_lat, self.current_lon)
                start_segment = self.segment_idx
                route = self.current_waypoints
                self._advance_route(distance_km)
                traversed_path = [start_point, *route[start_segment + 1:self.segment_idx + 1]]

            lat, lon, heading, corridor_rem_km = interpolate_along_route(
                self.current_waypoints,
                self.segment_lengths,
                self.segment_idx,
                self.segment_progress_km,
            )
            self.current_lat = lat
            self.current_lon = lon
            self.current_heading = heading

            # Electrical & consumption model. The pack drains DRAIN_ACCEL times
            # faster than physics so charge/reroute cycles appear within a short
            # demo session — every arrival-SoC projection must use the same factor.
            wh_per_km = 145.0 * self.profile.wh_per_km_factor
            energy_used_kwh = (wh_per_km * distance_km) / 1000.0
            soc_delta_pct = (energy_used_kwh / max(usable_capacity_kwh, 1.0)) * 100.0 * DRAIN_ACCEL
            self.soc_pct = max(0.0, self.soc_pct - soc_delta_pct)

            # Hard safety guard: prioritize charging before battery gets low;
            # immediately dispatch to the best charging hub at <= 25% SoC.
            if self.mode in ("DRIVING", "RESUMED") and self.soc_pct <= 25.0 and _autopilot_enabled():
                try:
                    from backend.charger_router import score_hubs_for_vehicle

                    eff_range = (usable_capacity_kwh * (self.soc_pct / 100.0) * 1000.0) / max(wh_per_km, 60.0)
                    scored = score_hubs_for_vehicle(
                        self.current_lat,
                        self.current_lon,
                        eff_range,
                        current_soc_pct=self.soc_pct,
                        current_soh_pct=self.soh_pct,
                        wh_per_km=wh_per_km,
                        corridor_dest=self.current_dest,
                        battery_capacity_kwh=self.profile.battery_capacity_kwh,
                        drain_scale=DRAIN_ACCEL,
                    )
                    best_hub = next((h for h in scored if h.get("is_reachable")), scored[0] if scored else None)
                    if best_hub:
                        self.reroute_to_hub(best_hub["hub_id"])
                except Exception:
                    pass

            battery_voltage = round(305.0 + (self.soc_pct / 100.0) * 45.0, 2)
            power_kw = (wh_per_km * speed_kmh) / 1000.0
            battery_current_amp = round((power_kw * 1000.0) / max(battery_voltage, 1.0), 2)

            # Check if vehicle reached destination hub while REROUTING
            if self.mode == "REROUTING":
                hub = CHARGING_HUBS_BY_ID.get(self.target_hub_id or "")
                dist_to_hub_km = haversine_km(self.current_lat, self.current_lon, hub.latitude, hub.longitude) if hub else 0.0
                remaining_route_km = round(dist_to_hub_km, 2)

                if dist_to_hub_km <= 0.04 or (self.segment_idx >= len(self.segment_lengths) - 1 and self.segment_progress_km >= self.segment_lengths[-1] - 0.01):
                    logger.info(
                        "[%s] Arrived at %s (%s). Connecting DC fast charger...",
                        self.profile.asset_id,
                        hub.hub_id if hub else "HUB",
                        hub.name if hub else "",
                    )
                    if hub is not None:
                        self.current_lat = hub.latitude
                        self.current_lon = hub.longitude
                    self.mode = "CHARGING"
                    self.charging_ticks = 0
            else:
                remaining_route_km = round(corridor_rem_km + self.extra_remaining_km, 2)

            # Thermal behavior during driving: workload heating is distance-based
            # (a pack warms as it works), so pacing never changes the story, and
            # the coolant delta stays bounded below the 5.5 °C watch trigger
            # except under genuine stress.
            if self.profile.scenario == "thermal_stress":
                self.temp_avg_c += 0.42 * distance_km - max(0.0, (self.temp_avg_c - 38.0) * 0.012)
                self.temp_avg_c = min(47.2, max(29.5, self.temp_avg_c))
                self.temp_max_c = round(self.temp_avg_c + 2.2, 2)
                self.coolant_inlet_c = round(28.0 + (self.temp_avg_c - 30.0) * 0.45, 2)
                self.coolant_outlet_c = round(
                    self.coolant_inlet_c + 2.4 + min(2.2, max(0.0, (self.temp_avg_c - 38.0) * 0.45)),
                    2,
                )
            else:
                ambient_target = 32.5 if self.profile.scenario == "normal" else 35.0
                self.temp_avg_c += (ambient_target - self.temp_avg_c) * 0.05
                self.temp_max_c = round(self.temp_avg_c + 1.4, 2)
                self.coolant_inlet_c = round(28.0 + (self.temp_avg_c - 30.0) * 0.25, 2)
                self.coolant_outlet_c = round(self.coolant_inlet_c + 2.8, 2)

        if traversed_path is not None:
            # Hub arrival can snap away from the driven road; do not animate that jump.
            if (self.current_lat, self.current_lon) == (lat, lon):
                traversed_path.append((self.current_lat, self.current_lon))
            else:
                traversed_path = None

        timestamp_utc = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

        return {
            "schema_version": "1.0",
            "event_type": "ev_battery_telemetry",
            "timestamp_utc": timestamp_utc,
            "asset_id": self.profile.asset_id,
            "vehicle_model": self.profile.vehicle_model,
            "battery_capacity_kwh": self.profile.battery_capacity_kwh,
            "battery": {
                "state_of_charge_pct": round(self.soc_pct, 2),
                "state_of_health_pct": round(self.soh_pct, 2),
                "battery_voltage": battery_voltage,
                "battery_current_amp": battery_current_amp,
                "battery_temp_avg_c": round(self.temp_avg_c, 2),
                "battery_temp_max_c": round(self.temp_max_c, 2),
            },
            "charging": {
                "is_charging": self.is_charging,
                "is_rerouting": self.mode == "REROUTING",
                "charging_station_id": self.target_hub_id if self.is_charging else None,
                "target_hub_id": self.target_hub_id if self.mode in ("REROUTING", "CHARGING") else None,
                "trip_hub_id": self.trip_hub_id,
                "charging_power_kw": round(self.charging_power_kw, 2),
                "target_soc_pct": round(self.target_soc_pct, 1),
                "thermal_gated": bool(self.thermal_gated and self.is_charging),
            },
            "cooling": {
                "battery_coolant_inlet_temp_c": round(self.coolant_inlet_c, 2),
                "battery_coolant_outlet_temp_c": round(self.coolant_outlet_c, 2),
            },
            "location": {
                "latitude": self.current_lat,
                "longitude": self.current_lon,
                "speed_kmh": speed_kmh,
                "heading_deg": self.current_heading,
                **({"traversed_path": traversed_path} if traversed_path is not None else {}),
                "remaining_route_km": remaining_route_km,
                "mission_count": self.mission_count,
                "dest_lat": round(self.current_dest[0], 6),
                "dest_lon": round(self.current_dest[1], 6),
                **({"dest_name": self.current_dest_name} if self.current_dest_name else {}),
            },
        }

    def _advance_route(self, distance_km: float) -> None:
        if not self.segment_lengths:
            return
        remaining = distance_km
        zero_len_skips = 0
        max_zero_len_skips = 2 * len(self.segment_lengths) + 2
        while remaining > 0.0:
            seg_len = self.segment_lengths[self.segment_idx]
            if seg_len <= 0.0:
                # Skip degenerate (zero-length) segments so the loop cannot spin forever.
                zero_len_skips += 1
                if zero_len_skips > max_zero_len_skips:
                    logger.warning(
                        "[%s] Route contains only zero-length segments; aborting advance.",
                        self.profile.asset_id,
                    )
                    return
                self.segment_idx += 1
                self.segment_progress_km = 0.0
                if self.segment_idx >= len(self.segment_lengths):
                    self.segment_idx = len(self.segment_lengths) - 1
                    if self.mode == "REROUTING":
                        return
                    # Delivery complete: stop at the endpoint; step() chains the
                    # next mission from this spot.
                    self.mission_complete = True
                    return
                continue
            zero_len_skips = 0
            if self.segment_progress_km + remaining < seg_len:
                self.segment_progress_km += remaining
                remaining = 0.0
            else:
                remaining -= seg_len - self.segment_progress_km
                self.segment_idx += 1
                self.segment_progress_km = 0.0
                if self.segment_idx >= len(self.segment_lengths):
                    if self.mode == "REROUTING":
                        # Arrived at end of detour
                        self.segment_idx = len(self.segment_lengths) - 1
                        self.segment_progress_km = seg_len
                        break
                    else:
                        # Delivery complete: stop at the endpoint; step() chains
                        # the next mission from this spot (no wrap to start).
                        self.segment_idx = len(self.segment_lengths) - 1
                        self.segment_progress_km = seg_len
                        self.mission_complete = True
                        break


def _delivery_callback(err: Any, msg: Any) -> None:
    if err is not None:
        logger.error("Kafka delivery failed for topic %s: %s", msg.topic() if msg else "unknown", err)


class CommandListenerThread(threading.Thread):
    """Background consumer thread listening to loner_ev_commands for dispatcher actions."""

    def __init__(
        self,
        fleet_states: dict[str, VehicleSimState],
        stop_event: threading.Event,
        fleet_lock: threading.RLock,
    ) -> None:
        super().__init__(daemon=True, name="CommandListenerThread")
        self.fleet_states = fleet_states
        self.stop_event = stop_event
        self.fleet_lock = fleet_lock

    def run(self) -> None:
        try:
            cfg = get_kafka_consumer_config()
            consumer = Consumer(cfg)
            consumer.subscribe([KAFKA_COMMANDS_TOPIC])
            logger.info("Kafka command listener subscribed to '%s'", KAFKA_COMMANDS_TOPIC)
        except Exception as exc:
            logger.warning("Could not start Kafka command consumer: %s", exc)
            return

        try:
            while not self.stop_event.is_set():
                msg = consumer.poll(timeout=1.0)
                if msg is None or msg.error():
                    continue

                try:
                    payload = json.loads(msg.value().decode("utf-8"))
                    cmd_type = payload.get("command_type")
                    asset_id = payload.get("asset_id")
                    logger.info("Received Kafka command [%s] for %s", cmd_type, asset_id)

                    if cmd_type == "REROUTE_TO_CHARGER" and asset_id in self.fleet_states:
                        hub_id = payload.get("target_hub_id", "HUB_04")
                        with self.fleet_lock:
                            self.fleet_states[asset_id].reroute_to_hub(hub_id)
                    elif cmd_type == "RESET_DEMO":
                        with self.fleet_lock:
                            for state in self.fleet_states.values():
                                state.reset_to_profile()
                except Exception as parse_err:
                    logger.warning("Failed parsing command payload: %s", parse_err)
        finally:
            consumer.close()
            logger.info("Kafka command listener stopped.")


def run_simulator(
    dry_run: bool = False,
    demo: bool = False,
    interval_sec: float = TICK_INTERVAL_SEC,
    max_ticks: int = 0,
    topic: str = KAFKA_RAW_TOPIC,
) -> None:
    """Run the 1 Hz fleet telemetry loop."""
    stop_event = threading.Event()
    fleet_lock = threading.RLock()

    def _handle_signal(signum: int, _frame: Any) -> None:
        logger.info("Received signal %s; shutting down simulator...", signum)
        stop_event.set()

    signal.signal(signal.SIGINT, _handle_signal)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _handle_signal)

    fleet_states: dict[str, VehicleSimState] = {
        p.asset_id: VehicleSimState(profile=p) for p in VEHICLE_PROFILES.values()
    }

    producer: Producer | None = None
    if not dry_run:
        try:
            producer_cfg = get_kafka_producer_config()
            producer = Producer(producer_cfg)
            logger.info("Connected Kafka producer for topic '%s'", topic)

            # Start background command listener
            listener = CommandListenerThread(fleet_states, stop_event, fleet_lock)
            listener.start()
        except Exception as exc:
            logger.warning("Failed initializing Kafka: %s. Falling back to dry-run.", exc)
            dry_run = True

    if dry_run:
        logger.info("Running simulator in DRY-RUN mode (printing JSON events to stdout).")
    if demo:
        logger.info("SCRIPTED DEMO MODE ACTIVE: Choreographed 4-act scenario running.")

    tick = 0
    try:
        while not stop_event.is_set():
            tick_start = time.monotonic()
            tick += 1

            # Scripted Demo Storyline Timeline
            if demo:
                if tick == 8:
                    logger.info(">>> [DEMO ACT 2] Triggering auto-reroute for EV_044 (Range Deficit) -> HUB_04 (E-City Phase 1)")
                    with fleet_lock:
                        fleet_states["EV_044"].reroute_to_hub("HUB_04")
                elif tick == 12:
                    logger.info(">>> [DEMO ACT 2] Triggering auto-reroute for EV_042 (Thermal Stress) -> HUB_01 (Indiranagar)")
                    with fleet_lock:
                        fleet_states["EV_042"].reroute_to_hub("HUB_01")

            with fleet_lock:
                tick_events = [(state, state.step(interval_sec)) for state in fleet_states.values()]

            for state, event in tick_events:
                payload_bytes = json.dumps(event, separators=(",", ":")).encode("utf-8")

                if dry_run:
                    # In dry run mode, print concise status line for demo readability
                    loc = event["location"]
                    bat = event["battery"]
                    chg = event["charging"]
                    print(
                        f"[{event['timestamp_utc'][11:19]}] {event['asset_id']} | "
                        f"State: {state.mode:<9} | SoC: {bat['state_of_charge_pct']:5.1f}% | "
                        f"Volt: {bat['battery_voltage']:5.1f}V | Curr: {bat['battery_current_amp']:6.1f}A | "
                        f"Temp: {bat['battery_temp_avg_c']:4.1f}C | "
                        f"Charging: {str(chg['is_charging']):<5} ({chg['charging_power_kw']:4.1f}kW) | "
                        f"RemKm: {loc['remaining_route_km']:5.1f}",
                        flush=True,
                    )
                elif producer is not None:
                    producer.produce(
                        topic=topic,
                        key=event["asset_id"].encode("utf-8"),
                        value=payload_bytes,
                        on_delivery=_delivery_callback,
                    )

            if producer is not None:
                producer.poll(0)

            if max_ticks > 0 and tick >= max_ticks:
                break

            elapsed = time.monotonic() - tick_start
            sleep_for = max(0.0, interval_sec - elapsed)
            if sleep_for > 0.0:
                stop_event.wait(timeout=sleep_for)
    finally:
        if producer is not None:
            logger.info("Flushing pending Kafka messages...")
            producer.flush(timeout=5.0)
        logger.info("Simulator stopped after %d tick(s).", tick)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="VoltGrid 1 Hz EV telemetry simulator with closed-loop rerouting and charging."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print telemetry status to stdout instead of publishing to Kafka.",
    )
    parser.add_argument(
        "--demo",
        action="store_true",
        help="Run choreographed 4-act demo scenario with automated rerouting & fast-charging.",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=TICK_INTERVAL_SEC,
        help="Tick interval in seconds (default: TICK_INTERVAL_SEC env or 1.0).",
    )
    parser.add_argument(
        "--ticks",
        type=int,
        default=0,
        help="Number of 1 Hz ticks to emit before exiting (0 = run indefinitely).",
    )
    parser.add_argument(
        "--topic",
        type=str,
        default=KAFKA_RAW_TOPIC,
        help="Target Kafka topic with 'loner_' prefix (default: KAFKA_RAW_TOPIC).",
    )
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = parse_args()
    run_simulator(
        dry_run=args.dry_run,
        demo=args.demo,
        interval_sec=args.interval,
        max_ticks=args.ticks,
        topic=args.topic,
    )
