import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { FC } from "hono/jsx";
import { LOGO } from "./art.js";
import { SESSION_DAYS, dropCode, endSession, newCode, readViewer, sameSecret, startSession, whoseCode, type DriverLogin, type Viewer } from "./auth.js";
import type { Config } from "./config.js";
import { SETTING_DEFAULTS, getSetting, setSetting, type DB, type Driver, type Job, type SettingKey, type VehicleRequest } from "./db.js";
import * as discord from "./discord.js";
import { DEFAULT_TEMPLATES, fill, type Template } from "./forum.js";
import { lssdBill, money, type TowRates } from "./jobs.js";
import * as views from "./views.js";
import type { Flash, Shell } from "./views.js";

const ASSETS = fileURLToPath(new URL("../assets/", import.meta.url));
const TYPES: Record<string, string> = { ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const CSP = "default-src 'none'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

type Env = { Variables: { viewer: Viewer | null } };
type Ctx = Context<Env>;
type Body = Record<string, string>;

const isoDay = (shift = 0): string => new Date(Date.now() + shift * 86_400_000).toISOString().slice(0, 10);
const validDay = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.slice(0, 10) === value;
const whole = (value: string): number | null => {
  const text = value.replace(/[$,\s]/g, "");
  return /^\d{1,9}$/.test(text) ? Number(text) : null;
};
const cut = (value: string | undefined, length: number): string => (value ?? "").slice(0, length);

export function createApp(config: Config, db: DB): Hono<Env> {
  const app = new Hono<Env>();
  const key = config.ownerKey, origin = new URL(config.publicUrl).origin;
  const secure = config.publicUrl.startsWith("https:");
  const COOKIE = secure ? "__Host-senlog" : "senlog";
  const cookie = { path: "/", httpOnly: true, sameSite: "Lax", secure } as const;

  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const name of ["site.css", "site.js", "grain.svg", "zilla-slab-latin-700-normal.woff2", "public-sans-latin-wght-normal.woff2"]) files.set(name, new Uint8Array(readFileSync(join(ASSETS, name))));
  const version = createHash("sha256").update(files.get("site.css")!).update(files.get("site.js")!).digest("hex").slice(0, 10);

  const roles = discord.roleCheck(config, () => ({ signIn: set("role_signin"), tow: set("role_tow"), channel: set("channel_id") }));

  // ---- Helpers ----------------------------------------------------------
  const all = <T,>(sql: string, ...args: unknown[]): T[] => db.prepare(sql).all(...args) as T[];
  const one = <T,>(sql: string, ...args: unknown[]): T | undefined => db.prepare(sql).get(...args) as T | undefined;
  const run = (sql: string, ...args: unknown[]) => db.prepare(sql).run(...args);
  const set = (name: SettingKey) => getSetting(db, name);
  const rates = (): TowRates => ({ base: Number(set("tow_base")), city: Number(set("tow_city")), recovery: Number(set("tow_recovery")), cap: Number(set("tow_cap")) });
  const body = async (c: Ctx): Promise<Body> => Object.fromEntries(Object.entries(await c.req.parseBody()).map(([name, value]) => [name, typeof value === "string" ? value.trim() : ""]));
  const back = (c: Ctx, path: string, text: string, tone: Flash["tone"] = "ok") => {
    setCookie(c, "senlog_flash", JSON.stringify({ tone, text }), { ...cookie, maxAge: 60 });
    return c.redirect(path, 303);
  };
  const shell = (c: Ctx): Shell => {
    const raw = getCookie(c, "senlog_flash");
    let flash: Flash | null = null;
    if (raw) {
      deleteCookie(c, "senlog_flash", { path: "/", secure });
      try { const parsed = JSON.parse(raw); if (typeof parsed.text === "string") flash = { tone: parsed.tone === "bad" ? "bad" : "ok", text: parsed.text }; } catch { /* a mangled cookie is no message */ }
    }
    return { path: c.req.path, viewer: c.get("viewer") ?? null, flash, version };
  };
  const page = async <P extends { shell: Shell }>(c: Ctx, View: FC<P>, props: Omit<P, "shell">, status: 200 | 400 | 403 | 404 | 429 | 500 = 200) =>
    c.html(`<!DOCTYPE html>${await View({ shell: shell(c), ...props } as any)}`, status);
  const message = (c: Ctx, status: 403 | 404 | 500, title: string, text: string) => page(c, views.Message, { title, text }, status);

  /** Caps how often one address can guess the key, held in memory. */
  const tries = new Map<string, number[]>();
  const tooMany = (c: Ctx): boolean => {
    // The last address is the one the server in front of this one added itself.
    const address = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() || "direct", now = Date.now();
    const recent = [...(tries.get(address) ?? []).filter((at) => at > now - 15 * 60_000), now];
    if (tries.size > 5000) tries.clear();
    tries.set(address, recent);
    return recent.length > 8;
  };

  // ---- Every request ----------------------------------------------------
  app.use(async (c, next) => {
    await next();
    c.header("Content-Security-Policy", CSP);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "same-origin");
    if (secure) c.header("Strict-Transport-Security", "max-age=31536000");
    if (!c.req.path.startsWith("/assets/")) c.header("Cache-Control", "no-store");
  });
  app.get("/healthz", (c) => c.text("ok"));
  app.get("/assets/logo.svg", (c) => c.body(LOGO, 200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" }));
  app.get("/assets/:name", (c) => {
    const file = files.get(c.req.param("name"));
    return file ? c.body(file, 200, { "Content-Type": TYPES[extname(c.req.param("name"))]!, "Cache-Control": "public, max-age=31536000, immutable" }) : c.notFound();
  });
  app.notFound((c) => message(c as Ctx, 404, "Wrong turn", "There's nothing at this address."));
  app.onError((error, c) => {
    console.error("[web]", error);
    return message(c as Ctx, 500, "Something broke down", "Try again in a minute.");
  });
  app.use(bodyLimit({ maxSize: 200_000 }));
  app.use(async (c, next) => {
    const viewer = readViewer(db, getCookie(c, COOKIE), key, config.ownerDiscordId);
    if (viewer?.manager) viewer.memberId = one<{ id: number }>("SELECT id FROM members WHERE id = ? AND left_at IS NULL", Number(set("owner_member")))?.id ?? null;
    c.set("viewer", viewer);
    // A form on somebody else's site can't act for whoever's signed in here.
    if (c.req.method === "POST" && c.req.header("origin") !== origin) return message(c, 403, "That didn't come from here", "Go back, reload the page and try again.");
    return next();
  });

  // ---- Signing in -------------------------------------------------------
  /** Why this Discord account can't come in, or null if it can. The owner always can. */
  const turnedAway = async (discordId: string): Promise<string | null> => {
    if (discordId === config.ownerDiscordId) return null;
    try {
      return (await roles.standing(discordId)).signIn ? null : `You need the ${set("role_signin").split(",").map((name) => name.trim()).filter(Boolean).join(" or ")} role in our Discord to sign in.`;
    } catch { return "We couldn't check your Discord roles. Try again in a bit, or let a manager know."; }
  };
  const signIn = (c: Ctx, problem: string | null, status: 200 | 400 | 403 | 429 = 200) => page(c, views.SignIn, { problem, discord: Boolean(config.discord) }, status);
  const open = (c: Ctx, driver: DriverLogin | null) => {
    const old = getCookie(c, COOKIE);
    if (old) endSession(db, old, key);
    setCookie(c, COOKIE, startSession(db, key, driver), { ...cookie, maxAge: SESSION_DAYS * 86_400 });
    return c.redirect("/", 303);
  };
  app.get("/owner", (c) => c.redirect("/", 303));
  app.post("/owner", async (c) => {
    if (tooMany(c)) return signIn(c, "Too many tries. Wait 15 minutes.", 429);
    const typed = (await body(c)).key ?? "";
    if (sameSecret(typed, key)) return open(c, null);
    const memberId = whoseCode(db, typed);
    return memberId ? open(c, { memberId }) : signIn(c, "That code doesn't work. Ask a manager for a new one.", 403);
  });
  app.get("/auth/discord", (c) => {
    if (!config.discord) return c.notFound();
    const state = randomBytes(24).toString("base64url");
    setCookie(c, "senlog_state", state, { ...cookie, maxAge: 600 });
    return c.redirect(discord.authorizeUrl(config, state), 303);
  });
  app.get("/auth/callback", async (c) => {
    if (!config.discord) return c.notFound();
    const state = getCookie(c, "senlog_state"), code = c.req.query("code");
    deleteCookie(c, "senlog_state", { path: "/", secure });
    // The state ties this to the browser that started it, so nobody can be signed in as somebody else.
    if (!state || !code || !sameSecret(c.req.query("state") ?? "", state)) return signIn(c, "That sign-in didn't finish. Try it again.", 400);
    let user: discord.DiscordUser;
    try { user = await discord.whoIs(config, code); } catch (error) {
      console.error("[discord]", error);
      return signIn(c, "Discord wouldn't confirm who you are. Try again in a bit.", 400);
    }
    const refused = await turnedAway(user.id);
    if (refused) return signIn(c, refused, 403);
    run("INSERT INTO discord_accounts (id, name, seen_at) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, seen_at = excluded.seen_at", user.id, user.name, new Date().toISOString());
    return open(c, { discordId: user.id });
  });
  // Nothing past here is for strangers.
  app.use(async (c, next) => {
    const discordId = c.get("viewer")?.discordId, refused = discordId ? await turnedAway(discordId) : null;
    if (refused) {
      c.set("viewer", null);
      return signIn(c, refused, 403);
    }
    if (c.get("viewer")) return next();
    return c.req.path === "/" ? signIn(c, null) : c.redirect("/", 303);
  });
  app.post("/signout", (c) => {
    endSession(db, getCookie(c, COOKIE)!, key);
    deleteCookie(c, COOKIE, { path: "/", secure });
    return c.redirect("/", 303);
  });

  // ---- Shared by drivers and managers -----------------------------------
  const TOWS = `SELECT jobs.*, members.name member_name, (members.login_code <> ''${config.discord ? " OR members.discord_id <> ''" : ""}) can_open FROM jobs LEFT JOIN members ON members.id = jobs.member_id WHERE kind = 'lssd'`;
  const format = (slug: string): string => one<Template>("SELECT * FROM templates WHERE slug = ?", slug)!.body;
  const find = (c: Ctx) => one<Job>(`${TOWS} AND jobs.id = ?`, Number(c.req.param("id")));
  const drivers = (keep: number | null = null) => all<Driver>("SELECT * FROM members WHERE left_at IS NULL OR id = ? ORDER BY name COLLATE NOCASE", keep);

  const readTow = (form: Body, old?: Job): { job: Partial<Job>; problem: string | null } => {
    const city = form.city ? 1 : 0, recovery = form.recovery ? 1 : 0;
    const driver = drivers(old?.member_id).find((item) => String(item.id) === form.member);
    // The bill only moves when the extras do, so a rate change can't rewrite an old call.
    const same = old && old.city === city && old.recovery === recovery;
    const job: Partial<Job> = {
      day: form.day ?? "", member_id: driver?.id ?? null, place_from: cut(form.from, 120), place_to: cut(form.to, 120), detail: cut(form.detail, 200),
      amount: same ? old.amount : lssdBill(rates(), Boolean(city), Boolean(recovery)), city, recovery, target: cut(form.target, 80), deputy: cut(form.deputy, 80),
    };
    const problem = !driver ? "Pick who did the tow." : !validDay(job.day!) ? "Pick the date." : job.day! > isoDay(1) ? "That date hasn't happened yet." : !job.deputy ? "Put in the deputy who called it in. The Sheriff won't pay without one." : !job.place_from ? "Put in where you picked it up." : !job.detail ? "Put in the type of service." : null;
    return { job, problem };
  };
  const COLUMNS = ["day", "member_id", "place_from", "place_to", "detail", "amount", "city", "recovery", "target", "deputy"] as const;
  const saveTow = (id: number, job: Partial<Job>) => run(`UPDATE jobs SET ${COLUMNS.map((name) => `${name} = ?`).join(", ")} WHERE id = ?`, ...COLUMNS.map((name) => job[name]), id);
  const callPost = (job: Job) => fill(db, format("call"), rates(), { job, today: isoDay() });

  // ---- A driver's own reports -------------------------------------------
  /** Looked up on every request, so unlinking somebody shuts them out right away. */
  const own = (c: Ctx) => all<Driver>("SELECT * FROM members WHERE left_at IS NULL AND (id = ? OR (discord_id <> '' AND discord_id = ?)) ORDER BY name", c.get("viewer")!.memberId, c.get("viewer")!.discordId);
  const ownTow = (c: Ctx): Job | undefined => {
    const job = find(c);
    return job && own(c).some((driver) => driver.id === job.member_id) ? job : undefined;
  };
  const NOBODY: views.Used = { places: [], yards: [], services: [], deputies: [] };
  const fixForm = (c: Ctx, job: Partial<Job>, problem: string | null = null) => page(c, views.TowForm, {
    job, problem, rates: rates(), drivers: own(c).filter((driver) => driver.id === job.member_id), used: NOBODY, mine: true,
  }, problem ? 400 : 200);
  app.get("/mine", async (c) => {
    const characters = own(c), viewer = c.get("viewer")!;
    if (viewer.manager) return c.redirect("/", 303);
    if (!characters.length && viewer.discordId && (await roles.standing(viewer.discordId)).tow) return page(c, views.AddYourself, { values: {}, problem: null });
    if (!characters.length) return page(c, views.NotLinked, { name: one<{ name: string }>("SELECT name FROM discord_accounts WHERE id = ?", viewer.discordId)?.name ?? "somebody" });
    const reports = all<Job>(`${TOWS} AND member_id IN (${characters.map(() => "?").join(",")}) ORDER BY review = 'sent' DESC, day DESC, jobs.id DESC LIMIT 200`, ...characters.map((driver) => driver.id));
    return page(c, views.Mine, { names: characters.map((driver) => driver.name), reports: reports.map((job) => ({ job, post: callPost(job) })) });
  });
  app.post("/mine/join", async (c) => {
    const viewer = c.get("viewer")!, form = await body(c);
    if (viewer.manager || !viewer.discordId || own(c).length || !(await roles.standing(viewer.discordId)).tow) return c.redirect("/mine", 303);
    const name = cut(form.name?.replaceAll("_", " ").replace(/\s+/g, " "), 60);
    // Taking over a name that's already there would hand them somebody's tows, so a manager does that link.
    const problem = !/^\p{L}[\p{L}'-]* \p{L}[\p{L}' -]*$/u.test(name) ? "Put in your character's first and last name." : drivers().some((driver) => driver.name.toLowerCase() === name.toLowerCase()) ? `${name} is already on the list. Ask a manager to link you.` : !form.phone ? "Put in your character's phone number." : null;
    if (problem) return page(c, views.AddYourself, { values: form, problem }, 400);
    run("INSERT INTO members (name, phone, email, forum, discord_id, self_added, joined_at) VALUES (?,?,?,?,?,1,?)", name, cut(form.phone, 20), cut(form.email, 80), cut(form.forum, 60), viewer.discordId, new Date().toISOString());
    return back(c, "/mine", "You're on the list.");
  });
  app.get("/mine/:id{[0-9]+}", (c) => {
    const job = ownTow(c);
    return !job ? c.notFound() : job.review === "sent" ? fixForm(c, job) : c.redirect("/mine", 303);
  });
  app.post("/mine/:id{[0-9]+}", async (c) => {
    const old = ownTow(c);
    if (!old) return c.notFound();
    if (old.review !== "sent") return back(c, "/mine", "That one isn't open for edits anymore.", "bad");
    // Whose tow it was isn't theirs to change.
    const { job, problem } = readTow({ ...(await body(c)), member: String(old.member_id) }, old);
    if (problem) return fixForm(c, { ...old, ...job }, problem);
    saveTow(old.id, job);
    run("UPDATE jobs SET review = 'fixed' WHERE id = ?", old.id);
    return back(c, "/mine", "Sent in. A manager will check it.");
  });

  // ---- Maintenance and insurance, for anybody linked ---------------------
  const REQUESTS = "SELECT r.*, m.name member_name, m.discord_id FROM vehicle_requests r JOIN members m ON m.id = r.member_id";
  const people = (c: Ctx) => (c.get("viewer")!.manager ? drivers() : own(c));
  const canPost = () => Boolean(config.botToken && set("channel_id"));
  const vehiclePage = (c: Ctx, values: Body = {}, problem: string | null = null, status: 200 | 400 | 429 = 200) => {
    const who = people(c), manager = c.get("viewer")!.manager;
    if (!manager && !who.length) return c.redirect("/mine", 303);
    const list = (done: number) => all<VehicleRequest>(`${REQUESTS} WHERE done = ? ${manager ? "" : `AND member_id IN (${who.map(() => "?").join(",")})`} ORDER BY r.id DESC LIMIT 100`, done, ...(manager ? [] : who.map((person) => person.id)));
    return page(c, views.Vehicles, {
      people: who, open: list(0), done: list(1), values, problem, canPost: canPost(),
      known: all<{ vehicle: string }>("SELECT vehicle FROM vehicle_requests GROUP BY vehicle ORDER BY max(id) DESC LIMIT 50").map((row) => row.vehicle),
    }, status);
  };
  /** Posts a saved request, and returns what went wrong if it didn't go through. */
  const announce = async (id: number): Promise<string | null> => {
    if (!canPost()) return "There's no channel set for it yet.";
    try {
      const channel = set("channel_id"), message = await discord.postRequest(config, channel, one<VehicleRequest>(`${REQUESTS} WHERE r.id = ?`, id)!);
      run("UPDATE vehicle_requests SET channel_id = ?, message_id = ? WHERE id = ?", channel, message, id);
      return null;
    } catch (error) {
      console.error("[bot]", error);
      return discord.whyNot(error);
    }
  };
  app.get("/vehicles", (c) => vehiclePage(c));
  app.post("/vehicles", async (c) => {
    const form = await body(c), person = people(c).find((item) => String(item.id) === form.member);
    if (!person) return vehiclePage(c, form, "Pick who's asking.", 400);
    if (!form.vehicle) return vehiclePage(c, form, "Put in which vehicle it is.", 400);
    if (!c.get("viewer")!.manager && one<{ n: number }>("SELECT count(*) n FROM vehicle_requests WHERE member_id = ? AND created_at > ?", person.id, new Date(Date.now() - 3_600_000).toISOString())!.n >= 10) return vehiclePage(c, form, "That's a lot of requests at once. Give it an hour.", 429);
    const id = Number(run("INSERT INTO vehicle_requests (kind, member_id, vehicle, plate, note, created_at) VALUES (?,?,?,?,?,?)", Object.hasOwn(discord.KINDS, form.kind ?? "") ? form.kind : "maintenance", person.id, cut(form.vehicle, 60), cut(form.plate, 12).toUpperCase(), cut(form.note, 500), new Date().toISOString()).lastInsertRowid);
    // Without a bot, the list on the site is all there is.
    const problem = canPost() ? await announce(id) : null;
    return back(c, "/vehicles", problem ? `Your request is saved, but it didn't post in Discord. ${c.get("viewer")!.manager ? problem : "Let a manager know."}` : "Request sent.", problem ? "bad" : "ok");
  });

  // Everything from here on is for managers.
  app.use(async (c, next) => (c.get("viewer")!.manager ? next() : c.req.method === "GET" && c.req.path === "/" ? c.redirect("/mine", 303) : message(c, 403, "Managers only", "Your own reports are under My reports.")));
  app.use("/settings/*", async (c, next) => (c.get("viewer")!.settings ? next() : message(c, 403, "Settings are locked", "Only the owner's Discord account can open these.")));
  app.post("/vehicles/:id{[0-9]+}/post", async (c) => {
    const request = one<VehicleRequest>(`${REQUESTS} WHERE r.id = ?`, Number(c.req.param("id")));
    if (!request) return c.notFound();
    const problem = request.message_id ? null : await announce(request.id);
    return back(c, "/vehicles", problem ?? "Posted in Discord.", problem ? "bad" : "ok");
  });
  app.post("/vehicles/:id{[0-9]+}/done", async (c) => {
    const id = Number(c.req.param("id"));
    if (!run("UPDATE vehicle_requests SET done = 1 - done WHERE id = ?", id).changes) return c.notFound();
    const request = one<VehicleRequest>(`${REQUESTS} WHERE r.id = ?`, id)!, text = request.done ? "Marked done." : "Reopened.";
    if (!request.message_id || !config.botToken) return back(c, "/vehicles", text);
    try { await discord.updateRequest(config, request); } catch (error) {
      console.error("[bot]", error);
      return back(c, "/vehicles", `${text} The post in Discord didn't change, though.`);
    }
    return back(c, "/vehicles", text);
  });
  app.get("/dashboard/*", (c) => c.redirect("/", 303));

  // ---- Tow reports ------------------------------------------------------
  app.get("/", (c) => {
    const total = one<{ n: number }>("SELECT count(*) n FROM jobs WHERE kind = 'lssd' AND posted = 1")!.n;
    return page(c, views.Tows, {
      topic: set("topic_url"), total, drivers: drivers().length,
      waiting: all<Job>(`${TOWS} AND posted = 0 AND review <> 'sent' ORDER BY day DESC, jobs.id DESC`).map((job) => ({ job, post: callPost(job) })),
      back: all<Job>(`${TOWS} AND posted = 0 AND review = 'sent' ORDER BY day DESC, jobs.id DESC`),
      posted: all<Job>(`${TOWS} AND posted = 1 ORDER BY day DESC, jobs.id DESC LIMIT ?`, c.req.query("all") ? -1 : 30),
      unpaid: one<{ n: number }>("SELECT coalesce(sum(amount), 0) n FROM jobs WHERE kind = 'lssd' AND paid = 0")!.n,
    });
  });
  /** What's been typed before, newest first, so it only needs typing once. */
  const used = (column: "place_from" | "place_to" | "detail" | "deputy") => all<{ value: string }>(`SELECT ${column} value FROM jobs WHERE kind = 'lssd' AND ${column} <> '' GROUP BY ${column} ORDER BY max(id) DESC LIMIT 30`).map((row) => row.value);
  const towForm = (c: Ctx, job: Partial<Job>, problem: string | null = null) => page(c, views.TowForm, {
    job, problem, rates: rates(), drivers: drivers(job.member_id), used: { places: used("place_from"), yards: used("place_to"), services: used("detail"), deputies: used("deputy") },
  }, problem ? 400 : 200);
  app.get("/tows/new", (c) => {
    const last = one<Job>(`${TOWS} ORDER BY jobs.id DESC LIMIT 1`);
    return towForm(c, { day: isoDay(), member_id: c.get("viewer")!.memberId ?? (drivers().some((driver) => driver.id === last?.member_id) ? last!.member_id : null), place_to: last?.place_to ?? "" });
  });
  app.post("/tows/new", async (c) => {
    const { job, problem } = readTow(await body(c));
    if (problem) return towForm(c, job, problem);
    const made = run(`INSERT INTO jobs (kind, client, created_at, ${COLUMNS.join(", ")}) VALUES ('lssd', 'LSSD', ?${",?".repeat(COLUMNS.length)})`, new Date().toISOString(), ...COLUMNS.map((name) => job[name])).lastInsertRowid;
    return back(c, `/#at-tow-${made}`, "Saved. Copy it into the tow log, then mark it posted.");
  });
  app.get("/tows/:id{[0-9]+}", (c) => {
    const job = find(c);
    return job ? towForm(c, job) : c.notFound();
  });
  app.post("/tows/:id{[0-9]+}", async (c) => {
    const old = find(c);
    if (!old) return c.notFound();
    const { job, problem } = readTow(await body(c), old);
    if (problem) return towForm(c, { ...old, ...job }, problem);
    saveTow(old.id, job);
    return back(c, "/", old.posted ? "Saved. The post on the forum won't change by itself." : "Saved.");
  });
  app.post("/tows/:id{[0-9]+}/posted", (c) => {
    const job = find(c);
    if (!job) return c.notFound();
    run("UPDATE jobs SET posted = ?, review = '', review_note = '' WHERE id = ?", job.posted ? 0 : 1, job.id);
    return back(c, "/", job.posted ? "Back on the list to post." : "Marked as posted.");
  });
  app.post("/tows/:id{[0-9]+}/back", async (c) => {
    const job = find(c), note = cut((await body(c)).note, 500);
    if (!job) return c.notFound();
    if (!job.can_open) return back(c, "/drivers", "Give that driver a sign-in code first, so they can open it.", "bad");
    if (!note) return back(c, "/", "Say what needs fixing first.", "bad");
    // A posted one goes back on the list, since the forum needs the new version.
    run("UPDATE jobs SET review = 'sent', review_note = ?, posted = 0 WHERE id = ?", note, job.id);
    return back(c, "/", `Sent back to ${job.member_name}.`);
  });
  app.post("/tows/:id{[0-9]+}/unsend", (c) => {
    const job = find(c);
    if (!job) return c.notFound();
    // If they got their fix in first, it stays marked as fixed.
    run("UPDATE jobs SET review = '', review_note = '' WHERE id = ? AND review = 'sent'", job.id);
    return back(c, "/", "It's back with you.");
  });
  app.post("/tows/:id{[0-9]+}/paid", (c) => {
    const job = find(c);
    if (!job) return c.notFound();
    run("UPDATE jobs SET paid = ? WHERE id = ?", job.paid ? 0 : 1, job.id);
    return back(c, "/", `${money(job.amount)} from ${views.day(job.day)} is ${job.paid ? "back to not paid" : "paid"}.`);
  });
  app.post("/tows/:id{[0-9]+}/delete", (c) => {
    const job = find(c);
    if (!job) return c.notFound();
    run("DELETE FROM jobs WHERE id = ?", job.id);
    return back(c, "/", "Deleted.");
  });

  // ---- Billing ----------------------------------------------------------
  const readPeriod = (from = "", to = "") => (validDay(from) && validDay(to) && from <= to ? { from, to } : null);
  app.get("/billing", (c) => {
    // Two weeks back by default, since the contract pays every two weeks.
    const period = readPeriod(c.req.query("from"), c.req.query("to")) ?? { from: isoDay(-13), to: isoDay() };
    return page(c, views.Billing, {
      period, bill: fill(db, format("billing"), rates(), { period, today: isoDay() }), topic: fill(db, format("topic"), rates(), { today: isoDay() }),
      unpaid: one<{ n: number }>("SELECT count(*) n FROM jobs WHERE kind = 'lssd' AND paid = 0 AND day BETWEEN ? AND ?", period.from, period.to)!.n,
    });
  });
  app.post("/billing/paid", async (c) => {
    const form = await body(c), period = readPeriod(form.from, form.to);
    if (!period) return back(c, "/billing", "Pick the dates first.", "bad");
    const { changes } = run("UPDATE jobs SET paid = 1 WHERE kind = 'lssd' AND paid = 0 AND day BETWEEN ? AND ?", period.from, period.to);
    return back(c, `/billing?from=${period.from}&to=${period.to}`, `${changes} marked paid.`);
  });

  // ---- Drivers ----------------------------------------------------------
  const driversPage = (c: Ctx, fresh: { name: string; code: string } | null = null) => page(c, views.Drivers, {
    drivers: drivers(), fresh, discord: Boolean(config.discord), accounts: config.discord ? all<views.Account>("SELECT id, name FROM discord_accounts ORDER BY seen_at DESC LIMIT 100") : [],
  });
  app.get("/drivers", (c) => driversPage(c));
  // Shown once, right here. Only a hash of it is kept.
  app.post("/drivers/:id{[0-9]+}/code", (c) => {
    const driver = drivers().find((item) => item.id === Number(c.req.param("id")));
    return driver ? driversPage(c, { name: driver.name, code: newCode(db, driver.id) }) : c.notFound();
  });
  // Pressing it on the one that's already picked undoes it.
  app.post("/drivers/:id{[0-9]+}/me", (c) => {
    const driver = drivers().find((item) => item.id === Number(c.req.param("id")));
    if (!driver) return c.notFound();
    const undo = c.get("viewer")!.memberId === driver.id;
    setSetting(db, "owner_member", undo ? "" : String(driver.id));
    return back(c, "/drivers", undo ? `${driver.name} isn't tied to the owner key anymore.` : `${driver.name} is tied to the owner key.`);
  });
  app.post("/drivers/:id{[0-9]+}/uncode", (c) => {
    const driver = drivers().find((item) => item.id === Number(c.req.param("id")));
    if (!driver) return c.notFound();
    dropCode(db, driver.id);
    return back(c, "/drivers", `${driver.name}'s code is off.`);
  });
  app.post("/drivers", async (c) => {
    const form = await c.req.formData();
    const list = form.getAll("id").map((_, index) => Object.fromEntries(["id", "name", "phone", "email", "forum", "sd_role", "discord_id"].map((name) => [name, String(form.getAll(name)[index] ?? "").trim()])));
    if (list.some((row) => !row.name && (row.id || row.phone || row.email || row.forum || row.discord_id))) return back(c, "/drivers", "Every driver needs a name. Nothing was saved.", "bad");
    if (list.filter((row) => row.name && row.sd_role === "owner").length > 1) return back(c, "/drivers", "There can only be one registered owner. Nothing was saved.", "bad");
    if (list.some((row) => row.discord_id && !/^\d{17,20}$/.test(row.discord_id))) return back(c, "/drivers", "A Discord user ID is 17 to 20 digits, not a username. Nothing was saved.", "bad");
    db.transaction(() => list.filter((row) => row.name).forEach((row) => {
      const values = [cut(row.name, 60), cut(row.phone, 20), cut(row.email, 80), cut(row.forum, 60), ["owner", "manager", "employee"].includes(row.sd_role!) ? row.sd_role : "", row.discord_id];
      if (row.id) run("UPDATE members SET name = ?, phone = ?, email = ?, forum = ?, sd_role = ?, discord_id = ?, self_added = 0 WHERE id = ?", ...values, row.id);
      else run("INSERT INTO members (name, phone, email, forum, sd_role, discord_id, joined_at) VALUES (?,?,?,?,?,?,?)", ...values, new Date().toISOString());
    }))();
    return back(c, "/drivers", "Saved.");
  });
  app.post("/drivers/link", async (c) => {
    const form = await body(c), account = one<views.Account>("SELECT id, name FROM discord_accounts WHERE id = ?", form.discord_id);
    const driver = drivers().find((item) => String(item.id) === form.member && !item.discord_id);
    if (!account || !driver) return back(c, "/drivers", "Pick a character that isn't linked yet.", "bad");
    run("UPDATE members SET discord_id = ? WHERE id = ?", account.id, driver.id);
    return back(c, "/drivers", `${driver.name} is linked to ${account.name}.`);
  });
  // Kept in the database, so their old tows still have a name on them.
  app.post("/drivers/:id{[0-9]+}/remove", (c) => {
    const { changes } = run("UPDATE members SET left_at = ? WHERE id = ? AND left_at IS NULL", new Date().toISOString(), Number(c.req.param("id")));
    if (changes) dropCode(db, Number(c.req.param("id")));
    return changes ? back(c, "/drivers", "Removed. Their old tows keep their name.") : c.notFound();
  });

  // ---- Settings ---------------------------------------------------------
  const KEYS = (Object.keys(SETTING_DEFAULTS) as SettingKey[]).filter((name) => name !== "owner_member");
  app.get("/settings", async (c) => page(c, views.Settings, {
    roleProblem: config.discord ? await roles.problem() : null,
    discord: Boolean(config.discord), redirect: discord.redirectUri(config), invite: config.discord ? discord.inviteUrl(config) : null, bot: Boolean(config.botToken), locked: Boolean(config.ownerDiscordId),
    values: Object.fromEntries(KEYS.map((name) => [name, set(name)])) as Record<SettingKey, string>,
    templates: DEFAULT_TEMPLATES.map((item) => one<Template>("SELECT * FROM templates WHERE slug = ?", item.slug)!),
  }));
  app.post("/settings", async (c) => {
    const form = await body(c);
    for (const name of KEYS.filter((item) => item.startsWith("tow_"))) {
      const value = whole(form[name] ?? "");
      if (value === null) return back(c, "/settings", "Rates have to be plain numbers. Nothing was saved.", "bad");
      form[name] = String(value);
    }
    if (form.topic_url && !/^https:\/\/\S+$/.test(form.topic_url)) return back(c, "/settings", "The topic link has to start with https://. Nothing was saved.", "bad");
    if (form.contract_start && !validDay(form.contract_start)) return back(c, "/settings", "That contract date isn't a real date. Nothing was saved.", "bad");
    if (form.channel_id) {
      const channel = discord.readChannel(form.channel_id);
      if (!channel) return back(c, "/settings", "That's not a channel link or ID. Nothing was saved.", "bad");
      form.channel_id = channel;
    }
    if (!form.role_signin) return back(c, "/settings", "Name at least one role that can sign in. Nothing was saved.", "bad");
    const moved = Boolean(form.channel_id) && form.channel_id !== set("channel_id");
    for (const name of KEYS) setSetting(db, name, cut(form[name], 200));
    roles.forget();
    if (!moved) return back(c, "/settings", "Saved.");
    if (!config.botToken) return back(c, "/settings", "Saved. The bot can't post there until DISCORD_BOT_TOKEN is set.");
    // Says hello in a new channel, so a mix-up shows now and not on the first request.
    try { await discord.hello(config, form.channel_id!); } catch (error) {
      console.error("[bot]", error);
      return back(c, "/settings", `Saved, but the test message didn't go through. ${discord.whyNot(error)}`, "bad");
    }
    return back(c, "/settings", "Saved. The bot just said hello in that channel.");
  });
  app.post("/settings/format/:slug", async (c) => {
    const original = DEFAULT_TEMPLATES.find((item) => item.slug === c.req.param("slug")), form = await body(c);
    if (!original) return c.notFound();
    const text = form.reset ? original.body : cut((form.body ?? "").replace(/\r\n/g, "\n"), 20_000);
    if (!text) return back(c, "/settings", "The format can't be empty.", "bad");
    run("UPDATE templates SET body = ? WHERE slug = ?", text, original.slug);
    return back(c, "/settings", form.reset ? "The original's back." : "Saved.");
  });
  return app;
}
