import type { ExpressionSpecification, LayerSpecification, Map } from 'maplibre-gl';

const ROAD_SOURCES = new Set(['transportation', 'transportation_name']);
const FAINTEST = 0.15;
/** Changing a layer costs time, so the fade moves in steps and glides between them. */
const STEPS = 20;
const GLIDE_MS = 600;

const OPACITY_PROPERTIES = {
  line: ['line-opacity'],
  fill: ['fill-opacity'],
  symbol: ['text-opacity', 'icon-opacity'],
} as const;

type Opacity = number | ExpressionSpecification;

/** How visible today's roads are: faint in the first year, normal today. */
export function roadVisibility(year: number, startYear: number, endYear: number): number {
  const share = Math.min(1, Math.max(0, (year - startYear) / (endYear - startYear)));
  return FAINTEST + (1 - FAINTEST) * (Math.round(share * STEPS) / STEPS);
}

/**
 * Multiplies an opacity. Zoom ramps must stay the outermost expression, so
 * their outputs are multiplied instead. Returns null for shapes it cannot scale.
 */
export function scaleOpacity(opacity: unknown, factor: number): Opacity | null {
  if (opacity === undefined) return factor;
  if (typeof opacity === 'number') return opacity * factor;
  if (!Array.isArray(opacity) || opacity[0] !== 'interpolate') return null;
  // ['interpolate', type, input, stop, output, stop, output, ...]
  return opacity.map((part, i) =>
    i >= 4 && i % 2 === 0 ? (typeof part === 'number' ? part * factor : ['*', part, factor]) : part,
  ) as ExpressionSpecification;
}

/** Returns a function that fades today's roads as the year goes back. */
export function createRoadFade(
  map: Map,
  startYear: number,
  endYear: number,
  reducedMotion: boolean,
): (year: number) => void {
  const targets = map.getStyle().layers.flatMap((layer) => roadOpacities(layer));
  for (const { id, property } of targets) {
    map.setPaintProperty(id, `${property}-transition`, { duration: reducedMotion ? 0 : GLIDE_MS });
  }

  let shown = 1;
  return (year) => {
    const visibility = roadVisibility(year, startYear, endYear);
    if (visibility === shown) return;
    shown = visibility;
    for (const { id, property, original } of targets) {
      map.setPaintProperty(id, property, scaleOpacity(original, visibility) ?? undefined, { validate: false });
    }
  };
}

function roadOpacities(layer: LayerSpecification) {
  if (!('source-layer' in layer) || !ROAD_SOURCES.has(layer['source-layer'] ?? '')) return [];
  if (layer.type !== 'line' && layer.type !== 'fill' && layer.type !== 'symbol') return [];
  const paint = (layer.paint ?? {}) as Record<string, unknown>;
  return OPACITY_PROPERTIES[layer.type]
    .map((property) => ({ id: layer.id, property, original: paint[property] }))
    .filter(({ original }) => scaleOpacity(original, 1) !== null);
}
