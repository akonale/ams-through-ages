import type { ExpressionSpecification, LayerSpecification, Map } from 'maplibre-gl';

const ROAD_SOURCES = new Set([
  'transportation',
  'transportation_name',
  // The names of the canals.
  'waterway',
  'water_name',
]);
/** The plan of the streets is still the old one, so they show well from the start. */
const WHEN_LAID_OUT = 0.45;
/** Years it takes before the new streets are all there. */
export const LAYING_OUT = 13;
/** Changing a layer costs time, so the fade moves in steps and glides between them. */
const STEPS = 20;
const GLIDE_MS = 600;

const OPACITY_PROPERTIES = {
  line: ['line-opacity'],
  fill: ['fill-opacity'],
  symbol: ['text-opacity', 'icon-opacity'],
} as const;

type Opacity = number | ExpressionSpecification;

/** How visible today's roads are: absent before the streets were laid out, normal today. */
export function roadVisibility(year: number, laidOut: number, endYear: number): number {
  const share = (from: number, to: number) => Math.min(1, Math.max(0, (year - from) / (to - from)));
  const there = WHEN_LAID_OUT * share(laidOut, laidOut + LAYING_OUT);
  const visible = there + (1 - WHEN_LAID_OUT) * share(laidOut + LAYING_OUT, endYear);
  return Math.round(visible * STEPS) / STEPS;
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

export interface RoadTiming {
  laidOut: number;
  firstTram: number;
  endYear: number;
  reducedMotion: boolean;
}

/** Returns a function that fades today's roads as the year goes back. */
export function createRoadFade(
  map: Map,
  { laidOut, firstTram, endYear, reducedMotion }: RoadTiming,
): (year: number) => void {
  const targets = map.getStyle().layers.flatMap((layer) => roadOpacities(layer));
  for (const { id, property } of targets) {
    map.setPaintProperty(id, `${property}-transition`, { duration: reducedMotion ? 0 : GLIDE_MS });
  }

  let shown = 1;
  let railsShown = true;
  return (year) => {
    const visibility = roadVisibility(year, laidOut, endYear);
    const rails = year >= firstTram;
    if (visibility === shown && rails === railsShown) return;
    shown = visibility;
    railsShown = rails;
    for (const { id, property, original } of targets) {
      const visibility = id.includes('rail') && !rails ? 0 : shown;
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
