import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildingCollection } from '../src/data/buildings';
import { INSTRUMENTS, instrumentFor, synthesize } from '../src/sound/instruments';
import { STEP_SECONDS, loudnessFor, noteFor, ringArea, writeScore, type Note } from '../src/sound/score';
import { Sound } from '../src/sound/sound';
import type { Clock, ClockListener, ClockState } from '../src/time/clock';
import { createPacing } from '../src/time/pacing';
import { riseStart } from '../src/time/rise';

const START = 1600;
const END = 2026;
const PLAY_SECONDS = 60;

function compose(buildings: BuildingCollection) {
  const years = buildings.features.flatMap(({ properties: { year } }) => year ?? []);
  const pacing = createPacing(years, START, END + 7);
  const score = writeScore(buildings, {
    pacing,
    playSeconds: PLAY_SECONDS,
    startYear: START,
    endYear: END,
    bbox: [4.88, 52.3735, 4.883, 52.3755],
    bearing: -28,
  });
  return { pacing, score };
}

function town(years: (number | null)[]): BuildingCollection {
  return {
    type: 'FeatureCollection',
    features: years.map((year, i) => ({
      type: 'Feature',
      properties: {
        id: `b${i}`,
        year,
        yearKnown: year !== null,
        height: 10,
        heightEstimated: false,
        floors: 3,
        roof: null,
        use: [],
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[[4.881, 52.374], [4.8811, 52.374], [4.8811, 52.3741], [4.881, 52.3741], [4.881, 52.374]]],
      },
    })),
  };
}

const sample = JSON.parse(
  readFileSync(new URL('../public/data/buildings.geojson', import.meta.url), 'utf8'),
) as BuildingCollection;

describe('score', () => {
  it('counts every building with a known year once, close to when it rises', () => {
    const { score, pacing } = compose(sample);
    const known = sample.features.filter(({ properties }) => properties.year !== null);
    expect(score.reduce((sum, { buildings }) => sum + buildings, 0)).toBe(known.length);
    for (const { properties } of known) {
      const rises = pacing.progressAt(riseStart(properties.id, properties.year!)) * PLAY_SECONDS;
      const nearest = Math.min(...score.map(({ time }) => Math.abs(time - rises)));
      expect(nearest).toBeLessThanOrEqual(STEP_SECONDS / 2 + 1e-9);
    }
  });

  it('is in order and stays calm when thousands of buildings rise', () => {
    const { score } = compose(town(Array.from({ length: 4000 }, (_, i) => 1880 + (i % 40))));
    const perStep = new Map<number, number>();
    score.forEach(({ time, loudness }, i) => {
      if (i > 0) expect(time).toBeGreaterThanOrEqual(score[i - 1]!.time);
      expect(loudness).toBeLessThanOrEqual(1);
      perStep.set(time, (perStep.get(time) ?? 0) + 1);
    });
    expect(Math.max(...perStep.values())).toBeLessThanOrEqual(4);
    expect(score.reduce((sum, { buildings }) => sum + buildings, 0)).toBe(4000);
  });

  it('gives no note to an unknown year', () => {
    expect(compose(town([null, null])).score).toEqual([]);
  });

  it('goes from deep to bright and stays in the scale', () => {
    const pitches = (year: number) =>
      Array.from({ length: 100 }, (_, i) => noteFor(`b${i}`, year, START, END));
    expect(Math.max(...pitches(1600))).toBeLessThan(Math.min(...pitches(1850)));
    expect(Math.max(...pitches(1850))).toBeLessThan(Math.min(...pitches(2026)));
    for (const midi of [1600, 1700, 1850, 1999, 2026].flatMap(pitches)) {
      expect([2, 4, 6, 9, 11]).toContain(midi % 12);
    }
  });

  it('makes large buildings louder', () => {
    expect(loudnessFor(100)).toBeCloseTo(0.35);
    expect(loudnessFor(2000)).toBeGreaterThan(loudnessFor(500));
    expect(loudnessFor(1e7)).toBe(1);
  });

  it('measures area in square metres', () => {
    const ring = [[4.88, 52.37], [4.881, 52.37], [4.881, 52.371], [4.88, 52.371], [4.88, 52.37]];
    // About 68 m by 111 m.
    expect(ringArea(ring)).toBeGreaterThan(7400);
    expect(ringArea(ring)).toBeLessThan(7700);
  });
});

