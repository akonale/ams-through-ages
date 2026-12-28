"""Geometry rules for the street view: walls, roofs, windows and ground.

Everything is in metres on the Dutch grid. Heights are above the ground at
each building, because the street view draws the neighbourhood flat.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import mapbox_earcut as earcut
import numpy as np
import shapely
from shapely import STRtree
from shapely.geometry import MultiPolygon, Polygon
from shapely.geometry.polygon import orient

# What a facade can carry. The numbers are shared with src/street/cell.ts.
BLANK = 0
WINDOWS = 1
FRONT = 2

ROOF = 0xFFFF
"""Facade number of a surface that is not a wall."""
CROWN = 0x10000
"""The same for the crown on a tower, which only the map draws."""

# Pieces of one wall may bend this much and still count as the same facade.
SAME_DIRECTION = math.cos(math.radians(6))
SAME_PLANE = 0.35
SMALLEST_SURFACE = 0.02
NEIGHBOUR_GAP = 0.8
STREET_REACH = 4.0


@dataclass
class Facade:
    """One flat side of a building, possibly made of several pieces."""

    direction: tuple[float, float]
    normal: tuple[float, float]
    offset: float
    start: float
    end: float
    pieces: list[np.ndarray] = field(default_factory=list)
    kind: int = BLANK
    eaves: float = 0
    top: float = 0

    @property
    def width(self) -> float:
        return self.end - self.start

    @property
    def corner(self) -> tuple[float, float]:
        """Its left end, seen from outside."""
        return (
            self.direction[0] * self.start + self.normal[0] * self.offset,
            self.direction[1] * self.start + self.normal[1] * self.offset,
        )


@dataclass
class Surface:
    vertices: np.ndarray
    triangles: np.ndarray
    facade: int


def newell(ring: np.ndarray) -> np.ndarray:
    """Normal of a ring in space; its length is twice the area."""
    return cross(ring, np.roll(ring, -1, axis=0)).sum(axis=0)


def cross(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Like np.cross for lists of 3D vectors, but much faster on short lists."""
    ax, ay, az = a[:, 0], a[:, 1], a[:, 2]
    bx, by, bz = b[:, 0], b[:, 1], b[:, 2]
    return np.stack([ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx], axis=1)


def drop_straight_corners(ring: np.ndarray) -> np.ndarray:
    """Removes corners on a straight edge. 3DBAG has many, where neighbours meet."""
    corners = ring.tolist()
    kept = list(range(len(corners)))
    i = 0
    while len(kept) > 3 and i < len(kept):
        before, here, after = (corners[kept[(i + step) % len(kept)]] for step in (-1, 0, 1))
        if distance_to_line(here, before, after) < 0.015:
            kept.pop(i)
            i = max(0, i - 1)
        else:
            i += 1
    return ring[kept]


def distance_to_line(point: list, a: list, b: list) -> float:
    sx, sy, sz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
    px, py, pz = point[0] - a[0], point[1] - a[1], point[2] - a[2]
    length = math.sqrt(sx * sx + sy * sy + sz * sz)
    if length < 1e-6:
        return math.sqrt(px * px + py * py + pz * pz)
    x, y, z = sy * pz - sz * py, sz * px - sx * pz, sx * py - sy * px
    return math.sqrt(x * x + y * y + z * z) / length


def triangulate(rings: list[np.ndarray], normal: np.ndarray) -> np.ndarray:
    """Triangles of a flat surface with holes, facing along `normal`."""
    corners = np.vstack(rings)
    axis = int(np.argmax(np.abs(normal)))
    flat = np.delete(corners, axis, axis=1)
    ends = np.cumsum([len(ring) for ring in rings]).astype(np.uint32)
    triangles = np.asarray(earcut.triangulate_float64(flat, ends), dtype=np.int64).reshape(-1, 3)
    if len(triangles) == 0:
        return triangles
    a, b, c = (corners[triangles[:, i]] for i in range(3))
    if cross(b - a, c - a).sum(axis=0) @ normal < 0:
        triangles = triangles[:, ::-1]
    return triangles


