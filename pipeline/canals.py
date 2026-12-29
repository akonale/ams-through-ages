"""Builds public/data/canals.geojson, city-wall.geojson and fields.geojson.

Today's water comes from the BGT register. The years come from config/canals.json,
where each one names its source. Filled-in canals are not in any open register we
may use, so their place is worked out from the streets that replaced them.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Point, mapping, shape

from outline import load_outline
from sources import TO_DUTCH_GRID, TO_LNG_LAT, fetch_ground, fetch_neighbourhoods, fetch_roads

ROOT = Path(__file__).parent.parent

# The page hides the ground 240 m away from the buildings.
MARGIN = 400
FIELD_REACH = 240
# Water that was there before the city: it has no year, on either side.
UNDATED_WATER = {"Amstel", "Binnenamstel", "Het IJ", "Oosterdok", "Open Havenfront"}
# The map starts here, see config/place.json.
START_YEAR = 1600
STEP = 4
MAX_FRONT = 30
# House fronts are 28 m apart along the canals that are still there (Bloemgracht,
# Egelantiersgracht, Lauriergracht, Looiersgracht), and the water is 13 m wide.
WATER_SHARE = 13 / 28
# "No more than a ditch", in a street of 12.6 m. The width itself is a guess.
DITCH_SHARE = 4 / 12.6
# Bent canals: walk along the street in steps, and look this far for the houses.
BENT_STEP = 12
BENT_FRONT = 45
# Quays run this close along the water.
BESIDE = 35
# Fields and canals outside the neighbourhoods belong to the nearest one, up to here.
REACH = 700
# Room beside the water for the line along its bank.
BANK = 1
GROW = 25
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


def rough_middle(lines: list) -> LineString:
    """One line through all the lanes of a street, however many it has."""
    points = np.vstack([line.segmentize(4).coords for line in lines])
    centre = points.mean(axis=0)
    ahead = np.linalg.svd(points - centre, full_matrices=False)[2][0]
    along = (points - centre) @ ahead
    bins = np.floor((along - along.min()) / BENT_STEP).astype(int)
    return LineString([points[bins == b].mean(axis=0) for b in np.unique(bins)])


def bent_middle(lines: list, houses, front: float = BENT_FRONT) -> tuple[LineString, float]:
    """The line halfway between the house fronts of a street that is not straight."""
    line = rough_middle(lines)
    nearby = houses.intersection(line.buffer(front + 1))
    width = 0.0
    for _ in range(3):
        at = np.linspace(0, line.length, max(4, round(line.length / BENT_STEP)))
        points = np.array([line.interpolate(d).coords[0] for d in at])
        ahead = np.gradient(points, axis=0)
        ahead /= np.linalg.norm(ahead, axis=1)[:, None]
        left = np.column_stack([-ahead[:, 1], ahead[:, 0]])
        shifts, widths = np.full(len(at), np.nan), np.full(len(at), np.nan)
        for i, point in enumerate(points):
            here = Point(point)
            sides = [
                LineString([point, point + side * front]).intersection(nearby)
                for side in (left[i], -left[i])
            ]
            if nearby.contains(here) or any(side.is_empty for side in sides):
                continue
            a, b = (here.distance(side) for side in sides)
            shifts[i], widths[i] = (a - b) / 2, a + b
        width = float(np.nanmedian(widths))
        # Side streets and squares have no front, so there the line goes straight on.
        shifts[np.abs(widths - width) > width / 3] = np.nan
        known = ~np.isnan(shifts)
        shifts = np.interp(at, at[known], shifts[known])
        padded = np.pad(shifts, 2, mode="edge")
        shifts = np.array([np.median(padded[i : i + 5]) for i in range(len(shifts))])
        line = LineString(points + left * shifts[:, None]).simplify(1.0)
    return line, width


def largest_group(lines: list) -> list:
    """The pieces of street that lie together, without the leftovers elsewhere."""
    groups = shapely.get_parts(shapely.union_all([line.buffer(BESIDE) for line in lines]))
    most = max(groups, key=lambda g: sum(p.length for p in lines if g.contains(p)))
    return [line for line in lines if most.contains(line)]


def reach_water(line: LineString, water, metres: float) -> LineString:
    """Makes both ends longer when there is water to meet within some metres."""
    points = [np.array(c) for c in line.coords]
    for first, second, at in ((0, 1, 0), (-1, -2, len(points))):
        ahead = points[first] - points[second]
        ahead = ahead / np.linalg.norm(ahead)
        ray = LineString([points[first], points[first] + ahead * metres])
        if ray.intersects(water):
            gap = Point(points[first]).distance(ray.intersection(water)) + 2
            points.insert(at, points[first] + ahead * gap)
        points = [np.array(p) for p in points]
    return LineString(points)


def share_out(zones: dict[str, object], town) -> dict[str, object]:
    """Gives the ground around the neighbourhoods to the nearest zone."""
    regions = {**zones, "town": town}
    for _ in range(REACH // GROW):
        for name in regions:
            others = shapely.union_all([g for other, g in regions.items() if other != name])
            regions[name] = regions[name].buffer(GROW).difference(others)
    return regions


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


def build(config: dict, buildings: list[dict], water: list[dict], labels: list[dict], roads: list[dict], areas: dict):
    outlines = [(to_grid(b["geometry"]), b["properties"]["year"]) for b in buildings]
    houses = shapely.union_all([g for g, _ in outlines])
    around_map = load_outline()
    view = around_map.buffer(MARGIN)

    def standing(year: int):
        return shapely.union_all([g for g, y in outlines if y is None or y < year])

    # Each piece of water takes the name of the closest water label.
    names = [
        (f["properties"]["openbareruimtenaam"], to_grid(f["geometry"]))
        for f in labels
        if f["properties"]["openbareruimtetype"] == "Water"
    ]
    pieces: dict[str, list] = {}
    # The register has no names for ponds, so config says where they are.
    ponds = [(Point(TO_DUTCH_GRID.transform(*pond["at"])), pond["name"]) for pond in config["ponds"]]
    for item in water:
        geometry = to_grid(item["geometry"])
        if geometry.intersects(view):
            pond = [name for at, name in ponds if geometry.contains(at)]
            name = pond[0] if pond else min(names, key=lambda n: n[1].distance(geometry))[0]
            pieces.setdefault(name, []).append(geometry)
    today = {name: shapely.union_all(parts) for name, parts in pieces.items()}
    all_water = shapely.union_all(list(today.values()))

    zones = {
        zone["id"]: shapely.union_all([areas[code] for code in zone["neighbourhoods"]]).buffer(1)
        for zone in config["zones"]
    }
    town = shapely.union_all(list(areas.values())).difference(shapely.union_all(list(zones.values())))
    for zone in config["zones"]:
        if "until" not in zone:
            continue
        # The strip between the old town and this canal was already built on.
        parts = shapely.get_parts(zones[zone["id"]].difference(today[zone["until"]]))
        strip = [p for p in parts if p.distance(town) < 5 and p.area < zones[zone["id"]].area / 3]
        town = shapely.union_all([town, *strip])
        zones[zone["id"]] = zones[zone["id"]].difference(shapely.union_all(strip))
    regions = share_out(zones, town)

    dates = {c["name"]: c for c in config["today"] + config["ponds"]}
    pieces_today = []
    for name, geometry in sorted(today.items()):
        known = dates.get(name, {})
        for zone in config["zones"]:
            later = zone.get("canals")
            inside = geometry.intersection(regions[zone["id"]]) if later else shapely.Point()
            # A canal can be older on one side of the city than on the other.
            if not later or polygons(inside).is_empty or known.get("dug", 0) == later["dug"]:
                continue
            # One along the edge of a zone was dug in one go, on both sides of the line.
            if known.get("edge") or name in UNDATED_WATER or (known and known["dug"] < 1600):
                continue
            pieces_today.append((f"{name}-{zone['id']}", name, inside, later))
            geometry = geometry.difference(regions[zone["id"]])
        pieces_today.append((name, name, geometry, known))

    canals = []
    for id_, name, geometry, known in pieces_today:
        if polygons(geometry).is_empty:
            continue
        canals.append(
            feature(
                polygons(geometry),
                id=id_,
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

    for canal in config["bent"]:
        street = canal.get("street", canal["name"])
        lines = [
            part
            for road in roads
            if road["properties"]["stt_naam"] == street
            for part in shapely.get_parts(to_grid(road["geometry"]))
        ]
        if "between" in canal:
            ends = shapely.union_all([today[name] for name in canal["between"]])
            strip = ends.convex_hull.difference(ends.buffer(1))
            reach = [today[name].buffer(120) for name in canal["between"]]
            lines = [p for p in lines if all(p.intersects(r) for r in reach)]
            lines = [q for p in lines for q in shapely.get_parts(p.intersection(strip)) if q.length > 5]
        if canal.get("continues"):
            # Part of it is still there, so only the street beyond that was water.
            rest = today[canal["name"]].convex_hull.buffer(BESIDE)
            lines = [q for p in lines for q in shapely.get_parts(p.difference(rest)) if q.length > 5]
            lines = largest_group(lines)
        # What was built on the water afterwards does not count.
        before = standing(canal["filled"])
        middle, street_width = bent_middle(lines, before, canal.get("front", BENT_FRONT))
        middle = reach_water(middle, all_water, 90)
        width = street_width * WATER_SHARE
        surface = middle.buffer(width / 2, cap_style="flat")
        surface = surface.difference(shapely.union_all([before.buffer(MIN_QUAY), all_water]))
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

    for land in config["land"]:
        spot = Point(TO_DUTCH_GRID.transform(*land["at"]))
        islands = shapely.get_parts(view.difference(all_water.buffer(0.3)))
        island = next(part for part in islands if part.contains(spot))
        print(f"{land['name']}: {island.area / 1e4:.1f} hectares")
        canals.append(
            feature(
                island,
                id=f"{land['name']}-filled",
                name=land["name"],
                kind="filled",
                dug=None,
                dugEstimated=True,
                dugSource=None,
                filled=land["made"],
                filledUntil=land["madeUntil"],
                filledSource=land["source"],
                widthEstimated=False,
                line=None,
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

    for moat in config["moats"]:
        canal = today[moat["canal"]]
        around = moat_surface(canal, moat["width"]).intersection(around_map.buffer(150))
        around = around.intersection(regions[moat["zone"]])
        around = around.difference(shapely.union_all([wall_surface, inner, standing(moat["filled"])]))
        # Ponds nearby carry the name of the canal too.
        around = shapely.union_all([p for p in shapely.get_parts(around) if p.area > 5000])
        canals.append(
            feature(
                polygons(around),
                id=f"{moat['name']}-{moat['zone']}-filled",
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
    # The page draws the fields over everything flat, so older water needs a hole in them.
    fields = []
    for zone in config["zones"]:
        ground = regions[zone["id"]].intersection(around_map.buffer(FIELD_REACH)).simplify(2)
        whole = ground
        for canal in canals:
            dug = canal["properties"]["dug"] or 0
            if dug >= zone["laidOut"]:
                continue
            water = to_grid(canal["geometry"]).buffer(BANK)
            under = polygons(whole.intersection(water))
            if under.is_empty:
                continue
            ground = ground.difference(water)
            # A canal dug through the fields: it was a field too until then.
            if dug > START_YEAR and canal["properties"]["kind"] == "canal":
                id_ = f"fields-{zone['id']}-{canal['properties']['id']}"
                fields.append(feature(under, id=id_, laidOut=dug, source=canal["properties"]["dugSource"]))
        fields.append(
            feature(polygons(ground), id=f"fields-{zone['id']}", laidOut=zone["laidOut"], source=zone["source"])
        )
    return canals, walls, fields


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
    areas = {
        code: _project(area, TO_DUTCH_GRID)
        for code, area in fetch_neighbourhoods(place["neighbourhoods"], place["bbox"]).items()
    }
    city = shapely.union_all(list(areas.values()))
    for piece in place["also"]:
        areas[piece["id"]] = _project(shapely.box(*piece["bbox"]), TO_DUTCH_GRID).difference(city)
    canals, walls, fields = build(
        config,
        buildings,
        fetch_ground("waterdeel", bbox),
        fetch_ground("openbareruimtelabel", bbox),
        fetch_roads(bbox),
        areas,
    )
    for name, features in (("canals", canals), ("city-wall", walls), ("fields", fields)):
        body = ",\n".join(json.dumps(f, ensure_ascii=False, separators=(",", ":")) for f in features)
        (data / f"{name}.geojson").write_text(f'{{"type":"FeatureCollection","features":[\n{body}\n]}}\n')
        print(f"{name}: {len(features)} features")


if __name__ == "__main__":
    main()
