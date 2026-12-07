/* Contrail — family flight tracker. Live ADS-B (adsb.lol, adsb.fi) through a small relay, routes (adsbdb), optional schedules (AeroDataBox). */
{
'use strict';

/* ---------- small helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const now = () => Date.now();
const MIN = 60e3, HR = 36e5;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pad = n => String(n).padStart(2, '0');
const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return todayStr(new Date(y, m - 1, d + n)); };
const store = {
  get(k, d) { try { const v = localStorage.getItem('contrail.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('contrail.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem('contrail.' + k); } catch (e) { /* ignore */ } }
};
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mqDark = matchMedia('(prefers-color-scheme: dark)');
const isDark = () => true; // the premium look is always night
const userTZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } })();
const tzName = userTZ ? userTZ.split('/').pop().replace(/_/g, ' ') : 'Local';

const fmts = {};
function fmtT(ms, tz) {
  if (ms == null) return '—';
  const k = 't' + (tz || '');
  try { fmts[k] = fmts[k] || new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(tz ? { timeZone: tz } : {}) }); return fmts[k].format(ms); }
  catch (e) { return new Date(ms).toTimeString().slice(0, 5); }
}
function fmtDay(ms, tz) {
  const k = 'd' + (tz || '');
  try { fmts[k] = fmts[k] || new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(tz ? { timeZone: tz } : {}) }); return fmts[k].format(ms); }
  catch (e) { return new Date(ms).toDateString().slice(0, 10); }
}
const when = ms => ms == null ? '—' : (fmtDay(ms) === fmtDay(now()) ? '' : fmtDay(ms) + ' ') + fmtT(ms);
function fmtDur(ms) {
  const m = Math.round(Math.abs(ms) / MIN);
  if (m < 1) return 'under a minute';
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60), r = m % 60;
  if (h < 48) return h + 'h' + (r ? ' ' + r + 'm' : '');
  return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
}
const R_KM = 6371;
const gcKm = (a, b) => d3.geoDistance([a.lon, a.lat], [b.lon, b.lat]) * R_KM;
const fKm = km => km == null ? '—' : Math.round(km).toLocaleString('en') + ' km';
function bearing(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, y = Math.sin((lon2 - lon1) * r) * Math.cos(lat2 * r);
  const x = Math.cos(lat1 * r) * Math.sin(lat2 * r) - Math.sin(lat1 * r) * Math.cos(lat2 * r) * Math.cos((lon2 - lon1) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
function destPt(lat, lon, brg, km) {
  const r = Math.PI / 180, d = km / R_KM, b = brg * r, p1 = lat * r, l1 = lon * r;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [((l2 / r + 540) % 360) - 180, p2 / r];
}
const compass = d => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((d % 360) + 360) % 360 / 45) % 8];

/* ---------- reference data ---------- */
const AIRLINES = {
  EK: ['UAE', 'Emirates'], FZ: ['FDB', 'flydubai'], EY: ['ETD', 'Etihad'], G9: ['ABY', 'Air Arabia'], '3L': ['ADY', 'Air Arabia Abu Dhabi'],
  QR: ['QTR', 'Qatar Airways'], WY: ['OMA', 'Oman Air'], OV: ['OMS', 'SalamAir'], SV: ['SVA', 'Saudia'], XY: ['KNE', 'flynas'], F3: ['FAD', 'flyadeal'],
  GF: ['GFA', 'Gulf Air'], KU: ['KAC', 'Kuwait Airways'], J9: ['JZR', 'Jazeera Airways'], RJ: ['RJA', 'Royal Jordanian'], ME: ['MEA', 'Middle East Airlines'],
  MS: ['MSR', 'EgyptAir'], AI: ['AIC', 'Air India'], IX: ['AXB', 'Air India Express'], '6E': ['IGO', 'IndiGo'], SG: ['SEJ', 'SpiceJet'], QP: ['AKJ', 'Akasa Air'],
  UK: ['VTI', 'Vistara'], UL: ['ALK', 'SriLankan'], PK: ['PIA', 'PIA'], PA: ['ABQ', 'airblue'], BG: ['BBC', 'Biman'], BS: ['UBG', 'US-Bangla'], RA: ['RNA', 'Nepal Airlines'],
  TK: ['THY', 'Turkish Airlines'], PC: ['PGT', 'Pegasus'], BA: ['BAW', 'British Airways'], VS: ['VIR', 'Virgin Atlantic'], LH: ['DLH', 'Lufthansa'], LX: ['SWR', 'Swiss'],
  OS: ['AUA', 'Austrian'], AF: ['AFR', 'Air France'], KL: ['KLM', 'KLM'], IB: ['IBE', 'Iberia'], AZ: ['ITY', 'ITA Airways'], SK: ['SAS', 'SAS'], AY: ['FIN', 'Finnair'],
  LO: ['LOT', 'LOT'], EI: ['EIN', 'Aer Lingus'], TP: ['TAP', 'TAP Air Portugal'], U2: ['EZY', 'easyJet'], FR: ['RYR', 'Ryanair'], W6: ['WZZ', 'Wizz Air'], A3: ['AEE', 'Aegean'],
  SU: ['AFL', 'Aeroflot'], HY: ['UZB', 'Uzbekistan Airways'], KC: ['KZR', 'Air Astana'], J2: ['AHY', 'AZAL'], AA: ['AAL', 'American'], UA: ['UAL', 'United'], DL: ['DAL', 'Delta'],
  AC: ['ACA', 'Air Canada'], WN: ['SWA', 'Southwest'], B6: ['JBU', 'JetBlue'], AS: ['ASA', 'Alaska'], SQ: ['SIA', 'Singapore Airlines'], TR: ['TGW', 'Scoot'],
  CX: ['CPA', 'Cathay Pacific'], MH: ['MAS', 'Malaysia Airlines'], TG: ['THA', 'Thai'], GA: ['GIA', 'Garuda'], QF: ['QFA', 'Qantas'], NZ: ['ANZ', 'Air New Zealand'],
  VA: ['VOZ', 'Virgin Australia'], JL: ['JAL', 'Japan Airlines'], NH: ['ANA', 'ANA'], KE: ['KAL', 'Korean Air'], OZ: ['AAR', 'Asiana'], CA: ['CCA', 'Air China'],
  MU: ['CES', 'China Eastern'], CZ: ['CSN', 'China Southern'], ET: ['ETH', 'Ethiopian'], KQ: ['KQA', 'Kenya Airways'], SA: ['SAA', 'South African'], AT: ['RAM', 'Royal Air Maroc'],
  LY: ['ELY', 'El Al'], LA: ['LAN', 'LATAM'], AV: ['AVA', 'Avianca'], CM: ['CMP', 'Copa'], VN: ['HVN', 'Vietnam Airlines'], PR: ['PAL', 'Philippine Airlines'],
  '5J': ['CEB', 'Cebu Pacific'], AK: ['AXM', 'AirAsia'], D7: ['XAX', 'AirAsia X'], BR: ['EVA', 'EVA Air'], CI: ['CAL', 'China Airlines'], HU: ['CHH', 'Hainan Airlines']
};
const AIRPORTS = {
  DXB: { iata: 'DXB', icao: 'OMDB', name: 'Dubai International', city: 'Dubai', lat: 25.2528, lon: 55.3644, tz: 'Asia/Dubai' },
  BOM: { iata: 'BOM', icao: 'VABB', name: 'Chhatrapati Shivaji Maharaj Intl', city: 'Mumbai', lat: 19.0887, lon: 72.8679, tz: 'Asia/Kolkata' },
  DEL: { iata: 'DEL', icao: 'VIDP', name: 'Indira Gandhi Intl', city: 'Delhi', lat: 28.5562, lon: 77.1, tz: 'Asia/Kolkata' },
  LHR: { iata: 'LHR', icao: 'EGLL', name: 'Heathrow', city: 'London', lat: 51.47, lon: -0.4543, tz: 'Europe/London' }
};
const PC_L = ['#c2187a', '#1d5fa6', '#0f7f81', '#c9541f', '#6f45b0', '#5b7a14'];
const PC_D = ['#f0559f', '#69a7f2', '#3cc4c6', '#f2894f', '#b08cf0', '#a3c55a'];
const pcol = i => (isDark() ? PC_D : PC_L)[(i | 0) % 6];
const WIDE = /A3[3-5]\d|A38|A350|A380|A330|A340|B7[4-8]\d|B77|B78|BOEING7[4-8]7|AIRBUSA3[3-8]/;
const PLANE_D = 'M12 2c.8 0 1.4.9 1.4 2v5.2l7.6 4.5v1.9l-7.6-2.3v4.4l2.2 1.7V21L12 20l-3.6 1v-1.6l2.2-1.7v-4.4L3 15.6v-1.9l7.6-4.5V4c0-1.1.6-2 1.4-2z';
const PLANE_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PLANE_D}"/></svg>`;

/* ---------- settings & flights ---------- */
const settings = Object.assign({ key: '', fr24: '', fa: '', faBudget: 5, prov: 'rapid', budget: 400, alt: 'ft', spd: 'kt', home: 'DXB', drive: 30, early: 180, exit: 45, alerts: false }, store.get('settings', {}));
let flights = store.get('flights', []);
const S = {};
let selId = store.get('sel', null);
let mode = 'probe';
let showSamples = false;
let demoList = [];
let keyBad = false;
let pendingRemove = null;
const fAlt = ft => ft == null ? '—' : settings.alt === 'm' ? Math.round(ft * 0.3048).toLocaleString('en') + ' m' : Math.round(ft).toLocaleString('en') + ' ft';
const fSpd = kt => kt == null ? '—' : settings.spd === 'kmh' ? Math.round(kt * 1.852).toLocaleString('en') + ' km/h' : Math.round(kt) + ' kt';
const fVs = v => v == null ? '—' : (settings.alt === 'm' ? Math.round(v * 0.3048).toLocaleString('en') + ' m/min' : Math.round(v).toLocaleString('en') + ' ft/min');

const newState = () => ({ next: {}, err: {}, events: [], trail: [], flags: {} });
function loadState(f) {
  const st = Object.assign(newState(), store.get('st.' + f.id, {}));
  st.next = {}; st.err = {};
  S[f.id] = st;
}
function saveState(f) {
  if (f.sample) return;
  const st = S[f.id]; if (!st) return;
  const { route, sched, inb, ac, events, trail, prev, flags, landedAt, air, live, legs, plan, fa, etaPro } = st;
  store.set('st.' + f.id, { route, sched, inb, ac, events: events.slice(0, 30), trail: trail.slice(-240), prev, flags, landedAt, air, live, legs, plan, fa, etaPro });
}
const saveFlights = () => store.set('flights', flights);
const allFlights = () => (showSamples ? demoList : []).concat(flights);
const byId = id => allFlights().find(f => f.id === id);
flights.forEach(loadState);

function parseFlight(raw) {
  const s = String(raw || '').toUpperCase().replace(/[\s-]/g, '');
  let m = s.match(/^([A-Z]{3})(\d{1,4}[A-Z]{0,2})$/);
  if (m) {
    const n = m[2].replace(/^0+(?=\d)/, '');
    const al = Object.keys(AIRLINES).find(k => AIRLINES[k][0] === m[1]);
    return { cs: m[1] + n, iata: al ? al + n : null, al: al || null, n };
  }
  m = s.match(/^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/);
  if (m && /[A-Z]/.test(m[1])) {
    const n = m[2].replace(/^0+(?=\d)/, ''), a = AIRLINES[m[1]];
    return { iata: m[1] + n, al: m[1], cs: a ? a[0] + n : null, n };
  }
  return null;
}
const dispNum = f => (f.iata || f.cs || f.num || '').replace(/^([A-Z0-9]{2})(?=\d)/, '$1 ');
const airlineName = f => { const st = S[f.id] || {}; return (st.sched && st.sched.airline) || (st.route && st.route.airline) || (f.iata && AIRLINES[f.iata.slice(0, 2)] && AIRLINES[f.iata.slice(0, 2)][1]) || ''; };
const initials = w => (String(w || '?').trim().match(/\p{L}|\d/gu) || ['?']).slice(0, 2).join('').toUpperCase();

