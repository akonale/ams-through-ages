"""Run with: python3 -m unittest discover pipeline"""

import unittest

from shapely.geometry import box

from places import kind_of, match, to_lng_lat, to_tile


class Places(unittest.TestCase):
    def test_kinds(self):
        self.assertEqual(kind_of({"class": "cafe", "subclass": "cafe"}), "café")
        self.assertEqual(kind_of({"class": "place_of_worship", "subclass": "muslim"}), "mosque")
        self.assertEqual(kind_of({"class": "place_of_worship"}), "place of worship")
        self.assertIsNone(kind_of({"class": "shop", "subclass": "shoes"}))

    def test_a_doorstep_counts_but_the_street_does_not(self):
        buildings = {"a": box(0, 0, 10, 10), "b": box(20, 0, 30, 10)}
        places = [
            ("Bar", "bar", 5, 5),
            ("Kerk", "church", 5, 11),
            ("Kerk", "church", 6, 11),
            ("Terras", "café", 15, 5),
        ]
        self.assertEqual(match(places, buildings), {"a": [["Kerk", "church"], ["Bar", "bar"]]})

    def test_tiles_and_back(self):
        x, y = to_tile(4.882, 52.3745)
        west, north = to_lng_lat(x, y)
        east, south = to_lng_lat(x + 1, y + 1)
        self.assertTrue(west <= 4.882 < east and south < 52.3745 <= north)


if __name__ == "__main__":
    unittest.main()
