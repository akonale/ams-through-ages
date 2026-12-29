import type { View } from './scene';
import type { Spot, WalkMap } from './walk-map';

/** What the search needs to know of a building, in local metres. */
export interface Sight {
  /** Corners of its walls on the ground. */
  corners: Spot[];
  middle: Spot;
  /** Where it is highest: the tower of a church. */
  peak: Spot;
  top: number;
  /** How far above the middle of the view its top may be, as an angle. */
  roomAbove: number;
}

export interface Surroundings {
  /** Share of the building that can be seen from a place, from 0 to 1. */
  visible(from: Spot): number;
  /** Trees between a place and the top of the building. */
  treesBetween(from: Spot, to: Spot): number;
}

const NEAREST = 7;
const FURTHEST = 70;
const EYE = 1.7;
/** Looking for a line of sight is slow, so only the most promising places get it. */
const TRIES = 45;
const HIGHEST_PITCH = 0.55;
/** From here on a wider view of a building is no better, as an angle. */
const WIDE_VIEW = 1.8;

/** The place on a public street from which a building fits best in view. */
export function findViewpoint(sight: Sight, walk: WalkMap, around: Surroundings): View | null {
  const { corners, middle, peak, top } = sight;
  const across = Math.max(...corners.map((c) => 2 * distance(c, middle)));
  // Far enough from the walls to see its width, and from the tower to see its top.
  const fromWalls = Math.min(FURTHEST, Math.max(NEAREST, across * 0.45));
  const fromPeak = Math.min(FURTHEST, Math.max(NEAREST, top * 0.95));
  const wanted = Math.max(fromWalls, fromPeak);

  const [west, south, east, north] = corners.reduce(
    ([w, s, e, n], [x, y]) => [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
  const reach = wanted * 1.5;
  const step = Math.max(2, wanted / 8);
  const places: { spot: Spot; off: number }[] = [];
  for (let x = west - reach; x <= east + reach; x += step) {
    for (let y = south - reach; y <= north + reach; y += step) {
      const spot: Spot = [x, y];
      if (!walk.canStand(spot)) continue;
      const away = Math.min(...corners.map((corner) => distance(corner, spot)));
      const toPeak = distance(peak, spot);
      const short = Math.max(0, 1 - away / fromWalls, 1 - toPeak / fromPeak);
      const far = Math.max(0, Math.min(away - fromWalls, toPeak - fromPeak)) / wanted;
      // Too close cuts the building off, too far only makes it small.
      const off = short * 1.6 + far;
      if (off < 1.4) places.push({ spot, off });
    }
  }
  // The best few, but not all in one corner of the square.
  places.sort((a, b) => a.off - b.off);
  const tries: typeof places = [];
  for (const gap of [step * 2.5, 0]) {
    for (const place of places) {
      if (tries.length >= TRIES) break;
      if (!tries.includes(place) && tries.every(({ spot }) => distance(spot, place.spot) >= gap)) {
        tries.push(place);
      }
    }
  }

  // That matters less for a tower.
  const breadth = (1.2 * across) / (across + top);
  let best: { spot: Spot; score: number } | null = null;
  for (const { spot, off } of tries) {
    const seen = around.visible(spot);
    if (seen === 0) continue;
    const trees = Math.min(3, around.treesBetween(spot, peak));
    // The broad side fills the view, the narrow end of a long building does not.
    const filled = Math.min(1, widthInView(spot, sight) / WIDE_VIEW);
    const score = seen + filled * breadth - off * 1.2 - trees * 0.2;
    if (!best || score > best.score) best = { spot, score };
  }
  return best && lookAt(best.spot, sight);
}

/** How wide the building looks from a place, as an angle. */
function widthInView(spot: Spot, { corners, middle }: Sight): number {
  const ahead = Math.atan2(middle[0] - spot[0], middle[1] - spot[1]);
  const angles = corners.map(([x, y]) => {
    const angle = Math.atan2(x - spot[0], y - spot[1]) - ahead;
    return Math.atan2(Math.sin(angle), Math.cos(angle));
  });
  return Math.max(...angles) - Math.min(...angles);
}

/** Looks at a building with its top in view. */
export function lookAt(spot: Spot, { corners, middle, peak, top, roomAbove }: Sight): View {
  // A tower draws the eye, a wide front is best seen from its middle.
  const wide = Math.max(...corners.map((corner) => distance(corner, middle)));
  const towards = Math.min(1, top / wide / 3);
  const aim = [0, 1].map((axis) => middle[axis]! + (peak[axis]! - middle[axis]!) * towards) as Spot;
  const steepest = Math.atan2(top - EYE, Math.max(3, distance(peak, spot)));
  return {
    spot,
    heading: Math.atan2(aim[0] - spot[0], aim[1] - spot[1]),
    pitch: Math.min(HIGHEST_PITCH, Math.max(0.08, steepest - roomAbove)),
  };
}

export function distance([ax, ay]: Spot, [bx, by]: Spot): number {
  return Math.hypot(ax - bx, ay - by);
}
