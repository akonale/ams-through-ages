import type { ExpressionSpecification, Map } from 'maplibre-gl';
import type { BuildingCollection } from '../data/buildings';
import { riseAmount, riseStart } from '../time/rise';
import { eraColor, UNKNOWN_OPACITY } from './eras';

export const BUILDINGS_LAYER = 'buildings';
const SOURCE = 'buildings';
const BUILDING_CREDITS =
  '<a href="https://docs.3dbag.nl/en/copyright/" target="_blank">© 3DBAG by tudelft3d and 3DGI</a> ' +
  '(<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank">CC BY 4.0</a>), BAG / Kadaster';

interface Rising {
  id: string;
  start: number;
  /** The last amount sent to the map, to skip buildings that did not change. */
  shown: number;
}

/**
 * Draws the buildings and returns a function that shows them at a given year.
 *
 * Each building carries a `rise` feature state from 0 to 1. Only buildings
 * whose value changed are sent to the map, so most frames touch very few.
 */
export function addBuildings(
  map: Map,
  data: BuildingCollection,
  riseYears: number,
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

  const rising: Rising[] = data.features.flatMap(({ properties: { id, year } }) =>
    year === null ? [] : [{ id, start: riseStart(id, year), shown: 0 }],
  );

  return (year) => {
    for (const building of rising) {
      const amount = riseAmount(building.start, year, riseYears);
      if (amount === building.shown) continue;
      building.shown = amount;
      map.setFeatureState({ source: SOURCE, id: building.id }, { rise: amount });
    }
  };
}
