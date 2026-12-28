import type { Clock, ClockState } from '../time/clock';
import type { Pacing } from '../time/pacing';
import { InstrumentRack } from './instrument-rack';
import type { Note } from './score';

/** Notes are handed to the audio system this early, so slow frames do not shake the rhythm. */
const LOOKAHEAD_SECONDS = 0.15;
const WAKE_SECONDS = 0.3;
/** While dragging: at most this many notes, this often, a little softer. */
const DRAG_NOTES = 2;
const DRAG_INTERVAL_MS = 90;
const DRAG_VOLUME = 0.6;

export interface SoundOptions {
  pacing: Pacing;
  playSeconds: number;
  muted: boolean;
}

/**
 * Follows the clock and plays the score. Browsers only allow sound after a tap,
 * so nothing is created until the first play, drag or unmute.
 */
export class Sound {
  private live: { context: AudioContext; rack: InstrumentRack } | null = null;
  /** Index of the next note to play. */
  private next = 0;
  private lastDrag = -Infinity;
  private isMuted: boolean;

  constructor(
    clock: Clock,
    /** In order of time. */
    private readonly score: readonly Note[],
    private readonly options: SoundOptions,
  ) {
    this.isMuted = options.muted;
    clock.subscribe(this.follow);
  }

  get muted(): boolean {
    return this.isMuted;
  }

  setMuted(muted: boolean): void {
    if (muted === this.isMuted) return;
    this.isMuted = muted;
    if (!muted) this.wake();
    this.live?.rack.setMuted(muted);
  }

  private follow = (state: ClockState, previous: ClockState): void => {
    if (state.playing) {
      const seconds = this.secondsAt(state.year);
      if (!previous.playing) {
        this.next = this.score.findIndex(({ time }) => time >= seconds);
        if (this.next < 0) this.next = this.score.length;
        if (!this.isMuted) this.wake();
      }
      this.playUntil(seconds);
    } else if (!previous.playing && state.year !== previous.year) {
      this.drag(previous.year, state.year);
    }
  };

  private playUntil(seconds: number): void {
    const rack = this.audible();
    for (; this.next < this.score.length; this.next++) {
      const note = this.score[this.next]!;
      const delay = note.time - seconds;
      if (delay > LOOKAHEAD_SECONDS) return;
      // The first tap takes a moment to wake the audio, so let the opening notes wait.
      if (!rack && delay > -WAKE_SECONDS) return;
      rack?.play(note, this.live!.context.currentTime + Math.max(0, delay));
    }
  }

  /** Plucks the largest buildings the slider just passed, in either direction. */
  private drag(from: number, to: number): void {
    if (this.isMuted) return;
    this.wake();
    const now = performance.now();
    if (now - this.lastDrag < DRAG_INTERVAL_MS) return;
    const rack = this.audible();
    if (!rack) return;
    const [low, high] = from < to ? [from, to] : [to, from];
    const passed = this.score
      .filter(({ year }) => year > low && year <= high)
      .sort((a, b) => b.loudness - a.loudness)
      .slice(0, DRAG_NOTES);
    if (passed.length === 0) return;
    this.lastDrag = now;
    for (const note of passed) rack.play(note, this.live!.context.currentTime, DRAG_VOLUME);
  }

  private secondsAt(year: number): number {
    return this.options.pacing.progressAt(year) * this.options.playSeconds;
  }

  /**
   * Null while there is nothing to hear. Notes must not be queued while the
   * browser still blocks sound, or they would all burst out together later.
   */
  private audible(): InstrumentRack | null {
    return !this.isMuted && this.live?.context.state === 'running' ? this.live.rack : null;
  }

  private wake(): void {
    if (!this.live) {
      // Lets an iPhone play this with the ring switch on silent, as it does for videos.
      const { audioSession } = navigator as { audioSession?: { type: string } };
      if (audioSession) audioSession.type = 'playback';
      const context = new AudioContext();
      this.live = { context, rack: new InstrumentRack(context) };
    }
    const { context } = this.live;
    // It stays silent if the browser refuses; the next tap tries again.
    if (context.state !== 'running') context.resume().catch(() => {});
  }
}
