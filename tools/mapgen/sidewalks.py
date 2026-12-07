"""Voreres i vorals dels carrers amb fitxa (`sidewalks.yaml`).

Sense fitxa, entre la calçada i les cases hi ha el terreny elevat amb l'ortofoto projectada: hi
surten les ombres i les teulades estirades. Amb fitxa, cada costat del carrer es fa a partir de
l'eix de l'OSM i de la vora de les parcel·les del Cadastre (la façana o la tàpia):

- `sidewalk`: vorera de `width_m` des de la parcel·la cap a la calçada, amb vorada de `kerb_m`.
  La línia de vorada és la distància a la parcel·la menys l'amplada, suavitzada al llarg del
  carrer (les cases no fan graons a la vorada). Entre la vorada i la calçada de l'OSM s'hi posa
  asfalt; si la vorera hi entra, la calçada s'estreny, mai per sota de `min_road_m`.
- `asphalt`: l'asfalt arriba fins a la parcel·la; `verge_m` hi deixa una franja de terra al peu.
- `verge`: voral pla de terra a l'alçada de la calçada, sense vorada ni foto.

Els buits curts entre parcel·les (un portal, un camp sense parcel·la) s'omplen amb les vores del
costat. Un buit llarg és una cruïlla: la vorera s'hi acaba. Tot plegat es construeix a lloses de
`SLAB_M` al llarg de l'eix; el terreny de sota s'enfonsa i les cases, tàpies i pals hi recolzen.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import LineString, MultiLineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import linemerge, substring, unary_union

# Llargada de cada llosa de formigó (cadascuna amb un to lleugerament diferent).
SLAB_M = 2.0
# Pas de mostreig de la distància a la parcel·la.
STEP_M = 0.5
# Peça de vorada al cantell de la calçada (més clara que la vorera).
KERB_STONE_M = 0.16
# La vorera entra aquest tros sota la façana: sense escletxa entre totes dues.
TUCK_M = 0.3
# Fins on baixa la cara lateral sota el pla de la calçada.
SKIRT_M = 0.12
# Mitja finestra (m) de la mitjana mòbil de la línia de vorada.
KERB_SMOOTH_M = 4.0
# Un buit sense parcel·la més curt que això (m) no és una cruïlla: la vorera continua (el camp dels
# portals verds de la C. Santibáñez en fa 10). Als carrers que hi arriben, la seva calçada ja la talla.
GAP_FILL_M = 14.0
# Una vora de parcel·la que entra més que això dins la calçada de l'OSM no és on queda la façana:
# village.py (HOUSE_ROAD_MEAN_M) i walls.py (ROAD_CLEAR_MEAN_M) enretiren cases i tàpies fins a
# la vora de la calçada, i la vorera hi ha d'arribar.
DEEP_IN_ROAD_M = 0.75

# Davant d'un camp o d'un solar (la parcel·la lluny), l'asfalt no passa de `fill_max_m` més enllà de
# la calçada de l'OSM, i el voral de terra, de `verge_max_m` més: després hi torna a haver el camp.
FILL_MAX_M = 2.0
# Un carrer s'acaba on s'acaben les cases: la zona edificada és a menys d'això (m) d'un edifici.
BUILT_ZONE_M = 30.0
VERGE_MAX_M = 2.5

DEFAULT_SIDEWALK = {"width_m": 1.2, "kerb_m": 0.13, "color": [178, 172, 160], "kerb_color": [196, 192, 182]}
DEFAULT_VERGE_COLOR = [150, 132, 108]
COMPASS = {"N": (0, 1), "S": (0, -1), "E": (1, 0), "O": (-1, 0), "W": (-1, 0)}


@dataclass
class Stretch:
    """Un tram d'un costat del carrer, de `s0` a `s1` metres sobre l'eix."""

    side: int  # +1 a l'esquerra de l'eix (en el sentit de `from` a `to`), -1 a la dreta
    s0: float
    s1: float
    kind: str  # sidewalk | asphalt | verge
    spec: dict = field(default_factory=dict)


@dataclass
class Piece:
    poly: Polygon
    kind: str  # sidewalk | kerb | verge
    top_m: float  # alçada de la superfície sobre la calçada
    color: tuple[int, int, int]  # sRGB


@dataclass
class StreetLayout:
    pieces: list[Piece] = field(default_factory=list)
    asphalt: list[Polygon] = field(default_factory=list)  # calçada que l'OSM no hi posa
    surfaces: list[str] = field(default_factory=list)  # paved | dirt, una per peça d'`asphalt`
    # Calçada de l'OSM de cada carrer amb fitxa i el seu ferm (`surface`): mana sobre la classificació
    # per color de la foto, que confon el formigó clar dels carrers amb terra.
    surface_zones: list[tuple[Polygon, str]] = field(default_factory=list)

    def extend(self, other: "StreetLayout") -> None:
        self.pieces += other.pieces
        self.asphalt += other.asphalt
        self.surfaces += other.surfaces if len(other.surfaces) == len(other.asphalt) else ["paved"] * len(other.asphalt)
        self.surface_zones += other.surface_zones

    def without(self, taken: "StreetLayout") -> "StreetLayout":
        """Aquesta disposició sense el que ja ocupa `taken` (voreres, vorals i calçada afegida)."""
        placed = [p.poly for p in taken.pieces] + list(taken.asphalt)
        if not placed:
            return self
        tree = shapely.STRtree(placed)

        def rest(poly: Polygon) -> list[Polygon]:
            hits = tree.query(poly, predicate="intersects")
            if len(hits) == 0:
                return [poly]
            left = poly.difference(unary_union([placed[i] for i in hits]))
            return [g for g in _polys(left) if g.area > 0.02]

        out = StreetLayout(surface_zones=list(self.surface_zones))
        for p in self.pieces:
            out.pieces += [Piece(g, p.kind, p.top_m, p.color) for g in rest(p.poly)]
        surfaces = self.surfaces if len(self.surfaces) == len(self.asphalt) else ["paved"] * len(self.asphalt)
        for a, srf in zip(self.asphalt, surfaces):
            for g in rest(a):
                out.asphalt.append(g)
                out.surfaces.append(srf)
        return out


def load_sidewalk_specs(path: Path) -> dict:
    """Fitxes per carrer. Les claus que comencen per `_` són valors compartits (àncores YAML)."""
    import yaml

    if not path.is_file():
        return {}
    with path.open(encoding="utf-8") as f:
        return {str(k): v for k, v in (yaml.safe_load(f) or {}).items() if not str(k).startswith("_")}


def _polys(geom) -> list[Polygon]:
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    out: list[Polygon] = []
    for g in getattr(geom, "geoms", []):
        out += _polys(g)
    return out


def side_of(axis: LineString, compass: str) -> int:
    """+1 si el costat `compass` (N, S, E, O) és a l'esquerra de l'eix, -1 si és a la dreta."""
    dx, dy = COMPASS[str(compass).upper()]
    d = np.array(axis.coords[-1]) - np.array(axis.coords[0])
    return 1 if float(np.dot((-d[1], d[0]), (dx, dy))) > 0 else -1


# --- Distància a la parcel·la i línia de vorada ------------------------------------------


def _frames(axis: LineString, ss: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Punt de l'eix i normal cap a l'esquerra a cada `s` (corda de ±2 m: sense salts als vèrtexs)."""
    pts = np.array([axis.interpolate(float(s)).coords[0] for s in ss])
    a = np.array([axis.interpolate(float(max(0.0, s - 2.0))).coords[0] for s in ss])
    b = np.array([axis.interpolate(float(min(axis.length, s + 2.0))).coords[0] for s in ss])
    d = b - a
    d /= np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-9)[:, None]
    return pts, np.column_stack([-d[:, 1], d[:, 0]])


