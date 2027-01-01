import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { DB } from "./db.js";

export const SESSION_DAYS = 14;

const digest = (text: string) => createHash("sha256").update(text).digest();
export const sameSecret = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b));
/**
 * Sessions are stored hashed, so a copy of the database can't sign anybody in.
 * The key is part of the hash, so changing it signs everybody out.
 */
const stored = (id: string, key: string): string => digest(`${id}:${key}`).toString("hex");

/** A driver signs in with Discord or a code. With neither named, it's a manager's session. */
export interface DriverLogin { discordId?: string; memberId?: number }
export function startSession(db: DB, key: string, driver: DriverLogin | null = null): string {
  const id = randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
  db.prepare("INSERT INTO sessions (id, owner, discord_id, member_id, expires_at) VALUES (?,?,?,?,?)").run(stored(id, key), driver ? 0 : 1, driver?.discordId ?? null, driver?.memberId ?? null, Date.now() + SESSION_DAYS * 86_400_000);
  return id;
}
export const endSession = (db: DB, id: string, key: string): void => void db.prepare("DELETE FROM sessions WHERE id = ?").run(stored(id, key));
// ---- Driver codes -------------------------------------------------------
/** No letters or numbers that look alike, since these get typed on phones. */
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const codeHash = (code: string): string => digest(code.toUpperCase().replace(/[^A-Z0-9]/g, "")).toString("hex");
/** Gives a driver a new code. The old one, and whoever's signed in with it, stops working. */
export function newCode(db: DB, memberId: number): string {
  const code = Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join("").replace(/(.{4})(?=.)/g, "$1-");
  dropCode(db, memberId, codeHash(code));
  return code;
}
export function dropCode(db: DB, memberId: number, next = ""): void {
  db.transaction(() => {
    db.prepare("UPDATE members SET login_code = ? WHERE id = ?").run(next, memberId);
    db.prepare("DELETE FROM sessions WHERE member_id = ?").run(memberId);
  })();
}
export const whoseCode = (db: DB, code: string): number | null =>
  (db.prepare("SELECT id FROM members WHERE login_code = ? AND left_at IS NULL").get(codeHash(code)) as { id: number } | undefined)?.id ?? null;

/** memberId is the character they play, if the site knows. */
export interface Viewer { manager: boolean; settings: boolean; discordId: string | null; memberId: number | null }
export function readViewer(db: DB, id: string | undefined, key: string, ownerDiscordId: string | null): Viewer | null {
  const row = id ? db.prepare("SELECT s.owner, s.discord_id, m.id member_id FROM sessions s LEFT JOIN members m ON m.id = s.member_id AND m.left_at IS NULL AND m.login_code <> '' WHERE s.id = ? AND s.expires_at > ?").get(stored(id, key), Date.now()) as { owner: number; discord_id: string | null; member_id: number | null } | undefined : undefined;
  if (!row || (!row.owner && !row.discord_id && !row.member_id)) return null;
  const owner = ownerDiscordId !== null && row.discord_id === ownerDiscordId;
  return { manager: owner || Boolean(row.owner), settings: ownerDiscordId ? owner : Boolean(row.owner), discordId: row.discord_id, memberId: row.member_id };
}
