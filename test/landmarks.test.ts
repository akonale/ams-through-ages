import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BuildingCollection } from '../src/data/buildings';
import { readOverview } from '../src/data/overview';
import { DISTRICTS } from '../src/data/districts';
import { LANDMARKS } from '../src/data/landmarks';
import { describeBuilding } from '../src/ui/describe';
import { readUnzipped } from './read';

const { features } = JSON.parse(
  readFileSync('public/data/buildings.geojson', 'utf8'),
) as BuildingCollection;
const byId = new Map(features.map(({ properties }) => [properties.id, properties]));

describe('landmarks', () => {
  it('are all in the building data, with a known year', () => {
    for (const { name, ids, year } of LANDMARKS) {
      for (const id of ids) {
        expect(byId.get(id)?.yearKnown, name).toBe(true);
        if (year) expect(byId.get(id)!.year, name).toBe(year);
      }
    }
  });

  it('name a source, and explain every corrected year', () => {
    for (const { name, fact, source, year, yearNote } of LANDMARKS) {
      expect(fact, name).toMatch(/\.$/);
      expect(source, name).toMatch(/^https:\/\//);
      expect(yearNote !== undefined, name).toBe(year !== undefined);
    }
  });

  it('have their own card', () => {
    const church = byId.get(LANDMARKS[0]!.ids[0]!)!;
    expect(describeBuilding(church)).toMatchObject({
      title: 'Westerkerk',
      size: 'Built in 1631, 87 m tall',
    });
  });

  it('reach their known height, and have a place for their name', () => {
    const { buildings, tops, peaks } = readOverview(readUnzipped('overview.bin'), 2026);
    for (const { name, ids, crown } of LANDMARKS) {
      const at = buildings.features.findIndex(({ properties }) => properties.id === ids[0]);
      expect(tops[at], name).toBeGreaterThan(0);
      if (crown) expect(tops[at], name).toBeCloseTo(crown.to, 0);
      const [lng, lat] = peaks[ids[0]!]!;
      const corners = buildings.features[at]!.geometry.coordinates.flat(3) as number[];
      const [lngs, lats] = [0, 1].map((axis) => corners.filter((_, i) => i % 2 === axis));
      expect(lng, name).toBeGreaterThan(Math.min(...lngs!) - 1e-5);
      expect(lng, name).toBeLessThan(Math.max(...lngs!) + 1e-5);
      expect(lat, name).toBeGreaterThan(Math.min(...lats!) - 1e-5);
      expect(lat, name).toBeLessThan(Math.max(...lats!) + 1e-5);
    }
  });

  it('keep the view from afar calm: only a few names always show', () => {
    const always = [...LANDMARKS, ...DISTRICTS].filter(({ rank }) => rank === 1);
    expect(always.length).toBeLessThanOrEqual(10);
    for (const { name, rank } of [...LANDMARKS, ...DISTRICTS]) expect([1, 2, 3], name).toContain(rank);
  });
});
