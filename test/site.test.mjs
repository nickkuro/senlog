import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../dist/config.js";
import { DEFAULT_TEMPLATES, fill, monthsBetween } from "../dist/forum.js";
import { lssdBill } from "../dist/jobs.js";
import { applySync, groupRoster, importMembers } from "../dist/roster.js";
import { safePath } from "../dist/server.js";
import { site } from "./helpers.mjs";

const RATES = { base: 3000, city: 1000, recovery: 500, cap: 4000 };
const person = (character_id, character_name, rank, rank_name, user_id = character_id) => ({ character_id, character_name, rank, rank_name, user_id, abas: 1.5 });
const names = (db) => db.prepare("SELECT name FROM members WHERE left_at IS NULL ORDER BY name").all().map((row) => row.name);

test("contract tows bill the base plus extras, held at the cap", () => {
  assert.equal(lssdBill(RATES, false, false), 3000);
  assert.equal(lssdBill(RATES, false, true), 3500);
  assert.equal(lssdBill(RATES, true, true), 4000);
});

test("sync adds, renames, removes, brings back and flags alts", () => {
  const { db } = site();
  importMembers(db, "Ann Main, Driver, 2");
  db.prepare("UPDATE members SET title = 'Lead' WHERE name = 'Ann Main'").run();
  let result = applySync(db, [person(1, "Ann Main", 5, "Truck Driver", 9), person(1, "Ann Main", 1, "Trainee", 9), person(2, "Ann Other", 2, "Towing Operator", 9), person(3, "Bo Tow", 3, "Towing Operator")], [{ id: 7, model: "flatbed", plate: "ABC" }]);
  assert.deepEqual(result, { added: 2, left: 0, changed: 1, vehicles: 1 });
  const ann = db.prepare("SELECT * FROM members WHERE char_id = 1").get();
  assert.equal(ann.title, "Lead"); assert.equal(ann.rank, 5); assert.equal(ann.is_alt, 0);
  assert.equal(db.prepare("SELECT is_alt FROM members WHERE char_id = 2").get().is_alt, 1);
  result = applySync(db, [person(1, "Ann Married", 5, "Truck Driver", 9)], null);
  assert.equal(result.left, 2);
  assert.deepEqual(names(db), ["Ann Married"]);
  assert.equal(applySync(db, [person(1, "Ann Married", 5, "Truck Driver", 9), person(3, "Bo Tow", 3, "Towing Operator")], []).added, 1);
  assert.throws(() => applySync(db, [], null), /empty member list/);
  assert.equal(names(db).length, 2);
  assert.equal(db.prepare("SELECT count(*) n FROM vehicles WHERE gone_at IS NULL").get().n, 0);
});

test("roster sections follow the rank, and a hand-picked one wins", () => {
  const { db } = site();
  importMembers(db, "Al Boss, Managing Director, 15\nBea Tow\tTowing Operator\t4\nCy Haul, Paygrade II, 2\n12 bad line");
  const sections = db.prepare("SELECT * FROM sections ORDER BY position").all();
  const shape = () => Object.fromEntries(groupRoster(db.prepare("SELECT * FROM members").all(), sections).map((group) => [group.section?.name ?? "none", group.members.map((member) => member.name)]));
  assert.deepEqual(shape(), { Leadership: ["Al Boss"], Towing: ["Bea Tow"], none: ["Cy Haul"] });
  db.prepare("UPDATE members SET section_id = 2 WHERE name = 'Cy Haul'").run();
  assert.deepEqual(shape().Trucking, ["Cy Haul"]);
});

