"""Downloads from the three open data sources, with a disk cache.

Nothing here changes the data. See transform.py for the cleaning rules.
"""

from __future__ import annotations

import hashlib
import json
import math
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode

import numpy as np
from pyproj import Transformer
from shapely.geometry import box, shape
from shapely.geometry.base import BaseGeometry
from shapely.ops import unary_union

CACHE = Path(__file__).parent / "cache"

NEIGHBOURHOODS = "https://api.pdok.nl/cbs/wijken-en-buurten-2025/ogc/v1/collections/wijken/items"
BAG = "https://api.pdok.nl/kadaster/bag/ogc/v2/collections/pand/items"
BAG_UNITS = "https://api.pdok.nl/kadaster/bag/ogc/v2/collections/verblijfsobject/items"
BGT = "https://api.pdok.nl/lv/bgt/ogc/v1/collections"
BAG3D = "https://api.3dbag.nl/collections/pand/items"
BAG3D_PREFIX = "NL.IMBAG.Pand."

USER_AGENT = "streets-through-time-pipeline"
ATTEMPTS = 4
# 3DBAG sends full 3D shapes, so ask for small squares, a few at a time.
CELL_METRES = 200
PARALLEL = 4

ROADS = "https://api.pdok.nl/rws/nationaal-wegenbestand-wegen/ogc/v1/collections/wegvakken/items"

TO_DUTCH_GRID = Transformer.from_crs("EPSG:4326", "EPSG:28992", always_xy=True)
TO_LNG_LAT = Transformer.from_crs("EPSG:28992", "EPSG:4326", always_xy=True)


def get_json(url: str) -> dict:
    """Fetch JSON, reusing an earlier download of the same address."""
    cached = CACHE / f"{hashlib.sha256(url.encode()).hexdigest()[:24]}.json"
    if cached.exists():
        return json.loads(cached.read_bytes())

    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                body = response.read()
            data = json.loads(body)
            break
        except (OSError, ValueError) as error:
            refused = isinstance(error, urllib.error.HTTPError) and 400 <= error.code < 500
            if attempt == ATTEMPTS or (refused and error.code != 429):
                raise RuntimeError(f"Could not download {url}: {error}") from error
            time.sleep(2**attempt)

    CACHE.mkdir(exist_ok=True)
    partial = cached.with_suffix(".part")
    partial.write_bytes(body)
    partial.replace(cached)
    return data


def get_all_pages(url: str) -> list[dict]:
    """All features of a paged collection, following the "next" links."""
    features: list[dict] = []
    while url:
        page = get_json(url)
        place_corners(page)
        features += page["features"]
        url = next((link["href"] for link in page["links"] if link["rel"] == "next"), "")
    return features


def place_corners(page: dict) -> None:
    """3DBAG packs corners as whole numbers, with a different origin on every page."""
    transform = page.get("metadata", {}).get("transform")
    if not transform:
        return
    for feature in page["features"]:
        packed = np.array(feature["vertices"], dtype=float).reshape(-1, 3)
        feature["corners"] = packed * transform["scale"] + transform["translate"]


def _query(base: str, bbox, **extra) -> str:
    return f"{base}?{urlencode({**extra, 'bbox': ','.join(str(v) for v in bbox)}, safe=',')}"


def fetch_neighbourhoods(codes: list[str], bbox) -> dict[str, BaseGeometry]:
    """Boundaries of CBS neighbourhoods ("wijken") by code, in longitude/latitude."""
    found = {
        feature["properties"]["wijkcode"]: shape(feature["geometry"])
        for feature in get_all_pages(_query(NEIGHBOURHOODS, bbox, f="json", limit=100))
    }
    missing = set(codes) - set(found)
    if missing:
        raise RuntimeError(f"Not found inside {bbox}: {', '.join(sorted(missing))}")
    return {code: found[code] for code in codes}


def fetch_boundary(place: dict) -> BaseGeometry:
    """All neighbourhoods and the extra pieces ("also") in config/place.json together."""
    pieces = [box(*piece["bbox"]) for piece in place["also"]]
    return unary_union([*fetch_neighbourhoods(place["neighbourhoods"], place["bbox"]).values(), *pieces])


def fetch_buildings(bbox) -> list[dict]:
    """BAG buildings: outline, year, use and status."""
    return get_all_pages(_query(BAG, bbox, f="json", limit=1000))


def fetch_units(bbox) -> list[dict]:
    """BAG homes, shops and offices, each with its address and its buildings."""
    return get_all_pages(_query(BAG_UNITS, bbox, f="json", limit=1000))


def _shape_pages(bbox):
    """3DBAG buildings around a longitude/latitude box, one small square at a time."""
    west, south, east, north = TO_DUTCH_GRID.transform_bounds(*bbox)
    cells = [
        (x, y, x + CELL_METRES, y + CELL_METRES)
        for x in range(math.floor(west), math.ceil(east), CELL_METRES)
        for y in range(math.floor(south), math.ceil(north), CELL_METRES)
    ]
    with ThreadPoolExecutor(PARALLEL) as pool:
        yield from pool.map(lambda c: get_all_pages(_query(BAG3D, c, limit=100)), cells)


def fetch_shapes(bbox) -> dict[str, dict]:
    """3DBAG attributes (height, floors, roof) by BAG id."""
    shapes: dict[str, dict] = {}
    for features in _shape_pages(bbox):
        for feature in features:
            for key, item in feature["CityObjects"].items():
                if item["type"] == "Building":
                    shapes[key.removeprefix(BAG3D_PREFIX)] = item["attributes"]
    return shapes


def fetch_solids(bbox) -> dict[str, dict]:
    """Full 3DBAG shapes by BAG id: attributes, parts, and corners on the Dutch grid."""
    solids: dict[str, dict] = {}
    for features in _shape_pages(bbox):
        for feature in features:
            objects = feature["CityObjects"]
            for key, item in objects.items():
                if item["type"] == "Building":
                    solids[key.removeprefix(BAG3D_PREFIX)] = {
                        "attributes": item["attributes"],
                        "parts": [objects[child] for child in item.get("children", [])],
                        "vertices": feature["corners"],
                    }
    return solids


def fetch_ground(collection: str, bbox) -> list[dict]:
    """Current records of one BGT collection, the large-scale map of the Netherlands."""
    return [
        feature
        for feature in get_all_pages(_query(f"{BGT}/{collection}/items", bbox, f="json", limit=1000))
        if not feature["properties"].get("eind_registratie")
        and not feature["properties"].get("termination_date")
    ]


def fetch_roads(bbox) -> list[dict]:
    """Centre lines of the streets with their names (NWB)."""
    return get_all_pages(_query(ROADS, bbox, f="json", limit=1000))
