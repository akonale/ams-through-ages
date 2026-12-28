import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BuildingCollection } from '../src/data/buildings';
import type { Places } from '../src/data/places';

const read = (name: string): unknown => JSON.parse(readFileSync(`public/data/${name}`, 'utf8'));

describe('public/data/places.json', () => {
  const { places } = read('places.json') as { places: Places };
  const { features } = read('buildings.geojson') as BuildingCollection;

  it('only names buildings that are on the map', () => {
    const ids = new Set(features.map(({ properties }) => properties.id));
    expect(Object.keys(places).filter((id) => !ids.has(id))).toEqual([]);
  });

  it('gives every place a name and a kind', () => {
    const all = Object.values(places).flat();
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter(([name, kind]) => !name || !kind)).toEqual([]);
  });
});
