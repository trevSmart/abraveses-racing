"""Captures de Street View per al mode dev del joc (Maj+V, pantalla partida).

Tres passos. La captura es fa amb el Chrome de l'usuari (l'agent, amb l'extensió Claude in Chrome):

    python tools/streetview/route.py route [--step 30] [--street REGEX] [--headings street|8]
        → data/streetview/route.json: parades cada STEP m pels carrers (OSM), amb E, N, lat, lon
          i, per a cada rumb (per defecte, els dos sentits del carrer), l'URL del panorama.

    python tools/streetview/route.py add PARADA RUMB CAPTURA URL [DATA]
        → desa la captura de pantalla a data/streetview/img/ i n'afegeix una línia a
          captures.jsonl, amb el panorama real que diu l'URL de la pestanya
          (@lat,lon,…,RUMBh,… i !1s<panoId>!2e).

    python tools/streetview/route.py index
        → data/streetview/index.json: el que s'ha capturat, amb la posició real de cada panorama
          en coordenades locals del joc (x = est, z = −nord) i sense duplicats.

Les captures de Google són només referència: data/streetview/ és fora del git i el build no les
inclou (vegeu AGENTS.md)."""
from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/mapgen"))
from lib.config import load_config  # noqa: E402

OUT = ROOT / "data/streetview"
# Vies on Street View sol passar amb cotxe (les pistes i els camins de terra, no).
HIGHWAYS = {"residential", "living_street", "unclassified", "tertiary", "secondary", "primary",
            "service", "pedestrian"}
# Marge al voltant de les cases del Cadastre: el rectangle on es busquen carrers.
VILLAGE_MARGIN_M = 40.0
# FOV vertical de la càmera del joc (preset per defecte de web/src/main.ts).
GAME_FOV_V = 62.0
PANO_URL = ("https://www.google.com/maps/@?api=1&map_action=pano&viewpoint={lat},{lon}"
            "&heading={heading}&pitch=-3&fov={fov:.0f}")


def cmd_route(args: argparse.Namespace) -> None:
    import geopandas as gpd
    import numpy as np
    from pyproj import Transformer
    from shapely.geometry import box
    from shapely.ops import linemerge, unary_union

    from village import read_cadastre

    cfg = load_config()
    osm = gpd.read_file(ROOT / cfg["paths"]["osm_geojson"]).to_crs(epsg=25830)
    roads = osm[osm["highway"].isin(HIGHWAYS)]
    if args.street:
        pat = re.compile(args.street, re.I)
        roads = roads[[bool(pat.search(f"{n} {r}")) for n, r in zip(roads["name"], roads["ref"])]]
    # FOV horitzontal que dona, a l'aspecte de la finestra de captura, el FOV vertical del joc.
    fov = math.degrees(2 * math.atan(math.tan(math.radians(GAME_FOV_V / 2)) * args.aspect))
    parts = read_cadastre(Path(cfg["paths"]["cadastre_dir"]), "BuildingPart")
    x0, y0, x1, y1 = parts.total_bounds
    area = box(x0 - VILLAGE_MARGIN_M, y0 - VILLAGE_MARGIN_M, x1 + VILLAGE_MARGIN_M,
               y1 + VILLAGE_MARGIN_M)
    merged = unary_union([g.intersection(area) for g in roads.geometry])
    if merged.geom_type == "MultiLineString":
        merged = linemerge(merged)
    lines = [g for g in getattr(merged, "geoms", [merged]) if g.geom_type == "LineString"]
    to_wgs = Transformer.from_crs("EPSG:25830", "EPSG:4326", always_xy=True)

    stops = []
    for ln in lines:
        if ln.length < 4.0:
            continue
        n = max(1, int(round(ln.length / args.step)))
        for i in range(n + 1):
            s = ln.length * i / n
            p = ln.interpolate(s)
            # Rumb del carrer en aquest punt (0 = nord, 90 = est).
            a = ln.interpolate(max(0.0, s - 2.0))
            b = ln.interpolate(min(ln.length, s + 2.0))
            fwd = float(np.degrees(np.arctan2(b.x - a.x, b.y - a.y)) % 360)
            if args.headings == "street":
                headings = [fwd, (fwd + 180) % 360]
            else:
                k = int(args.headings)
                headings = [(fwd + j * 360 / k) % 360 for j in range(k)]
            lon, lat = to_wgs.transform(p.x, p.y)
            lat, lon = round(lat, 7), round(lon, 7)
            stops.append({"stop": len(stops), "e": round(p.x, 2), "n": round(p.y, 2),
                          "lat": lat, "lon": lon,
                          "shots": [{"heading": round(h, 1),
                                     "url": PANO_URL.format(lat=lat, lon=lon, heading=round(h, 1),
                                                            fov=fov)}
                                    for h in headings]})
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "route.json").write_text(json.dumps(stops, indent=1))
    shots = sum(len(s["shots"]) for s in stops)
    print(f"Ruta: {len(lines)} trams, {len(stops)} parades, {shots} captures (FOV {fov:.0f}°)"
          f" → {OUT / 'route.json'}")


