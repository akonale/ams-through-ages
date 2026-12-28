import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { TramCollection } from '../src/data/trams';
import { NO_LINE_COLOR, stripes, TRAM_COLORS } from '../src/map/tram-colors';

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as unknown;
const all = (read('public/data/trams.geojson') as TramCollection).features.map(
  ({ properties }) => properties,
);
const config = read('config/trams.json') as {
  sources: Record<string, unknown>;
  colours: Record<string, { source: string; sign: string }[]>;
  runs: { line: string; from: string; to: string | null; source: string; endSource?: string }[];
};

function linesIn(year: number): string[] {
  const running = all.flatMap((tram) =>
    tram.kind === 'line' && !tram.closed && tram.from <= year && (tram.to === null || tram.to > year)
      ? [tram.line]
      : [],
  );
  return [...new Set(running)].sort((a, b) => Number(a) - Number(b));
}

describe('tram data', () => {
  it('shows the lines of each time', () => {
    expect(linesIn(1880)).toEqual([]);
    expect(linesIn(1890)).toEqual(['Horse tram']);
    expect(linesIn(1945.2)).toEqual(['Haarlem']);
    expect(linesIn(2010)).toEqual(['3', '7', '10', '13', '14', '17']);
    expect(linesIn(2026.95)).toEqual(['5', '7', '12', '13', '19']);
  });

  it('has no trams on the Rozengracht during the works', () => {
    const signs = all.flatMap((tram) => (tram.kind === 'sign' && tram.to === null ? [tram] : []));
    expect(signs.some(({ lines }) => lines.some(({ line }) => line === '17'))).toBe(false);
  });

  it('names a source for every route and colour', () => {
    const used = [
      ...config.runs.flatMap(({ source, endSource }) => [source, ...(endSource ? [endSource] : [])]),
      ...Object.values(config.colours).flatMap((list) => list.map(({ source }) => source)),
    ];
    for (const source of used) expect(config.sources).toHaveProperty(source);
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
      tram.kind === 'line' && !tram.closed && !tram.sign && tram.from >= 1903 ? [tram.line] : [],
    );
    expect(new Set(grey)).toEqual(new Set(['Haarlem']));
  });

  it('is grey without a line colour', () => {
    expect(stripes({})).toEqual([{ color: NO_LINE_COLOR, width: 1, offset: 0 }]);
  });
});
