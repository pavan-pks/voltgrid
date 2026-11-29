/**
 * VoltGrid — Real-Time EV Telemetry Enrichment Engine for Condense
 * 
 * Ingests raw 1 Hz battery telemetry from loner_ev_telemetry, applies Bengaluru
 * geofence filtering, calculates electrical & thermal physics indicators, maintains
 * rolling consumption rates, and publishes enriched events to loner_ev_enriched.
 */

const { Kafka, Partitioners, logLevel } = require("kafkajs");

const INPUT_TOPIC = process.env.INPUT_TOPIC || "loner_ev_telemetry";
const OUTPUT_TOPIC = process.env.OUTPUT_TOPIC || "loner_ev_enriched";
const GROUP_ID = process.env.GROUP_ID || "loner_telemetry_enricher_v1";

const rawBrokers = process.env.KAFKA_BROKERS || process.env.KAFKA_BOOTSTRAP || "20.219.168.118:9093";
const brokers = rawBrokers.split(",").map((b) => b.trim()).filter(Boolean);
const username = process.env.KAFKA_USERNAME || "loner";
const password = process.env.KAFKA_PASSWORD || "";

if (!password) {
  console.warn("[VoltGrid Enricher] Warning: KAFKA_PASSWORD is empty; verify environment settings.");
}

