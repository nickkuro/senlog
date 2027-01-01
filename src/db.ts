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
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, owner INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL);
`;

export const SETTING_DEFAULTS = { tow_base: "3000", tow_city: "0", tow_recovery: "0", tow_cap: "4000", contract_start: "", topic_url: "" } as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;

export function openDatabase(path: string): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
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

export interface Driver { id: number; name: string; phone: string; email: string; forum: string; sd_role: "" | "owner" | "manager" | "employee"; left_at: string | null }
/** One contract tow. */
export interface Job {
  id: number; day: string; member_id: number | null; place_from: string; place_to: string; detail: string; amount: number;
  city: number; recovery: number; target: string; deputy: string; paid: number; posted: number; member_name?: string | null;
}