test("forum posts fill in, flag gaps and can't be broken by brackets", () => {
  const { db } = site();
  importMembers(db, "Al Boss, Managing Director, 15\nBea Tow, Towing Operator, 4");
  db.prepare("UPDATE members SET sd_role = 'owner', phone = '111', email = 'a@b', forum = 'AlB' WHERE name = 'Al Boss'").run();
  db.prepare("UPDATE members SET sd_role = 'employee' WHERE name = 'Bea Tow'").run();
  const add = db.prepare("INSERT INTO jobs (kind, day, member_id, place_from, place_to, detail, amount, city, target, deputy, created_at) VALUES ('lssd',?,2,'Route 68','Impound',?,4000,1,'Rancher, 12AB','Dep. Fox','x')");
  add.run("2026-11-03", "Tow [/divbox] impound"); add.run("2027-01-02", "Tow");
  const body = (slug) => DEFAULT_TEMPLATES.find((item) => item.slug === slug).body;
  const topic = fill(db, body("topic"), RATES, { today: "2027-01-05" });
  assert.match(topic.text, /\[\*\]11\/2026 - 1 Service Call - \$4,000\n\[\*\]12\/2026 - 0 Service Calls - \$0\n\[\*\]01\/2027 - 1 Service Call - \$4,000/);
  assert.match(topic.text, /Registered Owner:\[\/b\] Al Boss - 111 - a@b \[ooc\]AlB\[\/ooc\]/);
  assert.deepEqual(topic.missing, ["Bea Tow's phone", "Bea Tow's email", "Bea Tow's forum account", "the contract start date"]);
  const job = db.prepare("SELECT jobs.*, 'Bea Tow' member_name FROM jobs WHERE id = 1").get();
  const call = fill(db, body("call"), RATES, { job, today: "2027-01-05" });
  assert.deepEqual(call.missing, []);
  assert.match(call.text, /Date of Service:\[\/b\] 03\/11\/2026\n\[b\]Type of Service:\[\/b\] Tow \/divbox impound\n\[b\]Location:\[\/b\] Route 68 to Impound\n\[b\]Grounds for Additional Billing:\[\/b\] City callout \(\$1,000\)/);
  const bill = fill(db, body("billing"), RATES, { period: { from: "2026-11-01", to: "2026-11-30" }, today: "2027-01-05" });
  assert.match(bill.text, /Total Calls:\[\/b\] 1\n\[b\]Total Due:\[\/b\] \$4,000/);
  assert.match(fill(db, body("bid"), RATES, { today: "2027-01-05" }).text, /No call out will go over \$4,000 total/);
  assert.deepEqual(fill(db, "{{nope}}", RATES, { today: "2027-01-05" }).missing.length, 1);
  assert.deepEqual(monthsBetween("2026-12-31", "2027-01-01"), ["2026-12", "2027-01"]);
});

test("strangers stay out, and forms from other sites are refused", async () => {
  const { visitor, owner } = site();
  const stranger = visitor();
  for (const path of ["/dashboard", "/dashboard/roster", "/dashboard/settings", "/dashboard/forum"]) assert.equal((await stranger.get(path)).status, 303, path);
  assert.equal((await stranger.post("/owner", { key: "wrong" })).status, 403);
  const boss = await owner();
  assert.equal((await boss.get("/dashboard")).status, 200);
  assert.equal((await boss.post("/dashboard/fleet", { model: "x" }, { origin: "https://evil.example" })).status, 403);
  for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", undefined]) assert.equal(safePath(bad), "/");
  assert.equal(safePath("/dashboard/jobs?show=all"), "/dashboard/jobs?show=all");
  const closed = site({ ownerKey: null });
  assert.equal((await closed.visitor().get("/owner")).status, 404);
});

test("GTA World sign-in decides access by rank, and syncs for admins", async () => {
  const real = globalThis.fetch;
  let user = 1;
  const users = { 1: ["Al", "Boss"], 2: ["Bea", "Tow"], 3: ["Not", "Crew"] };
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    const reply = {
      "/oauth/token": { access_token: "t" }, "/api/user": { user: { id: user, username: `u${user}`, confirmed: 1, character: [{ id: user, firstname: users[user][0], lastname: users[user][1] }] } },
      "/api/factions": { 1: { faction: 77, faction_name: "Senora Logistics" } },
      "/api/faction/77": { data: { members: [person(1, "Al Boss", 15, "Managing Director"), person(2, "Bea Tow", 4, "Towing Operator")] } },
      "/api/faction/77/abas": { data: { members: [{ character_id: 2, abas: "7.25" }] } },
    }[path];
    return reply ? Response.json(reply) : new Response("no", { status: 403 });
  };
  try {
    const { db, visitor, owner } = site({ gtaw: { clientId: "c", clientSecret: "s" } });
    const signIn = async (who, id, start) => {
      user = id;
      const response = await start();
      const state = new URL(response.headers.get("location")).searchParams.get("state");
      return who.get(`/auth/callback?code=x&state=${state}`);
    };
    const boss = await owner();
    await signIn(boss, 1, () => boss.post("/dashboard/sync"));
    assert.equal(db.prepare("SELECT value FROM settings WHERE key = 'faction_id'").get().value, "77");
    assert.equal(db.prepare("SELECT abas FROM members WHERE char_id = 2").get().abas, 7.25);
    assert.equal((await boss.get("/dashboard/settings")).status, 200);

    const bea = visitor();
    await signIn(bea, 2, () => bea.get("/auth/login"));
    assert.equal((await bea.get("/dashboard/jobs")).status, 200);
    for (const path of ["/dashboard/settings", "/dashboard/inbox", "/dashboard/forum", "/dashboard/log"]) assert.equal((await bea.get(path)).status, 403, path);
    assert.equal((await bea.post("/dashboard/roster/2", { notes: "x" })).status, 403);
    // Crew can only log their own work.
    assert.equal((await bea.post("/dashboard/jobs/new", { kind: "towing", day: "2026-12-01", member: "1", detail: "Tow", amount: "5" })).status, 400);
    assert.equal((await bea.post("/dashboard/jobs/new", { kind: "towing", day: "2026-12-01", member: "2", detail: "Tow", amount: "5" })).status, 303);
    assert.equal((await bea.post("/dashboard/jobs/1/paid")).status, 403);
    await boss.post("/dashboard/jobs/1/paid");
    assert.equal((await bea.post("/dashboard/jobs/1/delete")).status, 404);

    const stranger = visitor();
    await signIn(stranger, 3, () => stranger.get("/auth/login"));
    assert.equal((await stranger.get("/dashboard")).status, 403);
    // Leaving the faction closes the door on the next page.
    db.prepare("UPDATE members SET left_at = 'x' WHERE char_id = 2").run();
    assert.equal((await bea.get("/dashboard")).status, 403);
    assert.equal((await visitor().get("/auth/callback?code=x&state=made-up")).headers.get("location"), "/");
  } finally { globalThis.fetch = real; }
});

