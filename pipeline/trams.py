"""Builds public/data/trams.geojson: every tram line through the area, year by year.

The routes, years and colours come from config/trams.json, where each one names its
source. The place of the tracks is today's (BGT), also for lines that are gone. The
Westerstraat has no tracks any more, so that one follows the middle of the street.
"""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString

from canals import TO_LNG_LAT, to_grid
from sources import fetch_ground

ROOT = Path(__file__).parent.parent
MARGIN = 0.004

# Rough middle of each piece of track on the Dutch grid, from node to node. The
# middle pieces are named after the Marnixstraat, from north to south.
JUNCTIONS = {
    "marnixplein": (120390, 487950),
    "westerstraat": (120368, 487888),
    "rozengracht": (120175, 487268),
    "elandsgracht": (120318, 486885),
    "nassaukade": (120308, 487984),
    "plantsoen": (120180, 488009),
}
J = JUNCTIONS
PIECES: dict[str, list[tuple[float, float]]] = {
    "HP": [(120760, 488800), (120690, 488675), (120655, 488595), (120632, 488557), (120600, 488470), J["marnixplein"]],
    "MA": [J["marnixplein"], J["westerstraat"]],
    "MB": [J["westerstraat"], (120230, 487530), (120210, 487480), (120180, 487310), J["rozengracht"]],
    "MC": [J["rozengracht"], (120270, 487030), J["elandsgracht"]],
    "MD": [J["elandsgracht"], (120430, 486640), (120465, 486510), (120490, 486440), (120575, 486345)],
    "RW": [(119850, 487148), J["rozengracht"]],
    "RE": [J["rozengracht"], (120660, 487466), (120690, 487474), (120815, 487467), (120890, 487415), (121000, 487390), (121160, 487373)],
    "E": [(119930, 486728), J["elandsgracht"]],
    "NM": [J["nassaukade"], J["marnixplein"]],
    "FN": [J["plantsoen"], (120225, 488022), J["nassaukade"]],
    "F": [(119850, 487262), (120135, 487950), (120152, 487995), J["plantsoen"]],
    "NK": [(120130, 488625), (120390, 488375), (120410, 488280), (120395, 488215), J["nassaukade"]],
    "W": [J["westerstraat"], (120425, 487880), (120550, 487915), (120790, 487985), (120898, 488016)],
}
# Pieces without tracks today.
NO_TRACKS = {"W"}
# Where a stop sign with the numbers of the lines stands. The other pieces lie in the mist.
SIGNED = ("HP", "MB", "MC", "MD", "RE", "W")
SIGN_NEAR = {"RE": (120590, 487437), "HP": (120520, 488275)}

STEP = 4
# Metres. A tram is 2.4 m wide; a little more keeps the colours readable from above.
RIBBON = 3.2
PITCH = 3.9
SMOOTH = 7
# Closer to a junction than this, the curves of other lines blur the picture.
JUNCTION_REACH = 32
CORNER_TOLERANCE = 0.1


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


def turns(way: list[tuple[str, bool]], pieces: dict[str, np.ndarray]) -> dict[str, float]:
    """For each piece, on which side of it the line leaves: above 0 is the right side
    of the piece's own direction. Lines that turn right belong on the right."""
    sides = {name: 0.0 for name, _ in way}
    far = 15  # points, so 60 m
    for (a, a_back), (b, b_back) in zip(way, way[1:]):
        first = pieces[a][::-1] if a_back else pieces[a]
        second = pieces[b][::-1] if b_back else pieces[b]
        into = first[-1] - first[max(0, len(first) - far)]
        out = second[min(len(second) - 1, far)] - second[0]
        right = into[1] * out[0] - into[0] * out[1]
        amount = float(right / np.linalg.norm(into) / np.linalg.norm(out))
        if abs(amount) < 0.4:
            continue
        sides[a] += -amount if a_back else amount
        sides[b] += -amount if b_back else amount
    return sides


def lanes(running: list[int], ways, sides, order, pieces) -> dict[tuple[int, str], float]:
    """Metres to the right of the middle, for every run on every piece."""
    result = {}
    for name in pieces:
        here = [i for i in running if any(piece == name for piece, _ in ways[i])]
        here.sort(key=lambda i: (round(sides[i][name], 1), order[i]))
        for lane, i in enumerate(here):
            result[i, name] = (lane - (len(here) - 1) / 2) * PITCH
    return result


