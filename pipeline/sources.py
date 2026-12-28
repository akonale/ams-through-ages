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

from pyproj import Transformer

CACHE = Path(__file__).parent / "cache"

NEIGHBOURHOODS = "https://api.pdok.nl/cbs/wijken-en-buurten-2025/ogc/v1/collections/wijken/items"
BAG = "https://api.pdok.nl/kadaster/bag/ogc/v2/collections/pand/items"
BGT = "https://api.pdok.nl/lv/bgt/ogc/v1/collections"
BAG3D = "https://api.3dbag.nl/collections/pand/items"
BAG3D_PREFIX = "NL.IMBAG.Pand."

USER_AGENT = "streets-through-time-pipeline"
ATTEMPTS = 4
# 3DBAG sends full 3D shapes, so ask for small squares, a few at a time.
CELL_METRES = 200
PARALLEL = 4

TO_DUTCH_GRID = Transformer.from_crs("EPSG:4326", "EPSG:28992", always_xy=True)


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
        features += page["features"]
        url = next((link["href"] for link in page["links"] if link["rel"] == "next"), "")
    return features


def _query(base: str, bbox, **extra) -> str:
    return f"{base}?{urlencode({**extra, 'bbox': ','.join(str(v) for v in bbox)}, safe=',')}"


def fetch_neighbourhood(code: str, bbox) -> dict:
    """Boundary of one CBS "wijk", as GeoJSON geometry."""
    for feature in get_all_pages(_query(NEIGHBOURHOODS, bbox, f="json", limit=100)):
        if feature["properties"]["wijkcode"] == code:
            return feature["geometry"]
    raise RuntimeError(f"Neighbourhood {code} was not found inside {bbox}")


def fetch_buildings(bbox) -> list[dict]:
    """BAG buildings: outline, year, use and status."""
    return get_all_pages(_query(BAG, bbox, f="json", limit=1000))


def fetch_shapes(bbox) -> dict[str, dict]:
    """3DBAG attributes (height, floors, roof) by BAG id."""
    west, south, east, north = TO_DUTCH_GRID.transform_bounds(*bbox)
    cells = [
        (x, y, x + CELL_METRES, y + CELL_METRES)
        for x in range(math.floor(west), math.ceil(east), CELL_METRES)
        for y in range(math.floor(south), math.ceil(north), CELL_METRES)
    ]
    shapes: dict[str, dict] = {}
    with ThreadPoolExecutor(PARALLEL) as pool:
        for features in pool.map(lambda c: get_all_pages(_query(BAG3D, c, limit=100)), cells):
            for feature in features:
                for key, item in feature["CityObjects"].items():
                    if item["type"] == "Building":
                        shapes[key.removeprefix(BAG3D_PREFIX)] = item["attributes"]
    return shapes


def fetch_current(collection: str, bbox) -> list[dict]:
    """Today's features of one collection of the BGT, the national large-scale map."""
    features = get_all_pages(_query(f"{BGT}/{collection}/items", bbox, f="json", limit=1000))
    return [f for f in features if not f["properties"].get("eind_registratie")]
