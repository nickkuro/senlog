import type { FC } from "hono/jsx";
import { ADMIN, STAFF, type Viewer } from "./auth.js";
import type { Job, Member, Position, Request, Section, SettingKey, Vehicle } from "./db.js";
import { PLACEHOLDERS, type Filled, type Period, type Template } from "./forum.js";
import { JOB_KINDS, money, type TowRates } from "./jobs.js";
import { Dash, day, type Shell } from "./layout.js";
import { REQUEST_STATUS } from "./public.js";

export const MEMBER_STATUS: Record<Member["status"], { label: string; tone: string }> = { active: { label: "Active", tone: "ok" }, leave: { label: "On leave", tone: "warn" }, inactive: { label: "Inactive", tone: "bad" } };
export const VEHICLE_STATUS: Record<Vehicle["status"], { label: string; tone: string }> = { ready: { label: "Ready", tone: "ok" }, shop: { label: "In the shop", tone: "bad" }, parked: { label: "Parked", tone: "" } };
const Tag: FC<{ of: { label: string; tone: string } }> = ({ of }) => <span class={`tag ${of.tone}`}>{of.label}</span>;
const Options: FC<{ of: Record<string, { label: string }>; value: string }> = ({ of, value }) => <>{Object.entries(of).map(([key, item]) => <option value={key} selected={key === value}>{item.label}</option>)}</>;
const route = (job: Job) => [job.place_from, job.place_to].filter(Boolean).join(" to ");

const JobTable: FC<{ jobs: Job[]; viewer: Viewer }> = ({ jobs, viewer }) => (
  <div class="scroll"><table>
    <thead><tr><th>Date</th><th>Job</th><th>Driver</th><th class="right">Billed</th><th>Status</th></tr></thead>
    <tbody>{jobs.map((job) => (
      <tr>
        <td class="num">{day(job.day)}</td>
        <td><a href={`/dashboard/jobs/${job.id}`}>{JOB_KINDS[job.kind]}</a><span class="sub">{route(job) || job.detail || job.client}</span></td>
        <td>{job.member_name ?? <span class="muted">Not set</span>}</td>
        <td class="right num">{money(job.amount)}</td>
        <td>{viewer.level >= STAFF ? (
          <form method="post" action={`/dashboard/jobs/${job.id}/paid`}><button class={`btn small${job.paid ? "" : " primary"}`}>{job.paid ? "Paid" : "Mark paid"}</button></form>
        ) : <span class={`tag ${job.paid ? "ok" : "warn"}`}>{job.paid ? "Paid" : "Not paid"}</span>}</td>
      </tr>
    ))}</tbody>
  </table></div>
);

