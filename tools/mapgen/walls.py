"""Tàpies reals: quines vores de parcel·la tenen mur segons l'ortofoto.

Una tàpia de ~2 m es veu a l'ortofoto (~18 cm/px) com una línia clara (el capdamunt) seguida
d'una franja fosca (la seva ombra) cap al costat contrari al sol. Per a cada vora candidata es
mira el perfil de lluminositat perpendicular cada mig metre i es busca aquesta parella. El
Cadastre pot anar desplaçat fins a ~2 m del mur real, així que la cerca admet un marge.

Hi ha mostres que no es poden jutjar (desconegudes): vores gairebé paral·leles al sol (el mur no
fa ombra de costat), dins l'ombra d'una casa o sota un arbre. Un tros desconegut entre dos trossos
amb mur s'omple; si tota la vora és desconeguda, es manté el mur (com abans d'aquesta anàlisi).
"""

from __future__ import annotations

import numpy as np
import shapely
from scipy import ndimage
from shapely import affinity
from shapely.geometry import LineString, Point
from shapely.ops import substring, unary_union

from village import FLOOR_H, Classification, Ortho, _rasterize

# Llargada de l'ombra per metre d'alçada (sol de l'ortofoto PNOA, migdia d'estiu).
SHADOW_PER_M = 0.65
# Separació entre mostres al llarg de la vora (m).
STEP_M = 0.5
# On pot començar l'ombra respecte de la línia del Cadastre (m, + = cap a on cau l'ombra).
SEARCH_M = (-2.0, 2.5)
# Amplada admesa de la franja d'ombra d'una tàpia (m).
SHADOW_WIDTH_M = (0.2, 2.6)
# Per sota d'aquest cosinus entre la normal de la vora i l'ombra, el mur gairebé no en fa.
MIN_SHADOW_COS = 0.2
# Forats sense mur que es tapen entre dos trossos amb mur, i tros de mur mínim (m).
GAP_M = 1.5
MIN_RUN_M = 2.0
# Una vora es parteix en trams rectes on gira més d'aquests graus.
SPLIT_DEG = 25.0


def shadow_direction(cls: Classification, buildings: list) -> np.ndarray:
    """Direcció (x est, y nord) cap a on cauen les ombres: la banda de les cases més fosca."""
    lum = cls.rgb.mean(axis=2)
    union = unary_union(buildings)
    best = (np.inf, 0.0)
    for az in np.radians(np.arange(0, 360, 10)):
        d = np.array([np.sin(az), np.cos(az)])
        band = unary_union([affinity.translate(g, *(d * 1.0)) for g in buildings]).difference(union)
        mask = _rasterize([band], lum.shape, cls.transform)
        if mask.any():
            best = min(best, (float(lum[mask].mean()), az))
    az = best[1]
    print(f"Tàpies: les ombres cauen cap als {np.degrees(az):.0f}° (0 = nord)")
    return np.array([np.sin(az), np.cos(az)])


def _straight_pieces(line: LineString) -> list[LineString]:
    """Trams rectes de la vora: cada costat del Cadastre té el seu desplaçament."""
    pts = np.array(line.coords)
    if len(pts) < 3:
        return [line]
    d = np.diff(pts, axis=0)
    ang = np.arctan2(d[:, 1], d[:, 0])
    turn = np.abs((np.diff(ang) + np.pi) % (2 * np.pi) - np.pi)
    cuts = [0, *(np.flatnonzero(turn > np.radians(SPLIT_DEG)) + 1), len(pts) - 1]
    return [LineString(pts[a : b + 1]) for a, b in zip(cuts[:-1], cuts[1:]) if b > a]


