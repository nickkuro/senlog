import { openDatabase } from "../dist/db.js";
import { createApp } from "../dist/server.js";
/** Discord's side, for an account with these roles. 1 is Truck Driver, 2 is Tow Truck Driver. */
export const discordReply = (url, id, name, roles) => url.endsWith("/oauth2/token") ? { access_token: "t" } : url.endsWith("/@me/guilds") ? [{ id: "77" }] : url.includes("/channels/") ? { guild_id: "77", id: "99" }
  : url.endsWith("/roles") ? [{ id: "1", name: "Truck Driver" }, { id: "2", name: "Tow Truck Driver" }] : url.includes("/members/") ? { roles } : { id, username: name };
export const KEY = "test-owner-key-of-some-length";
/** The real app on a throwaway database, with a browser's worth of cookies. */
export function site(config = {}, db = openDatabase(":memory:")) {
  const app = createApp({ publicUrl: "http://localhost:8080", host: "", port: 0, databasePath: "", ownerKey: KEY, discord: null, botToken: null, ownerDiscordId: null, ...config }, db);
  const visitor = () => {
    const jar = new Map();
    const send = async (path, init = {}) => {
      const response = await app.request(`http://localhost:8080${path}`, { ...init, headers: { cookie: [...jar].map((pair) => pair.join("=")).join("; "), ...init.headers } });
      for (const line of response.headers.getSetCookie()) {
        const [name, ...value] = line.split(";")[0].split("=");
        if (/max-age=0/i.test(line)) jar.delete(name); else jar.set(name, value.join("="));
      }
      return response;
    };
    return {
      jar, get: (path) => send(path), text: async (path) => (await send(path)).text(),
      post: (path, form = {}, headers = {}) => send(path, { method: "POST", body: new URLSearchParams(form), headers: { origin: "http://localhost:8080", ...headers } }),
    };
  };
  const staff = async () => { const who = visitor(); await who.post("/owner", { key: KEY }); return who; };
  /** Signs in through Discord, with Discord's side faked. */
  const driver = async (id, name, roles = ["1"]) => {
    const who = visitor(), real = globalThis.fetch;
    const state = new URL((await who.get("/auth/discord")).headers.get("location")).searchParams.get("state");
    globalThis.fetch = async (url) => Response.json(discordReply(String(url), id, name, roles));
    try { await who.get(`/auth/callback?code=x&state=${state}`); } finally { globalThis.fetch = real; }
    return who;
  };
  return { db, app, visitor, staff, driver };
}
