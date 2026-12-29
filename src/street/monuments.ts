import { BufferAttribute, BufferGeometry } from 'three';
import type { Monument } from '../data/monuments';
import { monumentShapes } from '../map/monuments';
import { riseStartProgress, type RiseTiming } from '../time/rise';
import { ROOF } from './geometry';

/** A monument for the material of the houses, measured from its own place on the ground. */
export function buildMonument(monument: Monument, timing: RiseTiming): BufferGeometry {
  const { corners, surfaces, triangles, stepAcross, stepUp } = monumentShapes(monument);
  const count = corners.length / 3;
  const position = new Float32Array(count * 3);
  const house = new Float32Array(count * 4);
  const look = new Float32Array(count * 4);
  const start = riseStartProgress(monument.name, monument.from, timing);
  for (let i = 0; i < count; i++) {
    position.set(
      [corners[i]! * stepAcross, corners[count * 2 + i]! * stepUp, -corners[count + i]! * stepAcross],
      i * 3,
    );
    // Without a year the shader paints it as plain light stone.
    house.set([start, monument.height, 0.5, 0], i * 4);
    look.set([ROOF, 0, 0, 0], i * 4);
  }
  const index: number[] = [];
  const faces = surfaces.length / 4;
  let corner = 0;
  let triangle = 0;
  for (let s = 0; s < faces; s++) {
    for (const end = triangle + surfaces[faces + s]! * 3; triangle < end; triangle++) {
      index.push(corner + triangles[triangle]!);
    }
    corner += surfaces[s]!;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('house', new BufferAttribute(house, 4));
  geometry.setAttribute('look', new BufferAttribute(look, 4));
  geometry.setAttribute('wall', new BufferAttribute(new Float32Array(count * 4), 4));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}
