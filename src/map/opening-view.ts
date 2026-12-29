import type { Map } from 'maplibre-gl';
import type { Area } from './area';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface View {
  center: [number, number];
  zoom: number;
  bearing: number;
}

/** Pixels to keep free: at the top for the title and the mist, at the sides for the names. */
const TOP = 120;
const SIDE = 36;
const BOTTOM = 16;
/** A strip lower than this is too small for a map, so the map goes on behind the panel. */
const ENOUGH = 160;
/** Each step lands closer to the perfect fit. After this many the rest is invisible. */
const STEPS = 10;
/** Degrees the map may turn from its usual direction, so a long area fits a tall screen. */
const TURNS = [0, -15, 15, -30, 30, -45, 45, -60, 60];
/** A turn has to make the map this much larger, in zoom levels, to be worth it. */
const WORTH_TURNING = 0.05;

/** How to move and zoom so that `shape` fills `frame`, both in pixels. */
export function fit(shape: Box, frame: Box): { right: number; down: number; zoom: number } {
  const scale = Math.min(
    (frame.right - frame.left) / (shape.right - shape.left),
    (frame.bottom - frame.top) / (shape.bottom - shape.top),
  );
  return {
    right: (shape.left + shape.right - frame.left - frame.right) / 2,
    down: (shape.top + shape.bottom - frame.top - frame.bottom) / 2,
    zoom: Math.log2(scale),
  };
}

/** The part of the screen that nothing covers. `panel` is an element that lies over the map. */
export function freeFrame(width: number, height: number, dock: number, panel: Box | null): Box {
  const frame = { left: SIDE, top: TOP, right: width - SIDE, bottom: height - dock - BOTTOM };
  if (!panel) return frame;
  // Next to a narrow panel, above a wide one.
  if (panel.right < width / 2) return { ...frame, left: panel.right + SIDE };
  const bottom = panel.top - BOTTOM;
  return bottom - TOP < ENOUGH ? frame : { ...frame, bottom };
}

/**
 * Finds the view that shows every building as large as possible inside a frame,
 * whatever the size of the area. The map is tilted, so the fit is found in
 * steps: look where the outline lands on the screen, correct, and look again.
 * Leaves the map as it was. Returns null when the frame has no room.
 */
export function wholeArea(map: Map, area: Area, bearing: number, frame: Box): View | null {
  if (frame.right <= frame.left || frame.bottom <= frame.top) return null;
  const outline = area.outline(0);
  const before = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing() };

  let best: View | null = null;
  for (const turn of TURNS) {
    map.jumpTo({ center: outline[0]!, zoom: map.getMinZoom(), bearing: bearing + turn });
    for (let step = 0; step < STEPS; step++) {
      const points = outline.map((corner) => map.project(corner));
      const xs = points.map(({ x }) => x);
      const ys = points.map(({ y }) => y);
      const { right, down, zoom } = fit(
        { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) },
        frame,
      );
      map.panBy([right, down], { animate: false });
      map.jumpTo({ zoom: map.getZoom() + zoom });
    }
    if (best && map.getZoom() < best.zoom + WORTH_TURNING) continue;
    const { lng, lat } = map.getCenter();
    best = { center: [lng, lat], zoom: map.getZoom(), bearing: map.getBearing() };
  }
  map.jumpTo(before);
  return best;
}
