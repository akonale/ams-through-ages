import {
  INSTRUMENTS,
  frequency,
  instrumentFor,
  synthesize,
  type Instrument,
} from './instruments';
import type { Note } from './score';

/** Into the limiter: lifts sparse passages, while busy ones are held back. */
const DRIVE = 1.8;
const VOLUME = 0.4;
const ECHO_LEVEL = 0.28;
const ECHO_SECONDS = 1.8;
/** A safety net: a normal piece stays below this. */
const MAX_VOICES = 48;
const MUTE_SECONDS = 0.04;

/** Turns notes into sound in one audio context, live or offline. */
export class InstrumentRack {
  private readonly input: GainNode;
  private readonly output: GainNode;
  private readonly waves = new Map<Instrument, AudioBuffer>();
  private readonly playing = new Set<AudioBufferSourceNode>();

  constructor(private readonly context: BaseAudioContext) {
    for (const instrument of INSTRUMENTS) {
      const samples = synthesize(instrument, context.sampleRate);
      const wave = context.createBuffer(1, samples.length, context.sampleRate);
      wave.copyToChannel(samples, 0);
      this.waves.set(instrument, wave);
    }

    this.input = context.createGain();
    this.input.gain.value = DRIVE;
    this.output = context.createGain();
    this.output.gain.value = VOLUME;
    // Holds busy moments back, so they never crackle.
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    const echo = context.createConvolver();
    echo.buffer = createEcho(context);
    const echoLevel = context.createGain();
    echoLevel.gain.value = ECHO_LEVEL;

    this.input.connect(limiter);
    this.input.connect(echo).connect(echoLevel).connect(limiter);
    limiter.connect(this.output).connect(context.destination);
  }

  /** Plays a note at a time of the audio context's own clock. */
  play(note: Note, when: number, volume = 1): void {
    if (this.playing.size >= MAX_VOICES) return;
    const instrument = instrumentFor(note.year);
    const source = this.context.createBufferSource();
    source.buffer = this.waves.get(instrument)!;
    source.playbackRate.value = frequency(note.midi) / frequency(instrument.midi);
    const level = this.context.createGain();
    level.gain.value = note.loudness * instrument.gain * volume;
    const pan = this.context.createStereoPanner();
    pan.pan.value = note.pan;

    source.connect(level).connect(pan).connect(this.input);
    source.onended = () => {
      this.playing.delete(source);
      pan.disconnect();
    };
    this.playing.add(source);
    source.start(when);
  }

  setMuted(muted: boolean): void {
    const { currentTime } = this.context;
    this.output.gain.cancelScheduledValues(currentTime);
    this.output.gain.setTargetAtTime(muted ? 0 : VOLUME, currentTime, MUTE_SECONDS / 4);
    // Also end the notes, so old ones do not come back when sound returns.
    if (muted) for (const source of this.playing) source.stop(currentTime + MUTE_SECONDS);
  }
}

/** A soft, small room: noise that fades away, different left and right. */
function createEcho(context: BaseAudioContext): AudioBuffer {
  const length = Math.ceil(ECHO_SECONDS * context.sampleRate);
  const echo = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const samples = echo.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const left = 1 - i / length;
      // Smoothing the noise takes the hiss out of the echo.
      smooth += 0.25 * (Math.random() * 2 - 1 - smooth);
      samples[i] = smooth * left ** 3;
    }
  }
  return echo;
}
