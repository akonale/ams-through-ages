import type { LineColor, TramColor } from '../data/trams';
import { GROUND_COLORS } from './ground-colors';

/** The colours are real. The exact shades are chosen to match the page. */
export const TRAM_COLORS: Record<TramColor, string> = {
  red: '#d9262e',
  blue: '#1f66b8',
  green: '#0a8a45',
  yellow: '#ffd21f',
  white: '#ffffff',
  pink: '#f2a0c4',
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
  const width = 1 / parts.length;
  return parts.map((part, i) => ({
    color: TRAM_COLORS[part],
    width,
    offset: (i + 0.5) * width - 0.5,
  }));
}
