# WX

Visual, terminal-style weather PWA. No build step, no keys: plain static files at the repo root, served by GitHub Pages.

- **Today**: temperature, sun, rain for the next 2 hours, the coming 10 hours, the next 6 days, UV and pollen on one screen.
- **Pages**: 14 days (each opens to hours), rain (2/8/24/48 h), UV, pollen, saved places, settings.
- **Data**: [Buienradar](https://www.buienradar.nl) for rain in the next 2 hours where it has coverage, [Open-Meteo](https://open-meteo.com) for everything else, BigDataCloud for the name of your location.
- **Themes**: Terminal green (default), Lavender pink, Multi-colour. Each has its own icon set and manifest.

## Releasing
Bump the version in two files: `V` in `sw.js`, and both `?v=` in `index.html`.

## Saved on the device (localStorage)
`wx-places`, `wx-active`, `wx-data` (last weather, for offline), `wx-theme`, `wx-flowers`, `wx-text`.
`wx-loc` is the single location of versions up to 9; it is read once to carry that place over.
