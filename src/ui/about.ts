import { ERAS, UNKNOWN_COLOR } from '../map/eras';
import { find } from './dom';

/** The panel with the colour key and the credits. */
export function connectAbout(): void {
  const dialog = find<HTMLDialogElement>('about');

  find('eras').append(
    ...[...ERAS, { label: 'Year unknown', color: UNKNOWN_COLOR }].map(({ label, color }) => {
      const item = document.createElement('li');
      item.textContent = label;
      item.style.setProperty('--swatch', color);
      return item;
    }),
  );

  find('about-open').addEventListener('click', () => dialog.showModal());
  find('about-close').addEventListener('click', () => dialog.close());
  // A tap on the dimmed page around the panel lands on the dialog itself.
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside =
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom;
    if (!inside) dialog.close();
  });
}
