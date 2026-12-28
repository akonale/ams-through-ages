import './style.css';
import {
  BUILDINGS_URL,
  CLOCK_END,
  END_YEAR,
  GROUND_STYLE_URL,
  PLACE,
  PLAY_SECONDS,
  RISE_YEARS,
} from './config';
import { loadBuildings } from './data/buildings';
import { addBuildings } from './map/buildings-layer';
import { createMap } from './map/create-map';
import { loadGround } from './map/ground';
import { Clock } from './time/clock';
import { createPacing } from './time/pacing';
import { connectControls, showNotice } from './ui/controls';

async function start(): Promise<void> {
  document.title = `${PLACE.name} through time`;
  document.getElementById('place')!.textContent = `${PLACE.name}, ${PLACE.city}`;

  const [buildings, ground] = await Promise.all([
    loadBuildings(BUILDINGS_URL, END_YEAR),
    loadGround(GROUND_STYLE_URL),
  ]);
  if (buildings.sample) showNotice('Test version: these buildings are made up');
  if (!ground.real) showNotice('The street map could not be loaded');

  const map = await createMap(document.getElementById('map')!, ground.style, PLACE);

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const showYear = addBuildings(map, buildings, reducedMotion ? 0 : RISE_YEARS);

  const years = buildings.features.flatMap(({ properties: { year } }) =>
    year === null ? [] : [year],
  );
  const clock = new Clock({
    pacing: createPacing(years, PLACE.startYear, CLOCK_END),
    startYear: PLACE.startYear,
    endYear: CLOCK_END,
    playSeconds: PLAY_SECONDS,
  });
  clock.subscribe(({ year }) => showYear(year));
  connectControls(clock, { startYear: PLACE.startYear, endYear: END_YEAR, clockEnd: CLOCK_END });
}

start().catch((error: unknown) => {
  console.error(error);
  showNotice('Something went wrong while loading. Please reload the page.');
});
