"""Writes public/data/overview.bin: every building in the area, small enough to load at once.

It has all that the page needs to know about a building, and an outline that is a
little rougher than the register's. See src/data/overview.ts for the reader.
"""

from __future__ import annotations

import gzip
import json
import math
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape as to_geometry

from street_geometry import polygons

METRES_PER_DEGREE = 111_320
# Metres. Corners are rounded to a step, and a wiggle smaller than ROUGH goes straight.
STEP = 0.1
ROUGH = 0.2
ID_DIGITS = 16


def to_steps(geometry, origin: tuple[float, float]):
    """Whole steps east and north of the origin."""
    per_lng = METRES_PER_DEGREE * math.cos(math.radians(origin[1]))
    metres = shapely.transform(
        geometry, lambda points: (points - origin) * [per_lng, METRES_PER_DEGREE]
    )
    return shapely.transform(metres.simplify(ROUGH), lambda points: np.round(points / STEP))


def rings_of(geometry, origin) -> list[list[np.ndarray]]:
    """The rings of each polygon, without the closing corner."""
    return [
        [np.asarray(ring.coords)[:-1, :2].astype(int) for ring in (part.exterior, *part.interiors)]
        for part in polygons(to_steps(geometry, origin))
    ]


def write(path: Path, squares: list[tuple], peaks: dict[str, list[float]]) -> None:
    """`squares` has a name, an origin, the buildings and their highest points in metres."""
    features = [feature for _, _, inside, _ in squares for feature in inside]
    props = [feature["properties"] for feature in features]
    tops = [top for *_, square in squares for top in square]
    roofs = sorted({row["roof"] for row in props if row["roof"]})
    uses = sorted({tuple(row["use"]) for row in props})
    origin = squares[len(squares) // 2][1]

    shapes = [rings_of(to_geometry(feature["geometry"]), origin) for feature in features]
    rings = [ring for parts in shapes for part in parts for ring in part]
    corners = np.vstack(rings)
    if np.abs(corners).max() > 32767:
        raise ValueError("The area is too large for 16-bit corners")
    if any(len(row["id"]) != ID_DIGITS for row in props):
        raise ValueError("An id has an unusual length")

    header = {
        "origin": origin,
        "step": STEP,
        "roofs": roofs,
        "uses": uses,
        "peaks": peaks,
        "squares": [[key, *square, len(inside)] for key, square, inside, _ in squares],
        "counts": {
            "buildings": len(features),
            "parts": sum(len(parts) for parts in shapes),
            "rings": len(rings),
            "corners": len(corners),
        },
    }
    text = json.dumps(header, separators=(",", ":")).encode()
    # The numbers after the header must start at a multiple of four.
    text += b" " * (-len(text) % 4)

    def column(values, kind: str) -> bytes:
        return np.array(list(values), dtype=kind).tobytes()

    half = 10 ** (ID_DIGITS // 2)
    body = b"".join(
        [
            len(text).to_bytes(4, "little"),
            text,
            column((int(row["id"]) // half for row in props), "<u4"),
            column((int(row["id"]) % half for row in props), "<u4"),
            column((row["year"] or 0 for row in props), "<u2"),
            column((round(row["height"] * 100) for row in props), "<u2"),
            column((round(top * 100) for top in tops), "<u2"),
            column((len(ring) for ring in rings), "<u2"),
            # Steps from one corner to the next are small numbers, which compress well.
            np.diff(corners, axis=0, prepend=0).T.astype("<i2").tobytes(),
            column((row["heightEstimated"] for row in props), "u1"),
            column((row["floors"] or 0 for row in props), "u1"),
            column((roofs.index(row["roof"]) + 1 if row["roof"] else 0 for row in props), "u1"),
            column((uses.index(tuple(row["use"])) for row in props), "u1"),
            column((len(parts) for parts in shapes), "u1"),
            column((len(part) for parts in shapes for part in parts), "u1"),
        ]
    )
    # No time stamp inside, so the same data gives the same file.
    path.write_bytes(gzip.compress(body, 9, mtime=0))
