import { getSetting, type DB, type Driver, type Job } from "./db.js";
import { money, type TowRates } from "./jobs.js";

/**
 * Posts for the Sheriff's forum. Each one is a template you can edit, with
 * {{placeholders}} filled in from the drivers, the settings and the tow reports.
 */
export interface Template { id: number; slug: string | null; name: string; body: string }

export const DEFAULT_TEMPLATES: { slug: string; name: string; body: string }[] = [
  { slug: "topic", name: "Tow log topic", body: `[divbox=white][center][lssdheader][/lssdheader][/center]
[color=transparent][placeholder][/color]
[size=105][b]{{company}} - Tow Log[/b][/size]
[color=transparent][placeholder][/color]

[b]Company Name:[/b] {{company}}
[b]Registered Owner:[/b] {{owner}}
[b]Employees:[/b]
[list]
{{employees}}
[/list]
[b]Contract Start Date:[/b] {{contract_start}}
[b]Month by Month Billing:[/b]
[list]
{{months}}
[/list]
[b]Call for Service Log:[/b] (Post in a reply to this topic every time a call for service is completed, payment will be received bi-weekly and paid to the registered owner of the company)
[code][b]Company Name:[/b] {{company}}
[b]Employee Name:[/b]
[b]Vehicle Model and Plate:[/b] (N/A if no license plate)
[b]Date of Service:[/b]
[b]Type of Service:[/b]
[b]Location:[/b]
[b]Grounds for Additional Billing:[/b]
[b]Bill for Service:[/b]
[b]LSSD Authorizing Employee:[/b][/code]
[/divbox]` },
  { slug: "call", name: "Finished call", body: `[b]Company Name:[/b] {{company}}
[b]Employee Name:[/b] {{driver}}
[b]Vehicle Model and Plate:[/b] {{vehicle}}
[b]Date of Service:[/b] {{date}}
[b]Type of Service:[/b] {{service}}
[b]Location:[/b] {{location}}
[b]Grounds for Additional Billing:[/b] {{extras}}
[b]Bill for Service:[/b] {{bill}}
[b]LSSD Authorizing Employee:[/b] {{deputy}}` },
  { slug: "billing", name: "Billing summary", body: `[divbox=white][center][lssdheader][/lssdheader][/center]
[b]Company Name:[/b] {{company}}
[b]Registered Owner:[/b] {{owner}}
[b]Billing Period:[/b] {{period}}
[b]Calls for Service:[/b]
[list]
{{calls}}
[/list]
[b]Total Calls:[/b] {{call_count}}
[b]Total Due:[/b] {{total}}
[/divbox]` },
];

/** What each placeholder means, for the place where templates are edited. */
export const PLACEHOLDERS: Record<string, string> = {
  company: "Senora Logistics", owner: "Owner with phone, email and forum account", employees: "Everybody else on the tow crew, as list items",
  contract_start: "Contract start date", months: "Calls and billing each month, as list items",
  period: "Billing dates picked", calls: "Calls in that period, as list items", call_count: "How many calls", total: "What they come to",
  driver: "Who did the call", vehicle: "Vehicle towed", date: "Date of the call", service: "What was done", location: "Where", extras: "Why it cost extra", bill: "What it bills", deputy: "Deputy who called it in",
};

/** Forum tags typed into a field would break the post, so brackets go. */
const plain = (text: string | null | undefined): string => (text ?? "").replace(/[[\]]/g, "").trim();
export const forumDate = (iso: string): string => iso.split("-").reverse().join("/");
const items = (lines: string[], none = "None"): string => (lines.length ? lines : [none]).map((line) => `[*]${line}`).join("\n");
const extras = (job: Job, rates: TowRates): string =>
  [job.city && rates.city ? `City callout (${money(rates.city)})` : "", job.recovery && rates.recovery ? `Off-road, ditch or water recovery (${money(rates.recovery)})` : ""].filter(Boolean).join(", ") || "N/A";
const place = (job: Job): string => [plain(job.place_from), plain(job.place_to)].filter(Boolean).join(" to ");

