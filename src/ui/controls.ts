import type { Clock } from '../time/clock';
import { find } from './dom';
import { createSkyline } from './skyline';

export interface ControlsOptions {
  startYear: number;
  endYear: number;
  /** Where the clock stops, slightly after `endYear`. */
  clockEnd: number;
  /** Known construction years, for the timeline. */
  years: number[];
  /** The moment each of those buildings appears, for the running count. */
  starts: number[];
}

export function connectControls(clock: Clock, options: ControlsOptions): void {
  const { startYear, endYear, clockEnd, years } = options;
  const button = find<HTMLButtonElement>('play');
  const slider = find<HTMLInputElement>('year');
  const label = find('year-label');
  const count = find('count');
  const skyline = createSkyline(find<SVGSVGElement>('skyline'), years, startYear, endYear);
  const starts = options.starts.toSorted((a, b) => a - b);

  slider.min = String(startYear);
  slider.max = String(endYear);
  slider.disabled = false;
  button.disabled = false;

  const toggle = () => {
    if (clock.current.playing) clock.pause();
    else clock.play();
  };
  button.addEventListener('click', toggle);

  // Space plays and pauses from anywhere, except where it already presses something.
  document.addEventListener('keydown', (event) => {
    if (event.key !== ' ' || event.repeat) return;
    if ((event.target as Element).closest('button, a, dialog')) return;
    event.preventDefault();
    toggle();
  });

  slider.addEventListener('input', () => {
    const year = Number(slider.value);
    // The far right means "today, with everything finished".
    clock.seek(year >= endYear ? clockEnd : year);
  });

  let shownCount = -1;
  clock.subscribe(({ year, playing }) => {
    skyline.show(year);

    const shown = String(Math.min(endYear, Math.floor(year)));
    if (label.textContent !== shown) {
      label.textContent = shown;
      slider.value = shown;
      slider.setAttribute('aria-valuetext', `Year ${shown}`);
    }

    const standing = countUpTo(starts, year);
    if (standing !== shownCount) {
      shownCount = standing;
      count.textContent = `${standing.toLocaleString('en')} ${standing === 1 ? 'building' : 'buildings'}`;
    }

    const action = playing ? 'Pause' : 'Play';
    if (button.dataset.action !== action) {
      button.dataset.action = action;
      button.setAttribute('aria-label', action);
    }
    if (playing) button.dataset.used = '';
  });
}

/** How many values in a sorted list are at or below `limit`. */
export function countUpTo(sorted: number[], limit: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle]! <= limit) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function showNotice(text: string): void {
  const item = document.createElement('li');
  item.textContent = text;
  find('notices').append(item);
}