def parcel_offsets(pts: np.ndarray, normals: np.ndarray, side: int, parcels, reach_m: float) -> np.ndarray:
    """Distància (m) de l'eix a la primera parcel·la per la normal; NaN si no n'hi ha a `reach_m`."""
    out = np.full(len(pts), np.nan)
    for i, (p, n) in enumerate(zip(pts, normals)):
        ray = LineString([p, p + n * side * reach_m])
        hit = ray.intersection(parcels)
        if not hit.is_empty:
            out[i] = Point(p).distance(hit)
    return out


def facade_offsets(d: np.ndarray, road_half_m: float) -> np.ndarray:
    """On queda la façana al joc: la vora de la parcel·la, o la vora de la calçada si la parcel·la
    hi entra a fons (la casa o la tàpia s'hi enretira)."""
    deep = np.isfinite(d) & (d < road_half_m - DEEP_IN_ROAD_M)
    return np.where(deep, road_half_m + 0.2, d)


def fill_short_gaps(d: np.ndarray, step_m: float, max_gap_m: float) -> np.ndarray:
    """Omple per interpolació els trams NaN més curts que `max_gap_m` entre dos valors."""
    d = d.copy()
    ok = np.isfinite(d)
    i = 0
    while i < len(d):
        if ok[i]:
            i += 1
            continue
        j = i
        while j < len(d) and not ok[j]:
            j += 1
        if i > 0 and j < len(d) and (j - i) * step_m <= max_gap_m:
            d[i:j] = np.interp(np.arange(i, j), [i - 1, j], [d[i - 1], d[j]])
        i = j
    return d


