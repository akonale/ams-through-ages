import { transform, type Vector4 } from './projection';

/** East and north of the origin, and the top, all in metres. */
export interface Bounds {
  west: number;
  south: number;
  east: number;
  north: number;
  top: number;
}

/** Real shapes show once a metre is this many pixels, and leave when it is less than the second. */
export const DETAIL_FROM = 1;
const DETAIL_UNTIL = 0.85;
/** Real shapes load a little before they come into view. 1 is the edge of the screen. */
const LOAD_REACH = 1.4;
/** Squares with real shapes to hold on to, so a look back is instant. */
export const KEEP = 36;

/** Whether some of a box can be on the screen, or `reach` times as far from its middle. */
export function isInView(matrix: ArrayLike<number>, bounds: Bounds, reach = 1): boolean {
  const corners = cornersOf(matrix, bounds);
  // Hidden for sure when all corners are off the same side.
  return !(
    corners.every(([, , , w]) => w <= 0) ||
    corners.every(([x, , , w]) => x < -w * reach) ||
    corners.every(([x, , , w]) => x > w * reach) ||
    corners.every(([, y, , w]) => y < -w * reach) ||
    corners.every(([, y, , w]) => y > w * reach)
  );
}

/** Pixels per metre at the nearest side of a box. `sharpness` is that number times the distance. */
export function closeness(matrix: ArrayLike<number>, bounds: Bounds, sharpness: number): number {
  const nearest = Math.min(...cornersOf(matrix, bounds).map(([, , , w]) => w));
  return nearest <= 0 ? Infinity : sharpness / nearest;
}

function cornersOf(matrix: ArrayLike<number>, bounds: Bounds): Vector4[] {
  const { west, south, east, north, top } = bounds;
  return [west, east].flatMap((x) =>
    [south, north].flatMap((y) => [0, top].map((z) => transform(matrix, x, y, z))),
  );
}

export interface Look {
  /** Draw it at all. */
  visible: boolean;
  /** Draw its real shapes, when they are there. */
  detailed: boolean;
  /** Get its real shapes. The highest number goes first; 0 is not now. */
  urgency: number;
}

/** How one square should look from here. */
export function lookAt(
  matrix: ArrayLike<number>,
  bounds: Bounds,
  sharpness: number,
  wasDetailed: boolean,
): Look {
  if (!isInView(matrix, bounds, LOAD_REACH)) return { visible: false, detailed: wasDetailed, urgency: 0 };
  const visible = isInView(matrix, bounds);
  const close = closeness(matrix, bounds, sharpness);
  const detailed = close >= (wasDetailed ? DETAIL_UNTIL : DETAIL_FROM);
  // What is on the screen goes before what is beside it.
  const urgency = !detailed ? 0 : visible ? 1 + Math.min(close, 1e6) : Math.min(close, 1e6) / 1e6;
  return { visible, detailed, urgency };
}
