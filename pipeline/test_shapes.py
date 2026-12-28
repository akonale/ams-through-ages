"""Run with: python3 -m unittest discover pipeline"""

import unittest

import numpy as np
from shapely.geometry import Polygon

from shapes import block, pack_surface, to_local
from street_geometry import ROOF, Surface, cross


class Shapes(unittest.TestCase):
    def test_local_metres_match_the_real_distance(self):
        origin = (4.88, 52.37)
        north, east = to_local(np.array([[4.88, 52.371], [4.881, 52.37]]), origin)
        self.assertAlmostEqual(north[0], 0)
        self.assertAlmostEqual(north[1], 111.3, delta=0.5)
        self.assertAlmostEqual(east[0], 68.0, delta=0.5)
        self.assertAlmostEqual(east[1], 0)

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


if __name__ == "__main__":
    unittest.main()
