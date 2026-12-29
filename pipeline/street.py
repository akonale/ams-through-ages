"""Builds public/data/street/ for the street view, from open data.

Run with: python3 pipeline/street.py
The neighbourhood is cut into squares, so a visitor only loads what is near.
See src/street/cell.ts for the reader of these files.
"""

from __future__ import annotations

import gzip
import json
import math
import shutil
from datetime import date
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Polygon, box
from shapely.geometry import shape as to_geometry
from shapely.ops import unary_union

import landmarks
from sources import (
    TO_DUTCH_GRID,
    fetch_buildings,
    fetch_ground,
    fetch_neighbourhoods,
    fetch_roads,
    fetch_solids,
)
from street_geometry import (
    border,
    building_surfaces,
    clip_lines,
    flat_mesh,
    keep_beside,
    measure_facade,
    polygons,
    sort_facades,
    split,
)
from transform import is_standing, to_properties

ROOT = Path(__file__).parent.parent
PLACE = ROOT / "config" / "place.json"
OUTPUT = ROOT / "public" / "data" / "street"

CELL = 100
# Real neighbours across the border keep the view from ending in nothing.
SURROUNDINGS = 80
# How far visitors may step over the border, and how far they stay from walls.
WALK_MARGIN = 8
WALL_MARGIN = 0.5
WALK_STEP = 0.5
SIMPLIFY = 0.04

# Ground kinds, in the order of src/street/cell.ts.
GROUND = ["plot", "brick", "asphalt", "pavement", "parking", "yard", "green", "water", "deck"]


def to_metres(geometry):
    return shapely.transform(
        geometry, lambda p: np.column_stack(TO_DUTCH_GRID.transform(p[:, 0], p[:, 1]))
    )


def on_grid(geometry: dict):
    return shapely.make_valid(to_metres(to_geometry(geometry)))


def collect_ground(bbox, area) -> dict[str, shapely.Geometry]:
    """BGT ground, sorted into the few kinds the street view draws. No overlaps."""
    found: dict[str, list] = {kind: [] for kind in [*GROUND, "raised"]}
    for collection in ("wegdeel", "ondersteunendwegdeel", "onbegroeidterreindeel", "begroeidterreindeel"):
        for record in fetch_ground(collection, bbox):
            info, geometry = record["properties"], on_grid(record["geometry"])
            kind = ground_kind(collection, info.get("functie") or "", info["fysiek_voorkomen"])
            level = info["relatieve_hoogteligging"]
            if level < 0:
                continue
            found["raised" if level > 0 else kind].append((kind, geometry))
    water = unary_union([on_grid(r["geometry"]) for r in fetch_ground("waterdeel", bbox)])

    merged: dict[str, shapely.Geometry] = {}
    # A bridge is a raised road over water. Elsewhere raised roads are plain ground.
    raised = unary_union([geometry for _, geometry in found["raised"]])
    merged["deck"] = tidy(raised.intersection(water).buffer(0.05), area)
    taken = merged["deck"]
    merged["water"] = tidy(water.intersection(area).difference(taken), area)
    taken = unary_union([taken, merged["water"]])
    for kind in ("brick", "asphalt", "parking", "pavement", "green", "yard"):
        raised_same = [geometry for k, geometry in found["raised"] if k == kind]
        whole = unary_union([geometry for _, geometry in found[kind]] + raised_same)
        merged[kind] = tidy(whole.difference(taken), area)
        taken = unary_union([taken, merged[kind]])
    merged["plot"] = tidy(area.difference(taken), area)
    return merged


def tidy(geometry, area):
    cut = shapely.set_precision(geometry.intersection(area), 0.01)
    return shapely.multipolygons([p for p in polygons(cut) if p.area > 0.05])


def ground_kind(collection: str, use: str, surface: str) -> str:
    if collection == "begroeidterreindeel" or surface in ("groenvoorziening", "onverhard"):
        return "green"
    if collection == "onbegroeidterreindeel":
        return "yard" if surface in ("erf", "zand", "half verhard") else "pavement"
    if use == "parkeervlak":
        return "parking"
    if use.startswith("voetpad") or use in ("voetgangersgebied", "berm", "verkeerseiland", "inrit"):
        return "pavement"
    return "asphalt" if surface == "gesloten verharding" else "brick"


