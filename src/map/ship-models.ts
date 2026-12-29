import type { ShipType } from '../data/ships';

type Corner = [number, number, number];
type Color = [number, number, number];

/** Numbers per corner: place (3), normal (3), colour (3), opacity. */
export const SHIP_STRIDE = 10;

/** In metres, typical for the kind of ship. `open` ships sail on the IJ, the others under bridges. */
export const SHIP_SIZES: Record<ShipType, { length: number; beam: number; open: boolean }> = {
  threemaster: { length: 40, beam: 9, open: true },
  tjalk: { length: 20, beam: 5, open: true },
  paddler: { length: 38, beam: 6, open: true },
  steamer: { length: 60, beam: 9, open: true },
  motorbarge: { length: 60, beam: 7, open: true },
  ferry: { length: 34, beam: 9, open: true },
  towbarge: { length: 14, beam: 3, open: false },
  barge: { length: 17, beam: 4.2, open: false },
  tourboat: { length: 19, beam: 4.2, open: false },
};

const COLORS = {
  oak: [0.5, 0.33, 0.24],
  tar: [0.27, 0.19, 0.2],
  deck: [0.83, 0.68, 0.48],
  sail: [0.99, 0.96, 0.87],
  tan: [0.78, 0.46, 0.3],
  ochre: [0.89, 0.68, 0.33],
  green: [0.36, 0.5, 0.42],
  red: [0.72, 0.3, 0.25],
  white: [0.98, 0.96, 0.91],
  blue: [0.27, 0.44, 0.55],
  glass: [0.6, 0.76, 0.78],
  iron: [0.3, 0.28, 0.32],
  foam: [0.96, 0.98, 0.94],
} satisfies Record<string, Color>;

/** Light on a sail is the same from both sides. */
const SAIL_LIGHT: Corner = [-0.35, -0.3, 0.6];

/** Draws simple solids into one list of triangles. x is ahead, y is to the left. */
class Model {
  readonly corners: number[] = [];

  quad(color: Color, a: Corner, b: Corner, c: Corner, d: Corner, normal = normalOf(a, b, d), opacity = 1) {
    for (const corner of [a, b, c, a, c, d]) this.corners.push(...corner, ...normal, ...color, opacity);
  }

  box(color: Color, x: [number, number], width: number, z: [number, number], top = color, y = 0) {
    const [l, r] = [y + width / 2, y - width / 2];
    const at = (px: number, py: number, pz: number): Corner => [px, py, pz];
    const [x0, x1] = x;
    const [z0, z1] = z;
    this.quad(top, at(x0, r, z1), at(x1, r, z1), at(x1, l, z1), at(x0, l, z1), [0, 0, 1]);
    this.quad(color, at(x0, r, z0), at(x1, r, z0), at(x1, r, z1), at(x0, r, z1), [0, -1, 0]);
    this.quad(color, at(x1, l, z0), at(x0, l, z0), at(x0, l, z1), at(x1, l, z1), [0, 1, 0]);
    this.quad(color, at(x1, r, z0), at(x1, l, z0), at(x1, l, z1), at(x1, r, z1), [1, 0, 0]);
    this.quad(color, at(x0, l, z0), at(x0, r, z0), at(x0, r, z1), at(x0, l, z1), [-1, 0, 0]);
  }

  /** `ribs` run from stern to bow: place along the ship, half its width, height of the side. */
  hull(side: Color, rim: Color, deck: Color, ribs: [number, number, number][]) {
    for (let i = 1; i < ribs.length; i++) {
      const [x0, w0, h0] = ribs[i - 1]!;
      const [x1, w1, h1] = ribs[i]!;
      this.quad(deck, [x0, -w0, h0 * 0.86], [x1, -w1, h1 * 0.86], [x1, w1, h1 * 0.86], [x0, w0, h0 * 0.86], [0, 0, 1]);
      for (const hand of [-1, 1]) {
        const wall = (color: Color, low: number, high: number) => {
          const p: Corner[] = [
            [x0, hand * w0 * (0.8 + 0.2 * low), h0 * low],
            [x1, hand * w1 * (0.8 + 0.2 * low), h1 * low],
            [x1, hand * w1 * (0.8 + 0.2 * high), h1 * high],
            [x0, hand * w0 * (0.8 + 0.2 * high), h0 * high],
          ];
          const [a, b, c, d] = hand < 0 ? p : [p[1]!, p[0]!, p[3]!, p[2]!];
          this.quad(color, a!, b!, c!, d!);
        };
        wall(side, 0, 0.7);
        wall(rim, 0.7, 1);
      }
    }
    const [x, w, h] = ribs[0]!;
    this.quad(side, [x, w * 0.8, 0], [x, -w * 0.8, 0], [x, -w, h], [x, w, h], [-1, 0, 0]);
  }

