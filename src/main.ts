import '@fontsource-variable/gabarito';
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
import { riseStart } from './time/rise';
import { connectAbout } from './ui/about';
import { connectCard } from './ui/card';
import { connectControls, showNotice } from './ui/controls';

async function start(): Promise<void> {
  document.title = `${PLACE.name} through time`;
  document.getElementById('place')!.textContent = `${PLACE.name}, ${PLACE.city}`;

  const [buildings, ground] = await Promise.all([
    loadBuildings(BUILDINGS_URL, END_YEAR),
    loadGround(GROUND_STYLE_URL),
  ]);
  connectAbout(buildings.sample === true);
  if (buildings.sample) showNotice('Test version: these buildings are made up');
  if (!ground.real) showNotice('The street map could not be loaded');

  const map = await createMap(document.getElementById('map')!, ground.style, PLACE);

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const riseYears = reducedMotion ? 0 : RISE_YEARS;
  const showYear = addBuildings(map, buildings, riseYears);

  const dated = buildings.features.flatMap(({ properties: { id, year } }) =>
    year === null ? [] : [{ id, year }],
  );
  const years = dated.map(({ year }) => year);
  const clock = new Clock({
    pacing: createPacing(years, PLACE.startYear, CLOCK_END),
    startYear: PLACE.startYear,
    endYear: CLOCK_END,
    playSeconds: PLAY_SECONDS,
  });
  clock.subscribe(({ year }) => showYear(year));
  connectControls(clock, {
    startYear: PLACE.startYear,
    endYear: END_YEAR,
    clockEnd: CLOCK_END,
    years,
    starts: dated.map(({ id, year }) => riseStart(id, year)),
  });
  connectCard(map, buildings, clock, { startYear: PLACE.startYear, riseYears });
}

start().catch((error: unknown) => {
  console.error(error);
  showNotice('Something went wrong while loading. Please reload the page.');
});
