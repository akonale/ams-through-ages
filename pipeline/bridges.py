"""Builds public/data/bridges.json: today's bridges over the canals.

The outline, the piers and the name of each bridge are measured (BGT). The
register has no heights, so src/map/bridges.ts chooses those.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Point, shape
from shapely.ops import linemerge

from canals import TO_LNG_LAT, to_grid
from sources import fetch_ground

ROOT = Path(__file__).parent.parent
# Bridges further from the houses than this are lost in the mist.
MARGIN = 160
# Points along each side of a bridge.
STEPS = 13
# Shorter pieces of edge are corners, not the side of a bridge.
MIN_SIDE = 2.5
# Longer than any bridge over a canal here. The railway runs over water too.
MAX_SIDE = 60
AROUND = 5


def sides(deck, water) -> list[LineString]:
    """The two edges of the deck that hang over open water, or fewer."""
    # Shrinking and growing again removes slivers of water along the banks.
    open_water = water.difference(deck).buffer(-1).buffer(1.6)
    edge = deck.exterior.intersection(open_water)
    merged = linemerge(edge) if edge.geom_type == "MultiLineString" else edge
    lines = [p for p in shapely.get_parts(merged) if p.length > MIN_SIDE]
    return sorted((p for p in lines if p.length < MAX_SIDE), key=lambda line: -line.length)[:2]


def pair(deck, water) -> tuple[np.ndarray, np.ndarray] | None:
    """Left and right side as rows of points, both from the same bank to the other."""
    found = sides(deck, water)
    if len(found) < 2:
        return None
    # The banks are straight ahead: from end to end, whatever small kinks lie between.
    left, right = (
        np.array([line.interpolate(t, normalized=True).coords[0] for t in np.linspace(0, 1, STEPS)])
        for line in found
    )
    if np.dot(left[-1] - left[0], right[-1] - right[0]) < 0:
        right = right[::-1]
    ahead, across = left[-1] - left[0], right.mean(axis=0) - left.mean(axis=0)
    # Seen while crossing, the left side must be on the left.
    if ahead[0] * across[1] - ahead[1] * across[0] > 0:
        left, right = right, left
    return left, right


def pier_places(left, right, piers) -> list[float]:
    """Where rows of piers cross under the bridge, from 0 to 1."""
    middle = LineString((left + right) / 2)
    deck = shapely.MultiPoint(np.vstack([left, right])).convex_hull.buffer(0.5)
    at = sorted(
        middle.project(p.centroid, normalized=True) for p in piers if deck.contains(p.centroid)
    )
    rows: list[list[float]] = []
    for place in at:
        if rows and (place - rows[-1][-1]) * middle.length < 1.5:
            rows[-1].append(place)
        else:
            rows.append([place])
    # Piers against the bank are part of the bank.
    return [round(m, 3) for m in (float(np.mean(r)) for r in rows) if 0.1 < m < 0.9]


def main() -> None:
    place = json.loads((ROOT / "config/place.json").read_text())
    config = json.loads((ROOT / "config/canals.json").read_text())
    data = ROOT / "public/data"
    west, south, east, north = place["bbox"]
    bbox = (west - 0.006, south - 0.004, east + 0.006, north + 0.004)
    houses = [to_grid(f["geometry"]) for f in json.loads((data / "buildings.geojson").read_text())["features"]]
    view = shapely.union_all([h.envelope for h in houses]).convex_hull.buffer(MARGIN)

    features = json.loads((data / "canals.geojson").read_text())["features"]
    canals = [
        (f["properties"]["id"], to_grid(f["geometry"]).buffer(0.2))
        for f in features
        if f["properties"]["kind"] == "canal"
    ]
    dug = {c["properties"]["id"]: c["properties"]["dug"] for c in features}
    # The first part of the old moat to get its present width keeps the plain name.
    narrowed = {
        m["canal"] if m["zone"] == "west" else f"{m['canal']}-{m['zone']}": m["filled"]
        for m in config["moats"]
    }

    fields = [
        (to_grid(f["geometry"]), f["properties"]["laidOut"])
        for f in json.loads((data / "fields.geojson").read_text())["features"]
    ]
    # Bridges to the station island came with the island.
    fields += [
        (to_grid(f["geometry"]), f["properties"]["filledUntil"])
        for f in features
        if f["properties"]["kind"] == "filled" and f["properties"]["line"] is None
    ]

    def first_year(canal: str, deck) -> int:
        """No register says when a bridge was built, so it comes with the canal as it is now.

        Over older water, such as the Amstel, it comes with the streets on its banks.
        """
        banks = [year for field, year in fields if field.distance(deck) < AROUND]
        return max(narrowed.get(canal) or dug[canal] or 0, place["startYear"], *banks[-1:])

    tree = shapely.STRtree([g for _, g in canals])
    parts = fetch_ground("overbruggingsdeel", bbox)
    kind = lambda f: f["properties"]["type_overbruggingsdeel"]
    piers = [to_grid(f["geometry"]) for f in parts if kind(f) == "pijler"]
    # Two halves of one bridge lie against each other.
    decks = shapely.get_parts(
        shapely.union_all([to_grid(f["geometry"]).buffer(0.1) for f in parts if kind(f) == "dek"])
    )
    names = [
        (f["properties"]["openbareruimtenaam"], to_grid(f["geometry"]))
        for f in fetch_ground("openbareruimtelabel", bbox)
        if f["properties"]["openbareruimtetype"] == "Kunstwerk"
    ]

    bridges, skipped = [], []
    for deck in decks:
        if not deck.intersects(view):
            continue
        # Only the water around this bridge: all of it together is slow to work with.
        around = deck.buffer(AROUND)
        here = [canals[i] for i in tree.query(around, predicate="intersects")]
        water = shapely.union_all([g.intersection(around) for _, g in here])
        if deck.intersection(water).area < 8:
            continue
        both = pair(shapely.Polygon(deck.exterior), water)
        if both is None:
            skipped.append((round(deck.centroid.x), round(deck.centroid.y), round(deck.area)))
            continue
        left, right = both
        canal = max(here, key=lambda c: c[1].intersection(deck).area)[0]
        label = min(names, key=lambda n: n[1].distance(deck))
        name = label[0] if label[1].distance(deck) < 6 else None
        bridges.append(
            {
                "name": name,
                "canal": canal,
                "from": first_year(canal, deck),
                "piers": pier_places(left, right, piers),
                "left": lng_lat(left),
                "right": lng_lat(right),
            }
        )
    bridges.sort(key=lambda b: b["left"][0])
    body = ",\n".join(json.dumps(b, ensure_ascii=False, separators=(",", ":")) for b in bridges)
    (data / "bridges.json").write_text(f"[\n{body}\n]\n")
    print(f"{len(bridges)} bridges, {sum(b['name'] is not None for b in bridges)} with a name")
    print("without two open sides:", skipped)


def lng_lat(points: np.ndarray) -> list[list[float]]:
    return np.round(np.column_stack(TO_LNG_LAT.transform(points[:, 0], points[:, 1])), 7).tolist()


if __name__ == "__main__":
    main()
