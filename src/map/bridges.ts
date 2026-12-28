import type { Bridge } from '../data/canals';

type Point = [number, number];
type Color = [number, number, number];

/**
 * Outline and piers are measured. The register has no heights, so these are
 * chosen to look like an Amsterdam canal bridge. All in metres.
 */
const HEIGHTS = {
  /** The road where the bridge leaves the bank, above the street around it. */
  bank: 1.1,
  /** Extra height in the middle: this share of the length, within limits. */
  humpShare: 0.045,
  hump: [0.4, 1.3],
  /** Stone and road above the highest point of an arch. */
  crown: 0.45,
  rim: 0.28,
  railing: 1.05,
} as const;
/** Length of the slope from the street up to the bridge. */
const SLOPE = 6;
const PIER = 1.1;
const BANK = 0.7;
/** Points along each arch. */
const ARCH_STEPS = 12;
/** Share of the width taken by the pavement on each side. */
const PAVEMENT = 0.22;

const COLORS = {
  brick: [0.71, 0.42, 0.33],
  stone: [0.97, 0.92, 0.82],
  road: [0.79, 0.68, 0.6],
  pavement: [0.9, 0.84, 0.76],
  under: [0.24, 0.36, 0.38],
  railing: [0.09, 0.27, 0.27],
} satisfies Record<string, Color>;

/** Numbers per corner: place (3), normal (3), colour (3), start, mist. */
export const BRIDGE_STRIDE = 11;

export interface BridgeMesh {
  solid: Float32Array;
  /** Drawn see-through, after everything solid. */
  railings: Float32Array;
}

export interface PlacedBridge {
  /** Sides in metres east and north of one origin. */
  left: Point[];
  right: Point[];
  piers: number[];
  /** Moment it appears, as playback progress. */
  start: number;
  /** 0 is clear, 1 is lost in the mist. */
  mist: number;
}

/** Height of the road at a place along the bridge, from 0 to 1. */
export function roadHeight(at: number, length: number): number {
  const [least, most] = HEIGHTS.hump;
  const hump = Math.min(most, Math.max(least, length * HEIGHTS.humpShare));
  return HEIGHTS.bank + hump * (1 - (2 * at - 1) ** 2);
}

/** The openings between banks and piers, each as [from, to] along the bridge. */
export function openings(piers: Bridge['piers'], length: number): [number, number][] {
  const edges = [
    BANK / length,
    ...piers.flatMap((at) => [at - PIER / 2 / length, at + PIER / 2 / length]),
    1 - BANK / length,
  ];
  const found: [number, number][] = [];
  for (let i = 0; i < edges.length; i += 2) {
    if (edges[i + 1]! > edges[i]!) found.push([edges[i]!, edges[i + 1]!]);
  }
  return found;
}

export function buildBridges(bridges: PlacedBridge[]): BridgeMesh {
  const solid: number[] = [];
  const railings: number[] = [];
  for (const bridge of bridges) addBridge(bridge, solid, railings);
  return { solid: new Float32Array(solid), railings: new Float32Array(railings) };
}

type Corner = [number, number, number];

