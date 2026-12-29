import { eraColor } from '../map/eras';
import { svg } from './dom';

const DECADE = 10;
const HEIGHT = 84;
/** The line the houses stand on. Year labels go below it. */
const QUAY = 58;
const TALLEST = 50;
/** Half the width of the slider's thumb in style.css, so both line up exactly. */
const PAD = 12;

export interface Skyline {
  /** Moves the marker and lights up everything before it. */
  show(year: number): void;
}

/** How many buildings each decade has. Anything before the first year joins the first decade. */
export function countByDecade(years: number[], startYear: number, endYear: number): number[] {
  const counts = new Array<number>(Math.floor((endYear - startYear) / DECADE) + 1).fill(0);
  for (const year of years) {
    if (year > endYear) continue;
    counts[Math.max(0, Math.floor((year - startYear) / DECADE))]!++;
  }
  return counts;
}

/**
 * The timeline: a row of little houses, one per decade. The more buildings are
 * left from a decade, the taller its house. The invisible range input on top
 * does the dragging and the keyboard.
 */
export function createSkyline(
  root: SVGSVGElement,
  years: number[],
  startYear: number,
  endYear: number,
): Skyline {
  const counts = countByDecade(years, startYear, endYear);
  const busiest = Math.max(1, ...counts);
  const marker = svg('g', { class: 'marker' });
  marker.append(
    svg('line', { x1: 0, x2: 0, y1: 2, y2: QUAY }),
    svg('circle', { cx: 0, cy: QUAY, r: 9 }),
  );
  const past = svg('rect', { x: 0, y: 0, width: 0, height: HEIGHT });
  let width = 0;
  let current = startYear;

  const x = (year: number) =>
    PAD + ((year - startYear) / (endYear - startYear)) * (width - 2 * PAD);

  function show(year: number): void {
    current = Math.max(startYear, Math.min(endYear, year));
    if (width === 0) return;
    const position = x(current).toFixed(1);
    past.setAttribute('width', position);
    marker.setAttribute('transform', `translate(${position} 0)`);
  }

  function draw(): void {
    const clip = svg('clipPath', { id: 'skyline-past' });
    clip.append(past);
    const ahead = svg('g', { class: 'ahead' });
    const built = svg('g', { 'clip-path': 'url(#skyline-past)' });

    counts.forEach((count, i) => {
      if (count === 0) return;
      const from = startYear + i * DECADE;
      const left = x(from) + 0.5;
      const right = x(Math.min(endYear, from + DECADE)) - 0.5;
      if (right - left < 1) return;
      // The square root keeps quiet decades visible next to a building boom.
      const tall = 8 + (TALLEST - 8) * Math.sqrt(count / busiest);
      const d = house(left, right, QUAY - tall, from);
      ahead.append(svg('path', { d }));
      built.append(svg('path', { d, fill: eraColor(from) }));
    });

    const quay = svg('line', { class: 'quay', x1: x(startYear), x2: x(endYear), y1: QUAY, y2: QUAY });
    const labels = svg('g', { class: 'labels' });
    for (let year = Math.ceil(startYear / 100) * 100; year < endYear - 40; year += 100) {
      labels.append(label(year === startYear ? 0 : x(year), String(year), year === startYear));
    }
    const today = label(width, 'Today', false);
    today.setAttribute('text-anchor', 'end');
    labels.append(today);

    root.setAttribute('viewBox', `0 0 ${width} ${HEIGHT}`);
    root.replaceChildren(clip, ahead, built, quay, labels, marker);
    show(current);
  }

  new ResizeObserver(([entry]) => {
    const next = Math.round(entry!.contentRect.width);
    if (next === width || next === 0) return;
    width = next;
    draw();
  }).observe(root);

  return { show };
}

function label(x: number, text: string, first: boolean): SVGElement {
  const element = svg('text', {
    x,
    y: HEIGHT - 3,
    'text-anchor': first ? 'start' : 'middle',
  });
  element.textContent = text;
  return element;
}

/** A canal house front. Gables go out of fashion, so newer houses have flat roofs. */
function house(left: number, right: number, top: number, year: number): string {
  const w = right - left;
  const shoulder = top + Math.min(w * 0.7, (QUAY - top) * 0.5);
  const start = `M${left} ${QUAY}V`;
  const end = `V${QUAY}Z`;
  if (year >= 1920) return `${start}${top}H${right}${end}`;
  if (year >= 1800) {
    // Cornice: a flat top with slightly cut corners.
    const cut = w * 0.22;
    return `${start}${top + cut}L${left + cut} ${top}H${right - cut}L${right} ${top + cut}${end}`;
  }
  if (year >= 1700) {
    // Bell gable: curves in towards a narrow top.
    const mid = (left + right) / 2;
    return `${start}${shoulder}Q${mid - w * 0.2} ${shoulder} ${mid - w * 0.18} ${top}H${mid + w * 0.18}Q${mid + w * 0.2} ${shoulder} ${right} ${shoulder}${end}`;
  }
  // Step gable.
  const middle = (top + shoulder) / 2;
  const step = w / 5;
  return `${start}${shoulder}h${step}V${middle}h${step}V${top}h${step}V${middle}h${step}V${shoulder}h${step}${end}`;
}
