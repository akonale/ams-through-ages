import type { Map } from 'maplibre-gl';
import type { Clock } from '../time/clock';

/** Slow enough to feel like floating. A full minute turns the view by about 36 degrees. */
const DEGREES_PER_SECOND = 0.6;
/** Seconds to reach full speed, so the camera never starts with a jerk. */
const EASE_IN = 3;
const MAX_STEP_SECONDS = 0.1;

/**
 * Turns the camera slowly while time plays. The first touch hands the camera to
 * the visitor, and it stays theirs until they press play again. It also stops
 * when something else, such as the street view, covers the map.
 */
export function connectDrift(map: Map, clock: Clock, isCovered: () => boolean): void {
  let drifting = false;
  let last = 0;
  let elapsed = 0;

  const step = (now: number) => {
    if (!drifting) return;
    if (isCovered()) return stop();
    const seconds = Math.min(MAX_STEP_SECONDS, (now - last) / 1000);
    last = now;
    // Let a running camera move, such as making room for the card, finish first.
    if (!map.isMoving()) {
      elapsed += seconds;
      const speed = DEGREES_PER_SECOND * Math.min(1, elapsed / EASE_IN);
      map.setBearing(map.getBearing() + speed * seconds);
    }
    requestAnimationFrame(step);
  };
  const stop = () => {
    drifting = false;
  };

  clock.subscribe(({ playing }, previous) => {
    if (playing === previous.playing) return;
    if (!playing) return stop();
    if (drifting || isCovered()) return;
    drifting = true;
    elapsed = 0;
    last = performance.now();
    requestAnimationFrame(step);
  });
  // The zoom buttons and the keyboard count too, so listen on the whole map.
  for (const type of ['pointerdown', 'wheel', 'keydown'] as const) {
    map.getContainer().addEventListener(type, stop, { passive: true });
  }
}
