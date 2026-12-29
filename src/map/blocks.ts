import earcut, { flatten } from 'earcut';
import type { Position } from 'geojson';
import { MercatorCoordinate } from 'maplibre-gl';
import type { BuildingCollection } from '../data/buildings';
import { CROWN, EARTH_CIRCUMFERENCE, ROOF, type Shapes } from './shapes';

const STEP_ACROSS = 0.05;
const STEP_UP = 0.01;
const PLAIN_WALL = 0;

/**
 * Plain blocks in the same form as the real shapes: walls straight up from the
 * outline and a flat roof. They stand in for buildings that are far away, or
 * whose real shape is still loading. Landmarks keep their real walls and roofs,
 * because people know them by their towers.
 */
export function blockShapes(
  features: BuildingCollection['features'],
  origin: [number, number],
  landmarks: Shapes | null = null,
): Shapes {
  const east: number[] = [];
  const north: number[] = [];
  const up: number[] = [];
  const surfaces: [number, number, number, number][] = [];
  const triangles: number[] = [];
  const tops: number[] = [];

  const zero = MercatorCoordinate.fromLngLat(origin);
  const perMetre = 1 / (EARTH_CIRCUMFERENCE * Math.cos((origin[1] * Math.PI) / 180));
  const toSteps = ([lng, lat]: Position): [number, number] => {
    const { x, y } = MercatorCoordinate.fromLngLat([lng!, lat!]);
    const scale = perMetre * STEP_ACROSS;
    return [Math.round((x - zero.x) / scale), Math.round((zero.y - y) / scale)];
  };
  const add = (x: number, y: number, z: number) => {
    east.push(x);
    north.push(y);
    up.push(z);
  };

  /** Copies a landmark, and returns its highest point. */
  const copy = (from: Shapes, number: number, building: number): number => {
    const { corners, surfaces: list, triangles: joined, stepAcross, stepUp } = from;
    const [shiftX, shiftY] = toSteps(from.origin);
    const cornerTotal = corners.length / 3;
    const total = list.length / 4;
    let first = 0;
    let next = 0;
    for (let s = 0; s < total; s++) {
      const [count, faces, kind, owner] = [0, 1, 2, 3].map((column) => list[column * total + s]!) as [
        number,
        number,
        number,
        number,
      ];
      if (owner === number) {
        for (let c = first; c < first + count; c++) {
          add(
            Math.round((corners[c]! * stepAcross) / STEP_ACROSS) + shiftX,
            Math.round((corners[cornerTotal + c]! * stepAcross) / STEP_ACROSS) + shiftY,
            Math.round((corners[2 * cornerTotal + c]! * stepUp) / STEP_UP),
          );
        }
        for (let t = next; t < next + faces * 3; t++) triangles.push(joined[t]!);
        surfaces.push([count, faces, kind === ROOF || kind === CROWN ? kind : PLAIN_WALL, building]);
      }
      first += count;
      next += faces * 3;
    }
    return Math.round((from.tops[number]! * stepUp) / STEP_UP);
  };

  features.forEach(({ geometry, properties }, building) => {
    const landmark = landmarks?.ids.indexOf(properties.id) ?? -1;
    if (landmarks && landmark >= 0) {
      tops.push(copy(landmarks, landmark, building));
      return;
    }
    const top = Math.round(properties.height / STEP_UP);
    tops.push(top);
    const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const part of parts) {
      // Outer ring anticlockwise and holes clockwise, so walls face out.
      const rings = part.map((closed, index) => {
        const ring = closed.slice(0, -1).map(toSteps);
        return signedArea(ring) > 0 === (index === 0) ? ring : ring.reverse();
      });
      const { vertices, holes } = flatten(rings);
      const roof = earcut(vertices, holes);
      for (let i = 0; i < roof.length; i += 3) {
        const [a, b, c] = [roof[i]!, roof[i + 1]!, roof[i + 2]!];
        const corner = (at: number) => [vertices[2 * at]!, vertices[2 * at + 1]!] as [number, number];
        if (signedArea([corner(a), corner(b), corner(c)]) > 0) triangles.push(a, b, c);
        else triangles.push(a, c, b);
      }
      if (roof.length) {
        for (const ring of rings) for (const [x, y] of ring) add(x, y, top);
        surfaces.push([vertices.length / 2, roof.length / 3, ROOF, building]);
      }
      for (const ring of rings) {
        ring.forEach(([x, y], i) => {
          const [nextX, nextY] = ring[(i + 1) % ring.length]!;
          add(x, y, 0);
          add(nextX, nextY, 0);
          add(nextX, nextY, top);
          add(x, y, top);
          triangles.push(0, 1, 2, 0, 2, 3);
          surfaces.push([4, 2, PLAIN_WALL, building]);
        });
      }
    }
  });

  return {
    origin,
    stepAcross: STEP_ACROSS,
    stepUp: STEP_UP,
    ids: features.map(({ properties }) => properties.id),
    tops,
    corners: Int16Array.from([east, north, up].flat()),
    surfaces: Uint16Array.from([0, 1, 2, 3].flatMap((column) => surfaces.map((s) => s[column]!))),
    triangles: Uint16Array.from(triangles),
    facades: new Int16Array(0),
  };
}

/** Positive when the corners run anticlockwise. */
function signedArea(ring: [number, number][]): number {
  return ring.reduce((sum, [x, y], i) => {
    const [nextX, nextY] = ring[(i + 1) % ring.length]!;
    return sum + x * nextY - nextX * y;
  }, 0);
}
