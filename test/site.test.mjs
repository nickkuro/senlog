import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../dist/config.js";
import { DEFAULT_TEMPLATES, fill, monthsBetween } from "../dist/forum.js";
import { lssdBill } from "../dist/jobs.js";
import { site } from "./helpers.mjs";

const RATES = { base: 3000, city: 1000, recovery: 500, cap: 4000 };
const SETTINGS = { tow_base: "3,000", tow_city: "1000", tow_recovery: "500", tow_cap: "4000", contract_start: "2026-11-22", topic_url: "", channel_id: "" };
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

const OWNER_ONLY = ["/tows/1/paid", "/billing/paid", "/tows/1/back", "/tows/1/unsend", "/tows/1/delete", "/drivers", "/drivers/1/me", "/drivers/1/confirm", "/drivers/1/remove", "/settings", "/settings/format/call"];

test("anybody can use the site, except what's the owner's", async () => {
  const { db, visitor, staff } = site(), me = await staff(), guest = visitor();
  const row = () => db.prepare("SELECT * FROM jobs WHERE id = 1").get();
  await me.post("/drivers", BEA);
  for (const path of ["/", "/tows/new", "/drivers", "/vehicles"]) assert.equal((await guest.get(path)).status, 200, path);
  for (const path of ["/settings", "/billing"]) assert.equal((await guest.get(path)).headers.get("location"), "/owner", path);
  assert.doesNotMatch(await guest.text("/"), /href="\/(settings|billing)"|not paid yet/);
  await guest.post("/tows/new", TOW);
  assert.equal(row().detail, "Tow <b>");
  const before = JSON.stringify([row(), db.prepare("SELECT * FROM members").all(), db.prepare("SELECT * FROM settings").all()]);
  for (const path of OWNER_ONLY) assert.equal((await guest.post(path, { ...TOW, ...BEA, ...SETTINGS, note: "x", body: "x" })).status, 403, path);
  assert.equal(JSON.stringify([row(), db.prepare("SELECT * FROM members").all(), db.prepare("SELECT * FROM settings").all()]), before);
  assert.doesNotMatch(await guest.text("/tows/1"), /Delete|Send back/);

  // Sent back, then fixed by whoever gets to it.
  await me.post("/tows/1/posted"); await me.post("/tows/1/back", { note: "Add the <plate>" });
  assert.equal(row().posted, 0);
  assert.match(await guest.text("/tows/1"), /Add the &lt;plate&gt;/); assert.match(await guest.text("/?tab=sent"), /Fix it/); assert.doesNotMatch(await guest.text("/"), /Dep. Fox/);
  await guest.post("/tows/1", { ...TOW, target: "Bison" });
  assert.deepEqual([row().review, row().target], ["fixed", "Bison"]);
  assert.match(await me.text("/"), /This got fixed/);
});

