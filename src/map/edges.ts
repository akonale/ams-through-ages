import { STRIDE, type Shapes } from './shapes';

/** Shorter edges than this, in metres, would only be specks of ink. */
const SHORTEST = 0.6;
/** Edges between faces that are closer to flat than this stay blank. */
const FLAT = 0.985;

/**
 * Finds the lines a draughtsman would draw: where two faces of a building meet
 * at an angle. Returns pairs of corners, for the vertices from buildMesh().
 */
export function findEdges(
  shapes: Pick<Shapes, 'corners' | 'surfaces' | 'triangles' | 'stepAcross' | 'stepUp'>,
  vertices: ArrayBuffer,
): Uint32Array<ArrayBuffer> {
  const normals = new Int8Array(vertices);
  const { corners, surfaces, triangles, stepAcross, stepUp } = shapes;
  const cornerTotal = corners.length / 3;
  const surfaceTotal = surfaces.length / 4;

  // The same place gets the same number, whichever face it belongs to.
  const places = new Map<number, number>();
  const placeOf = new Uint32Array(cornerTotal);
  for (let c = 0; c < cornerTotal; c++) {
    const key =
      ((corners[c]! + 32768) * 65536 + corners[cornerTotal + c]! + 32768) * 65536 +
      corners[2 * cornerTotal + c]! +
      32768;
    let place = places.get(key);
    if (place === undefined) places.set(key, (place = places.size));
    placeOf[c] = place;
  }

  /** 1 when two corners belong to faces that point the same way. */
  const likeness = (a: number, b: number) => {
    let sum = 0;
    for (let i = 8; i < 11; i++) sum += normals[a * STRIDE + i]! * normals[b * STRIDE + i]!;
    return sum / (127 * 127);
  };
  const isLong = (a: number, b: number) => {
    const up = [corners[2 * cornerTotal + a]! * stepUp, corners[2 * cornerTotal + b]! * stepUp];
    if (up[0]! < 0.05 && up[1]! < 0.05) return false;
    return (
      Math.hypot(
        (corners[a]! - corners[b]!) * stepAcross,
        (corners[cornerTotal + a]! - corners[cornerTotal + b]!) * stepAcross,
        up[0]! - up[1]!,
      ) >= SHORTEST
    );
  };

  /** Edge between two places, with the corners of the first face that has it. */
  const found = new Map<number, [number, number]>();
  const lines: number[] = [];
  let first = 0;
  let next = 0;
  for (let s = 0; s < surfaceTotal; s++) {
    const count = surfaces[surfaceTotal + s]!;
    // Inside a face, two triangles share an edge. The outline has it only once.
    const outline = new Map<number, [number, number]>();
    for (let t = 0; t < count; t++, next += 3) {
      for (let i = 0; i < 3; i++) {
        const a = first + triangles[next + i]!;
        const b = first + triangles[next + ((i + 1) % 3)]!;
        const [low, high] = [placeOf[a]!, placeOf[b]!].sort((x, y) => x - y) as [number, number];
        const key = low * 2 ** 20 + high;
        if (outline.has(key)) outline.delete(key);
        else outline.set(key, [a, b]);
      }
    }
    for (const [key, edge] of outline) {
      const other = found.get(key);
      if (!other) {
        found.set(key, edge);
        continue;
      }
      found.delete(key);
      if (likeness(edge[0], other[0]) < FLAT && isLong(...edge)) lines.push(...edge);
    }
    first += surfaces[s]!;
  }
  // What is left belongs to one face only, such as a wall above a lower neighbour.
  for (const edge of found.values()) if (isLong(...edge)) lines.push(...edge);
  return new Uint32Array(lines);
}