def building_surfaces(
    item: dict, ground: float, simplify: bool = True
) -> tuple[list[Surface], list[Facade]]:
    """Walls and roofs of one building from its most detailed 3DBAG shape.

    Leaving out needless corners saves space, but opens hairline cracks.
    """
    vertices = item["vertices"]
    surfaces: list[Surface] = []
    facades: list[Facade] = []
    for part in item["parts"]:
        solid = next((g for g in part.get("geometry", []) if g["lod"] == "2.2"), None)
        if not solid:
            continue
        semantics = solid["semantics"]
        for shell, values in zip(solid["boundaries"], semantics["values"]):
            for boundary, value in zip(shell, values):
                kind = semantics["surfaces"][value]["type"]
                if kind == "GroundSurface":
                    continue
                rings = [vertices[ring] for ring in boundary]
                if simplify:
                    rings = [drop_straight_corners(ring) for ring in rings]
                rings = [ring for ring in rings if len(ring) >= 3]
                if not rings:
                    continue
                rings = [ring - [0, 0, ground] for ring in rings]
                normal = newell(rings[0])
                if np.linalg.norm(normal) / 2 < SMALLEST_SURFACE:
                    continue
                triangles = triangulate(rings, normal)
                if len(triangles) == 0:
                    continue
                facade = ROOF
                if kind == "WallSurface":
                    facade = add_to_facade(facades, rings[0], normal)
                surfaces.append(Surface(np.vstack(rings), triangles, facade))
    return surfaces, facades


def add_to_facade(facades: list[Facade], ring: np.ndarray, normal: np.ndarray) -> int:
    """Finds the facade this piece of wall belongs to, or starts one."""
    out = normal[:2] / (np.linalg.norm(normal[:2]) or 1)
    # Seen from outside, "along" runs to the right.
    along = np.array([-out[1], out[0]])
    offset = float((ring[:, :2] @ out).mean())
    reach = ring[:, :2] @ along
    low, high = float(reach.min()), float(reach.max())
    middle = ring[:, :2].mean(axis=0)
    for index, facade in enumerate(facades):
        if np.dot(facade.normal, out) < SAME_DIRECTION:
            continue
        if abs(float(np.dot(facade.normal, middle)) - facade.offset) > SAME_PLANE:
            continue
        along_theirs = ring[:, :2] @ np.array(facade.direction)
        if along_theirs.min() > facade.end + 0.3 or along_theirs.max() < facade.start - 0.3:
            continue
        facade.start = min(facade.start, float(along_theirs.min()))
        facade.end = max(facade.end, float(along_theirs.max()))
        facade.pieces.append(ring)
        return index
    facades.append(Facade(tuple(along), tuple(out), offset, low, high, [ring]))
    return len(facades) - 1


def measure_facade(facade: Facade) -> None:
    """Works out how high the wall goes: its gable, and its straight part below that."""
    heights = np.array(
        [envelope(facade, facade.start + facade.width * step) for step in np.linspace(0.04, 0.96, 13)]
    )
    facade.top = float(heights.max())
    facade.eaves = float(np.sort(heights)[1])


def sort_facades(owned: list[tuple[int, Facade]], outlines: list, streets) -> None:
    """Decides which walls can have windows. `owned` pairs facades with their outline.

    A wall against a neighbour stays blank, a free wall gets windows, and a
    wall next to a public street also gets a front door.
    """
    # A step between two roofs does not reach the ground, so it stays blank.
    owned = [
        (owner, facade)
        for owner, facade in owned
        if min(piece[:, 2].min() for piece in facade.pieces) <= 1.0
    ]
    along = np.array([0.15, 0.35, 0.5, 0.65, 0.85])
    direction = np.array([facade.direction for _, facade in owned])[:, None]
    normal = np.array([facade.normal for _, facade in owned])[:, None]
    plane = np.array([facade.offset for _, facade in owned])[:, None, None]
    start = np.array([facade.start for _, facade in owned])[:, None]
    width = np.array([facade.width for _, facade in owned])[:, None]
    base = direction * (start + width * along)[..., None] + normal * plane

    beside = shapely.points(base + normal * NEIGHBOUR_GAP).ravel()
    owners = np.repeat([owner for owner, _ in owned], len(along))
    points, found = STRtree(outlines).query(beside, predicate="within")
    blocked = np.zeros(len(beside), dtype=bool)
    blocked[points[found != owners[points]]] = True
    free = ~blocked.reshape(-1, len(along))

    shapely.prepare(streets)
    near = np.zeros_like(free)
    for reach in np.arange(0.5, STREET_REACH, 0.5):
        spots = base + normal * reach
        near |= shapely.contains_xy(streets, spots[..., 0], spots[..., 1])
    for (_, facade), open_, street in zip(owned, free.sum(axis=1), (near & free).sum(axis=1)):
        if open_ > len(along) / 2:
            facade.kind = FRONT if street > len(along) / 2 else WINDOWS


def envelope(facade: Facade, along: float) -> float:
    """Top of the wall at one position along it."""
    top = 0.0
    for ring in facade.pieces:
        reach = ring[:, :2] @ np.array(facade.direction)
        for i in range(len(ring)):
            a, b = reach[i - 1], reach[i]
            if min(a, b) <= along <= max(a, b) and abs(b - a) > 1e-6:
                share = (along - a) / (b - a)
                top = max(top, float(ring[i - 1][2] + share * (ring[i][2] - ring[i - 1][2])))
    return top