class WallDetector:
    def __init__(self, ortho: Ortho, cls: Classification, buildings: list, heights: list[float]):
        self.ortho = ortho
        self.cls = cls
        self.sd = shadow_direction(cls, buildings)
        # Ombra de cada edifici: s'hi barreja la del mur i no es pot jutjar.
        self.building_shadow = unary_union([
            unary_union([g, affinity.translate(g, *(self.sd * SHADOW_PER_M * h))]).convex_hull
            for g, h in zip(buildings, heights)
        ])

    def _profiles(self, pts, tan, nrm, s):
        """Perfils RGB perpendiculars (N×S), mitjana de 5 línies en ±0,4 m al llarg de la vora."""
        o = self.ortho
        along = np.linspace(-0.4, 0.4, 5)
        xs = pts[:, 0, None, None] + nrm[:, 0, None, None] * s[None, :, None] + tan[:, 0, None, None] * along
        ys = pts[:, 1, None, None] + nrm[:, 1, None, None] * s[None, :, None] + tan[:, 1, None, None] * along
        col, row = o.to_px(xs, ys)
        c0, r0 = max(0, int(col.min()) - 2), max(0, int(row.min()) - 2)
        crop = o.rgb[r0 : int(row.max()) + 3, c0 : int(col.max()) + 3]
        coords = [row - r0 - 0.5, col - c0 - 0.5]
        return [ndimage.map_coordinates(crop[..., c], coords, order=1, mode="nearest").mean(axis=2) for c in range(3)]

    def evidence(self, line: LineString) -> np.ndarray:
        """Per mostra cada STEP_M: 1 mur, 0 sense mur, -1 desconegut."""
        px = self.ortho.px_m
        n = int(line.length / STEP_M)
        if n < 1:
            return np.zeros(0, int)
        ts = (np.arange(n) + 0.5) * line.length / n
        pts = np.array([line.interpolate(t).coords[0] for t in ts])
        p1 = np.array([line.interpolate(max(0.0, t - 0.2)).coords[0] for t in ts])
        p2 = np.array([line.interpolate(min(line.length, t + 0.2)).coords[0] for t in ts])
        tan = p2 - p1
        tan /= np.linalg.norm(tan, axis=1, keepdims=True) + 1e-9
        nrm = np.stack([-tan[:, 1], tan[:, 0]], axis=1)
        cosv = nrm @ self.sd
        nrm *= np.where(cosv < 0, -1.0, 1.0)[:, None]  # la normal apunta cap a l'ombra
        s = np.arange(SEARCH_M[0] - 1.0, SEARCH_M[1] + 3.0, px)
        r, g, b = self._profiles(pts, tan, nrm, s)
        lum = (r + g + b) / 3
        exg = (2 * g - r - b) / (r + g + b + 1e-3)

        win = int(round(2.5 / px))
        top_win = int(round(0.7 / px))
        lo, hi = np.searchsorted(s, SEARCH_M[0]), np.searchsorted(s, SEARCH_M[1] + 2.0)
        ev = np.zeros(n, int)
        starts = np.full(n, np.nan)
        for i, p in enumerate(lum):
            seg = p[lo:hi]
            mins = [lo + k for k in range(1, len(seg) - 1) if seg[k] <= seg[k - 1] and seg[k] <= seg[k + 1]]
            # Les tres valls més fosques: la de l'ombra del mur sol ser-ne una.
            for j in sorted(mins, key=lambda k: p[k])[:3]:
                left = p[max(0, j - win) : j + 1].max()
                right = p[j : j + win + 1].max()
                floor = min(left, right)
                if p[j] > 0.6 * floor or floor - p[j] < 35:
                    continue
                half = p[j] + 0.5 * (floor - p[j])
                a = j
                while a > 0 and p[a - 1] < half:
                    a -= 1
                e = j
                while e < len(p) - 1 and p[e + 1] < half:
                    e += 1
                width = s[e] - s[a] + px
                # Capdamunt del mur just abans de l'ombra: clar i gens verd. Les fileres de conreu
                # i les copes també fan valls fosques, però amb vegetació al costat del sol.
                k0 = max(0, a - top_win)
                top = k0 + int(np.argmax(p[k0 : a + 1]))
                wall_top = p[top] >= 0.85 * left and exg[i, top] < 0.04
                if SEARCH_M[0] <= s[a] <= SEARCH_M[1] and SHADOW_WIDTH_M[0] <= width <= SHADOW_WIDTH_M[1] and wall_top:
                    ev[i] = 1
                    starts[i] = s[a]
                    break
        # Un mateix tram recte té un sol desplaçament respecte del Cadastre: fora les ombres soltes.
        d = float(np.nanmedian(starts)) if np.isfinite(starts).any() else 0.0
        ev[np.isfinite(starts) & (np.abs(starts - d) > 0.6)] = 0

        sx, sy = pts[:, 0] + nrm[:, 0] * (d + 0.4), pts[:, 1] + nrm[:, 1] * (d + 0.4)
        x0, y0, res = self.cls.transform
        col = ((sx - x0) / res).astype(int).clip(0, self.cls.tree_mask.shape[1] - 1)
        row = ((y0 - sy) / res).astype(int).clip(0, self.cls.tree_mask.shape[0] - 1)
        blind = (np.abs(cosv) < MIN_SHADOW_COS) | shapely.contains_xy(self.building_shadow, sx, sy) | self.cls.tree_mask[row, col]
        ev[(ev == 0) & blind] = -1
        return ev

    def walled(self, line: LineString) -> list[LineString]:
        """Trossos de la vora on hi ha tàpia."""
        out = []
        for piece in _straight_pieces(line):
            ev = self.evidence(piece)
            if len(ev) == 0:
                continue
            if np.all(ev == -1):
                out.append(piece)
                continue
            step = piece.length / len(ev)
            keep = _runs(ev, step)
            edges = np.flatnonzero(np.diff(np.concatenate([[0], keep.astype(int), [0]])))
            for a, b in zip(edges[::2], edges[1::2]):
                # Un tros que arriba a la punta de la vora s'hi allarga del tot (tanca les cantonades).
                t0 = 0.0 if a == 0 else a * step
                t1 = piece.length if b == len(ev) else b * step
                out.append(substring(piece, t0, t1))
        return [ln for ln in out if isinstance(ln, LineString) and ln.length > 0.5]


