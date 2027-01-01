import { serve } from "@hono/node-server";
import { loadConfig } from "./config.js";
import { openDatabase } from "./db.js";
import { createApp } from "./server.js";

const config = loadConfig();
const db = openDatabase(config.databasePath);
const server = serve({ fetch: createApp(config, db).fetch, hostname: config.host, port: config.port }, () => {
  console.log(`[web] listening on ${config.host}:${config.port} for ${config.publicUrl}`);
  if (!config.gtaw) console.log("[web] GTA World sign-in is off. Set GTAW_CLIENT_ID and GTAW_CLIENT_SECRET to turn it on.");
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => { db.close(); process.exit(0); }));
}
