import { describe, expect, it } from 'vitest';
import type { BuildingCollection } from '../src/data/buildings';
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
  // A diamond, so the corners of its bounding box are outside it.
  const area = createArea({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [[[4.88, 52.37], [4.89, 52.38], [4.88, 52.39], [4.87, 52.38], [4.88, 52.37]]],
        },
      },
    ],
  } as unknown as BuildingCollection);

  it('leaves a place among the buildings alone', () => {
    expect(area.nearest([4.881, 52.381])).toEqual([4.881, 52.381]);
  });

  it('pulls a place outside back to the edge, corners included', () => {
    const far = area.nearest([4.95, 52.38]);
    expect(far[0]).toBeCloseTo(4.89, 6);
    expect(far[1]).toBeCloseTo(52.38, 6);
    const corner = area.nearest([4.889, 52.389]);
    expect(Math.abs(corner[0] - 4.88) / 0.01 + Math.abs(corner[1] - 52.38) / 0.01).toBeCloseTo(1, 6);
  });

  it('gives a wider closed outline', () => {
    const ring = area.outline(100);
    expect(ring[0]).toEqual(ring.at(-1));
    expect(Math.max(...ring.map(([, lat]) => lat))).toBeCloseTo(52.39 + 100 / 111_320, 5);
  });
});
