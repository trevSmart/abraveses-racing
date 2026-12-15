"""Build terrain, roads, buildings and export world.glb + heightmap."""

from __future__ import annotations

import argparse
from dataclasses import dataclass, field
import json
import random
import shutil
import subprocess
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
import shapely
import trimesh
from PIL import Image
from scipy import ndimage
from shapely import affinity
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
from lib.config import ensure_parent, load_config, utm_origin, wgs84_to_utm  # noqa: E402
from lib.mesh import subdivide_conforming  # noqa: E402
from poles import build_power_poles  # noqa: E402
from village import concat_tagged, tag_house  # noqa: E402


class DemSampler:
    """Interpolació bilineal del MDT (src.sample() és nearest i fa graons de 5 m)."""

    def __init__(self, dem_path: Path) -> None:
        with rasterio.open(dem_path) as src:
            data = src.read(1).astype(np.float64)
            self.inv = ~src.transform
        # El MDT reprojectat té cel·les a 0 sense marcar com a nodata.
        bad = ~np.isfinite(data) | (data <= 0)
        if bad.all():
            raise RuntimeError("DEM has no valid elevations")
        if bad.any():
            idx = ndimage.distance_transform_edt(bad, return_distances=False, return_indices=True)
            data = data[tuple(idx)]
        self.data = data

    def __call__(self, x: np.ndarray | float, y: np.ndarray | float) -> np.ndarray:
        x = np.asarray(x, dtype=np.float64)
        y = np.asarray(y, dtype=np.float64)
        inv = self.inv
        col = inv.a * x + inv.b * y + inv.c
        row = inv.d * x + inv.e * y + inv.f
        coords = np.vstack([row.ravel() - 0.5, col.ravel() - 0.5])
        vals = ndimage.map_coordinates(self.data, coords, order=1, mode="nearest")
        return vals.reshape(x.shape)


# Mida de les cel·les en què es parteixen els polígons per buscar-ne el més proper.
SPLIT_CELL_M = 20.0


def split_polys(polys: list[Polygon], cell_m: float = SPLIT_CELL_M) -> list:
    """Parteix els polígons en trossos de `cell_m` × `cell_m`. La distància a la unió dels trossos és
    la mateixa que als polígons, però la capsa de cada tros és petita: una carretera sencera té una
    capsa de mig mapa, i l'STRtree acabava calculant la distància exacta a centenars de vèrtexs per
    a cada punt."""
    out = []
    for p in polys:
        x0, y0, x1, y1 = p.bounds
        if x1 - x0 <= cell_m and y1 - y0 <= cell_m:
            out.append(p)
            continue
        for cx in np.arange(np.floor(x0 / cell_m) * cell_m, x1, cell_m):
            for cy in np.arange(np.floor(y0 / cell_m) * cell_m, y1, cell_m):
                q = shapely.clip_by_rect(p, cx, cy, cx + cell_m, cy + cell_m)
                if not q.is_empty:
                    out.append(q)
    return out


def nearest_distance(
    tree: shapely.STRtree | None, xs: np.ndarray, ys: np.ndarray, max_m: float | None = None
) -> np.ndarray:
    """Distància de cada punt a la geometria més propera de `tree`. Amb `max_m`, només fins a
    aquesta distància (molt més ràpid); més enllà dona inf."""
    xs = np.asarray(xs, dtype=np.float64)
    ys = np.asarray(ys, dtype=np.float64)
    dist = np.full(xs.size, np.inf)
    if tree is None:
        return dist.reshape(xs.shape)
    pts = shapely.points(xs.ravel(), ys.ravel())
    idx, d = tree.query_nearest(pts, max_distance=max_m, return_distance=True, all_matches=False)
    dist[idx[0]] = d
    return dist.reshape(xs.shape)


