import '@fontsource-variable/gabarito';
import './style.css';
import {
  BUILDINGS_URL,
  CANALS_URL,
  CLOCK_END,
  END_YEAR,
  GROUND_STYLE_URL,
  PLACE,
  PLAY_SECONDS,
  RISE_SECONDS,
  WALL_URL,
} from './config';
import { loadBuildings } from './data/buildings';
import { loadOldCity } from './data/canals';
import { createArea } from './map/area';
import { addBuildings } from './map/buildings-layer';
import { createMap } from './map/create-map';
import { connectDrift } from './map/drift';
import { createRoadFade } from './map/fade-roads';
import { loadGround } from './map/ground';
import { addOldCity } from './map/old-city';
import { addVeil } from './map/veil';
import { writeScore } from './sound/score';
import { Sound } from './sound/sound';
import { Clock } from './time/clock';
import { createPacing } from './time/pacing';
import { riseStart } from './time/rise';
import { connectAbout } from './ui/about';
import { connectCard } from './ui/card';
import { connectControls, showNotice } from './ui/controls';
import { connectImmersion } from './ui/immersion';
import { connectMute, readMuted } from './ui/mute';

async function start(): Promise<void> {
  document.title = `${PLACE.name} through time`;
  document.getElementById('place')!.textContent = `${PLACE.name}, ${PLACE.city}`;

  const [buildings, ground, oldCity] = await Promise.all([
    loadBuildings(BUILDINGS_URL, END_YEAR),
    loadGround(GROUND_STYLE_URL),
    loadOldCity(CANALS_URL, WALL_URL),
  ]);
  connectAbout(buildings.sample === true);
  if (buildings.sample) showNotice('Test version: these buildings are made up');
  if (!ground.real) showNotice('The street map could not be loaded');

  const area = createArea(buildings);
  const map = await createMap(document.getElementById('map')!, ground.style, PLACE, area);

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dated = buildings.features.flatMap(({ properties: { id, year } }) =>
    year === null ? [] : [{ id, year }],
  );
  const years = dated.map(({ year }) => year);
  const pacing = createPacing(years, PLACE.startYear, CLOCK_END);
  const rising = {
    pacing,
    startYear: PLACE.startYear,
    duration: reducedMotion ? 0 : RISE_SECONDS / PLAY_SECONDS,
  };
  const showOldCity = oldCity
    ? addOldCity(map, oldCity, area, { ...rising, laidOut: PLACE.laidOut })
    : () => {};
  addVeil(map, area);
  const showBuildings = addBuildings(map, buildings, rising);
  const fadeRoads = createRoadFade(map, PLACE.laidOut, END_YEAR, reducedMotion);
  const clock = new Clock({
    pacing,
    startYear: PLACE.startYear,
    endYear: CLOCK_END,
    playSeconds: PLAY_SECONDS,
  });
  clock.subscribe(({ year }) => {
    showBuildings(year);
    showOldCity(year);
    fadeRoads(year);
  });
  connectControls(clock, {
    startYear: PLACE.startYear,
    endYear: END_YEAR,
    clockEnd: CLOCK_END,
    years,
    starts: dated.map(({ id, year }) => riseStart(id, year)),
  });
  connectImmersion(map, clock);
  if (!reducedMotion) connectDrift(map, clock);
  connectCard(map, buildings, clock, rising);

  const score = writeScore(buildings, {
    pacing,
    playSeconds: PLAY_SECONDS,
    startYear: PLACE.startYear,
    endYear: END_YEAR,
    bbox: PLACE.bbox,
    bearing: PLACE.camera.bearing,
  });
  connectMute(new Sound(clock, score, { pacing, playSeconds: PLAY_SECONDS, muted: readMuted() }));
}

start().catch((error: unknown) => {
  console.error(error);
  showNotice('Something went wrong while loading. Please reload the page.');
});
