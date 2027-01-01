import type { FC } from "hono/jsx";
import { SCENE, STAMP } from "./art.js";
import type { Member, Position, Request, Section } from "./db.js";
import { Ico, Site, Svg, day, type Shell } from "./layout.js";

export const REQUEST_STATUS: Record<Request["status"], { label: string; tone: string }> = {
  new: { label: "New", tone: "warn" },
  reviewing: { label: "Being looked at", tone: "" },
  interview: { label: "Let's talk", tone: "ok" },
  accepted: { label: "Accepted", tone: "ok" },
  declined: { label: "Declined", tone: "bad" },
};

const SERVICES = [
  { icon: "trucking", name: "Trucking", text: "Freight hauled around Blaine County, from one load to a regular run. Tell us what it is and where it's going." },
  { icon: "towing", name: "Towing", text: "Broke down, wrecked or stuck in a ditch. Tell us where you are and we'll get you off the road." },
  { icon: "air", name: "Air freight", text: "For the loads that can't wait on the highway. We fly out of Sandy Shores airfield." },
] as const;

const Services: FC = () => (
  <div class="grid">
    {SERVICES.map((service) => (
      <article class="card service">
        <div class="badge"><Ico name={service.icon} /></div>
        <h3>{service.name}</h3>
        <p>{service.text}</p>
      </article>
    ))}
  </div>
);

const Positions: FC<{ positions: Position[] }> = ({ positions }) =>
  positions.length === 0 ? <p class="empty">Nothing open right now. Check back soon.</p> : (
    <div class="grid">
      {positions.map((position) => (
        <article class="card job-card">
          <span class="tag ok">Hiring</span>
          <h3>{position.name}</h3>
          <p>{position.blurb}</p>
          {position.pay ? <p><strong>{position.pay}</strong></p> : null}
          <a class="btn" href={`/apply?for=${position.id}`}>Apply</a>
        </article>
      ))}
    </div>
  );

