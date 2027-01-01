import "dotenv/config";

export interface Config {
  publicUrl: string;
  host: string;
  port: number;
  databasePath: string;
  ownerKey: string;
  /** Driver sign-in. Without it, only the key works. */
  discord: { clientId: string; clientSecret: string } | null;
}

/** Reads the environment, and refuses to start half configured. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  let publicUrl = (env.PUBLIC_URL?.trim() || "http://localhost:8080").replace(/\/+$/, "");
  // A bare "senlog.example.com" is clear enough.
  if (!publicUrl.includes("://")) publicUrl = `https://${publicUrl}`;
  const url = new URL(publicUrl);
  if (url.protocol !== "https:" && url.hostname !== "localhost") {
    throw new Error("PUBLIC_URL must be https anywhere but localhost, or sign-in cookies won't stick.");
  }
  const ownerKey = env.OWNER_KEY?.trim() ?? "";
  if (ownerKey.length < 20) throw new Error("OWNER_KEY must be 20 characters or more. It's how you sign in.");
  const clientId = env.DISCORD_CLIENT_ID?.trim(), clientSecret = env.DISCORD_CLIENT_SECRET?.trim();
  if (Boolean(clientId) !== Boolean(clientSecret)) throw new Error("Set both DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET, or neither.");
  return {
    discord: clientId && clientSecret ? { clientId, clientSecret } : null,
    publicUrl,
    host: env.HOST || "127.0.0.1",
    port: Number(env.PORT || 8080),
    databasePath: env.DATABASE_PATH || "./data/senlog.sqlite",
    ownerKey,
  };
}
