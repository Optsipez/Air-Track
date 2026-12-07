# Contrail — family flight tracker

A single-page web app that tracks your family's flights live, including the plane flying in to operate each one.

## Set it up (about 2 minutes)

The free live-position feeds (adsb.lol, adsb.fi) don't let websites read their data directly, because they send no CORS header. Contrail ships a tiny relay, `api/live.js`, that fetches them on a server and passes the data back. The easiest place to run it is Vercel's free Hobby plan:

1. Go to [vercel.com/new](https://vercel.com/new) and continue with GitHub.
2. Import **Optsipez/Air-Track**. Leave every setting as it is and press **Deploy**.
3. Open the link Vercel gives you, for example `https://air-track-….vercel.app`. That is your Contrail. The relay is built in, so live positions just work.

**Optional, one key for the whole family:** in the Vercel project, go to Settings → Environment Variables, add `ADB_KEY` with your AeroDataBox key, then redeploy. Every device using your link then gets schedules, gates and the inbound plane without entering a key. Anyone with the link can use that key's quota, so keep the link to family.

**Accurate tracking (recommended):** the free feeds come from volunteer receivers and lose planes over the sea and in regions with few receivers. Add one of these in Contrail → Settings, or as an environment variable on the Vercel project so every family phone uses it:

| Source | Cost | Environment variable |
|---|---|---|
| [Flightradar24 API](https://fr24api.flightradar24.com) Explorer | $9 a month for 30,000 credits; about 2,000 per 3-hour flight | `FR24_KEY` |
| [FlightAware AeroAPI](https://flightaware.com/aeroapi) Personal | First $5 of use each month free; about $1 per 3-hour flight | `FA_KEY` |

With FlightAware, Contrail also draws the airline's filed route and moves the plane along it when no receiver can hear it.

**Rather use Cloudflare?** Create a Worker, paste the contents of `api/live.js` and deploy. Then paste the Worker's address into Contrail → Settings → Live relay URL.

**Using the GitHub Pages copy** at https://optsipez.github.io/Air-Track/: it has no relay of its own. Paste your Vercel link into Settings → Live relay URL.

## What it does

- Shows your flights on a real 3D Earth: NASA daytime imagery, city lights on the night side and the live day/night line, with each person's route glowing in their colour. A live panel shows where the selected plane is, how high, how fast and when it lands. Devices without WebGL get a flat map instead.
- Tracks any number of flights on a chart-style globe, showing each person's route, live position and the night side of the Earth.
- Shows each flight's live altitude, speed, vertical rate, squawk and distance flown and left, plus an estimated arrival time.
- Finds **the plane before yours**: it identifies the aircraft that will operate your flight, follows it into your departure airport, and estimates whether its turnaround puts your departure at risk.
- Plans pickups and drop-offs: it works out when to leave home for a departure from, or an arrival at, your home airport.
- Sends alerts for take-off, landing, delays, gate changes and the inbound plane while the app is open. On iPhone, add the app to your Home Screen first.
- Shares a family link that carries your flight list (never your API key).

## Data

| What | Source | Key needed |
|---|---|---|
| Live positions | [adsb.lol](https://adsb.lol) (ODbL 1.0), [adsb.fi](https://adsb.fi) and, by transponder code, the [OpenSky Network](https://opensky-network.org), through the relay | No |
| Routes, airlines, aircraft | [adsbdb](https://www.adsbdb.com) | No |
| Schedules, delays, gates, belts, assigned tail number, inbound leg | [AeroDataBox](https://aerodatabox.com) via RapidAPI or API.market | Optional, free tier |

A key entered in Settings is stored only in that browser. The open feeds are for personal, non-commercial use.

Turnaround risk, pickup times and ETAs without a schedule are estimates, not airline information.

## Files

| File | What it is |
|---|---|
| `index.html` | Layout and styles |
| `app.js` | App logic |
| `world.js`, `countries.js` | Natural Earth 1:110m map and country names (for "over Oman") |
| `vendor-globe.js` | Bundled [globe.gl](https://github.com/vasturiano/globe.gl) and [three.js](https://threejs.org) (MIT) |
| `img/` | NASA Blue Marble (day), Black Marble (night lights) and a water mask for the sun's reflection |
| `api/live.js` | The relay. Runs on Vercel or as a Cloudflare Worker |
| `sw.js` | Service worker for alerts |
| `manifest.webmanifest` and the icons | Home Screen install |

There is no build step.
