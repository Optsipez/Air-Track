/* Contrail relay.
   The free ADS-B feeds send no CORS header, so a web page can't read them directly.
   This reads them server-side and adds the header. The same file runs on Vercel (as /api/live)
   and as a Cloudflare Worker (paste it into a new Worker).
   Optional environment variables, to share one key with every family device:
   ADB_KEY (AeroDataBox), FR24_KEY (Flightradar24 API token), FA_KEY (FlightAware AeroAPI key). */
const FEEDS = [
  { name: 'adsb.lol', base: 'https://api.adsb.lol/v2', p: { cs: 'callsign', reg: 'reg', hex: 'hex' } },
  { name: 'adsb.fi', base: 'https://opendata.adsb.fi/api/v2', p: { cs: 'callsign', reg: 'registration', hex: 'hex' } }
];
const ADB = {
  rapid: ['https://aerodatabox.p.rapidapi.com', k => ({ 'X-RapidAPI-Key': k, 'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com' })],
  market: ['https://prod.api.market/api/v1/aedbx/aerodatabox', k => ({ 'x-api-market-key': k, accept: 'application/json' })]
};
const VAL = { cs: /^[A-Z0-9]{2,8}$/, reg: /^[A-Z0-9-]{2,10}$/, hex: /^[A-F0-9]{6}$/ };
const ADB_PATH = /^\/(flights\/(number|reg|callsign|icao24)\/[A-Z0-9-]{2,12}\/\d{4}-\d\d-\d\d|airports\/iata\/[A-Z]{3})$/;
const ADB_QS = /^[A-Za-z]+=[A-Za-z0-9]+(&[A-Za-z]+=[A-Za-z0-9]+)*$/;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-allow-headers': 'x-adb-key, x-adb-prov, x-fr24-key, x-fa-key', 'access-control-max-age': '86400' };
const FR24_BY = { callsigns: /^[A-Z0-9]{2,8}$/, flights: /^[A-Z0-9]{2,8}$/, registrations: /^[A-Z0-9-]{2,10}$/ };
const FA_PATH = /^\/flights\/([A-Z0-9]{2,8}|[A-Za-z0-9_-]{6,80}\/position)$/;
const cooldown = {};

const reply = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS, ...extra } });

async function get(url, headers = {}, ms = 9000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { headers: { 'user-agent': 'Contrail family flight tracker (personal use)', ...headers }, signal: ctl.signal }); }
  finally { clearTimeout(t); }
}
function envVar(env, name) {
  if (env && env[name]) return String(env[name]);
  try { return (typeof process !== 'undefined' && process.env && process.env[name]) || ''; } catch (e) { return ''; }
}
const envKey = env => envVar(env, 'ADB_KEY');
async function pass(r) {
  return new Response(r.status === 204 ? null : await r.text(), { status: r.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS } });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'GET') return reply(405, { error: 'GET only' });
    const s = new URL(request.url).searchParams;
    if (s.has('ping')) return reply(200, { relay: 'contrail', v: 2, adb: !!envKey(env), fr24: !!envVar(env, 'FR24_KEY'), fa: !!envVar(env, 'FA_KEY'), feeds: FEEDS.map(f => f.name) });

    // Flightradar24 API: live position by call sign, flight number or registration
    const fr24 = s.get('fr24');
    if (fr24) {
      const q = String(s.get('q') || '').toUpperCase(), key = request.headers.get('x-fr24-key') || envVar(env, 'FR24_KEY');
      if (!FR24_BY[fr24] || !FR24_BY[fr24].test(q) || !key) return reply(400, { error: 'bad request' });
      try { return await pass(await get(`https://fr24api.flightradar24.com/api/live/flight-positions/full?${fr24}=${encodeURIComponent(q)}`, { accept: 'application/json', 'accept-version': 'v1', authorization: 'Bearer ' + key }, 12000)); }
      catch (e) { return reply(504, { error: 'Flightradar24 ' + (e.name === 'AbortError' ? 'timed out' : 'unreachable') }); }
    }

    // FlightAware AeroAPI: flight lookup by ident, or a flight's position (with its filed route)
    const fa = s.get('fa');
    if (fa) {
      const key = request.headers.get('x-fa-key') || envVar(env, 'FA_KEY');
      if (!FA_PATH.test(fa) || !key) return reply(400, { error: 'bad request' });
      try { return await pass(await get('https://aeroapi.flightaware.com/aeroapi' + fa + (/position$/.test(fa) ? '' : '?max_pages=1'), { accept: 'application/json', 'x-apikey': key }, 15000)); }
      catch (e) { return reply(504, { error: 'FlightAware ' + (e.name === 'AbortError' ? 'timed out' : 'unreachable') }); }
    }

    const adb = s.get('adb');
    if (adb) {
      const [path, qs = ''] = adb.split('?');
      const prov = ADB[request.headers.get('x-adb-prov') || 'rapid'];
      const key = request.headers.get('x-adb-key') || envKey(env);
      if (!prov || !key || !ADB_PATH.test(path) || (qs && !ADB_QS.test(qs))) return reply(400, { error: 'bad request' });
      try {
        return await pass(await get(prov[0] + path + (qs ? '?' + qs : ''), prov[1](key), 15000));
      } catch (e) { return reply(504, { error: 'AeroDataBox ' + (e.name === 'AbortError' ? 'timed out' : 'unreachable') }); }
    }

    const kind = s.get('kind'), q = String(s.get('q') || '').toUpperCase();
    if (!VAL[kind] || !VAL[kind].test(q)) return reply(400, { error: 'bad request' });
    let lastErr = 'no feed available';
    for (const f of FEEDS) {
      if ((cooldown[f.name] || 0) > Date.now()) continue;
      try {
        const r = await get(`${f.base}/${f.p[kind]}/${encodeURIComponent(q)}`);
        if (r.status === 404) return reply(200, { ac: [], src: f.name }, { 'cache-control': 'public, max-age=5, s-maxage=8' });
        if (!r.ok) {
          lastErr = `${f.name} HTTP ${r.status}`;
          if (r.status === 429 || r.status === 403 || r.status >= 500) cooldown[f.name] = Date.now() + (r.status === 429 ? 5 * 60e3 : 60e3);
          continue;
        }
        const j = await r.json();
        return reply(200, { ac: j.ac || j.aircraft || [], src: f.name, now: j.now || null }, { 'cache-control': 'public, max-age=5, s-maxage=8' });
      } catch (e) {
        lastErr = `${f.name} ${e.name === 'AbortError' ? 'timed out' : 'unreachable'}`;
        cooldown[f.name] = Date.now() + 30e3;
      }
    }
    return reply(502, { error: lastErr });
  }
};
