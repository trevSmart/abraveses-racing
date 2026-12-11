"""Subdivisió conforme de les malles enganxades al relleu (calçada i voreres)."""

import sys
import unittest
from pathlib import Path

import numpy as np
import shapely
import trimesh
from shapely.geometry import Polygon

sys.path.insert(0, str(Path(__file__).resolve().parent))

from lib.mesh import subdivide_conforming  # noqa: E402


def _t_junctions(verts: np.ndarray, faces: np.ndarray) -> int:
    """Vèrtexs que cauen dins una aresta sense ser-ne un extrem."""
    edges = np.unique(np.sort(faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), axis=1), axis=0)
    hits = 0
    for a, b in edges:
        d = verts[b] - verts[a]
        t = (verts - verts[a]) @ d / (d @ d)
        off = np.linalg.norm(verts - (verts[a] + np.outer(t, d)), axis=1)
        hits += int(((t > 1e-6) & (t < 1 - 1e-6) & (off < 1e-6)).sum())
    return hits


class SubdivideConformingTest(unittest.TestCase):
    def setUp(self) -> None:
        # Un tram de carrer: triangles llargs que travessen la calçada, com els de `_road_meshes`.
        poly = Polygon([(0, 0), (60, 3), (62, 9), (1, 7)])
        v2, self.faces = trimesh.creation.triangulate_polygon(shapely.segmentize(poly, 2.5))
        self.verts = np.column_stack([v2, np.zeros(len(v2))])

    def test_no_t_junctions_and_short_edges(self) -> None:
        v, f = subdivide_conforming(self.verts, self.faces, max_edge=2.0)
        self.assertEqual(_t_junctions(v, f), 0)
        lengths = np.linalg.norm(v[f[:, [0, 1, 2]]] - v[f[:, [1, 2, 0]]], axis=2)
        self.assertLessEqual(lengths.max(), 2.0)

    def test_area_and_winding_kept(self) -> None:
        v, f = subdivide_conforming(self.verts, self.faces, max_edge=3.0)

        def signed(vs, fs):
            a, b, c = vs[fs[:, 0]], vs[fs[:, 1]], vs[fs[:, 2]]
            return np.cross(b - a, c - a)[:, 2] / 2.0

        before, after = signed(self.verts, self.faces), signed(v, f)
        self.assertAlmostEqual(after.sum(), before.sum(), places=6)
        self.assertTrue(np.all(np.sign(after) == np.sign(before[0])))

    def test_only_the_outline_is_open(self) -> None:
        # Les úniques vores obertes són el contorn del polígon: per dins no hi ha escletxes.
        v, f = subdivide_conforming(self.verts, self.faces, max_edge=2.0)
        mesh = trimesh.Trimesh(v, f, process=False)
        base = trimesh.Trimesh(self.verts, self.faces, process=False)
        self.assertAlmostEqual(mesh.outline().length, base.outline().length, places=6)

if __name__ == "__main__":
    unittest.main()
