"""Planta de les voreres de sidewalks.yaml sobre l'ortofoto, per revisar-la sense regenerar el món:
vorera (blanc), voral (marró), asfalt afegit (blau), calçada de l'OSM (vermell) i parcel·les (verd).

    python tools/mapgen/preview_sidewalks.py [E0 E1 N0 N1]   →  tmp/voreres_planta.png"""
import sys
from pathlib import Path
import geopandas as gpd
from PIL import Image, ImageDraw
from shapely.geometry import box
from shapely.ops import unary_union
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/mapgen"))
from lib.config import load_config, utm_origin
from build_world import _local_geom, _road_polygons, _load_ortho
from sidewalks import build_street_layout
from village import read_cadastre, to_local
cfg = load_config()
ox, oy = utm_origin(cfg)
half = float(cfg["terrain_size_m"]) / 2
gdf = gpd.clip(_local_geom(gpd.read_file(cfg["paths"]["osm_geojson"]), ox, oy), box(-half, -half, half, half))
ortho = _load_ortho(cfg)
roads = _road_polygons(gdf, cfg, ortho)
lay = build_street_layout(cfg, gdf, roads.polys, ox, oy, roads.surfaces)
# Per defecte, la C. Santibáñez (UTM).
e0, e1, n0, n1 = (float(a) for a in sys.argv[1:5]) if len(sys.argv) > 4 else (259870, 260260, 4652940, 4653060)
x0, x1, y0, y1 = e0 - ox, e1 - ox, n0 - oy, n1 - oy
PX = 8  # px per metre
W, H = int((x1 - x0) * PX), int((y1 - y0) * PX)
n = ortho.rgb.shape[0]; size = float(cfg["terrain_size_m"])
c0 = int((x0 + size / 2) / size * n); c1 = int((x1 + size / 2) / size * n)
r0 = int((size / 2 - y1) / size * n); r1 = int((size / 2 - y0) / size * n)
img = Image.fromarray(ortho.rgb[r0:r1, c0:c1]).resize((W, H)).convert("RGBA")
ov = Image.new("RGBA", img.size, (0, 0, 0, 0)); d = ImageDraw.Draw(ov)
def pts(poly): return [((x - x0) * PX, (y1 - y) * PX) for x, y in poly.exterior.coords]
def polys(g): return [g] if g.geom_type == "Polygon" else [p for p in getattr(g, "geoms", []) if p.geom_type == "Polygon"]
parcels = read_cadastre(Path(cfg["paths"]["cadastre_dir"]), "CadastralParcel")
parcels["geometry"] = parcels.geometry.apply(lambda g: to_local(g, ox, oy))
for g in parcels[parcels.intersects(box(x0, y0, x1, y1))].geometry:
    for p in polys(g):
        d.line(pts(p), fill=(60, 255, 60, 200), width=1)
for p in lay.asphalt:
    d.polygon(pts(p), fill=(40, 90, 255, 150))
for pc in lay.pieces:
    col = (255, 255, 255, 170) if pc.kind == "sidewalk" else (150, 90, 30, 190)
    d.polygon(pts(pc.poly), fill=col, outline=(0, 0, 0, 255))
for p in polys(unary_union(roads.polys).intersection(box(x0, y0, x1, y1))):
    d.line(pts(p), fill=(255, 0, 0, 255), width=2)
out = ROOT / "tmp" / "voreres_planta.png"
out.parent.mkdir(exist_ok=True)
Image.alpha_composite(img, ov).convert("RGB").save(out)
print(out, img.size)