test("a contract tow goes from the job log to a posted, paid call", async () => {
  const { db, owner } = site();
  const boss = await owner();
  await boss.post("/dashboard/roster/import", { list: "Bea Tow, Towing Operator, 4" });
  await boss.post("/dashboard/settings", { ...Object.fromEntries(["tagline", "phone", "address", "discord", "faction_id", "registration", "tow_trucks", "contract_start", "topic_url"].map((key) => [key, ""])), staff_rank: "12", admin_rank: "14", tow_base: "3,000", tow_city: "1000", tow_recovery: "500", tow_cap: "4000" });
  const tow = { kind: "lssd", day: "2026-12-01", member: "1", detail: "Tow <b>", from: "Route 68", city: "on", amount: "999999" };
  assert.equal((await boss.post("/dashboard/jobs/new", tow)).status, 400, "needs a deputy");
  await boss.post("/dashboard/jobs/new", { ...tow, deputy: "Dep. Fox" });
  assert.equal(db.prepare("SELECT amount FROM jobs").get().amount, 4000, "the bill is worked out, never typed");
  const list = await boss.text("/dashboard/forum");
  assert.match(list, /Tow &lt;b&gt;/);
  assert.match(list, /To post \(1\)/);
  await boss.post("/dashboard/forum/1/posted");
  assert.match(await boss.text("/dashboard/forum"), /Every contract tow in the job log has been posted/);
  await boss.post("/dashboard/forum/settle", { from: "2026-12-01", to: "2026-12-14" });
  assert.equal(db.prepare("SELECT paid FROM jobs").get().paid, 1);
  await boss.post("/dashboard/forum/templates", { id: "2", name: "Finished call", body: "Hi {{driver}}\r\n{{bill}}" });
  assert.match(await boss.text("/dashboard/jobs/1"), /Hi Bea Tow\n\$4,000/);
  await boss.post("/dashboard/forum/templates", { id: "2", remove: "1" });
  assert.match(await boss.text("/dashboard/jobs/1"), /LSSD Authorizing Employee/);
  for (const path of ["", "/roster", "/roster/1", "/activity", "/jobs", "/jobs/1/edit", "/fleet", "/inbox", "/forum/topic", "/forum/billing", "/forum/bid", "/forum/templates", "/settings", "/log"]) assert.equal((await boss.get(`/dashboard${path}`)).status, 200, path);
});

test("applications and bookings land in the inbox", async () => {
  const { db, visitor, owner } = site();
  const guest = visitor();
  const form = { name: "Jo Ray", phone: "555 1234", position: "1", age: "30", experience: "Ten years", why: "Trucks", discord: "jo", hours: "Evenings" };
  assert.equal((await guest.post("/apply", { ...form, age: "17" })).status, 400);
  assert.equal((await guest.post("/apply", form)).status, 303);
  await guest.post("/book", { ...form, website: "spam" });
  assert.equal(db.prepare("SELECT count(*) n FROM requests").get().n, 1);
  const boss = await owner();
  assert.match(await boss.text("/dashboard/inbox/1"), /Ten years/);
  await boss.post("/dashboard/inbox/1", { status: "accepted", reply: "Come by" });
  assert.equal(db.prepare("SELECT status FROM requests").get().status, "accepted");
  for (const path of ["/", "/services", "/crew", "/jobs", "/book", "/apply"]) {
    const response = await guest.get(path);
    assert.equal(response.status, 200, path);
    assert.doesNotMatch(await response.text(), /—| style="/, path);
  }
});

test("bad configuration stops it starting", () => {
  assert.throws(() => loadConfig({ PUBLIC_URL: "http://senlog.example" }), /https/);
  assert.throws(() => loadConfig({ OWNER_KEY: "short" }), /20/);
  assert.throws(() => loadConfig({ GTAW_CLIENT_ID: "1" }), /both/);
});
