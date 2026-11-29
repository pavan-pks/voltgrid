import json
import os
import signal
import time
import uuid
from datetime import datetime, timezone
from confluent_kafka import Consumer, Producer

BOOTSTRAP = os.getenv("KAFKA_BOOTSTRAP", "20.219.168.118:9093").strip()
USERNAME = os.getenv("KAFKA_USERNAME", "loner").strip()
PASSWORD = os.getenv("KAFKA_PASSWORD", "").strip()
GROUP_ID = os.getenv("KAFKA_GROUP_ID", "loner_condense_alert_engine_v1").strip()
INPUT_TOPIC = os.getenv("INPUT_TOPIC", "loner_ev_enriched").strip()
OUTPUT_TOPIC = os.getenv("OUTPUT_TOPIC", "loner_ev_alerts").strip()

THERMAL_WATCH_TEMP_MAX_C = 42.0
THERMAL_WATCH_TEMP_AVG_C = 40.0
THERMAL_WATCH_COOLANT_DELTA_C = 5.5
THERMAL_CRIT_TEMP_MAX_C = 48.0
THERMAL_CRIT_TEMP_AVG_C = 45.0
THERMAL_CRIT_COOLANT_DELTA_C = 8.0

RANGE_WATCH_RATIO = 1.0
RANGE_WATCH_SOC_PCT = 22.0
RANGE_CRIT_RATIO = 0.85
RANGE_CRIT_SOC_PCT = 15.0

COOLDOWN_SEC = 10.0
_LAST_EMITTED = {}
_RUNNING = True


def _stop(*_):
    global _RUNNING
    _RUNNING = False


signal.signal(signal.SIGTERM, _stop)
signal.signal(signal.SIGINT, _stop)


def _build_alert(enriched, alert_type, severity, summary, metrics):
    ts = enriched.get("timestamp_utc") or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    asset_id = str(enriched.get("asset_id", "UNKNOWN"))
    alert_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{asset_id}:{alert_type}:{severity}:{ts}"))
    return {
        "schema_version": "1.0",
        "event_type": "ev_alert",
        "alert_id": alert_id,
        "timestamp_utc": ts,
        "asset_id": asset_id,
        "alert_type": alert_type,
        "severity": severity,
        "fleet_state": enriched.get("fleet_state", "WATCH"),
        "metrics": metrics,
        "summary": summary,
    }


def evaluate(enriched):
    if not isinstance(enriched, dict) or not enriched.get("asset_id"):
        return []

    battery = enriched.get("battery") or {}
    charging = enriched.get("charging") or {}
    location = enriched.get("location") or {}

    asset_id = str(enriched["asset_id"])
    is_charging = bool(charging.get("is_charging", False))

    soc_pct = float(battery.get("state_of_charge_pct", 0.0))
    temp_avg_c = float(battery.get("battery_temp_avg_c", 0.0))
    temp_max_c = float(battery.get("battery_temp_max_c", 0.0))
    coolant_delta_c = float(enriched.get("coolant_delta_c", 0.0))
    effective_range_km = float(enriched.get("effective_range_km", 0.0))
    remaining_route_km = float(location.get("remaining_route_km", 0.0))
    reachable_ratio = float(enriched.get("reachable_ratio", 1.0))

    now_sec = time.monotonic()
    candidates = []

    thermal_sev = None
    if temp_max_c >= THERMAL_CRIT_TEMP_MAX_C or temp_avg_c >= THERMAL_CRIT_TEMP_AVG_C or coolant_delta_c >= THERMAL_CRIT_COOLANT_DELTA_C:
        thermal_sev = "CRITICAL"
    elif temp_max_c >= THERMAL_WATCH_TEMP_MAX_C or temp_avg_c >= THERMAL_WATCH_TEMP_AVG_C or coolant_delta_c >= THERMAL_WATCH_COOLANT_DELTA_C:
        thermal_sev = "WATCH"

    if thermal_sev:
        candidates.append((
            "THERMAL_SURGE",
            thermal_sev,
            f"{asset_id} pack thermal {thermal_sev.lower()}: max {temp_max_c:.1f} C, coolant delta {coolant_delta_c:.1f} C.",
            {"battery_temp_max_c": round(temp_max_c, 2), "coolant_delta_c": round(coolant_delta_c, 2)},
        ))
    else:
        _LAST_EMITTED.pop((asset_id, "THERMAL_SURGE"), None)

    if not is_charging:
        range_sev = None
        if reachable_ratio < RANGE_CRIT_RATIO or (soc_pct <= RANGE_CRIT_SOC_PCT and remaining_route_km > effective_range_km):
            range_sev = "CRITICAL"
        elif reachable_ratio < RANGE_WATCH_RATIO or soc_pct <= RANGE_WATCH_SOC_PCT:
            range_sev = "WATCH"

        if range_sev:
            shortfall = max(0.0, round(remaining_route_km - effective_range_km, 2))
            candidates.append((
                "RANGE_DEFICIT",
                range_sev,
                f"{asset_id} range {range_sev.lower()}: {effective_range_km:.1f} km vs {remaining_route_km:.1f} km left (shortfall {shortfall:.1f} km, SoC {soc_pct:.1f}%).",
                {"effective_range_km": round(effective_range_km, 2), "remaining_route_km": round(remaining_route_km, 2), "state_of_charge_pct": round(soc_pct, 2)},
            ))
        else:
            _LAST_EMITTED.pop((asset_id, "RANGE_DEFICIT"), None)

    out = []
    for alert_type, sev, summary, metrics in candidates:
        key = (asset_id, alert_type)
        prev = _LAST_EMITTED.get(key)
        if prev is None or prev[0] != sev or (now_sec - prev[1]) >= COOLDOWN_SEC:
            _LAST_EMITTED[key] = (sev, now_sec)
            out.append(_build_alert(enriched, alert_type, sev, summary, metrics))
    return out


def main():
    kafka_base = {
        "bootstrap.servers": BOOTSTRAP,
        "security.protocol": "SASL_PLAINTEXT",
        "sasl.mechanism": "SCRAM-SHA-512",
        "sasl.username": USERNAME,
        "sasl.password": PASSWORD,
    }
    consumer = Consumer({**kafka_base, "group.id": GROUP_ID, "auto.offset.reset": "latest"})
    producer = Producer(kafka_base)
    consumer.subscribe([INPUT_TOPIC])
    print(
        f"[AlertEngine] Listening on {INPUT_TOPIC} -> {OUTPUT_TOPIC} "
        f"(user={USERNAME} pw_len={len(PASSWORD)} placeholder={PASSWORD == '<KAFKA_PASSWORD_FROM_ENV>'})"
    )

    try:
        while _RUNNING:
            msg = consumer.poll(1.0)
            if msg is None or msg.error():
                continue
            try:
                payload = json.loads(msg.value().decode("utf-8"))
            except Exception:
                continue
            for alert in evaluate(payload):
                producer.produce(
                    OUTPUT_TOPIC,
                    key=alert["asset_id"].encode("utf-8"),
                    value=json.dumps(alert).encode("utf-8"),
                )
            producer.poll(0)
    finally:
        producer.flush(5)
        consumer.close()


if __name__ == "__main__":
    main()
