import type { Map } from 'maplibre-gl';
import type { Clock } from '../time/clock';
import { find } from './dom';

/** How long after the last touch the title and zoom buttons fade during play. */
const QUIET_MS = 2500;

/** Lets the city fill the screen, with the controls floating over it. */
export function connectImmersion(map: Map, clock: Clock): void {
  makeRoom(map);

  let timer = 0;
  const wake = () => {
    clearTimeout(timer);
    delete document.body.dataset.quiet;
    if (!clock.current.playing) return;
    timer = window.setTimeout(() => {
      document.body.dataset.quiet = '';
    }, QUIET_MS);
  };
  for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown'] as const) {
    document.addEventListener(type, wake, { passive: true });
  }
  clock.subscribe(({ playing }, previous) => {
    if (playing !== previous.playing) wake();
  });
}

/** Keeps the middle of the map above the controls, and the controls above the credits. */
function makeRoom(map: Map): void {
  const controls = find('controls');
  const credits = map.getContainer().querySelector<HTMLElement>('.maplibregl-ctrl-bottom-right');
  const root = document.documentElement.style;

  const measure = () => {
    root.setProperty('--credits', `${credits?.offsetHeight ?? 0}px`);
    const dock = controls.offsetHeight;
    root.setProperty('--dock', `${dock}px`);
    if (map.getPadding().bottom !== dock) map.setPadding({ top: 0, left: 0, right: 0, bottom: dock });
  };
  const observer = new ResizeObserver(measure);
  observer.observe(controls);
  if (credits) observer.observe(credits);
  measure();
}
