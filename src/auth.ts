import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { DB } from "./db.js";

export const SESSION_DAYS = 14;

const digest = (text: string) => createHash("sha256").update(text).digest();
export const sameSecret = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b));
/**
 * Sessions are stored hashed, so a copy of the database can't sign anybody in.
 * The key is part of the hash, so changing it signs everybody out.
 */
const stored = (id: string, key: string): string => digest(`${id}:${key}`).toString("hex");

export function startSession(db: DB, key: string): string {
  const id = randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
  db.prepare("INSERT INTO sessions (id, owner, expires_at) VALUES (?,1,?)").run(stored(id, key), Date.now() + SESSION_DAYS * 86_400_000);
  return id;
}
export const endSession = (db: DB, id: string, key: string): void => void db.prepare("DELETE FROM sessions WHERE id = ?").run(stored(id, key));
export const signedIn = (db: DB, id: string | undefined, key: string): boolean =>
  Boolean(id && db.prepare("SELECT 1 FROM sessions WHERE id = ? AND owner = 1 AND expires_at > ?").get(stored(id, key), Date.now()));
