import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getSetting, type DB, type Member } from "./db.js";

export const SESSION_DAYS = 14;
export const CREW = 1, STAFF = 2, ADMIN = 3;
export const LEVELS = { none: 0, crew: CREW, staff: STAFF, admin: ADMIN } as const;
export type LevelName = keyof typeof LEVELS;

export interface Viewer {
  sessionId: string;
  accountId: number | null;
  name: string;
  characters: { id: number; name: string }[];
  /** Their highest-ranked character on the roster, if they have one. */
  member: Member | null;
  level: number;
  owner: boolean;
}

export const newToken = (): string => randomBytes(32).toString("base64url");
const digest = (text: string) => createHash("sha256").update(text).digest();
export const sameSecret = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b));
/** Sessions are stored hashed, so a copy of the database can't sign anybody in. */
const stored = (id: string): string => digest(id).toString("hex");

export function startSession(db: DB, accountId: number | null, owner = false): string {
  const id = newToken();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
  db.prepare("INSERT INTO sessions (id, account_id, owner, expires_at) VALUES (?,?,?,?)").run(stored(id), accountId, owner ? 1 : 0, Date.now() + SESSION_DAYS * 86_400_000);
  return id;
}
export const endSession = (db: DB, id: string): void => void db.prepare("DELETE FROM sessions WHERE id = ?").run(stored(id));

/** Every one of an account's characters still on the roster, highest rank first. */
export function ownMembers(db: DB, characters: { id: number }[]): Member[] {
  if (characters.length === 0) return [];
  return db.prepare(`SELECT * FROM members WHERE left_at IS NULL AND char_id IN (${characters.map(() => "?").join(",")}) ORDER BY rank DESC`)
    .all(...characters.map((character) => character.id)) as Member[];
}

/** Worked out fresh on each request, so leaving the faction shuts the door. */
export function levelFor(db: DB, access: string | null, member: Member | null): number {
  if (access && access in LEVELS) return LEVELS[access as LevelName];
  if (!member) return 0;
  if (member.rank >= Number(getSetting(db, "admin_rank"))) return ADMIN;
  if (member.rank >= Number(getSetting(db, "staff_rank"))) return STAFF;
  return CREW;
}

export function readViewer(db: DB, sessionId: string | undefined, ownerKeySet: boolean): Viewer | null {
  if (!sessionId) return null;
  const row = db.prepare("SELECT s.owner, s.account_id, a.username, a.characters, a.access FROM sessions s LEFT JOIN accounts a ON a.id = s.account_id WHERE s.id = ? AND s.expires_at > ?")
    .get(stored(sessionId), Date.now()) as { owner: number; account_id: number | null; username: string | null; characters: string | null; access: string | null } | undefined;
  if (!row) return null;
  // Clearing OWNER_KEY has to end the sessions it opened, too.
  const owner = Boolean(row.owner) && ownerKeySet;
  if (row.account_id === null && !owner) return null;
  const characters = JSON.parse(row.characters ?? "[]") as { id: number; name: string }[];
  const member = ownMembers(db, characters)[0] ?? null;
  return {
    sessionId, accountId: row.account_id, characters, member, owner,
    name: member?.name ?? row.username ?? "Owner",
    level: owner ? ADMIN : levelFor(db, row.access, member),
  };
}
