import unittest

import numpy as np
from shapely.geometry import LineString

from trams import PITCH, build, middle_of_tracks, resample, year_of

# A crossing at 0,0 with arms to the north, south and west.
PIECES = {
    "N": resample(LineString([(0, 200), (0, 0)])),
    "S": resample(LineString([(0, 0), (0, -200)])),
    "X": resample(LineString([(-200, 0), (0, 0)])),
}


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
        lng = {f["properties"]["line"]: f["geometry"]["coordinates"][0][0] for f in build(config, PIECES)}
        self.assertLess(lng["2"], lng["1"])
        apart = (lng["1"] - lng["2"]) * 111_320 * np.cos(np.radians(52))
        self.assertAlmostEqual(apart, PITCH, delta=0.6)

    def test_moves_over_when_another_line_comes(self):
        config = runs(("1", "1900-01-01", None, ["N"]), ("2", "1950-01-01", "1960-01-01", ["N"]))
        times = [
            (f["properties"]["from"], f["properties"]["to"])
            for f in build(config, PIECES)
            if f["properties"]["line"] == "1"
        ]
        self.assertEqual(times, [(1900, 1950), (1950, 1960), (1960, None)])

    def test_has_no_colour_before_there_were_colours(self):
        colours = {"1": [{"from": "1903-01-01", "sign": "red"}]}
        found = build(runs(("1", "1900-01-01", None, ["N"]), colours=colours), PIECES)
        self.assertEqual([f["properties"].get("sign") for f in found], [None, "red"])


if __name__ == "__main__":
    unittest.main()
