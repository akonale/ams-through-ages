import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type PackedTram, unpackTrams } from '../src/data/trams';
import { NO_LINE_COLOR, stripes, TRAM_COLORS } from '../src/map/tram-colors';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as unknown;
const packed = read('public/data/trams.json') as PackedTram[];
const { features } = unpackTrams(packed);
const all = features.map(({ properties }) => properties);
type During = (typeof all)[number]['during'];
const config = read('config/trams.json') as {
  sources: Record<string, unknown>;
  colours: Record<string, { source: string; sign: string }[]>;
  runs: {
    line: string;
    from: string;
    to: string | null;
    source: string;
    endSource?: string;
  }[];
};

const runsIn = (during: During, year: number) =>
  during.some(([from, to]) => from <= year && (to === null || to > year));

/** What the stop sign in a street says in a year. */
function signIn(piece: string, year: number): string[] {
  return all.flatMap((tram) =>
    tram.kind === 'sign' && tram.piece === piece && runsIn(tram.during, year)
      ? tram.lines.map(({ line }) => line)
      : [],
  );
}

function linesIn(year: number): string[] {
  const running = all.flatMap((tram) =>
    tram.kind === 'line' && !tram.closed && runsIn(tram.during, year) ? [tram.line] : [],
  );
  return [...new Set(running)].sort((a, b) => Number(a) - Number(b));
}

describe('tram data', () => {
  it('shows the lines of each time', () => {
    expect(linesIn(1874)).toEqual([]);
    expect(linesIn(1890)).toEqual(['Horse tram']);
    expect(linesIn(1945.2)).toEqual(['Haarlem']);
    expect(linesIn(2010)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '7',
      '9',
      '10',
      '12',
      '13',
      '14',
      '16',
      '17',
      '24',
      '25',
      '26',
    ]);
    expect(linesIn(2026.95)).toEqual([
      '1',
      '2',
      '4',
      '5',
      '7',
      '12',
      '13',
      '14',
      '17',
      '19',
      '24',
      '26',
    ]);
  });

  it('shows the lines of each street', () => {
    expect(signIn('damrak', 1931)).toEqual(['4', '5', '9', '11', '16', '24', '25']);
    expect(signIn('leidsestraat', 2000)).toEqual(['1', '2', '5']);
    expect(signIn('utrechtsestraat', 2011)).toEqual([]);
    expect(signIn('utrechtsestraat', 2020)).toEqual(['4']);
    expect(signIn('haarlemmerdijk', 1950)).toEqual(['12']);
  });

  it('has no trams on the Rozengracht during the works', () => {
    expect(signIn('rozengracht', 2024)).toEqual(['13', '17']);
    expect(signIn('rozengracht', 2026.95)).toEqual(['No trams until 2027']);
  });

  it('lies on the map', () => {
    for (const { geometry } of features) {
      const corners = geometry.type === 'Point' ? [geometry.coordinates] : geometry.coordinates;
      for (const [lng, lat] of corners) {
        expect(lng! > 4.865 && lng! < 4.935 && lat! > 52.349 && lat! < 52.393).toBe(true);
      }
    }
  });

  it('names a source for every route and colour', () => {
    const used = [
      ...config.runs.flatMap(({ source, endSource }) => [
        source,
        ...(endSource ? [endSource] : []),
      ]),
      ...Object.values(config.colours).flatMap((list) => list.map(({ source }) => source)),
    ];
    for (const source of used) expect(config.sources).toHaveProperty(source);
    for (const source of Object.keys(config.sources)) expect(used).toContain(source);
    for (const { from, to } of config.runs) if (to) expect(from < to).toBe(true);
  });

  it('gives every feature its own id', () => {
    expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
  });
});

describe('line colours', () => {
  it('fills the whole width, from left to right', () => {
    for (const { sign } of Object.values(config.colours).flat()) {
      const parts = stripes({ sign });
      expect(parts.reduce((sum, { width }) => sum + width, 0)).toBeCloseTo(1);
      expect(parts[0]!.offset - parts[0]!.width / 2).toBeCloseTo(-0.5);
      expect(parts.every(({ color }) => Object.values(TRAM_COLORS).includes(color))).toBe(true);
    }
  });

  it('gives every numbered line a colour once there were line colours', () => {
    const grey = all.flatMap((tram) =>
      tram.kind === 'line' && !tram.closed && !tram.sign && tram.during[0]![0] >= 1903
        ? [tram.line]
        : [],
    );
    // No source gives the colours of line 12 before 1977.
    expect(new Set(grey)).toEqual(new Set(['Horse tram', 'Haarlem', '12']));
  });

  it('is grey without a line colour', () => {
    expect(stripes({})).toEqual([{ color: NO_LINE_COLOR, width: 1, offset: 0 }]);
  });
});
