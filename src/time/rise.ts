import type { Pacing } from './pacing';

/** Stable number from 0 up to 1 for an id, so every visit plays out the same way. */
export function hash01(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  }
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32;
}

/**
 * The moment a building starts to rise, as a fractional year.
 *
 * Old dates are often estimates and bunch up on years ending in 0 or 5 (1905
 * alone has hundreds), so those starts spread over two years. All others stay inside their own year.
 */
export function riseStart(id: string, year: number): number {
  return year + hash01(id) * (year % 5 === 0 ? 2 : 0.9);
}

/**
 * How far a building has risen at `now`: 0 is not built, 1 is full height.
 * All three arguments share one unit; the map uses playback progress. It
 * depends only on the moment, so dragging the slider back works too.
 */
export function riseAmount(start: number, now: number, duration: number): number {
  if (now < start) return 0;
  if (duration <= 0) return 1;
  const t = Math.min(1, (now - start) / duration);
  // Ease out with a small overshoot, so buildings pop up and settle.
  const overshoot = 1.2;
  const u = t - 1;
  return 1 + (overshoot + 1) * u ** 3 + overshoot * u ** 2;
}

export interface RiseTiming {
  pacing: Pacing;
  /** Buildings older than this already stand when the story begins. */
  startYear: number;
  /** Time a building takes to rise, as a share of the whole playback. */
  duration: number;
}

/** When a building starts to rise, as playback progress. -Infinity: always stands. */
export function riseStartProgress(id: string, year: number, timing: RiseTiming): number {
  const start = riseStart(id, year);
  return start < timing.startYear ? -Infinity : timing.pacing.progressAt(start);
}

/**
 * How far a building has risen at a moment in the playback. Every building
 * rises equally fast on screen, in quiet centuries and in building booms. Only
 * the very last ones go a little faster, so all are finished at the end.
 */
export function riseAtProgress(start: number, progress: number, duration: number): number {
  return riseAmount(start, progress, Math.min(duration, 1 - start));
}
