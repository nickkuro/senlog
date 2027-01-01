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

async function bot<T = { id: string }>(config: Config, method: "GET" | "POST" | "PATCH", path: string, body?: object): Promise<T> {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    method, headers: { Authorization: `Bot ${config.botToken}`, "Content-Type": "application/json", "User-Agent": `DiscordBot (${config.publicUrl}, 1.0)` },
    // Nothing typed into a request can ping anybody.
    body: body && JSON.stringify({ ...body, allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw Object.assign(new Error(`Discord answered ${response.status} for ${path}: ${(await response.text()).slice(0, 300)}`), { status: response.status });
  return response.json() as Promise<T>;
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

// ---- Roles --------------------------------------------------------------
export interface Standing { signIn: boolean; tow: boolean }
export interface RoleNames { signIn: string; tow: string; channel: string }

/**
 * Looks up who has which role. Answers are kept for five minutes, so taking a
 * role off somebody shuts them out soon after. If Discord's down, whoever was
 * already checked keeps their last answer, and nobody new gets in.
 */
export function roleCheck(config: Config, names: () => RoleNames) {
  const KEEP = 5 * 60_000;
  const seen = new Map<string, { at: number; standing: Standing }>();
  let server: { at: number; channel: string; id: string; roles: { id: string; name: string }[] } | null = null;

  const findServer = async () => {
    const { channel } = names();
    if (server && server.channel === channel && server.at > Date.now() - KEEP) return server;
    let id = channel ? (await bot<{ guild_id?: string }>(config, "GET", `/channels/${channel}`)).guild_id : undefined;
    if (!id) {
      const servers = await bot<{ id: string }[]>(config, "GET", "/users/@me/guilds");
      if (servers.length !== 1) throw new Error(servers.length ? "The bot is in more than one server. Set the channel for vehicle requests, so it knows which one counts." : "The bot isn't in your server yet.");
      id = servers[0]!.id;
    }
    return (server = { at: Date.now(), channel, id, roles: await bot<{ id: string; name: string }[]>(config, "GET", `/guilds/${id}/roles`) });
  };
  const same = (text: string) => text.trim().toLowerCase();
  const idsFor = (list: string, roles: { id: string; name: string }[]) => {
    const wanted = list.split(",").map(same).filter(Boolean);
    return roles.filter((role) => wanted.includes(same(role.name))).map((role) => role.id);
  };

  return {
    async standing(userId: string): Promise<Standing> {
      const known = seen.get(userId);
      if (known && known.at > Date.now() - KEEP) return known.standing;
      if (!config.botToken) throw new Error("No bot token, so roles can't be checked.");
      try {
        const { id, roles } = await findServer();
        const has = await bot<{ roles: string[] }>(config, "GET", `/guilds/${id}/members/${userId}`).then((member) => member.roles, (error) => {
          if (error.status === 404) return [] as string[]; // Not in the server.
          throw error;
        });
        const any = (list: string) => idsFor(list, roles).some((role) => has.includes(role));
        const standing = { signIn: any(names().signIn), tow: any(names().tow) };
        if (seen.size > 2000) seen.clear();
        seen.set(userId, { at: Date.now(), standing });
        return standing;
      } catch (error) {
        console.error("[roles]", error);
        if (known) return known.standing;
        throw error;
      }
    },
    /** What's stopping it from working, for Settings. */
    async problem(): Promise<string | null> {
      if (!config.botToken) return "Nobody else can sign in until the bot is set up, since it's what checks roles.";
      try {
        const { roles } = await findServer();
        const missing = [names().signIn, names().tow].flatMap((list) => list.split(",")).map((name) => name.trim()).filter((name) => name && !idsFor(name, roles).length);
        return missing.length ? `There's no role called ${missing.join(" or ")} in the server.` : null;
      } catch (error) {
        console.error("[roles]", error);
        return (error as { status?: number }).status ? "The bot can't see your server. Check its token, and that it's been added." : (error as Error).message;
      }
    },
    forget() { seen.clear(); server = null; },
  };
}
