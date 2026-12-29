import type { Map } from 'maplibre-gl';
import { PLAY_SECONDS } from '../config';
import type { Addresses } from '../data/addresses';
import type { BuildingCollection, BuildingProps } from '../data/buildings';
import { eraColor } from '../map/eras';
import { pickBuilding } from '../map/selection';
import type { Street, StreetPlace } from '../street/connect';
import type { Clock } from '../time/clock';
import { riseStart, riseStartProgress, type RiseTiming } from '../time/rise';
import { describeBuilding, type Description } from './describe';
import { find, svg } from './dom';
import type { District } from '../data/districts';
import { isMonument, type Monument } from '../data/monuments';
import { monumentShapes } from '../map/monuments';
import { landmarkOf } from '../data/landmarks';
import type { Places } from '../data/places';
import { drawSilhouette } from './silhouette';
import type { ShapeStore } from '../map/shape-store';

/** "Watch it rise" first flies to the building. */
const FLY_SECONDS = 1.2;
/** It starts at least this many years earlier, and long enough to land and have a look. */
const LEAD_YEARS = 6;
const LEAD = (FLY_SECONDS + 0.8) / PLAY_SECONDS;
/** Share of the playback that a building stays marked after it has risen: about 2 seconds. */
const LINGER = 2 / PLAY_SECONDS;

export interface Card {
  /** Shows a building that was tapped at a point on the screen. */
  open(id: string, tap: { x: number; y: number }): void;
  /** Tells about a square, a part of the city or a monument. */
  openDistrict(district: District, tap: { x: number; y: number }): void;
}

/** What "Watch it rise" plays. */
interface Watchable {
  id: string;
  year: number;
  middle: [number, number];
  /** Longest side in metres. */
  size: number;
}

