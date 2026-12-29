import { MercatorCoordinate } from 'maplibre-gl';
import { EARTH_CIRCUMFERENCE } from './shapes';

export type Vector4 = [number, number, number, number];

/** Pixels per metre in the middle of the map. */
export function pixelsPerMetre(zoom: number, latitude: number): number {
  return (512 * 2 ** zoom) / (EARTH_CIRCUMFERENCE * Math.cos((latitude * Math.PI) / 180));
}

/** From metres east, north and up of the origin to the screen. */
export function toScreen(main: ArrayLike<number>, origin: [number, number]): Float32Array {
  const { x, y } = MercatorCoordinate.fromLngLat(origin);
  const metre = 1 / (EARTH_CIRCUMFERENCE * Math.cos((origin[1] * Math.PI) / 180));
  const result = new Float32Array(16);
  // In double precision until here: the origin is far too precise for the graphics chip.
  for (let row = 0; row < 4; row++) {
    result[row] = main[row]! * metre;
    result[4 + row] = -main[4 + row]! * metre;
    result[8 + row] = main[8 + row]! * metre;
    result[12 + row] = main[row]! * x + main[4 + row]! * y + main[12 + row]!;
  }
  return result;
}

/** A point through a matrix. */
export function transform(m: ArrayLike<number>, x: number, y: number, z: number): Vector4 {
  return [0, 1, 2, 3].map(
    (row) => m[row]! * x + m[4 + row]! * y + m[8 + row]! * z + m[12 + row]!,
  ) as Vector4;
}