  mast(x: number, height: number, thick = 0.5) {
    this.box(COLORS.tar, [x - thick / 2, x + thick / 2], thick, [0, height]);
  }

  /** A square sail across the ship, blown forward. */
  squareSail(x: number, width: number, low: number, high: number) {
    const belly = 0.16 * (high - low);
    const mid = low + (high - low) * 0.45;
    const [w, narrow] = [width / 2, (width / 2) * 0.82];
    this.quad(COLORS.sail, [x, -w, low], [x, w, low], [x + belly, w * 0.94, mid], [x + belly, -w * 0.94, mid], SAIL_LIGHT);
    this.quad(COLORS.sail, [x + belly, -w * 0.94, mid], [x + belly, w * 0.94, mid], [x, narrow, high], [x, -narrow, high], SAIL_LIGHT);
  }

  /** A sail along the ship, given by its four corners as [x, z], swung out by `out`. */
  sail(color: Color, corners: [number, number][], out: number) {
    const [a, b, c, d] = corners.map(([x, z], i): Corner => [x, i === 1 || i === 2 ? out : 0, z]);
    this.quad(color, a!, b!, c!, d!, SAIL_LIGHT);
  }

  funnel(x: number, thick: number, low: number, high: number, color: Color) {
    const band = high - (high - low) * 0.22;
    this.box(color, [x - thick / 2, x + thick / 2], thick, [low, band]);
    this.box(COLORS.iron, [x - thick / 2, x + thick / 2], thick, [band, high]);
  }

  /** Two pale lines of foam that spread out behind the ship. */
  wake(length: number, beam: number) {
    for (const hand of [-1, 1]) {
      const y = (hand * beam) / 2;
      const from = length * 0.3;
      const far = -length * 1.15;
      const spread = hand * beam * 0.95;
      const base = this.corners.length;
      this.quad(
        COLORS.foam,
        [from, y, 0.12],
        [from, y * 0.8, 0.12],
        [far, y + spread * 0.75, 0.12],
        [far, y + spread, 0.12],
        [0, 0, 1],
        0.7,
      );
      // It dissolves towards its far end: corners 2, 4 and 5 of the two triangles.
      for (const i of [2, 4, 5]) this.corners[base + i * SHIP_STRIDE + 9] = 0;
    }
  }
}

const round = (length: number, beam: number, side: number, bow = side): [number, number, number][] => [
  [-length / 2, beam * 0.3, bow],
  [-length * 0.4, beam * 0.46, side],
  [length * 0.3, beam * 0.5, side],
  [length * 0.42, beam * 0.36, (side + bow) / 2],
  [length / 2, beam * 0.05, bow],
];

