"""Kafka background consumer subscribing to enriched telemetry and alerts."""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any, Deque, Dict, Optional

from dotenv import load_dotenv

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_PROJECT_ROOT / ".env", override=False)

from confluent_kafka import Consumer, KafkaError, KafkaException

from backend.ws_manager import ws_manager

logger = logging.getLogger("voltgrid.backend.consumer")

KAFKA_BOOTSTRAP = os.getenv("KAFKA_BOOTSTRAP", "20.219.168.118:9093")
KAFKA_USERNAME = os.getenv("KAFKA_USERNAME", "loner")
KAFKA_PASSWORD = os.getenv("KAFKA_PASSWORD", "")
ENRICHED_TOPIC = os.getenv("KAFKA_ENRICHED_TOPIC", "loner_ev_enriched")
ALERTS_TOPIC = os.getenv("KAFKA_ALERTS_TOPIC", "loner_ev_alerts")
GROUP_ID = os.getenv("KAFKA_BACKEND_GROUP_ID", "loner_backend_consumer_v1")

# In-memory operational store
fleet_state: Dict[str, Dict[str, Any]] = {}
active_alerts: Dict[str, Dict[str, Any]] = {}
alerts_history: Deque[Dict[str, Any]] = deque(maxlen=200)

_consumer_thread: Optional[threading.Thread] = None
_stop_event = threading.Event()


def _consume_loop() -> None:
    logger.info(
        "Starting Kafka consumer thread on bootstrap=%s topics=[%s, %s] group=%s",
        KAFKA_BOOTSTRAP,
        ENRICHED_TOPIC,
        ALERTS_TOPIC,
        GROUP_ID,
    )

    conf = {
        "bootstrap.servers": KAFKA_BOOTSTRAP,
        "security.protocol": "SASL_PLAINTEXT",
        "sasl.mechanism": "SCRAM-SHA-512",
        "sasl.username": KAFKA_USERNAME,
        "sasl.password": KAFKA_PASSWORD,
        "group.id": GROUP_ID,
        "auto.offset.reset": "latest",
        "enable.auto.commit": True,
        "socket.timeout.ms": 10000,
        "session.timeout.ms": 30000,
    }

    consumer = Consumer(conf)
    try:
        consumer.subscribe([ENRICHED_TOPIC, ALERTS_TOPIC])
    except Exception as exc:
        logger.exception("Failed to subscribe to topics: %s", exc)
        return

    while not _stop_event.is_set():
        try:
            msg = consumer.poll(timeout=1.0)
            if msg is None:
                continue

            err = msg.error()
            if err:
                if err.code() == KafkaError._PARTITION_EOF:
                    continue
                logger.error("Kafka consumer error: %s", err)
                continue

            topic = msg.topic()
            raw_val = msg.value()
            if not raw_val:
                continue

            record = json.loads(raw_val.decode("utf-8"))
            asset_id = str(record.get("asset_id", "UNKNOWN")).strip()

            if topic == ENRICHED_TOPIC:
                fleet_state[asset_id] = record
                ws_manager.broadcast_sync({
                    "type": "telemetry",
                    "asset_id": asset_id,
                    "data": record,
                })

            elif topic == ALERTS_TOPIC:
                alert_key = f"{asset_id}:{record.get('alert_type', 'GENERAL')}"
                active_alerts[alert_key] = record
                alerts_history.appendleft(record)
                ws_manager.broadcast_sync({
                    "type": "alert",
                    "asset_id": asset_id,
                    "data": record,
                })

        except KafkaException as k_err:
            logger.error("Kafka exception in poll loop: %s", k_err)
            time.sleep(1.0)
        except Exception as exc:
            logger.exception("Unexpected error in consumer loop: %s", exc)
            time.sleep(0.5)

    try:
        consumer.close()
        logger.info("Kafka consumer closed gracefully.")
    except Exception as exc:
        logger.error("Error closing Kafka consumer: %s", exc)


def start_consumer_thread() -> None:
    """Start background Kafka consumer thread."""
    global _consumer_thread
    if _consumer_thread is not None and _consumer_thread.is_alive():
        return
    _stop_event.clear()
    _consumer_thread = threading.Thread(target=_consume_loop, daemon=True, name="VoltGridKafkaConsumer")
    _consumer_thread.start()


def stop_consumer_thread() -> None:
    """Signal consumer thread to stop and wait for termination."""
    global _consumer_thread
    _stop_event.set()
    if _consumer_thread is not None and _consumer_thread.is_alive():
        _consumer_thread.join(timeout=3.0)
        _consumer_thread = None
