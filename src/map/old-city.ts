import type { ExpressionSpecification, LayerSpecification, Map } from 'maplibre-gl';
import type { OldCity } from '../data/canals';
import type { Pacing } from '../time/pacing';
import { createPresence, type Lifetime } from '../time/presence';
import type { Area } from './area';
import { addBridges } from './bridges-layer';
import { GROUND_COLORS } from './ground-colors';

export const TODAY = 'canals-today';
export const FILLED = 'canals-filled';
const NAMES = 'canal-names';
export const WALL = 'city-wall';
const FIELDS = 'fields';
/** Grass on an earth bank. */
const WALL_COLOR = '#b4bf86';
const FIELD_OPACITY = 0.75;
/** Metres around the buildings, so the fields end inside the mist. */
const FIELD_REACH = 240;
/** Smaller changes than this cannot be seen. */
const VISIBLE_CHANGE = 0.01;
const CREDITS = 'BGT / Kadaster';

/** Today's names of the streets that were canals, when the two differ. */
const STREET_TODAY: Record<string, string> = {
  Anjeliersgracht: 'Westerstraat',
  Goudsbloemgracht: 'Willemsstraat',
};

export interface OldCityTiming {
  pacing: Pacing;
  startYear: number;
  /** How long a canal takes to appear, as a share of the whole playback. */
  duration: number;
  /** Year the fields made way for streets. */
  laidOut: number;
}

/**
 * Draws the canals, the city wall and the fields before them, and returns a
 * function that shows them at a given year. Add it before the veil.
 */
