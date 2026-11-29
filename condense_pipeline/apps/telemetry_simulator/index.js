/**
 * VoltGrid — Real-Time EV Fleet Telemetry Simulator (Condense Input Component)
 * 
 * Generates continuous 1 Hz raw telemetry for EV_041 through EV_045 (Tata Nexon EV, 40.5 kWh)
 * driving along real Bengaluru road corridors with accurate headings, speed, battery discharge physics,
 * and closed-loop autonomous rerouting and DC fast charging.
 */

const { Kafka, Partitioners, logLevel } = require("kafkajs");
const routes = require("./routes.json");

const OUTPUT_TOPIC = process.env.OUTPUT_TOPIC || "loner_ev_telemetry";
const COMMANDS_TOPIC = process.env.COMMANDS_TOPIC || "loner_ev_commands";

const rawBrokers = process.env.KAFKA_BROKERS || process.env.KAFKA_BOOTSTRAP || "20.219.168.118:9093";
const brokers = rawBrokers.split(",").map((b) => b.trim()).filter(Boolean);
const username = process.env.KAFKA_USERNAME || "loner";
const password = process.env.KAFKA_PASSWORD || "";

const kafka = new Kafka({
  clientId: "voltgrid-telemetry-sim",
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

const producer = kafka.producer({
  createPartitioner: Partitioners.DefaultPartitioner,
});

const CHARGING_HUBS = {
  HUB_01: { hub_id: "HUB_01", name: "Hub 01 - Indiranagar 100ft Rd", lat: 12.9718, lon: 77.6412, max_power_kw: 60 },
  HUB_02: { hub_id: "HUB_02", name: "Hub 02 - Koramangala 80ft Rd", lat: 12.9352, lon: 77.6245, max_power_kw: 50 },
  HUB_03: { hub_id: "HUB_03", name: "Hub 03 - Hebbal Outer Ring Rd", lat: 13.0358, lon: 77.5970, max_power_kw: 60 },
  HUB_04: { hub_id: "HUB_04", name: "Hub 04 - Electronic City Phase 1", lat: 12.8452, lon: 77.6602, max_power_kw: 50 },
  // Aliases
  HUB_INDIRANAGAR: { hub_id: "HUB_01", name: "Hub 01 - Indiranagar 100ft Rd", lat: 12.9718, lon: 77.6412, max_power_kw: 60 },
  HUB_KORAMANGALA: { hub_id: "HUB_02", name: "Hub 02 - Koramangala 80ft Rd", lat: 12.9352, lon: 77.6245, max_power_kw: 50 },
  HUB_HEBBAL: { hub_id: "HUB_03", name: "Hub 03 - Hebbal Outer Ring Rd", lat: 13.0358, lon: 77.5970, max_power_kw: 60 },
  HUB_ECITY: { hub_id: "HUB_04", name: "Hub 04 - Electronic City Phase 1", lat: 12.8452, lon: 77.6602, max_power_kw: 50 },
};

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
  return R * 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0.0, 1.0 - a)));
}

function computeBearingDeg(lat1, lon1, lat2, lon2) {
  const phi1 = (lat1 * Math.PI) / 180.0;
  const phi2 = (lat2 * Math.PI) / 180.0;
  const dLam = ((lon2 - lon1) * Math.PI) / 180.0;
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  return Math.round((((Math.atan2(y, x) * 180.0) / Math.PI + 360.0) % 360.0) * 10) / 10;
}

function findNearestHub(lat, lon) {
  let nearest = CHARGING_HUBS.HUB_ECITY;
  let minDist = Infinity;
  for (const hub of Object.values(CHARGING_HUBS)) {
    const d = haversineKm(lat, lon, hub.lat, hub.lon);
    if (d < minDist) {
      minDist = d;
      nearest = hub;
    }
  }
  return nearest;
}

function generateDetourWaypoints(start, hub, numIntermediate = 6) {
  const points = [[start[0], start[1]]];
  for (let i = 1; i <= numIntermediate; i++) {
    const frac = i / (numIntermediate + 1);
    const curveLat = 0.0018 * Math.sin(frac * Math.PI);
    const curveLon = 0.0014 * Math.sin(frac * 2.0 * Math.PI);
    points.push([
      Math.round((start[0] + (hub[0] - start[0]) * frac + curveLat) * 100000) / 100000,
      Math.round((start[1] + (hub[1] - start[1]) * frac + curveLon) * 100000) / 100000,
    ]);
  }
  points.push([hub[0], hub[1]]);
  return points;
}

