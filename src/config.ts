import place from '../config/place.json';

export interface PlaceConfig {
  name: string;
  city: string;
  /** CBS "wijk" code. The data pipeline keeps the buildings inside it. */
  neighbourhoodCode: string;
  /** west, south, east, north in longitude/latitude */
  bbox: [number, number, number, number];
  /** The zoom follows from the area: the page opens with all of it in view. */
  camera: { pitch: number; bearing: number };
  /** First year on the slider. */
  startYear: number;
  /** Year its streets and canals were laid out over the fields. */
  laidOut: number;
  /** Year the first tram rails appeared in the city. */
  firstTram: number;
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
/** Every building, without its real shape. */
export const OVERVIEW_URL = `${import.meta.env.BASE_URL}data/overview.bin`;
/** Street address by building id, for the tap card. */
export const ADDRESSES_URL = `${import.meta.env.BASE_URL}data/addresses.json`;
/** Names of today's cafés, churches and so on, by building id. */
export const PLACES_URL = `${import.meta.env.BASE_URL}data/places.json`;
export const CANALS_URL = `${import.meta.env.BASE_URL}data/canals.geojson`;
export const BRIDGES_URL = `${import.meta.env.BASE_URL}data/bridges.json`;
export const WALL_URL = `${import.meta.env.BASE_URL}data/city-wall.geojson`;
export const TRAMS_URL = `${import.meta.env.BASE_URL}data/trams.geojson`;
/** Folder with the real walls and roofs for the map, in squares. */
export const SHAPES_URL = `${import.meta.env.BASE_URL}data/shapes/`;
/** The same for the landmarks alone, for the view from afar. */
export const LANDMARK_SHAPES_URL = `${import.meta.env.BASE_URL}data/landmarks.bin`;
/** Folder with the squares of the street view. */
export const STREET_URL = `${import.meta.env.BASE_URL}data/street/`;