/* ---------- network ---------- */
async function getJSON(url, opt = {}, ms = 10000) {
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opt, signal: ctl.signal, cache: 'no-store' });
    if (r.status === 404 || r.status === 204) return null;
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; e.retry = +r.headers.get('retry-after') || 0; throw e; }
    const tx = await r.text();
    return tx ? JSON.parse(tx) : null;
  } finally { clearTimeout(tm); }
}
/* The free ADS-B feeds send no CORS header, so the page reads them through a relay (api/live.js on Vercel, or a Cloudflare Worker). */
let relay = null, relayChecked = false, lastFeed = null, feedErr = 0, lastAdsb = 0;
function relayCandidates() {
  const c = [], s = String(settings.relay || '').trim().replace(/\/+$/, '');
  if (/^https:\/\/[^\s]+$/.test(s)) c.push(/\/api\/live$/.test(s) || /workers\.dev/.test(s) ? s : s + '/api/live');
  if (/^https?:$/.test(location.protocol) && !/github\.io$/.test(location.hostname)) c.push(location.origin + '/api/live');
  return [...new Set(c)];
}
async function findRelay() {
  relay = null;
  for (const b of relayCandidates()) {
    try { const j = await getJSON(b + '?ping=1', {}, 8000); if (j && j.relay === 'contrail') { relay = { base: b, adb: !!j.adb, fr24: !!j.fr24, fa: !!j.fa }; break; } }
    catch (e) { /* try the next one */ }
  }
  relayChecked = true; invalidate();
  return relay;
}
const hasKey = () => !!settings.key || !!(relay && relay.adb);
const hasFR24 = () => !!relay && (!!settings.fr24 || !!relay.fr24);
const hasFA = () => !!relay && (!!settings.fa || !!relay.fa);
let faSpend = store.get('faSpend', { m: '', usd: 0 });
const faUsed = () => faSpend.m === todayStr().slice(0, 7) ? faSpend.usd : 0;
async function fr24Live(by, q) {
  const h = {}; if (settings.fr24) h['x-fr24-key'] = settings.fr24;
  const j = await getJSON(`${relay.base}?fr24=${by}&q=${encodeURIComponent(q)}`, { headers: h }, 15000);
  return (j && (Array.isArray(j) ? j : j.data)) || [];
}
async function faGet(path, usd) {
  const m = todayStr().slice(0, 7); if (faSpend.m !== m) faSpend = { m, usd: 0 };
  faSpend.usd = +(faSpend.usd + usd).toFixed(3); store.set('faSpend', faSpend);
  const h = {}; if (settings.fa) h['x-fa-key'] = settings.fa;
  return getJSON(`${relay.base}?fa=${encodeURIComponent(path)}`, { headers: h }, 20000);
}
function normFR24(a) {
  if (!a || a.lat == null) return null;
  const src = String(a.source || '').toUpperCase(), t = Date.parse(a.timestamp), gs = a.gspeed != null ? +a.gspeed : null, alt = +a.alt || 0;
  return { lat: +a.lat, lon: +a.lon, alt, ground: alt <= 0 && (gs || 0) < 60, gs, trk: a.track != null && +a.track !== 0 ? +a.track : null, vs: a.vspeed != null ? +a.vspeed : null,
    sq: a.squawk || null, reg: a.reg || null, type: a.type || null, hex: a.hex || null, cs: String(a.callsign || '').toUpperCase(), ts: isNaN(t) ? now() : t,
    src: 'Flightradar24' + (src ? ' · ' + (src === 'ADSB' ? 'ADS-B' : src.toLowerCase()) : ''), estimated: /EST/.test(src), eta: a.eta ? Date.parse(a.eta) || null : null, pro: true };
}
const FA_UT = { A: 'ADS-B', M: 'MLAT', Z: 'radar', O: 'oceanic report', D: 'datalink', X: 'airport surface', S: 'space-based ADS-B', P: 'projected along filed route' };
function normFA(p) {
  if (!p || p.latitude == null) return null;
  const t = Date.parse(p.timestamp), alt = (+p.altitude || 0) * 100;
  return { lat: +p.latitude, lon: +p.longitude, alt, ground: p.update_type === 'X' || (alt <= 0 && (+p.groundspeed || 0) < 60), gs: p.groundspeed != null ? +p.groundspeed : null, trk: p.heading != null ? +p.heading : null,
    vs: p.altitude_change === 'C' ? 1500 : p.altitude_change === 'D' ? -1500 : 0, vsApprox: true, sq: null, reg: null, type: null, hex: null, cs: '', ts: isNaN(t) ? now() : t,
    src: 'FlightAware · ' + (FA_UT[p.update_type] || 'position'), estimated: p.update_type === 'P', pro: true };
}
const pairs = w => { const out = []; for (let i = 0; i + 1 < w.length; i += 2) if (isFinite(w[i]) && isFinite(w[i + 1])) out.push([+(+w[i + 1]).toFixed(3), +(+w[i]).toFixed(3)]); return out; };
/* Walk along a planned route from a position: returns [lon, lat] after km more */
function alongPlan(plan, from, km) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < plan.length; i++) { const dd = d3.geoDistance(plan[i], from); if (dd < bd) { bd = dd; best = i; } }
  let i = best, pos = from;
  if (i + 1 < plan.length && d3.geoDistance(from, plan[i + 1]) < d3.geoDistance(plan[i], plan[i + 1])) i++;
  let left = km;
  while (i < plan.length && left > 0) {
    const seg = d3.geoDistance(pos, plan[i]) * R_KM;
    if (seg >= left) return d3.geoInterpolate(pos, plan[i])(left / Math.max(seg, 0.001));
    left -= seg; pos = plan[i]; i++;
  }
  return pos;
}
function planLeft(plan, from) {
  let best = 0, bd = Infinity;
  for (let i = 0; i < plan.length; i++) { const dd = d3.geoDistance(plan[i], from); if (dd < bd) { bd = dd; best = i; } }
  let i = best;
  if (i + 1 < plan.length && d3.geoDistance(from, plan[i + 1]) < d3.geoDistance(plan[i], plan[i + 1])) i++;
  let km = 0, pos = from;
  for (; i < plan.length; i++) { km += d3.geoDistance(pos, plan[i]) * R_KM; pos = plan[i]; }
  return { km, from: Math.min(i, plan.length) };
}
function applyLive(f, st, lv) {
  if (!lv) return false;
  if (st.live && st.live.ts > lv.ts + 5000 && !st.live.estimated && lv.estimated) return false; // keep a newer real fix
  st.live = lv;
  if (!lv.ground && lv.alt > 500) st.air = st.air || { dep: lv.ts };
  const last = st.trail[st.trail.length - 1];
  if (!lv.ground && !lv.estimated && (!last || Math.abs(last[0] - lv.lon) + Math.abs(last[1] - lv.lat) > 0.02)) st.trail.push([+lv.lon.toFixed(3), +lv.lat.toFixed(3)]);
  return true;
}
async function adsb(kind, val) {
  if (!relay) { const e = new Error('no relay'); e.noRelay = true; throw e; }
  const wait = lastAdsb + 700 - now();
  if (wait > 0) await sleep(wait);
  lastAdsb = now();
  try {
    const j = await getJSON(`${relay.base}?kind=${kind}&q=${encodeURIComponent(String(val).toUpperCase())}`, {}, 14000);
    lastFeed = { name: (j && j.src) || 'relay', t: now() }; feedErr = 0;
    return { list: (j && j.ac) || [], src: (j && j.src) || 'relay' };
  } catch (e) { feedErr++; throw e; }
}
function bestAc(list) {
  const l = (list || []).filter(a => a && a.lat != null && a.lon != null);
  l.sort((a, b) => (a.seen_pos ?? a.seen ?? 99) - (b.seen_pos ?? b.seen ?? 99));
  return l[0] || null;
}
function normAc(a, src) {
  if (!a || a.lat == null) return null;
  const ground = a.alt_baro === 'ground';
  return {
    lat: +a.lat, lon: +a.lon, alt: ground ? 0 : (+a.alt_baro || +a.alt_geom || 0), ground,
    gs: a.gs != null ? +a.gs : null, trk: a.track ?? a.true_heading ?? a.mag_heading ?? null, vs: a.baro_rate ?? a.geom_rate ?? null,
    sq: a.squawk || null, reg: a.r || null, type: a.t || null, hex: a.hex || null, cs: String(a.flight || '').trim().toUpperCase(),
    emerg: a.emergency && a.emergency !== 'none' ? a.emergency : null, ts: now() - 1000 * (+(a.seen_pos ?? a.seen ?? 0) || 0), src
  };
}
const ADSBDB = 'https://api.adsbdb.com/v0';
const dbAp = a => a && a.icao_code ? { iata: a.iata_code || a.icao_code, icao: a.icao_code, name: a.name, city: a.municipality || a.name, country: a.country_name, lat: +a.latitude, lon: +a.longitude } : null;
const routeCache = store.get('routes', {});
async function lookupRoute(cs) {
  if (!cs) return null;
  const c = routeCache[cs];
  if (c && now() - c.t < 3 * 24 * HR) return c.v;
  const j = await getJSON(`${ADSBDB}/callsign/${encodeURIComponent(cs)}`);
  const fr = j && j.response && j.response.flightroute;
  const v = fr && fr.origin && fr.destination ? { o: dbAp(fr.origin), d: dbAp(fr.destination), mid: dbAp(fr.midpoint), airline: fr.airline && fr.airline.name, csIata: fr.callsign_iata, csIcao: fr.callsign_icao } : null;
  routeCache[cs] = { t: now(), v };
  const keys = Object.keys(routeCache); if (keys.length > 200) delete routeCache[keys[0]];
  store.set('routes', routeCache);
  return v;
}
async function lookupAirline(code) {
  const j = await getJSON(`${ADSBDB}/airline/${encodeURIComponent(code)}`);
  const r = j && j.response, a = Array.isArray(r) ? r[0] : r;
  return a && a.icao ? [a.icao, a.name] : null;
}
async function lookupAircraft(id) {
  const j = await getJSON(`${ADSBDB}/aircraft/${encodeURIComponent(id)}`);
  const a = j && j.response && j.response.aircraft;
  if (!a) return null;
  const ph = [a.url_photo_thumbnail, a.url_photo].find(u => /^https:\/\//.test(u || '')) || null;
  return { type: a.type, icao: a.icao_type, maker: a.manufacturer, reg: a.registration, owner: a.registered_owner, country: a.registered_owner_country_name, hex: a.mode_s, photo: ph };
}
/* AeroDataBox (optional key) */
let units = store.get('units', { m: '', n: 0 });
const month = () => todayStr().slice(0, 7);
function spend(n) { if (units.m !== month()) units = { m: month(), n: 0 }; units.n += n; store.set('units', units); }
const unitsUsed = () => units.m === month() ? units.n : 0;
const unitsLeft = () => (+settings.budget || 400) - unitsUsed();
async function adb(path, cost = 2) {
  if (!hasKey()) throw new Error('No API key');
  const market = settings.prov === 'market';
  let url, headers;
  if (relay) {
    url = relay.base + '?adb=' + encodeURIComponent(path);
    headers = { 'x-adb-prov': settings.prov };
    if (settings.key) headers['x-adb-key'] = settings.key;
  } else {
    url = (market ? 'https://prod.api.market/api/v1/aedbx/aerodatabox' : 'https://aerodatabox.p.rapidapi.com') + path;
    headers = market ? { 'x-api-market-key': settings.key, accept: 'application/json' } : { 'X-RapidAPI-Key': settings.key, 'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com' };
  }
  spend(cost);
  try { const j = await getJSON(url, { headers }, 20000); keyBad = false; return j; }
  catch (e) { if (e.status === 401 || e.status === 403) keyBad = true; throw e; }
}
function tp(o) {
  if (!o) return null;
  const s = typeof o === 'string' ? o : (o.utc || o.local);
  if (!s) return null;
  let x = String(s).trim().replace(' ', 'T');
  x = x.replace(/T(\d\d:\d\d)(Z|[+-])/, 'T$1:00$2');
  const t = Date.parse(x);
  return isNaN(t) ? null : t;
}
function adbAp(a) {
  const p = a && a.airport; if (!p) return null;
  return { iata: p.iata || p.icao, icao: p.icao, name: p.name || p.shortName, city: p.municipalityName || p.shortName || p.name, lat: p.location ? p.location.lat : null, lon: p.location ? p.location.lon : null, tz: p.timeZone || null };
}
function normAdb(f) {
  const D = f.departure || {}, A = f.arrival || {}, L = f.location, ac = f.aircraft || {};
  return {
    o: adbAp(D), d: adbAp(A),
    depS: tp(D.scheduledTime), depE: tp(D.revisedTime) || tp(D.predictedTime), depR: tp(D.runwayTime),
    arrS: tp(A.scheduledTime), arrE: tp(A.revisedTime) || tp(A.predictedTime), arrR: tp(A.runwayTime),
    termO: D.terminal || null, gateO: D.gate || null, desk: D.checkInDesk || null, termD: A.terminal || null, gateD: A.gate || null, belt: A.baggageBelt || null,
    status: f.status || '', cs: String(f.callSign || '').replace(/\s/g, '').toUpperCase(), num: String(f.number || '').replace(/\s/g, '').toUpperCase(),
    reg: ac.reg || null, hex: ac.modeS || null, model: ac.model || null, airline: f.airline ? f.airline.name : null,
    loc: L && L.lat != null ? { lat: +L.lat, lon: +L.lon, alt: L.altitude ? L.altitude.feet : null, gs: L.groundSpeed ? L.groundSpeed.kt : null, trk: L.trueTrack ? L.trueTrack.deg : null, t: tp(L.reportedAtUtc) } : null,
    at: now()
  };
}

/* ---------- derived state ---------- */
const PH = {
  sched: ['Scheduled', ''], delayed: ['Delayed', 'warn'], checkin: ['Check-in open', ''], boarding: ['Boarding', 'warn'], gate: ['At the gate', ''],
  hold: ['Waiting to take off', 'warn'], taxi: ['Taxiing', 'air'], air: ['In the air', 'air'], ground: ['On the ground', ''], landed: ['Landed', 'ok'], past: ['Arrived', 'ok'],
  canceled: ['Cancelled', 'bad'], diverted: ['Diverted', 'bad'], nosig: ['No signal yet', ''], unknown: ['Waiting for data', ''], future: ['Upcoming', '']
};
function routeOf(st) {
  const s = st.sched, r = st.route;
  const ok = a => a && a.lat != null && a.lon != null;
  if (s && s.o && s.d) {
    const o = ok(s.o) ? s.o : (r && r.o && r.o.icao === s.o.icao ? Object.assign({}, s.o, { lat: r.o.lat, lon: r.o.lon }) : s.o);
    const d = ok(s.d) ? s.d : (r && r.d && r.d.icao === s.d.icao ? Object.assign({}, s.d, { lat: r.d.lat, lon: r.d.lon }) : s.d);
    return { o, d };
  }
  return r && r.o && r.d ? { o: r.o, d: r.d, mid: r.mid } : null;
}
/* Landing estimate from a position. The direct (great-circle) distance is a lower bound: real routes
   can be much longer (airspace closures, airways, holding). The airline's scheduled block time already
   includes that, so blend toward it in proportion to the distance still to fly. */
function landingEstimate(fix, fixTs, gs, d, total, s, takeoff) {
  const left = gcKm(fix, d), cruise = (gs || 0) >= 350;
  const phys = fixTs + left / ((cruise ? gs : 455) * 1.852) * HR + (left > 150 ? (cruise ? 9 : 13) : 4) * MIN;
  const block = s && s.arrS && s.depS && s.arrS > s.depS ? s.arrS - s.depS : null;
  const sched = block && takeoff ? takeoff + block - 30 * MIN : null;
  let eta = phys, src = 'distance', hi = null;
  if (sched && sched > phys) {
    const w = 0.55 * clamp(left / Math.max(1, total || left), 0, 1);
    eta = phys + w * (sched - phys); src = 'blend'; hi = sched;
  }
  if (s && s.arrE && Math.abs(s.arrE - eta) < 25 * MIN) { eta = s.arrE; src = 'airline'; }
  return { eta, src, lo: phys, hi };
}
function deriveLeg(r, s, lv, depHint, airDep) {
  const T = now(), o = r && r.o, d = r && r.d;
  const has = !!(o && d && o.lat != null && d.lat != null);
  const total = has ? gcKm(o, d) : null;
  const depS = s && s.depS ? s.depS : depHint || null;
  const depE = s ? (s.depR || s.depE || s.depS || depHint || null) : depHint || null;
  const delay = s && s.depS && (s.depR || s.depE) ? Math.round(((s.depR || s.depE) - s.depS) / MIN) : 0;
  let live = lv && T - lv.ts < 15 * MIN ? lv : null;
  if (live && has && !live.ground && (live.gs || 0) > 100 && live.trk != null && T - live.ts > 10e3) {
    // Between fixes, move the plane along its last track at its last speed (never past the destination)
    const age = T - live.ts, room = Math.max(0, gcKm(live, d) - 8);
    const [elon, elat] = destPt(live.lat, live.lon, live.trk, Math.min(live.gs * 1.852 * age / HR, room));
    live = Object.assign({}, live, { lat: elat, lon: elon, fixLat: live.lat, fixLon: live.lon, drAge: age });
  }
  const status = String((s && s.status) || '').toLowerCase();
  let phase = 'unknown', prog = null, left = null, eta = null, fromO = null, estPosFlag = false;
  if (live && has) {
    left = gcKm(live, d); fromO = gcKm(live, o);
    prog = clamp(fromO / Math.max(1, fromO + left), 0, 1);
    if (live.ground || (live.alt < 100 && (live.gs || 0) < 60)) {
      if (left < 15 && prog > 0.5) phase = 'landed';
      else if (fromO < 15) phase = (live.gs || 0) > 4 ? 'taxi' : (depS && T >= depS - 5 * MIN ? 'hold' : 'gate');
      else phase = 'ground';
    } else phase = 'air';
  } else if (live) phase = live.ground ? 'ground' : 'air';
  if (phase === 'unknown' || phase === 'ground' || phase === 'gate') {
    if (/cancel/.test(status)) phase = 'canceled';
    else if (/divert/.test(status)) phase = 'diverted';
    else if (/arrived|landed/.test(status)) phase = 'landed';
    else if (phase === 'unknown' && (/enroute|approaching/.test(status) || (/departed/.test(status) && s && s.depR))) { phase = 'air'; estPosFlag = !live; }
    else if (phase === 'unknown' && /departed/.test(status)) {
      // "Departed" without a runway time means the plane left the gate, not that it took off
      const off = (s && s.depE) || depS;
      if (off && T > off + 50 * MIN) { phase = 'air'; estPosFlag = true; } else phase = 'taxi';
    }
    else if (/boarding|gateclosed/.test(status)) phase = 'boarding';
    else if (phase === 'unknown' && /checkin/.test(status)) phase = 'checkin';
  }
  // Arrival estimate. Airline estimates can ignore a departure delay, so check them against
  // the departure plus scheduled block time, and once airborne against distance and speed.
  const block = s && s.arrS && s.depS && s.arrS > s.depS ? s.arrS - s.depS : null;
  const onGround = ['boarding', 'checkin', 'gate', 'hold', 'taxi'].includes(phase) || (phase === 'unknown' && s && !s.depR && /expected|delayed|boarding|gateclosed|checkin/.test(status));
  const depRef = s && s.depR ? s.depR : depE ? (onGround ? Math.max(depE, T) : depE) : null;
  const expect = depRef && block ? depRef + block - (s && s.depR ? 15 * MIN : 0) : null;
  const takeoff = (s && s.depR) || (s && s.depE && s.depE < T ? s.depE + 15 * MIN : null) || airDep || null;
  let est = null;
  if (phase === 'air' && live && left != null) est = landingEstimate(live, T, live.gs, d, total, s, takeoff);
  const airline = s ? (s.arrE || s.arrS) : null;
  let etaSrc = null, etaLo = null, etaHi = null;
  if (s && s.arrR) { eta = s.arrR; etaSrc = 'airline'; }
  else if (est) { eta = est.eta; etaSrc = est.src; etaLo = est.lo; etaHi = est.hi; }
  else if (airline && (!expect || airline > expect - 40 * MIN)) { eta = airline; etaSrc = 'airline'; }
  else if (expect) { eta = expect; etaSrc = 'schedule'; }
  else if (depE && total) { eta = depE + total / 830 * HR + 22 * MIN; etaSrc = 'distance'; }
  let guessed = false;
  if (phase === 'unknown') {
    if (depE && T < depE) phase = 'sched';
    else if (eta && T > eta + 25 * MIN) { phase = 'past'; guessed = !(s && s.arrR); }
    else if (depE && T >= depE) phase = 'nosig';
  }
  if (((s && s.arrR) || /arrived|landed/.test(status)) && !['canceled', 'diverted'].includes(phase)) {
    // The airline or airport reports the landing: trust it unless a fresh fix shows the plane still high in the air
    if (!(live && !live.ground && !live.estimated && T - live.ts < 3 * MIN && live.alt > 3000)) { phase = 'landed'; guessed = false; }
  }
  if ((phase === 'sched' || phase === 'checkin') && delay >= 15) phase = 'delayed';
  const departed = !!(s && s.depR) || ['air', 'landed', 'past', 'canceled', 'diverted'].includes(phase);
  const late = !departed && depS && T > depS ? Math.round((T - depS) / MIN) : 0;
  if (['sched', 'checkin', 'boarding', 'gate'].includes(phase) && late >= 10 && !(depE && depE > T)) phase = 'delayed';
  if (prog == null) {
    if (phase === 'landed' || phase === 'past') prog = 1;
    else if (phase === 'air' && depE && eta && eta > depE) { const up = s && s.depR ? s.depR : depE + 20 * MIN; prog = clamp((T - up) / Math.max(MIN, eta - up), 0, 0.99); }
    else prog = 0;
  }
  return { o, d, has, total, left, fromO, prog, phase, depS, depE, arrS: s ? s.arrS : null, eta, etaSrc, etaLo, etaHi, delay, late, live, status, est: estPosFlag, takeoff, unconfirmed: guessed };
}
function derive(f) {
  const st = S[f.id] || (S[f.id] = newState());
  const r = routeOf(st), s = st.sched;
  const D = deriveLeg(r, s, st.live, f.dep || null, st.air && st.air.dep);
  D.mid = r && r.mid;
  const T = now(), t = todayStr();
  if (!D.live) {
    if (st.landedAt && !['canceled', 'diverted'].includes(D.phase)) { D.phase = T - st.landedAt < 3 * HR ? 'landed' : 'past'; D.prog = 1; D.eta = D.eta && D.eta < T ? D.eta : st.landedAt; }
    else if (st.air && ['unknown', 'nosig', 'sched', 'delayed', 'air', 'taxi', 'hold', 'boarding', 'gate', 'checkin'].includes(D.phase)) {
      // Seen airborne before, no live fix now: carry on from the last fix
      const fx = st.live && !st.live.ground && D.has ? st.live : null;
      let eta = s && s.arrR ? s.arrR : null;
      if (!eta && fx) { const e = landingEstimate(fx, fx.ts, fx.gs, D.d, D.total, s, D.takeoff || st.air.dep); eta = e.eta; D.etaSrc = e.src; D.etaLo = e.lo; D.etaHi = e.hi; }
      if (!eta) eta = D.eta;
      if (eta && T < eta + 10 * MIN) {
        D.phase = 'air'; D.lost = true; D.eta = eta;
        if (fx) {
          const fr = clamp((T - fx.ts) / Math.max(MIN, eta - fx.ts), 0, 0.99);
          D.estPos = d3.geoInterpolate([fx.lon, fx.lat], [D.d.lon, D.d.lat])(fr);
          const ep = { lon: D.estPos[0], lat: D.estPos[1] };
          D.fromO = gcKm(ep, D.o); D.left = gcKm(ep, D.d); D.prog = clamp(D.fromO / Math.max(1, D.fromO + D.left), 0, 0.99);
        } else D.prog = clamp((T - st.air.dep) / Math.max(MIN, eta - st.air.dep), 0, 0.99);
      } else { D.phase = T < eta + 60 * MIN ? 'landed' : 'past'; D.unconfirmed = true; D.prog = 1; D.eta = eta; }
    }
  }
  const plan = st.plan && st.plan.length > 2 ? st.plan : null;
  if (plan && D.live && !D.live.ground && D.live.drAge > 30e3 && D.live.gs > 100) {
    // Between fixes or after losing the signal: move along the airline's filed route, not a straight line
    const p = alongPlan(plan, [D.live.fixLon ?? D.live.lon, D.live.fixLat ?? D.live.lat], D.live.gs * 1.852 * D.live.drAge / HR);
    D.live = Object.assign({}, D.live, { lon: p[0], lat: p[1] });
  }
  if (plan && D.lost && st.live && !st.live.ground && D.has) {
    const fx = st.live, kt = Math.max(fx.gs || 0, 430);
    D.estPos = alongPlan(plan, [fx.lon, fx.lat], kt * 1.852 * (T - fx.ts) / HR);
  }
  if (plan && D.phase === 'air' && D.has) {
    const here = D.live ? [D.live.lon, D.live.lat] : D.estPos;
    if (here) {
      const pl = planLeft(plan, here); D.left = pl.km + gcKm({ lon: plan[plan.length - 1][0], lat: plan[plan.length - 1][1] }, D.d);
      D.planFrom = pl.from;
      if (!(st.etaPro && T - st.etaPro.at < 20 * MIN) && !(s && s.arrR)) {
        const gs = D.live && D.live.gs >= 350 ? D.live.gs : 455;
        D.eta = T + D.left / (gs * 1.852) * HR + (D.left > 150 ? 10 : 4) * MIN; D.etaSrc = 'route'; D.etaLo = D.etaHi = null;
      }
    }
  }
  if (st.etaPro && T - st.etaPro.at < 20 * MIN && ['air', 'taxi', 'hold'].includes(D.phase) && !(s && s.arrR) && st.etaPro.t > T - 30 * MIN) { D.eta = st.etaPro.t; D.etaSrc = st.etaPro.src; D.etaLo = D.etaHi = null; }
  D.plan = plan;
  if (D.phase === 'landed' && !st.landedAt && !D.unconfirmed) st.landedAt = Math.min(T, (s && (s.arrR || s.arrE)) || (D.live && D.live.ground ? D.live.ts : 0) || D.eta || T);
  if (D.phase === 'air' && D.live) { st.air = st.air || { dep: (s && s.depR) || T }; st.air.eta = D.eta; }
  if (f.date > addDays(t, 1) && !['air', 'taxi', 'landed', 'canceled'].includes(D.phase)) D.phase = 'future';
  if (f.date < addDays(t, -2) && ['unknown', 'nosig', 'sched'].includes(D.phase)) D.phase = 'past';
  if (D.has && D.phase === 'air' && !D.live && !D.estPos) {
    const ip = d3.geoInterpolate([D.o.lon, D.o.lat], [D.d.lon, D.d.lat]);
    D.estPos = ip(D.prog);
  }
  D.gate = s ? s.gateO : null;
  D.landedAt = st.landedAt || null;
  return D;
}
function turnNeed(f, st) {
  const t = String((st.sched && st.sched.model) || (st.ac && (st.ac.icao || st.ac.type)) || (st.live && st.live.type) || (st.inb && st.inb.live && st.inb.live.type) || f.type || '').toUpperCase().replace(/[\s-]/g, '');
  return { need: t ? (WIDE.test(t) ? 90 : 45) : 60, wide: WIDE.test(t), known: !!t };
}
function turn(f, st, D) {
  const inb = st.inb;
  if (!inb) return null;
  if (['air', 'landed', 'past', 'taxi', 'hold', 'canceled'].includes(D.phase)) return { done: true, inb };
  const n = turnNeed(f, st);
  if (inb.here) return { inb, here: true, cls: 'ok', text: `Your plane is already on the ground at ${D.o ? D.o.iata : 'the airport'}`, ...n };
  if (!inb.route || inb.elsewhere || inb.unseen || inb.none) return { inb, ...n };
  const inbD = deriveLeg(inb.route, inb.sched, inb.live, null);
  if (inbD.phase === 'landed' || inbD.phase === 'past') return { inb, inbD, here: true, cls: 'ok', text: `Your plane has landed at ${D.o ? D.o.iata : 'the airport'}`, ...n };
  const eta = inbD.eta, dep = D.depE;
  if (!eta || !dep) return { inb, inbD, ...n };
  const buf = (dep - eta) / MIN;
  let cls, text;
  if (buf >= n.need + 20) { cls = 'ok'; text = 'Comfortable turnaround'; }
  else if (buf >= n.need) { cls = 'warn'; text = 'Tight turnaround'; }
  else { cls = 'bad'; text = `Likely to leave about ${fmtDur((n.need - buf) * MIN)} late`; }
  return { inb, inbD, buf, cls, text, estDep: Math.max(dep, eta + n.need * MIN), ...n };
}
function phOf(D) {
  if (D.unconfirmed && D.phase === 'landed') return ['Probably landed', 'warn'];
  if (D.unconfirmed && D.phase === 'past') return ['Probably arrived', ''];
  return PH[D.phase] || PH.unknown;
}
function headline(f, D) {
  const T = now();
  if (D.unconfirmed && D.phase === 'landed') return 'Probably landed';
  if (D.unconfirmed && D.phase === 'past') return 'Probably arrived';
  switch (D.phase) {
    case 'sched': case 'delayed': case 'checkin': case 'boarding': case 'gate':
      if (D.depE && D.depE > T) return 'Departs in ' + fmtDur(D.depE - T);
      if (D.late >= 1) return 'Not airborne yet';
      return D.depE ? 'Due to depart' : 'At the gate';
    case 'hold': return 'Waiting to take off';
    case 'taxi': return D.fromO != null && D.fromO < 15 ? 'Taxiing for take-off' : 'Taxiing';
    case 'air': return D.eta ? (D.eta > T ? 'Lands in ' + fmtDur(D.eta - T) : 'Landing now') : 'In the air';
    case 'landed': return D.landedAt ? 'Landed ' + fmtDur(T - D.landedAt) + ' ago' : 'Landed';
    case 'past': return 'Arrived';
    case 'canceled': return 'Cancelled';
    case 'diverted': return 'Diverted';
    case 'nosig': return 'No live signal yet';
    case 'future': return 'Departs ' + fmtDay(new Date(f.date + 'T12:00').getTime());
    case 'ground': return 'On the ground';
    default: return f.sample ? 'Sample' : 'Waiting for a live signal';
  }
}
function subline(f, D) {
  const lv = D.live;
  if (D.phase === 'air' && lv) {
    const v = lv.vs || 0, st = v > 400 ? 'Climbing' : v < -400 ? 'Descending' : lv.alt > 18000 ? 'Cruising' : 'Level';
    if (lv.drAge > 2 * MIN) return `Last fix ${fmtDur(lv.drAge)} ago · moving by estimate`;
    if (lv.estimated) return `Estimated position · ${fAlt(lv.alt)} · ${fSpd(lv.gs)}`;
    return `${st} at ${fAlt(lv.alt)} · ${fSpd(lv.gs)}`;
  }
  if (D.phase === 'air' && D.lost) return 'Out of receiver range, position estimated';
  if (D.phase === 'air' && D.est) return 'No live signal yet, position estimated from airline times';
  if (D.phase === 'taxi' && !lv) return 'Left the gate' + (D.late >= 1 ? ` · ${fmtDur(D.late * MIN)} past its ${fmtT(D.depS)} departure` : '');
  if (D.late >= 1 && !(D.depE && D.depE > now()) && ['delayed', 'boarding', 'sched', 'gate', 'checkin', 'hold', 'taxi', 'nosig'].includes(D.phase)) {
    const past = `${fmtDur(D.late * MIN)} past its ${fmtT(D.depS)} departure`;
    return D.phase === 'taxi' ? 'Pushed back · ' + past : D.phase === 'hold' ? 'Transponder on at ' + (D.o ? D.o.iata : 'the airport') + ' · ' + past : past;
  }
  if (D.delay >= 5 && ['sched', 'delayed', 'checkin', 'boarding', 'gate'].includes(D.phase)) return `${D.delay}m late · now ${fmtT(D.depE)}`;
  if (D.depE && ['sched', 'checkin', 'boarding', 'gate', 'future'].includes(D.phase)) return 'Scheduled ' + when(D.depE);
  if (D.unconfirmed && D.eta) return `Due around ${fmtT(D.eta)} · no signal or airport report to confirm yet`;
  if ((D.phase === 'landed' || D.phase === 'past') && D.eta) return 'Arrived ' + when(D.landedAt || D.eta);
  if (D.phase === 'nosig') return 'Can take a few minutes after take-off';
  if (D.phase === 'unknown' && !f.sample) return mode === 'demo' ? 'Live data runs on your own link' : relayChecked && !relay ? 'Live positions off on this link' : 'Checking live feeds';
  return '';
}

/* ---------- data jobs ---------- */
function liveWindow(f, st) {
  const D = derive(f);
  if (D.depE) return now() > D.depE - 4 * HR && now() < (D.eta || D.depE + 20 * HR) + 2 * HR;
  const t = todayStr();
  return f.date === t || f.date === addDays(t, -1);
}
const ourCs = (f, st) => (st.sched && st.sched.cs) || f.cs || f.iata;
async function jobRoute(f, st) {
  if (st.route || (st.sched && st.sched.o && st.sched.o.lat != null && st.sched.d && st.sched.d.lat != null)) return 'skip';
  const cs = ourCs(f, st);
  let r = cs ? await lookupRoute(cs) : null;
  if (!r && f.iata && f.iata !== cs) r = await lookupRoute(f.iata);
  if (r) st.route = r; else st.routeMiss = (st.routeMiss || 0) + 1;
}
async function jobSched(f, st) {
  if (!hasKey() || keyBad) return 'skip';
  if (unitsLeft() < 4) { st.err.sched = 'Monthly unit budget reached'; return 'skip'; }
  const list = await adb(`/flights/number/${encodeURIComponent(f.iata || f.cs)}/${f.date}?withAircraftImage=false&withLocation=true&dateLocalRole=Departure`);
  const legs = (Array.isArray(list) ? list : []).map(normAdb).filter(l => l.o && l.d);
  if (!legs.length) { st.schedNote = 'No schedule found for this flight on ' + f.date; return; }
  st.schedNote = null;
  legs.sort((a, b) => (a.depS || 0) - (b.depS || 0));
  let leg = f.leg ? legs.find(l => l.o.icao === f.leg) : null;
  if (!leg) leg = legs.find(l => !l.arrR && !(l.arrE && l.arrE < now() - HR)) || legs[legs.length - 1];
  st.sched = leg;
  st.dbg = st.dbg || {};
  st.dbg.sched = { t: now(), status: leg.status || 'none', off: leg.depE, rwy: leg.depR, arr: leg.arrE || leg.arrS };
  st.legs = legs.length > 1 ? legs.map(l => ({ o: l.o.iata, d: l.d.iata, icao: l.o.icao })) : null;
  if (leg.loc && leg.loc.lat != null && (!st.live || now() - st.live.ts > 5 * MIN) && leg.loc.t && now() - leg.loc.t < 15 * MIN) {
    st.live = { lat: leg.loc.lat, lon: leg.loc.lon, alt: leg.loc.alt || 0, ground: !leg.loc.alt, gs: leg.loc.gs, trk: leg.loc.trk, vs: null, reg: leg.reg, type: null, hex: leg.hex, cs: leg.cs, ts: leg.loc.t, src: 'AeroDataBox' };
  }
}
async function jobPro(f, st) {
  if (!relay || (!hasFR24() && !hasFA())) return 'skip';
  st.dbg = st.dbg || {};
  if (!liveWindow(f, st)) return 'skip';
  const cs = ourCs(f, st), D0 = derive(f);
  if (hasFR24()) {
    let list = cs ? await fr24Live('callsigns', cs) : [];
    if (!list.length && f.iata) list = await fr24Live('flights', f.iata);
    const a = list.find(x => x && x.lat != null);
    const lv = normFR24(a);
    st.dbg.pro = { t: now(), src: 'Flightradar24', q: cs || f.iata, found: !!lv, age: lv ? Math.round((now() - lv.ts) / 1000) : null, kind: lv ? lv.src.replace('Flightradar24 · ', '') : null };
    if (lv) { applyLive(f, st, lv); if (lv.eta) st.etaPro = { t: lv.eta, src: 'Flightradar24', at: now() }; st.proAt = now(); return; }
    if (!hasFA()) return;
  }
  if (hasFA()) {
    if (faUsed() >= (+settings.faBudget || 5)) { st.dbg.pro = { t: now(), src: 'FlightAware', err: 'monthly budget reached' }; return 'skip'; }
    if (!st.fa || !st.fa.id || now() - st.fa.at > 10 * MIN) {
      const j = await faGet('/flights/' + (cs || f.iata), 0.005);
      const list = ((j && j.flights) || []).filter(x => x && x.fa_flight_id);
      const tgt = D0.depE || now();
      const ts = x => Date.parse(x.actual_off || x.estimated_off || x.scheduled_off || x.scheduled_out || '') || 0;
      const fl = list.find(x => x.actual_off && !x.actual_on) || list.slice().sort((a, b) => Math.abs(ts(a) - tgt) - Math.abs(ts(b) - tgt))[0];
      if (fl) {
        st.fa = { id: fl.fa_flight_id, at: now(), status: fl.status || '', on: Date.parse(fl.estimated_on || fl.scheduled_on || '') || null, off: Date.parse(fl.actual_off || '') || null, landed: Date.parse(fl.actual_on || '') || null, prog: fl.progress_percent ?? null };
        if (st.fa.on && fl.actual_off && !fl.actual_on) st.etaPro = { t: st.fa.on, src: 'FlightAware', at: now() };
        if (st.fa.off && st.sched && !st.sched.depR) st.sched.depR = st.fa.off;
        if (st.fa.landed && !st.landedAt) st.landedAt = st.fa.landed;
      }
    }
    const flying = (st.fa && st.fa.off && !st.fa.landed) || ['air', 'taxi', 'hold'].includes(D0.phase);
    const freeFresh = st.live && !st.live.pro && now() - st.live.ts < 90e3;
    if (st.fa && st.fa.id && flying && (!freeFresh || !st.plan)) {
      const p = await faGet('/flights/' + st.fa.id + '/position', 0.01);
      const lv = normFA(p && p.last_position);
      if (p && Array.isArray(p.waypoints) && p.waypoints.length >= 4) st.plan = pairs(p.waypoints);
      st.dbg.pro = { t: now(), src: 'FlightAware', q: st.fa.id, found: !!lv, age: lv ? Math.round((now() - lv.ts) / 1000) : null, kind: lv ? lv.src.replace('FlightAware · ', '') : null };
      if (lv && (!freeFresh || lv.ts > st.live.ts)) applyLive(f, st, lv);
      st.proAt = now();
    } else st.dbg.pro = { t: now(), src: 'FlightAware', q: cs, found: false, idle: true };
  }
}
async function jobLive(f, st) {
  st.dbg = st.dbg || {};
  if (!liveWindow(f, st)) { st.dbg.live = { t: now(), skip: true }; return 'skip'; }
  if (st.live && st.live.pro && !st.live.estimated && now() - st.live.ts < 75e3) return 'skip';
  const cs = ourCs(f, st);
  let res = cs ? await adsb('cs', cs) : null, ac = bestAc(res && res.list), asked = cs;
  const hex = (st.sched && st.sched.hex) || (st.live && st.live.hex) || null;
  if (!ac && hex && (st.air || (derive(f).depE && now() > derive(f).depE - 30 * MIN))) {
    res = await adsb('hex', hex); ac = bestAc(res.list); asked = cs + ' and Mode S ' + hex;
    if (ac && ac.flight && cs && String(ac.flight).trim().toUpperCase() !== cs) ac = null;
  }
  st.dbg.live = { t: now(), q: asked, src: res && res.src, found: !!ac, age: ac ? Math.round(+(ac.seen_pos ?? ac.seen ?? 0)) : null, ground: ac ? ac.alt_baro === 'ground' : null, alt: ac && ac.alt_baro !== 'ground' ? +ac.alt_baro || null : null, reg: ac ? ac.r : null };
  if (!ac) { st.miss = now(); return; }
  const lv = normAc(ac, res.src);
  if (st.live && st.live.ts > lv.ts && !st.live.estimated) return;
  applyLive(f, st, lv);
  if (!st.route && !st.sched && lv.cs && lv.cs !== cs) { const r = await lookupRoute(lv.cs); if (r) st.route = r; }
}
async function jobAircraft(f, st) {
  if (st.ac) return 'skip';
  const id = (st.live && st.live.hex) || (st.sched && (st.sched.hex || st.sched.reg)) || f.tail;
  if (!id) return 'skip';
  st.ac = (await lookupAircraft(id)) || { none: true, reg: (st.live && st.live.reg) || (st.sched && st.sched.reg) || f.tail };
}
async function jobInbound(f, st) {
  const D = derive(f);
  if (['air', 'landed', 'past', 'canceled', 'future', 'taxi', 'hold'].includes(D.phase) || !D.o) return 'skip';
  if (D.depE && D.depE - now() > 14 * HR) return 'skip';
  const reg = String((st.sched && st.sched.reg) || f.tail || '').toUpperCase();
  if (!reg) return 'skip';
  const o = D.o, ourNum = String(f.iata || f.cs || '').toUpperCase();
  if (hasKey() && !keyBad && unitsLeft() > 6 && (!st.inbKeyAt || now() - st.inbKeyAt > 20 * MIN || (st.inb && st.inb.reg !== reg))) {
    st.inbKeyAt = now();
    let found = null;
    for (const day of [f.date, addDays(f.date, -1)]) {
      const list = await adb(`/flights/reg/${encodeURIComponent(reg)}/${day}?withAircraftImage=false&withLocation=true&dateLocalRole=Departure`);
      const legs = (Array.isArray(list) ? list : []).map(normAdb)
        .filter(l => l.o && l.d && l.d.icao === o.icao && l.num !== ourNum && (l.arrE || l.arrS) && (!D.depE || (l.arrE || l.arrS) < D.depE + 30 * MIN));
      legs.sort((a, b) => (b.arrE || b.arrS) - (a.arrE || a.arrS));
      if (legs[0]) { found = legs[0]; break; }
    }
    if (found) {
      const keep = st.inb && st.inb.num === found.num ? st.inb.live : null;
      st.inb = { num: found.num, cs: found.cs, reg, sched: found, route: { o: found.o, d: found.d }, live: keep, at: now() };
    } else if (!st.inb || st.inb.sched) st.inb = { reg, none: true, at: now() };
  }
  const res = await adsb('reg', reg), ac = bestAc(res.list);
  if (!ac) { if (!st.inb) st.inb = { reg, unseen: true, at: now() }; else if (!st.inb.sched) st.inb = { reg, unseen: true, at: now() }; return; }
  const lv = normAc(ac, res.src);
  if (lv.cs && lv.cs === ourCs(f, st)) { st.live = lv; return; }
  if (st.inb && st.inb.sched) {
    if (!lv.cs || lv.cs === st.inb.cs || (lv.ground && gcKm(lv, o) < 8)) st.inb.live = lv;
    return;
  }
  const rt = lv.cs ? await lookupRoute(lv.cs) : null;
  if (lv.ground && gcKm(lv, o) < 8) st.inb = { reg, here: true, live: lv, at: now() };
  else if (rt && rt.d && rt.d.icao === o.icao) st.inb = { num: rt.csIata || lv.cs, cs: lv.cs, reg, route: rt, live: lv, at: now() };
  else st.inb = { reg, elsewhere: true, live: lv, route: rt, cs: lv.cs, at: now() };
}
const JOBS = [['route', jobRoute], ['sched', jobSched], ['pro', jobPro], ['live', jobLive], ['aircraft', jobAircraft], ['inbound', jobInbound]];
function interval(job, f, st, res) {
  const D = derive(f), T = now(), soon = D.depE ? D.depE - T : null;
  const done = ['landed', 'past', 'canceled'].includes(D.phase);
  switch (job) {
    case 'route': return st.route || res === 'skip' ? 12 * HR : 10 * MIN;
    case 'sched':
      if (!hasKey()) return 5 * MIN;
      if (unitsLeft() < 20) return 6 * HR;
      if (D.unconfirmed) return 4 * MIN;
      if (D.phase === 'air' && D.eta && D.eta - T < 40 * MIN) return 4 * MIN;
      if (done) return 6 * HR;
      if (D.phase !== 'air' && soon != null && soon < 30 * MIN) return 5 * MIN;
      if (D.phase === 'air' || (soon != null && soon < 3 * HR)) return 10 * MIN;
      if (soon != null && soon < 24 * HR) return 30 * MIN;
      return 4 * HR;
    case 'live':
      if (res === 'skip') return st.live && st.live.pro ? 30e3 : 10 * MIN;
      if (D.phase === 'air' || D.phase === 'taxi' || D.phase === 'hold') return 30e3;
      if (D.late >= 1) return 60e3;
      if (D.unconfirmed) return 45e3;
      if (D.phase === 'landed') return 4 * MIN;
      if (done) return HR;
      if (soon != null && soon > 3 * HR) return 10 * MIN;
      return 90e3;
    case 'aircraft': return st.ac ? 24 * HR : 2 * MIN;
    case 'pro': {
      if (res === 'skip') return 5 * MIN;
      const fly = ['air', 'taxi', 'hold'].includes(D.phase);
      if (hasFR24()) return fly ? 45e3 : D.phase === 'landed' ? 5 * MIN : (soon != null && soon < HR) ? 3 * MIN : 15 * MIN;
      return fly ? 2 * MIN : (soon != null && soon < HR) ? 10 * MIN : 30 * MIN;
    }
    case 'inbound':
      if (res === 'skip') return 3 * MIN;
      return soon != null && soon > 6 * HR ? 15 * MIN : 2 * MIN;
  }
  return 10 * MIN;
}
let busy = false;
async function pump(force) {
  if (busy || mode !== 'live' || !relayChecked || (document.hidden && !force)) return;
  busy = true;
  try {
    for (const f of flights.slice()) {
      const st = S[f.id]; if (!st) continue;
      for (const [job, fn] of JOBS) {
        if ((st.next[job] || 0) > now()) continue;
        st.next[job] = now() + 5 * MIN;
        let res;
        try { res = await fn(f, st); st.err[job] = null; }
        catch (e) {
          st.err[job] = e.noRelay ? 'no relay' : e.status ? 'HTTP ' + e.status : (e.name === 'AbortError' ? 'timed out' : 'unreachable');
          if (job === 'live' || job === 'sched') { st.dbg = st.dbg || {}; st.dbg[job] = { t: now(), err: st.err[job] }; }
        }
        if (!flights.includes(f)) break;
        st.next[job] = now() + interval(job, f, st, res);
        if (res !== 'skip') { watch(f); saveState(f); invalidate(); }
        if (st.fit && f.id === selId && derive(f).has) { st.fit = false; fitFlight(f); }
      }
    }
  } finally { busy = false; invalidate(); }
}
function refreshFlight(f) {
  const st = S[f.id]; if (!st) return;
  st.next = {}; st.inbKeyAt = 0;
  pump(true);
}

/* ---------- events & alerts ---------- */
function watch(f) {
  const st = S[f.id], D = derive(f), T = turn(f, st, D), p = st.prev, who = f.who || 'Flight';
  const o = D.o ? D.o.iata : '', d = D.d ? D.d.iata : '';
  const cur = { unconf: !!D.unconfirmed, phase: D.phase, gate: D.gate || null, delay: D.delay || 0, risk: T && T.cls || null, inbPh: T && T.inbD ? T.inbD.phase : (T && T.here ? 'here' : null) };
  if (p) {
    const say = (txt, tag) => event(f, txt, tag);
    if (p.phase !== cur.phase) {
      if (cur.phase === 'air' && ['sched', 'delayed', 'checkin', 'boarding', 'gate', 'taxi', 'hold'].includes(p.phase)) say(`${who} took off from ${o}`, 'air');
      else if (cur.phase === 'hold' && p.phase !== 'taxi') say(`${who}'s plane is waiting to take off at ${o}`, 'hold');
      else if (cur.phase === 'air' && p.phase === 'nosig') say(`${who} is in the air, ${D.d ? 'heading to ' + d : 'signal found'}`, 'air');
      else if (cur.phase === 'landed' && p.phase !== 'past') say(cur.unconf ? `${who} has probably landed in ${d} (around ${fmtT(D.eta)}), not confirmed yet` : `${who} landed in ${d}`, 'landed');
      else if (cur.phase === 'boarding') say(`${who}'s flight is boarding${D.gate ? ' at gate ' + D.gate : ''}`, 'boarding');
      else if (cur.phase === 'taxi' && !['air', 'hold'].includes(p.phase)) say(`${who}'s plane has pushed back and is taxiing at ${o}`, 'taxi');
      else if (cur.phase === 'canceled') say(`${who}'s flight ${dispNum(f)} was cancelled`, 'canceled');
      else if (cur.phase === 'diverted') say(`${who}'s flight ${dispNum(f)} has diverted`, 'diverted');
    }
    if (p.unconf && !cur.unconf && ['landed', 'past'].includes(cur.phase)) say(`Confirmed: ${who} landed in ${d}${D.landedAt ? ' at ' + fmtT(D.landedAt) : ''}`, 'landed-ok');
    if (p.gate && cur.gate && p.gate !== cur.gate) say(`Gate change for ${who}: ${cur.gate} (was ${p.gate})`, 'gate');
    if (cur.delay - (p.delay || 0) >= 15) say(`${who}'s flight is delayed, now leaving ${fmtT(D.depE)}`, 'delay');
    if (p.risk && cur.risk && p.risk !== cur.risk && T && T.text) say(`Inbound plane for ${who}: ${T.text.toLowerCase()}`, 'risk');
    if (p.inbPh && p.inbPh !== 'landed' && p.inbPh !== 'here' && (cur.inbPh === 'landed' || cur.inbPh === 'here')) say(`The plane for ${who}'s flight has landed at ${o}`, 'inb');
  }
  if (D.late >= 20 && ['delayed', 'boarding', 'nosig', 'hold'].includes(D.phase) && !st.flags.late && p) { st.flags.late = 1; event(f, `${who}'s flight hasn't taken off yet, ${fmtDur(D.late * MIN)} after its ${fmtT(D.depS)} departure time`, 'late'); }
  if (D.phase === 'air' && D.eta && D.eta - now() < 30 * MIN && D.eta > now() && !st.flags.l30) { st.flags.l30 = 1; if (p) event(f, `${who} lands in ${d} in about ${fmtDur(D.eta - now())}`, 'l30'); }
  st.prev = cur;
}
function event(f, text, tag) {
  const st = S[f.id];
  st.events.unshift({ t: now(), text });
  st.events = st.events.slice(0, 30);
  toast(text);
  if (mode === 'live' && !f.sample && settings.alerts && 'Notification' in window && Notification.permission === 'granted') {
    const opts = { body: text, tag: f.id + tag, icon: 'icon-192.png' };
    const fallback = () => { try { new Notification('Contrail · ' + dispNum(f), opts); } catch (e) { /* not supported */ } };
    if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.ready.then(r => r.showNotification('Contrail · ' + dispNum(f), opts)).catch(fallback);
    else fallback();
  }
}
function toast(text) {
  const box = $('#toasts'), el = document.createElement('div');
  el.className = 'toast'; el.textContent = text;
  box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), 6000);
}

