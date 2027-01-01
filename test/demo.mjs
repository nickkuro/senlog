// A filled-in copy on made-up people, at http://localhost:8099. Nothing is saved.
import { serve } from "@hono/node-server";
import { importMembers } from "../dist/roster.js";
import { setSetting } from "../dist/db.js";
import { KEY, site } from "./helpers.mjs";
const { db, app } = site({ publicUrl: "http://localhost:8099" });
importMembers(db, `Dale Hutchins, Managing Director, 15
Rosa Tamayo, Towing Manager, 9
Earl Whitlock, Towing Operator, 4
June Abbott, Towing Operator, 4
Marcus Pell, Truck Driver, 3
Tina Orozco, Truck Driver, 3
Hank Sorrell, Pilot, 3
Ivy Crane, HR Specialist, 9`);
for (const [id, role] of [[1, "owner"], [2, "manager"], [3, "employee"]]) db.prepare("UPDATE members SET sd_role = ?, phone = ?, email = ?, forum = ? WHERE id = ?").run(role, `555010${id}`, id === 3 ? "" : `crew${id}@example.com`, `Player${id}`, id);
db.prepare("UPDATE members SET status = 'leave' WHERE id = 6").run();
const day = (back) => new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
for (const [key, value] of Object.entries({ tow_city: "750", tow_recovery: "400", phone: "5550100", registration: "1234", tow_trucks: "4", contract_start: day(40) })) setSetting(db, key, value);
const job = db.prepare("INSERT INTO jobs (kind, day, member_id, vehicle, client, place_from, place_to, detail, amount, city, recovery, target, deputy, paid, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'x')");
job.run("lssd", day(33), 3, "Flatbed, SN04", "LSSD", "Grapeseed", "Sandy impound", "Abandoned car", 3000, 0, 0, "Emperor, 46EEK", "Dep. Marsh", 1);
job.run("trucking", day(6), 5, "Phantom, SN01", "Grapeseed Co-op", "Grapeseed", "Paleto Bay", "Feed and fencing", 5200, 0, 0, "", "", 1);
job.run("air", day(4), 7, "Duster, SN09", "Paleto General", "Sandy airfield", "Paleto Bay", "Medical crates", 6400, 0, 0, "", "", 0);
job.run("lssd", day(3), 3, "Flatbed, SN04", "LSSD", "Route 68, by the diner", "Sandy impound", "Impound after a traffic stop", 3000, 0, 0, "Rancher XL, 29KLP", "Dep. Ortega", 0);
job.run("towing", day(2), 4, "Flatbed, SN05", "Walk-in", "Senora Freeway", "Our yard", "Breakdown", 1800, 0, 0, "", "", 1);
job.run("lssd", day(1), 2, "Flatbed, SN05", "LSSD", "Alamo Sea, north shore", "Sandy impound", "Pulled out of the water", 3400, 0, 1, "", "Sgt. Boyle", 0);
const truck = db.prepare("INSERT INTO vehicles (model, plate, owner, distance, serviced_at_distance, status, note) VALUES (?,?,?,?,?,?,?)");
truck.run("Flatbed", "SN04", "Senora Logistics", 8120, 7800, "ready", ""); truck.run("Flatbed", "SN05", "Senora Logistics", 12440, 9100, "shop", "Needs a winch cable"); truck.run("Phantom", "SN01", "Senora Logistics", 21030, 20100, "ready", ""); truck.run("Duster", "SN09", "Hank Sorrell", null, null, "ready", "");
db.prepare("INSERT INTO requests (kind, name, phone, subject, answers, created_at) VALUES ('application','Wes Tully','5550177','Truck Driver',?,?)").run(JSON.stringify([["Age", "34"], ["Experience", "Eight years hauling grain."]]), new Date().toISOString());
serve({ fetch: app.fetch, port: 8099, hostname: "127.0.0.1" }, () => console.log(`http://localhost:8099, owner key: ${KEY}`));