// Initial vehicle configurations with road corridors
const vehicles = [
  {
    asset_id: "EV_041",
    model: "Tata Nexon EV",
    capacity_kwh: 40.5,
    speed: 38.0,
    base_speed: 38.0,
    soc: 72.0,
    soh: 96.0,
    temp_avg: 32.5,
    wp_idx: 0,
    seg_progress_km: 0.0,
    waypoints: routes["EV_041"] || [],
    mode: "DRIVING",
    target_hub_id: null,
    charging_ticks: 0,
  },
  {
    asset_id: "EV_042",
    model: "Tata Nexon EV",
    capacity_kwh: 40.5,
    speed: 42.0,
    base_speed: 42.0,
    soc: 58.0,
    soh: 94.0,
    temp_avg: 38.0,
    wp_idx: 0,
    seg_progress_km: 0.0,
    waypoints: routes["EV_042"] || [],
    mode: "DRIVING",
    target_hub_id: null,
    charging_ticks: 0,
  },
  {
    asset_id: "EV_043",
    model: "Tata Nexon EV",
    capacity_kwh: 40.5,
    speed: 46.0,
    base_speed: 46.0,
    soc: 77.0,
    soh: 98.2,
    temp_avg: 32.5,
    wp_idx: 0,
    seg_progress_km: 0.0,
    waypoints: routes["EV_043"] || [],
    mode: "DRIVING",
    target_hub_id: null,
    charging_ticks: 0,
  },
  {
    asset_id: "EV_044",
    model: "Tata Nexon EV",
    capacity_kwh: 40.5,
    speed: 44.0,
    base_speed: 44.0,
    soc: 21.0, // Depleted scenario
    soh: 94.0,
    temp_avg: 44.5, // Elevated thermal profile
    wp_idx: 0,
    seg_progress_km: 0.0,
    waypoints: routes["EV_044"] || [],
    mode: "DRIVING",
    target_hub_id: null,
    charging_ticks: 0,
  },
  {
    asset_id: "EV_045",
    model: "Tata Nexon EV",
    capacity_kwh: 40.5,
    speed: 36.0,
    base_speed: 36.0,
    soc: 68.0,
    soh: 97.0,
    temp_avg: 32.5,
    wp_idx: 0,
    seg_progress_km: 0.0,
    waypoints: routes["EV_045"] || [],
    mode: "DRIVING",
    target_hub_id: null,
    charging_ticks: 0,
  },
];

function rerouteVehicle(assetId, targetHubId) {
  const v = vehicles.find((x) => x.asset_id === assetId);
  if (!v || v.mode === "CHARGING" || v.mode === "REROUTING") return;

  const hub = CHARGING_HUBS[targetHubId] || findNearestHub(v.lat || 12.91, v.lon || 77.63);
  console.log(`[VoltGrid Simulator] [${v.asset_id}] Executing REROUTE_TO_CHARGER towards ${hub.name} (${hub.hub_id})`);

  v.mode = "REROUTING";
  v.target_hub_id = hub.hub_id;
  v.hub = hub;
  v.resume_dest = v.waypoints[v.waypoints.length - 1] || [v.lat, v.lon];

  // Generate turn-by-turn road detour to the charging hub
  const startPt = [v.lat, v.lon];
  const detourWps = generateDetourWaypoints(startPt, [hub.lat, hub.lon], 6);
  v.waypoints = detourWps;
  v.wp_idx = 0;
  v.seg_progress_km = 0.0;
}

