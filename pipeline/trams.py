"""Builds public/data/trams.json: every tram line on the map, year by year.

The routes, years and colours come from config/trams.json, where each one names its
source. A route is a list of pieces of track (tram_tracks.py). Every line gets a lane
next to the other lines of those years, and is written piece by piece, so a change in
one street does not repeat the rest of the line.
"""

from __future__ import annotations

import json
from collections import defaultdict
from datetime import date
from functools import cmp_to_key
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, Point
from shapely.ops import substring

from canals import TO_LNG_LAT, to_grid
from sources import fetch_ground, fetch_roads
from tram_tracks import SIGNED, TRACKS, rough_pieces

ROOT = Path(__file__).parent.parent
MARGIN = 0.006

STEP = 4
# Metres. A tram is 2.4 m wide; a little more keeps the colours readable from above.
RIBBON = 3.2
PITCH = 3.9
SMOOTH = 7
# Closer to a junction than this, the curves of other lines blur the picture.
JUNCTION_REACH = 32
# Between the lanes and the houses on both sides together. Lanes in a narrow street are thinner.
SIDEWALK = 1.5
THINNEST = 0.45
# Steps in a degree. The page divides by the same number (src/data/trams.ts).
STEPS = 400_000
CORNER_TOLERANCE = 0.3


def resample(line: LineString, step: float = STEP) -> np.ndarray:
    count = max(2, round(line.length / step) + 1)
    return shapely.get_coordinates(line.interpolate(np.linspace(0, line.length, count)))


def normals(points: np.ndarray) -> np.ndarray:
    """Unit vectors pointing to the right of the direction of travel."""
    along = np.gradient(points, axis=0)
    along /= np.linalg.norm(along, axis=1)[:, None]
    return np.column_stack([along[:, 1], -along[:, 0]])


def smooth(points: np.ndarray, metres: float) -> np.ndarray:
    """Rounds the corners. The two ends stay where they are."""
    size = int(3 * metres / STEP)
    weights = np.exp(-0.5 * (np.arange(-size, size + 1) * STEP / metres) ** 2)
    weights /= weights.sum()
    before = 2 * points[0] - points[size:0:-1]
    after = 2 * points[-1] - points[-2 : -size - 2 : -1]
    padded = np.vstack([before, points, after])
    return np.column_stack([np.convolve(padded[:, i], weights, "valid") for i in (0, 1)])


def middle_of_tracks(rough: list[tuple[float, float]], rails) -> np.ndarray:
    """Moves a rough line to the middle between the two tracks."""
    points = resample(LineString(rough))
    for reach in (16, 8):
        across = normals(points)
        travelled = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))])
        known, shift = [], []
        for at, point, side in zip(travelled, points, across):
            if min(at, travelled[-1] - at) < min(JUNCTION_REACH, travelled[-1] / 3):
                continue
            crossing = LineString([point - side * reach, point + side * reach]).intersection(rails)
            found = sorted((shapely.get_coordinates(crossing) - point) @ side)
            # Two tracks side by side, and nothing else.
            if len(found) == 2 and 2 < found[1] - found[0] < 6:
                known.append(at)
                shift.append((found[0] + found[1]) / 2)
        if known:
            points = points + across * np.interp(travelled, known, shift)[:, None]
    return resample(LineString(points))


def year_of(day: str) -> float:
    """2004-07-01 becomes 2004.5."""
    moment = date.fromisoformat(day)
    first = date(moment.year, 1, 1)
    return round(moment.year + (moment - first).days / (date(moment.year + 1, 1, 1) - first).days, 3)


def oriented(route: list[str], pieces: dict[str, np.ndarray]) -> list[tuple[str, bool]]:
    """Each piece of a route, and whether it is travelled backwards."""
    def gap(a, b) -> float:
        return float(np.linalg.norm(np.array(a) - b))

    result = []
    for i, name in enumerate(route):
        own = pieces[name]
        if i:
            previous, back = result[-1]
            end = pieces[previous][0 if back else -1]
            result.append((name, gap(end, own[0]) > gap(end, own[-1])))
        elif len(route) > 1:
            following = pieces[route[1]]
            to_next = [min(gap(tip, following[0]), gap(tip, following[-1])) for tip in (own[0], own[-1])]
            result.append((name, to_next[0] < to_next[1]))
        else:
            result.append((name, False))
    return result


def heading(name: str, back: bool, pieces, leaving: bool) -> np.ndarray:
    """The direction in which a piece is entered, or left at its end."""
    points = pieces[name][::-1] if back else pieces[name]
    far = min(len(points) - 1, 15)  # points, so 60 m
    step = points[-1] - points[-1 - far] if leaving else points[far] - points[0]
    return step / np.linalg.norm(step)


