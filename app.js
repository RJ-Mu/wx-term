(function () {
  "use strict";

  var LS_LOC = "wx-loc";
  var LS_CACHE = "wx-cache";

  var state = {
    loc: null,        // {name, lat, lon}
    data: null,       // open-meteo hourly payload
    fetchedAt: null,  // ISO string
    range: 48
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

  /* ---------- messages ---------- */
  function msg(text, warn) {
    var el = $("msg");
    if (!text) { el.className = "msg"; el.textContent = ""; return; }
    el.textContent = text;
    el.className = "msg on" + (warn ? " warn" : "");
  }

  /* ---------- storage ---------- */
  function saveLoc() {
    try { localStorage.setItem(LS_LOC, JSON.stringify(state.loc)); } catch (e) {}
  }
  function loadLoc() {
    try {
      var raw = localStorage.getItem(LS_LOC);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function saveCache() {
    try {
      localStorage.setItem(LS_CACHE, JSON.stringify({
        loc: state.loc, data: state.data, fetchedAt: state.fetchedAt
      }));
    } catch (e) {}
  }
  function loadCache() {
    try {
      var raw = localStorage.getItem(LS_CACHE);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  /* ---------- header ---------- */
  function renderLocLine() {
    var el = $("loc-line");
    if (!state.loc) { el.textContent = "NO LOCATION SET"; return; }
    var l = state.loc;
    el.innerHTML = "LOC: <b>" + escapeHtml(l.name) + "</b> [" +
      l.lat.toFixed(2) + ", " + l.lon.toFixed(2) + "]";
  }
  function renderStamp() {
    $("stamp").textContent = state.fetchedAt
      ? "FETCHED " + fmtStamp(state.fetchedAt)
      : "";
  }
  function fmtStamp(iso) {
    var d = new Date(iso);
    return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + " " +
      pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------- fetch ---------- */
  function fetchForecast() {
    if (!state.loc) return;
    msg("FETCHING FORECAST...");
    var url = "https://api.open-meteo.com/v1/forecast" +
      "?latitude=" + state.loc.lat +
      "&longitude=" + state.loc.lon +
      "&hourly=temperature_2m,precipitation,precipitation_probability,weather_code,wind_speed_10m" +
      "&forecast_days=7&timezone=auto";
    fetch(url)
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (json) {
        state.data = json;
        state.fetchedAt = new Date().toISOString();
        saveCache();
        msg("");
        renderAll();
      })
      .catch(function (err) {
        var cache = loadCache();
        if (cache && cache.data) {
          state.loc = cache.loc;
          state.data = cache.data;
          state.fetchedAt = cache.fetchedAt;
          msg("OFFLINE \u2014 SHOWING CACHED FORECAST FROM " + fmtStamp(cache.fetchedAt), true);
          renderAll();
        } else {
          msg("FETCH FAILED: " + err.message + " \u2014 CHECK CONNECTION AND RETRY", true);
        }
      });
  }

  /* ---------- location ---------- */
  var GEO_ERR = {
    1: "PERMISSION DENIED",
    2: "POSITION UNAVAILABLE",
    3: "TIMED OUT"
  };

  function locate() {
    if (!navigator.geolocation) {
      msg("GEOLOCATION UNAVAILABLE ON THIS DEVICE \u2014 USE SEARCH", true);
      return;
    }
    msg("REQUESTING POSITION...");
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        state.loc = {
          name: "CURRENT POSITION",
          lat: pos.coords.latitude,
          lon: pos.coords.longitude
        };
        saveLoc();
        renderLocLine();
        fetchForecast();
      },
      function (err) {
        var reason = GEO_ERR[err.code] || ("ERROR " + err.code);
        var saved = loadLoc();
        if (saved) {
          state.loc = saved;
          renderLocLine();
          msg("POSITION FAILED (" + reason + ") \u2014 USING SAVED LOCATION", true);
          fetchForecast();
        } else {
          msg("POSITION FAILED (" + reason + ") \u2014 NO SAVED LOCATION, USE SEARCH", true);
        }
      },
      { timeout: 10000, maximumAge: 600000 }
    );
  }

  function doSearch() {
    var q = $("search-input").value.trim();
    if (!q) return;
    var box = $("search-results");
    box.textContent = "SEARCHING...";
    var url = "https://geocoding-api.open-meteo.com/v1/search?name=" +
      encodeURIComponent(q) + "&count=6&language=en&format=json";
    fetch(url)
      .then(function (r) { return r.json(); })
      .then(function (json) {
        box.innerHTML = "";
        var results = json.results || [];
        if (!results.length) {
          box.textContent = "NO MATCHES FOR \"" + q.toUpperCase() + "\"";
          return;
        }
        results.forEach(function (r) {
          var label = r.name +
            (r.admin1 ? ", " + r.admin1 : "") +
            (r.country ? " \u2014 " + r.country : "");
          var b = document.createElement("button");
          b.textContent = label;
          b.addEventListener("click", function () {
            state.loc = { name: r.name, lat: r.latitude, lon: r.longitude };
            saveLoc();
            renderLocLine();
            toggleSearch(false);
            fetchForecast();
          });
          box.appendChild(b);
        });
      })
      .catch(function () {
        box.textContent = "SEARCH FAILED \u2014 CHECK CONNECTION";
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
    var times = h.time; // local-tz strings "YYYY-MM-DDTHH:00"
    var now = new Date();
    var todayKey = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());
    var nowHour = pad(now.getHours());

    // group indices by date
    var days = [];
    var byDate = {};
    for (var i = 0; i < times.length; i++) {
      var dateKey = times[i].slice(0, 10);
      if (!byDate[dateKey]) {
        byDate[dateKey] = [];
        days.push(dateKey);
      }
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

      var day = document.createElement("div");
      day.className = "day" + (isToday ? " open" : "");

      var head = document.createElement("button");
      head.className = "day-head";
      head.innerHTML =
        '<span class="arrow"></span>' +
        '<span class="dname">' + label + "</span>" +
        '<span class="dstats"><b>' + Math.round(tmin) + "\u00B0/" + Math.round(tmax) + "\u00B0</b>" +
        " \u00B7 RAIN " + rainSum.toFixed(1) + "mm</span>";
      head.addEventListener("click", function () {
        day.classList.toggle("open");
      });
      day.appendChild(head);

      var hoursDiv = document.createElement("div");
      hoursDiv.className = "day-hours";
      var rows = "";
      idx.forEach(function (i) {
        var hh = times[i].slice(11, 13);
        var isNow = isToday && hh === nowHour;
        var precip = h.precipitation[i] || 0;
        var prob = h.precipitation_probability[i];
        rows +=
          "<tr" + (isNow ? ' class="now"' : "") + ">" +
          "<td>" + hh + ":00</td>" +
          "<td>" + Math.round(h.temperature_2m[i]) + "\u00B0</td>" +
          '<td class="' + (precip > 0 ? "rain-yes" : "") + '">' +
            (precip > 0 ? precip.toFixed(1) : "\u2013") + "</td>" +
          "<td>" + (prob == null ? "\u2013" : prob + "%") + "</td>" +
          "<td>" + Math.round(h.wind_speed_10m[i]) + "</td>" +
          '<td class="cond">' + wmo(h.weather_code[i]) + "</td>" +
          "</tr>";
      });
      hoursDiv.innerHTML =
        "<table><thead><tr>" +
        "<th>HR</th><th>T\u00B0C</th><th>MM</th><th>P%</th><th>KMH</th><th>COND</th>" +
        "</tr></thead><tbody>" + rows + "</tbody></table>";
      day.appendChild(hoursDiv);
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

    // start from current hour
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
      vals.push(v);
      labels.push(times[j]);
      total += v;
      if (v > peak) { peak = v; peakIdx = j - start; }
    }

    var W = 700, H = 300;
    var padL = 44, padR = 12, padT = 14, padB = 34;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    var yMax = Math.max(1, Math.ceil(peak * 1.15));
    var n = vals.length;

    function X(i) { return padL + (n <= 1 ? 0 : (i / (n - 1)) * plotW); }
    function Y(v) { return padT + plotH - (v / yMax) * plotH; }

    var s = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" ' +
      'aria-label="Expected precipitation over time">';

    // horizontal gridlines + y labels
    var ySteps = 4;
    for (var g = 0; g <= ySteps; g++) {
      var yv = (yMax / ySteps) * g;
      var yy = Y(yv);
      s += '<line x1="' + padL + '" y1="' + yy + '" x2="' + (W - padR) +
        '" y2="' + yy + '" stroke="#1d5c10" stroke-width="1" ' +
        (g > 0 ? 'stroke-dasharray="2,4"' : "") + "/>";
      s += '<text x="' + (padL - 6) + '" y="' + (yy + 4) +
        '" fill="#2f9e18" font-size="11" text-anchor="end" font-family="monospace">' +
        yv.toFixed(1) + "</text>";
    }

    // day boundaries + x labels
    for (var k = 0; k < n; k++) {
      var hh = labels[k].slice(11, 13);
      if (hh === "00" && k > 0) {
        s += '<line x1="' + X(k) + '" y1="' + padT + '" x2="' + X(k) +
          '" y2="' + (padT + plotH) + '" stroke="#1d5c10" stroke-width="1"/>';
      }
      var every = state.range === 48 ? 6 : 24;
      if (k % every === 0) {
        var lab = state.range === 48
          ? hh + "h"
          : labels[k].slice(8, 10) + "/" + labels[k].slice(5, 7);
        s += '<text x="' + X(k) + '" y="' + (H - padB + 16) +
          '" fill="#2f9e18" font-size="11" text-anchor="middle" font-family="monospace">' +
          lab + "</text>";
      }
    }

    // area + line (phosphor trace)
    if (n > 1) {
      var area = "M " + X(0) + " " + Y(0);
      var line = "";
      for (var m = 0; m < n; m++) {
        var px = X(m), py = Y(vals[m]);
        area += " L " + px + " " + py;
        line += (m === 0 ? "M " : " L ") + px + " " + py;
      }
      area += " L " + X(n - 1) + " " + Y(0) + " Z";
      s += '<path d="' + area + '" fill="rgba(74,246,38,.13)"/>';
      s += '<path d="' + line + '" fill="none" stroke="#4af626" stroke-width="2" ' +
        'style="filter: drop-shadow(0 0 4px rgba(74,246,38,.7))"/>';
    }

    // peak marker
    if (peak > 0 && peakIdx >= 0) {
      s += '<circle cx="' + X(peakIdx) + '" cy="' + Y(peak) +
        '" r="3.5" fill="#7dff5e"/>';
    }

    // axis captions
    s += '<text x="' + (padL + plotW / 2) + '" y="' + (H - 4) +
      '" fill="#1d5c10" font-size="10" text-anchor="middle" font-family="monospace" letter-spacing="2">TIME \u2192</text>';

    s += "</svg>";
    box.innerHTML = s;

    if (total === 0) {
      totalEl.innerHTML = "NO RAIN EXPECTED IN THE NEXT " +
        (state.range === 48 ? "48 HOURS" : "7 DAYS");
    } else {
      var peakTime = peakIdx >= 0 ? labels[peakIdx] : null;
      totalEl.innerHTML = "TOTAL: <b>" + total.toFixed(1) + "mm</b>" +
        (peakTime
          ? " \u00B7 PEAK: <b>" + peak.toFixed(1) + "mm/h</b> AT " +
            peakTime.slice(8, 10) + "/" + peakTime.slice(5, 7) + " " +
            peakTime.slice(11, 16)
          : "");
    }
  }

  function renderAll() {
    renderLocLine();
    renderStamp();
    renderForecast();
    renderRain();
  }

  /* ---------- tabs + buttons ---------- */
  function showPage(which) {
    $("page-forecast").classList.toggle("on", which === "forecast");
    $("page-rain").classList.toggle("on", which === "rain");
    $("tab-forecast").classList.toggle("on", which === "forecast");
    $("tab-rain").classList.toggle("on", which === "rain");
  }
  $("tab-forecast").addEventListener("click", function () { showPage("forecast"); });
  $("tab-rain").addEventListener("click", function () { showPage("rain"); });
  $("btn-locate").addEventListener("click", locate);
  $("btn-search").addEventListener("click", function () { toggleSearch(); });
  $("btn-go").addEventListener("click", doSearch);
  $("search-input").addEventListener("keydown", function (e) {
    if (e.key === "Enter") doSearch();
  });
  $("rng-48").addEventListener("click", function () {
    state.range = 48;
    $("rng-48").classList.add("on"); $("rng-168").classList.remove("on");
    renderRain();
  });
  $("rng-168").addEventListener("click", function () {
    state.range = 168;
    $("rng-168").classList.add("on"); $("rng-48").classList.remove("on");
    renderRain();
  });

  /* ---------- boot ---------- */
  var saved = loadLoc();
  if (saved) {
    state.loc = saved;
    renderLocLine();
    fetchForecast();
  } else {
    locate(); // try geolocation on first run; falls through to search prompt
  }
})();