def smooth(values: np.ndarray, half_window: int) -> np.ndarray:
    """Mitjana mòbil que ignora els NaN (i els manté on n'hi havia)."""
    ok = np.isfinite(values)
    v = np.where(ok, values, 0.0)
    k = np.ones(2 * half_window + 1)
    num = np.convolve(v, k, mode="same")
    den = np.convolve(ok.astype(float), k, mode="same")
    out = num / np.maximum(den, 1e-9)
    return np.where(ok, out, np.nan)


def kerb_offsets(
    d_left: np.ndarray, d_right: np.ndarray, w_left: np.ndarray, w_right: np.ndarray, min_road_m: float, half_window: int
) -> tuple[np.ndarray, np.ndarray]:
    """Línia de vorada a cada costat (distància a l'eix, amb signe: negativa si passa a l'altra
    banda de l'eix): parcel·la menys l'amplada de la vorera, suavitzada.

    Si entre parcel·les no hi cap la calçada de `min_road_m` amb les dues voreres, les voreres
    s'aprimen en proporció. La calçada no ha d'anar centrada a l'eix de l'OSM: on l'eix va
    arran d'un costat, la vorada d'aquell costat queda a l'altra banda de l'eix."""
    both = np.isfinite(d_left) & np.isfinite(d_right)
    room = np.nan_to_num(d_left) + np.nan_to_num(d_right) - min_road_m
    total = w_left + w_right
    scale = np.where(both & (total > 0), np.clip(room / np.maximum(total, 1e-9), 0.0, 1.0), 1.0)
    kl = smooth(d_left - w_left * scale, half_window)
    kr = smooth(d_right - w_right * scale, half_window)
    return kl, kr


def _ribbon(pts: np.ndarray, normals: np.ndarray, side: int, inner: np.ndarray, outer: np.ndarray) -> Polygon | None:
    """Quadrilàter entre les distàncies `inner` i `outer` de l'eix (dues mostres o més)."""
    if len(pts) < 2 or not (np.all(np.isfinite(inner)) and np.all(np.isfinite(outer))):
        return None
    a = pts + normals * side * inner[:, None]
    b = pts + normals * side * outer[:, None]
    poly = Polygon(np.concatenate([a, b[::-1]])).buffer(0)
    return max(_polys(poly), key=lambda g: g.area) if not poly.is_empty else None


