/**
 * VoltGrid — Autonomous Charging Dispatch Engine for Condense
 * 
 * Consumes enriched telemetry from loner_ev_enriched. When a vehicle enters
 * CRITICAL_RANGE, CRITICAL_THERMAL, or prolonged WATCH status, evaluates Bengaluru
 * charging hubs via Multi-Criteria Decision Analysis (MCDA), selects the optimal hub,
 * and emits automated reroute commands to loner_ev_commands.
 */

const crypto = require("crypto");
const { Kafka, Partitioners, logLevel } = require("kafkajs");

const INPUT_TOPIC = process.env.INPUT_TOPIC || "loner_ev_enriched";
const OUTPUT_TOPIC = process.env.OUTPUT_TOPIC || "loner_ev_commands";
const GROUP_ID = process.env.GROUP_ID || "loner_autopilot_dispatch_v1";

const rawBrokers = process.env.KAFKA_BROKERS || process.env.KAFKA_BOOTSTRAP || "20.219.168.118:9093";
const brokers = rawBrokers.split(",").map((b) => b.trim()).filter(Boolean);
const username = process.env.KAFKA_USERNAME || "loner";
const password = process.env.KAFKA_PASSWORD || "";

const kafka = new Kafka({
  clientId: "voltgrid-autopilot-dispatch",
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

// Bengaluru Charging Hubs Contract
const CHARGING_HUBS = [
  {
    hub_id: "HUB_01",
    name: "Hub 01 - Indiranagar 100ft Rd",
    latitude: 12.9718,
    longitude: 77.6412,
    power_kw: 60.0,
    total_ports: 4,
  },
  {
    hub_id: "HUB_02",
    name: "Hub 02 - Koramangala 80ft Rd",
    latitude: 12.9352,
    longitude: 77.6245,
    power_kw: 50.0,
    total_ports: 3,
  },
  {
    hub_id: "HUB_03",
    name: "Hub 03 - Hebbal Outer Ring Rd",
    latitude: 13.0358,
    longitude: 77.5970,
    power_kw: 60.0,
    total_ports: 4,
  },
  {
    hub_id: "HUB_04",
    name: "Hub 04 - Electronic City Phase 1",
    latitude: 12.8452,
    longitude: 77.6602,
    power_kw: 50.0,
    total_ports: 3,
  },
];

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0;
  const dLat = ((lat2 - lat1) * Math.PI) / 180.0;
  const dLon = ((lon2 - lon1) * Math.PI) / 180.0;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180.0) *
      Math.cos((lat2 * Math.PI) / 180.0) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0.0, 1.0 - a)));
  return R * c;
}

// 60-second dispatch cooldown per vehicle
const lastDispatchTime = new Map();
const DISPATCH_COOLDOWN_MS = 60000;

function selectOptimalHub(vehicleLat, vehicleLon, currentSoc, usableKwh, whPerKm, destLat, destLon) {
  const scored = [];

  for (const hub of CHARGING_HUBS) {
    const distToHub = haversineKm(vehicleLat, vehicleLon, hub.latitude, hub.longitude);
    const distHubToDest =
      Number.isFinite(destLat) && Number.isFinite(destLon)
        ? haversineKm(hub.latitude, hub.longitude, destLat, destLon)
        : 0.0;

    // Projected consumption to reach the hub
    const energyConsumedKwh = (distToHub * whPerKm) / 1000.0;
    const socDropPct = (energyConsumedKwh / Math.max(usableKwh, 1.0)) * 100.0;
    const arrivalSoc = currentSoc - socDropPct;

    // Hard floor: vehicle must reach the hub with at least 5% emergency buffer
    const reachable = arrivalSoc >= 5.0;
    const totalDetourKm = distToHub + distHubToDest;

    // Multi-Criteria score: lower is better (reachable first, total distance, hub power weight)
    const score = (reachable ? 0 : 1000) + totalDetourKm * 1.5 - (hub.power_kw / 10.0);

    scored.push({ hub, distToHub, arrivalSoc, reachable, score });
  }

  scored.sort((a, b) => a.score - b.score);
  return scored.length > 0 ? scored[0] : null;
}

