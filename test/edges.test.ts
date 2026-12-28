import { expect, it } from 'vitest';
import { findEdges } from '../src/map/edges';
import { STRIDE } from '../src/map/shapes';
import { sunlit } from '../src/map/shapes-layer';

/** Square faces of 10 m, each with its own four corners and a normal. */
function mesh(faces: { corners: number[][]; normal: number[] }[]) {
  const all = faces.flatMap(({ corners }) => corners);
  const vertices = new ArrayBuffer(all.length * STRIDE);
  const bytes = new Int8Array(vertices);
  faces.forEach(({ normal }, face) => {
    for (let c = 0; c < 4; c++) {
      normal.forEach((n, i) => (bytes[(face * 4 + c) * STRIDE + 8 + i] = n * 127));
    }
  });
  const each = (value: number) => faces.map(() => value);
  const shapes = {
    corners: new Int16Array([0, 1, 2].flatMap((axis) => all.map((corner) => corner[axis]!))),
    surfaces: new Uint16Array([...each(4), ...each(2), ...each(0), ...each(0)]),
    triangles: new Uint16Array(faces.flatMap(() => [0, 1, 2, 0, 2, 3])),
    stepAcross: 1,
    stepUp: 1,
  };
  return findEdges(shapes, vertices);
}

const wall = {
  corners: [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]],
  normal: [0, -1, 0],
};
const roof = {
  corners: [[0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]],
  normal: [0, 0, 1],
};
const nextWall = {
  corners: [[10, 0, 0], [20, 0, 0], [20, 0, 10], [10, 0, 10]],
  normal: [0, -1, 0],
};

it('draws every outline once, without the line on the ground or across a face', () => {
  // Three sides of the wall and three more of the roof.
  expect(mesh([wall, roof]).length / 2).toBe(6);
});

it('draws no line between two faces that make one flat wall', () => {
  // Left, right and two tops.
  expect(mesh([wall, nextWall]).length / 2).toBe(4);
});

it('lets only solid faces towards the sun cast a shadow', () => {
  const vertices = new ArrayBuffer(3 * STRIDE);
  const normals = new Int8Array(vertices);
  normals[8 + 2] = 127; // faces up
  normals[STRIDE + 8 + 1] = 127; // faces north, away from the sun
  normals[2 * STRIDE + 8 + 2] = 127; // faces up, but is mist
  const indices = new Uint32Array([0, 0, 0, 1, 1, 1, 2, 2, 2]);
  expect([...sunlit({ vertices, indices, solidCount: 6 })]).toEqual([0, 0, 0]);
});
