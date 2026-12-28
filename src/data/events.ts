import events from '../../config/events.json';

/** A moment in the history of the city, with the page that confirms it. */
export interface CityEvent {
  year: number;
  /** Short enough to read at a glance while time plays. */
  title: string;
  /** One sentence, shown when time stands still. */
  detail: string;
  source: string;
}

/** Oldest first. They belong to the place in config/place.json. */
export const EVENTS: CityEvent[] = events;