/* ---------- sample flights (preview mode) ---------- */
function makeDemo() {
  const T = now(), r5 = t => Math.round(t / (5 * MIN)) * 5 * MIN, t = todayStr();
  return [
    { id: 'demo-1', sample: true, who: 'Mom', color: 0, iata: 'EK500', cs: 'UAE500', date: t, z: { o: 'DXB', d: 'BOM', dep: r5(T - 82 * MIN), dur: 185, delay: 10, reg: 'A6-EGO', type: 'B77W', model: 'Boeing 777-300ER', termO: '3', gateO: 'B22', termD: '2', belt: '7' } },
    { id: 'demo-2', sample: true, who: 'Me', color: 1, iata: 'EK1', cs: 'UAE1', date: t, z: { o: 'DXB', d: 'LHR', dep: r5(T + 170 * MIN), dur: 465, reg: 'A6-EUK', type: 'A388', model: 'Airbus A380-800', termO: '3', gateO: 'A6', termD: '3', inb: { num: 'EK517', cs: 'UAE517', o: 'DEL', d: 'DXB', dep: r5(T - 118 * MIN), dur: 225 } } },
    { id: 'demo-3', sample: true, who: 'Dad', color: 2, iata: '6E1451', cs: 'IGO1451', date: t, z: { o: 'BOM', d: 'DXB', dep: r5(T - 215 * MIN), dur: 195, reg: 'VT-IZK', type: 'A21N', model: 'Airbus A321neo', termO: '2', gateO: '41', termD: '1', belt: '4' } }
  ];
}
function simLive(o, d, dep, arr, type, reg, cs) {
  const T = now(), p = (T - dep) / (arr - dep);
  if (p <= 0 || p >= 1) return null;
  const ip = d3.geoInterpolate([o.lon, o.lat], [d.lon, d.lat]);
  const [lon, lat] = ip(p), [lon2, lat2] = ip(Math.min(1, p + 0.003));
  const tm = (T - dep) / MIN, rm = (arr - T) / MIN;
  let alt = 37000, vs = 0;
  if (tm < 22) { alt = 37000 * tm / 22; vs = 1700; } else if (rm < 28) { alt = 37000 * rm / 28; vs = -1300; }
  const gs = gcKm(o, d) / ((arr - dep) / HR) / 1.852 * (alt < 20000 ? 0.82 : 1.3);
  return { lat, lon, alt: Math.round(alt / 100) * 100, ground: false, gs: Math.round(gs), trk: Math.round(bearing(lat, lon, lat2, lon2)), vs, sq: '2346', reg, type, hex: null, cs, ts: T, src: 'simulation' };
}
function simLeg(z) {
  const T = now(), o = AIRPORTS[z.o], d = AIRPORTS[z.d], dep = z.dep, arr = dep + z.dur * MIN;
  const status = T < dep - 45 * MIN ? 'Expected' : T < dep ? 'Boarding' : T < arr ? 'EnRoute' : 'Arrived';
  const sched = { o, d, depS: dep - (z.delay || 0) * MIN, depE: dep, depR: T > dep ? dep : null, arrS: dep - (z.delay || 0) * MIN + z.dur * MIN, arrE: arr, arrR: T > arr ? arr : null,
    termO: z.termO || null, gateO: z.gateO || null, termD: z.termD || null, belt: z.belt || null, status, cs: z.cs, reg: z.reg, model: z.model, airline: 'Sample' };
  let live = simLive(o, d, dep, arr, z.type, z.reg, z.cs);
  if (!live && T >= arr && T < arr + 40 * MIN) live = { lat: d.lat + 0.004, lon: d.lon + 0.006, alt: 0, ground: true, gs: 0, trk: 120, vs: 0, sq: null, reg: z.reg, type: z.type, hex: null, cs: z.cs, ts: T, src: 'simulation' };
  return { sched, live };
}
function simTick() {
  for (const f of demoList) {
    const st = S[f.id] || (S[f.id] = newState()), z = f.z, L = simLeg(z);
    st.sched = Object.assign(L.sched, { airline: f.iata.startsWith('6E') ? 'IndiGo' : 'Emirates' });
    st.live = L.live;
    if (L.live && !L.live.ground) { st.trail.push([L.live.lon, L.live.lat]); if (st.trail.length > 300) st.trail.shift(); }
    st.ac = { type: z.model, reg: z.reg, owner: st.sched.airline };
    if (z.inb) { const I = simLeg(Object.assign({}, z.inb, { reg: z.reg, type: z.type, model: z.model })); st.inb = { num: z.inb.num, cs: z.inb.cs, reg: z.reg, sched: I.sched, route: { o: I.sched.o, d: I.sched.d }, live: I.live, at: now() }; }
    watch(f);
  }
}

