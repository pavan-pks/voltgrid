"""FastAPI dispatch engine and REST/WebSocket API server for VoltGrid."""

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.charger_router import (
    CHARGING_HUBS,
    CHARGING_HUBS_BY_ID,
    build_split_polylines,
    get_osrm_street_route,
    haversine_km,
    score_hubs_for_vehicle,
)
from backend.kafka_consumer import (
    clear_active_alerts,
    get_alerts_snapshot,
    get_fleet_snapshot,
    start_consumer_thread,
    stop_consumer_thread,
)
from backend.kafka_producer import dispatch_clear_alert, dispatch_reset_demo, dispatch_reroute
from backend.live_routes import get_route as get_live_route
from backend.ws_manager import ws_manager
from simulator.routes_blr import VEHICLE_PROFILES

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [VoltGridBackend] %(message)s",
)
logger = logging.getLogger("voltgrid.backend")

DEFAULT_BATTERY_CAPACITY_KWH: float = 40.5


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manage application lifespan: register event loop and start background Kafka consumer."""
    loop = asyncio.get_running_loop()
    ws_manager.set_loop(loop)
    start_consumer_thread()
    logger.info("VoltGrid backend started successfully.")
    yield
    stop_consumer_thread()
    logger.info("VoltGrid backend stopped.")


def _parse_cors_origins() -> List[str]:
    raw = os.getenv("CORS_ALLOW_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


app = FastAPI(
    title="VoltGrid Operations & Dispatch API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_parse_cors_origins(),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class RerouteRequest(BaseModel):
    asset_id: str = Field(..., description="Target vehicle asset identifier, e.g. EV_044")
    target_hub_id: str = Field(..., description="Selected charging hub identifier, e.g. HUB_04")
    reason: Optional[str] = Field("Operator approved charger reroute", description="Dispatch rationale")


class ClearAlertRequest(BaseModel):
    asset_id: str = Field(..., description="Vehicle asset identifier whose alert should be cleared")
    alert_type: Optional[str] = Field(
        None, description="Optional alert type filter, e.g. RANGE_DEFICIT or THERMAL_SURGE"
    )


@app.get("/health")
def get_health() -> Dict[str, str]:
    """Health check endpoint."""
    return {"status": "ok", "service": "voltgrid-backend"}


@app.get("/api/fleet")
def get_fleet() -> Dict[str, Any]:
    """Return all latest vehicle telemetry records in the fleet."""
    fleet = get_fleet_snapshot()
    return {
        "count": len(fleet),
        "fleet": fleet,
    }


@app.get("/api/fleet/{asset_id}")
def get_vehicle_detail(asset_id: str, hub_id: Optional[str] = None) -> Dict[str, Any]:
    """Return detailed telemetry, scored charging hubs, and color-coded polylines for an asset."""
    asset_id = asset_id.upper().strip()
    profile = VEHICLE_PROFILES.get(asset_id)
    if profile is None:
        raise HTTPException(status_code=404, detail=f"Vehicle asset '{asset_id}' not found in fleet profiles.")

    # Get latest live telemetry or default to baseline profile
    telemetry = next((t for t in get_fleet_snapshot() if t.get("asset_id") == asset_id), None)
    if telemetry is None:
        start_wp = profile.waypoints[0]
        telemetry = {
            "asset_id": asset_id,
            "vehicle_model": profile.vehicle_model,
            "battery_capacity_kwh": profile.battery_capacity_kwh,
            "location": {
                "latitude": start_wp[0],
                "longitude": start_wp[1],
                "speed_kmh": profile.base_speed_kmh,
                "heading_deg": 90.0,
                "remaining_route_km": 30.0,
            },
            "battery": {
                "state_of_charge_pct": profile.initial_soc_pct,
                "state_of_health_pct": profile.initial_soh_pct,
                "battery_voltage": 350.0,
                "battery_current_amp": 25.0,
                "battery_temp_avg_c": profile.initial_temp_c,
                "battery_temp_max_c": profile.initial_temp_c + 2.0,
            },
            "cooling": {
                "battery_coolant_inlet_temp_c": 28.0,
                "battery_coolant_outlet_temp_c": 31.0,
            },
            "charging": {
                "is_charging": False,
                "charging_station_id": None,
                "charging_power_kw": 0.0,
            },
            "effective_range_km": round((profile.initial_soc_pct / 100.0) * profile.battery_capacity_kwh * 1000.0 / 145.0, 1),
            "wh_per_km_rolling": 145.0,
            "fleet_state": "HEALTHY",
        }

    loc = telemetry.get("location", {})
    curr_lat = float(loc.get("latitude", profile.waypoints[0][0]))
    curr_lon = float(loc.get("longitude", profile.waypoints[0][1]))
    effective_range = float(telemetry.get("effective_range_km", 100.0))

    # Prefer the vehicle's live route (demo/self-hosted simulator): the map then
    # follows the actual mission / detour / post-charge continuation path.
    # In Kafka mode (separate simulator process), fall back to location.dest_lat/lon
    # if the van has chained to a new destination beyond profile.waypoints[-1].
    live_route = get_live_route(asset_id)
    if live_route is not None:
        remaining_wps = list(live_route.waypoints)
        corridor_dest = live_route.dest or (remaining_wps[-1] if remaining_wps else None)
    else:
        dest_lat = loc.get("dest_lat")
        dest_lon = loc.get("dest_lon")
        profile_end = profile.waypoints[-1] if profile.waypoints else None
        if (
            dest_lat is not None
            and dest_lon is not None
            and profile_end is not None
            and (abs(float(dest_lat) - profile_end[0]) > 1e-3 or abs(float(dest_lon) - profile_end[1]) > 1e-3)
        ):
            corridor_dest = (float(dest_lat), float(dest_lon))
            remaining_wps = get_osrm_street_route(curr_lat, curr_lon, corridor_dest[0], corridor_dest[1])
        else:
            remaining_wps = list(profile.waypoints)
            corridor_dest = profile_end

    soc = float(telemetry.get("battery", {}).get("state_of_charge_pct", 25.0))
    soh = float(telemetry.get("battery", {}).get("state_of_health_pct", 95.0))
    wh_per_km = float(telemetry.get("wh_per_km_rolling", 145.0))
    battery_capacity_kwh = float(
        telemetry.get("battery_capacity_kwh", profile.battery_capacity_kwh or DEFAULT_BATTERY_CAPACITY_KWH)
    )

    fleet_state = str(telemetry.get("fleet_state") or "")
    charging_info = telemetry.get("charging") or {}
    is_charging_leg = (
        fleet_state in ("REROUTING", "CHARGING")
        or bool(charging_info.get("is_rerouting"))
        or bool(charging_info.get("is_charging"))
        or bool(charging_info.get("target_hub_id"))
        or bool(charging_info.get("charging_station_id"))
    )

    # ---- Optimal door-to-door journey (Dijkstra with charging stops) ------
    # Scans the whole trip and inserts charging stops where the pack cannot
    # make it; drives the animated charging branch and the Route & stops panel.
    # Run the graph search without OSRM geometry first (<1ms), then fetch street
    # geometry only for the winning multi-leg charging branch when needed.
    journey: Optional[Dict[str, Any]] = None
    if corridor_dest is not None:
        try:
            from backend.journey_planner import plan_journey

            journey = plan_journey(
                curr_lat,
                curr_lon,
                corridor_dest[0],
                corridor_dest[1],
                soc,
                usable_kwh=max(battery_capacity_kwh * (soh / 100.0), 1.0),
                wh_per_km=wh_per_km,
                drain_scale=float(os.environ.get("VOLTGRID_DRAIN_SCALE", "1.0")),
                include_geometry=False,
            ).to_dict()
            if not is_charging_leg and not hub_id and journey.get("charge_stops", 0) > 0:
                for leg in journey.get("legs", []):
                    if leg.get("kind") == "drive":
                        a = leg["from_latlon"]
                        b = leg["to_latlon"]
                        try:
                            pts = get_osrm_street_route(a[0], a[1], b[0], b[1])
                            if len(pts) >= 2:
                                leg["waypoints"] = [[round(lat, 6), round(lon, 6)] for lat, lon in pts]
                        except Exception:
                            pass
        except Exception:
            logger.exception("Journey planning failed for %s", asset_id)
            journey = None

    # Rank charging hubs with Mathematical MCDA Optimization
    scored_hubs = score_hubs_for_vehicle(
        vehicle_lat=curr_lat,
        vehicle_lon=curr_lon,
        effective_range_km=effective_range,
        current_soc_pct=soc,
        current_soh_pct=soh,
        wh_per_km=wh_per_km,
        corridor_dest=corridor_dest,
        battery_capacity_kwh=battery_capacity_kwh,
    )
    # Show only the active path:
    # - Heading to delivery: show delivery path (reachable/shortfall), plus detour only on explicit hub_id preview.
    # - Heading to charger (REROUTING / CHARGING): show detour to that hub + continuation from hub to delivery dock.
    active_hub_id = (
        (live_route.target_hub_id if live_route else None)
        or telemetry.get("charging", {}).get("charging_station_id")
        or telemetry.get("charging", {}).get("target_hub_id")
    )

    if hub_id:
        recommended_hub = next((h for h in scored_hubs if h["hub_id"] == hub_id.upper().strip()), None) or (
            scored_hubs[0] if scored_hubs else None
        )
    elif is_charging_leg and active_hub_id:
        recommended_hub = next((h for h in scored_hubs if h["hub_id"] == active_hub_id), None)
        if not recommended_hub:
            hub_obj = CHARGING_HUBS_BY_ID.get(active_hub_id)
            if hub_obj:
                recommended_hub = {
                    "hub_id": hub_obj.hub_id,
                    "name": hub_obj.name,
                    "latitude": hub_obj.latitude,
                    "longitude": hub_obj.longitude,
                }
    else:
        # Unknown target hub: never fabricate one — a detour drawn to the wrong
        # hub is worse than no detour at all.
        recommended_hub = None

    polylines = build_split_polylines(
        current_lat=curr_lat,
        current_lon=curr_lon,
        effective_range_km=effective_range,
        remaining_corridor_waypoints=remaining_wps,
        recommended_hub=recommended_hub,
        asset_id=asset_id,
    )

    if is_charging_leg and not hub_id:
        # The charging leg is drawn from the route the vehicle is ACTUALLY
        # following when live_route is available, or from the OSRM detour in
        # Kafka mode (where live_route is None).
        if live_route is not None:
            driven_path = polylines["reachable"]["coordinates"] + polylines["shortfall"]["coordinates"]
            detour_path = driven_path if len(driven_path) >= 2 else polylines["detour"]["coordinates"]
        else:
            detour_path = polylines["detour"]["coordinates"]

        # The green "after charging -> delivery dock" leg is always shown while
        # headed to a charger. build_split_polylines cannot produce it here: on a
        # reroute the corridor's last waypoint IS the hub, so it treats the hub as
        # the destination and skips hub -> dock. Compute it from the real mission
        # destination instead.
        cont_path = polylines["continuation"]["coordinates"]
        hub_pt: Optional[tuple] = None
        if active_hub_id:
            hub = CHARGING_HUBS_BY_ID.get(active_hub_id)
            if hub is not None:
                hub_pt = (float(hub.latitude), float(hub.longitude))
        if hub_pt is None and len(detour_path) >= 2:
            hub_pt = (float(detour_path[-1][0]), float(detour_path[-1][1]))
        # Drop degenerate continuation stubs that end back at the hub: snapped
        # route endpoints can sit ~1 m off the raw hub coordinates, and such a
        # stub was drawn as the delivery leg — putting the delivery dock marker
        # on top of the hub.
        if cont_path and hub_pt is not None and (
            haversine_km(cont_path[-1][0], cont_path[-1][1], hub_pt[0], hub_pt[1]) <= 0.03
        ):
            cont_path = []
        if len(cont_path) < 2 and corridor_dest is not None and hub_pt is not None and (
            haversine_km(hub_pt[0], hub_pt[1], corridor_dest[0], corridor_dest[1]) > 0.03
        ):
            try:
                cont_path = get_osrm_street_route(hub_pt[0], hub_pt[1], corridor_dest[0], corridor_dest[1])
            except Exception:
                cont_path = [hub_pt, (float(corridor_dest[0]), float(corridor_dest[1]))]

        polylines = {
            "reachable": {"color": "#2563EB", "coordinates": []},
            "shortfall": {"color": "#94A3B8", "coordinates": []},
            "detour": {"color": "#D97706", "coordinates": detour_path},
            "continuation": {"color": "#16A34A", "coordinates": cont_path},
        }
    elif journey and not hub_id and journey.get("charge_stops", 0) > 0:
        # The optimal plan needs charging: show the PLANNED charging branch —
        # first drive leg to the hub (amber, animated) and the onward legs
        # (green) — instead of a delivery path the pack cannot finish.
        drive_legs = [
            leg for leg in journey.get("legs", []) if leg.get("kind") == "drive" and len(leg.get("waypoints") or []) >= 2
        ]
        if drive_legs:
            cont_coords: list = []
            for leg in drive_legs[1:]:
                cont_coords.extend(leg["waypoints"])
            polylines = {
                "reachable": {"color": "#2563EB", "coordinates": []},
                "shortfall": {"color": "#94A3B8", "coordinates": []},
                "detour": {"color": "#D97706", "coordinates": drive_legs[0]["waypoints"]},
                "continuation": {"color": "#16A34A", "coordinates": cont_coords},
            }

    dest_name = loc.get("dest_name")
    corridor_label = (
        f"Chained delivery → {dest_name}"
        if isinstance(dest_name, str) and dest_name.strip()
        else profile.corridor_name
    )

    return {
        "asset_id": asset_id,
        "corridor_name": corridor_label,
        "telemetry": telemetry,
        "scored_hubs": scored_hubs,
        "target_hub_id": recommended_hub["hub_id"] if recommended_hub else active_hub_id,
        "journey": journey,
        "polylines": polylines,
    }


@app.get("/api/hubs")
def get_hubs() -> Dict[str, Any]:
    """Return all Bengaluru DC fast-charging hubs and fixed delivery spots."""
    try:
        from simulator.routes_blr import DELIVERY_DESTINATIONS
    except Exception:
        DELIVERY_DESTINATIONS = ()
    return {
        "count": len(CHARGING_HUBS),
        "hubs": [
            {
                "hub_id": h.hub_id,
                "name": h.name,
                "latitude": h.latitude,
                "longitude": h.longitude,
                "max_power_kw": h.max_power_kw,
                "available_ports": h.available_ports,
                "pricing_inr_kwh": h.pricing_inr_kwh,
            }
            for h in CHARGING_HUBS
        ],
        "destinations": [
            {
                "name": name,
                "latitude": float(lat),
                "longitude": float(lon),
            }
            for name, (lat, lon) in DELIVERY_DESTINATIONS
        ],
    }


@app.get("/api/alerts")
def get_alerts() -> Dict[str, Any]:
    """Return active alerts and alerts history."""
    active, history = get_alerts_snapshot()
    return {
        "active_count": len(active),
        "active_alerts": active,
        "history": history,
    }


@app.post("/api/alerts/clear")
def post_clear_alert(payload: ClearAlertRequest) -> Dict[str, Any]:
    """Clear active alert(s) for an asset and publish a CLEAR_ALERT command to Kafka."""
    asset_id = payload.asset_id.upper().strip()
    if asset_id not in VEHICLE_PROFILES:
        raise HTTPException(status_code=404, detail=f"Vehicle asset '{asset_id}' not found in fleet profiles.")

    alert_type = payload.alert_type.upper().strip() if payload.alert_type else None
    if alert_type is not None and alert_type not in ("RANGE_DEFICIT", "THERMAL_SURGE", "GENERAL"):
        raise HTTPException(status_code=422, detail=f"Unknown alert_type '{payload.alert_type}'.")

    cleared = clear_active_alerts(asset_id=asset_id, alert_type=alert_type)
    published, cmd = dispatch_clear_alert(asset_id=asset_id, alert_type=alert_type)
    return {
        "status": "dispatched" if published else "cleared_locally",
        "cleared": cleared,
        "command": cmd,
        "command_published": published,
    }


@app.post("/api/reroute")
def post_reroute(payload: RerouteRequest) -> Dict[str, Any]:
    """Dispatch operator-approved REROUTE_TO_CHARGER command to Kafka."""
    asset_id = payload.asset_id.upper().strip()
    if asset_id not in VEHICLE_PROFILES:
        raise HTTPException(status_code=404, detail=f"Vehicle asset '{asset_id}' not found in fleet profiles.")

    target_hub_id = payload.target_hub_id.upper().strip()
    if target_hub_id not in CHARGING_HUBS_BY_ID:
        raise HTTPException(status_code=404, detail=f"Charging hub '{payload.target_hub_id}' not found.")

    primary_hub = CHARGING_HUBS_BY_ID[target_hub_id]
    primary_hub_id = primary_hub.hub_id

    published, cmd = dispatch_reroute(
        asset_id=asset_id,
        target_hub_id=primary_hub_id,
        reason=payload.reason or "Operator approved charger reroute",
    )
    if not published:
        raise HTTPException(status_code=503, detail="Failed to publish REROUTE_TO_CHARGER command to Kafka.")

    # Immediately mark vehicle as rerouting in local memory so UI responds with zero lag
    from backend.kafka_consumer import fleet_state, state_lock
    with state_lock:
        if asset_id in fleet_state:
            rec = fleet_state[asset_id]
            rec["fleet_state"] = "REROUTING"
            if "charging" not in rec or not isinstance(rec["charging"], dict):
                rec["charging"] = {}
            rec["charging"]["is_rerouting"] = True
            rec["charging"]["target_hub_id"] = primary_hub_id
            rec["charging"]["charging_station_id"] = primary_hub_id
            ws_manager.broadcast_sync({
                "type": "telemetry",
                "asset_id": asset_id,
                "data": rec,
            })
    return {
        "status": "dispatched",
        "command": cmd,
    }


@app.post("/api/reset")
def post_reset() -> Dict[str, Any]:
    """Dispatch RESET_DEMO command to Kafka."""
    published, cmd = dispatch_reset_demo()
    if not published:
        raise HTTPException(status_code=503, detail="Failed to publish RESET_DEMO command to Kafka.")
    return {
        "status": "dispatched",
        "command": cmd,
    }


class AutopilotRequest(BaseModel):
    enabled: bool


@app.get("/api/autopilot")
def get_autopilot() -> Dict[str, Any]:
    """Autopilot status: automatic dispatch based on charge and temperature."""
    from backend import autopilot as ap

    return {"enabled": ap.is_enabled()}


@app.post("/api/autopilot")
def post_autopilot(payload: AutopilotRequest) -> Dict[str, Any]:
    """Enable or disable autopilot dispatch."""
    from backend import autopilot as ap

    ap.set_enabled(payload.enabled)
    return {"enabled": ap.is_enabled()}


@app.websocket("/ws/fleet")
async def websocket_fleet(websocket: WebSocket) -> None:
    """Real-time bidirectional WebSocket stream for fleet telemetry and alerts."""
    await ws_manager.connect(websocket)
    try:
        # Send initial snapshot immediately upon connection
        active_alerts, _history = get_alerts_snapshot()
        snapshot = {
            "type": "snapshot",
            "fleet": get_fleet_snapshot(),
            "active_alerts": active_alerts,
            "hubs": [
                {
                    "hub_id": h.hub_id,
                    "name": h.name,
                    "latitude": h.latitude,
                    "longitude": h.longitude,
                    "max_power_kw": h.max_power_kw,
                    "available_ports": h.available_ports,
                    "pricing_inr_kwh": h.pricing_inr_kwh,
                }
                for h in CHARGING_HUBS
            ],
        }
        await websocket.send_json(snapshot)

        while True:
            # Keep connection open and handle any client keep-alives or pings
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception as exc:
        logger.warning("WebSocket connection exception: %s", exc)
        ws_manager.disconnect(websocket)


# Mount compiled frontend static build if present
_FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(_FRONTEND_DIST), html=True), name="frontend")
