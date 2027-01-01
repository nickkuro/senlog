import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { FC } from "hono/jsx";
import { LOGO } from "./art.js";
import { ADMIN, CREW, SESSION_DAYS, STAFF, endSession, levelFor, newToken, ownMembers, readViewer, sameSecret, startSession, type Viewer } from "./auth.js";
import type { Config } from "./config.js";
import * as dash from "./dash.js";
import { SETTING_DEFAULTS, audit, getSetting, setSetting, type DB, type Job, type Member, type Position, type Request, type Section, type SettingKey, type Vehicle } from "./db.js";
import { DEFAULT_TEMPLATES, fill, type Filled, type Template } from "./forum.js";
import * as gtaw from "./gtaw.js";
import { JOB_KINDS, lssdBill, money, type TowRates } from "./jobs.js";
import type { Flash, Shell, Theme } from "./layout.js";
import * as pub from "./public.js";
import { applySync, groupRoster, importMembers, sectionFor } from "./roster.js";

const ASSETS = fileURLToPath(new URL("../assets/", import.meta.url));
const TYPES: Record<string, string> = { ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const CSP = "default-src 'none'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self'; form-action 'self' https://ucp.gta.world; base-uri 'none'; frame-ancestors 'none'";

type Env = { Variables: { viewer: Viewer | null } };
type Ctx = Context<Env>;
type Body = Record<string, string>;

/** Only a path on this site, so a crafted link can't send people elsewhere. */
export const safePath = (value: string | undefined, fallback = "/"): string => (value && /^\/(?![/\\])[^\s\\]*$/.test(value) ? value : fallback);
const today = (): string => new Date().toISOString().slice(0, 10);
const validDay = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toJSON()?.slice(0, 10) === value;
const whole = (value: string): number | null => {
  const text = value.replace(/[$,\s]/g, "");
  return /^\d{1,9}$/.test(text) ? Number(text) : null;
};

export function createApp(config: Config, db: DB): Hono<Env> {
  const app = new Hono<Env>();
  const secure = config.publicUrl.startsWith("https:");
  const COOKIE = secure ? "__Host-senlog" : "senlog";
  const cookie = { path: "/", httpOnly: true, sameSite: "Lax", secure } as const;

  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const name of ["site.css", "site.js", "grain.svg", "zilla-slab-latin-600-normal.woff2", "zilla-slab-latin-700-normal.woff2", "zilla-slab-latin-600-italic.woff2", "public-sans-latin-wght-normal.woff2"]) files.set(name, new Uint8Array(readFileSync(join(ASSETS, name))));
  const version = createHash("sha256").update(files.get("site.css")!).update(files.get("site.js")!).digest("hex").slice(0, 10);

  // ---- Helpers ----------------------------------------------------------
  const all = <T,>(sql: string, ...args: unknown[]): T[] => db.prepare(sql).all(...args) as T[];
  const one = <T,>(sql: string, ...args: unknown[]): T | undefined => db.prepare(sql).get(...args) as T | undefined;
  const run = (sql: string, ...args: unknown[]) => db.prepare(sql).run(...args);
  const set = (key: SettingKey) => getSetting(db, key);
  const sections = () => all<Section>("SELECT * FROM sections ORDER BY position, id");
  const rates = (): TowRates => ({ base: Number(set("tow_base")), city: Number(set("tow_city")), recovery: Number(set("tow_recovery")), cap: Number(set("tow_cap")) });
  const body = async (c: Ctx): Promise<Body> => Object.fromEntries(Object.entries(await c.req.parseBody()).map(([key, value]) => [key, typeof value === "string" ? value.trim() : ""]));
  const cut = (value: string | undefined, length: number): string => (value ?? "").slice(0, length);
  const flash = (c: Ctx, tone: Flash["tone"], text: string) => setCookie(c, "senlog_flash", JSON.stringify({ tone, text }), { ...cookie, maxAge: 60 });
  const back = (c: Ctx, path: string, text: string, tone: Flash["tone"] = "ok") => (flash(c, tone, text), c.redirect(path, 303));
  const log = (c: Ctx, what: string) => audit(db, c.get("viewer")?.name ?? "Website", what);
  const id = (c: Ctx): number => Number(c.req.param("id"));

  const shell = (c: Ctx): Shell => {
    const raw = getCookie(c, "senlog_flash");
    let message: Flash | null = null;
    if (raw) {
      deleteCookie(c, "senlog_flash", { path: "/", secure });
      try { const parsed = JSON.parse(raw); if (typeof parsed.text === "string") message = { tone: parsed.tone === "bad" ? "bad" : "ok", text: parsed.text }; } catch { /* a mangled cookie is no message */ }
    }
    const theme = getCookie(c, "senlog_theme");
    const viewer = c.get("viewer");
    return {
      path: c.req.path, viewer, flash: message, version, signIn: Boolean(config.gtaw),
      theme: theme === "light" || theme === "dark" ? (theme as Theme) : null,
      settings: { tagline: set("tagline"), phone: set("phone"), address: set("address"), discord: set("discord") },
      waiting: viewer && viewer.level >= STAFF ? one<{ n: number }>("SELECT count(*) n FROM requests WHERE status = 'new'")!.n : 0,
    };
  };
  const page = async <P extends { shell: Shell }>(c: Ctx, View: FC<P>, props: Omit<P, "shell">, status: 200 | 400 | 403 | 404 | 429 | 500 = 200) => {
    const all = { shell: shell(c), ...props } as unknown as P;
    return c.html(`<!DOCTYPE html>${await View(all as any)}`, status);
  };
  const message = (c: Ctx, status: 400 | 403 | 404 | 429 | 500, title: string, text: string) => page(c, pub.Message, { title, text }, status);

  /** A simple cap on how often one address can post, held in memory. */
  const hits = new Map<string, number[]>();
  const tooMany = (c: Ctx, what: string, limit: number, minutes: number): boolean => {
    // The last address is the one the server in front of this one added itself.
    const address = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() || "direct";
    const now = Date.now(), key = `${what}:${address}`;
    const recent = (hits.get(key) ?? []).filter((at) => at > now - minutes * 60_000);
    recent.push(now);
    if (hits.size > 5000) hits.clear();
    hits.set(key, recent);
    return recent.length > limit;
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
  app.use(bodyLimit({ maxSize: 200_000 }));
  app.use(async (c, next) => {
    c.set("viewer", readViewer(db, getCookie(c, COOKIE), Boolean(config.ownerKey)));
    // A form on somebody else's site can't act as a signed-in member here.
    if (c.req.method === "POST" && c.req.header("origin") !== new URL(config.publicUrl).origin) return message(c, 403, "That didn't come from here", "Go back, reload the page and try again.");
    return next();
  });
  app.notFound((c) => message(c as Ctx, 404, "Wrong turn", "There's nothing at this address."));
  app.onError((error, c) => {
    console.error("[web]", error);
    return message(c as Ctx, 500, "Something broke down", "That one's on us. Try again in a minute.");
  });

  // ---- Website ----------------------------------------------------------
  const openPositions = () => all<Position>("SELECT * FROM positions WHERE open = 1 ORDER BY position, id");
  const crew = (hidden: boolean) => all<Member>(`SELECT * FROM members WHERE left_at IS NULL ${hidden ? "" : "AND hidden = 0"}`);
  app.get("/", (c) => page(c, pub.Home, { positions: openPositions() }));
  app.get("/services", (c) => page(c, pub.ServicesPage, {}));
  app.get("/jobs", (c) => page(c, pub.JobsPage, { positions: openPositions() }));
  // Alts are left off: which characters share a player is out of character.
  app.get("/crew", (c) => page(c, pub.CrewPage, { groups: groupRoster(crew(false).filter((member) => member.status !== "inactive" && !member.is_alt), sections()) }));
  app.get("/book", (c) => page(c, pub.BookPage, { values: {}, problem: null }));
  app.get("/apply", (c) => page(c, pub.ApplyPage, { positions: openPositions(), values: { position: c.req.query("for") ?? "" }, problem: null }));
  app.post("/theme", async (c) => {
    const form = await body(c);
    if (form.theme === "light" || form.theme === "dark") setCookie(c, "senlog_theme", form.theme, { ...cookie, maxAge: 31_536_000 });
    else deleteCookie(c, "senlog_theme", { path: "/", secure });
    return c.redirect(safePath(form.next), 303);
  });

  const contactProblem = (c: Ctx, form: Body): string | null => {
    const viewer = c.get("viewer");
    if (viewer?.accountId && viewer.characters.length && !viewer.characters.some((character) => character.name === form.name)) return "Pick one of your own characters.";
    if (!form.name || form.name.length > 60) return "Tell us your name.";
    if (!/^[\d\s()+-]{3,20}$/.test(form.phone ?? "")) return "Give us a phone number we can call, numbers only.";
    return null;
  };
  const store = (c: Ctx, kind: Request["kind"], form: Body, subject: string, answers: [string, string][]) => {
    run("INSERT INTO requests (kind, name, phone, subject, answers, account_id, created_at) VALUES (?,?,?,?,?,?,?)", kind, form.name, form.phone, subject, JSON.stringify(answers), c.get("viewer")?.accountId ?? null, new Date().toISOString());
    return back(c, c.get("viewer")?.accountId ? "/me" : "/", kind === "application" ? "Got your application. Somebody from the office will be in touch." : "Got it. We'll call you with a price.");
  };
  app.post("/book", async (c) => {
    const form = await body(c);
    if (form.website) return c.redirect("/", 303);
    const problem = tooMany(c, "send", 6, 30) ? "That's a lot of requests at once. Give it half an hour." : contactProblem(c, form) ?? (!["Trucking", "Towing", "Air freight", "Something else"].includes(form.subject ?? "") ? "Pick what you need." : !form.from || !form.details ? "Tell us where it is and what we're moving." : null);
    if (problem) return page(c, pub.BookPage, { values: form, problem }, 400);
    return store(c, "booking", form, form.subject!, [["Where it is", cut(form.from, 120)], ["Where it's going", cut(form.to, 120)], ["Details", cut(form.details, 2000)]]);
  });
  app.post("/apply", async (c) => {
    const form = await body(c);
    if (form.website) return c.redirect("/", 303);
    const positions = openPositions();
    const position = positions.find((item) => String(item.id) === form.position);
    const problem = tooMany(c, "send", 6, 30) ? "That's a lot of requests at once. Give it half an hour." : contactProblem(c, form) ?? (!position ? "Pick a job that's open." : !/^\d{2}$/.test(form.age ?? "") || Number(form.age) < 18 ? "You need to be 18 or older to work here." : !form.experience || !form.why || !form.discord || !form.hours ? "Fill in every box so we've got something to go on." : null);
    if (problem) return page(c, pub.ApplyPage, { positions, values: form, problem }, 400);
    return store(c, "application", form, position!.name, [["Age", form.age!], ["Experience", cut(form.experience, 3000)], ["Why Senora", cut(form.why, 3000)], ["(( Discord ))", cut(form.discord, 40)], ["(( Hours ))", cut(form.hours, 120)]]);
  });
  app.get("/me", (c) => {
    const viewer = c.get("viewer");
    if (!viewer) return c.redirect(config.gtaw ? "/auth/login?next=/me" : "/", 303);
    return page(c, pub.MePage, { requests: viewer.accountId ? all<Request>("SELECT * FROM requests WHERE account_id = ? ORDER BY id DESC", viewer.accountId) : [] });
  });

  // ---- Signing in -------------------------------------------------------
  const pending = new Map<string, { next: string; sync: boolean; until: number }>();
  const startOauth = (c: Ctx, next: string, sync: boolean) => {
    const now = Date.now();
    for (const [key, value] of pending) if (value.until < now) pending.delete(key);
    if (pending.size > 5000) pending.clear();
    const state = newToken();
    pending.set(state, { next, sync, until: now + 600_000 });
    setCookie(c, "senlog_state", state, { ...cookie, maxAge: 600 });
    return c.redirect(gtaw.authorizeUrl(config, state), 303);
  };
  const sync = async (token: string, who: string): Promise<string> => {
    let faction = set("faction_id");
    if (!faction) {
      faction = (await gtaw.findFaction(token)) ?? "";
      if (!faction) throw new Error("That account isn't in Senora, so there's no faction to sync.");
      setSetting(db, "faction_id", faction);
    }
    const data = await gtaw.fetchFaction(token, faction);
    const result = applySync(db, data.members, data.vehicles);
    setSetting(db, "last_sync", new Date().toISOString());
    const summary = `${result.added} joined, ${result.left} left, ${result.changed} changed, ${result.vehicles === null ? "vehicles not available" : `${result.vehicles} vehicles`}`;
    audit(db, who, `Synced with GTA World: ${summary}`);
    return summary;
  };
  app.get("/auth/login", (c) => (config.gtaw ? startOauth(c, safePath(c.req.query("next"), "/me"), false) : back(c, "/", "GTA World sign-in isn't set up yet.", "bad")));
  app.get("/auth/callback", async (c) => {
    const state = c.req.query("state") ?? "", code = c.req.query("code");
    const started = pending.get(state);
    pending.delete(state);
    const matches = Boolean(state) && getCookie(c, "senlog_state") === state;
    deleteCookie(c, "senlog_state", { path: "/", secure });
    if (!config.gtaw || !started || !matches || started.until < Date.now() || !code) return back(c, "/", "That sign-in ran out. Try it again.", "bad");
    const before = c.get("viewer");
    let token: string, identity: gtaw.GtawIdentity;
    try {
      token = await gtaw.exchangeCode(config, code);
      identity = await gtaw.identify(token);
    } catch (error) {
      console.error("[gtaw]", error);
      return back(c, "/", "GTA World wouldn't confirm who you are. Try again in a bit.", "bad");
    }
    run("INSERT INTO accounts (id, username, characters, seen_at) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET username = excluded.username, characters = excluded.characters, seen_at = excluded.seen_at", identity.id, identity.username, JSON.stringify(identity.characters), new Date().toISOString());
    // The first sync is started from the owner key, and makes that account an admin.
    if (before?.owner && started.sync) {
      run("UPDATE accounts SET access = 'admin' WHERE id = ?", identity.id);
      audit(db, "Owner", `Made ${identity.username} an admin`);
    }
    const access = one<{ access: string | null }>("SELECT access FROM accounts WHERE id = ?", identity.id)!.access;
    const mine = () => ownMembers(db, identity.characters)[0] ?? null;
    const admin = levelFor(db, access, mine()) >= ADMIN;
    if (admin) {
      try {
        const summary = await sync(token, mine()?.name ?? identity.username);
        if (started.sync) flash(c, "ok", `Synced: ${summary}.`);
      } catch (error) {
        console.error("[sync]", error);
        if (started.sync) flash(c, "bad", `Sync didn't work. ${error instanceof Error ? error.message : ""}`);
      }
    } else if (started.sync) flash(c, "bad", "Only an admin can sync the roster.");
    const old = getCookie(c, COOKIE);
    if (old) endSession(db, old);
    setCookie(c, COOKIE, startSession(db, identity.id), { ...cookie, maxAge: SESSION_DAYS * 86_400 });
    const level = levelFor(db, access, mine());
    return c.redirect(started.next === "/me" && level > 0 ? "/dashboard" : started.next, 303);
  });
  app.post("/auth/logout", (c) => {
    const session = getCookie(c, COOKIE);
    if (session) endSession(db, session);
    deleteCookie(c, COOKIE, { path: "/", secure });
    return back(c, "/", "You're signed out.");
  });
  app.get("/owner", (c) => (config.ownerKey ? page(c, pub.OwnerPage, { problem: null }) : c.notFound()));
  app.post("/owner", async (c) => {
    if (!config.ownerKey) return c.notFound();
    if (tooMany(c, "owner", 8, 15)) return page(c, pub.OwnerPage, { problem: "Too many tries. Wait 15 minutes." }, 429);
    if (!sameSecret((await body(c)).key ?? "", config.ownerKey)) return page(c, pub.OwnerPage, { problem: "That's not the key." }, 403);
    setCookie(c, COOKIE, startSession(db, null, true), { ...cookie, maxAge: SESSION_DAYS * 86_400 });
    audit(db, "Owner", "Signed in with the owner key");
    return c.redirect("/dashboard", 303);
  });

  // ---- Crew dashboard ---------------------------------------------------
  const gate = (level: number) => async (c: Ctx, next: () => Promise<void>) => {
    const viewer = c.get("viewer");
    if (!viewer) return config.gtaw ? c.redirect(`/auth/login?next=${encodeURIComponent(c.req.method === "GET" ? c.req.path : "/dashboard")}`, 303) : back(c, "/", "The crew dashboard isn't open yet.", "bad");
    if (viewer.level < level) return message(c, 403, "Crew only", viewer.level ? "Your rank can't open this one. Ask a manager if you need it." : "None of your characters are on Senora's roster. If you just joined, it shows up after the next sync.");
    return next();
  };
  app.use("/dashboard/*", gate(CREW));
  for (const path of ["/dashboard/inbox/*", "/dashboard/forum/*", "/dashboard/roster/import"]) app.use(path, gate(STAFF));
  for (const path of ["/dashboard/settings/*", "/dashboard/log", "/dashboard/sync"]) app.use(path, gate(ADMIN));
  const staff = gate(STAFF);
  const level = (c: Ctx) => c.get("viewer")!.level;

  const JOB_SQL = "SELECT jobs.*, members.name member_name FROM jobs LEFT JOIN members ON members.id = jobs.member_id";
  const vehicles = () => all<Vehicle>("SELECT * FROM vehicles WHERE gone_at IS NULL ORDER BY model, plate");

  app.get("/dashboard", (c) => {
    const people = crew(level(c) >= STAFF), fleet = vehicles();
    const setup = level(c) < ADMIN ? [] : [
      people.length ? "" : "Put your crew on the roster",
      set("phone") ? "" : "Add the company phone number",
      Number(set("tow_city")) || Number(set("tow_recovery")) ? "" : "Set the LSSD tow extras",
      config.gtaw ? "" : "Get GTA World sign-in for the crew",
    ].filter(Boolean);
    return page(c, dash.Overview, {
      stats: {
        crew: people.length, fleet: fleet.length, ready: fleet.filter((vehicle) => vehicle.status === "ready").length,
        jobs: one<{ n: number }>("SELECT count(*) n FROM jobs WHERE day LIKE ?", `${today().slice(0, 7)}-%`)!.n,
        unpaid: one<{ n: number }>("SELECT coalesce(sum(amount), 0) n FROM jobs WHERE paid = 0")!.n,
      },
      jobs: all<Job>(`${JOB_SQL} ORDER BY day DESC, jobs.id DESC LIMIT 6`),
      requests: all<Request>("SELECT * FROM requests WHERE status = 'new' ORDER BY id LIMIT 5"),
      news: all("SELECT h.* FROM member_history h JOIN members m ON m.id = h.member_id WHERE m.hidden = 0 OR ? ORDER BY h.id DESC LIMIT 5", level(c) >= STAFF ? 1 : 0),
      setup,
    });
  });

  // Roster
  app.get("/dashboard/roster", (c) => page(c, dash.Roster, {
    groups: groupRoster(crew(level(c) >= STAFF), sections()), past: all<Member>("SELECT * FROM members WHERE left_at IS NOT NULL ORDER BY left_at DESC"),
    synced: set("last_sync"), canSync: Boolean(config.gtaw) && level(c) >= ADMIN,
  }));
  app.post("/dashboard/sync", (c) => (config.gtaw ? startOauth(c, "/dashboard/roster", true) : back(c, "/dashboard/settings", "GTA World sign-in isn't set up yet.", "bad")));
  app.post("/dashboard/roster/import", async (c) => {
    const result = importMembers(db, (await body(c)).list ?? "");
    log(c, `Added ${result.added} and updated ${result.updated} people on the roster by hand`);
    const skipped = result.skipped.length ? ` Couldn't read: ${result.skipped.slice(0, 3).join("; ").slice(0, 200)}` : "";
    return back(c, "/dashboard/roster", `${result.added} added, ${result.updated} updated.${skipped}`, result.skipped.length ? "bad" : "ok");
  });
  const findMember = (c: Ctx): Member | undefined => {
    const member = one<Member>("SELECT * FROM members WHERE id = ?", id(c));
    return member && (level(c) >= STAFF || (!member.hidden && !member.left_at)) ? member : undefined;
  };
  app.get("/dashboard/roster/:id{[0-9]+}", (c) => {
    const member = findMember(c);
    if (!member) return c.notFound();
    return page(c, dash.MemberPage, {
      member, sections: sections(), section: sectionFor(member, sections()),
      history: all("SELECT kind, detail, at FROM member_history WHERE member_id = ? ORDER BY id DESC LIMIT 50", member.id),
      jobs: all<Job>(`${JOB_SQL} WHERE member_id = ? ORDER BY day DESC, jobs.id DESC LIMIT 25`, member.id),
    });
  });
  app.post("/dashboard/roster/:id{[0-9]+}", staff, async (c) => {
    const member = findMember(c), form = await body(c);
    if (!member) return c.notFound();
    const status = form.status! in dash.MEMBER_STATUS ? form.status! : member.status;
    const section = sections().find((item) => String(item.id) === form.section)?.id ?? null;
    const role = ["owner", "manager", "employee"].includes(form.sd_role ?? "") ? form.sd_role : "";
    run("UPDATE members SET title=?, section_id=?, callsign=?, phone=?, email=?, forum=?, sd_role=?, status=?, notes=?, hidden=? WHERE id=?", cut(form.title, 60), section, cut(form.callsign, 20), cut(form.phone, 20), cut(form.email, 80), cut(form.forum, 60), role, status, cut(form.notes, 4000), form.hidden ? 1 : 0, member.id);
    // There's one registered owner, so naming a new one steps the last one down.
    if (role === "owner") run("UPDATE members SET sd_role = 'manager' WHERE sd_role = 'owner' AND id <> ?", member.id);
    log(c, `Edited ${member.name} on the roster`);
    return back(c, `/dashboard/roster/${member.id}`, "Saved.");
  });
  app.post("/dashboard/roster/:id{[0-9]+}/left", staff, (c) => {
    const member = findMember(c);
    if (!member || member.char_id !== null || member.left_at) return c.notFound();
    const now = new Date().toISOString();
    run("UPDATE members SET left_at = ? WHERE id = ?", now, member.id);
    run("INSERT INTO member_history (member_id, name, kind, detail, at) VALUES (?,?,'left',?,?)", member.id, member.name, member.rank_name, now);
    log(c, `Took ${member.name} off the roster`);
    return back(c, "/dashboard/roster", `${member.name} is off the roster.`);
  });
  app.get("/dashboard/activity", (c) => {
    const days = [7, 30, 90].find((option) => String(option) === c.req.query("days")) ?? 30;
    const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    return page(c, dash.Activity, {
      days,
      rows: all<dash.ActivityRow>(`SELECT m.id, m.name, m.status, m.abas, count(j.id) jobs, coalesce(sum(j.amount), 0) billed, (SELECT max(day) FROM jobs WHERE member_id = m.id) last
        FROM members m LEFT JOIN jobs j ON j.member_id = m.id AND j.day >= ? WHERE m.left_at IS NULL AND (m.hidden = 0 OR ?) GROUP BY m.id ORDER BY jobs DESC, m.abas DESC, m.name`, since, level(c) >= STAFF ? 1 : 0),
    });
  });

  // Jobs
  app.get("/dashboard/jobs", (c) => {
    const months = all<{ month: string }>("SELECT DISTINCT substr(day, 1, 7) month FROM jobs ORDER BY month DESC LIMIT 12").map((row) => row.month);
    const month = months.includes(c.req.query("month") ?? "") ? c.req.query("month")! : "all";
    const asked = c.req.query("show") ?? "all";
    const show = asked === "unpaid" || asked in JOB_KINDS ? asked : "all";
    const where = `WHERE day LIKE ? AND ${show === "unpaid" ? "paid = 0" : show === "all" ? "1" : "kind = ?"}`;
    const args = [month === "all" ? "%" : `${month}-%`, ...(show in JOB_KINDS ? [show] : [])];
    return page(c, dash.Jobs, {
      show, month, months, jobs: all<Job>(`${JOB_SQL} ${where} ORDER BY day DESC, jobs.id DESC LIMIT 200`, ...args),
      total: one<{ count: number; billed: number; unpaid: number }>(`SELECT count(*) count, coalesce(sum(amount), 0) billed, coalesce(sum(CASE WHEN paid = 0 THEN amount END), 0) unpaid FROM jobs ${where}`, ...args)!,
    });
  });
  /** Crew log their own work. Managers can log and fix anybody's. */
  const drivers = (c: Ctx): Member[] => (level(c) >= STAFF ? crew(true).sort((a, b) => a.name.localeCompare(b.name)) : ownMembers(db, c.get("viewer")!.characters));
  const jobForm = (c: Ctx, job: Partial<Job>, problem: string | null = null) => page(c, dash.JobForm, { job, problem, members: drivers(c), vehicles: vehicles(), rates: rates() }, problem ? 400 : 200);
  const findJob = (c: Ctx) => one<Job>(`${JOB_SQL} WHERE jobs.id = ?`, id(c));
  const mayEdit = (c: Ctx, job: Job): boolean => level(c) >= STAFF || (!job.paid && job.account_id !== null && job.account_id === c.get("viewer")!.accountId);
  const readJob = (c: Ctx, form: Body): { job: Partial<Job>; problem: string | null } => {
    const kind = (form.kind! in JOB_KINDS ? form.kind : "trucking") as Job["kind"], contract = kind === "lssd";
    const city = contract && form.city ? 1 : 0, recovery = contract && form.recovery ? 1 : 0;
    const amount = contract ? lssdBill(rates(), Boolean(city), Boolean(recovery)) : whole(form.amount || "0");
    const member = drivers(c).find((item) => String(item.id) === form.member);
    const job: Partial<Job> = {
      kind, city, recovery, amount: amount ?? 0, day: form.day ?? "", member_id: member?.id ?? null, vehicle: cut(form.vehicle, 80), detail: cut(form.detail, 200), place_from: cut(form.from, 120), place_to: cut(form.to, 120),
      client: contract ? "LSSD" : cut(form.client, 80), target: contract ? cut(form.target, 80) : "", deputy: contract ? cut(form.deputy, 80) : "",
    };
    const problem = !validDay(job.day!) ? "Pick the date of the job." : job.day! > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) ? "That date hasn't happened yet." : !member ? "Pick who did the job." : !job.detail ? "Say what the job was." : amount === null ? "The bill has to be a plain dollar amount." : contract && !job.deputy ? "Put in the deputy who called it in. The Sheriff won't pay without one." : contract && !job.place_from ? "Put in where you picked it up." : null;
    return { job, problem };
  };
  const JOB_COLUMNS = ["kind", "day", "member_id", "vehicle", "client", "place_from", "place_to", "detail", "amount", "city", "recovery", "target", "deputy"] as const;
  app.get("/dashboard/jobs/new", (c) => jobForm(c, { kind: c.req.query("kind") === "lssd" ? "lssd" : "trucking", day: today(), member_id: c.get("viewer")!.member?.id ?? null }));
  app.post("/dashboard/jobs/new", async (c) => {
    const { job, problem } = readJob(c, await body(c));
    if (problem) return jobForm(c, job, problem);
    const made = run(`INSERT INTO jobs (${JOB_COLUMNS.join(", ")}, account_id, created_at) VALUES (${JOB_COLUMNS.map(() => "?").join(",")},?,?)`, ...JOB_COLUMNS.map((key) => job[key]), c.get("viewer")!.accountId, new Date().toISOString()).lastInsertRowid;
    log(c, `Logged job ${made}: ${JOB_KINDS[job.kind!]}, ${money(job.amount!)}`);
    return back(c, `/dashboard/jobs/${made}`, "Logged.");
  });
  app.get("/dashboard/jobs/:id{[0-9]+}", (c) => {
    const job = findJob(c);
    return job ? page(c, dash.JobPage, { job, post: job.kind === "lssd" ? callPost(job) : null, editable: mayEdit(c, job) }) : c.notFound();
  });
  app.get("/dashboard/jobs/:id{[0-9]+}/edit", (c) => {
    const job = findJob(c);
    return job && mayEdit(c, job) ? jobForm(c, job) : c.notFound();
  });
  app.post("/dashboard/jobs/:id{[0-9]+}", async (c) => {
    const old = findJob(c);
    if (!old || !mayEdit(c, old)) return c.notFound();
    const { job, problem } = readJob(c, await body(c));
    if (problem) return jobForm(c, { ...job, id: old.id }, problem);
    run(`UPDATE jobs SET ${JOB_COLUMNS.map((key) => `${key} = ?`).join(", ")} WHERE id = ?`, ...JOB_COLUMNS.map((key) => job[key]), old.id);
    log(c, `Edited job ${old.id}: ${money(old.amount)} to ${money(job.amount!)}`);
    return back(c, `/dashboard/jobs/${old.id}`, "Saved.");
  });
  app.post("/dashboard/jobs/:id{[0-9]+}/paid", staff, (c) => {
    const job = findJob(c);
    if (!job) return c.notFound();
    run("UPDATE jobs SET paid = ? WHERE id = ?", job.paid ? 0 : 1, job.id);
    log(c, `Marked job ${job.id} ${job.paid ? "not paid" : "paid"} (${money(job.amount)})`);
    // Back to whichever list the button was on.
    let from = "/dashboard/jobs";
    try { const url = new URL(c.req.header("referer") ?? ""); if (url.origin === new URL(config.publicUrl).origin) from = safePath(url.pathname + url.search, from); } catch { /* no referer */ }
    return back(c, from, `Job ${job.id} is ${job.paid ? "back to not paid" : "paid"}.`);
  });
  app.post("/dashboard/jobs/:id{[0-9]+}/delete", (c) => {
    const job = findJob(c);
    if (!job || !mayEdit(c, job)) return c.notFound();
    run("DELETE FROM jobs WHERE id = ?", job.id);
    log(c, `Deleted job ${job.id}: ${JOB_KINDS[job.kind]}, ${job.day}, ${job.member_name ?? "no driver"}, ${money(job.amount)}`);
    return back(c, "/dashboard/jobs", `Job ${job.id} is gone.`);
  });

  // The Sheriff's forum
  const template = (slug: string): string => one<Template>("SELECT * FROM templates WHERE slug = ?", slug)?.body ?? DEFAULT_TEMPLATES.find((item) => item.slug === slug)!.body;
  const callPost = (job: Job): Filled => fill(db, template("call"), rates(), { job, today: today() });
  const topic = () => set("topic_url");
  app.get("/dashboard/forum", (c) => page(c, dash.ForumCalls, {
    topic: topic(), calls: all<Job>(`${JOB_SQL} WHERE kind = 'lssd' AND posted = 0 ORDER BY day, jobs.id`).map((job) => ({ job, post: callPost(job) })),
    done: all<Job>(`${JOB_SQL} WHERE kind = 'lssd' AND posted = 1 ORDER BY day DESC, jobs.id DESC LIMIT 50`),
  }));
  app.post("/dashboard/forum/:id{[0-9]+}/posted", (c) => {
    const job = findJob(c);
    if (!job || job.kind !== "lssd") return c.notFound();
    run("UPDATE jobs SET posted = ? WHERE id = ?", job.posted ? 0 : 1, job.id);
    log(c, `Marked job ${job.id} ${job.posted ? "not posted" : "posted"} on the SD forum`);
    return back(c, "/dashboard/forum", job.posted ? "Back on the list to post." : "Marked as posted.");
  });
  app.get("/dashboard/forum/topic", (c) => page(c, dash.ForumPost, { topic: topic(), tab: "topic", post: fill(db, template("topic"), rates(), { today: today() }) }));
  app.get("/dashboard/forum/bid", (c) => page(c, dash.ForumPost, { topic: topic(), tab: "bid", post: fill(db, template("bid"), rates(), { today: today() }) }));
  const readPeriod = (from = "", to = "") => (validDay(from) && validDay(to) && from <= to ? { from, to } : null);
  app.get("/dashboard/forum/billing", (c) => {
    // Two weeks back by default, since the contract pays every two weeks.
    const period = readPeriod(c.req.query("from"), c.req.query("to")) ?? { from: new Date(Date.now() - 13 * 86_400_000).toISOString().slice(0, 10), to: today() };
    return page(c, dash.ForumPost, { topic: topic(), tab: "billing", period, post: fill(db, template("billing"), rates(), { period, today: today() }), unpaid: one<{ n: number }>("SELECT count(*) n FROM jobs WHERE kind = 'lssd' AND paid = 0 AND day BETWEEN ? AND ?", period.from, period.to)!.n });
  });
  app.post("/dashboard/forum/settle", async (c) => {
    const form = await body(c), period = readPeriod(form.from, form.to);
    if (!period) return back(c, "/dashboard/forum/billing", "Pick the dates first.", "bad");
    const { changes } = run("UPDATE jobs SET paid = 1 WHERE kind = 'lssd' AND paid = 0 AND day BETWEEN ? AND ?", period.from, period.to);
    log(c, `Marked ${changes} LSSD tows paid, ${period.from} to ${period.to}`);
    return back(c, `/dashboard/forum/billing?from=${period.from}&to=${period.to}`, `${changes} marked paid.`);
  });
  app.get("/dashboard/forum/templates", (c) => page(c, dash.ForumTemplates, {
    topic: topic(), templates: all<Template>("SELECT * FROM templates ORDER BY id").map((item) => ({ ...item, filled: item.slug ? null : fill(db, item.body, rates(), { today: today() }) })),
  }));
  app.post("/dashboard/forum/templates", async (c) => {
    const form = await body(c), old = form.id ? one<Template>("SELECT * FROM templates WHERE id = ?", form.id) : undefined;
    if (form.id && !old) return c.notFound();
    const original = DEFAULT_TEMPLATES.find((item) => item.slug === old?.slug);
    if (form.remove && old) {
      if (original) run("UPDATE templates SET name = ?, body = ? WHERE id = ?", original.name, original.body, old.id);
      else run("DELETE FROM templates WHERE id = ?", old.id);
      log(c, original ? `Put the original ${original.name} template back` : `Deleted the ${old.name} template`);
      return back(c, "/dashboard/forum/templates", original ? "The original's back." : "Deleted.");
    }
    const text = (form.body ?? "").replace(/\r\n/g, "\n");
    if (!form.name || !text) return back(c, "/dashboard/forum/templates", "A post needs a name and some text.", "bad");
    if (old) run("UPDATE templates SET name = ?, body = ? WHERE id = ?", cut(form.name, 60), cut(text, 20_000), old.id);
    else run("INSERT INTO templates (name, body) VALUES (?,?)", cut(form.name, 60), cut(text, 20_000));
    log(c, `${old ? "Edited" : "Added"} the ${cut(form.name, 60)} template`);
    return back(c, "/dashboard/forum/templates", "Saved.");
  });

  // Fleet
  app.get("/dashboard/fleet", (c) => page(c, dash.Fleet, { vehicles: vehicles() }));
  app.post("/dashboard/fleet", staff, async (c) => {
    const form = await body(c);
    if (!form.model) return back(c, "/dashboard/fleet", "Tell me what model it is.", "bad");
    run("INSERT INTO vehicles (model, plate, owner) VALUES (?,?,?)", cut(form.model, 60), cut(form.plate, 12).toUpperCase(), cut(form.owner, 60));
    log(c, `Added a ${cut(form.model, 60)} to the fleet`);
    return back(c, "/dashboard/fleet", "Added.");
  });
  app.post("/dashboard/fleet/:id{[0-9]+}", staff, async (c) => {
    const form = await body(c), vehicle = one<Vehicle>("SELECT * FROM vehicles WHERE id = ?", id(c));
    if (!vehicle) return c.notFound();
    run("UPDATE vehicles SET status = ?, note = ? WHERE id = ?", form.status! in dash.VEHICLE_STATUS ? form.status : vehicle.status, cut(form.note, 120), vehicle.id);
    log(c, `Updated the ${vehicle.model} ${vehicle.plate}`);
    return back(c, "/dashboard/fleet", "Saved.");
  });
  app.post("/dashboard/fleet/:id{[0-9]+}/delete", staff, (c) => {
    const vehicle = one<Vehicle>("SELECT * FROM vehicles WHERE id = ? AND game_id IS NULL", id(c));
    if (!vehicle) return c.notFound();
    run("DELETE FROM vehicles WHERE id = ?", vehicle.id);
    log(c, `Removed the ${vehicle.model} ${vehicle.plate} from the fleet`);
    return back(c, "/dashboard/fleet", "Removed.");
  });

  // Inbox
  app.get("/dashboard/inbox", (c) => {
    const asked = c.req.query("show") ?? "open", closed = "status IN ('accepted', 'declined')";
    const show = ["open", "application", "booking", "closed"].includes(asked) ? asked : "open";
    const where = show === "closed" ? closed : show === "open" ? `NOT ${closed}` : `kind = '${show}'`;
    return page(c, dash.Inbox, { show, requests: all<Request>(`SELECT * FROM requests WHERE ${where} ORDER BY id DESC LIMIT 200`) });
  });
  const findRequest = (c: Ctx) => one<Request>("SELECT * FROM requests WHERE id = ?", id(c));
  app.get("/dashboard/inbox/:id{[0-9]+}", (c) => {
    const request = findRequest(c);
    return request ? page(c, dash.RequestPage, { request, notes: all("SELECT * FROM request_notes WHERE request_id = ? ORDER BY id", request.id) }) : c.notFound();
  });
  app.post("/dashboard/inbox/:id{[0-9]+}", async (c) => {
    const request = findRequest(c), form = await body(c);
    if (!request) return c.notFound();
    const status = form.status! in pub.REQUEST_STATUS ? (form.status as Request["status"]) : request.status;
    run("UPDATE requests SET status = ?, reply = ? WHERE id = ?", status, cut(form.reply, 2000), request.id);
    log(c, `Set ${request.name}'s ${request.kind} to ${pub.REQUEST_STATUS[status].label}`);
    return back(c, `/dashboard/inbox/${request.id}`, "Saved.");
  });
  app.post("/dashboard/inbox/:id{[0-9]+}/note", async (c) => {
    const request = findRequest(c), form = await body(c);
    if (!request) return c.notFound();
    if (form.body) run("INSERT INTO request_notes (request_id, author, body, at) VALUES (?,?,?,?)", request.id, c.get("viewer")!.name, cut(form.body, 2000), new Date().toISOString());
    return back(c, `/dashboard/inbox/${request.id}`, "Note added.");
  });

  // Settings
  const EDITABLE: SettingKey[] = ["tagline", "phone", "address", "discord", "faction_id", "staff_rank", "admin_rank", "tow_base", "tow_city", "tow_recovery", "tow_cap", "registration", "tow_trucks", "contract_start", "topic_url"];
  const NUMBERS: SettingKey[] = ["staff_rank", "admin_rank", "tow_base", "tow_city", "tow_recovery", "tow_cap"];
  app.get("/dashboard/settings", (c) => page(c, dash.Settings, {
    values: Object.fromEntries(Object.keys(SETTING_DEFAULTS).map((key) => [key, set(key as SettingKey)])) as Record<SettingKey, string>,
    sections: sections(), positions: all<Position>("SELECT * FROM positions ORDER BY position, id"), gtaw: Boolean(config.gtaw), redirect: gtaw.redirectUri(config),
    accounts: all<{ id: number; username: string; characters: string; access: string | null }>("SELECT * FROM accounts ORDER BY username").map((account) => {
      const member = ownMembers(db, JSON.parse(account.characters))[0] ?? null;
      return { id: account.id, username: account.username, access: account.access, member: member?.name ?? null, level: levelFor(db, account.access, member) };
    }),
  }));
  app.post("/dashboard/settings", async (c) => {
    const form = await body(c);
    for (const key of NUMBERS) {
      const value = whole(form[key] ?? "");
      if (value === null) return back(c, "/dashboard/settings", "Ranks and rates have to be plain numbers. Nothing was saved.", "bad");
      form[key] = String(value);
    }
    // Rank 0 would let anybody on the roster run the place.
    if (Number(form.staff_rank) < 1 || Number(form.admin_rank) < Number(form.staff_rank)) return back(c, "/dashboard/settings", "The admin rank has to be at or above the manager rank. Nothing was saved.", "bad");
    if (form.faction_id && !/^\d+$/.test(form.faction_id)) return back(c, "/dashboard/settings", "The faction number is digits only. Nothing was saved.", "bad");
    if (form.discord && !/^https:\/\/\S+$/.test(form.discord)) return back(c, "/dashboard/settings", "The Discord invite has to start with https://. Nothing was saved.", "bad");
    if (form.topic_url && !/^https:\/\/\S+$/.test(form.topic_url)) return back(c, "/dashboard/settings", "The topic link has to start with https://. Nothing was saved.", "bad");
    if (form.contract_start && !validDay(form.contract_start)) return back(c, "/dashboard/settings", "That contract date isn't a real date. Nothing was saved.", "bad");
    const changed = EDITABLE.filter((key) => (form[key] ?? "") !== set(key));
    for (const key of changed) setSetting(db, key, cut(form[key], 200));
    if (changed.length) log(c, `Changed settings: ${changed.join(", ")}`);
    return back(c, "/dashboard/settings", "Saved.");
  });
  /** Reads a form of repeated rows, one list a field. */
  const rows = async (c: Ctx, keys: string[]): Promise<Body[]> => {
    const form = await c.req.formData();
    return form.getAll("id").map((_, index) => Object.fromEntries(["id", ...keys].map((key) => [key, String(form.getAll(key)[index] ?? "").trim()])));
  };
  app.post("/dashboard/settings/sections", async (c) => {
    const list = await rows(c, ["name", "ranks"]);
    db.transaction(() => list.forEach((row, index) => {
      if (row.id && !row.name) run("DELETE FROM sections WHERE id = ?", row.id);
      else if (row.id) run("UPDATE sections SET name = ?, ranks = ? WHERE id = ?", cut(row.name, 40), cut(row.ranks, 300), row.id);
      else if (row.name) run("INSERT INTO sections (name, ranks, position) VALUES (?,?,?)", cut(row.name, 40), cut(row.ranks, 300), index + 1);
    }))();
    log(c, "Changed the roster sections");
    return back(c, "/dashboard/settings", "Sections saved.");
  });
  app.post("/dashboard/settings/positions", async (c) => {
    const list = await rows(c, ["name", "pay", "open", "blurb"]);
    db.transaction(() => list.forEach((row, index) => {
      const values = [cut(row.name, 60), cut(row.pay, 60), row.open === "0" ? 0 : 1, cut(row.blurb, 300)];
      if (row.id && !row.name) run("DELETE FROM positions WHERE id = ?", row.id);
      else if (row.id) run("UPDATE positions SET name = ?, pay = ?, open = ?, blurb = ? WHERE id = ?", ...values, row.id);
      else if (row.name) run("INSERT INTO positions (name, pay, open, blurb, position) VALUES (?,?,?,?,?)", ...values, index + 1);
    }))();
    log(c, "Changed the open jobs");
    return back(c, "/dashboard/settings", "Jobs saved.");
  });
  app.post("/dashboard/settings/access/:id{[0-9]+}", async (c) => {
    const account = one<{ id: number; username: string }>("SELECT id, username FROM accounts WHERE id = ?", id(c)), access = (await body(c)).access ?? "";
    if (!account) return c.notFound();
    if (account.id === c.get("viewer")!.accountId) return back(c, "/dashboard/settings", "You can't change your own access. Ask another admin.", "bad");
    run("UPDATE accounts SET access = ? WHERE id = ?", ["none", "crew", "staff", "admin"].includes(access) ? access : null, account.id);
    log(c, `Set ${account.username}'s access to ${access || "by rank"}`);
    return back(c, "/dashboard/settings", "Access saved.");
  });
  app.get("/dashboard/log", (c) => page(c, dash.AuditLog, { rows: all("SELECT * FROM audit ORDER BY id DESC LIMIT 300") }));
  return app;
}
