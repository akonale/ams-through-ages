import type { BuildingProps } from '../data/buildings';

/** The official BAG uses (gebruiksdoelen) in plain English. */
const USES: Record<string, string> = {
  woonfunctie: 'homes',
  winkelfunctie: 'shop',
  kantoorfunctie: 'office',
  bijeenkomstfunctie: 'meeting place, such as a café or church',
  industriefunctie: 'workshop or storage',
  logiesfunctie: 'hotel or other lodging',
  onderwijsfunctie: 'school',
  gezondheidszorgfunctie: 'health care',
  sportfunctie: 'sports',
  celfunctie: 'prison',
  'overige gebruiksfunctie': 'other use',
};

export interface Description {
  title: string;
  size: string;
  use: string;
  note: string;
}

export function describeBuilding(building: BuildingProps): Description {
  const { year, height, heightEstimated, floors } = building;

  const size = [heightEstimated ? 'Height not measured' : `${Math.round(height)} m tall`];
  if (floors) size.push(`${floors} ${floors === 1 ? 'floor' : 'floors'}`);

  // "Other use" says nothing next to a real one.
  const known = building.use.filter((use) => use !== 'overige gebruiksfunctie');
  const uses = (known.length ? known : building.use).map((use) => USES[use] ?? use);
  const use = uses.join(', ');

  let note = '';
  if (year === null) note = 'It has no reliable year, so it stands here from the start.';
  else if (year < 1900 && year % 10 === 0) note = 'Round years this old are often estimates.';

  return {
    title: year === null ? 'Year unknown' : `Built in ${year}`,
    size: size.join(', '),
    use: use ? use[0]!.toUpperCase() + use.slice(1) : 'Use not recorded',
    note,
  };
}
