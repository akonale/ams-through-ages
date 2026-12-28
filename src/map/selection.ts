import type { Map, PointLike } from 'maplibre-gl';
import { BUILDINGS_LAYER } from './buildings-layer';

/** A fingertip is wider than a narrow canal house. */
const FINGER = 10;

/** Finds the building under a tap, or the nearest one within a fingertip. */
export function pickBuilding(
  map: Map,
  point: { x: number; y: number },
  isStanding: (id: string) => boolean,
): string | null {
  const { x, y } = point;
  const areas: (PointLike | [PointLike, PointLike])[] = [
    [x, y],
    [
      [x - FINGER, y - FINGER],
      [x + FINGER, y + FINGER],
    ],
  ];
  for (const area of areas) {
    for (const { properties } of map.queryRenderedFeatures(area, { layers: [BUILDINGS_LAYER] })) {
      // Buildings that have not risen yet are invisible, but the map still finds them.
      if (isStanding(properties.id)) return properties.id;
    }
  }
  return null;
}