/* ---------- rendering: passes ---------- */
const RANK = { air: 0, taxi: 1, hold: 1, boarding: 2, gate: 2, delayed: 3, checkin: 3, sched: 4, nosig: 4, unknown: 5, ground: 5, landed: 6, diverted: 6, future: 7, past: 8, canceled: 9 };
function passHTML(f, D) {
  const col = pcol(f.color), [lab, cls] = phOf(D), st = S[f.id];
  const T = turn(f, st, D);
  const pct = Math.round((D.prog || 0) * 100);
  let inb = '';
  if (T && !T.done && T.inbD && T.cls) inb = `<div class="inb ${T.cls}"><i></i>Inbound ${esc((T.inb.num || '').replace(/^([A-Z0-9]{2})(?=\d)/, '$1 '))} from ${esc(T.inbD.o ? T.inbD.o.iata : '')}: ${esc(T.text)}</div>`;
  else if (T && T.here) inb = `<div class="inb ok"><i></i>${esc(T.text)}</div>`;
  return `<article class="pass ${f.id === selId ? 'sel' : ''} ${['past', 'canceled'].includes(D.phase) ? 'done' : ''}" style="--pc:${col}">
  <button type="button" data-sel="${esc(f.id)}" aria-label="${esc(f.who)} on ${esc(dispNum(f))}, ${esc(lab)}">
    <div class="prow"><span class="who"><span class="av">${esc(initials(f.who))}</span>${esc(f.who)}</span><span class="fno">${esc(dispNum(f))}</span><span class="pill ${cls}">${esc(f.sample ? lab + ' · sample' : lab)}</span></div>
    <div class="route">
      <div class="ap"><b>${esc(D.o ? D.o.iata : '···')}</b><small>${esc(D.o ? D.o.city : 'Looking up')}</small></div>
      <div class="trk"><span style="width:${pct}%"></span>${D.phase === 'air' || D.phase === 'taxi' ? `<svg viewBox="0 0 24 24" style="left:${pct}%"><path d="${PLANE_D}"/></svg>` : ''}</div>
      <div class="ap r"><b>${esc(D.d ? D.d.iata : '···')}</b><small>${esc(D.d ? D.d.city : 'route')}</small></div>
    </div>
    <div class="stub"><span class="big">${esc(headline(f, D))}</span><span class="sub">${esc(subline(f, D))}</span></div>
    ${inb}
  </button>
</article>`;
}
let lastPasses = '';
function renderPasses() {
  const list = allFlights(), box = $('#passes');
  let html;
  if (!list.length) {
    html = `<div class="empty"><h3>Track your first flight</h3><p>Add a flight number and who's on it. Contrail follows the plane live, and the aircraft flying in to operate it.</p>
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><button class="btn pri" data-act="add">Add flight</button><button class="btn" data-act="samples">See sample flights</button></div></div>`;
    $('#count').textContent = '';
  } else {
    const items = list.map(f => ({ f, D: derive(f) }));
    items.sort((a, b) => (RANK[a.D.phase] ?? 5) - (RANK[b.D.phase] ?? 5) || (a.D.depE || 0) - (b.D.depE || 0));
    html = items.map(x => passHTML(x.f, x.D)).join('');
    if (showSamples && mode === 'live') html += `<button class="btn ghost" data-act="hide-samples">Hide sample flights</button>`;
    const air = items.filter(x => x.D.phase === 'air').length;
    $('#count').textContent = `${air ? air + ' in the air · ' : ''}${list.length} tracked`;
  }
  if (html !== lastPasses) { box.innerHTML = html; lastPasses = html; }
}

