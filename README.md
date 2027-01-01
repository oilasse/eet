# Exterior Environment Terminal

Live US weather from the National Weather Service on an amber 7-bit ASCII terminal, in the style of the terminals from Portal.

The whole screen is a fixed character grid: about 120 columns on desktop and 44 on a phone. Borders, buttons, charts, widgets and the radar are all drawn with printable ASCII characters.

It's a static site with no build step, no backend and no API keys. Everything runs in the browser.

## Features

- **Brief:** a morning rundown on one screen: active alerts, a one-line summary, the next 4 days with rain bars, SPC Day 1-3 and Day 4-8 risk and WPC excessive-rainfall risk at your point, your NWS office's Hazardous Weather Outlook, the tropics (NHC storms and outlook areas for the Atlantic and East Pacific, JTWC warnings), and a CONUS summary: SPC risk by state, active tornado and severe thunderstorm watches, and WPC flood risk. National and tropical data come through the push server, since those sources don't allow requests from a web page. With push on, the brief can also arrive as a notification each morning at a time set in SYS; tapping it opens BRIEF.
- **Radar products:** the national mosaic, or the nearest radar site's super-res reflectivity (N0B) and storm-relative velocity (N0S). In ASCII mode velocity is drawn as `i`/`I` inbound and `o`/`O` outbound (green and red blocks in true color). `SITE KGRK` picks a site.
- **Radar history:** `RADAR 2024-05-06 9:00 PM` replays the two hours up to that time (location's local time) from IEM's archive; `<` and `>` step scan by scan through that day; `RADAR LIVE` returns.
- **Satellite:** GOES-East visible, infrared or water vapor under the radar in both modes (`SAT VIS|IR|WV|OFF`); visible switches to infrared after dark.
- **Storm tracks:** NEXRAD's own storm-cell tracking (via Iowa Environmental Mesonet). Strong cells (50+ dBZ, 0.75 in+ hail, 30%+ severe hail odds, rotation, or inside a warning) get 60-minute tracks with 15-minute ticks on both radar modes; tap a cell for hail, rotation, tops, VIL and when it passes you. NOW and the clock show a strong cell passing within 5 miles in the next hour, SPC lists the strongest cells within 100 miles, and push can warn when an unwarned strong cell will pass within 5 miles in the next 30 minutes.
- **Push health:** SYS shows whether this device is registered, when the server last checked the weather, how many reminders are set, and the last five pushes with any errors. A push that fails to send is tried again (reminders for up to two hours).
- **Reminders and timers:** `REMIND` and `TIMER` set notifications that the push server sends at the right moment, even with EET closed (a Durable Object keeps them and wakes on an alarm). Reminders can repeat daily, on weekdays or weekly; tapping one opens TIME with snooze and done. Timers can end at a length or at a clock time, warn a set number of minutes before they end, and ring with the alarm tone when EET is open. Countdowns count days to a date. All three are listed in the TIME tab.
- **Work schedule:** the WORK tab holds this week and next. Each shift sets push reminders on the push server: head out (a set time before, with the ride weather for that hour), clock in, and clock out (with the ride-home weather). The clock and TIME count down to clock-out.
- **Ride window:** the RIDE tab scores each hour for biking from 0 to 10 (rain, wind, temperature, daylight) against your own limits, picks the best two hours left today, and shows headwind or tailwind on saved routes. LEAVE and RETURN set repeating trip checks that push 30 minutes before only when the weather breaks a limit.
- **What to wear, air and UV:** a WEAR line on NOW, the clock and the brief (using wind chill at riding speed when you ride), US AQI with the main pollutant and today's peak UV (Open-Meteo / CAMS). Push can warn the evening before a freeze (a second reminder at 10 PM to drip faucets on a hard freeze) and when AQI reaches a level you set.
- **Notes, world clocks, calculator:** NOTE and TODO keep notes and a checklist (NOTES tab; open to-dos on the clock), backed up to the push server under a code shown in the NOTES tab; after a reinstall, `NOTES RESTORE <code>` brings them back. WORLD ADD keeps up to six cities' times in TIME and on the clock; TIME <city> prints one. CALC, CONVERT, PAY, HOURS and TIP do the math in the command line, with ANS for the last result.
- **Shortwave schedule:** the TUNE tab takes a dial reading (`TUNE 15155`) and lists what is probably on it: every broadcast within 5, 10 or 20 kHz, ranked by distance, target area and daylight along the path, with language and content filters. ON NOW lists what is worth trying by band. LISTEN opens an online receiver (KiwiSDR or WebSDR, on its own page) tuned to the same frequency, with an image test that compares it with your own radio; `TUNE NAME` fills in the name or callsign most of them ask for, and `TUNE RX ADD` and `TUNE RX REMOVE` edit the list. The schedule is [EiBi's](http://www.eibispace.de/), stored for offline use and refreshed daily by a workflow (`tools/mkschedule.py`).
- **Headlines:** the NEWS tab lists the newest headlines from RSS or Atom feeds (AP and NPR by default; Ars Technica, The Verge and Hacker News can be switched on in SYS, and any feed added with `FEED ADD`). The push server fetches and caches the feeds. The three newest also scroll on the clock ticker.
- **Lightning:** flashes from the GOES-East Geostationary Lightning Mapper, collected every 20 seconds by the push server. NOW and the clock show the nearest flash within 30 miles and the 15-minute count; both radar modes draw every flash of the last 15 minutes as `*` (newest brightest); push can alert when lightning comes within 10, 20 or 30 miles, again only after 30 minutes without any.
- **Now:** latest observation from the nearest reporting station, with an ASCII sky icon and wind compass
- **Hourly:** 24-hour temperature chart and rain-chance bars, plus a table
- **7-Day:** NWS period forecast; tap a period for the full text
- **Meteo:** seven-day ASCII meteogram from the NWS gridded forecast: temperature and dew point, rain chance, rain/snow amounts with daily totals, wind and gusts, sky cover
- **Radar:** NEXRAD composite loop over the last 30 minutes, redrawn as ASCII: echo strength is `.` light (on alternate cells), `+` moderate, `#` heavy, `@` intense, with state and county lines, warning outlines in inverse video and your location as `X`. Drag or pinch to pan and zoom. `[ STANDARD ]` switches to a graphical map with SPC outlook outlines
- **Radar nowcast:** motion comes from matching radar patches over the last 30 minutes (up to about 90 mph), and each area of rain is followed back to see whether it is strengthening or weakening. Now shows what that means for your location over the next two hours, e.g. `Rain in 25-35 min, weakening, 60%` or `Rain now, stopping in ~20 min`, with a bar of rain chances every 5 minutes. From about 45 minutes on, Open-Meteo's 15-minute model rain is blended in. The radar loop continues into `+10` to `+60 MIN FORECAST` frames. Storms that have not formed yet only show up through the model.
- **Next rain:** past the nowcast's two hours, NOW gives the next rain in the NWS hourly forecast (30% chance or more), e.g. `NEXT RAIN in ~14 hr (Sun 2 AM), up to 60%`, or just the day and part of day when it's more than 48 hours off. It names snow, storms or a wintry mix, and while it's raining it looks for the next spell after three dry hours.
- **Nowcast score:** EET checks its own rain calls against later radar and shows how many were right in SYS, next to what its older method would have said. `NOWCAST TEST 2024-05-06 9:00 PM` replays a past storm through both. On five radar sequences kept out of the tuning, apart from one small setting that scales the percentages (from the [pySTEPS](https://github.com/pySTEPS/pysteps-data) test data), rain calls for the next 45 minutes were right 87% of the time (old method: 60% within 30 minutes), but it warned of 54% of rain starts against the old method's 72%: fewer false alarms, more unannounced showers.
- **Models:** GFS, ECMWF and RRFS compared on one chart with daily precipitation totals; GFS or ECMWF ensemble spread (median and middle 80% of runs, plus the share of runs with precipitation each day); and an ASCII Skew-T sounding from GFS or RRFS, steppable by forecast hour, with CAPE, CIN, LCL, LFC, EL, 0-6 km shear, precipitable water and freezing level computed in the browser from a surface-based parcel
- **Nearest storm:** every 5 minutes the radar within 60 miles is scanned for heavy rain (about 40 dBZ and up); Now shows its distance, direction and estimated motion
- **Alerts:** active watches, warnings and advisories for your exact point, checked every 60 seconds. A new **warning** takes over the screen and sounds an alarm until you acknowledge it. A new watch plays a chime. Saved places are checked every 2 minutes too; a warning there plays a different chime, is logged, and is listed under Saved places, without taking over the screen.
- **Discussion:** your local office's Area Forecast Discussion, with section jumps
- **SPC:** Day 1–3 categorical outlook at your point, plus Day 1 tornado, wind and hail probabilities
- **Loc:** device location or city/ZIP search, plus saved favorites
- **Clock:** a bedside clock: the time and a conditions panel (temperature, next 6 hours, nearby rain, strong cells, lightning), a sky window (sun or moon on its real arc and phase, stars, clouds by observed cover drifting with the wind, rain, snow, fog, lightning flashes when it's near), a mini radar looping around home (a turning shutter when there's no rain nearby), a log of real data updates, and a ticker with the morning brief until noon and the rest of today and tonight after. Landscape puts the sky and radar in a right-hand column. Dims and slows at night, keeps the screen awake and drifts against burn-in. Optional night ambience (`AMBIENT ON`, volume in SYS): rain, wind that follows the real speed and gusts, thunder for lightning within 30 miles (delayed about 5 seconds per mile), and crickets on calm, clear, warm nights at the rate the temperature implies, all synthesized live between sunset and sunrise. The clock dims with the sun, from full brightness through dusk to deep red in the middle of the night and back at dawn. A wake alarm (`ALARM 6:30 AM`) rings while EET is open and moves earlier when the forecast calls for rain, storms, snow or ice in the two hours after it; dismissing it opens the brief. `CHIME ON` adds two soft beeps on the hour. Running timers count down in the conditions panel, and countdowns and the newest headlines scroll in the ticker after the brief. The sky window traces the sun's path with sunrise and sunset at its ends and the day-length change since yesterday; the conditions panel adds rain so far today (station reports, or an Open-Meteo estimate marked `est`) and, after 8 PM, tomorrow's high, low, rain chance and sunrise. During a warning the takeover adds the warned storm's ETA and direction with a radar loop of it, cuts the ambience and returns the screen to full brightness. Sleep systems play under the weather sounds (`DRONE ON|OFF`, `DRONE VOL 1-5`, `DRONE NEXT`): five generative pieces in the spirit of 65daysofstatic's Wreckage Systems (pad drift, tape loops, radio static, granular cloud, pulse) take turns for 15 to 30 minutes each with 90-second crossfades, sharing one slowly wandering key. They go lower and darker in rain and storms and open up in the hour before sunrise. `SLEEP 30|60|90` fades all of it out after that long, until SOUND is tapped or the next sunset. `AMBIENT INSIDE` moves you indoors: the weather comes through a closed window (rain tapping the glass, strong gusts rattling the pane) and the terminal adds a cooling fan, faint mains hum, drive seeks when data arrives and relay clicks when the log prints. `AMBIENT MIX ON` lets it play under other audio such as a YouTube video, at the cost of the silent switch muting it; with mix off it plays on silent but other audio stops it. The sound restarts when you come back from another app (or on your first tap if iOS asks for one).
- **Home and favorites:** set a home (`SET HOME`); EET opens there, the clock uses it, and push always covers it. Rename places with `FAV NAME <n> <name>`. Home (`H`) and favorites (`1`-`9`) are marked on both radar modes.
- **Station history:** the past 24 hours from your station at the top of METEO: temperature and dew point, pressure, wind and gusts, hourly rain, and a summary.
- **True-color radar:** `[ COLOR ]` on the radar switches both modes to the standard reflectivity colors; ASCII mode draws solid colored blocks.
- **Push notifications:** warnings, watches, storm arrival times and rain/snow soon, sent by a free Cloudflare Worker in `worker/`. Setup: [docs/PUSH-SETUP.md](docs/PUSH-SETUP.md).
- **When a source is down:** every request gives up after 12 seconds and nothing waits for the NWS. Without a readable station, Now shows an Open-Meteo estimate, marked as one. If NWS alerts have not been read for five minutes, Now, Alerts and Brief say `WARNINGS NOT UPDATING` instead of implying there are none.
- **Rain pushes:** every 6 minutes the push server runs the same radar nowcast as the app for each place and sends one push when rain is at least 40% likely within 45 minutes, e.g. `Rain in 20-30 min`. After rain it stays quiet until an hour has passed dry. If radar can't be read it falls back to Open-Meteo's 15-minute model. In a replay of nine test storms, 71% (tuning) and 87% (held out) of such pushes were followed by rain, typically about 24 minutes later; 47% and 68% of rain starts got one.
- **Home-screen app:** in Safari, Share > Add to Home Screen. It opens full-screen, and opened offline it shows the last data with its time. (iPhone keeps a home-screen app's settings and favorites separate from Safari's.)
- **Shutter:** the header mark is a six-blade camera shutter drawn with 256 custom sub-cell glyphs added to EET's bundled font (`tools/mkfont.py`); a large `%` shutter spins while panels load and turns slowly in the clock's empty space.
- Command line, CRT effects, synthesized terminal sounds, US or metric units

## Commands

| Command | Action |
|---|---|
| `NOW`, `HOURLY`, `FORECAST`, `RADAR`, `ALERTS`, `AFD`, `SPC` | Open a panel |
| `LOC <city or ZIP>` | Search for a location |
| `LOC GPS` | Use device location |
| `LOC SAVE [name]` | Save the current location |
| `FAV <n>` / `FAV DEL <n>` | Switch to / delete a favorite |
| `UNITS US` / `UNITS METRIC` | Units |
| `CRT ON` / `CRT OFF` | Screen effects |
| `SOUND ON` / `SOUND OFF` | Sound |
| `RADAR ASCII` / `RADAR STANDARD` | Radar display |
| `TEST ALARM` | Play the warning alarm |
| `REFRESH` | Reload all data |
| `METEO` | Seven-day meteogram |
| `MODELS` | Model comparison, ensembles, sounding |
| `TUNE 15155`, `TUNE NOW`, `TUNE FIND <station>` | Shortwave schedule: a frequency now, what is on, a station's times |
| `CLOCK` | Bedside clock mode |
| `CLOCK LINES` | Choose and order the lines the clock shows (in SYS) |
| `WX`, `ALERT`, `DAY`, `SYS` | Open a group of tabs |
| `BRIEF` | Morning brief |
| `BRIEF ON` / `OFF` / `TEST` | Morning brief push; `TEST` sends it now |
| `BRIEF TIME 7:55 AM` | Time of the morning brief push |
| `HOME` / `SET HOME` / `HOME NAME <name>` | Home location |
| `FAV NAME <n> <name>` / `FAV HOME <n>` | Rename a favorite / make it home |
| `PUSH ON` / `OFF` / `TEST` | Push notifications on this device |
| `PUSH QUIET 22:00 07:00` | Quiet hours |
| `PUSH LIGHTNING 10` / `20` / `30` | Lightning push distance in miles |
| `RADAR N0B` / `N0S` / `MOSAIC` | Radar product |
| `NOWCAST`, `NOWCAST TEST 2024-05-06 9:00 PM` | Score of the rain calls; replay a past storm through the old and new nowcast |
| `SITE KGRK` / `SITE AUTO` | Radar site for N0B and N0S |
| `RADAR 2024-05-06 9:00 PM` / `RADAR LIVE` | Replay archived radar / back to live |
| `SAT VIS` / `IR` / `WV` / `OFF` | Satellite underlay |
| `AMBIENT ON` / `OFF` / `VOL 1-5` | Clock night ambience |
| `ALARM 6:30 AM` / `ON` / `OFF` / `TEST` | Wake alarm; rings while EET is open |
| `ALARM TONE BEEPER\|BUZZER\|BELL`, `ALARM DAYS WEEKDAYS`, `ALARM WEATHER ON\|OFF` | Alarm tone, days, and moving it earlier for bad weather |
| `CHIME ON` / `OFF` | Two soft beeps on the hour in clock mode |
| `WORK`, `SHIFT MON 9-5`, `SHIFT NEXT FRI 2-10 PM`, `SHIFT TUE OFF` | Work schedule and shift reminders |
| `WORK LEAD 30`, `WORK RIDE ON\|OFF`, `WORK ROUTE <name>` | Head-out lead time, riding, route for shifts |
| `RIDE`, `RIDE LIMIT WIND\|COLD\|HEAT\|RAIN <n>` | Ride window and your limits |
| `ROUTE SAVE <name>`, `ROUTE END <name>`, `ROUTE REMOVE <name>` | Route ends from the current location |
| `LEAVE WEEKDAYS 7:40 AM <label or route>`, `RETURN ...`, `LEAVE REMOVE n` | Trip checks (push only when bad) |
| `PUSH TYPE FREEZE\|AQI ON\|OFF`, `PUSH AQI 51\|101\|151\|201` | Freeze and air quality pushes |
| `NOTE <text>`, `TODO <text>`, `NOTES`, `CLEAR DONE` | Notes and to-dos |
| `NOTES CODE`, `NOTES RESTORE <code>` | Backup code, and restoring notes on a fresh install |
| `TIME <city>`, `WORLD ADD <city>`, `WORLD REMOVE n` | World clocks |
| `CALC 14*3.5`, `CALC ANS*2`, `CALC` (history) | Calculator: + - * / ^ ( ) %, sqrt, pi |
| `CONVERT 30 km mi`, `CONVERT 72F C`, `CONVERT 5 ft 10 in cm` | Unit conversion |
| `PAY 23.5 h 15.25 [OT]`, `HOURS 8:55 AM 5:30 PM [BREAK 30]`, `TIP 42.80 20% [SPLIT 3]` | Pay, time worked, tips |
| `REMIND 3:30 PM <text>`, `REMIND 20 MIN <text>`, `REMIND TOMORROW 9 AM <text>` | Push reminder, sent even with EET closed |
| `REMIND DAILY 8 AM <text>`, `REMIND WEEKDAYS 7:40 AM <text>`, `REMIND WEEKLY MON 6 PM <text>` | Repeating reminder |
| `TIMER 25 MIN`, `TIMER 1:30`, `TIMER 8 PM clock out`, `... WARN 10` | Timer; push when done (and a warning before), alarm tone while EET is open |
| `TIMER WARN 15` / `0` | Default warning before timers end |
| `HOLIDAYS ON` / `OFF`, `HOLIDAYS SOUND ON` / `OFF` (fireworks), `HOLIDAY ADD 3/14 Pi Day`, `HOLIDAY REMOVE n`, `HOLIDAY TEST HALLOWEEN` | Greetings and decorations on the clock for holidays and your own dates; preview one |
| `NYE VIDEO <link> 2:35`, `NYE FILE 2:35` (add `START` to begin there), `NYE TIME 2:36`, `NYE ARM`, `NYE TEST` | Line a YouTube video, a video from a post on X (looked up through [FxEmbed](https://github.com/FxEmbed/FxEmbed)'s API and saved on the device) or your own video or audio file up with midnight on New Year's Eve; arm it that evening; rehearse the last 30 seconds |
| `COUNTDOWN 1/8 road test`, `COUNTDOWN REMOVE n` | Days until a date, also on the clock ticker |
| `TIME` | Reminders, timers and countdowns |
| `NEWS`, `NEWS TICKER ON\|OFF` | Headlines (AP and NPR by default), and on the clock ticker |
| `FEED ADD <url> [name]`, `FEED REMOVE n`, `FEED ON\|OFF n`, `FEEDS` | Headline feeds |
| `DRONE ON` / `OFF` / `VOL 1-5` | Warm pad under the night ambience |
| `SLEEP 30` / `60` / `90` / `OFF` | Sleep timer for clock sound |
| `AMBIENT MIX ON` / `OFF` | Mix the ambience with other audio (the silent switch then mutes it) |
| `AMBIENT INSIDE` / `OUTSIDE` | Hear the ambience from indoors (window, fan, drives, relays) or out |
| `PUSH SERVER <url>` | Push server address |
| `HELP` | Command list |

On a desktop, typing anywhere goes to the command line, and the up and down arrows recall earlier commands. PgUp/PgDn, the mouse wheel or dragging scrolls a panel. Every bracketed `[ BUTTON ]` can be clicked or tapped.

## Limits

- **Not an official warning source.** In-page alarms only work while the page is open, and push notifications can be late or fail. Keep Wireless Emergency Alerts or a NOAA Weather Radio on.
- Browsers block sound until you tap or press a key on the page. On iPhone, the ring/silent switch also mutes it.
- US coverage only, since the NWS API covers the US and its territories.
- Radar frames are 5 minutes apart and are labeled by age, not by exact scan time.

## Data sources

| Source | Used for |
|---|---|
| [NWS API](https://www.weather.gov/documentation/services-web-api) (`api.weather.gov`) | Point metadata, observations, forecasts, alerts, forecast discussions |
| [NWS GIS](https://mapservices.weather.noaa.gov/vector/rest/services/outlooks/SPC_wx_outlks/MapServer) | SPC convective outlooks |
| [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/) | NEXRAD composite radar tiles; SPC outlook fallback |
| [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api) | City and ZIP search |
| [Open-Meteo](https://open-meteo.com/) forecast and ensemble APIs | Model comparison, ensembles, sounding profiles (free for non-commercial use) |
| [NWS GIS](https://mapservices.weather.noaa.gov/vector/rest/services/hazards/wpc_precip_hazards/MapServer) | WPC excessive rainfall outlooks |
| [NHC](https://www.nhc.noaa.gov/) | Active storms and Tropical Weather Outlooks (via the push server) |
| [NOAA GOES-R GLM](https://registry.opendata.aws/noaa-goes/) (AWS open data) | Lightning flashes (read by the push server) |
| [Open-Meteo Air Quality](https://open-meteo.com/en/docs/air-quality-api) (CAMS) | US AQI and UV index |
| [AP](https://apnews.com/) (Flipboard feed), [NPR](https://www.npr.org/) | Default headline feeds (via the push server) |
| [JTWC](https://www.metoc.navy.mil/jtwc/jtwc.html) | Western Pacific, Indian Ocean and Southern Hemisphere warnings (via the push server) |

## Running locally

Any static file server works:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Device location needs `localhost` or HTTPS.

## Deploying

This repo deploys to GitHub Pages straight from `main` (Settings → Pages → Deploy from a branch → `main` / root).

## Updating

Every CSS and JS reference carries a `?v=` tag so browsers pick up new files right after a deploy. Before committing changes, run:

```sh
tools/bump-version.sh
```

## Layout

```
index.html
css/eet.css        colors, inverse video, CRT effects
js/main.js         screen layout, input, refresh schedule, commands, warning takeover
js/grid.js         character grid and row-diff renderer
js/text.js         wrapping, tables, buttons
js/panels.js       panel content as text lines
js/asciiradar.js   ASCII radar (samples radar tiles into character cells)
js/nowcast.js      radar scans into grids, live outlook, map projection, storm replay
js/nowcore.js      the nowcast itself (motion, trend, chances, wording); also runs on the push server
js/n0q.js          radar tile colors to dBZ
js/nextrain.js     NEXT RAIN on NOW, from the hourly forecast
js/nowold.js       the previous nowcast, kept for comparison
js/nowscore.js     checks past rain calls against radar
js/models.js       model comparison, ensembles, sounding and parcel physics
js/radar.js        standard Leaflet radar map
sw.js              offline support and push notification display
js/push.js         push subscription (browser side)
worker/            push server (Cloudflare Worker) and its deploy workflow
manifest.webmanifest  home-screen app name and icons
js/api.js          data sources
js/ascii.js        ASCII icons, block font, charts, compass, logo
js/audio.js        Web Audio keyclicks, chime, alarm
js/units.js        unit conversion
data/us-10m.json   US state/county boundaries (us-atlas)
vendor/            Leaflet, topojson-client, DejaVu Sans Mono (subset)
```

## License

MIT for this project's code. Third-party components keep their own licenses. See [NOTICE.md](NOTICE.md).

This is a fan project, not affiliated with or endorsed by Valve. It contains no Valve assets.

## Tests

`cd tests && npm install && npm test` checks that every file parses and is in the offline cache, the command and shift parsing, ride scores, the calculator, the push server (retries, reminders, notes backup) against a fake push service, and the app itself in Chrome with made-up weather at three screen sizes. They need Node 22 and Chrome. GitHub runs them on every push, and the push server only deploys if they pass. `tools/deploy.sh "message"` runs them before pushing.
