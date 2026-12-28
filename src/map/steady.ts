import type { Clock } from '../time/clock';

/** Frames to look at before deciding. */
const SAMPLE = 45;
/** Slower than this on average, in milliseconds, looks like stutter: 25 frames per second. */
const TOO_SLOW = 40;
/** A longer gap means the page was hidden or busy with something else. */
const INTERRUPTED = 500;

/** Takes one frame gap at a time, and is true each time a full sample was too slow. */
export function createStutterCheck(): (gap: number) => boolean {
  let total = 0;
  let count = 0;
  return (gap) => {
    if (gap > INTERRUPTED) return false;
    total += gap;
    if (++count < SAMPLE) return false;
    const slow = total / count > TOO_SLOW;
    total = 0;
    count = 0;
    return slow;
  };
}

/**
 * Watches playback, and takes the next step to lighten the drawing whenever it
 * stutters. Steps are never undone, so the look does not flicker.
 */
export function keepSteady(clock: Clock, steps: (() => void)[], isResting: () => boolean): void {
  const left = [...steps];
  const isStuttering = createStutterCheck();
  let watching = false;
  let last = 0;

  const frame = (now: number) => {
    if (!watching) return;
    if (!isResting() && isStuttering(now - last)) left.shift()?.();
    last = now;
    if (left.length) requestAnimationFrame(frame);
  };
  clock.subscribe(({ playing }) => {
    if (playing === watching) return;
    watching = playing;
    if (!playing || !left.length) return;
    last = performance.now();
    requestAnimationFrame(frame);
  });
}
