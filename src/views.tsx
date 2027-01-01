import type { FC, PropsWithChildren } from "hono/jsx";
import type { Driver, Job, SettingKey } from "./db.js";
import { PLACEHOLDERS, type Filled, type Period, type Template } from "./forum.js";
import { money, type TowRates } from "./jobs.js";

export interface Flash { tone: "ok" | "bad"; text: string }
export interface Shell { path: string; signedIn: boolean; flash: Flash | null; version: string }

export const day = (iso: string): string => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

const NAV = [["/", "Tow reports"], ["/billing", "Billing"], ["/drivers", "Drivers"], ["/settings", "Settings"]] as const;

const Page: FC<PropsWithChildren<{ shell: Shell; title: string }>> = ({ shell, title, children }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{`${title} | Senora Logistics`}</title>
      <meta name="color-scheme" content="dark" />
      <meta name="robots" content="noindex" />
      <link rel="icon" href="/assets/logo.svg" type="image/svg+xml" />
      <link rel="stylesheet" href={`/assets/site.css?v=${shell.version}`} />
      <script type="module" src={`/assets/site.js?v=${shell.version}`} />
    </head>
    <body>
      <a class="skip" href="#main">Skip to the page</a>
      <header class="mast">
        <div class="wrap">
          <div class="top">
            <a class="brand" href="/"><img src="/assets/logo.svg" alt="" width="42" height="42" /><span>Senora Logistics</span></a>
            {shell.signedIn ? <form method="post" action="/signout"><button class="linkish">Sign out</button></form> : null}
          </div>
          {shell.signedIn ? <nav aria-label="Main">{NAV.map(([href, label]) => <a href={href} aria-current={shell.path === href || (href === "/" && shell.path.startsWith("/tows")) ? "page" : undefined}>{label}</a>)}</nav> : null}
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

export const SignIn: FC<{ shell: Shell; problem: string | null }> = ({ shell, problem }) => (
  <Page shell={shell} title="Sign in">
    <div class="narrow"><h1>Sign in</h1><Problem text={problem} />
      <form class="card stack" method="post" action="/owner">
        <label class="f">Key<input type="password" name="key" required autocomplete="current-password" /></label>
        <div><button class="btn primary">Sign in</button></div>
      </form></div>
  </Page>
);

export const Message: FC<{ shell: Shell; title: string; text: string }> = ({ shell, title, text }) => (
  <Page shell={shell} title={title}><h1>{title}</h1><p>{text}</p><a class="btn" href="/">Back to the start</a></Page>
);

const Post: FC<PropsWithChildren<{ id: string; title: string; post: Filled; note?: string }>> = ({ id, title, post, note, children }) => (
  <article class="paper" id={`at-${id}`}>
    <div class="row spread"><h3>{title}</h3><div class="row"><button class="btn small primary" type="button" data-copy={`#${id}`} hidden>Copy</button>{children}</div></div>
    {note ? <p class="muted">{note}</p> : null}
    {post.missing.length ? <p class="gap"><strong>Still missing:</strong> {post.missing.join(", ")}.</p> : null}
    <pre id={id} tabindex={0}>{post.text}</pre>
  </article>
);

export const Tows: FC<{ shell: Shell; topic: string; waiting: { job: Job; post: Filled }[]; posted: Job[]; total: number; unpaid: number; drivers: number }> = ({ shell, topic, waiting, posted, total, unpaid, drivers }) => (
  <Page shell={shell} title="Tow reports">
    <div class="head">
      <div><h1>Tow reports</h1><p class="muted num">{waiting.length} to post, {money(unpaid)} not paid yet</p></div>
      <div class="row">{topic ? <a class="btn" href={topic} target="_blank" rel="noreferrer">Open the tow log</a> : null}<a class="btn primary" href="/tows/new">New report</a></div>
    </div>
    {drivers ? null : <p class="empty">Start by <a href="/drivers">adding your drivers</a>.</p>}
    {waiting.length ? <section><h2>To post</h2>
      {waiting.map(({ job, post }) => (
        <Post id={`tow-${job.id}`} title={`${day(job.day)}, ${job.member_name ?? "no driver"}, ${money(job.amount)}`} post={post}>
          <form method="post" action={`/tows/${job.id}/posted`}><button class="btn small">Mark posted</button></form><a href={`/tows/${job.id}`}>Edit</a>
        </Post>
      ))}
    </section> : drivers ? <p class="empty">Nothing to post.</p> : null}
    {posted.length ? <section><h2>Posted</h2>
      <ul class="card list">{posted.map((job) => (
        <li><span><a href={`/tows/${job.id}`}>{day(job.day)}</a> <span class="num">{money(job.amount)}</span><span class="sub">{[job.member_name, job.detail].filter(Boolean).join(", ")}</span></span>
          <form method="post" action={`/tows/${job.id}/paid`}><button class={`btn small${job.paid ? "" : " primary"}`} title={job.paid ? "Press to set it back to not paid" : undefined}>{job.paid ? "Paid" : "Mark paid"}</button></form></li>
      ))}</ul>
      {total > posted.length ? <p class="muted">{posted.length === total ? "" : `Showing the latest ${posted.length} of ${total}.`} <a href="/?all=1">Show them all</a></p> : null}
    </section> : null}
  </Page>
);

export interface Used { places: string[]; yards: string[]; services: string[]; deputies: string[] }
const List: FC<{ id: string; of: string[] }> = ({ id, of }) => <datalist id={id}>{of.map((value) => <option value={value} />)}</datalist>;
export const TowForm: FC<{ shell: Shell; job: Partial<Job>; drivers: Driver[]; rates: TowRates; used: Used; problem: string | null }> = ({ shell, job, drivers, rates, used, problem }) => (
  <Page shell={shell} title={job.id ? "Edit report" : "New report"}>
    <div class="narrow">
      <h1>{job.id ? "Edit report" : "New report"}</h1><Problem text={problem} />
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
          <button class="btn small danger" formaction={`/tows/${job.id}/delete`} formnovalidate data-confirm="Press again to delete">Delete</button></div> : null}</div>
      </form>
    </div>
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
export const Drivers: FC<{ shell: Shell; drivers: Driver[] }> = ({ shell, drivers }) => (
  <Page shell={shell} title="Drivers">
    <div class="head"><div><h1>Drivers</h1><p class="muted">These details go in the tow log's first post.</p></div></div>
    <form method="post" action="/drivers">
      {[...drivers, null].map((driver) => (
        <fieldset class="card"><legend>{driver?.name ?? "Add a driver"}</legend><input type="hidden" name="id" value={driver ? String(driver.id) : ""} />
          <div class="fields">
            <label class="f">Name<input name="name" maxlength={60} value={driver?.name} /></label>
            <label class="f">Phone<input name="phone" maxlength={20} value={driver?.phone} /></label>
            <label class="f">Email<input name="email" maxlength={80} value={driver?.email} /></label>
            <label class="f">(( SD forum account ))<input name="forum" maxlength={60} value={driver?.forum} /></label>
            <label class="f">On the SD paperwork<select name="sd_role">{Object.entries(ROLES).map(([key, label]) => <option value={key} selected={(driver?.sd_role ?? "employee") === key}>{label}</option>)}</select></label>
          </div>
          {driver ? <div class="row end"><button class="btn small danger" formaction={`/drivers/${driver.id}/remove`} formnovalidate data-confirm="Press again to remove">Remove</button></div> : null}
        </fieldset>
      ))}
      <button class="btn primary">Save drivers</button>
    </form>
  </Page>
);

export const Settings: FC<{ shell: Shell; values: Record<SettingKey, string>; templates: Template[] }> = ({ shell, values, templates }) => {
  const Rate: FC<{ name: SettingKey; label: string }> = ({ name, label }) => <label class="f">{label}<input name={name} inputmode="numeric" required maxlength={12} value={values[name]} /></label>;
  return (
    <Page shell={shell} title="Settings">
      <h1>Settings</h1>
      <form class="card stack" method="post" action="/settings">
        <div class="fields"><Rate name="tow_base" label="Base rate ($)" /><Rate name="tow_city" label="City callout ($)" /><Rate name="tow_recovery" label="Off-road recovery ($)" /><Rate name="tow_cap" label="Most a call can bill ($)" /></div>
        <div class="fields"><label class="f">Contract start date<input type="date" name="contract_start" value={values.contract_start} /></label><label class="f">Link to our tow log topic<input name="topic_url" maxlength={200} value={values.topic_url} placeholder="https://" /></label></div>
        <div><button class="btn primary">Save</button></div>
      </form>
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
