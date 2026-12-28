/**
 * The voices. Each one is a struck or plucked sound made of a few sine waves
 * that fade at their own speed. A voice is computed once, at one pitch, and
 * replayed faster or slower for other notes, which is cheap on a phone.
 */
export interface Instrument {
  name: string;
  /** Used for buildings from this year on. */
  from: number;
  /** The pitch it is computed at. */
  midi: number;
  /** Evens out how loud the voices seem next to each other. */
  gain: number;
  partials: readonly Partial[];
}

interface Partial {
  /** Frequency, as a multiple of the note. */
  ratio: number;
  level: number;
  /** Seconds until it has faded to about a third. */
  fade: number;
}

/** Music box mood: dark and woody for old buildings, clear and glassy for new ones. */
export const INSTRUMENTS: readonly Instrument[] = [
  {
    name: 'low harp',
    from: 0,
    midi: 45,
    gain: 1,
    partials: [
      { ratio: 1, level: 1, fade: 1 },
      { ratio: 2, level: 0.7, fade: 0.75 },
      { ratio: 3, level: 0.4, fade: 0.45 },
      { ratio: 4, level: 0.22, fade: 0.3 },
      { ratio: 5, level: 0.1, fade: 0.2 },
    ],
  },
  {
    name: 'wooden bars',
    from: 1800,
    midi: 62,
    gain: 0.85,
    partials: [
      { ratio: 1, level: 1, fade: 0.7 },
      { ratio: 2, level: 0.25, fade: 0.4 },
      { ratio: 3.93, level: 0.22, fade: 0.12 },
      { ratio: 9.2, level: 0.05, fade: 0.04 },
    ],
  },
  {
    name: 'music box',
    from: 1900,
    midi: 74,
    gain: 0.6,
    partials: [
      { ratio: 1, level: 1, fade: 0.75 },
      { ratio: 2, level: 0.35, fade: 0.45 },
      { ratio: 3, level: 0.12, fade: 0.3 },
      { ratio: 6.27, level: 0.12, fade: 0.09 },
    ],
  },
  {
    name: 'glass bells',
    from: 1990,
    midi: 84,
    gain: 0.45,
    partials: [
      { ratio: 1, level: 1, fade: 0.9 },
      { ratio: 1.003, level: 0.5, fade: 0.9 },
      { ratio: 2.76, level: 0.22, fade: 0.3 },
      { ratio: 5.4, level: 0.08, fade: 0.1 },
    ],
  },
];

export const NOTE_SECONDS = 3.5;
const ATTACK_SECONDS = 0.004;
const RELEASE_SECONDS = 0.3;

export function instrumentFor(year: number): Instrument {
  return INSTRUMENTS.findLast(({ from }) => year >= from) ?? INSTRUMENTS[0]!;
}

export function frequency(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

/** The waveform of one voice, with a peak of 1 or less. */
export function synthesize(instrument: Instrument, sampleRate: number): Float32Array<ArrayBuffer> {
  const samples = new Float32Array(Math.ceil(NOTE_SECONDS * sampleRate));
  const total = instrument.partials.reduce((sum, { level }) => sum + level, 0);
  for (const { ratio, level, fade } of instrument.partials) {
    const turn = (2 * Math.PI * frequency(instrument.midi) * ratio) / sampleRate;
    for (let i = 0; i < samples.length; i++) {
      samples[i]! += (level / total) * Math.exp(-i / (fade * sampleRate)) * Math.sin(turn * i);
    }
  }
  const attack = ATTACK_SECONDS * sampleRate;
  const release = RELEASE_SECONDS * sampleRate;
  for (let i = 0; i < samples.length; i++) {
    samples[i]! *= Math.min(1, i / attack, (samples.length - 1 - i) / release);
  }
  return samples;
}
