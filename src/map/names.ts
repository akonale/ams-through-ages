import type { Map } from 'maplibre-gl';
import type { BuildingCollection } from '../data/buildings';
import { landmarkOf, type Landmark } from '../data/landmarks';
import type { Places } from '../data/places';
import { riseAtProgress, riseStartProgress, type RiseTiming } from '../time/rise';
import { highestPoint, type Shapes } from './shapes';
import { toScreen } from './shapes-layer';

/** Pixels between a roof and its name. */
const POLE = 18;
/** Pixels that names keep from each other. */
const GAP = 4;

/** Closer than the opening view, so the names of cafés reward a look around. */
const PLACES_FROM_ZOOM = 17.4;

export interface Names {
  /** Shows the names that belong to a given year. */
  show(year: number): void;
  onTap(listener: (id: string, point: { x: number; y: number }) => void): void;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Puts names above roofs. Landmarks have theirs from the year they rise. Today's
 * cafés, churches and so on show it only from close by, when time has reached
 * today. A name that would cover a better known one stays away.
 */
export function addNames(
  map: Map,
  { features }: BuildingCollection,
  landmarks: Landmark[],
  places: Places,
  timing: RiseTiming,
  shapes: Shapes | null,
  endYear: number,
): Names {
  const container = map.getContainer();
  let tapped: (id: string, point: { x: number; y: number }) => void = () => {};
  let now = 0;
  let today = false;
  const byId = new globalThis.Map(features.map((feature) => [feature.properties.id, feature]));
  const wanted = [
    ...landmarks.map(({ name, ids }) => ({ name, id: ids[0]!, landmark: true })),
    ...Object.entries(places)
      .filter(([id]) => !landmarkOf(id))
      .map(([id, [first]]) => ({ name: first![0], id, landmark: false })),
  ];

  const names = wanted.flatMap(({ name, id, landmark }) => {
    const feature = byId.get(id);
    if (!feature) return [];
    const { geometry, properties } = feature;
    const { year, height } = properties;
    const corners =
      geometry.type === 'Polygon' ? geometry.coordinates.flat() : geometry.coordinates.flat(2);
    const middle = (axis: 0 | 1) => {
      const values = corners.map((corner) => corner[axis]!);
      return (Math.min(...values) + Math.max(...values)) / 2;
    };
    // A tower can stand at one end. An ordinary house gets its name in the middle.
    const top = landmark && shapes ? highestPoint(shapes, id) : null;
    const number = shapes ? shapes.ids.indexOf(id) : -1;
    const roof = shapes && number >= 0 ? shapes.tops[number]! * shapes.stepUp : height;

    const element = document.createElement('button');
    element.type = 'button';
    element.className = landmark ? 'place-name' : 'place-name small';
    element.textContent = name;
    element.style.setProperty('--pole', `${POLE}px`);
    element.hidden = true;
    container.append(element);
    const mark = {
      element,
      landmark,
      origin: top ? shapes!.origin : ([middle(0), middle(1)] as [number, number]),
      // Metres east, north and up of the origin.
      spot: top ?? ([0, 0, roof] as const),
      start: year === null ? -Infinity : riseStartProgress(id, year, timing),
      // Letters do not change, so measuring once is enough.
      size: null as { width: number; height: number } | null,
      point: { x: 0, y: 0 },
    };
    element.addEventListener('click', () => tapped(id, mark.point));
    return [mark];
  });

  function place(matrix: ArrayLike<number>): void {
    const { clientWidth, clientHeight } = container;
    const taken: Box[] = [];
    const close = today && map.getZoom() >= PLACES_FROM_ZOOM;
    for (const mark of names) {
      const { element, landmark, origin, spot, start } = mark;
      if (!landmark && !close) {
        element.hidden = true;
        continue;
      }
      const amount = riseAtProgress(start, now, timing.duration);
      const m = toScreen(matrix, origin);
      const [x, y, z] = [spot[0], spot[1], spot[2] * amount];
      const depth = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
      const across = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / depth;
      const up = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / depth;
      const inView = amount > 0 && depth > 0 && Math.abs(across) < 1 && Math.abs(up) < 1;
      element.hidden = !inView;
      if (!inView) continue;

      mark.size ??= { width: element.offsetWidth, height: element.offsetHeight };
      const { width, height } = mark.size;
      mark.point = { x: ((across + 1) / 2) * clientWidth, y: ((1 - up) / 2) * clientHeight };
      const left = mark.point.x - width / 2;
      const top = mark.point.y - POLE - height;
      const box = { left, top, right: left + width, bottom: top + height };
      if (taken.some((other) => overlaps(box, other))) {
        element.hidden = true;
        continue;
      }
      taken.push(box);
      element.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
    }
  }

  // Draws nothing, but the map tells it where everything is in this very frame.
  map.addLayer({
    id: 'names',
    type: 'custom',
    render: (_, { defaultProjectionData }) => place(defaultProjectionData.mainMatrix),
  });

  return {
    show(year) {
      const progress = timing.pacing.progressAt(year);
      if (progress === now) return;
      today = year >= endYear;
      now = progress;
      map.triggerRepaint();
    },
    onTap(listener) {
      tapped = listener;
    },
  };
}

function overlaps(a: Box, b: Box): boolean {
  return (
    a.left < b.right + GAP && b.left < a.right + GAP && a.top < b.bottom + GAP && b.top < a.bottom + GAP
  );
}
