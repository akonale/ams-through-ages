import type { CanalCollection } from '../data/canals';
import { createPresence } from '../time/presence';
import type { RiseTiming } from '../time/rise';
import type { Spot } from './walk-map';

export type Ring = Spot[];

export interface OldCanal {
  name: string;
  /** True when a street took its place, so today's ground has to open up for it. */
  filled: boolean;
  /** False for open water that never had a street's name, such as the IJ. */
  named: boolean;
  /** West, south, east, north. */
  bounds: [number, number, number, number];
  /** Each polygon is an outline and its holes, as open rings in local metres. */
  polygons: Ring[][];
  /** From 0, no canal, to 1, full of water. */
  at(progress: number): number;
}

/** From here on there is a hole in the ground, so nobody can stand there. */
const OPEN = 0.01;
/** A quay is part of its canal: this close, the canal gives the street its name. */
const QUAY = 10;

/** Canals that came or went during the story, at the current moment. */
export class OldCanals {
  readonly canals: OldCanal[];
  private progress = 1;

  constructor(data: CanalCollection | null, toLocal: (lngLat: Spot) => Spot, timing: RiseTiming) {
    this.canals = (data?.features ?? []).flatMap(({ properties, geometry }) => {
      const { name, kind, dug, filled, filledUntil, line } = properties;
      // The wider moat lies outside the neighbourhood, along with the wall.
      if (kind === 'moat' || (dug === null && filled === null)) return [];
      const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      const polygons = parts.map((rings) =>
        rings.map((ring) => ring.slice(0, -1).map((corner) => toLocal(corner as Spot))),
      );
      return {
        name,
        filled: filled !== null,
        named: line !== null,
        bounds: boundsOf(polygons),
        polygons,
        at: createPresence(
          { from: dug, goingFrom: filled, gone: filledUntil },
          timing.pacing,
          timing.startYear,
          timing.duration,
        ),
      };
    });
  }

  show(progress: number): void {
    this.progress = progress;
  }

  /** Is there open water here, where today is a street? */
  covers(spot: Spot): boolean {
    return this.canals.some(
      (canal) => canal.filled && canal.at(this.progress) > OPEN && isInside(canal, spot),
    );
  }

  /** The canal a visitor stands along, if today's street name does not fit yet. */
  nameAt(spot: Spot): string | null {
    const canal = this.canals.find(
      ({ filled, named, polygons, at }) =>
        filled &&
        named &&
        at(this.progress) > OPEN &&
        polygons.some(([outline]) => distanceTo(outline!, spot) < QUAY),
    );
    return canal?.name ?? null;
  }
}

function boundsOf(polygons: Ring[][]): OldCanal['bounds'] {
  const bounds: OldCanal['bounds'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of polygons.flat(2)) {
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
  }
  return bounds;
}

export function isInside({ polygons, bounds }: OldCanal, spot: Spot): boolean {
  const [west, south, east, north] = bounds;
  if (spot[0] < west || spot[0] > east || spot[1] < south || spot[1] > north) return false;
  return polygons.some(
    ([outline, ...holes]) =>
      ringContains(outline!, spot) && !holes.some((hole) => ringContains(hole, spot)),
  );
}

export function ringContains(ring: Ring, [x, y]: Spot): boolean {
  let inside = false;
  ring.forEach(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length]!;
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  });
  return inside;
}

function distanceTo(ring: Spot[], spot: Spot): number {
  if (ringContains(ring, spot)) return 0;
  return Math.min(
    ...ring.map(([ax, ay], i) => {
      const [bx, by] = ring[(i + 1) % ring.length]!;
      const [dx, dy] = [bx - ax, by - ay];
      const share = ((spot[0] - ax) * dx + (spot[1] - ay) * dy) / (dx * dx + dy * dy || 1);
      const along = Math.min(1, Math.max(0, share));
      return Math.hypot(ax + dx * along - spot[0], ay + dy * along - spot[1]);
    }),
  );
}
