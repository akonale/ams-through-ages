// Writes 50 made-up buildings to public/data/buildings.geojson, in the shared
// data format. Nothing here is real: ids start with SAMPLE and the file is
// marked `"sample": true`, which makes the page say so.
//
// Run with: npm run sample
import { readFileSync, writeFileSync } from 'node:fs';

const place = JSON.parse(readFileSync(new URL('../config/place.json', import.meta.url), 'utf8'));
const output = new URL('../public/data/buildings.geojson', import.meta.url);

const COUNT = 50;
/**
 * Where each row starts, in metres [along, across] from the centre of the
 * bounding box. Chosen to line the rows up with the Jordaan's street fronts,
 * so another place needs other numbers.
 */
const ROWS = [
  [5, -64],
  [5, -24],
  [5, 17],
  [5, 37],
  [-10, 67],
];
const PER_ROW = COUNT / ROWS.length;
const UNKNOWN_EVERY = 13;
/** Compass direction of the rows, in degrees. */
const ROW_BEARING = 69;
const DEPTH = 11;

// Small seeded generator, so the file is the same on every run.
let seed = 1612;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const between = (min, max) => min + random() * (max - min);
const pick = (list) => list[Math.floor(random() * list.length)];
const round = (value, digits) => Number(value.toFixed(digits));

const [west, south, east, north] = place.bbox;
const centre = [(west + east) / 2, (south + north) / 2];
const METRES_PER_DEGREE = 111_320;
const angle = (ROW_BEARING * Math.PI) / 180;

/** Metres along and across the rows, to longitude/latitude. */
function toLngLat(along, across) {
  const x = along * Math.sin(angle) + across * Math.cos(angle);
  const y = along * Math.cos(angle) - across * Math.sin(angle);
  return [
    round(centre[0] + x / (METRES_PER_DEGREE * Math.cos((centre[1] * Math.PI) / 180)), 7),
    round(centre[1] + y / METRES_PER_DEGREE, 7),
  ];
}

// Several share a round year on purpose, to test spreading them out.
const ROUND_YEARS = [1650, 1700, 1750, 1750, 1750, 1800, 1850, 1900];
const PERIODS = [
  [1612, 1700],
  [1700, 1800],
  [1800, 1900],
  [1870, 1930],
  [1930, 1975],
  [1975, 2022],
];

function makeYear(i) {
  if (i % UNKNOWN_EVERY === UNKNOWN_EVERY - 1) return null;
  if (random() < 0.3) return pick(ROUND_YEARS);
  return Math.floor(between(...pick(PERIODS)));
}

const features = [];
let along = 0;
for (let i = 0; i < COUNT; i++) {
  const [rowStart, across] = ROWS[Math.floor(i / PER_ROW)];
  if (i % PER_ROW === 0) along = rowStart;
  const width = between(5, 8.5);

  const year = makeYear(i);
  const floors = 2 + Math.floor(random() * 4);
  const heightEstimated = i % 17 === 5;
  const ring = [
    toLngLat(along, across),
    toLngLat(along, across + DEPTH),
    toLngLat(along + width, across + DEPTH),
    toLngLat(along + width, across),
  ];
  // GeoJSON wants outer rings anticlockwise, with the first point repeated.
  features.push({
    type: 'Feature',
    properties: {
      id: `SAMPLE-${String(i + 1).padStart(4, '0')}`,
      year,
      yearKnown: year !== null,
      height: heightEstimated ? 9 : round(floors * 3.1 + between(0, 2), 2),
      heightEstimated,
      floors,
      roof: pick(['slanted', 'slanted', 'horizontal']),
      use: pick([['woonfunctie'], ['woonfunctie', 'winkelfunctie'], ['overige gebruiksfunctie']]),
    },
    geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] },
  });
  along += width;
}

const lines = features.map((feature) => JSON.stringify(feature)).join(',\n');
writeFileSync(output, `{"type":"FeatureCollection","sample":true,"features":[\n${lines}\n]}\n`);
console.log(`Wrote ${features.length} made-up buildings to ${output.pathname}`);
