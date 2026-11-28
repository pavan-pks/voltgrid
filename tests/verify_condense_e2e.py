"""End-to-end verification script for VoltGrid Condense cloud pipeline."""

import json
import os
import sys
import time
from pathlib import Path

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_PROJECT_ROOT / ".env")

from confluent_kafka import Consumer, Producer, TopicPartition

BOOTSTRAP = os.getenv("KAFKA_BOOTSTRAP", "20.219.168.118:9093")
USERNAME = os.getenv("KAFKA_USERNAME", "loner")
PASSWORD = os.getenv("KAFKA_PASSWORD", "")
RAW_TOPIC = os.getenv("KAFKA_RAW_TOPIC", "loner_ev_telemetry")
ENRICHED_TOPIC = os.getenv("KAFKA_ENRICHED_TOPIC", "loner_ev_enriched")

COMMON_CFG = {
    "bootstrap.servers": BOOTSTRAP,
    "security.protocol": "SASL_PLAINTEXT",
    "sasl.mechanism": "SCRAM-SHA-512",
    "sasl.username": USERNAME,
    "sasl.password": PASSWORD,
}


def run_e2e_verification() -> bool:
    print("=== VOLTGRID CONDENSE E2E VERIFICATION ===")
    print(f"Broker: {BOOTSTRAP}")
    print(f"Publishing raw test telemetry to: {RAW_TOPIC}")
    print(f"Subscribing to enriched output from: {ENRICHED_TOPIC}\n")

    # 1. Start consumer and manually assign current high watermarks
    consumer = Consumer({
        **COMMON_CFG,
        "group.id": f"loner_verify_e2e_{int(time.time())}",
        "auto.offset.reset": "latest",
    })

    # Query latest offsets on every partition of the enriched topic
    metadata = consumer.list_topics(topic=ENRICHED_TOPIC, timeout=5.0)
    topic_meta = metadata.topics.get(ENRICHED_TOPIC)
    partition_ids = sorted(topic_meta.partitions.keys()) if topic_meta else [0]
    assignments = []
    for pid in partition_ids:
        tp = TopicPartition(ENRICHED_TOPIC, pid)
        _, high = consumer.get_watermark_offsets(tp, timeout=5.0)
        tp.offset = high
        assignments.append(tp)
    consumer.assign(assignments)

    # 2. Produce raw telemetry event
    producer = Producer(COMMON_CFG)
    test_run_id = f"test-{int(time.time() * 1000) % 100000}"
    raw_event = {
        "schema_version": "1.0",
        "event_type": "ev_battery_telemetry",
        "timestamp_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "asset_id": "EV_044",
        "vehicle_model": "Tata Nexon EV",
        "battery_capacity_kwh": 40.5,
        "battery": {
            "state_of_charge_pct": 19.0,
            "state_of_health_pct": 94.0,
            "battery_voltage": 315.0,
            "battery_current_amp": 26.5,
            "battery_temp_avg_c": 35.2,
            "battery_temp_max_c": 36.5,
        },
        "charging": {"is_charging": False, "charging_station_id": None, "charging_power_kw": 0.0},
        "cooling": {"battery_coolant_inlet_temp_c": 29.0, "battery_coolant_outlet_temp_c": 32.2},
        "location": {
            "latitude": 12.9166,
            "longitude": 77.6101,
            "speed_kmh": 44.0,
            "heading_deg": 119.0,
            "remaining_route_km": 58.0,
        },
    }

    print(f">> [1/2] Publishing raw telemetry for EV_044 (SoC 19.0%, run_id={test_run_id})...")
    producer.produce(RAW_TOPIC, key=b"EV_044", value=json.dumps(raw_event).encode("utf-8"))
    producer.flush(timeout=3.0)

    print(">> [2/2] Waiting for Condense Cloud stream processor to enrich and publish...")
    start = time.time()
    received = None

    while time.time() - start < 10.0:
        msg = consumer.poll(timeout=0.5)
        if msg and not msg.error():
            try:
                payload = json.loads(msg.value().decode("utf-8"))
                if payload.get("asset_id") == "EV_044":
                    received = payload
                    break
            except Exception:
                pass

    consumer.close()

    if received:
        print("\n" + "=" * 60)
        print("SUCCESS! CONDENSE CLOUD ENRICHED OUTPUT VERIFIED:")
        print("=" * 60)
        print(f"Asset ID:           {received.get('asset_id')}")
        print(f"Fleet State:        {received.get('fleet_state')}")
        print(f"Power (kW):         {received.get('power_kw')}")
        print(f"Coolant Delta:      {received.get('coolant_delta_c')} °C")
        print(f"Usable Energy:      {received.get('usable_energy_kwh')} kWh")
        print(f"Effective Range:    {received.get('effective_range_km')} km")
        print(f"Reachable Ratio:    {received.get('reachable_ratio')}")
        print("=" * 60 + "\n")
        return True
    else:
        print("\n[TIMEOUT] Did not receive enriched event within 10s.\n")
        return False


if __name__ == "__main__":
    success = run_e2e_verification()
    sys.exit(0 if success else 1)
