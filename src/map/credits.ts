/**
 * The short credit in the corner of the map. 3DBAG asks for this wording with
 * a link to its copyright page: https://docs.3dbag.nl/en/copyright
 * The full credits are in the About panel in index.html.
 */
export function buildingAttribution(sample = false): string {
  if (sample) return '';
  return '<a href="https://docs.3dbag.nl/en/copyright" target="_blank">© 3DBAG by tudelft3d and 3DGI</a> BAG / Kadaster';
}
