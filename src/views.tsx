import type { FC, PropsWithChildren } from "hono/jsx";
import type { Viewer } from "./auth.js";
import type { Driver, Job, SettingKey, VehicleRequest } from "./db.js";
import { KINDS } from "./discord.js";
import { PLACEHOLDERS, type Filled, type Period, type Template } from "./forum.js";
import { money, type TowRates } from "./jobs.js";

export interface Flash { tone: "ok" | "bad"; text: string }
export interface Shell { path: string; viewer: Viewer; flash: Flash | null; version: string }

export const day = (iso: string): string => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

const nav = (viewer: Viewer): [string, string][] => [["/", "Tows"], ["/vehicles", "Vehicles"], ...(viewer.manager ? [["/billing", "Billing"] as [string, string]] : []), ["/drivers", "Drivers"], ...(viewer.settings ? [["/settings", "Settings"] as [string, string]] : [])];

const Page: FC<PropsWithChildren<{ shell: Shell; title: string }>> = ({ shell, title, children }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{`${title} | Senora Logistics`}</title>
      <meta name="color-scheme" content="dark" />
      <meta name="robots" content="noindex" />
      <link rel="icon" href={`/assets/logo.png?v=${shell.version}`} type="image/png" />
      <link rel="stylesheet" href={`/assets/site.css?v=${shell.version}`} />
      <script type="module" src={`/assets/site.js?v=${shell.version}`} />
    </head>
    <body>
      <a class="skip" href="#main">Skip to the page</a>
      <p class="notice">This site is a temporary solution while the old site is restored.</p>
      <header class="mast">
        <div class="wrap">
          <div class="top">
            <a class="brand" href="/"><img src={`/assets/logo.png?v=${shell.version}`} alt="" width="42" height="42" /><span>Senora Logistics</span></a>
            {shell.viewer.manager ? <form method="post" action="/signout"><button class="linkish">Sign out</button></form> : <a class="linkish" href="/owner">Owner</a>}
          </div>
          <nav aria-label="Main">{nav(shell.viewer).map(([href, label]) => <a href={href} aria-current={shell.path === href || shell.path.startsWith(href === "/" ? "/tows" : `${href}/`) ? "page" : undefined}>{label}</a>)}</nav>
        </div>
      </header>
      <div class="hazard" aria-hidden="true" />
      <main id="main"><div class="wrap">
        {shell.flash ? <div class={`flash ${shell.flash.tone}`} role="status">{shell.flash.text}</div> : null}
        {children}
      </div></main>
      <footer><div class="wrap">(( Not an official GTA:World website. Operated by Awucard. ))</div></footer>
    </body>
  </html>
);

const Problem: FC<{ text: string | null }> = ({ text }) => (text ? <div class="flash bad" role="alert">{text}</div> : null);

export const SignIn: FC<{ shell: Shell; problem: string | null; discord: boolean }> = ({ shell, problem, discord }) => (
  <Page shell={shell} title="Owner sign-in">
    <div class="narrow"><h1>Owner sign-in</h1><p>Everybody else can use the site without it.</p><Problem text={problem} />
      <form class="card stack" method="post" action="/owner">
        <label class="f">Owner key<input type="password" name="key" required autocomplete="current-password" /></label>
        <div><button class="btn primary">Sign in</button></div>
      </form>
      {discord ? <p class="or">Or <a href="/auth/discord">sign in with Discord</a></p> : null}
    </div>
  </Page>
);

export const Message: FC<{ shell: Shell; title: string; text: string }> = ({ shell, title, text }) => (
  <Page shell={shell} title={title}><h1>{title}</h1><p>{text}</p><a class="btn" href="/">Back to the start</a></Page>
);

const Post: FC<PropsWithChildren<{ id: string; title: string; post: Filled; note?: string; after?: unknown }>> = ({ id, title, post, note, after, children }) => (
  <article class="paper" id={`at-${id}`}>
    <div class="row spread"><h3>{title}</h3><div class="row"><button class="btn small primary" type="button" data-copy={`#${id}`} hidden>Copy</button>{children}</div></div>
    {note ? <p class="muted">{note}</p> : null}
    {post.missing.length ? <p class="gap"><strong>Still missing:</strong> {post.missing.join(", ")}.</p> : null}
    <pre id={id} tabindex={0}>{post.text}</pre>
    {after as never}
  </article>
);

