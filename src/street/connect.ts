import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Clock } from '../time/clock';
import type { RiseTiming } from '../time/rise';
import { describeBuilding } from '../ui/describe';
import { find } from '../ui/dom';
import { connectWalking } from './walking';
import { fetchUnzipped } from '../data/unzip';
import type { CanalCollection, FieldCollection } from '../data/canals';
import { landmarkOf } from '../data/landmarks';
import { MONUMENTS } from '../data/monuments';
import type { Places } from '../data/places';
import { createLaidOut } from './laid-out';
import { OldCanals } from './old-canals';
import type { StreetBuilding } from './cell';
import type { StreetScene, View } from './scene';
import { createProjection, nearestRoad, WalkMap, type Spot, type StreetIndex } from './walk-map';
import './street.css';

export interface StreetOptions {
  /** Folder with the street view data, ending in a slash. */
  dataUrl: string;
  /** Canals with their years, or null to show today's in every year. */
  canals: CanalCollection | null;
  /** Ground that was meadow until its streets were laid out. */
  fields: FieldCollection | null;
  /** What is in the buildings today. */
  places: Places;
  timing: RiseTiming;
  currentYear: number;
  reducedMotion: boolean;
  /** Called when the street view covers the map, and when it uncovers it. */
  onToggle(open: boolean): void;
}

export interface StreetPlace {
  at: Spot;
  /** The building or monument to look at, or null for a square or a neighbourhood. */
  id: string | null;
}

export interface Street {
  /** Stands in front of a building or in the middle of a neighbourhood. */
  visit(place: StreetPlace): void;
  /** Whether this place is in the part of the city that has a street view. */
  reaches(lngLat: Spot): Promise<boolean>;
}

const FADE_MS = 600;
const FLY_MS = 1400;
/** Closer than this, the map shows one part of the city and not all of it. */
const NEARBY_ZOOM = 15.5;
/** From here a canal house fits on the screen. */
const STEP_BACK = 11;
/** The best place to see a large building can be this far from its middle. */
const SEARCH_REACH = 110;

interface Loaded {
  scene: StreetScene;
  index: StreetIndex;
  walk: WalkMap;
  oldCanals: OldCanals;
  projection: ReturnType<typeof createProjection>;
}

