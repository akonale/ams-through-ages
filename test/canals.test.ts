import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { CanalCollection, FieldCollection, WallCollection } from '../src/data/canals';
import { createPacing } from '../src/time/pacing';
import { createPresence } from '../src/time/presence';

const read = (name: string) =>
  JSON.parse(readFileSync(`public/data/${name}.geojson`, 'utf8')) as unknown;
const canals = (read('canals') as CanalCollection).features.map(({ properties }) => properties);
const fields = (read('fields') as FieldCollection).features;
const pacing = createPacing([1650, 1750, 1890, 1891, 1990], 1600, 2033);

describe('presence', () => {
  const at = (lifetime: Parameters<typeof createPresence>[0], duration = 0.025) => {
    const presence = createPresence(lifetime, pacing, 1600, duration);
    return (year: number) => presence(pacing.progressAt(year));
  };

  it('comes when it was dug and goes when it was filled', () => {
    const canal = at({ from: 1612, goingFrom: 1861, gone: 1861 });
    expect([1600, 1611, 1700, 1860, 1900, 2026].map(canal)).toEqual([0, 0, 1, 1, 0, 0]);
  });

  it('goes slowly when the work took years', () => {
    const canal = at({ from: 1612, goingFrom: 1830, gone: 1865 });
    expect(canal(1848)).toBeGreaterThan(0.2);
    expect(canal(1848)).toBeLessThan(0.8);
    expect(canal(1875)).toBe(0);
  });

  it('is always there without a date, and never moves with reduced motion', () => {
    expect(at({ from: null, goingFrom: null, gone: null })(1600)).toBe(1);
    const still = at({ from: 1612, goingFrom: null, gone: null }, 0);
    expect([still(1611.9), still(1612)]).toEqual([0, 1]);
  });
});

describe('canal data', () => {
  it('has the filled-in canals with their years', () => {
    const filled = canals.filter(({ kind }) => kind === 'filled');
    expect(Object.fromEntries(filled.map((c) => [c.name, c.filled]))).toEqual({
      Goudsbloemgracht: 1857,
      Anjeliersgracht: 1861,
      Rozengracht: 1889,
      Elandsgracht: 1891,
      Lindengracht: 1895,
      Palmgracht: 1895,
      'Nieuwezijds Voorburgwal': 1884,
      'Nieuwezijds Achterburgwal': 1867,
      Martelaarsgracht: 1884,
      Spui: 1882,
      Damrak: 1883,
      Rokin: 1933,
      Warmoesgracht: 1894,
      Vijzelgracht: 1933,
      Stationseiland: 1882,
    });
  });

  it('names a source for every year, and marks what is estimated', () => {
    for (const canal of canals) {
      expect(canal.dug === null).toBe(canal.dugSource === null);
      expect(canal.filled === null).toBe(canal.filledSource === null);
      // The station island is measured. The other filled-in water is not.
      if (canal.kind === 'filled' && canal.line) expect(canal.widthEstimated).toBe(true);
    }
    expect(new Set(canals.map(({ id }) => id)).size).toBe(canals.length);
  });

  it('has the fields that the city grew over', () => {
    const laidOut = Object.fromEntries(fields.map(({ properties: { id, laidOut: year } }) => [id, year]));
    expect(laidOut).toMatchObject({
      'fields-west': 1612,
      'fields-south': 1658,
      'fields-museum': 1872,
      'fields-noord': 1877,
      // A canal through the fields has their colour until it is dug.
      'fields-noord-Noordhollandsch Kanaal': 1824,
    });
    // No canal can be older than the fields it was dug in.
    const south = canals.filter(({ id, kind }) => id.endsWith('-south') && kind === 'canal');
    expect(south.length).toBeGreaterThan(2);
    for (const { dug } of south) expect(dug).toBeGreaterThanOrEqual(1658);
  });

  it('has a wall that stood from 1613 until it came down', () => {
    const [wall] = (read('city-wall') as WallCollection).features;
    expect(wall!.properties).toMatchObject({ built: 1613, demolishedFrom: 1830, demolished: 1865 });
  });
});
