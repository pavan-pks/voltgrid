# Node 02: Alert Engine

## Condense Canvas Details
- **Node Title**: `alert_engine`
- **Subtitle**: `Proactive Thermal & Range Safety Engine`
- **Type**: `Transform`
- **Input Topic**: `loner_ev_enriched`
- **Output Topic**: `loner_ev_alerts`
- **Consumer Group**: `loner_alert_engine_v1`
- **Docker Image Name**: `voltgrid-alert-engine:1.0.0`

---

## Description
Real-time safety and risk evaluator for EV fleet operations. Ingests normalized enriched telemetry from `loner_ev_enriched` and applies safety envelope thresholding:

1. **Thermal Surge Detection**:
   - `CRITICAL`: Peak cell temperature $\ge 48^\circ\text{C}$, average temperature $\ge 45^\circ\text{C}$, or coolant differential $\Delta T \ge 8.0^\circ\text{C}$.
   - `WATCH`: Peak cell temperature $\ge 42^\circ\text{C}$, average temperature $\ge 40^\circ\text{C}$, or coolant differential $\Delta T \ge 5.5^\circ\text{C}$.

2. **Range Deficit Detection**:
   - `CRITICAL`: Reachable ratio $< 0.85$, or $\text{SoC} \le 15\%$ when remaining mission distance exceeds dynamic range.
   - `WATCH`: Reachable ratio $< 1.00$, or $\text{SoC} \le 22\%$ when remaining mission distance exceeds dynamic range.

Enforces a **10-second deduplication cooldown** per asset and alert type to prevent alert storms. Publishes structured alert events with deterministic alert IDs to `loner_ev_alerts`.

---

## Environment Variables on Condense
| Variable Name | Type | Mandatory | Default / Value | Description |
| :--- | :--- | :--- | :--- | :--- |
| `KAFKA_BROKERS` | String | Yes | `20.219.168.118:9093` | Kafka broker bootstrap address |
| `KAFKA_USERNAME` | String | Yes | `loner` | SASL SCRAM-SHA-512 username |
| `KAFKA_PASSWORD` | Password | Yes | *(your hackathon password)* | SASL SCRAM-SHA-512 password |
| `INPUT_TOPIC` | String | Yes | `loner_ev_enriched` | Enriched telemetry input topic |
| `OUTPUT_TOPIC` | String | Yes | `loner_ev_alerts` | Safety alerts output topic |
| `GROUP_ID` | String | Yes | `loner_alert_engine_v1` | Consumer group ID |

---

## Docker Build & Run (Local Verification)
```bash
docker build -t voltgrid-alert-engine:1.0.0 .
docker run --rm -e KAFKA_PASSWORD="your_password" voltgrid-alert-engine:1.0.0
```
