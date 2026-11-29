# Node 01: Telemetry Enricher

## Condense Canvas Details
- **Node Title**: `telemetry_enricher`
- **Subtitle**: `EV Energy & Thermal Stream Enrichment`
- **Type**: `Transform`
- **Input Topic**: `loner_ev_telemetry`
- **Output Topic**: `loner_ev_enriched`
- **Consumer Group**: `loner_telemetry_enricher_v1`
- **Docker Image Name**: `voltgrid-telemetry-enricher:1.0.0`

---

## Description
Ingests raw 1 Hz battery telemetry from Tata Nexon EV fleet (`EV_041`–`EV_045`), enforces strict Bengaluru geofence bounds (`12.80..13.20`, `77.45..77.80`), and computes stateful electrical and thermal physics indicators:
- **Instantaneous Pack Power**: $P = (V \times I) / 1000 \text{ kW}$
- **Coolant Delta**: $\Delta T = T_{\text{outlet}} - T_{\text{inlet}}$
- **Usable Energy**: $E_{\text{usable}} = C_{\text{nominal}} \times (\text{SoC} / 100) \times (\text{SoH} / 100) \text{ kWh}$
- **Rolling Consumption**: dynamic $Wh/\text{km}$
- **Dynamic Projected Range**: $R_{\text{eff}} = (E_{\text{usable}} \times 1000) / Wh_{\text{rolling}}$
- **Reachable Ratio**: $R_{\text{ratio}} = R_{\text{eff}} / D_{\text{remaining}}$
- **Fleet State Classification**: `HEALTHY`, `WATCH`, `CRITICAL_RANGE`, `CRITICAL_THERMAL`, `REROUTING`, `CHARGING`

Publishes normalized, fully enriched telemetry to `loner_ev_enriched` for downstream safety alerts and autonomous dispatch.

---

## Environment Variables on Condense
| Variable Name | Type | Mandatory | Default / Value | Description |
| :--- | :--- | :--- | :--- | :--- |
| `KAFKA_BROKERS` | String | Yes | `20.219.168.118:9093` | Kafka broker bootstrap address |
| `KAFKA_USERNAME` | String | Yes | `loner` | SASL SCRAM-SHA-512 username |
| `KAFKA_PASSWORD` | Password | Yes | *(your hackathon password)* | SASL SCRAM-SHA-512 password |
| `INPUT_TOPIC` | String | Yes | `loner_ev_telemetry` | Raw telemetry stream topic |
| `OUTPUT_TOPIC` | String | Yes | `loner_ev_enriched` | Enriched output stream topic |
| `GROUP_ID` | String | Yes | `loner_telemetry_enricher_v1` | Consumer group ID |

---

## Docker Build & Run (Local Verification)
```bash
docker build -t voltgrid-telemetry-enricher:1.0.0 .
docker run --rm -e KAFKA_PASSWORD="your_password" voltgrid-telemetry-enricher:1.0.0
```
