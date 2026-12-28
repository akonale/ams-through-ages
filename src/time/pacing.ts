const BUCKET_YEARS = 10;

/** Converts between playback progress (0 to 1) and the year. */
export interface Pacing {
  yearAt(progress: number): number;
  progressAt(year: number): number;
}

/**
 * Gives busy decades more of the playing time than quiet ones. Every decade
 * keeps a minimum share, so time never jumps. The square root stops one huge
 * building boom from taking over the whole minute.
 */
export function createPacing(years: number[], startYear: number, endYear: number): Pacing {
  const edges: number[] = [];
  for (let y = startYear; y < endYear; y += BUCKET_YEARS) edges.push(y);
  edges.push(endYear);

  const counts = new Array<number>(edges.length - 1).fill(0);
  for (const year of years) {
    if (year < startYear || year > endYear) continue;
    const i = Math.min(counts.length - 1, Math.floor((year - startYear) / BUCKET_YEARS));
    counts[i]!++;
  }

  const cumulative = [0];
  counts.forEach((count, i) => {
    const span = (edges[i + 1]! - edges[i]!) / BUCKET_YEARS;
    cumulative.push(cumulative[i]! + span * (1 + Math.sqrt(count)));
  });
  const total = cumulative.at(-1)!;

  return {
    yearAt: (progress) => interpolate(cumulative, edges, clamp(progress, 0, 1) * total),
    progressAt: (year) => interpolate(edges, cumulative, clamp(year, startYear, endYear)) / total,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Piecewise linear lookup; `from` must increase. */
function interpolate(from: number[], to: number[], value: number): number {
  let i = 1;
  while (i < from.length - 1 && from[i]! < value) i++;
  const share = (value - from[i - 1]!) / (from[i]! - from[i - 1]!);
  return to[i - 1]! + share * (to[i]! - to[i - 1]!);
}
