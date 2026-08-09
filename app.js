(function () {
  "use strict";

  var LS_LOC = "wx-loc";
  var LS_CACHE = "wx-cache";

  var state = {
    loc: null,
    data: null,
    fetchedAt: null,
    range: 24,
    uvRange: 24,
    pollen: null
  };

  var $ = function (id) { return document.getElementById(id); };

  var WMO = {
    0: "CLEAR", 1: "MOSTLY CLR", 2: "PT CLOUDY", 3: "OVERCAST",
    45: "FOG", 48: "RIME FOG",
    51: "LT DRIZZLE", 53: "DRIZZLE", 55: "HV DRIZZLE",
    56: "FRZ DRIZZLE", 57: "FRZ DRIZZLE",
    61: "LT RAIN", 63: "RAIN", 65: "HV RAIN",
    66: "FRZ RAIN", 67: "FRZ RAIN",
    71: "LT SNOW", 73: "SNOW", 75: "HV SNOW", 77: "SNOW GRAINS",
    80: "LT SHOWERS", 81: "SHOWERS", 82: "HV SHOWERS",
    85: "SNOW SHWRS", 86: "SNOW SHWRS",
    95: "THUNDER", 96: "THNDR+HAIL", 99: "THNDR+HAIL"
  };
  function wmo(code) { return WMO[code] || "CODE " + code; }

  /* pollen species + approximate risk bands (grains/m3):
     [low|mod, mod|high, high|veryhigh] */
  var POLLEN = [
    { key: "alder_pollen",   label: "ALDER",   bands: [10, 50, 100] },
    { key: "birch_pollen",   label: "BIRCH",   bands: [10, 50, 100] },
    { key: "grass_pollen",   label: "GRASS",   bands: [30, 70, 150] },
    { key: "mugwort_pollen", label: "MUGWORT", bands: [10, 30, 50] },
    { key: "olive_pollen",   label: "OLIVE",   bands: [20, 50, 200] },
    { key: "ragweed_pollen", label: "RAGWEED", bands: [5, 20, 50] }
  ];
  function riskBand(v, b) {
    if (v < b[0]) return { word: "LOW", cls: "lo" };
    if (v < b[1]) return { word: "MODERATE", cls: "mod" };
    if (v < b[2]) return { word: "HIGH", cls: "hi" };
    return { word: "VERY HIGH", cls: "vh" };
  }
  /* ---------- theme palette (read from CSS variables) ---------- */
  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  function pal() {
    return {
      fg: cssVar("--fg") || "#2fff66",
      dim: cssVar("--fg-dim") || "#169c3c",
      bright: cssVar("--fg-bright") || "#9dffba",
      rgb: cssVar("--accent-rgb") || "47, 255, 102",
      bands: [
        cssVar("--band-1") || "#169c3c",
        cssVar("--band-2") || "#2fff66",
        cssVar("--band-3") || "#ffd23c",
        cssVar("--band-4") || "#ff5c4d",
        cssVar("--band-5") || "#c77dff"
      ],
      crt: cssVar("--crt") !== "0"
    };
  }
  function glowStyle(rgb, px) {
    return pal().crt ? 'style="filter: drop-shadow(0 0 ' + px + "px rgba(" + rgb + ',.7))"' : "";
  }

  function riskColor(v, b) {
    var bands = pal().bands;
    if (v < b[0]) return bands[0];
    if (v < b[1]) return bands[1];
    if (v < b[2]) return bands[2];
    return bands[3];
  }

  /* ---------- msg strip (info / warn / err) ---------- */
  var msgTimer = null;
  function msg(text, level) {
    var el = $("msg");
    if (msgTimer) { clearTimeout(msgTimer); msgTimer = null; }
    if (!text) { el.className = "msg-strip"; el.textContent = ""; return; }
    el.textContent = "> " + text;
    el.className = "msg-strip on " + (level || "info");
    // info fades quickly, warnings a bit slower; errors stay until replaced.
    // any message can also be tapped to dismiss (wired at startup).
    var lvl = level || "info";
    if (lvl === "info") {
      msgTimer = setTimeout(function () { msg(""); }, 4000);
    } else if (lvl === "warn") {
      msgTimer = setTimeout(function () { msg(""); }, 7000);
    }
  }

  /* ---------- storage ---------- */
  function saveLoc() { try { localStorage.setItem(LS_LOC, JSON.stringify(state.loc)); } catch (e) {} }
  function loadLoc() {
    try { var r = localStorage.getItem(LS_LOC); return r ? JSON.parse(r) : null; } catch (e) { return null; }
  }
  function saveCache() {
    try {
      localStorage.setItem(LS_CACHE, JSON.stringify({
        loc: state.loc, data: state.data, pollen: state.pollen, fetchedAt: state.fetchedAt
      }));
    } catch (e) {}
  }
  function loadCache() {
    try { var r = localStorage.getItem(LS_CACHE); return r ? JSON.parse(r) : null; } catch (e) { return null; }
  }

  /* ---------- theme ---------- */
  var LS_THEME = "wx-theme";
  var THEMES = [
    { id: "dark",  label: "TERMINAL GREEN", swatch: "#2fff66", bg: "#050a05",
      manifest: "./manifest.webmanifest", apple: "./apple-touch-icon.png", icon: "./icon-192.png" },
    { id: "light", label: "LAVENDER PINK",  swatch: "#b8005a", bg: "#e6dcf7",
      manifest: "./manifest-lavender.webmanifest", apple: "./apple-touch-icon-lav.png", icon: "./icon-192-lav.png" }
  ];
  function currentTheme() {
    try { return localStorage.getItem(LS_THEME) || "dark"; } catch (e) { return "dark"; }
  }
  function applyTheme(id, rerender) {
    var t = THEMES.filter(function (x) { return x.id === id; })[0] || THEMES[0];
    if (t.id === "dark") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", t.id);
    try { localStorage.setItem(LS_THEME, t.id); } catch (e) {}
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t.bg);
    // point the manifest + icons at this theme's set. the browser tab icon
    // updates now; an already-installed home-screen icon only changes on
    // reinstall (Android may refresh it on its own later).
    var lm = $("lnk-manifest"), la = $("lnk-apple"), li = $("lnk-icon");
    if (lm) lm.setAttribute("href", t.manifest);
    if (la) la.setAttribute("href", t.apple);
    if (li) li.setAttribute("href", t.icon);
    renderSettings();
    // graphs bake colours into SVG, so redraw them on a theme change
    if (rerender) { renderForecast(); renderRain(); renderUV(); renderPollen(); }
  }
  function renderSettings() {
    var el = $("theme-list");
    if (!el) return;
    var cur = currentTheme();
    el.innerHTML = "";
    THEMES.forEach(function (t) {
      var li = document.createElement("li");
      li.className = "cat-item" + (t.id === cur ? " sel" : "");
      li.innerHTML = '<span class="dname">' + t.label + "</span>" +
        (t.id === cur ? '<span class="tick">[ACTIVE]</span>' : "") +
        '<span class="swatch" style="background:' + t.swatch + '"></span>';
      li.addEventListener("click", function () { applyTheme(t.id, true); });
      el.appendChild(li);
    });

    // flowers: lavender only
    var block = $("flower-block");
    var list = $("flower-list");
    if (!block || !list) return;
    if (cur !== "light") { block.hidden = true; return; }
    block.hidden = false;
    var on = flowersOn();
    list.innerHTML = "";
    [["ON", true], ["OFF", false]].forEach(function (opt) {
      var li = document.createElement("li");
      li.className = "cat-item" + (on === opt[1] ? " sel" : "");
      li.innerHTML = '<span class="dname">FLOWERS ' + opt[0] + "</span>" +
        (on === opt[1] ? '<span class="tick">[ACTIVE]</span>' : "");
      li.addEventListener("click", function () { setFlowers(opt[1]); });
      list.appendChild(li);
    });
  }

  /* ---------- flowers (lavender theme only) ---------- */
  var LS_FLOWERS = "wx-flowers";
  var PETALS = ["#ff4fa3", "#ff85c0", "#e0308a", "#ffa9d4", "#ff6fb5", "#d81b7a"];
  function flowersOn() {
    try { return localStorage.getItem(LS_FLOWERS) === "1"; } catch (e) { return false; }
  }
  function setFlowers(on) {
    try { localStorage.setItem(LS_FLOWERS, on ? "1" : "0"); } catch (e) {}
    renderSettings();
  }
  function flowerSVG(petal, core) {
    var p = "";
    for (var i = 0; i < 5; i++) {
      p += '<ellipse cx="12" cy="6.6" rx="3.1" ry="5" fill="' + petal +
        '" transform="rotate(' + (i * 72) + ' 12 12)"/>';
    }
    return '<svg viewBox="0 0 24 24" width="100%" height="100%">' + p +
      '<circle cx="12" cy="12" r="2.4" fill="' + core + '"/></svg>';
  }
  function spawnFlower(x, y, i, n) {
    var size = 12 + Math.random() * 15;
    var el = document.createElement("div");
    el.className = "flower";
    el.style.width = size + "px";
    el.style.height = size + "px";
    el.style.left = (x - size / 2) + "px";
    el.style.top = (y - size / 2) + "px";
    el.innerHTML = flowerSVG(PETALS[i % PETALS.length], "#fff2b2");
    document.body.appendChild(el);

    var ang = (Math.PI * 2 * i / n) + (Math.random() - 0.5) * 0.7;
    var dist = 40 + Math.random() * 75;
    var dx = Math.cos(ang) * dist;
    var dy = Math.sin(ang) * dist + 26;          // slight downward drift
    var rot = (Math.random() - 0.5) * 520;
    var dur = 750 + Math.random() * 550;
    var done = function () { if (el.parentNode) el.parentNode.removeChild(el); };

    if (el.animate) {
      el.animate([
        { transform: "translate(0,0) scale(.35) rotate(0deg)", opacity: 1 },
        { transform: "translate(" + dx + "px," + dy + "px) scale(1) rotate(" + rot + "deg)", opacity: 0 }
      ], { duration: dur, easing: "cubic-bezier(.2,.7,.3,1)", fill: "forwards" }).onfinish = done;
    }
    setTimeout(done, dur + 400);                  // safety net
  }
  function flowerBurst(x, y) {
    if (currentTheme() !== "light" || !flowersOn()) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var n = 11;
    for (var i = 0; i < n; i++) spawnFlower(x, y, i, n);
  }

  /* ---------- header ---------- */
  function renderLocLine() {
    var el = $("loc-line");
    if (!state.loc) { el.textContent = "NO LOCATION SET"; return; }
    var l = state.loc;
    el.innerHTML = "LOC: <b>" + escapeHtml(l.name) + "</b> [" +
      l.lat.toFixed(2) + ", " + l.lon.toFixed(2) + "]";
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function fmtStamp(iso) {
    var d = new Date(iso);
    return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + " " +
      pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- fetch ---------- */
  function fetchForecast(okText, okLevel) {
    if (!state.loc) return;
    msg("FETCHING FORECAST...", "info");
    var url = "https://api.open-meteo.com/v1/forecast" +
      "?latitude=" + state.loc.lat +
      "&longitude=" + state.loc.lon +
      "&hourly=temperature_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m,uv_index" +
      "&forecast_days=14&timezone=auto";
    fetch(url)
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (json) {
        state.data = json;
        state.fetchedAt = new Date().toISOString();
        saveCache();
        if (okText) msg(okText, okLevel || "info"); else msg("");
        renderAll();
        fetchPollen();
      })
      .catch(function (err) {
        var cache = loadCache();
        if (cache && cache.data) {
          state.loc = cache.loc;
          state.data = cache.data;
          state.pollen = cache.pollen || null;
          state.fetchedAt = cache.fetchedAt;
          msg("OFFLINE \u2014 CACHED FORECAST FROM " + fmtStamp(cache.fetchedAt), "warn");
          renderAll();
        } else {
          msg("FETCH FAILED: " + err.message + " \u2014 CHECK CONNECTION", "err");
        }
      });
  }

  function reverseGeocode(lat, lon) {
    var url = "https://api.bigdatacloud.net/data/reverse-geocode-client" +
      "?latitude=" + lat + "&longitude=" + lon + "&localityLanguage=en";
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var name = j.city || j.locality || j.principalSubdivision || j.countryName;
        if (name) {
          state.loc.name = String(name).toUpperCase();
          saveLoc();
          renderLocLine();
          msg("LOCATED: " + state.loc.name, "info");
        }
      })
      .catch(function () { /* keep CURRENT POSITION + coords */ });
  }

  function fetchPollen() {
    if (!state.loc) return;
    var url = "https://air-quality-api.open-meteo.com/v1/air-quality" +
      "?latitude=" + state.loc.lat + "&longitude=" + state.loc.lon +
      "&hourly=alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen" +
      "&timezone=auto";
    fetch(url)
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (json) { state.pollen = json; saveCache(); renderPollen(); })
      .catch(function () { renderPollen(); });
  }

  /* ---------- location ---------- */
  var GEO_ERR = { 1: "PERMISSION DENIED", 2: "POSITION UNAVAILABLE", 3: "TIMED OUT" };

  function locate() {
    if (!navigator.geolocation) {
      msg("GEOLOCATION UNAVAILABLE \u2014 USE SEARCH", "warn");
      return;
    }
    msg("REQUESTING POSITION...", "info");
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        var la = pos.coords.latitude, lo = pos.coords.longitude;
        state.loc = { name: "CURRENT POSITION", lat: la, lon: lo };
        saveLoc();
        renderLocLine();
        fetchForecast();
        reverseGeocode(la, lo);
      },
      function (err) {
        var reason = GEO_ERR[err.code] || ("ERROR " + err.code);
        var saved = loadLoc();
        if (saved) {
          state.loc = saved;
          renderLocLine();
          fetchForecast("LOCATE FAILED (" + reason + ") \u2014 KEPT SAVED LOCATION", "warn");
        } else {
          msg("LOCATE FAILED (" + reason + ") \u2014 NO SAVED LOCATION, USE SEARCH", "warn");
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }

  function doSearch() {
    var q = $("search-input").value.trim();
    if (!q) return;
    var box = $("search-results");
    box.innerHTML = '<li class="cat-item">SEARCHING...</li>';
    var url = "https://geocoding-api.open-meteo.com/v1/search?name=" +
      encodeURIComponent(q) + "&count=6&language=en&format=json";
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (json) {
        box.innerHTML = "";
        var results = json.results || [];
        if (!results.length) {
          box.innerHTML = '<li class="cat-item">NO MATCHES FOR "' + escapeHtml(q.toUpperCase()) + '"</li>';
          return;
        }
        results.forEach(function (r) {
          var label = r.name + (r.admin1 ? ", " + r.admin1 : "") + (r.country ? " \u2014 " + r.country : "");
          var li = document.createElement("li");
          li.className = "cat-item";
          li.textContent = label;
          li.addEventListener("click", function () {
            state.loc = { name: r.name, lat: r.latitude, lon: r.longitude };
            saveLoc();
            renderLocLine();
            toggleSearch(false);
            fetchForecast();
          });
          box.appendChild(li);
        });
      })
      .catch(function () {
        box.innerHTML = '<li class="cat-item">SEARCH FAILED \u2014 CHECK CONNECTION</li>';
      });
  }

  function toggleSearch(force) {
    var p = $("search-panel");
    var on = typeof force === "boolean" ? force : !p.classList.contains("on");
    p.classList.toggle("on", on);
    $("btn-search").classList.toggle("on", on);
    if (on) $("search-input").focus();
  }

  /* ---------- forecast page ---------- */
  function renderForecast() {
    var wrap = $("days");
    wrap.innerHTML = "";
    if (!state.data) return;

    var h = state.data.hourly;
    var times = h.time;
    var now = new Date();
    var todayKey = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
    var nowHour = pad(now.getHours());

    var days = [];
    var byDate = {};
    for (var i = 0; i < times.length; i++) {
      var dateKey = times[i].slice(0, 10);
      if (!byDate[dateKey]) { byDate[dateKey] = []; days.push(dateKey); }
      byDate[dateKey].push(i);
    }

    var DOW = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

    days.forEach(function (dateKey) {
      var idx = byDate[dateKey];
      var tmin = Infinity, tmax = -Infinity, rainSum = 0;
      idx.forEach(function (i) {
        var t = h.temperature_2m[i];
        if (t < tmin) tmin = t;
        if (t > tmax) tmax = t;
        rainSum += h.precipitation[i] || 0;
      });

      var dObj = new Date(dateKey + "T12:00");
      var isToday = dateKey === todayKey;
      var label = (isToday ? "TODAY" : DOW[dObj.getDay()]) +
        " " + pad(dObj.getDate()) + "/" + pad(dObj.getMonth() + 1);

      var day = document.createElement("li");
      day.className = "day" + (isToday ? " open" : "");

      var head = document.createElement("button");
      head.className = "cat-item" + (isToday ? " today" : "");
      head.innerHTML =
        '<span class="dname">' + label + "</span>" +
        '<span class="dstats"><b>' + Math.round(tmin) + "\u00B0/" + Math.round(tmax) + "\u00B0</b>" +
        " \u00B7 " + rainSum.toFixed(1) + "MM</span>";
      head.addEventListener("click", function () { day.classList.toggle("open"); });
      day.appendChild(head);

      var scroll = document.createElement("div");
      scroll.className = "day-hours";
      var rows = "";
      idx.forEach(function (i) {
        var hh = times[i].slice(11, 13);
        var isNow = isToday && hh === nowHour;
        var precip = h.precipitation[i] || 0;
        var prob = h.precipitation_probability[i];
        var uv = h.uv_index ? h.uv_index[i] : null;
        rows +=
          "<tr" + (isNow ? ' class="now"' : "") + ">" +
          "<td>" + hh + ":00</td>" +
          "<td>" + Math.round(h.temperature_2m[i]) + "\u00B0</td>" +
          (uv == null
            ? '<td class="dim">\u2013</td>'
            : '<td style="color:' + uvColor(uv) + '">' + Math.round(uv) + "</td>") +
          '<td class="' + (precip > 0 ? "wet" : "") + '">' + (precip > 0 ? precip.toFixed(1) : "\u2013") + "</td>" +
          "<td>" + (prob == null ? "\u2013" : prob + "%") + "</td>" +
          "<td>" + Math.round(h.wind_speed_10m[i]) + "</td>" +
          '<td class="cond">' + wmo(h.weather_code[i]) + "</td>" +
          "</tr>";
      });
      scroll.innerHTML =
        '<div class="hour-scroll"><table class="hour-table"><thead><tr>' +
        "<th>HR</th><th>T\u00B0C</th><th>UV</th><th>MM</th><th>P%</th><th>KMH</th><th>COND</th>" +
        "</tr></thead><tbody>" + rows + "</tbody></table></div>";
      day.appendChild(scroll);
      wrap.appendChild(day);
    });
  }

  /* ---------- rain page ---------- */
  function renderRain() {
    var box = $("rain-chart");
    var totalEl = $("rain-total");
    box.innerHTML = "";
    totalEl.textContent = "";
    if (!state.data) return;

    var h = state.data.hourly;
    var times = h.time;

    var now = new Date();
    var startKey = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" +
      pad(now.getDate()) + "T" + pad(now.getHours());
    var start = 0;
    for (var i = 0; i < times.length; i++) {
      if (times[i].slice(0, 13) >= startKey) { start = i; break; }
    }
    var end = Math.min(start + state.range, times.length);

    var vals = [], labels = [];
    var total = 0, peak = 0, peakIdx = -1;
    for (var j = start; j < end; j++) {
      var v = h.precipitation[j] || 0;
      vals.push(v); labels.push(times[j]); total += v;
      if (v > peak) { peak = v; peakIdx = j - start; }
    }

    var n = vals.length;
    var W = 360, H = 300;
    var padL = 34, padR = 10, padT = 14, padB = 30;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var yMax = Math.max(1, Math.ceil(peak * 1.15));

    // P1 palette
    var P = pal();
    var FG = P.fg, DIM = P.dim, BRIGHT = P.bright, RGB = P.rgb;

    function X(i) { return padL + (n <= 1 ? 0 : (i / (n - 1)) * plotW); }
    function Y(v) { return padT + plotH - (v / yMax) * plotH; }

    var s = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Expected precipitation over time">';

    var ySteps = 4;
    for (var g = 0; g <= ySteps; g++) {
      var yv = (yMax / ySteps) * g;
      var yy = Y(yv);
      s += '<line x1="' + padL + '" y1="' + yy + '" x2="' + (W - padR) + '" y2="' + yy +
        '" stroke="' + DIM + '" stroke-width="1" ' + (g > 0 ? 'stroke-dasharray="2,4"' : "") + "/>";
      s += '<text x="' + (padL - 6) + '" y="' + (yy + 5) + '" fill="' + DIM +
        '" font-size="14" text-anchor="end" font-family="monospace">' + yv.toFixed(1) + "</text>";
    }

    var TICK = { 3: 1, 8: 1, 24: 3, 48: 6 };
    for (var k = 0; k < n; k++) {
      var hh = labels[k].slice(11, 13);
      if (hh === "00" && k > 0) {
        s += '<line x1="' + X(k) + '" y1="' + padT + '" x2="' + X(k) + '" y2="' + (padT + plotH) +
          '" stroke="' + DIM + '" stroke-width="1"/>';
      }
      var every = TICK[state.range] || 6;
      if (k % every === 0) {
        s += '<text x="' + X(k) + '" y="' + (H - padB + 18) + '" fill="' + DIM +
          '" font-size="14" text-anchor="middle" font-family="monospace">' + hh + "H</text>";
      }
    }

    if (n > 1) {
      var area = "M " + X(0) + " " + Y(0);
      var line = "";
      for (var m = 0; m < n; m++) {
        var px = X(m), py = Y(vals[m]);
        area += " L " + px + " " + py;
        line += (m === 0 ? "M " : " L ") + px + " " + py;
      }
      area += " L " + X(n - 1) + " " + Y(0) + " Z";
      s += '<path d="' + area + '" fill="rgba(' + RGB + ',.13)"/>';
      s += '<path d="' + line + '" fill="none" stroke="' + FG + '" stroke-width="2.5" ' +
        glowStyle(RGB, 4) + "/>";
    }

    if (peak > 0 && peakIdx >= 0) {
      s += '<circle cx="' + X(peakIdx) + '" cy="' + Y(peak) + '" r="3.5" fill="' + BRIGHT + '"/>';
    }

    s += "</svg>";
    box.innerHTML = s;

    if (total === 0) {
      totalEl.innerHTML = "NO RAIN EXPECTED IN THE NEXT " + state.range + " HOURS";
    } else {
      var peakTime = peakIdx >= 0 ? labels[peakIdx] : null;
      totalEl.innerHTML = "TOTAL: <b>" + total.toFixed(1) + "MM</b>" +
        (peakTime ? " \u00B7 PEAK: <b>" + peak.toFixed(1) + "MM/H</b> AT " +
          peakTime.slice(8, 10) + "/" + peakTime.slice(5, 7) + " " + peakTime.slice(11, 16) : "");
    }
  }

  /* ---------- pollen page ---------- */
  function renderPollen() {
    var box = $("pollen-radar");
    var listEl = $("pollen-list");
    box.innerHTML = "";
    listEl.innerHTML = "";
    if (!state.pollen || !state.pollen.hourly) {
      listEl.innerHTML = '<div class="pollen-empty">POLLEN DATA UNAVAILABLE \u2014 FETCH PENDING OR OFFLINE</div>';
      return;
    }

    var h = state.pollen.hourly;
    var times = h.time;
    var now = new Date();
    var key = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" +
      pad(now.getDate()) + "T" + pad(now.getHours());
    var idx = 0;
    for (var i = 0; i < times.length; i++) {
      if (times[i].slice(0, 13) >= key) { idx = i; break; }
    }

    var any = false;
    var vals = POLLEN.map(function (p) {
      var arr = h[p.key] || [];
      var v = arr[idx];
      if (v != null) any = true;
      return v == null ? null : v;
    });

    if (!any) {
      listEl.innerHTML = '<div class="pollen-empty">NO POLLEN DATA FOR THIS LOCATION \u2014 CAMS COVERS EUROPE ONLY</div>';
      return;
    }

    var P = pal();
    var FG = P.fg, DIM = P.dim, RGB = P.rgb;
    var W = 320, H = 300, cx = W / 2, cy = 150, R = 96, N = POLLEN.length;
    function ang(i) { return -Math.PI / 2 + i * 2 * Math.PI / N; }
    function pt(i, frac) { var a = ang(i); return [cx + Math.cos(a) * R * frac, cy + Math.sin(a) * R * frac]; }

    var s = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Pollen radar">';

    // hexagonal rings
    for (var g = 1; g <= 4; g++) {
      var f = g / 4, ring = "";
      for (var r1 = 0; r1 < N; r1++) {
        var p = pt(r1, f);
        ring += (r1 ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1) + " ";
      }
      ring += "Z";
      s += '<path d="' + ring + '" fill="none" stroke="' + DIM + '" stroke-width="1" opacity="' +
        (g === 4 ? 0.9 : 0.4) + '"/>';
    }

    // spokes + labels
    for (var k = 0; k < N; k++) {
      var pp = pt(k, 1);
      s += '<line x1="' + cx + '" y1="' + cy + '" x2="' + pp[0].toFixed(1) + '" y2="' + pp[1].toFixed(1) +
        '" stroke="' + DIM + '" stroke-width="1" opacity="0.5"/>';
      var lp = pt(k, 1.22);
      var anchor = Math.abs(lp[0] - cx) < 6 ? "middle" : (lp[0] < cx ? "end" : "start");
      s += '<text x="' + lp[0].toFixed(1) + '" y="' + (lp[1] + 3).toFixed(1) + '" fill="' + DIM +
        '" font-size="10" font-family="monospace" text-anchor="' + anchor + '">' + POLLEN[k].label + "</text>";
    }

    // data polygon
    var poly = "";
    for (var d = 0; d < N; d++) {
      var v0 = vals[d] || 0;
      var frac = Math.min(v0 / POLLEN[d].bands[2], 1);
      var dp = pt(d, frac);
      poly += (d ? "L" : "M") + dp[0].toFixed(1) + " " + dp[1].toFixed(1) + " ";
    }
    poly += "Z";
    s += '<path d="' + poly + '" fill="rgba(' + RGB + ',.16)" stroke="' + FG +
      '" stroke-width="2" ' + glowStyle(RGB, 4) + "/>";

    // risk-colored vertices
    for (var c = 0; c < N; c++) {
      var v1 = vals[c] || 0;
      var frac2 = Math.min(v1 / POLLEN[c].bands[2], 1);
      var cp = pt(c, frac2);
      s += '<circle cx="' + cp[0].toFixed(1) + '" cy="' + cp[1].toFixed(1) + '" r="3" fill="' +
        riskColor(v1, POLLEN[c].bands) + '"/>';
    }

    s += "</svg>";
    box.innerHTML = s;

    // list
    var rows = "";
    POLLEN.forEach(function (p, i2) {
      var v = vals[i2];
      var band = (v == null) ? { word: "\u2013", cls: "" } : riskBand(v, p.bands);
      rows += '<div class="pollen-row">' +
        '<span class="pn">' + p.label + "</span>" +
        '<span class="pv">' + (v == null ? "\u2013" : Math.round(v)) + "</span>" +
        '<span class="pr ' + band.cls + '">' + band.word + "</span></div>";
    });
    listEl.innerHTML = rows +
      '<div class="pollen-note">GRAINS/M\u00B3 \u00B7 CURRENT HOUR \u00B7 BANDS APPROXIMATE, NOT MEDICAL ADVICE</div>';
  }

  /* ---------- uv page ---------- */
  var UV_THRESH = [3, 6, 8, 11];
  function uvColor(v) { return pal().bands[uvBand(v)]; }
  var UV_NAMES = ["LOW", "MODERATE", "HIGH", "VERY HIGH", "EXTREME"];
  function uvBand(v) { if (v < 3) return 0; if (v < 6) return 1; if (v < 8) return 2; if (v < 11) return 3; return 4; }

  function renderUV() {
    var box = $("uv-chart");
    var totalEl = $("uv-total");
    box.innerHTML = "";
    totalEl.textContent = "";
    if (!state.data || !state.data.hourly) return;
    var h = state.data.hourly;
    if (!h.uv_index) { totalEl.innerHTML = "UV DATA PENDING \u2014 REFRESH WHILE ONLINE"; return; }

    var times = h.time;
    var now = new Date();
    var startKey = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" +
      pad(now.getDate()) + "T" + pad(now.getHours());
    var start = 0;
    for (var i = 0; i < times.length; i++) {
      if (times[i].slice(0, 13) >= startKey) { start = i; break; }
    }
    var end = Math.min(start + state.uvRange, times.length);

    var vals = [], labels = [];
    var peak = 0, peakIdx = -1;
    for (var j = start; j < end; j++) {
      var v = h.uv_index[j]; if (v == null) v = 0;
      vals.push(v); labels.push(times[j]);
      if (v > peak) { peak = v; peakIdx = j - start; }
    }
    var n = vals.length;

    var W = 360, H = 300, padL = 22, padR = 10, padT = 14, padB = 30;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var yMax = Math.max(3, Math.ceil(peak) + 1);
    var DIM = pal().dim;
    function X(i) { return padL + (n <= 1 ? 0 : (i / (n - 1)) * plotW); }
    function Y(v) { return padT + plotH - (Math.min(v, yMax) / yMax) * plotH; }

    var s = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="UV index over time">';

    // gridlines at 0 + each threshold within range, colored by the band they open
    var glines = [0].concat(UV_THRESH.filter(function (t) { return t <= yMax; }));
    glines.forEach(function (t) {
      var yy = Y(t);
      var col = t === 0 ? DIM : uvColor(t);
      s += '<line x1="' + padL + '" y1="' + yy + '" x2="' + (W - padR) + '" y2="' + yy +
        '" stroke="' + col + '" stroke-width="1" opacity="' + (t === 0 ? 0.6 : 0.45) + '" ' +
        (t > 0 ? 'stroke-dasharray="2,4"' : "") + "/>";
      s += '<text x="' + (padL - 5) + '" y="' + (yy + 5) + '" fill="' + col +
        '" font-size="14" text-anchor="end" font-family="monospace">' + t + "</text>";
    });

    // x labels + day boundaries
    var TICK = state.uvRange <= 24 ? 3 : (state.uvRange <= 48 ? 6 : 24);
    for (var k = 0; k < n; k++) {
      var hh = labels[k].slice(11, 13);
      if (hh === "00" && k > 0) {
        s += '<line x1="' + X(k) + '" y1="' + padT + '" x2="' + X(k) + '" y2="' + (padT + plotH) +
          '" stroke="' + DIM + '" stroke-width="1" opacity="0.5"/>';
      }
      if (k % TICK === 0) {
        var lab = state.uvRange > 48 ? labels[k].slice(8, 10) + "/" + labels[k].slice(5, 7) : hh + "H";
        s += '<text x="' + X(k) + '" y="' + (H - padB + 18) + '" fill="' + DIM +
          '" font-size="14" text-anchor="middle" font-family="monospace">' + lab + "</text>";
      }
    }

    // color-shifting line: split each hour-segment at threshold crossings
    if (n > 1) {
      s += pal().crt ? '<g style="filter: drop-shadow(0 0 3px rgba(' + pal().rgb + ',.35))">' : "<g>";
      for (var m = 0; m < n - 1; m++) {
        var vA = vals[m], vB = vals[m + 1], xA = X(m), xB = X(m + 1);
        var ts = [0, 1];
        UV_THRESH.forEach(function (th) {
          if ((vA < th && vB > th) || (vA > th && vB < th)) {
            var t = (th - vA) / (vB - vA);
            if (t > 0 && t < 1) ts.push(t);
          }
        });
        ts.sort(function (a, b) { return a - b; });
        for (var q = 0; q < ts.length - 1; q++) {
          var t0 = ts[q], t1 = ts[q + 1];
          var col = uvColor(vA + (vB - vA) * ((t0 + t1) / 2));
          var x0 = xA + (xB - xA) * t0, y0 = Y(vA + (vB - vA) * t0);
          var x1 = xA + (xB - xA) * t1, y1 = Y(vA + (vB - vA) * t1);
          s += '<line x1="' + x0.toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + x1.toFixed(1) +
            '" y2="' + y1.toFixed(1) + '" stroke="' + col + '" stroke-width="3" stroke-linecap="round"/>';
        }
      }
      s += "</g>";
    }

    if (peak > 0 && peakIdx >= 0) {
      s += '<circle cx="' + X(peakIdx).toFixed(1) + '" cy="' + Y(peak).toFixed(1) +
        '" r="3.5" fill="' + uvColor(peak) + '"/>';
    }
    s += "</svg>";
    box.innerHTML = s;

    if (peak < 1) {
      totalEl.innerHTML = "UV MINIMAL FOR THIS PERIOD";
    } else {
      var pt = peakIdx >= 0 ? labels[peakIdx] : null;
      totalEl.innerHTML = "PEAK UV <b>" + peak.toFixed(1) + "</b> (" + UV_NAMES[uvBand(peak)] + ")" +
        (pt ? " AT " + pt.slice(8, 10) + "/" + pt.slice(5, 7) + " " + pt.slice(11, 16) : "") +
        (peak >= 3 ? " \u00B7 PROTECTION ADVISED" : "");
    }
  }

  function renderAll() {
    renderLocLine();
    renderForecast();
    renderRain();
    renderUV();
    renderPollen();
  }

  /* ---------- tabs + buttons ---------- */
  function showPage(which) {
    ["forecast", "rain", "uv", "pollen", "settings"].forEach(function (p) {
      $("page-" + p).classList.toggle("on", which === p);
      var t = document.getElementById("tab-" + p);   // settings has no tab
      if (t) t.classList.toggle("on", which === p);
    });
    $("btn-settings").classList.toggle("on", which === "settings");
  }
  $("btn-settings").addEventListener("click", function () {
    showPage(document.getElementById("page-settings").classList.contains("on") ? "forecast" : "settings");
  });
  $("msg").addEventListener("click", function () { msg(""); });
  $("tab-forecast").addEventListener("click", function () { showPage("forecast"); });
  $("tab-rain").addEventListener("click", function () { showPage("rain"); });
  $("tab-uv").addEventListener("click", function () { showPage("uv"); });
  $("tab-pollen").addEventListener("click", function () { showPage("pollen"); });
  $("btn-locate").addEventListener("click", locate);
  $("btn-search").addEventListener("click", function () { toggleSearch(); });
  $("btn-go").addEventListener("click", doSearch);
  $("search-input").addEventListener("keydown", function (e) { if (e.key === "Enter") doSearch(); });
  var RANGES = [3, 8, 24, 48];
  RANGES.forEach(function (hrs) {
    $("rng-" + hrs).addEventListener("click", function () {
      state.range = hrs;
      RANGES.forEach(function (h2) { $("rng-" + h2).classList.toggle("on", h2 === hrs); });
      renderRain();
    });
  });

  var UV_RANGES = [24, 48, 168];
  UV_RANGES.forEach(function (hrs) {
    $("uvr-" + hrs).addEventListener("click", function () {
      state.uvRange = hrs;
      UV_RANGES.forEach(function (h2) { $("uvr-" + h2).classList.toggle("on", h2 === hrs); });
      renderUV();
    });
  });

  $("msg").addEventListener("click", function () { msg(""); });

  /* flower bursts on taps (no-op unless lavender + flowers on) */
  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest(".term-btn, .cat-item") : null;
    if (!t) return;
    var x = e.clientX, y = e.clientY;
    if (!x && !y) {                     // keyboard activation has no coords
      var r = t.getBoundingClientRect();
      x = r.left + r.width / 2;
      y = r.top + r.height / 2;
    }
    flowerBurst(x, y);
  });

  /* ---------- boot ---------- */
  renderSettings();
  var saved = loadLoc();
  if (saved) {
    state.loc = saved;
    renderLocLine();
    fetchForecast();
  } else {
    locate();
  }
})();
