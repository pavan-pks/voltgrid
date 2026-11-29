import json
import math
import os
import signal
import time
from datetime import datetime, timezone
from confluent_kafka import Consumer, Producer

BOOTSTRAP = os.getenv("KAFKA_BOOTSTRAP", "20.219.168.118:9093").strip()
USERNAME = os.getenv("KAFKA_USERNAME", "loner").strip()
PASSWORD = os.getenv("KAFKA_PASSWORD", "").strip()
GROUP_ID = os.getenv("KAFKA_GROUP_ID", "loner_condense_autopilot_v1").strip()
INPUT_TOPIC = os.getenv("INPUT_TOPIC", "loner_ev_enriched").strip()
OUTPUT_TOPIC = os.getenv("OUTPUT_TOPIC", "loner_ev_commands").strip()
DRAIN_SCALE = max(0.1, float(os.getenv("VOLTGRID_DRAIN_SCALE", "3.0")))

BASE_RESERVE_PCT = 15.0
ESCAPE_FLOOR_PCT = 8.0
COOLDOWN_SEC = 60.0

HUBS = [
    {"hub_id": "HUB_01", "name": "Hub 01 - Indiranagar 100ft Rd", "lat": 12.9718, "lon": 77.6412, "power_kw": 60.0, "ports": 3},
    {"hub_id": "HUB_02", "name": "Hub 02 - Koramangala 80ft Rd", "lat": 12.9352, "lon": 77.6245, "power_kw": 50.0, "ports": 2},
    {"hub_id": "HUB_03", "name": "Hub 03 - Hebbal Outer Ring Rd", "lat": 13.0358, "lon": 77.5970, "power_kw": 60.0, "ports": 4},
    {"hub_id": "HUB_04", "name": "Hub 04 - Electronic City Phase 1", "lat": 12.8452, "lon": 77.6602, "power_kw": 50.0, "ports": 2},
]

_LAST_DISPATCH = {}
_RUNNING = True


def _stop(*_):
    global _RUNNING
    _RUNNING = False


signal.signal(signal.SIGTERM, _stop)
signal.signal(signal.SIGINT, _stop)


def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return r * 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def pick_hub(lat, lon, soc, soh, cap_kwh, wh_per_km, dest_lat, dest_lon):
    usable_kwh = max(cap_kwh * (soh / 100.0), 1.0)
    scored = []
    for h in HUBS:
        d_hub = haversine_km(lat, lon, h["lat"], h["lon"])
        d_dest = haversine_km(h["lat"], h["lon"], dest_lat, dest_lon) if dest_lat is not None else 0.0
        consumed_pct = ((d_hub * wh_per_km) / 1000.0 * DRAIN_SCALE / usable_kwh) * 100.0
        arr_soc = soc - consumed_pct
        reachable = arr_soc >= 5.0
        total_km = d_hub + d_dest
        scored.append((0 if reachable else 1, total_km, d_hub, h))
    scored.sort(key=lambda x: (x[0], x[1], x[2]))
    return scored[0][3] if scored else None


def decide_command(enriched):
    if not isinstance(enriched, dict) or not enriched.get("asset_id"):
        return None
    asset_id = str(enriched["asset_id"])
    fleet_state = enriched.get("fleet_state") or ""
    charging = enriched.get("charging") or {}
    battery = enriched.get("battery") or {}
    loc = enriched.get("location") or {}

    if fleet_state in ("REROUTING", "CHARGING") or charging.get("is_charging") or charging.get("is_rerouting"):
        return None

    try:
        lat = float(loc["latitude"])
        lon = float(loc["longitude"])
        soc = float(battery.get("state_of_charge_pct", 0.0))
    except (KeyError, TypeError, ValueError):
        return None

    rem_km = float(loc.get("remaining_route_km") or 0.0)
    if rem_km <= 0.5:
        return None

    now = time.monotonic()
    last = _LAST_DISPATCH.get(asset_id)
    # None sentinel: a fresh process must never compare against a 0.0 default,
    # because time.monotonic() can start near zero on freshly booted machines.
    if last is not None and now - last < COOLDOWN_SEC:
        return None

    soh = float(battery.get("state_of_health_pct", 100.0))
    cap_kwh = float(enriched.get("battery_capacity_kwh") or 40.5)
    wh_per_km = float(enriched.get("wh_per_km_rolling") or 145.0)
    temp_max = float(battery.get("battery_temp_max_c") or 0.0)
    coolant_delta = float(enriched.get("coolant_delta_c") or 0.0)

    dest_lat = loc.get("dest_lat")
    dest_lon = loc.get("dest_lon")

    if fleet_state == "CRITICAL_THERMAL" or (fleet_state == "WATCH" and (temp_max >= 42.0 or coolant_delta >= 5.5)):
        nearest = min(HUBS, key=lambda h: haversine_km(lat, lon, h["lat"], h["lon"]))
        _LAST_DISPATCH[asset_id] = now
        return {
            "command_type": "REROUTE_TO_CHARGER",
            "asset_id": asset_id,
            "target_hub_id": nearest["hub_id"],
            "reason": f"Thermal stress ({temp_max:.1f} C) -> {nearest['name']}",
            "timestamp_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }

    usable_kwh = max(cap_kwh * (soh / 100.0), 1.0)
    trip_pct = ((rem_km * wh_per_km) / 1000.0 * DRAIN_SCALE / usable_kwh) * 100.0
    proj_arr = soc - trip_pct
    escape_km = min(haversine_km(dest_lat, dest_lon, h["lat"], h["lon"]) for h in HUBS) if dest_lat is not None else 0.0
    escape_pct = ((escape_km * wh_per_km) / 1000.0 * DRAIN_SCALE / usable_kwh) * 100.0
    reserve = float(enriched.get("dynamic_reserve_pct") or BASE_RESERVE_PCT)

    if proj_arr < reserve or (proj_arr - escape_pct) < ESCAPE_FLOOR_PCT or fleet_state == "CRITICAL_RANGE" or soc <= 25.0:
        hub = pick_hub(lat, lon, soc, soh, cap_kwh, wh_per_km, dest_lat, dest_lon)
        if not hub:
            return None
        _LAST_DISPATCH[asset_id] = now
        return {
            "command_type": "REROUTE_TO_CHARGER",
            "asset_id": asset_id,
            "target_hub_id": hub["hub_id"],
            "reason": f"Autopilot pre-plan ({soc:.0f}% SoC, proj {proj_arr:.0f}%) -> {hub['name']}",
            "timestamp_utc": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
    return None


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
        f"[AutopilotDispatch] Listening on {INPUT_TOPIC} -> {OUTPUT_TOPIC} "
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
            cmd = decide_command(payload)
            if cmd:
                producer.produce(
                    OUTPUT_TOPIC,
                    key=cmd["asset_id"].encode("utf-8"),
                    value=json.dumps(cmd).encode("utf-8"),
                )
                producer.poll(0)
    finally:
        producer.flush(5)
        consumer.close()


if __name__ == "__main__":
    main()
