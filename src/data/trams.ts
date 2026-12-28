import type { FeatureCollection, LineString, Point } from 'geojson';

export type TramColor = 'red' | 'blue' | 'green' | 'yellow' | 'white';

/** A line colour as it is on the front of the tram. Absent when the line had none, or none was found. */
export interface LineColor {
  /** The parts of the square, from left to right or top to bottom, such as "green/yellow". */
  sign?: string;
  /** The square on the sign, when it differs: that of line 7 has white bands to stand out. */
  square?: string;
  split?: 'vertical' | 'horizontal' | 'diagonal';
  /** Colour of the small squares on the sign of line 13. */
  islands?: TramColor;
}

interface Period {
  id: number;
  /** Fractional year, so 1900.62 is August 1900. */
  from: number;
  /** Null: it still runs like this today. */
  to: number | null;
}

/** One line on one route, in its own lane next to the other lines of those years. */
export interface TramLineProps extends Period, LineColor {
  kind: 'line';
  /** The number, or a name for trams without one, or why there are none. */
  line: string;
  /** Metres. */
  width: number;
  /** Tracks where the trams are away because of works. */
  closed?: boolean;
}

/** A stop sign with all the lines that pass there. */
export interface TramSignProps extends Period {
  kind: 'sign';
  lines: ({ line: string } & LineColor)[];
}

export type TramCollection = FeatureCollection<LineString | Point, TramLineProps | TramSignProps>;

/** The page still works without the trams, so a failure gives null. */
export async function loadTrams(url: string): Promise<TramCollection | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
    return (await response.json()) as TramCollection;
  } catch (error) {
    console.warn('Tram lines unavailable.', error);
    return null;
  }
}
