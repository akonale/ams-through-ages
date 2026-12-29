import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';
import { GROUND_COLORS, recolorGround } from './ground-colors';

export interface Ground {
  style: StyleSpecification;
  /** False when the real map could not be loaded and a plain colour is used. */
  real: boolean;
}

const PLAIN_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'plain', type: 'background', paint: { 'background-color': GROUND_COLORS.land } }],
};

/**
 * Loads the OpenStreetMap ground. Its own building layers are removed,
 * otherwise every building would appear twice.
 */
export async function loadGround(url: string): Promise<Ground> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Ground map answered ${response.status}`);
    const style = (await response.json()) as StyleSpecification;
    return { style: recolorGround(quietNames(withoutBuildings(style))), real: true };
  } catch (error) {
    console.warn('Ground map unavailable, using a plain background.', error);
    return { style: PLAIN_STYLE, real: false };
  }
}

/** From here one part of the city fills the screen, and its name helps. */
const QUARTER_NAMES_FROM_ZOOM = 14;

/** The page says which city this is. Its name on the map would lie under the houses. */
export function quietNames(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.flatMap((layer) => {
      if (!('source-layer' in layer) || layer['source-layer'] !== 'place') return [layer];
      if (layer.id !== 'label_other') return [];
      const filter: ExpressionSpecification = [
        'match',
        ['get', 'class'],
        ['neighbourhood', 'quarter'],
        true,
        false,
      ];
      return [{ ...layer, filter, minzoom: QUARTER_NAMES_FROM_ZOOM } as typeof layer];
    }),
  };
}

export function withoutBuildings(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.filter(
      (layer) => !('source-layer' in layer && layer['source-layer'] === 'building'),
    ),
  };
}
