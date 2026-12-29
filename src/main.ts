import '@fontsource/alegreya-sans/500.css';
import '@fontsource/alegreya-sans/700.css';
import '@fontsource/im-fell-dw-pica';
import './style.css';
import {
  ADDRESSES_URL,
  BRIDGES_URL,
  CANALS_URL,
  CLOCK_END,
  END_YEAR,
  FIELDS_URL,
  GROUND_STYLE_URL,
  LANDMARK_SHAPES_URL,
  OVERVIEW_URL,
  PLACE,
  PLACES_URL,
  PLAY_SECONDS,
  RISE_SECONDS,
  SHAPES_URL,
  SHIPS_URL,
  STREET_URL,
  TRAMS_URL,
  WALL_URL,
} from './config';
import { loadAddresses } from './data/addresses';
import { loadOldCity } from './data/canals';
import { EVENTS } from './data/events';
import { DISTRICTS } from './data/districts';
import { LANDMARKS } from './data/landmarks';
import { MONUMENTS } from './data/monuments';
import { loadOverview } from './data/overview';
import { loadPlaces } from './data/places';
import { loadShips } from './data/ships';
import { loadTrams } from './data/trams';
import { fetchUnzipped } from './data/unzip';
import AREA from '../config/area.json';
import { createArea } from './map/area';
import { addBuildings } from './map/buildings-layer';
import { createMap } from './map/create-map';
import { connectDrift } from './map/drift';
import { createRoadFade, LAYING_OUT } from './map/fade-roads';
import { loadGround } from './map/ground';
import { addOldCity } from './map/old-city';
import { addMonuments } from './map/monuments';
import { addNames } from './map/names';
import { freeFrame, wholeArea } from './map/opening-view';
import { readShapes } from './map/shapes';
import { addShips } from './map/ships-layer';
import { ShapeStore } from './map/shape-store';
import { keepSteady } from './map/steady';
import { SIGN_FONT } from './map/tram-signs';
import { addTrams } from './map/trams';
import { addVeil } from './map/veil';
import { addWaterLines } from './map/water-lines';
import { writeScore } from './sound/score';
import { Sound } from './sound/sound';
import { connectStreet } from './street/connect';
import { Clock } from './time/clock';
import { createPacing } from './time/pacing';
import { riseStart } from './time/rise';
import { connectAbout } from './ui/about';
import { connectCard } from './ui/card';
import { connectControls, showNotice } from './ui/controls';
import { connectEvents } from './ui/events';
import { connectImmersion } from './ui/immersion';
import { connectInvitation } from './ui/invitation';
import { connectMute, readMuted } from './ui/mute';

/** The streets of the old town were there long before the first year. Fields cover the others. */
const OLD_TOWN = PLACE.startYear - LAYING_OUT;
/** How far visitors can zoom out: this far at least, and always a little past the opening view. */
const FAR_ZOOM = 13.5;
const ROOM_TO_ZOOM_OUT = 0.3;

