import type { Clock } from '../time/clock';

export interface ControlsOptions {
  startYear: number;
  endYear: number;
  /** Where the clock stops, slightly after `endYear`. */
  clockEnd: number;
}

function find<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id} in index.html`);
  return element as T;
}

export function connectControls(clock: Clock, options: ControlsOptions): void {
  const { startYear, endYear, clockEnd } = options;
  const button = find<HTMLButtonElement>('play');
  const slider = find<HTMLInputElement>('year');
  const label = find<HTMLOutputElement>('year-label');

  slider.min = String(startYear);
  slider.max = String(endYear);
  slider.disabled = false;
  button.disabled = false;

  button.addEventListener('click', () => {
    if (clock.current.playing) clock.pause();
    else clock.play();
  });

  slider.addEventListener('input', () => {
    const year = Number(slider.value);
    // The far right means "today, with everything finished".
    clock.seek(year >= endYear ? clockEnd : year);
  });

  clock.subscribe(({ year, playing }) => {
    const shown = String(Math.min(endYear, Math.floor(year)));
    if (label.textContent !== shown) {
      label.textContent = shown;
      slider.value = shown;
      slider.setAttribute('aria-valuetext', `Year ${shown}`);
    }
    const action = playing ? 'Pause' : 'Play';
    if (button.dataset.action !== action) {
      button.dataset.action = action;
      button.setAttribute('aria-label', action);
    }
  });
}

export function showNotice(text: string): void {
  const item = document.createElement('li');
  item.textContent = text;
  find('notices').append(item);
}
