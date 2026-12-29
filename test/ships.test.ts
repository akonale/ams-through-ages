import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import config from '../config/ships.json';
import type { CanalCollection } from '../src/data/canals';
import type { Fleet } from '../src/data/ships';
import { planVoyages, shipScale } from '../src/map/sailing';
import { buildShip, SHIP_SIZES, SHIP_STRIDE } from '../src/map/ship-models';
import { createPacing } from '../src/time/pacing';

type Point = [number, number];
const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}`, 'utf8')) as unknown;
const fleet = read('ships.json') as Fleet;
const water = (read('canals.geojson') as CanalCollection).features;
const PLAY_SECONDS = 60;
const DURATION = 1.5 / PLAY_SECONDS;
const pacing = createPacing([1650, 1750, 1890, 1891, 1990], 1600, 2033);

const inRing = (ring: number[][], [x, y]: Point) => {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1] as Point;
    const [bx, by] = ring[i] as Point;
    if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
  }
  return inside;
};
const isWater = (place: Point, year: number) =>
  water.some(({ properties: { dug, filled }, geometry }) => {
    if ((dug ?? 0) > year || (filled !== null && filled <= year)) return false;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    return polygons.some(([outer, ...holes]) => inRing(outer!, place) && !holes.some((h) => inRing(h, place)));
  });

describe('ships', () => {
  const toMetres = (p: Point) => [(p[0] - 4.9) * 67_900, (p[1] - 52.37) * 111_300] as Point;
  const toLngLat = (x: number, y: number): Point => [4.9 + x / 67_900, 52.37 + y / 111_300];
  const plan = (duration = DURATION) =>
    planVoyages(fleet, { pacing, playSeconds: PLAY_SECONDS, duration, toMetres });

  it('sail only on water that is there in that year', () => {
    let seen = 0;
    let dry = 0;
    for (const { at } of plan()) {
      for (let progress = 0; progress <= 1; progress += 0.002) {
        const ship = at(progress);
        if (!ship) continue;
        seen++;
        if (!isWater(toLngLat(ship.x, ship.y), pacing.yearAt(progress))) dry++;
      }
    }
    expect(seen).toBeGreaterThan(1000);
    // Some canals are cut out under their bridges.
    expect(dry / seen).toBeLessThan(0.03);
  });

  it('leave before their canal is filled in, and never jump', () => {
    const rozengracht = plan()[fleet.ships.findIndex(({ route }) => route === 'rozengracht')]!;
    expect(rozengracht.at(pacing.progressAt(1611))).toBeNull();
    expect(rozengracht.at(pacing.progressAt(1700))).not.toBeNull();
    expect(rozengracht.at(pacing.progressAt(1889))).toBeNull();

    const step = 1 / 3600;
    for (const { at } of plan()) {
      for (let progress = step; progress <= 1; progress += step) {
        const [a, b] = [at(progress - step), at(progress)];
        if (!a || !b) continue;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(3);
        // The turn at the end of a route happens out of sight.
        if (a.ahead[0] * b.ahead[0] + a.ahead[1] * b.ahead[1] < 0) expect(b.presence).toBeLessThan(0.05);
      }
    }
  });

  it('lie still with reduced motion', () => {
    for (const { at } of plan(0)) {
      const places = [1700, 1750, 1800].map((year) => at(pacing.progressAt(year))).filter((s) => s !== null);
      for (const ship of places) expect(ship).toEqual(places[0]);
    }
  });

  it('fit in their water, and get their real size close by', () => {
    for (const { type, room } of plan()) {
      expect((shipScale(type, room, 0.05) * SHIP_SIZES[type].beam) / 2).toBeLessThan(room);
      expect(shipScale(type, room, 8)).toBe(1);
    }
  });

  it('have light models, and those in the canals fit under the bridges', () => {
    for (const type of new Set(fleet.ships.map((ship) => ship.type))) {
      const corners = buildShip(type);
      expect(corners.length / SHIP_STRIDE).toBeLessThan(1000);
      expect(corners.every(Number.isFinite)).toBe(true);
      const top = Math.max(...corners.filter((_, i) => i % SHIP_STRIDE === 2));
      if (!SHIP_SIZES[type].open) expect(top).toBeLessThan(1.7);
    }
  });

  it('name a source for every ship', () => {
    expect(fleet.ships).toHaveLength(config.ships.length);
    for (const { source } of config.ships) expect(config.sources).toHaveProperty(source);
  });
});
