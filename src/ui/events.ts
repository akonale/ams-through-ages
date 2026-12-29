import type { CityEvent } from '../data/events';
import type { Clock } from '../time/clock';
import { countUpTo } from './controls';
import { find } from './dom';

/**
 * How many events stay in view. Quiet decades pass in under a second, so each
 * event stays readable while the next ones arrive.
 */
const VISIBLE = 3;

/**
 * Shows what happened in the city as the years pass. While time plays, the
 * latest headlines move up in a short list. When it stands still, the latest
 * one opens with a sentence and its source, until the visitor closes it.
 */
export function connectEvents(clock: Clock, events: CityEvent[], clockEnd: number): void {
  const section = find('events');
  const list = find('events-list');
  const detail = find('event-detail');
  const text = find('event-text');
  const source = find<HTMLAnchorElement>('event-source');
  const years = events.map(({ year }) => year);
  let shown = 0;
  /** The visitor closed the open event. It returns with the next one, or on play. */
  let dismissed = false;

  function show(count: number): void {
    // Moving on by one event keeps the others, so they can glide up.
    if (count === shown + 1) {
      list.append(createItem(events[count - 1]!));
      while (list.children.length > VISIBLE) list.firstElementChild!.remove();
    } else {
      list.replaceChildren(...events.slice(Math.max(0, count - VISIBLE), count).map(createItem));
    }
    shown = count;

    const latest = events[count - 1];
    if (!latest) return;
    text.textContent = latest.detail;
    source.href = latest.source;
    source.setAttribute('aria-label', `Source for “${latest.title}”`);
  }

  clock.subscribe(({ year, playing }) => {
    const count = countUpTo(years, year);
    if (playing || count !== shown) dismissed = false;
    if (count !== shown) show(count);
    // At the end the finished city has the screen to itself.
    section.hidden = count === 0 || year >= clockEnd || dismissed;
    detail.hidden = playing;
  });
  list.addEventListener('click', () => clock.pause());
  find('event-close').addEventListener('click', () => {
    dismissed = true;
    section.hidden = true;
    find('play').focus({ preventScroll: true });
  });
}

function createItem({ year, title }: CityEvent): HTMLLIElement {
  const item = document.createElement('li');
  const when = document.createElement('b');
  when.textContent = String(year);
  item.append(when, ` ${title}`);
  return item;
}