const Sign: FC<{ phone: string }> = ({ phone }) => (
  <div class="sign">
    <div>
      <h2>Got something that needs moving?</h2>
      <p>{phone ? <>Call us on <strong class="num">{phone}</strong>, or send the details and we'll call you.</> : "Send us the details and we'll call you back."}</p>
    </div>
    <a class="btn primary" href="/book">Book a job</a>
  </div>
);

export const Home: FC<{ shell: Shell; positions: Position[] }> = ({ shell, positions }) => (
  <Site shell={shell} title="Home">
    <section class="hero">
      <div class="wrap">
        <div>
          <h1>If it's in Blaine County, we can move it.</h1>
          <p class="lead">Trucking, towing and air freight out of Sandy Shores. Tell us what you've got and where it needs to be, and we'll get it there.</p>
          <div class="row"><a class="btn primary" href="/book">Book a job</a><a class="btn" href="/jobs">Come work with us</a></div>
        </div>
        <div class="mirror"><div class="mirror-glass"><Svg html={SCENE} /></div><Svg html={STAMP} /></div>
      </div>
    </section>
    <section class="band"><div class="wrap"><h2>What we do</h2><Services /></div></section>
    <section class="band tint">
      <div class="wrap">
        <div class="head"><h2>We're hiring</h2><a class="btn small" href="/jobs">See all the jobs</a></div>
        <Positions positions={positions.slice(0, 3)} />
      </div>
    </section>
    <section class="band"><div class="wrap"><Sign phone={shell.settings.phone} /></div></section>
  </Site>
);

export const ServicesPage: FC<{ shell: Shell }> = ({ shell }) => (
  <Site shell={shell} title="Services">
    <div class="wrap page-head"><h1>Trucks, tows and planes</h1><p class="lead">All of it runs out of Sandy Shores, and all of it starts with one call.</p></div>
    <div class="wrap"><Services /></div>
    <section class="band">
      <div class="wrap split">
        <h2>How a job goes</h2>
        <ol class="steps">
          <li><h3>You tell us what you need</h3><p>What it is, where it is and where it's going. Call it in or send it through the site.</p></li>
          <li><h3>We call you with a price</h3><p>You'll know what it costs before a truck leaves the yard.</p></li>
          <li><h3>We get it done</h3><p>One of our crew takes it from start to finish, and it goes in our job log.</p></li>
        </ol>
      </div>
    </section>
    <div class="wrap"><Sign phone={shell.settings.phone} /></div>
  </Site>
);

export const CrewPage: FC<{ shell: Shell; groups: { section: Section | null; members: Member[] }[] }> = ({ shell, groups }) => (
  <Site shell={shell} title="Crew">
    <div class="wrap page-head"><h1>The crew</h1><p class="lead">The people behind the wheel, on the winch and in the cockpit.</p></div>
    <div class="wrap">
      {groups.length === 0 ? <p class="empty">We're putting the crew list together. Check back soon.</p> : groups.map(({ section, members }) => (
        <section class="crew">
          <h2>{section?.name ?? "The rest of the crew"}</h2>
          <div class="people">
            {members.map((member) => (
              <div class="person">
                <span class="initials" aria-hidden="true">{member.name.split(" ").map((part) => part[0]).slice(0, 2).join("")}</span>
                <span><strong>{member.name}</strong><br /><span class="muted">{member.title || member.rank_name}</span></span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  </Site>
);

export const JobsPage: FC<{ shell: Shell; positions: Position[] }> = ({ shell, positions }) => (
  <Site shell={shell} title="Join us">
    <div class="wrap page-head"><h1>Come work with us</h1><p class="lead">We're a county outfit looking for people who show up, look after the trucks and don't mind the dust.</p></div>
    <div class="wrap"><Positions positions={positions} /></div>
  </Site>
);

export type Values = Record<string, string>;
const Contact: FC<{ shell: Shell; values: Values }> = ({ shell, values }) => {
  const characters = shell.viewer?.accountId ? shell.viewer.characters : [];
  return (
    <div class="fields">
      <label class="f">Your name
        {characters.length > 0
          ? <select name="name" required>{characters.map((character) => <option selected={values.name === character.name}>{character.name}</option>)}</select>
          : <input name="name" required maxlength={60} value={values.name} autocomplete="off" />}
      </label>
      <label class="f">Phone number<input name="phone" required maxlength={20} inputmode="tel" value={values.phone} autocomplete="off" /></label>
      <label class="trap" aria-hidden="true">Leave this empty<input name="website" tabindex={-1} autocomplete="off" /></label>
    </div>
  );
};
const Problem: FC<{ text: string | null }> = ({ text }) => (text ? <div class="flash bad inline" role="alert">{text}</div> : null);

export const BookPage: FC<{ shell: Shell; values: Values; problem: string | null }> = ({ shell, values, problem }) => (
  <Site shell={shell} title="Book a job">
    <div class="wrap narrow page-head"><h1>Book a job</h1><p class="lead">Send us the details and we'll call you with a price.{shell.settings.phone ? <> If it can't wait, ring <strong class="num">{shell.settings.phone}</strong>.</> : null}</p></div>
    <div class="wrap narrow">
      <Problem text={problem} />
      <form class="card stack" method="post" action="/book">
        <Contact shell={shell} values={values} />
        <label class="f">What do you need?
          <select name="subject" required>{["Trucking", "Towing", "Air freight", "Something else"].map((name) => <option selected={values.subject === name}>{name}</option>)}</select>
        </label>
        <div class="fields">
          <label class="f">Where is it?<input name="from" required maxlength={120} value={values.from} /></label>
          <label class="f">Where's it going?<input name="to" maxlength={120} value={values.to} /></label>
        </div>
        <label class="f">What are we moving, and when?<textarea name="details" required maxlength={2000}>{values.details}</textarea></label>
        <div><button class="btn primary">Send it over</button></div>
      </form>
    </div>
  </Site>
);

export const ApplyPage: FC<{ shell: Shell; positions: Position[]; values: Values; problem: string | null }> = ({ shell, positions, values, problem }) => (
  <Site shell={shell} title="Apply">
    <div class="wrap narrow page-head"><h1>Apply for a job</h1><p class="lead">Keep it simple and tell it straight. Somebody from the office will get back to you.</p></div>
    <div class="wrap narrow">
      <Problem text={problem} />
      {positions.length === 0 ? <p class="empty">We're not taking applications right now. Check back soon.</p> : (
        <form class="card stack" method="post" action="/apply">
          <Contact shell={shell} values={values} />
          <div class="fields">
            <label class="f">Which job?
              <select name="position" required>{positions.map((position) => <option value={String(position.id)} selected={values.position === String(position.id)}>{position.name}</option>)}</select>
            </label>
            <label class="f">Age<input name="age" required inputmode="numeric" pattern="[0-9]{2}" maxlength={2} value={values.age} /></label>
          </div>
          <label class="f">What have you done before?<span class="hint">Driving, towing, flying, office work, anything that fits. Say so if you hold a CDL.</span><textarea name="experience" required maxlength={3000}>{values.experience}</textarea></label>
          <label class="f">Why Senora?<textarea name="why" required maxlength={3000}>{values.why}</textarea></label>
          <fieldset>
            <legend>(( Out of character ))</legend>
            <div class="fields">
              <label class="f">Discord username<input name="discord" required maxlength={40} value={values.discord} autocomplete="off" /></label>
              <label class="f">Timezone and usual hours<input name="hours" required maxlength={120} value={values.hours} autocomplete="off" /></label>
            </div>
          </fieldset>
          <div><button class="btn primary">Send application</button></div>
        </form>
      )}
    </div>
  </Site>
);

export const MePage: FC<{ shell: Shell; requests: Request[] }> = ({ shell, requests }) => (
  <Site shell={shell} title="My requests">
    <div class="wrap narrow page-head"><h1>My requests</h1><p class="lead">Everything you've sent us and where it's at.</p></div>
    <div class="wrap narrow">
      {requests.length === 0 ? <p class="empty">You haven't sent us anything yet. <a href="/book">Book a job</a> or <a href="/jobs">see who we're hiring</a>.</p> : requests.map((request) => (
        <article class="card mine">
          <div class="row spread"><h3>{request.kind === "application" ? `Application: ${request.subject}` : `Job: ${request.subject}`}</h3><span class={`tag ${REQUEST_STATUS[request.status].tone}`}>{REQUEST_STATUS[request.status].label}</span></div>
          <p class="muted">Sent {day(request.created_at)} as {request.name}</p>
          {request.reply ? <p class="reply"><strong>From the office:</strong> {request.reply}</p> : null}
        </article>
      ))}
      <form method="post" action="/auth/logout"><button class="linkish">Sign out</button></form>
    </div>
  </Site>
);

export const OwnerPage: FC<{ shell: Shell; problem: string | null }> = ({ shell, problem }) => (
  <Site shell={shell} title="Owner sign-in">
    <div class="wrap narrow page-head"><h1>Owner sign-in</h1><p class="lead">For setting the site up. Everybody else signs in with GTA World.</p></div>
    <div class="wrap narrow">
      <Problem text={problem} />
      <form class="card stack" method="post" action="/owner">
        <label class="f">Owner key<input type="password" name="key" required autocomplete="current-password" /></label>
        <div><button class="btn primary">Sign in</button></div>
      </form>
    </div>
  </Site>
);

export const Message: FC<{ shell: Shell; title: string; text: string }> = ({ shell, title, text }) => (
  <Site shell={shell} title={title}><div class="wrap narrow page-head"><h1>{title}</h1><p class="lead">{text}</p><a class="btn" href="/">Back to the front page</a></div></Site>
);
