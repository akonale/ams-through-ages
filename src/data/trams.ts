import type { FeatureCollection, LineString, Point } from 'geojson';

export type TramColor = 'red' | 'blue' | 'green' | 'yellow' | 'white' | 'pink';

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

interface Times {
  id: number;
  /**
   * The times it was there, as fractional years, so 1900.62 is August 1900.
   * An end of null: it is still like this today.
   */
  during: [from: number, to: number | null][];
}

/** One line in one street, in its own lane next to the other lines of those years. */
export interface TramLineProps extends Times, LineColor {
  kind: 'line';
  /** The number, or a name for trams without one, or why there are none. */
  line: string;
  /** Metres. */
  width: number;
  /** Tracks where the trams are away because of works. */
  closed?: boolean;
}

/** A stop sign with all the lines that pass there. */
export interface TramSignProps extends Times {
  kind: 'sign';
  /** The street, as named in pipeline/tram_tracks.py. */
  piece: string;
  lines: ({ line: string } & LineColor)[];
}

export type TramCollection = FeatureCollection<LineString | Point, TramLineProps | TramSignProps>;

/** As pipeline/trams.py writes it, with places in steps on a grid of STEPS to a degree. */
export type PackedTram =
  (Omit<TramLineProps, 'id'> & { path: number[] }) | (Omit<TramSignProps, 'id'> & { at: number[] });
const STEPS = 400_000;

/** The page still works without the trams, so a failure gives null. */
export async function loadTrams(url: string): Promise<TramCollection | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
    return unpackTrams((await response.json()) as PackedTram[]);
  } catch (error) {
    console.warn('Tram lines unavailable.', error);
    return null;
  }
}

export function unpackTrams(packed: PackedTram[]): TramCollection {
  return {
    type: 'FeatureCollection',
    features: packed.map((tram, id) => {
      if ('at' in tram) {
        const { at, ...properties } = tram;
        return feature({ type: 'Point', coordinates: at.map(toDegrees) }, { ...properties, id });
      }
      const { path, ...properties } = tram;
      return feature({ type: 'LineString', coordinates: corners(path) }, { ...properties, id });
    }),
  };
}

function feature<G, P>(geometry: G, properties: P) {
  return { type: 'Feature' as const, geometry, properties };
}

/** The first corner is a place, and the others are steps from the one before. */
function corners(path: number[]): [number, number][] {
  const result: [number, number][] = [];
  let x = 0;
  let y = 0;
  for (let i = 0; i < path.length; i += 2) {
    x += path[i]!;
    y += path[i + 1]!;
    result.push([toDegrees(x), toDegrees(y)]);
  }
  return result;
}

function toDegrees(steps: number): number {
  return steps / STEPS;
}
