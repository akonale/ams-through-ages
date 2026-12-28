import { cleanBuilding, type BuildingProps } from '../data/buildings';

/** One building as stored in a street view square. See pipeline/street.py. */
export interface StreetBuilding extends BuildingProps {
  /** Highest point of the roof in metres. */
  top: number;
}

/** What a wall can carry, as the pipeline worked it out from its surroundings. */
export const WALL = { blank: 0, windows: 1, front: 2 } as const;

/** Ground kinds, in the order the pipeline writes them. */
export const GROUND = [
  'plot',
  'brick',
  'asphalt',
  'pavement',
  'parking',
  'yard',
  'green',
  'water',
  'deck',
] as const;

export interface Cell {
  buildings: StreetBuilding[];
  /** Corners in centimetres: east, north, up. */
  corners: Int16Array;
  /** Per surface: corner count, triangle count, facade number or -1, building number. */
  surfaces: Int16Array;
  triangles: Uint16Array;
  /** Per facade: building, kind, start east, start north, direction east, north, width, eaves, top. */
  facades: Int16Array;
  /** Per ground kind present: kind, corner count, triangle count. */
  ground: [kind: number, corners: number, triangles: number][];
  groundCorners: Int16Array;
  groundTriangles: Uint16Array;
  /** How many lines of each sort are in `lines`, in this order. */
  edges: Record<'kerb' | 'quay' | 'rail', number>;
  /** x1, y1, x2, y2 in centimetres. The visible side is on the left. */
  lines: Int16Array;
  trees: Int16Array;
}

export const FACADE_SIZE = 9;

interface Header {
  buildings: (Omit<StreetBuilding, 'yearKnown'>)[];
  ground: Cell['ground'];
  edges: Cell['edges'];
  counts: number[];
}

export async function fetchUnzipped(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) throw new Error(`Could not load ${url} (${response.status})`);
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

export function readCell(buffer: ArrayBuffer, currentYear: number): Cell {
  const headerLength = new DataView(buffer).getUint32(0, true);
  const header = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)),
  ) as Header;
  let offset = 4 + headerLength;
  const next = <T>(Type: new (buffer: ArrayBuffer, offset: number, length: number) => T, i: number) => {
    const length = header.counts[i]!;
    const part = new Type(buffer, offset, length);
    offset += length * 2;
    return part;
  };
  return {
    buildings: header.buildings.map((building) => ({
      ...cleanBuilding({ ...building, yearKnown: building.year !== null }, currentYear),
      top: building.top,
    })),
    ground: header.ground,
    edges: header.edges,
    corners: next(Int16Array, 0),
    surfaces: next(Int16Array, 1),
    triangles: next(Uint16Array, 2),
    facades: next(Int16Array, 3),
    groundCorners: next(Int16Array, 4),
    groundTriangles: next(Uint16Array, 5),
    lines: next(Int16Array, 6),
    trees: next(Int16Array, 7),
  };
}
