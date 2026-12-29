import { describe, expect, it } from 'vitest';
import { Clock } from '../src/time/clock';
import { createPacing } from '../src/time/pacing';
import { riseAmount, riseStart } from '../src/time/rise';

describe('rising', () => {
  it('starts in the construction year, or within two years for round dates', () => {
    for (let i = 0; i < 500; i++) {
      expect(Math.floor(riseStart(`b${i}`, 1893))).toBe(1893);
      for (const year of [1750, 1905]) {
        const start = riseStart(`b${i}`, year);
        expect(start).toBeGreaterThanOrEqual(year);
        expect(start).toBeLessThan(year + 2);
      }
    }
  });

  it('spreads neighbouring ids over the whole range', () => {
    const starts = Array.from({ length: 200 }, (_, i) => riseStart(`036310001216${8000 + i}`, 1750));
    const firstHalf = starts.filter((start) => start < 1751).length;
    expect(firstHalf).toBeGreaterThan(70);
    expect(firstHalf).toBeLessThan(130);
  });

  it('goes from nothing to exactly full height', () => {
    expect(riseAmount(1750, 1749.9, 5)).toBe(0);
    expect(riseAmount(1750, 1752, 5)).toBeGreaterThan(0);
    expect(riseAmount(1750, 1755, 5)).toBe(1);
    expect(riseAmount(1750, 2026, 5)).toBe(1);
  });

  it('appears at once when motion is reduced', () => {
    expect(riseAmount(1750, 1750, 0)).toBe(1);
  });
});

describe('pacing', () => {
  const pacing = createPacing([1750, 1751, 1752, 1753, 1890], 1600, 2033);

  it('covers the whole range and never runs backwards', () => {
    expect(pacing.yearAt(0)).toBe(1600);
    expect(pacing.yearAt(1)).toBe(2033);
    let last = 1600;
    for (let p = 0.01; p <= 1; p += 0.01) {
      expect(pacing.yearAt(p)).toBeGreaterThan(last);
      last = pacing.yearAt(p);
    }
  });

  it('changes speed gradually around a boom', () => {
    const boom = createPacing(new Array<number>(600).fill(1905), 1600, 2033);
    const speeds = Array.from(
      { length: 86 },
      (_, i) => 1 / (boom.progressAt(1605 + i * 5) - boom.progressAt(1600 + i * 5)),
    );
    // Even the emptiest years get a fair part of the minute.
    expect(Math.max(...speeds)).toBeLessThan(300);
    expect(boom.progressAt(1915) - boom.progressAt(1895)).toBeGreaterThan(0.5);
  });

  it('runs evenly when there are no buildings', () => {
    expect(createPacing([], 1600, 2000).yearAt(0.5)).toBeCloseTo(1800, 6);
  });

  it('converts back and forth', () => {
    for (const year of [1600, 1666, 1750, 1755.5, 1999, 2033]) {
      expect(pacing.yearAt(pacing.progressAt(year))).toBeCloseTo(year, 6);
    }
  });

  it('gives a busy decade more time than a quiet one', () => {
    const share = (from: number) => pacing.progressAt(from + 10) - pacing.progressAt(from);
    expect(share(1750)).toBeGreaterThan(share(1650) * 2);
  });
});

describe('clock', () => {
  it('opens in the first year and waits for play', () => {
    const pacing = createPacing([1750, 1890], 1600, 2033);
    const clock = new Clock({ pacing, startYear: 1600, endYear: 2033, playSeconds: 60 });
    expect(clock.current).toEqual({ year: 1600, playing: false });
  });
});