/** Every month from the start of the contract to now, quiet ones included. */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  let [year, month] = from.split("-").map(Number) as [number, number];
  while (months.length < 240) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    if (key > to.slice(0, 7)) break;
    months.push(key);
    if (++month > 12) { month = 1; year++; }
  }
  return months;
}

export interface Filled { text: string; missing: string[] }
export interface Period { from: string; to: string }

/**
 * Fills a template in. Anything the site doesn't know goes in as a word in
 * capitals, and is listed in `missing`, so a gap can't get posted unnoticed.
 */
export function fill(db: DB, body: string, rates: TowRates, options: { job?: Job; period?: Period; today: string }): Filled {
  const missing = new Set<string>();
  const need = (value: string | null | undefined, stand: string, what: string): string => {
    const text = plain(value);
    if (!text) missing.add(what);
    return text || stand;
  };
  const crew = db.prepare("SELECT * FROM members WHERE sd_role <> '' AND pending = 0 AND left_at IS NULL ORDER BY name").all() as Driver[];
  const owner = crew.find((member) => member.sd_role === "owner");
  const contact = (member: Driver): string =>
    `${plain(member.name)} - ${need(member.phone, "PHONE", `${member.name}'s phone`)} - ${need(member.email, "EMAIL", `${member.name}'s email`)} [ooc]${need(member.forum, "FORUM ACCOUNT", `${member.name}'s forum account`)}[/ooc]`;
  const calls = db.prepare("SELECT jobs.*, members.name member_name FROM jobs LEFT JOIN members ON members.id = jobs.member_id WHERE kind = 'lssd' ORDER BY day, jobs.id").all() as Job[];
  const { job, period } = options;
  const billed = period ? calls.filter((call) => call.day >= period.from && call.day <= period.to) : [];
  const setting = (key: Parameters<typeof getSetting>[1]) => getSetting(db, key);

  const values: Record<string, () => string> = {
    company: () => "Senora Logistics",
    owner: () => (owner ? contact(owner) : need("", "OWNER", "who the registered owner is")),
    employees: () => items(crew.filter((member) => member.sd_role !== "owner").map(contact)),
    contract_start: () => { const start = setting("contract_start"); return start ? forumDate(start) : need("", "DD/MM/YYYY", "the contract start date"); },
    months: () => {
      const start = [setting("contract_start"), calls[0]?.day ?? ""].filter(Boolean).sort()[0] ?? options.today;
      return items(monthsBetween(start, options.today).map((month) => {
        const those = calls.filter((call) => call.day.startsWith(month));
        return `${month.slice(5)}/${month.slice(0, 4)} - ${those.length} Service ${those.length === 1 ? "Call" : "Calls"} - ${money(those.reduce((sum, call) => sum + call.amount, 0))}`;
      }));
    },
    period: () => (period ? `${forumDate(period.from)} to ${forumDate(period.to)}` : "DATES"),
    calls: () => items(billed.map((call) => `${forumDate(call.day)} - ${plain(call.member_name)} - ${plain(call.detail)} - ${place(call)} - ${money(call.amount)}`)),
    call_count: () => String(billed.length),
    total: () => money(billed.reduce((sum, call) => sum + call.amount, 0)),
  };
  if (job) Object.assign(values, {
    driver: () => need(job.member_name, "EMPLOYEE", "who did the call"),
    vehicle: () => plain(job.target) || "N/A",
    date: () => forumDate(job.day),
    service: () => need(job.detail, "SERVICE", "what was done"),
    location: () => place(job) || need("", "LOCATION", "where it was"),
    extras: () => extras(job, rates),
    bill: () => money(job.amount),
    deputy: () => need(job.deputy, "DEPUTY", "the deputy who called it in"),
  } satisfies Record<string, () => string>);

  const text = body.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (whole, key: string) => {
    if (Object.hasOwn(values, key)) return values[key]!();
    missing.add(`${whole}, which can't be filled in here`);
    return whole;
  });
  return { text, missing: [...missing] };
}
