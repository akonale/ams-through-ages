import districts from '../../config/districts.json';

/** A part of the city that people know by name. It has no building of its own. */
export interface District {
  name: string;
  /** Longitude and latitude of its middle. */
  at: [number, number];
  /** Year its name appears, or null when it was there before the story begins. */
  from: number | null;
  /** The same as for landmarks: 1 always shows, 2 and 3 from closer by. */
  rank: number;
  /** A short line under the name on the card. */
  about: string;
  fact: string;
  source: string;
}

export const DISTRICTS = districts as District[];
