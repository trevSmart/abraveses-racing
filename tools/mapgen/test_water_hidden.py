"""Aigua amagada (water_hidden.yaml): els trams que no es veuen des de dalt es treuen del curs."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import geopandas as gpd  # noqa: E402
from shapely.geometry import LineString  # noqa: E402

from water import HiddenSpec, hide_waterways, load_hidden_specs  # noqa: E402


def _gdf(*lines):
    return gpd.GeoDataFrame({"kind": ["ditch"] * len(lines)}, geometry=list(lines))


class HiddenWaterTest(unittest.TestCase):
    def test_whole_course(self):
        out = hide_waterways(_gdf(LineString([(0, 0), (100, 0)])), [HiddenSpec("tot", (50, 2))])
        self.assertIsNone(out.geometry[0])

    def test_stretch_keeps_both_ends(self):
        out = hide_waterways(
            _gdf(LineString([(0, 0), (100, 0)])), [HiddenSpec("tram", (50, 0), start=(30, 1), end=(60, -1))]
        )
        lengths = sorted(round(g.length) for g in out.geometry[0].geoms)
        self.assertEqual(lengths, [30, 40])

    def test_open_end_and_other_course_untouched(self):
        gdf = _gdf(LineString([(0, 0), (100, 0)]), LineString([(0, 50), (100, 50)]))
        out = hide_waterways(gdf, [HiddenSpec("cua", (80, 0), start=(40, 0))])
        self.assertAlmostEqual(out.geometry[0].length, 40)
        self.assertAlmostEqual(out.geometry[1].length, 100)

    def test_project_specs_load(self):
        specs = load_hidden_specs(Path(__file__).with_name("water_hidden.yaml"), 0.0, 0.0)
        self.assertTrue(specs)


if __name__ == "__main__":
    unittest.main()
