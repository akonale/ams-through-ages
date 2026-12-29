import type { Map } from 'maplibre-gl';
import type { Overview } from '../data/overview';
import type { RiseTiming } from '../time/rise';
import { blockShapes } from './blocks';
import type { ShapeStore } from './shape-store';
import type { Shapes } from './shapes';
import { createShapesLayer } from './shapes-layer';

export const BUILDINGS_LAYER = 'buildings';
const SOURCE = 'buildings';
const BUILDING_CREDITS =
  '<a href="https://docs.3dbag.nl/en/copyright/" target="_blank">© 3DBAG by tudelft3d and 3DGI</a> ' +
  '(<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank">CC BY 4.0</a>), BAG / Kadaster';

export interface BuildingsView {
  /** Shows the buildings at a given year. */
  show(year: number): void;
  /** Turns one building white, or none. */
  select(id: string | null): void;
  /** Leaves out the shadows and outlines, for slow devices. */
  simplify(): void;
}

/** Draws the buildings, and lets the map find a tapped one. */
export function addBuildings(
  map: Map,
  overview: Overview,
  store: ShapeStore,
  /** Real shapes of the landmarks, also shown from far away. */
  landmarks: Shapes | null,
  timing: RiseTiming,
): BuildingsView {
  map.addSource(SOURCE, {
    type: 'geojson',
    promoteId: 'id',
    // Required by the 3DBAG licence (CC BY 4.0), so it shows on the map itself.
    attribution: BUILDING_CREDITS,
    data: overview.buildings,
  });
  // Never drawn, but the map can still find a tapped building in it.
  map.addLayer({
    id: BUILDINGS_LAYER,
    type: 'fill-extrusion',
    source: SOURCE,
    paint: { 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': 0 },
  });
  const { layer, setNow, select, simplify } = createShapesLayer(
    'building-shapes',
    map,
    overview,
    store,
    (features, origin) => blockShapes(features, origin, landmarks),
    timing,
  );
  map.addLayer(layer);
  return { show: (year) => setNow(timing.pacing.progressAt(year)), select, simplify };
}
