import { openDatabase } from "../dist/db.js";
import { createApp } from "../dist/server.js";
export const KEY = "test-owner-key-of-some-length";
/** The real app on a throwaway database, with a browser's worth of cookies. */
export function site(config = {}) {
  const db = openDatabase(":memory:");
  const app = createApp({ publicUrl: "http://localhost:8080", host: "", port: 0, databasePath: "", ownerKey: KEY, gtaw: null, ...config }, db);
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
  const owner = async () => { const who = visitor(); await who.post("/owner", { key: KEY }); return who; };
  return { db, app, visitor, owner };
}
