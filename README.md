<div align="center">

# VoltGrid

### Real-time EV fleet telemetry, battery intelligence & charging dispatch

**One console that combines two domains — Fleet Management & Tracking and EV Battery & Charging Intelligence — for commercial EV fleets on Bengaluru streets.**

![Python](https://img.shields.io/badge/Python-3.11-3776AB?style=flat-square&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?style=flat-square&logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black)
![Apache Kafka](https://img.shields.io/badge/Apache_Kafka-streams-231F20?style=flat-square&logo=apachekafka&logoColor=white)
![MapLibre](https://img.shields.io/badge/MapLibre-GL_JS-1E3A8A?style=flat-square&logo=maplibre&logoColor=white)
![MIT](https://img.shields.io/badge/license-MIT-16a34a?style=flat-square)

*Built for the Configure 2026 Mobility Hackathon — streaming pipeline powered by Condense and Apache Kafka.*

[Setup](#-quick-start) · [Algorithm](#-the-algorithm-step-by-step) · [Architecture](#-architecture) · [Deploy](#-deploy-on-render) · [Limitations](#-limitations) · [Docs](#-inside-the-app)

<br/>

<img src="docs/assets/console-charging-branch.jpg" alt="VoltGrid live console — real-time EV fleet telemetry, animated charger detour (amber) to Hub 01, post-charge continuation (green), and Pack Intelligence thermal curve" width="100%"/>

</div>

---

## Why VoltGrid

A delivery van at 18% SoC in Bellary Road traffic is not a dashboard problem — it is a missed delivery. Reactive alerts fire when it is already too late. VoltGrid runs the battery physics **in the stream, every second**, forecasts thermal and range problems kilometers before they happen, plans the optimal charging stop across the whole journey, and dispatches it — automatically or with one click.

Two domains, one loop:

| Fleet management & tracking | EV battery & charging intelligence |
| --- | --- |
| 1 Hz live positions on real Bengaluru corridors | SoC / SoH-adjusted usable energy & effective range |
| OSRM street routing & whole-journey Dijkstra planning | Rolling Wh/km consumption & aux power model |
| Chained deliveries, Autopilot & operator dispatch | Thermal trend → **THERMAL_WATCH forecast ETA** |
| Alert lifecycle (raise → act → auto-clear) | Health-aware charge targets · 42°C thermal gate |

---

## The algorithm, step by step

Every stage runs on live data. Full derivations and a parameter reference live in the app's **Method** page.

<img src="docs/assets/algorithm-docs.png" alt="Algorithm step by step — worked formulas" width="100%"/>

1. **Normalize & window** — guard Bengaluru bounds, then measure real consumption over a rolling 20 s window: `wh_per_km = Σ energy_wh ÷ Σ distance_km` (clamped 60–450).
2. **Energy model** — aging shrinks the pack, SoC scales what is left: `usable = 40.5 kWh × SoH × SoC`, `range = usable × 1000 ÷ Wh/km`, and projected arrival SoC subtracts traction + aux×ETA.
3. **Detect & forecast** — classify `HEALTHY / WATCH / CRITICAL_THERMAL / CRITICAL_RANGE` from threshold tiers (42/40/5.5 and 48/45/8 for thermal, 1.0/22 and 0.85/15 for range), and predict when a warming pack crosses 42°C: `eta = (42 − temp_max) ÷ trend(°C/min)`.
4. **Score every hub (MCDA)** — arrival SoC by physics, detour km, charge time, queue for busy ports: `J = detour/36×60 + kWh_needed÷kW×60 + (4−ports)×3.5` minutes. Lower wins; unreachable hubs get +1000.
5. **Search the journey (Dijkstra)** — states are `(stop, SoC bucket of 2%)`; drive edges cost `distance ÷ 36 km/h` and must arrive ≥ 1%; charge edges cost `energy ÷ (power × 0.85)`. The winner is the minimum-door-to-door-minute stop sequence.
6. **Set the charge target** — just enough for the onward leg plus reserve and post-delivery escape: `target = min(80, max(arr + 8, need + 15))`, quantised to 2%, never past the 80% taper.
7. **Dispatch & guard** — Autopilot order: hands-off → at-hub → thermal emergency → can-finish → needs-charge → best reachable hub. At the hub, a pack over 42°C is pre-conditioned at 0 kW before any current flows.

---

## Architecture

<img src="docs/assets/architecture.png" alt="VoltGrid stream architecture — simulator to Kafka to Condense to FastAPI to console" width="100%"/>

<br/>

<details>
<summary><b>View Live Condense Cloud 5-Node Pipeline Topology</b></summary>
<br/>
<img src="docs/assets/condense-pipeline.png" alt="Condense Cloud 5-node streaming pipeline — simulator, telemetry enricher, alert engine, autopilot dispatch, and operator console" width="100%"/>
</details>

- **EV Simulator** — five Tata Nexon EV vans (40.5 kWh) drive real Bengaluru street routes at 1 Hz (OSRM + offline BMTC street graph in `simulator/street_network.py`), with chained delivery missions, `location.traversed_path` turn geometry, and realistic battery/thermal physics.
- **Apache Kafka + Condense (5-Node Suite)** — `loner_ev_telemetry` (raw) $\rightarrow$ **Condense** stream enrichment (`telemetry_enricher`, `alert_engine`, `autopilot_dispatch`, `operator_console` + `telemetry_simulator` in `condense_pipeline/apps/`) $\rightarrow$ `loner_ev_enriched`, `loner_ev_alerts` (`RANGE_DEFICIT`, `THERMAL_SURGE`), and `loner_ev_commands`.
- **FastAPI + WebSocket** — hub scoring, Dijkstra journey planner, hybrid Autopilot/Condense command execution (`loner_ev_commands`), 1 Hz `/ws/fleet`.
- **React console** — MapLibre GL JS + Three.js 3D overlay, 2D / 3D / Drone camera modes, journey planner, tabbed vehicle inspector with a 2D battery schematic and live **Battery Intelligence** charts.

---

## Inside the app

- **Live console** — fleet roster, animated vans on real streets, colored route states (blue reachable · grey shortfall · amber charger detour · green post-charge continuation).

<br/>

<details>
<summary><b>View Direct Delivery Console (Reachability & Corridor Mode)</b></summary>
<br/>
<img src="docs/assets/console-dark.png" alt="VoltGrid direct delivery mode with reachability preview" width="100%"/>
</details>

<br/>
- **Journey planner** — *Route & stops* runs the Dijkstra search on demand and animates the winning charging branch with leg-by-leg SoC flow and timing.
- **Vehicle inspector** — dispatch / route / battery tabs: hub scores with $J$ breakdown, plus live **Battery Intelligence** charts (30s Thermal Curve with 42°C/48°C thresholds, Power Draw & Regen sparkline, and 8-module BMS Cell Matrix) alongside temp trend, thermal forecast ETA, charge target, and thermal gate state.
- **Method & Docs pages** — the full parameter reference (every threshold and constant), the algorithm above, and a two-domain glossary.

<br/>

| Dispatch (MCDA Hub Optimization) | Route & Stops (Dijkstra Planning) | Battery & Thermal Diagnostics |
| :---: | :---: | :---: |
| <img src="docs/assets/inspector-dispatch.png" alt="Dispatch tab — MCDA hub scoring & one-click dispatch" width="100%"/> | <img src="docs/assets/inspector-route.png" alt="Route & stops tab — door-to-door Dijkstra journey" width="100%"/> | <img src="docs/assets/inspector-battery.png" alt="Battery tab — 2D pack schematic & live thermal telemetry" width="100%"/> |
| **Dispatch:** Ranked charging hubs by physics & wait times | **Route:** State-space Dijkstra stop sequence & arrival SoC | **Battery:** 2D cell schematic, BMS 8-module matrix & pack metrics |

---

## Quick start

Requires **Python 3.11+** and **Node 20+**.

```bash
git clone https://github.com/pavan-pks/voltgrid.git && cd voltgrid
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt

cd frontend && npm install && npm run build && cd ..
pip install websockets          # enables the live telemetry WebSocket
python scripts/demo_server.py   # console at http://localhost:8000
```

The offline demo runs the **full stack** — real simulator state machines, the real enrichment pipeline, Autopilot on by default — with no Kafka credentials needed. A full drive → forecast → charge → deliver cycle plays out in a minute or two.

### Full stack (with Kafka)

Copy `.env.example` to `.env` with your Kafka credentials (`KAFKA_BOOTSTRAP`, `KAFKA_USERNAME`, `KAFKA_PASSWORD`); all topics use the `loner_` prefix. Then run each component in its own terminal:

```bash
python simulator/ev_telemetry_sim.py                  # 1 Hz fleet feed (--dry-run --demo to preview)
uvicorn backend.main:app --host 0.0.0.0 --port 8000   # API + WebSocket
cd frontend && npm run dev                            # Vite dev server on :5173
```

---

## Deploy on Render

The repo ships with a multi-stage `Dockerfile` (builds the React console, then
serves API + WebSocket + simulator from one process) and a `render.yaml`
Blueprint. WebSocket support is native on Render.

1. Push this repo to GitHub.
2. On [dashboard.render.com](https://dashboard.render.com): **New → Web
   Service**, connect the repo. Render detects the Dockerfile automatically
   (or use **New → Blueprint** and pick the repo for `render.yaml`).
3. Keep the defaults: instance type **Free** works for testing; switch to
   **Starter ($7/mo)** for an always-on instance during demos and judging
   (Free spins down after inactivity and cold-starts in ~40 s).
4. Health check path: `/health` (already set in `render.yaml`).
5. Deploy — the console is live on `https://<service>.onrender.com`.

The server binds `0.0.0.0:$PORT` (Render injects `PORT`). No database or
external services required — the fleet simulator runs in-process, and the
Kafka consumer degrades gracefully to the built-in demo feed when no broker
is configured.

**Condense integration** — publish dispatch commands on `loner_ev_commands`
and the console executes them live on the fleet (reroute to charger, charge
session, reset). Accepted schema (looser `action`/`type`, `vehicle_id`,
`hub_id` variants are also parsed):

```json
{
  "schema_version": "1.0",
  "command_type": "REROUTE_TO_CHARGER",
  "asset_id": "EV_042",
  "target_hub_id": "HUB_02",
  "reason": "Projected arrival SoC below reserve"
}
```

---

## Repo structure

```
backend/            FastAPI app, hub scoring (MCDA), journey planner (Dijkstra), Autopilot
condense_pipeline/  5-node Condense Cloud suite (Node 20) + Python enrichment & alert modules
simulator/          1 Hz EV telemetry sim — Bengaluru corridors, offline street graph, physics
frontend/           React + TypeScript console — MapLibre 2D/3D/Drone, inspector, charts, docs
tests/              163 pytest (planner, routing, street graph, Condense commands, alerts, live routes)
docs/assets/        Console & architecture renders
```

---

## Testing

```bash
.venv/bin/pytest          # 163 tests — journey planner optimality (vs brute force),
                          # street graph, Condense commands, hub scoring, alert lifecycle, live routes
cd frontend && npx vitest run  # 12 tests — route-state regression, sanitizer
npx tsc --noEmit               # strict typecheck
```

---

## Real vs simulated

| Real | Simulated |
| --- | --- |
| Kafka + Condense stream pipeline, FastAPI/WebSocket dispatch, Autopilot decision model, Dijkstra journey planner, OSRM street geometry + offline street graph (BMTC bus-route chains), Bengaluru corridors & hub coordinates | Tata Nexon EV battery discharge (8× demo pacing), thermal stress scenarios, DC fast-charge sessions (health-aware targets, thermal gate), chained delivery missions |

**Hybrid fleet architecture** — planning and chained missions run in the local
fleet simulator (road-following movement); rerouting and charging decisions
arrive from Condense on `loner_ev_commands` and execute live on the fleet,
labeled with their provenance in the Autopilot panel. While Condense is
silent, the local VoltGrid APR acts as a safety net (labeled "VoltGrid APR
fallback") so the fleet never strands.

**Attributions** — 3D models: procedural Three.js geometry. Map tiles: Carto / OpenStreetMap. Routing: OSRM. Offline street graph: BMTC bus stops & routes (2018).

## Limitations

Honest boundaries of this build:

- **Simulated fleet** — five Tata Nexon EV vans run on a purpose-built
  telemetry simulator (realistic battery physics at 8× demo pacing). No real
  vehicles or chargers are connected; charging sessions and dock queues are
  modeled.
- **Battery model is parameterized, not validated** — pack capacity (40.5 kWh),
  health and thermal parameters come from published Nexon EV specifications
  and standard electrochemistry correlations (docs/model.md), not from
  manufacturer telemetry.
- **Bengaluru only** — 5 corridors, 4 hubs, 12 delivery spots. The offline
  street graph is built from 2018 BMTC bus-route stop chains (stop-to-stop),
  not true road centerlines.
- **No live traffic** — journey planning uses Dijkstra over the hub graph with
  a 1.25 street-factor estimate and 36 km/h average speed.
- **Rule-based, not ML** — alerts, MCDA hub scoring and the Autopilot are
  transparent deterministic models; every number in the UI is reproducible.
- **State is in-memory** — a service restart resets the fleet view; there is no
  database, authentication, billing or multi-tenancy.
- **Single instance** — one consumer group, no high availability.
- **Free Render tier sleeps** (~40 s cold start); use the Starter instance for
  live judging.
- **OSRM dependency** — street geometry uses the public OSRM server when
  reachable and falls back to the offline graph when it is not; geometry detail
  varies by fallback tier.
- **BMTC dataset licensing** — the upstream dataset carries no license field;
  it is attributed here and in the data files but was not formally licensed.

## Disclosures

Built for the hackathon by **Pavan Kumar S** ([@pavan-pks](https://github.com/pavan-pks)),
with AI-assisted coding, research, design and writing (Arena.ai Agent Mode).
All commit history is real and kept as-is, including the merge reconciliations.

**Code reused** — general-purpose open-source libraries only (no prebuilt
project backend or UI template; the Swiss-minimal console was designed and
built in-window, spec in `DESIGN.md`):

- Backend: Python 3.11+, FastAPI, uvicorn, confluent-kafka, pydantic,
  python-dotenv, websockets, pytest
- Frontend: React 18, TypeScript, Vite, Tailwind CSS v3, MapLibre GL JS,
  three.js, lucide-react, Vitest (custom SVG/CSS Battery Intelligence charts)

**Data reused**:

- BMTC bus stops & routes (github.com/geohacker/bmtc, 2018) — offline street
  graph stop chains (attribution in the `simulator/` data files)
- OpenStreetMap / Carto — map tiles
- OSRM public server — street route geometry

**Models reused**: none third-party. Battery and thermal physics use standard
published correlations (Peukert-rate effect, SoH fade, Arrhenius thermal
stress) parameterized from public Tata Nexon EV specifications — see
`docs/model.md`. No ML models are used.

### Route animation and offline routing

Simulator telemetry includes the road vertices traversed since the previous tick
(`location.traversed_path`), so the map can animate turns without cutting
corners. If a telemetry source does not supply that geometry, or an update is
missed, the map snaps to the reported position instead of drawing an invented
straight-line movement. External Condense transforms must preserve the optional
`location.traversed_path` field for smooth animation. Cached route matches and
the synthetic fallback used when OSRM is unavailable are approximations, not
guaranteed road geometry; they can still produce off-road simulator positions.

## License

[MIT](LICENSE)
