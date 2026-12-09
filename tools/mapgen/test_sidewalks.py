"""Voreres de sidewalks.py: on va la vorada, on s'afegeix asfalt i on s'acaba la vorera."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Point, box
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))

from sidewalks import (  # noqa: E402
    Piece,
    STREET_ATTR,
    StreetLayout,
    Stretch,
    street_axes,
    stretches_from_spec,
    _centerline_runs,
    _dash_mesh,
    _open_point_gaps,
    _takes_centerline,
    road_centerlines,
    _prism,
    facade_offsets,
    fill_short_gaps,
    kerb_offsets,
    paint_dashes,
    side_of,
    street_layout,
)

SIDEWALK = {"width_m": 1.2, "kerb_m": 0.13, "color": [170, 165, 150], "kerb_color": [190, 186, 176]}


def _street(north_y: float = 4.5, south_y: float = -4.5, gap=None):
    """Eix y = 0 de x = 0 a 60, calçada de l'OSM de 6 m i parcel·les a partir de `north_y` i
    `south_y`. `gap`: (x0, x1) sense parcel·la al nord (una cruïlla o un portal)."""
    axis = LineString([(0, 0), (60, 0)])
    road = axis.buffer(3.0, cap_style=2)
    north = box(-10, north_y, 70, 30)
    if gap:
        north = north.difference(box(gap[0], north_y - 1, gap[1], 31))
    parcels = unary_union([north, box(-10, -30, 70, south_y)])
    return axis, road, parcels


def _both(kind: str = "sidewalk", spec=None) -> list[Stretch]:
    spec = spec or SIDEWALK
    return [Stretch(1, 0, 60, kind, spec), Stretch(-1, 0, 60, kind, spec)]


def _area(pieces, kind: str, side_y: float) -> float:
    return sum(p.poly.area for p in pieces if p.kind == kind and np.sign(p.poly.centroid.y) == np.sign(side_y))


class OffsetsTest(unittest.TestCase):
    def test_compass_side(self) -> None:
        axis = LineString([(0, 0), (10, 0)])
        self.assertEqual(side_of(axis, "N"), 1)
        self.assertEqual(side_of(axis, "S"), -1)
        self.assertEqual(side_of(LineString([(10, 0), (0, 0)]), "N"), -1)

    def test_short_gap_is_filled_and_long_one_kept(self) -> None:
        d = np.array([2.0, np.nan, np.nan, 3.0] + [np.nan] * 40 + [2.0])
        out = fill_short_gaps(d, 0.5, 14.0)
        np.testing.assert_allclose(out[:4], [2.0, 2 + 1 / 3, 2 + 2 / 3, 3.0])
        self.assertTrue(np.isnan(out[10]))

    def test_parcel_deep_in_the_road_moves_to_its_edge(self) -> None:
        out = facade_offsets(np.array([0.5, 2.6, 4.0, np.nan]), 3.0)
        np.testing.assert_allclose(out[:3], [3.2, 2.6, 4.0])
        self.assertTrue(np.isnan(out[3]))

    def test_narrow_street_thins_the_sidewalks(self) -> None:
        d = np.full(20, 3.0)
        w = np.full(20, 1.2)
        kl, kr = kerb_offsets(d, d, w, w, 4.4, 2)
        np.testing.assert_allclose(kl + kr, 4.4, atol=1e-6)

    def test_road_shifts_away_from_the_tight_side(self) -> None:
        # L'eix va a 0,8 m de les parcel·les del sud i a 5 m de les del nord.
        n = np.full(20, 5.0)
        s = np.full(20, 0.8)
        w = np.full(20, 1.0)
        kl, kr = kerb_offsets(n, s, w, w, 4.0, 2)
        self.assertAlmostEqual(float(kl[10]), 4.1)  # voreres a 0,9: només hi caben 1,8 m
        self.assertLess(float(kr[10]), 0.0)  # la vorada sud és a l'altra banda de l'eix


class LayoutTest(unittest.TestCase):
    def test_wide_street_gets_sidewalks_and_extra_asphalt(self) -> None:
        axis, road, parcels = _street()
        lay = street_layout(axis, road, parcels, _both(), 3.0)
        for side_y in (1, -1):
            self.assertGreater(_area(lay.pieces, "sidewalk", side_y), 50.0)
            self.assertGreater(_area(lay.pieces, "kerb", side_y), 8.0)
        # De la calçada (3 m) a la vorada (4,5 − 1,2 = 3,3 m): asfalt afegit.
        added = unary_union(lay.asphalt)
        self.assertTrue(added.contains(Point(30, 3.15)))
        self.assertTrue(added.contains(Point(30, -3.15)))
        walks = unary_union([p.poly for p in lay.pieces])
        self.assertTrue(walks.contains(Point(30, 4.0)))
        self.assertFalse(walks.contains(Point(30, 3.1)))

    def test_sidewalk_tucks_under_the_facade(self) -> None:
        axis, road, parcels = _street()
        lay = street_layout(axis, road, parcels, _both(), 3.0)
        walks = unary_union([p.poly for p in lay.pieces])
        self.assertTrue(walks.contains(Point(30, 4.6)))
        self.assertFalse(walks.contains(Point(30, 5.0)))

    def test_junction_breaks_the_sidewalk(self) -> None:
        axis, road, parcels = _street(gap=(15, 40))
        lay = street_layout(axis, road, parcels, _both(), 3.0)
        walks = unary_union([p.poly for p in lay.pieces])
        self.assertFalse(walks.intersects(Point(27.5, 4.0).buffer(0.5)))
        self.assertTrue(walks.contains(Point(10, 4.0)))

    def test_short_gap_keeps_the_sidewalk(self) -> None:
        axis, road, parcels = _street(gap=(28, 31))
        lay = street_layout(axis, road, parcels, _both(), 3.0)
        walks = unary_union([p.poly for p in lay.pieces])
        self.assertTrue(walks.contains(Point(29.5, 4.0)))

    def test_side_street_is_not_covered(self) -> None:
        axis, road, parcels = _street(gap=(15, 40))
        side = LineString([(27.5, 0), (27.5, 30)]).buffer(2.5, cap_style=2)
        lay = street_layout(axis, road.union(side), parcels, _both(), 3.0)
        walks = unary_union([p.poly for p in lay.pieces])
        self.assertAlmostEqual(walks.intersection(side.difference(road)).area, 0.0, places=3)

    def test_asphalt_to_the_wall_with_a_dirt_strip(self) -> None:
        axis, road, parcels = _street()
        spec = {"verge_m": 0.35, "verge_color": [140, 120, 100]}
        lay = street_layout(axis, road, parcels, [Stretch(-1, 0, 60, "asphalt", spec)], 3.0)
        self.assertTrue(unary_union(lay.asphalt).contains(Point(30, -4.0)))
        verge = unary_union([p.poly for p in lay.pieces if p.kind == "verge"])
        self.assertTrue(verge.contains(Point(30, -4.35)))
        self.assertFalse(any(p.kind == "sidewalk" for p in lay.pieces))


class FieldTest(unittest.TestCase):
    def test_no_sidewalk_street_stops_before_a_field(self) -> None:
        # Parcel·la del nord a 7,9 m (un camp): asfalt fins a 2 m de la calçada de l'OSM i voral de
        # terra de 2,5 m més (fins a 7,5 m de l'eix); després, el camp.
        axis, road, parcels = _street(north_y=7.9)
        lay = street_layout(axis, road, parcels, [Stretch(1, 0, 60, "asphalt", {})], 3.0)
        self.assertTrue(unary_union(lay.asphalt).contains(Point(30, 4.5)))
        verge = unary_union([p.poly for p in lay.pieces if p.kind == "verge"])
        self.assertTrue(verge.contains(Point(30, 6.0)))
        self.assertFalse(verge.union(unary_union(lay.asphalt)).contains(Point(30, 7.7)))

    def test_no_sidewalk_street_reaches_under_the_facade(self) -> None:
        axis, road, parcels = _street(north_y=4.0)
        lay = street_layout(axis, road, parcels, [Stretch(1, 0, 60, "asphalt", {})], 3.0)
        self.assertTrue(unary_union(lay.asphalt).contains(Point(30, 4.15)))
        self.assertFalse(any(p.kind == "verge" for p in lay.pieces))


class StreetsTest(unittest.TestCase):
    def test_branches_become_pieces_and_within_clips(self) -> None:
        import geopandas as gpd

        rows = gpd.GeoDataFrame(geometry=[LineString([(0, 0), (100, 0)]), LineString([(50, 0), (50, 40)])])
        self.assertEqual(len(street_axes(rows)), 2)
        clipped = street_axes(rows, within=[0, -5, 30, 5])
        self.assertEqual(len(clipped), 1)
        self.assertAlmostEqual(clipped[0].length, 30.0)

    def test_stretch_only_on_its_piece_and_side_follows_the_turn(self) -> None:
        # Una peça que va cap a l'est i gira cap al nord: el tram de la part nord, al costat E.
        axis = LineString([(0, 0), (50, 0), (50, 50)])
        spec = {"default": {"kind": "asphalt"}, "stretches": [{"side": "E", "from": [50, 20], "to": [50, 45], "kind": "sidewalk"}]}
        _, st = stretches_from_spec(axis, spec, 0.0, 0.0)
        walk = [s for s in st if s.kind == "sidewalk"]
        self.assertEqual(len(walk), 1)
        self.assertEqual(walk[0].side, -1)  # anant cap al nord, l'est és a la dreta
        other = LineString([(0, 100), (40, 100)])
        _, st2 = stretches_from_spec(other, spec, 0.0, 0.0)
        self.assertFalse(any(s.kind == "sidewalk" for s in st2))

    def test_crossing_streets_do_not_overlap(self) -> None:
        first = StreetLayout([Piece(box(0, 0, 10, 2), "sidewalk", 0.13, (1, 1, 1))], [box(0, 2, 10, 3)], ["paved"])
        second = StreetLayout([Piece(box(5, 0, 15, 2), "sidewalk", 0.13, (1, 1, 1))], [box(5, 1, 15, 4)], ["dirt"])
        rest = second.without(first)
        self.assertAlmostEqual(sum(p.poly.area for p in rest.pieces), 10.0)
        self.assertAlmostEqual(sum(a.area for a in rest.asphalt), 30.0 - 5.0 - 5.0)
        self.assertEqual(set(rest.surfaces), {"dirt"})


class _FlatGround:
    ox = 0.0
    oy = 0.0

    def height(self, xs, ys, raised=True):
        return np.zeros(np.shape(xs))


class CenterLineTest(unittest.TestCase):
    def test_centre_is_midway_between_the_kerbs(self) -> None:
        n = 81
        pts = np.stack([np.linspace(0, 40, n), np.zeros(n)], axis=1)
        normals = np.tile([0.0, 1.0], (n, 1))
        runs = _centerline_runs(pts, normals, np.full(n, 2.0), np.full(n, 4.0), None, True)
        self.assertEqual(len(runs), 1)
        ys = [c[1] for c in runs[0].line.coords]
        self.assertTrue(all(abs(y + 1.0) < 0.05 for y in ys))

    def test_a_junction_opens_a_gap(self) -> None:
        axis, road, parcels = _street()
        side = LineString([(30, -20), (30, 20)])
        lay = street_layout(axis, road, parcels, _both(), 3.0, centerline=True, junctions=side)
        self.assertGreaterEqual(len(lay.centerlines), 2)
        line = unary_union([c.line for c in lay.centerlines])
        self.assertGreater(line.distance(Point(30, 0)), 3.0)
        self.assertLess(line.distance(Point(8, 0)), 0.4)
        self.assertLess(line.distance(Point(52, 0)), 0.4)

    def test_dashes_are_short_and_separated_by_twice_the_dash(self) -> None:
        spans = paint_dashes(LineString([(0, 0), (40, 0)]), 2.0, 4.0)
        self.assertGreaterEqual(len(spans), 5)
        for s0, s1 in spans:
            self.assertAlmostEqual(s1 - s0, 2.0, delta=0.05)
        gaps = [spans[i + 1][0] - spans[i][1] for i in range(len(spans) - 1)]
        self.assertTrue(all(abs(g - 4.0) < 0.05 for g in gaps))

    def test_a_crosswalk_splits_the_line(self) -> None:
        line = LineString([(0, 0), (40, 0)])
        parts = _open_point_gaps(line, 0.0, [(Point(20, 0.2), 3.0)])
        self.assertEqual(len(parts), 2)
        covered = unary_union([p for p, _ in parts])
        self.assertGreater(covered.distance(Point(20, 0)), 2.0)

    def test_a_side_street_that_only_touches_the_road_is_left_blank(self) -> None:
        road = LineString([(0, 0), (100, 0)])
        branch = LineString([(40, 0), (40, 30)])
        self.assertTrue(_takes_centerline(road, road))
        self.assertFalse(_takes_centerline(branch, road))

    def test_the_axis_line_fills_outside_the_kerb_stretch_and_stops_at_a_junction(self) -> None:
        road = LineString([(0, 0), (120, 0)])
        covered = LineString([(30, 0), (80, 0)])
        side = LineString([(10, -20), (10, 20)])
        runs = road_centerlines(road, covered, side, {"width_m": 0.12, "dash_m": 2.0, "gap_m": 4.0})
        line = unary_union([c.line for c in runs])
        self.assertGreater(line.distance(Point(50, 0)), 1.0)  # el tram entre vorades no es repeteix
        self.assertLess(line.distance(Point(100, 0)), 0.4)
        self.assertGreater(line.distance(Point(10, 0)), 3.0)  # la cruïlla queda oberta

    def test_dash_sits_above_the_road_and_points_up(self) -> None:
        mesh = _dash_mesh(LineString([(0, 0), (10, 0)]), 1.0, 3.0, 0.12, 10.0, _FlatGround())
        self.assertIsNotNone(mesh)
        self.assertGreater(float(mesh.vertices[:, 1].min()), 0.03)
        top = mesh.face_normals[:, 1] > 0.5
        self.assertGreater(int(top.sum()), 0)
        self.assertEqual(mesh.vertex_attributes[STREET_ATTR].shape[1], 3)


class PrismTest(unittest.TestCase):
    def test_faces_point_out_and_up(self) -> None:
        mesh = _prism(box(0, 0, 4, 1), lambda xs, ys: np.zeros(len(xs)), 0.15, np.array([200, 200, 200, 255]))
        center = mesh.vertices.mean(axis=0)
        for face, normal in zip(mesh.faces, mesh.face_normals):
            mid = mesh.vertices[face].mean(axis=0)
            if abs(normal[1]) > 0.9:
                self.assertGreater(normal[1], 0)  # la cara de dalt, cap amunt
            else:
                self.assertGreater(float(np.dot(normal, mid - center)), 0)  # les laterals, cap enfora


if __name__ == "__main__":
    unittest.main()