def collect_buildings(bbox, area, walkable, current_year: int) -> list[dict]:
    solids = fetch_solids(bbox)
    records = {}
    for record in fetch_buildings(bbox):
        if not is_standing(record["properties"]):
            continue
        outline = on_grid(record["geometry"])
        if area.contains(outline.representative_point()):
            records[record["properties"]["identificatie"]] = (record["properties"], outline)
    ids = list(records)
    outlines = [records[i][1] for i in ids]
    owned = []

    buildings = []
    missing = 0
    for number, (id_, outline) in enumerate(zip(ids, outlines)):
        shape = solids.get(id_)
        ground = (shape or {}).get("attributes", {}).get("b3_h_maaiveld")
        if ground is None:
            missing += 1
            continue
        surfaces, facades = building_surfaces(shape, ground)
        if not surfaces:
            missing += 1
            continue
        for facade in facades:
            measure_facade(facade)
            owned.append((number, facade))
        properties = to_properties(
            records[id_][0], shape["attributes"], current_year, landmarks.YEARS
        )
        middle = outline.representative_point()
        buildings.append(
            {
                "properties": properties,
                "middle": (middle.x, middle.y),
                "surfaces": surfaces,
                "facades": facades,
            }
        )
    sort_facades(owned, outlines, walkable)
    print(f"{len(buildings)} buildings, {missing} without a usable shape")
    return buildings


