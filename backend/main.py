"""FastAPI dispatch engine and REST/WebSocket API server for VoltGrid."""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.charger_router import (
    CHARGING_HUBS,
    build_split_polylines,
    score_hubs_for_vehicle,
)
from backend.kafka_consumer import (
    active_alerts,
    alerts_history,
    fleet_state,
    start_consumer_thread,
    stop_consumer_thread,
)
from backend.kafka_producer import dispatch_reroute, dispatch_reset_demo
from backend.ws_manager import ws_manager
from simulator.routes_blr import VEHICLE_PROFILES

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [VoltGridBackend] %(message)s",
)
logger = logging.getLogger("voltgrid.backend")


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


app = FastAPI(
    title="VoltGrid Operations & Dispatch API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class RerouteRequest(BaseModel):
    asset_id: str = Field(..., description="Target vehicle asset identifier, e.g. EV_044")
    target_hub_id: str = Field(..., description="Selected charging hub identifier, e.g. HUB_04")
    reason: Optional[str] = Field("Operator approved charger reroute", description="Dispatch rationale")


@app.get("/health")
def get_health() -> Dict[str, str]:
    """Health check endpoint."""
    return {"status": "ok", "service": "voltgrid-backend"}


@app.get("/api/fleet")
def get_fleet() -> Dict[str, Any]:
    """Return all latest vehicle telemetry records in the fleet."""
    return {
        "count": len(fleet_state),
        "fleet": list(fleet_state.values()),
    }


@app.get("/api/fleet/{asset_id}")
def get_vehicle_detail(asset_id: str, hub_id: Optional[str] = None) -> Dict[str, Any]:
    """Return detailed telemetry, scored charging hubs, and color-coded polylines for an asset."""
    asset_id = asset_id.upper().strip()
    profile = VEHICLE_PROFILES.get(asset_id)
    if profile is None:
        raise HTTPException(status_code=404, detail=f"Vehicle asset '{asset_id}' not found in fleet profiles.")

    # Get latest live telemetry or default to baseline profile
    telemetry = fleet_state.get(asset_id)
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

    soc = float(telemetry.get("battery", {}).get("state_of_charge_pct", 25.0))
    soh = float(telemetry.get("battery", {}).get("state_of_health_pct", 95.0))
    wh_per_km = float(telemetry.get("wh_per_km_rolling", 145.0))
    corridor_dest = profile.waypoints[-1] if profile.waypoints else None

    # Rank charging hubs with Mathematical MCDA Optimization
    scored_hubs = score_hubs_for_vehicle(
        vehicle_lat=curr_lat,
        vehicle_lon=curr_lon,
        effective_range_km=effective_range,
        current_soc_pct=soc,
        current_soh_pct=soh,
        wh_per_km=wh_per_km,
        corridor_dest=corridor_dest,
    )
    recommended_hub = (
        next((h for h in scored_hubs if h["hub_id"] == hub_id.upper().strip()), None)
        if hub_id
        else None
    ) or (scored_hubs[0] if scored_hubs else None)

    # Generate split color-coded polylines
    remaining_wps = list(profile.waypoints)
    polylines = build_split_polylines(
        current_lat=curr_lat,
        current_lon=curr_lon,
        effective_range_km=effective_range,
        remaining_corridor_waypoints=remaining_wps,
        recommended_hub=recommended_hub,
    )

    return {
        "asset_id": asset_id,
        "corridor_name": profile.corridor_name,
        "telemetry": telemetry,
        "scored_hubs": scored_hubs,
        "polylines": polylines,
    }


@app.get("/api/hubs")
def get_hubs() -> Dict[str, Any]:
    """Return all Bengaluru DC fast-charging hubs."""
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
    }


@app.get("/api/alerts")
def get_alerts() -> Dict[str, Any]:
    """Return active alerts and alerts history."""
    return {
        "active_count": len(active_alerts),
        "active_alerts": list(active_alerts.values()),
        "history": list(alerts_history),
    }


@app.post("/api/reroute")
def post_reroute(payload: RerouteRequest) -> Dict[str, Any]:
    """Dispatch operator-approved REROUTE_TO_CHARGER command to Kafka."""
    cmd = dispatch_reroute(
        asset_id=payload.asset_id,
        target_hub_id=payload.target_hub_id,
        reason=payload.reason or "Operator approved charger reroute",
    )
    return {
        "status": "dispatched",
        "command": cmd,
    }


@app.post("/api/reset")
def post_reset() -> Dict[str, Any]:
    """Dispatch RESET_DEMO command to Kafka."""
    cmd = dispatch_reset_demo()
    return {
        "status": "dispatched",
        "command": cmd,
    }


@app.websocket("/ws/fleet")
async def websocket_fleet(websocket: WebSocket) -> None:
    """Real-time bidirectional WebSocket stream for fleet telemetry and alerts."""
    await ws_manager.connect(websocket)
    try:
        # Send initial snapshot immediately upon connection
        snapshot = {
            "type": "snapshot",
            "fleet": list(fleet_state.values()),
            "active_alerts": list(active_alerts.values()),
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