const SendBack: FC<{ job: Partial<Job>; viewer: Viewer }> = ({ job, viewer }) => !viewer.manager || !job.id || (viewer.memberId && job.member_id === viewer.memberId) ? null : (
  <details class="back"><summary>Send back for edits</summary>
    <form class="stack" method="post" action={`/tows/${job.id}/back`}>
      <label class="f">What needs fixing?<textarea class="note" name="note" required maxlength={500} /></label>
      <div><button class="btn small">Send it back</button></div>
    </form></details>
);

export type Tab = "submitted" | "sent" | "posted" | "paid";
const TAB_NAMES: Record<Tab, string> = { submitted: "Submitted", sent: "Sent back", posted: "Posted", paid: "Paid" };
const NOTHING: Record<Tab, string> = { submitted: "No new calls.", sent: "Nothing's been sent back.", posted: "Nothing's waiting to be paid.", paid: "Nothing's been paid yet." };
export const Tows: FC<{ shell: Shell; tab: Tab; counts: Record<Tab, number>; jobs: { job: Job; post: Filled }[]; topic: string; unpaid: number | null; drivers: number; pending: number }> = ({ shell, tab, counts, jobs, topic, unpaid, drivers, pending }) => {
  const manager = shell.viewer.manager;
  return (
    <Page shell={shell} title="Tow reports">
      <div class="head">
        <div><h1>Tow reports</h1>{unpaid === null ? null : <p class="muted num">{money(unpaid)} not paid yet</p>}</div>
        <div class="row">{topic ? <a class="btn" href={topic} target="_blank" rel="noreferrer">Open the tow log</a> : null}<a class="btn primary" href="/tows/new">New report</a></div>
      </div>
      {pending ? <p class="gap"><a href="/drivers">{pending} {pending === 1 ? "person" : "people"} waiting</a> to be confirmed as a driver.</p> : null}
      {drivers ? null : <p class="empty">Start by <a href="/drivers">adding {manager ? "your drivers" : "yourself as a driver"}</a>.</p>}
      <nav class="tabs" aria-label="Tow reports">{(Object.keys(TAB_NAMES) as Tab[]).map((name) => <a href={name === "submitted" ? "/" : `/?tab=${name}`} aria-current={name === tab ? "page" : undefined}>{TAB_NAMES[name]} <span class="num">{counts[name]}</span></a>)}</nav>
      {!jobs.length ? <p class="empty">{NOTHING[tab]}</p> : tab === "submitted" ? jobs.map(({ job, post }) => (
        <Post id={`tow-${job.id}`} title={`${day(job.day)}, ${job.member_name ?? "no driver"}, ${money(job.amount)}`} post={post} after={<SendBack job={job} viewer={shell.viewer} />}
          note={job.review === "fixed" ? `This got fixed. What was asked: ${job.review_note}` : undefined}>
          <form method="post" action={`/tows/${job.id}/posted`}><button class="btn small">Mark posted</button></form><a href={`/tows/${job.id}`}>Edit</a>
        </Post>
      )) : <ul class="card list">{jobs.map(({ job }) => (
        <li><span><a href={`/tows/${job.id}`}>{day(job.day)}</a> <span class="num">{money(job.amount)}</span><span class="sub">{tab === "sent" ? `${job.member_name}: ${job.review_note}` : [job.member_name, job.detail].filter(Boolean).join(", ")}</span></span>
          {tab === "sent" ? (manager ? <form method="post" action={`/tows/${job.id}/unsend`}><button class="btn small">Take it back</button></form> : <a class="btn small primary" href={`/tows/${job.id}`}>Fix it</a>)
            : manager ? <form method="post" action={`/tows/${job.id}/paid`}><button class={`btn small${job.paid ? "" : " primary"}`}>{job.paid ? "Not paid" : "Mark paid"}</button></form> : null}</li>
      ))}</ul>}
      {counts[tab] > jobs.length ? <p class="muted">Showing the latest {jobs.length} of {counts[tab]}. <a href={`/?tab=${tab}&all=1`}>Show them all</a></p> : null}
    </Page>
  );
};

