"""Aigua vista des de dalt (water.yaml): trams amagats i sequioles de formigó."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import geopandas as gpd  # noqa: E402
import numpy as np  # noqa: E402
from shapely.geometry import LineString  # noqa: E402

from water import (  # noqa: E402
    LINED_FLOOR_M,
    LINED_TOP_M,
    WaterSpec,
    lined_meshes,
    load_water_specs,
    split_waterways,
)


def _gdf(*lines):
    return gpd.GeoDataFrame({"kind": ["ditch"] * len(lines)}, geometry=list(lines))


class FlatGround:
    def height(self, xs, ys, **_):
        return np.full(np.shape(xs), 10.0)

    def road_distance(self, xs, ys):
        return np.full(np.shape(xs), np.inf)


class WaterSpecTest(unittest.TestCase):
    def test_whole_course_hidden(self):
        out, lined = split_waterways(_gdf(LineString([(0, 0), (100, 0)])), [WaterSpec("tot", (50, 2))])
        self.assertIsNone(out.geometry[0])
        self.assertEqual(lined, [])

    def test_stretch_keeps_both_ends(self):
        spec = WaterSpec("tram", (50, 0), start=(30, 1), end=(60, -1))
        out, _ = split_waterways(_gdf(LineString([(0, 0), (100, 0)])), [spec])
        self.assertEqual(sorted(round(g.length) for g in out.geometry[0].geoms), [30, 40])

    def test_open_end_and_other_course_untouched(self):
        gdf = _gdf(LineString([(0, 0), (100, 0)]), LineString([(0, 50), (100, 50)]))
        out, _ = split_waterways(gdf, [WaterSpec("cua", (80, 0), start=(40, 0))])
        self.assertAlmostEqual(out.geometry[0].length, 40)
        self.assertAlmostEqual(out.geometry[1].length, 100)

    def test_lined_stretch_leaves_the_carved_course(self):
        specs = [WaterSpec("sequiola", (20, 0), end=(40, 0), show="lined"), WaterSpec("amagat", (80, 0), start=(40, 0))]
        out, lined = split_waterways(_gdf(LineString([(0, 0), (100, 0)])), specs)
        self.assertIsNone(out.geometry[0])
        self.assertEqual([round(l.length) for l in lined], [40])

    def test_lined_channel_sits_on_the_ground(self):
        concrete, water = lined_meshes([LineString([(0, 0), (20, 0)])], FlatGround(), 1000.0)
        self.assertIsNotNone(concrete)
        self.assertAlmostEqual(concrete.vertices[:, 1].max(), 10.0 + LINED_TOP_M)
        y = water.vertices[:, 1]
        self.assertTrue(np.all(y > 10.0 + LINED_FLOOR_M) and np.all(y < 10.0 + LINED_TOP_M))
        self.assertGreater(water.face_normals[:, 1].min(), 0.9)
        # El fons de dins mira amunt i les parets de fora, cap enfora (no es veuen per dins).
        centers, normals = concrete.triangles_center, concrete.face_normals
        floor = np.isclose(centers[:, 1], 10.0 + LINED_FLOOR_M)
        self.assertTrue(floor.any() and np.all(normals[floor, 1] > 0.9))
        outer = np.abs(np.abs(centers[:, 2]) - concrete.vertices[:, 2].max()) < 1e-6
        self.assertTrue(outer.any())
        self.assertTrue(np.all(np.sign(normals[outer, 2]) == np.sign(centers[outer, 2])))

    def test_lined_channel_moves_off_the_road_ramp(self):
        class RoadGround(FlatGround):
            margin_m, ramp_m = 0.8, 1.2

            def road_distance(self, xs, ys):
                return np.maximum(np.abs(np.asarray(ys, dtype=float)) - 3.0, 0.0)  # calçada de 6 m

        concrete, _ = lined_meshes([LineString([(0, 3.5), (30, 3.5)])], RoadGround(), 1000.0)
        # Tota la canaleta queda a la part plana: a més de 2 m de la vora de la calçada.
        self.assertGreater(np.abs(concrete.vertices[:, 2]).min() - 3.0, 2.0 - 1e-6)

    def test_project_specs_load(self):
        specs = load_water_specs(Path(__file__).with_name("water.yaml"), 0.0, 0.0)
        self.assertTrue(any(s.show == "lined" for s in specs))
        self.assertTrue(any(s.show == "none" for s in specs))


if __name__ == "__main__":
    unittest.main()
