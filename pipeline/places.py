"""Builds public/data/places.json: building id to the cafés, churches and so on in it today.

Run with: python3 pipeline/places.py, after build.py.
The names come from OpenStreetMap, through the tiles that also draw the ground map.
"""

from __future__ import annotations

import gzip
import json
import math
import re
import urllib.request
from collections import Counter, defaultdict

import mapbox_vector_tile
import numpy as np
import shapely
from shapely.geometry import Point
from shapely.geometry import shape as to_geometry

from build import OUTPUT as BUILDINGS
from build import PLACE, ROOT
from sources import TO_DUTCH_GRID, USER_AGENT

OUTPUT = ROOT / "public" / "data" / "places.json"
TILES = "https://tiles.openfreemap.org/planet"
# Only the closest zoom has every place.
ZOOM = 14
# People often put a place at its front door, just outside the wall.
DOORSTEP = 1.5

# OpenStreetMap kinds that the card names, the most telling first. Other shops
# and offices are left out: there are too many, and they change often.
KINDS = {
    "place_of_worship": "place of worship",
    "museum": "museum",
    "theatre": "theatre",
    "cinema": "cinema",
    "arts_centre": "arts centre",
    "library": "library",
    "school": "school",
    "community_centre": "community centre",
    "hotel": "hotel",
    "hostel": "hostel",
    "guest_house": "guest house",
    "cafe": "café",
    "pub": "pub",
    "bar": "bar",
    "restaurant": "restaurant",
    "nightclub": "nightclub",
    "gallery": "gallery",
    "bakery": "bakery",
}
ORDER = list(KINDS.values())


def kind_of(tags: dict) -> str | None:
    """A church has its religion where other places have their kind."""
    if tags.get("class") == "place_of_worship":
        return {"christian": "church", "muslim": "mosque", "jewish": "synagogue"}.get(
            tags.get("subclass"), KINDS["place_of_worship"]
        )
    return KINDS.get(tags.get("subclass"))


def rank(kind: str) -> int:
    return ORDER.index(kind) if kind in ORDER else 0


def to_lng_lat(x: float, y: float) -> tuple[float, float]:
    """From tile numbers, with fractions, to longitude and latitude."""
    size = 2**ZOOM
    return x / size * 360 - 180, math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / size))))


def to_tile(lng: float, lat: float) -> tuple[int, int]:
    size = 2**ZOOM
    across = (lng + 180) / 360 * size
    down = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * size
    return int(across), int(down)


def download(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        body = response.read()
    return gzip.decompress(body) if body[:2] == b"\x1f\x8b" else body


def fetch_places(bbox) -> tuple[str, list[tuple[str, str, float, float]]]:
    """Date of the map data, and name, kind, longitude and latitude of each place."""
    address = json.loads(download(TILES))["tiles"][0]
    year, month, day = re.search(r"/(\d{4})(\d\d)(\d\d)_", address).groups()
    west, south, east, north = bbox
    (left, top), (right, bottom) = to_tile(west, north), to_tile(east, south)
    found = []
    for x in range(left, right + 1):
        for y in range(top, bottom + 1):
            url = address.format(z=ZOOM, x=x, y=y)
            tile = mapbox_vector_tile.decode(download(url), default_options={"y_coord_down": True})
            layer = tile.get("poi", {"features": [], "extent": 1})
            for feature in layer["features"]:
                name, kind = feature["properties"].get("name"), kind_of(feature["properties"])
                if not name or not kind or feature["geometry"]["type"] != "Point":
                    continue
                px, py = (value / layer["extent"] for value in feature["geometry"]["coordinates"])
                # Tiles overlap a little, so each place counts in one tile only.
                if 0 <= px < 1 and 0 <= py < 1:
                    found.append((name.strip(), kind, *to_lng_lat(x + px, y + py)))
    return f"{year}-{month}-{day}", found


def match(places, buildings: dict[str, shapely.Geometry]) -> dict[str, list[list[str]]]:
    """Places per building, the most telling first."""
    ids, outlines = list(buildings), list(buildings.values())
    tree = shapely.STRtree(outlines)
    found = defaultdict(list)
    for name, kind, x, y in places:
        near = tree.query_nearest(Point(x, y), max_distance=DOORSTEP)
        if len(near) and [name, kind] not in found[ids[near[0]]]:
            found[ids[near[0]]].append([name, kind])
    return {
        id_: sorted(found[id_], key=lambda place: (rank(place[1]), place[0]))
        for id_ in sorted(found)
    }


def on_grid(geometry: shapely.Geometry) -> shapely.Geometry:
    moved = shapely.transform(
        geometry, lambda p: np.column_stack(TO_DUTCH_GRID.transform(p[:, 0], p[:, 1]))
    )
    return shapely.make_valid(moved)


def main() -> None:
    bbox = json.loads(PLACE.read_text("utf-8"))["bbox"]
    buildings = {
        feature["properties"]["id"]: feature["geometry"]
        for feature in json.loads(BUILDINGS.read_text("utf-8"))["features"]
    }
    outlines = {id_: on_grid(to_geometry(geometry)) for id_, geometry in buildings.items()}
    date, places = fetch_places(bbox)
    places = [(name, kind, *TO_DUTCH_GRID.transform(lng, lat)) for name, kind, lng, lat in places]
    found = match(places, outlines)
    if not found:
        raise SystemExit("No places found. The old file was kept.")
    lines = ",\n".join(
        f"{json.dumps(id_)}:{json.dumps(names, ensure_ascii=False)}" for id_, names in found.items()
    )
    OUTPUT.write_text(f'{{"date":"{date}","places":{{\n{lines}\n}}}}\n', "utf-8")
    kinds = Counter(kind for names in found.values() for _, kind in names)
    print(f"{sum(kinds.values())} places in {len(found)} buildings: {dict(kinds.most_common())}")


if __name__ == "__main__":
    main()