/** The view from the street: opens over the map and follows the same clock. */
export function connectStreet(map: MapLibreMap, clock: Clock, options: StreetOptions): Street {
  const { dataUrl, canals, fields, places, timing, currentYear, reducedMotion } = options;
  const section = find('street');
  const opener = find<HTMLButtonElement>('street-open');
  const name = find('street-name');
  const tag = find('street-tag');
  let loading: Promise<Loaded> | null = null;
  let open = false;
  let busy = false;
  let walking: ReturnType<typeof connectWalking> | null = null;

  // The 3D library is large, so it only loads for people who go down to the street.
  const load = () => {
    loading ??= loadStreet(dataUrl, canals, fields, timing, currentYear).catch((error: unknown) => {
      loading = null;
      throw error;
    });
    return loading;
  };
  const warmUp = () => void load().catch(() => undefined);
  opener.addEventListener('pointerenter', warmUp, { once: true });

  async function enter(target: StreetPlace | null): Promise<void> {
    if (open || busy) return;
    busy = true;
    opener.dataset.busy = '';
    try {
      const street = await load();
      const { scene, index, walk, projection } = street;
      showTime(street, clock.current.year);
      const { lng: east, lat: north } = map.getCenter();
      if (target?.id) {
        // What stands around the building decides from where it can be seen.
        map.easeTo({ center: target.at, duration: reducedMotion ? 0 : 600 });
        await scene.ready(projection.toLocal(target.at), SEARCH_REACH);
        // The shape of the screen decides how high the visitor has to look.
        const { clientWidth, clientHeight } = map.getContainer();
        scene.resize(clientWidth, clientHeight, find('controls').offsetHeight);
      }
      const standAt = target?.id ? landmarkOf(target.id)?.standAt : undefined;
      const view = target?.id
        ? (scene.viewOf(target.id, walk, standAt && projection.toLocal(standAt)) ??
          scene.viewOfMonument(target.id, walk) ?? viewOf(projection.toLocal(target.at), index, walk))
        : viewAlong(projection.toLocal(target?.at ?? [east, north]), map.getBearing(), index, walk);
      if (!view) return;
      const [lng, lat] = projection.toLngLat(view.spot);
      const landing = { center: [lng, lat] as Spot, zoom: 19.5, pitch: 70, bearing: degrees(view.heading) };
      const landed = new Promise((resolve) => {
        if (reducedMotion) return resolve(null);
        map.flyTo({ ...landing, duration: FLY_MS, essential: true });
        setTimeout(resolve, FLY_MS - 250);
      });
      scene.look(view);
      await Promise.all([scene.ready(view.spot), landed]);

      open = true;
      section.hidden = false;
      document.body.dataset.street = '';
      history.pushState({ street: true }, '');
      if (!section.contains(scene.canvas)) section.prepend(scene.canvas);
      walking ??= connectWalking(scene, walk, clock, {
        reducedMotion,
        onMove: (spot) => showName(street, spot),
        onBuilding: showTag,
      });
      walking.start(view);
      section.dataset.shown = '';
      find('street-close').focus({ preventScroll: true });
      setTimeout(() => open && options.onToggle(true), reducedMotion ? 0 : FADE_MS);
    } catch (error) {
      console.error(error);
      showTag(null);
      tellProblem();
    } finally {
      busy = false;
      delete opener.dataset.busy;
    }
  }

  async function leave(): Promise<void> {
    if (!open || !walking) return;
    open = false;
    const { spot, heading } = walking.stop();
    const { projection } = await load();
    options.onToggle(false);
    map.jumpTo({ center: projection.toLngLat(spot), zoom: 18.4, pitch: 62, bearing: degrees(heading) });
    delete section.dataset.shown;
    delete document.body.dataset.street;
    showTag(null);
    opener.focus({ preventScroll: true });
    if (!reducedMotion) map.easeTo({ zoom: 17.2, pitch: 58, duration: FLY_MS });
    setTimeout(() => {
      if (!open) section.hidden = true;
    }, FADE_MS);
  }

  function showTime({ scene, oldCanals }: Loaded, year: number): void {
    const progress = timing.pacing.progressAt(year);
    oldCanals.show(progress);
    scene.showTime(progress, year);
  }

  function showName({ index, oldCanals }: Loaded, spot: Spot): void {
    const text = oldCanals.nameAt(spot) ?? nearestRoad(index.roads, spot)?.name;
    if (text && name.textContent !== text) name.textContent = text;
  }

  function showTag(building: StreetBuilding | null): void {
    tag.hidden = !building;
    if (!building) return;
    const text = describeBuilding(building, places[building.id]);
    find('street-tag-title').textContent = text.title;
    find('street-tag-text').textContent = [text.size, text.use, text.note]
      .filter(Boolean)
      .map((part) => part.replace(/\.$/, ''))
      .join('. ');
  }

  function tellProblem(): void {
    opener.dataset.failed = '';
    opener.title = 'The street view could not be loaded. Tap to try again.';
    opener.setAttribute('aria-label', opener.title);
  }

  // Going back in the browser, or on the phone, leaves the street, not the page.
  const goBack = () => {
    if (history.state?.street) history.back();
    else void leave();
  };
  addEventListener('popstate', () => void leave());
  opener.addEventListener('click', () => void enter(null));
  find('street-close').addEventListener('click', goBack);
  find('street-tag-close').addEventListener('click', () => showTag(null));
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !open || document.querySelector('dialog[open]')) return;
    if (tag.hidden) goBack();
    else showTag(null);
  });
  clock.subscribe(({ year }) => {
    if (!open) return;
    void load().then((street) => {
      showTime(street, year);
      if (walking) showName(street, walking.spot());
    });
  });
  let known: Promise<StreetIndex> | null = null;
  async function reaches(lngLat: Spot): Promise<boolean> {
    known ??= loadIndex(dataUrl).catch((error: unknown) => {
      known = null;
      throw error;
    });
    return hasStreets(await known, lngLat);
  }

  // From afar the button flies to the nearest street there is. From close by that
  // would be a jump to another part of the city, so there it goes away.
  const offer = async () => {
    const { lng, lat } = map.getCenter();
    const near = map.getZoom() >= NEARBY_ZOOM;
    const there = !near || (await reaches([lng, lat]).catch(() => true));
    const center = map.getCenter();
    if (center.lng === lng && center.lat === lat) opener.hidden = !there;
  };
  map.on('moveend', () => void offer());
  void offer();

  return { visit: (place) => void enter(place), reaches };
}

