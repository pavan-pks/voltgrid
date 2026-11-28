# VoltGrid Data Contracts (v1.0)

## Kafka & Naming Rules
- Bootstrap broker: `20.219.168.118:9093`
- Security protocol: `SASL_PLAINTEXT`
- SASL mechanism: `SCRAM-SHA-512`
- Username: `loner`
- Prefix rule: All topics and consumer `group.id` values must use the `loner_` prefix. Do not rely on client-side topic auto-creation.

## Topics
- `loner_ev_telemetry` (or active `loner_*` raw telemetry stream): Raw 1 Hz `ev_battery_telemetry` events.
- `loner_ev_enriched`: Enriched 1 Hz telemetry with computed power, coolant delta, usable energy, rolling `Wh/km`, effective range, reachable ratio, and `fleet_state`.
- `loner_ev_alerts`: Proactive `WATCH` and `CRITICAL` events (`RANGE_DEFICIT`, `THERMAL_SURGE`) with human-readable summaries.
- `loner_ev_commands`: Dispatcher commands (`REROUTE_TO_CHARGER`, `CLEAR_ALERT`, `RESET_DEMO`) published by the backend. `CLEAR_ALERT` carries `asset_id` and an optional `alert_type` filter; the backend also clears the matching alert from its active store when the command is issued, and automatically clears alerts whose telemetry condition has recovered.

## Raw Telemetry Schema (`ev_battery_telemetry`, v1.0)
- `schema_version`: `"1.0"`
- `event_type`: `"ev_battery_telemetry"`
- `timestamp_utc`: ISO-8601 UTC string
- `asset_id`: `"EV_041"` | `"EV_042"` | `"EV_043"` | `"EV_044"` | `"EV_045"`
- `vehicle_model`: `"Tata Nexon EV"`
- `battery_capacity_kwh`: `40.5`
- `battery`:
  - `state_of_charge_pct` (float, `0..100`)
  - `state_of_health_pct` (float, `0..100`)
  - `battery_voltage` (float, V)
  - `battery_current_amp` (float, A; positive = discharge, negative = regen/charge)
  - `battery_temp_avg_c` (float, °C)
  - `battery_temp_max_c` (float, °C)
- `charging`:
  - `is_charging` (bool)
  - `charging_station_id` (string | null)
  - `charging_power_kw` (float)
- `cooling`:
  - `battery_coolant_inlet_temp_c` (float, °C)
  - `battery_coolant_outlet_temp_c` (float, °C)
- `location`:
  - `latitude` (float; Bengaluru bounds `12.80..13.20`)
  - `longitude` (float; Bengaluru bounds `77.45..77.80`)
  - `speed_kmh` (float)
  - `heading_deg` (float)
  - `remaining_route_km` (float)

## Enriched Telemetry Fields
- `power_kw`: `round((battery_voltage * battery_current_amp) / 1000.0, 3)`
- `coolant_delta_c`: `round(battery_coolant_outlet_temp_c - battery_coolant_inlet_temp_c, 2)`
- `usable_energy_kwh`: `round(battery_capacity_kwh * (state_of_health_pct / 100.0) * (state_of_charge_pct / 100.0), 3)`
- `wh_per_km_rolling`: Rolling consumption estimate (`Wh/km`), defaulting to `145.0` when stationary or sample window is small
- `effective_range_km`: `round((usable_energy_kwh * 1000.0) / max(wh_per_km_rolling, 60.0), 2)`
- `reachable_ratio`: `min(1.0, max(0.0, effective_range_km / max(remaining_route_km, 0.1)))`
- `fleet_state`: `"HEALTHY"` | `"WATCH"` | `"CRITICAL_RANGE"` | `"CRITICAL_THERMAL"` | `"CHARGING"` | `"REROUTING"`