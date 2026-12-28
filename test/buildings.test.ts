import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cleanBuilding, type BuildingCollection, type BuildingProps } from '../src/data/buildings';
import { withoutModernDetails } from '../src/map/ground';

const base: BuildingProps = {
  id: '0363100012168756',
  year: 1750,
  yearKnown: true,
  height: 12.31,
  heightEstimated: false,
  floors: 4,
  roof: 'slanted',
  use: ['woonfunctie'],
};

describe('cleanBuilding', () => {
  it('leaves a good record alone', () => {
    expect(cleanBuilding(base, 2026)).toEqual(base);
  });

  it.each([1005, 9999, 1199, 2027])('treats %i as unknown', (year) => {
    expect(cleanBuilding({ ...base, year }, 2026)).toMatchObject({ year: null, yearKnown: false });
  });

  it('falls back to 9 m when the height is missing', () => {
    const height = null as unknown as number;
    expect(cleanBuilding({ ...base, height }, 2026)).toMatchObject({
      height: 9,
      heightEstimated: true,
    });
  });
});

// This also checks the real file, once the pipeline replaces the sample.
describe('public/data/buildings.geojson', () => {
  const file = new URL('../public/data/buildings.geojson', import.meta.url);
  const data = JSON.parse(readFileSync(file, 'utf8')) as BuildingCollection;

  it('has unique ids', () => {
    const ids = data.features.map((feature) => feature.properties.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('follows the shared format', () => {
    for (const { geometry, properties } of data.features) {
      expect(['Polygon', 'MultiPolygon']).toContain(geometry.type);
      expect(Object.keys(properties).sort()).toEqual(Object.keys(base).sort());
      expect(typeof properties.id).toBe('string');
      expect(properties.yearKnown).toBe(properties.year !== null);
      expect(cleanBuilding(properties, new Date().getFullYear())).toEqual(properties);
    }
  });
});

describe('withoutModernDetails', () => {
  it('removes buildings, pins, arrows and road numbers, and nothing else', () => {
    const style = withoutModernDetails({
      version: 8,
      sources: { osm: { type: 'vector', url: 'https://example.com' } },
      layers: [
        { id: 'background', type: 'background' },
        { id: 'road', type: 'line', source: 'osm', 'source-layer': 'transportation' },
        { id: 'building', type: 'fill', source: 'osm', 'source-layer': 'building' },
        { id: 'building-3d', type: 'fill-extrusion', source: 'osm', 'source-layer': 'building' },
        { id: 'shops', type: 'symbol', source: 'osm', 'source-layer': 'poi' },
        { id: 'road_one_way_arrow', type: 'symbol', source: 'osm', 'source-layer': 'transportation' },
        { id: 'road_shield_us', type: 'symbol', source: 'osm', 'source-layer': 'transportation_name' },
      ],
    });
    expect(style.layers.map((layer) => layer.id)).toEqual(['background', 'road']);
  });
});
