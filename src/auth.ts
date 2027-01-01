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

/** Only the owner signs in, with the key or with Discord. */
export function startSession(db: DB, key: string, discordId: string | null = null): string {
  const id = randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
  db.prepare("INSERT INTO sessions (id, owner, discord_id, expires_at) VALUES (?,?,?,?)").run(stored(id, key), discordId ? 0 : 1, discordId, Date.now() + SESSION_DAYS * 86_400_000);
  return id;
}
export const endSession = (db: DB, id: string, key: string): void => void db.prepare("DELETE FROM sessions WHERE id = ?").run(stored(id, key));

/** No letters or numbers that look alike, since these get typed on phones. */
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/** What somebody posts in Discord to show it's them who signed up. It opens nothing. */
export const newCode = (): string => Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join("").replace(/^.{3}/, "$&-");

/** Everybody has one. memberId is the character they play, if the site knows. */
export interface Viewer { manager: boolean; settings: boolean; memberId: number | null }
export function readViewer(db: DB, id: string | undefined, key: string, ownerDiscordId: string | null): Viewer {
  const row = id ? db.prepare("SELECT owner, discord_id FROM sessions WHERE id = ? AND expires_at > ?").get(stored(id, key), Date.now()) as { owner: number; discord_id: string | null } | undefined : undefined;
  const byKey = Boolean(row?.owner), byDiscord = ownerDiscordId !== null && row?.discord_id === ownerDiscordId;
  return { manager: byKey || byDiscord, settings: ownerDiscordId ? byDiscord : byKey, memberId: null };
}
