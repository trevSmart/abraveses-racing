"""Fitxes de ferm (road_surfaces.yaml): manen sobre l'etiqueta de l'OSM i la foto."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from shapely.geometry import LineString, Point  # noqa: E402

from build_world import SurfaceSpec, _road_surface, _spec_surface, load_surface_specs  # noqa: E402


class RoadSurfaceSpecTest(unittest.TestCase):
    line = LineString([(0, 0), (100, 0)])

    def test_spec_wins_over_osm_tag(self):
        used: set = set()
        self.assertEqual(_road_surface({"highway": "track", "surface": "dirt"}, []), "dirt")
        self.assertEqual(_spec_surface(self.line, [SurfaceSpec("ermita", Point(50, 3), "paved")], used), "paved")
        self.assertEqual(used, {"ermita"})

    def test_out_of_reach(self):
        self.assertIsNone(_spec_surface(self.line, [SurfaceSpec("lluny", Point(50, 20), "paved")], set()))

    def test_nearest_spec_wins(self):
        specs = [SurfaceSpec("a", Point(50, 6), "paved"), SurfaceSpec("b", Point(50, -1), "dirt")]
        self.assertEqual(_spec_surface(self.line, specs, set()), "dirt")

    def test_project_specs_load(self):
        specs = load_surface_specs(Path(__file__).with_name("road_surfaces.yaml"), 0.0, 0.0)
        self.assertTrue(specs)
        self.assertTrue(all(s.surface in ("paved", "dirt") for s in specs))


if __name__ == "__main__":
    unittest.main()
