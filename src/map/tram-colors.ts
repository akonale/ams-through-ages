import type { LineColor, TramColor } from '../data/trams';
import { GROUND_COLORS } from './ground-colors';

/** The colours are real. The exact shades are chosen to match the page. */
export const TRAM_COLORS: Record<TramColor, string> = {
  red: '#d9262e',
  blue: '#1f66b8',
  green: '#0a8a45',
  yellow: '#ffd21f',
  white: '#ffffff',
};
/** Horse trams, the tram to Haarlem, and lines whose colour was not found. */
export const NO_LINE_COLOR = '#8f7f6a';
export const TRAM_INK = GROUND_COLORS.text;

export interface Stripe {
  color: string;
  /** Width and distance from the middle, as shares of the whole width. */
  width: number;
  offset: number;
}

/** Lays the parts of a line colour next to each other, to draw along the street. */
export function stripes({ sign }: LineColor): Stripe[] {
  if (!sign) return [{ color: NO_LINE_COLOR, width: 1, offset: 0 }];
  const parts = sign.split('/') as TramColor[];
  // Thin white stripes on a coloured sign must stay thin, or the colour washes out.
  const share = parts.map((part) => (part === 'white' && parts.length > 3 ? 0.5 : 1));
  const total = share.reduce((sum, value) => sum + value, 0);
  let before = 0;
  return parts.map((part, i) => {
    const width = share[i]! / total;
    const offset = before + width / 2 - 0.5;
    before += width;
    return { color: TRAM_COLORS[part], width, offset };
  });
}
