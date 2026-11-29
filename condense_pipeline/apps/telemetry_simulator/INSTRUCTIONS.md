# Node 00: Telemetry Simulator (Input Component)

## Condense Canvas Details
- **Node Title**: `ev_telemetry_simulator`
- **Subtitle**: `1 Hz Fleet Telemetry Stream`
- **Type**: `Input` (or Data Simulator)
- **Output Topic**: `loner_ev_telemetry`
- **Docker Image Name**: `voltgrid-telemetry-simulator:1.0.0`

---

## Description
Generates a continuous 1 Hz stream of raw EV battery telemetry frames for the fleet (`EV_041`–`EV_045`, Tata Nexon EV, 40.5 kWh) driving real Bengaluru delivery corridors. Emits battery voltage, current, state of charge, coolant temperatures, and GPS locations to `loner_ev_telemetry`.

---

## Environment Variables
| Variable Name | Type | Mandatory | Default / Value | Description |
| :--- | :--- | :--- | :--- | :--- |
| `KAFKA_BROKERS` | String | Yes | `20.219.168.118:9093` | Kafka broker bootstrap address |
| `KAFKA_USERNAME` | String | Yes | `loner` | SASL SCRAM-SHA-512 username |
| `KAFKA_PASSWORD` | Password | Yes | *(your hackathon password)* | SASL SCRAM-SHA-512 password |
| `OUTPUT_TOPIC` | String | Yes | `loner_ev_telemetry` | Raw telemetry output topic |
