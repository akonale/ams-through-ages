import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Bridge } from '../src/data/canals';
import { BRIDGE_STRIDE, buildBridges, openings, roadHeight } from '../src/map/bridges';

const bridges = JSON.parse(readFileSync('public/data/bridges.json', 'utf8')) as Bridge[];

describe('bridge data', () => {
  it('has the bridges with two sides that run the same way', () => {
    expect(bridges.length).toBeGreaterThan(50);
    for (const { left, right, piers, from } of bridges) {
      expect(left.length).toBe(right.length);
      const run = (side: [number, number][]) => [
        (side.at(-1)![0] - side[0]![0]) * 0.61,
        side.at(-1)![1] - side[0]![1],
      ];
      const [a, b] = [run(left), run(right)];
      expect(a[0]! * b[0]! + a[1]! * b[1]!).toBeGreaterThan(0);
      expect(piers.every((at) => at > 0 && at < 1)).toBe(true);
      expect(from).toBeGreaterThanOrEqual(1612);
    }
  });
});

describe('bridge shape', () => {
  const shape = { left: [[0, 8], [20, 8]], right: [[0, 0], [20, 0]] } as {
    left: [number, number][];
    right: [number, number][];
  };

  it('has one opening more than it has rows of piers', () => {
    expect(openings([], 20)).toHaveLength(1);
    expect(openings([0.33, 0.67], 20)).toHaveLength(3);
  });

  it('is highest in the middle', () => {
    expect(roadHeight(0.5, 20)).toBeGreaterThan(roadHeight(0, 20));
    expect(roadHeight(0, 20)).toBeCloseTo(roadHeight(1, 20));
  });

  it('never goes under the water, and its walls face outwards', () => {
    const { solid } = buildBridges([{ ...shape, piers: [0.5], start: 0, mist: 0 }]);
    expect(solid.length % (3 * BRIDGE_STRIDE)).toBe(0);
    for (let i = 0; i < solid.length; i += BRIDGE_STRIDE) {
      const [, y, z, , ny, nz] = solid.subarray(i, i + 6);
      expect(Number.isFinite(z)).toBe(true);
      expect(z).toBeGreaterThanOrEqual(0);
      if (Math.abs(ny!) > 0.9 && Math.abs(nz!) < 0.1) expect(Math.sign(ny!)).toBe(y! > 4 ? 1 : -1);
    }
  });
});