/* ---------- rendering: detail ---------- */
function endHTML(ap, side, D, f, st) {
  const s = st.sched || {}, dep = side === 'o', r = dep ? '' : ' r';
  if (!ap) return `<div class="end${r}"><div class="code">···</div><div class="city muted">${dep ? 'Origin' : 'Destination'}</div></div>`;
  const T = now();
  let label, main, sched, kv = [];
  if (dep) {
    main = D.depE; sched = D.depS && D.depE && Math.abs(D.depE - D.depS) >= 5 * MIN ? D.depS : null;
    label = s.depR || ['air', 'landed', 'past', 'diverted'].includes(D.phase) ? 'Departed' : ['taxi', 'hold'].includes(D.phase) && s.depE && s.depE <= T ? 'Left the gate' : D.late >= 1 ? 'Scheduled departure' : 'Departs';
    if (s.termO) kv.push(['Terminal', s.termO]); if (s.gateO) kv.push(['Gate', s.gateO]); if (s.desk) kv.push(['Check-in', s.desk]);
  } else {
    main = D.landedAt && ['landed', 'past'].includes(D.phase) ? D.landedAt : D.eta; sched = D.arrS && main && Math.abs(main - D.arrS) >= 5 * MIN ? D.arrS : null;
    label = ['landed', 'past'].includes(D.phase) ? 'Landed' : D.etaSrc === 'Flightradar24' || D.etaSrc === 'FlightAware' ? 'Arrives (' + D.etaSrc + ' estimate)' : D.etaSrc === 'route' ? 'Estimated landing (filed route)' : D.etaSrc === 'blend' ? 'Estimated landing' : D.etaSrc === 'distance' ? 'Estimated landing (direct route)' : D.etaSrc === 'schedule' ? 'Estimated arrival (adjusted for delay)' : (s.arrE || s.arrS) ? 'Arrives' : 'Estimated arrival';
    if (D.etaSrc === 'blend' && D.etaLo && D.etaHi && !['landed', 'past'].includes(D.phase)) kv.push(['Likely between', fmtT(D.etaLo) + ' and ' + fmtT(D.etaHi)]);
    if (s.termD) kv.push(['Terminal', s.termD]); if (s.gateD) kv.push(['Gate', s.gateD]); if (s.belt) kv.push(['Bags', 'belt ' + s.belt]);
  }
  const local = main && ap.tz && ap.tz !== userTZ ? `${fmtT(main, ap.tz)} local` : '';
  return `<div class="end${r}">
    <div class="code">${esc(ap.iata)}</div><div class="city">${esc(ap.city || '')}</div><div class="apn">${esc(ap.name || '')}</div>
    <div class="tm"><div class="lab">${esc(label)}${main ? ' · ' + esc(fmtDay(main)) : ''}</div>
      ${main ? `<span class="t">${esc(fmtT(main))}</span>${sched ? `<s class="t">${esc(fmtT(sched))}</s>` : ''}
      <div class="lab">${esc(tzName)} time${local ? ' · ' + esc(local) : ''}</div>` : `<div class="lab">Time unknown. Add the departure time, or an API key for schedules.</div>`}</div>
    ${kv.length ? `<div class="kv">${kv.map(([k, v]) => `<span>${esc(k)} <b>${esc(v)}</b></span>`).join('')}</div>` : ''}
  </div>`;
}
const fmtS = ms => { try { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(ms); } catch (e) { return fmtT(ms); } };
function checkHTML(f, st, D) {
  if (f.sample || mode !== 'live') return '';
  const g = st.dbg || {}, T = now(), rows = [];
  const ago = t => { const s = Math.max(0, Math.round((T - t) / 1000)); return s < 90 ? s + 's ago' : fmtDur(T - t) + ' ago'; };
  const next = j => st.next[j] ? (st.next[j] > T ? 'next in ' + fmtDur(st.next[j] - T).replace('under a minute', Math.round((st.next[j] - T) / 1000) + 's') : 'due now') : '';
  const L = g.live;
  if (!relay) rows.push([T, 'Live feed: no relay on this link, so no live positions are requested.']);
  else if (!L) rows.push([T, 'Live feed: not asked yet.']);
  else if (L.err) rows.push([L.t, `Live feed: request failed (${L.err}). ${ago(L.t)}, ${next('live')}.`]);
  else if (L.skip) rows.push([L.t, `Live feed: not polling, outside the tracking window (4 hours before departure to 2 hours after landing). ${next('live')}.`]);
  else rows.push([L.t, `Live feed (${L.src || 'relay'}): asked for ${L.q}. ${L.found ? `Found${L.reg ? ' ' + L.reg : ''}, ${L.ground ? 'on the ground' : L.alt ? 'at ' + fAlt(L.alt) : 'airborne'}, position ${L.age}s old when sent.` : 'No aircraft with that call sign is being picked up right now.'} ${ago(L.t)}, ${next('live')}.`]);
  const Pq = g.pro;
  if (Pq) {
    if (Pq.err) rows.push([Pq.t, `${Pq.src}: ${Pq.err}.`]);
    else if (Pq.idle) rows.push([Pq.t, `${Pq.src}: waiting for the flight to depart before buying position updates. ${next('pro')}.`]);
    else rows.push([Pq.t, `${Pq.src}: asked for ${Pq.q}. ${Pq.found ? `Found, position ${Pq.age}s old (${Pq.kind}).` : 'Not tracking it right now.'} ${ago(Pq.t)}, ${next('pro')}.`]);
  } else if (relay && !hasFR24() && !hasFA()) rows.push([T, 'Accurate tracking is off: add a Flightradar24 or FlightAware key in Settings for coverage where the free receivers have gaps.']);
  const A = g.sched;
  if (A && A.err) rows.push([A.t, `Airline data (AeroDataBox): request failed (${A.err}). ${ago(A.t)}, ${next('sched')}.`]);
  else if (A) rows.push([A.t, `Airline data (AeroDataBox): status "${A.status}", ${A.off ? 'gate departure ' + fmtT(A.off) : 'no gate departure'}, ${A.rwy ? 'take-off ' + fmtT(A.rwy) : 'no take-off time yet'}. ${ago(A.t)}, ${next('sched')}.`]);
  else if (!hasKey()) rows.push([T, 'Airline data: no AeroDataBox key, so no schedule or status is used.']);
  if (D.live) rows.push([D.live.ts, `Telemetry shown is from ${D.live.src}, position time ${fmtS(D.live.ts)}.`]);
  else if (D.est || D.lost) rows.push([T, 'The plane on the globe is an estimate (outline), not a live position.']);
  return `<div class="card"><h3>Signal check</h3><p class="sub">What Contrail asked for and what came back. Updates pause while Contrail isn't on screen.</p>
    <ul class="tl">${rows.map(([t, x]) => `<li><span class="t">${esc(fmtS(t))}</span><span>${esc(x)}</span></li>`).join('')}</ul>
    <div style="margin-top:12px"><button class="btn" data-act="refresh" data-id="${esc(f.id)}">Check now</button></div></div>`;
}
function teleHTML(f, st, D) {
  const lv = D.live;
  if (!lv) {
    let msg;
    if (mode === 'demo' && !f.sample) msg = 'This preview can\u2019t reach flight data. Open your live link to track this flight.';
    else if (D.phase === 'air' && D.lost) msg = 'The plane is out of range of the volunteer receivers (common over oceans and some regions). Its position on the globe is estimated until the signal returns.';
    else if (['landed', 'past'].includes(D.phase)) msg = 'The flight is complete. Live telemetry stops once the transponder switches off.';
    else if (D.phase === 'future') msg = 'Live tracking switches on a few hours before departure.';
    else if (mode === 'live' && relayChecked && !relay) msg = 'Live positions are off on this link. The free feeds don\u2019t let websites read them directly, so Contrail needs its relay: open Contrail from your Vercel link, or add a relay URL in Settings.';
    else if (st.err.live) msg = 'Can\u2019t reach the live feeds right now (' + st.err.live + '). Retrying automatically.';
    else if (D.late >= 1) msg = 'No transponder signal picked up yet. Receiver coverage on the ground is patchy at some airports, so the plane may only appear once it takes off.';
    else msg = 'No transponder signal for this flight yet. It shows up once the aircraft is powered up with its flight number set, usually around push-back.';
    return `<div class="card"><h3>Live telemetry</h3><p class="sub">${esc(msg)}</p></div>`;
  }
  const sq = lv.sq, sqAlert = { 7500: 'Hijack code', 7600: 'Radio failure', 7700: 'Emergency' }[sq];
  const cells = [
    ['Altitude', fAlt(lv.alt)], ['Ground speed', fSpd(lv.gs)],
    ['Vertical rate', lv.vs == null ? '—' : lv.vsApprox ? (lv.vs > 0 ? 'Climbing' : lv.vs < 0 ? 'Descending' : 'Level') : (lv.vs > 0 ? '+' : '') + fVs(lv.vs)], ['Track', lv.trk == null ? '—' : Math.round(lv.trk) + '° ' + compass(lv.trk)],
    ['Flown', fKm(D.fromO)], ['To go', fKm(D.left)],
    ['Squawk', sq ? sq + (sqAlert ? ' · ' + sqAlert : '') : '—', !!sqAlert], ['Last fix', (lv.fixLat ?? lv.lat).toFixed(2) + ', ' + (lv.fixLon ?? lv.lon).toFixed(2)]
  ];
  const age = Math.max(0, Math.round((now() - lv.ts) / 1000));
  const stale = age > 120 ? ` No new position since then, so the plane on the globe is moving along its last heading at its last speed. The free receivers may have lost it; it usually reappears.` : age > 10 ? ' Between fixes, the plane on the globe keeps moving along its heading.' : '';
  return `<div class="card"><h3>Live telemetry</h3><p class="sub">Last fix from ${esc(lv.src)}, ${age < 90 ? age + ' seconds' : fmtDur(age * 1000)} ago.${esc(stale)}${lv.emerg ? ' · emergency: ' + esc(lv.emerg) : ''}</p>
    <div class="tele">${cells.map(([k, v, a]) => `<div><small>${esc(k)}</small><b class="${a ? 'alert' : ''}">${esc(v)}</b></div>`).join('')}</div></div>`;
}
function inbHTML(f, st, D) {
  const T = turn(f, st, D), o = D.o ? D.o.iata : 'the airport';
  const head = `<h3>The plane before yours</h3>`;
  if (T && T.done) {
    const n = T.inb && T.inb.num ? ` It flew in as ${dispNum({ iata: T.inb.num })}${T.inb.route && T.inb.route.o ? ' from ' + T.inb.route.o.iata : ''}.` : '';
    return `<div class="card">${head}<p class="sub">This flight is underway, so the turnaround is done.${esc(n)}</p></div>`;
  }
  const reg = (st.sched && st.sched.reg) || f.tail;
  if (!T && ['air', 'landed', 'past', 'taxi', 'hold', 'canceled', 'diverted'].includes(D.phase)) return '';
  if (!T || (!T.inbD && !T.here)) {
    let msg, act = '';
    if (mode === 'demo' && !f.sample) msg = 'Runs on your live link.';
    else if (!reg && !hasKey()) { msg = `Every flight is operated by a plane that usually flies in from somewhere else first. Add the aircraft's tail number, or an AeroDataBox key, and Contrail finds that plane, tracks it into ${o} and judges whether your departure is at risk.`; act = `<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px"><button class="btn" data-act="edit" data-id="${esc(f.id)}">Add tail number</button><button class="btn ghost" data-act="settings">Add API key</button></div>`; }
    else if (!reg) msg = 'The airline hasn\u2019t assigned an aircraft yet. It usually appears a day to a few hours before departure, and Contrail checks again automatically.';
    else if (T && T.inb && T.inb.unseen) msg = `${reg} isn\u2019t transmitting right now. It\u2019s probably parked, or out of receiver range. Contrail keeps checking.`;
    else if (T && T.inb && T.inb.elsewhere) msg = `${reg} is currently ${T.inb.live && T.inb.live.ground ? 'on the ground' : 'flying'}${T.inb.cs ? ' as ' + T.inb.cs : ''}${T.inb.route && T.inb.route.o ? ' from ' + T.inb.route.o.iata + ' to ' + T.inb.route.d.iata : ''}, not towards ${o} yet. It may fly another leg first.`;
    else if (T && T.inb && T.inb.none) msg = `No flight of ${reg} into ${o} found before your departure. The aircraft may already be there, or be swapped.`;
    else if (D.depE && D.depE - now() > 14 * HR) msg = 'Contrail starts looking for the inbound plane 14 hours before departure.';
    else msg = `Looking for ${reg}…`;
    return `<div class="card">${head}<p class="sub">${esc(msg)}</p>${act}</div>`;
  }
  if (T.here && !T.inbD) {
    return `<div class="card">${head}<p class="sub">Tail ${esc(T.inb.reg || reg || '')}</p><div class="verdict ok">${esc(T.text)}<small>Boarding can start on time as far as the aircraft is concerned.</small></div></div>`;
  }
  const I = T.inbD, inb = T.inb, ipct = Math.round((I.prog || 0) * 100), col = pcol(f.color);
  const iLab = (PH[I.phase] || PH.unknown)[0];
  const iWhen = ['landed', 'past'].includes(I.phase) ? 'Landed ' + fmtT(I.eta) : I.eta ? 'Lands ' + fmtT(I.eta) + (I.eta > now() ? ' · in ' + fmtDur(I.eta - now()) : '') : 'Arrival time unknown';
  const typ = turnNeed(f, st);
  const gap = T.buf != null ? `${T.buf < 0 ? 'Lands after your departure time' : fmtDur(T.buf * MIN) + ' on the ground'}, needs about ${fmtDur(typ.need * MIN)}${typ.known ? (typ.wide ? ' for a widebody' : ' for a narrowbody') : ''}` : 'Waiting for timings';
  const verdict = T.cls ? `<div class="verdict ${T.cls}">${esc(T.text)}${T.cls === 'bad' && T.estDep ? `<small>Realistic departure around ${esc(fmtT(T.estDep))} instead of ${esc(fmtT(D.depE))}. Contrail's estimate from the inbound arrival plus typical turnaround time, not airline information.</small>` : `<small>Estimate from the inbound arrival plus typical turnaround time, not airline information.</small>`}</div>` : '';
  return `<div class="card" style="--pc:${col}">${head}<p class="sub">Tail ${esc(inb.reg || reg || '')}${I.live ? ' · live from ' + esc(I.live.src) : ''}</p>
    <div class="chain">
      <div class="leg"><div class="prow"><b>${esc(dispNum({ iata: inb.num || inb.cs || '' }))}</b><span class="pill ${(PH[I.phase] || PH.unknown)[1]}">${esc(iLab)}</span></div>
        <div class="mini"><span>${esc(I.o ? I.o.iata : '')}</span><div class="trk"><span style="width:${ipct}%;background:var(--blue)"></span>${I.phase === 'air' ? `<svg viewBox="0 0 24 24" style="left:${ipct}%;fill:var(--blue)"><path d="${PLANE_D}"/></svg>` : ''}</div><span>${esc(I.d ? I.d.iata : '')}</span></div>
        <div class="sub" style="margin-top:6px">${esc(iWhen)}${I.live && !I.live.ground ? ' · ' + esc(fAlt(I.live.alt)) : ''}</div></div>
      <div class="gap"><span class="sub">${esc(gap)}</span></div>
      <div class="leg"><div class="prow"><b>${esc(dispNum(f))}</b><span class="pill">Your flight</span></div>
        <div class="sub" style="margin-top:6px">Departs ${esc(D.o ? D.o.iata : '')} ${esc(fmtT(D.depE))}${D.depE > now() ? ' · in ' + esc(fmtDur(D.depE - now())) : ''}</div></div>
    </div>${verdict}</div>`;
}
function planHTML(f, st, D) {
  const home = String(settings.home || '').toUpperCase();
  if (!home || !D.o || !D.d) return '';
  const T = now(), cells = [];
  let title = '', note = '';
  if (D.o.iata === home && ['sched', 'delayed', 'checkin', 'boarding', 'gate', 'unknown', 'future'].includes(D.phase) && D.depE) {
    const be = D.depE - settings.early * MIN, leave = be - settings.drive * MIN;
    title = 'Getting to the airport';
    cells.push(['Leave home by', fmtT(leave), leave > T ? 'in ' + fmtDur(leave - T) : 'already passed'], ['Be at ' + home + ' by', fmtT(be), fmtDay(be)]);
    note = `Based on arriving ${fmtDur(settings.early * MIN)} before departure and a ${settings.drive}-minute drive. Change these in Settings.`;
  } else if (D.d.iata === home && ['air', 'taxi', 'hold', 'sched', 'delayed', 'boarding', 'gate', 'nosig', 'landed', 'checkin', 'unknown'].includes(D.phase) && (D.eta || D.landedAt)) {
    const land = ['landed'].includes(D.phase) ? D.landedAt : D.eta, out = land + settings.exit * MIN, leave = out - settings.drive * MIN;
    title = 'Picking ' + (f.who || 'them') + ' up';
    cells.push(['Leave home at', fmtT(leave), leave > T ? 'in ' + fmtDur(leave - T) : 'now'], ['Out of arrivals around', fmtT(out), (st.sched && st.sched.termD ? 'Terminal ' + st.sched.termD : '') + (st.sched && st.sched.belt ? ' · belt ' + st.sched.belt : '')]);
    note = `Based on ${settings.exit} minutes from landing to the arrivals hall and a ${settings.drive}-minute drive. Change these in Settings.`;
  } else return '';
  return `<div class="card"><h3>${esc(title)}</h3><p class="sub">${esc(note)}</p><div class="plan">${cells.map(([k, v, x]) => `<div><small>${esc(k)}</small><b>${esc(v)}</b><small>${esc(x || '')}</small></div>`).join('')}</div></div>`;
}
function timelineHTML(f, st, D) {
  const s = st.sched || {}, T = now(), rows = [];
  if (s.depS) rows.push([s.depS, 'Scheduled departure']);
  if (s.depE && s.depS && Math.abs(s.depE - s.depS) >= 5 * MIN) rows.push([s.depE, 'Expected departure, ' + Math.round((s.depE - s.depS) / MIN) + 'm late']);
  if (!s.depS && f.dep) rows.push([f.dep, 'Departure time you entered']);
  if (s.depR) rows.push([s.depR, 'Took off from ' + (D.o ? D.o.iata : '')]);
  if (s.arrS) rows.push([s.arrS, 'Scheduled arrival']);
  if (D.eta && !(D.phase === 'landed' || D.phase === 'past') && !(s.arrS && Math.abs(D.eta - s.arrS) < 3 * MIN)) rows.push([D.eta, 'Estimated landing in ' + (D.d ? D.d.iata : '')]);
  if (D.landedAt) rows.push([D.landedAt, 'Landed in ' + (D.d ? D.d.iata : '')]);
  for (const e of st.events) rows.push([e.t, e.text]);
  rows.sort((a, b) => a[0] - b[0]);
  if (!rows.length) return '';
  return `<div class="card"><h3>Timeline</h3><p class="sub">${esc(tzName)} time</p><ul class="tl">${rows.map(([t, x]) => `<li class="${t > T ? 'fut' : ''}"><span class="t">${esc(fmtT(t))}</span><span>${esc(x)}${fmtDay(t) !== fmtDay(T) ? ' · ' + esc(fmtDay(t)) : ''}</span></li>`).join('')}</ul></div>`;
}
function acHTML(f, st, D) {
  const a = st.ac || {}, s = st.sched || {}, lv = D.live || {};
  const type = s.model || a.type || lv.type || f.type, reg = s.reg || a.reg || lv.reg || f.tail;
  if (!type && !reg) return '';
  const img = a.photo && mode === 'live' ? `<img src="${esc(a.photo)}" alt="Photo of ${esc(reg || 'the aircraft')}" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '';
  const bits = [a.owner && a.owner !== 'Sample' ? 'Operated by ' + a.owner : '', a.country ? 'registered in ' + a.country : '', (lv.hex || a.hex) ? 'Mode S ' + String(lv.hex || a.hex).toUpperCase() : ''].filter(Boolean).join(' · ');
  return `<div class="card"><h3>Aircraft</h3><div class="acft">${img}<div><div class="big">${esc(type || 'Type unknown')}</div><div class="sub">${esc(reg ? 'Tail ' + reg : '')}</div><div class="sub">${esc(bits)}</div></div></div></div>`;
}
let lastDetail = '';
function renderDetail() {
  const box = $('#detail'), list = allFlights();
  let f = byId(selId);
  if (!f && list.length) { f = list[0]; selId = f.id; }
  let html = '';
  if (f) {
    const st = S[f.id], D = derive(f), col = pcol(f.color), [lab, cls] = phOf(D);
    const legs = st.legs ? `<div class="card" style="margin-top:18px"><h3>This flight number has ${st.legs.length} legs</h3><p class="sub">Pick the one you're tracking.</p><div style="display:flex;gap:8px;flex-wrap:wrap">${st.legs.map(l => `<button class="btn ${st.sched && st.sched.o && st.sched.o.icao === l.icao ? 'pri' : ''}" data-act="leg" data-id="${esc(f.id)}" data-v="${esc(l.icao)}">${esc(l.o)} → ${esc(l.d)}</button>`).join('')}</div></div>` : '';
    const notes = [];
    if (st.schedNote) notes.push(st.schedNote);
    if (st.sched && st.sched.at && !f.sample && ['boarding', 'delayed', 'sched', 'checkin', 'gate'].includes(D.phase) && D.depS && D.depS - now() < HR) notes.push(`Airline status checked ${fmtDur(now() - st.sched.at)} ago. It can lag behind events like push-back; the live position takes over once the plane's transponder is picked up`);
    if (st.err.sched && hasKey()) notes.push('Schedule lookup: ' + st.err.sched);
    if (!D.has && !f.sample && mode === 'live') notes.push(st.routeMiss ? 'Route not found in the open database. Add an AeroDataBox key in Settings for full schedules.' : 'Looking up the route…');
    const rm = pendingRemove && pendingRemove.id === f.id && pendingRemove.t > now();
    const via = D.mid && D.mid.iata ? ` · via ${D.mid.iata}` : '';
    html = `<div class="dh" style="--pc:${col}"><span class="who"><span class="av">${esc(initials(f.who))}</span>${esc(f.who)}</span>
      <h2>${esc(dispNum(f))}${airlineName(f) ? ' · ' + esc(airlineName(f)) : ''}${esc(via)}</h2><span class="pill ${cls}">${esc(lab)}</span>
      <div class="acts">${f.sample ? '<span class="sub">Sample flight</span>' : `<button class="btn" data-act="refresh" data-id="${esc(f.id)}">Refresh</button><button class="btn" data-act="edit" data-id="${esc(f.id)}">Edit</button><button class="btn ${rm ? 'pri' : 'ghost'}" data-act="remove" data-id="${esc(f.id)}">${rm ? 'Tap again to remove' : 'Remove'}</button>`}</div></div>
      ${notes.length ? `<p class="sub" style="margin:-6px 0 14px">${esc(notes.join(' · '))}</p>` : ''}
      <div class="strip" style="--pc:${col}">${endHTML(D.o, 'o', D, f, st)}
        <div class="mid"><div class="state">${esc(headline(f, D))}</div><div class="sub">${esc(subline(f, D))}</div>
          <div class="btrk"><em style="left:0"></em><em style="left:100%"></em><span style="width:${Math.round((D.prog || 0) * 100)}%"></span>${['air', 'taxi'].includes(D.phase) ? `<svg viewBox="0 0 24 24" style="left:${(D.prog || 0) * 100}%"><path d="${PLANE_D}"/></svg>` : ''}</div>
          <div class="dist"><span>${D.fromO != null ? esc(fKm(D.fromO)) + ' flown' : D.total ? esc(fKm(D.total)) + ' total' : ''}</span><span>${D.left != null ? esc(fKm(D.left)) + ' to go' : ''}</span></div></div>
        ${endHTML(D.d, 'd', D, f, st)}</div>${legs}
      <div class="cols"><div style="display:flex;flex-direction:column;gap:18px">${teleHTML(f, st, D)}${checkHTML(f, st, D)}${acHTML(f, st, D)}</div>
        <div style="display:flex;flex-direction:column;gap:18px">${inbHTML(f, st, D)}${planHTML(f, st, D)}${timelineHTML(f, st, D)}</div></div>`;
  } else {
    html = `<div class="cols" style="margin-top:0"><div class="card"><h3>What Contrail tracks</h3><p class="sub">Live position, altitude and speed from volunteer ADS-B receivers, the route from an open database, and, with a free AeroDataBox key, the official schedule, delays, gates and baggage belts.</p></div>
      <div class="card"><h3>The plane before yours</h3><p class="sub">Most delays start with a late inbound aircraft. Contrail finds the plane that will operate your flight, follows it into your departure airport and tells you whether there's enough time to turn it around.</p></div></div>`;
  }
  if (html !== lastDetail) { box.innerHTML = html; lastDetail = html; }
}
function renderFeed() {
  const el = $('#feed'), tx = $('#feedTxt'), nt = $('#notice');
  let cls = '', t = 'Connecting…', note = '';
  if (mode === 'demo') { cls = 'demo'; t = 'Preview · sample flights'; note = '<b>Preview.</b> These are sample flights. Inside Claude this page can\u2019t reach flight data, so open your live link to track real ones.'; }
  else if (mode === 'live') {
    if (relayChecked && !relay) { cls = 'err'; t = 'Live positions off'; note = '<b>Live positions need the relay.</b> The free flight feeds don\u2019t let websites read them directly. Open Contrail from your Vercel link, or add a relay URL in Settings. Routes and schedules still work.'; }
    else if (!relayChecked) { t = 'Connecting…'; }
    else if (feedErr >= 3) { cls = 'err'; t = 'Relay can\u2019t reach feeds'; note = 'The relay is up but can\u2019t reach the live flight feeds right now. Contrail keeps retrying; positions shown are the last known.'; }
    else if (lastFeed) { cls = 'live'; const a = Math.round((now() - lastFeed.t) / 1000); t = `Live · ${lastFeed.name} · ${a < 60 ? a + 's' : fmtDur(a * 1000)} ago`; }
    else { cls = 'live'; t = flights.length ? 'Live · connecting' : 'Live · ready'; }
    if (keyBad) note = (note ? note + ' ' : '') + 'Your AeroDataBox key was refused. Check it in Settings.';
  }
  el.className = 'feed ' + cls; tx.textContent = t;
  if (note) { nt.innerHTML = note; nt.hidden = false; } else nt.hidden = true;
}
let dirty = false;
function invalidate() { if (dirty) return; dirty = true; requestAnimationFrame(() => { dirty = false; renderAll(); }); }
let follow = false;
function followPos() {
  const f = byId(selId); if (!f) return null;
  const D = derive(f);
  if (D.live && !D.live.ground) return [D.live.lon, D.live.lat];
  return D.estPos || null;
}
function setFollow(on) {
  follow = !!on;
  const b = $('#zfollow'); if (b) { b.setAttribute('aria-pressed', follow ? 'true' : 'false'); b.classList.toggle('on', follow); }
  $('#glabel').textContent = follow ? 'Following ' + ((byId(selId) || {}).who || 'the plane') + ' · drag to stop' : 'Drag to turn · pinch to zoom';
  if (!follow) return;
  const p = followPos();
  if (!p) { toast('Follow starts once the plane is in the air'); return; }
  if (E.on) { const alt = Math.min(E.g.pointOfView().altitude, 0.32); E.g.pointOfView({ lat: p[1] + hudShift(alt).dLat, lng: p[0], altitude: alt }, reduced ? 0 : 1200); }
  else flyTo([-p[0], -p[1]], Math.max(G.k, 18), 900);
}
function mapDraw() { if (E.on) scene3D(); else gDraw(); }
function renderAll() {
  renderFeed(); renderPasses(); renderDetail(); renderHud();
  if (!E.on && follow && !G.dragging) { const p = followPos(); if (p && !G.flying) G.rot = [-p[0], -p[1], 0]; }
  mapDraw();
}

