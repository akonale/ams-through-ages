"""The pieces of tram track that the routes in config/trams.json are made of.

Each piece runs from junction to junction and has the name of its street. The place
is that of today's tracks (BGT). Streets that have no tracks any more follow the
middle of the street (NWB), so a tram in such a street is at most a few metres off.
"""

from __future__ import annotations

import heapq
import math
from collections import defaultdict

import shapely

# Metres between two tracks side by side, and a little more.
BESIDE = 5

# Junctions on the Dutch grid, rounded. Each one moves to the nearest track or street.
AT = {
    "haarlemmerplein": (120680, 488655),
    "marnixplein": (120390, 487950),
    "westerstraat": (120368, 487888),
    "rozengracht": (120175, 487268),
    "elandsgracht": (120318, 486885),
    "nassaukade": (120308, 487984),
    "plantsoen": (120180, 488009),
    "de clercqstraat": (119805, 487128),
    "kinkerstraat": (119922, 486720),
    "leidseplein": (120575, 486345),
    "leidsebosje": (120485, 486240),
    "overtoom": (120130, 486215),
    "hobbemastraat": (120610, 486095),
    "museumbrug": (120900, 486043),
    "paulus potterstraat": (120350, 485705),
    "concertgebouw": (120445, 485480),
    "roelof hartplein": (120600, 485115),
    "albert cuypstraat": (121155, 485345),
    "weteringcircuit": (121195, 485858),
    "frederiksplein": (121735, 485848),
    "tulpplein": (122165, 485966),
    "weesperplein": (122325, 486028),
    "roetersstraat": (122578, 486100),
    "s-gravesandestraat": (122815, 486172),
    "alexanderplein": (123108, 486290),
    "raadhuisstraat": (121182, 487372),
    "dam": (121337, 487316),
    "muntplein": (121380, 486690),
    "reguliersdwarsstraat": (121345, 486572),
    "rembrandtplein": (121640, 486596),
    "waterlooplein": (122035, 486786),
    "weesperstraat": (122125, 486797),
    "parklaan": (122450, 486710),
    "kerklaan": (122618, 486610),
    "martelaarsgracht": (121555, 487882),
    "station": (121714, 487812),
    "station east": (122125, 487925),
    "geldersekade": (122000, 487712),
    "schippersgracht": (122640, 487137),
    "kattenburgerplein": (122855, 487140),
    "rapenburgerplein": (122562, 487025),
}

