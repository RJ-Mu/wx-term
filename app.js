(function () {
"use strict";

/* =====================================================================
   WX. Data: Buienradar (rain, next 2 hours, where it has coverage) and
   Open-Meteo (everything else). No build step, no keys.
   All times below are "place-local ms": the wall clock of the place,
   stored as if it were UTC. So always read them with getUTC*().
   ===================================================================== */

const $ = (id) => document.getElementById(id);
const MIN = 60000, Q = 15 * MIN, HOUR = 60 * MIN, DAY = 24 * HOUR;
const WET = 0.1;                         // mm/h: below this we call it dry
const DOW = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const THEMES = [
  { id: "multi", label: "Multi-colour",   bg: "#0a0d14", man: "-multi",    ico: "-multi", sw: ["#ff8a4c", "#ffcf4a", "#8be04e", "#38bdf8", "#e05bff"] },
  { id: "dark",  label: "Terminal green", bg: "#050a05", man: "",          ico: "",       sw: ["#1fae48", "#2fff66", "#9dffba"] },
  { id: "light", label: "Lavender pink",  bg: "#e6dcf7", man: "-lavender", ico: "-lav",   sw: ["#b8005a", "#4a3bb5", "#0b6349"] }
];
/* species + approximate risk bands in grains/m3: [low|moderate, moderate|high, high|very high] */
const POLLEN = [["alder", "Alder", [10, 50, 100]], ["birch", "Birch", [10, 50, 100]], ["grass", "Grass", [30, 70, 150]],
  ["mugwort", "Mugwort", [10, 30, 50]], ["olive", "Olive", [20, 50, 200]], ["ragweed", "Ragweed", [5, 20, 50]]];
const LEVEL = ["None", "Low", "Moderate", "High", "Very high"];

/* ---------- small helpers ---------- */
const p2 = (n) => String(n).padStart(2, "0");
const sum = (a) => a.reduce((x, y) => x + y, 0);
const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const f1 = (n) => n.toFixed(1);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ms = (iso) => Date.parse(iso + ":00Z");
const hh = (t) => p2(new Date(t).getUTCHours());
const hm = (t) => { const d = new Date(t); return p2(d.getUTCHours()) + ":" + p2(d.getUTCMinutes()); };
const deg = (v) => { const r = Math.round(v); return (r === 0 ? 0 : r) + "\u00B0"; };
const mmTxt = (v) => v >= 9.95 ? String(Math.round(v)) : f1(v);
const store = {
  get(k, d) { try { const r = localStorage.getItem(k); return r == null ? d : JSON.parse(r); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  raw(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },   // wx-theme and wx-flowers are plain strings
  setRaw(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

/* ---------- state ---------- */
const S = { page: "home", places: [], active: null, wx: {}, range: 2, uvRange: 24, open: { 0: true }, busy: {}, fail: {}, pushed: false };

function loadPlaces() {
  S.places = store.get("wx-places", null) || [];
  if (!S.places.length) {                // first run of this version: carry over the single saved location
    const old = store.get("wx-loc", null);
    if (old && isFinite(old.lat) && isFinite(old.lon)) S.places = [{ id: "p" + Date.now(), name: old.name || "Saved place", lat: old.lat, lon: old.lon, old: true }];
  }
  S.active = store.get("wx-active", null);
  if (!place()) S.active = S.places.length ? S.places[0].id : null;
  S.wx = store.get("wx-data", null) || {};
  store.del("wx-cache");                 // cache format of the previous version
}
function savePlaces() { store.set("wx-places", S.places); store.set("wx-active", S.active); }
function saveData() {
  const keep = {};
  S.places.forEach((p) => { if (S.wx[p.id]) keep[p.id] = S.wx[p.id]; });
  S.wx = keep;
  store.set("wx-data", keep);
}
function place(id) { return S.places.find((p) => p.id === (id || S.active)); }

/* ---------- message strip ---------- */
let msgTimer = null;
function msg(text, level) {
  const el = $("msg");
  clearTimeout(msgTimer);
  el.hidden = !text;
  el.textContent = text || "";
  el.className = "msg " + (level || "info");
  if (text && level !== "err") msgTimer = setTimeout(() => msg(""), level === "warn" ? 7000 : 4000);
}

/* ---------- fetching ---------- */
function getJSON(url) { return fetch(url).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }); }

function fetchForecast(p) {
  return getJSON("https://api.open-meteo.com/v1/forecast?latitude=" + p.lat + "&longitude=" + p.lon +
    "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,is_day" +
    "&hourly=temperature_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m,uv_index,is_day" +
    "&daily=temperature_2m_max,temperature_2m_min,weather_code,sunrise,sunset" +
    "&minutely_15=precipitation&forecast_minutely_15=200&forecast_days=14&timezone=auto");
}
/* Buienradar answers "value|HH:MM" per 5 minutes in Dutch time, and 404 outside its area. */
function fetchRadar(p) {
  if (p.lat < 49 || p.lat > 55 || p.lon < -1 || p.lon > 11) return Promise.resolve(null);
  return fetch("https://gpsgadget.buienradar.nl/data/raintext?lat=" + p.lat.toFixed(2) + "&lon=" + p.lon.toFixed(2), { cache: "no-store" })
    .then((r) => { if (r.status === 404) return ""; if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
    .then((t) => parseRadar(t, Date.now()));
}
function parseRadar(text, at) {
  const rows = text.trim().split(/\s+/).map((l) => /^(\d+)\|(\d\d):(\d\d)$/.exec(l)).filter(Boolean);
  if (rows.length < 6) return null;
  const nl = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at).split(":");
  let delta = (+rows[0][2] * 60 + +rows[0][3]) - (+nl[0] * 60 + +nl[1]);
  delta = ((delta + 720) % 1440 + 1440) % 1440 - 720;                       // nearest match around midnight
  return { t0: Math.floor(at / MIN) * MIN + delta * MIN,                     // real epoch ms of the first value
    v: rows.map((r) => +r[1] === 0 ? 0 : +Math.pow(10, (+r[1] - 109) / 32).toFixed(3)) };
}
function fetchPollen(p) {
  return getJSON("https://air-quality-api.open-meteo.com/v1/air-quality?latitude=" + p.lat + "&longitude=" + p.lon +
    "&hourly=" + POLLEN.map((x) => x[0] + "_pollen").join(",") + "&timezone=auto");
}

/* Refresh a place when its data is old. Radar ages in minutes, the rest in a quarter of an hour. */
function refresh(id, force) {
  const p = place(id);
  if (!p || S.busy[p.id]) return;
  const w = S.wx[p.id] || {}, now = Date.now();
  const needF = force || !w.f || now - w.at > 15 * MIN, needR = force || !w.rAt || now - w.rAt > 4 * MIN;
  if (!needF && !needR) return;
  if (!force && now - (S.fail[p.id] || 0) < 3 * MIN) return;      // offline: don't retry or complain every minute
  const lat0 = p.lat, lon0 = p.lon;
  S.busy[p.id] = true;
  const put = (o) => { if (place(p.id) === p && p.lat === lat0 && p.lon === lon0) S.wx[p.id] = Object.assign({}, S.wx[p.id], o); };
  const jobs = [];
  if (needF) {
    jobs.push(fetchForecast(p).then((f) => put({ f, at: Date.now() }))
      .catch((e) => {
        S.fail[p.id] = Date.now();
        if (p.id !== S.active) return;
        const c = S.wx[p.id];
        if (c && c.f) msg("No connection. Showing data from " + stamp(c.at), "warn");
        else msg("Could not load the forecast (" + e.message + "). Check your connection", "err");
      }));
    jobs.push(fetchPollen(p).then((a) => put({ a })).catch(() => {}));
  }
  if (needR) jobs.push(fetchRadar(p).then((r) => put({ r, rAt: Date.now() })).catch(() => {}));   // falls back to Open-Meteo
  Promise.all(jobs).then(() => {
    delete S.busy[p.id];
    const c = S.wx[p.id];
    if (needF && c && c.at > now && !$("msg").hidden && /warn|err/.test($("msg").className) && p.id === S.active) msg("");
    saveData();
    if (S.page === "places") renderCards(); else if (p.id === S.active) render(true);
  });
}
function stamp(t) { const d = new Date(t); return p2(d.getDate()) + "/" + p2(d.getMonth() + 1) + " " + p2(d.getHours()) + ":" + p2(d.getMinutes()); }

/* ---------- turn raw data into one model per place ---------- */
function kind(code, mm, heavy) {
  if (code >= 95) return "thunder";
  const snow = (code >= 71 && code <= 77) || code === 85 || code === 86;
  if (mm >= .05) return snow ? "snow" : mm >= heavy ? "rain" : "lt";
  if (code === 45 || code === 48) return "fog";
  return code <= 1 ? "sun" : code === 2 ? "part" : "cloud";
}
function model(id) {
  const w = S.wx[id];
  if (!w || !w.f || !w.f.hourly || !w.f.minutely_15) return null;
  const f = w.f, off = f.utc_offset_seconds * 1000, now = Date.now() + off, H = f.hourly;

  /* Open-Meteo rain at time T is the sum BEFORE T, so shift it: key = start of the slot. */
  const q = new Map(), hourMm = new Map();
  f.minutely_15.time.forEach((t, i) => q.set(ms(t) - Q, f.minutely_15.precipitation[i] || 0));
  H.time.forEach((t, i) => hourMm.set(ms(t) - HOUR, H.precipitation[i] || 0));
  const floorH = (t) => Math.floor(t / HOUR) * HOUR;
  const omRate = (t) => { const s = Math.floor(t / Q) * Q; return q.has(s) ? q.get(s) * 4 : hourMm.get(floorH(t)) || 0; };

  /* radar: 24 five-minute slots from now, missing ones filled from Open-Meteo */
  const s0 = Math.floor(now / (5 * MIN)) * 5 * MIN, r = w.r, r0 = r ? r.t0 + off : 0;
  let hits = 0;
  const radarAt = (t) => { if (!r) return null; const i = Math.round((t - r0) / (5 * MIN)); return i < -2 || i >= r.v.length ? null : r.v[Math.max(0, i)]; };
  const two = seq(24, (i) => { const v = radarAt(s0 + i * 5 * MIN); if (v != null) hits++; return v == null ? omRate(s0 + i * 5 * MIN) : v; }).map((v) => v < .05 ? 0 : v);
  const radar = hits >= 12;

  /* let the radar overrule the model for the quarters it covers */
  if (radar) [...q.keys()].forEach((t) => { const v = [0, 1, 2].map((k) => radarAt(t + k * 5 * MIN)); if (t >= s0 - Q && v.every((x) => x != null)) q.set(t, sum(v) / 12); });
  const slots = [...q.entries()].sort((a, b) => a[0] - b[0]);

  const hours = H.time.map((iso, i) => {
    const t = ms(iso), j = Math.min(i + 1, H.time.length - 1);
    const mm = sum([0, 1, 2, 3].map((k) => q.has(t + k * Q) ? q.get(t + k * Q) : (hourMm.get(t) || 0) / 4));
    return { t, temp: H.temperature_2m[i], mm, prob: H.precipitation_probability[j], wind: H.wind_speed_10m[i], uv: H.uv_index[i] || 0,
      code: H.weather_code[j], kind: kind(H.weather_code[j], mm, 1), night: !H.is_day[i] };
  }).filter((h) => h.temp != null);

  const D = f.daily, today = Math.floor(now / DAY) * DAY, cur = f.current;
  const days = D.time.map((d, i) => {
    const t = ms(d + "T00:00"), hs = hours.filter((h) => h.t >= t && h.t < t + DAY), mm = sum(hs.map((h) => h.mm));
    const light = hs.filter((h) => !h.night), sky = sum(light.map((h) => h.code <= 1 ? 0 : h.code === 2 ? 1 : 2)) / (light.length || 1);
    const k = D.weather_code[i] >= 95 ? "thunder" : mm >= .5 ? kind(D.weather_code[i], mm, 3) : sky < .7 ? "sun" : sky < 1.6 ? "part" : "cloud";
    return { t, hs, mm, kind: k, hi: D.temperature_2m_max[i], lo: D.temperature_2m_min[i], rise: D.sunrise[i], set: D.sunset[i], uv: Math.max(0, ...hs.map((h) => h.uv)) };
  }).filter((d) => d.t >= today && d.hi != null);
  if (!days.length) return null;                                              // cached data is from before today

  /* "now": measured-ish current values while fresh, else this hour from the forecast */
  const hNow = hours.find((h) => h.t === floorH(now)) || hours[0];
  const c = now - ms(cur.time) < 2 * HOUR ? { temp: cur.temperature_2m, feels: cur.apparent_temperature, wind: cur.wind_speed_10m, code: cur.weather_code, night: !cur.is_day }
    : { temp: hNow.temp, feels: null, wind: hNow.wind, code: hNow.code, night: hNow.night };
  const wetNow = Math.max(two[0], two[1]);
  c.kind = kind(c.code, radar ? (wetNow >= WET ? wetNow : 0) : (c.code >= 51 ? Math.max(.1, wetNow) : wetNow >= WET ? wetNow : 0), 1);
  return { now, s0, two, radar, slots, hours, days, c, hi: Math.max(days[0].hi, c.temp), lo: Math.min(days[0].lo, c.temp), spell: spell(two, s0), pollen: pollen(w.a, now), at: w.at, today };
}
/* first rainy spell in the 2-hour window; gaps up to 10 minutes don't end it */
function spell(v, s0) {
  const a = v.findIndex((x) => x >= WET);
  if (a < 0) return null;
  let e = a;
  for (let i = a; i < v.length; i++) { if (v[i] >= WET) e = i; else if (i - e > 2) break; }
  return { from: a ? hm(s0 + a * 5 * MIN) : null, to: hm(s0 + (e + 1) * 5 * MIN), open: e >= v.length - 1 };
}
const spellTxt = (s) => !s ? "Dry" : (s.from || "Now") + " \u2192 " + s.to + (s.open ? "+" : "");
function pollen(a, now) {
  if (!a || !a.hourly) return null;
  const i = a.hourly.time.findIndex((t) => ms(t) === Math.floor(now / HOUR) * HOUR);
  const rows = POLLEN.map(([k, name, b]) => {
    const v = i < 0 || !a.hourly[k + "_pollen"] ? null : a.hourly[k + "_pollen"][i];
    return { name, v, frac: clamp((v || 0) / b[2], 0, 1), lv: v == null || v < .5 ? 0 : v < b[0] ? 1 : v < b[1] ? 2 : v < b[2] ? 3 : 4 };
  });
  return rows.every((r) => r.v == null) ? null : rows;
}

/* ---------- curves ---------- */
/* Open-Meteo's 15-minute rain is often an hourly value in four equal steps. Those steps are
   smoothed out; genuinely detailed data is left alone. Totals always use the raw values. */
function smooth(v) {
  const n = v.length, at = (i) => v[clamp(i, 0, n - 1)], step = v.map(() => false);
  for (let i = 0; i + 3 < n; i++) if (v[i] > 0 && v[i] === v[i + 1] && v[i] === v[i + 2] && v[i] === v[i + 3]) for (let k = -3; k < 7; k++) if (i + k >= 0 && i + k < n) step[i + k] = true;
  return v.map((_, i) => {
    const r = step[i] ? sum([1, 2, 3, 4, 3, 2, 1].map((k, j) => k * at(i + j - 3))) / 16 : v[i];
    return r < .02 ? 0 : r;
  });
}
/* monotone cubic: passes through every point, never overshoots, never dips below zero */
function curve(P) {
  const n = P.length;
  if (n < 2) return "M0 0";
  const s = seq(n - 1, (i) => (P[i + 1][1] - P[i][1]) / (P[i + 1][0] - P[i][0]));
  const m = seq(n, (i) => i === 0 ? s[0] : i === n - 1 ? s[n - 2] : s[i - 1] * s[i] <= 0 ? 0 : 2 * s[i - 1] * s[i] / (s[i - 1] + s[i]));
  return "M" + f1(P[0][0]) + " " + f1(P[0][1]) + seq(n - 1, (i) => {
    const h = (P[i + 1][0] - P[i][0]) / 3;
    return "C" + [P[i][0] + h, P[i][1] + m[i] * h, P[i + 1][0] - h, P[i + 1][1] - m[i + 1] * h, P[i + 1][0], P[i + 1][1]].map(f1).join(" ");
  }).join("");
}
const bars = (v, x0, w, base, hgt, max, gap) => v.map((r, i) => r >= .05 ?
  "M" + f1(x0 + i * w / v.length + gap / 2) + " " + base + "V" + f1(base - Math.max(2, Math.min(1, r / max) * hgt)) + "h" + f1(w / v.length - gap) + "V" + base + "Z" : "").join("");
/* colour = intensity: r1 at 0, r2 at 2.5, r3 at 5 mm/h, on every rain graph */
const rainGrad = (id, y0, perMm) => '<linearGradient id="' + id + '" gradientUnits="userSpaceOnUse" x1="0" y1="' + y0 + '" x2="0" y2="' + f1(y0 - 5 * perMm) +
  '"><stop offset="0" style="stop-color:var(--r1)"/><stop offset=".5" style="stop-color:var(--r2)"/><stop offset="1" style="stop-color:var(--r3)"/></linearGradient>';

/* ---------- icons ---------- */
const CL = (y) => "M10 " + y + "a5.5 5.5 0 0 1-.4-11a7.5 7.5 0 0 1 14.2 1.6a4.8 4.8 0 0 1-.6 9.4z";
const W = {
  sun: ["Clear", "M10 16a6 6 0 1 0 12 0a6 6 0 1 0-12 0M16 3v4M16 25v4M3 16h4M25 16h4M6.8 6.8l2.8 2.8M22.4 22.4l2.8 2.8M25.2 6.8l-2.8 2.8M9.6 22.4l-2.8 2.8"],
  moon: ["Clear night", "M21 19.5a8.5 8.5 0 1 1-8.6-12.3a9 9 0 0 0 8.6 12.3z"],
  part: ["Partly cloudy", "M8 14.5a5 5 0 1 1 8.6-5M12 2v2M3 11h2M5.4 4.4l1.6 1.6M18.6 4.4l-1.6 1.6", CL(26)],
  partn: ["Partly cloudy", "M15.5 9.2a5.6 5.6 0 0 1-7-6.4a6 6 0 0 0-.9 11.4", CL(26)],
  cloud: ["Cloudy", "", CL(24)],
  fog: ["Fog", "", CL(19), "", "M7 23.5h18M10 28h12"],
  lt: ["Light rain", "", CL(20), "M13 24l-1.2 3.4M20 24l-1.2 3.4"],
  rain: ["Rain", "", CL(20), "M10.5 23.5l-2 5.5M16.5 23.5l-2 5.5M22.5 23.5l-2 5.5"],
  snow: ["Snow", "", CL(19), "M11 23v5M8.8 24.3l4.4 2.4M13.2 24.3l-4.4 2.4M21 23v5M18.8 24.3l4.4 2.4M23.2 24.3l-4.4 2.4"],
  thunder: ["Thunderstorm", "M17 18l-4 6h5.5l-3 6", CL(20)]
};
function wi(k, size, night) {
  const x = W[night && k === "sun" ? "moon" : night && k === "part" ? "partn" : k];
  const s = x[1] ? '<path class="s" d="' + x[1] + '"/>' : "", c = x[2] ? '<path class="c" d="' + x[2] + '"/>' : "";
  return '<svg class="i" width="' + size + '" height="' + size + '" viewBox="0 0 32 32" role="img" aria-label="' + x[0] + '">' + (k === "thunder" ? c + s : s + c) +
    (x[3] ? '<path class="r" d="' + x[3] + '"/>' : "") + (x[4] ? '<path class="f" d="' + x[4] + '"/>' : "") + "</svg>";
}
const G = {
  drop: "M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z", dry: "M3 12a9 9 0 0 1 18 0zM12 12v6a2 2 0 0 1-4 0M4 3l17 18",
  wind: "M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3", feel: "M9 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M6 21v-4a6 6 0 0 1 12 0v4",
  temp: "M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z", day: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4", clock: "M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 7v5l3 2",
  uv: "M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2",
  pol: "M9 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M15 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0M9 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0M3 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  rise: "M2 19h20M6 19a6 6 0 0 1 12 0M12 9V2M9 5l3-3l3 3", set: "M2 19h20M6 19a6 6 0 0 1 12 0M12 2v7M9 6l3 3l3-3",
  shield: "M12 3l7 3v5c0 5-3 8-7 10c-4-2-7-5-7-10V6z", here: "M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0M12 2v5M12 17v5M2 12h5M17 12h5"
};
const ic = (k, m, size, label) => '<svg class="g m-' + m + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" ' +
  (label ? 'role="img" aria-label="' + label + '"' : 'aria-hidden="true"') + '><path d="' + G[k] + '"/></svg>';

const uvCol = (v) => "var(--u" + (v < 3 ? 1 : v < 6 ? 2 : v < 8 ? 3 : 4) + ")";
const segs = (n, f, label) => '<span class="segs"' + (label ? ' role="img" aria-label="' + label + '"' : "") + ">" + seq(n, (i) => { const c = f(i); return "<i" + (c ? ' style="background:' + c + '"' : "") + "></i>"; }).join("") + "</span>";
const uvSegs = (v) => segs(11, (i) => i < Math.round(v) && uvCol(i + .5));
const polSegs = (lv) => segs(4, (i) => i < lv && "var(--u" + lv + ")", LEVEL[lv]);
const hl = (m) => '<span class="hl"><span class="m-hot ink" role="img" aria-label="High ' + deg(m.hi) + '">' + deg(m.hi) + '</span><span class="m-cold ink" role="img" aria-label="Low ' + deg(m.lo) + '">' + deg(m.lo) + "</span></span>";
const nm = (p) => (p.gps ? ic("here", "dim", 14, "Current location") : "") + esc(p.name);

/* ---------- pages ---------- */
function summary(m) {
  const s = m.spell, out = [], end = m.today + DAY, from = m.s0 + 2 * HOUR, rest = m.hours.filter((h) => h.t >= from && h.t < end);
  const word = (t0, t1) => m.hours.some((h) => h.kind === "snow" && h.t > t0 - HOUR && h.t < t1) ? "snow" : "rain", w = word(m.now, from);
  out.push(!s ? "Dry for the next 2 hours." : !s.from ? (s.open ? "More " + w + " for the next 2 hours." : "Now " + w + ", dry from " + s.to + ".") : "Dry now, " + w + " from " + s.from + (s.open ? "." : " to " + s.to + "."));
  if (rest.length) { const n = rest.find((h) => h.mm >= .2); if (n) { const x = word(n.t, n.t + HOUR); out.push((x === "snow" ? "Snow" : "Rain") + (s ? " again" : "") + " around " + hm(n.t) + "."); } else out.push(s ? (s.open ? "" : "Then dry.") : "Dry for the rest of today."); }
  const u = m.days[0].hs.find((h) => h.t > m.now && h.uv >= 6);
  if (u) out.push("High UV from " + hm(u.t) + ".");
  return out.filter(Boolean).join(" ");
}
function homeHTML() {
  const p = place(), chips = '<nav class="chips" aria-label="Saved places">' + S.places.map((x) => '<button data-pick="' + x.id + '"' + (x.id === S.active ? ' class="on" aria-current="true"' : "") + ">" + nm(x) + "</button>").join("") +
    '<button data-go="places">All places</button></nav>';
  if (!p) return '<div class="scroll home"><div class="empty">No place yet. Press Locate, or Search for a city.</div></div>';
  const m = model(p.id);
  if (!m) return '<div class="scroll home">' + chips + '<div class="empty">' + (S.busy[p.id] ? "Loading..." : "No data for this place yet.") + "</div></div>";
  const d0 = m.days[0], rise = ms(d0.rise), set = ms(d0.set), sunOk = isFinite(rise) && isFinite(set) && set > rise;
  const pos = sunOk ? (m.now - rise) / (set - rise) * 100 : -1;

  /* 2-hour rain */
  const max2 = Math.max(4, ...m.two), ticks2 = seq(5, (i) => [i * 25, i ? hm(m.s0 + i * 30 * MIN) : "Now"]);
  /* next 10 hours */
  const h0 = m.hours.findIndex((h) => h.t === Math.floor(m.now / HOUR) * HOUR), run = m.hours.slice(h0, h0 + 11);
  const ts = run.map((h, i) => i ? h.temp : m.c.temp), tLo = Math.min(...ts), span = Math.max(4, Math.max(...ts) - tLo);
  const rains = run.slice(0, 10).map((h) => h.mm), line = curve(ts.map((t, i) => [28 + i * 28, 24 - (t - tLo) / span * 20]));
  const top = m.pollen && m.pollen.slice().sort((a, b) => b.lv - a.lv || b.frac - a.frac)[0];

  return '<div class="scroll home">' + chips +
    '<section class="now" aria-label="Now">' + wi(m.c.kind, 80, m.c.night) + "<h1" + (deg(m.c.temp).length > 3 ? ' class="long"' : "") + ">" + deg(m.c.temp) + "</h1>" + hl(m) +
      '<span class="side">' + (m.c.feels == null ? "" : "<span>" + ic("feel", "hot", 18, "Feels like") + "<span>" + deg(m.c.feels) + "</span></span>") + "<span>" + ic("wind", "wind", 18, "Wind, km/h") + Math.round(m.c.wind) + "</span></span></section>" +
    (sunOk ? '<div class="sunline" role="img" aria-label="Sunrise ' + hm(rise) + ", sunset " + hm(set) + '">' + ic("rise", "sun", 20) + "<span>" + hm(rise) + '</span><span class="track">' +
      (pos >= 0 && pos <= 100 ? '<i style="width:' + f1(pos) + '%"></i><b style="left:' + f1(pos) + '%"></b>' : "") + "</span><span>" + hm(set) + "</span>" + ic("set", "sun", 20) + "</div>" : "") +
    (store.get("wx-text", false) ? '<p class="say">' + summary(m) + "</p>" : "") +

    '<button class="pn card c-rain m-rain" data-go="rain" aria-label="Rain, next 2 hours: ' + spellTxt(m.spell) + '. Open the rain page"><span class="card-h">' + ic(m.spell ? "drop" : "dry", "rain", 22) + '<span class="t">' + spellTxt(m.spell) + '</span><span class="d">2h &gt;</span></span>' +
      '<span class="fit"><svg viewBox="0 0 340 92" preserveAspectRatio="none" aria-hidden="true"><defs>' + rainGrad("g2", 91, 88 / max2) + '</defs><path d="' + bars(m.two, 0, 340, 91, 88, max2, 2) + '" fill="url(#g2)"/><path d="M0 91H340" style="stroke:var(--dim)"/></svg></span>' + axis(ticks2) + "</button>" +

    '<button class="pn card c-day m-day" data-go="forecast" aria-label="Coming hours and days. Open the 14-day forecast"><span class="card-h">' + ic("day", "day", 20) + '<span class="t">Today</span><span class="d">14 days &gt;</span></span>' +
      '<span class="six">' + seq(6, (i) => { const h = run[i * 2]; return h ? '<span><span class="d">' + (i ? hh(h.t) : "Now") + "</span>" + (i ? wi(h.kind, 30, h.night) : wi(m.c.kind, 30, m.c.night)) + '<span class="big">' + deg(i ? h.temp : m.c.temp) + "</span></span>" : ""; }).join("") + "</span>" +
      '<span class="fit"><svg viewBox="0 0 336 60" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="gt" gradientUnits="userSpaceOnUse" x1="0" y1="24" x2="0" y2="4"><stop offset="0" style="stop-color:var(--cold)"/><stop offset="1" style="stop-color:var(--hot)"/></linearGradient></defs>' +
        '<path d="' + bars(rains, 28, 280, 59, 29, Math.max(1.2, ...rains), 6) + '" style="fill:var(--rain)"/>' +
        /* a perfectly flat line has no bounding box to paint a gradient on in some browsers: nudge it */
        '<path d="' + line + 'l.1 .1" vector-effect="non-scaling-stroke" fill="none" stroke="url(#gt)" stroke-width="3" stroke-linecap="round"/><path d="M28 59.5H308" vector-effect="non-scaling-stroke" style="stroke:var(--dim)"/></svg></span>' +
      '<span class="mmrow m-rain ink">' + ic("drop", "rain", 16) + rains.map((v) => "<span>" + (v >= .05 ? mmTxt(v) : "") + "</span>").join("") + '<span class="d">mm</span></span>' +
      '<span class="six next">' + m.days.slice(1, 7).map((d) => '<span><span class="d">' + DOW[new Date(d.t).getUTCDay()] + "</span>" + wi(d.kind, 28) + '<span class="mm"><span class="m-hot ink">' + deg(d.hi) + '</span><span class="m-cold ink">' + deg(d.lo) + "</span></span></span>").join("") + "</span></button>" +

    '<nav class="tiles" aria-label="More"><button class="pn m-uv" data-go="uv"><span class="card-h">' + ic("uv", "uv", 18) + '<span class="t">UV</span><b style="font-size:18px;color:' + uvCol(d0.uv) + '">' + f1(d0.uv) + "</b></span>" + uvSegs(d0.uv) + "</button>" +
      '<button class="pn m-pol" data-go="pollen"><span class="card-h">' + ic("pol", "pol", 18) + '<span class="t">Pollen</span>' + (top && top.lv ? '<span style="color:var(--u' + top.lv + ')">' + top.name + "</span>" : '<span class="d">' + (top ? "None" : "No data") + "</span>") + "</span>" + polSegs(top ? top.lv : 0) + "</button></nav>" +
    '<div class="foot">' + stamp(m.at).slice(6) + " \u00B7 " + (m.radar ? "Buienradar + " : "") + "Open-Meteo</div></div>";
}
const axis = (t) => '<span class="ax">' + t.map(([x, s]) => '<span class="' + (x <= 0 ? "l" : x >= 100 ? "r" : "") + '" style="left:' + clamp(x, 0, 100) + '%">' + s + "</span>").join("") + "</span>";

const head = (t, s) => '<div class="sub"><button data-go="home">&lt; Today</button><div><h2>' + t + "</h2><p>" + s + "</p></div></div>";
const ranges = (list, cur, key) => '<div class="ranges">' + list.map(([v, l]) => "<button data-" + key + '="' + v + '"' + (v === cur ? ' class="on" aria-pressed="true"' : "") + ">" + l + "</button>").join("") + "</div>";
const noData = '<div class="empty">No data yet.</div>';

/* ---- 14 days ---- */
function forecastHTML(m) {
  const gl = Math.min(...m.days.map((d) => d.lo), m.lo), gh = Math.max(...m.days.map((d) => d.hi), m.hi), w = Math.max(1, gh - gl);
  return '<div class="scroll">' + m.days.map((d, i) => {
    const dt = new Date(d.t), lo = i ? d.lo : m.lo, hi = i ? d.hi : m.hi, open = !!S.open[i];
    return '<button class="row day" data-day="' + i + '" aria-expanded="' + open + '"><span class="n">' + (i ? DOW[dt.getUTCDay()] + " " + dt.getUTCDate() : "Today") + "</span>" + wi(d.kind, 28) +
      '<span class="t lo m-cold ink">' + deg(lo) + '</span><span class="bar"><i style="left:' + f1((lo - gl) / w * 100) + "%;width:" + f1(Math.max(4, (hi - lo) / w * 100)) + '%"></i></span><span class="t m-hot ink">' + deg(hi) + '</span><span class="mm m-rain ink"' + (d.mm < .05 ? ' style="opacity:.5"' : "") + ">" + mmTxt(d.mm) + "mm</span></button>" + (open ? hoursHTML(d, m) : "");
  }).join("") + "</div>";
}
function hoursHTML(d, m) {
  return '<div class="hrs"><div class="hr head"><span>' + ic("clock", "dim", 18, "Hour") + "</span><span></span><span>" + ic("temp", "hot", 18, "Temperature") + "</span><span>" + ic("uv", "uv", 18, "UV index") + "</span><span>" + ic("drop", "rain", 18, "Rain in mm") + '</span><span class="m-rain ink b" aria-label="Chance of rain">%</span><span>' + ic("wind", "wind", 18, "Wind in km/h") + "</span></div>" +
    d.hs.map((h) => { const u = Math.round(h.uv), wet = h.mm >= .05;
      return '<div class="hr' + (h.t === Math.floor(m.now / HOUR) * HOUR ? " cur" : "") + '"><span class="d">' + hh(h.t) + "</span>" + wi(h.kind, 24, h.night) + "<b>" + deg(h.temp) + '</b><span style="color:' + (u ? uvCol(u) : "var(--dim)") + '">' + (u || "-") + '</span><span class="rn">' +
        (wet ? '<i style="width:' + Math.round(Math.min(48, 4 + h.mm * 22)) + 'px"></i><span class="m-rain ink">' + mmTxt(h.mm) + "</span>" : "") + '</span><span class="d">' + (h.prob == null ? "-" : h.prob) + '</span><span class="m-wind ink">' + Math.round(h.wind) + "</span></div>"; }).join("") + "</div>";
}

/* ---- rain ---- */
const nice = (v) => [1, 2, 3, 4, 6, 8, 10, 12, 16, 20, 30, 40, 60, 80, 120, 200].find((x) => v <= x) || Math.ceil(v);
function rainHTML(m) {
  const R = S.range, two = R === 2, X0 = 34, XW = 302, Y0 = 270, YH = 240;
  const start = two ? m.s0 : Math.floor(m.now / Q) * Q, end = start + R * HOUR, X = (t) => X0 + (t - start) / (end - start) * XW;
  let shape = "", line = "", peak, peakX, total, max;
  if (two) {
    peak = Math.max(...m.two); max = nice(peak); total = sum(m.two) / 12; peakX = X0 + (m.two.indexOf(peak) + .5) * XW / 24;
    shape = bars(m.two, X0, XW, Y0, YH, max, 2);
  } else {
    const sm = smooth(m.slots.map((s) => s[1] * 4)), pts = m.slots.map((s, i) => [s[0] + Q / 2, sm[i]]), inside = pts.filter((p) => p[0] >= start && p[0] <= end);
    const best = inside.reduce((a, b) => b[1] > a[1] ? b : a, [start, 0]);
    peak = best[1]; peakX = X(best[0]); max = nice(peak);
    total = sum(m.slots.filter((s) => s[0] >= start && s[0] < end).map((s) => s[1]));
    const P = pts.filter((p) => p[0] >= start - Q && p[0] <= end + Q).map((p) => [X(p[0]), Y0 - p[1] / max * YH]);
    if (P.length > 1) { line = curve(P); shape = line + "L" + f1(P[P.length - 1][0]) + " " + Y0 + "L" + f1(P[0][0]) + " " + Y0 + "Z"; }
  }
  const step = two ? 30 * MIN : { 8: 2, 24: 6, 48: 12 }[R] * HOUR, ticks = [], mids = [];
  for (let t = two ? start : Math.ceil(start / step) * step; t <= end; t += step) ticks.push([(X(t) - X0) / XW * 100, hm(t)]);
  for (let t = Math.ceil(start / DAY) * DAY; t < end; t += DAY) if (!two && t > start) mids.push(t);
  const lab = (v) => String(+v.toFixed(2));
  return '<div class="scroll stack">' + ranges([[2, "2h"], [8, "8h"], [24, "24h"], [48, "48h"]], R, "range") +
    '<div class="pn m-rain chart"><svg viewBox="0 0 340 274" role="img" aria-label="Rain in mm per hour, next ' + R + ' hours"><defs>' + rainGrad("gr", Y0, YH / max) + '<clipPath id="cr"><rect x="' + X0 + '" y="0" width="' + XW + '" height="272"/></clipPath></defs>' +
      seq(4, (i) => '<path d="M34 ' + (30 + i * 60) + 'H336" style="stroke:var(--line)" stroke-dasharray="2 4"/><text x="31" y="' + (34 + i * 60) + '" text-anchor="end">' + lab(max * (4 - i) / 4) + "</text>").join("") + '<text x="31" y="274" text-anchor="end">0</text>' +
      mids.map((t) => '<path d="M' + f1(X(t)) + ' 22V270" style="stroke:var(--dim)" stroke-dasharray="5 4"/><text x="' + f1(Math.min(X(t) + 4, 310)) + '" y="16">' + DOW[new Date(t).getUTCDay()] + "</text>").join("") +
      '<g clip-path="url(#cr)"><path d="' + shape + '" fill="url(#gr)" fill-opacity="' + (two ? 1 : .28) + '"/><path d="' + line + '" fill="none" stroke="url(#gr)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/></g><path d="M34 270H336" style="stroke:var(--dim)"/>' +
      (peak >= .05 ? '<text x="' + f1(clamp(peakX, 50, 320)) + '" y="' + f1(Math.max(26, Y0 - peak / max * YH - 9)) + '" text-anchor="middle" style="fill:var(--fg);font-size:15px;font-weight:700">' + f1(peak) + "</text>" : "") + "</svg>" +
      '<div style="margin:4px 1.2% 0 10%">' + axis(ticks) + "</div></div>" +
    '<div class="stats"><div class="pn m-rain stat">' + ic("drop", "rain", 28, "Total") + "<span><b>" + mmTxt(total) + '</b> <span class="d">mm</span></span></div><div class="pn m-rain stat"><span class="m-rain ink" role="img" aria-label="Peak" style="font-size:22px">\u25B2</span><span><b>' + f1(peak) + '</b> <span class="d">mm/h</span></span></div></div>' +
    '<p class="small d">' + (m.radar ? (two ? "Buienradar, per 5 min" : "First 2 hours Buienradar, then Open-Meteo") : "Open-Meteo") + "</p></div>";
}

/* ---- uv ---- */
function uvHTML(m) {
  const R = S.uvRange, d0 = m.days[0], end = m.today + R * HOUR, hs = m.hours.filter((h) => h.t >= m.today && h.t <= end);
  const peak = Math.max(0, ...hs.map((h) => h.uv)), max = peak < 3.5 ? 4 : peak < 7.5 ? 8 : 12, X = (t) => 34 + (t - m.today) / (end - m.today) * 302, Y = (v) => 250 - v / max * 240;
  const line = curve(hs.map((h) => [X(h.t), Y(h.uv)])), cuts = [[3, 1], [6, 2], [8, 3]].filter((c) => c[0] < max);
  const stops = cuts.map(([v, n]) => '<stop offset="' + (v / max - .03).toFixed(3) + '" style="stop-color:var(--u' + n + ')"/><stop offset="' + (v / max + .03).toFixed(3) + '" style="stop-color:var(--u' + (n + 1) + ')"/>').join("");
  const prot = d0.hs.filter((h) => h.uv >= 3), step = { 24: 6, 48: 12, 168: 24 }[R] * HOUR, ticks = [];
  for (let t = m.today; t < end + (R < 168 ? 1 : 0); t += step) ticks.push(R < 168 ? [(t - m.today) / (end - m.today) * 100, t === end ? "24" : hh(t)] : [(t - m.today + 12 * HOUR) / (end - m.today) * 100, DOW[new Date(t).getUTCDay()]]);
  return '<div class="scroll stack"><div class="pn m-uv uvtop"><div>' + ic("uv", "uv", 40) + '<span class="v" style="color:' + uvCol(d0.uv) + '">' + f1(d0.uv) + "</span>" +
      (prot.length ? ic("shield", "uv", 24, "Protection advised") + "<span>" + hm(prot[0].t) + " \u2192 " + hm(prot[prot.length - 1].t + HOUR) + "</span>" : "") + "</div>" + uvSegs(d0.uv) + "</div>" +
    ranges([[24, "24h"], [48, "48h"], [168, "7d"]], R, "uvr") +
    '<div class="pn m-uv chart"><svg viewBox="0 0 340 256" role="img" aria-label="UV index by hour"><defs><linearGradient id="gu" gradientUnits="userSpaceOnUse" x1="0" y1="250" x2="0" y2="10">' + stops + "</linearGradient></defs>" +
      cuts.map(([v, n]) => '<path d="M34 ' + Y(v) + 'H336" style="stroke:var(--u' + (n + 1) + ')" stroke-dasharray="2 4"/><text x="31" y="' + (Y(v) + 4) + '" text-anchor="end" style="fill:var(--u' + (n + 1) + ')">' + v + "</text>").join("") + '<text x="31" y="254" text-anchor="end">0</text>' +
      '<path d="' + line + "L" + f1(X(hs[hs.length - 1].t)) + " 250L34 250Z" + '" fill="url(#gu)" fill-opacity=".14"/><path d="' + line + '" fill="none" stroke="url(#gu)" stroke-width="3" stroke-linejoin="round"/><path d="M34 250H336" style="stroke:var(--dim)"/>' +
      '<path d="M' + f1(X(m.now)) + ' 10V250" style="stroke:var(--fg)" stroke-dasharray="3 4"/></svg><div style="margin:4px 1.2% 0 10%">' + axis(ticks) + "</div></div></div>";
}

/* ---- pollen ---- */
function pollenHTML(m) {
  if (!m.pollen) return '<div class="empty">No pollen data here. It covers Europe only.</div>';
  const at = (i, r) => { const a = -Math.PI / 2 + i * Math.PI / 3; return f1(160 + Math.cos(a) * r) + " " + f1(135 + Math.sin(a) * r); };
  const ring = (r) => "M" + seq(6, (i) => at(i, r)).join("L") + "Z", pos = [[160, 28, "middle"], [250, 84, "start"], [250, 194, "start"], [160, 250, "middle"], [70, 194, "end"], [70, 84, "end"]];
  return '<div class="scroll stack"><div class="pn m-pol chart"><svg viewBox="0 0 320 262" role="img" aria-label="Pollen radar, six species"><path d="' + [24, 48, 72, 96].map(ring).join("") + seq(3, (i) => "M" + at(i, 96) + "L" + at(i + 3, 96)).join("") + '" fill="none" style="stroke:var(--dim)" stroke-opacity=".55"/>' +
    '<path d="M' + m.pollen.map((p, i) => at(i, Math.max(3, p.frac * 96))).join("L") + 'Z" style="fill:var(--pol);stroke:var(--pol)" fill-opacity=".22" stroke-width="2.5" stroke-linejoin="round"/>' +
    pos.map(([x, y, a], i) => '<text x="' + x + '" y="' + y + '" text-anchor="' + a + '" style="fill:var(--fg)">' + POLLEN[i][1] + "</text>").join("") + "</svg></div><div>" +
    m.pollen.map((p) => '<div class="prow"><span>' + p.name + "</span>" + polSegs(p.lv) + '<span class="d">' + (p.v == null ? "-" : Math.round(p.v)) + "</span></div>").join("") + '</div><p class="small d">Grains/m\u00B3, this hour. Levels are approximate, not medical advice</p></div>';
}

/* ---- places ---- */
function placesHTML() {
  return '<div class="scroll"><div id="cards"></div><label class="lab" for="q" style="display:block;padding:8px 0 6px">Add a place</label><form id="find" style="display:flex;gap:6px"><input id="q" type="search" placeholder="City name..." autocomplete="off" enterkeyhint="search"><button type="submit">Go</button></form><div id="results" aria-live="polite"></div></div>';
}
function renderCards() {
  const el = $("cards");
  if (!el) return;
  el.innerHTML = S.places.map((p) => {
    const m = model(p.id);
    return '<div class="place"><button class="pn m-rain' + (p.id === S.active ? " on" : "") + '" data-pick="' + p.id + '"><span class="nm">' + nm(p) + '</span><span class="ln">' + (m ? wi(m.c.kind, 42, m.c.night) + "<b>" + deg(m.c.temp) + "</b>" + hl(m) +
      '<span class="rn"><span>' + ic(m.spell ? "drop" : "dry", "rain", 16) + spellTxt(m.spell) + '</span><svg viewBox="0 0 120 22" aria-hidden="true"><path d="' + bars(m.two, 0, 120, 21, 20, Math.max(4, ...m.two), 1) + '" style="fill:var(--rain)"/><path d="M0 21H120" style="stroke:var(--dim)"/></svg></span>'
      : '<span class="d">' + (S.busy[p.id] ? "Loading..." : "No data yet") + "</span>") + "</span></button>" + (S.places.length > 1 ? '<button class="sq" data-del="' + p.id + '" aria-label="Remove ' + esc(p.name) + '">X</button>' : "") + "</div>";
  }).join("");
}
let found = [], findNo = 0;
function find(text) {
  const t = text.trim(), box = $("results"), no = ++findNo;
  if (t.length < 2) { box.innerHTML = ""; return; }
  getJSON("https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(t) + "&count=6&language=en&format=json").then((j) => {
    if (no !== findNo || !$("results")) return;
    found = j.results || [];
    $("results").innerHTML = found.length ? found.map((r, i) => '<button class="row" data-add="' + i + '"><span class="d" aria-hidden="true">+</span><span>' + esc([r.name, r.admin1, r.country].filter(Boolean).join(", ")) + "</span></button>").join("") : '<div class="empty">No match for "' + esc(t) + '"</div>';
  }).catch(() => { if (no === findNo && $("results")) $("results").innerHTML = '<div class="empty">Search failed. Check your connection.</div>'; });
}
function addPlace(r) {
  const near = (p) => Math.abs(p.lat - r.latitude) < .01 && Math.abs(p.lon - r.longitude) < .01 && !p.gps;
  let p = S.places.find(near);
  if (!p) { p = { id: "p" + Date.now(), name: r.name, lat: r.latitude, lon: r.longitude }; S.places.push(p); }
  pick(p.id);
}
function removePlace(id) {
  S.places = S.places.filter((p) => p.id !== id);
  if (S.active === id) S.active = S.places[0].id;
  savePlaces(); saveData(); renderCards(); refresh(S.active);
}
function pick(id) {
  if (id !== S.active) S.open = { 0: true };
  S.active = id; savePlaces(); msg("");
  refresh(id);
  if (S.page === "home") render(); else go("home");
}

/* ---- locate ---- */
function locate() {
  if (!navigator.geolocation) return msg("This device can't share its location. Use search", "warn");
  msg("Finding your location...");
  navigator.geolocation.getCurrentPosition((g) => {
    const lat = +g.coords.latitude.toFixed(4), lon = +g.coords.longitude.toFixed(4);
    /* reuse the location slot; a place carried over from the old version becomes it when it is nearby */
    let p = S.places.find((x) => x.gps) || S.places.find((x) => x.old && Math.abs(x.lat - lat) < .15 && Math.abs(x.lon - lon) < .25);
    if (!p) { p = { id: "p" + Date.now(), name: "Here" }; S.places.unshift(p); }
    else if (Math.abs(p.lat - lat) > .05 || Math.abs(p.lon - lon) > .08) { delete S.wx[p.id]; p.name = "Here"; }
    delete p.old;
    Object.assign(p, { lat, lon, gps: true });
    delete S.busy[p.id];
    pick(p.id);
    getJSON("https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=" + lat + "&longitude=" + lon + "&localityLanguage=en").then((j) => {
      const n = j.city || j.locality || j.principalSubdivision || j.countryName;
      if (n) { p.name = n; savePlaces(); if (S.page === "places") renderCards(); else render(true); }
    }).catch(() => {});
  }, (e) => {
    const why = { 1: "permission denied", 2: "position unavailable", 3: "timed out" }[e.code] || "error";
    msg("Location: " + why + ". " + (S.places.length ? "Keeping your saved place" : "Use search instead"), "warn");
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
}

/* ---- settings ---- */
const theme = () => { const t = store.raw("wx-theme"); return THEMES.some((x) => x.id === t) ? t : "dark"; };
function setTheme(id) {
  const t = THEMES.find((x) => x.id === id);
  if (id === "dark") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", id);
  store.setRaw("wx-theme", id);
  document.querySelector('meta[name="theme-color"]').setAttribute("content", t.bg);
  $("lnk-manifest").setAttribute("href", "./manifest" + t.man + ".webmanifest");
  $("lnk-apple").setAttribute("href", "./apple-touch-icon" + t.ico + ".png");
  $("lnk-icon").setAttribute("href", "./icon-192" + t.ico + ".png");
}
const flowersOn = () => store.raw("wx-flowers") === "1";
function settingsHTML() {
  const on = (b) => '<span class="h">' + (b ? "[on]" : "[off]") + "</span>", cur = theme();
  return '<div class="scroll set"><div class="lab">Theme</div>' + THEMES.map((t) => '<button class="row" data-theme-id="' + t.id + '" aria-pressed="' + (t.id === cur) + '"><span class="sw" style="background:' + t.bg + '" aria-hidden="true">' + t.sw.map((c) => '<i style="background:' + c + '"></i>').join("") + '</span><span class="grow">' + t.label + "</span>" + (t.id === cur ? '<span class="h">[active]</span>' : "") + "</button>").join("") +
    (cur === "light" ? '<button class="row" data-flip="flowers" aria-pressed="' + flowersOn() + '"><span class="grow">Flowers when you tap</span>' + on(flowersOn()) + "</button>" : "") +
    '<div class="lab">Today page</div><button class="row" data-flip="text" aria-pressed="' + !!store.get("wx-text", false) + '"><span class="grow">Text summary</span>' + on(store.get("wx-text", false)) + "</button>" +
    '<div class="lab">Data</div><p style="padding:4px 8px;font-size:13px">Rain, next 2 hours: <a href="https://www.buienradar.nl" target="_blank" rel="noopener">Buienradar</a><br>Everything else: <a href="https://open-meteo.com" target="_blank" rel="noopener">Open-Meteo</a></p>' +
    '<div class="lab">App icon</div><p class="d" style="padding:4px 8px;font-size:13px">The icon matches the theme. To change an installed icon, remove WX from your home screen and add it again. On iPhone that also resets your places and settings.</p></div>';
}

/* ---------- flowers (lavender only) ---------- */
function burst(x, y) {
  if (theme() !== "light" || !flowersOn() || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const petals = ["#ff4fa3", "#ff85c0", "#e0308a", "#ffa9d4", "#ff6fb5", "#d81b7a"];
  seq(11, (i) => {
    const size = 12 + Math.random() * 15, el = document.createElement("div"), a = Math.PI * 2 * i / 11 + (Math.random() - .5) * .7, dist = 40 + Math.random() * 75;
    el.className = "flower";
    el.style.cssText = "width:" + size + "px;height:" + size + "px;left:" + (x - size / 2) + "px;top:" + (y - size / 2) + "px";
    el.innerHTML = '<svg viewBox="0 0 24 24" width="100%" height="100%">' + seq(5, (k) => '<ellipse cx="12" cy="6.6" rx="3.1" ry="5" fill="' + petals[i % 6] + '" transform="rotate(' + k * 72 + ' 12 12)"/>').join("") + '<circle cx="12" cy="12" r="2.4" fill="#fff2b2"/></svg>';
    document.body.appendChild(el);
    const dur = 750 + Math.random() * 550;
    if (el.animate) el.animate([{ transform: "translate(0,0) scale(.35)", opacity: 1 }, { transform: "translate(" + Math.cos(a) * dist + "px," + (Math.sin(a) * dist + 26) + "px) rotate(" + (Math.random() - .5) * 520 + "deg)", opacity: 0 }], { duration: dur, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" });
    setTimeout(() => el.remove(), dur + 50);
  });
}

/* ---------- rendering + navigation ---------- */
const TITLE = { forecast: "14 days", rain: "Rain", uv: "UV", pollen: "Pollen", places: "Places", settings: "Settings" };
function render(keep) {
  const v = $("view"), was = v.querySelector(".scroll"), top = keep && was ? was.scrollTop : 0, chipX = keep && v.querySelector(".chips") ? v.querySelector(".chips").scrollLeft : -1, pg = S.page;
  if (pg === "home") v.innerHTML = homeHTML();
  else if (pg === "places") { v.innerHTML = head("Places", S.places.length + " saved") + placesHTML(); renderCards(); }
  else if (pg === "settings") v.innerHTML = head("Settings", "This device only") + settingsHTML();
  else { const p = place(), m = p && model(p.id); v.innerHTML = head(TITLE[pg], p ? nm(p) : "") + (m ? { forecast: forecastHTML, rain: rainHTML, uv: uvHTML, pollen: pollenHTML }[pg](m) : noData); }
  const now = v.querySelector(".scroll"), ch = v.querySelector(".chips");
  if (now) now.scrollTop = top;
  if (ch) { if (chipX >= 0) ch.scrollLeft = chipX; const on = ch.querySelector(".on"); if (on && (on.offsetLeft - ch.offsetLeft < ch.scrollLeft || on.offsetLeft + on.offsetWidth - ch.offsetLeft > ch.scrollLeft + ch.clientWidth) && chipX < 0) ch.scrollLeft = on.offsetLeft - ch.offsetLeft - 20; }
}
function show(page) {
  S.page = page;
  render();
  $("btn-settings").classList.toggle("on", page === "settings");
  if (page === "places") S.places.forEach((p) => refresh(p.id));
  if (page === "forecast") { const c = document.querySelector(".hr.cur"), sc = document.querySelector(".scroll"); if (c) sc.scrollTop = Math.max(0, c.offsetTop - sc.offsetTop - 120); }
}
/* sub pages get one history entry, so the phone's back button returns to today */
function go(page) {
  if (page === S.page) return;
  if (page === "home") { if (S.pushed) history.back(); else show("home"); return; }
  if (S.pushed) history.replaceState({ wx: page }, ""); else { history.pushState({ wx: page }, ""); S.pushed = true; }
  show(page);
}
window.addEventListener("popstate", (e) => { const p = e.state && e.state.wx; S.pushed = !!p; show(TITLE[p] ? p : "home"); });

document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("button");
  if (!b) return;
  const r = b.getBoundingClientRect();
  burst(e.clientX || r.left + r.width / 2, e.clientY || r.top + r.height / 2);
  const d = b.dataset;
  if (d.go) { if (d.go === "rain") S.range = 2; if (d.go === "forecast") S.open = { 0: true }; go(d.go); }
  else if (d.pick) pick(d.pick);
  else if (d.del) removePlace(d.del);
  else if (d.add) addPlace(found[+d.add]);
  else if (d.range) { S.range = +d.range; render(true); }
  else if (d.uvr) { S.uvRange = +d.uvr; render(true); }
  else if (d.day) { S.open[d.day] = !S.open[d.day]; render(true); }
  else if (d.themeId) { setTheme(d.themeId); render(true); }
  else if (d.flip === "flowers") { store.setRaw("wx-flowers", flowersOn() ? "0" : "1"); render(true); }
  else if (d.flip === "text") { store.set("wx-text", !store.get("wx-text", false)); render(true); }
});
let typing = null;
document.addEventListener("input", (e) => { if (e.target.id === "q") { clearTimeout(typing); typing = setTimeout(() => find(e.target.value), 350); } });
document.addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(typing); find($("q").value); });
$("btn-home").addEventListener("click", () => go("home"));
$("btn-locate").addEventListener("click", locate);
$("btn-search").addEventListener("click", () => { go("places"); $("q").focus(); });
$("btn-settings").addEventListener("click", () => go(S.page === "settings" ? "home" : "settings"));
$("msg").addEventListener("click", () => msg(""));

/* keep the clock moving and the data fresh while WX is on screen */
function tick() {
  if (document.hidden) return;
  refresh(S.active);
  if (S.page !== "places" && S.page !== "settings") render(true);
}
setInterval(tick, MIN);
document.addEventListener("visibilitychange", tick);
window.addEventListener("online", () => { S.fail = {}; tick(); });

/* ---------- start: always on today, at the place viewed last ---------- */
loadPlaces();
history.replaceState(null, "");
if (S.places.length) { savePlaces(); refresh(S.active); render(); }
else { render(); locate(); }
})();
