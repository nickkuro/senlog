import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_TEMPLATES } from "./forum.js";

export type DB = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, blurb TEXT NOT NULL DEFAULT '',
  ranks TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY, char_id INTEGER UNIQUE, user_id INTEGER,
  name TEXT NOT NULL, rank_name TEXT NOT NULL DEFAULT '', rank INTEGER NOT NULL DEFAULT 0,
  abas REAL, is_alt INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', forum TEXT NOT NULL DEFAULT '',
  sd_role TEXT NOT NULL DEFAULT '', callsign TEXT NOT NULL DEFAULT '',
  section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active', hidden INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
  joined_at TEXT NOT NULL, left_at TEXT
);
CREATE TABLE IF NOT EXISTS member_history (
  id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  name TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY, game_id INTEGER UNIQUE, plate TEXT NOT NULL DEFAULT '', model TEXT NOT NULL,
  owner TEXT NOT NULL DEFAULT '', distance REAL, serviced_at_distance REAL,
  status TEXT NOT NULL DEFAULT 'ready', note TEXT NOT NULL DEFAULT '', gone_at TEXT
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, day TEXT NOT NULL, member_id INTEGER REFERENCES members(id),
  vehicle TEXT NOT NULL DEFAULT '', client TEXT NOT NULL DEFAULT '', place_from TEXT NOT NULL DEFAULT '',
  place_to TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL DEFAULT 0,
  city INTEGER NOT NULL DEFAULT 0, recovery INTEGER NOT NULL DEFAULT 0, target TEXT NOT NULL DEFAULT '',
  deputy TEXT NOT NULL DEFAULT '', paid INTEGER NOT NULL DEFAULT 0, posted INTEGER NOT NULL DEFAULT 0,
  account_id INTEGER, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_day ON jobs(day);
CREATE TABLE IF NOT EXISTS templates (id INTEGER PRIMARY KEY, slug TEXT UNIQUE, name TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, blurb TEXT NOT NULL DEFAULT '', pay TEXT NOT NULL DEFAULT '',
  open INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL, subject TEXT NOT NULL,
  answers TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', account_id INTEGER, reply TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS request_notes (
  id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  author TEXT NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL, characters TEXT NOT NULL DEFAULT '[]',
  access TEXT, seen_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
  owner INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, who TEXT NOT NULL, what TEXT NOT NULL
);
`;

export const SETTING_DEFAULTS = {
  tagline: "Trucking, towing and air freight out of Sandy Shores",
  phone: "",
  address: "Joshua Road, Sandy Shores",
  discord: "",
  faction_id: "",
  staff_rank: "12",
  admin_rank: "14",
  tow_base: "3000",
  tow_city: "0",
  tow_recovery: "0",
  tow_cap: "4000",
  registration: "",
  contract_start: "",
  tow_trucks: "",
  topic_url: "",
  last_sync: "",
} as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;

export function openDatabase(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  seed(db);
  return db;
}

/** What a fresh install starts with. Never runs again, so edits are safe. */
function seed(db: DB): void {
  if (getSetting(db, "seeded" as SettingKey)) return;
  const section = db.prepare("INSERT INTO sections (name, blurb, ranks, position) VALUES (?,?,?,?)");
  section.run("Leadership", "Runs the company.", "Director", 1);
  section.run("Trucking", "Freight around the county.", "Truck, Driver", 2);
  section.run("Towing", "Recovery and county tows.", "Tow", 3);
  section.run("Air", "Flying out of Sandy airfield.", "Pilot, Aviation", 4);
  section.run("Office", "Hiring, crew and paperwork.", "HR, Human Resources, Dispatch", 5);
  const template = db.prepare("INSERT INTO templates (slug, name, body) VALUES (?,?,?)");
  for (const item of DEFAULT_TEMPLATES) template.run(item.slug, item.name, item.body);
  const position = db.prepare("INSERT INTO positions (name, blurb, position) VALUES (?,?,?)");
  position.run("Truck Driver", "Haul freight around Blaine County. You'll need a CDL.", 1);
  position.run("Tow Operator", "Breakdowns, wrecks and recoveries, plus calls from the county.", 2);
  position.run("Human Resources", "Bring people in, get them settled and keep the roster straight.", 3);
  setSetting(db, "seeded" as SettingKey, "1");
}

export function getSetting(db: DB, key: SettingKey): string {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? SETTING_DEFAULTS[key] ?? "";
}
export function setSetting(db: DB, key: SettingKey, value: string): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
export function audit(db: DB, who: string, what: string): void {
  db.prepare("INSERT INTO audit (at, who, what) VALUES (?,?,?)").run(new Date().toISOString(), who, what);
}

export interface Section { id: number; name: string; blurb: string; ranks: string; position: number }
export interface Member {
  id: number; char_id: number | null; user_id: number | null; name: string; rank_name: string; rank: number;
  abas: number | null; is_alt: number; title: string; phone: string; email: string; forum: string; sd_role: "" | "owner" | "manager" | "employee"; callsign: string; section_id: number | null;
  status: "active" | "leave" | "inactive"; hidden: number; notes: string; joined_at: string; left_at: string | null;
}
export interface Vehicle {
  id: number; game_id: number | null; plate: string; model: string; owner: string; distance: number | null;
  serviced_at_distance: number | null; status: "ready" | "shop" | "parked"; note: string; gone_at: string | null;
}
export type JobKind = "trucking" | "towing" | "lssd" | "air";
export interface Job {
  id: number; kind: JobKind; day: string; member_id: number | null; vehicle: string; client: string;
  place_from: string; place_to: string; detail: string; amount: number; city: number; recovery: number;
  target: string; deputy: string; paid: number; posted: number; account_id: number | null; created_at: string; member_name?: string | null;
}
export interface Position { id: number; name: string; blurb: string; pay: string; open: number; position: number }
export type RequestStatus = "new" | "reviewing" | "interview" | "accepted" | "declined";
export interface Request {
  id: number; kind: "application" | "booking"; name: string; phone: string; subject: string; answers: string;
  status: RequestStatus; account_id: number | null; reply: string; created_at: string;
}
