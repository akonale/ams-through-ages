import unittest

import numpy as np
from shapely.geometry import box, mapping

from ships import to_middle, water_between


def canal(surface, dug, filled=None):
    return {"properties": {"dug": dug, "filled": filled}, "geometry": mapping(surface)}, surface


class ShipRoutes(unittest.TestCase):
    def test_moves_a_route_to_the_middle_of_the_water(self):
        points = np.array([[x, 3.0] for x in range(0, 101, 10)])
        moved = to_middle(points, box(-10, 0, 110, 20))
        for _, y in moved:
            self.assertAlmostEqual(y, 10, places=3)

    def test_only_counts_water_that_is_there_all_these_years(self):
        old, new, gone = box(0, 0, 50, 50), box(100, 0, 150, 50), box(200, 0, 250, 50)
        features = [canal(old, None), canal(new, 1824), canal(gone, 1612, 1889)]
        there = lambda start, until: water_between(features, box(0, 0, 300, 50), 0.5, start, until)
        hits = lambda water: [water.contains(g.centroid) for g in (old, new, gone)]
        self.assertEqual(hits(there(1700, 1850)), [True, False, True])
        self.assertEqual(hits(there(1850, None)), [True, True, False])
        self.assertEqual(hits(there(1850, 1900)), [True, True, False])


if __name__ == "__main__":
    unittest.main()