def street_layout(
    axis: LineString,
    carriageway,
    parcels,
    stretches: list[Stretch],
    own_half_m: float,
    reach_m: float = 8.0,
    min_road_m: float = 4.4,
    seed: int = 7,
) -> StreetLayout:
    """Reparteix l'espai de cada costat de `axis` (coordenades locals, metres).

    `carriageway`: totes les calçades de l'OSM; `parcels`: unió de les parcel·les del Cadastre;
    `own_half_m`: mig ample de la calçada d'aquest carrer a l'OSM (fins on ja hi ha asfalt, i per
    destriar els carrers que hi arriben, on no es posa res)."""
    out = StreetLayout()
    n = max(2, int(np.ceil(axis.length / STEP_M)) + 1)
    ss = np.linspace(0.0, axis.length, n)
    step = axis.length / (n - 1)
    pts, normals = _frames(axis, ss)
    other_roads = carriageway.difference(axis.buffer(own_half_m + 0.05, cap_style=2))
    d: dict[int, np.ndarray] = {}
    w: dict[int, np.ndarray] = {}
    kind: dict[int, np.ndarray] = {}
    spec_at: dict[int, list] = {}
    for side in (1, -1):
        raw = parcel_offsets(pts, normals, side, parcels, reach_m)
        raw = facade_offsets(raw, own_half_m)
        d[side] = fill_short_gaps(raw, step, GAP_FILL_M)
        w[side] = np.zeros(n)
        kind[side] = np.array([""] * n, dtype=object)
        spec_at[side] = [None] * n
        for st in stretches:
            if st.side != side:
                continue
            sel = (ss >= st.s0 - 1e-6) & (ss <= st.s1 + 1e-6)
            kind[side][sel] = st.kind
            w[side][sel] = float(st.spec.get("width_m", 0.0)) if st.kind == "sidewalk" else 0.0
            for i in np.nonzero(sel)[0]:
                spec_at[side][i] = st.spec
    half_window = max(1, int(round(KERB_SMOOTH_M / step)))
    kl, kr = kerb_offsets(d[1], d[-1], w[1], w[-1], min_road_m, half_window)
    kerb = {1: kl, -1: kr}
    rng = np.random.default_rng(seed)
    per_slab = max(1, int(round(SLAB_M / step)))
    for side in (1, -1):
        k = kerb[side]
        for i0 in range(0, n - 1, per_slab):
            i1 = min(n - 1, i0 + per_slab)
            idx = np.arange(i0, i1 + 1)
            sp = spec_at[side][i0] or spec_at[side][i1]
            kd = kind[side][i0] or kind[side][i1]
            dd = d[side][idx]
            if sp is None or not np.all(np.isfinite(dd)):
                continue  # cruïlla o fora del tram
            P, N = pts[idx], normals[idx]
            # Fins a la façana, que a les cantonades pot fugir: no més de 2,5 m de vorera de més.
            back = np.full(len(idx), np.nanmax(dd) + TUCK_M)
            road_edge = np.full(len(idx), own_half_m)
            cut = lambda poly: None if poly is None else poly.difference(other_roads)  # noqa: E731
            if kd == "sidewalk":
                kk = k[idx]
                if not np.all(np.isfinite(kk)) or np.all(dd - kk < 0.2):
                    continue
                kk = np.minimum(kk, dd)
                back = np.minimum(back, float(np.min(kk)) + float(sp["width_m"]) + 2.5)
                jitter = 1.0 + rng.uniform(-0.045, 0.045)
                top = float(sp["kerb_m"])
                stone = _ribbon(P, N, side, kk, kk + KERB_STONE_M)
                body = _ribbon(P, N, side, kk + KERB_STONE_M, back)
                for poly, pk, col in (
                    (cut(stone), "kerb", sp["kerb_color"]),
                    (cut(body), "sidewalk", [c * jitter for c in sp["color"]]),
                ):
                    for p in _polys(poly):
                        if p.area > 0.02:
                            out.pieces.append(Piece(p, pk, top, tuple(int(round(min(255, c))) for c in col)))
                fill = _ribbon(P, N, side, road_edge, np.maximum(kk, road_edge))
            elif kd == "verge":
                # Voral des de la calçada de l'OSM (o la parcel·la, si hi entra) fins a la façana, i
                # no més enllà de `max_m` de la calçada (davant d'un camp).
                far = road_edge + float(sp.get("max_m", FILL_MAX_M + VERGE_MAX_M))
                v = _ribbon(P, N, side, np.minimum(road_edge, dd), np.minimum(back, far))
                color = tuple(sp.get("color", DEFAULT_VERGE_COLOR))
                out.pieces += [Piece(p, "verge", 0.0, color) for p in _polys(cut(v)) if p.area > 0.02]
                fill = None
            else:
                # La calçada arriba a la parcel·la, menys la franja de terra del peu (`verge_m`).
                # Davant d'un camp, s'atura a `fill_max_m` i hi segueix un voral de terra.
                verge_m = float(sp.get("verge_m", 0.0))
                limit = road_edge + float(sp.get("fill_max_m", FILL_MAX_M))
                # Sense franja de terra, l'asfalt entra sota la façana com la vorera.
                edge = np.minimum(dd - verge_m if verge_m > 0 else back, limit)
                far = np.minimum(back, limit + float(sp.get("verge_max_m", VERGE_MAX_M)))
                if np.any(far - edge > 0.1):
                    v = _ribbon(P, N, side, np.maximum(edge, 0.0), np.maximum(far, np.maximum(edge, 0.0)))
                    color = tuple(sp.get("verge_color", DEFAULT_VERGE_COLOR))
                    out.pieces += [Piece(p, "verge", 0.0, color) for p in _polys(cut(v)) if p.area > 0.02]
                fill = _ribbon(P, N, side, road_edge, np.maximum(edge, road_edge))
            for p in _polys(cut(fill)):
                if p.area > 0.02:
                    out.asphalt.append(p)
    return out


