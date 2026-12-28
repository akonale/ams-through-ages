/**
 * Reads public/data/shapes.bin: the real walls and roofs of every building,
 * from 3DBAG. pipeline/shapes.py writes it.
 */

export interface Shapes {
  /** Longitude and latitude that the corners are measured from. */
  origin: [number, number];
  /** Metres per step, across the ground and up. */
  stepAcross: number;
  stepUp: number;
  /** One id per building, the same as in buildings.geojson. */
  ids: string[];
  /** Highest point of each building, in steps up. */
  tops: number[];
  /** All steps east, then all steps north, then all steps up. */
  corners: Int16Array;
  /** All corner counts, then all triangle counts, then 1 for a roof and 2 for a crown, then building numbers. */
  surfaces: Uint16Array;
  /** Three corners per triangle, counted from the first corner of its surface. */
  triangles: Uint16Array;
}

interface Header extends Omit<Shapes, 'corners' | 'surfaces' | 'triangles'> {
  counts: { corners: number; surfaces: number; triangles: number };
}

export function readShapes(buffer: ArrayBuffer): Shapes {
  const headerLength = new DataView(buffer).getUint32(0, true);
  const { counts, ...header } = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength)),
  ) as Header;
  const corners = new Int16Array(buffer, 4 + headerLength, counts.corners * 3);
  const surfaces = new Uint16Array(
    buffer,
    corners.byteOffset + corners.byteLength,
    counts.surfaces * 4,
  );
  const triangles = new Uint16Array(
    buffer,
    surfaces.byteOffset + surfaces.byteLength,
    counts.triangles * 3,
  );
  return { ...header, corners, surfaces, triangles };
}

/** Bytes per corner in `Mesh.vertices`. */
export const STRIDE = 12;

export interface Mesh {
  /** Per corner: east, north, up (int16), building (uint16), normal (3 × int8), roof (int8): 127 on a roof, -127 on a crown. */
  vertices: ArrayBuffer;
  /** Solid buildings first, then the ones that are drawn as mist. */
  indices: Uint32Array;
  solidCount: number;
}

/** Turns the shapes into one mesh, so the whole neighbourhood takes a few draw calls. */
export function buildMesh(shapes: Shapes, isMist: (building: number) => boolean): Mesh {
  const { corners, surfaces, triangles, stepAcross, stepUp } = shapes;
  const cornerTotal = corners.length / 3;
  const surfaceTotal = surfaces.length / 4;
  const vertices = new ArrayBuffer(cornerTotal * STRIDE);
  const shorts = new Int16Array(vertices);
  const bytes = new Int8Array(vertices);
  const indices = new Uint32Array(triangles.length);

  const east = (corner: number) => corners[corner]! * stepAcross;
  const north = (corner: number) => corners[cornerTotal + corner]! * stepAcross;
  const up = (corner: number) => corners[2 * cornerTotal + corner]! * stepUp;

  let mistTriangles = 0;
  for (let s = 0; s < surfaceTotal; s++) {
    if (isMist(surfaces[3 * surfaceTotal + s]!)) mistTriangles += surfaces[surfaceTotal + s]!;
  }
  const solidCount = indices.length - mistTriangles * 3;
  let solidAt = 0;
  let mistAt = solidCount;
  let firstCorner = 0;
  let nextTriangle = 0;

  for (let s = 0; s < surfaceTotal; s++) {
    const cornerCount = surfaces[s]!;
    const triangleCount = surfaces[surfaceTotal + s]!;
    const roof = surfaces[2 * surfaceTotal + s]!;
    const building = surfaces[3 * surfaceTotal + s]!;
    const mist = isMist(building);

    // The sum over all triangles points straight out of the surface.
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let t = 0; t < triangleCount; t++, nextTriangle += 3) {
      const a = firstCorner + triangles[nextTriangle]!;
      const b = firstCorner + triangles[nextTriangle + 1]!;
      const c = firstCorner + triangles[nextTriangle + 2]!;
      const [ux, uy, uz] = [east(b) - east(a), north(b) - north(a), up(b) - up(a)];
      const [vx, vy, vz] = [east(c) - east(a), north(c) - north(a), up(c) - up(a)];
      nx += uy * vz - uz * vy;
      ny += uz * vx - ux * vz;
      nz += ux * vy - uy * vx;
      const at = mist ? mistAt : solidAt;
      indices[at] = a;
      indices[at + 1] = b;
      indices[at + 2] = c;
      if (mist) mistAt += 3;
      else solidAt += 3;
    }
    const scale = 127 / (Math.hypot(nx, ny, nz) || 1);

    for (let corner = firstCorner; corner < firstCorner + cornerCount; corner++) {
      const short = (corner * STRIDE) / 2;
      shorts[short] = corners[corner]!;
      shorts[short + 1] = corners[cornerTotal + corner]!;
      shorts[short + 2] = corners[2 * cornerTotal + corner]!;
      shorts[short + 3] = building;
      const byte = corner * STRIDE + 8;
      bytes[byte] = Math.round(nx * scale);
      bytes[byte + 1] = Math.round(ny * scale);
      bytes[byte + 2] = Math.round(nz * scale);
      bytes[byte + 3] = roof === 2 ? -127 : roof * 127;
    }
    firstCorner += cornerCount;
  }
  return { vertices, indices, solidCount };
}

/** The triangles of one building, as corners in metres east, north and up of the origin. */
export function trianglesOf(shapes: Shapes, id: string): [number, number, number][][] {
  const { corners, surfaces, triangles, stepAcross, stepUp } = shapes;
  const building = shapes.ids.indexOf(id);
  const cornerTotal = corners.length / 3;
  const surfaceTotal = surfaces.length / 4;
  const found: [number, number, number][][] = [];
  let firstCorner = 0;
  let nextTriangle = 0;
  for (let s = 0; s < surfaceTotal; s++) {
    const end = nextTriangle + surfaces[surfaceTotal + s]! * 3;
    if (surfaces[3 * surfaceTotal + s] === building) {
      for (let t = nextTriangle; t < end; t += 3) {
        found.push(
          [0, 1, 2].map((i) => {
            const corner = firstCorner + triangles[t + i]!;
            return [
              corners[corner]! * stepAcross,
              corners[cornerTotal + corner]! * stepAcross,
              corners[2 * cornerTotal + corner]! * stepUp,
            ];
          }),
        );
      }
    }
    nextTriangle = end;
    firstCorner += surfaces[s]!;
  }
  return found;
}

/** Middle of the highest metre of a building, in metres from the origin. */
export function highestPoint(shapes: Shapes, id: string): [number, number, number] | null {
  const points = trianglesOf(shapes, id).flat();
  if (points.length === 0) return null;
  const top = points.reduce((highest, [, , up]) => Math.max(highest, up), 0);
  const high = points.filter(([, , up]) => up > top - 1);
  const mean = (axis: 0 | 1) => high.reduce((sum, point) => sum + point[axis], 0) / high.length;
  return [mean(0), mean(1), top];
}