const kafka = new Kafka({
  clientId: "voltgrid-telemetry-enricher",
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

// Bengaluru bounding box bounds
const BLR_LAT_MIN = 12.80;
const BLR_LAT_MAX = 13.20;
const BLR_LON_MIN = 77.45;
const BLR_LON_MAX = 77.80;

// Rolling Wh/km state per vehicle
const vehicleConsumptionHistory = new Map();

function getRollingWhPerKm(assetId, currentSpeedKmh, powerKw) {
  let history = vehicleConsumptionHistory.get(assetId);
  if (!history) {
    history = [];
    vehicleConsumptionHistory.set(assetId, history);
  }

  if (currentSpeedKmh > 5.0 && powerKw > 0.5) {
    const instantWhPerKm = (powerKw * 1000.0) / currentSpeedKmh;
    const clamped = Math.max(60.0, Math.min(450.0, instantWhPerKm));
    history.push(clamped);
    if (history.length > 10) history.shift();
  }

  if (history.length === 0) return 145.0;
  const sum = history.reduce((acc, v) => acc + v, 0);
  return Math.round((sum / history.length) * 10) / 10;
}

function classifyFleetState(enriched) {
  const charging = enriched.charging || {};
  const battery = enriched.battery || {};
  const loc = enriched.location || {};

  if (charging.is_charging) return "CHARGING";
  if (charging.is_rerouting) return "REROUTING";

  const tempMax = Number(battery.battery_temp_max_c) || 0;
  const tempAvg = Number(battery.battery_temp_avg_c) || 0;
  const coolantDelta = Number(enriched.coolant_delta_c) || 0;
  const soc = Number(battery.state_of_charge_pct) || 0;
  const remRouteKm = Number(loc.remaining_route_km) || 0;
  const effRangeKm = Number(enriched.effective_range_km) || 0;
  const reachableRatio = Number(enriched.reachable_ratio) || 1.0;

  // Critical safety limits
  if (tempMax >= 48.0 || tempAvg >= 45.0 || coolantDelta >= 8.0) {
    return "CRITICAL_THERMAL";
  }
  if (reachableRatio < 0.85 || (soc <= 15.0 && remRouteKm > effRangeKm)) {
    return "CRITICAL_RANGE";
  }

  // Watch limits
  if (
    tempMax >= 42.0 ||
    tempAvg >= 40.0 ||
    coolantDelta >= 5.5 ||
    reachableRatio < 1.0 ||
    (soc <= 22.0 && remRouteKm > effRangeKm)
  ) {
    return "WATCH";
  }

  return "HEALTHY";
}

function processTelemetryEvent(raw) {
  if (!raw || typeof raw !== "object") return null;

  const assetId = raw.asset_id;
  if (!assetId || typeof assetId !== "string") return null;

  const loc = raw.location || {};
  const lat = Number(loc.latitude);
  const lon = Number(loc.longitude);

  // Bengaluru geofence validation
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < BLR_LAT_MIN || lat > BLR_LAT_MAX || lon < BLR_LON_MIN || lon > BLR_LON_MAX) {
    return null;
  }

  const battery = raw.battery || {};
  const voltage = Number(battery.battery_voltage) || 330.0;
  const current = Number(battery.battery_current_amp) || 0.0;
  const soc = Math.max(0.0, Math.min(100.0, Number(battery.state_of_charge_pct) || 0.0));
  const soh = Math.max(0.0, Math.min(100.0, Number(battery.state_of_health_pct) || 98.0));
  const tempInlet = Number(battery.coolant_inlet_c) || 25.0;
  const tempOutlet = Number(battery.coolant_outlet_c) || 28.0;

  const speedKmh = Math.max(0.0, Number(raw.speed_kmh) || 0.0);
  const remainingRouteKm = Math.max(0.0, Number(loc.remaining_route_km) || 0.0);
  const nominalCapKwh = Number(raw.battery_capacity_kwh) || 40.5;

  // Physics derivations
  const powerKw = Math.round(((voltage * current) / 1000.0) * 100) / 100;
  const coolantDeltaC = Math.round((tempOutlet - tempInlet) * 10) / 10;
  const usableKwh = Math.round((nominalCapKwh * (soc / 100.0) * (soh / 100.0)) * 100) / 100;

  const rollingWhPerKm = getRollingWhPerKm(assetId, speedKmh, Math.abs(powerKw));
  const effectiveRangeKm = Math.round(((usableKwh * 1000.0) / Math.max(rollingWhPerKm, 60.0)) * 10) / 10;
  const reachableRatio = Math.round((effectiveRangeKm / Math.max(remainingRouteKm, 0.1)) * 100) / 100;

  const enriched = {
    ...raw,
    schema_version: "1.0",
    event_type: "ev_enriched_telemetry",
    processed_at: new Date().toISOString(),
    power_kw: powerKw,
    coolant_delta_c: coolantDeltaC,
    usable_energy_kwh: usableKwh,
    wh_per_km_rolling: rollingWhPerKm,
    effective_range_km: effectiveRangeKm,
    reachable_ratio: reachableRatio,
    drain_factor: 1.0,
  };

  enriched.fleet_state = classifyFleetState(enriched);
  return enriched;
}

let processedCount = 0;
let skippedCount = 0;

async function start() {
  console.log(`[VoltGrid Enricher] Initializing on brokers: ${brokers.join(", ")}`);
  console.log(`[VoltGrid Enricher] Input topic: ${INPUT_TOPIC} -> Output topic: ${OUTPUT_TOPIC}`);

  await producer.connect();
  console.log("[VoltGrid Enricher] Kafka Producer connected successfully");

  await consumer.connect();
  console.log("[VoltGrid Enricher] Kafka Consumer connected successfully");

  await consumer.subscribe({ topic: INPUT_TOPIC, fromBeginning: false });
  console.log(`[VoltGrid Enricher] Subscribed to ${INPUT_TOPIC}. Processing stream...`);

  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      let raw;
      try {
        raw = JSON.parse(message.value ? message.value.toString() : "");
      } catch (err) {
        skippedCount++;
        return;
      }

      const enriched = processTelemetryEvent(raw);
      if (!enriched) {
        skippedCount++;
        return;
      }

      await producer.send({
        topic: OUTPUT_TOPIC,
        messages: [
          {
            key: String(enriched.asset_id),
            value: JSON.stringify(enriched),
          },
        ],
      });

      processedCount++;
      if (processedCount === 1 || processedCount % 25 === 0) {
        console.log(
          `[VoltGrid Enricher] Processed ${processedCount} events (${enriched.asset_id} -> ${enriched.fleet_state}, Range: ${enriched.effective_range_km}km); skipped ${skippedCount}`
        );
      }
    },
  });
}

async function shutdown(signal) {
  console.log(`[VoltGrid Enricher] Caught ${signal}; closing connections gracefully...`);
  try {
    await consumer.disconnect();
    await producer.disconnect();
  } catch (err) {
    console.error("[VoltGrid Enricher] Disconnect error:", err);
  }
  process.exit(0);
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

start().catch((err) => {
  console.error("[VoltGrid Enricher] Startup failed:", err);
  process.exit(1);
});
