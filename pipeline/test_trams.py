import json
import unittest

import numpy as np
from shapely.geometry import LineString, Point

from sources import TO_DUTCH_GRID
from tram_tracks import STREETS, TRACKS, Network
from trams import ROOT, PITCH, STEPS, build, middle_of_tracks, resample, year_of

# A crossing at 0,0 with arms to the north, south and west.
PIECES = {
    "N": resample(LineString([(0, 200), (0, 0)])),
    "S": resample(LineString([(0, 0), (0, -200)])),
    "X": resample(LineString([(-200, 0), (0, 0)])),
}


def on(feature, name):
    """Whether this feature lies on the given piece: its middle is close to it."""
    steps = np.cumsum(np.array(feature["path"]).reshape(-1, 2), axis=0) / STEPS
    middle = LineString(steps).interpolate(0.5, normalized=True)
    x, y = TO_DUTCH_GRID.transform(middle.x, middle.y)
    return LineString(PIECES[name]).distance(Point(x, y)) < 5


def runs(*entries, colours=None):
    keys = ("line", "from", "to", "route")
    return {"runs": [dict(zip(keys, e)) for e in entries], "colours": colours or {}}


class TramLines(unittest.TestCase):
    def test_turns_a_day_into_a_year(self):
        self.assertEqual(year_of("1900-01-01"), 1900)
        self.assertAlmostEqual(year_of("2001-07-02"), 2001.5, places=2)

    def test_lies_between_the_two_tracks(self):
        rails = LineString([(-300, 4), (300, 4)]).union(LineString([(-300, 7), (300, 7)]))
        found = middle_of_tracks([(-200, 0), (200, 2)], rails)
        self.assertLess(float(np.abs(found[:, 1] - 5.5).max()), 0.3)

    def test_line_that_turns_west_keeps_west(self):
        config = runs(("1", "1900-01-01", None, ["N", "S"]), ("2", "1900-01-01", None, ["N", "X"]))
        lng = {f["line"]: f["path"][0] / STEPS for f in build(config, PIECES) if on(f, "N")}
        self.assertLess(lng["2"], lng["1"])
        apart = (lng["1"] - lng["2"]) * 111_320 * np.cos(np.radians(52))
        self.assertAlmostEqual(apart, PITCH, delta=0.6)

    def test_moves_over_when_another_line_comes(self):
        config = runs(("1", "1900-01-01", None, ["N"]), ("2", "1950-01-01", "1960-01-01", ["N"]))
        times = [f["during"] for f in build(config, PIECES) if f["line"] == "1"]
        # Back in its old lane, so that is one line with two times.
        self.assertCountEqual(times, [[[1900, 1950], [1960, None]], [[1950, 1960]]])

    def test_has_no_colour_before_there_were_colours(self):
        colours = {"1": [{"from": "1903-01-01", "sign": "red"}]}
        found = build(runs(("1", "1900-01-01", None, ["N"]), colours=colours), PIECES)
        self.assertCountEqual([f.get("sign") for f in found], [None, "red"])

    def test_keeps_its_side_where_lines_part_at_both_ends(self):
        # Line 2 leaves to the west at both ends, line 1 goes on to the north and south.
        pieces = {**PIECES, "Y": resample(LineString([(0, 200), (-200, 200)])), "Z": resample(LineString([(0, 400), (0, 200)]))}
        ways = [["Z", "N", "S"], ["Y", "N", "X"]]
        config = runs(*((str(i + 1), "1900-01-01", None, way) for i, way in enumerate(ways)))
        found = [f for f in build(config, pieces) if on(f, "N")]
        west = min(found, key=lambda f: f["path"][0])
        self.assertEqual(west["line"], "2")

    def test_lanes_fit_a_narrow_street(self):
        config = runs(("1", "1900-01-01", None, ["N"]), ("2", "1900-01-01", None, ["N"]))
        wide = {f["width"] for f in build(config, PIECES)}
        thin = {f["width"] for f in build(config, PIECES, {"N": 5})}
        self.assertLess(max(thin), min(wide))

    def test_every_route_is_one_line(self):
        ends = {name: {str(points[0]), str(points[-1])} for name, points in {**TRACKS, **STREETS}.items()}
        config = json.loads((ROOT / "config/trams.json").read_text())
        for run in config["runs"]:
            route = run["route"]
            self.assertEqual(len(route), len(set(route)), run)
            for a, b in zip(route, route[1:]):
                self.assertTrue(ends[a] & ends[b], (run["line"], run["from"], a, b))
            for a, b, c in zip(route, route[1:], route[2:]):
                self.assertFalse(ends[a] & ends[b] & ends[c], (run["line"], run["from"], a, b, c))

    def test_takes_either_of_two_tracks(self):
        network = Network([LineString([(0, 0), (100, 0)]), LineString([(100, 3), (200, 3)])])
        way = network.through([(0, 0), (100, 1), (200, 3)])
        self.assertEqual((way[0], way[-1]), ((0, 0), (200, 3)))


if __name__ == "__main__":
    unittest.main()
