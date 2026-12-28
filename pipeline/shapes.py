"""Writes public/data/shapes.bin: real walls and roofs for the map view.

Run with: python3 pipeline/shapes.py
It reads public/data/buildings.geojson, so run build.py first.
See src/map/shapes.ts for the reader of this file.
"""

from __future__ import annotations

import gzip
import json
import math
from pathlib import Path

import numpy as np
import shapely
from pyproj import Transformer
from shapely.geometry import shape as to_geometry

import landmarks
from sources import TO_DUTCH_GRID, fetch_buildings, fetch_neighbourhood, fetch_solids
from street_geometry import (
    BLANK,
    CROWN,
    ROOF,
    Facade,
    Surface,
    building_surfaces,
    cross,
    measure_facade,
    polygons,
    sort_facades,
    triangulate,
)
from transform import is_standing

ROOT = Path(__file__).parent.parent
PLACE = ROOT / "config" / "place.json"
BUILDINGS = ROOT / "public" / "data" / "buildings.geojson"
OUTPUT = ROOT / "public" / "data" / "shapes.bin"

# Steps of 5 cm let a whole neighbourhood of 3 km fit in 16-bit numbers.
STEP_ACROSS = 0.05
STEP_UP = 0.01

# Metres. Floors are drawn between these heights, and slivers of wall stay plain.
LOWEST_STOREY = 2.4
USUAL_STOREY = 3.1
NARROWEST_FACADE = 1.6

# What a surface is. Higher numbers are walls with windows: facade number + FIRST_FACADE.
PLAIN_WALL = 0
ROOF_SURFACE = 1
FIRST_FACADE = 2
# The highest number, far above the number of facades.
CROWN_SURFACE = 0xFFFF
FACADE_SIZE = 7

EARTH_RADIUS = 6378137.0
TO_LNG_LAT = Transformer.from_crs("EPSG:28992", "EPSG:4326", always_xy=True)


def to_local(lng_lat: np.ndarray, origin: tuple[float, float]) -> np.ndarray:
    """Metres east and north of the origin, on the web map's own projection.

    The map stretches everything by the same amount around the origin, so the
    reader only has to scale.
    """
    lng, lat = np.radians(lng_lat).T
    lng0, lat0 = (math.radians(value) for value in origin)
    scale = EARTH_RADIUS * math.cos(lat0)
    north = np.log(np.tan(math.pi / 4 + lat / 2)) - math.log(math.tan(math.pi / 4 + lat0 / 2))
    return np.column_stack([(lng - lng0) * scale, north * scale])


def block(geometry, height: float) -> list[Surface]:
    """A plain block, for a building without a 3DBAG shape. Expects local metres."""
    surfaces = []
    for polygon in polygons(geometry):
        rings = [np.asarray(ring.coords)[:-1, :2] for ring in (polygon.exterior, *polygon.interiors)]
        # Outer ring counter-clockwise and holes clockwise, so walls face out.
        rings = [
            ring if (signed_area(ring) > 0) == (index == 0) else ring[::-1]
            for index, ring in enumerate(rings)
        ]
        roof = [np.column_stack([ring, np.full(len(ring), height)]) for ring in rings]
        up = np.array([0.0, 0.0, 1.0])
        surfaces.append(Surface(np.vstack(roof), triangulate(roof, up), ROOF))
        for ring in rings:
            for a, b in zip(ring, np.roll(ring, -1, axis=0)):
                wall = np.array([[*a, 0], [*b, 0], [*b, height], [*a, height]])
                surfaces.append(Surface(wall, np.array([[0, 1, 2], [0, 2, 3]]), 0))
    return surfaces


def signed_area(ring: np.ndarray) -> float:
    x, y = ring.T
    return float(x @ np.roll(y, -1) - y @ np.roll(x, -1)) / 2


def pack_surface(surface: Surface) -> tuple[np.ndarray, np.ndarray] | None:
    """Whole-number corners and the triangles that still have a size."""
    corners = np.round(surface.vertices / [STEP_ACROSS, STEP_ACROSS, STEP_UP]).astype(np.int64)
    # Nothing shows below the ground.
    corners[:, 2] = np.maximum(corners[:, 2], 0)
    a, b, c = (corners[surface.triangles[:, i]] for i in range(3))
    triangles = surface.triangles[np.any(cross(b - a, c - a) != 0, axis=1)]
    return (corners, triangles) if len(triangles) else None


def window_rows(eaves: float, floors: int | None) -> int:
    """Rows of windows on a wall: the registered floors, if they fit under the roof."""
    most = max(1, int(eaves / LOWEST_STOREY))
    return min(floors or round(eaves / USUAL_STOREY) or 1, most)


def find_windows(owned: list[tuple[int, Facade]], outlines: list) -> None:
    """Marks the walls that stand free. A wall against a neighbour has no windows."""
    sort_facades(owned, outlines, shapely.MultiPolygon())
    for _, facade in owned:
        if facade.kind and facade.width >= NARROWEST_FACADE:
            measure_facade(facade)
        else:
            facade.kind = BLANK
        if facade.eaves < LOWEST_STOREY:
            facade.kind = BLANK