# --- Lectura de la fitxa --------------------------------------------------------------------


def _osm_rows(gdf, spec: dict):
    """Vies de l'OSM de la fitxa: les que tenen el `name` o la `ref` (i el `highway`, si s'hi posa)."""
    sel = gdf[gdf["highway"].notna()]
    osm = spec.get("osm", {})
    mask = np.zeros(len(sel), dtype=bool)
    if "name" in osm and "name" in sel.columns:
        mask |= (sel["name"].astype(str) == str(osm["name"])).to_numpy()
    if "ref" in osm and "ref" in sel.columns:
        mask |= (sel["ref"].astype(str) == str(osm["ref"])).to_numpy()
    return sel[mask]


def street_axes(rows, within=None, ox: float = 0.0, oy: float = 0.0, min_m: float = 10.0, zone=None) -> list[LineString]:
    """Peces de l'eix (local): les vies unides; un carrer amb branques en dona més d'una.
    `within`: [E0, N0, E1, N1] (UTM), el tros de la via que és carrer (una carretera surt del poble).
    Sense, `zone` (local): la zona edificada; el camí que continua pel camp no és carrer."""
    lines = []
    for g in rows.geometry:
        lines += [g] if isinstance(g, LineString) else list(getattr(g, "geoms", []))
    if not lines:
        return []
    merged = linemerge(MultiLineString(lines)) if len(lines) > 1 else lines[0]
    if within is not None:
        e0, n0, e1, n1 = (float(v) for v in within)
        merged = merged.intersection(box(e0 - ox, n0 - oy, e1 - ox, n1 - oy))
        merged = linemerge(merged) if merged.geom_type == "MultiLineString" else merged
    elif zone is not None and not zone.is_empty:
        merged = merged.intersection(zone)
        merged = linemerge(merged) if merged.geom_type == "MultiLineString" else merged
    pieces = [merged] if isinstance(merged, LineString) else [g for g in getattr(merged, "geoms", []) if isinstance(g, LineString)]
    return sorted([g for g in pieces if g.length >= min_m], key=lambda g: -g.length)


def _project(axis: LineString, utm, ox: float, oy: float) -> float:
    return float(axis.project(Point(float(utm[0]) - ox, float(utm[1]) - oy)))


def _near(axis: LineString, utm, ox: float, oy: float, tol_m: float = 20.0) -> bool:
    return axis.distance(Point(float(utm[0]) - ox, float(utm[1]) - oy)) <= tol_m


def stretches_from_spec(axis: LineString, spec: dict, ox: float, oy: float) -> tuple[LineString, list[Stretch]]:
    """Retalla l'eix entre `from` i `to` (UTM, si n'hi ha) i en fa els trams de cada costat. Els
    trams de `stretches` manen; la resta del carrer porta `default` a tots dos costats.

    En un carrer de diverses peces, un tram només s'aplica a la peça on cauen els seus punts
    (a menys de 20 m de l'un o l'altre extrem); sense `from` ni `to`, a totes. El costat (N, S, E, O) es mira amb la
    direcció del mateix tram: un carrer que gira no canvia de costat."""
    cut = axis
    if "from" in spec and "to" in spec:
        a = _project(axis, spec["from"], ox, oy)
        b = _project(axis, spec["to"], ox, oy)
        cut = substring(axis, min(a, b), max(a, b))
        if a > b:
            cut = LineString(list(cut.coords)[::-1])
    base = {"kind": "sidewalk", **DEFAULT_SIDEWALK, **(spec.get("default") or {})}
    out: list[Stretch] = []
    for side in (1, -1):
        marks: list[tuple[float, float, dict]] = []
        for st in spec.get("stretches", []) or []:
            # Un tram pot passar per una cruïlla on l'OSM parteix el carrer: s'aplica a les peces on
            # cau algun dels extrems, i la projecció el retalla al final de la peça.
            ends = [st[k] for k in ("from", "to") if k in st]
            if ends and not any(_near(cut, e, ox, oy) for e in ends):
                continue
            s0 = _project(cut, st["from"], ox, oy) if "from" in st else 0.0
            s1 = _project(cut, st["to"], ox, oy) if "to" in st else cut.length
            s0, s1 = min(s0, s1), max(s0, s1)
            if s1 - s0 < 0.5:
                continue
            local = substring(cut, s0, s1) if s1 - s0 > 1.0 else cut
            if side_of(local, st["side"]) != side:
                continue
            extra = {k: v for k, v in st.items() if k not in ("side", "from", "to")}
            marks.append((s0, s1, {**base, **extra}))
        marks.sort(key=lambda m: m[0])
        s = 0.0
        for s0, s1, sp in marks:
            if s0 > s + 0.05:
                out.append(Stretch(side, s, s0, base["kind"], base))
            out.append(Stretch(side, max(s, s0), s1, sp["kind"], sp))
            s = max(s, s1)
        if s < cut.length - 0.05:
            out.append(Stretch(side, s, cut.length, base["kind"], base))
    return cut, out


