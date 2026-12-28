import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { MercatorCoordinate } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import type { BuildingCollection } from '../src/data/buildings';
import { buildMesh, readShapes, STRIDE } from '../src/map/shapes';
import { toScreen } from '../src/map/shapes-layer';

const file = gunzipSync(readFileSync('public/data/shapes.bin'));
const shapes = readShapes(
  file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer,
);
const { features } = JSON.parse(
  readFileSync('public/data/buildings.geojson', 'utf8'),
) as BuildingCollection;

describe('building shapes', () => {
  it('has a shape for every building on the map, in the same order', () => {
    expect(shapes.ids).toEqual(features.map(({ properties }) => properties.id));
    const drawn = new Set(shapes.surfaces.subarray((shapes.surfaces.length / 4) * 3));
    expect(drawn.size).toBe(features.length);
  });

  it('puts every shape on its own outline', () => {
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
    let far = 0;
    features.forEach(({ geometry }, i) => {
      const points = (
        geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat()
      ).flat();
      const spots = points.map(([lng, lat]) => MercatorCoordinate.fromLngLat([lng!, lat!]));
      const xs = spots.map(({ x }) => (x - origin.x) / toMap[0]!);
      const ys = spots.map(({ y }) => (y - origin.y) / toMap[5]!);
      const outline = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      if (outline.some((value, side) => Math.abs(value - boxes[i]![side]!) > 1)) far++;
    });
    // The two registers are updated at different times, so a few outlines differ.
    expect(far / features.length).toBeLessThan(0.03);
  });

  it('puts windows inside their own wall', () => {
    const { vertices } = buildMesh(shapes, () => false);
    const values = new Int16Array(vertices);
    let corners = 0;
    let outside = 0;
    for (let at = 6; at < values.length; at += STRIDE / 2) {
      if (values[at + 3] === 0) continue;
      corners++;
      if (values[at]! < -4 || values[at]! > values[at + 1]! + 4) outside++;
    }
    expect(corners).toBeGreaterThan(20_000);
    expect(outside / corners).toBeLessThan(0.001);
  });

  it('keeps solid buildings and mist apart, with roofs facing up', () => {
    const isMist = (building: number) => features[building]!.properties.year === null;
    const { vertices, indices, solidCount } = buildMesh(shapes, isMist);
    const buildings = new Uint16Array(vertices);
    const normals = new Int8Array(vertices);
    const buildingOf = (index: number) => buildings[(indices[index]! * STRIDE) / 2 + 3]!;

    expect(indices.length).toBe(shapes.triangles.length);
    let mixed = 0;
    for (let i = 0; i < indices.length; i++) {
      if (isMist(buildingOf(i)) !== i >= solidCount) mixed++;
    }
    expect(mixed).toBe(0);

    let roofs = 0;
    let down = 0;
    for (let byte = 8; byte < normals.length; byte += STRIDE) {
      if (normals[byte + 3] === 0) continue;
      roofs++;
      if (normals[byte + 2]! < 0) down++;
    }
    expect(roofs).toBeGreaterThan(10_000);
    expect(down / roofs).toBeLessThan(0.001);
  });
});
