import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import canals from '../config/canals.json';
import events from '../config/events.json';
import districts from '../config/districts.json';
import landmarks from '../config/landmarks.json';
import monuments from '../config/monuments.json';
import trams from '../config/trams.json';
import { fillMadePage } from '../made/fill';

const page = fillMadePage(readFileSync('how-it-was-made.html', 'utf8'));

describe('page about how it was made', () => {
  it('links every source of the canals, trams, landmarks and events', () => {
    const urls = [
      ...Object.values(canals.sources).map(({ url }) => url),
      ...Object.values(trams.sources).map(({ url }) => url),
      ...[...landmarks, ...monuments, ...districts].map(({ source }) => source),
      ...events.map(({ source }) => source),
    ];
    const missing = urls.filter((url) => !page.includes(`href="${url.replace(/&/g, '&amp;')}"`));
    expect(missing).toEqual([]);
  });

  it('says it was made with Claude and carries the credits the licences ask for', () => {
    for (const text of [
      'made with Claude',
      '© 3DBAG by tudelft3d and 3DGI',
      '© OpenStreetMap contributors',
      '© OpenMapTiles',
      'CC BY 4.0',
    ]) {
      expect(page).toContain(text);
    }
  });

  it('tells visitors that visits are counted, on both pages', () => {
    const counter = 'data-goatcounter="https://ams-through-ages.goatcounter.com/count"';
    expect(readFileSync('index.html', 'utf8')).toContain(counter);
    expect(page).toContain(counter);
    expect(page).toContain('Counting visits');
  });

  it('refuses a number it does not know', () => {
    expect(page).not.toContain('{{');
    expect(() => fillMadePage('{{towers}}')).toThrow('towers');
  });
});
