import { readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { BuildingCollection } from '../src/data/buildings';
import type { CanalCollection } from '../src/data/canals';
import { LANDMARKS } from '../src/data/landmarks';
import { findViewpoint } from '../src/street/viewpoint';
import { OldCanals } from '../src/street/old-canals';
import place from '../config/place.json';
import { FACADE_SIZE, GROUND, readCell } from '../src/street/cell';
import { pavedAt } from '../src/street/laid-out';
import { hasStreets, viewAlong, viewOf } from '../src/street/connect';
import { buildEdges, buildGround, buildHouses } from '../src/street/geometry';
import { createProjection, nearestRoad, WalkMap, type StreetIndex } from '../src/street/walk-map';
import { createPacing } from '../src/time/pacing';

const FOLDER = 'public/data/street/';
const index = JSON.parse(readFileSync(`${FOLDER}index.json`, 'utf8')) as StreetIndex;
const unzip = (name: string) => {
  const bytes = gunzipSync(readFileSync(FOLDER + name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};
const map = JSON.parse(readFileSync('public/data/buildings.geojson', 'utf8')) as {
  features: BuildingCollection['features'];
};
const walk = new WalkMap(new Uint8Array(unzip('walk.bin')), index.walk);
const projection = createProjection(index.toLocal);
const timing = { pacing: createPacing([1750], 1600, 2033), startYear: 1600, duration: 0.025 };

describe('street view data', () => {
  const cells = index.cells.map((cell) => readCell(unzip(`${cell.join('-')}.bin`), 2026));

  it('has nearly every building of the map, with the same year', () => {
    const street = new Map(cells.flatMap((c) => c.buildings).map((b) => [b.id, b.year]));
    const known = map.features.filter(({ properties }) => street.has(properties.id));
    // It also has some houses just outside the edge of the map.
    expect(known.length / map.features.length).toBeGreaterThan(0.95);
    expect(known.length / street.size).toBeGreaterThan(0.9);
    for (const { properties } of known) expect(street.get(properties.id)).toBe(properties.year);
  });

  it('has consistent squares that turn into meshes', () => {
    expect(cells.length).toBe(readdirSync(FOLDER).length - 2);
    for (const cell of cells) {
      let corners = 0;
      let triangles = 0;
      for (let s = 0; s < cell.surfaces.length; s += 4) {
        corners += cell.surfaces[s]!;
        triangles += cell.surfaces[s + 1]!;
        expect(cell.surfaces[s + 2]! * FACADE_SIZE).toBeLessThan(cell.facades.length || 1);
      }
      expect(corners * 3).toBe(cell.corners.length);
      expect(triangles * 3).toBe(cell.triangles.length);
      expect(cell.ground.every(([kind]) => kind < GROUND.length)).toBe(true);
    }
    const busy = cells.reduce((a, b) => (a.corners.length > b.corners.length ? a : b));
    const houses = buildHouses(busy, timing)!;
    expect(houses.getAttribute('position').array.every(Number.isFinite)).toBe(true);
    expect(buildGround(busy).land.index!.count).toBeGreaterThan(0);
    expect(buildEdges(busy, ['kerb'])).not.toBeNull();
  });
});

describe('standing in the street', () => {
  const [west, south, east, north] = place.bbox as [number, number, number, number];
  const middle: [number, number] = [(west + east) / 2, (south + north) / 2];

  it('converts places there and back', () => {
    const [lng, lat] = projection.toLngLat(projection.toLocal(middle));
    expect(lng).toBeCloseTo(middle[0], 8);
    expect(lat).toBeCloseTo(middle[1], 8);
  });

  it('lands on a street from anywhere on the map', () => {
    for (let i = 0; i <= 8; i++) {
      for (let j = 0; j <= 8; j++) {
        const spot = projection.toLocal([
          west + ((east - west) * i) / 8,
          south + ((north - south) * j) / 8,
        ]);
        const view = viewAlong(spot, 40, index, walk);
        expect(view && walk.canStand(view.spot)).toBe(true);
        const facing = viewOf(spot, index, walk);
        expect(facing && walk.canStand(facing.spot)).toBe(true);
      }
    }
  });

  it('never walks into a wall or a canal', () => {
    let { spot } = viewAlong(projection.toLocal(middle), 0, index, walk)!;
    for (let i = 0; i < 4000; i++) {
      spot = walk.move(spot, Math.sin(i / 40) * 0.2, Math.cos(i / 60) * 0.2);
      expect(walk.canStand(spot)).toBe(true);
    }
  });

  it('knows which part of the city it covers', () => {
    expect(hasStreets(index, [4.8825, 52.3745])).toBe(true); // Bloemgracht
    expect(hasStreets(index, [4.8963, 52.3663])).toBe(true); // Rembrandtplein
    expect(hasStreets(index, [4.8686, 52.3579])).toBe(false); // Vondelpark
  });

  it('has streets around every landmark', () => {
    const outlines = new Map(map.features.map((f) => [f.properties.id, f.geometry]));
    for (const { name, ids } of LANDMARKS) {
      const geometry = outlines.get(ids[0]!)!;
      const ring = geometry.type === 'Polygon' ? geometry.coordinates[0]! : geometry.coordinates[0]![0]!;
      expect(hasStreets(index, ring[0] as [number, number]), name).toBe(true);
    }
  });

  it('finds the side of a building that can be seen', () => {
    const open = new WalkMap(new Uint8Array(25 * 200).fill(255), { step: 1, columns: 200, rows: 200 });
    const tower = {
      corners: [[95, 95], [105, 95], [105, 105], [95, 105]] as [number, number][],
      middle: [100, 100] as [number, number],
      peak: [100, 100] as [number, number],
      top: 40,
      roomAbove: 0.4,
    };
    const view = findViewpoint(tower, open, {
      visible: ([, y]) => (y < 80 ? 1 : 0),
      treesBetween: () => 0,
    })!;
    expect(view.spot[1]).toBeLessThan(80);
    expect(Math.cos(view.heading)).toBeGreaterThan(0.5); // north, towards the tower
    expect(view.pitch).toBeGreaterThan(0.2);
    expect(findViewpoint(tower, open, { visible: () => 0, treesBetween: () => 0 })).toBeNull();
  });

  it('knows street names', () => {
    const names = new Set(index.roads.map((road) => road.name));
    for (const name of ['Egelantiersgracht', 'Rozengracht', 'Westerstraat', 'Bloemgracht']) {
      expect(names).toContain(name);
    }
    const road = index.roads.find(({ name }) => name === 'Westerstraat')!;
    expect(nearestRoad(index.roads, road.line[0]!)!.distance).toBe(0);
  });

  it('starts as a meadow and gets paved', () => {
    expect(pavedAt(1600, 1612)).toBe(0);
    expect(pavedAt(1650, 1612)).toBe(1);
    // The medieval town was there all along.
    expect(pavedAt(1600, 0)).toBe(1);
  });
});

describe('canals that are streets today', () => {
  const canals = JSON.parse(readFileSync('public/data/canals.geojson', 'utf8')) as CanalCollection;
  const old = new OldCanals(canals, projection.toLocal, timing);
  const map = new WalkMap(new Uint8Array(unzip('walk.bin')), index.walk);
  map.isWater = (spot) => old.covers(spot);
  const rozengracht = canals.features.find(({ properties }) => properties.id === 'Rozengracht-filled')!;
  const [a, b] = rozengracht.properties.line!.map(projection.toLocal);
  const middle: [number, number] = [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2];
  const go = (year: number) => old.show(timing.pacing.progressAt(year));

  it('opens the Rozengracht between its two dates only', () => {
    go(1600);
    expect(old.covers(middle)).toBe(false);
    go(1750);
    expect(old.covers(middle)).toBe(true);
    expect(old.nameAt(middle)).toBe('Rozengracht');
    go(1950);
    expect(old.covers(middle)).toBe(false);
  });

  it('leaves a quay to stand on along every filled-in canal', () => {
    go(1750);
    for (const { properties } of canals.features) {
      if (properties.kind !== 'filled' || !properties.line) continue;
      const [from, to] = properties.line!.map(projection.toLocal);
      const center: [number, number] = [(from![0] + to![0]) / 2, (from![1] + to![1]) / 2];
      if (!hasStreets(index, projection.toLngLat(center))) continue;
      const quay = map.nearest(center)!;
      expect(old.covers(quay)).toBe(false);
      // The Damrak was some 40 m wide.
      expect(Math.hypot(quay[0] - center[0], quay[1] - center[1])).toBeLessThan(22);
    }
  });
});
