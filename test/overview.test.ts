import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BuildingCollection } from '../src/data/buildings';
import { readOverview, type Overview } from '../src/data/overview';
import { lookAt, type Bounds } from '../src/map/detail';
import { ShapeStore } from '../src/map/shape-store';
import { ringArea } from '../src/sound/score';
import { readUnzipped } from './read';

const overview = readOverview(readUnzipped('overview.bin'), 2026);
const { features } = JSON.parse(
  readFileSync('public/data/buildings.geojson', 'utf8'),
) as BuildingCollection;

describe('overview', () => {
  it('says the same about every building as the register file', () => {
    const byId = new Map(overview.buildings.features.map((f) => [f.properties.id, f]));
    expect(byId.size).toBe(features.length);
    let different = 0;
    for (const { properties, geometry } of features) {
      const found = byId.get(properties.id)!;
      expect(found.properties).toEqual(properties);
      expect(found.geometry.type).toBe(geometry.type);
      const outer = (g: typeof geometry) =>
        (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0]![0])!;
      const area = ringArea(outer(geometry));
      if (Math.abs(ringArea(outer(found.geometry)) - area) > Math.max(2, area * 0.05)) different++;
    }
    expect(different).toBe(0);
  });

  it('puts every building in one square', () => {
    let next = 0;
    for (const { first, count } of overview.squares) {
      expect(first).toBe(next);
      next += count;
    }
    expect(next).toBe(features.length);
  });
});

describe('what a square looks like', () => {
  // A camera in the origin that looks north: across, up, depth, distance.
  const matrix = [1, 0, 0, 0, 0, 0, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0];
  const at = (north: number, east = 0): Bounds => ({
    west: east - 10,
    east: east + 10,
    south: north - 10,
    north: north + 10,
    top: 10,
  });

  it('has real shapes from close by and blocks from far away', () => {
    expect(lookAt(matrix, at(50), 100, false)).toMatchObject({ visible: true, detailed: true });
    expect(lookAt(matrix, at(500), 100, false)).toEqual({ visible: true, detailed: false, urgency: 0 });
  });

  it('does not flicker at the distance where it changes', () => {
    expect(lookAt(matrix, at(120), 100, false).detailed).toBe(false);
    expect(lookAt(matrix, at(120), 100, true).detailed).toBe(true);
  });

  it('is left out behind the camera, and loads first when it is near and on the screen', () => {
    expect(lookAt(matrix, at(-50), 100, false)).toMatchObject({ visible: false, urgency: 0 });
    const near = lookAt(matrix, at(30), 100, false);
    const far = lookAt(matrix, at(80), 100, false);
    const beside = lookAt(matrix, at(50, 80), 100, false);
    expect(beside).toMatchObject({ visible: false, detailed: true });
    expect(near.urgency).toBeGreaterThan(far.urgency);
    expect(far.urgency).toBeGreaterThan(beside.urgency);
    expect(beside.urgency).toBeGreaterThan(0);
  });
});

describe('shape store', () => {
  const [a, b] = overview.squares as [Overview['squares'][number], Overview['squares'][number]];

  it('finds the square of a building, and shares a request that is under way', async () => {
    const asked: string[] = [];
    const store = new ShapeStore('shapes/', overview, async (url) => {
      asked.push(url);
      return readUnzipped(url);
    });
    const { id } = overview.buildings.features[b.first]!.properties;
    const [one, two] = await Promise.all([store.loadFor(id), store.load(b.key)]);
    expect(one).toBe(two);
    expect(one.ids).toContain(id);
    expect(asked).toEqual([`shapes/${b.key}.bin`]);
  });

  it('waits a while after a failure', async () => {
    const store = new ShapeStore('shapes/', overview, () => Promise.reject(new Error('offline')));
    await expect(store.load(a.key)).rejects.toThrow('offline');
    expect(store.canLoad(a.key)).toBe(false);
    expect(store.canLoad(b.key)).toBe(true);
  });
});
