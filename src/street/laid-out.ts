import type { FieldCollection } from '../data/canals';
import { ringContains, type Ring } from './old-canals';
import type { Spot } from './walk-map';

/** How many years it takes until fields have made way for streets. */
const LAYING_OUT = 6;

/** The year in which streets came to a place, or 0 for the town that stood there all along. */
export function createLaidOut(
  fields: FieldCollection | null,
  toLocal: (lngLat: Spot) => Spot,
): (spot: Spot) => number {
  const areas = (fields?.features ?? []).flatMap(({ properties, geometry }) => {
    const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    return parts.map(([outline, ...holes]) => {
      const local = (ring: typeof outline): Ring => ring!.map((corner) => toLocal(corner as Spot));
      return { year: properties.laidOut, outline: local(outline), holes: holes.map(local) };
    });
  });
  return (spot) =>
    areas.find(
      ({ outline, holes }) =>
        ringContains(outline, spot) && !holes.some((hole) => ringContains(hole, spot)),
    )?.year ?? 0;
}

/** 0 is meadow, 1 is a paved street. The shaders do the same, see PAVED in materials.ts. */
export function pavedAt(year: number, laidOut: number): number {
  return laidOut === 0 ? 1 : Math.min(1, Math.max(0, (year - laidOut) / LAYING_OUT));
}
