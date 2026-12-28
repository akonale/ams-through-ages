# Streets through time

A Dutch neighbourhood that builds itself. Press play and about 400 years pass in
60 seconds, with each surviving building rising in the year it was built.

**Status:** first milestone. The 50 buildings are made up, and the page says so.

## Run it

```
npm install
npm run dev      # local page
npm test         # unit tests, and a format check of the building data
npm run build    # type check, then a static site in dist/
npm run sample   # rewrite the made-up sample
```

Every push to `main` is tested, built and published to GitHub Pages
(`.github/workflows/pages.yml`).

## Where things live

| Path | What it does |
|---|---|
| `config/place.json` | The place: name, bounding box, camera, first year. Change this to switch neighbourhood |
| `src/config.ts` | Other settings: play time, rise time, addresses |
| `public/data/buildings.geojson` | The buildings, in the format below |
| `scripts/make-sample.mjs` | Writes the made-up sample |
| `src/data/` | Loads and checks the building file |
| `src/time/clock.ts` | The one source of time. Map, controls and sound subscribe to it |
| `src/time/pacing.ts` | Gives busy decades more playing time |
| `src/time/rise.ts` | When each building starts to rise, and how |
| `src/map/` | Ground map, building layer, era colours |
| `src/ui/` | Play button, slider, notices |

New parts such as sound should use `clock.subscribe()`, which passes the new and
the previous state, and `riseStart()` for the exact moment a building appears.

## Building data

A GeoJSON `FeatureCollection` of polygons in longitude/latitude. Each feature has:

| Property | Type | Notes |
|---|---|---|
| `id` | string | BAG `identificatie`, unique. Keep the leading zeros |
| `year` | number or null | `null` when unknown |
| `yearKnown` | boolean | `false` when `year` is `null` |
| `height` | number | Metres above the ground, not above sea level |
| `heightEstimated` | boolean | `true` when the 9 m fallback was used |
| `floors` | number or null | |
| `roof` | string or null | |
| `use` | string[] | |

Years before 1200 or after today are stand-ins (1005, 9999) and count as unknown.

The sample file also has `"sample": true` at the top level, which shows the "made
up" label. Real data must leave it out.

## Ground map

[OpenFreeMap](https://openfreemap.org) "liberty" style, © OpenMapTiles, data from
© OpenStreetMap contributors. If it cannot be loaded, the buildings still work on
a plain background and the page says so.