function evaluateDispatch(enriched) {
  if (!enriched || typeof enriched !== "object") return null;

  const assetId = enriched.asset_id;
  if (!assetId || typeof assetId !== "string") return null;

  const fleetState = enriched.fleet_state || "";
  const charging = enriched.charging || {};
  const battery = enriched.battery || {};
  const loc = enriched.location || {};

  // If already charging or rerouting, do not dispatch
  if (
    fleetState === "CHARGING" ||
    fleetState === "REROUTING" ||
    charging.is_charging ||
    charging.is_rerouting
  ) {
    return null;
  }

  const lat = Number(loc.latitude);
  const lon = Number(loc.longitude);
  const remRouteKm = Number(loc.remaining_route_km) || 0;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || remRouteKm <= 0.5) {
    return null;
  }

  const soc = Number(battery.state_of_charge_pct) || 0;
  const tempMax = Number(battery.battery_temp_max_c) || 0;
  const coolantDelta = Number(enriched.coolant_delta_c) || 0;

  // Dispatch trigger conditions
  const isCritical =
    fleetState === "CRITICAL_RANGE" ||
    fleetState === "CRITICAL_THERMAL" ||
    soc <= 18.0 ||
    tempMax >= 46.0;

  const isWatch =
    fleetState === "WATCH" && (soc <= 24.0 || tempMax >= 42.0 || coolantDelta >= 5.5);

  if (!isCritical && !isWatch) return null;

  const now = Date.now();
  const lastTime = lastDispatchTime.get(assetId) || 0;
  if (now - lastTime < DISPATCH_COOLDOWN_MS) return null;

  const usableKwh = Number(enriched.usable_energy_kwh) || 35.0;
  const whPerKm = Number(enriched.wh_per_km_rolling) || 145.0;
  const destLat = Number(loc.dest_lat);
  const destLon = Number(loc.dest_lon);

  const best = selectOptimalHub(lat, lon, soc, usableKwh, whPerKm, destLat, destLon);
  if (!best) return null;

  lastDispatchTime.set(assetId, now);

  const commandId = `cmd-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const reason = isCritical
    ? `Autonomous safety reroute: ${fleetState} (SoC: ${soc.toFixed(1)}%, Max Temp: ${tempMax.toFixed(1)}°C)`
    : `Predictive optimization: proactive charge before depot arrival`;

  return {
    schema_version: "1.0",
    event_type: "ev_command",
    command_id: commandId,
    timestamp_utc: new Date().toISOString(),
    asset_id: assetId,
    command: "REROUTE_TO_CHARGER",
    target_hub_id: best.hub.hub_id,
    target_hub_name: best.hub.name,
    target_coordinates: {
      latitude: best.hub.latitude,
      longitude: best.hub.longitude,
    },
    distance_to_hub_km: Math.round(best.distToHub * 10) / 10,
    projected_arrival_soc_pct: Math.round(best.arrivalSoc * 10) / 10,
    reason,
    issuer: "Condense Autopilot Dispatch Engine",
  };
}

let evaluatedCount = 0;
let dispatchedCount = 0;

async function start() {
  console.log(`[VoltGrid Dispatch] Connecting to Kafka brokers: ${brokers.join(", ")}`);
  console.log(`[VoltGrid Dispatch] Subscribing to: ${INPUT_TOPIC} -> Publishing commands to: ${OUTPUT_TOPIC}`);

  await producer.connect();
  console.log("[VoltGrid Dispatch] Producer connected successfully");

  await consumer.connect();
  console.log("[VoltGrid Dispatch] Consumer connected successfully");

  await consumer.subscribe({ topic: INPUT_TOPIC, fromBeginning: false });
  console.log(`[VoltGrid Dispatch] Subscribed to ${INPUT_TOPIC}. Monitoring stream...`);

  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      let enriched;
      try {
        enriched = JSON.parse(message.value ? message.value.toString() : "");
      } catch (err) {
        return;
      }

      evaluatedCount++;
      const command = evaluateDispatch(enriched);

      if (command) {
        await producer.send({
          topic: OUTPUT_TOPIC,
          messages: [
            {
              key: String(command.asset_id),
              value: JSON.stringify(command),
            },
          ],
        });
        dispatchedCount++;
        console.warn(
          `[VoltGrid Dispatch] ⚡ DISPATCHED: ${command.asset_id} -> ${command.target_hub_name} (Hub distance: ${command.distance_to_hub_km} km, Arr SoC: ${command.projected_arrival_soc_pct}%). Reason: ${command.reason}`
        );
      }

      if (evaluatedCount === 1 || evaluatedCount % 50 === 0) {
        console.log(`[VoltGrid Dispatch] Evaluated ${evaluatedCount} frames; dispatched ${dispatchedCount} commands.`);
      }
    },
  });
}

async function shutdown(signal) {
  console.log(`[VoltGrid Dispatch] Caught ${signal}; shutting down cleanly...`);
  try {
    await consumer.disconnect();
    await producer.disconnect();
  } catch (err) {
    console.error("[VoltGrid Dispatch] Error during shutdown:", err);
  }
  process.exit(0);
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

start().catch((err) => {
  console.error("[VoltGrid Dispatch] Startup error:", err);
  process.exit(1);
});
