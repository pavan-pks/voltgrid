/**
 * VoltGrid — Live Operator Console Sink (Condense Output Component)
 * 
 * Consumes alerts from loner_ev_alerts and autonomous commands from loner_ev_commands,
 * providing the final live terminal and verification sink on the Condense canvas.
 */

const { Kafka, logLevel } = require("kafkajs");

const rawBrokers = process.env.KAFKA_BROKERS || process.env.KAFKA_BOOTSTRAP || "20.219.168.118:9093";
const brokers = rawBrokers.split(",").map((b) => b.trim()).filter(Boolean);
const username = process.env.KAFKA_USERNAME || "loner";
const password = process.env.KAFKA_PASSWORD || "";
const GROUP_ID = process.env.GROUP_ID || "loner_console_sink_v1";

const TOPIC_ALERTS = process.env.TOPIC_ALERTS || "loner_ev_alerts";
const TOPIC_COMMANDS = process.env.TOPIC_COMMANDS || "loner_ev_commands";

const kafka = new Kafka({
  clientId: "voltgrid-console-sink",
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

let alertCount = 0;
let commandCount = 0;

async function start() {
  console.log(`[VoltGrid Console Sink] Connecting to brokers: ${brokers.join(", ")}`);
  await consumer.connect();
  console.log("[VoltGrid Console Sink] Connected successfully");

  await consumer.subscribe({ topic: TOPIC_ALERTS, fromBeginning: false });
  await consumer.subscribe({ topic: TOPIC_COMMANDS, fromBeginning: false });
  console.log(`[VoltGrid Console Sink] Subscribed to [${TOPIC_ALERTS}, ${TOPIC_COMMANDS}]`);

  await consumer.run({
    eachMessage: async ({ topic, partition, message }) => {
      const raw = message.value ? message.value.toString() : "";
      try {
        const data = JSON.parse(raw);
        if (topic === TOPIC_ALERTS) {
          alertCount++;
          console.log(`[CONSOLE SINK: ALERT] #${alertCount} [${data.severity}] ${data.asset_id}: ${data.summary}`);
        } else if (topic === TOPIC_COMMANDS) {
          commandCount++;
          console.log(`[CONSOLE SINK: COMMAND] #${commandCount} ${data.asset_id} -> ${data.command} to ${data.target_hub_name || data.target_hub_id}`);
        }
      } catch (err) {
        // non-json
      }
    },
  });
}

process.once("SIGINT", async () => {
  await consumer.disconnect();
  process.exit(0);
});
process.once("SIGTERM", async () => {
  await consumer.disconnect();
  process.exit(0);
});

start().catch((err) => {
  console.error("[VoltGrid Console Sink] Startup error:", err);
  process.exit(1);
});
