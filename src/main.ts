import './style.css';
import {
  BUILDINGS_URL,
  CLOCK_END,
  END_YEAR,
  GROUND_STYLE_URL,
  PLACE,
  PLAY_SECONDS,
  RISE_SECONDS,
} from './config';
import { loadBuildings } from './data/buildings';
import { addBuildings } from './map/buildings-layer';
import { createMap } from './map/create-map';
import { createRoadFade } from './map/fade-roads';
import { loadGround } from './map/ground';
import { writeScore } from './sound/score';
import { Sound } from './sound/sound';
import { Clock } from './time/clock';
import { createPacing } from './time/pacing';
import { connectControls, showNotice } from './ui/controls';
import { connectMute, readMuted } from './ui/mute';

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
  const years = buildings.features.flatMap(({ properties: { year } }) =>
    year === null ? [] : [year],
  );
  const pacing = createPacing(years, PLACE.startYear, CLOCK_END);
  const showBuildings = addBuildings(map, buildings, {
    pacing,
    startYear: PLACE.startYear,
    duration: reducedMotion ? 0 : RISE_SECONDS / PLAY_SECONDS,
  });
  const fadeRoads = createRoadFade(map, PLACE.startYear, END_YEAR, reducedMotion);
  const clock = new Clock({
    pacing,
    startYear: PLACE.startYear,
    endYear: CLOCK_END,
    playSeconds: PLAY_SECONDS,
  });
  clock.subscribe(({ year }) => {
    showBuildings(year);
    fadeRoads(year);
  });
  connectControls(clock, { startYear: PLACE.startYear, endYear: END_YEAR, clockEnd: CLOCK_END });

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
