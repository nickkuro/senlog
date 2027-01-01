# Senora Logistics

The website and crew dashboard for Senora Logistics (GTA:W).

**Website:** services, crew, hiring, booking a job and applying.

**Crew dashboard:**

- **Roster** synced from GTA World or added by hand, with sections, joins, leaves, renames and rank changes
- **Job log** for trucking, towing, LSSD tows and air freight, with what's billed and what's paid
- **SD forum** posts ready to copy: a reply for each finished call, the tow log topic, billing and the tender bid. The templates can be edited, and you can add your own
- **Activity, fleet, inbox, settings and an audit log**

Same stack as Sustainable Horizons and Harmony Hills: TypeScript, Hono and SQLite. There's no Discord bot in this one.

## Running it

In Portainer: Stacks, Add stack, Repository, and point it at this repo. Set these:

| Variable | Needed | What it is |
|---|---|---|
| `PUBLIC_URL` | yes | The address people visit, `https://` and no slash at the end |
| `OWNER_KEY` | to start | A long secret, 20 characters or more, that signs you in at `/owner` |
| `GTAW_CLIENT_ID`, `GTAW_CLIENT_SECRET` | later | From GTA World, for crew sign-in and syncing |

It listens on `127.0.0.1:1139`, so point the web server at that. The web server must pass on the visitor's address in `X-Forwarded-For`, or the limit on how often somebody can send a form is shared by everybody. The data lives in the `senlog-data` volume.

On your own machine: `npm install`, `npm run build`, `npm start`. For a filled-in copy on made-up people, `npm run demo`.

## First time in

1. Go to `/owner` and sign in with the key.
2. In Settings, fill in the phone number, the LSSD tow rates and the SD paperwork.
3. Put the crew on the roster. Open each tow driver and set whether they're on the SD paperwork.

Once GTA World gives you a client ID, register `<PUBLIC_URL>/auth/callback` as the redirect address, set the two variables, sign in with the owner key and press **Sync**. That makes your GTA World account an admin. After that, clear `OWNER_KEY`.

## Good to know

- Access goes by in-game rank, set in Settings: rank 12 and up is a manager, 14 and up is an admin. Somebody who leaves the faction loses access on the next sync.
- GTA World tokens are used once and never stored. So syncing happens when an admin signs in or presses Sync, not on a timer.
- This repo is public. Keep names, phone numbers and rates in the site's settings, not in here.

`npm test` runs the tests. The fonts are Zilla Slab and Public Sans, both under the Open Font License.
