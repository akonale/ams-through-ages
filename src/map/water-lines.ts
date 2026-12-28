import type { ExpressionSpecification, Map } from 'maplibre-gl';
import { GROUND_COLORS } from './ground-colors';
import { FILLED, TODAY, WALL } from './old-city';

/** Metres from the bank, and how strong each line is. They fade towards the middle. */
const LINES = [
  [0, 0.8],
  [1.3, 0.5],
  [2.9, 0.34],
  [4.9, 0.2],
] as const;
/** Pixels per metre at zoom 0, at the latitude of Amsterdam. */
const PIXELS = 512 / (40_075_017 * Math.cos((52.37 * Math.PI) / 180));

/** Engravers drew water as lines that follow the bank. Add it after the canals. */
export function addWaterLines(map: Map): void {
  const present: ExpressionSpecification = ['coalesce', ['feature-state', 'present'], 0];
  const at = (metres: number, zoom: number) => metres * PIXELS * 2 ** zoom;
  for (const source of [TODAY, FILLED]) {
    for (const [metres, strength] of LINES) {
      map.addLayer(
        {
          id: `${source}-line-${metres}`,
          type: 'line',
          source,
          paint: {
            'line-color': GROUND_COLORS.text,
            'line-width': metres === 0 ? 1.2 : 0.8,
            'line-offset': [
              'interpolate',
              ['exponential', 2],
              ['zoom'],
              14,
              at(metres, 14),
              20,
              at(metres, 20),
            ],
            'line-opacity': ['*', strength, present],
            'line-opacity-transition': { duration: 0 },
          },
        },
        WALL,
      );
    }
  }
}