def _runs(ev: np.ndarray, step: float) -> np.ndarray:
    """Mostres amb mur: tapa forats curts i desconeguts que toquen un mur, i treu trossos curts."""
    keep = ev == 1
    idx = np.flatnonzero(keep)
    for a, b in zip(idx[:-1], idx[1:]):
        if (b - a - 1) * step <= GAP_M or np.all(ev[a + 1 : b] == -1):
            keep[a:b] = True
    # Desconegut a les puntes (ombra de la casa on arriba el mur): continua el mur veí.
    if idx.size:
        k = idx[0]
        while k > 0 and ev[k - 1] == -1:
            k -= 1
            keep[k] = True
        k = idx[-1]
        while k < len(ev) - 1 and ev[k + 1] == -1:
            k += 1
            keep[k] = True
    edges = np.flatnonzero(np.diff(np.concatenate([[0], keep.astype(int), [0]])))
    for a, b in zip(edges[::2], edges[1::2]):
        if (b - a) * step < MIN_RUN_M:
            keep[a:b] = False
    return keep


def detect_walls(lines: list[LineString], detector: WallDetector) -> list[LineString]:
    out = []
    for ln in lines:
        out += detector.walled(ln)
    before, after = sum(ln.length for ln in lines), sum(ln.length for ln in out)
    print(f"Tàpies: {after:.0f} m amb mur a l'ortofoto de {before:.0f} m de vores candidates")
    return out


def load_wall_specs(path) -> dict:
    """Fitxes de tàpia (`walls.yaml`); buit si no hi ha fitxer."""
    import yaml

    if not path.is_file():
        return {}
    with path.open(encoding="utf-8") as f:
        return {str(k): v for k, v in (yaml.safe_load(f) or {}).items()}


# Vora de parcel·la mínima per fer-hi un mur, i gir per sota del qual dues vores segueixen recte.
EDGE_MIN_M = 2.5
EDGE_STRAIGHT_DEG = 15.0


def _edges(geom) -> list[LineString]:
    """Vores de la parcel·la on pot anar un mur.

    Cada costat del Cadastre és una vora, però un tros curt (< EDGE_MIN_M) que continua recte
    el costat del costat s'hi enganxa: sol ser un vèrtex de més a la mateixa façana. Si es
    llencés, el mur hi faria un forat (0331125, a la C. Santibáñez: 2 m sense mur).
    """
    polys = list(getattr(geom, "geoms", [geom]))
    out = []
    for poly in polys:
        if not hasattr(poly, "exterior"):
            continue
        ring = np.array(poly.exterior.coords)[:-1]
        if len(ring) < 3:
            continue
        d = np.roll(ring, -1, axis=0) - ring  # costat k: de ring[k] a ring[k+1]
        ang = np.arctan2(d[:, 1], d[:, 0])
        turn = np.abs((ang - np.roll(ang, 1) + np.pi) % (2 * np.pi) - np.pi)  # gir al vèrtex k
        corners = np.flatnonzero(turn > np.radians(EDGE_STRAIGHT_DEG))
        if corners.size == 0:
            corners = np.array([0])
        n = len(ring)
        # Trams rectes entre cantonades, i dins de cada tram els costats llargs; els curts
        # s'enganxen al costat llarg anterior (o al següent, si són al començament).
        for c0, c1 in zip(corners, np.roll(corners, -1)):
            ks = [(c0 + i) % n for i in range(((c1 - c0 - 1) % n) + 1)]
            lens = [float(np.hypot(*d[k])) for k in ks]
            groups: list[list[int]] = []
            pending: list[int] = []
            for k, ln in zip(ks, lens):
                if ln >= EDGE_MIN_M:
                    groups.append(pending + [k])
                    pending = []
                elif groups:
                    groups[-1].append(k)
                else:
                    pending.append(k)
            if pending:
                if groups:
                    groups[-1] += pending
                elif sum(lens) >= EDGE_MIN_M:
                    groups.append(pending)
            for g in groups:
                pts = [ring[g[0]], *(ring[(k + 1) % n] for k in g)]
                out.append(LineString(pts))
    return out


