"""Builds config/area.json: the outline of the map, and wider ones where it dissolves in mist.

Run it after build.py. The outline wraps the buildings, follows wide dents such as the
one between the Museumplein and the Plantage, and bridges narrow ones such as the IJ.
"""
from __future__ import annotations

import json
from pathlib import Path

import shapely
from shapely.geometry import shape

from sources import TO_DUTCH_GRID, TO_LNG_LAT

ROOT = Path(__file__).parent.parent
OUTPUT = ROOT / "config" / "area.json"
#: Metres. Gaps between buildings up to twice this wide are part of the map.
BRIDGED = 250
#: Metres outside the buildings of the edges the page draws.
EDGES = (0, 40, 80, 120, 160, 200, 240)
#: Metres an edge may be off, to keep the file small.
TOLERANCE = 4


def outline(buildings: list, across: list = ()) -> shapely.Polygon:
    """One shape around all buildings, in metres.

    `across` holds pieces on the other side of wide water, each with a distance. All that
    lies between such a piece and the buildings within that distance belongs to the map.
    """
    boxes = [building.envelope for building in buildings]
    links = []
    for piece, reach in across:
        links.append(shapely.union_all([b for b in boxes if b.distance(piece) < reach]).convex_hull)
    whole = shapely.union_all([*boxes, *links]).buffer(BRIDGED).buffer(-BRIDGED)
    if whole.geom_type != "Polygon":
        raise ValueError(f"The map falls apart into {len(whole.geoms)} pieces")
    return shapely.Polygon(whole.exterior)


def load_outline() -> shapely.Polygon:
    """The outline as written by this script, in metres on the Dutch grid."""
    ring = json.loads(OUTPUT.read_text())["0"]
    return shapely.Polygon([TO_DUTCH_GRID.transform(*corner) for corner in ring])


def main() -> None:
    features = json.loads((ROOT / "public/data/buildings.geojson").read_text())["features"]
    corners = [
        shapely.transform(shape(f["geometry"]), TO_DUTCH_GRID.transform, interleaved=False)
        for f in features
    ]
    place = json.loads((ROOT / "config/place.json").read_text())
    across = [
        (shapely.transform(shapely.box(*piece["bbox"]), TO_DUTCH_GRID.transform, interleaved=False), piece["reach"])
        for piece in place["also"]
        if "reach" in piece
    ]
    around = outline(corners, across)
    rings = {}
    for metres in EDGES:
        edge = shapely.Polygon(around.buffer(metres).exterior).simplify(TOLERANCE)
        ring = shapely.get_coordinates(shapely.geometry.polygon.orient(edge).exterior)
        rings[str(metres)] = [[round(v, 6) for v in TO_LNG_LAT.transform(*corner)] for corner in ring]
    body = ",\n".join(f'  "{metres}": {json.dumps(ring)}' for metres, ring in rings.items())
    OUTPUT.write_text(f"{{\n{body}\n}}\n")
    print({metres: len(ring) for metres, ring in rings.items()}, OUTPUT.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
