import type { BuildingProps } from '../data/buildings';
import { landmarkOf } from '../data/landmarks';
import type { Place } from '../data/places';

/** The official BAG uses (gebruiksdoelen) in plain English. */
const USES: Record<string, string> = {
  woonfunctie: 'homes',
  winkelfunctie: 'shop',
  kantoorfunctie: 'office',
  bijeenkomstfunctie: 'public venue',
  industriefunctie: 'workshop or storage',
  logiesfunctie: 'hotel or other lodging',
  onderwijsfunctie: 'school',
  gezondheidszorgfunctie: 'health care',
  sportfunctie: 'sports',
  celfunctie: 'prison',
  'overige gebruiksfunctie': 'other use',
};

/** Names besides the first one that fit on the card. */
const MOST_OTHERS = 3;

export interface Description {
  title: string;
  size: string;
  use: string;
  note: string;
  /** Page that confirms the story of a landmark. */
  source?: string;
}

/** `places` is what is in the building today. The first one gives the card its name. */
export function describeBuilding(building: BuildingProps, places: Place[] = []): Description {
  const { year, height, heightEstimated, floors } = building;

  const landmark = landmarkOf(building.id);
  if (landmark) {
    const built = [year === null ? 'Year unknown' : `Built in ${year}`];
    // The measured height is that of the main roof, which says little about a tower.
    if (landmark.height) built.push(`${landmark.height} m tall`);
    return {
      title: landmark.name,
      size: built.join(', '),
      use: landmark.fact,
      note: landmark.yearNote ?? '',
      source: landmark.source,
    };
  }

  const size = [heightEstimated ? 'Height not measured' : `${Math.round(height)} m tall`];
  if (floors) size.push(`${floors} ${floors === 1 ? 'floor' : 'floors'}`);

  // "Other use" says nothing next to a real one.
  const known = building.use.filter((use) => use !== 'overige gebruiksfunctie');
  const uses = (known.length ? known : building.use).map((use) => USES[use] ?? use);
  const use = uses.join(', ');

  let note = '';
  if (year === null) note = 'It has no reliable year, so it stands here from the start.';
  else if (year < 1900 && year % 10 === 0) note = 'Round years this old are often estimates.';

  const built = year === null ? 'Year unknown' : `Built in ${year}`;
  const [first, ...others] = places;
  if (first) {
    const [name, kind] = first;
    const also = others.slice(0, MOST_OTHERS).map(([other]) => other);
    return {
      title: name,
      size: `${built}, ${size.join(', ')}`,
      use: [`${capital(kind)} today`, ...(also.length ? [`Also here: ${also.join(', ')}`] : [])].join('. '),
      note,
    };
  }

  return {
    title: built,
    size: size.join(', '),
    use: use ? capital(use) : 'Use not recorded',
    note,
  };
}

function capital(text: string): string {
  return text[0]!.toUpperCase() + text.slice(1);
}