def side_at_end(a: list, i: int, b: list, j: int, pieces) -> tuple[str, float]:
    """Follows two routes from a piece they share to where they part. Gives the last
    piece they share, and how much further right the first one goes. 0 when they do not part."""
    while i + 1 < len(a) and j + 1 < len(b) and a[i + 1] == b[j + 1]:
        i, j = i + 1, j + 1
    into = heading(*a[i], pieces, leaving=True)

    def bend(way: list, at: int) -> float | None:
        if at + 1 == len(way):
            return None
        out = heading(*way[at + 1], pieces, leaving=False)
        return float(np.arctan2(into[1] * out[0] - into[0] * out[1], into @ out))

    first, second = bend(a, i), bend(b, j)
    # A line that ends here stays where it would have gone straight on.
    return a[i][0], 0.0 if first == second else (first or 0.0) - (second or 0.0)


def turned(way: list) -> list:
    return [(name, not back) for name, back in reversed(way)]


def compare(a: list, b: list, name: str, pieces) -> float:
    """Above 0 when route a belongs further to the right on this piece than route b."""
    a = next(way for way in (a, turned(a)) if (name, False) in way)
    b = next(way for way in (b, turned(b)) if (name, False) in way)
    ahead = side_at_end(a, a.index((name, False)), b, b.index((name, False)), pieces)
    a, b = turned(a), turned(b)
    end, right = side_at_end(a, a.index((name, True)), b, b.index((name, True)), pieces)
    behind = (end, -right)
    # Both ends can ask for something else. Always listening to the same one keeps
    # two lines from changing places halfway.
    parting = [found for found in sorted((ahead, behind)) if abs(found[1]) > 0.05]
    return parting[0][1] if parting else 0.0


def lanes(running: list[int], ways, order, pieces, room: dict[str, float]):
    """For every run on every piece: metres to the right of the middle, and its width."""
    here = defaultdict(list)
    for i in running:
        for name, _ in ways[i]:
            here[name].append(i)
    result = {}
    for name, runs in here.items():
        runs.sort(key=lambda i: order[i])
        runs.sort(key=cmp_to_key(lambda i, j: compare(ways[i], ways[j], name, pieces)))
        pitch = PITCH * max(THINNEST, min(1, room.get(name, np.inf) / (len(runs) * PITCH)))
        for lane, i in enumerate(runs):
            offset = (lane - (len(runs) - 1) / 2) * pitch
            result[i, name] = (round(offset, 2), round(RIBBON * pitch / PITCH, 2))
    return result


