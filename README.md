# Senora Logistics tow reports

A small staff dashboard for LSSD contract tows (GTA:W).

- **Tow reports:** fill in a call, copy the finished post into the Sheriff's tow log, mark it posted, then mark it paid. Each call moves through the Submitted, Sent back, Posted and Paid tabs
- **Billing:** the billing summary for any dates, and the tow log's first post with the monthly totals
- **Drivers:** who's on the SD paperwork, and their contact details
- **Vehicles:** ask for maintenance or insurance. A bot can post it in the channel you pick
- **Joining:** people add themselves as drivers and get a code to send you in Discord
- **Settings:** tow rates, contract start date, the link to our topic, and the post formats

This is the stripped down version. The full website and crew dashboard are on `main`.

## Running it

In Portainer: Stacks, Add stack, Git Repository, this repo, with `refs/heads/stripped-down` as the reference. Set these:

| Variable | What it is |
|---|---|
| `PUBLIC_URL` | The address people visit, like `https://senlog.example.com` |
| `OWNER_KEY` | The owner password, 20 characters or more. Changing it signs you out everywhere |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Optional. Your Discord app, only needed for the two below |
| `DISCORD_BOT_TOKEN` | Optional. The bot that posts vehicle requests |
| `OWNER_DISCORD_ID` | Optional. Your Discord user ID. Only that account can open Settings. Until it's set, the key can |

It listens on `127.0.0.1:1139`, so point the web server at that. The web server must pass on the visitor's address in `X-Forwarded-For`, or everybody shares the limit on wrong passwords. Apache does this by itself.

## Who can do what

The site's open to anybody with the address. They can see, write and edit tow reports, mark them posted, and ask for maintenance or insurance.

Only you, signed in under **Owner**, can open Billing and Settings, mark calls paid, confirm, edit or remove drivers, send a report back, or delete one.

On your own character, press **This is me**. New reports and requests then start with you picked.

## New drivers

Somebody adds themselves on the Drivers page and gets a six character code to send you in #general. You'll see them on your Drivers page with the same code. If it came from the right person, press **Confirm**. Until then they can't be picked for a tow and aren't in any post.

## Locking Settings to your Discord, if you want it

Make an app in the [Discord developer portal](https://discord.com/developers/applications). Under OAuth2, add `<PUBLIC_URL>/auth/callback` as a redirect. Set the client ID, the secret and `OWNER_DISCORD_ID`. The owner key still does everything except Settings.

## The bot, if you want it

Without it, vehicle requests just stay on the site.

1. In a Discord app, open Bot, reset the token and set it as `DISCORD_BOT_TOKEN`. It doesn't need any of the privileged intents.
2. In Settings, use **Add the bot to your server**. It shows up once the client ID and secret are set.
3. Paste the channel's link or ID into Settings. The bot says hello there, so you know it works. In a private channel, give it View Channel, Send Messages and Embed Links first.

It doesn't stay connected, so it always shows as offline. Marking a request done updates its post.

## Good to know

The data lives in the `senlog-data` volume, the same one `main` uses. A database from `main` works here and still works if you go back, with everything in it kept. One that was started here won't work on `main`.

On your own machine: `npm install`, set `OWNER_KEY` in `.env`, `npm run build`, `npm start`. For a filled-in copy on made-up people, `npm run demo`.

This repo is public. Keep names, phone numbers and rates in the site, not in here.

`npm test` runs the tests. The fonts are Zilla Slab and Public Sans, both under the Open Font License.
