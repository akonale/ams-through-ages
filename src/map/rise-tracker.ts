import { riseAmount } from '../time/rise';

export interface RisingBuilding {
  id: string;
  /** Metres above the ground. */
  height: number;
  /** When it starts to rise, as playback progress. -Infinity: always stands. */
  start: number;
}

/** Smaller height changes than this are too small to see, so they are skipped. */
const STEP_METRES = 0.2;

/**
 * Returns a function that reports each building whose height changed since the
 * last call. Time is playback progress, so every building rises equally fast
 * on screen, in quiet centuries and in building booms.
 */
export function createRiseTracker(
  buildings: RisingBuilding[],
  duration: number,
): (progress: number, onChange: (id: string, rise: number) => void) => void {
  const sorted = buildings
    .map((building) => ({
      ...building,
      // Late starters rise a little faster, so all are finished at the end.
      duration: Math.min(duration, 1 - building.start),
      shown: 0,
    }))
    .sort((a, b) => a.start - b.start);
  let previous = -Infinity;

  return (progress, onChange) => {
    // Only buildings that were rising, or started, between the two moments can
    // have changed. They sit next to each other in the sorted list.
    const from = Math.min(previous, progress) - duration;
    const to = Math.max(previous, progress);
    previous = progress;

    for (let i = firstFrom(sorted, from); i < sorted.length; i++) {
      const building = sorted[i]!;
      if (building.start > to) break;
      const exact = riseAmount(building.start, progress, building.duration);
      const rise = exact === 1 ? 1 : roundToStep(exact, building.height);
      if (rise === building.shown) continue;
      building.shown = rise;
      onChange(building.id, rise);
    }
  };
}

function roundToStep(rise: number, height: number): number {
  return Math.max(0, Math.round((rise * height) / STEP_METRES) * STEP_METRES) / height;
}

/** Index of the first building that starts at or after `moment`. */
function firstFrom(sorted: { start: number }[], moment: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]!.start < moment) low = middle + 1;
    else high = middle;
  }
  return low;
}
