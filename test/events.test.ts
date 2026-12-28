import { describe, expect, it } from 'vitest';
import { PLACE } from '../src/config';
import { EVENTS } from '../src/data/events';

describe('events', () => {
  const years = EVENTS.map(({ year }) => year);

  it('are in order, one at a time', () => {
    expect(years).toEqual([...new Set(years)].toSorted((a, b) => a - b));
  });

  it('cover every decade up to the 2020s', () => {
    const decades = new Set(years.map((year) => Math.floor(year / 10) * 10));
    for (let decade = PLACE.startYear; decade <= 2020; decade += 10) {
      expect(decades, `the ${decade}s`).toContain(decade);
    }
  });

  it('are short enough to read while time plays, and name a source', () => {
    for (const { title, detail, source } of EVENTS) {
      expect(title.length, title).toBeLessThanOrEqual(40);
      expect(detail, title).toMatch(/[.”]$/);
      expect(source, title).toMatch(/^https:\/\//);
    }
  });
});
