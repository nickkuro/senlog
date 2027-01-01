import type { DB, Member, Section } from "./db.js";

export const splitList = (text: string): string[] =>
  text.split(",").map((part) => part.trim()).filter(Boolean);

/**
 * Which section somebody shows up in. A section picked by hand always wins, so
 * renaming the in-game ranks can't empty the roster. After that it's the first
 * section whose words turn up in their rank name.
 */
export function sectionFor(member: Pick<Member, "section_id" | "rank_name">, sections: Section[]): Section | null {
  if (member.section_id) {
    const pinned = sections.find((section) => section.id === member.section_id);
    if (pinned) return pinned;
  }
  const rank = member.rank_name.toLowerCase();
  // Whole words, so "HR" can't match in the middle of something else. "Tow"
  // still has to reach "Towing", so only the start of the word is pinned.
  const hit = (word: string) =>
    new RegExp(`(^|[^a-z0-9])${word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(rank);
  return sections.find((section) => splitList(section.ranks).some(hit)) ?? null;
}

export function groupRoster(members: Member[], sections: Section[]): { section: Section | null; members: Member[] }[] {
  const groups: { section: Section | null; members: Member[] }[] = [...sections.map((section) => ({ section, members: [] as Member[] })), { section: null, members: [] }];
  for (const member of members) {
    const section = sectionFor(member, sections);
    groups.find((group) => group.section === section)!.members.push(member);
  }
  for (const group of groups) group.members.sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
  return groups.filter((group) => group.members.length > 0);
}

export interface GameMember { character_id: number; character_name: string; rank: number; rank_name: string; user_id: number | null; abas?: number | null }
export interface GameVehicle {
  id: number; plate?: string | null; model?: string | null; model_name?: string | null; distance_driven?: number | null;
  last_maintenance_distance?: number | null; owner_name?: string | null; business_name?: string | null;
}
export interface SyncResult { added: number; left: number; changed: number; vehicles: number | null }

const history = (db: DB, id: number, name: string, kind: string, detail: string, at: string) =>
  db.prepare("INSERT INTO member_history (member_id, name, kind, detail, at) VALUES (?,?,?,?,?)").run(id, name, kind, detail, at);

/**
 * Brings the roster and fleet in line with the game. Only what the game owns is
 * overwritten: titles, sections, statuses and notes set here are left alone.
 */
export function applySync(db: DB, incoming: GameMember[], vehicles: GameVehicle[] | null): SyncResult {
  // An empty list is GTA World having a bad day, not the whole crew quitting.
  if (incoming.length === 0) throw new Error("GTA World sent back an empty member list, so nothing was changed.");
  const now = new Date().toISOString();
  const result: SyncResult = { added: 0, left: 0, changed: 0, vehicles: null };

  // The game can list a character twice. The higher rank is the real one.
  const byId = new Map<number, GameMember>();
  for (const member of incoming) {
    const seen = byId.get(member.character_id);
    if (!seen || member.rank > seen.rank) byId.set(member.character_id, member);
  }
  // Somebody's highest-ranked character is their main. The rest are alts.
  const mains = new Map<number, GameMember>();
  for (const member of byId.values()) {
    if (member.user_id === null) continue;
    const main = mains.get(member.user_id);
    if (!main || member.rank > main.rank || (member.rank === main.rank && member.character_id > main.character_id)) mains.set(member.user_id, member);
  }

  db.transaction(() => {
    const current = db.prepare("SELECT * FROM members").all() as Member[];
    for (const member of byId.values()) {
      const alt = member.user_id !== null && mains.get(member.user_id) !== member ? 1 : 0;
      // Somebody typed in by hand is the same person once the game lists them.
      const known =
        current.find((row) => row.char_id === member.character_id) ??
        current.find((row) => row.char_id === null && row.name.toLowerCase() === member.character_name.toLowerCase());
      if (!known) {
        const id = Number(db.prepare("INSERT INTO members (char_id, user_id, name, rank_name, rank, abas, is_alt, joined_at) VALUES (?,?,?,?,?,?,?,?)")
          .run(member.character_id, member.user_id, member.character_name, member.rank_name, member.rank, member.abas ?? null, alt, now).lastInsertRowid);
        history(db, id, member.character_name, "joined", member.rank_name, now);
        result.added++;
        continue;
      }
      if (known.left_at) {
        history(db, known.id, member.character_name, "rejoined", member.rank_name, now);
        result.added++;
      }
      if (known.name !== member.character_name) history(db, known.id, member.character_name, "renamed", `Was ${known.name}`, now);
      if (known.rank_name !== member.rank_name) history(db, known.id, member.character_name, "rank", `${known.rank_name || "No rank"} to ${member.rank_name || "no rank"}`, now);
      if (known.name !== member.character_name || known.rank_name !== member.rank_name) result.changed++;
      db.prepare("UPDATE members SET char_id=?, user_id=?, name=?, rank_name=?, rank=?, abas=?, is_alt=?, left_at=NULL WHERE id=?")
        .run(member.character_id, member.user_id, member.character_name, member.rank_name, member.rank, member.abas ?? null, alt, known.id);
    }
    for (const row of current) {
      if (row.char_id === null || row.left_at || byId.has(row.char_id)) continue;
      db.prepare("UPDATE members SET left_at=? WHERE id=?").run(now, row.id);
      history(db, row.id, row.name, "left", row.rank_name, now);
      result.left++;
    }

    if (vehicles) {
      const seen = new Set<number>();
      for (const vehicle of vehicles) {
        if (seen.has(vehicle.id)) continue;
        seen.add(vehicle.id);
        const values = [vehicle.plate ?? "", vehicle.model_name || vehicle.model || "Unknown", vehicle.owner_name || vehicle.business_name || "", vehicle.distance_driven ?? null, vehicle.last_maintenance_distance ?? null];
        // The same goes for a truck typed in by hand, matched by its plate.
        const known = db.prepare("SELECT id FROM vehicles WHERE game_id = ? OR (game_id IS NULL AND plate <> '' AND plate = ? COLLATE NOCASE) ORDER BY game_id IS NULL").get(vehicle.id, vehicle.plate ?? "") as { id: number } | undefined;
        if (known) db.prepare("UPDATE vehicles SET plate=?, model=?, owner=?, distance=?, serviced_at_distance=?, gone_at=NULL, game_id=? WHERE id=?").run(...values, vehicle.id, known.id);
        else db.prepare("INSERT INTO vehicles (plate, model, owner, distance, serviced_at_distance, game_id) VALUES (?,?,?,?,?,?)").run(...values, vehicle.id);
      }
      for (const row of db.prepare("SELECT id, game_id FROM vehicles WHERE game_id IS NOT NULL AND gone_at IS NULL").all() as { id: number; game_id: number }[]) {
        if (!seen.has(row.game_id)) db.prepare("UPDATE vehicles SET gone_at=? WHERE id=?").run(now, row.id);
      }
      result.vehicles = seen.size;
    }
  })();
  return result;
}

/** Adds people from a pasted list, one a line: name, rank, rank number. */
export function importMembers(db: DB, text: string): { added: number; updated: number; skipped: string[] } {
  const now = new Date().toISOString();
  const result = { added: 0, updated: 0, skipped: [] as string[] };
  db.transaction(() => {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [name = "", rankName = "", rank = "0"] = line.split(/\t|,|\|/).map((part) => part.trim());
      const number = Number(rank || 0);
      if (!/^\p{L}[\p{L}' _-]*$/u.test(name) || !Number.isInteger(number) || number < 0) {
        result.skipped.push(line.trim());
        continue;
      }
      const clean = name.replaceAll("_", " ");
      const known = db.prepare("SELECT id FROM members WHERE name = ? COLLATE NOCASE AND left_at IS NULL").get(clean) as { id: number } | undefined;
      if (known) {
        db.prepare("UPDATE members SET rank_name=?, rank=? WHERE id=?").run(rankName, number, known.id);
        result.updated++;
      } else {
        const id = Number(db.prepare("INSERT INTO members (name, rank_name, rank, joined_at) VALUES (?,?,?,?)").run(clean, rankName, number, now).lastInsertRowid);
        history(db, id, clean, "joined", rankName, now);
        result.added++;
      }
    }
  })();
  return result;
}