def path(way, offsets: list[float], pieces) -> np.ndarray:
    """The middle of one line's own lane, along these pieces."""
    parts = []
    for (name, back), offset in zip(way, offsets):
        moved = pieces[name] + normals(pieces[name]) * offset
        parts.append(moved[::-1] if back else moved)
    for i in range(len(parts) - 1):
        # Leave room for the curve, or it would fold back on itself.
        cut = max(1, min(3, len(parts[i]) // 3))
        parts[i] = parts[i][:-cut]
        cut = max(1, min(3, len(parts[i + 1]) // 3))
        parts[i + 1] = parts[i + 1][cut:]
    return smooth(resample(LineString(np.vstack(parts))), SMOOTH)


def piece_of_path(way, at: int, offsets: list[float], pieces) -> np.ndarray:
    """The lane on one piece, with the curves to the pieces before and after it."""
    first, last = max(0, at - 1), min(len(way), at + 2)
    line = LineString(path(way[first:last], offsets[first:last], pieces))

    def tip(i: int, last_one: bool) -> np.ndarray:
        name, back = way[i]
        return pieces[name][-1 if back != last_one else 0]

    def joint(i: int) -> float:
        """Where two pieces meet. Both take the same spot, so no gap shows between them."""
        return line.project(Point((tip(i, True) + tip(i + 1, False)) / 2))

    start = joint(at - 1) if first < at else 0
    end = joint(at) if last > at + 1 else line.length
    return shapely.get_coordinates(substring(line, start, end))


def free_width(points: np.ndarray, houses: shapely.STRtree) -> float:
    """Metres between the houses along a piece, where it is narrow."""
    _, far = houses.query_nearest(shapely.points(points[2:-2]), return_distance=True, all_matches=False)
    return float(np.percentile(far, 25)) * 2 - SIDEWALK


def to_steps(points: np.ndarray) -> np.ndarray:
    lng, lat = TO_LNG_LAT.transform(points[:, 0], points[:, 1])
    return np.round(np.column_stack([lng, lat]) * STEPS).astype(int)


def packed(points: np.ndarray) -> list[int]:
    """The first corner, and then the steps from each corner to the next."""
    corners = to_steps(shapely.get_coordinates(LineString(points).simplify(CORNER_TOLERANCE)))
    return np.diff(corners, axis=0, prepend=0).ravel().tolist()


def colour_at(colours: dict, line: str, year: float) -> dict:
    """The line colour in that year, or an empty one when it had none or none was found."""
    current: dict = {}
    for entry in colours.get(line, []):
        if year_of(entry["from"]) <= year:
            current = {key: entry[key] for key in ("sign", "square", "split", "islands") if key in entry}
    return current


def build(config: dict, pieces: dict[str, np.ndarray], room: dict[str, float] | None = None) -> list[dict]:
    runs, colours = config["runs"], config["colours"]
    starts = [year_of(run["from"]) for run in runs]
    ends = [year_of(run["to"]) if run["to"] else None for run in runs]
    ways = [oriented(run["route"], pieces) for run in runs]
    names = list(dict.fromkeys(run["line"] for run in runs))
    order = [names.index(run["line"]) for run in runs]
    changes = sorted(
        {*starts, *(e for e in ends if e)}
        | {year_of(c["from"]) for entries in colours.values() for c in entries if year_of(c["from"]) > min(starts)}
    )

    # What is on the map now: key -> when it came. And all the times it was there.
    shown: dict[tuple, float] = {}
    during = defaultdict(list)

    for year in changes:
        running = [i for i in range(len(runs)) if starts[i] <= year and (ends[i] is None or ends[i] > year)]
        lane = lanes(running, ways, order, pieces, room or {})
        # Tracks that wait for their trams to come back have no colour.
        look = {
            i: {"closed": True} if runs[i].get("closed") else colour_at(colours, runs[i]["line"], year)
            for i in running
        }
        now = set()
        for i in running:
            for at, (name, _) in enumerate(ways[i]):
                # Only the neighbours matter for the curves, so the rest of a line can
                # change without a new copy of this piece.
                first, last = max(0, at - 1), at + 2
                near = tuple(ways[i][first:last])
                offsets = tuple(lane[i, n][0] for n, _ in near)
                now.add(("line", runs[i]["line"], json.dumps(look[i]), lane[i, name][1], near, at - first, offsets))
        for piece in SIGNED:
            here = sorted((i for i in running if (i, piece) in lane), key=lambda i: order[i])
            if here:
                now.add(("sign", piece, tuple(json.dumps({"line": runs[i]["line"], **look[i]}) for i in here)))
        for key in sorted(set(shown) - now, key=str):
            during[key].append([shown.pop(key), year])
        for key in now:
            shown.setdefault(key, year)
    for key, since in shown.items():
        during[key].append([since, None])

    # Copies of the same place next to each other make the file a quarter smaller to send.
    features = [feature(key, times, pieces) for key, times in sorted(during.items(), key=str)]
    return sorted(features, key=lambda f: (f["kind"], f.get("path", f.get("at"))[:2]))


def feature(key: tuple, times: list, pieces) -> dict:
    kind, *rest = key
    if kind == "sign":
        piece, lines = rest
        points, near = pieces[piece], SIGNED[piece]
        at = points[np.argmin(np.linalg.norm(points - near, axis=1))] if near else points[len(points) // 2]
        return {
            "kind": kind,
            "piece": piece,
            "lines": [json.loads(line) for line in lines],
            "during": times,
            "at": to_steps(at[None])[0].tolist(),
        }
    line, colour, width, way, at, offsets = rest
    points = piece_of_path(way, at, list(offsets), pieces)
    return {"kind": kind, "line": line, "width": width, **json.loads(colour), "during": times, "path": packed(points)}


def main() -> None:
    config = json.loads((ROOT / "config/trams.json").read_text())
    west, south, east, north = json.loads((ROOT / "config/place.json").read_text())["bbox"]
    box = (west - MARGIN, south - MARGIN, east + MARGIN, north + MARGIN)
    rails = [to_grid(f["geometry"]) for f in fetch_ground("spoor", box) if f["properties"]["functie"] == "tram"]
    roads = [to_grid(f["geometry"]) for f in fetch_roads(box)]
    tracks = shapely.union_all(rails)
    pieces = {
        name: middle_of_tracks(rough, tracks) if name in TRACKS else resample(LineString(rough))
        for name, rough in rough_pieces(rails, roads).items()
    }
    buildings = json.loads((ROOT / "public/data/buildings.geojson").read_text())["features"]
    houses = shapely.STRtree([to_grid(b["geometry"]) for b in buildings])
    room = {name: free_width(points, houses) for name, points in pieces.items()}
    features = build(config, pieces, room)
    body = ",\n".join(json.dumps(f, ensure_ascii=False, separators=(",", ":")) for f in features)
    target = ROOT / "public/data/trams.json"
    target.write_text(f"[\n{body}\n]\n")
    print(f"trams: {len(features)} features, {target.stat().st_size // 1024} kB")


if __name__ == "__main__":
    main()