# Pieces with tracks today: the points they pass, from one end to the other.
TRACKS = {
    # Around the Jordaan
    "planciusstraat": [(120790, 488900), "haarlemmerplein"],
    "korte marnixstraat": ["haarlemmerplein", "marnixplein"],
    "marnixplein": ["marnixplein", "westerstraat"],
    "marnixstraat north": ["westerstraat", "rozengracht"],
    "marnixstraat": ["rozengracht", "elandsgracht"],
    "marnixstraat south": ["elandsgracht", "leidseplein"],
    "van hallstraat": [(120130, 488625), (120410, 488280), "nassaukade"],
    "nassaukade": ["nassaukade", "marnixplein"],
    "frederik hendrikplantsoen": ["plantsoen", "nassaukade"],
    "frederik hendrikstraat": ["de clercqstraat", "plantsoen"],
    "bilderdijkstraat north": ["kinkerstraat", "de clercqstraat"],
    "bilderdijkstraat": ["overtoom", "kinkerstraat"],
    "de clercqstraat": ["de clercqstraat", "rozengracht"],
    "rozengracht": ["rozengracht", (120690, 487474), "raadhuisstraat"],
    "elandsgracht": ["kinkerstraat", "elandsgracht"],
    # The centre
    "leidsestraat": ["raadhuisstraat", "leidseplein"],
    "voorburgwal": ["raadhuisstraat", (121300, 487600), "martelaarsgracht"],
    "martelaarsgracht": ["martelaarsgracht", (121640, 487905), (121690, 487835), "station"],
    "paleisstraat": ["raadhuisstraat", "dam"],
    "damrak": ["dam", "station"],
    "rokin": ["muntplein", "dam"],
    "vijzelstraat": ["weteringcircuit", "reguliersdwarsstraat"],
    "vijzelstraat north": ["reguliersdwarsstraat", "muntplein"],
    "reguliersbreestraat": ["muntplein", "rembrandtplein"],
    "utrechtsestraat": ["rembrandtplein", "frederiksplein"],
    "amstelstraat": ["rembrandtplein", "waterlooplein"],
    "muiderstraat": ["waterlooplein", "weesperstraat"],
    "hortusbrug": ["weesperstraat", "parklaan"],
    "middenlaan west": ["parklaan", "kerklaan"],
    "middenlaan": ["kerklaan", "alexanderplein"],
    "parklaan": ["kerklaan", (122708, 486795), (122560, 486872), "parklaan"],
    "roetersstraat": ["kerklaan", "roetersstraat"],
    "weteringschans": ["leidseplein", "museumbrug"],
    "weteringschans middle": ["museumbrug", "weteringcircuit"],
    "weteringschans east": ["weteringcircuit", "frederiksplein"],
    "hoge sluis": ["frederiksplein", "tulpplein"],
    "sarphatistraat west": ["tulpplein", "weesperplein"],
    "sarphatistraat": ["weesperplein", "roetersstraat"],
    "sarphatistraat east": ["roetersstraat", "s-gravesandestraat"],
    "alexanderplein": ["s-gravesandestraat", "alexanderplein"],
    "stationsplein": ["station", "station east"],
    "station north": ["station east", (122030, 488030)],
    # Out of the city
    "piet heinkade": ["station east", (123100, 487735)],
    "czaar peterstraat": ["alexanderplein", (123700, 486900)],
    "mauritskade": ["alexanderplein", (123205, 486232), (123330, 486240), (123470, 486040)],
    "s-gravesandestraat": ["s-gravesandestraat", (122925, 485850)],
    "van woustraat": ["frederiksplein", (121890, 485330)],
    "ferdinand bolstraat": ["weteringcircuit", "albert cuypstraat"],
    "ferdinand bolstraat south": ["albert cuypstraat", (121200, 485105)],
    "ruysdaelstraat": ["concertgebouw", "albert cuypstraat"],
    "leidsebosje": ["leidseplein", "leidsebosje"],
    "overtoom east": ["leidsebosje", "overtoom"],
    "overtoom": ["overtoom", (119760, 486055)],
    "hobbemastraat": ["leidsebosje", "hobbemastraat"],
    "paulus potterstraat": ["hobbemastraat", (120690, 485860), "paulus potterstraat"],
    "vondelbrug": ["overtoom", "paulus potterstraat"],
    "van baerlestraat": ["paulus potterstraat", "concertgebouw"],
    "van baerlestraat south": ["concertgebouw", "roelof hartplein"],
    "ceintuurbaan": ["roelof hartplein", (120900, 485045)],
    "beethovenstraat": ["roelof hartplein", (120390, 484950)],
    "willemsparkweg": ["paulus potterstraat", (119850, 485490)],
    "de lairessestraat": ["concertgebouw", (119840, 485180)],
}
# Pieces without tracks today, over the streets of today.
STREETS = {
    "westerstraat": ["westerstraat", (120425, 487880), (120898, 488016)],
    "haarlemmerdijk": ["haarlemmerplein", (121090, 488305), (121425, 488050), "martelaarsgracht"],
    "haarlemmerweg": ["haarlemmerplein", (120560, 488700), (120380, 488880)],
    "prins hendrikkade west": ["station", "geldersekade"],
    "prins hendrikkade": ["geldersekade", (122335, 487350), "schippersgracht"],
    "geldersekade": ["geldersekade", (121855, 487300), (121890, 486975), (122060, 486855), "waterlooplein"],
    "kadijksplein": ["schippersgracht", "kattenburgerplein"],
    "kattenburgerstraat": ["kattenburgerplein", (123080, 487360)],
    "oostenburgergracht": ["kattenburgerplein", (123551, 486722), (123700, 486900)],
    "rapenburgerstraat": ["weesperstraat", (122184, 486802), (122438, 486966), "rapenburgerplein"],
    "rapenburgerplein": ["rapenburgerplein", "schippersgracht"],
    "weesperstraat": ["weesperstraat", (122148, 486600), (122195, 486455)],
    "weesperstraat south": [(122195, 486455), "weesperplein"],
    "nieuwe kerkstraat": [(122195, 486455), (122537, 486463)],
    "weesperzijde": ["tulpplein", (122225, 485780), (122290, 485480)],
    "weesperpoort": ["weesperplein", (122560, 485780)],
    "hooftstraat": ["hobbemastraat", (120280, 485850), "paulus potterstraat"],
    "museumbrug": ["hobbemastraat", (120845, 485968), "museumbrug"],
    "reguliersdwarsstraat": ["rembrandtplein", (121510, 486545), "reguliersdwarsstraat"],
    "round the station": ["station", (121575, 488095), (121600, 488220), (122165, 487905), "station east"],
}

