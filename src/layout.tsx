import type { FC, PropsWithChildren } from "hono/jsx";
import { icon, MESAS, type IconName } from "./art.js";
import { ADMIN, STAFF, type Viewer } from "./auth.js";

export type Theme = "light" | "dark" | null;
export interface Flash { tone: "ok" | "bad"; text: string }
export interface Shell {
  path: string; theme: Theme; viewer: Viewer | null; flash: Flash | null; signIn: boolean; version: string;
  settings: { tagline: string; phone: string; address: string; discord: string };
  waiting: number;
}

export const Ico: FC<{ name: IconName }> = ({ name }) => <span class="svg" dangerouslySetInnerHTML={{ __html: icon(name) }} />;
export const Svg: FC<{ html: string }> = ({ html }) => <span class="svg" dangerouslySetInnerHTML={{ __html: html }} />;

export const day = (iso: string): string =>
  new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

const Page: FC<PropsWithChildren<{ shell: Shell; title: string; body?: string; hidden?: boolean }>> = ({ shell, title, body, hidden, children }) => (
  <html lang="en" data-theme={shell.theme ?? undefined}>
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title === "Home" ? "Senora Logistics" : `${title} | Senora Logistics`}</title>
      <meta name="description" content={shell.settings.tagline} />
      {hidden ? <meta name="robots" content="noindex" /> : null}
      <link rel="icon" href="/assets/logo.svg" type="image/svg+xml" />
      <link rel="stylesheet" href={`/assets/site.css?v=${shell.version}`} />
      <script type="module" src={`/assets/site.js?v=${shell.version}`} />
    </head>
    <body class={body}>
      <a class="skip" href="#main">Skip to the page</a>
      {children}
    </body>
  </html>
);

const ThemeSwitch: FC<{ shell: Shell }> = ({ shell }) => (
  <form class="theme" method="post" action="/theme" aria-label="Page colours">
    <input type="hidden" name="next" value={shell.path} />
    {(["auto", "light", "dark"] as const).map((theme) => (
      <button name="theme" value={theme} aria-pressed={(shell.theme ?? "auto") === theme ? "true" : "false"}>{theme[0]!.toUpperCase() + theme.slice(1)}</button>
    ))}
  </form>
);
const FlashLine: FC<{ flash: Flash | null }> = ({ flash }) => (flash ? <div class={`flash ${flash.tone}`} role="status">{flash.text}</div> : null);
const OOC = "(( Not an official GTA:World website. Operated by Awucard. ))";

const Brand: FC<{ sub: string; href?: string }> = ({ sub, href = "/" }) => (
  <a class="brand" href={href}>
    <img src="/assets/logo.svg" alt="" width="48" height="48" />
    <span>Senora Logistics<small>{sub}</small></span>
  </a>
);

const LINKS = [["/services", "Services"], ["/crew", "Crew"], ["/jobs", "Join us"], ["/book", "Book a job"]] as const;

export const Site: FC<PropsWithChildren<{ shell: Shell; title: string }>> = ({ shell, title, children }) => {
  const account = shell.viewer
    ? shell.viewer.level > 0 ? { href: "/dashboard", label: "Dashboard" } : { href: "/me", label: "My requests" }
    : shell.signIn ? { href: "/auth/login?next=/me", label: "Sign in with GTA World" } : null;
  const links = LINKS.map(([href, label]) => <a href={href} aria-current={shell.path === href ? "page" : undefined}>{label}</a>);
  return (
    <Page shell={shell} title={title}>
      <header class="site-head">
        <div class="wrap">
          <Brand sub="Sandy Shores" />
          <nav class="nav" aria-label="Main">{links}{account ? <a class="btn small" href={account.href}>{account.label}</a> : null}</nav>
          <details class="menu">
            <summary class="btn small">Menu</summary>
            <nav aria-label="Menu">{links}{account ? <a href={account.href}>{account.label}</a> : null}</nav>
          </details>
        </div>
        <div class="hazard" aria-hidden="true" />
      </header>
      <FlashLine flash={shell.flash} />
      <main id="main">{children}</main>
      <footer class="site">
        <Svg html={MESAS} />
        <div class="wrap">
          <div class="cols">
            <Brand sub={shell.settings.address} />
            <nav aria-label="Footer">
              {links}
              {shell.settings.phone ? <span>Phone <strong class="num">{shell.settings.phone}</strong></span> : null}
              {/^https:\/\//.test(shell.settings.discord) ? <a href={shell.settings.discord}>(( Discord ))</a> : null}
            </nav>
          </div>
          <div class="ooc"><span>{OOC}</span><ThemeSwitch shell={shell} /></div>
        </div>
      </footer>
    </Page>
  );
};

const NAV: { href: string; label: string; icon: IconName; level: number }[] = [
  { href: "/dashboard", label: "Overview", icon: "overview", level: 1 },
  { href: "/dashboard/roster", label: "Roster", icon: "roster", level: 1 },
  { href: "/dashboard/activity", label: "Activity", icon: "activity", level: 1 },
  { href: "/dashboard/jobs", label: "Job log", icon: "jobs", level: 1 },
  { href: "/dashboard/fleet", label: "Fleet", icon: "trucking", level: 1 },
  { href: "/dashboard/inbox", label: "Inbox", icon: "inbox", level: STAFF },
  { href: "/dashboard/forum", label: "SD forum", icon: "towing", level: STAFF },
  { href: "/dashboard/settings", label: "Settings", icon: "settings", level: ADMIN },
  { href: "/dashboard/log", label: "Audit log", icon: "logs", level: ADMIN },
];

export const Dash: FC<PropsWithChildren<{ shell: Shell; title: string }>> = ({ shell, title, children }) => {
  const viewer = shell.viewer!;
  const current = (href: string) => (href === "/dashboard" ? shell.path === href : shell.path === href || shell.path.startsWith(`${href}/`));
  return (
    <Page shell={shell} title={title} body="dash" hidden>
      <header class="mast">
        <div class="wrap">
          <div class="top">
            <Brand sub="Crew dashboard" href="/dashboard" />
            <div class="who">
              <span class="name">{viewer.name}</span>
              <a href="/">Website</a>
              <form method="post" action="/auth/logout"><button class="linkish">Sign out</button></form>
            </div>
          </div>
          <nav class="dash-nav" aria-label="Dashboard">
            {NAV.filter((item) => viewer.level >= item.level).map((item) => (
              <a href={item.href} aria-current={current(item.href) ? "page" : undefined}>
                <Ico name={item.icon} />{item.label}
                {item.href.endsWith("inbox") && shell.waiting ? <span class="count" title={`${shell.waiting} waiting`}>{shell.waiting}</span> : null}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <div class="hazard" aria-hidden="true" />
      <FlashLine flash={shell.flash} />
      <main id="main"><div class="wrap">{children}</div></main>
      <footer class="dash-foot"><div class="wrap"><span>{OOC}</span><ThemeSwitch shell={shell} /></div></footer>
    </Page>
  );
};
