import type { Map } from 'maplibre-gl';
import type { BuildingCollection } from '../data/buildings';
import type { Landmark } from '../data/landmarks';
import { riseAtProgress, riseStartProgress, type RiseTiming } from '../time/rise';
import { highestPoint, type Shapes } from './shapes';
import { toScreen } from './shapes-layer';

/** Pixels between a roof and its name. */
const POLE = 18;
/** Pixels that names keep from each other. */
const GAP = 4;

export interface LandmarkNames {
  /** Shows the names of the landmarks that stand in a given year. */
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
 * Puts the name of each landmark above its roof. The names rise with their
 * building, and one that would cover a better known name stays away.
 */
export function addLandmarkNames(
  map: Map,
  { features }: BuildingCollection,
  landmarks: Landmark[],
  timing: RiseTiming,
  shapes: Shapes | null,
): LandmarkNames {
  const container = map.getContainer();
  let tapped: (id: string, point: { x: number; y: number }) => void = () => {};
  let now = 0;

  const names = landmarks.flatMap(({ name, ids }) => {
    const id = ids[0]!;
    const feature = features.find(({ properties }) => properties.id === id);
    if (!feature) return [];
    const { geometry, properties } = feature;
    const { year, height } = properties;
    const corners =
      geometry.type === 'Polygon' ? geometry.coordinates.flat() : geometry.coordinates.flat(2);
    const middle = (axis: 0 | 1) => {
      const values = corners.map((corner) => corner[axis]!);
      return (Math.min(...values) + Math.max(...values)) / 2;
    };
    const top = shapes && highestPoint(shapes, id);

    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'landmark';
    element.textContent = name;
    element.style.setProperty('--pole', `${POLE}px`);
    element.hidden = true;
    container.append(element);
    const mark = {
      element,
      origin: top ? shapes.origin : ([middle(0), middle(1)] as [number, number]),
      // Metres east, north and up of the origin.
      spot: top ?? ([0, 0, height] as const),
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
    for (const mark of names) {
      const { element, origin, spot, start } = mark;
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
    id: 'landmark-names',
    type: 'custom',
    render: (_, { defaultProjectionData }) => place(defaultProjectionData.mainMatrix),
  });

  return {
    show(year) {
      const progress = timing.pacing.progressAt(year);
      if (progress === now) return;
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
