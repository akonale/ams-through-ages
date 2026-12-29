import monuments from '../../config/monuments.json';
import type { District } from './districts';

/** Something round, turned on a wheel: radius and height in metres, from the ground up. */
interface Turned {
  what: string;
  /** Metres east and north of the monument's own place. */
  at?: [number, number];
  profile: [radius: number, height: number][];
}

/** A wall along part of a circle, in degrees anticlockwise from the east. */
interface CurvedWall {
  what: string;
  arc: { radius: number; thick: number; from: number; to: number };
  bottom: number;
  top: number;
}

/** A monument is not in the building register, so its shape is described here. */
export interface Monument extends District {
  /** Metres to the top. */
  height: number;
  parts: (Turned | CurvedWall)[];
}

export const MONUMENTS = monuments as unknown as Monument[];

export function isMonument(place: District): place is Monument {
  return 'parts' in place;
}
