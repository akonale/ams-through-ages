import place from '../config/place.json';

type LngLat = [number, number];

export interface PlaceConfig {
  name: string;
  city: string;
  /** CBS "wijk" code. The data pipeline keeps the buildings inside it. */
  neighbourhoodCode: string;
  /** west, south, east, north in longitude/latitude */
  bbox: [number, number, number, number];
  camera: { center: LngLat; zoom: number; pitch: number; bearing: number };
  /** First year on the slider. */
  startYear: number;
  /** Year its streets and canals were laid out over the fields. */
  laidOut: number;
}

/** The one place to change when switching neighbourhood: config/place.json. */
export const PLACE = place as PlaceConfig;

export const END_YEAR = new Date().getFullYear();
export const PLAY_SECONDS = 60;
/** How long a building takes to reach full height during playback. */
export const RISE_SECONDS = 1.5;
/** The clock runs a little past today, so the newest buildings can finish rising. */
export const CLOCK_END = END_YEAR + 7;

export const GROUND_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
export const BUILDINGS_URL = `${import.meta.env.BASE_URL}data/buildings.geojson`;
export const CANALS_URL = `${import.meta.env.BASE_URL}data/canals.geojson`;
export const WALL_URL = `${import.meta.env.BASE_URL}data/city-wall.geojson`;