test("the owner key is the only way in, and forms from other sites are refused", async () => {
  const { db, visitor, staff } = site(), stranger = visitor(), me = await staff();
  assert.equal((await stranger.post("/owner", { key: "wrong" })).status, 403);
  assert.equal((await me.post("/drivers", BEA, { origin: "https://evil.example" })).status, 403);
  // A new key signs out whoever had the old one.
  const moved = site({ ownerKey: "another-key-of-some-length" }, db).visitor();
  for (const pair of me.jar) moved.jar.set(...pair);
  assert.equal((await moved.get("/settings")).status, 303);
  assert.equal((await me.get("/settings")).status, 200);
  await me.post("/signout");
  assert.equal((await me.get("/settings")).status, 303);
  for (let i = 0; i < 9; i++) await stranger.post("/owner", { key: "wrong" });
  assert.equal((await stranger.post("/owner", { key: "wrong" })).status, 429);
  for (let i = 0; i < 61; i++) await stranger.post("/vehicles");
  assert.equal((await stranger.post("/vehicles")).status, 429, "no flooding it either");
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
  assert.match(await me.text("/"), /No new calls/); assert.match(await me.text("/?tab=posted"), /Mark paid/);
  await me.post("/billing/paid", { from: "2026-12-01", to: "2026-12-14" });
  assert.equal(row().paid, 1);
  assert.match(await me.text("/?tab=paid"), /Not paid/); assert.match(await me.text("/?tab=posted"), /waiting to be paid/);
  await me.post("/tows/1/paid");
  assert.equal(row().paid, 0);
  await me.post("/drivers/1/remove");
  assert.match(await me.text("/?tab=posted"), /Bea Tow/, "old tows keep the name");
  assert.equal((await me.post("/tows/1", plain)).status, 303, "and can still be edited");
  await me.post("/tows/1/posted");
  await me.post("/settings/format/call", { body: "Hi {{driver}}\r\n{{bill}}" });
  assert.match(await me.text("/"), /Hi Bea Tow\n\$3,500/);
  await me.post("/settings/format/call", { reset: "1" });
  assert.match(await me.text("/"), /LSSD Authorizing Employee/);
  for (const path of ["/", "/?tab=sent", "/?tab=posted", "/?tab=paid", "/?tab=constructor", "/tows/new", "/tows/1", "/billing", "/drivers", "/settings"]) {
    const response = await me.get(path);
    assert.equal(response.status, 200, path);
    assert.doesNotMatch(await response.text(), /—| style="/, path);
  }
  await me.post("/tows/1/delete");
  assert.equal(row(), undefined);
});

test("people add themselves, and count once the owner confirms their code", async () => {
  const { db, staff, visitor } = site(), me = await staff(), dee = visitor(), guest = visitor();
  const rows = () => db.prepare("SELECT name, sd_role, pending FROM members WHERE left_at IS NULL").all();
  await me.post("/drivers", BEA);
  for (const form of [{ name: "bea_tow", phone: "5" }, { name: "Dee", phone: "5" }, { name: "Dee Tow" }]) assert.equal((await guest.post("/drivers/join", form)).status, 400);
  await dee.post("/drivers/join", { name: "Dee_Tow", phone: "555123", sd_role: "owner", pending: "0" });
  await dee.post("/drivers/join", { name: "Dee Two", phone: "5" });
  assert.deepEqual(rows(), [{ name: "Bea Tow", sd_role: "employee", pending: 0 }, { name: "Dee Tow", sd_role: "", pending: 1 }]);
  const code = (await dee.text("/drivers")).match(/id="code">([^<]+)</)[1];
  assert.match(code, /^\w{3}-\w{3}$/); assert.match(await dee.text("/drivers"), /#general/);

  // Until then only the owner sees them, and they can't be picked.
  assert.ok((await me.text("/drivers")).includes(code)); assert.match(await me.text("/"), /1 person waiting/);
  assert.ok(!(await guest.text("/drivers")).includes("Dee Tow"));
  for (const path of ["/tows/new", "/vehicles"]) assert.doesNotMatch(await dee.text(path), /Dee Tow/, path);
  assert.equal((await dee.post("/tows/new", { ...TOW, member: "2" })).status, 400);
  assert.equal((await dee.post("/drivers/2/confirm")).status, 403);

  await me.post("/drivers/2/confirm");
  assert.equal(rows()[1].pending, 0);
  assert.match(await dee.text("/tows/new"), /<option value="2" selected[^>]*>Dee Tow/, "remembers who they are");
  assert.match(await dee.text("/drivers"), /You</); assert.ok(!(await dee.text("/drivers")).includes(code));
  assert.doesNotMatch(await guest.text("/drivers"), /555123/);

  // Two people claiming one name can't both get it, and a turned down one can try again.
  const a = visitor(), b = visitor();
  for (const who of [a, b]) await who.post("/drivers/join", { name: "Cy Tow", phone: "5" });
  await me.post("/drivers/3/confirm"); await me.post("/drivers/4/confirm");
  assert.equal(rows().filter((row) => !row.pending).length, 3);
  await me.post("/drivers/4/remove");
  assert.match(await b.text("/drivers"), /Get my code/);
});

const DISCORD = { discord: { clientId: "c", clientSecret: "s" }, botToken: "secret" };
const ID = "123456789012345678", OTHER = "223456789012345678";

test("with Discord set up, only the owner's account can open Settings", async () => {
  const { db, staff, driver, visitor } = site({ ...DISCORD, ownerDiscordId: ID }), guest = visitor();
  assert.equal((await guest.get("/auth/callback?code=x&state=made-up")).status, 400);
  await guest.get("/auth/discord");
  assert.equal((await guest.get("/auth/callback?code=x&state=made-up")).status, 400);
  const key = await staff(), other = await driver(OTHER), nick = await driver(ID);
  assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n, 2, "nobody else gets signed in");
  assert.equal((await nick.get("/settings")).status, 200);
  assert.equal((await key.get("/settings")).status, 403); assert.equal((await other.get("/settings")).status, 303);
  for (const who of [key, other]) for (const path of ["/settings", "/settings/format/call"]) assert.equal((await who.post(path, { ...SETTINGS, body: "x" })).status, 403);
  assert.equal(db.prepare("SELECT count(*) n FROM settings").get().n, 0);
  assert.equal((await site().visitor().get("/auth/discord")).status, 404, "off until it's set up");
});

test("vehicle requests go to the channel, and update when they're done", async () => {
  const CHANNEL = "323456789012345678", real = globalThis.fetch, sent = [];
  let status = 200;
  const { db, staff, visitor } = site(DISCORD), me = await staff(), bea = visitor();
  await me.post("/drivers", BEA);
  const row = (id) => db.prepare("SELECT * FROM vehicle_requests WHERE id = ?").get(id), ask = { kind: "insurance", member: "1", vehicle: "Flatbed *x*", plate: "sn04", note: "@everyone <b>" };
  globalThis.fetch = async (url, init) => { sent.push({ url: String(url), method: init.method, auth: init.headers.Authorization, body: JSON.parse(init.body) }); return status === 200 ? Response.json({ id: "99" }) : new Response("no", { status }); };
  try {
    await bea.post("/vehicles", ask);
    assert.equal(sent.length, 0); assert.equal(row(1).message_id, "", "kept even with nowhere to post it");
    await me.post("/settings", { ...SETTINGS, channel_id: "general" });
    assert.equal(sent.length, 0);
    await me.post("/settings", { ...SETTINGS, channel_id: `https://discord.com/channels/423456789012345678/${CHANNEL}` });
    assert.equal(sent.pop().url, `https://discord.com/api/v10/channels/${CHANNEL}/messages`);
    await me.post("/settings", { ...SETTINGS, channel_id: CHANNEL });
    assert.equal(sent.length, 0, "only says hello once");

    await me.post("/vehicles/1/post");
    const post = sent.pop(), embed = post.body.embeds[0];
    assert.equal(post.auth, "Bot secret"); assert.deepEqual(post.body.allowed_mentions, { parse: [] });
    assert.equal(embed.title, "Insurance request");
    assert.deepEqual(embed.fields.map((field) => field.value), ["Flatbed \\*x\\*", "SN04", "Bea Tow", "@everyone \\<b\\>"]);
    await me.post("/vehicles/1/done");
    assert.deepEqual([sent[0].method, sent[0].url.endsWith("/messages/99"), sent.pop().body.embeds[0].title], ["PATCH", true, "Done: Insurance request"]);

    status = 403;
    await bea.post("/vehicles", ask);
    assert.match(await bea.text("/vehicles"), /didn&#39;t post in Discord/);
    assert.match(await me.text("/vehicles"), /Not posted in Discord/);
    status = 200;
    assert.equal((await bea.post("/vehicles", { ...ask, member: "9" })).status, 400);
    assert.equal((await bea.post("/vehicles", { ...ask, vehicle: "" })).status, 400);
  } finally { globalThis.fetch = real; }
});

test("the owner key can be tied to a character", async () => {
  const { staff } = site(), me = await staff();
  await me.post("/drivers", BEA); await me.post("/drivers", { ...BEA, name: "Cy Tow" });
  await me.post("/tows/new", TOW); await me.post("/tows/new", { ...TOW, member: "2" });
  const picked = async (path) => (await me.text(path)).match(/<option value="(\d+)" selected/)?.[1];
  assert.equal(await picked("/tows/new"), "2", "the last driver, until one is tied");
  await me.post("/drivers/1/me");
  assert.match(await me.text("/drivers"), /You, with the owner key/);
  await me.post("/settings", SETTINGS);
  assert.equal(await picked("/tows/new"), "1", "saving Settings leaves it alone");
  assert.match(await me.text("/vehicles"), /<option value="1" selected[^>]*>Bea Tow/);
  assert.doesNotMatch(await me.text("/tows/1"), /Send back for edits/); assert.match(await me.text("/tows/2"), /Send back for edits/);

  await me.post("/drivers/1/me");
  assert.doesNotMatch(await me.text("/drivers"), /You, with the owner key/);
  await me.post("/drivers/1/me"); await me.post("/drivers/1/remove");
  assert.equal(await picked("/tows/new"), "2", "removing them unties it");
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
  assert.throws(() => loadConfig({ OWNER_KEY, DISCORD_CLIENT_ID: "1" }), /both/);
  assert.throws(() => loadConfig({ OWNER_KEY, OWNER_DISCORD_ID: "nick" }), /17 to 20/);
  assert.throws(() => loadConfig({ OWNER_KEY, OWNER_DISCORD_ID: "1".repeat(18) }), /needs/);
  assert.equal(loadConfig({ OWNER_KEY, PUBLIC_URL: "senlog.example/" }).publicUrl, "https://senlog.example");
});
