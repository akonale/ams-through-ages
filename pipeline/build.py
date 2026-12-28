"""Builds public/data/buildings.geojson from open data, plus a short report.

Run with: python3 pipeline/build.py
Downloads are kept in pipeline/cache. Delete that folder to fetch fresh data.
"""

from __future__ import annotations

import json
from collections import Counter
from datetime import date
from pathlib import Path

from shapely.geometry import shape as to_geometry

import landmarks
from sources import fetch_buildings, fetch_neighbourhood, fetch_shapes
from transform import is_standing, round_coordinates, to_properties

ROOT = Path(__file__).parent.parent
PLACE = ROOT / "config" / "place.json"
OUTPUT = ROOT / "public" / "data" / "buildings.geojson"
REPORT = Path(__file__).parent / "report.md"


def build(place: dict, current_year: int) -> tuple[list[dict], Counter]:
    boundary = to_geometry(fetch_neighbourhood(place["neighbourhoodCode"], place["bbox"]))
    records = fetch_buildings(boundary.bounds)
    shapes = fetch_shapes(boundary.bounds)

    left_out: Counter = Counter()
    features = {}
    for record in records:
        bag = record["properties"]
        # A point inside the outline decides, so each building is in one
        # neighbourhood only, also when it touches the boundary.
        inside = boundary.contains(to_geometry(record["geometry"]).representative_point())
        if not inside and bag["identificatie"] not in landmarks.IDS:
            continue
        if not is_standing(bag):
            left_out[bag["status"]] += 1
            continue
        geometry = record["geometry"]
        features[bag["identificatie"]] = {
            "type": "Feature",
            "properties": to_properties(
                bag, shapes.get(bag["identificatie"]), current_year, landmarks.YEARS
            ),
            "geometry": {
                "type": geometry["type"],
                "coordinates": round_coordinates(geometry["coordinates"]),
            },
        }
    return [features[key] for key in sorted(features)], left_out


def write_geojson(features: list[dict]) -> None:
    """One building per line, so a change in the data gives a readable diff."""
    lines = ",\n".join(
        json.dumps(feature, ensure_ascii=False, separators=(",", ":")) for feature in features
    )
    OUTPUT.write_text(f'{{"type":"FeatureCollection","features":[\n{lines}\n]}}\n', "utf-8")


def report(place: dict, features: list[dict], left_out: Counter, today: date) -> str:
    rows = [feature["properties"] for feature in features]
    years = [row["year"] for row in rows if row["yearKnown"]]
    heights = sorted(row["height"] for row in rows if not row["heightEstimated"])
    decades = Counter(year // 10 * 10 for year in years)
    busiest = Counter(years).most_common(10)
    before_start = sum(year < place["startYear"] for year in years)

    lines = [
        f"# Building data report: {place['name']}, {place['city']}",
        "",
        f"Written by `pipeline/build.py` on {today.isoformat()}. Do not edit by hand.",
        "",
        "| | |",
        "|---|---|",
        f"| Buildings | {len(rows)} |",
        f"| Unknown year | {len(rows) - len(years)} |",
        f"| Missing height, set to 9 m | {len(rows) - len(heights)} |",
        f"| Missing number of floors | {sum(row['floors'] is None for row in rows)} |",
        f"| No registered use | {sum(not row['use'] for row in rows)} |",
        f"| Oldest and newest year | {min(years)} and {max(years)} |",
        f"| Built before the slider starts ({place['startYear']}) | {before_start} |",
        f"| Middle height | {heights[len(heights) // 2]} m |",
        f"| Lowest and highest | {heights[0]} m and {heights[-1]} m |",
        f"| File size | {OUTPUT.stat().st_size / 1e6:.1f} MB before compression |",
        "",
        "Left out because they do not stand there: "
        + (", ".join(f"{count} × {status}" for status, count in left_out.most_common()) or "none")
        + ".",
        "",
        "## Most common years",
        "",
        "Old dates are often estimates, so they bunch up. A year far above its",
        "neighbours is probably a guess for a whole group, not a building boom.",
        "",
        "| Year | Buildings |",
        "|---|---|",
        *(f"| {year} | {count} |" for year, count in busiest),
        "",
        "## Buildings per decade",
        "",
        "Only buildings that still stand today.",
        "",
        "| Decade | Buildings |",
        "|---|---|",
        *(f"| {decade}s | {decades[decade]} |" for decade in sorted(decades)),
        "",
    ]
    return "\n".join(lines)


def main() -> None:
    place = json.loads(PLACE.read_text("utf-8"))
    today = date.today()
    features, left_out = build(place, today.year)
    if not features:
        raise SystemExit("No buildings found. The old file was kept.")
    write_geojson(features)
    REPORT.write_text(report(place, features, left_out, today), "utf-8")
    print(f"{len(features)} buildings written to {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