class Ground:
    """Alçada local del terreny: MDT + llits dels rius i sèquies + elevació fora dels camins (els
    carrers queden en una pista enfonsada).

    Les voreres i els vorals (`street`, de sidewalks.py) compten com a carrer: el terreny no s'hi
    eleva i queda sota la llosa. Amb `surface=True`, `height` hi dona l'alçada de la vorera, i les
    cases, les tàpies i els pals hi queden recolzats."""

    def __init__(
        self,
        dem: DemSampler,
        ox: float,
        oy: float,
        z_min: float,
        road_polys: list[Polygon],
        cfg: dict,
        water=None,
        street=None,
    ) -> None:
        self.dem = dem
        self.ox = ox
        self.oy = oy
        self.z_min = z_min
        self.road_polys = road_polys
        pieces = list(street.pieces) if street is not None else []
        self.street_polys = [p.poly for p in pieces]
        self.street_tops = np.array([p.top_m for p in pieces], dtype=np.float64)
        self.street_tree = shapely.STRtree(self.street_polys) if pieces else None
        flat = split_polys(list(road_polys) + self.street_polys)
        self.tree = shapely.STRtree(flat) if flat else None
        self.raise_m = float(cfg.get("offroad_raise_m", 0.5))
        self.margin_m = float(cfg.get("offroad_margin_m", 0.8))
        self.ramp_m = float(cfg.get("offroad_ramp_m", 1.2))
        self.water = water

    def road_distance(self, xs: np.ndarray, ys: np.ndarray, max_m: float | None = None) -> np.ndarray:
        """Distància a la calçada o la vorera més propera. Amb `max_m`, inf més enllà."""
        return nearest_distance(self.tree, xs, ys, max_m)

    @property
    def ramp_end_m(self) -> float:
        """Distància a partir de la qual el terreny ja és del tot elevat (`_offroad` = 1)."""
        return self.margin_m + self.ramp_m

    def _offroad(self, road_dist: np.ndarray) -> np.ndarray:
        """0 a la calçada i el marge, 1 un cop passat el talús."""
        return np.clip((road_dist - self.margin_m) / self.ramp_m, 0.0, 1.0)

    def offroad_raise(self, xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
        # Sota la carretera el terreny baixa una mica perquè no faci z-fighting amb la calçada.
        return -0.08 + (self.raise_m + 0.08) * self._offroad(self.road_distance(xs, ys, self.ramp_end_m))

    def in_water(self, xs: np.ndarray, ys: np.ndarray, margin_m: float = 0.5) -> np.ndarray:
        xs = np.asarray(xs, dtype=np.float64)
        if self.water is None:
            return np.zeros(xs.shape, dtype=bool)
        return (self.water.water_distance(xs, ys) < margin_m).reshape(xs.shape)

    def street_top(self, xs: np.ndarray, ys: np.ndarray, reach_m: float = 0.2) -> np.ndarray:
        """Alçada de la vorera o el voral sobre la calçada; NaN fora (a més de `reach_m`)."""
        top = np.full(xs.size, np.nan)
        if self.street_tree is None:
            return top.reshape(xs.shape)
        pts = shapely.points(xs.ravel(), ys.ravel())
        idx = self.street_tree.query_nearest(pts, max_distance=reach_m, all_matches=False)
        top[idx[0]] = self.street_tops[idx[1]]
        return top.reshape(xs.shape)

    def height(
        self, xs: np.ndarray | float, ys: np.ndarray | float, raised: bool = True, surface: bool = True
    ) -> np.ndarray:
        """`raised`: amb l'elevació de fora dels camins. `surface`: sobre una vorera, la seva
        alçada (per recolzar-hi coses); el terreny la demana sense, perquè quedi sota la llosa."""
        xs = np.asarray(xs, dtype=np.float64)
        ys = np.asarray(ys, dtype=np.float64)
        dem = self.dem(self.ox + xs, self.oy + ys)
        # Més enllà de la rampa, la distància exacta no canvia res (`_offroad` = 1).
        road = self.road_distance(xs, ys, self.ramp_end_m)
        t = self._offroad(road)
        h = dem - self.z_min
        if self.water is not None:
            # Els camins passen per sobre (pont o alcantarella): sota la calçada no s'excava.
            h = h + self.water.carve(xs, ys, dem).reshape(xs.shape) * t
        if raised:
            h = h - 0.08 + (self.raise_m + 0.08) * t
            if surface and self.street_tree is not None:
                top = self.street_top(xs, ys)
                h = np.where(np.isfinite(top), dem - self.z_min + 0.03 + np.nan_to_num(top), h)
        return h


def _sanitize_vertices(mesh: trimesh.Trimesh) -> None:
    v = mesh.vertices
    ok = np.isfinite(v).all(axis=1)
    if ok.all():
        return
    fill = float(np.nanmin(v[np.isfinite(v)])) if np.any(np.isfinite(v)) else 0.0
    bad = ~ok
    v[bad] = fill
    mesh.vertices = v


def _grid(size: float, res: int) -> tuple[np.ndarray, np.ndarray]:
    half = size / 2.0
    lin = np.linspace(-half, half, res)
    return np.meshgrid(lin, lin)


def _build_heightmap(cfg: dict, dem: DemSampler) -> dict:
    ox, oy = utm_origin(cfg)
    size = float(cfg["terrain_size_m"])
    res = int(cfg["terrain_resolution"])
    gx, gy = _grid(size, res)
    elev = dem(ox + gx, oy + gy)
    z_min = float(elev.min())
    z_max = float(elev.max())
    z_range = max(z_max - z_min, 1.0)
    norm = (elev - z_min) / z_range
    img16 = (norm * 65535.0).astype(np.uint16)
    height_path = ensure_parent(cfg["paths"]["heightmap_png"])
    Image.fromarray(img16).save(height_path)

    meta = {
        "utm_epsg": cfg["utm_epsg"],
        "origin_utm_x": ox,
        "origin_utm_y": oy,
        "size_m": size,
        "resolution": res,
        "elevation_min_m": z_min,
        "elevation_max_m": z_max,
        "elevation_range_m": z_range,
        # Retall nítid (terrain_center.jpg). El desplaçament és en metres locals (est, nord)
        # respecte del centre del quadrat; 0 = el retall és al centre.
        "ortho_center_m": float(cfg.get("ortho_center_m", 0)),
        "ortho_center_offset_m": [float(v) for v in (cfg.get("ortho_center_offset_m") or [0.0, 0.0])],
    }
    meta_path = ensure_parent(cfg["paths"]["world_meta_json"])
    with meta_path.open("w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    assets_dir = Path(cfg["paths"]["world_glb"]).parent
    assets_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy(height_path, assets_dir / "heightmap.png")
    shutil.copy(meta_path, assets_dir / "world_meta.json")
    print(f"Heightmap → {height_path}")
    return meta


def _compress_world(raw_glb: Path, out_glb: Path) -> None:
    """Passa el GLB pel compressor de la web: el joc no carrega el fitxer sense comprimir."""
    web_dir = Path(__file__).resolve().parents[2] / "web"
    subprocess.run(
        ["node", "scripts/compress-world.mjs", str(raw_glb.resolve()), str(out_glb.resolve())],
        cwd=web_dir,
        check=True,
    )


def _terrain_mesh(ground: Ground, meta: dict, res: int) -> trimesh.Trimesh:
    gx, gy = _grid(float(meta["size_m"]), res)
    z = ground.height(gx, gy, surface=False)
    if ground.water is not None:
        surf = ground.water.surface_y(ground, gx, gy)
        cap = np.isfinite(surf)
        z = np.where(cap, np.minimum(z, surf), z)
    vertices = np.column_stack([gx.ravel(), z.ravel(), -gy.ravel()])
    j, i = np.meshgrid(np.arange(res - 1), np.arange(res - 1), indexing="ij")
    a = (j * res + i).ravel()
    b = a + 1
    c = a + res
    d = c + 1
    # Ordre antihorari vist des de dalt (+Y) un cop invertit l'eix Z.
    faces = np.concatenate([np.column_stack([a, b, c]), np.column_stack([b, d, c])])
    mesh = trimesh.Trimesh(vertices=vertices, faces=faces, process=False)
    mesh.visual.face_colors = [255, 255, 255, 255]
    return mesh


# To de reserva del talús quan l'ortofoto només veu mur, teula o asfalt (sRGB).
SHOULDER_FALLBACK_SRGB = (176, 156, 128)


def groundish_mask(rgb: np.ndarray) -> np.ndarray:
    """Píxels de sòl, formigó clar o herba. Fora queden les teules, els murs rosats i l'asfalt:
    són el que la foto estira sobre el talús del carrer."""
    rgb = rgb.astype(np.float32)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx = rgb.max(axis=2)
    chroma = mx - rgb.min(axis=2)
    value = rgb.mean(axis=2)
    sat = chroma / (mx + 1e-3)
    hue = np.where(r >= mx, 60.0 * (g - b) / np.maximum(chroma, 1e-3), 99.0)
    exg = (2 * g - r - b) / (r + g + b + 1e-3)
    soil = (hue > 18.0) & (hue < 70.0) & (chroma > 10.0) & (value > 70.0) & (value < 210.0)
    concrete = (sat < 0.16) & (value >= 145.0) & (value < 220.0)
    grass = (exg > 0.04) & (value > 65.0) & (value < 190.0)
    return soil | concrete | grass


def shoulder_tone(rgb: np.ndarray, window: int = 5) -> np.ndarray:
    """To de terra (sRGB) per píxel: mitjana dels píxels de sòl de la finestra."""
    keep = groundish_mask(rgb).astype(np.float32)
    acc = np.stack(
        [ndimage.uniform_filter(rgb[..., i].astype(np.float32) * keep, size=window) for i in range(3)],
        axis=-1,
    )
    weight = ndimage.uniform_filter(keep, size=window)
    fallback = np.array(SHOULDER_FALLBACK_SRGB, dtype=np.float32)
    tone = np.where(weight[..., None] > 0.02, acc / np.maximum(weight[..., None], 1e-3), fallback)
    return np.clip(np.rint(tone), 0, 255).astype(np.uint8)


def bank_factor(offroad_t: np.ndarray, paved_dist: np.ndarray, reach_m: float = 2.3) -> np.ndarray:
    """1 al peu del talús d'un carrer asfaltat, 0 al capdamunt i a qualsevol altre lloc.
    El talús d'un camí de terra queda a 0: allà la foto sí que hi va."""
    near = paved_dist <= reach_m
    return np.where(near, 1.0 - np.clip(offroad_t, 0.0, 1.0), 0.0).astype(np.float32)


def _poly_distance(
    polys: list[Polygon], xs: np.ndarray, ys: np.ndarray, max_m: float | None = None
) -> np.ndarray:
    tree = shapely.STRtree(split_polys(polys)) if polys else None
    return nearest_distance(tree, xs, ys, max_m)


def _shoulder_tone_linear(tone: np.ndarray, size_m: float, xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
    """To de terra en lineal (0–1), el mateix espai que l'ortofoto un cop al shader."""
    n = tone.shape[1]
    col = (xs + size_m / 2.0) / size_m * n
    row = (size_m / 2.0 - ys) / size_m * n
    c = np.clip(np.rint(col).astype(int), 0, n - 1)
    r = np.clip(np.rint(row).astype(int), 0, tone.shape[0] - 1)
    srgb = tone[r, c].astype(np.float32)
    return (np.clip(srgb, 0.0, 255.0) / 255.0) ** 2.2


def _terrain_tiles(
    ground: Ground,
    meta: dict,
    res: int,
    tiles: int,
    paved_polys: list[Polygon] | None = None,
    ortho=None,
) -> list[tuple[str, trimesh.Trimesh]]:
    """Terreny partit en tiles×tiles trossos perquè el joc en pugui descartar els que queden
    fora de càmera. Les normals es calculen sobre la malla sencera: sense costures de llum.

    Cada vèrtex porta `bank` (1 al peu del talús asfaltat, 0 al capdamunt) i `tone` (to de
    terra). Al pendent el joc deixa la foto i pinta aquest to amb el gra del terra; cap al
    camp es fon amb l'ortofoto, sense un tall sec."""
    full = _terrain_mesh(ground, meta, res)
    _sanitize_vertices(full)
    normals = full.vertex_normals
    verts = full.vertices
    xs, ys = verts[:, 0], -verts[:, 2]
    # Totes dues distàncies només es fan servir fins a la rampa: més enllà, inf.
    reach_m = ground.ramp_end_m + 0.3
    road_d = ground.road_distance(xs, ys, ground.ramp_end_m).ravel()
    offroad_t = np.clip((road_d - ground.margin_m) / ground.ramp_m, 0.0, 1.0)
    paved_d = _poly_distance(paved_polys or [], xs, ys, reach_m).ravel()
    size_m = float(meta["size_m"])
    tone = None
    if ortho is not None:
        cell_m = 3.0
        n = max(8, int(round(size_m / cell_m)))
        small = np.asarray(Image.fromarray(ortho.rgb).resize((n, n), Image.BOX))
        tone = shoulder_tone(small, window=max(3, int(round(12.0 / cell_m)) | 1))
    cells = res - 1
    bounds = np.linspace(0, cells, tiles + 1).round().astype(int)
    bank = bank_factor(offroad_t, paved_d, reach_m)
    out = []
    for tj in range(tiles):
        for ti in range(tiles):
            i0, i1 = bounds[ti], bounds[ti + 1]
            j0, j1 = bounds[tj], bounds[tj + 1]
            cols = np.arange(i0, i1 + 1)
            rows = np.arange(j0, j1 + 1)
            idx = (rows[:, None] * res + cols[None, :]).ravel()
            w = len(cols)
            jj, ii = np.meshgrid(np.arange(len(rows) - 1), np.arange(w - 1), indexing="ij")
            a = (jj * w + ii).ravel()
            b, c = a + 1, a + w
            d = c + 1
            faces = np.concatenate([np.column_stack([a, b, c]), np.column_stack([b, d, c])])
            tv = verts[idx]
            tile = trimesh.Trimesh(vertices=tv, faces=faces, process=False)
            tile.vertex_normals = normals[idx]
            if tone is not None:
                colors = _shoulder_tone_linear(tone, size_m, tv[:, 0], -tv[:, 2])
            else:
                fallback = np.array(SHOULDER_FALLBACK_SRGB, dtype=np.float32) / 255.0
                colors = np.tile(fallback**2.2, (len(tv), 1))
            # El glTF exigeix el prefix _; el joc els reanomena a `bank` i `tone`.
            tile.vertex_attributes["bank"] = np.asarray(bank[idx], dtype=np.float32)
            tile.vertex_attributes["tone"] = np.asarray(colors, dtype=np.float32)
            tile.vertex_normals = normals[idx]
            out.append((f"terrain_{ti}_{tj}", tile))
    print(f"Talussos: {(bank > 0.2).sum()} vèrtexs de carrer asfaltat sense foto projectada")
    return out


def _apply_terrain_uv(mesh: trimesh.Trimesh, meta: dict) -> None:
    """UVs + tiny placeholder — real satellite stays at web/public/terrain.jpg."""
    half = float(meta["size_m"]) / 2.0
    v = mesh.vertices
    u = np.clip((v[:, 0] + half) / meta["size_m"], 0.0, 1.0)
    vv = np.clip((-v[:, 2] + half) / meta["size_m"], 0.0, 1.0)
    placeholder = Image.new("RGB", (4, 4), (240, 240, 235))
    mesh.visual = trimesh.visual.TextureVisuals(
        uv=np.column_stack([u, vv]),
        image=placeholder,
    )


def _is_green_row(row: dict) -> bool:
    landuse = row.get("landuse")
    leisure = row.get("leisure")
    natural = row.get("natural")
    if landuse in {"grass", "meadow", "forest", "orchard", "vineyard", "farmland"}:
        return True
    if leisure in {"park", "garden", "pitch", "playground", "recreation_ground"}:
        return True
    if natural in {"wood", "scrub", "grassland", "tree_row"}:
        return True
    return False


def _green_meshes(gdf: gpd.GeoDataFrame, ground: Ground, exclude=None) -> list[trimesh.Trimesh]:
    meshes: list[trimesh.Trimesh] = []
    # Les lloses verdes no poden tapar la calçada: hi retallem els camins i el talús,
    # i la zona de detall del poble, que ja té parcel·les i arbres reals.
    cutout = unary_union(ground.road_polys).buffer(ground.margin_m) if ground.road_polys else None
    if exclude is not None:
        cutout = exclude if cutout is None else cutout.union(exclude)
    for _, row in gdf.iterrows():
        if not _is_green_row(row.to_dict()):
            continue
        geom = row.geometry
        if geom is None or geom.is_empty:
            continue
        if cutout is not None:
            geom = geom.difference(cutout)
        for poly in _iter_polygons(geom):
            if poly.area < 8.0:
                continue
            base_local = float(ground.height(poly.centroid.x, poly.centroid.y)) + 0.05
            mesh = _shapely_to_y_up_mesh(poly, height=0.18, base_y=base_local)
            if not mesh:
                continue
            tag = row.get("leisure") or row.get("landuse") or row.get("natural") or "green"
            if tag in {"forest", "wood", "scrub"} or row.get("landuse") == "forest":
                color = [72, 168, 88, 255]
            elif tag in {"pitch", "playground"}:
                color = [92, 178, 98, 255]
            else:
                color = [98, 192, 78, 255]
            mesh.visual.face_colors = color
            meshes.append(mesh)
    return meshes


def _cartoon_building_colors(mesh: trimesh.Trimesh, height: float, base_y: float, seed: float) -> None:
    wall_palette = [(248, 238, 224), (235, 225, 208), (252, 244, 232), (228, 218, 200)]
    roof_palette = [(204, 96, 68), (186, 78, 54), (168, 62, 48), (220, 118, 82)]
    wi = int(abs(seed * 991.0)) % len(wall_palette)
    ri = int(abs(seed * 577.0)) % len(roof_palette)
    wall = wall_palette[wi]
    roof = roof_palette[ri]
    v = mesh.vertices
    fc = np.zeros((len(mesh.faces), 4), dtype=np.uint8)
    for i, face in enumerate(mesh.faces):
        cy = float(v[face, 1].mean())
        rel = (cy - base_y) / max(height, 0.5)
        if rel > 0.78:
            fc[i] = (*roof, 255)
        elif rel > 0.06:
            fc[i] = (*wall, 255)
        else:
            fc[i] = (int(wall[0] * 0.82), int(wall[1] * 0.82), int(wall[2] * 0.82), 255)
    mesh.visual.face_colors = fc


def _scatter_trees(gdf: gpd.GeoDataFrame, cfg: dict, ground: Ground, exclude=None) -> list[list[float]]:
    rng = random.Random(42)
    polys: list[Polygon] = []
    for _, row in gdf.iterrows():
        if not _is_green_row(row.to_dict()):
            continue
        geom = row.geometry
        if geom is None or geom.is_empty:
            continue
        if isinstance(geom, Polygon):
            polys.append(geom)
        else:
            polys.extend(g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon))
    if not polys:
        return []

    trees: list[list[float]] = []
    max_trees = int(cfg.get("tree_max_count", 650))
    for poly in polys:
        if poly.area < 12.0:
            continue
        minx, miny, maxx, maxy = poly.bounds
        density = 28.0 if poly.area > 400 else 40.0
        target = min(int(poly.area / density), 48)
        placed = 0
        attempts = 0
        while placed < target and attempts < target * 12 and len(trees) < max_trees:
            attempts += 1
            px = rng.uniform(minx, maxx)
            py = rng.uniform(miny, maxy)
            if not poly.contains(Point(px, py)):
                continue
            # Cap arbre enmig de la calçada ni a la zona de detall (hi ha els arbres reals).
            if float(ground.road_distance(np.array([px]), np.array([py]))[0]) < 1.5:
                continue
            if exclude is not None and exclude.contains(Point(px, py)):
                continue
            if ground.in_water(np.array([px]), np.array([py]))[0]:
                continue
            y = float(ground.height(px, py)) + 0.05
            scale = rng.uniform(0.75, 1.35)
            trees.append([float(px), y, float(-py), scale])
            placed += 1
    return trees


def _write_trees(cfg: dict, trees: list[list[float]]) -> None:
    path = ensure_parent(cfg["paths"]["trees_json"])
    with path.open("w", encoding="utf-8") as f:
        json.dump({"trees": trees}, f)
    print(f"Trees → {path} ({len(trees)} instances)")


def _waterways_for_map(cfg: dict, ox: float, oy: float, half: float) -> list[dict]:
    """Eixos d'aigua en (x, z) locals i ample aproximat (m) per al minimapa."""
    path = Path(cfg["paths"].get("water_geojson", ""))
    if not path.is_file():
        return []
    from water import LINED_INNER_M, split_waterways

    table = cfg.get("waterways", {})
    gdf, lined = split_waterways(_local_geom(gpd.read_file(path), ox, oy), _water_specs(ox, oy), quiet=True)
    gdf = gpd.clip(gdf[gdf.geometry.notna()], box(-half, -half, half, half))
    out: list[dict] = []
    for line in lined:
        points = [[round(x, 2), round(-y, 2)] for x, y in line.coords]
        out.append({"kind": "ditch", "width": LINED_INNER_M, "points": points})
    for _, row in gdf.iterrows():
        kind = row.get("kind")
        spec = table.get(kind)
        if not spec or row.geometry is None or row.geometry.is_empty:
            continue
        width = float(spec.get("bed_m", 2.0))
        geom = row.geometry
        lines = [geom] if isinstance(geom, LineString) else list(getattr(geom, "geoms", []))
        for line in lines:
            if not isinstance(line, LineString) or line.length < 0.5:
                continue
            points = [[round(x, 2), round(-y, 2)] for x, y in line.coords]
            out.append({"kind": str(kind), "width": round(width, 2), "points": points})
    return out


def _write_streets(cfg: dict, gdf: gpd.GeoDataFrame, ox: float, oy: float, half: float) -> None:
    """Polilínies en coordenades locals (x, z): `streets` (amb nom, per al minimapa i el rètol),
    `roads` (graf de l'autopilot) i `waterways` (cursos d'aigua)."""
    streets: list[dict] = []
    roads: list[list[list[float]]] = []
    renames = cfg.get("street_names") or {}
    if "highway" in gdf.columns:
        for _, row in gdf[gdf["highway"].notna()].iterrows():
            geom = row.geometry
            if geom is None or geom.is_empty:
                continue
            lines = [geom] if isinstance(geom, LineString) else list(getattr(geom, "geoms", []))
            name = row.get("name")
            name = renames.get(name, name) if isinstance(name, str) else name
            for line in lines:
                if not isinstance(line, LineString) or line.length < 0.5:
                    continue
                points = [[round(x, 2), round(-y, 2)] for x, y in line.coords]
                roads.append(points)
                if isinstance(name, str) and name and line.length >= 10.0:
                    streets.append({"name": name, "points": points})
    waterways = _waterways_for_map(cfg, ox, oy, half)
    path = ensure_parent(cfg["paths"].get("streets_json", "web/public/streets.json"))
    with path.open("w", encoding="utf-8") as f:
        json.dump({"streets": streets, "roads": roads, "waterways": waterways}, f, ensure_ascii=False)
    print(f"Streets → {path} ({len(streets)} named, {len(roads)} road polylines, {len(waterways)} waterways)")


def _road_width(cfg: dict, props: dict) -> float:
    hw = props.get("highway", "default")
    table = cfg.get("road_width_by_highway", {})
    return float(table.get(hw, table.get("default", 5.5)))


def _building_height(cfg: dict, props: dict) -> float:
    if "height" in props:
        try:
            return float(str(props["height"]).replace("m", "").strip())
        except ValueError:
            pass
    levels = props.get("building:levels")
    if levels:
        try:
            return float(levels) * float(cfg.get("building_level_height_m", 3.0))
        except ValueError:
            pass
    return float(cfg.get("building_default_height_m", 6.0))


def _local_geom(gdf: gpd.GeoDataFrame, ox: float, oy: float) -> gpd.GeoDataFrame:
    gdf = gdf.to_crs(epsg=25830).copy()
    gdf["geometry"] = gdf.geometry.apply(lambda g: affinity.translate(g, xoff=-ox, yoff=-oy))
    return gdf


def _shapely_to_y_up_mesh(poly: Polygon, height: float, base_y: float) -> trimesh.Trimesh | None:
    if poly.is_empty:
        return None
    if not poly.is_valid:
        poly = poly.buffer(0)
    if poly.is_empty:
        return None

    def to_footprint_2d(p: Polygon) -> Polygon:
        ext = [(x, -y) for x, y in p.exterior.coords]
        holes = [[(x, -y) for x, y in ring.coords] for ring in p.interiors]
        return Polygon(ext, holes)

    poly2d = to_footprint_2d(poly)
    mesh = trimesh.creation.extrude_polygon(poly2d, height=height)
    v = mesh.vertices
    mesh.vertices = np.column_stack([v[:, 0], v[:, 2] + base_y, v[:, 1]])
    return mesh


# Superfície de cada via: una fitxa de `road_surfaces.yaml` (vista des de dalt) mana sobre tot; si no
# n'hi ha, l'etiqueta `surface` de l'OSM; si tampoc, els camins agrícoles són de terra (llevat dels de
# grau 1) i la resta es classifica pel color de l'ortofoto.
PAVED_TAGS = {"asphalt", "paved", "concrete", "concrete:plates", "paving_stones", "sett", "chipseal"}
DIRT_TAGS = {"dirt", "unpaved", "gravel", "fine_gravel", "ground", "compacted", "earth", "grass", "sand", "mud", "pebblestone"}
# Calibrat sobre el PNOA del poble: l'asfalt i el formigó surten grisos (saturació 0,05–0,09, to
# neutre); els camins de terra, beix i càlids (saturació 0,12–0,22).
PAVED_MAX_SATURATION = 0.11
PAVED_MAX_WARMTH = 0.11


def _line_pixels(ortho, line: LineString) -> np.ndarray:
    """Píxels de l'ortofoto al llarg de l'eix, sense ombres ni vegetació que tapi la via."""
    d = np.arange(0.0, line.length, 1.0)
    pts = np.array([line.interpolate(float(x)).coords[0] for x in d]) if len(d) else np.empty((0, 2))
    if len(pts) == 0:
        return np.empty((0, 3))
    col, row = ortho.to_px(pts[:, 0], pts[:, 1])
    ok = (col >= 0) & (col < ortho.rgb.shape[1]) & (row >= 0) & (row < ortho.rgb.shape[0])
    px = ortho.rgb[row[ok].astype(int), col[ok].astype(int)].astype(np.float64)
    if len(px) == 0:
        return px
    exg = (2 * px[:, 1] - px[:, 0] - px[:, 2]) / (px.sum(axis=1) + 1e-3)
    keep = (px.mean(axis=1) > 60) & (exg < 0.03)
    return px[keep] if keep.sum() >= 5 else px


def _road_surface(props: dict, pixels: np.ndarray) -> str:
    tag = str(props.get("surface") or "").lower()
    if tag in PAVED_TAGS:
        return "paved"
    if tag in DIRT_TAGS:
        return "dirt"
    if props.get("highway") in {"track", "path", "footway", "bridleway"}:
        return "paved" if props.get("tracktype") == "grade1" else "dirt"
    if len(pixels) < 5:
        return "paved"
    med = np.median(pixels, axis=0)
    sat = float(np.median((pixels.max(axis=1) - pixels.min(axis=1)) / (pixels.max(axis=1) + 1e-3)))
    warmth = float((med[0] - med[2]) / (med.mean() + 1e-3))
    return "paved" if sat < PAVED_MAX_SATURATION and warmth < PAVED_MAX_WARMTH else "dirt"


# Una fitxa s'aplica a la via de l'OSM que passa a menys d'aquesta distància del seu punt `near`.
SURFACE_SPEC_REACH_M = 8.0


@dataclass
class SurfaceSpec:
    name: str
    point: Point  # local
    surface: str  # paved | dirt


def load_surface_specs(path: Path, ox: float, oy: float) -> list[SurfaceSpec]:
    """Fitxes de ferm (`road_surfaces.yaml`): el punt UTM `near` passa a coordenades locals."""
    if not path.is_file():
        return []
    import yaml

    out = []
    for name, spec in (yaml.safe_load(path.read_text(encoding="utf-8")) or {}).items():
        surface = str(spec.get("surface", ""))
        if surface not in ("paved", "dirt"):
            raise ValueError(f"road_surfaces.yaml: {name}: surface ha de ser paved o dirt, no {surface!r}")
        e, n = spec["near"]
        out.append(SurfaceSpec(str(name), Point(float(e) - ox, float(n) - oy), surface))
    return out


def _spec_surface(line: LineString, specs: list[SurfaceSpec], used: set[str]) -> str | None:
    """El ferm de la fitxa més propera a la via, si n'hi ha cap a l'abast."""
    best = None
    for spec in specs:
        d = line.distance(spec.point)
        if d <= SURFACE_SPEC_REACH_M and (best is None or d < best[0]):
            best = (d, spec)
    if best is None:
        return None
    used.add(best[1].name)
    return best[1].surface


@dataclass
class RoadPieces:
    polys: list[Polygon]
    surfaces: list[str]
    colors: dict[str, tuple[int, int, int]]  # color mitjà de la foto per superfície (sRGB)
    # Eix i amplada de cada camí de terra: d'aquí surt la posició dins el camí (`_TRACK`).
    dirt_axes: list[tuple[LineString, float]] = field(default_factory=list)


def _road_polygons(
    gdf: gpd.GeoDataFrame, cfg: dict, ortho=None, specs: list[SurfaceSpec] | None = None
) -> RoadPieces:
    pieces = RoadPieces([], [], {})
    specs = specs or []
    used: set[str] = set()
    if "highway" not in gdf.columns:
        return pieces
    samples: dict[str, list[np.ndarray]] = {"paved": [], "dirt": []}
    for _, row in gdf[gdf["highway"].notna()].iterrows():
        geom = row.geometry
        if geom is None or geom.is_empty:
            continue
        lines = [geom] if isinstance(geom, LineString) else list(getattr(geom, "geoms", []))
        props = row.to_dict()
        width = _road_width(cfg, props)
        for line in lines:
            if not isinstance(line, LineString) or line.length < 1.0:
                continue
            pixels = _line_pixels(ortho, line) if ortho is not None else np.empty((0, 3))
            surface = _spec_surface(line, specs, used) or _road_surface(props, pixels)
            if len(pixels):
                samples[surface].append(pixels)
            if surface == "dirt":
                pieces.dirt_axes.append((line, width))
            buffered = line.buffer(width / 2.0)
            for p in getattr(buffered, "geoms", [buffered]):
                if not p.is_empty:
                    pieces.polys.append(p)
                    pieces.surfaces.append(surface)
    defaults = {"paved": (150, 148, 144), "dirt": (176, 156, 128)}
    for surface, chunks in samples.items():
        if chunks:
            med = np.median(np.concatenate(chunks), axis=0)
            pieces.colors[surface] = tuple(int(c) for c in med)
        else:
            pieces.colors[surface] = defaults[surface]
    counts = {k: pieces.surfaces.count(k) for k in ("paved", "dirt")}
    print(f"Roads: {counts} trams; color de la foto {pieces.colors}; {len(used)} fitxes de ferm")
    for spec in specs:
        if spec.name not in used:
            print(f"  avís: la fitxa de ferm «{spec.name}» no toca cap via de l'OSM")
    return pieces


def _iter_polygons(geom) -> list[Polygon]:
    if geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    out: list[Polygon] = []
    for g in getattr(geom, "geoms", []):
        out.extend(_iter_polygons(g))
    return out


def _srgb_to_linear(c: tuple[int, int, int], gain: float = 1.0) -> list[int]:
    """Els colors de vèrtex del glTF són lineals; la foto és sRGB."""
    return [int(round(255 * ((min(255, v * gain) / 255) ** 2.2))) for v in c] + [255]


def _surface_color(c: tuple[int, int, int], surface: str) -> tuple[int, int, int]:
    r, g, b = (float(v) for v in c)
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    if surface == "paved":
        v = lum * 0.72
        return (int(v), int(v), int(v * 1.02))
    sat_boost = 1.6
    return tuple(int(np.clip((lum + (v - lum) * sat_boost) * 0.8, 0, 255)) for v in (r, g, b))  # type: ignore[return-value]


# Atribut de vèrtex dels camins de terra (glTF `_TRACK`, al joc `_track`): x és la distància a
# l'eix del camí (m, amb signe: negativa a l'esquerra del sentit de l'OSM) i y, la meitat de
# l'amplada (0 si el vèrtex no és de cap camí). Els triangles creuen el camí de vora a vora, així que x s'interpola recte d'un costat
# a l'altre i el shader hi pot posar les rodades, la franja d'herba del mig i la vora.
TRACK_ATTR = "_TRACK"


def _track_attribute(xy: np.ndarray, axes: list[tuple[LineString, float]]) -> np.ndarray:
    """Distància amb signe a l'eix de terra més proper i meitat de l'amplada d'aquell camí."""
    out = np.zeros((len(xy), 2), dtype=np.float32)
    if not axes or not len(xy):
        return out
    lines = np.array([a[0] for a in axes], dtype=object)
    half = np.array([a[1] / 2.0 for a in axes])
    pts = shapely.points(xy)
    k = shapely.STRtree(lines).nearest(pts)
    near = lines[k]
    s = shapely.line_locate_point(near, pts)
    lengths = shapely.length(near)
    a = shapely.get_coordinates(shapely.line_interpolate_point(near, np.maximum(0.0, s - 0.5)))
    b = shapely.get_coordinates(shapely.line_interpolate_point(near, np.minimum(lengths, s + 0.5)))
    t = b - a
    side = t[:, 0] * (xy[:, 1] - a[:, 1]) - t[:, 1] * (xy[:, 0] - a[:, 0])  # > 0: a l'esquerra del sentit
    d = shapely.distance(near, pts)
    # Terra que no és de cap camí de l'OSM (una placeta, un carrer que la fitxa fa de terra): y = 0,
    # i el shader hi posa terra plana, sense rodades ni vora.
    own = d <= half[k] + 1.0
    out[:, 0] = np.where(own, np.where(side > 0, -d, d), 0.0)
    out[:, 1] = np.where(own, half[k], 0.0)
    return out


def _road_meshes(
    ground: Ground, meta: dict, roads: RoadPieces, tile_m: float = 100.0, cut=None
) -> list[tuple[str, trimesh.Trimesh]]:
    """Calçada enganxada al relleu, una malla per superfície (asfalt / terra) i rajola de 100 m
    perquè el raycast descarti per bounding sphere. On s'encreuen, l'asfalt mana. `cut`: on hi ha
    vorera o voral (la calçada no hi passa per sota)."""
    if not roads.polys:
        return []
    paved = unary_union([p for p, s in zip(roads.polys, roads.surfaces) if s == "paved"])
    dirt = unary_union([p for p, s in zip(roads.polys, roads.surfaces) if s == "dirt"]).difference(paved)
    if cut is not None and not cut.is_empty:
        paved = paved.difference(cut)
        dirt = dirt.difference(cut)
    half = float(meta["size_m"]) / 2.0
    edges = np.arange(-half, half, tile_m)
    out: list[tuple[str, trimesh.Trimesh]] = []
    for surface, union in (("paved", paved), ("dirt", dirt)):
        if union.is_empty:
            continue
        # A la foto de juliol tot surt clar i els dos tipus s'assemblen: n'accentuem la diferència
        # real (asfalt gris neutre, terra càlida) i, com que al joc la llum del sol s'hi torna a
        # sumar, ho enfosquim una mica.
        color = _srgb_to_linear(_surface_color(roads.colors[surface], surface))
        for ti, tx in enumerate(edges):
            for tj, ty in enumerate(edges):
                piece = union.intersection(box(tx, ty, min(tx + tile_m, half), min(ty + tile_m, half)))
                parts: list[trimesh.Trimesh] = []
                for poly in _iter_polygons(piece):
                    if poly.area < 0.5:
                        continue
                    # Vores densificades: els triangles creuen la calçada i segueixen el relleu
                    # sense omplir l'interior de vèrtexs.
                    v2, f = trimesh.creation.triangulate_polygon(shapely.segmentize(poly, 2.5))
                    v3 = np.column_stack([v2, np.zeros(len(v2))])
                    v3, f = subdivide_conforming(v3, f, max_edge=10.0)
                    h = ground.height(v3[:, 0], v3[:, 1], raised=False) + 0.03
                    verts = np.column_stack([v3[:, 0], h, -v3[:, 1]])
                    mesh = trimesh.Trimesh(vertices=verts, faces=f, process=False)
                    if mesh.face_normals[:, 1].mean() < 0:
                        mesh.invert()
                    parts.append(mesh)
                if parts:
                    mesh = trimesh.util.concatenate(parts)
                    mesh.visual.vertex_colors = np.tile(color, (len(mesh.vertices), 1)).astype(np.uint8)
                    if surface == "dirt":
                        xy = np.column_stack([mesh.vertices[:, 0], -mesh.vertices[:, 2]])
                        mesh.vertex_attributes[TRACK_ATTR] = _track_attribute(xy, roads.dirt_axes)
                    out.append((f"road_{surface}_{ti}_{tj}", mesh))
    return out


# Identificador de casa (mode dev) del primer edifici de fora del poble de detall.
OUTSIDE_HOUSE_ID0 = 100_000


def _building_meshes(gdf: gpd.GeoDataFrame, cfg: dict, ground: Ground) -> list[trimesh.Trimesh]:
    if "building" not in gdf.columns:
        return []
    bldg = gdf[gdf["building"].notna()]
    meshes: list[trimesh.Trimesh] = []
    for _, row in bldg.iterrows():
        props = {k: v for k, v in row.items() if k != "geometry" and isinstance(v, (str, int, float))}
        height = _building_height(cfg, props)
        geom = row.geometry
        geoms = [geom] if isinstance(geom, Polygon) else list(getattr(geom, "geoms", []))
        for poly in geoms:
            if not isinstance(poly, Polygon):
                continue
            base_local = float(ground.height(poly.centroid.x, poly.centroid.y))
            mesh = _shapely_to_y_up_mesh(poly, height=height, base_y=base_local)
            if mesh:
                seed = poly.centroid.x * 0.017 + poly.centroid.y * 0.023
                _cartoon_building_colors(mesh, height, base_local, seed)
                # Fora del poble de detall: identificadors a part dels de village.py (mode dev).
                tag_house([mesh], OUTSIDE_HOUSE_ID0 + len(meshes))
                meshes.append(mesh)
    return meshes


def _write_spawn(cfg: dict, meta: dict, ground: Ground) -> None:
    spawn = cfg["spawn_wgs84"]
    sx, sy = wgs84_to_utm(cfg, spawn["lon"], spawn["lat"])
    if cfg.get("spawn_utm"):
        # Sortida en UTM, com la dona el HUD del joc (E, N i el rumb de la brúixola: 180° − heading).
        su = cfg["spawn_utm"]
        sx, sy = float(su["e"]), float(su["n"])
        spawn = {"heading_deg": 180.0 - float(su["rumb"])}
    lx = sx - meta["origin_utm_x"]
    ly = sy - meta["origin_utm_y"]
    local = {
        "position": {
            "x": lx,
            "y": float(ground.height(lx, ly, raised=False)) + 1.0,
            "z": -ly,
        },
        "rotation_y_deg": float(spawn.get("heading_deg", 0)),
    }
    path = ensure_parent(cfg["paths"]["spawn_json"])
    with path.open("w", encoding="utf-8") as f:
        json.dump(local, f, indent=2)
    print(f"Spawn → {path}")


def _water_specs(ox: float, oy: float):
    from water import load_water_specs

    return load_water_specs(Path(__file__).with_name("water.yaml"), ox, oy)


def _load_water(cfg: dict, dem: DemSampler, ox: float, oy: float, half: float):
    """Cursos d'aigua que s'excaven i trams de sequiola de formigó (`water.yaml`)."""
    from water import Waterways, split_waterways

    path = Path(cfg["paths"].get("water_geojson", ""))
    if not path.is_file():
        print("Water: sense xarxa hidrogràfica; executa fetch_water.py")
        return None, []
    # La vista des de dalt mana: els trams que no es veuen no s'excaven ni porten aigua, i les
    # sequioles de formigó es fan a part, estretes i sense excavar.
    gdf, lined = split_waterways(_local_geom(gpd.read_file(path), ox, oy), _water_specs(ox, oy))
    return Waterways(gdf, dem, (ox, oy), half, cfg), lined


def _load_ortho(cfg: dict):
    from village import Ortho

    path = Path(cfg["paths"]["ortho_master"])
    return Ortho.load(path, float(cfg["terrain_size_m"])) if path.is_file() else None


def _build_village(cfg: dict, ground: Ground, ortho, ox: float, oy: float):
    """Cases, tàpies, arbres i horts reals als carrers de detall (Cadastre + ortofoto)."""
    from village import build_village

    cad = Path(cfg["paths"].get("cadastre_dir", ""))
    if not cfg.get("village_detail") or not list(cad.glob("BuildingPart*.gml")) or ortho is None:
        print("Village: sense dades del Cadastre o ortofoto; executa fetch_cadastre.py i fetch_ortho.py")
        return None
    village = build_village(cfg, ground, ortho, getattr(ground, "osm_road_polys", ground.road_polys), ox, oy)
    path = ensure_parent(cfg["paths"]["village_json"])
    with path.open("w", encoding="utf-8") as f:
        json.dump(
            {
                "trees": village.trees,
                "plants": village.plants,
                "parcels": village.parcels,
                "houses": village.houses,
            },
            f,
        )
    print(f"Village → {path}")
    from house_cards import write_house_cards

    write_house_cards(cfg, set(village.houses.values()))
    return village


def build_world(use_blender: bool = False, export_obj: bool = False) -> Path:
    cfg = load_config()
    dem_path = Path(cfg["paths"]["dem_tif"])
    osm_path = Path(cfg["paths"]["osm_geojson"])
    if not dem_path.is_file():
        raise FileNotFoundError(f"Missing DEM: {dem_path}. Run fetch_dem.py first.")
    if not osm_path.is_file():
        raise FileNotFoundError(f"Missing OSM: {osm_path}. Run fetch_osm.py first.")

    dem = DemSampler(dem_path)
    meta = _build_heightmap(cfg, dem)
    ox, oy = meta["origin_utm_x"], meta["origin_utm_y"]

    gdf = gpd.read_file(osm_path)
    gdf = _local_geom(gdf, ox, oy)
    # Retalla l'OSM al quadrat del terreny: fora del DEM l'altura és nodata i
    # els camps de conreu poden fer quilòmetres.
    half = float(meta["size_m"]) / 2.0
    gdf = gpd.clip(gdf, box(-half, -half, half, half))

    ortho = _load_ortho(cfg)
    specs = load_surface_specs(Path(__file__).with_name("road_surfaces.yaml"), ox, oy)
    roads = _road_polygons(gdf, cfg, ortho, specs)
    # Voreres dels carrers amb fitxa (sidewalks.yaml). L'asfalt que l'OSM no hi posa (la calçada
    # real és més ampla) s'afegeix a la calçada abans de fer el terreny.
    from sidewalks import build_street_layout, centerline_meshes, sidewalk_meshes

    street = build_street_layout(cfg, gdf, roads.polys, ox, oy, roads.surfaces)
    # El ferm de la fitxa del carrer mana sobre el color de la foto (formigó clar ≠ terra).
    changed = 0
    for zone, surface in street.surface_zones:
        for i, poly in enumerate(roads.polys):
            if roads.surfaces[i] != surface and poly.intersection(zone).area > 0.5 * poly.area:
                roads.surfaces[i] = surface
                changed += 1
    if changed:
        print(f"Voreres: {changed} trams de calçada canvien de ferm segons la fitxa del carrer")
    osm_road_polys = list(roads.polys)
    roads.polys += street.asphalt
    roads.surfaces += street.surfaces
    # Places i racons sense parcel·la a tocar de la calçada: també són carrer (plazas.py).
    from plazas import plaza_fill

    plaza, plaza_surfaces = plaza_fill(cfg, ortho, roads.polys, roads.surfaces, street, ox, oy, osm_road_polys)
    roads.polys += plaza
    roads.surfaces += plaza_surfaces
    water, lined_ditches = _load_water(cfg, dem, ox, oy, half)
    ground = Ground(dem, ox, oy, meta["elevation_min_m"], roads.polys, cfg, water, street)
    # El poble mira la calçada de l'OSM: on l'asfalt afegit arriba a la parcel·la, les tàpies i les
    # façanes s'hi queden (si no, les trauria com si fossin dins la carretera).
    ground.osm_road_polys = osm_road_polys
    ground.fill_polys = list(street.asphalt) + plaza
    # Corredor dels carrers amb `road_m`: el poble hi retalla les cases i les parcel·les.
    ground.street_clear = unary_union(street.clear) if street.clear else None
    ground.street_clear_sides = list(street.clear_sides)

    mesh_res = int(cfg.get("terrain_mesh_resolution", cfg["terrain_resolution"]))
    # Les UV del terreny les calcula el joc (projecció planar de l'ortofoto).
    # Al talús de darrere la vorera tampoc hi va la foto.
    paved_polys = [p for p, s in zip(roads.polys, roads.surfaces) if s == "paved"] + ground.street_polys
    terrain_tiles = _terrain_tiles(
        ground, meta, mesh_res, int(cfg.get("terrain_tiles", 8)), paved_polys, ortho
    )

    _write_streets(cfg, gdf, ox, oy, half)
    # Camps conreats del SIGPAC (fields.json); el joc en fa el terra i les plantes.
    from fields import write_fields

    write_fields(cfg)
    village = _build_village(cfg, ground, ortho, ox, oy)
    zone = village.zone if village else None
    street_u = unary_union(ground.street_polys) if ground.street_polys else None
    road_parts = _road_meshes(ground, meta, roads, cut=street_u)
    road_parts += sidewalk_meshes(street, ground)
    green_parts = _green_meshes(gdf, ground, exclude=zone)
    building_parts = _building_meshes(gdf if zone is None else gdf[~gdf.intersects(zone)], cfg, ground)
    _write_trees(cfg, _scatter_trees(gdf, cfg, ground, exclude=zone))

    scene = trimesh.Scene()
    for name, tile in terrain_tiles:
        scene.add_geometry(tile, geom_name=name)
    if green_parts:
        greens = trimesh.util.concatenate(green_parts)
        _sanitize_vertices(greens)
        greens.fix_normals()
        scene.add_geometry(greens, geom_name="greens")
    for name, mesh in road_parts:
        scene.add_geometry(mesh, geom_name=name)
    for name, mesh in centerline_meshes(street, ground):
        scene.add_geometry(mesh, geom_name=name)
    if water:
        water_surface, water_volume, water_tunnel, water_fill, water_cobbles = water.mesh(
            ground, meta["elevation_min_m"]
        )
        if water_surface is not None:
            scene.add_geometry(water_surface, geom_name="water")
        if water_volume is not None:
            scene.add_geometry(water_volume, geom_name="water_volume")
        if water_tunnel is not None:
            scene.add_geometry(water_tunnel, geom_name="building_tunnel_stone")
        if water_fill is not None:
            scene.add_geometry(water_fill, geom_name="greens_tunnel_fill")
        if water_cobbles is not None:
            scene.add_geometry(water_cobbles, geom_name="prop_water_cobbles")
    if lined_ditches:
        from water import lined_meshes

        ditch_concrete, ditch_water = lined_meshes(lined_ditches, ground, half)
        if ditch_concrete is not None:
            scene.add_geometry(ditch_concrete, geom_name="prop_ditch_lined")
        if ditch_water is not None:
            scene.add_geometry(ditch_water, geom_name="water_ditch_lined")
    for name, mesh in village.meshes if village else []:
        scene.add_geometry(mesh, geom_name=name)
    for name, mesh in build_power_poles(cfg, ground, ox, oy):
        scene.add_geometry(mesh, geom_name=name)
    if building_parts:
        buildings = concat_tagged(building_parts)
        _sanitize_vertices(buildings)
        buildings.fix_normals()
        scene.add_geometry(buildings, geom_name="buildings")

    raw_glb = ensure_parent(cfg["paths"]["world_glb_raw"])
    scene.export(raw_glb, include_normals=True)
    out_glb = ensure_parent(cfg["paths"]["world_glb"])
    _compress_world(raw_glb, out_glb)
    total_verts = sum(
        len(g.vertices) for g in scene.geometry.values() if hasattr(g, "vertices")
    )
    n_terrain = sum(1 for name, _mesh in terrain_tiles if name.startswith("terrain_"))
    print(
        f"Exported {raw_glb} ({total_verts} verts, terrain {mesh_res}² en {n_terrain} trossos, "
        f"{len(road_parts)} road tiles, greens, buildings)"
    )

    # L'OBJ només serveix per depurar amb altres eines, i escriure'l costa ~15 s: només amb --obj.
    out_obj = cfg["paths"].get("world_obj") if export_obj else None
    if out_obj:
        merged = trimesh.util.concatenate(list(scene.geometry.values()))
        out_obj_path = ensure_parent(out_obj)
        plain = trimesh.Trimesh(vertices=merged.vertices, faces=merged.faces, process=False)
        plain.fix_normals()
        plain.export(out_obj_path, include_normals=True)
        print(f"Exported {out_obj_path}")

    _write_spawn(cfg, meta, ground)

    if use_blender:
        script = Path(__file__).parent / "blender_export_world.py"
        subprocess.run(
            ["blender", "--background", "--python", str(script), "--", str(raw_glb)],
            check=False,
        )
    return out_glb


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--all", action="store_true", help="Run fetch_osm, fetch_dem, then build")
    parser.add_argument("--blender", action="store_true", help="Re-open glb in Blender (optional)")
    parser.add_argument("--obj", action="store_true", help="També exporta data/processed/world.obj (depuració)")
    args = parser.parse_args()
    if args.all:
        from fetch_cadastre import fetch_cadastre  # noqa: WPS433
        from fetch_dem import fetch_dem  # noqa: WPS433
        from fetch_ortho import fetch_ortho  # noqa: WPS433
        from fetch_osm import fetch_osm  # noqa: WPS433
        from fetch_water import fetch_water  # noqa: WPS433

        fetch_osm()
        fetch_water()
        fetch_dem()
        fetch_ortho()
        fetch_cadastre()
    build_world(use_blender=args.blender, export_obj=args.obj)


if __name__ == "__main__":
    main()
