import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import type { GeoJSONSource, Map, PointLike } from 'maplibre-gl';
import type { BuildingProps } from '../data/buildings';
import { BUILDINGS_LAYER } from './buildings-layer';

type Building = Feature<Polygon | MultiPolygon, BuildingProps>;

const SOURCE = 'selected-building';
const COLOR = '#ffffff';
/** A fingertip is wider than a narrow canal house. */
const FINGER = 10;

export interface Selection {
  /** Wraps a building in white, or clears the last one. */
  show(building: Building | null): void;
  /** Keeps the wrap as tall as the building: 0 is not built, 1 is full height. */
  setRise(amount: number): void;
}

export function addSelection(map: Map): Selection {
  map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: SOURCE,
    type: 'fill-extrusion',
    source: SOURCE,
    paint: {
      'fill-extrusion-color': COLOR,
      'fill-extrusion-height': 0,
      'fill-extrusion-height-transition': { duration: 0 },
    },
  });

  let height = 0;
  let shown = 0;
  const setRise = (amount: number) => {
    // Slightly larger than the building, so the two never flicker through each other.
    const next = amount > 0 ? height * amount + 0.15 : 0;
    if (next === shown) return;
    shown = next;
    map.setPaintProperty(SOURCE, 'fill-extrusion-height', next);
    map.setLayoutProperty(SOURCE, 'visibility', next > 0 ? 'visible' : 'none');
  };

  return {
    setRise,
    show(building) {
      height = building?.properties.height ?? 0;
      map.getSource<GeoJSONSource>(SOURCE)!.setData({
        type: 'FeatureCollection',
        features: building ? [{ ...building, geometry: grow(building.geometry, 0.15) }] : [],
      });
      if (!building) setRise(0);
    },
  };
}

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

/** Moves every corner outwards from the middle by about `metres`. */
function grow<T extends Polygon | MultiPolygon>(geometry: T, metres: number): T {
  const outline = (geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat())
    .flat();
  const middle = [0, 1].map(
    (axis) => outline.reduce((sum, corner) => sum + corner[axis]!, 0) / outline.length,
  );
  const perLat = 111_320;
  const perLng = perLat * Math.cos((middle[1]! * Math.PI) / 180);
  const push = (corner: Position): Position => {
    const east = (corner[0]! - middle[0]!) * perLng;
    const north = (corner[1]! - middle[1]!) * perLat;
    const factor = metres / (Math.hypot(east, north) || 1);
    return [corner[0]! + (east * factor) / perLng, corner[1]! + (north * factor) / perLat];
  };
  const coordinates =
    geometry.type === 'Polygon'
      ? geometry.coordinates.map((ring) => ring.map(push))
      : geometry.coordinates.map((polygon) => polygon.map((ring) => ring.map(push)));
  return { ...geometry, coordinates } as T;
}
