import type { ExpressionSpecification, Map } from 'maplibre-gl';
import type { BuildingCollection } from '../data/buildings';
import type { Pacing } from '../time/pacing';
import { riseStart } from '../time/rise';
import { eraColor, UNKNOWN_OPACITY } from './eras';
import { createRiseTracker } from './rise-tracker';

export const BUILDINGS_LAYER = 'buildings';
const SOURCE = 'buildings';
const BUILDING_CREDITS =
  '<a href="https://docs.3dbag.nl/en/copyright/" target="_blank">© 3DBAG by tudelft3d and 3DGI</a> ' +
  '(<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank">CC BY 4.0</a>), BAG / Kadaster';

export interface BuildingsOptions {
  pacing: Pacing;
  /** Buildings older than this already stand when the story begins. */
  startYear: number;
  /** Time a building takes to rise, as a share of the whole playback. */
  duration: number;
}

/**
 * Draws the buildings and returns a function that shows them at a given year.
 *
 * Each building carries a `rise` feature state from 0 to 1. Only buildings
 * whose height visibly changed are sent to the map, so most frames touch few.
 */
export function addBuildings(
  map: Map,
  data: BuildingCollection,
  { pacing, startYear, duration }: BuildingsOptions,
): (year: number) => void {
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

  const rise: ExpressionSpecification = ['coalesce', ['feature-state', 'rise'], 0];
  map.addLayer({
    id: BUILDINGS_LAYER,
    type: 'fill-extrusion',
    source: SOURCE,
    paint: {
      'fill-extrusion-color': ['get', 'color'],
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
    data.features.flatMap(({ properties: { id, year, height } }) => {
      if (year === null) return [];
      const start = riseStart(id, year);
      return [{ id, height, start: start < startYear ? -Infinity : pacing.progressAt(start) }];
    }),
    duration,
  );

  return (year) =>
    track(pacing.progressAt(year), (id, rise) =>
      map.setFeatureState({ source: SOURCE, id }, { rise }),
    );
}
