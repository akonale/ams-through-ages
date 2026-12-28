import type { ExpressionSpecification, Map } from 'maplibre-gl';
import type { BuildingCollection } from '../data/buildings';
import { riseStartProgress, type RiseTiming } from '../time/rise';
import { eraColor, UNKNOWN_OPACITY } from './eras';
import { createRiseTracker } from './rise-tracker';
import type { Shapes } from './shapes';
import { createShapesLayer } from './shapes-layer';

export const BUILDINGS_LAYER = 'buildings';
const SOURCE = 'buildings';
const BUILDING_CREDITS =
  '<a href="https://docs.3dbag.nl/en/copyright/" target="_blank">© 3DBAG by tudelft3d and 3DGI</a> ' +
  '(<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank">CC BY 4.0</a>), BAG / Kadaster';

const SELECTED_COLOR = '#ffffff';

export interface BuildingsView {
  /** Shows the buildings at a given year. */
  show(year: number): void;
  /** Turns one building white, or none. */
  select(id: string | null): void;
  /** Leaves out the shadows and outlines, for slow devices. */
  simplify(): void;
}

/**
 * Draws the buildings in their real shape. Without the shapes, because the file
 * did not load or the browser is too old for it, they are plain blocks.
 */
export function addBuildings(
  map: Map,
  data: BuildingCollection,
  timing: RiseTiming,
  shapes: Shapes | null,
): BuildingsView {
  map.addSource(SOURCE, {
    type: 'geojson',
    promoteId: 'id',
    // Required by the 3DBAG licence (CC BY 4.0), so it shows on the map itself.
    attribution: BUILDING_CREDITS,
    data: {
      type: 'FeatureCollection',
      features: data.features.map((feature) => ({
        ...feature,
        properties: { ...feature.properties, color: eraColor(feature.properties.year) },
      })),
    },
  });
  return shapes ? addShapes(map, data, timing, shapes) : addBlocks(map, data, timing);
}

function addShapes(
  map: Map,
  data: BuildingCollection,
  timing: RiseTiming,
  shapes: Shapes,
): BuildingsView {
  // Never drawn, but the map can still find a tapped building in it.
  map.addLayer({
    id: BUILDINGS_LAYER,
    type: 'fill-extrusion',
    source: SOURCE,
    paint: { 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': 0 },
  });
  const { layer, setNow, select, simplify } = createShapesLayer('building-shapes', map, shapes, data, timing);
  map.addLayer(layer);
  return { show: (year) => setNow(timing.pacing.progressAt(year)), select, simplify };
}

/**
 * Each building carries a `rise` feature state from 0 to 1. Only buildings
 * whose height visibly changed are sent to the map, so most frames touch few.
 */
function addBlocks(map: Map, data: BuildingCollection, timing: RiseTiming): BuildingsView {
  const rise: ExpressionSpecification = ['coalesce', ['feature-state', 'rise'], 0];
  map.addLayer({
    id: BUILDINGS_LAYER,
    type: 'fill-extrusion',
    source: SOURCE,
    paint: {
      'fill-extrusion-color': [
        'case',
        ['boolean', ['feature-state', 'selected'], false],
        SELECTED_COLOR,
        ['get', 'color'],
      ],
      // Buildings with an unknown year always stand, as a pale mist.
      'fill-extrusion-height': [
        'case',
        ['get', 'yearKnown'],
        ['*', ['get', 'height'], rise],
        ['get', 'height'],
      ],
      // Without this, a building of height 0 still shows as a flat shape.
      'fill-extrusion-opacity': [
        'case',
        ['!', ['get', 'yearKnown']],
        UNKNOWN_OPACITY,
        ['>', rise, 0],
        1,
        0,
      ],
      'fill-extrusion-opacity-transition': { duration: 0 },
      'fill-extrusion-height-transition': { duration: 0 },
    },
  });

  const track = createRiseTracker(
    data.features.flatMap(({ properties: { id, year, height } }) =>
      year === null ? [] : [{ id, height, start: riseStartProgress(id, year, timing) }],
    ),
    timing.duration,
  );

  let selected: string | null = null;
  const mark = (on: boolean) => {
    if (selected !== null) map.setFeatureState({ source: SOURCE, id: selected }, { selected: on });
  };
  return {
    show(year) {
      track(timing.pacing.progressAt(year), (id, rise) =>
        map.setFeatureState({ source: SOURCE, id }, { rise }),
      );
    },
    select(id) {
      mark(false);
      selected = id;
      mark(true);
    },
    simplify() {},
  };
}
