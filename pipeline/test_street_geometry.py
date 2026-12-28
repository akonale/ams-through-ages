import unittest

import numpy as np
from shapely.geometry import Polygon, box

from street_geometry import (
    BLANK,
    FRONT,
    WINDOWS,
    border,
    building_surfaces,
    clip_lines,
    flat_mesh,
    keep_beside,
    measure_facade,
    sort_facades,
    split,
)


def block(west, south, east, north, height):
    """A plain block in the 3DBAG layout, standing on ground at 1 m."""
    corners = [(west, south), (east, south), (east, north), (west, north)]
    vertices = np.array([(*c, 1.0) for c in corners] + [(*c, 1.0 + height) for c in corners])
    walls = [[[i, (i + 1) % 4, 4 + (i + 1) % 4, 4 + i]] for i in range(4)]
    solid = {
        "lod": "2.2",
        "boundaries": [[[[3, 2, 1, 0]], [[4, 5, 6, 7]], *walls]],
        "semantics": {
            "surfaces": [{"type": "GroundSurface"}, {"type": "RoofSurface"}, {"type": "WallSurface"}],
            "values": [[0, 1, 2, 2, 2, 2]],
        },
    }
    return {"vertices": vertices, "parts": [{"geometry": [solid]}]}


class StreetGeometryTest(unittest.TestCase):
    def test_walls_know_what_is_next_to_them(self):
        outlines = [box(0, 0, 6, 10), box(6, 0, 12, 10)]
        street = box(-20, -8, 30, -0.5)
        surfaces, facades = building_surfaces(block(0, 0, 6, 10, 12), 1.0)
        self.assertEqual(len(surfaces), 5)
        for facade in facades:
            measure_facade(facade)
        sort_facades([(0, facade) for facade in facades], outlines, street)
        kinds = {tuple(np.round(f.normal).astype(int)): f.kind for f in facades}
        self.assertEqual(kinds, {(0, -1): FRONT, (1, 0): BLANK, (0, 1): WINDOWS, (-1, 0): WINDOWS})
        front = next(f for f in facades if f.kind == FRONT)
        self.assertAlmostEqual(front.width, 6)
        self.assertAlmostEqual(front.eaves, 12)
        # Seen from the street, the left end of the front is in the west.
        np.testing.assert_allclose(front.corner, (0, 0), atol=1e-9)

    def test_ground_keeps_its_area_and_faces_up(self):
        shape = Polygon([(0, 0), (10, 0), (10, 10), (0, 10)], [[(4, 4), (6, 4), (6, 6), (4, 6)]])
        points, faces = flat_mesh(shape)
        a, b, c = (points[faces[:, i]] for i in range(3))
        twice = (b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]
        self.assertTrue((twice > 0).all())
        self.assertAlmostEqual(twice.sum() / 2, 96)
        pieces = split(shape, 0, 0, 3, 5, 4)
        self.assertAlmostEqual(sum(p.area for p in pieces.values()), 96)

    def test_borders_are_clipped_and_sorted_by_side(self):
        lines = border(box(0, 0, 10, 10), True)
        cut = clip_lines(lines, box(-5, -5, 5, 5))
        self.assertAlmostEqual(np.hypot(*(cut[:, 2:] - cut[:, :2]).T).sum(), 10)
        # Only the east side has water next to it. Outside is on the right here.
        beside = keep_beside(lines, box(10, -5, 20, 15), -0.2, True)
        self.assertTrue((beside[:, [0, 2]] == 10).all())


if __name__ == "__main__":
    unittest.main()
