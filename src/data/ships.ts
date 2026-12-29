export type ShipType =
  | 'threemaster'
  | 'tjalk'
  | 'towbarge'
  | 'barge'
  | 'paddler'
  | 'steamer'
  | 'ferry'
  | 'motorbarge'
  | 'tourboat';

/** One ship that sails up and down a route for a number of years. */
export interface ShipService {
  type: ShipType;
  route: string;
  from: number;
  /** Null: it still sails. */
  until: number | null;
  /** Where on the route it begins, from 0 to 1. */
  start?: number;
}

export interface ShipRoute {
  /** Metres from the route to the nearest bank. */
  room: number;
  path: [number, number][];
}

/** public/data/ships.json, written by pipeline/ships.py. */
export interface Fleet {
  routes: Record<string, ShipRoute>;
  ships: ShipService[];
}

/** The page still works without the ships, so a failure gives null. */
export async function loadShips(url: string): Promise<Fleet | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
    return (await response.json()) as Fleet;
  } catch (error) {
    console.warn('Ships unavailable.', error);
    return null;
  }
}