export const Overview: FC<{ shell: Shell; stats: { crew: number; jobs: number; unpaid: number; ready: number; fleet: number }; jobs: Job[]; requests: Request[]; news: { id: number; member_id: number; name: string; kind: string; detail: string; at: string }[]; setup: string[] }> = ({ shell, stats, jobs, requests, news, setup }) => {
  const viewer = shell.viewer!;
  return (
    <Dash shell={shell} title="Overview">
      <div class="head"><h1>Good to see you, {viewer.name.split(" ")[0]}</h1><a class="btn primary" href="/dashboard/jobs/new">Log a job</a></div>
      <div class="tiles">
        <a class="tile" href="/dashboard/jobs"><b class="num">{stats.jobs}</b><span>Jobs this month</span></a>
        <a class="tile amber" href="/dashboard/jobs?show=unpaid"><b class="num">{money(stats.unpaid)}</b><span>Billed, not paid yet</span></a>
        <a class="tile olive" href="/dashboard/roster"><b class="num">{stats.crew}</b><span>On the roster</span></a>
        <a class="tile asphalt" href="/dashboard/fleet"><b class="num">{stats.ready} of {stats.fleet}</b><span>Vehicles ready to roll</span></a>
      </div>
      <div class="two">
        <section><h2>Latest jobs</h2>{jobs.length ? <JobTable jobs={jobs} viewer={viewer} /> : <p class="empty">No jobs logged yet. The first one starts the list.</p>}</section>
        <div>
          {setup.length ? <section class="card"><h2>Finish setting up</h2><ul class="stub">{setup.map((step) => <li>{step}</li>)}</ul><p></p><a class="btn small" href="/dashboard/settings">Open settings</a></section> : null}
          {viewer.level >= STAFF ? (
            <section class="card"><h2>Needs an answer</h2>
              {requests.length ? <ul class="stub">{requests.map((request) => <li><a href={`/dashboard/inbox/${request.id}`}>{request.name}</a><br /><span class="muted small">{request.kind === "application" ? "Applied for" : "Wants"} {request.subject}, {day(request.created_at)}</span></li>)}</ul> : <p class="muted">Nobody's waiting on you.</p>}
            </section>
          ) : null}
          <section class="card"><h2>Crew changes</h2>
            {news.length ? <ul class="stub">{news.map((entry) => <li><a href={`/dashboard/roster/${entry.member_id}`}>{entry.name}</a> {CHANGE[entry.kind] ?? entry.kind}<br /><span class="muted small">{[entry.detail, day(entry.at)].filter(Boolean).join(", ")}</span></li>)}</ul> : <p class="muted">Joins, leaves and rank changes show up here.</p>}
          </section>
        </div>
      </div>
    </Dash>
  );
};
const CHANGE: Record<string, string> = { joined: "joined", rejoined: "came back", left: "left", renamed: "changed name", rank: "changed rank" };

export const Roster: FC<{ shell: Shell; groups: { section: Section | null; members: Member[] }[]; past: Member[]; synced: string; canSync: boolean }> = ({ shell, groups, past, synced, canSync }) => {
  const staff = shell.viewer!.level >= STAFF;
  return (
    <Dash shell={shell} title="Roster">
      <div class="head">
        <div><h1>Roster</h1><p class="muted">{synced ? `Last synced with the game ${day(synced)}` : "Not synced with the game yet"}</p></div>
        {canSync ? <form method="post" action="/dashboard/sync"><button class="btn primary">Sync with GTA World</button></form> : null}
      </div>
      {groups.length === 0 ? <p class="empty">Nobody's on the roster yet. {shell.viewer!.level >= ADMIN ? <>Paste your member list in below, or sync with the game.</> : null}</p> : groups.map(({ section, members }) => (
        <section>
          <h2>{section?.name ?? "No section yet"}</h2>
          <div class="scroll even"><table>
            <thead><tr><th>Name</th><th>Job</th><th>Callsign</th><th>Phone</th><th class="right">ABAS</th><th>Status</th></tr></thead>
            <tbody>{members.map((member) => (
              <tr>
                <td><a href={`/dashboard/roster/${member.id}`}>{member.name}</a>{member.is_alt ? <span class="sub">(( Alt ))</span> : null}{member.hidden ? <span class="sub">Hidden from crew and website</span> : null}</td>
                <td>{member.title || member.rank_name || "Not set"}<span class="sub">{member.title && member.rank_name ? `${member.rank_name}, ` : ""}rank {member.rank}</span></td>
                <td>{member.callsign || "–"}</td><td class="num">{member.phone || "–"}</td>
                <td class="right num">{member.abas === null ? "–" : member.abas.toFixed(2)}</td>
                <td><Tag of={MEMBER_STATUS[member.status]} /></td>
              </tr>
            ))}</tbody>
          </table></div>
        </section>
      ))}
      {staff ? (
        <section class="card"><details class="fold" open={groups.length === 0}>
          <summary>Add people by hand</summary>
          <form class="stack" method="post" action="/dashboard/roster/import">
            <label class="f">One person a line: name, rank, rank number<span class="hint">Commas or tabs both work. Anybody already listed gets their rank updated.</span>
              <textarea name="list" required placeholder={"Jane Doe, Truck Driver, 2"} /></label>
            <div><button class="btn primary">Add to the roster</button></div>
          </form>
        </details></section>
      ) : null}
      {staff && past.length ? <section class="card"><details class="fold"><summary>People who've left ({past.length})</summary><ul class="stub">{past.map((member) => <li><a href={`/dashboard/roster/${member.id}`}>{member.name}</a> <span class="muted">{member.rank_name}, left {day(member.left_at!)}</span></li>)}</ul></details></section> : null}
    </Dash>
  );
};

