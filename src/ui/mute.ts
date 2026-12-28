import type { Sound } from '../sound/sound';

const STORAGE_KEY = 'muted';

/** The choice from the last visit. Storage can be blocked, for example in private windows. */
export function readMuted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function connectMute(sound: Sound): void {
  const button = document.querySelector<HTMLButtonElement>('#mute');
  if (!button) throw new Error('Missing #mute in index.html');

  const show = () => button.setAttribute('aria-pressed', String(sound.muted));
  button.addEventListener('click', () => {
    sound.setMuted(!sound.muted);
    try {
      localStorage.setItem(STORAGE_KEY, String(sound.muted));
    } catch {
      // Muting still works, it is just not remembered.
    }
    show();
  });
  show();
  button.hidden = false;
}
