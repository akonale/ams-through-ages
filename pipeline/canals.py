"""Builds public/data/canals.geojson and public/data/city-wall.geojson.

Today's water comes from the BGT register. The years come from config/canals.json,
where each one names its source. Filled-in canals are not in any open register we
may use, so their place is worked out from the streets that replaced them.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import shapely
from pyproj import Transformer
from shapely.geometry import LineString, Point, mapping, shape

from sources import TO_DUTCH_GRID, fetch_current

ROOT = Path(__file__).parent.parent
TO_LNG_LAT = Transformer.from_crs("EPSG:28992", "EPSG:4326", always_xy=True)

# The page hides the ground 240 m away from the buildings.
MARGIN = 400
STEP = 4
MAX_FRONT = 30
# House fronts are 28 m apart along the canals that are still there (Bloemgracht,
# Egelantiersgracht, Lauriergracht, Looiersgracht), and the water is 13 m wide.
WATER_SHARE = 13 / 28
# "No more than a ditch", in a street of 12.6 m. The width itself is a guess.
DITCH_SHARE = 4 / 12.6
# Never closer to a house than this.
MIN_QUAY = 2


def to_grid(geometry: dict):
    return shapely.make_valid(_project(shape(geometry), TO_DUTCH_GRID))


def _project(geometry, transformer):
    return shapely.transform(
        geometry, lambda xy: np.column_stack(transformer.transform(xy[:, 0], xy[:, 1]))
    )


def fronts(line: LineString, houses) -> list[tuple[float, float, float]]:
    """Along the line: how far, and the distance to the houses on the left and right."""
    nearby = houses.intersection(line.buffer(MAX_FRONT + 1))
    start, end = np.array(line.coords[0]), np.array(line.coords[-1])
    along = (end - start) / line.length
    left = np.array([-along[1], along[0]])
    found = []
    for at in np.arange(STEP, line.length, STEP):
        point = start + along * at
        sides = [
            LineString([point, point + side * MAX_FRONT]).intersection(nearby)
            for side in (left, -left)
        ]
        # Side streets and squares have no front, and inside a house there is no street.
        if any(s.is_empty for s in sides):
            continue
        a, b = (Point(point).distance(s) for s in sides)
        if min(a, b) > 0:
            found.append((at, a, b))
    return found


def middle_of_street(rough: LineString, houses) -> tuple[LineString, float]:
    """The line halfway between the house fronts, and the usual distance between them."""
    line = rough
    for _ in range(3):
        found = np.array(fronts(line, houses))
        width = float(np.median(found[:, 1] + found[:, 2]))
        good = found[np.abs(found[:, 1] + found[:, 2] - width) < 2]
        slope, offset = np.polyfit(good[:, 0], (good[:, 1] - good[:, 2]) / 2, 1)
        start, end = np.array(line.coords[0]), np.array(line.coords[-1])
        along = (end - start) / line.length
        left = np.array([-along[1], along[0]])
        line = LineString([start + left * offset, end + left * (offset + slope * line.length)])
    return line, width


def extend(line: LineString, metres: float) -> LineString:
    start, end = np.array(line.coords[0]), np.array(line.coords[-1])
    along = (end - start) / line.length * metres
    return LineString([start - along, end + along])


def between_waters(line: LineString, water) -> LineString:
    """The piece of the line from one existing canal to the next, just touching both."""
    pieces = shapely.get_parts(extend(line, 150).difference(water))
    middle = line.interpolate(0.5, normalized=True)
    return extend(min(pieces, key=middle.distance), 2)


def label_points(labels: list[dict], name: str, kind: str) -> list[Point]:
    return [
        to_grid(f["geometry"])
        for f in labels
        if (f["properties"]["openbareruimtenaam"], f["properties"]["openbareruimtetype"]) == (name, kind)
    ]


def polygons(geometry):
    """Only the parts with a surface worth drawing."""
    parts = [p for p in shapely.get_parts(geometry) if p.geom_type == "Polygon" and p.area > 20]
    return shapely.union_all(parts)


def feature(geometry, **properties) -> dict:
    rounded = shapely.set_precision(_project(geometry.simplify(0.15), TO_LNG_LAT), 1e-7)
    return {"type": "Feature", "properties": properties, "geometry": mapping(rounded)}


def build(config: dict, buildings: list[dict], water: list[dict], labels: list[dict]):
    outlines = [(to_grid(b["geometry"]), b["properties"]["year"]) for b in buildings]
    houses = shapely.union_all([g for g, _ in outlines])
    view = houses.convex_hull.buffer(MARGIN)

    def standing(year: int):
        return shapely.union_all([g for g, y in outlines if y is None or y < year])

    # Each piece of water takes the name of the closest water label.
    names = [
        (f["properties"]["openbareruimtenaam"], to_grid(f["geometry"]))
        for f in labels
        if f["properties"]["openbareruimtetype"] == "Water"
    ]
    pieces: dict[str, list] = {}
    for item in water:
        geometry = to_grid(item["geometry"])
        if geometry.intersects(view):
            name = min(names, key=lambda n: n[1].distance(geometry))[0]
            pieces.setdefault(name, []).append(geometry)
    today = {name: shapely.union_all(parts) for name, parts in pieces.items()}
    all_water = shapely.union_all(list(today.values()))

    dates = {c["name"]: c for c in config["today"]}
    canals = []
    for name, geometry in sorted(today.items()):
        known = dates.get(name, {})
        canals.append(
            feature(
                polygons(geometry),
                id=name,
                name=name,
                kind="canal",
                dug=known.get("dug"),
                dugEstimated=known.get("dugEstimated", True),
                dugSource=known.get("dugSource"),
                filled=None,
                filledUntil=None,
                filledSource=None,
                widthEstimated=False,
                line=None,
            )
        )

    for canal in config["filled"]:
        points = label_points(labels, canal["street"], "Weg")
        a, b = max(
            ((p, q) for p in points for q in points), key=lambda pair: pair[0].distance(pair[1])
        )
        middle, street_width = middle_of_street(LineString([a, b]), houses)
        middle = between_waters(middle, all_water)
        width = street_width * (DITCH_SHARE if canal.get("ditch") else WATER_SHARE)
        surface = middle.buffer(width / 2, cap_style="flat")
        surface = surface.difference(shapely.union_all([houses.buffer(MIN_QUAY), all_water]))
        print(f"{canal['name']}: {middle.length:.0f} m long, street {street_width:.1f} m, water {width:.1f} m")
        canals.append(
            feature(
                polygons(surface),
                id=f"{canal['name']}-filled",
                name=canal["name"],
                kind="filled",
                **{k: canal[k] for k in ("dug", "dugEstimated", "dugSource", "filled", "filledUntil", "filledSource")},
                widthEstimated=True,
                line=[[round(v, 6) for v in TO_LNG_LAT.transform(*c)] for c in middle.coords],
            )
        )

    wall = config["wall"]
    points = label_points(labels, wall["street"], "Weg")
    path = LineString(sorted(((p.x, p.y) for p in points), key=lambda c: c[1]))
    inner = today["Lijnbaansgracht"].buffer(3)
    path = keep_away(path, today["Lijnbaansgracht"], wall["width"] / 2 + 3)
    wall_surface = path.buffer(wall["width"] / 2, cap_style="flat")
    wall_surface = wall_surface.difference(inner).difference(standing(wall["demolished"]))
    # The wall of 1613 ended at the Leidsegracht. The street runs on.
    end = today[wall["endsAt"]].bounds[1]
    wall_surface = wall_surface.intersection(shapely.box(0, end, 1e6, 1e6))

    moat = config["moat"]
    canal = today[moat["canal"]]
    around = moat_surface(canal, moat["width"]).intersection(houses.convex_hull.buffer(150))
    around = around.difference(shapely.union_all([wall_surface, inner, standing(moat["filled"])]))
    canals.append(
        feature(
            polygons(around),
            id=f"{moat['name']}-filled",
            name=moat["name"],
            kind="moat",
            dug=moat["dug"],
            dugEstimated=False,
            dugSource=moat["source"],
            filled=moat["filled"],
            filledUntil=moat["filled"],
            filledSource=moat["source"],
            widthEstimated=False,
            line=None,
        )
    )
    walls = [
        feature(
            polygons(wall_surface),
            **{k: wall[k] for k in ("name", "built", "demolishedFrom", "demolished", "height", "source")},
            placeEstimated=True,
        )
    ]
    return canals, walls


def keep_away(path: LineString, canal, metres: float) -> LineString:
    """Shifts the path west where it comes too close to the canal on its east side."""
    moved = []
    for at in np.arange(0, path.length, 10):
        x, y = path.interpolate(at).coords[0]
        while Point(x, y).distance(canal) < metres:
            x -= 0.5
        moved.append((x, y))
    return LineString(moved)


def moat_surface(canal, width: float):
    """Widens today's canal evenly on both sides, up to the old width."""
    # Area divided by half the outline is the usual width of a long, thin shape.
    now = 2 * canal.area / canal.length
    return canal.buffer(max(0, (width - now) / 2))


def main() -> None:
    config = json.loads((ROOT / "config/canals.json").read_text())
    place = json.loads((ROOT / "config/place.json").read_text())
    data = ROOT / "public/data"
    buildings = json.loads((data / "buildings.geojson").read_text())["features"]
    west, south, east, north = place["bbox"]
    bbox = (west - 0.006, south - 0.004, east + 0.006, north + 0.004)
    canals, walls = build(
        config, buildings, fetch_current("waterdeel", bbox), fetch_current("openbareruimtelabel", bbox)
    )
    for name, features in (("canals", canals), ("city-wall", walls)):
        body = ",\n".join(json.dumps(f, ensure_ascii=False, separators=(",", ":")) for f in features)
        (data / f"{name}.geojson").write_text(f'{{"type":"FeatureCollection","features":[\n{body}\n]}}\n')
        print(f"{name}: {len(features)} features")


if __name__ == "__main__":
    main()
