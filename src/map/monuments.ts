import type { Map } from "maplibre-gl";
import type { Overview } from "../data/overview";
import type { Monument } from "../data/monuments";
import { riseStart, type RiseTiming } from "../time/rise";
import type { BuildingsView } from "./buildings-layer";
import { pixelsPerMetre } from "./projection";
import { ROOF, type Shapes } from "./shapes";
import { createShapesLayer } from "./shapes-layer";

const STEP_ACROSS = 0.02;
const STEP_UP = 0.01;
const PLAIN_WALL = 0;
/** Corners of a full circle. So many that no ink is drawn between two sides. */
const SIDES = 48;
/** Pixels from a monument that still count as a tap on it. */
const FINGER = 12;

type Corner = [east: number, north: number, up: number];

export interface MonumentsView extends BuildingsView {
  /** The monument under a tap, if it already stands. */
  pick(point: { x: number; y: number }, year: number): Monument | null;
}

/** Draws the monuments in the same way as the buildings, but in a layer of their own. */
export function addMonuments(
  map: Map,
  monuments: Monument[],
  timing: RiseTiming,
): MonumentsView {
  const shapes = new globalThis.Map(
    monuments.map((monument) => [monument.name, monumentShapes(monument)]),
  );
  const overview: Overview = {
    buildings: {
      type: "FeatureCollection",
      features: monuments.map(({ name, at, from, height }) => ({
        type: "Feature",
        properties: {
          id: name,
          year: from,
          yearKnown: true,
          height,
          heightEstimated: false,
          floors: null,
          roof: null,
          use: [],
        },
        geometry: { type: "Point", coordinates: at } as never,
      })),
    },
    // Each has a square to itself. The shape is here already, so nothing needs loading.
    squares: monuments.map(({ name, at }, first) => ({
      key: name,
      origin: at,
      first,
      count: 1,
    })),
    tops: Float32Array.from(monuments, ({ height }) => height),
    peaks: {},
  };
  const store = {
    canLoad: () => true,
    load: async (key: string) => shapes.get(key)!,
  };
  const { layer, setNow, select, simplify } = createShapesLayer(
    "monument-shapes",
    map,
    overview,
    store,
    ([only]) => shapes.get(only!.properties.id)!,
    timing,
  );
  map.addLayer(layer);

  return {
    show: (year) => setNow(timing.pacing.progressAt(year)),
    select,
    simplify,
    pick(point, year) {
      const { lat } = map.getCenter();
      const upright =
        pixelsPerMetre(map.getZoom(), lat) *
        Math.sin((map.getPitch() * Math.PI) / 180);
      return (
        monuments.find(({ name, at, from, height }) => {
          if (riseStart(name, from) > year) return false;
          const foot = map.project(at);
          const up = Math.min(Math.max(0, foot.y - point.y), height * upright);
          return Math.hypot(point.x - foot.x, point.y - foot.y + up) < FINGER;
        }) ?? null
      );
    },
  };
}

/** Walls and tops of one monument, in the form of a square with one building. */
export function monumentShapes({ name, at, parts }: Monument): Shapes {
  const corners: Corner[] = [];
  const triangles: number[] = [];
  const surfaces: [corners: number, triangles: number, kind: number][] = [];
  /** Four corners, anticlockwise from outside. Two may meet in a point at the top. */
  const face = (list: [Corner, Corner, Corner, Corner], kind: number) => {
    const pointed = list[2].every((value, axis) => value === list[3][axis]);
    corners.push(...list);
    triangles.push(0, 1, 2, ...(pointed ? [] : [0, 2, 3]));
    surfaces.push([4, pointed ? 1 : 2, kind]);
  };
  const around = (
    degrees: number,
    radius: number,
    up: number,
    [east, north] = [0, 0],
  ): Corner => {
    const angle = (degrees * Math.PI) / 180;
    return [
      Math.round((east! + Math.cos(angle) * radius) / STEP_ACROSS),
      Math.round((north! + Math.sin(angle) * radius) / STEP_ACROSS),
      Math.round(up / STEP_UP),
    ];
  };

  for (const part of parts) {
    if ("profile" in part) {
      part.profile.slice(1).forEach(([radius, up], i) => {
        const [below, low] = part.profile[i]!;
        for (let side = 0; side < SIDES; side++) {
          const [a, b] = [side, side + 1].map(
            (n) => ((n % SIDES) / SIDES) * 360,
          ) as [number, number];
          face(
            [
              around(a, below, low, part.at),
              around(b, below, low, part.at),
              around(b, radius, up, part.at),
              around(a, radius, up, part.at),
            ],
            up === low ? ROOF : PLAIN_WALL,
          );
        }
      });
      continue;
    }
    const { arc, bottom, top } = part;
    const [inner, outer] = [
      arc.radius - arc.thick / 2,
      arc.radius + arc.thick / 2,
    ];
    const count = Math.ceil(((arc.to - arc.from) / 360) * SIDES);
    const angle = (n: number) => arc.from + ((arc.to - arc.from) * n) / count;
    /** Upright, seen from its right-hand side when walking from a to b. */
    const wall = (a: [number, number], b: [number, number]) =>
      face(
        [
          around(...a, bottom),
          around(...b, bottom),
          around(...b, top),
          around(...a, top),
        ],
        PLAIN_WALL,
      );
    for (let n = 0; n < count; n++) {
      const [a, b] = [angle(n), angle(n + 1)];
      wall([a, outer], [b, outer]);
      wall([b, inner], [a, inner]);
      face(
        [
          around(a, outer, top),
          around(b, outer, top),
          around(b, inner, top),
          around(a, inner, top),
        ],
        ROOF,
      );
    }
    wall([arc.from, inner], [arc.from, outer]);
    wall([arc.to, outer], [arc.to, inner]);
  }

  return {
    origin: at,
    stepAcross: STEP_ACROSS,
    stepUp: STEP_UP,
    ids: [name],
    tops: [Math.max(...corners.map(([, , up]) => up))],
    corners: Int16Array.from(
      [0, 1, 2].flatMap((axis) => corners.map((corner) => corner[axis]!)),
    ),
    surfaces: Uint16Array.from([
      ...[0, 1, 2].flatMap((column) =>
        surfaces.map((surface) => surface[column]!),
      ),
      ...surfaces.map(() => 0),
    ]),
    triangles: Uint16Array.from(triangles),
    facades: new Int16Array(0),
  };
}