const BUILDERS: Record<ShipType, (model: Model) => void> = {
  threemaster(m) {
    m.hull(COLORS.oak, COLORS.ochre, COLORS.deck, [
      [-20, 2.6, 7.5],
      [-13, 4, 5.6],
      [-4, 4.5, 4],
      [8, 4.4, 4.2],
      [15, 3, 5.2],
      [20, 0.3, 6.2],
    ]);
    for (const [x, height, width] of [
      [11, 27, 13],
      [-1, 31, 15],
      [-12, 23, 9],
    ] as const) {
      m.mast(x, height, 0.7);
      m.squareSail(x + 0.6, width, height * 0.27, height * 0.6);
      m.squareSail(x + 0.6, width * 0.74, height * 0.63, height * 0.92);
      m.box(COLORS.red, [x - 3, x], 0.3, [height, height + 1.4]);
    }
    m.sail(COLORS.sail, [[12, 20], [24, 8], [24, 8], [13, 7]], 0);
  },
  tjalk(m) {
    m.hull(COLORS.oak, COLORS.green, COLORS.deck, round(20, 5, 1.9, 2.7));
    m.box(COLORS.green, [-7.5, -4], 3, [1.5, 2.8], COLORS.tan);
    m.mast(3.5, 18, 0.45);
    m.sail(COLORS.tan, [[3.3, 3], [-8, 3.4], [-4.5, 18.5], [3.3, 14]], 2.2);
    m.sail(COLORS.sail, [[3.7, 15], [10, 2.8], [10, 2.8], [4.2, 3]], 0.8);
  },
  towbarge(m) {
    m.hull(COLORS.tar, COLORS.ochre, COLORS.deck, round(14, 3, 0.9, 1.2));
    m.box(COLORS.green, [-4.8, 3], 2.3, [0.7, 1.6], COLORS.tan);
  },
  barge(m) {
    m.hull(COLORS.tar, COLORS.oak, COLORS.deck, [
      [-8.5, 1.6, 1],
      [-7, 2.1, 0.8],
      [7, 2.1, 0.8],
      [8.5, 1.5, 1],
    ]);
    m.box(COLORS.ochre, [-5, -1.5], 2.8, [0.6, 1.4], COLORS.ochre);
    m.box(COLORS.oak, [-0.8, 2], 2.4, [0.6, 1.2], COLORS.tan);
    m.box(COLORS.sail, [2.8, 5.2], 2.7, [0.6, 1.5], COLORS.sail);
  },
  paddler(m) {
    m.hull(COLORS.tar, COLORS.white, COLORS.deck, round(38, 6, 2.4, 3));
    m.box(COLORS.white, [-10, 7], 3.8, [2, 4.4], COLORS.deck);
    for (const y of [-3.9, 3.9]) m.box(COLORS.red, [-3.6, 3.6], 2, [0.3, 4.6], COLORS.ochre, y);
    m.funnel(1, 1.5, 4, 14, COLORS.iron);
    m.mast(12, 15, 0.4);
    m.mast(-14, 11, 0.4);
  },
  steamer(m) {
    m.hull(COLORS.iron, COLORS.red, COLORS.deck, [
      [-30, 2.4, 5],
      [-24, 4, 4.2],
      [16, 4.5, 4.2],
      [25, 3, 5],
      [30, 0.3, 6],
    ]);
    m.box(COLORS.white, [-9, 8], 6.4, [3.6, 7.4], COLORS.deck);
    m.box(COLORS.white, [3, 7], 7.6, [7.4, 9.6], COLORS.ochre);
    m.funnel(-2, 2.6, 7, 16.5, COLORS.ochre);
    m.mast(18, 18, 0.6);
    m.mast(-18, 16, 0.6);
  },
  ferry(m) {
    m.hull(COLORS.blue, COLORS.white, COLORS.deck, [
      [-17, 3.4, 1.6],
      [-13, 4.4, 2],
      [13, 4.4, 2],
      [17, 3.4, 1.6],
    ]);
    for (const y of [-3.6, 3.6]) m.box(COLORS.white, [-10, 10], 1.3, [1.7, 4.6], COLORS.white, y);
    m.box(COLORS.white, [-10, 10], 8.4, [4.6, 5.1]);
    m.box(COLORS.glass, [-2.5, 2.5], 4.5, [5.1, 7.2], COLORS.white);
  },
  motorbarge(m) {
    m.hull(COLORS.iron, COLORS.green, COLORS.tan, [
      [-30, 2.6, 2.4],
      [-26, 3.5, 2],
      [23, 3.5, 2],
      [28, 2.4, 2.8],
      [30, 0.6, 3.2],
    ]);
    m.box(COLORS.ochre, [-17, 21], 5.4, [1.6, 3], COLORS.ochre);
    m.box(COLORS.white, [-27, -20], 5.2, [1.6, 4.8], COLORS.white);
    m.box(COLORS.glass, [-23, -20], 4, [4.8, 6.8], COLORS.white);
  },
  tourboat(m) {
    m.hull(COLORS.blue, COLORS.white, COLORS.deck, round(19, 4.2, 0.9, 1.1));
    m.box(COLORS.glass, [-7.2, 5.4], 3.3, [0.7, 1.55], COLORS.white);
  },
};

/** The triangles of one ship. Bow towards positive x, waterline at z = 0. */
export function buildShip(type: ShipType): Float32Array {
  const model = new Model();
  BUILDERS[type](model);
  const { length, beam } = SHIP_SIZES[type];
  model.wake(length, beam);
  return new Float32Array(model.corners);
}

function normalOf(a: Corner, b: Corner, d: Corner): Corner {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  const n: Corner = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const size = Math.hypot(...n) || 1;
  return [n[0] / size, n[1] / size, n[2] / size];
}
