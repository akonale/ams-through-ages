import districts from '../../config/districts.json';

/** A place that people know by name, but that is not a building: a square or a part of the city. */
export interface District {
  name: string;
  /** Longitude and latitude of its middle. */
  at: [number, number];
  /** Year its name appears. */
  from: number;
  /** The same as for landmarks: 1 always shows, 2 and 3 from closer by. */
  rank: number;
  /** A short line under the name on the card. */
  about: string;
  fact: string;
  source: string;
}

export const DISTRICTS = districts as District[];
