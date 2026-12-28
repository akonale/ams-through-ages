const BUCKET_YEARS = 5;
/** Share of the playing time that is spread evenly over all years. */
const EVEN_SHARE = 0.3;

/** Converts between playback progress (0 to 1) and the year. */
export interface Pacing {
  yearAt(progress: number): number;
  progressAt(year: number): number;
}

/**
 * Gives busy periods more of the playing time than quiet ones. Part of the time
 * is spread evenly over the years, so no period flashes by. The square root
 * stops one huge building boom from taking over the whole minute.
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

  const spans = counts.map((_, i) => (edges[i + 1]! - edges[i]!) / (endYear - startYear));
  const busy = smooth(counts).map((count, i) => spans[i]! * Math.sqrt(count));
  const totalBusy = busy.reduce((sum, value) => sum + value, 0);
  const evenShare = totalBusy > 0 ? EVEN_SHARE : 1;

  const cumulative = [0];
  busy.forEach((value, i) => {
    const busyShare = totalBusy > 0 ? value / totalBusy : 0;
    cumulative.push(cumulative[i]! + evenShare * spans[i]! + (1 - evenShare) * busyShare);
  });
  const total = cumulative.at(-1)!;

  return {
    yearAt: (progress) => interpolate(cumulative, edges, clamp(progress, 0, 1) * total),
    progressAt: (year) => interpolate(edges, cumulative, clamp(year, startYear, endYear)) / total,
  };
}

/** Blends each value with its neighbours, so the speed changes gradually. */
function smooth(values: number[]): number[] {
  return values.map((value, i) => {
    const before = values[i - 1] ?? value;
    const after = values[i + 1] ?? value;
    return (before + 2 * value + after) / 4;
  });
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
