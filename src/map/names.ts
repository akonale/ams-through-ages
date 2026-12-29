import type { Map } from 'maplibre-gl';
import { landmarkOf, type Landmark } from '../data/landmarks';
import type { District } from '../data/districts';
import { isMonument } from '../data/monuments';
import type { Overview } from '../data/overview';
import type { Places } from '../data/places';
import { riseAtProgress, riseStartProgress, type RiseTiming } from '../time/rise';
import { toScreen } from './projection';

/** Pixels between a roof and its name. */
const POLE = 18;
/** Pixels that names keep from each other, so the map stays calm. */
const GAP = 10;
/** Pixels that a name keeps from the side of the screen. */
const EDGE = 6;
/** Pixels a pointer may slip and still tap a name. Further than that, it drags the map. */
const SLIP = 4;

/** From which zoom names show, by the rank of the landmark. Rank 4 is a café, church and so on of today. */
const FROM_ZOOM = [0, 0, 14.2, 15.4, 17.4];
const PLACE_RANK = 4;

export interface Names {
  /** Shows the names that belong to a given year. */
  show(year: number): void;
  onTap(listener: (tapped: string | District, point: Point) => void): void;
}

interface Point {
  x: number;
  y: number;
}

interface Mark {
  element: HTMLButtonElement;
  rank: number;
  /** Longitude and latitude, and metres above the ground. */
  origin: [number, number];
  top: number;
  /** Playback progress at which it appears. */
  start: number;
  /** Letters do not change, so measuring once is enough. */
  size: { width: number; height: number } | null;
  point: Point;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Puts names above roofs. Landmarks have theirs from the year they rise, the best
 * known from any distance and the others from closer by. Today's
 * cafés, churches and so on show it only from close by, when time has reached
 * today. A name that would cover a better known one stays away.
 */
export function addNames(
  map: Map,
  { buildings: { features }, tops, peaks }: Overview,
  landmarks: Landmark[],
  districts: District[],
  places: Places,
  timing: RiseTiming,
  endYear: number,
): Names {
  // Inside the canvas container, so the map still zooms and drags under a name.
  const container = map.getCanvasContainer();
  let tapped: Parameters<Names['onTap']>[0] = () => {};
  let now = 0;
  let today = false;
  const byId = new globalThis.Map(features.map((feature, i) => [feature.properties.id, { ...feature, top: tops[i]! }]));
  const wanted = [
    ...landmarks.map(({ name, ids, rank }) => ({ name, id: ids[0]!, rank })),
    ...Object.entries(places)
      .filter(([id]) => !landmarkOf(id))
      .map(([id, [first]]) => ({ name: first![0], id, rank: PLACE_RANK })),
  ];

  function createMark(
    name: string,
    style: string,
    target: string | District,
    place: Pick<Mark, 'rank' | 'origin' | 'top' | 'start'>,
  ): Mark {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = `place-name ${style}`;
    element.textContent = name;
    element.style.setProperty('--pole', `${POLE}px`);
    element.hidden = true;
    container.append(element);
    const mark: Mark = { ...place, element, size: null, point: { x: 0, y: 0 } };
    let pressed: Point | null = null;
    element.addEventListener('pointerdown', ({ clientX, clientY }) => {
      pressed = { x: clientX, y: clientY };
    });
    element.addEventListener('click', (event) => {
      // Otherwise the map would also open the building behind the name.
      event.stopPropagation();
      const dragged =
        event.detail > 0 &&
        pressed !== null &&
        Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > SLIP;
      if (!dragged) tapped(target, mark.point);
    });
    return mark;
  }

  const buildingNames = wanted.flatMap(({ name, id, rank }) => {
    const landmark = rank < PLACE_RANK;
    const feature = byId.get(id);
    if (!feature) return [];
    const { geometry, properties, top } = feature;
    const { year } = properties;
    const corners =
      geometry.type === 'Polygon' ? geometry.coordinates.flat() : geometry.coordinates.flat(2);
    const middle = (axis: 0 | 1) => {
      const values = corners.map((corner) => corner[axis]!);
      return (Math.min(...values) + Math.max(...values)) / 2;
    };
    // A tower can stand at one end. An ordinary house gets its name in the middle.
    const peak = landmark ? peaks[id] : undefined;

    return [
      createMark(name, landmark ? '' : 'small', id, {
        rank,
        origin: peak ?? [middle(0), middle(1)],
        top,
        start: year === null ? -Infinity : riseStartProgress(id, year, timing),
      }),
    ];
  });
  const districtNames = districts.map((district) =>
    isMonument(district)
      ? createMark(district.name, '', district, {
          rank: district.rank,
          origin: district.at,
          top: district.height,
          start: riseStartProgress(district.name, district.from, timing),
        })
      : createMark(district.name, 'district', district, {
          rank: district.rank,
          origin: district.at,
          top: 0,
          start: district.from <= timing.startYear ? -Infinity : timing.pacing.progressAt(district.from),
        }),
  );
  // The first to claim a spot keeps it. In a rank, districts go before buildings.
  const names = [...districtNames, ...buildingNames].sort((a, b) => a.rank - b.rank);

  function place(matrix: ArrayLike<number>): void {
    const { clientWidth, clientHeight } = map.getContainer();
    const taken: Box[] = [];
    const zoom = map.getZoom();
    for (const mark of names) {
      const { element, rank, origin, start } = mark;
      if (zoom < FROM_ZOOM[rank]! || (rank === PLACE_RANK && !today)) {
        element.hidden = true;
        continue;
      }
      const amount = riseAtProgress(start, now, timing.duration);
      const m = toScreen(matrix, origin);
      const roof = mark.top * amount;
      const depth = m[11]! * roof + m[15]!;
      const across = (m[8]! * roof + m[12]!) / depth;
      const up = (m[9]! * roof + m[13]!) / depth;
      const inView = amount > 0 && depth > 0 && Math.abs(across) < 1 && Math.abs(up) < 1;
      element.hidden = !inView;
      if (!inView) continue;

      mark.size ??= { width: element.offsetWidth, height: element.offsetHeight };
      const { width, height } = mark.size;
      mark.point = { x: ((across + 1) / 2) * clientWidth, y: ((1 - up) / 2) * clientHeight };
      const centred = mark.point.x - width / 2;
      const left = Math.max(EDGE, Math.min(clientWidth - EDGE - width, centred));
      const top = mark.point.y - POLE - height;
      const box = { left, top, right: left + width, bottom: top + height };
      if (taken.some((other) => overlaps(box, other))) {
        element.hidden = true;
        continue;
      }
      taken.push(box);
      // The pole stays on the roof when the name moves in from the side.
      element.style.setProperty('--pole-at', `${(mark.point.x - left).toFixed(1)}px`);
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