/* ---------- globe ---------- */
const G = { cv: $('#globe'), box: $('#globe'), w: 0, h: 0, dpr: 1, rot: [-40, -18, 0], k: 0.95, anim: 0, hits: [], labels: [], queue: [] };
G.ctx = G.cv.getContext('2d');
G.proj = d3.geoOrthographic().clipAngle(90).precision(0.35);
const GRAT = d3.geoGraticule10();
const PLANE = new Path2D(PLANE_D);
const GP_L = { ocean: '#cfe1e7', land: '#fbfaf3', border: '#cdc6ad', grat: 'rgba(16,24,32,.07)', rim: 'rgba(16,24,32,.28)', night: 'rgba(20,44,84,.06)', label: '#101820', halo: 'rgba(251,250,243,.94)', inb: '#1d5fa6', ap: '#101820' };
const GP_D = { ocean: '#0d1a24', land: '#2d3c47', border: '#46565f', grat: 'rgba(233,238,242,.07)', rim: 'rgba(233,238,242,.22)', night: 'rgba(0,0,0,.14)', label: '#e9eef2', halo: 'rgba(10,16,22,.92)', inb: '#69a7f2', ap: '#e9eef2' };
function gBase() { return Math.min(G.w, G.h) / 2 * 0.9; }
function gSize() {
  const r = G.box.getBoundingClientRect();
  G.w = r.width; G.h = r.height; G.dpr = Math.min(2, window.devicePixelRatio || 1);
  G.cv.width = Math.round(G.w * G.dpr); G.cv.height = Math.round(G.h * G.dpr);
  gDraw();
}
function subsolar(ms) {
  const d = ms / 864e5 + 2440587.5 - 2451545.0, rad = Math.PI / 180;
  const g = (357.529 + 0.98560028 * d) * rad, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad, e = (23.439 - 0.00000036 * d) * rad;
  const dec = Math.asin(Math.sin(e) * Math.sin(L)), ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / rad;
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24 + 24) % 24;
  return [((ra - gmst * 15) % 360 + 540) % 360 - 180, dec / rad];
}
const visible = ll => d3.geoDistance(ll, [-G.rot[0], -G.rot[1]]) < Math.PI / 2 - 0.015;
function gDraw() {
  if (!G.w || !G.ctx) return;
  const c = G.ctx, P = G.proj, pal = isDark() ? GP_D : GP_L;
  P.translate([G.w / 2, G.h / 2]).scale(gBase() * G.k).rotate(G.rot);
  const path = d3.geoPath(P, c);
  c.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
  c.clearRect(0, 0, G.w, G.h);
  c.beginPath(); path({ type: 'Sphere' }); c.fillStyle = pal.ocean; c.fill();
  c.beginPath(); path(GRAT); c.strokeStyle = pal.grat; c.lineWidth = 0.7; c.stroke();
  c.beginPath(); path(WORLD.land); c.fillStyle = pal.land; c.fill();
  c.beginPath(); path(WORLD.borders); c.strokeStyle = pal.border; c.lineWidth = 0.6; c.stroke();
  const sun = subsolar(now()), anti = [((sun[0] + 360) % 360) - 180, -sun[1]];
  for (const rr of [90, 84]) { c.beginPath(); path(d3.geoCircle().center(anti).radius(rr)()); c.fillStyle = pal.night; c.fill(); }
  c.beginPath(); path({ type: 'Sphere' }); c.strokeStyle = pal.rim; c.lineWidth = 1.2; c.stroke();
  G.hits = []; G.labels = []; G.queue = [];
  const items = allFlights().map(f => ({ f, st: S[f.id], D: derive(f) })).filter(x => x.D.has);
  items.sort((a, b) => (a.f.id === selId) - (b.f.id === selId));
  for (const it of items) drawFlight(c, path, P, it, pal);
  flushLabels(c, P, pal);
}
function label(c, P, ll, text, pal, dx, dy, font, color) {
  G.queue.push({ ll, text, dx, dy, font, color, a: c.globalAlpha, prio: c.globalAlpha >= 1 ? 0 : 1, n: G.queue.length });
}
function flushLabels(c, P, pal) {
  G.queue.sort((x, y) => x.prio - y.prio || x.n - y.n);
  for (const q of G.queue) { c.globalAlpha = q.a; drawLabel(c, P, q.ll, q.text, pal, q.dx, q.dy, q.font, q.color); }
  c.globalAlpha = 1; G.queue = [];
}
function drawLabel(c, P, ll, text, pal, dx, dy, font, color) {
  if (!visible(ll)) return;
  const p = P(ll); if (!p) return;
  c.font = font; const w = c.measureText(text).width, x = p[0] + dx, y = p[1] + dy;
  const box = [x - 2, y - 12, x + w + 2, y + 4];
  if (box[0] < 0 || box[2] > G.w || box[1] < 0 || box[3] > G.h) return;
  if (G.labels.some(b => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) return;
  G.labels.push(box);
  c.lineJoin = 'round'; c.lineWidth = 4; c.strokeStyle = pal.halo; c.strokeText(text, x, y);
  c.fillStyle = color || pal.label; c.fillText(text, x, y);
}
function dot(c, P, ll, r, fill, stroke) {
  if (!visible(ll)) return null;
  const p = P(ll); if (!p) return null;
  c.beginPath(); c.arc(p[0], p[1], r, 0, Math.PI * 2); c.fillStyle = fill; c.fill();
  if (stroke) { c.lineWidth = 2; c.strokeStyle = stroke; c.stroke(); }
  return p;
}
function plane(c, P, ll, trk, size, fill, pal, hollow) {
  if (!visible(ll)) return null;
  const p = P(ll); if (!p) return null;
  const ahead = destPt(ll[1], ll[0], trk == null ? 0 : trk, 40), q = P(ahead);
  const ang = q ? Math.atan2(q[1] - p[1], q[0] - p[0]) + Math.PI / 2 : 0;
  c.save(); c.translate(p[0], p[1]); c.rotate(ang); c.scale(size / 24, size / 24); c.translate(-12, -12);
  c.lineJoin = 'round'; c.lineWidth = 3.2 * 24 / size; c.strokeStyle = pal.halo; c.stroke(PLANE);
  if (hollow) { c.lineWidth = 1.6 * 24 / size; c.strokeStyle = fill; c.stroke(PLANE); } else { c.fillStyle = fill; c.fill(PLANE); }
  c.restore();
  G.labels.push([p[0] - size / 2 - 2, p[1] - size / 2 - 2, p[0] + size / 2 + 2, p[1] + size / 2 + 2]);
  return p;
}
function drawFlight(c, path, P, it, pal) {
  const { f, st, D } = it, sel = f.id === selId, col = pcol(f.color);
  const o = [D.o.lon, D.o.lat], d = [D.d.lon, D.d.lat];
  c.globalAlpha = sel ? 1 : 0.6;
  if (sel) {
    const T = turn(f, st, D);
    if (T && T.inbD && T.inbD.has && !['landed', 'past'].includes(T.inbD.phase)) {
      const I = T.inbD, io = [I.o.lon, I.o.lat], ip = I.live && !I.live.ground ? [I.live.lon, I.live.lat] : null;
      c.setLineDash([2, 5]); c.lineCap = 'round'; c.beginPath(); path({ type: 'LineString', coordinates: [io, o] }); c.strokeStyle = pal.inb; c.lineWidth = 2; c.stroke(); c.setLineDash([]);
      if (ip) { c.beginPath(); path({ type: 'LineString', coordinates: [io, ip] }); c.lineWidth = 2.4; c.stroke(); }
      dot(c, P, io, 3.5, pal.halo, pal.inb);
      label(c, P, io, I.o.iata, pal, 8, -6, '700 12px B612, sans-serif', pal.inb);
      const pos = ip || (I.phase === 'air' ? d3.geoInterpolate(io, o)(I.prog || 0) : null);
      if (pos) { const pp = plane(c, P, pos, I.live ? I.live.trk : bearing(pos[1], pos[0], o[1], o[0]), 20, pal.inb, pal, !ip); if (pp) label(c, P, pos, 'Inbound ' + (T.inb.num || ''), pal, 13, 18, '600 12px Barlow, sans-serif', pal.inb); }
    }
  }
  const lv = D.live && !D.live.ground ? D.live : null;
  const pos = lv ? [lv.lon, lv.lat] : D.estPos || null;
  c.lineCap = 'round'; c.strokeStyle = col;
  if (pos) {
    const tr = (st.trail || []).filter(p => Array.isArray(p) && p.length === 2);
    const flown = [o].concat(tr.length > 1 && !D.estPos ? tr : [], [pos]);
    c.beginPath(); path({ type: 'LineString', coordinates: flown }); c.lineWidth = sel ? 3.2 : 2; c.stroke();
    c.setLineDash([6, 6]); c.beginPath(); path({ type: 'LineString', coordinates: [pos, d] }); c.lineWidth = sel ? 2 : 1.4; c.stroke(); c.setLineDash([]);
  } else {
    const fin = ['landed', 'past'].includes(D.phase);
    if (!fin) c.setLineDash([6, 6]);
    c.beginPath(); path({ type: 'LineString', coordinates: [o, d] }); c.lineWidth = sel ? 2.4 : 1.4; c.stroke(); c.setLineDash([]);
  }
  dot(c, P, o, sel ? 4.5 : 3.5, pal.halo, col);
  dot(c, P, d, sel ? 4.5 : 3.5, col, pal.halo);
  const fnt = sel ? '700 13px B612, sans-serif' : '700 11px B612, sans-serif';
  label(c, P, o, D.o.iata, pal, 8, -7, fnt);
  label(c, P, d, D.d.iata, pal, 8, -7, fnt);
  if (pos) {
    const trk = lv ? lv.trk : bearing(pos[1], pos[0], d[1], d[0]);
    const p = plane(c, P, pos, trk, sel ? 28 : 22, col, pal, !lv || lv.drAge > 2 * MIN);
    if (p) { G.hits.push({ id: f.id, x: p[0], y: p[1] }); label(c, P, pos, f.who, pal, 15, 20, `600 ${sel ? 14 : 12}px Barlow, sans-serif`, col); }
  } else {
    const at = ['landed', 'past'].includes(D.phase) ? d : o, p = P(at);
    if (p && visible(at)) G.hits.push({ id: f.id, x: p[0], y: p[1] });
    if (sel) label(c, P, at, f.who, pal, 9, 14, '600 13px Barlow, sans-serif', col);
  }
  c.globalAlpha = 1;
}
function flyTo(rot, k, ms = 1100) {
  cancelAnimationFrame(G.anim); G.flying = false;
  const r0 = G.rot.slice(), k0 = G.k;
  let dl = rot[0] - r0[0]; dl = ((dl + 540) % 360) - 180;
  const r1 = [r0[0] + dl, rot[1]];
  if (reduced) { G.rot = [r1[0], r1[1], 0]; G.k = k; gDraw(); return; }
  const t0 = performance.now();
  G.flying = true;
  const step = t => {
    const p = Math.min(1, (t - t0) / ms), e = d3.easeCubicInOut(p);
    if (p >= 1) G.flying = false;
    G.rot = [r0[0] + (r1[0] - r0[0]) * e, r0[1] + (r1[1] - r0[1]) * e, 0];
    G.k = k0 * Math.pow(k / k0, e);
    gDraw();
    if (p < 1) G.anim = requestAnimationFrame(step);
  };
  G.anim = requestAnimationFrame(step);
}
function fitFlight(f, ms) {
  if (E.on) return fit3D(f, ms);
  if (!f || !G.w) return;
  const st = S[f.id], D = derive(f);
  if (!D.has) { const h = AIRPORTS[String(settings.home).toUpperCase()] || AIRPORTS.DXB; flyTo([-h.lon, -h.lat], 1.6); return; }
  const pts = [[D.o.lon, D.o.lat], [D.d.lon, D.d.lat]];
  const T = turn(f, st, D);
  if (T && T.inbD && T.inbD.has && !['landed', 'past'].includes(T.inbD.phase)) pts.push([T.inbD.o.lon, T.inbD.o.lat]);
  const ctr = d3.geoCentroid({ type: 'MultiPoint', coordinates: pts });
  const ang = Math.max(...pts.map(p => d3.geoDistance(ctr, p)));
  const want = Math.min(G.w, G.h) / 2 * 0.74;
  const k = clamp(want / (gBase() * Math.sin(Math.min(ang + 0.06, Math.PI / 2))), 1, 7);
  flyTo([-ctr[0], -ctr[1]], k, ms);
}
const gRO = new ResizeObserver(() => gSize());
gRO.observe(G.box);
{
  const pts = new Map();
  let drag = null;
  const pinch = () => { const v = [...pts.values()]; return Math.hypot(v[0][0] - v[1][0], v[0][1] - v[1][1]) || 1; };
  const start = () => { drag = { pts: new Map(pts), rot: G.rot.slice(), k: G.k, d: pts.size === 2 ? pinch() : 0, moved: drag ? drag.moved : false }; };
  G.cv.addEventListener('pointerdown', e => {
    G.dragging = true;
    if (follow) setFollow(false);
    try { G.cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    cancelAnimationFrame(G.anim); G.flying = false;
    pts.set(e.pointerId, [e.offsetX, e.offsetY]);
    if (pts.size === 1) drag = null;
    start(); drag.x = e.offsetX; drag.y = e.offsetY;
  });
  G.cv.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId) || !drag) return;
    pts.set(e.pointerId, [e.offsetX, e.offsetY]);
    if (pts.size >= 2 && drag.d) { G.k = clamp(drag.k * pinch() / drag.d, 0.8, 28); drag.moved = true; gDraw(); return; }
    const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
    const s = 57.2958 / (gBase() * G.k);
    G.rot = [drag.rot[0] + dx * s, clamp(drag.rot[1] - dy * s, -88, 88), 0];
    gDraw();
  });
  const end = e => {
    G.dragging = false;
    const wasDrag = drag && drag.moved;
    pts.delete(e.pointerId);
    if (pts.size === 1) { start(); const v = [...pts.values()][0]; drag.x = v[0]; drag.y = v[1]; drag.moved = true; return; }
    if (!pts.size) {
      if (!wasDrag && e.type === 'pointerup') {
        const hit = G.hits.map(h => ({ h, d: Math.hypot(h.x - e.offsetX, h.y - e.offsetY) })).sort((a, b) => a.d - b.d)[0];
        if (hit && hit.d < 28) select(hit.h.id, true);
      }
      drag = null;
    }
  };
  G.cv.addEventListener('pointerup', end);
  G.cv.addEventListener('pointercancel', end);
  G.cv.addEventListener('wheel', e => { e.preventDefault(); cancelAnimationFrame(G.anim); G.flying = false; G.k = clamp(G.k * Math.exp(-e.deltaY * 0.0015), 0.8, 28); gDraw(); }, { passive: false });
  G.cv.addEventListener('dblclick', () => fitFlight(byId(selId)));
}
$('#zin').addEventListener('click', () => { if (E.on) { const v = E.g.pointOfView(); E.g.pointOfView({ altitude: clamp(v.altitude / 1.7, 0.12, 8) }, 450); } else flyTo(G.rot, clamp(G.k * 1.6, 0.8, 28), 350); });
$('#zout').addEventListener('click', () => { if (E.on) { const v = E.g.pointOfView(); E.g.pointOfView({ altitude: clamp(v.altitude * 1.7, 0.12, 8) }, 450); } else flyTo(G.rot, clamp(G.k / 1.6, 0.8, 28), 350); });
$('#zfit').addEventListener('click', () => { setFollow(false); fitFlight(byId(selId)); });
$('#zfollow').addEventListener('click', () => setFollow(!follow));

