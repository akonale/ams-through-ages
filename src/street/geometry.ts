import { BufferAttribute, BufferGeometry } from 'three';
import { landmarkOf } from '../data/landmarks';
import { riseStartProgress, hash01, type RiseTiming } from '../time/rise';
import { FACADE_SIZE, type Cell, type StreetBuilding } from './cell';

/** Heights in metres. Roads lie a kerb below the pavement. */
export const LEVEL = { road: -0.1, pavement: 0, water: -1.3, quayFoot: -2, rail: 1.05 } as const;
const SUNK = new Set([1, 2, 4, 8]);
const WATER = 7;

/** Always standing: buildings without a known year, or older than the slider. */
const ALWAYS = -10;

export function startOf({ id, year }: StreetBuilding, timing: RiseTiming): number {
  return year === null ? ALWAYS : Math.max(ALWAYS, riseStartProgress(id, year, timing));
}

/**
 * How the shader dresses a building: 0 house, 1 with a shop front, 2 large landmark, 3 church.
 * Ten more means sandstone instead of brick.
 */
function styleOf({ id, use }: StreetBuilding): number {
  const landmark = landmarkOf(id);
  const stone = landmark?.walls === 'sandstone' ? 10 : 0;
  if (landmark?.windows) return stone + (landmark.windows === 'church' ? 3 : 2);
  return stone + (use.includes('winkelfunctie') || use.includes('bijeenkomstfunctie') ? 1 : 0);
}

/** Kinds of surfaces that are not walls. The shader knows them too. */
export const ROOF = -1;
const CROWN = -2;

/** Tells the shader when the streets came to this ground. */
export function markLaidOut(geometry: BufferGeometry, year: number): BufferGeometry {
  if (year === 0) return geometry;
  const count = geometry.getAttribute('position').count;
  return geometry.setAttribute('laid', new BufferAttribute(new Float32Array(count).fill(year), 1));
}

/**
 * Walls and roofs of one square in a single mesh. Each corner carries what the
 * shader needs to raise its building and to draw bricks and windows on it.
 */