def cmd_add(args: argparse.Namespace) -> None:
    url = args.url
    pos = re.search(r"@(-?\d+\.\d+),(-?\d+\.\d+),[\d.]+a,[\d.]+y,([\d.]+)h", url)
    pano = re.search(r"!1s([^!]+)!2e", url)
    if not pos or not pano:
        sys.exit(f"L'URL no diu el panorama (@lat,lon,…h i !1s<panoId>!2e): {url[:160]}")
    pano_id = pano.group(1)
    heading = float(pos.group(3))
    file = f"{re.sub(r'[^A-Za-z0-9_-]', '_', pano_id)}_{round(heading)}.jpg"
    (OUT / "img").mkdir(parents=True, exist_ok=True)
    shutil.copyfile(args.capture, OUT / "img" / file)
    entry = {"stop": args.stop, "requestHeading": args.heading, "file": file, "panoId": pano_id,
             "lat": float(pos.group(1)), "lon": float(pos.group(2)), "heading": heading,
             "date": args.date}
    with open(OUT / "captures.jsonl", "a") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    print(f"Desada: parada {args.stop}, rumb {heading:.0f}° → img/{file}")


def angle_diff(a: float, b: float) -> float:
    d = abs((a - b) % 360)
    return min(d, 360 - d)


def cmd_index(args: argparse.Namespace) -> None:
    from pyproj import Transformer

    meta = json.loads((ROOT / "web/public/world_meta.json").read_text())
    ox, oy = meta["origin_utm_x"], meta["origin_utm_y"]
    to_utm = Transformer.from_crs("EPSG:4326", f"EPSG:{meta.get('utm_epsg', 25830)}",
                                  always_xy=True)
    src = OUT / "captures.jsonl"
    if not src.exists():
        sys.exit(f"No hi ha {src}: primer cal fer les captures (route.py add).")
    kept: list[dict] = []
    seen = 0
    for line in src.read_text().splitlines():
        if not line.strip():
            continue
        c = json.loads(line)
        if not c.get("file") or not (OUT / "img" / c["file"]).exists():
            continue
        seen += 1
        # El mateix panorama mirant gairebé cap al mateix lloc: n'hi ha prou amb un.
        if any(k["panoId"] == c["panoId"] and angle_diff(k["heading"], c["heading"]) < 20
               for k in kept):
            continue
        e, n = to_utm.transform(c["lon"], c["lat"])
        kept.append({"file": c["file"], "panoId": c["panoId"], "e": round(e, 2), "n": round(n, 2),
                     "x": round(e - ox, 2), "z": round(-(n - oy), 2),
                     "heading": round(c["heading"], 1), "date": c.get("date")})
    (OUT / "index.json").write_text(json.dumps(kept, indent=1))
    panos = len({k["panoId"] for k in kept})
    print(f"Índex: {len(kept)} captures de {panos} panorames ({seen - len(kept)} duplicades)"
          f" → {OUT / 'index.json'}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("route", help="parades pels carrers del poble")
    r.add_argument("--step", type=float, default=30.0, help="metres entre parades")
    r.add_argument("--headings", default="street",
                   help="'street' (els dos sentits del carrer) o un nombre de rumbs repartits")
    r.add_argument("--street", help="només els carrers amb aquest nom o ref (regex)")
    r.add_argument("--aspect", type=float, default=760 / 805,
                   help="amplada/alçada de la finestra de captura (per defecte, la del panell)")
    a = sub.add_parser("add", help="desa una captura feta amb el navegador")
    a.add_argument("stop", type=int)
    a.add_argument("heading", type=float, help="rumb demanat (el de route.json)")
    a.add_argument("capture", help="fitxer de la captura de pantalla")
    a.add_argument("url", help="URL de la pestanya després de carregar el panorama")
    a.add_argument("date", nargs="?", help="data del panorama (p. ex. «set. 2024»)")
    sub.add_parser("index", help="índex de captures per al joc")
    args = ap.parse_args()
    {"route": cmd_route, "add": cmd_add, "index": cmd_index}[args.cmd](args)


if __name__ == "__main__":
    main()