def collect(
    features: list[dict], solids: dict[str, dict], outlines: dict[str, object], origin
) -> tuple[list[tuple[list[Surface], list[Facade]]], int]:
    """Surfaces in local metres and facades on the Dutch grid, and how many are plain blocks."""
    found, blocks = [], 0
    for feature in features:
        props = feature["properties"]
        solid = solids.get(props["id"])
        ground = solid["attributes"].get("b3_h_maaiveld") if solid else None
        surfaces, facades = (
            building_surfaces(solid, ground, simplify=False) if ground is not None else ([], [])
        )
        for surface in surfaces:
            surface.vertices[:, :2] = grid_to_local(surface.vertices[:, :2], origin)
        if not surfaces:
            blocks += 1
            facades = []
            outline = to_geometry(feature["geometry"])
            outline = shapely.transform(outline, lambda points: to_local(points, origin))
            surfaces = block(outline, props["height"])
        elif props["id"] in landmarks.CROWNS:
            size = landmarks.CROWNS[props["id"]]
            surfaces += landmarks.crown(surfaces, size["from"], size["to"])
        found.append((surfaces, facades))

    # Every standing building counts as a neighbour, also just outside the area.
    places = {id_: number for number, id_ in enumerate(outlines)}
    owned = [
        (places.get(feature["properties"]["id"], -1), facade)
        for feature, (_, facades) in zip(features, found)
        for facade in facades
    ]
    find_windows(owned, list(outlines.values()))
    return found, blocks


def grid_to_local(points: np.ndarray, origin) -> np.ndarray:
    return to_local(np.column_stack(TO_LNG_LAT.transform(*points.T)), origin)


def pack_facade(facade: Facade, floors: int | None, origin) -> list[int]:
    """Left end, direction, width, height of the straight part, and rows of windows."""
    left = np.array(facade.corner)
    ends = grid_to_local(np.array([left, left + facade.width * np.array(facade.direction)]), origin)
    direction = (ends[1] - ends[0]) / np.linalg.norm(ends[1] - ends[0])
    return [
        *np.round(ends[0] / STEP_ACROSS).astype(int),
        *np.round(direction * 30000).astype(int),
        round(facade.width / STEP_ACROSS),
        round(facade.eaves / STEP_UP),
        window_rows(facade.eaves, floors),
    ]


def write(path: Path, features: list[dict], buildings: list[list], origin) -> int:
    corners, surfaces, triangles, tops, facades = [], [], [], [], []
    for number, (parts, walls) in enumerate(buildings):
        numbers = {}
        for index, facade in enumerate(walls):
            if facade.kind != BLANK:
                numbers[index] = FIRST_FACADE + len(facades)
                facades.append(pack_facade(facade, features[number]["properties"]["floors"], origin))
        packed = [(part, pack_surface(part)) for part in parts]
        packed = [(part, found) for part, found in packed if found]
        tops.append(max((int(found[0][:, 2].max()) for _, found in packed), default=0))
        for part, (points, faces) in packed:
            corners.append(points)
            triangles.append(faces)
            special = {ROOF: ROOF_SURFACE, CROWN: CROWN_SURFACE}
            kind = special.get(part.facade) or numbers.get(part.facade, PLAIN_WALL)
            surfaces.append((len(points), len(faces), kind, number))

    corners = np.vstack(corners)
    if np.abs(corners).max() > 32767:
        raise ValueError("The neighbourhood is too large for 16-bit corners")
    header = {
        "origin": origin,
        "stepAcross": STEP_ACROSS,
        "stepUp": STEP_UP,
        "ids": [feature["properties"]["id"] for feature in features],
        "tops": tops,
        "counts": {
            "corners": len(corners),
            "surfaces": len(surfaces),
            "triangles": sum(len(faces) for faces in triangles),
            "facades": len(facades),
        },
    }
    text = json.dumps(header, separators=(",", ":")).encode()
    # The numbers after the header must start at an even position.
    text += b" " * (len(text) % 2)
    body = b"".join(
        [
            len(text).to_bytes(4, "little"),
            text,
            # One column after the other compresses better than corner by corner.
            corners.T.astype("<i2").tobytes(),
            np.array(surfaces).T.astype("<u2").tobytes(),
            np.vstack(triangles).astype("<u2").tobytes(),
            np.array(facades, dtype=int).reshape(-1, FACADE_SIZE).astype("<i2").tobytes(),
        ]
    )
    # No time stamp inside, so the same data gives the same file.
    path.write_bytes(gzip.compress(body, 9, mtime=0))
    return len(corners)


def main() -> None:
    place = json.loads(PLACE.read_text("utf-8"))
    features = json.loads(BUILDINGS.read_text("utf-8"))["features"]
    west, south, east, north = place["bbox"]
    origin = (round((west + east) / 2, 6), round((south + north) / 2, 6))
    boundary = to_geometry(fetch_neighbourhood(place["neighbourhoodCode"], place["bbox"]))
    solids = fetch_solids(boundary.bounds)
    outlines = {
        record["properties"]["identificatie"]: shapely.make_valid(
            shapely.transform(
                to_geometry(record["geometry"]),
                lambda points: np.column_stack(TO_DUTCH_GRID.transform(*points.T)),
            )
        )
        for record in fetch_buildings(boundary.bounds)
        if is_standing(record["properties"])
    }
    buildings, blocks = collect(features, solids, outlines, origin)
    corners = write(OUTPUT, features, buildings, origin)
    print(
        f"{len(buildings)} buildings, {blocks} of them as plain blocks, {corners} corners, "
        f"{OUTPUT.stat().st_size / 1e6:.1f} MB in {OUTPUT.relative_to(ROOT)}"
    )


if __name__ == "__main__":
    main()
