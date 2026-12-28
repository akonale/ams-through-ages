import type { StyleSpecification } from 'maplibre-gl';

export interface Ground {
  style: StyleSpecification;
  /** False when the real map could not be loaded and a plain colour is used. */
  real: boolean;
}

const HIDDEN_SOURCES = new Set(['building', 'poi']);
const HIDDEN_NAMES = /arrow|shield/;

const PLAIN_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'plain', type: 'background', paint: { 'background-color': '#eee9df' } }],
};

/**
 * Loads the OpenStreetMap ground. Its own building layers are removed,
 * otherwise every building would appear twice. So are pins for shops
 * and stops, one-way arrows and road numbers: they do not belong in 1600, and
 * leaving them out makes every frame cheaper.
 */
export async function loadGround(url: string): Promise<Ground> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Ground map answered ${response.status}`);
    return { style: withoutModernDetails((await response.json()) as StyleSpecification), real: true };
  } catch (error) {
    console.warn('Ground map unavailable, using a plain background.', error);
    return { style: PLAIN_STYLE, real: false };
  }
}

export function withoutModernDetails(style: StyleSpecification): StyleSpecification {
  return {
    ...style,
    layers: style.layers.filter(
      (layer) =>
        !HIDDEN_NAMES.test(layer.id) &&
        !('source-layer' in layer && HIDDEN_SOURCES.has(layer['source-layer']!)),
    ),
  };
}
