# Node 03: Autopilot Dispatch

## Condense Canvas Details
- **Node Title**: `autopilot_dispatch`
- **Subtitle**: `Autonomous Charger Router & Dispatch`
- **Type**: `Transform`
- **Input Topic**: `loner_ev_enriched`
- **Output Topic**: `loner_ev_commands`
- **Consumer Group**: `loner_autopilot_dispatch_v1`
- **Docker Image Name**: `voltgrid-autopilot-dispatch:1.0.0`

---

## Description
Autonomous charging dispatch engine. Evaluates fleet health metrics in real-time from `loner_ev_enriched`. When a vehicle triggers `CRITICAL_RANGE`, `CRITICAL_THERMAL`, or `WATCH` (SoC $\le 24\%$ or Max Temp $\ge 42^\circ\text{C}$), it executes Multi-Criteria Decision Analysis (MCDA) across Bengaluru charging hubs:

1. **Hub 01** - Indiranagar 100ft Rd (60 kW, 4 ports)
2. **Hub 02** - Koramangala 80ft Rd (50 kW, 3 ports)
3. **Hub 03** - Hebbal Outer Ring Rd (60 kW, 4 ports)
4. **Hub 04** - Electronic City Phase 1 (50 kW, 3 ports)

Optimization constraints:
- Calculates Haversine distance from vehicle to hub, and hub to delivery destination.
- Simulates pack energy consumption to guarantee $\ge 5\%$ emergency buffer upon arrival.
- Enforces **60-second dispatch cooldown** per vehicle to avoid command spam.

Publishes actionable `REROUTE_TO_CHARGER` dispatch commands to `loner_ev_commands` for instant vehicle controller execution.

---

## Environment Variables on Condense
| Variable Name | Type | Mandatory | Default / Value | Description |
| :--- | :--- | :--- | :--- | :--- |
| `KAFKA_BROKERS` | String | Yes | `20.219.168.118:9093` | Kafka broker bootstrap address |
| `KAFKA_USERNAME` | String | Yes | `loner` | SASL SCRAM-SHA-512 username |
| `KAFKA_PASSWORD` | Password | Yes | *(your hackathon password)* | SASL SCRAM-SHA-512 password |
| `INPUT_TOPIC` | String | Yes | `loner_ev_enriched` | Enriched telemetry input topic |
| `OUTPUT_TOPIC` | String | Yes | `loner_ev_commands` | Dispatch commands output topic |
| `GROUP_ID` | String | Yes | `loner_autopilot_dispatch_v1` | Consumer group ID |

---

## Docker Build & Run (Local Verification)
```bash
docker build -t voltgrid-autopilot-dispatch:1.0.0 .
docker run --rm -e KAFKA_PASSWORD="your_password" voltgrid-autopilot-dispatch:1.0.0
```
