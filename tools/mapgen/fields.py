"""Camps conreats: els cultius declarats a la PAC (SIGPAC) passen a camps del joc (fields.json).

Cada recinte declarat porta el codi de producte (`parc_producto`, taula `cod_producto`). Aquí es
reparteixen en classes visuals (blat de moro, rostoll de cereal, alfals…) i, per a cada camp, es
desa el contorn en coordenades del món (x, z), el sentit dels solcs (l'eix llarg del camp, que és
com es llaura i se sembra) i si és de regadiu. Al joc, `fields.ts` en fa el terra i les plantes.

`python tools/mapgen/fields.py` (també el crida build_world.py). Abans cal fetch_sigpac.py.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import geopandas as gpd
from shapely.geometry import Polygon, box

sys.path.insert(0, str(Path(__file__).resolve().parent))
from lib.config import ROOT, ensure_parent, load_config, utm_origin  # noqa: E402

SIGPAC_GPKG = ROOT / "data" / "raw" / "sigpac" / "cultius_mapa.gpkg"

# Classe visual de cada codi de producte. L'ordre de CLASSES és l'índex que llegeix el shader
# (fields.ts): no el canviïs sense canviar-lo allà. Els codis que no hi són (chopera, vinya, horta,
# síndria) es queden amb l'ortofoto i la vegetació de sempre.
CLASSES = ["panis", "cereal", "lleguminosa", "alfals", "patata", "guaret", "prat", "girasol"]
PRODUCT_CLASS = {
    4: "panis",  # blat de moro
    1: "cereal",  # blat tou
    5: "cereal",  # ordi
    6: "cereal",  # sègol
    8: "cereal",  # civada
    13: "cereal",  # tritical
    241: "lleguminosa",  # barreja de civada i veça
    483: "lleguminosa",  # veça vellosa
    52: "lleguminosa",  # veça
    40: "lleguminosa",  # pèsol
    50: "lleguminosa",  # cigró
    60: "alfals",
    77: "alfals",  # trèvol
    99: "patata",
    20: "guaret",  # guaret tradicional
    62: "prat",  # pastures permanents
    63: "prat",
    33: "girasol",
}

# El camp s'enretira de la vora del recinte: hi queden el marge i la vora sense conrear (l'ortofoto).
EDGE_M = 0.7
MIN_AREA_M2 = 150.0
# Blat de moro: el bloc del camp (sostre de fulles i paret de canyes, fields.ts) va enretirat
# d'aquesta distància de la vora; la franja de fora la fan les mates de prop de la càmera.
MAIZE_WALL_M = 2.6


def _row_angle(poly: Polygon) -> float:
    """Angle (radians, al pla del món x, z) de l'eix llarg del rectangle mínim del camp."""
    rect = poly.minimum_rotated_rectangle
    xs, ys = rect.exterior.coords.xy
    best = None
    for i in range(4):
        dx, dy = xs[i + 1] - xs[i], ys[i + 1] - ys[i]
        length = math.hypot(dx, dy)
        if best is None or length > best[0]:
            best = (length, dx, dy)
    _, dx, dy = best
    # Món: z = -nord.
    return math.atan2(-dy, dx) % math.pi


def _ring(coords, ox: float, oy: float) -> list[float]:
    out: list[float] = []
    for e, n in list(coords)[:-1]:
        out += [round(e - ox, 2), round(-(n - oy), 2)]
    return out


def build_fields(cfg: dict) -> dict:
    ox, oy = utm_origin(cfg)
    half = float(cfg["terrain_size_m"]) / 2
    square = box(ox - half, oy - half, ox + half, oy + half)
    gdf = gpd.read_file(SIGPAC_GPKG).to_crs(epsg=int(cfg["utm_epsg"]))
    fields: list[dict] = []
    counts: dict[str, float] = {}
    for _, row in gdf.iterrows():
        cls = PRODUCT_CLASS.get(int(row["parc_producto"]))
        if cls is None or row.geometry is None:
            continue
        geom = row.geometry.intersection(square).buffer(-EDGE_M).simplify(0.25)
        for poly in getattr(geom, "geoms", [geom]):
            if not isinstance(poly, Polygon) or poly.area < MIN_AREA_M2:
                continue
            fields.append(
                {
                    "c": CLASSES.index(cls),
                    "irr": 1 if row.get("parc_sistexp") == "R" else 0,
                    "a": round(_row_angle(poly), 4),
                    # Llavor per camp: to, densitat i fase de les franges, iguals a cada càrrega.
                    "s": round(((round(poly.centroid.x) * 73856093) ^ (round(poly.centroid.y) * 19349663)) % 10007 / 10007, 4),
                    "p": _ring(poly.exterior.coords, ox, oy),
                    "h": [_ring(r.coords, ox, oy) for r in poly.interiors],
                }
            )
            if cls == "panis":
                inner = poly.buffer(-MAIZE_WALL_M).simplify(0.3)
                fields[-1]["pi"] = [
                    _ring(q.exterior.coords, ox, oy)
                    for q in getattr(inner, "geoms", [inner])
                    if isinstance(q, Polygon) and q.area > 20
                ]
            counts[cls] = counts.get(cls, 0.0) + poly.area / 1e4
    summary = ", ".join(f"{k} {v:.1f} ha" for k, v in sorted(counts.items(), key=lambda kv: -kv[1]))
    print(f"Camps: {len(fields)} camps del SIGPAC ({summary})")
    return {"classes": CLASSES, "fields": fields}


def write_fields(cfg: dict) -> None:
    if not SIGPAC_GPKG.is_file():
        print("Camps: no hi ha data/raw/sigpac/cultius_mapa.gpkg; executa fetch_sigpac.py")
        return
    data = build_fields(cfg)
    path = ensure_parent(cfg["paths"]["fields_json"])
    path.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(f"Camps → {path}")


if __name__ == "__main__":
    write_fields(load_config())
