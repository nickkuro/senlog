import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../dist/config.js";
import { DEFAULT_TEMPLATES, fill, monthsBetween } from "../dist/forum.js";
import { lssdBill } from "../dist/jobs.js";
import { discordReply, site } from "./helpers.mjs";

const RATES = { base: 3000, city: 1000, recovery: 500, cap: 4000 };
const SETTINGS = { tow_base: "3,000", tow_city: "1000", tow_recovery: "500", tow_cap: "4000", contract_start: "2026-11-22", topic_url: "", channel_id: "", role_signin: "Truck Driver", role_tow: "Tow Truck Driver" };
const TOW = { day: "2026-12-01", member: "1", detail: "Tow <b>", from: "Route 68", to: "Impound", deputy: "Dep. Fox", city: "on" };
const BEA = { id: "", discord_id: "", name: "Bea Tow", phone: "111", email: "b@c", forum: "BeaT", sd_role: "employee" };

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

const DISCORD = { discord: { clientId: "c", clientSecret: "s" }, botToken: "secret" };
const ID = "123456789012345678", OTHER = "223456789012345678";

test("a driver sees their own tows, and only edits one that's sent back", async () => {
  const { db, staff, driver } = site(DISCORD);
  const me = await staff(), row = (id) => db.prepare("SELECT * FROM jobs WHERE id = ?").get(id);
  await me.post("/drivers", BEA);
  await me.post("/drivers", { ...BEA, name: "Cy Tow" });
  await me.post("/tows/new", { ...TOW, detail: "Beas tow" });
  await me.post("/tows/new", { ...TOW, member: "2", detail: "Cys tow" });

  const bea = await driver(ID, "bea.discord");
  assert.match(await bea.text("/mine"), /not linked yet/);
  assert.equal((await me.post("/tows/1/back", { note: "Plate" })).headers.get("location"), "/drivers", "nobody to send it to yet");
  assert.match(await me.text("/drivers"), /bea\.discord/);
  await me.post("/drivers/link", { discord_id: ID, member: "1" });
  assert.equal((await bea.get("/")).headers.get("location"), "/mine");
  const mine = await bea.text("/mine");
  assert.match(mine, /Beas tow/); assert.doesNotMatch(mine, /Cys tow/);

  // Nothing a manager can do is open to a driver.
  for (const path of ["/tows/new", "/tows/1", "/billing", "/drivers", "/settings"]) assert.equal((await bea.get(path)).status, 403, path);
  for (const path of ["/tows/new", "/tows/1", "/tows/1/paid", "/tows/1/posted", "/tows/1/back", "/tows/1/unsend", "/tows/1/delete", "/billing/paid", "/drivers", "/drivers/link", "/drivers/1/remove", "/settings", "/settings/format/call", "/vehicles/1/done", "/vehicles/1/post"]) assert.equal((await bea.post(path, TOW)).status, 403, path);
  await bea.post("/mine/1", { ...TOW, detail: "Sneaky" });
  assert.equal(row(1).detail, "Beas tow", "not sent back, so it's locked");

  await me.post("/tows/1/posted");
  await me.post("/tows/1/back", { note: "Add the <plate>" });
  await me.post("/tows/2/back", { note: "x" });
  assert.equal(row(1).posted, 0);
  assert.equal(row(2).review, "", "Cy isn't linked");
  assert.match(await bea.text("/mine/1"), /Add the &lt;plate&gt;/);
  assert.equal((await bea.get("/mine/2")).status, 404);
  db.prepare("UPDATE jobs SET review = 'sent' WHERE id = 2").run();
  assert.equal((await bea.post("/mine/2", TOW)).status, 404, "somebody else's");
  assert.equal((await bea.post("/mine/1", { ...TOW, deputy: "" })).status, 400);
  await bea.post("/mine/1", { ...TOW, detail: "Fixed tow", target: "Bison", member: "2", amount: "9" });
  assert.deepEqual([row(1).detail, row(1).member_id, row(1).review, row(1).amount], ["Fixed tow", 1, "fixed", 3000]);
  await bea.post("/mine/1", { ...TOW, detail: "Again" });
  assert.equal(row(1).detail, "Fixed tow", "one go for each time it's sent back");
  assert.match(await me.text("/"), /Bea Tow fixed this/);
  await me.post("/tows/1/posted");
  assert.equal(row(1).review, "");

  // Unlinking shuts the door on the next page.
  await me.post("/drivers", { ...BEA, id: "1" });
  assert.match(await bea.text("/mine"), /not linked yet/);
});