/* ---------- 3D Earth (WebGL, NASA imagery, live sun) ---------- */
const E = { on: false, g: null, mat: null, el: $('#globe3d'), ov: $('#overlay'), mk: new Map(), ap: new Map(), sig: '', rsig: '', down: null, dragging: false };
const VS = `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
void main() { vUv = uv; vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`;
const FS = `#define PI 3.141592653589793
uniform sampler2D dayT; uniform sampler2D nightT; uniform sampler2D waterT; uniform vec2 sun; uniform vec2 rot;
varying vec2 vUv; varying vec3 vN; varying vec3 vV;
float rad(float a) { return a * PI / 180.0; }
vec3 p2c(vec2 c) { float th = rad(90.0 - c.x); float ph = rad(90.0 - c.y); return vec3(sin(ph) * cos(th), cos(ph), sin(ph) * sin(th)); }
void main() {
  float lo = rad(rot.x), la = -rad(rot.y);
  mat3 rx = mat3(1.0, 0.0, 0.0, 0.0, cos(la), -sin(la), 0.0, sin(la), cos(la));
  mat3 ry = mat3(cos(lo), 0.0, sin(lo), 0.0, 1.0, 0.0, -sin(lo), 0.0, cos(lo));
  vec3 s = normalize(rx * ry * p2c(sun));
  vec3 n = normalize(vN);
  float k = dot(n, s);
  vec3 dayC = texture2D(dayT, vUv).rgb;
  vec3 nightC = texture2D(nightT, vUv).rgb;
  float w = texture2D(waterT, vUv).r;
  float dayMix = smoothstep(-0.07, 0.2, k);
  vec3 d = dayC * (0.6 + 0.55 * clamp(k, 0.0, 1.0));
  float spec = pow(max(dot(reflect(-s, n), normalize(vV)), 0.0), 42.0) * w * 0.32;
  d += vec3(1.0, 0.93, 0.8) * spec;
  vec3 nl = mix(nightC * vec3(1.32, 1.02, 0.68) * 1.45, nightC * vec3(0.32, 0.42, 0.7), w) + vec3(0.003, 0.006, 0.016);
  float twi = 1.0 - smoothstep(0.0, 0.22, abs(k + 0.02));
  vec3 col = mix(nl, d, dayMix) + vec3(1.0, 0.48, 0.2) * twi * 0.07;
  gl_FragColor = vec4(col, 1.0);
}`;
const hexA = (hex, a) => { const n = parseInt(String(hex).slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
function webglOK() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } }
function initGlobe3D() {
  if (!window.Globe || !window.THREE || !webglOK()) return false;
  try {
    const T3 = window.THREE;
    const hi = (navigator.deviceMemory || 8) >= 4 && Math.max(screen.width, screen.height) * (window.devicePixelRatio || 1) >= 1400;
    const tl = new T3.TextureLoader();
    const tex = (u, cb) => { const t = tl.load(u, cb); t.anisotropy = 8; return t; };
    E.mat = new T3.ShaderMaterial({
      uniforms: { dayT: { value: tex(`img/earth-day-${hi ? '4k' : '2k'}.jpg`) }, nightT: { value: tex(`img/earth-night-${hi ? '4k' : '2k'}.jpg`) }, waterT: { value: tex('img/earth-water.png') }, sun: { value: new T3.Vector2() }, rot: { value: new T3.Vector2() } },
      vertexShader: VS, fragmentShader: FS
    });
    const g = new Globe(E.el, { rendererConfig: { antialias: true, alpha: true, powerPreference: 'high-performance' }, animateIn: false });
    g.backgroundColor('rgba(0,0,0,0)').globeMaterial(E.mat).showAtmosphere(true).atmosphereColor('#6f9fff').atmosphereAltitude(0.17)
      .pathPoints('pts').pathPointLat(p => p[1]).pathPointLng(p => p[0]).pathPointAlt(() => 0.006)
      .pathColor('color').pathStroke('w').pathDashLength(p => p.dl || 0).pathDashGap(p => p.dg || 0).pathDashAnimateTime(p => p.dt || 0)
      .pathResolution(0.6).pathTransitionDuration(0)
      .ringLat('lat').ringLng('lng').ringAltitude(0.005).ringColor(r => r.color).ringMaxRadius('max').ringPropagationSpeed('speed').ringRepeatPeriod('period')
      .onZoom(pov => { E.mat.uniforms.rot.value.set(pov.lng, pov.lat); });
    g.renderer().setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    const ctl = g.controls();
    ctl.enableDamping = true; ctl.dampingFactor = 0.07; ctl.rotateSpeed = 0.45; ctl.zoomSpeed = 0.8; ctl.minDistance = 112; ctl.maxDistance = 900;
    g.pointOfView({ lat: 18, lng: 52, altitude: 3.6 }, 0);
    E.mat.uniforms.rot.value.set(52, 18);
    const fit = () => { g.width(E.el.clientWidth || innerWidth); g.height(E.el.clientHeight || innerHeight); };
    fit();
    const ro3 = new ResizeObserver(fit); ro3.observe(E.el);
    const setSun = () => { const sp = subsolar(now()); E.mat.uniforms.sun.value.set(sp[0], sp[1]); };
    setSun(); setInterval(setSun, 60e3);
    E.el.addEventListener('pointerdown', e => { E.down = [e.clientX, e.clientY]; });
    E.el.addEventListener('pointermove', e => { if (E.down && Math.abs(e.clientX - E.down[0]) + Math.abs(e.clientY - E.down[1]) > 6) { E.dragging = true; if (follow) setFollow(false); } });
    const up = () => { E.down = null; setTimeout(() => { E.dragging = false; }, 50); };
    E.el.addEventListener('pointerup', up); E.el.addEventListener('pointercancel', up);
    document.addEventListener('visibilitychange', () => { if (document.hidden) g.pauseAnimation(); else g.resumeAnimation(); });
    E.g = g; E.on = true;
    requestAnimationFrame(frame3D);
    return true;
  } catch (e) { console.warn('3D globe unavailable, using the flat map', e); E.on = false; return false; }
}
function place(el, lat, lon, alt, trk) {
  const g = E.g, p = g.getCoords(lat, lon, alt), c = g.camera().position;
  const vis = p.x * (c.x - p.x) + p.y * (c.y - p.y) + p.z * (c.z - p.z) > 0;
  if (!vis) { if (el.style.visibility !== 'hidden') el.style.visibility = 'hidden'; return; }
  const sc = g.getScreenCoords(lat, lon, alt);
  if (el.style.visibility) el.style.visibility = '';
  el.style.transform = `translate3d(${sc.x.toFixed(1)}px,${sc.y.toFixed(1)}px,0)`;
  if (trk != null && el.firstChild) {
    const a = destPt(lat, lon, trk, 60), q = g.getScreenCoords(a[1], a[0], alt);
    el.firstChild.style.transform = `rotate(${(Math.atan2(q.y - sc.y, q.x - sc.x) * 180 / Math.PI + 90).toFixed(1)}deg)`;
  }
}
function frame3D() {
  requestAnimationFrame(frame3D);
  if (!E.on || document.hidden) return;
  if (follow && !E.dragging) {
    const p = followPos();
    if (p) { const v = E.g.pointOfView(), tl = p[1] + hudShift(v.altitude).dLat; let dl = p[0] - v.lng; dl = ((dl + 540) % 360) - 180; if (Math.abs(dl) + Math.abs(tl - v.lat) > 0.002) E.g.pointOfView({ lat: v.lat + (tl - v.lat) * 0.06, lng: v.lng + dl * 0.06 }, 0); }
  }
  for (const m of E.mk.values()) place(m.el, m.lat, m.lon, 0.012, m.trk);
  for (const a of E.ap.values()) place(a.el, a.lat, a.lon, 0.006);
}
function syncEls(map, want, make, update) {
  for (const [k, v] of map) if (!want.has(k)) { v.el.remove(); map.delete(k); }
  for (const [k, w] of want) {
    let v = map.get(k);
    if (!v) { v = { el: make(w) }; E.ov.appendChild(v.el); map.set(k, v); }
    Object.assign(v, w); update(v);
  }
}
function scene3D() {
  if (!E.on) return;
  const items = allFlights().map(f => ({ f, st: S[f.id], D: derive(f) })).filter(x => x.D.has);
  const paths = [], rings = [], mks = new Map(), aps = new Map();
  let sig = '', rsig = '';
  items.sort((a, b) => (a.f.id === selId) - (b.f.id === selId));
  for (const { f, st, D } of items) {
    const sel = f.id === selId, col = pcol(f.color);
    const o = [D.o.lon, D.o.lat], d = [D.d.lon, D.d.lat];
    const lv = D.live && !D.live.ground ? D.live : null;
    const pos = lv ? [lv.lon, lv.lat] : D.estPos || null;
    const fin = ['landed', 'past'].includes(D.phase);
    if (sel) {
      const T = turn(f, st, D);
      if (T && T.inbD && T.inbD.has && !['landed', 'past'].includes(T.inbD.phase)) {
        const I = T.inbD, io = [I.o.lon, I.o.lat], ip = I.live && !I.live.ground ? [I.live.lon, I.live.lat] : (I.phase === 'air' ? d3.geoInterpolate(io, o)(I.prog || 0) : null);
        paths.push({ pts: [io, o], color: hexA('#7cc8ff', 0.7), w: 1.4, dl: 0.01, dg: 0.012, dt: 12000 });
        aps.set('inb:' + I.o.iata, { lat: I.o.lat, lon: I.o.lon, code: I.o.iata, col: '#7cc8ff', inb: true });
        if (ip) { mks.set('inb:' + f.id, { lat: ip[1], lon: ip[0], trk: I.live ? I.live.trk : bearing(ip[1], ip[0], o[1], o[0]), col: '#7cc8ff', who: 'Inbound ' + dispNum({ iata: T.inb.num || '' }), est: !I.live, sel: false, id: f.id }); sig += 'i' + ip.map(v => v.toFixed(1)).join(','); }
      }
    }
    if (pos) {
      const tr = D.estPos ? [] : (st.trail || []).filter(p => Array.isArray(p) && p.length === 2);
      const flown = [o].concat(tr.length > 1 ? tr : [], [pos]);
      if (sel) paths.push({ pts: flown, color: hexA(col, 0.18), w: 8 });
      paths.push({ pts: flown, color: col, w: sel ? 2.6 : 1.6 });
      const ahead = D.plan && D.planFrom != null ? [pos].concat(D.plan.slice(D.planFrom), [d]) : [pos, d];
      paths.push({ pts: ahead, color: hexA(col, sel ? 0.9 : 0.5), w: sel ? 1.8 : 1.2, dl: 0.012, dg: 0.012, dt: 9000 });
      mks.set(f.id, { lat: pos[1], lon: pos[0], trk: lv ? lv.trk : bearing(pos[1], pos[0], d[1], d[0]), col, who: f.who, est: !lv || lv.drAge > 2 * MIN || !!lv.estimated, sel, id: f.id });
      if (sel) { rings.push({ lat: pos[1], lng: pos[0], color: t => hexA(col, 0.85 * (1 - t)), max: 3.4, speed: 1.4, period: 1900 }); rsig = pos.map(v => v.toFixed(1)).join(','); }
      sig += pos.map(v => v.toFixed(1)).join(',') + ':' + tr.length + ':' + (D.plan ? D.plan.length : 0);
    } else {
      if (sel && fin) paths.push({ pts: [o, d], color: hexA(col, 0.18), w: 7 });
      paths.push(fin ? { pts: [o, d], color: hexA(col, sel ? 0.95 : 0.45), w: sel ? 2.2 : 1.2 } : { pts: [o, d], color: hexA(col, sel ? 0.9 : 0.45), w: sel ? 1.8 : 1.2, dl: 0.012, dg: 0.012, dt: 9000 });
      if (sel) { const at = fin ? D.d : D.o; rings.push({ lat: at.lat, lng: at.lon, color: t => hexA(col, 0.7 * (1 - t)), max: 2.2, speed: 1, period: 2400 }); rsig = at.iata; }
    }
    for (const a of [D.o, D.d]) { const k = 'ap:' + a.iata; if (!aps.has(k) || sel) aps.set(k, { lat: a.lat, lon: a.lon, code: a.iata, col, inb: false }); }
    sig += '|' + f.id + (sel ? '*' : '') + D.phase + f.color;
  }
  if (sig !== E.sig) { E.sig = sig; E.g.pathsData(paths); }
  rsig += selId || '';
  if (rsig !== E.rsig) { E.rsig = rsig; E.g.ringsData(rings); }
  syncEls(E.mk, mks, w => {
    const el = document.createElement('div'); el.className = 'mk';
    el.innerHTML = `<div class="pl">${PLANE_SVG}</div><span class="tag"><i></i><span></span></span>`;
    el.addEventListener('click', () => { const id = el.dataset.id; if (id) { select(id, true); } });
    return el;
  }, v => {
    v.el.style.setProperty('--pc', v.col); v.el.dataset.id = v.id;
    v.el.classList.toggle('est', !!v.est); v.el.classList.toggle('dim', !v.sel && !String(v.who).startsWith('Inbound'));
    const t = v.el.querySelector('.tag span'); if (t.textContent !== v.who) t.textContent = v.who;
    v.el.querySelector('.tag').hidden = !v.sel && !String(v.who).startsWith('Inbound') && E.mk.size > 3;
  });
  syncEls(E.ap, aps, () => { const el = document.createElement('div'); el.className = 'apm'; el.innerHTML = '<i></i><b></b>'; return el; },
    v => { v.el.style.setProperty('--pc', v.col); v.el.classList.toggle('inb', !!v.inb); const b = v.el.querySelector('b'); if (b.textContent !== v.code) b.textContent = v.code; });
}
function hudShift(alt) {
  // On phones the HUD covers the top of the globe: return how far north to aim so targets sit in the clear area
  const hud = $('#hud');
  if (innerWidth >= 900 || hud.hidden) return { dLat: 0, k: 1 };
  const H = E.el.clientHeight || innerHeight, top = E.el.getBoundingClientRect().top;
  const hb = Math.max(0, hud.getBoundingClientRect().bottom - top);
  const cb = 64; // zoom buttons sit along the bottom edge on phones
  return { dLat: ((hb - cb) / 2 + 4) * alt * 53.4 / H, k: H / Math.max(120, H - hb - cb) };
}
function fit3D(f, ms) {
  if (!E.on) return;
  const dur = reduced ? 0 : (ms || 1400);
  if (!f) return;
  const st = S[f.id], D = derive(f);
  if (!D.has) { const h = AIRPORTS[String(settings.home).toUpperCase()] || AIRPORTS.DXB; E.g.pointOfView({ lat: h.lat, lng: h.lon, altitude: 1.6 }, dur); return; }
  const pts = [[D.o.lon, D.o.lat], [D.d.lon, D.d.lat]];
  const T = turn(f, st, D);
  if (T && T.inbD && T.inbD.has && !['landed', 'past'].includes(T.inbD.phase)) pts.push([T.inbD.o.lon, T.inbD.o.lat]);
  const ctr = d3.geoCentroid({ type: 'MultiPoint', coordinates: pts });
  const ang = Math.max(...pts.map(p => d3.geoDistance(ctr, p)));
  const narrow = E.el.clientWidth < E.el.clientHeight * 0.9;
  let alt = clamp(ang * (narrow ? 3.4 : 2.5) + 0.35, 0.5, 3.2);
  const sh0 = hudShift(alt); alt = clamp(alt * sh0.k, 0.5, 3.6);
  const sh = hudShift(alt);
  E.g.pointOfView({ lat: clamp(ctr[1] + sh.dLat, -85, 85), lng: ctr[0], altitude: alt }, dur);
}

/* ---------- where is the plane ---------- */
const SEAS = [['the Persian Gulf', 23.5, 30.5, 47.5, 56.6], ['the Gulf of Oman', 22.2, 26.7, 56.6, 61.8], ['the Red Sea', 12.5, 30, 32, 43.5], ['the Gulf of Aden', 10.5, 15, 43, 52],
  ['the Arabian Sea', 0, 25.5, 51, 77.5], ['the Bay of Bengal', 5, 23, 79.5, 95], ['the Andaman Sea', 5, 17, 92, 99], ['the South China Sea', 0, 23, 99, 121], ['the Mediterranean', 30, 46, -6, 36.5],
  ['the Black Sea', 40.5, 47, 27, 42], ['the Caspian Sea', 36.5, 47.5, 46.5, 55], ['the North Sea', 51, 61, -4, 9], ['the Indian Ocean', -60, 10, 20, 120], ['the Atlantic', -60, 70, -80, -5],
  ['the Pacific', -60, 65, 120, 180], ['the Pacific', -60, 65, -180, -80], ['the Arctic', 66, 90, -180, 180]];
let CB = null;
const whereCache = { k: '', v: '' };
function whereIs(lon, lat) {
  const key = lon.toFixed(1) + ',' + lat.toFixed(1);
  if (whereCache.k === key) return whereCache.v;
  let v = '';
  try {
    const fc = window.COUNTRIES;
    if (fc && fc.features) {
      if (!CB) CB = fc.features.map(f => d3.geoBounds(f));
      for (let i = 0; i < fc.features.length; i++) {
        const b = CB[i], wrap = b[0][0] > b[1][0];
        if (lat < b[0][1] - 0.5 || lat > b[1][1] + 0.5) continue;
        if (!wrap && (lon < b[0][0] - 0.5 || lon > b[1][0] + 0.5)) continue;
        if (d3.geoContains(fc.features[i], [lon, lat])) { v = fc.features[i].properties.n; break; }
      }
    }
  } catch (e) { v = ''; }
  if (!v) { const s = SEAS.find(([, a, b, c, d]) => lat >= a && lat <= b && lon >= c && lon <= d); v = s ? s[0] : 'open water'; }
  whereCache.k = key; whereCache.v = v;
  return v;
}

/* ---------- HUD for the selected flight ---------- */
let lastHud = '';
function renderHud() {
  const box = $('#hud'), f = byId(selId);
  if (!f) { box.hidden = true; lastHud = ''; return; }
  const D = derive(f), st = S[f.id], col = pcol(f.color), T = now();
  const [lab, cls] = phOf(D);
  const lv = D.live && !D.live.ground ? D.live : null, pos = lv ? [lv.lon, lv.lat] : D.estPos;
  let big, where = '', stats = [];
  if (D.phase === 'air') {
    big = D.eta ? (D.eta > T ? `Lands in <em>${esc(fmtDur(D.eta - T))}</em>` : 'Landing <em>now</em>') : 'In the <em>air</em>';
    if (pos) where = `${D.lost || D.est || (lv && (lv.drAge > 2 * MIN || lv.estimated)) ? 'Probably over' : 'Over'} <b>${esc(whereIs(pos[0], pos[1]))}</b>`;
    if (lv) where += ` · ${esc(fAlt(lv.alt))} · ${esc(fSpd(lv.gs))}`;
    stats = [['Lands', D.eta ? fmtT(D.eta) : '—'], ['To go', D.left != null ? fKm(D.left) : '—'], ['Heading', lv && lv.trk != null ? Math.round(lv.trk) + '° ' + compass(lv.trk) : '—']];
  } else {
    big = esc(headline(f, D)).replace(/^(Departs in |Lands in |Landed )(.+?)( ago)?$/, (m, a, b, c) => `${a}<em>${b}</em>${c || ''}`);
    where = esc(subline(f, D));
    const s = st.sched || {};
    if (s.termO || s.gateO) stats.push(['Terminal', s.termO || '—'], ['Gate', s.gateO || '—']);
    if (D.depE) stats.push(['Departs', fmtT(D.depE)]);
  }
  const pct = Math.round((D.prog || 0) * 100);
  const html = `<div class="hr1"><span class="av">${esc(initials(f.who))}</span>${esc(f.who)}<span class="fno">${esc(dispNum(f))}</span><span class="pill ${cls}">${esc(lab)}</span></div>
    <div class="big">${big}</div><div class="where">${where}</div>
    <div class="bar"><span>${esc(D.o ? D.o.iata : '···')}</span><div class="rail"><span style="width:${pct}%"></span>${D.phase === 'air' ? `<svg viewBox="0 0 24 24" style="left:${pct}%"><path d="${PLANE_D}"/></svg>` : ''}</div><span>${esc(D.d ? D.d.iata : '···')}</span></div>
    ${stats.length ? `<div class="stats">${stats.map(([k, v]) => `<div>${esc(k)}<b>${esc(v)}</b></div>`).join('')}</div>` : ''}`;
  box.style.setProperty('--pc', col);
  box.hidden = false;
  if (html !== lastHud) { box.innerHTML = html; lastHud = html; }
}