describe('instruments', () => {
  it('start and end in silence and never clip', () => {
    for (const instrument of INSTRUMENTS) {
      const wave = synthesize(instrument, 8000);
      expect(wave[0]).toBe(0);
      expect(wave.at(-1)).toBeCloseTo(0);
      const peak = wave.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
      expect(peak).toBeGreaterThan(0.2);
      expect(peak).toBeLessThanOrEqual(1);
    }
  });

  it('change with the year', () => {
    expect(instrumentFor(1500).name).toBe('low harp');
    expect(instrumentFor(1900).name).toBe('music box');
    expect(instrumentFor(2026).name).toBe('glass bells');
  });
});

const played: { note: Note; when: number }[] = [];
const context = { state: 'suspended', currentTime: 0, resume: vi.fn(async () => {}) };

vi.mock('../src/sound/instrument-rack', () => ({
  InstrumentRack: class {
    play = (note: Note, when: number) => played.push({ note, when });
    setMuted = () => {};
  },
}));

describe('sound', () => {
  const contexts = vi.fn();
  // Years 1600 to 1660 over 60 seconds: one second is one year.
  const pacing = { progressAt: (y: number) => (y - 1600) / 60, yearAt: (p: number) => 1600 + p * 60 };
  const score = [0, 3, 6].map(
    (time): Note => ({ time, year: 1600 + time, midi: 50, loudness: 1, pan: 0, buildings: 1 }),
  );
  let listener: ClockListener;
  let state: ClockState;
  let sound: Sound;

  const move = (year: number, playing: boolean) => {
    const previous = state;
    state = { year, playing };
    listener(state, previous);
  };

  function create(muted: boolean) {
    state = { year: 1660, playing: false };
    const clock = {
      subscribe: (l: ClockListener) => {
        listener = l;
        l(state, state);
        return () => true;
      },
    } as unknown as Clock;
    sound = new Sound(clock, score, { pacing, playSeconds: 60, muted });
  }

  beforeEach(() => {
    played.length = 0;
    contexts.mockClear();
    context.state = 'suspended';
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          contexts();
          return context;
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('makes nothing before the first tap', () => {
    create(false);
    expect(contexts).not.toHaveBeenCalled();
  });

  it('holds the opening note until the audio is awake, then plays each note once', () => {
    create(false);
    move(1600, true);
    expect(played).toHaveLength(0);
    context.state = 'running';
    move(1600.05, true);
    move(1602.9, true);
    move(1603.1, true);
    expect(played.map(({ note }) => note.time)).toEqual([0, 3]);
    expect(played[1]!.when).toBeCloseTo(0.1);
  });

  it('does not save up notes while the browser blocks sound', () => {
    create(false);
    move(1600, true);
    move(1604, true);
    context.state = 'running';
    move(1604.1, true);
    expect(played).toHaveLength(0);
  });

  it('starts from the right note after a jump', () => {
    context.state = 'running';
    create(false);
    move(1605, true);
    move(1606, true);
    expect(played.map(({ note }) => note.time)).toEqual([6]);
  });

  it('is silent when muted and joins in when unmuted', () => {
    context.state = 'running';
    create(true);
    move(1600, true);
    move(1604, true);
    expect(contexts).not.toHaveBeenCalled();
    sound.setMuted(false);
    move(1606, true);
    expect(played.map(({ note }) => note.time)).toEqual([6]);
  });

  it('plucks passed buildings when the slider is dragged either way', () => {
    context.state = 'running';
    create(false);
    move(1605, false);
    expect(played.map(({ note }) => note.time)).toEqual([6]);
  });
});
