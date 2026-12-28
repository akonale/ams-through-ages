import { trianglesOf, type Shapes } from '../map/shapes';
import { svg } from './dom';

/** The room in the card's drawing, next to a person. */
const LEFT = 16;
const WIDTH = 70;
const GROUND = 108;
const TALL = 104;
const PERSON = 1.75;

/** The outline of the real building from its widest side, next to a person to the same scale. */
export function drawSilhouette(shapes: Shapes, id: string, color: string): SVGElement[] | null {
  const triangles = trianglesOf(shapes, id);
  if (triangles.length === 0) return null;

  // Try every direction to look from, 10 degrees apart.
  let best = { angle: 0, from: 0, wide: 0 };
  for (let degrees = 0; degrees < 180; degrees += 10) {
    const angle = (degrees * Math.PI) / 180;
    let from = Infinity;
    let to = -Infinity;
    for (const [east, north] of triangles.flat()) {
      const along = east * Math.cos(angle) + north * Math.sin(angle);
      from = Math.min(from, along);
      to = Math.max(to, along);
    }
    if (to - from > best.wide) best = { angle, from, wide: to - from };
  }

  const height = triangles.flat().reduce((top, [, , up]) => Math.max(top, up), 0);
  const scale = Math.min(WIDTH / best.wide, TALL / height);
  const left = LEFT + (WIDTH - best.wide * scale) / 2;
  const d = triangles
    .map((corners) => {
      const flat = corners.map(([east, north, up]) => {
        const along = east * Math.cos(best.angle) + north * Math.sin(best.angle);
        return [left + (along - best.from) * scale, GROUND - up * scale] as const;
      });
      const [a, b, c] = flat as [(typeof flat)[0], (typeof flat)[0], (typeof flat)[0]];
      // All the same way round, so overlapping parts do not cancel out.
      const turn = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const ordered = turn < 0 ? [a, c, b] : [a, b, c];
      return `M${ordered.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
    })
    .join('');

  const person = PERSON * scale;
  return [
    // The thin line closes hairline gaps between the triangles.
    svg('path', { d, fill: color, stroke: color, 'stroke-width': 0.4 }),
    svg('line', { class: 'ground', x1: 2, x2: 87, y1: GROUND, y2: GROUND }),
    svg('rect', {
      class: 'person',
      x: 8 - person * 0.17,
      y: GROUND - person,
      width: person * 0.34,
      height: person,
      rx: person * 0.17,
    }),
  ];
}
