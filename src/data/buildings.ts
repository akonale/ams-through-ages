import type { FeatureCollection, Polygon, MultiPolygon } from 'geojson';

/** Properties of one building in public/data/buildings.geojson. */
export interface BuildingProps {
  id: string;
  /** Construction year, or null when unknown. */
  year: number | null;
  yearKnown: boolean;
  /** Metres above the ground. */
  height: number;
  heightEstimated: boolean;
  floors: number | null;
  roof: string | null;
  use: string[];
}

export type BuildingCollection = FeatureCollection<Polygon | MultiPolygon, BuildingProps>;

const EARLIEST_REAL_YEAR = 1200;
const FALLBACK_HEIGHT = 9;

/**
 * The register uses stand-in years such as 1005 and 9999. The pipeline should
 * already have removed them; this makes sure none is ever animated as real.
 */
export function cleanBuilding(props: BuildingProps, currentYear: number): BuildingProps {
  const { year } = props;
  const yearKnown =
    props.yearKnown && year !== null && year >= EARLIEST_REAL_YEAR && year <= currentYear;
  const heightUsable = Number.isFinite(props.height) && props.height > 0;
  return {
    ...props,
    year: yearKnown ? year : null,
    yearKnown,
    height: heightUsable ? props.height : FALLBACK_HEIGHT,
    heightEstimated: props.heightEstimated || !heightUsable,
  };
}
