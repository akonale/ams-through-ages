import type { Fleet, ShipService, ShipType } from '../data/ships';
import type { Pacing } from '../time/pacing';
import { SHIP_SIZES } from './ship-models';

type Point = [number, number];

export interface Placed {
  /** Metres east and north of the origin. */
  x: number;
  y: number;
  /** Direction the bow points, as a unit vector. */
  ahead: Point;
  /** 0 is not there, 1 is fully there. */
  presence: number;
}

export interface Voyage {
  type: ShipType;
  room: number;
  /** Where the ship is at a moment in the playback, or null when it is not there. */
  at(progress: number): Placed | null;
}

/** Metres per second of playback. Much faster than real, as everything else here. */
const SPEED = { open: 85, canal: 24, ferry: 26 };
/** Seconds of playback in which a ship appears at the start of a trip, and leaves at the end. */
const FADE_SECONDS = 0.9;

export interface SailingOptions {
  pacing: Pacing;
  playSeconds: number;
  /** How long a canal takes to fill with water, as a share of the playback. 0 means nothing moves. */
  duration: number;
  toMetres(lngLat: Point): Point;
}

/**
 * The place of a ship follows from the moment in the playback alone. So the
 * ships stand still when time does, and cost nothing then.
 */
export function planVoyages({ routes, ships }: Fleet, options: SailingOptions): Voyage[] {
  return ships.map((ship) => {
    const { path, room } = routes[ship.route]!;
    return { type: ship.type, room, at: voyage(ship, path.map(options.toMetres), options) };
  });
}

function voyage(
  { type, from, until, start = 0 }: ShipService,
  path: Point[],
  { pacing, playSeconds, duration }: SailingOptions,
): Voyage['at'] {
  const lengths = [0];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1]!, path[i]!];
    lengths.push(lengths[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = lengths.at(-1)!;
  const { length, open } = SHIP_SIZES[type];
  const tripSeconds = total / (type === 'ferry' ? SPEED.ferry : open ? SPEED.open : SPEED.canal);
  // A new canal first fills with water. The last ship is gone before the water goes.
  const begin = pacing.progressAt(from) + duration;
  const end = until === null ? Infinity : pacing.progressAt(until);

  const pointAt = (metres: number): Point => {
    const place = Math.min(total, Math.max(0, metres));
    let i = 1;
    while (i < lengths.length - 1 && lengths[i]! < place) i++;
    const share = (place - lengths[i - 1]!) / (lengths[i]! - lengths[i - 1]!);
    const [a, b] = [path[i - 1]!, path[i]!];
    return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share];
  };

  return (progress) => {
    if (progress < begin || progress >= end) return null;
    const still = duration === 0;
    const trips = still ? 0.5 : start + ((progress - begin) * playSeconds) / tripSeconds;
    const back = Math.floor(trips) % 2 === 1;
    const along = trips % 1;
    const metres = (back ? 1 - along : along) * total;
    // Bow and stern follow the route, so the ship turns gradually in a bend.
    const reach = length;
    const [bow, stern] = [pointAt(metres + reach), pointAt(metres - reach)];
    const sign = back ? -1 : 1;
    const size = Math.hypot(bow[0] - stern[0], bow[1] - stern[1]) * sign;
    const [x, y] = pointAt(metres);
    const seconds = Math.min(
      along * tripSeconds,
      (1 - along) * tripSeconds,
      (progress - begin) * playSeconds,
      (end - progress) * playSeconds,
    );
    return {
      x,
      y,
      ahead: [(bow[0] - stern[0]) / size, (bow[1] - stern[1]) / size],
      presence: still ? 1 : Math.min(1, seconds / FADE_SECONDS),
    };
  };
}

/** Pixels that a ship should measure at least, as long as it fits in its water. */
const READABLE = { open: 22, canal: 13 };
const LARGEST = { open: 4.5, canal: 2.6 };
/** Share of the room to the bank that half a ship may take. */
const ROOM_SHARE = 0.75;

/** Ships are drawn larger from afar, like on old maps, and get their real size close by. */
export function shipScale(type: ShipType, room: number, pixelsPerMetre: number): number {
  const { length, beam, open } = SHIP_SIZES[type];
  const kind = open ? 'open' : 'canal';
  const fits = (room * ROOM_SHARE) / (beam / 2);
  return Math.max(1, Math.min(LARGEST[kind], fits, READABLE[kind] / (length * pixelsPerMetre)));
}
