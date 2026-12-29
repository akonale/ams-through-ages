type Point = [number, number];

/** The part of the map that has building data. */
export interface Area {
  /** The same place if it is inside the area, otherwise the closest place on its edge. */
  nearest(lngLat: Point): Point;
  /** Closed rings around the buildings: the edge itself, then wider and wider ones. */
  edges: Point[][];
}

const METRES_PER_DEGREE = 111_320;

/** Reads config/area.json: metres outside the buildings to a ring of longitude/latitude points. */
export function createArea(rings: Record<string, number[][]>): Area {
  const edges = Object.keys(rings)
    .sort((a, b) => Number(a) - Number(b))
    .map((metres) => rings[metres] as Point[]);
  const [lng0, lat0] = edges[0]![0]!;
  const perLng = METRES_PER_DEGREE * Math.cos((lat0 * Math.PI) / 180);
  const toMetres = ([lng, lat]: Point): Point => [
    (lng - lng0) * perLng,
    (lat - lat0) * METRES_PER_DEGREE,
  ];
  const toLngLat = ([x, y]: Point): Point => [lng0 + x / perLng, lat0 + y / METRES_PER_DEGREE];
  const edge = edges[0]!.map(toMetres);

  return {
    edges,
    nearest(lngLat) {
      const point = toMetres(lngLat);
      if (contains(edge, point)) return lngLat;
      let best = point;
      let bestDistance = Infinity;
      for (let i = 1; i < edge.length; i++) {
        const candidate = nearestOnLine(point, edge[i - 1]!, edge[i]!);
        const distance = Math.hypot(candidate[0] - point[0], candidate[1] - point[1]);
        if (distance >= bestDistance) continue;
        best = candidate;
        bestDistance = distance;
      }
      return toLngLat(best);
    },
  };
}

/** Counts how often a line to the east crosses the ring, so dents in it are fine. */
function contains(ring: Point[], [x, y]: Point): boolean {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1]!;
    const [bx, by] = ring[i]!;
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  }
  return inside;
}

function nearestOnLine(point: Point, a: Point, b: Point): Point {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const along = ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1);
  const share = Math.min(1, Math.max(0, along));
  return [a[0] + share * dx, a[1] + share * dy];
}
