import { Map, NavigationControl, setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { PlaceConfig } from '../config';

setWorkerUrl(workerUrl);

export async function createMap(
  container: HTMLElement,
  style: StyleSpecification,
  place: PlaceConfig,
): Promise<Map> {
  const map = new Map({
    container,
    style,
    ...place.camera,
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