/** Tap a building to see its details. */
export function connectCard(
  map: Map,
  data: BuildingCollection,
  clock: Clock,
  timing: RiseTiming,
  /** Makes one building stand out on the map. */
  highlight: (id: string | null) => void,
  /** The monument under a tap, in a year. */
  pickMonument: (point: { x: number; y: number }, year: number) => Monument | null,
  /** Goes down to the street. */
  street: Street,
  /** Real shapes, for the drawing of a landmark. */
  store: ShapeStore,
  addresses: Promise<Addresses>,
  places: Places,
): Card {
  const card = find('card');
  const replay = find('card-replay');
  const byId = new globalThis.Map(data.features.map((f) => [f.properties.id, f]));
  let selected: BuildingProps | null = null;
  /** Where the open card can take the visitor. */
  let streetPlace: StreetPlace | null = null;
  let watchable: Watchable | null = null;
  /** Playback progress at which the building that is being watched loses its mark. */
  let watchedUntil: number | null = null;

  let known: Addresses = {};
  function showAddress(): void {
    const address = (selected && known[selected.id]) ?? '';
    find('card-address').textContent = address;
    find('card-address').hidden = !address;
  }
  void addresses.then((loaded) => {
    known = loaded;
    showAddress();
  });

  const startOf = ({ id, year }: BuildingProps) => (year === null ? -Infinity : riseStart(id, year));
  const isStanding = (id: string) => {
    const building = byId.get(id);
    return building !== undefined && startOf(building.properties) <= clock.current.year;
  };

  function outlineOf(id: string) {
    const { geometry } = byId.get(id)!;
    return geometry.type === 'Polygon' ? geometry.coordinates[0]! : geometry.coordinates[0]![0]!;
  }

  /** Longest side, along the compass, in metres. */
  function widthOf(id: string): number {
    const ring = outlineOf(id);
    const lngs = ring.map((corner) => corner[0]!);
    const lats = ring.map((corner) => corner[1]!);
    const metres = 111_320;
    return Math.max(
      (Math.max(...lngs) - Math.min(...lngs)) * metres * Math.cos((lats[0]! * Math.PI) / 180),
      (Math.max(...lats) - Math.min(...lats)) * metres,
    );
  }

  function middleOf(id: string): [number, number] {
    const ring = outlineOf(id);
    const middle = (axis: 0 | 1) =>
      ring.reduce((sum, corner) => sum + corner[axis]!, 0) / ring.length;
    return [middle(0), middle(1)];
  }

  /** Brings a building to the middle of the free part of the map, close enough to see it rise. */
  function flyTo({ middle, size }: Watchable): void {
    map.easeTo({
      center: middle,
      zoom: Math.max(map.getZoom(), watchZoom(size)),
      duration: timing.duration === 0 ? 0 : FLY_SECONDS * 1000,
    });
  }

  function close(): void {
    if (card.hidden && watchedUntil === null) return;
    unmark();
    hide();
  }

  function unmark(): void {
    watchedUntil = null;
    highlight(null);
  }

  function hide(): void {
    selected = null;
    watchable = null;
    if (card.contains(document.activeElement)) map.getCanvas().focus({ preventScroll: true });
    card.hidden = true;
  }

  function write(text: Description): void {
    find('card-title').textContent = text.title;
    showAddress();
    find('card-size').textContent = text.size;
    find('card-use').textContent = text.use;
    find('card-note').textContent = text.note;
    find('card-note').hidden = !text.note;
    const source = find<HTMLAnchorElement>('card-source');
    source.hidden = !text.source;
    source.href = text.source ?? '';
    source.setAttribute('aria-label', `Source for ${text.title}`);
  }

  function open(id: string, tap: { x: number; y: number }): void {
    const feature = byId.get(id)!;
    selected = feature.properties;
    watchedUntil = null;
    write(describeBuilding(selected, places[id]));
    const { year, height } = selected;
    watchable =
      year === null || startOf(selected) < timing.startYear
        ? null
        : { id, year, middle: middleOf(id), size: Math.max(height, widthOf(id)) };
    replay.hidden = !watchable;
    const drawing = find<SVGSVGElement>('card-drawing');
    delete card.dataset.district;
    drawing.replaceChildren(...drawBuilding(selected));
    if (landmarkOf(id)) {
      const color = eraColor(selected.year);
      store
        .loadFor(id)
        .then((shapes) => drawSilhouette(shapes, id, color))
        // By then another building may have been tapped.
        .then((real) => real && selected?.id === id && drawing.replaceChildren(...real))
        .catch((error: unknown) => console.warn('A simple drawing:', error));
    }
    offerStreet({ at: middleOf(id), id });
    highlight(id);
    reveal(tap);
  }

  function offerStreet(place: StreetPlace): void {
    const stand = find('card-street');
    stand.hidden = true;
    streetPlace = place;
    street
      .reaches(place.at)
      .then((there) => streetPlace === place && (stand.hidden = !there))
      .catch((error: unknown) => console.warn('No street view:', error));
  }

  function openDistrict(district: District, tap: { x: number; y: number }): void {
    const { name, about, fact, source } = district;
    selected = null;
    unmark();
    write({ title: name, size: about, use: fact, note: '', source });
    if (isMonument(district)) {
      const { at, from, height } = district;
      watchable = { id: name, year: from, middle: at, size: height };
      delete card.dataset.district;
      // Without what stands apart from it, so the monument itself is large enough.
      const parts = district.parts.filter((part) => !('at' in part));
      const drawing = drawSilhouette(monumentShapes({ ...district, parts }), name, eraColor(from));
      find('card-drawing').replaceChildren(...(drawing ?? []));
      highlight(name);
    } else {
      // There is nothing to draw or to watch.
      watchable = null;
      card.dataset.district = '';
    }
    replay.hidden = !watchable;
    offerStreet({ at: district.at, id: isMonument(district) ? name : null });
    reveal(tap);
  }

  function reveal(tap: { x: number; y: number }): void {
    card.hidden = false;
    card.focus({ preventScroll: true });

    // Keep the tapped building in view when the card would cover it: move the
    // map up behind a full-width card, or sideways next to a narrow one.
    const margin = 32;
    const right = card.offsetLeft + card.offsetWidth + margin;
    const below = tap.y - (card.offsetTop - margin);
    if (below <= 0 || tap.x >= right) return;
    const narrow = card.offsetWidth < map.getContainer().clientWidth * 0.6;
    map.panBy(narrow ? [tap.x - right, 0] : [0, below], { duration: timing.duration === 0 ? 0 : 400 });
  }

  map.on('click', ({ point }) => {
    const monument = pickMonument(point, clock.current.year);
    if (monument) {
      openDistrict(monument, point);
      return;
    }
    const id = pickBuilding(map, point, isStanding);
    if (id === null) close();
    else open(id, point);
  });
  map.on('mousemove', ({ point }) => {
    if (clock.current.playing) return;
    map.getCanvas().style.cursor =
      pickMonument(point, clock.current.year) || pickBuilding(map, point, isStanding) ? 'pointer' : '';
  });
  find('card-close').addEventListener('click', close);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) close();
  });
  replay.addEventListener('click', () => {
    if (!watchable) return;
    const watched = watchable;
    const { id, year } = watched;
    const start = riseStart(id, year);
    const { pacing } = timing;
    // The card makes way, but the building stays marked, so it is easy to find.
    hide();
    clock.seek(Math.min(start - LEAD_YEARS, pacing.yearAt(pacing.progressAt(start) - LEAD)));
    flyTo(watched);
    clock.play();
    watchedUntil = riseStartProgress(id, year, timing) + timing.duration + LINGER;
  });
  clock.subscribe(({ year }) => {
    if (watchedUntil !== null && timing.pacing.progressAt(year) >= Math.min(1, watchedUntil)) unmark();
  });
  find('card-street').addEventListener('click', () => {
    if (!streetPlace) return;
    const place = streetPlace;
    close();
    street.visit(place);
  });
  return { open, openDistrict };
}

