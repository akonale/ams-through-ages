import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Addresses } from '../src/data/addresses';
import type { BuildingCollection } from '../src/data/buildings';

const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../public/data/${name}`, import.meta.url), 'utf8'));

describe('public/data/addresses.json', () => {
  const addresses = read('addresses.json') as Addresses;
  const { features } = read('buildings.geojson') as BuildingCollection;

  it('only names buildings that are on the map', () => {
    const ids = new Set(features.map((feature) => feature.properties.id));
    expect(Object.keys(addresses).filter((id) => !ids.has(id))).toEqual([]);
  });

  it('covers nearly every building with a street and a number', () => {
    const lines = Object.values(addresses);
    expect(lines.length).toBeGreaterThan(features.length * 0.9);
    expect(lines.filter((line) => !/^\D.* \d/.test(line))).toEqual([]);
  });
});