export interface Used { places: string[]; yards: string[]; services: string[]; deputies: string[] }
const List: FC<{ id: string; of: string[] }> = ({ id, of }) => <datalist id={id}>{of.map((value) => <option value={value} />)}</datalist>;
export const TowForm: FC<{ shell: Shell; job: Partial<Job>; drivers: Driver[]; rates: TowRates; used: Used; problem: string | null }> = ({ shell, job, drivers, rates, used, problem }) => (
  <Page shell={shell} title={job.id ? "Edit report" : "New report"}>
    <div class="narrow">
      <h1>{job.id ? "Edit report" : "New report"}</h1><Problem text={problem} />
      {job.review === "sent" ? <p class="gap"><strong>What to fix:</strong> {job.review_note}</p> : null}
      <form class="card stack" method="post" action={job.id ? `/tows/${job.id}` : "/tows/new"} data-rates={JSON.stringify(rates)}>
        <div class="fields">
          <label class="f">Driver<select name="member" required><option value="">Pick somebody</option>{drivers.map((driver) => <option value={String(driver.id)} selected={driver.id === job.member_id}>{driver.name}</option>)}</select></label>
          <label class="f">Date<input type="date" name="day" required value={job.day} /></label>
          <label class="f">Deputy who called it in<input name="deputy" required maxlength={80} value={job.deputy} list="deputies" /></label>
          <label class="f">Vehicle and plate<input name="target" maxlength={80} value={job.target} placeholder="N/A if it had no plate" /></label>
          <label class="f">Picked up from<input name="from" required maxlength={120} value={job.place_from} list="places" /></label>
          <label class="f">Taken to<input name="to" maxlength={120} value={job.place_to} list="yards" /></label>
        </div>
        <label class="f">Type of service<input name="detail" required maxlength={200} value={job.detail} list="services" placeholder="Impound, abandoned car, recovery" /></label>
        <label class="check"><input type="checkbox" name="city" checked={Boolean(job.city)} />Inside Los Santos city limits{rates.city ? ` (${money(rates.city)})` : ""}</label>
        <label class="check"><input type="checkbox" name="recovery" checked={Boolean(job.recovery)} />Off-road, ditch or water recovery{rates.recovery ? ` (${money(rates.recovery)})` : ""}</label>
        <p>This one bills <strong class="num" data-total>{money(job.amount ?? rates.base)}</strong>.</p>
        <List id="deputies" of={used.deputies} /><List id="places" of={used.places} /><List id="yards" of={used.yards} /><List id="services" of={used.services} />
        <div class="row spread"><button class="btn primary">Save</button>{job.id ? <div class="row">
          {job.posted ? <button class="btn small" formaction={`/tows/${job.id}/posted`} formnovalidate>Not posted after all</button> : null}
          {shell.viewer.manager ? <button class="btn small danger" formaction={`/tows/${job.id}/delete`} formnovalidate data-confirm="Press again to delete">Delete</button> : null}</div> : null}</div>
      </form>
      {job.review === "sent" ? null : <SendBack job={job} viewer={shell.viewer} />}
    </div>
  </Page>
);

export const Vehicles: FC<{ shell: Shell; people: Driver[]; open: VehicleRequest[]; done: VehicleRequest[]; known: string[]; values: Record<string, string>; problem: string | null; canPost: boolean }> = ({ shell, people, open, done, known, values, problem, canPost }) => {
  const Row: FC<{ request: VehicleRequest }> = ({ request }) => (
    <li><span><strong>{request.vehicle}</strong>{request.plate ? <span class="num">, {request.plate}</span> : null}
      <span class="sub">{KINDS[request.kind]}, {request.member_name}, {day(request.created_at.slice(0, 10))}</span>
      {request.note ? <span class="sub note">{request.note}</span> : null}
      {canPost && !request.done && !request.message_id ? <span class="sub">Not posted in Discord</span> : null}</span>
      <div class="row">{canPost && !request.done && !request.message_id ? <form method="post" action={`/vehicles/${request.id}/post`}><button class="btn small">Post it</button></form> : null}
        <form method="post" action={`/vehicles/${request.id}/done`}><button class={`btn small${request.done ? "" : " primary"}`}>{request.done ? "Reopen" : "Mark done"}</button></form></div></li>
  );
  return (
    <Page shell={shell} title="Vehicles">
      <h1>Vehicles</h1><Problem text={problem} />
      {people.length ? <details class="card" open={Boolean(problem)}><summary>Ask for maintenance or insurance</summary>
        <form class="stack" method="post" action="/vehicles">
          <div class="fields">
            <label class="f">What does it need?<select name="kind">{Object.entries(KINDS).map(([key, label]) => <option value={key} selected={values.kind === key}>{label}</option>)}</select></label>
            <label class="f">Who's asking?<select name="member" required><option value="">Pick somebody</option>{people.map((person) => <option value={String(person.id)} selected={(values.member ?? String(shell.viewer.memberId)) === String(person.id)}>{person.name}</option>)}</select></label>
            <label class="f">Vehicle<input name="vehicle" required maxlength={60} list="vehicles" value={values.vehicle} /></label>
            <label class="f">Plate<input name="plate" maxlength={12} value={values.plate} /></label>
          </div>
          <label class="f">Anything else?<textarea class="note" name="note" maxlength={500}>{values.note}</textarea></label>
          <List id="vehicles" of={known} />
          <div><button class="btn primary">Send request</button></div>
        </form></details> : <p class="empty">Add somebody on the <a href="/drivers">Drivers</a> page first.</p>}
      <section><h2>Waiting</h2>{open.length ? <ul class="card list">{open.map((request) => <Row request={request} />)}</ul> : <p class="empty">Nothing waiting.</p>}</section>
      {done.length ? <details class="card"><summary>Done ({done.length})</summary><ul class="list flush">{done.map((request) => <Row request={request} />)}</ul></details> : null}
    </Page>
  );
};

