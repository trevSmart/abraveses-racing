"""Places i racons sense parcel·la (plazas.py): passen a calçada si toquen el carrer."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from shapely.geometry import Polygon, box  # noqa: E402
from shapely.ops import unary_union  # noqa: E402

from plazas import neighbour_surface, street_gaps  # noqa: E402


class StreetGapsTest(unittest.TestCase):
    built = box(-50, -50, 50, 50)
    road = box(-50, -3, 50, 3)

    def test_plaza_between_parcels_and_road(self):
        # Dues parcel·les al nord amb una placeta de 10 m entre elles.
        parcels = unary_union([box(-50, 3, -5, 50), box(5, 3, 50, 50), box(-50, -50, 50, -3)])
        gaps = street_gaps(self.built, parcels, self.road)
        self.assertEqual(len(gaps), 1)
        self.assertAlmostEqual(gaps[0].area, 10 * 47, delta=5)

    def test_gap_away_from_road_stays(self):
        # Un pati interior sense parcel·la, envoltat de parcel·les: no és carrer.
        parcels = unary_union([box(-50, 3, 50, 50), box(-50, -50, 50, -3)]).difference(box(-5, 20, 5, 30))
        self.assertEqual(street_gaps(self.built, parcels, self.road), [])

    def test_thin_sliver_dropped(self):
        parcels = unary_union([box(-50, 3.4, 50, 50), box(-50, -50, 50, -3)])
        self.assertEqual(street_gaps(self.built, parcels, self.road), [])

    def test_neighbour_surface(self):
        gap = box(-5, 3, 5, 10)
        polys = [box(-50, -3, 0, 3), box(0, -3, 50, 3), Polygon([(-5, 10), (5, 10), (0, 30)])]
        self.assertEqual(neighbour_surface(gap, polys, ["paved", "paved", "dirt"]), "paved")
        self.assertEqual(neighbour_surface(gap, polys[2:], ["dirt"]), "dirt")
        self.assertEqual(neighbour_surface(box(100, 100, 101, 101), polys, ["dirt"] * 3), "paved")


if __name__ == "__main__":
    unittest.main()