def path(way, offsets: dict[str, float], pieces) -> np.ndarray:
    """The middle of one line's own lane, along its whole route."""
    parts = []
    for name, back in way:
        moved = pieces[name] + normals(pieces[name]) * offsets[name]
        parts.append(moved[::-1] if back else moved)
    for i in range(len(parts) - 1):
        # Leave room for the curve, or it would fold back on itself.
        cut = max(1, min(3, len(parts[i]) // 3))
        parts[i] = parts[i][:-cut]
        cut = max(1, min(3, len(parts[i + 1]) // 3))
        parts[i + 1] = parts[i + 1][cut:]
    return smooth(resample(LineString(np.vstack(parts))), SMOOTH)


def to_lng_lat(points: np.ndarray) -> list[list[float]]:
    lng, lat = TO_LNG_LAT.transform(points[:, 0], points[:, 1])
    return [[round(x, 6), round(y, 6)] for x, y in zip(lng, lat)]


def line_geometry(points: np.ndarray) -> dict:
    slim = shapely.get_coordinates(LineString(points).simplify(CORNER_TOLERANCE))
    return {"type": "LineString", "coordinates": to_lng_lat(slim)}


def colour_at(colours: dict, line: str, year: float) -> dict:
    """The line colour in that year, or an empty one when it had none or none was found."""
    current: dict = {}
    for entry in colours.get(line, []):
        if year_of(entry["from"]) <= year:
            current = {key: entry[key] for key in ("sign", "square", "split", "islands") if key in entry}
    return current


def build(config: dict, pieces: dict[str, np.ndarray]) -> list[dict]:
    runs, colours = config["runs"], config["colours"]
    starts = [year_of(run["from"]) for run in runs]
    ends = [year_of(run["to"]) if run["to"] else None for run in runs]
    ways = [oriented(run["route"], pieces) for run in runs]
    sides = [turns(way, pieces) for way in ways]
    names = list(dict.fromkeys(run["line"] for run in runs))
    order = [names.index(run["line"]) for run in runs]
    changes = sorted(
        {*starts, *(e for e in ends if e)}
        | {year_of(c["from"]) for entries in colours.values() for c in entries if year_of(c["from"]) > min(starts)}
    )

    features: list[dict] = []
    # What is on the map now: key -> when it came.
    shown: dict[tuple, float] = {}

    def close(key: tuple, until: float | None) -> None:
        kind, *rest = key
        since = {"from": shown[key], "to": until}
        if kind == "sign":
            piece, lines = rest
            features.append(sign(piece, [json.loads(line) for line in lines], since, pieces))
        else:
            run, offsets, colour = rest
            points = path(ways[run], dict(offsets), pieces)
            features.append(ribbon(runs[run], json.loads(colour), points, since))

    for year in changes:
        running = [i for i in range(len(runs)) if starts[i] <= year and (ends[i] is None or ends[i] > year)]
        lane = lanes(running, ways, sides, order, pieces)
        look = {i: colour_at(colours, runs[i]["line"], year) for i in running}
        now = {
            ("line", i, tuple((n, lane[i, n]) for n, _ in ways[i]), json.dumps(look[i])) for i in running
        }
        for piece in SIGNED:
            here = sorted((i for i in running if (i, piece) in lane), key=lambda i: order[i])
            if here:
                now.add(("sign", piece, tuple(json.dumps({"line": runs[i]["line"], **look[i]}) for i in here)))
        for key in sorted(set(shown) - now, key=str):
            close(key, year)
            del shown[key]
        for key in now:
            shown.setdefault(key, year)
    for key in sorted(shown, key=str):
        close(key, None)

    features.sort(key=lambda f: f["properties"]["from"])
    for number, feature in enumerate(features):
        feature["properties"]["id"] = number
    return features


def ribbon(run: dict, colour: dict, points: np.ndarray, since: dict) -> dict:
    # Tracks that wait for their trams to come back.
    colour = {"closed": True} if run.get("closed") else colour
    return {
        "type": "Feature",
        "properties": {"id": 0, "kind": "line", "line": run["line"], "width": RIBBON, **colour, **since},
        "geometry": line_geometry(points),
    }


def sign(piece: str, lines: list[dict], since: dict, pieces) -> dict:
    points = pieces[piece]
    near = SIGN_NEAR.get(piece)
    at = points[len(points) // 2]
    if near:
        at = points[np.argmin(np.linalg.norm(points - near, axis=1))]
    return {
        "type": "Feature",
        "properties": {"id": 0, "kind": "sign", "lines": lines, **since},
        "geometry": {"type": "Point", "coordinates": to_lng_lat(at[None])[0]},
    }


def main() -> None:
    config = json.loads((ROOT / "config/trams.json").read_text())
    west, south, east, north = json.loads((ROOT / "config/place.json").read_text())["bbox"]
    box = (west - MARGIN, south - MARGIN, east + MARGIN, north + MARGIN)
    rails = shapely.union_all(
        [to_grid(f["geometry"]) for f in fetch_ground("spoor", box) if f["properties"]["functie"] == "tram"]
    )
    pieces = {
        name: resample(LineString(rough)) if name in NO_TRACKS else middle_of_tracks(rough, rails)
        for name, rough in PIECES.items()
    }
    features = build(config, pieces)
    body = ",\n".join(json.dumps(f, ensure_ascii=False, separators=(",", ":")) for f in features)
    target = ROOT / "public/data/trams.geojson"
    target.write_text(f'{{"type":"FeatureCollection","features":[\n{body}\n]}}\n')
    print(f"trams: {len(features)} features, {target.stat().st_size // 1024} kB")


if __name__ == "__main__":
    main()