# Where a stop sign with the numbers of the lines stands: a point, or the middle of the
# piece. The other pieces lie in the mist, or have a sign close by.
SIGNED: dict[str, tuple[float, float] | None] = {
    "korte marnixstraat": (120520, 488275),
    "marnixstraat north": None,
    "marnixstraat": None,
    "marnixstraat south": None,
    "rozengracht": (120590, 487437),
    "westerstraat": None,
    "haarlemmerdijk": None,
    "voorburgwal": None,
    "damrak": None,
    "rokin": None,
    "leidsestraat": (120860, 486560),
    "vijzelstraat": None,
    "reguliersbreestraat": None,
    "utrechtsestraat": None,
    "amstelstraat": None,
    "geldersekade": None,
    "prins hendrikkade": None,
    "oostenburgergracht": None,
    "rapenburgerstraat": None,
    "weesperstraat": None,
    "middenlaan": None,
    "roetersstraat": None,
    "czaar peterstraat": (123340, 486540),
    "weteringschans middle": None,
    "weteringschans east": None,
    "hoge sluis": None,
    "sarphatistraat": None,
    "hobbemastraat": None,
    "paulus potterstraat": None,
    "hooftstraat": None,
    "stationsplein": None,
    "piet heinkade": (122400, 487860),
    "round the station": None,
}


def line_parts(geometries) -> list:
    return [part for g in geometries for part in shapely.get_parts(g) if part.length > 0]


class Network:
    """Finds the shortest way over a set of lines."""

    def __init__(self, geometries, snap: float = 0.5):
        noded = shapely.get_parts(shapely.unary_union(line_parts(geometries)))
        self.links = defaultdict(list)
        self.nodes: dict[tuple[int, int], tuple[float, float]] = {}
        for line in noded:
            corners = shapely.get_coordinates(line)
            keys = [tuple(int(v) for v in (corner / snap).round()) for corner in corners]
            for (a, start), (b, end) in zip(zip(keys, corners), zip(keys[1:], corners[1:])):
                self.nodes.setdefault(a, tuple(start))
                self.nodes.setdefault(b, tuple(end))
                far = math.dist(start, end)
                self.links[a].append((b, far))
                self.links[b].append((a, far))

    def near(self, point) -> list[tuple[int, int]]:
        """The corners close to a point, so that either of two tracks will do."""
        far = {key: math.dist(corner, point) for key, corner in self.nodes.items()}
        reach = min(far.values()) + BESIDE
        return [key for key, metres in far.items() if metres <= reach]

    def between(self, start, end) -> list[tuple[float, float]]:
        first, last = self.near(start), set(self.near(end))
        queue = [(math.dist(self.nodes[key], start), key, None) for key in first]
        heapq.heapify(queue)
        before: dict = {}
        while queue:
            far, here, came = heapq.heappop(queue)
            if here in before:
                continue
            before[here] = came
            if here in last:
                way = []
                while here is not None:
                    way.append(self.nodes[here])
                    here = before[here]
                return way[::-1]
            for there, step in self.links[here]:
                if there not in before:
                    heapq.heappush(queue, (far + step, there, here))
        raise ValueError(f"no way from {start} to {end}")

    def through(self, points) -> list[tuple[float, float]]:
        way: list[tuple[float, float]] = []
        for start, end in zip(points, points[1:]):
            way += self.between(start, end)
        return way


def place(point) -> tuple[float, float]:
    return AT[point] if isinstance(point, str) else point


def rough_pieces(rails: list, roads: list) -> dict[str, list[tuple[float, float]]]:
    """A line along one of the tracks, or the street, for every piece."""
    result = {}
    # Tracks of one line can end a little short of each other.
    for pieces, network in ((TRACKS, Network(rails)), (STREETS, Network(roads))):
        for name, points in pieces.items():
            result[name] = network.through([place(p) for p in points])
    return result
