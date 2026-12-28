export type Spot = [east: number, north: number];

export interface Road {
  name: string;
  line: Spot[];
}

export interface StreetIndex {
  cellSize: number;
  cells: Spot[];
  walk: { step: number; columns: number; rows: number };
  /** Middle longitude and latitude, then a 2 by 3 matrix to local metres. */
  toLocal: number[];
  roads: Road[];
}

/** Turns longitude/latitude into metres east and north of the corner of the data, and back. */
export function createProjection([lng0, lat0, a, b, c, d, e, f]: number[]) {
  const determinant = a! * e! - b! * d!;
  return {
    toLocal([lng, lat]: Spot): Spot {
      const x = lng - lng0!;
      const y = lat - lat0!;
      return [a! * x + b! * y + c!, d! * x + e! * y + f!];
    },
    toLngLat([east, north]: Spot): Spot {
      const x = east - c!;
      const y = north - f!;
      return [
        lng0! + (e! * x - b! * y) / determinant,
        lat0! + (a! * y - d! * x) / determinant,
      ];
    },
  };
}

/** Knows where a visitor can stand: public streets and bridges inside the neighbourhood. */
export class WalkMap {
  /** Says where a canal of long ago lies open now. */
  isWater: (spot: Spot) => boolean = () => false;

  constructor(
    private readonly bits: Uint8Array,
    private readonly size: StreetIndex['walk'],
  ) {}

  canStand(spot: Spot): boolean {
    return this.isStreet(spot) && !this.isWater(spot);
  }

  /** Public ground today, whatever was there before. */
  private isStreet([east, north]: Spot): boolean {
    const column = Math.floor(east / this.size.step);
    const row = Math.floor(north / this.size.step);
    if (column < 0 || row < 0 || column >= this.size.columns || row >= this.size.rows) return false;
    const byte = this.bits[(row * this.size.columns) / 8 + (column >> 3)]!;
    return ((byte >> (column & 7)) & 1) === 1;
  }

  /** The closest place to stand, searching outwards in rings. */
  nearest(spot: Spot, reach = 400): Spot | null {
    if (this.canStand(spot)) return spot;
    for (let radius = this.size.step; radius < reach; radius += this.size.step * 2) {
      const steps = Math.ceil((2 * Math.PI * radius) / (this.size.step * 2));
      for (let i = 0; i < steps; i++) {
        const angle = (i / steps) * 2 * Math.PI;
        const candidate: Spot = [
          spot[0] + radius * Math.cos(angle),
          spot[1] + radius * Math.sin(angle),
        ];
        if (this.canStand(candidate)) return candidate;
      }
    }
    return null;
  }

  /**
   * One step from `from`, sliding along walls and quays instead of sticking to
   * them. Returns `from` itself when there is no way on.
   */
  move(from: Spot, east: number, north: number): Spot {
    const tries: Spot[] = [
      [from[0] + east, from[1] + north],
      [from[0] + east, from[1]],
      [from[0], from[1] + north],
    ];
    return tries.find((spot) => this.canStand(spot)) ?? from;
  }

  /** How far one can walk in a straight line, up to `reach` metres. */
  clear(from: Spot, east: number, north: number, reach: number): number {
    const step = this.size.step / 2;
    let distance = 0;
    while (distance + step <= reach) {
      const next = distance + step;
      if (!this.canStand([from[0] + east * next, from[1] + north * next])) break;
      distance = next;
    }
    return distance;
  }
}

export interface OnRoad {
  name: string;
  spot: Spot;
  /** Unit vector along the street. */
  along: Spot;
  distance: number;
}

/** The street closest to a place. */
export function nearestRoad(roads: Road[], [x, y]: Spot): OnRoad | null {
  let best: OnRoad | null = null;
  for (const { name, line } of roads) {
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1]!;
      const dx = line[i]![0] - ax;
      const dy = line[i]![1] - ay;
      const length = Math.hypot(dx, dy);
      if (length === 0) continue;
      const share = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length ** 2));
      const spot: Spot = [ax + dx * share, ay + dy * share];
      const distance = Math.hypot(spot[0] - x, spot[1] - y);
      if (best && distance >= best.distance) continue;
      best = { name, spot, along: [dx / length, dy / length], distance };
    }
  }
  return best;
}