/** How close to come to a building of this size in metres. A large one needs more distance. */
export function watchZoom(size: number): number {
  return Math.max(16, 17.8 - Math.log2(Math.max(1, size / 40)));
}

/** A simple front next to a person of 1.75 m, both to the same scale. */
function drawBuilding({ year, height, floors, roof }: BuildingProps): SVGElement[] {
  const ground = 108;
  const scale = Math.min(9, 100 / height);
  const tall = height * scale;
  const width = Math.min(56, Math.max(20, 6 * scale));
  const left = 30;
  const right = left + width;
  const top = ground - tall;
  const eaves = roof === 'slanted' ? top + Math.min(tall * 0.25, width * 0.6) : top;

  const parts = [
    svg('path', {
      d: `M${left} ${ground}V${eaves}L${(left + right) / 2} ${top}L${right} ${eaves}V${ground}Z`,
      fill: eraColor(year),
    }),
  ];
  if (roof !== 'slanted') {
    parts[0]!.setAttribute('d', `M${left} ${ground}V${top}H${right}V${ground}Z`);
  }

  const rows = floors ?? 0;
  const storey = (ground - eaves) / Math.max(1, rows);
  if (storey >= 5) {
    for (let row = 0; row < rows; row++) {
      for (const column of [0.18, 0.58]) {
        parts.push(
          svg('rect', {
            class: 'window',
            x: left + width * column,
            y: eaves + storey * (row + 0.28),
            width: width * 0.24,
            height: storey * 0.5,
          }),
        );
      }
    }
  }

  const person = 1.75 * scale;
  const head = person * 0.13;
  parts.push(
    svg('line', { class: 'ground', x1: 2, x2: 87, y1: ground, y2: ground }),
    svg('circle', { class: 'person', cx: 15, cy: ground - person + head, r: head }),
    svg('rect', {
      class: 'person',
      x: 15 - person * 0.15,
      y: ground - person * 0.7,
      width: person * 0.3,
      height: person * 0.7,
      rx: person * 0.12,
    }),
  );
  return parts;
}