/** The Drivers page for everybody but the owner. */
export const Crew: FC<{ shell: Shell; names: string[]; me: Driver | null; values: Record<string, string>; problem: string | null }> = ({ shell, names, me, values, problem }) => (
  <Page shell={shell} title="Drivers"><div class="narrow">
    <h1>Drivers</h1><Problem text={problem} />
    {me?.pending ? <section class="card code"><div class="row spread"><h2>One more step, {me.name}</h2><button class="btn small primary" type="button" data-copy="#code" hidden>Copy</button></div>
      <p class="num" id="code">{me.join_code}</p><p class="flat">(( Send this code to Awucard in #general on our Discord. You're a driver once it's confirmed. ))</p></section> : null}
    {names.length ? <ul class="card list">{names.map((name) => <li>{name}{name === me?.name && !me.pending ? <span class="tag ok">You</span> : null}</li>)}</ul> : <p class="empty">No drivers yet.</p>}
    {me ? null : <section><h2>Add yourself</h2>
      <form class="card stack" method="post" action="/drivers/join">
        <div class="fields">
          <label class="f">Character name<input name="name" required maxlength={60} value={values.name} /></label>
          <label class="f">Phone<input name="phone" required maxlength={20} value={values.phone} /></label>
          <label class="f">Email<input name="email" maxlength={80} value={values.email} /></label>
          <label class="f">(( SD forum account ))<input name="forum" maxlength={60} value={values.forum} /></label>
        </div>
        <div><button class="btn primary">Get my code</button></div>
      </form></section>}</div>
  </Page>
);

export const Billing: FC<{ shell: Shell; period: Period; bill: Filled; unpaid: number; topic: Filled }> = ({ shell, period, bill, unpaid, topic }) => (
  <Page shell={shell} title="Billing">
    <h1>Billing</h1>
    <form class="card row period" method="get"><label class="f">From<input type="date" name="from" required value={period.from} /></label><label class="f">To<input type="date" name="to" required value={period.to} /></label><button class="btn">Show it</button></form>
    <Post id="bill" title="Billing summary" post={bill} />
    {unpaid ? <form class="card row spread settle" method="post" action="/billing/paid"><input type="hidden" name="from" value={period.from} /><input type="hidden" name="to" value={period.to} /><span>{unpaid} {unpaid === 1 ? "call" : "calls"} from those dates not paid yet.</span><button class="btn small" data-confirm="Press again to confirm">Mark them paid</button></form> : null}
    <Post id="topic" title="Tow log, first post" post={topic} note="Paste this over the old one when a month or a driver changes." />
  </Page>
);

const ROLES = { owner: "Registered owner", manager: "Manager", employee: "Employee", "": "Not on it" };
export const Drivers: FC<{ shell: Shell; drivers: Driver[]; pending: Driver[] }> = ({ shell, drivers, pending }) => (
  <Page shell={shell} title="Drivers">
    <div class="head"><div><h1>Drivers</h1><p class="muted">These details go in the tow log's first post.</p></div></div>
    {pending.length ? <section><h2>Waiting on you</h2><p class="muted">Check that the code showed up in #general from the right person, then confirm them.</p>
      <ul class="card list">{pending.map((person) => <li><span><strong>{person.name}</strong><span class="sub num">{[person.phone, person.forum].filter(Boolean).join(", ")}</span><span class="num joincode">{person.join_code}</span></span>
        <div class="row"><form method="post" action={`/drivers/${person.id}/confirm`}><button class="btn small primary">Confirm</button></form><form method="post" action={`/drivers/${person.id}/remove`}><button class="btn small" data-confirm="Press again">Turn down</button></form></div></li>)}</ul></section> : null}
    <form method="post" action="/drivers">
      {[...drivers, null].map((driver) => (
        <fieldset class="card"><legend>{driver?.name ?? "Add a driver"}</legend><input type="hidden" name="id" value={driver ? String(driver.id) : ""} />
          {driver?.self_added ? <p class="gap">Added themselves. Pick whether they're on the SD paperwork, then save.</p> : null}
          <div class="fields">
            <label class="f">Name<input name="name" maxlength={60} value={driver?.name} /></label>
            <label class="f">Phone<input name="phone" maxlength={20} value={driver?.phone} /></label>
            <label class="f">Email<input name="email" maxlength={80} value={driver?.email} /></label>
            <label class="f">(( SD forum account ))<input name="forum" maxlength={60} value={driver?.forum} /></label>
            <label class="f">On the SD paperwork<select name="sd_role">{Object.entries(ROLES).map(([key, label]) => <option value={key} selected={(driver?.sd_role ?? "employee") === key}>{label}</option>)}</select></label>
          </div>
          {driver ? <div class="row end"><span class="muted linked">{driver.id === shell.viewer.memberId ? "You, with the owner key" : ""}</span>
            <button class="btn small" formaction={`/drivers/${driver.id}/me`} formnovalidate>{driver.id === shell.viewer.memberId ? "Not me" : "This is me"}</button>
            <button class="btn small danger" formaction={`/drivers/${driver.id}/remove`} formnovalidate data-confirm="Press again to remove">Remove</button></div> : null}
        </fieldset>
      ))}
      <button class="btn primary">Save drivers</button>
    </form>
  </Page>
);

export const Settings: FC<{ shell: Shell; values: Record<SettingKey, string>; templates: Template[]; redirect: string; invite: string | null; bot: boolean; locked: boolean }> = ({ shell, values, templates, redirect, invite, bot, locked }) => {
  const Rate: FC<{ name: SettingKey; label: string }> = ({ name, label }) => <label class="f">{label}<input name={name} inputmode="numeric" required maxlength={12} value={values[name]} /></label>;
  return (
    <Page shell={shell} title="Settings">
      <h1>Settings</h1>
      <form class="card stack" method="post" action="/settings">
        <div class="fields"><Rate name="tow_base" label="Base rate ($)" /><Rate name="tow_city" label="City callout ($)" /><Rate name="tow_recovery" label="Off-road recovery ($)" /><Rate name="tow_cap" label="Most a call can bill ($)" /></div>
        <div class="fields"><label class="f">Contract start date<input type="date" name="contract_start" value={values.contract_start} /></label><label class="f">Link to our tow log topic<input name="topic_url" maxlength={200} value={values.topic_url} placeholder="https://" /></label></div>
        {bot ? <label class="f">Channel for vehicle requests<input name="channel_id" maxlength={200} value={values.channel_id} placeholder="Channel link or ID" /></label> : <input type="hidden" name="channel_id" value={values.channel_id} />}
        <div><button class="btn primary">Save</button></div>
      </form>
      <details class="card"><summary>Discord (optional)</summary>
        <p>{bot ? "The bot is set up." : "Vehicle requests stay on the site. To have a bot post them in a channel too, set DISCORD_BOT_TOKEN where the site runs."}{invite ? <> <a href={invite} target="_blank" rel="noreferrer">Add the bot to your server</a></> : null}</p>
        <p class="flat">{locked ? "Only your Discord account can open Settings." : <>Anybody with the owner key can open Settings. To lock it to your Discord account, make an app in the <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer">Discord developer portal</a>, add <code>{redirect}</code> as a redirect, then set DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET and OWNER_DISCORD_ID.</>}</p></details>
      <section><h2>Post formats</h2><p class="muted">Only touch these if the Sheriff changes the format.</p>
        {templates.map((template) => (
          <details class="card"><summary>{template.name}</summary>
            <form class="stack" method="post" action={`/settings/format/${template.slug}`}>
              <label class="f">Format<textarea name="body" required maxlength={20000} rows={12}>{`\n${template.body}`}</textarea></label>
              <div class="row spread"><button class="btn primary">Save</button><button class="btn small" name="reset" value="1" formnovalidate data-confirm="Press again to confirm">Put the original back</button></div>
            </form></details>
        ))}
        <details class="card"><summary>What you can drop into a format</summary><dl>{Object.entries(PLACEHOLDERS).map(([key, text]) => <><dt><code>{`{{${key}}}`}</code></dt><dd>{text}</dd></>)}</dl></details>
      </section>
    </Page>
  );
};