/** Whether a place lies in one of the squares of the street view. */
export function hasStreets({ cells, cellSize, toLocal }: StreetIndex, lngLat: Spot): boolean {
  const [x, y] = createProjection(toLocal).toLocal(lngLat).map((v) => Math.floor(v / cellSize));
  return cells.some(([column, row]) => column === x && row === y);
}

async function loadIndex(dataUrl: string): Promise<StreetIndex> {
  const response = await fetch(`${dataUrl}index.json`);
  if (!response.ok) throw new Error(`Could not load the streets (${response.status})`);
  return (await response.json()) as StreetIndex;
}

export async function loadStreet(
  dataUrl: string,
  canals: CanalCollection | null,
  fields: FieldCollection | null,
  timing: RiseTiming,
  currentYear: number,
): Promise<Loaded> {
  const [{ StreetScene }, index] = await Promise.all([
    import('./scene'),
    loadIndex(dataUrl),
  ]);
  const bits = new Uint8Array(await fetchUnzipped(`${dataUrl}walk.bin`));
  const projection = createProjection(index.toLocal);
  const oldCanals = new OldCanals(
    canals && { ...canals, features: canals.features.filter((canal) => isNear(canal, index)) },
    projection.toLocal,
    timing,
  );
  const walk = new WalkMap(bits, index.walk);
  walk.isWater = (spot) => oldCanals.covers(spot);
  const laidOut = createLaidOut(fields, projection.toLocal);
  const scene = new StreetScene(index, dataUrl, timing, currentYear, oldCanals, laidOut);
  for (const monument of MONUMENTS) scene.addMonument(monument, projection.toLocal(monument.at));
  return {
    index,
    scene,
    walk,
    oldCanals,
    projection,
  };
}

/** The canals reach further than the streets a visitor can walk in. */
function isNear({ geometry }: CanalCollection['features'][number], index: StreetIndex): boolean {
  const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return parts.some(([outline]) => outline!.some((corner) => hasStreets(index, corner as Spot)));
}

/** Stands in the nearest street and looks along it, the way the map was facing. */
export function viewAlong(
  spot: Spot,
  bearing: number,
  index: StreetIndex,
  walk: WalkMap,
): View | null {
  const road = nearestRoad(index.roads, spot);
  const place = walk.nearest(road?.spot ?? spot);
  if (!place) return null;
  if (!road) return { spot: place, heading: radians(bearing), pitch: 0.12 };
  const facing: Spot = [Math.sin(radians(bearing)), Math.cos(radians(bearing))];
  const sameWay = road.along[0] * facing[0] + road.along[1] * facing[1] >= 0 ? 1 : -1;
  return {
    spot: place,
    heading: Math.atan2(road.along[0] * sameWay, road.along[1] * sameWay),
    pitch: 0.12,
  };
}

/** Stands across the street from a building and looks at it. */
export function viewOf(building: Spot, index: StreetIndex, walk: WalkMap): View | null {
  const road = nearestRoad(index.roads, building);
  const place = walk.nearest(road?.spot ?? building);
  if (!place) return null;
  const away = Math.hypot(place[0] - building[0], place[1] - building[1]) || 1;
  const back: Spot = [(place[0] - building[0]) / away, (place[1] - building[1]) / away];
  const steps = walk.clear(place, back[0], back[1], Math.max(0, STEP_BACK - away / 2));
  const spot: Spot = [place[0] + back[0] * steps, place[1] + back[1] * steps];
  return {
    spot,
    heading: Math.atan2(building[0] - spot[0], building[1] - spot[1]),
    pitch: 0.24,
  };
}

const radians = (degrees_: number) => (degrees_ * Math.PI) / 180;
const degrees = (radians_: number) => (radians_ * 180) / Math.PI;
