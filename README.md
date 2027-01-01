# Senora Logistics tow reports

A small staff dashboard for LSSD contract tows (GTA:W).

- **Tow reports:** fill in a call, copy the finished post into the Sheriff's tow log, mark it posted, then mark it paid
- **Billing:** the billing summary for any dates, and the tow log's first post with the monthly totals
- **Drivers:** who's on the SD paperwork, and their contact details
- **Settings:** tow rates, contract start date, the link to our topic, and the post formats

This is the stripped down version. The full website and crew dashboard are on `main`.

## Running it

In Portainer: Stacks, Add stack, Git Repository, this repo, with `refs/heads/stripped-down` as the reference. Set both of these:

| Variable | What it is |
|---|---|
| `PUBLIC_URL` | The address people visit, like `https://senlog.example.com` |
| `OWNER_KEY` | The password, 20 characters or more. Changing it signs everybody out |

It listens on `127.0.0.1:1139`, so point the web server at that. The web server must pass on the visitor's address in `X-Forwarded-For`, or everybody shares the limit on wrong passwords. Apache does this by itself.

The data lives in the `senlog-data` volume, the same one `main` uses. A database from `main` works here and still works if you go back, with everything in it kept. One that was started here won't work on `main`.

On your own machine: `npm install`, set `OWNER_KEY` in `.env`, `npm run build`, `npm start`. For a filled-in copy on made-up people, `npm run demo`.

This repo is public. Keep names, phone numbers and rates in the site, not in here.

`npm test` runs the tests. The fonts are Zilla Slab and Public Sans, both under the Open Font License.
