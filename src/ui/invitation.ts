import type { Map } from 'maplibre-gl';
import type { Clock } from '../time/clock';
import { find } from './dom';

const STORAGE_KEY = 'invited';

/** Storage can be blocked, for example in private windows. Then the invitation comes back. */
function wasInvited(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * Tells a first-time visitor that the map can be played with, and how. It steps
 * aside for good as soon as they do. The About panel can bring it back.
 * Returns the part of the screen it covers, or null when it stays away.
 */
export function connectInvitation(
  map: Map,
  clock: Clock,
  /** Called when the visitor is ready but has not touched the map yet. */
  onStart: () => void,
): DOMRect | null {
  const invitation = find('invitation');

  const close = () => {
    if (invitation.hidden) return;
    if (invitation.contains(document.activeElement)) map.getCanvas().focus({ preventScroll: true });
    invitation.hidden = true;
    try {
      localStorage.setItem(STORAGE_KEY, 'true');
    } catch {
      // It still closes, it is just not remembered.
    }
  };

  // Brought back from the About panel, it leaves the visitor's own view alone.
  let opening = true;
  find('invitation-close').addEventListener('click', () => {
    close();
    if (opening) onStart();
    opening = false;
  });
  find('street-open').addEventListener('click', close);
  for (const type of ['pointerdown', 'wheel'] as const) {
    map.getContainer().addEventListener(type, close, { passive: true });
  }
  document.addEventListener('keydown', ({ key }) => {
    if (key === 'Escape' && !document.querySelector('dialog[open]')) close();
  });
  // Moving the map with the arrow keys.
  map.on('movestart', ({ originalEvent }) => originalEvent && close());
  // Pressing play or moving the timeline.
  clock.subscribe((state, previous) => state !== previous && close());

  find('about-tips').addEventListener('click', () => {
    find<HTMLDialogElement>('about').close();
    // A tapped building has the same place on the screen.
    if (!find('card').hidden) find('card-close').click();
    invitation.hidden = false;
    opening = false;
    find('invitation-close').focus({ preventScroll: true });
  });

  if (wasInvited()) return null;
  invitation.hidden = false;
  return invitation.getBoundingClientRect();
}