def polygons(geometry) -> list[Polygon]:
    if geometry.is_empty:
        return []
    if isinstance(geometry, Polygon):
        return [geometry]
    if isinstance(geometry, MultiPolygon):
        return list(geometry.geoms)
    return [p for part in getattr(geometry, "geoms", []) for p in polygons(part)]


def flat_mesh(geometry) -> tuple[np.ndarray, np.ndarray]:
    """Triangles of flat ground, seen from above."""
    points, triangles, base = [], [], 0
    for polygon in polygons(geometry):
        if polygon.area < SMALLEST_SURFACE:
            continue
        rings = [np.asarray(r.coords)[:-1, :2] for r in (polygon.exterior, *polygon.interiors)]
        rings = [np.column_stack([ring, np.zeros(len(ring))]) for ring in rings if len(ring) >= 3]
        found = triangulate(rings, np.array([0.0, 0.0, 1.0]))
        points.append(np.vstack(rings)[:, :2])
        triangles.append(found + base)
        base += len(points[-1])
    if not points:
        return np.zeros((0, 2)), np.zeros((0, 3), dtype=np.int64)
    return np.vstack(points), np.vstack(triangles)


def border(geometry, faces_in: bool) -> np.ndarray:
    """All border lines as x1 y1 x2 y2, with the visible side on the left."""
    found = []
    for polygon in polygons(geometry):
        # Counter-clockwise, so the inside is on the left.
        polygon = orient(polygon, 1.0 if faces_in else -1.0)
        for ring in (polygon.exterior, *polygon.interiors):
            # Bends come as hundreds of tiny steps. One centimetre is close enough.
            corners = np.asarray(ring.simplify(0.01).coords)[:, :2]
            found.append(np.hstack([corners[:-1], corners[1:]]))
    return np.vstack(found) if found else np.zeros((0, 4))


def clip_lines(lines: np.ndarray, square) -> np.ndarray:
    """The parts of the lines inside an upright square (Liang-Barsky)."""
    low, high = np.array(square.bounds[:2]), np.array(square.bounds[2:])
    start, step = lines[:, :2], lines[:, 2:] - lines[:, :2]
    enter, leave = np.zeros(len(lines)), np.ones(len(lines))
    with np.errstate(divide="ignore", invalid="ignore"):
        for axis in (0, 1):
            still = step[:, axis] == 0
            outside = still & ((start[:, axis] < low[axis]) | (start[:, axis] >= high[axis]))
            a = (low[axis] - start[:, axis]) / step[:, axis]
            b = (high[axis] - start[:, axis]) / step[:, axis]
            enter = np.where(still, enter, np.maximum(enter, np.minimum(a, b)))
            leave = np.where(still, leave, np.minimum(leave, np.maximum(a, b)))
            leave = np.where(outside, -1, leave)
    keep = leave > enter
    start, step, enter, leave = start[keep], step[keep], enter[keep, None], leave[keep, None]
    return np.hstack([start + step * enter, start + step * leave])


def keep_beside(lines: np.ndarray, ground, left: float, wanted: bool) -> np.ndarray:
    """Keeps the pieces of the lines that have, or do not have, `ground` on one side."""
    if not len(lines):
        return lines
    pieces = []
    for x1, y1, x2, y2 in lines:
        count = max(1, math.ceil(math.hypot(x2 - x1, y2 - y1) / 2))
        cuts = np.linspace((x1, y1), (x2, y2), count + 1)
        pieces.append(np.hstack([cuts[:-1], cuts[1:]]))
    pieces = np.vstack(pieces)
    step = pieces[:, 2:] - pieces[:, :2]
    length = np.maximum(np.hypot(*step.T), 1e-9)
    side = np.column_stack([-step[:, 1], step[:, 0]]) / length[:, None] * left
    middle = (pieces[:, :2] + pieces[:, 2:]) / 2 + side
    shapely.prepare(ground)
    return pieces[shapely.contains_xy(ground, middle) == wanted]


def split(geometry, west: int, south: int, columns: int, rows: int, size: float) -> dict:
    """Cuts a geometry into squares. Halving again and again beats one long row of cuts."""
    if geometry.is_empty:
        return {}
    if columns == 1 and rows == 1:
        return {(west, south): geometry}
    if columns >= rows:
        half = columns // 2
        parts = [(west, south, half, rows), (west + half * size, south, columns - half, rows)]
    else:
        half = rows // 2
        parts = [(west, south, columns, half), (west, south + half * size, columns, rows - half)]
    found = {}
    for x, y, c, r in parts:
        cut = geometry.intersection(shapely.box(x, y, x + c * size, y + r * size))
        found |= split(cut, x, y, c, r, size)
    return found
