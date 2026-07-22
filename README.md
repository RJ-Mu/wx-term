# WX-TERM

Terminal-style hourly weather forecast PWA. Green phosphor CRT aesthetic.
Data: [Open-Meteo](https://open-meteo.com) (free, no API key).

No build step — plain static files. Host anywhere; built for GitHub Pages.

- **FORECAST**: 7 days, each expanding to hourly rows (temp, rain mm,
  rain probability, wind, condition). Today opens by default.
- **RAIN**: precipitation graph, time (X) vs mm/h (Y), 48h or 7-day range.
- **Location**: device geolocation → saved fallback → city search.
- **Offline**: app shell cached by service worker; last forecast cached
  and shown with a staleness warning when fetching fails.
