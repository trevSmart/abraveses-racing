"""Places i racons de carrer: l'espai públic que no és ni calçada de l'OSM ni cap parcel·la.

Al Cadastre, tot el sòl privat del poble és d'alguna parcel·la. El que queda entre les parcel·les i
la calçada de l'OSM (una placeta a la cruïlla, un eixamplament, el racó d'una cantonada) és carrer.
Sense això, allà hi queda el terreny elevat amb l'ortofoto projectada, amb ombres i teulades
estirades enmig del carrer. Aquí es converteix en calçada, del ferm del carrer que hi toca.

Els buits on l'ortofoto és verda (marges d'herba, arbres, horts de fora de parcel·la) es deixen
com estan: no són carrer."""
from __future__ import annotations

from pathlib import Path

import numpy as np
from shapely.geometry import Polygon
from shapely.ops import unary_union

from sidewalks import BUILT_ZONE_M, _polys

MIN_AREA_M2 = 4.0  # buits més petits: soroll entre la vora de la parcel·la i la calçada
TOUCH_M = 0.6  # el buit ha de tocar la calçada (o la vorera)
OPENING_M = 0.3  # treu les tires més primes que 2×OPENING_M (vores del Cadastre que no lliguen)
MAX_VEG = 0.3  # fracció de píxels verds a partir de la qual el buit és herba, no carrer
VEG_EXG = 0.04  # el mateix llindar de verd que `classify` de village.py
SAMPLE_M = 0.25


def street_gaps(built, parcels, roads, min_area_m2: float = MIN_AREA_M2) -> list[Polygon]:
    """Buits de la zona edificada (`built`) sense parcel·la que toquen `roads` (tot local).
    `parcels` també ha de portar els edificis: n'hi ha que no cauen dins de cap parcel·la."""
    gaps = built.difference(unary_union([parcels, roads]))
    gaps = gaps.buffer(-OPENING_M).buffer(OPENING_M).intersection(built).difference(parcels).difference(roads)
    return [g for g in _polys(gaps) if g.area >= min_area_m2 and g.distance(roads) < TOUCH_M]


def veg_fraction(ortho, poly: Polygon) -> float:
    """Fracció de píxels verds (ExG) de l'ortofoto dins el polígon."""
    from village import _rasterize

    rgb, transform = ortho.window(poly.bounds, SAMPLE_M)
    mask = _rasterize([poly], rgb.shape[:2], transform)
    if not mask.any():
        return 0.0
    px = rgb[mask].astype(np.float32)
    r, g, b = px[:, 0], px[:, 1], px[:, 2]
    exg = (2 * g - r - b) / (r + g + b + 1e-3)
    return float((exg > VEG_EXG).mean())


def neighbour_surface(gap: Polygon, polys: list[Polygon], surfaces: list[str]) -> str:
    """Ferm que comparteix més vora amb el buit, sumant tots els trams (asfalt si no n'hi ha cap)."""
    ring = gap.buffer(1.0)
    shared: dict[str, float] = {}
    for poly, surface in zip(polys, surfaces):
        if poly.intersects(ring):
            shared[surface] = shared.get(surface, 0.0) + poly.intersection(ring).area
    return max(shared, key=shared.get) if shared else "paved"


def image_roofs(ortho, gaps: list[Polygon], parts, parcels, osm_roads) -> list[Polygon]:
    """Coberts de l'ortofoto que no surten al Cadastre (els que `village.py` hi posa), al voltant
    dels buits: també n'hi ha fora de tota parcel·la. Com al poble, es treuen els de les cases amb
    `extra_roofs: false`: l'ombra o la teulada estirada d'una casa no pot tallar la placeta del davant.
    `parts` i `parcels`: GeoDataFrames del Cadastre en coordenades locals."""
    from village import classify, detect_extra_roofs, drop_clean_roofs

    zone = unary_union(gaps).buffer(15.0)
    near = [p for p in parts.geometry if p.intersects(zone.buffer(25.0))]
    roads_u = unary_union(osm_roads) if osm_roads else Polygon()
    cls = classify(ortho, zone, near, list(osm_roads))
    near_buildings = unary_union(near).buffer(25.0) if near else Polygon()
    return drop_clean_roofs(detect_extra_roofs(cls, near, roads_u, near_buildings), parcels, parts)


def plaza_fill(cfg: dict, ortho, road_polys, road_surfaces, street, ox: float, oy: float, osm_roads=None):
    """Polígons de calçada per a les places i els racons, i el ferm de cadascun. `osm_roads`: la
    calçada de l'OSM sola, la que veu el poble en detectar els coberts de l'ortofoto."""
    from village import read_cadastre, to_local

    cad = Path(cfg["paths"]["cadastre_dir"])
    if not list(cad.glob("CadastralParcel*.gml")):
        return [], []
    parcels = read_cadastre(cad, "CadastralParcel")
    parcels["geometry"] = parcels.geometry.apply(lambda g: to_local(g, ox, oy))
    parts_df = read_cadastre(cad, "BuildingPart")
    parts_df["geometry"] = parts_df.geometry.apply(lambda g: to_local(g, ox, oy))
    parts = list(parts_df.geometry)
    built = unary_union([g.buffer(BUILT_ZONE_M) for g in parts])
    built = unary_union([Polygon(g.exterior) for g in _polys(built)])
    # Les cases que no són dins de cap parcel·la (amb un marge per al ràfec) tampoc són carrer.
    parcels_u = unary_union(list(parcels.geometry) + [g.buffer(1.0) for g in parts])
    street_polys = [p.poly for p in street.pieces]
    roads = unary_union(list(road_polys) + street_polys)
    gaps = street_gaps(built, parcels_u, roads)
    n_gaps = len(gaps)
    if ortho is not None:
        gaps = [g for g in gaps if veg_fraction(ortho, g) <= MAX_VEG]
    green = n_gaps - len(gaps)
    roofs = image_roofs(ortho, gaps, parts_df, parcels, osm_roads if osm_roads is not None else road_polys) if ortho is not None and gaps else []
    if roofs:
        taken = unary_union([parcels_u] + [r.buffer(1.0) for r in roofs])
        gaps = street_gaps(unary_union(gaps), taken, roads)
    surfaces = [neighbour_surface(g, list(road_polys), list(road_surfaces)) for g in gaps]
    print(
        f"Places: {len(gaps)} buits sense parcel·la passen a calçada ({sum(p.area for p in gaps):.0f} m²); "
        f"{green} de verds es queden; {len(roofs)} coberts de l'ortofoto al voltant"
    )
    return gaps, surfaces