const SD_ROLES = { "": "No", owner: "Registered owner", manager: "Manager", employee: "Employee" };
export const MemberPage: FC<{ shell: Shell; member: Member; sections: Section[]; section: Section | null; history: { kind: string; detail: string; at: string }[]; jobs: Job[] }> = ({ shell, member, sections, section, history, jobs }) => {
  const staff = shell.viewer!.level >= STAFF;
  return (
    <Dash shell={shell} title={member.name}>
      <div class="head"><div><h1>{member.name}</h1><p class="muted">{member.title || member.rank_name || "No rank yet"}{section ? `, ${section.name}` : ""}</p></div>{member.left_at ? <span class="tag bad">Left {day(member.left_at)}</span> : <Tag of={MEMBER_STATUS[member.status]} />}</div>
      <div class="two">
        <div>
          <section><h2>Jobs</h2>{jobs.length ? <JobTable jobs={jobs} viewer={shell.viewer!} /> : <p class="empty">No jobs logged yet.</p>}</section>
          {staff ? (
            <section class="card"><h2>Edit</h2>
              <form class="stack" method="post" action={`/dashboard/roster/${member.id}`}>
                <div class="fields">
                  <label class="f">Job title<span class="hint">Shown instead of the in-game rank.</span><input name="title" maxlength={60} value={member.title} /></label>
                  <label class="f">Section<span class="hint">Picked by rank unless you choose one.</span><select name="section"><option value="">By rank</option>{sections.map((item) => <option value={String(item.id)} selected={item.id === member.section_id}>{item.name}</option>)}</select></label>
                  <label class="f">Callsign<input name="callsign" maxlength={20} value={member.callsign} /></label>
                  <label class="f">Phone<input name="phone" maxlength={20} value={member.phone} /></label>
                  <label class="f">Email<input name="email" maxlength={80} value={member.email} /></label>
                  <label class="f">(( SD forum account ))<input name="forum" maxlength={60} value={member.forum} /></label>
                  <label class="f">On the SD tow paperwork?<select name="sd_role">{Object.entries(SD_ROLES).map(([key, label]) => <option value={key} selected={member.sd_role === key}>{label}</option>)}</select></label>
                  <label class="f">Status<select name="status"><Options of={MEMBER_STATUS} value={member.status} /></select></label>
                </div>
                <label class="f">Notes<span class="hint">Only managers see these.</span><textarea name="notes" maxlength={4000}>{member.notes}</textarea></label>
                <label class="check"><input type="checkbox" name="hidden" checked={Boolean(member.hidden)} />Hide from the crew roster and the website</label>
                <div class="row spread"><button class="btn primary">Save</button>{member.char_id === null && !member.left_at ? <button class="btn danger small" formaction={`/dashboard/roster/${member.id}/left`} data-confirm="Press again to confirm">Take off the roster</button> : null}</div>
              </form>
            </section>
          ) : null}
        </div>
        <section class="card"><h2>History</h2>{history.length ? <ul class="stub">{history.map((entry) => <li><strong>{(CHANGE[entry.kind] ?? entry.kind).replace(/^./, (letter) => letter.toUpperCase())}</strong><br /><span class="muted small">{[entry.detail, day(entry.at)].filter(Boolean).join(", ")}</span></li>)}</ul> : <p class="muted">Nothing yet.</p>}</section>
      </div>
    </Dash>
  );
};

export interface ActivityRow { id: number; name: string; status: Member["status"]; abas: number | null; jobs: number; billed: number; last: string | null }
export const Activity: FC<{ shell: Shell; rows: ActivityRow[]; days: number }> = ({ shell, rows, days }) => (
  <Dash shell={shell} title="Activity">
    <div class="head"><div><h1>Activity</h1><p class="muted">Who's been working over the last {days} days.</p></div></div>
    <div class="filters">{[7, 30, 90].map((option) => <a href={`?days=${option}`} aria-current={option === days ? "true" : undefined}>{option} days</a>)}</div>
    {rows.length === 0 ? <p class="empty">Once there's a crew on the roster, this shows who's active.</p> : (
      <div class="scroll"><table>
        <thead><tr><th>Name</th><th class="right">Jobs</th><th class="right">Billed</th><th>Last job</th><th class="right">ABAS</th><th>Status</th></tr></thead>
        <tbody>{rows.map((row) => (
          <tr><td><a href={`/dashboard/roster/${row.id}`}>{row.name}</a></td><td class="right num">{row.jobs}</td><td class="right num">{money(row.billed)}</td><td>{row.last ? day(row.last) : <span class="muted">None logged</span>}</td><td class="right num">{row.abas === null ? "–" : row.abas.toFixed(2)}</td><td><Tag of={MEMBER_STATUS[row.status]} /></td></tr>
        ))}</tbody>
      </table></div>
    )}
  </Dash>
);

