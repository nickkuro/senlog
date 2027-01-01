import type { Config } from "./config.js";
import type { VehicleRequest } from "./db.js";

/** Discord sign-in. The token is used once to ask who somebody is, then dropped. */
export interface DiscordUser { id: string; name: string }
export const redirectUri = (config: Config): string => `${config.publicUrl}/auth/callback`;
export const authorizeUrl = (config: Config, state: string): string =>
  `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: config.discord!.clientId, redirect_uri: redirectUri(config), response_type: "code", scope: "identify", state })}`;

export async function whoIs(config: Config, code: string): Promise<DiscordUser> {
  const ask = async (path: string, init: RequestInit): Promise<any> => {
    const response = await fetch(`https://discord.com/api${path}`, { ...init, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Discord answered ${response.status} for ${path}: ${(await response.text()).slice(0, 300)}`);
    return response.json();
  };
  const { clientId, clientSecret } = config.discord!;
  const token = await ask("/oauth2/token", { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri(config), client_id: clientId, client_secret: clientSecret }) });
  const user = await ask("/users/@me", { headers: { Authorization: `Bearer ${token.access_token}` } });
  if (!/^\d{17,20}$/.test(String(user.id))) throw new Error("Discord sent no account id");
  return { id: String(user.id), name: String(user.username ?? user.id).slice(0, 60) };
}

// ---- The bot ------------------------------------------------------------
// It only ever posts, so plain web requests are enough. Nothing stays connected.

/** View Channel, Send Messages and Embed Links. */
export const inviteUrl = (config: Config): string => `https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: config.discord!.clientId, scope: "bot", permissions: "19456" })}`;

/** Takes a channel's ID, or the link you get from Copy Link. */
export const readChannel = (text: string): string | null => text.match(/^(?:https:\/\/(?:\w+\.)?discord(?:app)?\.com\/channels\/\d+\/)?(\d{17,20})\/?$/)?.[1] ?? null;

async function bot(config: Config, method: "POST" | "PATCH", path: string, body: object): Promise<{ id: string }> {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    method, headers: { Authorization: `Bot ${config.botToken}`, "Content-Type": "application/json", "User-Agent": `DiscordBot (${config.publicUrl}, 1.0)` },
    // Nothing typed into a request can ping anybody.
    body: JSON.stringify({ ...body, allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw Object.assign(new Error(`Discord answered ${response.status} for ${path}: ${(await response.text()).slice(0, 300)}`), { status: response.status });
  return response.json() as Promise<{ id: string }>;
}
/** What went wrong, in words that say what to do about it. */
export const whyNot = (error: unknown): string => ({ 401: "The bot token is wrong.", 403: "The bot can't post in that channel. Let it see the channel, send messages and embed links.", 404: "The bot can't find that channel. Is it in the server?" } as Record<number, string>)[(error as { status?: number }).status ?? 0] ?? "Discord didn't answer.";

export const KINDS: Record<VehicleRequest["kind"], string> = { maintenance: "Maintenance", insurance: "Insurance", both: "Maintenance and insurance" };
const safe = (text: string): string => text.replace(/[\\*_~`|[\]<>]/g, "\\$&");
const card = (config: Config, request: VehicleRequest) => ({ embeds: [{
  title: `${request.done ? "Done: " : ""}${KINDS[request.kind]} request`, url: `${config.publicUrl}/vehicles`, color: request.done ? 0x4caf6e : 0xffc81a, timestamp: request.created_at,
  fields: [
    { name: "Vehicle", value: safe(request.vehicle), inline: true },
    { name: "Plate", value: safe(request.plate) || "Not given", inline: true },
    { name: "Asked by", value: safe(request.member_name) + (request.discord_id ? ` (<@${request.discord_id}>)` : "") },
    ...(request.note ? [{ name: "Notes", value: safe(request.note).slice(0, 1024) }] : []),
  ],
}] });
export const hello = (config: Config, channel: string) => bot(config, "POST", `/channels/${channel}/messages`, { content: "Vehicle requests will show up here." });
export const postRequest = async (config: Config, channel: string, request: VehicleRequest): Promise<string> => (await bot(config, "POST", `/channels/${channel}/messages`, card(config, request))).id;
export const updateRequest = (config: Config, request: VehicleRequest) => bot(config, "PATCH", `/channels/${request.channel_id}/messages/${request.message_id}`, card(config, request));