export function addOldCity(
  map: Map,
  { canals, wall, bridges }: OldCity,
  area: Area,
  timing: OldCityTiming,
): (year: number) => void {
  const layers = map.getStyle().layers;
  const isWater = (layer: LayerSpecification) =>
    'source-layer' in layer &&
    layer.type !== 'symbol' &&
    ['water', 'waterway'].includes(layer['source-layer'] ?? '');
  // Water covers the roads: the bridges bring their own, and a canal that is now
  // a street must cover that street.
  const firstRoad = layers.find(
    (layer) => 'source-layer' in layer && layer['source-layer'] === 'transportation',
  )?.id;
  const firstName = layers.find(({ type }) => type === 'symbol')?.id;
  // The ground map only knows today's water, so ours takes its place.
  for (const layer of layers) if (isWater(layer)) map.removeLayer(layer.id);

  const present: ExpressionSpecification = ['coalesce', ['feature-state', 'present'], 0];
  const presence = (source: string, id: string, lifetime: Lifetime) => ({
    source,
    id,
    at: createPresence(lifetime, timing.pacing, timing.startYear, timing.duration),
    shown: 0,
  });

  map.addSource(FIELDS, {
    type: 'geojson',
    promoteId: 'id',
    data: {
      type: 'Feature',
      properties: { id: FIELDS },
      geometry: { type: 'Polygon', coordinates: [area.outline(FIELD_REACH)] },
    },
  });
  map.addLayer(
    {
      id: FIELDS,
      type: 'fill',
      source: FIELDS,
      paint: {
        'fill-color': GROUND_COLORS.green,
        'fill-opacity': ['*', FIELD_OPACITY, present],
        'fill-opacity-transition': { duration: 0 },
        'fill-antialias': false,
      },
    },
    firstRoad,
  );

  const water = (source: string, features: OldCity['canals']['features'], before?: string) => {
    map.addSource(source, {
      type: 'geojson',
      promoteId: 'id',
      attribution: CREDITS,
      data: { type: 'FeatureCollection', features },
    });
    map.addLayer(
      {
        id: source,
        type: 'fill',
        source,
        paint: {
          'fill-color': GROUND_COLORS.water,
          'fill-opacity': present,
          'fill-opacity-transition': { duration: 0 },
        },
      },
      before,
    );
  };
  const [still, gone] = [
    canals.features.filter(({ properties }) => properties.filled === null),
    canals.features.filter(({ properties }) => properties.filled !== null),
  ];
  water(TODAY, still, firstName);
  water(FILLED, gone, firstName);

  const named = gone.filter(({ properties }) => properties.line !== null);
  map.addSource(NAMES, {
    type: 'geojson',
    promoteId: 'id',
    data: {
      type: 'FeatureCollection',
      features: named.map(({ properties: { id, name, line } }) => ({
        type: 'Feature',
        properties: { id, name },
        geometry: { type: 'LineString', coordinates: line! },
      })),
    },
  });
  // Without a ground map there are no letters to write names with.
  if (map.getStyle().glyphs) {
    map.addLayer({
      id: NAMES,
      type: 'symbol',
      source: NAMES,
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 350,
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Italic'],
        'text-size': 13,
        'text-letter-spacing': 0.1,
      },
      paint: {
        'text-color': GROUND_COLORS.text,
        'text-halo-color': GROUND_COLORS.water,
        'text-halo-width': 1.5,
        'text-opacity': present,
        'text-opacity-transition': { duration: 0 },
      },
    });
  }

  map.addSource(WALL, {
    type: 'geojson',
    promoteId: 'name',
    data: wall,
  });
  map.addLayer({
    id: WALL,
    type: 'fill-extrusion',
    source: WALL,
    paint: {
      'fill-extrusion-color': WALL_COLOR,
      'fill-extrusion-height': ['*', ['get', 'height'], present],
      'fill-extrusion-height-transition': { duration: 0 },
      'fill-extrusion-opacity': ['case', ['>', present, 0], 1, 0],
      'fill-extrusion-opacity-transition': { duration: 0 },
    },
  });

  const showBridges = addBridges(map, bridges, area, timing);

  const things = [
    presence(FIELDS, FIELDS, { from: null, goingFrom: timing.laidOut, gone: timing.laidOut }),
    ...canals.features.flatMap(({ properties: { id, dug, filled, filledUntil, line } }) => {
      const lifetime = { from: dug, goingFrom: filled, gone: filledUntil };
      const canal = presence(filled === null ? TODAY : FILLED, id, lifetime);
      return line ? [canal, presence(NAMES, id, lifetime)] : [canal];
    }),
    ...wall.features.map(({ properties: { name, built, demolishedFrom, demolished } }) =>
      presence(WALL, name, { from: built, goingFrom: demolishedFrom, gone: demolished }),
    ),
  ];
  const showStreetNames = createStreetNames(map, layers);

  return (year) => {
    const progress = timing.pacing.progressAt(year);
    for (const thing of things) {
      const now = thing.at(progress);
      if (now === thing.shown) continue;
      // Always land exactly on 0 and 1, so nothing stays half there.
      if (Math.abs(now - thing.shown) < VISIBLE_CHANGE && now !== 0 && now !== 1) continue;
      thing.shown = now;
      map.setFeatureState({ source: thing.source, id: thing.id }, { present: now });
    }
    showBridges(progress);
    showStreetNames(
      things.filter(({ source, shown }) => source === NAMES && shown > 0).map(({ id }) => id),
    );
  };

  function createStreetNames(target: Map, all: LayerSpecification[]) {
    const nameLayers = all.flatMap((layer) =>
      layer.type === 'symbol' && layer['source-layer'] === 'transportation_name'
        ? [{ id: layer.id, filter: layer.filter }]
        : [],
    );
    const street = new globalThis.Map(
      named.map(({ properties: { id, name } }) => [id, STREET_TODAY[name] ?? name]),
    );
    let last = '';
    /** A street has no name on the map while it is still a canal. */
    return (openCanals: string[]) => {
      const key = openCanals.join();
      if (key === last) return;
      last = key;
      const notWater: ExpressionSpecification = [
        '!',
        ['in', ['get', 'name'], ['literal', openCanals.map((id) => street.get(id)!)]],
      ];
      for (const { id, filter } of nameLayers) {
        const both = filter ? (['all', filter, notWater] as ExpressionSpecification) : notWater;
        target.setFilter(id, openCanals.length ? both : (filter ?? null));
      }
    };
  }
}