async function start(): Promise<void> {
  document.title = `${PLACE.name} through time`;
  document.getElementById('place')!.textContent = PLACE.name;

  const [overview, ground, places, oldCity, trams, ships, , landmarkShapes] = await Promise.all([
    loadOverview(OVERVIEW_URL, END_YEAR),
    loadGround(GROUND_STYLE_URL),
    loadPlaces(PLACES_URL),
    loadOldCity(CANALS_URL, WALL_URL, BRIDGES_URL, FIELDS_URL),
    loadTrams(TRAMS_URL),
    loadShips(SHIPS_URL),
    document.fonts.load(SIGN_FONT).catch(() => []),
    fetchUnzipped(LANDMARK_SHAPES_URL)
      .then(readShapes)
      .catch((error: unknown) => {
        console.warn('Landmarks are plain blocks from afar:', error);
        return null;
      }),
  ]);
  const { buildings } = overview;
  const store = new ShapeStore(SHAPES_URL, overview);
  connectAbout();
  if (!ground.real) showNotice('The street map could not be loaded');

  const area = createArea(AREA);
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
    ? addOldCity(map, oldCity, area, rising)
    : () => {};
  if (oldCity) addWaterLines(map);
  const tramLines = trams && addTrams(map, trams, rising);
  addVeil(map, area);
  // Without the old canals, a ship could sail where the map shows no water.
  const showShips = ships && oldCity ? addShips(map, ships, area, rising, PLAY_SECONDS) : () => {};
  const view = addBuildings(map, overview, store, landmarkShapes, rising);
  const monuments = addMonuments(map, MONUMENTS, rising);
  const known = [...DISTRICTS, ...MONUMENTS];
  const names = addNames(map, overview, LANDMARKS, known, places, rising, END_YEAR);
  tramLines?.addSigns();
  const fadeRoads = createRoadFade(map, { ...PLACE, laidOut: OLD_TOWN, endYear: END_YEAR, reducedMotion });
  const clock = new Clock({
    pacing,
    startYear: PLACE.startYear,
    endYear: CLOCK_END,
    playSeconds: PLAY_SECONDS,
  });
  // The street view covers the map. Until it closes, the map can rest.
  let mapCovered = false;
  const showMap = () => {
    if (mapCovered) return;
    view.show(clock.current.year);
    monuments.show(clock.current.year);
    names.show(clock.current.year);
    showOldCity(clock.current.year);
    showShips(clock.current.year);
    tramLines?.show(clock.current.year);
    fadeRoads(clock.current.year);
  };
  clock.subscribe(showMap);
  const street = connectStreet(map, clock, {
    dataUrl: STREET_URL,
    canals: oldCity?.canals ?? null,
    fields: oldCity?.fields ?? null,
    places,
    timing: rising,
    currentYear: END_YEAR,
    reducedMotion,
    onToggle(open) {
      mapCovered = open;
      map.getContainer().style.visibility = open ? 'hidden' : '';
      showMap();
    },
  });
  connectControls(clock, {
    startYear: PLACE.startYear,
    endYear: END_YEAR,
    clockEnd: CLOCK_END,
    years,
    starts: dated.map(({ id, year }) => riseStart(id, year)),
  });
  connectEvents(clock, EVENTS, CLOCK_END);
  connectImmersion(map, clock);
  const openingView = (panel: DOMRect | null) => {
    const { clientWidth, clientHeight } = map.getContainer();
    const frame = freeFrame(clientWidth, clientHeight, map.getPadding().bottom ?? 0, panel);
    return wholeArea(map, area, PLACE.camera.bearing, frame);
  };
  const invited = connectInvitation(map, clock, () => {
    const view = openingView(null);
    if (view) map.easeTo({ ...view, duration: reducedMotion ? 0 : 1200 });
  });
  const opening = openingView(invited) ?? openingView(null);
  if (opening) map.jumpTo(opening);
  map.setMinZoom(Math.min(FAR_ZOOM, opening ? opening.zoom - ROOM_TO_ZOOM_OUT : FAR_ZOOM));
  if (!reducedMotion) connectDrift(map, clock, () => mapCovered);
  // Nothing waits for the addresses: the card shows them once they are in.
  const addresses = loadAddresses(ADDRESSES_URL);
  const simplify = () => {
    view.simplify();
    monuments.simplify();
  };
  keepSteady(
    clock,
    [() => map.setPixelRatio(Math.max(1, map.getPixelRatio() * 0.65)), simplify],
    () => mapCovered,
  );
  const highlight = (id: string | null) => {
    view.select(id);
    monuments.select(id);
  };
  const card = connectCard(
    map,
    buildings,
    clock,
    rising,
    highlight,
    monuments.pick,
    street,
    store,
    addresses,
    places,
  );
  names.onTap((tapped, point) =>
    typeof tapped === 'string' ? card.open(tapped, point) : card.openDistrict(tapped, point),
  );

  const score = writeScore(buildings, {
    pacing,
    playSeconds: PLAY_SECONDS,
    startYear: PLACE.startYear,
    endYear: END_YEAR,
    bbox: PLACE.bbox,
    bearing: PLACE.camera.bearing,
  });
  connectMute(new Sound(clock, score, { pacing, playSeconds: PLAY_SECONDS, muted: readMuted() }));

  // Lets clip/record.mjs film the page frame by frame. Left out of the published page.
  if (import.meta.env.MODE === 'clip') {
    const { loadStreet } = await import('./street/connect');
    const starts = dated.map(({ id, year }) => riseStart(id, year));
    const streets = loadStreet(STREET_URL, oldCity?.canals ?? null, oldCity?.fields ?? null, rising, END_YEAR);
    Object.assign(window, { clip: { map, area, clock, pacing, score, starts, buildings, street: () => streets } });
  }
}

start().catch((error: unknown) => {
  console.error(error);
  showNotice('Something went wrong while loading. Please reload the page.');
});