test("Discord sign-in only finishes in the browser that started it", async () => {
  const { visitor, driver, db } = site(DISCORD);
  const guest = visitor();
  assert.equal((await guest.get("/auth/callback?code=x&state=made-up")).status, 400);
  await guest.get("/auth/discord");
  assert.equal((await guest.get("/auth/callback?code=x&state=made-up")).status, 400);
  assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n, 0);
  const other = await driver(OTHER, "<i>x");
  assert.match(await other.text("/mine"), /&lt;i&gt;x/);
  assert.equal((await site().visitor().get("/auth/discord")).status, 404, "off until it's set up");
});

test("only the owner's Discord account can open Settings", async () => {
  const { db, staff, driver } = site({ ...DISCORD, ownerDiscordId: ID });
  const key = await staff(), other = await driver(OTHER, "other"), nick = await driver(ID, "nick");
  assert.equal((await nick.get("/settings")).status, 200);
  assert.equal((await nick.get("/billing")).status, 200);
  assert.match(await nick.text("/"), /href="\/settings"/);
  assert.doesNotMatch(await key.text("/"), /href="\/settings"/);
  for (const who of [key, other]) {
    assert.equal((await who.get("/settings")).status, 403);
    for (const path of ["/settings", "/settings/format/call"]) assert.equal((await who.post(path, { ...SETTINGS, body: "x" })).status, 403);
  }
  assert.equal(db.prepare("SELECT count(*) n FROM settings").get().n, 0);
});

test("vehicle requests go to the channel, and update when they're done", async () => {
  const CHANNEL = "323456789012345678", real = globalThis.fetch, sent = [];
  let status = 200;
  const { db, staff, driver } = site(DISCORD);
  const me = await staff(), bea = await driver(ID, "bea"), cy = await driver(OTHER, "cy");
  assert.equal((await cy.get("/vehicles")).status, 303, "not linked");
  await me.post("/drivers", { ...BEA, discord_id: ID }); await me.post("/drivers", { ...BEA, name: "Cy Tow", discord_id: OTHER });
  const row = (id) => db.prepare("SELECT * FROM vehicle_requests WHERE id = ?").get(id), ask = { kind: "insurance", member: "1", vehicle: "Flatbed *x*", plate: "sn04", note: "@everyone <b>" };
  globalThis.fetch = async (url, init) => { if (init.method === "GET") return Response.json(discordReply(String(url), "", "", ["1"])); sent.push({ url: String(url), method: init.method, auth: init.headers.Authorization, body: JSON.parse(init.body) }); return status === 200 ? Response.json({ id: "99" }) : new Response("no", { status }); };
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
    assert.deepEqual(embed.fields.map((field) => field.value), ["Flatbed \\*x\\*", "SN04", `Bea Tow (<@${ID}>)`, "@everyone \\<b\\>"]);
    await me.post("/vehicles/1/done");
    assert.deepEqual([sent[0].method, sent[0].url.endsWith("/messages/99"), sent.pop().body.embeds[0].title], ["PATCH", true, "Done: Insurance request"]);

    status = 403;
    await bea.post("/vehicles", ask);
    assert.match(await bea.text("/vehicles"), /didn&#39;t post in Discord/);
    assert.match(await me.text("/vehicles"), /Not posted in Discord/);
    status = 200;
    assert.equal((await bea.post("/vehicles", { ...ask, member: "2" })).status, 400, "can't ask as somebody else");
    assert.equal((await bea.post("/vehicles", { ...ask, vehicle: "" })).status, 400);
    assert.doesNotMatch(await cy.text("/vehicles"), /<strong>Flatbed/, "sees only their own");
    for (let i = 0; i < 8; i++) await bea.post("/vehicles", ask);
    assert.equal((await bea.post("/vehicles", ask)).status, 429);
  } finally { globalThis.fetch = real; }
});

