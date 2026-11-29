/**
 * VoltGrid — Proactive Thermal & Range Safety Alert Engine for Condense
 * 
 * Consumes enriched telemetry from loner_ev_enriched, evaluates pack temperature,
 * coolant delta, and range deficit against mission-safety envelopes, and emits
 * deduplicated alerts to loner_ev_alerts.
 */

const crypto = require("crypto");
const { Kafka, Partitioners, logLevel } = require("kafkajs");

const INPUT_TOPIC = process.env.INPUT_TOPIC || "loner_ev_enriched";
const OUTPUT_TOPIC = process.env.OUTPUT_TOPIC || "loner_ev_alerts";
const GROUP_ID = process.env.GROUP_ID || "loner_alert_engine_v1";

const rawBrokers = process.env.KAFKA_BROKERS || process.env.KAFKA_BOOTSTRAP || "20.219.168.118:9093";
const brokers = rawBrokers.split(",").map((b) => b.trim()).filter(Boolean);
const username = process.env.KAFKA_USERNAME || "loner";
const password = process.env.KAFKA_PASSWORD || "";

const kafka = new Kafka({
  clientId: "voltgrid-alert-engine",
  brokers,
  ssl: false,
  sasl: {
    mechanism: "scram-sha-512",
    username,
    password,
  },
  logLevel: logLevel.WARN,
  retry: {
    initialRetryTime: 300,
    retries: 8,
  },
});

const consumer = kafka.consumer({ groupId: GROUP_ID });
const producer = kafka.producer({
  createPartitioner: Partitioners.DefaultPartitioner,
});

// Cooldown state: (asset_id:alert_type) -> timestamp ms
const lastEmittedAlerts = new Map();
const COOLDOWN_MS = 10000; // 10s cooldown per alert type

function generateAlertId(assetId, alertType, severity, timestamp) {
  const seed = `${assetId}:${alertType}:${severity}:${timestamp}`;
  return crypto.createHash("md5").update(seed).digest("hex");
}

function evaluateAlerts(enriched) {
  if (!enriched || typeof enriched !== "object") return [];

  const assetId = enriched.asset_id;
  if (!assetId || typeof assetId !== "string") return [];

  const battery = enriched.battery || {};
  const charging = enriched.charging || {};
  const loc = enriched.location || {};

  const isCharging = Boolean(charging.is_charging);
  const tempMax = Number(battery.battery_temp_max_c) || 0;
  const tempAvg = Number(battery.battery_temp_avg_c) || 0;
  const coolantDelta = Number(enriched.coolant_delta_c) || 0;

  const soc = Number(battery.state_of_charge_pct) || 0;
  const remRouteKm = Number(loc.remaining_route_km) || 0;
  const effRangeKm = Number(enriched.effective_range_km) || 0;
  const reachableRatio = Number(enriched.reachable_ratio) || 1.0;

  const now = Date.now();
  const alertsToEmit = [];
  const ts = enriched.timestamp_utc || new Date().toISOString();

  // 1. Thermal Surge Evaluation
  let thermalSeverity = null;
  if (tempMax >= 48.0 || tempAvg >= 45.0 || coolantDelta >= 8.0) {
    thermalSeverity = "CRITICAL";
  } else if (tempMax >= 42.0 || tempAvg >= 40.0 || coolantDelta >= 5.5) {
    thermalSeverity = "WATCH";
  }

  if (thermalSeverity) {
    const key = `${assetId}:THERMAL_SURGE`;
    const lastTime = lastEmittedAlerts.get(key) || 0;
    if (now - lastTime >= COOLDOWN_MS) {
      lastEmittedAlerts.set(key, now);
      alertsToEmit.push({
        schema_version: "1.0",
        event_type: "ev_alert",
        alert_id: generateAlertId(assetId, "THERMAL_SURGE", thermalSeverity, ts),
        timestamp_utc: ts,
        asset_id: assetId,
        alert_type: "THERMAL_SURGE",
        severity: thermalSeverity,
        fleet_state: enriched.fleet_state || thermalSeverity,
        metrics: {
          battery_temp_max_c: tempMax,
          battery_temp_avg_c: tempAvg,
          coolant_delta_c: coolantDelta,
        },
        summary: `${assetId} pack thermal ${thermalSeverity.toLowerCase()}: max ${tempMax.toFixed(1)}°C, coolant delta ${coolantDelta.toFixed(1)}°C.`,
      });
    }
  } else {
    lastEmittedAlerts.delete(`${assetId}:THERMAL_SURGE`);
  }

  // 2. Range Deficit Evaluation (only while in transit, not while charging)
  if (!isCharging) {
    let rangeSeverity = null;
    if (reachableRatio < 0.85 || (soc <= 15.0 && remRouteKm > effRangeKm)) {
      rangeSeverity = "CRITICAL";
    } else if (reachableRatio < 1.0 || (soc <= 22.0 && remRouteKm > effRangeKm)) {
      rangeSeverity = "WATCH";
    }

    if (rangeSeverity) {
      const key = `${assetId}:RANGE_DEFICIT`;
      const lastTime = lastEmittedAlerts.get(key) || 0;
      if (now - lastTime >= COOLDOWN_MS) {
        lastEmittedAlerts.set(key, now);
        alertsToEmit.push({
          schema_version: "1.0",
          event_type: "ev_alert",
          alert_id: generateAlertId(assetId, "RANGE_DEFICIT", rangeSeverity, ts),
          timestamp_utc: ts,
          asset_id: assetId,
          alert_type: "RANGE_DEFICIT",
          severity: rangeSeverity,
          fleet_state: enriched.fleet_state || rangeSeverity,
          metrics: {
            state_of_charge_pct: soc,
            effective_range_km: effRangeKm,
            remaining_route_km: remRouteKm,
            reachable_ratio: reachableRatio,
          },
          summary: `${assetId} range ${rangeSeverity.toLowerCase()}: ${effRangeKm.toFixed(1)} km range vs ${remRouteKm.toFixed(1)} km required (SoC: ${soc.toFixed(1)}%).`,
        });
      }
    } else {
      lastEmittedAlerts.delete(`${assetId}:RANGE_DEFICIT`);
    }
  }

  return alertsToEmit;
}

