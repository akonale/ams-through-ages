import type { Pacing } from './pacing';

export interface Lifetime {
  /** Null: it was always there. */
  from: number | null;
  /** Year it starts to go. Null: it is still there. */
  goingFrom: number | null;
  /** Year it is gone. */
  gone: number | null;
}

/**
 * How much of something there is at a moment in the playback, from 0 to 1.
 * Changes take at least `duration`, so a one-year event can still be seen.
 */
export function createPresence(
  { from, goingFrom, gone }: Lifetime,
  pacing: Pacing,
  startYear: number,
  duration: number,
): (progress: number) => number {
  const start = from === null || from <= startYear ? -Infinity : pacing.progressAt(from);
  const leave = goingFrom === null ? Infinity : pacing.progressAt(goingFrom);
  // Both years count in full, so work done in 1861 ends with the last day of 1861.
  const left = Math.max(leave + duration, pacing.progressAt((gone ?? goingFrom ?? 0) + 1));

  return (progress) => {
    const arrived = duration > 0 ? smooth((progress - start) / duration) : +(progress >= start);
    if (progress < leave) return arrived;
    return left > leave ? 1 - smooth((progress - leave) / (left - leave)) : 0;
  };
}

function smooth(value: number): number {
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}
