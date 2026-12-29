import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BuildingCollection } from '../src/data/buildings';
import AREA from '../config/area.json';
import { createArea } from '../src/map/area';
import { roadVisibility, scaleOpacity } from '../src/map/fade-roads';

describe('road fade', () => {
  it('is faint in the first year and normal today', () => {
    expect(roadVisibility(1600, 1612, 2026)).toBe(0);
    expect(roadVisibility(1612, 1612, 2026)).toBe(0);
    expect(roadVisibility(1625, 1612, 2026)).toBeCloseTo(0.45);
    expect(roadVisibility(2026, 1612, 2026)).toBe(1);
    expect(roadVisibility(2033, 1612, 2026)).toBe(1);
  });

  it('keeps zoom ramps intact', () => {
    expect(scaleOpacity(undefined, 0.5)).toBe(0.5);
    expect(scaleOpacity(0.8, 0.5)).toBe(0.4);
    expect(
      scaleOpacity(['interpolate', ['linear'], ['zoom'], 12, 0, 12.5, 1], 0.5),
    ).toEqual(['interpolate', ['linear'], ['zoom'], 12, 0, 12.5, 0.5]);
    expect(scaleOpacity(['get', 'opacity'], 0.5)).toBeNull();
  });
});

describe('area', () => {
  // A square with a bite out of its east side, so part of its bounding box is outside it.
  const area = createArea({
    '40': [[4.86, 52.36], [4.9, 52.36], [4.9, 52.4], [4.86, 52.4], [4.86, 52.36]],
    '0': [[4.87, 52.37], [4.89, 52.37], [4.88, 52.38], [4.89, 52.39], [4.87, 52.39], [4.87, 52.37]],
  });

  it('leaves a place among the buildings alone', () => {
    expect(area.nearest([4.876, 52.381])).toEqual([4.876, 52.381]);
  });

  it('leaves a place next to a dent alone', () => {
    expect(area.nearest([4.888, 52.3705])).toEqual([4.888, 52.3705]);
  });

  it('pulls a place outside back to the edge, dents included', () => {
    const far = area.nearest([4.86, 52.38]);
    expect(far[0]).toBeCloseTo(4.87, 6);
    expect(far[1]).toBeCloseTo(52.38, 6);
    const [lng, lat] = area.nearest([4.8875, 52.381]);
    expect(Math.abs(lng - 4.88) / 0.01).toBeCloseTo(Math.abs(lat - 52.38) / 0.01, 5);
  });

  it('starts with the edge itself, whatever the order in the file', () => {
    expect(area.edges[0]![0]).toEqual([4.87, 52.37]);
    expect(area.edges).toHaveLength(2);
  });

  it('has every building of the map inside the edge that was written for it', () => {
    const real = createArea(AREA);
    const buildings = JSON.parse(readFileSync('public/data/buildings.geojson', 'utf8')) as BuildingCollection;
    const outside = buildings.features.filter(({ geometry }) => {
      const ring = geometry.type === 'Polygon' ? geometry.coordinates[0]! : geometry.coordinates[0]![0]!;
      const [lng, lat] = ring[0] as [number, number];
      const [x, y] = real.nearest([lng, lat]);
      return Math.hypot((x - lng) * 68_000, (y - lat) * 111_320) > 5;
    });
    expect(outside).toEqual([]);
  });
});
