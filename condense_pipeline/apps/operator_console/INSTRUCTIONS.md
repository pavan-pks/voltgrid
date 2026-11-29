# Node 04: Operator Console (Output Component)

## Condense Canvas Details
- **Node Title**: `voltgrid_operator_console`
- **Subtitle**: `Live Fleet & Dispatch Console Sink`
- **Type**: `Output` (or Live Dashboard / Console)
- **Input Topics**: `loner_ev_alerts`, `loner_ev_commands`
- **Docker Image Name**: `voltgrid-operator-console:1.0.0`

---

## Description
Live sink component on the Condense canvas representing the VoltGrid 2.5D Operator Console. Subscribes to proactive safety alerts from `loner_ev_alerts` and autonomous reroute commands from `loner_ev_commands`, verifying the end-to-end event delivery loop across the stream pipeline.

---

## Environment Variables
| Variable Name | Type | Mandatory | Default / Value | Description |
| :--- | :--- | :--- | :--- | :--- |
| `KAFKA_BROKERS` | String | Yes | `20.219.168.118:9093` | Kafka broker bootstrap address |
| `KAFKA_USERNAME` | String | Yes | `loner` | SASL SCRAM-SHA-512 username |
| `KAFKA_PASSWORD` | Password | Yes | *(your hackathon password)* | SASL SCRAM-SHA-512 password |
| `TOPIC_ALERTS` | String | Yes | `loner_ev_alerts` | Alerts stream topic |
| `TOPIC_COMMANDS` | String | Yes | `loner_ev_commands` | Reroute commands stream topic |