function stepVehicle(v) {
  // -------------------------------------------------------------
  // STATE 1: CHARGING AT DC FAST CHARGER
  // -------------------------------------------------------------
  if (v.mode === "CHARGING") {
    v.speed = 0.0;
    v.charging_ticks++;
    // Rapid charge pacing: +3.5% SoC per second up to 80%
    v.soc = Math.min(80.0, v.soc + 3.5);
    // Active chiller reduces temperature
    v.temp_avg = Math.max(30.0, Math.round((v.temp_avg - 2.5) * 10) / 10);

    if (v.soc >= 80.0 || v.charging_ticks >= 20) {
      console.log(`[VoltGrid Simulator] [${v.asset_id}] Fast Charging complete at ${v.target_hub_id} (SoC: ${v.soc.toFixed(1)}%). Resuming delivery mission.`);
      v.mode = "RESUMED";
      v.speed = v.base_speed;
      const hubPt = [v.lat, v.lon];
      const destPt = v.resume_dest || [12.8399, 77.6770];
      v.waypoints = generateDetourWaypoints(hubPt, destPt, 8);
      v.wp_idx = 0;
      v.seg_progress_km = 0.0;
      v.target_hub_id = null;
    }
    return;
  }

  const wps = v.waypoints;
  if (!wps || wps.length < 2) {
    v.lat = 12.9716;
    v.lon = 77.5946;
    v.heading = 0.0;
    v.rem_km = 10.0;
    return;
  }

  // 16x demo speed pacing
  const speedMultiplier = parseFloat(process.env.DEMO_SPEED_MULTIPLIER || "16.0");
  const stepDistKm = (v.speed / 3600.0) * speedMultiplier;

  let p1 = wps[v.wp_idx];
  let p2 = wps[v.wp_idx + 1];
  let segLen = haversineKm(p1[0], p1[1], p2[0], p2[1]);

  v.seg_progress_km += stepDistKm;

  while (v.seg_progress_km >= segLen && v.wp_idx < wps.length - 2) {
    v.seg_progress_km -= segLen;
    v.wp_idx++;
    p1 = wps[v.wp_idx];
    p2 = wps[v.wp_idx + 1];
    segLen = haversineKm(p1[0], p1[1], p2[0], p2[1]);
  }

  // -------------------------------------------------------------
  // STATE 2: ARRIVED AT CHARGING HUB AFTER REROUTE
  // -------------------------------------------------------------
  if (v.mode === "REROUTING" && v.wp_idx >= wps.length - 2 && v.seg_progress_km >= segLen) {
    v.mode = "CHARGING";
    v.speed = 0.0;
    v.charging_ticks = 0;
    v.lat = v.hub.lat;
    v.lon = v.hub.lon;
    console.log(`[VoltGrid Simulator] [${v.asset_id}] Arrived & docked at ${v.target_hub_id}. Initiating 120kW DC fast charge...`);
    return;
  }

  // Loop delivery corridor if reached end during normal driving
  if (v.mode !== "REROUTING" && v.wp_idx >= wps.length - 2 && v.seg_progress_km >= segLen) {
    v.waypoints.reverse();
    v.wp_idx = 0;
    v.seg_progress_km = 0.0;
    p1 = v.waypoints[0];
    p2 = v.waypoints[1];
    segLen = haversineKm(p1[0], p1[1], p2[0], p2[1]);
  }

  const frac = segLen > 0 ? Math.min(1.0, Math.max(0.0, v.seg_progress_km / segLen)) : 0.0;
  v.lat = Math.round((p1[0] + (p2[0] - p1[0]) * frac) * 100000) / 100000;
  v.lon = Math.round((p1[1] + (p2[1] - p1[1]) * frac) * 100000) / 100000;
  v.heading = computeBearingDeg(p1[0], p1[1], p2[0], p2[1]);

  // Compute remaining distance
  let remKm = Math.max(0, segLen - v.seg_progress_km);
  for (let i = v.wp_idx + 1; i < wps.length - 1; i++) {
    remKm += haversineKm(wps[i][0], wps[i][1], wps[i + 1][0], wps[i + 1][1]);
  }
  v.rem_km = Math.round(remKm * 10) / 10;

  // Battery discharge & thermal evolution
  const drainPerSec = 0.01 * speedMultiplier;
  if (v.soc > 5.0) {
    v.soc = Math.max(5.0, v.soc - drainPerSec);
  }

  // Autonomous safeguard: if SoC <= 15% and still in DRIVING mode, automatically reroute
  if (v.soc <= 15.0 && v.mode === "DRIVING") {
    const hub = findNearestHub(v.lat, v.lon);
    rerouteVehicle(v.asset_id, hub.hub_id);
  }
}

