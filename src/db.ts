import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_TEMPLATES } from "./forum.js";

export type DB = Database.Database;

/**
 * Earlier versions of the site had more tables and columns. They're left where
 * they are, so an older database keeps everything that was saved in it.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', forum TEXT NOT NULL DEFAULT '',
  sd_role TEXT NOT NULL DEFAULT '', joined_at TEXT NOT NULL, left_at TEXT
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, day TEXT NOT NULL, member_id INTEGER REFERENCES members(id),
  client TEXT NOT NULL DEFAULT '', place_from TEXT NOT NULL DEFAULT '',
  place_to TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL DEFAULT 0,
  city INTEGER NOT NULL DEFAULT 0, recovery INTEGER NOT NULL DEFAULT 0, target TEXT NOT NULL DEFAULT '',
  deputy TEXT NOT NULL DEFAULT '', paid INTEGER NOT NULL DEFAULT 0, posted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS templates (id INTEGER PRIMARY KEY, slug TEXT UNIQUE, name TEXT NOT NULL, body TEXT NOT NULL);
-- Everybody who's signed in with Discord, so a manager can pick who they are.
CREATE TABLE IF NOT EXISTS discord_accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL, seen_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS vehicle_requests (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, member_id INTEGER NOT NULL REFERENCES members(id),
  vehicle TEXT NOT NULL, plate TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0,
  channel_id TEXT NOT NULL DEFAULT '', message_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, owner INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL);
`;

/** Columns added since a database might have been made. */
const ADDED: [table: string, column: string, type: string][] = [
  ["members", "discord_id", "TEXT NOT NULL DEFAULT ''"],
  ["members", "self_added", "INTEGER NOT NULL DEFAULT 0"],
  // A hash of the code a driver signs in with, if they've been given one.
  ["members", "login_code", "TEXT NOT NULL DEFAULT ''"],
  ["sessions", "discord_id", "TEXT"],
  ["sessions", "member_id", "INTEGER"],
  ["jobs", "review", "TEXT NOT NULL DEFAULT ''"],
  ["jobs", "review_note", "TEXT NOT NULL DEFAULT ''"],
];

/** owner_member is the character whoever holds the manager key plays. It's picked on the Drivers page. */
export const SETTING_DEFAULTS = { owner_member: "", tow_base: "3000", tow_city: "0", tow_recovery: "0", tow_cap: "4000", contract_start: "", topic_url: "", channel_id: "", role_signin: "Truck Driver", role_tow: "Tow Truck Driver" } as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;

export function openDatabase(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  for (const [table, column, type] of ADDED) {
    const columns = db.pragma(`table_info(${table})`) as { name: string }[];
    if (!columns.some((item) => item.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  const template = db.prepare("INSERT OR IGNORE INTO templates (slug, name, body) VALUES (?,?,?)");
  for (const item of DEFAULT_TEMPLATES) template.run(item.slug, item.name, item.body);
  return db;
}

export function getSetting(db: DB, key: SettingKey): string {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? SETTING_DEFAULTS[key];
}
export function setSetting(db: DB, key: SettingKey, value: string): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export interface Driver { id: number; name: string; phone: string; email: string; forum: string; sd_role: "" | "owner" | "manager" | "employee"; discord_id: string; self_added: number; login_code: string; left_at: string | null }
/** One contract tow. */
export interface Job {
  id: number; day: string; member_id: number | null; place_from: string; place_to: string; detail: string; amount: number;
  city: number; recovery: number; target: string; deputy: string; paid: number; posted: number;
  /** "sent" is back with the driver for edits. "fixed" is back from them. */
  review: "" | "sent" | "fixed"; review_note: string;
  member_name?: string | null; 
  /** Whether the driver has a way to sign in and see it. */
  can_open?: number;
}
export interface VehicleRequest {
  id: number; kind: "maintenance" | "insurance" | "both"; member_id: number; vehicle: string; plate: string; note: string; done: number;
  /** Where the bot posted it. Blank if it hasn't been. */
  channel_id: string; message_id: string; created_at: string; member_name: string; discord_id: string;
}
