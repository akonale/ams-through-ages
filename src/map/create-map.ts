import {
  LngLat,
  LngLatBounds,
  Map,
  NavigationControl,
  setWorkerUrl,
  type StyleSpecification,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { PlaceConfig } from '../config';

setWorkerUrl(workerUrl);

/** Sharper than this costs a phone a lot of drawing and is hard to see. */
const MAX_PIXEL_RATIO = 2;
/** How far the map can move outside the neighbourhood, in metres. */
const MARGIN = 600;

export async function createMap(
  container: HTMLElement,
  style: StyleSpecification,
  place: PlaceConfig,
): Promise<Map> {
  const map = new Map({
    container,
    style,
    ...place.camera,
    maxBounds: boundsAround(place.bbox),
    pixelRatio: Math.min(devicePixelRatio, MAX_PIXEL_RATIO),
    minZoom: 14,
    maxPitch: 70,
    // The credits must stay readable, so they start open.
    attributionControl: { compact: false },
  });
  map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
  map.on('error', (event) => console.warn('Map:', event.error));
  // 'style.load' does not wait for ground tiles, so a slow tile server
  // cannot hold back the buildings.
  await map.once('style.load');
  return map;
}

/** Keeps people near the buildings, because the map is empty beyond them. */
function boundsAround([west, south, east, north]: PlaceConfig['bbox']): LngLatBounds {
  return LngLatBounds.fromLngLat(new LngLat(west, south), MARGIN).extend(
    LngLatBounds.fromLngLat(new LngLat(east, north), MARGIN),
  );
}