function generateTelemetryFrame(v) {
  stepVehicle(v);

  const roundedSoc = Math.round(v.soc * 10) / 10;
  const destPoint = v.waypoints[v.waypoints.length - 1] || [v.lat, v.lon];
  const isCharging = v.mode === "CHARGING";
  const voltage = isCharging ? 385.0 : 320.0 + (roundedSoc / 100.0) * 25.0;
  const current = isCharging ? -58.0 : (v.speed / 40.0) * 22.0;

  return {
    schema_version: "1.0",
    event_type: "ev_battery_telemetry",
    timestamp_utc: new Date().toISOString(),
    asset_id: v.asset_id,
    vehicle_model: v.model,
    battery_capacity_kwh: v.capacity_kwh,
    speed_kmh: v.speed,
    fleet_state: isCharging ? "CHARGING" : (v.mode === "REROUTING" ? "REROUTING" : "ON_ROUTE"),
    location: {
      latitude: v.lat,
      longitude: v.lon,
      speed_kmh: v.speed,
      heading_deg: v.heading || 0.0,
      dest_lat: destPoint[0],
      dest_lon: destPoint[1],
      remaining_route_km: v.rem_km,
      accuracy_m: 3.5,
    },
    battery: {
      state_of_charge_pct: roundedSoc,
      state_of_health_pct: v.soh,
      battery_voltage: Math.round(voltage * 10) / 10,
      battery_current_amp: Math.round(current * 10) / 10,
      battery_temp_avg_c: v.temp_avg,
      battery_temp_max_c: Math.round((v.temp_avg + (isCharging ? 0.8 : 1.8)) * 10) / 10,
      coolant_inlet_c: isCharging ? 22.0 : 25.0,
      coolant_outlet_c: Math.round((27.5 + (v.temp_avg > 40 ? 4.5 : 1.5)) * 10) / 10,
    },
    cooling: {
      battery_coolant_inlet_temp_c: isCharging ? 22.0 : 25.0,
      battery_coolant_outlet_temp_c: Math.round((27.5 + (v.temp_avg > 40 ? 4.5 : 1.5)) * 10) / 10,
    },
    charging: {
      is_charging: isCharging,
      is_rerouting: v.mode === "REROUTING",
      charging_station_id: isCharging ? v.target_hub_id : null,
      target_hub_id: v.target_hub_id || null,
    },
  };
}

let tickCount = 0;

async function start() {
  console.log(`[VoltGrid Simulator] Connecting to Kafka brokers: ${brokers.join(", ")}`);
  await producer.connect();
  console.log(`[VoltGrid Simulator] Producer connected. Streaming to ${OUTPUT_TOPIC} at 1 Hz...`);

  // Subscribe to command topic to receive operator & autopilot dispatch instructions
  try {
    const consumer = kafka.consumer({
      groupId: `loner_sim_commands_${Math.floor(Math.random() * 100000)}`,
      retry: { retries: 5 },
    });
    await consumer.connect();
    await consumer.subscribe({ topic: COMMANDS_TOPIC, fromBeginning: false });
    consumer.run({
      eachMessage: async ({ message }) => {
        try {
          const cmd = JSON.parse(message.value.toString());
          if (cmd.command_type === "REROUTE_TO_CHARGER" && cmd.asset_id) {
            rerouteVehicle(cmd.asset_id, cmd.target_hub_id);
          }
        } catch (err) {
          console.error("[VoltGrid Simulator] Error handling command:", err);
        }
      },
    }).catch((err) => {
      console.warn("[VoltGrid Simulator] Commands consumer warning:", err.message);
    });
    console.log(`[VoltGrid Simulator] Commands listener active on ${COMMANDS_TOPIC}`);
  } catch (err) {
    console.warn("[VoltGrid Simulator] Kafka consumer setup fallback active:", err.message);
  }

  setInterval(async () => {
    tickCount++;
    const messages = vehicles.map((v) => {
      const frame = generateTelemetryFrame(v);
      return {
        key: v.asset_id,
        value: JSON.stringify(frame),
      };
    });

    try {
      await producer.send({ topic: OUTPUT_TOPIC, messages });
      if (tickCount === 1 || tickCount % 10 === 0) {
        const sample = vehicles.find((x) => x.asset_id === "EV_044") || vehicles[0];
        console.log(
          `[VoltGrid Simulator] Published tick #${tickCount}: ${sample.asset_id} [${sample.mode}] at [${sample.lat}, ${sample.lon}], heading ${sample.heading}°, rem ${sample.rem_km}km, SoC ${(Math.round(sample.soc * 10) / 10).toFixed(1)}%`
        );
      }
    } catch (err) {
      console.error("[VoltGrid Simulator] Publish error:", err);
    }
  }, 1000);
}

process.once("SIGINT", async () => {
  await producer.disconnect();
  process.exit(0);
});
process.once("SIGTERM", async () => {
  await producer.disconnect();
  process.exit(0);
});

start().catch((err) => {
  console.error("[VoltGrid Simulator] Failed to start:", err);
  process.exit(1);
});
