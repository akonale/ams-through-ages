import unittest

from shapely.geometry import Point, box

from outline import outline


class Outline(unittest.TestCase):
    def test_bridges_a_canal_but_follows_a_wide_dent(self):
        # Two rows of houses 100 m apart, and a third 900 m away that joins at one end.
        around = outline([box(0, 0, 2000, 50), box(0, 150, 2000, 200), box(0, 200, 50, 1100), box(0, 1100, 2000, 1150)])
        self.assertTrue(around.contains(Point(1000, 100)))
        self.assertFalse(around.contains(Point(1800, 650)))

    def test_refuses_loose_pieces(self):
        with self.assertRaises(ValueError):
            outline([box(0, 0, 100, 100), box(900, 0, 1000, 100)])

    def test_joins_a_piece_across_the_water(self):
        near, far = box(0, 0, 1000, 100), box(0, 700, 1000, 800)
        around = outline([near, far], [(far, 650)])
        self.assertTrue(around.contains(Point(500, 400)))


if __name__ == "__main__":
    unittest.main()
