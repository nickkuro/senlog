import type { Config } from "./config.js";
import type { GameMember, GameVehicle } from "./roster.js";

/**
 * GTA World sign-in and faction data. Tokens are used once and dropped, never
 * stored, so there's nothing here worth stealing. The cost is that a sync
 * happens when a leader signs in or presses the button, not on a timer.
 */
const BASE = "https://ucp.gta.world";
const TIMEOUT_MS = 15_000;

export interface GtawIdentity { id: number; username: string; characters: { id: number; name: string }[] }

export const redirectUri = (config: Config): string => `${config.publicUrl}/auth/callback`;

export function authorizeUrl(config: Config, state: string): string {
  const query = new URLSearchParams({ client_id: config.gtaw!.clientId, redirect_uri: redirectUri(config), response_type: "code", scope: "", state });
  return `${BASE}/oauth/authorize?${query}`;
}

async function get(token: string, path: string): Promise<any> {
  const response = await fetch(BASE + path, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`GTA World answered ${response.status} for ${path}`);
  return response.json();
}

export async function exchangeCode(config: Config, code: string): Promise<string> {
  const response = await fetch(`${BASE}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "authorization_code", client_id: config.gtaw!.clientId, client_secret: config.gtaw!.clientSecret, redirect_uri: redirectUri(config), code }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`GTA World refused the sign-in (${response.status}): ${(await response.text()).slice(0, 300)}`);
  const token = ((await response.json()) as { access_token?: string }).access_token;
  if (!token) throw new Error("GTA World sent no access token");
  return token;
}

export async function identify(token: string): Promise<GtawIdentity> {
  const user = (await get(token, "/api/user"))?.user;
  const id = Number(user?.id);
  if (!Number.isInteger(id) || id <= 0) throw new Error("GTA World sent no account id");
  if ([false, 0, "0", "false"].includes(user.confirmed)) throw new Error("That GTA World account isn't confirmed");
  const characters = (Array.isArray(user.character) ? user.character : [])
    .map((entry: any) => ({ id: Number(entry?.id), name: `${entry?.firstname ?? ""} ${entry?.lastname ?? ""}`.trim() }))
    .filter((entry: { id: number }) => Number.isInteger(entry.id) && entry.id > 0);
  return { id, username: String(user.username ?? "unknown"), characters };
}

const number = (value: unknown): number | null => {
  const parsed = value === null || value === undefined || value === "" ? NaN : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/** Senora's own faction number, from the factions this account is in. */
export async function findFaction(token: string): Promise<string | null> {
  const factions = await get(token, "/api/factions");
  const list = Object.values((factions?.data ?? factions ?? {}) as Record<string, any>);
  const senora = list.find((entry) => /senora/i.test(String(entry?.faction_name ?? "")));
  return senora?.faction ? String(senora.faction) : null;
}

export async function fetchFaction(token: string, factionId: string): Promise<{ members: GameMember[]; vehicles: GameVehicle[] | null }> {
  const id = encodeURIComponent(factionId);
  // Activity and vehicles need permissions the account may not have. The
  // roster is still worth having without them.
  const optional = (path: string) => get(token, path).catch((error) => (console.warn(`[sync] skipped ${path}:`, error.message), null));
  const [roster, abas, fleet] = await Promise.all([get(token, `/api/faction/${id}`), optional(`/api/faction/${id}/abas`), optional(`/api/faction/${id}/vehicles`)]);

  const abasList = abas?.data?.members ?? abas?.data;
  const activity = new Map<number, number | null>();
  for (const entry of Array.isArray(abasList) ? abasList : Object.values(abasList ?? {}) as any[]) activity.set(Number(entry?.character_id), number(entry?.abas));

  const rows = roster?.data?.members;
  const members = (Array.isArray(rows) ? rows : []).flatMap((entry: any): GameMember[] => {
    const character = number(entry?.character_id);
    if (!character || !entry.character_name) return [];
    return [{
      character_id: character, character_name: String(entry.character_name).replaceAll("_", " "),
      rank: number(entry.rank) ?? 0, rank_name: String(entry.rank_name ?? ""), user_id: number(entry.user_id),
      abas: activity.get(character) ?? number(entry.abas),
    }];
  });
  const cars = fleet?.data?.vehicles;
  const vehicles = Array.isArray(cars)
    ? cars.filter((entry: any) => number(entry?.id)).map((entry: any): GameVehicle => ({
        id: Number(entry.id), plate: entry.plate ? String(entry.plate) : "", model: entry.model ? String(entry.model) : "", model_name: entry.model_name ? String(entry.model_name) : "",
        distance_driven: number(entry.distance_driven), last_maintenance_distance: number(entry.last_maintenance_distance),
        owner_name: entry.owner_name ? String(entry.owner_name) : "", business_name: entry.business_name ? String(entry.business_name) : "",
      }))
    : null;
  return { members, vehicles };
}
