import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';

/** Properties of one canal in public/data/canals.geojson. */
export interface CanalProps {
  id: string;
  /** The name it had as a canal, for example Anjeliersgracht for today's Westerstraat. */
  name: string;
  /** `canal` is still water, `filled` became a street, `moat` is the wider water outside the old wall. */
  kind: 'canal' | 'filled' | 'moat';
  /** Year the water appears. Null when no source was found; it then always shows. */
  dug: number | null;
  dugEstimated: boolean;
  dugSource: string | null;
  /** Year the filling-in began, or null when it is still water. */
  filled: number | null;
  /** Year the filling-in was finished. */
  filledUntil: number | null;
  filledSource: string | null;
  /** True when the place and width are worked out from today's street. */
  widthEstimated: boolean;
  /** Middle of a filled-in canal, for its name. */
  line: [number, number][] | null;
}

export interface WallProps {
  name: string;
  built: number;
  /** The wall came down bit by bit between these years. */
  demolishedFrom: number;
  demolished: number;
  height: number;
  source: string;
  placeEstimated: boolean;
}

/** Ground outside the city of 1600, until its streets were laid out. */
export interface FieldProps {
  id: string;
  laidOut: number;
  source: string;
}

export type FieldCollection = FeatureCollection<Polygon | MultiPolygon, FieldProps>;
export type CanalCollection = FeatureCollection<Polygon | MultiPolygon, CanalProps>;
export type WallCollection = FeatureCollection<Polygon | MultiPolygon, WallProps>;

/** One bridge in public/data/bridges.json, as it is today. */
export interface Bridge {
  name: string | null;
  canal: string;
  /** Year it appears on the map: that of its canal, because its own is not known. */
  from: number;
  /** Rows of piers in the water, from 0 at one bank to 1 at the other. */
  piers: number[];
  /** The two sides, both from the same bank to the other, in longitude/latitude. */
  left: [number, number][];
  right: [number, number][];
}

export interface OldCity {
  bridges: Bridge[];
  canals: CanalCollection;
  wall: WallCollection;
  fields: FieldCollection;
}

/** The page still works without this, with today's canals, so a failure gives null. */
export async function loadOldCity(
  canalsUrl: string,
  wallUrl: string,
  bridgesUrl: string,
  fieldsUrl: string,
): Promise<OldCity | null> {
  try {
    const [canals, wall, bridges, fields] = await Promise.all(
      [canalsUrl, wallUrl, bridgesUrl, fieldsUrl].map(async (url) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
        return (await response.json()) as unknown;
      }),
    );
    return {
      canals: canals as CanalCollection,
      wall: wall as WallCollection,
      bridges: bridges as Bridge[],
      fields: fields as FieldCollection,
    };
  } catch (error) {
    console.warn('Old canals unavailable, showing the canals of today.', error);
    return null;
  }
}