def _inward(line: LineString, poly) -> np.ndarray:
    """Normal (x, y) que entra a la parcel·la des del centre de la vora."""
    a, b = np.array(line.coords[0]), np.array(line.coords[-1])
    d = b - a
    left = np.array([-d[1], d[0]]) / (np.hypot(*d) + 1e-9)
    mid = (a + b) / 2
    return left if poly.buffer(0.05).contains(Point(mid + left * 0.5)) else -left


def _parcel_geom(parcels, ref: str):
    rows = parcels[parcels["nationalCadastralReference"].astype(str) == ref]
    if rows.empty:
        print(f"Tàpies: la fitxa cita la parcel·la {ref}, que no és al Cadastre")
        return None
    return rows.geometry.unary_union


def _merge_straight(edges: list[LineString], max_turn_deg: float = 15.0) -> list[LineString]:
    """Uneix les vores triades que van seguides i gairebé alineades (el Cadastre parteix una
    façana en dos trams amb un vèrtex quasi pla): un sol mur, sense junta on hi pot caure un
    portal. Les cantonades de veritat continuen sent murs separats."""
    from shapely.ops import linemerge

    out = []
    for line in getattr(linemerge(edges), "geoms", [linemerge(edges)]) if edges else []:
        if not isinstance(line, LineString):
            continue
        out += _straight_pieces_deg(line, max_turn_deg)
    return out


def _straight_pieces_deg(line: LineString, max_deg: float) -> list[LineString]:
    pts = np.array(line.coords)
    if len(pts) < 3:
        return [line]
    d = np.diff(pts, axis=0)
    ang = np.arctan2(d[:, 1], d[:, 0])
    turn = np.abs((np.diff(ang) + np.pi) % (2 * np.pi) - np.pi)
    cuts = [0, *(np.flatnonzero(turn > np.radians(max_deg)) + 1), len(pts) - 1]
    return [LineString(pts[a : b + 1]) for a, b in zip(cuts[:-1], cuts[1:]) if b > a]


# Un mur es treu de la calçada si la major part del tram hi és, de mitjana, més d'un metre.
# Un solapament petit (la vorera) es deixa: el carrer del joc ja és més estret que el real.
ROAD_CLEAR_FRAC = 0.7
ROAD_CLEAR_MEAN_M = 1.0
ROAD_CLEAR_MARGIN_M = 0.25
# Més enllà d'això, el punt no creua la calçada: segueix un camí que entra a la parcel·la.
ROAD_CLEAR_CAP_M = 4.0


def _exit_distance(point: Point, inward: np.ndarray, roads, limit: float = ROAD_CLEAR_CAP_M) -> float | None:
    """Metres al llarg de `inward` fins a sortir de la calçada.

    0 si el punt ja és a fora. None si en aquesta direcció no se'n surt.
    """
    if roads is None or roads.is_empty or not roads.covers(point):
        return 0.0
    end = Point(point.x + float(inward[0]) * limit, point.y + float(inward[1]) * limit)
    if roads.covers(end):
        return None
    lo, hi = 0.0, limit
    for _ in range(18):
        mid = (lo + hi) / 2
        q = Point(point.x + float(inward[0]) * mid, point.y + float(inward[1]) * mid)
        if roads.covers(q):
            lo = mid
        else:
            hi = mid
    return hi


