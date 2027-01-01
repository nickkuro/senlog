// A filled-in copy on made-up people, at http://localhost:8099. Nothing is saved.
import { serve } from "@hono/node-server";
import { setSetting } from "../dist/db.js";
import { KEY, site } from "./helpers.mjs";
const { db, app } = site({ publicUrl: "http://localhost:8099" });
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
serve({ fetch: app.fetch, port: 8099, hostname: "127.0.0.1" }, () => console.log(`http://localhost:8099, owner key: ${KEY}`));
