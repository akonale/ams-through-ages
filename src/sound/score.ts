import type { BuildingCollection } from '../data/buildings';
import type { Pacing } from '../time/pacing';
import { hash01, riseStart } from '../time/rise';

/** One note, played for one building or for a few that rise together. */
export interface Note {
  /** Seconds of playback, counted from the first year. */
  time: number;
  /** Fractional year of the same moment. */
  year: number;
  midi: number;
  /** 0 to 1. */
  loudness: number;
  /** -1 (left) to 1 (right), as seen from the opening camera. */
  pan: number;
  /** How many buildings share this note. */
  buildings: number;
}

export interface ScoreOptions {
  pacing: Pacing;
  playSeconds: number;
  startYear: number;
  endYear: number;
  bbox: [number, number, number, number];
  bearing: number;
}

/** Notes land on this grid: sixteenths at 80 beats a minute. */
export const STEP_SECONDS = 60 / 80 / 4;
/** Notes allowed at once on each sixteenth, so a building boom has a pulse. */
const NOTES_PER_STEP = [4, 1, 2, 1] as const;

/** Loudness a note gains from another building that shares it, as a share of that one's own. */
const GAIN = 0.1;
/** With more buildings than this each adds less, or every note would be as loud as it can be. */
const FULL_GAIN_UP_TO = 3600;

/** D major pentatonic: any of its notes sound good together. */
const SCALE = [0, 2, 4, 7, 9] as const;
/** D2. It carries on small speakers because the low voices are rich in overtones. */
const LOWEST_MIDI = 38;
/** Scale steps between the lowest note of the first year and that of today. */
const CLIMB = 17;
/** Buildings of one year pick from this many neighbouring notes: one octave. */
const SPREAD = 5;

/** The year sets the register; the id picks the note in it, the same on every visit. */
export function noteFor(id: string, year: number, startYear: number, endYear: number): number {
  const age = Math.min(1, Math.max(0, (year - startYear) / (endYear - startYear)));
  const degree = Math.round(age * CLIMB) + Math.floor(hash01(`note ${id}`) * SPREAD);
  const octave = Math.floor(degree / SCALE.length);
  return LOWEST_MIDI + 12 * octave + SCALE[degree % SCALE.length]!;
}

/** Quiet for a shed, full for a church. `volume` is in cubic metres. */
export function loudnessFor(volume: number): number {
  const share = Math.log10(Math.max(1, volume) / 100) / Math.log10(20000 / 100);
  return 0.35 + 0.65 * Math.min(1, Math.max(0, share));
}

/**
 * Writes the whole piece in advance. Playback time depends only on the year, so
 * the song is fixed, and each note can fall on the beat nearest to its building.
 * Buildings with an unknown year have no moment to rise, and so no note.
 */
export function writeScore(buildings: BuildingCollection, options: ScoreOptions): Note[] {
  const { pacing, playSeconds, startYear, endYear, bbox, bearing } = options;
  const gain = GAIN * Math.min(1, FULL_GAIN_UP_TO / buildings.features.length);
  const steps = new Map<number, Map<number, Note>>();

  for (const { properties, geometry } of buildings.features) {
    const { id, year, height } = properties;
    if (year === null) continue;
    const seconds = pacing.progressAt(riseStart(id, year)) * playSeconds;
    const step = Math.round(seconds / STEP_SECONDS);
    const rings =
      geometry.type === 'Polygon' ? [geometry.coordinates[0]!] : geometry.coordinates.map((p) => p[0]!);
    const midi = noteFor(id, year, startYear, endYear);
    const note: Note = {
      time: step * STEP_SECONDS,
      year: pacing.yearAt((step * STEP_SECONDS) / playSeconds),
      midi,
      loudness: loudnessFor(rings.reduce((sum, ring) => sum + ringArea(ring), 0) * height),
      pan: panFor(rings[0]![0]!, bbox, bearing),
      buildings: 1,
    };

    let chord = steps.get(step);
    if (!chord) steps.set(step, (chord = new Map()));
    const same = chord.get(midi);
    chord.set(midi, same ? merge(same, note, gain) : note);
  }

  return [...steps.entries()]
    .sort(([a], [b]) => a - b)
    .flatMap(([step, chord]) => thin([...chord.values()], NOTES_PER_STEP[step % 4]!, gain));
}

/** Keeps the loudest notes and lets the others join the nearest one kept. */
function thin(chord: Note[], limit: number, gain: number): Note[] {
  const byLoudness = chord.sort((a, b) => b.loudness - a.loudness);
  const kept = byLoudness.slice(0, limit);
  for (const extra of byLoudness.slice(limit)) {
    const distances = kept.map(({ midi }) => Math.abs(midi - extra.midi));
    const nearest = distances.indexOf(Math.min(...distances));
    kept[nearest] = merge(kept[nearest]!, extra, gain);
  }
  return kept;
}

/** The louder building leads; the other makes the note slightly louder. */
function merge(a: Note, b: Note, gain: number): Note {
  const [lead, other] = a.loudness >= b.loudness ? [a, b] : [b, a];
  return {
    ...lead,
    loudness: Math.min(1, lead.loudness + gain * other.loudness),
    buildings: a.buildings + b.buildings,
  };
}

/** Square metres inside a ring of longitude/latitude points. */
export function ringArea(ring: number[][]): number {
  const [originLng, originLat] = ring[0] as [number, number];
  const metresPerLat = 111_320;
  const metresPerLng = metresPerLat * Math.cos((originLat * Math.PI) / 180);
  let twice = 0;
  for (let i = 1; i < ring.length; i++) {
    const [x1, y1] = ring[i - 1] as [number, number];
    const [x2, y2] = ring[i] as [number, number];
    twice += (x1 - originLng) * (y2 - originLat) - (x2 - originLng) * (y1 - originLat);
  }
  return Math.abs(twice / 2) * metresPerLng * metresPerLat;
}

/** Where a point sits between the left and right of the opening view. */
function panFor(point: number[], bbox: ScoreOptions['bbox'], bearing: number): number {
  const [west, south, east, north] = bbox;
  const [lng, lat] = point as [number, number];
  const x = (2 * (lng - west)) / (east - west) - 1;
  const y = (2 * (lat - south)) / (north - south) - 1;
  const turn = (bearing * Math.PI) / 180;
  const right = x * Math.cos(turn) - y * Math.sin(turn);
  return 0.6 * Math.min(1, Math.max(-1, right));
}