def _clear_of_road(edge: LineString, inward: np.ndarray, roads) -> LineString | None:
    """Treu de la calçada un mur que hi queda ben endins.

    La cara de fora segueix la vora del Cadastre. En algun tram (el camp del sud de la
    Calle Santibáñez) aquesta vora travessa el carrer de l'OSM i el mur queda al mig de
    la carretera. Si la major part del tram hi és més d'un metre, es desplaça sencer cap
    a la parcel·la fins a sortir-ne. Si el tram va al llarg d'un camí i no en pot sortir,
    se'n talla la part que és dins la calçada. None vol dir que no en queda.
    """
    if roads is None or getattr(roads, "is_empty", True) or edge.length < 0.8:
        return edge
    samples = [edge.interpolate(t, normalized=True) for t in np.linspace(0.0, 1.0, 12)]
    depths = [roads.boundary.distance(p) for p in samples if roads.covers(p)]
    if len(depths) / len(samples) < ROAD_CLEAR_FRAC or float(np.mean(depths)) < ROAD_CLEAR_MEAN_M:
        return edge
    exits = [d for d in (_exit_distance(p, inward, roads) for p in samples) if d is not None and d > 0.05]
    if len(exits) >= len(samples) * 0.5:
        shift = max(exits) + ROAD_CLEAR_MARGIN_M
        cleared = affinity.translate(edge, xoff=float(inward[0]) * shift, yoff=float(inward[1]) * shift)
        # Un camí lateral pot deixar-ne la punta a dins: es talla només aquesta punta.
        if cleared.intersects(roads):
            rest = cleared.difference(roads.buffer(ROAD_CLEAR_MARGIN_M))
            pieces = [g for g in getattr(rest, "geoms", [rest]) if isinstance(g, LineString) and g.length > edge.length * 0.7]
            if pieces:
                cleared = max(pieces, key=lambda g: g.length)
        return cleared
    # El mur segueix el camí: no es pot apartar. Es deixa només el tros de fora.
    rest = edge.difference(roads.buffer(ROAD_CLEAR_MARGIN_M))
    pieces = [g for g in getattr(rest, "geoms", [rest]) if isinstance(g, LineString) and g.length > 0.8]
    return max(pieces, key=lambda g: g.length) if pieces else None


def resolve_wall_specs(specs: dict, parcels, roads, ox: float, oy: float) -> list[tuple[LineString, dict]]:
    """Línies locals de cada fitxa, amb la cara de fora sobre la vora cadastral.

    `along: street` agafa les vores de la parcel·la que surten a un carrer. `near` (UTM) en
    tria una, i `length_m` en retalla un tram centrat en el punt. `line` (punts UTM) és un traçat
    propi, sense parcel·la.
    """
    jobs = []
    for key, spec in specs.items():
        chosen: list[LineString] = []
        if spec.get("line"):
            # Traçat propi (UTM), sense parcel·la: una vorada o un ampit d'un espai que no és de
            # ningú (una placeta). La cara de fora és la línia i el gruix va a l'esquerra del sentit.
            pts = [(float(e) - ox, float(n) - oy) for e, n in spec["line"]]
            poly = LineString(pts).buffer(3.0, single_sided=True)
            edges = []
            chosen = [LineString([a, b]) for a, b in zip(pts[:-1], pts[1:])]
        else:
            poly = _parcel_geom(parcels, str(spec.get("parcel", "")))
            if poly is None:
                continue
            edges = _edges(poly)
        if spec.get("line"):
            pass
        elif spec.get("along") == "street":
            for edge in edges:
                a, b = np.array(edge.coords[0]), np.array(edge.coords[-1])
                mid = (a + b) / 2
                n = -_inward(edge, poly)  # cap a fora
                if LineString([mid + n * 0.4, mid + n * 6.0]).intersects(roads):
                    chosen.append(edge)
            if not chosen:
                print(f"Tàpies: {key} no té cap vora de carrer")
        else:
            # `near` és un punt o una llista de punts (una vora per punt, per als murs que en
            # segueixen unes quantes).
            near = spec["near"]
            points = near if isinstance(near[0], (list, tuple)) else [near]
            for e, n in points:
                pt = Point(float(e) - ox, float(n) - oy)
                edge = min(edges, key=lambda ln: ln.distance(pt), default=None)
                if edge is None or edge.distance(pt) > 4.0:
                    print(f"Tàpies: {key} no encaixa amb cap vora (a menys de 4 m de {e}, {n})")
                    continue
                if spec.get("length_m"):
                    half = float(spec["length_m"]) / 2
                    at = edge.project(pt)
                    edge = substring(edge, max(0.0, at - half), min(edge.length, at + half))
                # Dos punts sobre la mateixa vora (p. ex. si el corredor del carrer n'ha escurçat una
                # de curta per sota de 2,5 m) farien el mur dues vegades.
                if any(edge.equals(c) for c in chosen):
                    continue
                chosen.append(edge)
        if spec.get("gates"):
            # Portals: el punt UTM (`near`) passa a local; tapia_meshes el projecta sobre el mur.
            # El postigo (`wicket`) d'una fulla també porta el seu punt.
            def _local_gate(g: dict) -> dict:
                g = {**g, "at": (float(g["near"][0]) - ox, float(g["near"][1]) - oy)}
                if isinstance(g.get("wicket"), dict) and g["wicket"].get("near"):
                    wk = g["wicket"]
                    g["wicket"] = {**wk, "at": (float(wk["near"][0]) - ox, float(wk["near"][1]) - oy)}
                return g
            spec = {**spec, "gates": [_local_gate(g) for g in spec["gates"]]}
        if spec.get("fixtures"):
            # Bústies i caixes penjades a la cara de fora (`near` UTM → local).
            spec = {**spec, "fixtures": [{**f, "at": (float(f["near"][0]) - ox, float(f["near"][1]) - oy)} for f in spec["fixtures"]]}
        pls = spec.get("pillars")
        if pls:
            # Pilars en punts UTM (`near`): passen a locals, com els portals.
            def _local_pillar(pl: dict) -> dict:
                if not pl.get("near"):
                    return pl
                pts = pl["near"] if isinstance(pl["near"][0], (list, tuple)) else [pl["near"]]
                return {**pl, "at": [(float(e) - ox, float(n) - oy) for e, n in pts]}
            spec = {**spec, "pillars": [_local_pillar(p) for p in pls] if isinstance(pls, list) else _local_pillar(pls)}
        half = float(spec.get("thick_m", 0.28)) / 2
        for edge in _merge_straight(chosen):
            if edge.length < 0.8:
                continue
            # La cara exterior queda sobre la línia del Cadastre; el gruix entra a la parcel·la.
            # Si la vora talla la calçada, primer es tira cap a dins de la parcel·la.
            a, b = np.array(edge.coords[0]), np.array(edge.coords[-1])
            n = _inward(LineString([a, b]), poly)
            cleared = _clear_of_road(edge, n, roads)
            if cleared is None:
                print(f"Tàpies: {key} tret de la calçada ({edge.length:.0f} m)")
                continue
            spec_e = spec
            if not cleared.equals(edge):
                shift = edge.distance(cleared.interpolate(0.5, normalized=True))
                print(f"Tàpies: {key} enretirat de la calçada ({shift:.1f} m)")
                if spec.get("gates"):
                    gates = []
                    for g in spec["gates"]:
                        at = Point(g["at"])
                        if edge.distance(at) <= 2.0:
                            q = cleared.interpolate(cleared.project(at))
                            gates.append({**g, "at": (q.x, q.y)})
                        else:
                            gates.append(g)
                    spec_e = {**spec, "gates": gates}
            a, b = np.array(cleared.coords[0]), np.array(cleared.coords[1])
            left = np.array([-(b - a)[1], (b - a)[0]])
            side = 1.0 if float(np.dot(left, n)) > 0 else -1.0
            # Cara de fora (el carrer, fora de la parcel·la) al marc del mur de tapia_meshes: +1 si és
            # a la dreta del sentit de la línia, −1 si és a l'esquerra.
            spec_e = {**spec_e, "_out": side}
            jobs.append((cleared.offset_curve(side * half, join_style="mitre") if len(cleared.coords) > 2
                         else affinity.translate(cleared, xoff=n[0] * half, yoff=n[1] * half), spec_e))
        if chosen:
            print(f"Tàpies: fitxa {key}, {sum(e.length for e in chosen):.0f} m")
    return jobs


