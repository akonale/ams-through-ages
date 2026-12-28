/**
 * Era colours. They run from dark to light, so they stay in order without
 * colour vision and match the sound: old is deep, new is bright.
 */
export const ERAS = [
  { from: 0, label: 'Before 1700', color: '#6b2737' },
  { from: 1700, label: '1700s', color: '#a23e3a' },
  { from: 1800, label: '1800s', color: '#cf6a3f' },
  { from: 1900, label: '1900 to 1944', color: '#e59a4c' },
  { from: 1945, label: '1945 to 1989', color: '#f0c56c' },
  { from: 1990, label: '1990 to today', color: '#f7e9b0' },
] as const;

export const UNKNOWN_COLOR = '#b9bfc7';
export const UNKNOWN_OPACITY = 0.45;

export function eraColor(year: number | null): string {
  if (year === null) return UNKNOWN_COLOR;
  return ERAS.findLast((era) => year >= era.from)?.color ?? ERAS[0].color;
}
