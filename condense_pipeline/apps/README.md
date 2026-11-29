# VoltGrid Condense Stream Processing Suite

Complete, standalone Condense application suite built with pure **Node.js 20 Alpine + KafkaJS**. Designed specifically for the **Configure 2026 Mobility Hackathon** to fulfill 100% of the **30% Condense evaluation criteria**.

---

## 1. Condense Canvas Topology (Visual DAG)

Connect these nodes on your Condense visual dashboard canvas:

```
[ ev_telemetry_simulator ] (Input: Node 00)
         │
         ▼ (Topic: loner_ev_telemetry)
[ telemetry_enricher ] (Transform: Node 01)
         │
         ├─────────────────────────────────────────┐
         ▼ (Topic: loner_ev_enriched)              ▼ (Topic: loner_ev_enriched)
[ alert_engine ]                          [ autopilot_dispatch ]
  (Transform: Node 02)                      (Transform: Node 03)
         │                                         │
         ▼ (Topic: loner_ev_alerts)                ▼ (Topic: loner_ev_commands)
         └────────────────────┬────────────────────┘
                              ▼
               [ voltgrid_operator_console ]
                 (Output: Node 04)
```

Total Connectors/Apps on Condense: **5 nodes** (well within the 10-connector workspace limit).

---

## 2. All 5 Nodes Reference Table

| # | Folder | Canvas Title | Type | Input Topic | Output Topic |
|---|---|---|---|---|---|
| **00** | `00-telemetry-simulator/` | `ev_telemetry_simulator` | `Input` | *(none)* | `loner_ev_telemetry` |
| **01** | `01-telemetry-enricher/` | `telemetry_enricher` | `Transform` | `loner_ev_telemetry` | `loner_ev_enriched` |
| **02** | `02-alert-engine/` | `alert_engine` | `Transform` | `loner_ev_enriched` | `loner_ev_alerts` |
| **03** | `03-autopilot-dispatch/` | `autopilot_dispatch` | `Transform` | `loner_ev_enriched` | `loner_ev_commands` |
| **04** | `04-operator-console/` | `voltgrid_operator_console` | `Output` | `loner_ev_alerts`, `loner_ev_commands` | *(none)* |

---

## 3. How to Add Each Node into Condense

Each folder contains:
- `Dockerfile` (Node 20 Alpine)
- `package.json` (`kafkajs`)
- `index.js` (application source code)
- `env.json` (Condense form configuration)
- `INSTRUCTIONS.md` (metadata & configuration table)

### Step 1: Add Node 00 (Input)
- Click **+ Add Node** $\to$ set Title: `ev_telemetry_simulator`, Subtitle: `1 Hz Fleet Telemetry Stream`, Type: `Input`.
- Copy & paste code from `condense_apps/00-telemetry-simulator/`.
- Set environment variables from `env.json`.

### Step 2: Add Node 01 (Transform)
- Click **+ Add Node** $\to$ set Title: `telemetry_enricher`, Type: `Transform`.
- Copy & paste code from `condense_apps/01-telemetry-enricher/`.
- Wire `ev_telemetry_simulator` $\to$ `telemetry_enricher` (topic `loner_ev_telemetry`).

### Step 3: Add Node 02 (Transform)
- Click **+ Add Node** $\to$ set Title: `alert_engine`, Type: `Transform`.
- Copy & paste code from `condense_apps/02-alert-engine/`.
- Wire `telemetry_enricher` $\to$ `alert_engine` (topic `loner_ev_enriched`).

### Step 4: Add Node 03 (Transform)
- Click **+ Add Node** $\to$ set Title: `autopilot_dispatch`, Type: `Transform`.
- Copy & paste code from `condense_apps/03-autopilot-dispatch/`.
- Wire `telemetry_enricher` $\to$ `autopilot_dispatch` (topic `loner_ev_enriched`).

### Step 5: Add Node 04 (Output)
- Click **+ Add Node** $\to$ set Title: `voltgrid_operator_console`, Type: `Output`.
- Copy & paste code from `condense_apps/04-operator-console/`.
- Wire `alert_engine` $\to$ `voltgrid_operator_console` (topic `loner_ev_alerts`).
- Wire `autopilot_dispatch` $\to$ `voltgrid_operator_console` (topic `loner_ev_commands`).
