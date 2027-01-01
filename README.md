# Senora Logistics tow reports

A small staff dashboard for LSSD contract tows (GTA:W).

- **Tow reports:** fill in a call, copy the finished post into the Sheriff's tow log, mark it posted, then mark it paid
- **Billing:** the billing summary for any dates, and the tow log's first post with the monthly totals
- **Drivers:** who's on the SD paperwork, and their contact details
- **Drivers can sign in** with a code you give them, or with Discord, to see their own reports, and to edit one that's been sent back to them
- **Vehicles:** anybody linked can ask for maintenance or insurance, and a bot posts it in the channel you pick
- **Settings:** tow rates, contract start date, the link to our topic, and the post formats

This is the stripped down version. The full website and crew dashboard are on `main`.

## Running it

In Portainer: Stacks, Add stack, Git Repository, this repo, with `refs/heads/stripped-down` as the reference. Set these:

| Variable | What it is |
|---|---|
| `PUBLIC_URL` | The address people visit, like `https://senlog.example.com` |
| `OWNER_KEY` | The manager password, 20 characters or more. Changing it signs everybody out |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Optional. Lets drivers sign in with Discord too |
| `DISCORD_BOT_TOKEN` | Optional. The bot that posts vehicle requests |
| `OWNER_DISCORD_ID` | Your Discord user ID. Only that account can open Settings. Until it's set, the key can |

It listens on `127.0.0.1:1139`, so point the web server at that. The web server must pass on the visitor's address in `X-Forwarded-For`, or everybody shares the limit on wrong passwords. Apache does this by itself.

## Driver sign-in

On the Drivers page, press **Make a sign-in code** and send it to the driver. They type it on the sign-in page. Making a new one, or turning it off, signs them out. That's all you need.

On your own character, press **This is me** instead. That ties it to `OWNER_KEY`, so you don't need a code, and new reports and requests start with you picked.

## Discord sign-in, if you want it

1. Make an app in the [Discord developer portal](https://discord.com/developers/applications). Under OAuth2, add `<PUBLIC_URL>/auth/callback` as a redirect, and copy the client ID and secret into the two variables. 
2. Have a driver sign in. They show up on the Drivers page, where you pick their character. You can also paste their Discord user ID in yourself.

A driver sees only the tows of characters linked to them, and can't change one unless it's been sent back. Unlinking them shuts them out right away.

Signing in needs the Truck Driver role in your Discord server, and the bot is what checks it, so set that up too. Anybody who also has the Tow Truck Driver role and isn't on the list gets asked to add themselves. Both role names can be changed in Settings. Taking the role off somebody shuts them out within five minutes. `OWNER_DISCORD_ID`, the manager key and driver codes get in without it.

## The bot, if you want it

Without it, vehicle requests just stay on the site.

1. In the same Discord app, open Bot, reset the token and set it as `DISCORD_BOT_TOKEN`. It doesn't need any of the privileged intents.
2. In Settings, use **Add the bot to your server**.
3. Paste the channel's link or ID into Settings. The bot says hello there, so you know it works. In a private channel, give it View Channel, Send Messages and Embed Links first.

It doesn't stay connected, so it always shows as offline. Marking a request done updates its post.

## Good to know

The data lives in the `senlog-data` volume, the same one `main` uses. A database from `main` works here and still works if you go back, with everything in it kept. One that was started here won't work on `main`.

On your own machine: `npm install`, set `OWNER_KEY` in `.env`, `npm run build`, `npm start`. For a filled-in copy on made-up people, `npm run demo`.

This repo is public. Keep names, phone numbers and rates in the site, not in here.

`npm test` runs the tests. The fonts are Zilla Slab and Public Sans, both under the Open Font License.
