"""La distància a la calçada amb els polígons trossejats (`split_polys`) i amb límit (`max_m`) ha de
ser la mateixa que la de sempre, contra els polígons sencers."""

from __future__ import annotations

import unittest

import numpy as np
import shapely
from shapely.geometry import LineString

from build_world import nearest_distance, split_polys


def _exact(polys, xs, ys):
    tree = shapely.STRtree(polys)
    idx, d = tree.query_nearest(shapely.points(xs, ys), return_distance=True, all_matches=False)
    out = np.full(xs.size, np.inf)
    out[idx[0]] = d
    return out


class RoadDistanceTest(unittest.TestCase):
    def setUp(self) -> None:
        rng = np.random.default_rng(7)
        # Carreteres llargues i sinuoses, com les de l'OSM un cop amb amplada.
        self.polys = []
        for _ in range(6):
            pts = np.cumsum(rng.normal(0, 30, size=(25, 2)), axis=0)
            self.polys.append(LineString(pts).buffer(rng.uniform(2.0, 4.0)))
        self.xs = rng.uniform(-300, 300, 4000)
        self.ys = rng.uniform(-300, 300, 4000)

    def test_split_keeps_distance(self) -> None:
        tree = shapely.STRtree(split_polys(self.polys))
        got = nearest_distance(tree, self.xs, self.ys)
        np.testing.assert_allclose(got, _exact(self.polys, self.xs, self.ys), atol=1e-9)

    def test_max_distance_is_inf_beyond(self) -> None:
        tree = shapely.STRtree(split_polys(self.polys))
        got = nearest_distance(tree, self.xs, self.ys, max_m=2.0)
        exact = _exact(self.polys, self.xs, self.ys)
        near = exact <= 2.0
        self.assertTrue(near.any() and (~near).any())
        np.testing.assert_allclose(got[near], exact[near], atol=1e-9)
        self.assertTrue(np.isinf(got[exact > 2.0 + 1e-9]).all())

    def test_split_covers_same_area(self) -> None:
        for p in self.polys:
            pieces = shapely.union_all(split_polys([p]))
            self.assertAlmostEqual(pieces.area, p.area, places=6)


if __name__ == "__main__":
    unittest.main()