let evaluatedCount = 0;
let alertCount = 0;

async function start() {
  console.log(`[VoltGrid AlertEngine] Connecting to Kafka brokers: ${brokers.join(", ")}`);
  console.log(`[VoltGrid AlertEngine] Subscribing to: ${INPUT_TOPIC} -> Publishing alerts to: ${OUTPUT_TOPIC}`);

  await producer.connect();
  console.log("[VoltGrid AlertEngine] Producer connected successfully");

  await consumer.connect();
  console.log("[VoltGrid AlertEngine] Consumer connected successfully");

  await consumer.subscribe({ topic: INPUT_TOPIC, fromBeginning: false });
  console.log(`[VoltGrid AlertEngine] Subscribed to ${INPUT_TOPIC}. Monitoring stream...`);

  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      let enriched;
      try {
        enriched = JSON.parse(message.value ? message.value.toString() : "");
      } catch (err) {
        return;
      }

      evaluatedCount++;
      const alerts = evaluateAlerts(enriched);

      for (const alert of alerts) {
        await producer.send({
          topic: OUTPUT_TOPIC,
          messages: [
            {
              key: String(alert.asset_id),
              value: JSON.stringify(alert),
            },
          ],
        });
        alertCount++;
        console.warn(
          `[VoltGrid AlertEngine] ⚠️ Emitted ${alert.alert_type} (${alert.severity}) for ${alert.asset_id}: ${alert.summary}`
        );
      }

      if (evaluatedCount === 1 || evaluatedCount % 50 === 0) {
        console.log(`[VoltGrid AlertEngine] Evaluated ${evaluatedCount} frames; emitted ${alertCount} alerts.`);
      }
    },
  });
}

async function shutdown(signal) {
  console.log(`[VoltGrid AlertEngine] Caught ${signal}; shutting down cleanly...`);
  try {
    await consumer.disconnect();
    await producer.disconnect();
  } catch (err) {
    console.error("[VoltGrid AlertEngine] Error during shutdown:", err);
  }
  process.exit(0);
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

start().catch((err) => {
  console.error("[VoltGrid AlertEngine] Startup error:", err);
  process.exit(1);
});
