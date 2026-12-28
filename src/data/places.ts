/** A name on the door today, and what it is, such as ["Café 't Mannetje", "pub"]. */
export type Place = [name: string, kind: string];

/** Building id to what is in it today, the most telling first. */
export type Places = Record<string, Place[]>;

/** The page works without names, so a failed download gives an empty list. */
export async function loadPlaces(url: string): Promise<Places> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load places (${response.status})`);
    return ((await response.json()) as { places: Places }).places;
  } catch (error) {
    console.warn('Showing no names of cafés and churches:', error);
    return {};
  }
}
