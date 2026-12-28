import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { BuildingCollection } from '../src/data/buildings';
import { LANDMARKS } from '../src/data/landmarks';
import { highestPoint, readShapes } from '../src/map/shapes';
import { describeBuilding } from '../src/ui/describe';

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

  it('reach their known height', () => {
    const file = gunzipSync(readFileSync('public/data/shapes.bin'));
    const shapes = readShapes(
      file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer,
    );
    for (const { name, ids, height } of LANDMARKS) {
      const top = highestPoint(shapes, ids[0]!);
      expect(top, name).not.toBeNull();
      if (height) expect(top![2], name).toBeCloseTo(height, 0);
    }
  });
});
