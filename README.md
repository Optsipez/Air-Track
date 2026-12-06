# Contrail — family flight tracker

A single-page web app that tracks your family's flights live, including the plane flying in to operate each one.

**Live app:** https://optsipez.github.io/Air-Track/

## What it does

- Tracks any number of flights on a chart-style globe, showing each person's route, live position and the night side of the Earth.
- Shows each flight's live altitude, speed, vertical rate, squawk and distance flown and left, plus an estimated arrival time.
- Finds **the plane before yours**: it identifies the aircraft that will operate your flight, follows it into your departure airport, and estimates whether its turnaround puts your departure at risk.
- Plans pickups and drop-offs: it works out when to leave home for a departure from, or an arrival at, your home airport.
- Sends alerts for take-off, landing, delays, gate changes and the inbound plane while the app is open. On iPhone, add the app to your Home Screen first.
- Shares a family link that carries your flight list (never your API key).

## Data

| What | Source | Key needed |
|---|---|---|
| Live positions | [airplanes.live](https://airplanes.live), [adsb.fi](https://adsb.fi), [adsb.lol](https://adsb.lol) (ODbL 1.0), rotated to respect rate limits | No |
| Routes, airlines, aircraft | [adsbdb](https://www.adsbdb.com) | No |
| Schedules, delays, gates, belts, assigned tail number, inbound leg | [AeroDataBox](https://aerodatabox.com) via RapidAPI or API.market | Optional, free tier |

The AeroDataBox key is stored only in your browser's local storage. The open feeds are for personal, non-commercial use.

Turnaround risk, pickup times and ETAs without a schedule are estimates, not airline information.

## Files

`index.html` (layout and styles), `app.js` (logic), `world.js` (Natural Earth 1:110m map), `sw.js` (alert service worker), and `manifest.webmanifest` with icons (Home Screen install). There is no build step: the site is served as-is by GitHub Pages.
