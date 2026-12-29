"""Builds public/data/ships.json: the routes of the ships, with room on both sides.

The routes in config/ships.json are a few points each. In a canal, the route is
moved to the middle of the water. Every route is checked against the water of the
years in which ships sail there. Run it after canals.py.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString
from shapely.ops import nearest_points

from canals import to_grid
from sources import TO_DUTCH_GRID, TO_LNG_LAT

ROOT = Path(__file__).parent.parent
STEP = 8
# Furthest bank to look for, from the middle of a canal.
REACH = 80
# Gaps up to twice this are closed. Canals are cut at some bridges, where a boat can pass.
GAP = {"canal": 8, "open": 0.5}
SMOOTH = 5
# No route comes closer to the bank than this, in metres.
MIN_ROOM = 4


def resample(line: LineString) -> np.ndarray:
    count = max(2, round(line.length / STEP) + 1)
    return np.array([line.interpolate(t, normalized=True).coords[0] for t in np.linspace(0, 1, count)])


def smooth(points: np.ndarray, times: int) -> np.ndarray:
    points = points.copy()
    for _ in range(times):
        points[1:-1] = (points[:-2] + 2 * points[1:-1] + points[2:]) / 4
    return points


def to_middle(points: np.ndarray, water) -> np.ndarray:
    """Moves each point to halfway between the banks beside it."""
    ahead = np.gradient(points, axis=0)
    across = np.column_stack([-ahead[:, 1], ahead[:, 0]])
    across /= np.linalg.norm(across, axis=1)[:, None]
    moved = []
    for point, side in zip(points, across):
        if not water.contains(shapely.Point(point)):
            point = np.array(nearest_points(water, shapely.Point(point))[0].coords[0])
        cut = LineString([point - side * REACH, point + side * REACH]).intersection(water)
        parts = [p for p in shapely.get_parts(cut) if p.geom_type == "LineString" and p.length > 1]
        if parts:
            here = min(parts, key=lambda p: p.distance(shapely.Point(point)))
            point = np.array(here.interpolate(0.5, normalized=True).coords[0])
        moved.append(point)
    return np.array(moved)


def water_between(features: list[tuple], near, gap: float, start: int, until: int | None):
    """The water that is there in all of these years."""
    there = [
        surface
        for f, surface in features
        if surface.intersects(near)
        and (f["properties"]["dug"] or 0) <= start
        and (f["properties"]["filled"] is None or (until is not None and until <= f["properties"]["filled"]))
    ]
    return shapely.union_all(there).buffer(gap).buffer(-gap)


def main() -> None:
    config = json.loads((ROOT / "config/ships.json").read_text())
    features = json.loads((ROOT / "public/data/canals.geojson").read_text())["features"]
    features = [(f, to_grid(f["geometry"])) for f in features]
    routes, problems = {}, []
    for name, route in config["routes"].items():
        line = LineString(np.column_stack(TO_DUTCH_GRID.transform(*np.array(route["via"]).T)))
        gap = GAP["canal" if route.get("canal") else "open"]
        waters = [
            water_between(features, line.buffer(2 * REACH), gap, s["from"], s["until"])
            for s in config["ships"]
            if s["route"] == name
        ]
        always = waters[0]
        for water in waters[1:]:
            always = always.intersection(water)
        points = smooth(resample(line), 2 if route.get("canal") else 60)
        if route.get("canal"):
            for _ in range(4):
                points = smooth(to_middle(points, always), SMOOTH)
                points = resample(LineString(points))
        bank = always.boundary
        room = min(
            bank.distance(p) if always.contains(p) else 0 for p in map(shapely.Point, points)
        )
        print(f"{name}: {LineString(points).length:.0f} m, {room:.1f} m to the bank")
        if room < MIN_ROOM:
            worst = [p for p in points if not always.buffer(-MIN_ROOM).contains(shapely.Point(p))]
            places = [TO_LNG_LAT.transform(*w) for w in (worst[0], worst[-1])]
            problems.append(f"{name} is too close to the bank from {places[0]} to {places[1]}")
        # The path drops points on straight water.
        path = np.array(LineString(points).simplify(0.3).coords)
        routes[name] = {
            "room": round(room, 1),
            "path": np.round(np.column_stack(TO_LNG_LAT.transform(*path.T)), 6).tolist(),
        }
    if problems:
        raise SystemExit("\n".join(problems))
    ships = [{k: v for k, v in s.items() if k not in ("source", "estimated")} for s in config["ships"]]
    out = {"routes": routes, "ships": ships}
    (ROOT / "public/data/ships.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
