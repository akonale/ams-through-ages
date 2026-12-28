import {
  LngLat,
  Map,
  NavigationControl,
  setWorkerUrl,
  type StyleSpecification,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { PlaceConfig } from '../config';
import type { Area } from './area';

setWorkerUrl(workerUrl);

/** Sharper than this costs a phone a lot of drawing and is hard to see. */
const MAX_PIXEL_RATIO = 2;
/** Far enough out to see the whole neighbourhood with room around it, also on a phone. */
const MIN_ZOOM = 13.5;
const MAX_ZOOM = 20;

export async function createMap(
  container: HTMLElement,
  style: StyleSpecification,
  place: PlaceConfig,
  area: Area,
): Promise<Map> {
  const map = new Map({
    container,
    style,
    ...place.camera,
    // The middle of the screen stays among the buildings. The usual 'maxBounds'
    // is a north-up box, and a diagonal neighbourhood leaves its corners empty.
    transformConstrain: (center, zoom) => ({
      center: LngLat.convert(area.nearest([center.lng, center.lat])),
      zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)),
    }),
    // Smooth roof edges on ordinary screens. Sharp screens do not need the extra work.
    canvasContextAttributes: { antialias: devicePixelRatio < 2 },
    pixelRatio: Math.min(devicePixelRatio, MAX_PIXEL_RATIO),
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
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
