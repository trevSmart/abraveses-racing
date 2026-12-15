"""Baixa els cultius declarats del SIGPAC (FEGA) de la província i en retalla el quadrat del mapa.

`python tools/mapgen/fetch_sigpac.py` → data/raw/sigpac/cultius_mapa.gpkg (recintes declarats a la PAC,
amb el codi de producte) i data/raw/sigpac/cod_producto.csv (la taula dels codis).

Font: SIGPAC, cultius declarats (FEGA, Ministeri d'Agricultura), CC BY 4.0. Un geopackage per
província i campanya (~170 MB per a Zamora); se'n desa només el retall.
"""

from __future__ import annotations

import sys
import zipfile
from pathlib import Path

import geopandas as gpd
import pyogrio
import requests
from shapely.geometry import box

sys.path.insert(0, str(Path(__file__).resolve().parent))
from lib.config import ROOT, load_config, utm_origin  # noqa: E402

BASE_URL = "https://sigpac-hubcloud.es/geopackages"
HEADERS = {"User-Agent": "abraveses-racing/0.1 (local mapgen; educational)"}
OUT_DIR = ROOT / "data" / "raw" / "sigpac"


def _download(url: str, dest: Path) -> None:
    print(f"SIGPAC: baixant {url}")
    with requests.get(url, headers=HEADERS, stream=True, timeout=120) as r:
        r.raise_for_status()
        with dest.open("wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk)


def main() -> None:
    cfg = load_config()
    sig = cfg.get("sigpac") or {}
    year = int(sig.get("year", 2025))
    zip_name = str(sig["zip"])
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    zip_path = OUT_DIR / zip_name
    if not zip_path.is_file():
        _download(f"{BASE_URL}/{year}/cultivo_declarado/{zip_name}", zip_path)
    with zipfile.ZipFile(zip_path) as z:
        gpkg_name = next(n for n in z.namelist() if n.endswith(".gpkg"))
        gpkg = OUT_DIR / gpkg_name
        if not gpkg.is_file():
            z.extract(gpkg_name, OUT_DIR)

    ox, oy = utm_origin(cfg)
    half = float(cfg["terrain_size_m"]) / 2
    square = box(ox - half, oy - half, ox + half, oy + half)
    crs = pyogrio.read_info(gpkg, layer="cultivo_declarado")["crs"]
    bounds = tuple(gpd.GeoSeries([square], crs=f"EPSG:{cfg['utm_epsg']}").to_crs(crs).total_bounds.tolist())
    fields = gpd.read_file(gpkg, layer="cultivo_declarado", bbox=bounds).to_crs(epsg=int(cfg["utm_epsg"]))
    fields = fields[fields.intersects(square)]
    fields.to_file(OUT_DIR / "cultius_mapa.gpkg", driver="GPKG")
    codes = gpd.read_file(gpkg, layer="cod_producto")
    codes.drop(columns=[c for c in codes.columns if c == "geometry"]).to_csv(OUT_DIR / "cod_producto.csv", index=False)
    print(f"SIGPAC: {len(fields)} recintes declarats al mapa → {OUT_DIR / 'cultius_mapa.gpkg'}")


if __name__ == "__main__":
    main()
