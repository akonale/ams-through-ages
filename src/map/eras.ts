/**
 * Era colours. They run from dark to light, so they stay in order without
 * colour vision and match the sound: old is deep, new is bright.
 */
export const ERAS = [
  { from: 0, label: 'Before 1700', color: '#4a1942' },
  { from: 1700, label: '1700s', color: '#8c2148' },
  { from: 1800, label: '1800s', color: '#d13f3f' },
  { from: 1900, label: '1900 to 1944', color: '#f0743a' },
  { from: 1945, label: '1945 to 1989', color: '#fba93c' },
  { from: 1990, label: '1990 to today', color: '#ffe066' },
] as const;

export const UNKNOWN_COLOR = '#d3dadd';
export const UNKNOWN_OPACITY = 0.45;

export function eraColor(year: number | null): string {
  if (year === null) return UNKNOWN_COLOR;
  return ERAS.findLast((era) => year >= era.from)?.color ?? ERAS[0].color;
}
