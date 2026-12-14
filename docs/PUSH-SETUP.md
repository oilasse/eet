# Push notification setup

EET's push notifications come from a small server that runs free on Cloudflare Workers. It checks
NWS alerts for your places every 2 minutes and 15-minute rain/snow forecasts every 10 minutes, and sends
notifications to devices that turned push on. A GitHub Action in this repo deploys it, so the only
setup is giving GitHub access to a Cloudflare account.

## 1. Cloudflare account

1. Sign up for free at https://dash.cloudflare.com/sign-up.
2. Open **Workers & Pages** once. Cloudflare asks you to pick a `workers.dev` subdomain (for example
   `yourname`). The push server's address will be `https://eet-push.<subdomain>.workers.dev`.
3. Copy your **Account ID**. It's on the Workers & Pages overview page, in the right-hand column.

## 2. API token

1. Go to **My Profile > API Tokens > Create Token**.
2. Use the **Edit Cloudflare Workers** template.
3. Under Account Resources choose your account; under Zone Resources choose **All zones** (nothing is
   changed on any zone).
4. Create the token and copy it. Cloudflare shows it only once.

## 3. GitHub secrets

In this repo: **Settings > Secrets and variables > Actions > New repository secret**. Add:

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | the token from step 2 |
| `CLOUDFLARE_ACCOUNT_ID` | the Account ID from step 1 |

## 4. Deploy

**Actions > Deploy push server > Run workflow.** The first run creates the server's storage
("eet-push-subs") and deploys the server. It also deploys again on its own whenever `worker/` changes.

## 5. Turn it on

1. Put the server address into EET: either commit it to `js/config.js` as `PUSH_URL`, or type
   `PUSH SERVER https://eet-push.<subdomain>.workers.dev` in the app.
2. On iPhone, open EET from the Home Screen (Share > Add to Home Screen), go to **SYS > Push
   notifications** and tap **ON**, then **Allow**.
3. Tap **TEST PUSH**.

## What it sends

- Warnings and watches for home (or the current location if no home is set) and any saved places
  switched on in SYS.
- For tornado and severe thunderstorm warnings, the storm's distance, direction, speed and arrival time
  from the NWS warning data, plus hail size, and one follow-up when it is about 10 minutes away.
- "Rain/Snow likely in ~N min" from Open-Meteo's 15-minute model forecast.
- Quiet hours hold everything except warnings until they end.

## Limits

- Free plan: the server stays well inside Cloudflare's free limits for a few devices and places.
- iPhone web push uses the standard notification sound and cannot break through Silent mode or Focus.
  It is not a replacement for Wireless Emergency Alerts or a weather radio.
- The server creates its own VAPID keys the first time it runs and keeps them in its storage.
  Deleting the storage namespace signs every device out of push.
