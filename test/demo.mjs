// A filled-in copy on made-up people, at http://localhost:8099. Nothing is saved.
import { serve } from "@hono/node-server";
import { setSetting } from "../dist/db.js";
import { KEY, site } from "./helpers.mjs";
// DISCORD=1 shows it with Discord turned on.
const extra = process.env.DISCORD ? { discord: { clientId: "demo", clientSecret: "demo" }, botToken: "demo", ownerDiscordId: "100000000000000009" } : {};
const { db, app } = site({ publicUrl: "http://localhost:8099", ...extra });
const day = (back) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
const driver = db.prepare("INSERT INTO members (name, phone, email, forum, sd_role, joined_at) VALUES (?,?,?,?,?,'x')");
driver.run("Dale Hutchins", "5550101", "dale@example.com", "Player1", "owner");
driver.run("Rosa Tamayo", "5550102", "rosa@example.com", "Player2", "manager");
driver.run("Earl Whitlock", "5550103", "", "Player3", "employee");
for (const [key, value] of Object.entries({ tow_city: "750", tow_recovery: "400", contract_start: day(40), topic_url: "https://example.com/tow-log" })) setSetting(db, key, value);
const tow = db.prepare("INSERT INTO jobs (kind, day, member_id, place_from, place_to, detail, amount, city, recovery, target, deputy, paid, posted, created_at) VALUES ('lssd',?,?,?,'Sandy impound',?,?,0,?,?,?,?,?,'x')");
tow.run(day(33), 3, "Grapeseed", "Abandoned car", 3000, 0, "Emperor, 46EEK", "Dep. Marsh", 1, 1);
tow.run(day(6), 2, "Harmony, the truck stop", "Impound after an arrest", 3000, 0, "Bison, 61HGT", "Dep. Ortega", 0, 1);
tow.run(day(3), 3, "Route 68, by the diner", "Impound after a traffic stop", 3000, 0, "Rancher XL, 29KLP", "Dep. Ortega", 0, 0);
tow.run(day(1), 2, "Alamo Sea, north shore", "Pulled out of the water", 3400, 1, "", "Sgt. Boyle", 0, 0);
db.prepare("UPDATE members SET discord_id = '100000000000000003' WHERE id = 3").run();
db.prepare("INSERT INTO discord_accounts (id, name, seen_at) VALUES ('100000000000000003','earl.w','x'), ('100000000000000002','rosa_t','y')").run();
tow.run(day(2), 3, "Grapeseed, the feed store", "Abandoned car", 3000, 0, "Emperor", "Dep. Ortega", 0, 0);
db.prepare("UPDATE jobs SET review = 'sent', review_note = 'The plate is missing. Add it if you have it.' WHERE id = 5").run();
const ask = db.prepare("INSERT INTO vehicle_requests (kind, member_id, vehicle, plate, note, done, channel_id, message_id, created_at) VALUES (?,?,?,?,?,?,'1','1',?)");
ask.run("maintenance", 2, "Flatbed", "SN05", "", 1, new Date(Date.now() - 6 * 864e5).toISOString());
ask.run("insurance", 2, "Phantom", "SN01", "Runs out Sunday.", 0, new Date(Date.now() - 864e5).toISOString());
setSetting(db, "channel_id", "300000000000000001");
serve({ fetch: app.fetch, port: 8099, hostname: "127.0.0.1" }, () => console.log(`http://localhost:8099, owner key: ${KEY}`));
