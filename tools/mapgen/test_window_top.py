"""Les finestres generades no surten per sobre del mur: en una ruïna o un cobert baix no n'hi ha.

La ruïna de la Calle Santibáñez (0332004, `roof: none`, parets de 1,9 m) duia finestres d'una
planta normal a les façanes sense fitxa, i quedaven surant per sobre de la paret.
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon

sys.path.insert(0, str(Path(__file__).resolve().parent))

from village import OpeningRegistry, house_meshes  # noqa: E402


class FlatGround:
    def height(self, xs, ys, raised: bool = True, surface: bool = True):
        return np.zeros(np.shape(np.asarray(xs, dtype=float)))


def _build(spec: dict, floors: int = 1):
    house = Polygon([(0, 0), (12, 0), (12, 8), (0, 8)])
    every_side = lambda *args: True  # noqa: E731  (totes les façanes donen al carrer)
    walls, _roof, details, windows = house_meshes(
        house, floors, FlatGround(), (200, 180, 160), every_side, None, 1, OpeningRegistry(), spec
    )
    top = max(float(m.vertices[:, 1].max()) for m in walls)
    return top, windows


class WindowTopTest(unittest.TestCase):
    def test_ruin_has_no_floating_windows(self) -> None:
        _top, windows = _build({"eave_m": 1.9, "roof": {"type": "none"}})
        self.assertEqual(windows, [])

    def test_windows_stay_below_the_wall_top(self) -> None:
        for spec, floors in (({}, 1), ({}, 2), ({"eave_m": 2.4, "roof": {"type": "shed", "toward": "S"}}, 1)):
            top, windows = _build(spec, floors)
            for w in windows:
                self.assertLessEqual(float(w.vertices[:, 1].max()), top + 1e-6)

    def test_ordinary_house_keeps_its_windows(self) -> None:
        _top, windows = _build({}, 2)
        self.assertGreater(len(windows), 0)


if __name__ == "__main__":
    unittest.main()
