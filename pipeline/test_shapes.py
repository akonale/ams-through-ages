"""Run with: python3 -m unittest discover pipeline"""

import unittest

import numpy as np
from shapely.geometry import Polygon, mapping

from shapes import block, find_windows, from_local, pack_surface, squares_of, to_local, window_rows
from street_geometry import BLANK, ROOF, Facade, Surface, cross


class Shapes(unittest.TestCase):
    def test_local_metres_match_the_real_distance(self):
        origin = (4.88, 52.37)
        north, east = to_local(np.array([[4.88, 52.371], [4.881, 52.37]]), origin)
        self.assertAlmostEqual(north[0], 0)
        self.assertAlmostEqual(north[1], 111.3, delta=0.5)
        self.assertAlmostEqual(east[0], 68.0, delta=0.5)
        self.assertAlmostEqual(east[1], 0)

    def test_local_metres_go_back_to_the_same_place(self):
        origin = (4.88, 52.37)
        there = to_local(np.array([[4.8812, 52.3685]]), origin)[0]
        lng, lat = from_local(*there, origin)
        self.assertAlmostEqual(lng, 4.8812, places=8)
        self.assertAlmostEqual(lat, 52.3685, places=8)

    def test_a_building_on_a_border_is_in_one_square(self):
        # The Dutch grid line x = 121000 runs through this outline.
        outline = Polygon([(4.8860, 52.37), (4.8900, 52.37), (4.8900, 52.3702), (4.8860, 52.3702)])
        feature = {"type": "Feature", "properties": {"id": "a"}, "geometry": mapping(outline)}
        self.assertEqual([len(found) for found in squares_of([feature]).values()], [1])

    def test_block_walls_face_out_whatever_the_outline_direction(self):
        corners = [(0, 0), (10, 0), (10, 5), (0, 5)]
        for ring in (corners, corners[::-1]):
            surfaces = block(Polygon(ring), 9)
            self.assertEqual(sum(surface.facade == ROOF for surface in surfaces), 1)
            for surface in surfaces:
                a, b, c = surface.vertices[surface.triangles[0]]
                normal = cross((b - a)[None], (c - a)[None])[0]
                outward = surface.vertices.mean(axis=0) - [5, 2.5, 4.5]
                self.assertGreater(normal @ outward, 0)

    def test_drops_triangles_too_thin_to_see_and_cuts_off_below_ground(self):
        corners = np.array([[0, 0, -1], [4, 0, 0], [4, 0, 5], [0, 0, 5], [4.001, 0, 0]])
        surface = Surface(corners, np.array([[0, 1, 2], [0, 2, 3], [1, 4, 2]]), 0)
        points, triangles = pack_surface(surface)
        self.assertEqual(len(triangles), 2)
        self.assertEqual(points[:, 2].min(), 0)
        self.assertEqual(points[2].tolist(), [80, 0, 500])

    def test_rows_of_windows_follow_the_floors_that_fit(self):
        self.assertEqual(window_rows(12, 4), 4)
        self.assertEqual(window_rows(6, 4), 2)
        self.assertEqual(window_rows(9.3, None), 3)
        self.assertEqual(window_rows(1, None), 1)

    def test_only_free_walls_get_windows(self):
        wall = np.array([[0, 0, 0], [8, 0, 0], [8, 0, 9], [0, 0, 9]], dtype=float)
        south = Facade((1.0, 0.0), (0.0, -1.0), 0, 0, 8, [wall])
        north = Facade((-1.0, 0.0), (0.0, 1.0), 6, -8, 0, [wall + [0, 6, 0]])
        outlines = [Polygon([(0, 0), (8, 0), (8, 6), (0, 6)]), Polygon([(0, 6), (8, 6), (8, 12), (0, 12)])]
        find_windows([(0, south), (0, north)], outlines)
        self.assertNotEqual(south.kind, BLANK)
        self.assertAlmostEqual(south.eaves, 9)
        self.assertEqual(north.kind, BLANK)


if __name__ == "__main__":
    unittest.main()
