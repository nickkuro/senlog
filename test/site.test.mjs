import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../dist/config.js";
import { DEFAULT_TEMPLATES, fill, monthsBetween } from "../dist/forum.js";
import { lssdBill } from "../dist/jobs.js";
import { site } from "./helpers.mjs";

const RATES = { base: 3000, city: 1000, recovery: 500, cap: 4000 };
const SETTINGS = { tow_base: "3,000", tow_city: "1000", tow_recovery: "500", tow_cap: "4000", contract_start: "2026-11-22", topic_url: "" };
const TOW = { day: "2026-12-01", member: "1", detail: "Tow <b>", from: "Route 68", to: "Impound", deputy: "Dep. Fox", city: "on" };
const BEA = { id: "", name: "Bea Tow", phone: "111", email: "b@c", forum: "BeaT", sd_role: "employee" };

test("contract tows bill the base plus extras, held at the cap", () => {
  assert.equal(lssdBill(RATES, false, false), 3000);
  assert.equal(lssdBill(RATES, false, true), 3500);
  assert.equal(lssdBill(RATES, true, true), 4000);
});

test("posts fill in, flag gaps and can't be broken by brackets", () => {
  const { db } = site();
  const add = db.prepare("INSERT INTO members (name, phone, email, forum, sd_role, joined_at) VALUES (?,?,?,?,?,'x')");
  add.run("Al Boss", "111", "a@b", "AlB", "owner"); add.run("Bea Tow", "", "", "", "employee");
  const tow = db.prepare("INSERT INTO jobs (kind, day, member_id, place_from, place_to, detail, amount, city, target, deputy, created_at) VALUES ('lssd',?,2,'Route 68','Impound',?,4000,1,'Rancher, 12AB','Dep. Fox','x')");
  tow.run("2026-11-03", "Tow [/divbox] impound"); tow.run("2027-01-02", "Tow");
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
  assert.equal(fill(db, "{{nope}}", RATES, { today: "2027-01-05" }).missing.length, 1);
  assert.deepEqual(monthsBetween("2026-12-31", "2027-01-01"), ["2026-12", "2027-01"]);
});

test("strangers stay out, and forms from other sites are refused", async () => {
  const { db, visitor, staff } = site();
  const stranger = visitor();
  assert.match(await stranger.text("/"), /Sign in/);
  for (const path of ["/tows/new", "/billing", "/drivers", "/settings", "/nope"]) assert.equal((await stranger.get(path)).status, 303, path);
  await stranger.post("/drivers", BEA);
  assert.equal(db.prepare("SELECT count(*) n FROM members").get().n, 0);
  assert.equal((await stranger.post("/owner", { key: "wrong" })).status, 403);
  const me = await staff();
  assert.match(await me.text("/"), /Tow reports/);
  assert.equal((await me.post("/drivers", BEA, { origin: "https://evil.example" })).status, 403);
  // A new key signs out whoever had the old one.
  const moved = site({ ownerKey: "another-key-of-some-length" }, db).visitor();
  for (const pair of me.jar) moved.jar.set(...pair);
  assert.equal((await moved.get("/billing")).status, 303);
  await me.post("/signout");
  assert.equal((await me.get("/billing")).status, 303);
  for (let i = 0; i < 9; i++) await stranger.post("/owner", { key: "wrong" });
  assert.equal((await stranger.post("/owner", { key: "wrong" })).status, 429);
});

test("a tow goes from a report to a posted, paid call", async () => {
  const { db, staff } = site();
  const me = await staff(), row = () => db.prepare("SELECT * FROM jobs").get();
  await me.post("/drivers", BEA);
  await me.post("/settings", SETTINGS);
  assert.equal((await me.post("/tows/new", { ...TOW, deputy: "" })).status, 400, "needs a deputy");
  assert.equal((await me.post("/tows/new", TOW)).headers.get("location"), "/#at-tow-1");
  assert.equal(row().amount, 4000);
  assert.match(await me.text("/"), /Tow &lt;b&gt;/);
  assert.match(await me.text("/tows/new"), /value="Impound"/, "remembers the yard");
  // Raising the rate leaves an old call alone until its extras change.
  await me.post("/settings", { ...SETTINGS, tow_base: "3500" });
  await me.post("/tows/1", { ...TOW, detail: "Towed" });
  assert.equal(row().amount, 4000);
  const { city, ...plain } = TOW;
  await me.post("/tows/1", plain);
  assert.equal(row().amount, 3500);
  await me.post("/tows/1/posted");
  assert.match(await me.text("/"), /Nothing to post/);
  await me.post("/billing/paid", { from: "2026-12-01", to: "2026-12-14" });
  assert.equal(row().paid, 1);
  await me.post("/tows/1/paid");
  assert.equal(row().paid, 0);
  await me.post("/drivers/1/remove");
  assert.match(await me.text("/"), /Bea Tow/, "old tows keep the name");
  assert.equal((await me.post("/tows/1", plain)).status, 303, "and can still be edited");
  await me.post("/tows/1/posted");
  await me.post("/settings/format/call", { body: "Hi {{driver}}\r\n{{bill}}" });
  assert.match(await me.text("/"), /Hi Bea Tow\n\$3,500/);
  await me.post("/settings/format/call", { reset: "1" });
  assert.match(await me.text("/"), /LSSD Authorizing Employee/);
  for (const path of ["/", "/tows/new", "/tows/1", "/billing", "/drivers", "/settings"]) {
    const response = await me.get(path);
    assert.equal(response.status, 200, path);
    assert.doesNotMatch(await response.text(), /—| style="/, path);
  }
  await me.post("/tows/1/delete");
  assert.equal(row(), undefined);
});

test("there's one registered owner, and nobody without a name", async () => {
  const { db, staff } = site();
  const me = await staff(), count = () => db.prepare("SELECT count(*) n FROM members").get().n;
  await me.post("/drivers", { ...BEA, name: "" });
  assert.equal(count(), 0);
  await me.post("/drivers", { ...BEA, sd_role: "owner" });
  const two = new URLSearchParams([...Object.entries({ ...BEA, id: "1", sd_role: "owner" }), ...Object.entries({ ...BEA, name: "Cy Tow", sd_role: "owner" })]);
  await me.post("/drivers", two);
  assert.equal(count(), 1);
  await me.post("/drivers", [...Object.entries({ ...BEA, id: "1", phone: "222" }), ...Object.entries({ ...BEA, name: "Cy Tow" })]);
  assert.equal(count(), 2);
  assert.equal(db.prepare("SELECT phone FROM members WHERE id = 1").get().phone, "222");
});

test("bad configuration stops it starting", () => {
  const OWNER_KEY = "x".repeat(20);
  assert.throws(() => loadConfig({ OWNER_KEY, PUBLIC_URL: "http://senlog.example" }), /https/);
  assert.throws(() => loadConfig({ OWNER_KEY: "short" }), /20/);
  assert.throws(() => loadConfig({}), /20/);
  assert.equal(loadConfig({ OWNER_KEY, PUBLIC_URL: "senlog.example/" }).publicUrl, "https://senlog.example");
});
