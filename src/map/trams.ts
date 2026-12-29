import type { Feature, LineString, Point } from 'geojson';
import type { ExpressionSpecification, Map } from 'maplibre-gl';
import type { TramCollection, TramLineProps, TramSignProps } from '../data/trams';
import type { Pacing } from '../time/pacing';
import { createPresence } from '../time/presence';
import { NO_LINE_COLOR, stripes, TRAM_COLORS, TRAM_INK } from './tram-colors';
import { drawSign, signKey } from './tram-signs';

const LINES = 'tram-lines';
const SIGNS = 'tram-signs';
/** Dark edge on both sides together, in metres. It keeps white and yellow visible on the street. */
const EDGE = 0.8;
/** Dash and gap of the broken lines, in line widths. */
const DASHES: Partial<Record<string, number[]>> = {
  islands: [1, 1.6],
  closed: [4, 3],
};
const SIGN_SCALE = 2;
/** Smaller changes than this cannot be seen. */
const VISIBLE_CHANGE = 0.02;
/**
 * Lines come and go much faster than buildings rise: some routes lasted only a few
 * months, and a slow fade would show them on top of the next ones.
 */
const FADE_SHARE = 0.1;
/** From further away the signs would hide the city. */
const SIGNS_FROM_ZOOM = 14;

/** Pixels in a metre at zoom 0, at the latitude of Amsterdam. */
const PIXELS_PER_METRE = 512 / (40_075_017 * Math.cos((52.37 * Math.PI) / 180));
const ZOOMS = [12, 22] as const;

export interface TramTiming {
  pacing: Pacing;
  startYear: number;
  /** How long a building takes to rise, as a share of the whole playback. */
  duration: number;
}

export interface TramsView {
  show(year: number): void;
  /** The signs stand in front of the buildings, so add them after those, before the first show. */
  addSigns(): void;
}

/**
 * Draws the tram lines in their line colours. Add it after the canals and their
 * bridges, or the bridges would cover the lines, and before the veil.
 */
export function addTrams(map: Map, { features }: TramCollection, timing: TramTiming): TramsView {
  const lines = features.filter(isLine);
  const signs = features.filter(isSign);
  const present: ExpressionSpecification = ['coalesce', ['feature-state', 'present'], 0];

  const { layers } = map.getStyle();
  // The ground map draws today's tracks in every year, also where no tram runs.
  for (const { id } of layers) if (/^(road|bridge)_transit_rail/.test(id)) map.removeLayer(id);

  map.addSource(LINES, {
    type: 'geojson',
    attribution: 'BGT / Kadaster',
    // The lines of one street lie close together, so keep their corners.
    tolerance: 0.1,
    data: { type: 'FeatureCollection', features: lines.flatMap(toStripes) },
  });
  for (const part of ['closed', 'edge', 'stripe', 'islands'] as const) {
    map.addLayer({
      id: `${LINES}-${part}`,
      type: 'line',
      source: LINES,
      filter: ['==', ['get', 'part'], part],
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': ['get', 'color'],
        // Nothing to draw for the lines of other years, and there are thousands.
        'line-width': metres(['case', ['>', present, 0], ['get', 'width'], 0]),
        'line-offset': metres(['get', 'offset']),
        'line-opacity': present,
        'line-opacity-transition': { duration: 0 },
        ...(DASHES[part] ? { 'line-dasharray': DASHES[part] } : {}),
      },
    });
  }

  // One line is several stripes, which all share the id of the line.
  const things = [
    ...lines.map(({ properties }) => ({ source: LINES, ...properties })),
    ...signs.map(({ properties }) => ({ source: SIGNS, ...properties })),
  ].map(({ source, id, during }) => ({
    source,
    id,
    at: during.map(([from, to]) =>
      createPresence(
        { from, goingFrom: to, gone: to === null ? null : to - 1 },
        timing.pacing,
        timing.startYear,
        // A sign changes at once: two on one pole cannot be read.
        source === SIGNS ? 0 : timing.duration * FADE_SHARE,
      ),
    ),
    shown: 0,
  }));

  return {
    show(year) {
      const progress = timing.pacing.progressAt(year);
      for (const thing of things) {
        const now = Math.max(...thing.at.map((presence) => presence(progress)));
        if (now === thing.shown) continue;
        // Always land exactly on 0 and 1, so nothing stays half there.
        if (Math.abs(now - thing.shown) < VISIBLE_CHANGE && now !== 0 && now !== 1) continue;
        thing.shown = now;
        map.setFeatureState({ source: thing.source, id: thing.id }, { present: now });
      }
    },
    addSigns() {
      for (const { properties } of signs) {
        const key = signKey(properties.lines);
        if (map.hasImage(key)) continue;
        map.addImage(key, drawSign(properties.lines, SIGN_SCALE), {
          pixelRatio: SIGN_SCALE,
        });
      }
      map.addSource(SIGNS, {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: signs.map(({ geometry, properties: { id, lines: passing } }) => ({
            type: 'Feature',
            id,
            properties: { image: signKey(passing) },
            geometry,
          })),
        },
      });
      map.addLayer({
        id: SIGNS,
        type: 'symbol',
        source: SIGNS,
        minzoom: SIGNS_FROM_ZOOM,
        layout: {
          'icon-image': ['get', 'image'],
          'icon-anchor': 'bottom',
          'icon-size': ['interpolate', ['linear'], ['zoom'], 14.5, 0.7, 17, 1],
          // Signs of other years are there too, only invisible. They must not push this one away.
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: {
          'icon-opacity': present,
          'icon-opacity-transition': { duration: 0 },
        },
      });
    },
  };
}

function toStripes({ properties, geometry }: Feature<LineString, TramLineProps>): Feature[] {
  const { id, width, islands, closed } = properties;
  const part = (
    name: string,
    color: string,
    share: number,
    offset: number,
    extra = 0,
  ): Feature => ({
    type: 'Feature',
    id,
    properties: {
      part: name,
      color,
      width: share * width + extra,
      offset: offset * width,
    },
    geometry,
  });
  if (closed) return [part('closed', NO_LINE_COLOR, 0.3, 0)];
  return [
    part('edge', TRAM_INK, 1, 0, EDGE),
    ...stripes(properties).map(({ color, width: share, offset }) =>
      part('stripe', color, share, offset),
    ),
    ...(islands ? [part('islands', TRAM_COLORS[islands], 0.45, 0)] : []),
  ];
}

/** A number of metres, as pixels at any zoom. */
function metres(value: ExpressionSpecification): ExpressionSpecification {
  const at = (zoom: number) => ['*', value, PIXELS_PER_METRE * 2 ** zoom];
  return [
    'interpolate',
    ['exponential', 2],
    ['zoom'],
    ...ZOOMS.flatMap((zoom) => [zoom, at(zoom)]),
  ] as unknown as ExpressionSpecification;
}

function isLine(feature: Feature): feature is Feature<LineString, TramLineProps> {
  return feature.properties?.kind === 'line';
}

function isSign(feature: Feature): feature is Feature<Point, TramSignProps> {
  return feature.properties?.kind === 'sign';
}