export function buildHouses(cell: Cell, timing: RiseTiming): BufferGeometry | null {
  const count = cell.corners.length / 3;
  if (count === 0) return null;
  const position = new Float32Array(count * 3);
  const normal = new Float32Array(count * 3);
  const wall = new Float32Array(count * 4);
  const house = new Float32Array(count * 4);
  const look = new Float32Array(count * 4);
  const index = new Uint32Array(cell.triangles.length);

  const perBuilding = cell.buildings.map((building) => ({
    start: startOf(building, timing),
    top: building.top,
    seed: hash01(`${building.id}look`),
    year: building.year ?? 0,
    floors: building.floors ?? 0,
    style: styleOf(building),
    crownFrom: landmarkOf(building.id)?.crown?.from ?? Infinity,
  }));

  let corner = 0;
  let triangle = 0;
  for (let s = 0; s < cell.surfaces.length; s += 4) {
    const corners = cell.surfaces[s]!;
    const triangles = cell.surfaces[s + 1]!;
    const facade = cell.surfaces[s + 2]! * FACADE_SIZE;
    const building = perBuilding[cell.surfaces[s + 3]!]!;
    const isWall = facade >= 0;

    for (let i = corner; i < corner + corners; i++) {
      position[i * 3] = cell.corners[i * 3]! / 100;
      position[i * 3 + 1] = cell.corners[i * 3 + 2]! / 100;
      position[i * 3 + 2] = -cell.corners[i * 3 + 1]! / 100;
    }
    for (let i = triangle; i < triangle + triangles * 3; i++) index[i] = cell.triangles[i]! + corner;

    let [nx, ny, nz] = [0, 1, 0];
    let [dx, dy] = [0, 0];
    if (isWall) {
      dx = cell.facades[facade + 4]! / 30000;
      dy = cell.facades[facade + 5]! / 30000;
      // "Along" runs to the right seen from outside, so outside is a quarter turn right of it.
      [nx, ny, nz] = [dy, 0, dx];
    } else {
      [nx, ny, nz] = surfaceNormal(position, index, triangle, triangles);
    }
    let lowest = Infinity;
    for (let i = corner; i < corner + corners; i++) lowest = Math.min(lowest, position[i * 3 + 1]!);
    const roof = lowest >= building.crownFrom - 0.1 ? CROWN : ROOF;
    for (let i = corner; i < corner + corners; i++) {
      normal.set([nx, ny, nz], i * 3);
      if (isWall) {
        const east = (cell.corners[i * 3]! - cell.facades[facade + 2]!) / 100;
        const north = (cell.corners[i * 3 + 1]! - cell.facades[facade + 3]!) / 100;
        wall.set(
          [
            east * dx + north * dy,
            cell.facades[facade + 6]! / 100,
            cell.facades[facade + 7]! / 100,
            cell.facades[facade + 8]! / 100,
          ],
          i * 4,
        );
      }
      house.set([building.start, building.top, building.seed, building.year], i * 4);
      look.set(
        [
          isWall ? cell.facades[facade + 1]! : roof,
          building.floors,
          building.style,
          cell.surfaces[s + 3]!,
        ],
        i * 4,
      );
    }
    corner += corners;
    triangle += triangles * 3;
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setAttribute('wall', new BufferAttribute(wall, 4));
  geometry.setAttribute('house', new BufferAttribute(house, 4));
  geometry.setAttribute('look', new BufferAttribute(look, 4));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/** Area-weighted normal of a flat surface. */
function surfaceNormal(
  position: Float32Array,
  index: Uint32Array,
  first: number,
  triangles: number,
): [number, number, number] {
  const sum: [number, number, number] = [0, 0, 0];
  for (let t = first; t < first + triangles * 3; t += 3) {
    const [a, b, c] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3];
    const ux = position[b]! - position[a]!;
    const uy = position[b + 1]! - position[a + 1]!;
    const uz = position[b + 2]! - position[a + 2]!;
    const vx = position[c]! - position[a]!;
    const vy = position[c + 1]! - position[a + 1]!;
    const vz = position[c + 2]! - position[a + 2]!;
    sum[0] += uy * vz - uz * vy;
    sum[1] += uz * vx - ux * vz;
    sum[2] += ux * vy - uy * vx;
  }
  const length = Math.hypot(...sum) || 1;
  return [sum[0] / length, sum[1] / length, sum[2] / length];
}

/** Flat ground and water of one square. */
export function buildGround(cell: Cell): { land: BufferGeometry; water: BufferGeometry | null } {
  const land = { position: [] as number[], kind: [] as number[], index: [] as number[] };
  const water = { position: [] as number[], kind: [] as number[], index: [] as number[] };
  let corner = 0;
  let triangle = 0;
  for (const [kind, corners, triangles] of cell.ground) {
    const target = kind === WATER ? water : land;
    const base = target.kind.length;
    const height = kind === WATER ? LEVEL.water : SUNK.has(kind) ? LEVEL.road : LEVEL.pavement;
    for (let i = corner; i < corner + corners; i++) {
      target.position.push(
        cell.groundCorners[i * 2]! / 100,
        height,
        -cell.groundCorners[i * 2 + 1]! / 100,
      );
      target.kind.push(kind);
    }
    for (let i = triangle; i < triangle + triangles * 3; i++) {
      target.index.push(cell.groundTriangles[i]! + base);
    }
    corner += corners;
    triangle += triangles * 3;
  }
  return { land: flat(land), water: water.index.length ? flat(water) : null };
}

function flat({ position, kind, index }: Record<'position' | 'kind' | 'index', number[]>) {
  const geometry = new BufferGeometry();
  const normal = new Float32Array(position.length);
  for (let i = 1; i < normal.length; i += 3) normal[i] = 1;
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setAttribute('kind', new BufferAttribute(new Float32Array(kind), 1));
  geometry.setIndex(new BufferAttribute(new Uint32Array(index), 1));
  geometry.computeBoundingSphere();
  return geometry;
}

const EDGE_SORTS = ['kerb', 'quay', 'rail'] as const;
const EDGE_HEIGHTS = {
  kerb: [LEVEL.road, LEVEL.pavement],
  quay: [LEVEL.quayFoot, LEVEL.pavement],
  rail: [-0.55, LEVEL.rail],
} as const;

type EdgeSort = keyof typeof EDGE_HEIGHTS;

/** Upright strips of the given sorts: kerbs, quay walls and bridge railings. */
export function buildEdges(cell: Cell, sorts: EdgeSort[]): BufferGeometry | null {
  let first = 0;
  const parts: { sort: EdgeSort; lines: ArrayLike<number> }[] = [];
  for (const sort of EDGE_SORTS) {
    const end = first + cell.edges[sort] * 4;
    if (sorts.includes(sort) && end > first) {
      parts.push({ sort, lines: Array.from(cell.lines.subarray(first, end), (v) => v / 100) });
    }
    first = end;
  }
  return parts.length ? strips(parts) : null;
}

/** Quay walls around water, seen from the water. */
export function quayStrip(rings: [number, number][][]): BufferGeometry {
  const lines = rings.flatMap((ring) =>
    ring.flatMap((corner, i) => [...corner, ...ring[(i + 1) % ring.length]!]),
  );
  return strips([{ sort: 'quay', lines }]);
}

/** One upright strip per line of x1, y1, x2, y2 in metres. */
function strips(parts: { sort: EdgeSort; lines: ArrayLike<number> }[]): BufferGeometry {
  const count = parts.reduce((sum, { lines }) => sum + lines.length / 4, 0);
  const position = new Float32Array(count * 12);
  const normal = new Float32Array(count * 12);
  const kind = new Float32Array(count * 4);
  const along = new Float32Array(count * 4);
  const index = new Uint32Array(count * 6);
  let line = 0;
  for (const { sort, lines } of parts) {
    const sortNumber = EDGE_SORTS.indexOf(sort);
    const [low, high] = EDGE_HEIGHTS[sort];
    for (let n = 0; n < lines.length; n += 4, line++) {
      const [ax, az, bx, bz] = [lines[n]!, -lines[n + 1]!, lines[n + 2]!, -lines[n + 3]!];
      const length = Math.hypot(bx - ax, bz - az) || 1;
      position.set([ax, low, az, bx, low, bz, bx, high, bz, ax, high, az], line * 12);
      const facing = [(bz - az) / length, 0, -(bx - ax) / length];
      normal.set([...facing, ...facing, ...facing, ...facing], line * 12);
      kind.fill(sortNumber, line * 4, line * 4 + 4);
      // Measured in the world, so the pattern runs on from line to line.
      const from = Math.abs(bx - ax) > Math.abs(bz - az) ? ax : az;
      const to = from === ax ? bx : bz;
      const scale = length / (Math.abs(to - from) || 1);
      along.set([from * scale, to * scale, to * scale, from * scale], line * 4);
      const base = line * 4;
      index.set([base, base + 2, base + 1, base, base + 3, base + 2], line * 6);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('normal', new BufferAttribute(normal, 3));
  geometry.setAttribute('kind', new BufferAttribute(kind, 1));
  geometry.setAttribute('along', new BufferAttribute(along, 1));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}
