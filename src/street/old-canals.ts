import type { CanalCollection } from '../data/canals';
import { createPresence } from '../time/presence';
import type { RiseTiming } from '../time/rise';
import type { Spot } from './walk-map';

export interface OldCanal {
  name: string;
  /** True when a street took its place, so today's ground has to open up for it. */
  filled: boolean;
  /** Each polygon is an outline and its holes, as open rings in local metres. */
  polygons: Spot[][][];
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
      const { name, kind, dug, filled, filledUntil } = properties;
      // The wider moat lies outside the neighbourhood, along with the wall.
      if (kind === 'moat' || (dug === null && filled === null)) return [];
      const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
      return {
        name,
        filled: filled !== null,
        polygons: parts.map((rings) =>
          rings.map((ring) => ring.slice(0, -1).map((corner) => toLocal(corner as Spot))),
        ),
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
      ({ filled, polygons, at }) =>
        filled &&
        at(this.progress) > OPEN &&
        polygons.some(([outline]) => distanceTo(outline!, spot) < QUAY),
    );
    return canal?.name ?? null;
  }
}

export function isInside({ polygons }: OldCanal, spot: Spot): boolean {
  return polygons.some(
    ([outline, ...holes]) =>
      ringContains(outline!, spot) && !holes.some((hole) => ringContains(hole, spot)),
  );
}

function ringContains(ring: Spot[], [x, y]: Spot): boolean {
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