export const Jobs: FC<{ shell: Shell; jobs: Job[]; show: string; month: string; months: string[]; total: { count: number; billed: number; unpaid: number } }> = ({ shell, jobs, show, month, months, total }) => {
  const link = (next: { show?: string; month?: string }) => `?${new URLSearchParams({ show: next.show ?? show, month: next.month ?? month })}`;
  return (
    <Dash shell={shell} title="Job log">
      <div class="head"><div><h1>Job log</h1><p class="muted num">{total.count} {total.count === 1 ? "job" : "jobs"}, {money(total.billed)} billed, {money(total.unpaid)} not paid yet</p></div><a class="btn primary" href="/dashboard/jobs/new">Log a job</a></div>
      <div class="filters">
        {Object.entries({ all: "Everything", ...JOB_KINDS, unpaid: "Not paid" }).map(([key, label]) => <a href={link({ show: key })} aria-current={show === key ? "true" : undefined}>{label}</a>)}
      </div>
      <div class="filters">
        <a href={link({ month: "all" })} aria-current={month === "all" ? "true" : undefined}>All time</a>
        {months.map((item) => <a href={link({ month: item })} aria-current={month === item ? "true" : undefined}>{new Date(`${item}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })}</a>)}
      </div>
      {jobs.length ? <JobTable jobs={jobs} viewer={shell.viewer!} /> : <p class="empty">Nothing here. Try another filter, or log a job.</p>}
      {jobs.length < total.count ? <p class="muted">Showing the latest {jobs.length}. Pick a month to see the rest.</p> : null}
    </Dash>
  );
};

export const JobForm: FC<{ shell: Shell; job: Partial<Job>; members: Member[]; vehicles: Vehicle[]; rates: TowRates; problem: string | null }> = ({ shell, job, members, vehicles, rates, problem }) => (
  <Dash shell={shell} title={job.id ? "Edit job" : "Log a job"}>
    <h1>{job.id ? "Edit job" : "Log a job"}</h1>
    {problem ? <div class="flash bad inline" role="alert">{problem}</div> : null}
    <form class="card stack" method="post" action={job.id ? `/dashboard/jobs/${job.id}` : "/dashboard/jobs/new"} data-job data-rates={JSON.stringify(rates)}>
      <div class="fields">
        <label class="f">Kind of job<select name="kind">{Object.entries(JOB_KINDS).map(([key, label]) => <option value={key} selected={job.kind === key}>{label}</option>)}</select></label>
        <label class="f">Date<input type="date" name="day" required value={job.day} /></label>
        <label class="f">Driver<select name="member" required><option value="">Pick somebody</option>{members.map((member) => <option value={String(member.id)} selected={member.id === job.member_id}>{member.name}</option>)}</select></label>
        <label class="f">Our vehicle<input name="vehicle" list="fleet" maxlength={80} value={job.vehicle} /></label>
        <datalist id="fleet">{vehicles.map((vehicle) => <option value={[vehicle.model, vehicle.plate].filter(Boolean).join(", ")} />)}</datalist>
      </div>
      <div class="fields">
        <label class="f">Picked up from<input name="from" maxlength={120} value={job.place_from} /></label>
        <label class="f">Taken to<input name="to" maxlength={120} value={job.place_to} /></label>
      </div>
      <label class="f">What was the job?<input name="detail" required maxlength={200} value={job.detail} /></label>
      <fieldset data-kind="other"><legend>Billing</legend>
        <div class="fields">
          <label class="f">Customer<input name="client" maxlength={80} value={job.client} /></label>
          <label class="f">Billed ($)<input name="amount" inputmode="numeric" value={job.amount === undefined ? "" : String(job.amount)} /></label>
        </div>
      </fieldset>
      <fieldset data-kind="lssd"><legend>LSSD contract</legend>
        <div class="stack">
          <div class="fields">
            <label class="f">Vehicle you towed<span class="hint">Model and plate. Leave it blank if it had no plate.</span><input name="target" maxlength={80} value={job.target} /></label>
            <label class="f">Deputy who called it in<span class="hint">Only calls a deputy asked for can be billed.</span><input name="deputy" maxlength={80} value={job.deputy} /></label>
          </div>
          <label class="check"><input type="checkbox" name="city" checked={Boolean(job.city)} />Inside Los Santos city limits{rates.city ? ` (${money(rates.city)})` : ""}</label>
          <label class="check"><input type="checkbox" name="recovery" checked={Boolean(job.recovery)} />Off-road, ditch or water recovery{rates.recovery ? ` (${money(rates.recovery)})` : ""}</label>
          <p>This one bills <strong class="num" data-total>{money(rates.base)}</strong>.</p>
        </div>
      </fieldset>
      <div><button class="btn primary">{job.id ? "Save" : "Log it"}</button></div>
    </form>
  </Dash>
);

export const JobPage: FC<{ shell: Shell; job: Job; post: Filled | null; editable: boolean }> = ({ shell, job, post, editable }) => (
  <Dash shell={shell} title={`Job ${job.id}`}>
    <div class="head"><div><h1>{JOB_KINDS[job.kind]}</h1><p class="muted">Job {job.id}, {day(job.day)}</p></div>
      {editable ? <div class="row"><a class="btn" href={`/dashboard/jobs/${job.id}/edit`}>Edit</a><form method="post" action={`/dashboard/jobs/${job.id}/delete`}><button class="btn danger" data-confirm="Press again to delete">Delete</button></form></div> : null}</div>
    <section class="card"><dl class="facts">
      <dt>Driver</dt><dd>{job.member_name ?? "Not set"}</dd>
      <dt>Job</dt><dd>{job.detail}</dd>
      {route(job) ? <><dt>Route</dt><dd>{route(job)}</dd></> : null}
      {job.vehicle ? <><dt>Our vehicle</dt><dd>{job.vehicle}</dd></> : null}
      {job.client ? <><dt>Customer</dt><dd>{job.client}</dd></> : null}
      <dt>Billed</dt><dd class="num">{money(job.amount)}, {job.paid ? "paid" : "not paid yet"}</dd>
    </dl></section>
    {post ? <section><Post id="post" title="For the tow log" post={post} note="Post this as a reply to our tow log topic on the Sheriff's forum." /></section> : null}
  </Dash>
);

const Post: FC<{ id: string; title: string; post: Filled; note?: string; children?: unknown }> = ({ id, title, post, note, children }) => (
  <article class="paper">
    <div class="row spread"><h3>{title}</h3><div class="row"><button class="btn small primary" data-copy={`#${id}`} hidden>Copy</button>{children as never}</div></div>
    {note ? <p class="muted">{note}</p> : null}
    {post.missing.length ? <p class="gap"><strong>Still missing:</strong> {post.missing.join(", ")}.</p> : null}
    <pre class="post" id={id} tabindex={0}>{post.text}</pre>
  </article>
);

const FORUM_TABS = { calls: "Finished calls", topic: "Tow log topic", billing: "Billing", bid: "Tender bid", templates: "Templates" };
const ForumHead: FC<{ tab: string; topic: string }> = ({ tab, topic }) => <>
  <div class="head"><div><h1>SD forum</h1><p class="muted">Every post the Sheriff's Department needs from us, filled in and ready to paste.</p></div>{topic ? <a class="btn" href={topic} target="_blank" rel="noreferrer">Open our tow log topic</a> : null}</div>
  <div class="filters">{Object.entries(FORUM_TABS).map(([key, label]) => <a href={key === "calls" ? "/dashboard/forum" : `/dashboard/forum/${key}`} aria-current={key === tab ? "true" : undefined}>{label}</a>)}</div>
</>;

export const ForumCalls: FC<{ shell: Shell; topic: string; calls: { job: Job; post: Filled }[]; done: Job[] }> = ({ shell, topic, calls, done }) => (
  <Dash shell={shell} title="SD forum"><ForumHead tab="calls" topic={topic} />
    <section><h2>To post{calls.length ? ` (${calls.length})` : ""}</h2>
      {calls.length === 0 ? <p class="empty">Every contract tow in the job log has been posted. <a href="/dashboard/jobs/new?kind=lssd">Log a new one</a>.</p> : calls.map(({ job, post }) => (
        <Post id={`call-${job.id}`} title={`${day(job.day)}, ${job.member_name ?? "no driver"}, ${money(job.amount)}`} post={post}>
          <form method="post" action={`/dashboard/forum/${job.id}/posted`}><button class="btn small">Mark posted</button></form><a href={`/dashboard/jobs/${job.id}/edit`}>Edit</a>
        </Post>
      ))}
    </section>
    {done.length ? <section class="card"><details class="fold"><summary>Already posted ({done.length})</summary><ul class="stub">{done.map((job) => <li class="row spread"><span><a href={`/dashboard/jobs/${job.id}`}>{day(job.day)}</a> <span class="muted">{job.member_name}, {money(job.amount)}</span></span><form method="post" action={`/dashboard/forum/${job.id}/posted`}><button class="linkish">Not posted after all</button></form></li>)}</ul></details></section> : null}
  </Dash>
);
export const ForumPost: FC<{ shell: Shell; topic: string; tab: "topic" | "billing" | "bid"; post: Filled; period?: Period; unpaid?: number }> = ({ shell, topic, tab, post, period, unpaid }) => (
  <Dash shell={shell} title="SD forum"><ForumHead tab={tab} topic={topic} />
    {period ? <form class="card row period" method="get"><label class="f">From<input type="date" name="from" required value={period.from} /></label><label class="f">To<input type="date" name="to" required value={period.to} /></label><button class="btn">Show it</button></form> : null}
    <Post id="post" title={FORUM_TABS[tab]} post={post} note={{ topic: "The first post in the topic. The monthly billing is counted from the job log, so paste it over the old one when a month changes.", billing: "Every contract tow between those dates, with the total.", bid: "Our bid, with today's crew and rates." }[tab]} />
    {period && unpaid ? <form class="card row spread settle" method="post" action="/dashboard/forum/settle"><input type="hidden" name="from" value={period.from} /><input type="hidden" name="to" value={period.to} /><span>Once the Sheriff pays, mark the {unpaid} unpaid {unpaid === 1 ? "call" : "calls"} from those dates as paid.</span><button class="btn small" data-confirm="Press again to confirm">Mark them paid</button></form> : null}
  </Dash>
);
export const ForumTemplates: FC<{ shell: Shell; topic: string; templates: (Template & { filled: Filled | null })[] }> = ({ shell, topic, templates }) => (
  <Dash shell={shell} title="Templates"><ForumHead tab="templates" topic={topic} />
    <p>If the Sheriff changes the format, change it here and every post follows. You can add your own posts too.</p>
    <section class="card"><details class="fold"><summary>What you can drop into a template</summary><dl class="facts">{Object.entries(PLACEHOLDERS).map(([key, text]) => <><dt><code>{`{{${key}}}`}</code></dt><dd>{text}</dd></>)}</dl></details></section>
    {[...templates, null].map((template) => (
      <section>
        {template?.filled ? <Post id={`own-${template.id}`} title={template.name} post={template.filled} /> : null}
        <details class="fold card" open={template === null && templates.every((item) => item.slug)}><summary>{template ? `Edit ${template.name}` : "Add your own post"}</summary>
          <form class="stack" method="post" action="/dashboard/forum/templates"><input type="hidden" name="id" value={template ? String(template.id) : ""} />
            <label class="f">Name<input name="name" required maxlength={60} value={template?.name} /></label>
            <label class="f">Post<textarea class="code" name="body" required maxlength={20000} rows={12}>{template ? `\n${template.body}` : ""}</textarea></label>
            <div class="row spread"><button class="btn primary">Save</button>{template ? <button class="btn small" name="remove" value="1" formnovalidate data-confirm="Press again to confirm">{template.slug ? "Put the original back" : "Delete"}</button> : null}</div>
          </form></details>
      </section>
    ))}
  </Dash>
);

export const Fleet: FC<{ shell: Shell; vehicles: Vehicle[] }> = ({ shell, vehicles }) => {
  const staff = shell.viewer!.level >= STAFF;
  return (
    <Dash shell={shell} title="Fleet">
      <div class="head"><h1>Fleet</h1></div>
      {vehicles.length === 0 ? <p class="empty">No vehicles yet. They come in when you sync with the game, or you can add them by hand.</p> : (
        <section><div class="scroll"><table>
          <thead><tr><th>Vehicle</th><th>Owner</th><th class="right">Driven</th><th class="right">Since service</th><th>Status</th></tr></thead>
          <tbody>{vehicles.map((vehicle) => (
            <tr>
              <td><strong>{vehicle.model}</strong><span class="sub num">{vehicle.plate || "No plate"}</span></td>
              <td>{vehicle.owner || "–"}</td>
              <td class="right num">{vehicle.distance === null ? "–" : Math.round(vehicle.distance).toLocaleString("en-US")}</td>
              <td class="right num">{vehicle.distance === null || vehicle.serviced_at_distance === null ? "–" : Math.round(vehicle.distance - vehicle.serviced_at_distance).toLocaleString("en-US")}</td>
              <td><Tag of={VEHICLE_STATUS[vehicle.status]} />{vehicle.note ? <span class="sub">{vehicle.note}</span> : null}
                {staff ? <details class="fold small"><summary>Change</summary><form class="stack" method="post" action={`/dashboard/fleet/${vehicle.id}`}>
                  <label class="f">Status<select name="status"><Options of={VEHICLE_STATUS} value={vehicle.status} /></select></label>
                  <label class="f">Note<input name="note" maxlength={120} value={vehicle.note} /></label>
                  <div class="row"><button class="btn small primary">Save</button>{vehicle.game_id === null ? <button class="btn small danger" formaction={`/dashboard/fleet/${vehicle.id}/delete`} data-confirm="Press again to remove">Remove</button> : null}</div>
                </form></details> : null}</td>
            </tr>
          ))}</tbody>
        </table></div></section>
      )}
      {staff ? <section class="card"><details class="fold" open={vehicles.length === 0}><summary>Add a vehicle by hand</summary>
        <form class="stack" method="post" action="/dashboard/fleet"><div class="fields">
          <label class="f">Model<input name="model" required maxlength={60} /></label><label class="f">Plate<input name="plate" maxlength={12} /></label><label class="f">Owner<input name="owner" maxlength={60} /></label>
        </div><div><button class="btn primary">Add vehicle</button></div></form></details></section> : null}
    </Dash>
  );
};

export const Inbox: FC<{ shell: Shell; requests: Request[]; show: string }> = ({ shell, requests, show }) => (
  <Dash shell={shell} title="Inbox">
    <div class="head"><h1>Inbox</h1></div>
    <div class="filters">{Object.entries({ open: "Open", application: "Applications", booking: "Bookings", closed: "Closed" }).map(([key, label]) => <a href={`?show=${key}`} aria-current={show === key ? "true" : undefined}>{label}</a>)}</div>
    {requests.length === 0 ? <p class="empty">Nothing here.</p> : (
      <div class="scroll"><table><thead><tr><th>From</th><th>About</th><th>Sent</th><th>Status</th></tr></thead>
        <tbody>{requests.map((request) => <tr><td><a href={`/dashboard/inbox/${request.id}`}>{request.name}</a><span class="sub num">{request.phone}</span></td><td>{request.subject}<span class="sub">{request.kind === "application" ? "Application" : "Booking"}</span></td><td>{day(request.created_at)}</td><td><Tag of={REQUEST_STATUS[request.status]} /></td></tr>)}</tbody></table></div>
    )}
  </Dash>
);

export const RequestPage: FC<{ shell: Shell; request: Request; notes: { author: string; body: string; at: string }[] }> = ({ shell, request, notes }) => (
  <Dash shell={shell} title={request.name}>
    <div class="head"><div><h1>{request.name}</h1><p class="muted">{request.kind === "application" ? "Applied for" : "Booking for"} {request.subject}, {day(request.created_at)}</p></div><Tag of={REQUEST_STATUS[request.status]} /></div>
    <div class="two">
      <section class="card"><dl class="facts"><dt>Phone</dt><dd class="num">{request.phone}</dd>{(JSON.parse(request.answers) as [string, string][]).map(([label, value]) => <><dt>{label}</dt><dd>{value || "–"}</dd></>)}<dt>GTA World account</dt><dd>{request.account_id ? "Signed in, character confirmed" : "Not signed in, so the name isn't confirmed"}</dd></dl></section>
      <div>
        <section class="card"><h2>Answer</h2><form class="stack" method="post" action={`/dashboard/inbox/${request.id}`}>
          <label class="f">Status<select name="status"><Options of={REQUEST_STATUS} value={request.status} /></select></label>
          <label class="f">Reply<span class="hint">{request.account_id ? "They see this under My requests." : "They weren't signed in and won't see this. Call them instead."}</span><textarea name="reply" maxlength={2000}>{request.reply}</textarea></label>
          <div><button class="btn primary">Save</button></div></form></section>
        <section class="card"><h2>Notes</h2>
          {notes.length ? <ul class="stub">{notes.map((note) => <li><span class="reply">{note.body}</span><br /><span class="muted small">{note.author}, {day(note.at)}</span></li>)}</ul> : <p class="muted">Only managers see these.</p>}
          <form class="stack" method="post" action={`/dashboard/inbox/${request.id}/note`}><label class="f">Add a note<textarea name="body" required maxlength={2000} /></label><div><button class="btn small">Add note</button></div></form></section>
      </div>
    </div>
  </Dash>
);

export interface AccountRow { id: number; username: string; access: string | null; level: number; member: string | null }
const LEVEL_LABEL = ["No access", "Crew", "Manager", "Admin"];
export const Settings: FC<{ shell: Shell; values: Record<SettingKey, string>; sections: Section[]; positions: Position[]; accounts: AccountRow[]; gtaw: boolean; redirect: string }> = ({ shell, values, sections, positions, accounts, gtaw, redirect }) => {
  const Field: FC<{ name: SettingKey; label: string; hint?: string }> = ({ name, label, hint }) => <label class="f">{label}{hint ? <span class="hint">{hint}</span> : null}<input name={name} maxlength={200} value={values[name]} /></label>;
  return (
    <Dash shell={shell} title="Settings">
      <h1>Settings</h1>
      <section class="card"><h2>GTA World</h2>
        {gtaw ? <><p>Sign-in is on. {values.faction_id ? `Senora is faction ${values.faction_id}.` : "Press Sync and the site finds Senora's faction number by itself."} It also syncs whenever an admin signs in.</p><form method="post" action="/dashboard/sync"><button class="btn primary">Sync now</button></form></>
          : <p>Sign-in is off. Ask GTA World for an API client with <code>{redirect}</code> as the redirect address, then set GTAW_CLIENT_ID and GTAW_CLIENT_SECRET where the site runs. Until then you can still add people and vehicles by hand.</p>}
      </section>
      <section class="card"><h2>Company</h2><form class="stack" method="post" action="/dashboard/settings">
        <div class="fields"><Field name="tagline" label="One line about us" hint="Shown in search results and link previews." /><Field name="address" label="Address" /><Field name="phone" label="Phone" hint="Shown across the website once it's set." /><Field name="discord" label="Discord invite" hint="Starts with https://" /></div>
        <h3>LSSD tow rates</h3><div class="fields"><Field name="tow_base" label="Base rate ($)" /><Field name="tow_city" label="City callout ($)" /><Field name="tow_recovery" label="Off-road recovery ($)" /><Field name="tow_cap" label="Most a call can bill ($)" /></div>
        <h3>SD paperwork</h3><div class="fields"><Field name="registration" label="Business number" /><Field name="tow_trucks" label="Tow trucks available" /><label class="f">Contract start date<input type="date" name="contract_start" value={values.contract_start} /></label><Field name="topic_url" label="Our tow log topic" hint="The link to it on the Sheriff's forum." /></div>
        <h3>Who gets in</h3><div class="fields"><Field name="staff_rank" label="Manager from rank" hint="Can edit the roster, jobs, inbox and SD posts." /><Field name="admin_rank" label="Admin from rank" hint="Can also change these settings." /><Field name="faction_id" label="Faction number" hint="Leave blank to find it on the next sync." /></div>
        <div><button class="btn primary">Save</button></div></form></section>
      <section class="card"><h2>Roster sections</h2><p class="muted">Somebody lands in the first section with a word from their rank name. Clear a name to remove the section.</p>
        <form class="stack" method="post" action="/dashboard/settings/sections">{[...sections, null].map((section) => <div class="fields"><input type="hidden" name="id" value={section ? String(section.id) : ""} /><label class="f">{section ? "Section" : "New section"}<input name="name" maxlength={40} value={section?.name} /></label><label class="f">Words in the rank<input name="ranks" maxlength={300} value={section?.ranks} /></label></div>)}<div><button class="btn primary">Save sections</button></div></form></section>
      <section class="card"><h2>Open jobs</h2><p class="muted">Set one to No to stop taking applications for it. Clear a name to remove it.</p>
        <form class="stack" method="post" action="/dashboard/settings/positions">{[...positions, null].map((position) => <fieldset><legend>{position?.name ?? "New job"}</legend><div class="stack"><input type="hidden" name="id" value={position ? String(position.id) : ""} /><div class="fields"><label class="f">Name<input name="name" maxlength={60} value={position?.name} /></label><label class="f">Pay<span class="hint">Leave blank to not show it.</span><input name="pay" maxlength={60} value={position?.pay} /></label><label class="f">Hiring?<select name="open"><option value="1">Yes</option><option value="0" selected={position ? !position.open : false}>No</option></select></label></div><label class="f">What it is<input name="blurb" maxlength={300} value={position?.blurb} /></label></div></fieldset>)}<div><button class="btn primary">Save jobs</button></div></form></section>
      <section><h2>Who's signed in before</h2>{accounts.length === 0 ? <p class="empty">Nobody yet.</p> : <div class="scroll"><table><thead><tr><th>Account</th><th>Character</th><th>Can do</th><th>Change it</th></tr></thead><tbody>{accounts.map((account) => <tr><td>{account.username}</td><td>{account.member ?? <span class="muted">Not on the roster</span>}</td><td>{LEVEL_LABEL[account.level]}</td><td><form class="row" method="post" action={`/dashboard/settings/access/${account.id}`}><select name="access" aria-label={`Access for ${account.username}`}><option value="">By rank</option>{(["none", "crew", "staff", "admin"] as const).map((level, index) => <option value={level} selected={account.access === level}>{LEVEL_LABEL[index]}</option>)}</select><button class="btn small">Save</button></form></td></tr>)}</tbody></table></div>}</section>
    </Dash>
  );
};

export const AuditLog: FC<{ shell: Shell; rows: { at: string; who: string; what: string }[] }> = ({ shell, rows }) => (
  <Dash shell={shell} title="Audit log"><div class="head"><div><h1>Audit log</h1><p class="muted">The last 300 changes. Times are UTC.</p></div></div>
    {rows.length === 0 ? <p class="empty">Nothing yet.</p> : <div class="scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>{rows.map((row) => <tr><td class="num">{day(row.at)} {row.at.slice(11, 16)}</td><td>{row.who}</td><td>{row.what}</td></tr>)}</tbody></table></div>}
  </Dash>
);
