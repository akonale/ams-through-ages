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

export type CanalCollection = FeatureCollection<Polygon | MultiPolygon, CanalProps>;
export type WallCollection = FeatureCollection<Polygon | MultiPolygon, WallProps>;

export interface OldCity {
  canals: CanalCollection;
  wall: WallCollection;
}

/** The page still works without this, with today's canals, so a failure gives null. */
export async function loadOldCity(canalsUrl: string, wallUrl: string): Promise<OldCity | null> {
  try {
    const [canals, wall] = await Promise.all(
      [canalsUrl, wallUrl].map(async (url) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
        return (await response.json()) as unknown;
      }),
    );
    return { canals: canals as CanalCollection, wall: wall as WallCollection };
  } catch (error) {
    console.warn('Old canals unavailable, showing the canals of today.', error);
    return null;
  }
}
