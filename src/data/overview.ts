import type { Position } from 'geojson';
import { cleanBuilding, type BuildingCollection } from './buildings';
import { fetchUnzipped } from './unzip';

type LngLat = [number, number];

/** A piece of the city of 250 m. Its real shapes are in public/data/shapes/<key>.bin. */
export interface Square {
  key: string;
  /** Middle of the square. */
  origin: LngLat;
  /** Its buildings lie next to each other in the collection. */
  first: number;
  count: number;
}

/** Everything about every building except its real shape. */
export interface Overview {
  buildings: BuildingCollection;
  squares: Square[];
  /** Highest point of each building in metres, in the order of the collection. */
  tops: Float32Array;
  /** Where the highest point of each landmark is. */
  peaks: Record<string, LngLat>;
}

interface Header {
  origin: LngLat;
  step: number;
  roofs: string[];
  uses: string[][];
  peaks: Record<string, LngLat>;
  squares: [string, number, number, number][];
  counts: { buildings: number; parts: number; rings: number; corners: number };
}

const METRES_PER_DEGREE = 111_320;
const HALF_ID = 8;

export async function loadOverview(url: string, currentYear: number): Promise<Overview> {
  return readOverview(await fetchUnzipped(url), currentYear);
}

/** Reads public/data/overview.bin. pipeline/overview.py writes it. */
export function readOverview(buffer: ArrayBuffer, currentYear: number): Overview {
  const headerLength = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)),
  ) as Header;
  const { origin, step, counts } = header;
  let offset = 4 + headerLength;
  const next = <T extends ArrayBufferView>(
    type: { new (buffer: ArrayBuffer, offset: number, length: number): T },
    length: number,
  ): T => {
    const column = new type(buffer, offset, length);
    offset += column.byteLength;
    return column;
  };

  const idStarts = next(Uint32Array, counts.buildings);
  const idEnds = next(Uint32Array, counts.buildings);
  const years = next(Uint16Array, counts.buildings);
  const heights = next(Uint16Array, counts.buildings);
  const tops = next(Uint16Array, counts.buildings);
  const cornersPerRing = next(Uint16Array, counts.rings);
  const east = next(Int16Array, counts.corners);
  const north = next(Int16Array, counts.corners);
  const estimated = next(Uint8Array, counts.buildings);
  const floors = next(Uint8Array, counts.buildings);
  const roofs = next(Uint8Array, counts.buildings);
  const uses = next(Uint8Array, counts.buildings);
  const partsPerBuilding = next(Uint8Array, counts.buildings);
  const ringsPerPart = next(Uint8Array, counts.parts);

  const perLat = step / METRES_PER_DEGREE;
  const perLng = perLat / Math.cos((origin[1] * Math.PI) / 180);
  let part = 0;
  let ring = 0;
  let corner = 0;
  let x = 0;
  let y = 0;
  const nextRing = (): Position[] => {
    const points: Position[] = [];
    for (let left = cornersPerRing[ring++]!; left > 0; left--, corner++) {
      // Each corner is written as the step from the one before, in 16 bits.
      x = ((x + east[corner]!) << 16) >> 16;
      y = ((y + north[corner]!) << 16) >> 16;
      points.push([origin[0] + x * perLng, origin[1] + y * perLat]);
    }
    return [...points, points[0]!];
  };
  const nextPart = () => Array.from({ length: ringsPerPart[part++]! }, nextRing);

  const features: BuildingCollection['features'] = Array.from(years, (year, i) => {
    const parts = Array.from({ length: partsPerBuilding[i]! }, nextPart);
    const digits = (half: number) => String(half).padStart(HALF_ID, '0');
    return {
      type: 'Feature',
      properties: cleanBuilding(
        {
          id: digits(idStarts[i]!) + digits(idEnds[i]!),
          year: year || null,
          yearKnown: year > 0,
          height: heights[i]! / 100,
          heightEstimated: estimated[i] === 1,
          floors: floors[i] || null,
          roof: header.roofs[roofs[i]! - 1] ?? null,
          use: header.uses[uses[i]!]!,
        },
        currentYear,
      ),
      geometry:
        parts.length === 1
          ? { type: 'Polygon', coordinates: parts[0]! }
          : { type: 'MultiPolygon', coordinates: parts },
    };
  });

  let first = 0;
  const squares = header.squares.map(([key, lng, lat, count]) => {
    const square: Square = { key, origin: [lng, lat], first, count };
    first += count;
    return square;
  });
  return {
    buildings: { type: 'FeatureCollection', features },
    squares,
    tops: Float32Array.from(tops, (top) => top / 100),
    peaks: header.peaks,
  };
}
