import unittest

import shapely
from shapely.geometry import LineString, box

from canals import between_waters, keep_away, middle_of_street, moat_surface


class CanalPlace(unittest.TestCase):
    def test_finds_the_middle_between_the_fronts(self):
        # Fronts at y = 0 and y = 28, with a side street in the north row.
        houses = shapely.union_all([box(0, -10, 200, 0), box(0, 28, 90, 40), box(96, 28, 200, 40)])
        line, width = middle_of_street(LineString([(10, 9), (190, 12)]), houses)
        self.assertAlmostEqual(width, 28, places=1)
        for _, y in line.coords:
            self.assertAlmostEqual(y, 14, delta=0.3)

    def test_runs_from_one_canal_to_the_next(self):
        water = shapely.union_all([box(-20, -50, -5, 50), box(105, -50, 120, 50)])
        line = between_waters(LineString([(30, 0), (70, 0)]), water)
        self.assertEqual([round(x) for x, _ in line.coords], [-7, 107])

    def test_wall_stays_off_the_canal(self):
        canal = box(0, 0, 10, 100)
        path = keep_away(LineString([(-5, 0), (-40, 100)]), canal, 13)
        self.assertGreaterEqual(min(shapely.points(c).distance(canal) for c in path.coords), 13)

    def test_moat_reaches_the_old_width(self):
        moat = moat_surface(box(0, 0, 40, 4000), 60)
        west, _, east, _ = moat.bounds
        self.assertAlmostEqual(east - west, 60, delta=1)


if __name__ == "__main__":
    unittest.main()
