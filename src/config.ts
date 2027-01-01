import "dotenv/config";

export interface Config {
  publicUrl: string;
  host: string;
  port: number;
  databasePath: string;
  ownerKey: string | null;
  gtaw: { clientId: string; clientSecret: string } | null;
}

/** Reads the environment, and refuses to start half configured. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const publicUrl = (env.PUBLIC_URL || "http://localhost:8080").replace(/\/+$/, "");
  const url = new URL(publicUrl);
  if (url.protocol !== "https:" && url.hostname !== "localhost") {
    throw new Error("PUBLIC_URL must be https anywhere but localhost, or sign-in cookies won't stick.");
  }
  const ownerKey = env.OWNER_KEY?.trim() || null;
  if (ownerKey && ownerKey.length < 20) throw new Error("OWNER_KEY must be 20 characters or more.");

  const clientId = env.GTAW_CLIENT_ID?.trim();
  const clientSecret = env.GTAW_CLIENT_SECRET?.trim();
  if (Boolean(clientId) !== Boolean(clientSecret)) {
    throw new Error("Set both GTAW_CLIENT_ID and GTAW_CLIENT_SECRET, or neither.");
  }
  return {
    publicUrl,
    host: env.HOST || "127.0.0.1",
    port: Number(env.PORT || 8080),
    databasePath: env.DATABASE_PATH || "./data/senlog.sqlite",
    ownerKey,
    gtaw: clientId && clientSecret ? { clientId, clientSecret } : null,
  };
}
