"""Cleaning rules: one BAG record plus its 3DBAG attributes to the shared format."""

from __future__ import annotations

import math

EARLIEST_REAL_YEAR = 1200
FALLBACK_HEIGHT = 9
# Lower than this is a measuring gap, not a building.
LOWEST_REAL_HEIGHT = 1
# Six decimals is about 10 cm, and keeps the file small for phones.
COORDINATE_DECIMALS = 6

# Buildings that do not stand there: only planned, never built, or gone.
NOT_STANDING = {
    "Bouwvergunning verleend",
    "Bouw gestart",
    "Niet gerealiseerd pand",
    "Pand gesloopt",
    "Pand ten onrechte opgevoerd",
}


def is_standing(bag: dict) -> bool:
    return bag["status"] not in NOT_STANDING


def clean_year(year: int | None, current_year: int) -> int | None:
    """The year, or None for stand-ins such as 1005 and 9999."""
    if year is None or not EARLIEST_REAL_YEAR <= year <= current_year:
        return None
    return year


def height_above_ground(shape: dict | None) -> float | None:
    """3DBAG measures from sea level, so take the ground off the roof."""
    if not shape:
        return None
    roof, ground = shape.get("b3_h_dak_70p"), shape.get("b3_h_maaiveld")
    if roof is None or ground is None or not math.isfinite(roof - ground):
        return None
    height = roof - ground
    return round(height, 2) if height >= LOWEST_REAL_HEIGHT else None


def to_properties(
    bag: dict, shape: dict | None, current_year: int, corrected: dict[str, int] | None = None
) -> dict:
    """`corrected` holds better years by id, see config/landmarks.json."""
    year = clean_year((corrected or {}).get(bag["identificatie"], bag["bouwjaar"]), current_year)
    height = height_above_ground(shape)
    roof = (shape or {}).get("b3_dak_type")
    uses = (bag.get("gebruiksdoel") or "").split(",")
    return {
        "id": bag["identificatie"],
        "year": year,
        "yearKnown": year is not None,
        "height": FALLBACK_HEIGHT if height is None else height,
        "heightEstimated": height is None,
        "floors": (shape or {}).get("b3_bouwlagen"),
        "roof": None if roof == "unknown" else roof,
        "use": sorted({use.strip() for use in uses if use.strip()}),
    }


def round_coordinates(value):
    if isinstance(value, (int, float)):
        return round(value, COORDINATE_DECIMALS)
    return [round_coordinates(item) for item in value]
