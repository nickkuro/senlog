import type { Config } from "./config.js";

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
