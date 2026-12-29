import type { View } from './scene';
import type { Spot, WalkMap } from './walk-map';

/** What the search needs to know of a building, in local metres. */
export interface Sight {
  /** Corners of its walls on the ground. */
  corners: Spot[];
  middle: Spot;
  top: number;
}

export interface Surroundings {
  /** Share of the building that can be seen from a place, from 0 to 1. */
  visible(from: Spot): number;
  /** Trees between a place and the middle of the building. */
  treesBetween(from: Spot, to: Spot): number;
}

const NEAREST = 7;
const FURTHEST = 70;
const EYE = 1.7;
/** Looking for a line of sight is slow, so only the most promising places get it. */
const TRIES = 45;
const HIGHEST_PITCH = 0.55;

/** The place on a public street from which a building fits best in view. */
export function findViewpoint(sight: Sight, walk: WalkMap, around: Surroundings): View | null {
  const { corners, middle, top } = sight;
  const across = Math.max(...corners.map((c) => 2 * distance(c, middle)));
  const wanted = Math.min(FURTHEST, Math.max(NEAREST, top * 0.9, across * 0.45));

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
      const off = Math.abs(away - wanted) / wanted;
      if (off < 0.9) places.push({ spot, off });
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

  let best: { spot: Spot; score: number } | null = null;
  for (const { spot, off } of tries) {
    const seen = around.visible(spot);
    if (seen === 0) continue;
    const trees = Math.min(3, around.treesBetween(spot, middle));
    const score = seen - off * 0.4 - trees * 0.12;
    if (!best || score > best.score) best = { spot, score };
  }
  return best && lookAt(best.spot, sight);
}

function lookAt(spot: Spot, { corners, middle, top }: Sight): View {
  const away = Math.min(...corners.map((corner) => distance(corner, spot)));
  return {
    spot,
    heading: Math.atan2(middle[0] - spot[0], middle[1] - spot[1]),
    pitch: Math.min(HIGHEST_PITCH, Math.max(0.08, Math.atan2(top * 0.5 - EYE, away + 2))),
  };
}

function distance([ax, ay]: Spot, [bx, by]: Spot): number {
  return Math.hypot(ax - bx, ay - by);
}