function addBridge(bridge: PlacedBridge, solid: number[], railings: number[]): void {
  const { left, right, piers, start, mist } = bridge;
  const length = (distance(left[0]!, left.at(-1)!) + distance(right[0]!, right.at(-1)!)) / 2;

  const quad = (into: number[], color: Color, a: Corner, b: Corner, c: Corner, d: Corner) => {
    const normal = normalOf(a, b, d);
    for (const corner of [a, b, c, a, c, d]) into.push(...corner, ...normal, ...color, start, mist);
  };
  const up = ([x, y]: Point, z: number): Corner => [x, y, z];

  // Places along the bridge, with the underside there. An arch starts at the water.
  const arches = openings(piers, length);
  const columns: { at: number; under: number }[] = [{ at: 0, under: 0 }];
  for (const [from, to] of arches) {
    const top = roadHeight((from + to) / 2, length) - HEIGHTS.crown;
    for (let i = 0; i <= ARCH_STEPS; i++) {
      // Closer together near the piers, where the arch is steep.
      const across = -Math.cos((i / ARCH_STEPS) * Math.PI);
      const at = (from + to) / 2 + (across * (to - from)) / 2;
      const under = Math.min(
        top * Math.sqrt(Math.max(0, 1 - across ** 2)),
        roadHeight(at, length) - HEIGHTS.crown / 2,
      );
      columns.push({ at, under });
    }
  }
  columns.push({ at: 1, under: 0 });

  const rows = columns.map(({ at, under }) => ({
    under,
    road: roadHeight(at, length),
    left: along(left, at),
    right: along(right, at),
  }));
  const first = rows[0]!;
  const last = rows.at(-1)!;
  const before = slopeEnd(first, rows[1]!);
  const after = slopeEnd(last, rows.at(-2)!);

  const road = (a: typeof first, b: typeof first) => {
    const strips: [number, number, Color][] = [
      [0, PAVEMENT, COLORS.pavement],
      [PAVEMENT, 1 - PAVEMENT, COLORS.road],
      [1 - PAVEMENT, 1, COLORS.pavement],
    ];
    for (const [from, to, color] of strips) {
      quad(
        solid,
        color,
        up(mix(a.left, a.right, to), a.road),
        up(mix(b.left, b.right, to), b.road),
        up(mix(b.left, b.right, from), b.road),
        up(mix(a.left, a.right, from), a.road),
      );
    }
  };
  const side = (a: typeof first, b: typeof first, hand: 'left' | 'right', railing: boolean) => {
    // Turn the wall so that it faces away from the bridge.
    const [p, q] = hand === 'left' ? [b, a] : [a, b];
    const wall = (color: Color, low: (r: typeof first) => number, high: (r: typeof first) => number) =>
      [color, up(p[hand], low(p)), up(q[hand], low(q)), up(q[hand], high(q)), up(p[hand], high(p))] as const;
    const rim = ({ road, under }: typeof first) => Math.max(under, road - HEIGHTS.rim);
    quad(solid, ...wall(COLORS.brick, (r) => Math.min(r.under, rim(r)), rim));
    quad(solid, ...wall(COLORS.stone, rim, (r) => r.road + 0.1));
    if (!railing) return;
    const top = HEIGHTS.railing;
    quad(railings, ...wall(COLORS.railing, (r) => r.road + 0.1, (r) => r.road + top));
    quad(solid, ...wall(COLORS.railing, (r) => r.road + top, (r) => r.road + top + 0.14));
  };

  const all = [before, ...rows, after];
  for (let i = 1; i < all.length; i++) {
    const [a, b] = [all[i - 1]!, all[i]!];
    const onBridge = i > 1 && i < all.length - 1;
    road(a, b);
    side(a, b, 'left', onBridge);
    side(a, b, 'right', onBridge);
    if (a.under > 0 || b.under > 0) {
      quad(
        solid,
        COLORS.under,
        up(a.left, a.under),
        up(b.left, b.under),
        up(b.right, b.under),
        up(a.right, a.under),
      );
    }
  }
}

interface Row {
  under: number;
  road: number;
  left: Point;
  right: Point;
}

/** Where the slope from the street begins, straight on from the end of the bridge. */
function slopeEnd(end: Row, next: Row): Row {
  const from = mix(next.left, next.right, 0.5);
  const to = mix(end.left, end.right, 0.5);
  const scale = SLOPE / (distance(from, to) || 1);
  const step: Point = [(to[0] - from[0]) * scale, (to[1] - from[1]) * scale];
  const move = ([x, y]: Point): Point => [x + step[0], y + step[1]];
  return { under: 0, road: 0, left: move(end.left), right: move(end.right) };
}

function along(line: Point[], at: number): Point {
  const place = at * (line.length - 1);
  const i = Math.min(line.length - 2, Math.floor(place));
  return mix(line[i]!, line[i + 1]!, place - i);
}

function mix(a: Point, b: Point, share: number): Point {
  return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
}

function distance(a: Point, b: Point): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function normalOf(a: Corner, b: Corner, d: Corner): Corner {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  const n: Corner = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const size = Math.hypot(...n) || 1;
  return [n[0] / size, n[1] / size, n[2] / size];
}
