import landmarks from '../../config/landmarks.json';

/** A place many people know, with the page that confirms its story. */
export interface Landmark {
  name: string;
  /** The buildings it consists of. Its name stands above the first one. */
  ids: string[];
  /**
   * 1 for the few that stand for the whole city and always have their name on the
   * map, 2 and 3 for those that show it from closer by.
   */
  rank: number;
  /** Metres to the top, when a source gives it. */
  height?: number;
  /** Year from a source, when the building register has another building's year. */
  year?: number;
  yearNote?: string;
  /** One or two sentences for the card. */
  fact: string;
  source: string;
  /** Its windows in the street view: `church` for tall arches, `grand` for high storeys. */
  windows?: 'church' | 'grand';
  /** What the street view builds its walls from, if not brick. */
  walls?: 'sandstone';
  /** Where the street view stands to look at it, if the place it finds by itself is not the best. */
  standAt?: [number, number];
  /** Metres above the ground between which the pipeline draws a crown. */
  crown?: { from: number; to: number };
}

/** The best known first: when names overlap on the screen, the first one stays. */
export const LANDMARKS = landmarks as Landmark[];

const byId = new Map(LANDMARKS.flatMap((mark) => mark.ids.map((id) => [id, mark] as const)));

export function landmarkOf(id: string): Landmark | undefined {
  return byId.get(id);
}
