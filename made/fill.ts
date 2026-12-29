import { readFileSync } from 'node:fs';
import type { BuildingCollection } from '../src/data/buildings';

/**
 * Fills in how-it-was-made.html at build time: numbers as {{name}}, and lists as
 * <!-- list:name -->. They come from the same files as the map, so the page
 * cannot fall behind them.
 */
export function fillMadePage(html: string): string {
  const parts = { ...numbers(), ...lists() };
  return html.replace(/\{\{([\w-]+)\}\}|<!-- list:([\w-]+) -->/g, (_, number, list) => {
    const value = parts[(number ?? list) as string];
    if (value === undefined) throw new Error(`how-it-was-made.html asks for "${number ?? list}"`);
    return value;
  });
}

const read = <T>(path: string): T =>
  JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')) as T;
const count = (value: number) => value.toLocaleString('en-GB');
const safe = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

interface Titled {
  sources: Record<string, { title: string; url: string }>;
}
interface Canals extends Titled {
  today: { dugEstimated: boolean }[];
  filled: unknown[];
  bent: unknown[];
}
interface Landmark {
  name: string;
  source: string;
  year?: number;
}

function numbers(): Record<string, string> {
  const buildings = read<BuildingCollection>('public/data/buildings.geojson').features.map(
    ({ properties }) => properties,
  );
  const canals = read<Canals>('config/canals.json');
  const perYear = new Map<number, number>();
  for (const { year } of buildings) if (year !== null) perYear.set(year, (perYear.get(year) ?? 0) + 1);

  return {
    buildings: count(buildings.length),
    'year-unknown': count(buildings.filter(({ year }) => year === null).length),
    'height-unknown': count(buildings.filter(({ heightEstimated }) => heightEstimated).length),
    'in-1905': count(perYear.get(1905) ?? 0),
    bridges: count(read<unknown[]>('public/data/bridges.json').length),
    'lost-canals': count(canals.filled.length + canals.bent.length),
    'corrected-years': count(read<Landmark[]>('config/landmarks.json').filter(({ year }) => year).length),
    'chart-1905': chart(perYear, 1895, 1915),
  };
}

function lists(): Record<string, string> {
  const titled = (path: string) =>
    links(Object.values(read<Titled>(path).sources).map(({ title, url }) => [title, url]));
  const landmarks = read<Landmark[]>('config/landmarks.json');
  const districts = read<Landmark[]>('config/districts.json');
  const monuments = read<Landmark[]>('config/monuments.json');
  const events = read<{ year: number; title: string; source: string }[]>('config/events.json');
  return {
    canals: titled('config/canals.json'),
    trams: titled('config/trams.json'),
    landmarks: links([...landmarks, ...monuments, ...districts].map(({ name, source }) => [name, source])),
    events: links(events.map(({ year, title, source }) => [`${year}: ${title}`, source])),
  };
}

/** Each with the site it leads to, so readers see what kind of source it is. */
function links(items: [string, string][]): string {
  return items
    .map(([title, url]) => {
      const site = new URL(url).hostname.replace(/^www\./, '');
      return `<li><a href="${safe(url)}">${safe(title)}</a> <span>${site}</span></li>`;
    })
    .join('\n');
}

/** Buildings per registered year, as bars. */
function chart(perYear: Map<number, number>, from: number, to: number): string {
  const [step, bar, top, ground] = [28, 20, 36, 210];
  const years = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const most = Math.max(...years.map((year) => perYear.get(year) ?? 0));
  const width = years.length * step;
  const bars = years.map((year, i) => {
    const amount = perYear.get(year) ?? 0;
    const height = (amount / most) * (ground - top);
    const [x, y, round] = [i * step + (step - bar) / 2, ground - height, Math.min(4, height)];
    const middle = i * step + step / 2;
    const peak = amount === most;
    return [
      `<g${peak ? ' class="peak"' : ''}><title>${year}: ${count(amount)} buildings</title>`,
      // Easier to point at than the bar itself.
      `<rect class="target" x="${i * step}" y="0" width="${step}" height="${ground}" />`,
      `<path d="M${x} ${ground}V${(y + round).toFixed(1)}q0-${round} ${round}-${round}h${bar - 2 * round}q${round} 0 ${round} ${round}V${ground}z" />`,
      peak ? `<text x="${middle}" y="${top - 10}">${count(amount)}</text>` : '',
      year % 5 === 0 ? `<text x="${middle}" y="${ground + 26}">${year}</text>` : '',
      '</g>',
    ].join('');
  });
  const label = `Buildings by registered year, ${from} to ${to}. ${years
    .map((year) => `${year}: ${perYear.get(year) ?? 0}`)
    .join(', ')}.`;
  return `<svg viewBox="0 0 ${width} ${ground + 36}" role="img" aria-label="${label}">${bars.join('')}<path class="ground" d="M0 ${ground}H${width}" /></svg>`;
}
