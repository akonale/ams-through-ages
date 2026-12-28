import type { Position } from 'geojson';
import type { BuildingCollection } from '../data/buildings';

type Point = [number, number];

/** The part of the map that has building data. */
export interface Area {
  /** The same place if it is inside the area, otherwise the closest place on its edge. */
  nearest(lngLat: Point): Point;
  /** The outline, moved outwards by some metres, as a closed ring. */
  outline(metres: number): Point[];
}

const METRES_PER_DEGREE = 111_320;
const CORNERS_PER_CIRCLE = 16;

/** Wraps the buildings in the smallest outline without dents. */
export function createArea({ features }: BuildingCollection): Area {
  const corners = features.flatMap(({ geometry }): Position[] =>
    geometry.type === 'Polygon' ? geometry.coordinates.flat() : geometry.coordinates.flat(2),
  );
  const [lng0, lat0] = (corners[0] ?? [0, 0]) as Point;
  const perLng = METRES_PER_DEGREE * Math.cos((lat0 * Math.PI) / 180);
  const toMetres = ([lng, lat]: Position): Point => [
    (lng! - lng0) * perLng,
    (lat! - lat0) * METRES_PER_DEGREE,
  ];
  const toLngLat = ([x, y]: Point): Point => [lng0 + x / perLng, lat0 + y / METRES_PER_DEGREE];
  const hull = convexHull(corners.map(toMetres));

  return {
    nearest(lngLat) {
      const point = toMetres(lngLat);
      if (contains(hull, point)) return lngLat;
      let best = point;
      let bestDistance = Infinity;
      hull.forEach((a, i) => {
        const candidate = nearestOnLine(point, a, hull[(i + 1) % hull.length]!);
        const distance = Math.hypot(candidate[0] - point[0], candidate[1] - point[1]);
        if (distance >= bestDistance) return;
        best = candidate;
        bestDistance = distance;
      });
      return toLngLat(best);
    },
    outline(metres) {
      const wider = convexHull(
        hull.flatMap(([x, y]) =>
          Array.from({ length: CORNERS_PER_CIRCLE }, (_, i): Point => {
            const angle = (i / CORNERS_PER_CIRCLE) * 2 * Math.PI;
            return [x + metres * Math.cos(angle), y + metres * Math.sin(angle)];
          }),
        ),
      ).map(toLngLat);
      return [...wider, wider[0]!];
    },
  };
}

/** Positive when a, b, c turn anticlockwise. */
function turn(a: Point, b: Point, c: Point): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** Andrew's monotone chain. Returns the corners anticlockwise. */
function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (ordered: Point[]) => {
    const chain: Point[] = [];
    for (const point of ordered) {
      while (chain.length > 1 && turn(chain.at(-2)!, chain.at(-1)!, point) <= 0) chain.pop();
      chain.push(point);
    }
    return chain.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

function contains(hull: Point[], point: Point): boolean {
  return hull.every((a, i) => turn(a, hull[(i + 1) % hull.length]!, point) >= 0);
}

function nearestOnLine(point: Point, a: Point, b: Point): Point {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const along = ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1);
  const share = Math.min(1, Math.max(0, along));
  return [a[0] + share * dx, a[1] + share * dy];
}
