import type { StyleSpecification } from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import type { BuildingProps } from '../src/data/buildings';
import type { Place } from '../src/data/places';
import { ERAS } from '../src/map/eras';
import { GROUND_COLORS, recolorGround } from '../src/map/ground-colors';
import { countUpTo } from '../src/ui/controls';
import { describeBuilding } from '../src/ui/describe';
import { countByDecade } from '../src/ui/skyline';

const building: BuildingProps = {
  id: '0363100012168756',
  year: 1750,
  yearKnown: true,
  height: 12.31,
  heightEstimated: false,
  floors: 4,
  roof: 'slanted',
  use: ['overige gebruiksfunctie', 'woonfunctie'],
};

describe('tap card text', () => {
  it('describes a building in plain words', () => {
    expect(describeBuilding(building)).toEqual({
      title: 'Built in 1750',
      size: '12 m tall, 4 floors',
      use: 'Homes',
      note: 'Round years this old are often estimates.',
    });
  });

  it('carries the name of what is in the building today', () => {
    const places: Place[] = [
      ['De Kat', 'café'],
      ['Mirinda', 'restaurant'],
    ];
    expect(describeBuilding(building, places)).toMatchObject({
      title: 'De Kat',
      size: 'Built in 1750, 12 m tall, 4 floors',
      use: 'Café today. Also here: Mirinda',
    });
  });

  it('is honest about what is not known', () => {
    const text = describeBuilding({
      ...building,
      year: null,
      yearKnown: false,
      height: 9,
      heightEstimated: true,
      floors: null,
      use: [],
    });
    expect(text.title).toBe('Year unknown');
    expect(text.size).toBe('Height not measured');
    expect(text.use).toBe('Use not recorded');
  });
});

describe('timeline', () => {
  it('counts every building once, with the oldest in the first decade', () => {
    expect(countByDecade([1450, 1600, 1609, 1610, 1626], 1600, 1626)).toEqual([3, 1, 1]);
  });

  it('counts the buildings that have appeared', () => {
    expect([1599, 1600, 1650, 1700].map((year) => countUpTo([1600, 1650, 1650], year))).toEqual([
      0, 1, 3, 3,
    ]);
  });
});

describe('colours', () => {
  it('get lighter with every era, so they work without colour vision', () => {
    const lightness = ERAS.map(({ color }) => luminance(color));
    expect(lightness).toEqual(lightness.toSorted((a, b) => a - b));
    for (let i = 1; i < lightness.length; i++) {
      expect((lightness[i]! + 0.05) / (lightness[i - 1]! + 0.05)).toBeGreaterThan(1.2);
    }
  });

  it('repaint the ground without touching widths or opacity', () => {
    const style: StyleSpecification = {
      version: 8,
      sources: { map: { type: 'vector', url: 'x' } },
      layers: [
        { id: 'poi_r1', type: 'symbol', source: 'map', 'source-layer': 'poi' },
        {
          id: 'road_minor',
          type: 'line',
          source: 'map',
          'source-layer': 'transportation',
          paint: { 'line-color': '#fff', 'line-width': 3, 'line-opacity': 0.5 },
        },
      ],
    };
    expect(recolorGround(style).layers).toMatchObject([
      {
        id: 'road_minor',
        paint: { 'line-color': GROUND_COLORS.street, 'line-width': 3, 'line-opacity': 0.5 },
      },
    ]);
  });
});

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const value = parseInt(hex.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
