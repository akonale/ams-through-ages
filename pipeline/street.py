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
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import box, LineString, MultiPolygon, Polygon
from shapely.geometry import shape as to_geometry
from shapely.ops import unary_union

import landmarks
from sources import (
    TO_DUTCH_GRID,
    fetch_boundary,
    fetch_buildings,
    fetch_ground,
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
# Squares are made in tiles of this size, a few tiles at a time.
TILE = 500
TILE_MARGIN = 40
WORKERS = 4
ORIGIN = 500
# Real neighbours across the border keep the view from ending in nothing.
SURROUNDINGS = 80
# How far visitors may step over the border, and how far they stay from walls.
WALK_MARGIN = 8
WALL_MARGIN = 0.5
WALK_STEP = 0.5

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
    return MultiPolygon([p for p in polygons(cut) if p.area > 0.05])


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


def collect_buildings(bbox, area, tile, walkable, current_year: int) -> tuple[list[dict], list]:
    """The buildings of one tile, and the outlines of everything in and around it."""
    solids = fetch_solids(bbox)
    records = {}
    for record in fetch_buildings(bbox):
        if not is_standing(record["properties"]):
            continue
        outline = on_grid(record["geometry"])
        if area.intersects(outline):
            records[record["properties"]["identificatie"]] = (record["properties"], outline)
    ids = list(records)
    outlines = [records[i][1] for i in ids]
    owned = []

    buildings = []
    for number, (id_, outline) in enumerate(zip(ids, outlines)):
        middle = outline.representative_point()
        # A building belongs to the tile that its middle is in.
        west, south = tile.bounds[:2]
        if not (0 <= middle.x - west < TILE and 0 <= middle.y - south < TILE):
            continue
        if not area.contains(middle):
            continue
        shape = solids.get(id_)
        ground = (shape or {}).get("attributes", {}).get("b3_h_maaiveld")
        if ground is None:
            continue
        surfaces, facades = building_surfaces(shape, ground)
        if not surfaces:
            continue
        for facade in facades:
            measure_facade(facade)
            owned.append((number, facade))
        if id_ in landmarks.CROWNS:
            size = landmarks.CROWNS[id_]
            surfaces += landmarks.crown(surfaces, size["from"], size["to"])
        properties = to_properties(
            records[id_][0], shape["attributes"], current_year, landmarks.YEARS
        )
        buildings.append(
            {
                "properties": properties,
                "middle": (middle.x, middle.y),
                "surfaces": surfaces,
                "facades": facades,
            }
        )
    if owned:
        sort_facades(owned, outlines, walkable)
    return buildings, outlines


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
        limits = np.iinfo(kind)
        if len(whole) and not limits.min <= whole.min() <= whole.max() <= limits.max:
            raise ValueError(f"Too large for {kind} in {path.name}: {whole.min()} to {whole.max()}")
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


def walk_map(walkable, blocked, corner) -> np.ndarray:
    """For every half metre of a tile: may a visitor stand here?"""
    count = round(TILE / WALK_STEP)
    allowed = np.zeros((count, count), dtype=bool)
    free = walkable.difference(blocked.buffer(WALL_MARGIN))
    points = 50
    parts = split(free, *corner, count // points, count // points, points * WALK_STEP)
    for (west, south), part in parts.items():
        column, row = (round((v - c) / WALK_STEP) for v, c in zip((west, south), corner))
        x, y = np.meshgrid(
            west + (np.arange(points) + 0.5) * WALK_STEP,
            south + (np.arange(points) + 0.5) * WALK_STEP,
        )
        shapely.prepare(part)
        allowed[row : row + points, column : column + points] = shapely.contains_xy(part, x, y)
    return allowed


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


@dataclass
class Job:
    """One tile to build. Tiles do not depend on each other, so they run side by side."""

    corner: tuple[int, int]
    origin: tuple[int, int]
    area: shapely.Geometry
    walkable: shapely.Geometry
    today: date


def to_bbox(geometry) -> tuple:
    bounds = TO_DUTCH_GRID.transform_bounds(*geometry.bounds, direction="INVERSE")
    return tuple(round(value, 6) for value in bounds)


def build_tile(job: Job) -> dict:
    """Writes the squares of one tile and returns what the index needs from it."""
    x0, y0 = job.corner
    tile = box(x0, y0, x0 + TILE, y0 + TILE)
    # A margin, so that nothing at the edge depends on where the tiles are cut.
    region = job.area.intersection(tile.buffer(TILE_MARGIN, join_style="mitre"))
    bbox = to_bbox(region)
    ground = collect_ground(bbox, region)
    streets = unary_union([ground[k] for k in ("brick", "asphalt", "parking", "pavement", "deck")])
    buildings, outlines = collect_buildings(bbox, job.area, tile, streets, job.today.year)
    sunk = unary_union([ground[k] for k in ("brick", "asphalt", "parking", "deck")])
    ground["borders"] = {
        "kerb": border(sunk, True),
        # No wall under a bridge, and no railing across the road that leads onto it.
        "quay": keep_beside(border(ground["water"], True), ground["deck"], -0.2, False),
        "rail": keep_beside(border(ground["deck"], False), ground["water"], 0.2, True),
    }
    trees = [
        (p.x, p.y)
        for p in (on_grid(r["geometry"]) for r in fetch_ground("vegetatieobject_punt", bbox))
        if region.contains(p)
    ]

    count = TILE // CELL
    squares = {kind: split(ground[kind], x0, y0, count, count, CELL) for kind in GROUND}
    cells, size = [], 0
    for x in range(x0, x0 + TILE, CELL):
        for y in range(y0, y0 + TILE, CELL):
            if not box(x, y, x + CELL, y + CELL).intersects(job.area):
                continue

            def inside(point):
                return x <= point[0] < x + CELL and y <= point[1] < y + CELL

            local = {kind: squares[kind].get((x, y), Polygon()) for kind in GROUND}
            local["borders"] = ground["borders"]
            name = [(x - job.origin[0]) // CELL, (y - job.origin[1]) // CELL]
            size += write_cell(
                OUTPUT / f"{name[0]}-{name[1]}.bin",
                (x, y),
                [b for b in buildings if inside(b["middle"])],
                local,
                [t for t in trees if inside(t)],
            )
            cells.append(name)
    allowed = walk_map(streets.intersection(job.walkable), unary_union(outlines), job.corner)
    print(f"{x0}, {y0}: {len(buildings)} buildings", flush=True)
    return {"corner": job.corner, "cells": cells, "size": size, "allowed": allowed}


def collect_roads(bbox, walkable, origin) -> list[dict]:
    roads = []
    for record in fetch_roads(bbox):
        line = to_metres(to_geometry(record["geometry"]))
        if record["properties"]["stt_naam"] and line.intersects(walkable):
            roads.append(
                {
                    "name": record["properties"]["stt_naam"],
                    "line": [
                        [round(p[0] - origin[0], 1), round(p[1] - origin[1], 1)]
                        for part in getattr(line, "geoms", [line])
                        for p in LineString(part).simplify(0.3).coords
                    ],
                }
            )
    return roads


def main() -> None:
    place = json.loads(PLACE.read_text("utf-8"))
    boundary = to_metres(fetch_boundary(place))
    area = boundary.buffer(SURROUNDINGS)
    walkable = boundary.buffer(WALK_MARGIN)

    # A round origin, so that squares keep their names when the area grows.
    west, south = (math.floor(v / ORIGIN) * ORIGIN for v in area.bounds[:2])
    columns, rows = (math.ceil((v - o) / TILE) for v, o in zip(area.bounds[2:], (west, south)))
    corners = [(west + c * TILE, south + r * TILE) for c in range(columns) for r in range(rows)]
    jobs = [
        Job(corner, (west, south), area, walkable, date.today())
        for corner in corners
        if box(*corner, corner[0] + TILE, corner[1] + TILE).intersects(area)
    ]
    shutil.rmtree(OUTPUT, ignore_errors=True)
    OUTPUT.mkdir(parents=True)
    with ProcessPoolExecutor(WORKERS) as pool:
        tiles = list(pool.map(build_tile, jobs))

    per_tile = round(TILE / WALK_STEP)
    allowed = np.zeros((rows * per_tile, columns * per_tile), dtype=bool)
    for tile in tiles:
        column, row = (round((v - o) / WALK_STEP) for v, o in zip(tile["corner"], (west, south)))
        allowed[row : row + per_tile, column : column + per_tile] = tile["allowed"]
    bits = np.packbits(allowed, axis=1, bitorder="little").tobytes()
    (OUTPUT / "walk.bin").write_bytes(gzip.compress(bits, 9, mtime=0))

    bbox = to_bbox(area)
    cells = sorted(cell for tile in tiles for cell in tile["cells"])
    index = {
        "cellSize": CELL,
        "cells": cells,
        "walk": {"step": WALK_STEP, "columns": allowed.shape[1], "rows": allowed.shape[0]},
        "toLocal": to_grid_matrix((west, south), bbox),
        "roads": collect_roads(bbox, walkable, (west, south)),
    }
    (OUTPUT / "index.json").write_text(
        json.dumps(index, separators=(",", ":"), ensure_ascii=False) + "\n", "utf-8"
    )
    print(f"{len(cells)} squares, {sum(tile['size'] for tile in tiles) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
