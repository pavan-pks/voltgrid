# VoltGrid — Real-Time EV Fleet Telemetry & Charging Dispatch

Built for the Configure 2026 Mobility Hackathon using Condense, Apache Kafka, FastAPI, React, and MapLibre GL JS.

## Setup

1. Copy `.env.example` to `.env` and set your Kafka credentials (`KAFKA_BOOTSTRAP`, `KAFKA_USERNAME`, `KAFKA_PASSWORD`). Never commit `.env` or secrets to Git.
2. Ensure all Kafka topics and consumer groups use the `loner_` prefix (`loner_ev_telemetry`, `loner_ev_enriched`, `loner_ev_alerts`, `loner_ev_commands`).
3. Install dependencies (Python 3.11+ and Node 20+):

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt        # or requirements.txt for runtime only

cd frontend && npm install && cd ..
```

## Running the stack

Run each component in its own terminal from the repository root (with the venv active):

```bash
# 1. Telemetry simulator (1 Hz fleet feed). Use --dry-run to print events
#    instead of publishing to Kafka; --demo for the choreographed scenario.
python simulator/ev_telemetry_sim.py
python simulator/ev_telemetry_sim.py --dry-run --demo

# 2. Backend API + WebSocket bridge (REST on :8000)
uvicorn backend.main:app --host 0.0.0.0 --port 8000

# 3. Frontend dev server (http://localhost:5173, proxies /api and /ws to :8000)
cd frontend && npm run dev
```

To serve the built frontend from the backend instead of the Vite dev server:

```bash
cd frontend && npm run build   # creates frontend/dist, which backend serves at /
```

### Offline demo mode (no Kafka needed)

For UI development or a quick walkthrough without broker credentials, the demo
server runs the full console with simulated 1 Hz telemetry driven by the real
simulator state machines and enrichment pipeline:

```bash
cd frontend && npm run build   # once
pip install websockets         # enables the live telemetry WebSocket
python scripts/demo_server.py  # console at http://localhost:8000
```

The demo runs at 18x real-time pacing so a full drive → charge → deliver cycle
is visible within a minute or two. **Autopilot** is on by default (toggle via the
`Auto` button or `POST /api/autopilot`): it watches every van's charge and
temperature and dispatches charging reroutes automatically, and after each
delivery the van starts its next mission from the delivery spot itself — it never
respawns at the corridor start. Operator reroute/reset buttons act directly on
the in-process simulators.

The Condense stream-processing logic lives in `condense_pipeline/` and runs in
Condense Cloud against the same topics. Smoke-run the transforms locally with:

```bash
python -m condense_pipeline.transform_enrichment
python -m condense_pipeline.alert_rules
```

End-to-end verification of the Condense cloud pipeline (publishes one raw event
and waits for the enriched output):

```bash
python tests/verify_condense_e2e.py
```

## Tests

```bash
# Python unit/integration tests (hermetic: Kafka and OSRM are mocked)
pytest

# Frontend unit tests + typecheck + production build
cd frontend && npm test && npm run build
```

CI runs both suites on every push (`.github/workflows/ci.yml`).

## API quick reference

| Endpoint | Description |
| --- | --- |
| `GET /health` | Health check |
| `GET /api/fleet` | Latest telemetry for all vehicles |
| `GET /api/fleet/{asset_id}` | Telemetry, scored charging hubs, split polylines |
| `GET /api/hubs` | Bengaluru DC fast-charging hubs |
| `GET /api/alerts` | Active alerts and history |
| `POST /api/reroute` | Dispatch `REROUTE_TO_CHARGER` (validates asset and hub) |
| `POST /api/alerts/clear` | Clear active alert(s) and dispatch `CLEAR_ALERT` |
| `POST /api/reset` | Dispatch `RESET_DEMO` |
| `WS /ws/fleet` | Live telemetry / alert stream with snapshot on connect |

Dispatch endpoints return `503` when the Kafka publish fails, so the console never reports a dispatch that did not happen.

## Asset Attribution & Licensing
- **3D models**: the delivery van, charging-hub, and delivery-dock models rendered over the map are procedural Three.js geometry (no third-party assets).
- **Street Routing**: Turn-by-turn road geometries via the [OSRM](https://project-osrm.org/) open-source routing engine and OpenStreetMap contributors.
- **Map Tiles**: Carto Voyager GL basemap style.