test("only the right role gets in, and losing it shuts the door", async () => {
  const real = globalThis.fetch, now = Date.now, outcome = async (who) => (await who.get("/mine")).status;
  const { db, staff, driver } = site({ ...DISCORD, ownerDiscordId: "423456789012345678" });
  assert.equal(await outcome(await driver(ID, "nobody", [])), 303);
  assert.equal(await outcome(await driver(ID, "tow only", ["2"])), 303, "the tow role alone isn't enough");
  assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n + db.prepare("SELECT count(*) n FROM discord_accounts").get().n, 0);
  assert.equal((await (await driver("423456789012345678", "nick", [])).get("/settings")).status, 200, "the owner always gets in");
  assert.equal(await outcome(await driver(OTHER, "x", ["1"])), 200);
  // No bot, no way to check, so nobody.
  assert.equal(await outcome(await site({ ...DISCORD, botToken: null }).driver(ID, "x", ["1"])), 303);

  const fresh = site(DISCORD), who = await fresh.driver(ID, "x", ["1"]);
  try {
    let roles = ["1"], down = true;
    globalThis.fetch = async (url) => down ? new Response("no", { status: 500 }) : Response.json(discordReply(String(url), ID, "x", roles));
    Date.now = () => now() + 6 * 60_000;
    assert.equal(await outcome(who), 200, "Discord being down doesn't throw people out");
    down = false; roles = [];
    assert.equal(await outcome(who), 403);
    assert.equal((await who.post("/vehicles", {})).status, 403);
  } finally { globalThis.fetch = real; Date.now = now; }
  assert.equal((await (await staff()).get("/drivers")).status, 200);
});

test("tow drivers are asked to add themselves, and can't take somebody's name", async () => {
  const { db, staff, driver } = site(DISCORD);
  const me = await staff();
  await me.post("/drivers", BEA);
  const trucker = await driver(OTHER, "trucker", ["1"]), tow = await driver(ID, "tow", ["1", "2"]);
  assert.match(await trucker.text("/mine"), /not linked yet/);
  await trucker.post("/mine/join", { name: "Cy Tow", phone: "5" });
  assert.match(await tow.text("/mine"), /Add yourself as a driver/);
  assert.equal((await tow.post("/mine/join", { name: "bea_tow", phone: "5" })).status, 400);
  assert.equal((await tow.post("/mine/join", { name: "Dee", phone: "5" })).status, 400);
  assert.equal(db.prepare("SELECT count(*) n FROM members").get().n, 1);
  await tow.post("/mine/join", { name: "Dee Tow", phone: "5", sd_role: "owner" });
  await tow.post("/mine/join", { name: "Dee Two", phone: "5" });
  assert.deepEqual(db.prepare("SELECT name, sd_role, discord_id FROM members WHERE id > 1").all(), [{ name: "Dee Tow", sd_role: "", discord_id: ID }]);
  assert.match(await tow.text("/mine"), /My reports/);
  assert.match(await me.text("/drivers"), /Added themselves/);
  await me.post("/drivers", { ...BEA, id: "2", name: "Dee Tow", discord_id: ID });
  assert.doesNotMatch(await me.text("/drivers"), /Added themselves/);
});