def _street_parcels(parcels_local, axis: LineString, reach_m: float):
    """Parcel·les al voltant de l'eix. Les que l'eix travessa són el camí mateix (rústica): fora."""
    near = parcels_local[parcels_local.intersects(axis.buffer(reach_m + 3.0))]
    road_strip = axis.buffer(1.0)
    keep = [g for g in near.geometry if g.intersection(road_strip).area < 4.0]
    return unary_union(keep) if keep else Polygon()


def build_street_layout(
    cfg: dict, gdf_local, road_polys: list[Polygon], ox: float, oy: float, road_surfaces=None
) -> StreetLayout:
    """Voreres de tots els carrers de `sidewalks.yaml`. `gdf_local`: l'OSM en metres locals."""
    specs = load_sidewalk_specs(Path(__file__).with_name("sidewalks.yaml"))
    layout = StreetLayout()
    if not specs:
        return layout
    from village import read_cadastre, to_local

    parcels = read_cadastre(Path(cfg["paths"]["cadastre_dir"]), "CadastralParcel")
    parcels["geometry"] = parcels.geometry.apply(lambda g: to_local(g, ox, oy))
    parts = read_cadastre(Path(cfg["paths"]["cadastre_dir"]), "BuildingPart")
    built = unary_union([to_local(g, ox, oy).buffer(BUILT_ZONE_M) for g in parts.geometry])
    # Sense forats: un hort enmig del poble no talla el carrer.
    built = unary_union([Polygon(g.exterior) for g in _polys(built)])
    carriageway = unary_union(road_polys) if road_polys else Polygon()
    surfaces = list(road_surfaces) if road_surfaces is not None else ["paved"] * len(road_polys)
    dirt = unary_union([p for p, s in zip(road_polys, surfaces) if s == "dirt"]) if "dirt" in surfaces else Polygon()
    table = cfg.get("road_width_by_highway", {})
    for street, spec in specs.items():
        rows = _osm_rows(gdf_local, spec)
        axes = street_axes(rows, spec.get("within"), ox, oy, zone=built)
        if not axes:
            print(f"Voreres: {street} no té cap via a l'OSM")
            continue
        hw = spec.get("osm", {}).get("highway")
        widths = [float(table.get(h, table.get("default", 5.5))) for h in ([hw] if hw else set(rows["highway"]))]
        own_half = max(widths) / 2
        reach = float(spec.get("reach_m", 8.0))
        lay = StreetLayout()
        length = 0.0
        for axis in axes:
            if "from" in spec and not (_near(axis, spec["from"], ox, oy) and _near(axis, spec["to"], ox, oy)):
                continue  # el tram de la fitxa és en una altra peça
            cut, stretches = stretches_from_spec(axis, spec, ox, oy)
            part = street_layout(
                cut, carriageway, _street_parcels(parcels, cut, reach), stretches, own_half,
                reach_m=reach, min_road_m=float(spec.get("min_road_m", 4.4)),
            )
            # L'espai que s'afegeix a la calçada és del mateix ferm que el carrer: el de la fitxa
            # (`surface`) o, si no en diu res, el que la foto dona a la calçada de l'OSM.
            on_dirt = cut.intersection(dirt).length > 0.5 * cut.length
            surface = str(spec.get("surface", "dirt" if on_dirt else "paved"))
            part.surfaces = [surface] * len(part.asphalt)
            if "surface" in spec:
                part.surface_zones.append((cut.buffer(own_half + 0.3, cap_style=2), surface))
            lay.extend(part)
            length += cut.length
        lay = lay.without(layout)  # a les cruïlles mana el carrer que ja hi era
        area = {k: sum(p.poly.area for p in lay.pieces if p.kind == k) for k in ("sidewalk", "kerb", "verge")}
        print(
            f"Voreres: {street} ({length:.0f} m d'eix en {len(axes)} peces): "
            f"{area['sidewalk'] + area['kerb']:.0f} m² de vorera, {area['verge']:.0f} m² de voral, "
            f"{sum(p.area for p in lay.asphalt):.0f} m² de calçada afegida"
        )
        layout.extend(lay)
    return layout


