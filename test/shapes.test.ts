import { readdirSync } from 'node:fs';
import { MercatorCoordinate } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import { LANDMARKS } from '../src/data/landmarks';
import { readOverview } from '../src/data/overview';
import { blockShapes } from '../src/map/blocks';
import { toScreen } from '../src/map/projection';
import { buildMesh, readShapes, STRIDE, type Shapes } from '../src/map/shapes';
import { readUnzipped } from './read';

const { buildings, squares } = readOverview(readUnzipped('overview.bin'), 2026);
const real = squares.map(({ key, origin, first, count }) => ({
  origin,
  features: buildings.features.slice(first, first + count),
  shapes: readShapes(readUnzipped(`shapes/${key}.bin`)),
}));
type Features = (typeof real)[number]['features'];

/** How many shapes are more than a metre off their outline. */
function countFar(shapes: Shapes, features: Features): number {
  const count = shapes.corners.length / 3;
  const surfaces = shapes.surfaces.length / 4;
  // Where the map's own projection puts a building, in metres from the origin.
  const main = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const toMap = toScreen(main, shapes.origin);
  const boxes = features.map(() => [Infinity, Infinity, -Infinity, -Infinity]);
  let corner = 0;
  for (let s = 0; s < surfaces; s++) {
    const box = boxes[shapes.surfaces[3 * surfaces + s]!]!;
    for (const end = corner + shapes.surfaces[s]!; corner < end; corner++) {
      const x = shapes.corners[corner]! * shapes.stepAcross;
      const y = shapes.corners[count + corner]! * shapes.stepAcross;
      box[0] = Math.min(box[0]!, x);
      box[1] = Math.min(box[1]!, y);
      box[2] = Math.max(box[2]!, x);
      box[3] = Math.max(box[3]!, y);
    }
  }
  const origin = MercatorCoordinate.fromLngLat(shapes.origin);
  return features.filter(({ geometry }, i) => {
    const points = (
      geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat()
    ).flat();
    const spots = points.map(([lng, lat]) => MercatorCoordinate.fromLngLat([lng!, lat!]));
    const xs = spots.map(({ x }) => (x - origin.x) / toMap[0]!);
    const ys = spots.map(({ y }) => (y - origin.y) / toMap[5]!);
    const outline = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    return outline.some((value, side) => Math.abs(value - boxes[i]![side]!) > 1);
  }).length;
}

describe('squares of real shapes', () => {
  it('hold every building once, in the order of the overview', () => {
    expect(readdirSync('public/data/shapes').length).toBe(squares.length);
    for (const { shapes, features } of real) {
      expect(shapes.ids).toEqual(features.map(({ properties }) => properties.id));
      const drawn = new Set(shapes.surfaces.subarray((shapes.surfaces.length / 4) * 3));
      expect(drawn.size).toBe(features.length);
    }
  });

  it('put every shape on its own outline', () => {
    const far = real.reduce((sum, { shapes, features }) => sum + countFar(shapes, features), 0);
    // The two registers are updated at different times, so a few outlines differ.
    expect(far / buildings.features.length).toBeLessThan(0.035);
  });

  it('put windows inside their own wall', () => {
    let corners = 0;
    let outside = 0;
    for (const { shapes } of real) {
      const values = new Int16Array(buildMesh(shapes, () => false).vertices);
      for (let at = 6; at < values.length; at += STRIDE / 2) {
        if (values[at + 3] === 0) continue;
        corners++;
        if (values[at]! < -4 || values[at]! > values[at + 1]! + 4) outside++;
      }
    }
    expect(corners).toBeGreaterThan(20_000);
    expect(outside / corners).toBeLessThan(0.001);
  });

  it('keep solid buildings and mist apart, with roofs facing up', () => {
    let mixed = 0;
    let roofs = 0;
    let down = 0;
    for (const { shapes, features } of real) {
      const isMist = (building: number) => features[building]!.properties.year === null;
      const { vertices, indices, solidCount } = buildMesh(shapes, isMist);
      const numbers = new Uint16Array(vertices);
      const normals = new Int8Array(vertices);
      expect(indices.length).toBe(shapes.triangles.length);
      for (let i = 0; i < indices.length; i++) {
        if (isMist(numbers[(indices[i]! * STRIDE) / 2 + 3]!) !== i >= solidCount) mixed++;
      }
      for (let byte = 8; byte < normals.length; byte += STRIDE) {
        if (normals[byte + 3] === 0) continue;
        roofs++;
        if (normals[byte + 2]! < 0) down++;
      }
    }
    expect(mixed).toBe(0);
    expect(roofs).toBeGreaterThan(10_000);
    expect(down / roofs).toBeLessThan(0.001);
  });
});

describe('plain blocks', () => {
  const blocks = real.map(({ features, origin }) => ({ features, shapes: blockShapes(features, origin) }));

  it('stand on the outline of every building', () => {
    for (const { features, shapes } of blocks) {
      const drawn = new Set(shapes.surfaces.subarray((shapes.surfaces.length / 4) * 3));
      expect(drawn.size).toBe(features.length);
      expect(countFar(shapes, features)).toBe(0);
    }
  });

  it('keep the real shape of a landmark', () => {
    const landmarks = readShapes(readUnzipped('landmarks.bin'));
    expect(landmarks.ids.length).toBe(LANDMARKS.flatMap(({ ids }) => ids).length);
    for (const { features, origin, shapes } of real) {
      const mixed = blockShapes(features, origin, landmarks);
      expect(countFar(mixed, features)).toBeLessThanOrEqual(countFar(shapes, features));
      features.forEach(({ properties }, i) => {
        if (!landmarks.ids.includes(properties.id)) return;
        expect(Math.abs(mixed.tops[i]! - shapes.tops[i]!)).toBeLessThanOrEqual(1);
      });
    }
  });

  it('have a roof that faces up and walls that face out', () => {
    const square = [[0, 0], [0.0001, 0], [0.0001, 0.0001], [0, 0.0001], [0, 0]];
    const features = [square, [...square].reverse()].map((ring, i) => ({
      ...buildings.features[i]!,
      geometry: { type: 'Polygon' as const, coordinates: [ring] },
    }));
    const { vertices } = buildMesh(blockShapes(features, [0.00005, 0.00005]), () => false);
    const places = new Int16Array(vertices);
    const normals = new Int8Array(vertices);
    for (let at = 0; at < vertices.byteLength; at += STRIDE) {
      const [x, y] = [places[at / 2]!, places[at / 2 + 1]!];
      const [nx, ny, nz] = [normals[at + 8]!, normals[at + 9]!, normals[at + 10]!];
      if (normals[at + 11]) expect(nz).toBe(127);
      else expect(x * nx + y * ny).toBeGreaterThan(0);
    }
  });
});
