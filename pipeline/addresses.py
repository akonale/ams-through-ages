"""Builds public/data/addresses.json: building id to its address today.

Run with: python3 pipeline/addresses.py, after build.py.
"""

from __future__ import annotations

import json
from collections import defaultdict

from shapely.geometry import shape as to_geometry

from build import OUTPUT as BUILDINGS
from build import PLACE, ROOT
from sources import fetch_buildings, fetch_neighbourhood, fetch_units

OUTPUT = ROOT / "public" / "data" / "addresses.json"

IN_USE = {
    "Verblijfsobject in gebruik",
    "Verblijfsobject in gebruik (niet ingemeten)",
    "Verbouwing verblijfsobject",
}
# A large block can stand on many streets. The card has room for a few.
MOST_STREETS = 2
MOST_RANGES = 3


def join_numbers(numbers: set[int]) -> list[str]:
    """House numbers as ranges. One side of a street counts in twos: 87, 89, 91 is 87–91."""
    ordered = sorted(numbers)
    step = 1 if len(ordered) > 2 and ordered[-1] - ordered[0] == len(ordered) - 1 else 2
    sides = [ordered] if step == 1 else [[n for n in ordered if n % 2 == odd] for odd in (0, 1)]
    ranges: list[list[int]] = []
    for side in sides:
        for number in side:
            if ranges and number - ranges[-1][1] == step:
                ranges[-1][1] = number
            else:
                ranges.append([number, number])
    return [str(a) if a == b else f"{a}–{b}" for a, b in sorted(ranges)]


def write_address(units: list[dict]) -> str:
    """One line for all homes and shops in a building, busiest street first."""
    streets: dict[str, list[dict]] = defaultdict(list)
    for unit in units:
        streets[unit["openbare_ruimte_naam"]].append(unit)
    ordered = sorted(streets, key=lambda name: (-len(streets[name]), name))

    parts = []
    for name in ordered[:MOST_STREETS]:
        numbers = join_numbers({unit["huisnummer"] for unit in streets[name]})
        letters = {unit["huisletter"] for unit in streets[name]}
        # Letters mostly tell floors apart. Alone, one belongs to the house number.
        if len(numbers) == 1 and numbers[0].isdigit() and len(letters) == 1:
            numbers[0] += letters.pop() or ""
        more = " and more" if len(numbers) > MOST_RANGES else ""
        parts.append(f"{name} {', '.join(numbers[:MOST_RANGES])}{more}")
    if len(ordered) > MOST_STREETS:
        parts.append("other streets")
    return " and ".join(parts) if len(parts) < 3 else f"{', '.join(parts[:-1])} and {parts[-1]}"


def main() -> None:
    place = json.loads(PLACE.read_text("utf-8"))
    boundary = to_geometry(fetch_neighbourhood(place["neighbourhoodCode"], place["bbox"]))
    shown = {
        feature["properties"]["id"]
        for feature in json.loads(BUILDINGS.read_text("utf-8"))["features"]
    }
    # Units point at buildings by the service's own key, not by BAG id.
    bag_ids = {b["id"]: b["properties"]["identificatie"] for b in fetch_buildings(boundary.bounds)}

    units: dict[str, list[dict]] = defaultdict(list)
    for feature in fetch_units(boundary.bounds):
        unit = feature["properties"]
        if unit["status"] not in IN_USE:
            continue
        for link in unit["pand.href"]:
            building = bag_ids.get(link.rsplit("/", 1)[-1])
            if building in shown:
                units[building].append(unit)

    if not units:
        raise SystemExit("No addresses found. The old file was kept.")
    addresses = {building: write_address(units[building]) for building in sorted(units)}
    OUTPUT.write_text(json.dumps(addresses, ensure_ascii=False, indent=0) + "\n", "utf-8")
    print(f"{len(addresses)} of {len(shown)} buildings have an address")


if __name__ == "__main__":
    main()