# --- Malles --------------------------------------------------------------------------------


def _lin(c) -> np.ndarray:
    return np.array([round(255 * (min(255.0, max(0.0, float(v))) / 255) ** 2.2) for v in c] + [255], dtype=np.uint8)


def _faces_down(verts: np.ndarray, faces: np.ndarray) -> bool:
    a, b, c = verts[faces[:, 0]], verts[faces[:, 1]], verts[faces[:, 2]]
    return float(np.cross(b - a, c - a)[:, 1].sum()) < 0


def _prism(poly: Polygon, height_at, top_m: float, color: np.ndarray):
    """Llosa: cara de dalt seguint el relleu i cares laterals fins sota la calçada."""
    import trimesh

    poly = orient(shapely.segmentize(poly, 1.5), 1.0)
    v2, f = trimesh.creation.triangulate_polygon(poly)
    v3 = np.column_stack([v2, np.zeros(len(v2))])
    v3, f = trimesh.remesh.subdivide_to_size(v3, f, max_edge=2.0)
    base = height_at(v3[:, 0], v3[:, 1])
    top = np.column_stack([v3[:, 0], base + top_m, -v3[:, 1]])
    parts_v = [top]
    parts_f = [f[:, ::-1] if _faces_down(top, f) else f]
    count = len(top)
    if top_m > 0:
        for ring in [poly.exterior, *poly.interiors]:
            xy = np.array(ring.coords)
            g = height_at(xy[:, 0], xy[:, 1])
            for i in range(len(xy) - 1):
                (ax, ay), (bx, by) = xy[i], xy[i + 1]
                quad = np.array(
                    [
                        [ax, g[i] + top_m, -ay],
                        [bx, g[i + 1] + top_m, -by],
                        [bx, g[i + 1] - SKIRT_M, -by],
                        [ax, g[i] - SKIRT_M, -ay],
                    ]
                )
                faces = np.array([[0, 1, 2], [0, 2, 3]])
                # Cara cap enfora: la dreta del sentit de l'anell (exterior antihorari, forats horaris),
                # (dy, −dx) en local, que al món ([x, alçada, −y]) és (dy, 0, dx).
                out_dir = np.array([by - ay, 0.0, bx - ax])
                if float(np.dot(np.cross(quad[1] - quad[0], quad[2] - quad[0]), out_dir)) < 0:
                    faces = faces[:, ::-1]
                parts_v.append(quad)
                parts_f.append(faces + count)
                count += 4
    verts = np.concatenate(parts_v)
    mesh = trimesh.Trimesh(vertices=verts, faces=np.concatenate(parts_f), process=False)
    mesh.visual.vertex_colors = np.tile(color, (len(verts), 1))
    return mesh


def sidewalk_meshes(layout: StreetLayout, ground, tile_m: float = 100.0) -> list[tuple[str, object]]:
    """Malles `road_sidewalk_*` (vorera i vorada) i `road_verge_*` (voral), per rajoles de 100 m
    com la calçada. Són terra per al cotxe: hi pot pujar."""
    import trimesh

    def height_at(xs, ys):
        return ground.height(np.asarray(xs, float), np.asarray(ys, float), raised=False) + 0.03

    tiles: dict[tuple[str, int, int], list] = {}
    for piece in layout.pieces:
        c = piece.poly.representative_point()
        name = "verge" if piece.kind == "verge" else "sidewalk"
        key = (name, int(np.floor(c.x / tile_m)), int(np.floor(c.y / tile_m)))
        tiles.setdefault(key, []).append(_prism(piece.poly, height_at, piece.top_m, _lin(piece.color)))
    return [(f"road_{name}_{ti}_{tj}", trimesh.util.concatenate(ms)) for (name, ti, tj), ms in sorted(tiles.items())]
