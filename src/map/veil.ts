import type { Map } from 'maplibre-gl';
import type { Area } from './area';
import { GROUND_COLORS } from './ground-colors';

const VEIL = 'veil';
/** Metres outside the buildings where each layer of the veil begins. */
const EDGES = [40, 80, 120, 160, 200, 240];
/** Six of these on top of each other hide about 95%. */
const OPACITY = 0.4;
/** Degrees around the area, far enough to reach the horizon. */
const REACH = 1;

/**
 * Lets the ground dissolve where there is no building data, so the
 * neighbourhood floats on its own. Add it before the buildings.
 */
export function addVeil(map: Map, area: Area): void {
  const [lng, lat] = area.outline(0)[0]!;
  const [west, south, east, north] = [lng - REACH, lat - REACH, lng + REACH, lat + REACH];
  const outer = [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
  map.addSource(VEIL, {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: EDGES.map((metres) => ({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [outer, area.outline(metres).reverse()],
        },
      })),
    },
  });
  map.addLayer({
    id: VEIL,
    type: 'fill',
    source: VEIL,
    paint: { 'fill-color': GROUND_COLORS.land, 'fill-opacity': OPACITY, 'fill-antialias': false },
  });
}