/* ---------- stars ---------- */
function initStars() {
  const cv = $('#stars'), cx = cv.getContext('2d');
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const draw = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1), w = innerWidth, h = innerHeight;
    cv.width = w * dpr; cv.height = h * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, w, h);
    seed = 7;
    const n = Math.round(w * h / 2600);
    for (let i = 0; i < n; i++) {
      const x = rnd() * w, y = rnd() * h, r = rnd() ** 3 * 1.4 + 0.25, a = 0.25 + rnd() * 0.7, warm = rnd();
      cx.beginPath(); cx.arc(x, y, r, 0, Math.PI * 2);
      cx.fillStyle = warm > 0.85 ? `rgba(255,226,190,${a})` : warm < 0.15 ? `rgba(190,215,255,${a})` : `rgba(255,255,255,${a})`;
      cx.fill();
    }
    const gr = cx.createRadialGradient(w * 0.75, h * 0.2, 0, w * 0.75, h * 0.2, Math.max(w, h) * 0.7);
    gr.addColorStop(0, 'rgba(70,90,160,.10)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    cx.fillStyle = gr; cx.fillRect(0, 0, w, h);
  };
  draw();
  addEventListener('resize', () => { clearTimeout(initStars.t); initStars.t = setTimeout(draw, 150); });
}

/* ---------- phone bottom sheet ---------- */
$('#handle').addEventListener('click', () => {
  const p = $('#panel'), open = !p.classList.contains('open');
  p.classList.toggle('open', open);
  $('#handle').setAttribute('aria-expanded', open ? 'true' : 'false');
  document.documentElement.style.setProperty('--sheet', open ? '86dvh' : '46dvh');
});

/* ---------- selection & actions ---------- */
function select(id, fromGlobe) {
  selId = id; store.set('sel', id); invalidate();
  const f = byId(id);
  if (f) { if (derive(f).has) fitFlight(f); else if (S[f.id]) S[f.id].fit = true; }
  if (fromGlobe) showDetail();
}
function showDetail() {
  const panel = $('#panel'), det = $('#detail');
  setTimeout(() => panel.scrollTo({ top: Math.max(0, det.offsetTop - 8), behavior: reduced ? 'auto' : 'smooth' }), 60);
}
document.addEventListener('click', e => {
  const sel = e.target.closest('[data-sel]');
  if (sel) { select(sel.dataset.sel); showDetail(); return; }
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const f = a.dataset.id ? byId(a.dataset.id) : null;
  switch (a.dataset.act) {
    case 'add': openAdd(); break;
    case 'settings': openSettings(); break;
    case 'samples': showSamples = true; demoList = makeDemo(); simTick(); selId = demoList[0].id; invalidate(); setTimeout(() => fitFlight(byId(selId)), 50); break;
    case 'hide-samples': showSamples = false; demoList.forEach(x => delete S[x.id]); demoList = []; selId = flights[0] ? flights[0].id : null; invalidate(); break;
    case 'edit': if (f && !f.sample) openAdd(f); break;
    case 'refresh': if (f) { refreshFlight(f); toast('Refreshing ' + dispNum(f)); } break;
    case 'leg': if (f) { f.leg = a.dataset.v; saveFlights(); S[f.id].sched = null; refreshFlight(f); } break;
    case 'remove':
      if (!f) break;
      if (pendingRemove && pendingRemove.id === f.id && pendingRemove.t > now()) {
        flights = flights.filter(x => x.id !== f.id); saveFlights(); store.del('st.' + f.id); delete S[f.id];
        pendingRemove = null; selId = allFlights()[0] ? allFlights()[0].id : null; toast('Removed ' + dispNum(f)); invalidate();
        if (selId) fitFlight(byId(selId));
      } else { pendingRemove = { id: f.id, t: now() + 4000 }; invalidate(); setTimeout(invalidate, 4100); }
      break;
  }
});
$('#openAdd').addEventListener('click', () => openAdd());
$('#openSet').addEventListener('click', () => openSettings());
$('#refreshAll').addEventListener('click', () => { if (mode === 'live') { flights.forEach(f => { S[f.id].next = {}; S[f.id].inbKeyAt = 0; }); pump(true); toast('Refreshing all flights'); } else toast('Preview mode: sample flights update on their own'); });
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('click', e => { if (e.target.closest('[data-close]') || e.target === d) d.close(); });
}

/* ---------- add / edit dialog ---------- */
let editing = null;
const swBox = $('#fColor');
swBox.innerHTML = PC_L.map((c, i) => `<label><input type="radio" name="color" value="${i}" aria-label="Colour ${i + 1}"><span style="--c:${c}"></span></label>`).join('');
function openAdd(f) {
  editing = f || null;
  $('#addTitle').textContent = f ? 'Edit flight' : 'Add a flight';
  $('#addSubmit').textContent = f ? 'Save' : 'Track flight';
  $('#fWho').value = f ? f.who : '';
  $('#fNum').value = f ? dispNum(f) : '';
  $('#fDate').value = f ? f.date : todayStr();
  $('#fTime').value = f && f.dep ? fmtT(f.dep) : '';
  $('#fTail').value = f && f.tail ? f.tail : '';
  const used = new Set(flights.map(x => x.color));
  const c = f ? f.color : [0, 1, 2, 3, 4, 5].find(i => !used.has(i)) ?? flights.length % 6;
  swBox.querySelectorAll('input').forEach(i => { i.checked = +i.value === c; });
  const names = [...new Set(flights.map(x => x.who).concat(['Me', 'Mom', 'Dad']))];
  $('#whoList').innerHTML = names.map(n => `<option value="${esc(n)}"></option>`).join('');
  $('#addErr').textContent = '';
  $('#addDlg').showModal();
  setTimeout(() => (f ? $('#fNum') : $('#fWho')).focus(), 30);
}
$('#addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const who = $('#fWho').value.trim() || 'Me';
  const p = parseFlight($('#fNum').value);
  const date = $('#fDate').value;
  const time = $('#fTime').value;
  const tail = $('#fTail').value.trim().toUpperCase().replace(/\s/g, '');
  const err = $('#addErr');
  if (!p) { err.textContent = 'Enter an airline code and number, like EK 500, 6E 1451 or UAE500.'; $('#fNum').focus(); return; }
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) { err.textContent = 'Pick the date the flight departs.'; return; }
  const color = +(swBox.querySelector('input:checked') || { value: 0 }).value;
  let cs = p.cs;
  if (!cs && p.al && mode === 'live') {
    try { const a = await lookupAirline(p.al); if (a) { AIRLINES[p.al] = a; cs = a[0] + p.n; } } catch (x) { /* fall back to IATA */ }
  }
  const dep = time ? new Date(`${date}T${time}`).getTime() : null;
  if (editing) {
    const f = editing, changed = f.iata !== p.iata || f.cs !== (cs || p.iata) || f.date !== date || (f.tail || '') !== tail;
    Object.assign(f, { who, color, iata: p.iata, cs: cs || p.iata, date, dep, tail: tail || null });
    if (changed) { delete f.leg; store.del('st.' + f.id); S[f.id] = newState(); S[f.id].fit = true; }
    saveFlights(); selId = f.id;
  } else {
    const f = { id: 'f' + now().toString(36) + Math.random().toString(36).slice(2, 6), who, color, iata: p.iata, cs: cs || p.iata, date, dep, tail: tail || null, added: now() };
    flights.push(f); saveFlights(); S[f.id] = newState(); S[f.id].fit = true; selId = f.id;
    if (mode === 'demo') toast('Added. This preview can\u2019t fetch live data, so it will track on your live link.');
  }
  store.set('sel', selId);
  $('#addDlg').close();
  invalidate();
  pump(true);
});

/* ---------- settings ---------- */
function openSettings() {
  $('#setDemoNote').hidden = mode !== 'demo';
  $('#sKey').value = settings.key; $('#sProv').value = settings.prov; $('#sBudget').value = settings.budget;
  $('#sRelay').value = settings.relay || '';
  $('#sFr24').value = settings.fr24 || ''; $('#sFa').value = settings.fa || '';
  $('#sProOut').textContent = mode === 'demo' ? '' : [relay && relay.fr24 ? 'Your relay holds a Flightradar24 token.' : '', relay && relay.fa ? 'Your relay holds a FlightAware key.' : '', hasFA() ? `About $${faUsed().toFixed(2)} of FlightAware's free $5 used this month by this device.` : ''].filter(Boolean).join(' ');
  $('#sRelayOut').textContent = mode === 'demo' ? '' : relay ? 'Connected to ' + relay.base.replace(/^https:\/\//, '') + (relay.adb ? ' (it also holds a shared AeroDataBox key)' : '') : relayChecked ? 'No relay found yet.' : '';
  document.querySelectorAll('#setForm input[name=alt]').forEach(i => { i.checked = i.value === settings.alt; });
  document.querySelectorAll('#setForm input[name=spd]').forEach(i => { i.checked = i.value === settings.spd; });
  $('#sHome').value = settings.home; $('#sDrive').value = settings.drive; $('#sEarly').value = settings.early; $('#sExit').value = settings.exit;
  $('#sUnits').textContent = hasKey() ? `About ${unitsUsed()} AeroDataBox units used this month by this device (2 per lookup). Contrail slows down near your budget.` : 'Without a key, Contrail uses free open data only.';
  $('#sTestOut').textContent = '';
  $('#sAlertsOut').textContent = !('Notification' in window) ? 'This browser can\u2019t show alerts.' : Notification.permission === 'granted' && settings.alerts ? 'Alerts are on.' : Notification.permission === 'denied' ? 'Alerts are blocked in your browser settings.' : '';
  $('#sShare').disabled = mode === 'demo';
  $('#sShareOut').textContent = mode === 'demo' ? 'Sharing works on your live link.' : 'The link carries your flight list (not your key), so family can open the same board.';
  $('#setDlg').showModal();
}
$('#setForm').addEventListener('submit', e => {
  e.preventDefault();
  const oldKey = settings.key, oldRelay = settings.relay || '';
  settings.relay = $('#sRelay').value.trim();
  const oldPro = (settings.fr24 || '') + '|' + (settings.fa || '');
  settings.fr24 = $('#sFr24').value.trim(); settings.fa = $('#sFa').value.trim();
  if ((settings.fr24 || '') + '|' + (settings.fa || '') !== oldPro) flights.forEach(f => { if (S[f.id]) S[f.id].next = {}; });
  settings.key = $('#sKey').value.trim(); settings.prov = $('#sProv').value; settings.budget = Math.max(10, +$('#sBudget').value || 400);
  settings.alt = (document.querySelector('#setForm input[name=alt]:checked') || { value: 'ft' }).value;
  settings.spd = (document.querySelector('#setForm input[name=spd]:checked') || { value: 'kt' }).value;
  settings.home = $('#sHome').value.trim().toUpperCase().slice(0, 3) || 'DXB';
  for (const k of ['drive', 'early', 'exit']) { const v = +$('#s' + k[0].toUpperCase() + k.slice(1)).value; if (isFinite(v) && v >= 0) settings[k] = Math.round(v); }
  store.set('settings', settings);
  const reset = () => flights.forEach(f => { S[f.id].next = {}; S[f.id].inbKeyAt = 0; });
  if (settings.key !== oldKey) { keyBad = false; reset(); }
  $('#setDlg').close(); lastDetail = ''; lastPasses = ''; invalidate();
  if (mode === 'live' && settings.relay !== oldRelay) findRelay().then(() => { reset(); pump(true); }); else pump(true);
});
$('#sTest').addEventListener('click', async () => {
  const out = $('#sTestOut'), key = $('#sKey').value.trim();
  if (!key && !(relay && relay.adb)) { out.textContent = 'Paste a key first.'; return; }
  if (mode === 'demo') { out.textContent = 'Test it on your live link.'; return; }
  const keep = [settings.key, settings.prov];
  settings.key = key; settings.prov = $('#sProv').value; out.textContent = 'Testing…';
  try { const j = await adb('/airports/iata/DXB', 1); out.textContent = j && j.icao ? 'Key works.' : 'Connected, but the reply looked unusual.'; }
  catch (x) { out.textContent = x.status === 401 || x.status === 403 ? 'Key refused. Check you subscribed to AeroDataBox with it.' : x.status === 429 ? 'Key works but its quota is used up.' : 'Couldn\u2019t reach AeroDataBox (' + (x.status ? 'HTTP ' + x.status : 'network') + ').'; }
  finally { [settings.key, settings.prov] = keep; }
});
$('#sAlerts').addEventListener('click', async () => {
  const out = $('#sAlertsOut');
  if (!('Notification' in window)) { out.textContent = 'This browser can\u2019t show alerts. On iPhone, add Contrail to your Home Screen first.'; return; }
  try {
    const p = await Notification.requestPermission();
    settings.alerts = p === 'granted'; store.set('settings', settings);
    out.textContent = p === 'granted' ? 'Alerts are on.' : 'Alerts weren\u2019t allowed.';
  } catch (x) { out.textContent = 'Alerts aren\u2019t available here.'; }
});
$('#sShare').addEventListener('click', async () => {
  const out = $('#sShareOut');
  if (!flights.length) { out.textContent = 'Add a flight first.'; return; }
  const data = flights.map(f => [f.who, f.iata || f.cs, f.date, f.dep || 0, f.tail || '', f.color]);
  const b = btoa(unescape(encodeURIComponent(JSON.stringify(data)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const url = location.origin + location.pathname + '?trip=' + b;
  try { await navigator.clipboard.writeText(url); out.textContent = 'Link copied. Send it to the family.'; }
  catch (x) { out.innerHTML = 'Copy this link: <input class="in" readonly value="' + esc(url) + '" onclick="this.select()">'; }
});
$('#sClear').addEventListener('click', () => {
  const b = $('#sClear');
  if (b.dataset.armed) { flights.forEach(f => store.del('st.' + f.id)); flights = []; saveFlights(); Object.keys(S).forEach(k => { if (!k.startsWith('demo')) delete S[k]; }); selId = null; b.textContent = 'Remove all flights'; delete b.dataset.armed; $('#setDlg').close(); invalidate(); }
  else { b.dataset.armed = '1'; b.textContent = 'Tap again to remove all'; setTimeout(() => { delete b.dataset.armed; b.textContent = 'Remove all flights'; }, 4000); }
});

/* ---------- shared link import ---------- */
let incoming = null;
function checkImport() {
  const m = /[?&]trip=([A-Za-z0-9_-]+)/.exec(location.search);
  if (!m) return;
  try {
    const s = m[1].replace(/-/g, '+').replace(/_/g, '/');
    const arr = JSON.parse(decodeURIComponent(escape(atob(s + '==='.slice((s.length + 3) % 4)))));
    incoming = (Array.isArray(arr) ? arr : []).map(r => ({ who: String(r[0] || 'Me').slice(0, 24), num: String(r[1] || ''), date: String(r[2] || ''), dep: +r[3] || null, tail: String(r[4] || '').slice(0, 10) || null, color: (+r[5] || 0) % 6 }))
      .filter(x => parseFlight(x.num) && /^\d{4}-\d\d-\d\d$/.test(x.date));
  } catch (e) { incoming = null; }
  try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
  if (!incoming || !incoming.length) return;
  $('#impTxt').textContent = incoming.map(x => `${x.who}: ${x.num} on ${x.date}`).join(' · ');
  $('#impDlg').showModal();
}
$('#impForm').addEventListener('submit', e => {
  e.preventDefault();
  for (const x of incoming || []) {
    const p = parseFlight(x.num);
    if (flights.some(f => (f.iata || f.cs) === (p.iata || p.cs) && f.date === x.date && f.who === x.who)) continue;
    const f = { id: 'f' + now().toString(36) + Math.random().toString(36).slice(2, 6), who: x.who, color: x.color, iata: p.iata, cs: p.cs || p.iata, date: x.date, dep: x.dep, tail: x.tail, added: now() };
    flights.push(f); S[f.id] = newState();
  }
  saveFlights(); $('#impDlg').close(); selId = flights[0] ? flights[0].id : null; S[selId] && (S[selId].fit = true); invalidate(); pump(true);
});

/* ---------- boot ---------- */
let cspBlocked = false;
document.addEventListener('securitypolicyviolation', e => { if (/connect/.test(String(e.violatedDirective || e.effectiveDirective || ''))) cspBlocked = true; });
async function probe() {
  if (/[?&]demo\b/.test(location.search)) return 'demo';
  let threw = false;
  try { await fetch('https://api.adsbdb.com/v0/online', { mode: 'no-cors', cache: 'no-store' }); } catch (e) { threw = true; }
  await sleep(80);
  if (cspBlocked) return 'demo';
  if (threw && /claude|anthropic/i.test(location.hostname)) return 'demo';
  return 'live';
}
mqDark.addEventListener('change', () => { lastDetail = ''; lastPasses = ''; invalidate(); });
new MutationObserver(() => { lastDetail = ''; lastPasses = ''; invalidate(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { invalidate(); pump(); } });
(async () => {
  initGlobe3D();
  initStars();
  invalidate();
  mode = await probe();
  if (mode === 'demo') {
    showSamples = true; demoList = makeDemo(); simTick();
    if (!byId(selId)) selId = demoList[0].id;
    setInterval(() => { simTick(); invalidate(); }, 3000);
    setInterval(() => { if (!document.hidden) mapDraw(); }, 1000);
  } else {
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { /* optional */ });
    checkImport();
    if (!byId(selId)) selId = flights[0] ? flights[0].id : null;
    findRelay().then(() => pump(true));
    setInterval(pump, 2000);
    setInterval(() => { if (showSamples) simTick(); invalidate(); }, 5000);
    setInterval(() => { if (!document.hidden && allFlights().some(x => derive(x).phase === 'air')) { if (!E.on && follow && !G.dragging && !G.flying) { const p = followPos(); if (p) G.rot = [-p[0], -p[1], 0]; } mapDraw(); } }, 1000);
  }
  if (!E.on) { $('#globe').hidden = false; $('#globe3d').hidden = true; gSize(); }
  invalidate();
  const f = byId(selId);
  if (f && !derive(f).has && S[f.id]) S[f.id].fit = true;
  if (f && derive(f).has) setTimeout(() => fitFlight(f, 2600), E.on ? 700 : 500);
  else if (E.on) { const h = AIRPORTS[String(settings.home).toUpperCase()] || AIRPORTS.DXB; E.g.pointOfView({ lat: h.lat + 6, lng: h.lon, altitude: 2.2 }, reduced ? 0 : 2600); }
  else { const h = AIRPORTS[String(settings.home).toUpperCase()] || AIRPORTS.DXB; G.rot = [-h.lon, -h.lat + 8, 0]; gDraw(); }
  setInterval(() => mapDraw(), 60000);
  if (!E.on && document.fonts && document.fonts.ready) document.fonts.ready.then(() => { gDraw(); }).catch(() => { /* fonts optional */ });
})();
}