def write_cell(path: Path, origin, buildings, ground, trees) -> int:
    """One square: a JSON header, then plain number arrays, compressed together."""
    header = {"buildings": [], "ground": [], "edges": {}, "trees": 0}
    corners, sizes, triangles, facades = [], [], [], []
    for index, building in enumerate(buildings):
        properties = building["properties"]
        height = max(s.vertices[:, 2].max() for s in building["surfaces"])
        header["buildings"].append(
            {
                **{k: properties[k] for k in ("id", "year", "height", "heightEstimated", "floors", "roof", "use")},
                "top": round(float(height), 2),
            }
        )
        first = len(facades)
        for facade in building["facades"]:
            start = facade.corner
            facades.append(
                [
                    index,
                    facade.kind,
                    round((start[0] - origin[0]) * 100),
                    round((start[1] - origin[1]) * 100),
                    round(facade.direction[0] * 30000),
                    round(facade.direction[1] * 30000),
                    round(facade.width * 100),
                    round(facade.eaves * 100),
                    round(facade.top * 100),
                ]
            )
        for surface in building["surfaces"]:
            wall = surface.facade < 0xFFFF
            corners.append((surface.vertices - [*origin, 0]) * 100)
            sizes.append(
                [len(surface.vertices), len(surface.triangles), first + surface.facade if wall else -1, index]
            )
            triangles.append(surface.triangles)

    flat_points, flat_triangles = [], []
    square = box(*origin, origin[0] + CELL, origin[1] + CELL)
    for kind, name in enumerate(GROUND):
        points, faces = flat_mesh(ground[name])
        if not len(faces):
            continue
        header["ground"].append([kind, len(points), len(faces)])
        flat_points.append((points - origin) * 100)
        flat_triangles.append(faces)
    lines = []
    for name, border_lines in ground["borders"].items():
        found = clip_lines(border_lines, square)
        header["edges"][name] = len(found)
        lines.append((found - [*origin, *origin]) * 100)
    header["trees"] = len(trees)

    def pack(parts, kind, width):
        whole = np.vstack(parts) if parts else np.zeros((0, width))
        return np.round(whole).astype(kind).tobytes()

    body = [
        pack(corners, "<i2", 3),
        pack(sizes, "<i2", 4),
        pack(triangles, "<u2", 3),
        pack(facades, "<i2", 9),
        pack(flat_points, "<i2", 2),
        pack(flat_triangles, "<u2", 3),
        pack(lines, "<i2", 4),
        pack([(np.array(trees) - origin) * 100] if trees else [], "<i2", 2),
    ]
    header["counts"] = [len(part) // 2 for part in body]
    text = json.dumps(header, separators=(",", ":"), ensure_ascii=False).encode()
    text += b" " * (-(4 + len(text)) % 4)
    raw = len(text).to_bytes(4, "little") + text + b"".join(body)
    packed = gzip.compress(raw, 9, mtime=0)
    path.write_bytes(packed)
    return len(packed)


def walk_map(walkable, blocked, bounds) -> tuple[list[int], bytes]:
    """One bit per half metre: may a visitor stand here?"""
    west, south, east, north = bounds
    columns = math.ceil((east - west) / WALK_STEP / 8) * 8
    rows = math.ceil((north - south) / WALK_STEP)
    allowed = np.zeros((rows, columns), dtype=bool)
    free = walkable.difference(blocked.buffer(WALL_MARGIN))
    tile = 80
    tiles = split(
        free, west, south, math.ceil(columns / tile), math.ceil(rows / tile), tile * WALK_STEP
    )
    for corner, part in tiles.items():
        column, row = (round((corner[i] - bounds[i]) / WALK_STEP) for i in (0, 1))
        height, width = min(tile, rows - row), min(tile, columns - column)
        x, y = np.meshgrid(
            corner[0] + (np.arange(width) + 0.5) * WALK_STEP,
            corner[1] + (np.arange(height) + 0.5) * WALK_STEP,
        )
        shapely.prepare(part)
        allowed[row : row + height, column : column + width] = shapely.contains_xy(part, x, y)
    return [columns, rows], np.packbits(allowed, axis=1, bitorder="little").tobytes()


def to_grid_matrix(origin, bbox) -> list[float]:
    """Longitude/latitude to local metres as a flat matrix. Good to a few centimetres here."""
    west, south, east, north = bbox
    lng, lat = (v.ravel() for v in np.meshgrid(np.linspace(west, east, 9), np.linspace(south, north, 9)))
    x, y = TO_DUTCH_GRID.transform(lng, lat)
    middle = ((west + east) / 2, (south + north) / 2)
    known = np.column_stack([lng - middle[0], lat - middle[1], np.ones_like(lng)])
    wanted = np.column_stack([x - origin[0], y - origin[1]])
    solved, *_ = np.linalg.lstsq(known, wanted, rcond=None)
    print(f"Largest map error: {np.abs(known @ solved - wanted).max():.2f} m")
    return [*middle, *solved.T.ravel().tolist()]


def main() -> None:
    place = json.loads(PLACE.read_text("utf-8"))
    boundary_lnglat = unary_union(
        list(fetch_neighbourhoods(place["streetView"], place["bbox"]).values())
    )
    boundary = to_metres(boundary_lnglat)
    area = boundary.buffer(SURROUNDINGS)
    bbox = TO_DUTCH_GRID.transform_bounds(*area.bounds, direction="INVERSE")
    bbox = tuple(round(value, 6) for value in bbox)

    ground = collect_ground(bbox, area)
    print("Ground sorted")
    streets = unary_union([ground[k] for k in ("brick", "asphalt", "parking", "pavement", "deck")])
    buildings = collect_buildings(bbox, area, streets, date.today().year)
    outlines = unary_union(
        [on_grid(r["geometry"]) for r in fetch_buildings(bbox) if is_standing(r["properties"])]
    )
    sunk = unary_union([ground[k] for k in ("brick", "asphalt", "parking", "deck")])
    borders = {
        "kerb": border(sunk, True),
        # No wall under a bridge, and no railing across the road that leads onto it.
        "quay": keep_beside(border(ground["water"], True), ground["deck"], -0.2, False),
        "rail": keep_beside(border(ground["deck"], False), ground["water"], 0.2, True),
    }
    trees = [
        (p.x, p.y)
        for p in (on_grid(r["geometry"]) for r in fetch_ground("vegetatieobject_punt", bbox))
        if area.contains(p)
    ]

    west, south = (math.floor(v / CELL) * CELL for v in area.bounds[:2])
    east, north = (math.ceil(v / CELL) * CELL for v in area.bounds[2:])
    shutil.rmtree(OUTPUT, ignore_errors=True)
    OUTPUT.mkdir(parents=True)
    cells, total = [], 0
    size = ((east - west) // CELL, (north - south) // CELL)
    squares = {kind: split(ground[kind], west, south, *size, CELL) for kind in GROUND}
    for x in range(west, east, CELL):
        for y in range(south, north, CELL):
            square = box(x, y, x + CELL, y + CELL)
            if not square.intersects(area):
                continue

            def inside(point):
                return x <= point[0] < x + CELL and y <= point[1] < y + CELL

            local = {kind: squares[kind].get((x, y), Polygon()) for kind in GROUND}
            local["borders"] = borders
            name = [(x - west) // CELL, (y - south) // CELL]
            total += write_cell(
                OUTPUT / f"{name[0]}-{name[1]}.bin",
                (x, y),
                [b for b in buildings if inside(b["middle"])],
                local,
                [t for t in trees if inside(t)],
            )
            cells.append(name)

    walk_bounds = (west, south, east, north)
    size, bits = walk_map(
        streets.intersection(boundary.buffer(WALK_MARGIN)), outlines, walk_bounds
    )
    (OUTPUT / "walk.bin").write_bytes(gzip.compress(bits, 9, mtime=0))
    roads = []
    for record in fetch_roads(bbox):
        line = to_metres(to_geometry(record["geometry"]))
        if record["properties"]["stt_naam"] and line.intersects(boundary.buffer(WALK_MARGIN)):
            roads.append(
                {
                    "name": record["properties"]["stt_naam"],
                    "line": [
                        [round(p[0] - west, 1), round(p[1] - south, 1)]
                        for part in getattr(line, "geoms", [line])
                        for p in LineString(part).simplify(0.3).coords
                    ],
                }
            )
    index = {
        "cellSize": CELL,
        "cells": cells,
        "walk": {"step": WALK_STEP, "columns": size[0], "rows": size[1]},
        "toLocal": to_grid_matrix((west, south), bbox),
        "roads": roads,
    }
    (OUTPUT / "index.json").write_text(
        json.dumps(index, separators=(",", ":"), ensure_ascii=False) + "\n", "utf-8"
    )
    print(f"{len(cells)} squares, {total / 1e6:.1f} MB, {len(trees)} trees, {len(roads)} roads")


if __name__ == "__main__":
    main()
