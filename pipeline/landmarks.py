"""The landmarks in config/landmarks.json, as far as the pipeline needs them."""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

from street_geometry import CROWN, Surface

LANDMARKS = json.loads(
    (Path(__file__).parent.parent / "config" / "landmarks.json").read_text("utf-8")
)
# Landmarks stay in the data when they stand just across the border.
IDS = {id_ for landmark in LANDMARKS for id_ in landmark["ids"]}
# Years that a source corrects, because the register has another building's year.
YEARS = {id_: mark["year"] for mark in LANDMARKS if "year" in mark for id_ in mark["ids"]}
CROWNS = {id_: mark["crown"] for mark in LANDMARKS if "crown" in mark for id_ in mark["ids"]}

SIDES = 12
# Radius in metres at a share of the way up. Drawn by eye, not measured.
OUTLINE = [(0, 2.4), (0.32, 2.4), (0.36, 3.0), (0.52, 3.3), (0.68, 2.7), (0.8, 1.3), (0.86, 0.5), (1, 0.15)]


def crown(surfaces: list[Surface], bottom: float, top: float) -> list[Surface]:
    """The crown on a tower, which the laser scan behind 3DBAG misses.

    Its height comes from a source. It stands in the middle of the highest
    measured part.
    """
    corners = np.vstack([surface.vertices for surface in surfaces])
    highest = corners[corners[:, 2] >= bottom - 0.5]
    middle = (highest[:, :2].min(axis=0) + highest[:, :2].max(axis=0)) / 2
    turns = np.arange(SIDES) / SIDES * 2 * math.pi
    circle = np.column_stack([np.cos(turns), np.sin(turns)])
    rings = [
        np.column_stack([middle + circle * radius, np.full(SIDES, bottom + share * (top - bottom))])
        for share, radius in OUTLINE
    ]
    return [
        Surface(
            np.array([low[i], low[(i + 1) % SIDES], high[(i + 1) % SIDES], high[i]]),
            np.array([[0, 1, 2], [0, 2, 3]]),
            CROWN,
        )
        for low, high in zip(rings, rings[1:])
        for i in range(SIDES)
    ]
