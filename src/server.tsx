import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { FC } from "hono/jsx";
import { LOGO } from "./art.js";
import { SESSION_DAYS, endSession, sameSecret, signedIn, startSession } from "./auth.js";
import type { Config } from "./config.js";
import { SETTING_DEFAULTS, getSetting, setSetting, type DB, type Driver, type Job, type SettingKey } from "./db.js";
import { DEFAULT_TEMPLATES, fill, type Template } from "./forum.js";
import { lssdBill, money, type TowRates } from "./jobs.js";
import * as views from "./views.js";
import type { Flash, Shell } from "./views.js";

const ASSETS = fileURLToPath(new URL("../assets/", import.meta.url));
const TYPES: Record<string, string> = { ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const CSP = "default-src 'none'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

type Env = { Variables: { signedIn: boolean } };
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
    return { path: c.req.path, signedIn: c.get("signedIn") ?? false, flash, version };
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
    c.set("signedIn", signedIn(db, getCookie(c, COOKIE), key));
    // A form on somebody else's site can't act for whoever's signed in here.
    if (c.req.method === "POST" && c.req.header("origin") !== origin) return message(c, 403, "That didn't come from here", "Go back, reload the page and try again.");
    return next();
  });

  // ---- Signing in -------------------------------------------------------
  app.get("/owner", (c) => c.redirect("/", 303));
  app.post("/owner", async (c) => {
    if (tooMany(c)) return page(c, views.SignIn, { problem: "Too many tries. Wait 15 minutes." }, 429);
    if (!sameSecret((await body(c)).key ?? "", key)) return page(c, views.SignIn, { problem: "That's not the key." }, 403);
    setCookie(c, COOKIE, startSession(db, key), { ...cookie, maxAge: SESSION_DAYS * 86_400 });
    return c.redirect("/", 303);
  });
  // Nothing past here is for strangers.
  app.use(async (c, next) => {
    if (c.get("signedIn")) return next();
    return c.req.path === "/" ? page(c, views.SignIn, { problem: null }) : c.redirect("/", 303);
  });
  app.post("/signout", (c) => {
    endSession(db, getCookie(c, COOKIE)!, key);
    deleteCookie(c, COOKIE, { path: "/", secure });
    return c.redirect("/", 303);
  });
  app.get("/dashboard/*", (c) => c.redirect("/", 303));

  // ---- Tow reports ------------------------------------------------------
  const TOWS = "SELECT jobs.*, members.name member_name FROM jobs LEFT JOIN members ON members.id = jobs.member_id WHERE kind = 'lssd'";
  const format = (slug: string): string => one<Template>("SELECT * FROM templates WHERE slug = ?", slug)!.body;
  const find = (c: Ctx) => one<Job>(`${TOWS} AND jobs.id = ?`, Number(c.req.param("id")));
  const drivers = (keep: number | null = null) => all<Driver>("SELECT * FROM members WHERE left_at IS NULL OR id = ? ORDER BY name COLLATE NOCASE", keep);

  app.get("/", (c) => {
    const total = one<{ n: number }>("SELECT count(*) n FROM jobs WHERE kind = 'lssd' AND posted = 1")!.n;
    return page(c, views.Tows, {
      topic: set("topic_url"), total, drivers: drivers().length,
      waiting: all<Job>(`${TOWS} AND posted = 0 ORDER BY day DESC, jobs.id DESC`).map((job) => ({ job, post: fill(db, format("call"), rates(), { job, today: isoDay() }) })),
      posted: all<Job>(`${TOWS} AND posted = 1 ORDER BY day DESC, jobs.id DESC LIMIT ?`, c.req.query("all") ? -1 : 30),
      unpaid: one<{ n: number }>("SELECT coalesce(sum(amount), 0) n FROM jobs WHERE kind = 'lssd' AND paid = 0")!.n,
    });
  });
  /** What's been typed before, newest first, so it only needs typing once. */
  const used = (column: "place_from" | "place_to" | "detail" | "deputy") => all<{ value: string }>(`SELECT ${column} value FROM jobs WHERE kind = 'lssd' AND ${column} <> '' GROUP BY ${column} ORDER BY max(id) DESC LIMIT 30`).map((row) => row.value);
  const towForm = (c: Ctx, job: Partial<Job>, problem: string | null = null) => page(c, views.TowForm, {
    job, problem, rates: rates(), drivers: drivers(job.member_id), used: { places: used("place_from"), yards: used("place_to"), services: used("detail"), deputies: used("deputy") },
  }, problem ? 400 : 200);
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
  app.get("/tows/new", (c) => {
    const last = one<Job>(`${TOWS} ORDER BY jobs.id DESC LIMIT 1`);
    return towForm(c, { day: isoDay(), member_id: drivers().some((driver) => driver.id === last?.member_id) ? last!.member_id : null, place_to: last?.place_to ?? "" });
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
    if (problem) return towForm(c, { ...job, id: old.id, posted: old.posted }, problem);
    run(`UPDATE jobs SET ${COLUMNS.map((name) => `${name} = ?`).join(", ")} WHERE id = ?`, ...COLUMNS.map((name) => job[name]), old.id);
    return back(c, "/", old.posted ? "Saved. The post on the forum won't change by itself." : "Saved.");
  });
  app.post("/tows/:id{[0-9]+}/posted", (c) => {
    const job = find(c);
    if (!job) return c.notFound();
    run("UPDATE jobs SET posted = ? WHERE id = ?", job.posted ? 0 : 1, job.id);
    return back(c, "/", job.posted ? "Back on the list to post." : "Marked as posted.");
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
  app.get("/drivers", (c) => page(c, views.Drivers, { drivers: drivers() }));
  app.post("/drivers", async (c) => {
    const form = await c.req.formData();
    const list = form.getAll("id").map((_, index) => Object.fromEntries(["id", "name", "phone", "email", "forum", "sd_role"].map((name) => [name, String(form.getAll(name)[index] ?? "").trim()])));
    if (list.some((row) => !row.name && (row.id || row.phone || row.email || row.forum))) return back(c, "/drivers", "Every driver needs a name. Nothing was saved.", "bad");
    if (list.filter((row) => row.name && row.sd_role === "owner").length > 1) return back(c, "/drivers", "There can only be one registered owner. Nothing was saved.", "bad");
    db.transaction(() => list.filter((row) => row.name).forEach((row) => {
      const values = [cut(row.name, 60), cut(row.phone, 20), cut(row.email, 80), cut(row.forum, 60), ["owner", "manager", "employee"].includes(row.sd_role!) ? row.sd_role : ""];
      if (row.id) run("UPDATE members SET name = ?, phone = ?, email = ?, forum = ?, sd_role = ? WHERE id = ?", ...values, row.id);
      else run("INSERT INTO members (name, phone, email, forum, sd_role, joined_at) VALUES (?,?,?,?,?,?)", ...values, new Date().toISOString());
    }))();
    return back(c, "/drivers", "Saved.");
  });
  // Kept in the database, so their old tows still have a name on them.
  app.post("/drivers/:id{[0-9]+}/remove", (c) => {
    const { changes } = run("UPDATE members SET left_at = ? WHERE id = ? AND left_at IS NULL", new Date().toISOString(), Number(c.req.param("id")));
    return changes ? back(c, "/drivers", "Removed. Their old tows keep their name.") : c.notFound();
  });

  // ---- Settings ---------------------------------------------------------
  const KEYS = Object.keys(SETTING_DEFAULTS) as SettingKey[];
  app.get("/settings", (c) => page(c, views.Settings, {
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
    for (const name of KEYS) setSetting(db, name, cut(form[name], 200));
    return back(c, "/settings", "Saved.");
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