test("a driver can do it all with a code, and no Discord", async () => {
  const { db, staff, visitor } = site(), real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("nothing should go out"); };
  try {
    const me = await staff(), bea = visitor();
    await me.post("/drivers", BEA); await me.post("/drivers", { ...BEA, name: "Cy Tow" });
    await me.post("/tows/new", { ...TOW, detail: "Beas tow" }); await me.post("/tows/new", { ...TOW, member: "2", detail: "Cys tow" });
    const makeCode = async (id) => (await (await me.post(`/drivers/${id}/code`)).text()).match(/id="code">([^<]+)</)[1];
    const code = await makeCode(1);
    assert.match(code, /^(\w{4}-){2}\w{4}$/);
    assert.ok(!JSON.stringify(db.prepare("SELECT * FROM members").all()).includes(code), "only a hash is kept");
    await bea.post("/owner", { key: code.toLowerCase().replaceAll("-", " ") });
    const mine = await bea.text("/mine");
    assert.match(mine, /Beas tow/); assert.doesNotMatch(mine, /Cys tow/);
    for (const path of ["/tows/1", "/billing", "/drivers", "/settings"]) assert.equal((await bea.get(path)).status, 403, path);
    assert.equal((await bea.post("/drivers/2/code")).status, 403);

    await me.post("/tows/1/back", { note: "Plate" });
    await bea.post("/mine/1", { ...TOW, detail: "Fixed" });
    assert.equal(db.prepare("SELECT detail FROM jobs WHERE id = 1").get().detail, "Fixed");
    await bea.post("/vehicles", { kind: "both", member: "1", vehicle: "Flatbed" });
    assert.match(await bea.text("/vehicles"), /Request sent\./);
    const list = await me.text("/vehicles");
    assert.match(list, /Flatbed/); assert.doesNotMatch(list, /Discord/);
    for (const path of ["/", "/drivers"]) assert.doesNotMatch(await me.text(path), /Discord/, path);
    await me.post("/settings", { ...SETTINGS, channel_id: "" });
    assert.match(await me.text("/settings"), /value="1000"/);

    // A new code, turning it off, or removing them ends what the old one opened.
    const next = await makeCode(1);
    assert.equal((await bea.get("/mine")).status, 303);
    assert.equal((await bea.post("/owner", { key: code })).status, 403);
    await bea.post("/owner", { key: next });
    await me.post("/drivers/1/uncode");
    assert.equal((await bea.get("/mine")).status, 303);
    await bea.post("/owner", { key: await makeCode(1) });
    await me.post("/drivers/1/remove");
    assert.equal((await bea.get("/mine")).status, 303);
    assert.equal((await bea.post("/owner", { key: "" })).status, 403);
  } finally { globalThis.fetch = real; }
});

test("the owner key can be tied to a character", async () => {
  const { staff, visitor } = site(), me = await staff(), bea = visitor();
  await me.post("/drivers", BEA); await me.post("/drivers", { ...BEA, name: "Cy Tow" });
  await me.post("/tows/new", TOW); await me.post("/tows/new", { ...TOW, member: "2" });
  const picked = async (path) => (await me.text(path)).match(/<option value="(\d+)" selected/)?.[1];
  assert.equal(await picked("/tows/new"), "2", "the last driver, until one is tied");
  await me.post("/drivers/1/me");
  assert.match(await me.text("/drivers"), /You, with the owner key/);
  await me.post("/settings", SETTINGS);
  assert.equal(await picked("/tows/new"), "1", "saving Settings leaves it alone");
  assert.match(await me.text("/vehicles"), /<option value="1" selected[^>]*>Bea Tow/);
  assert.doesNotMatch(await me.text("/tows/1"), /send this back/); assert.match(await me.text("/tows/2"), /send this back/);

  const code = (await (await me.post("/drivers/2/code")).text()).match(/id="code">([^<]+)</)[1];
  await bea.post("/owner", { key: code });
  assert.equal((await bea.post("/drivers/2/me")).status, 403, "a driver can't take it");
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
  await me.post("/drivers", { ...BEA, id: "1", discord_id: "nick#1234" });
  assert.equal(db.prepare("SELECT discord_id FROM members WHERE id = 1").get().discord_id, "");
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
