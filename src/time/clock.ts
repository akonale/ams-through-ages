import type { Pacing } from './pacing';

export interface ClockState {
  /** Fractional year, for example 1750.4. */
  year: number;
  playing: boolean;
}

export type ClockListener = (state: ClockState, previous: ClockState) => void;

export interface ClockOptions {
  pacing: Pacing;
  startYear: number;
  endYear: number;
  playSeconds: number;
}

/** Longest step between two frames, so a hidden tab does not skip decades. */
const MAX_STEP_SECONDS = 0.1;

/**
 * The single source of truth for time. The map, controls and sound all
 * subscribe to it, and none of them keeps its own year.
 */
export class Clock {
  private state: ClockState;
  private listeners = new Set<ClockListener>();
  private lastFrame: number | null = null;
  private frameRequest = 0;

  /** Opens in the first year, waiting for play. */
  constructor(private readonly options: ClockOptions) {
    this.state = { year: options.startYear, playing: false };
  }

  get current(): ClockState {
    return this.state;
  }

  /** Calls the listener now and after every change. Returns an unsubscribe function. */
  subscribe(listener: ClockListener): () => void {
    this.listeners.add(listener);
    listener(this.state, this.state);
    return () => this.listeners.delete(listener);
  }

  play(): void {
    if (this.state.playing) return;
    const atEnd = this.state.year >= this.options.endYear;
    this.lastFrame = null;
    this.set({ year: atEnd ? this.options.startYear : this.state.year, playing: true });
    this.frameRequest = requestAnimationFrame(this.frame);
  }

  pause(): void {
    if (this.state.playing) this.stopAt(this.state.year);
  }

  /** Jumps to a year and pauses. */
  seek(year: number): void {
    const { startYear, endYear } = this.options;
    this.stopAt(Math.max(startYear, Math.min(endYear, year)));
  }

  private advance(seconds: number): void {
    const { pacing, endYear, playSeconds } = this.options;
    const progress = pacing.progressAt(this.state.year) + seconds / playSeconds;
    if (progress >= 1) this.stopAt(endYear);
    else this.set({ year: pacing.yearAt(progress), playing: true });
  }

  private frame = (now: number): void => {
    const seconds = this.lastFrame === null ? 0 : (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    this.advance(Math.min(MAX_STEP_SECONDS, seconds));
    if (this.state.playing) this.frameRequest = requestAnimationFrame(this.frame);
  };

  private stopAt(year: number): void {
    cancelAnimationFrame(this.frameRequest);
    this.set({ year, playing: false });
  }

  private set(next: ClockState): void {
    const previous = this.state;
    this.state = next;
    for (const listener of this.listeners) listener(next, previous);
  }
}