# --- Juntes entre murs -----------------------------------------------------------------------
# Cada mur es resol pel seu compte (una fitxa per parcel·la, les tàpies de l'ortofoto per vora),
# i a les juntes no encaixaven: dos murs seguits enretirats de la calçada una distància diferent
# feien un graó, i la tàpia genèrica que arriba a un mur de fitxa s'hi quedava a uns metres.

# Dos murs seguits (cap a cap, girs de menys de JOIN_TURN_DEG): desplaçament de costat màxim que
# s'arregla, i forat (o solapament) que es tanca. Un forat més llarg és una entrada: s'alinea
# però es deixa obert, fins a JOIN_OPEN_M.
JOIN_TURN_DEG = 25.0
JOIN_LAT_M = 1.0
JOIN_GAP_M = 0.6
JOIN_OPEN_M = 3.0
# Cantonada: les dues puntes a menys d'això del punt on es tallen els murs.
JOIN_CORNER_M = 1.0
# Una punta que mira cap al mig d'un altre mur s'hi allarga si en queda a menys d'això.
JOIN_TEE_M = 1.2
# Tros del final del mur que es deforma per moure'n la punta (el mur no gira sencer).
JOIN_TAPER_M = 3.0
# La tàpia genèrica paral·lela a un mur de fitxa es treu fins a aquesta distància (un mur
# enretirat de la calçada, 2–3 m, ha de tapar la de la vora de davant); la que hi arriba de
# través només fins a SPEC_CUT_NEAR_M, i després s'hi allarga.
SPEC_CUT_FAR_M = 3.2
SPEC_CUT_NEAR_M = 0.6
SPEC_CUT_PARALLEL_DEG = 30.0


def _end_dir(coords: np.ndarray, which: int) -> np.ndarray:
    """Direcció cap a fora de la punta `which` (0 = començament, 1 = final), mirada en ~1 m."""
    pts = coords if which == 1 else coords[::-1]
    p = pts[-1]
    acc = 0.0
    q = pts[-2]
    for k in range(len(pts) - 2, -1, -1):
        q = pts[k]
        acc = float(np.hypot(*(p - q)))
        if acc >= 1.0:
            break
    d = p - q
    return d / (np.hypot(*d) + 1e-12)


def _move_end(coords: np.ndarray, which: int, target: np.ndarray) -> np.ndarray:
    """Mou la punta a `target`; els vèrtexs dels últims JOIN_TAPER_M s'hi acosten a poc a poc."""
    src = coords if which == 1 else coords[::-1]
    pts = src.copy()
    delta = target - src[-1]
    pts[-1] = target
    s = 0.0
    for k in range(len(src) - 2, 0, -1):  # el primer vèrtex (l'altra punta) no es mou mai
        s += float(np.hypot(*(src[k + 1] - src[k])))
        if s >= JOIN_TAPER_M:
            break
        pts[k] = src[k] + delta * (1.0 - s / JOIN_TAPER_M)
    return pts if which == 1 else pts[::-1]


def _line_hit(p: np.ndarray, d: np.ndarray, a: np.ndarray, b: np.ndarray) -> tuple[float, float] | None:
    """Raig p + t·d contra el segment a–b: (t, u) amb u ∈ [0, 1] al segment, o None si és paral·lel."""
    e = b - a
    den = d[0] * e[1] - d[1] * e[0]
    if abs(den) < 1e-9:
        return None
    w = a - p
    t = (w[0] * e[1] - w[1] * e[0]) / den
    u = (w[0] * d[1] - w[1] * d[0]) / den
    return t, u


def join_wall_ends(lines: list[LineString]) -> list[LineString]:
    """Fa encaixar les puntes dels murs de tot el mapa. Torna les línies en el mateix ordre.

    - Cap a cap (seguits): si el forat o el solapament és curt, les dues puntes van al punt del
      mig; si és una entrada més llarga, només s'alineen de costat.
    - Cantonada: les dues puntes van al punt on es tallen els murs.
    - Una punta que queda just davant del mig d'un altre mur s'hi allarga (en T).
    Les puntes que ja coincideixen (les vores de parcel·la seguides) no es toquen.
    """
    from scipy.spatial import cKDTree

    coords = [np.array(ln.coords, dtype=float) for ln in lines]
    ends = [(i, w) for i, c in enumerate(coords) if len(c) >= 2 for w in (0, 1)]
    if len(ends) < 2:
        return list(lines)
    pos = np.array([coords[i][-1 if w else 0] for i, w in ends])
    dirs = np.array([_end_dir(coords[i], w) for i, w in ends])
    # Puntes que ja toquen una altra punta: ja estan unides.
    tree = cKDTree(pos)
    joined = np.zeros(len(ends), bool)
    for a, b in tree.query_pairs(0.02):
        if ends[a][0] != ends[b][0]:
            joined[a] = joined[b] = True

    cos_turn = np.cos(np.radians(JOIN_TURN_DEG))
    cands = []
    for a, b in tree.query_pairs(JOIN_LAT_M + JOIN_OPEN_M):
        (ia, _), (ib, _) = ends[a], ends[b]
        if ia == ib or joined[a] or joined[b]:
            continue
        pa, pb, da, db = pos[a], pos[b], dirs[a], dirs[b]
        g = pb - pa
        dist = float(np.hypot(*g))
        if float(da @ db) < -cos_turn:
            # Cap a cap: `lon` és el forat (negatiu, solapament) i `lat`, el graó.
            u = (da - db) / (np.hypot(*(da - db)) + 1e-12)
            n = np.array([-u[1], u[0]])
            lon, lat = float(g @ u), float(g @ n)
            if abs(lat) > JOIN_LAT_M or not (-JOIN_GAP_M <= lon <= JOIN_OPEN_M):
                continue
            if lon <= JOIN_GAP_M:
                m = (pa + pb) / 2
                cands.append((0, dist, a, b, m, m))
            elif abs(lat) > 0.02:
                cands.append((0, dist, a, b, pa + n * lat / 2, pb - n * lat / 2))
        elif abs(float(da @ db)) < cos_turn and dist <= 2 * JOIN_CORNER_M:
            hit = _line_hit(pa, da, pb, pb + db)
            if hit is None:
                continue
            x = pa + da * hit[0]
            # Les dues puntes miren cap a la cantonada (o la passen de poc) i en són a prop.
            ok = all(float(np.hypot(*(x - p))) <= JOIN_CORNER_M and float((x - p) @ d) >= -JOIN_CORNER_M
                     for p, d in ((pa, da), (pb, db)))
            if ok:
                cands.append((1, dist, a, b, x, x))
    # Primer els murs seguits (el graó es veu més), després les cantonades; les més properes abans.
    moved = np.zeros(len(ends), bool)
    for _, _, a, b, ta, tb in sorted(cands, key=lambda c: c[:2]):
        if moved[a] or moved[b]:
            continue
        for e, t in ((a, ta), (b, tb)):
            i, w = ends[e]
            coords[i] = _move_end(coords[i], w, t)
            pos[e] = t
            moved[e] = True

    # En T: la punta lliure s'allarga fins a l'eix del mur que té al davant.
    segs = [(i, c[k], c[k + 1]) for i, c in enumerate(coords) for k in range(len(c) - 1)]
    seg_tree = shapely.STRtree([LineString([a, b]) for _, a, b in segs])
    tees = 0
    for e, (i, w) in enumerate(ends):
        if joined[e] or moved[e]:
            continue
        p, d = coords[i][-1 if w else 0], dirs[e]
        reach = LineString([p, p + d * JOIN_TEE_M])
        best = None
        for s in seg_tree.query(reach, predicate="intersects"):
            j, a, b = segs[s]
            if j == i:
                continue
            e_dir = (b - a) / (np.hypot(*(b - a)) + 1e-12)
            if abs(float(e_dir @ d)) > cos_turn:  # paral·lel: és una entrada, no una T
                continue
            hit = _line_hit(p, d, a, b)
            if hit and 0.02 < hit[0] <= JOIN_TEE_M and -1e-6 <= hit[1] <= 1 + 1e-6 and (best is None or hit[0] < best):
                best = hit[0]
        if best is not None:
            coords[i] = _move_end(coords[i], w, p + d * best)
            tees += 1
    n_moved = int(moved.sum()) // 2
    if n_moved or tees:
        print(f"Tàpies: {n_moved} juntes encaixades i {tees} puntes allargades fins a un altre mur")
    return [LineString(c) if len(c) >= 2 else ln for c, ln in zip(coords, lines)]


def cut_generic_near_specs(generic: list[LineString], spec_lines: list[LineString]) -> list[LineString]:
    """Treu la tàpia genèrica que trepitja un mur de fitxa.

    La paral·lela es treu fins a SPEC_CUT_FAR_M (és la mateixa vora, i la fitxa pot anar
    enretirada de la calçada). La que hi arriba de través es talla a SPEC_CUT_NEAR_M, perquè
    `join_wall_ends` l'hi allargui; el tros que queda entre el mur de fitxa i la calçada es treu.
    """
    if not spec_lines:
        return generic
    far = unary_union([ln.buffer(SPEC_CUT_FAR_M) for ln in spec_lines])
    near = unary_union([ln.buffer(SPEC_CUT_NEAR_M) for ln in spec_lines])
    spec_tree = shapely.STRtree(spec_lines)
    cos_par = np.cos(np.radians(SPEC_CUT_PARALLEL_DEG))

    def parallel(piece: LineString) -> bool:
        """El tros va al llarg del mur de fitxa més proper."""
        mid = piece.interpolate(0.5, normalized=True)
        spec = spec_lines[int(spec_tree.nearest(mid))]
        at = spec.project(mid)
        q0, q1 = spec.interpolate(max(0.0, at - 0.5)), spec.interpolate(min(spec.length, at + 0.5))
        sd = np.array(q1.coords[0]) - np.array(q0.coords[0])
        c = np.array(piece.coords)
        pd = c[-1] - c[0]
        return abs(float(sd @ pd)) / (np.hypot(*sd) * np.hypot(*pd) + 1e-12) > cos_par

    out = []
    for ln in generic:
        if not ln.intersects(far):
            out.append(ln)
            continue
        rest = ln.difference(near)
        for g in getattr(rest, "geoms", [rest]):
            if not isinstance(g, LineString) or g.length <= 1.0:
                continue
            outside = g.difference(far)
            if outside.length < 0.5:
                continue  # tot dins la franja del mur de fitxa: la vora de davant o un tros solt
            if parallel(g):
                pieces = [h for h in getattr(outside, "geoms", [outside]) if isinstance(h, LineString)]
            else:
                pieces = [g]
            out += [h for h in pieces if h.length > 1.0]
    return out
