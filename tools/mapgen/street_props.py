"""Peces de carrer de `street_props.yaml`: barreres, rètols, passos de vianants, marquesines,
taules de pícnic, bancs i la roda de carro del pati.

Coordenades UTM (EPSG:25830). El nom de la malla decideix la col·lisió: `building_*` (el cotxe
hi topa) o `prop_*` (s'hi passa per sobre). Els colors són de vèrtex, en sRGB de la fitxa.
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import trimesh
import yaml

from village import _srgb_to_linear, _w

COMPASS = {"N": 0.0, "NE": 45.0, "E": 90.0, "SE": 135.0, "S": 180.0, "SO": 225.0, "O": 270.0, "NO": 315.0}

STEEL = (186, 190, 194)
SIGN_BOARD = (244, 244, 240)
SIGN_BAND = (186, 36, 32)
SIGN_POST = (150, 150, 146)
ZEBRA = (236, 236, 232)
# Atribut de vèrtex dels passos de vianants (glTF `_STREET`, al joc `_street`): posició dins el pas
# (m a través del carrer i al llarg, des del centre) i la meitat de l'amplada. Amb això, el joc gasta
# la pintura on trepitgen les rodes de cada carril (vegeu `crosswalkMaterial` a main.ts).
STREET_ATTR = "_STREET"
SHELTER_ROOF = (176, 180, 176)
SHELTER_POST = (150, 148, 142)
SHELTER_BACK = (214, 210, 200)
PICNIC_WOOD = (118, 92, 66)
BENCH_WOOD = (126, 94, 64)
BENCH_IRON = (56, 56, 54)
IBC_TANK = (226, 228, 222)
IBC_CAGE = (150, 154, 156)
IBC_PALLET = (60, 62, 64)
BIN_BODY = (58, 104, 64)
BIN_WHEEL = (34, 34, 34)
MIRROR_POLE = (226, 224, 218)
MIRROR_FRAME = (204, 200, 192)
MIRROR_FACE = (176, 170, 150)


def _lin(c) -> tuple[int, int, int]:
    r, g, b, _ = _srgb_to_linear(c)
    return r, g, b


def _paint(mesh: trimesh.Trimesh, color) -> trimesh.Trimesh:
    mesh.visual.vertex_colors = np.tile([*_lin(color), 255], (len(mesh.vertices), 1)).astype(np.uint8)
    return mesh


def _z(ground, east: float, north: float, ox: float, oy: float, raised: bool = True) -> float:
    h = ground.height(np.array([east - ox]), np.array([north - oy]), raised=raised)
    return float(np.asarray(h).reshape(-1)[0])


def _box(east: float, north: float, yaw: float, length: float, thick: float, height: float,
         z0: float, color, ox: float, oy: float) -> trimesh.Trimesh:
    """Caixa amb l'eix llarg a `yaw` (radians, 0 = est, sentit antihorari cap al nord)."""
    mesh = trimesh.creation.box(extents=[length, thick, height])
    mesh.apply_translation([0.0, 0.0, height / 2])
    mesh.apply_transform(trimesh.transformations.rotation_matrix(yaw, [0, 0, 1]))
    mesh.apply_translation([east - ox, north - oy, 0.0])
    v = mesh.vertices
    mesh.vertices = np.column_stack([v[:, 0], v[:, 2] + z0, -v[:, 1]])
    return _paint(mesh, color)


def _heading(deg: float) -> np.ndarray:
    az = np.radians(deg)
    return np.array([np.sin(az), np.cos(az)])


def _yaw_of(direction: np.ndarray) -> float:
    return float(np.arctan2(direction[1], direction[0]))


def _offset_line(points: list, offset: float) -> list[np.ndarray]:
    """Desplaça la polilínia cap a l'esquerra del sentit de marxa (`offset` en metres)."""
    pts = [np.array(p, dtype=float) for p in points]
    out = []
    for i, p in enumerate(pts):
        if i == 0:
            d = pts[1] - p
        elif i == len(pts) - 1:
            d = p - pts[i - 1]
        else:
            d = pts[i + 1] - pts[i - 1]
        u = d / max(float(np.linalg.norm(d)), 1e-6)
        left = np.array([-u[1], u[0]])
        out.append(p + left * offset)
    return out


def _guardrail(spec: dict, ground, ox: float, oy: float) -> list[trimesh.Trimesh]:
    line = _offset_line(spec["along"], float(spec.get("offset_m", 0.0)))
    meshes = []
    post_every = float(spec.get("post_m", 2.0))
    for a, b in zip(line, line[1:]):
        d = b - a
        length = float(np.linalg.norm(d))
        if length < 0.4:
            continue
        u = d / length
        yaw = _yaw_of(u)
        n = max(1, int(round(length / post_every)))
        for k in range(n + 1):
            p = a + u * (length * k / n)
            z0 = _z(ground, p[0], p[1], ox, oy)
            meshes.append(_box(p[0], p[1], yaw, 0.1, 0.1, 0.78, z0, STEEL, ox, oy))
        mid = (a + b) / 2
        z0 = _z(ground, mid[0], mid[1], ox, oy)
        meshes.append(_box(mid[0], mid[1], yaw, length, 0.08, 0.28, z0 + 0.42, STEEL, ox, oy))
    return meshes


def _sign(spec: dict, ground, ox: float, oy: float) -> list[trimesh.Trimesh]:
    e, n = float(spec["at"][0]), float(spec["at"][1])
    z0 = _z(ground, e, n, ox, oy)
    facing = COMPASS[str(spec.get("facing", "E")).upper()]
    # La normal del tauler (eix curt) mira cap a `facing`: yaw = −azimut.
    yaw = -np.radians(facing)
    return [
        _box(e, n, yaw, 0.1, 0.1, 2.45, z0, SIGN_POST, ox, oy),
        _box(e, n, yaw, 1.35, 0.06, 0.58, z0 + 1.85, SIGN_BOARD, ox, oy),
        _box(e, n, yaw, 1.22, 0.07, 0.12, z0 + 1.95, SIGN_BAND, ox, oy),
    ]


def _crosswalk(spec: dict, ground, ox: float, oy: float) -> list[trimesh.Trimesh]:
    e, n = float(spec["at"][0]), float(spec["at"][1])
    along = _heading(float(spec.get("heading", 0)))
    across = np.array([along[1], -along[0]])
    span = float(spec.get("span_m", 6.0))
    depth = float(spec.get("depth_m", 3.2))
    # Les franges van en el sentit del carrer (paral·leles a les voreres), de `depth_m` de llarg, i es
    # repeteixen a través de la calçada al llarg de `span_m`.
    bar_w, gap = 0.5, 0.5
    step = bar_w + gap
    count = max(1, int(span / step))
    origin = -((count - 1) * step) / 2
    meshes = []
    for k in range(count):
        c = np.array([e, n]) + across * (origin + k * step)
        # La calçada és el terreny sense l'elevació de fora de camí, més 3 cm. Les franges van a sobre.
        z0 = _z(ground, c[0], c[1], ox, oy, raised=False)
        bar = _box(c[0], c[1], _yaw_of(along), depth, bar_w, 0.03, z0 + 0.06, ZEBRA, ox, oy)
        rel = np.column_stack([bar.vertices[:, 0] + ox - e, -bar.vertices[:, 2] + oy - n])
        bar.vertex_attributes[STREET_ATTR] = np.column_stack(
            [rel @ across, rel @ along, np.full(len(rel), span / 2)]
        ).astype(np.float32)
        meshes.append(bar)
    return meshes


def _shelter(spec: dict, ground, ox: float, oy: float) -> list[trimesh.Trimesh]:
    e, n = float(spec["at"][0]), float(spec["at"][1])
    facing = _heading(COMPASS[str(spec.get("facing", "E")).upper()])
    side = np.array([facing[1], -facing[0]])
    length = float(spec.get("length_m", 4.2))
    depth = float(spec.get("depth_m", 1.6))
    height = float(spec.get("height_m", 2.35))
    z0 = _z(ground, e, n, ox, oy)
    yaw_side = _yaw_of(side)
    yaw_face = _yaw_of(facing)
    back = np.array([e, n]) - facing * (depth / 2)
    meshes = [
        _box(back[0], back[1], yaw_side, length, 0.08, height - 0.08, z0, SHELTER_BACK, ox, oy),
        _box(e, n, yaw_side, length + 0.3, depth + 0.15, 0.08, z0 + height - 0.08, SHELTER_ROOF, ox, oy),
    ]
    for s in (-1.0, 1.0):
        wall = np.array([e, n]) + side * (s * length / 2) - facing * (depth / 4)
        meshes.append(_box(wall[0], wall[1], yaw_face, depth / 2, 0.08, height - 0.08, z0, SHELTER_BACK, ox, oy))
        post = np.array([e, n]) + side * (s * (length / 2 - 0.08)) + facing * (depth / 2 - 0.06)
        meshes.append(_box(post[0], post[1], yaw_face, 0.1, 0.1, height, z0, SHELTER_POST, ox, oy))
    return meshes


def _picnic(spec: dict, ground, ox: float, oy: float) -> list[trimesh.Trimesh]:
    """Taula de pícnic de fusta: tauler, dos bancs al llarg i dues potes en A a cada punta."""
    e, n = float(spec["at"][0]), float(spec["at"][1])
    along = _heading(float(spec.get("heading", 0)))
    across = np.array([along[1], -along[0]])
    length = float(spec.get("length_m", 2.0))
    color = spec.get("color", PICNIC_WOOD)
    z0 = _z(ground, e, n, ox, oy)
    yaw = _yaw_of(along)
    c = np.array([e, n])
    meshes = [_box(e, n, yaw, length, 0.8, 0.05, z0 + 0.72, color, ox, oy)]
    for s_ in (-1.0, 1.0):
        bench = c + across * (s_ * 0.68)
        meshes.append(_box(bench[0], bench[1], yaw, length, 0.28, 0.045, z0 + 0.42, color, ox, oy))
    for t in (-1.0, 1.0):
        leg = c + along * (t * (length / 2 - 0.25))
        # Travesser que aguanta els bancs i el tauler (de punta a punta de la pota en A).
        meshes.append(_box(leg[0], leg[1], _yaw_of(across), 1.6, 0.07, 0.08, z0 + 0.34, color, ox, oy))
        meshes.append(_box(leg[0], leg[1], _yaw_of(across), 0.9, 0.07, 0.72, z0, color, ox, oy))
    return meshes


def _bench(spec: dict, ground, ox: float, oy: float) -> list[trimesh.Trimesh]:
    """Banc de llistons de fusta amb respatller i dues potes de ferro; qui s'hi asseu mira a `facing`."""
    e, n = float(spec["at"][0]), float(spec["at"][1])
    face = _heading(float(spec.get("facing", 0)))
    side = np.array([face[1], -face[0]])
    length = float(spec.get("length_m", 1.8))
    color = spec.get("color", BENCH_WOOD)
    iron = spec.get("iron", BENCH_IRON)
    z0 = _z(ground, e, n, ox, oy)
    yaw = _yaw_of(side)
    yaw_face = _yaw_of(face)
    c = np.array([e, n])
    meshes = []
    # Seient de tres llistons i respatller de dos, una mica enrere.
    for off in (0.16, 0.0, -0.16):
        p = c + face * off
        meshes.append(_box(p[0], p[1], yaw, length, 0.12, 0.04, z0 + 0.42, color, ox, oy))
    for off, z in ((-0.24, 0.56), (-0.28, 0.72)):
        p = c + face * off
        meshes.append(_box(p[0], p[1], yaw, length, 0.04, 0.11, z0 + z, color, ox, oy))
    for t in (-1.0, 1.0):
        leg = c + side * (t * (length / 2 - 0.18))
        meshes.append(_box(leg[0], leg[1], yaw_face, 0.46, 0.06, 0.42, z0, iron, ox, oy))
        back = leg - face * 0.27
        meshes.append(_box(back[0], back[1], yaw_face, 0.05, 0.06, 0.86, z0, iron, ox, oy))
    return meshes


def _ibc(spec: dict, ground, ox: float, oy: float) -> list[trimesh.Trimesh]:
    """Dipòsit de 1000 l d'hort: bidó de plàstic blanc dins una gàbia de reixa galvanitzada, damunt
    d'un palet. `heading` és el rumb del costat llarg (1,2 m)."""
    e, n = float(spec["at"][0]), float(spec["at"][1])
    along = _heading(float(spec.get("heading", 0)))
    across = np.array([along[1], -along[0]])
    tank = spec.get("color", IBC_TANK)
    cage = spec.get("cage", IBC_CAGE)
    z0 = _z(ground, e, n, ox, oy)
    yaw, yaw_x = _yaw_of(along), _yaw_of(across)
    c = np.array([e, n])
    length, width, height, base = 1.2, 1.0, 1.0, 0.15
    meshes = [
        _box(e, n, yaw, length, width, base, z0, spec.get("pallet", IBC_PALLET), ox, oy),
        _box(e, n, yaw, length - 0.08, width - 0.08, height - 0.04, z0 + base, tank, ox, oy),
        # Tap de dalt i aixeta de baix.
        _box(e, n, yaw, 0.2, 0.2, 0.06, z0 + base + height - 0.04, cage, ox, oy),
    ]
    tap = c + along * (length / 2)
    meshes.append(_box(tap[0], tap[1], yaw, 0.12, 0.1, 0.1, z0 + base + 0.05, IBC_PALLET, ox, oy))
    # Gàbia: barrots verticals cada ~0,3 m a les quatre cares i tres cèrcols.
    bar = 0.025
    for side, (axis, half, other_yaw, span) in enumerate(((along, width / 2, yaw, length), (across, length / 2, yaw_x, width))):
        normal = across if side == 0 else along
        for s_ in (-1.0, 1.0):
            face = c + normal * (s_ * half)
            for t in np.linspace(-span / 2, span / 2, int(round(span / 0.3)) + 1):
                p = face + axis * t
                meshes.append(_box(p[0], p[1], other_yaw, bar, bar, height, z0 + base, cage, ox, oy))
            for z in (0.02, height / 2, height - bar):
                meshes.append(_box(face[0], face[1], other_yaw, span, bar, bar, z0 + base + z, cage, ox, oy))
    return meshes


def _bin(spec: dict, ground, ox: float, oy: float) -> list[trimesh.Trimesh]:
    """Contenidor d'escombraries de rodes: cos de plàstic verd que s'eixampla cap amunt, tapa una
    mica més ampla, agafadors a les puntes i quatre rodes. `heading` és el rumb del costat llarg.
    Per defecte, un de ~800 l (1,24 × 0,76 m i 1,25 m d'alt); `length_m`, `width_m`, `height_m`."""
    e, n = float(spec["at"][0]), float(spec["at"][1])
    along = _heading(float(spec.get("heading", 90)))
    across = np.array([along[1], -along[0]])
    body = spec.get("color", BIN_BODY)
    lid = spec.get("lid", body)
    z0 = _z(ground, e, n, ox, oy)
    yaw = _yaw_of(along)
    c = np.array([e, n])
    length = float(spec.get("length_m", 1.24))
    width = float(spec.get("width_m", 0.76))
    height = float(spec.get("height_m", 1.25))
    wheel = 0.18
    tub = height - wheel - 0.07   # cos, entre les rodes i la tapa
    meshes = []
    for s_ in (-1.0, 1.0):
        for t in (-1.0, 1.0):
            p = c + along * (t * (length / 2 - 0.14)) + across * (s_ * (width / 2 - 0.12))
            meshes.append(_box(p[0], p[1], yaw, 0.07, wheel, wheel, z0, BIN_WHEEL, ox, oy))
    # Cos en dues capes (més estret a baix) i tapa que sobresurt.
    meshes.append(_box(e, n, yaw, length - 0.12, width - 0.12, tub * 0.52, z0 + wheel, body, ox, oy))
    meshes.append(_box(e, n, yaw, length - 0.02, width - 0.03, tub * 0.48, z0 + wheel + tub * 0.52, body, ox, oy))
    meshes.append(_box(e, n, yaw, length + 0.05, width + 0.03, 0.07, z0 + wheel + tub, lid, ox, oy))
    for t in (-1.0, 1.0):
        h_ = c + along * (t * (length / 2 + 0.03))
        meshes.append(_box(h_[0], h_[1], yaw, 0.06, width * 0.6, 0.05, z0 + wheel + tub * 0.8, body, ox, oy))
    return meshes


def _disc(e: float, n: float, z: float, azimuth: float, tilt: float, radius: float, thick: float,
          color, ox: float, oy: float) -> trimesh.Trimesh:
    """Disc (cilindre pla) amb la cara mirant al rumb `azimuth` (graus) i inclinat `tilt` graus cap
    avall, centrat a (e, n, z)."""
    m = trimesh.creation.cylinder(radius=radius, height=thick, sections=24)
    # L'eix del cilindre (z) passa a horitzontal, cap al nord (y), i després gira cap al rumb.
    m.apply_transform(trimesh.transformations.rotation_matrix(np.radians(-90 - tilt), [1, 0, 0]))
    m.apply_transform(trimesh.transformations.rotation_matrix(-np.radians(azimuth), [0, 0, 1]))
    m.apply_translation([e - ox, n - oy, 0.0])
    v = m.vertices
    m.vertices = np.column_stack([v[:, 0], v[:, 2] + z, -v[:, 1]])
    return _paint(m, color)


def _rod(p0, p1, radius: float, color, ox: float, oy: float) -> trimesh.Trimesh:
    """Tub de `p0` a `p1`, punts (est, nord, z) en UTM i alçada del món."""
    a = np.array([p0[0] - ox, p0[1] - oy, p0[2]])
    b = np.array([p1[0] - ox, p1[1] - oy, p1[2]])
    m = trimesh.creation.cylinder(radius=radius, segment=[a, b], sections=10)
    v = m.vertices
    m.vertices = np.column_stack([v[:, 0], v[:, 2], -v[:, 1]])
    return _paint(m, color)


def _mirror(spec: dict, ground, ox: float, oy: float) -> list[trimesh.Trimesh]:
    """Mirall convex de cruïlla: pal blanc i un mirall rodó per a cada rumb de `facing` (llista),
    amb el marc d'un color i la cara clara. `height_m` és l'alçada del centre dels miralls.

    Amb més d'un mirall, el pal es bifurca en Y: un braç inclinat cap a cada costat (de través del
    rumb mitjà) i un mirall a la punta de cada braç, separats `gap_m` perquè no es toquin."""
    e, n = float(spec["at"][0]), float(spec["at"][1])
    z0 = _z(ground, e, n, ox, oy)
    zc = z0 + float(spec.get("height_m", 2.45))
    r = float(spec.get("diameter_m", 0.6)) / 2
    tilt = float(spec.get("tilt_deg", 8))
    pole = spec.get("pole", MIRROR_POLE)
    frame = spec.get("frame", MIRROR_FRAME)
    face = spec.get("color", MIRROR_FACE)
    facings = spec.get("facing", [0])
    facings = [float(a) for a in (facings if isinstance(facings, list) else [facings])]
    base = np.array([e, n])
    # Rumb mitjà (vectorial) i costat dret d'aquest rumb: cap on van els braços.
    mean = sum(_heading(a) for a in facings)
    mean_az = float(np.degrees(np.arctan2(mean[0], mean[1]))) if np.linalg.norm(mean) > 1e-6 else facings[0]
    right = _heading(mean_az + 90.0)
    rod = 0.035
    if len(facings) == 1:
        meshes = [_rod((e, n, z0), (e, n, zc + 0.1), rod, pole, ox, oy)]
        spots = [(facings[0], base, zc)]
    else:
        fork = zc - r - 0.15          # on es parteix el pal
        reach = r + float(spec.get("gap_m", 0.12)) / 2   # centre de cada mirall respecte del pal
        meshes = [_rod((e, n, z0), (e, n, fork), rod, pole, ox, oy)]
        spots = []
        for az in facings:
            diff = (az - mean_az + 180.0) % 360.0 - 180.0
            side = 1.0 if diff >= 0 else -1.0
            tip = base + right * (side * reach)
            # Braç inclinat de la forquilla fins al darrere del mirall, i un tros vertical de suport.
            meshes.append(_rod((e, n, fork), (tip[0], tip[1], zc - r * 0.6), rod * 0.85, pole, ox, oy))
            meshes.append(_rod((tip[0], tip[1], zc - r * 0.6), (tip[0], tip[1], zc), rod * 0.85, pole, ox, oy))
            spots.append((az, tip, zc))
    for az, c, z in spots:
        d = _heading(az)
        c = c + d * 0.06   # el mirall queda davant del suport
        meshes.append(_disc(c[0], c[1], z, az, tilt, r, 0.08, frame, ox, oy))
        f = c + d * 0.045
        glass = _disc(f[0], f[1], z, az, tilt, r * 0.9, 0.02, face, ox, oy)
        # La cara va a una malla pròpia: al joc porta un material de mirall que reflecteix l'entorn.
        glass.metadata["mesh_name"] = "prop_mirror_glass"
        meshes.append(glass)
    return meshes


def _hash01(*xs: float) -> float:
    x = 0.0
    for i, v in enumerate(xs):
        x += math.sin(v * (12.9898 + i * 4.13) + i * 1.7) * 43758.5453
    return x - math.floor(x)


def _wood_color(u: float, v: float) -> tuple[int, int, int]:
    """Rosa despintat: on la pintura ha caigut es veu la fusta."""
    if _hash01(u, v) > 0.46:
        return (176, 52, 90) if _hash01(u + 2.0, v) > 0.55 else (198, 116, 126)
    return (98, 64, 40) if _hash01(v, u * 0.4) > 0.4 else (130, 98, 72)


def _iron_color(u: float) -> tuple[int, int, int]:
    return (122, 64, 36) if _hash01(u, 4.2) > 0.62 else (52, 40, 34)


class _Quads:
    """Cares amb color de vèrtex. `out` és un sentit cap a fora: si la normal hi va en contra, es gira."""

    def __init__(self) -> None:
        self.v: list[tuple[float, float, float]] = []
        self.f: list[list[int]] = []
        self.c: list[list[int]] = []

    def quad(self, a, b, c, d, color, out) -> None:
        n = np.cross(np.subtract(b, a), np.subtract(c, a))
        if float(np.dot(n, out)) < 0:
            b, d = d, b
        i = len(self.v)
        self.v.extend((tuple(a), tuple(b), tuple(c), tuple(d)))
        self.f.append([i, i + 1, i + 2])
        self.f.append([i, i + 2, i + 3])
        lin = _lin(color)
        self.c.extend((lin, lin, lin, lin))

    def mesh(self) -> trimesh.Trimesh:
        m = trimesh.Trimesh(vertices=np.array(self.v, float), faces=np.array(self.f), process=False)
        m.visual.vertex_colors = np.array(self.c, dtype=np.uint8)
        return m


def _cart_wheel(spec: dict, ground, ox: float, oy: float) -> list[trimesh.Trimesh]:
    """Roda de carro gran, rosa i despintada, recolzada a una paret.

    `along` és la cara de fora de la paret (vora cadastral), dos punts UTM. `at` és on es
    recolza. El gruix (`thick_m`) entra a la parcel·la, i la roda toca la cara de dins.
    Sense eix: el forat del cub és buit. `lean_deg` és la inclinació respecte de la vertical.
    """
    a = np.array(spec["along"][0], float)
    b = np.array(spec["along"][1], float)
    tangent = b - a
    tangent = tangent / max(float(np.linalg.norm(tangent)), 1e-6)
    # La parcel·la (el pati) queda a la dreta o a l'esquerra: `inward` ho diu, si no, cap a l'est.
    inward = np.array(spec.get("inward", [-tangent[1], tangent[0]]), float)
    inward = inward / max(float(np.linalg.norm(inward)), 1e-6)
    at = np.array(spec["at"], float)
    # Projecció sobre la cara de fora, i la cara de dins (on es recolza la roda).
    t = float(np.dot(at - a, tangent))
    outer = a + tangent * t
    inner = outer + inward * float(spec.get("thick_m", 0.25))

    r_tire, r_out, r_in = 0.85, 0.822, 0.728
    dish_m = 0.10

    def dish(r: float) -> float:
        u = min(1.0, max(0.0, (r - 0.12) / (r_out - 0.12)))
        return dish_m * u * u * (3 - 2 * u)

    quads = _Quads()
    # Ràdios, encastats al cub i a la pina.
    for i in range(12):
        ang = (i / 12) * math.tau + ( _hash01(i, 1.0) - 0.5) * 0.03
        c, s = math.cos(ang), math.sin(ang)
        tx, ty = -s, c
        r0, r1 = 0.12, r_in + 0.03
        w0, w1, h0, h1 = 0.072, 0.040, 0.050, 0.032

        def corner(r, w, h, hw, zw, c=c, s=s, tx=tx, ty=ty):
            z = dish(r) + zw * h / 2
            return (c * r + tx * hw * w / 2, s * r + ty * hw * w / 2, z)

        signs = ((-1, -1), (1, -1), (1, 1), (-1, 1))
        # Tres trams, perquè la pintura caiguda no pinti el radi sencer d'un sol color.
        rings = []
        for step, (r, w, h) in enumerate(((r0, w0, h0), ((r0 + r1) / 2, (w0 + w1) / 2, (h0 + h1) / 2), (r1, w1, h1))):
            rings.append([corner(r, w, h, hw, zw) for hw, zw in signs])
        for step in range(2):
            col = _wood_color(i * 0.7, step + 0.3)
            for k in range(4):
                k2 = (k + 1) % 4
                hw = (signs[k][0] + signs[k2][0]) / 2
                zw = (signs[k][1] + signs[k2][1]) / 2
                out = (tx * hw, ty * hw, zw)
                a0, a1 = rings[step], rings[step + 1]
                quads.quad(a0[k], a1[k], a1[k2], a0[k2], col if k % 2 == 0 else _wood_color(i * 0.7, step + k), out)
        root, tip = rings[0], rings[-1]
        quads.quad(root[0], root[3], root[2], root[1], _wood_color(i, 3), (-c, -s, 0))
        quads.quad(tip[0], tip[1], tip[2], tip[3], _wood_color(i, 4), (c, s, 0))

    # Pinas, amb un dit de junta.
    span = math.tau / 6
    gap = 0.018
    half_w = 0.041
    for i in range(6):
        a0, a1 = i * span + gap / 2, (i + 1) * span - gap / 2
        _arc(quads, r_in, r_out, a0, a1, 8, half_w, dish, _wood_color, i, iron=False)
    # Cèrcol de ferro, una mica més ample que la fusta.
    _arc(quads, r_out, r_tire, 0.0, math.tau, 64, 0.050, dish, lambda u, v: _iron_color(u), 0, iron=True, z_scale=0.92)

    parts = [quads.mesh()]
    # Cub tornejat amb el forat de l'eix obert de banda a banda.
    # Forat ample i cub curt: des del pati es veu a través, no un tap.
    bore, z_back, z_front = 0.09, 0.01, 0.16

    def barrel(t: float) -> float:
        return 0.098 + math.sin(t * math.pi) * 0.05

    profile = [(bore, z_back), (bore, z_front), (barrel(1), z_front)]
    for i in range(14, 0, -1):
        t = i / 14
        profile.append((barrel(t), z_back + (z_front - z_back) * t))
    profile.append((barrel(0), z_back))
    profile.append((bore, z_back))
    hub = trimesh.creation.revolve(np.array(profile), sections=28)
    ang = np.arctan2(hub.vertices[:, 1], hub.vertices[:, 0])
    hub.visual.vertex_colors = np.array([_lin(_wood_color(a, z * 5)) for a, z in zip(ang, hub.vertices[:, 2])], dtype=np.uint8)
    parts.append(hub)
    for t in (0.16, 0.50, 0.84):
        z = z_back + (z_front - z_back) * t
        # Tub, sense tapes: si no, el tap del cilindre omple el forat del cub.
        r = barrel(t) + 0.011
        band = trimesh.creation.revolve([[r, -0.015], [r, 0.015]], sections=28)
        band.apply_translation([0.0, 0.0, z])
        _paint(band, _iron_color(t * 9))
        parts.append(band)
    # Claus del cèrcol.
    for i in range(36):
        ang = (i / 36) * math.tau
        c, s = math.cos(ang), math.sin(ang)
        nail = trimesh.creation.cylinder(radius=0.015, height=0.014, sections=7)
        nail.apply_transform(trimesh.geometry.align_vectors([0.0, 0.0, 1.0], [c, s, 0.0]))
        nail.apply_translation([c * (r_tire + 0.004), s * (r_tire + 0.004), dish(r_tire)])
        _paint(nail, _iron_color(i * 0.4))
        parts.append(nail)

    wheel = trimesh.util.concatenate(parts)
    v = wheel.vertices
    # Una mica girada, i inclinada cap a la paret (el capdamunt se'n va cap a −Z).
    roll = math.radians(14)
    cr, sr = math.cos(roll), math.sin(roll)
    x, y = v[:, 0].copy(), v[:, 1].copy()
    v[:, 0] = cr * x - sr * y
    v[:, 1] = sr * x + cr * y
    lean = math.radians(float(spec.get("lean_deg", 17)))
    ct, st = math.cos(lean), math.sin(lean)
    y, z = v[:, 1].copy(), v[:, 2].copy()
    v[:, 1] = ct * y + st * z
    v[:, 2] = -st * y + ct * z
    v[:, 1] -= v[:, 1].min()
    v[:, 2] -= v[:, 2].min()
    v[:, 2] += 0.012
    wheel.vertices = v

    # El terra del pati: el punt de contacte i uns quants metres pati endins (la llosa va al més alt).
    samples = [inner + inward * d for d in (0.15, 1.0, 2.5, 4.5, 7.0)]
    zs = [_z(ground, p[0], p[1], ox, oy) for p in samples]
    z0 = max(zs) + float(spec.get("lift_m", 0.03))
    east = inner[0] + tangent[0] * v[:, 0] + inward[0] * v[:, 2]
    north = inner[1] + tangent[1] * v[:, 0] + inward[1] * v[:, 2]
    wheel.vertices = np.column_stack([east - ox, z0 + v[:, 1], -(north - oy)])
    return [wheel]


def _arc(quads: _Quads, r0: float, r1: float, a0: float, a1: float, seg: int, half: float,
         dish, color_fn, seed: float, iron: bool = False, z_scale: float = 1.0) -> None:
    """Tram de corona (pina o cèrcol). L'eix de la roda és Z i el pla és XY."""
    def edge(r, z, a):
        return (r * math.cos(a), r * math.sin(a), z)

    rings = []
    for i in range(seg + 1):
        a = a0 + (a1 - a0) * i / seg
        zin, zout = dish(r0), dish(r1)
        rings.append([
            edge(r0, zin - half * z_scale, a), edge(r0, zin + half, a),
            edge(r1, zout + half, a), edge(r1, zout - half * z_scale, a),
        ])
    sides = ((0, 1), (1, 2), (2, 3), (3, 0))
    for s0, s1 in sides:
        for i in range(seg):
            a = a0 + (a1 - a0) * (i + 0.5) / seg
            radial = (math.cos(a), math.sin(a), 0.0)
            out = ((-radial[0], -radial[1], 0.0), (0.0, 0.0, 1.0), radial, (0.0, 0.0, -1.0))[s0]
            col = color_fn(a + seed, s0)
            quads.quad(rings[i][s0], rings[i][s1], rings[i + 1][s1], rings[i + 1][s0], col, out)
    for end, flip in ((0, True), (seg, False)):
        a = a0 if end == 0 else a1
        tang = (-math.sin(a), math.cos(a), 0.0)
        out = tuple(-t for t in tang) if flip else tang
        ring = rings[end]
        order = (ring[0], ring[3], ring[2], ring[1]) if flip else tuple(ring)
        cap = _iron_color(a) if iron else _wood_color(a, seed + 5)
        quads.quad(*order, cap, out)


BUILDERS = {
    "guardrail": _guardrail,
    "sign": _sign,
    "crosswalk": _crosswalk,
    "shelter": _shelter,
    "picnic": _picnic,
    "bench": _bench,
    "ibc": _ibc,
    "bin": _bin,
    "mirror": _mirror,
    "cartwheel": _cart_wheel,
}
# Barrera i rètol són sòlids: el nom porta `building` i el cotxe hi topa.
NAMES = {
    "guardrail": "building_guardrail",
    "sign": "building_sign",
    "crosswalk": "prop_crosswalk",
    "shelter": "prop_shelter",
    "picnic": "prop_picnic",
    "bench": "prop_bench",
    "ibc": "prop_ibc",
    "bin": "prop_bin",
    "mirror": "prop_mirror",
    "cartwheel": "prop_cartwheel",
}


def build_street_props(ground, ox: float, oy: float, path: Path | None = None) -> list[tuple[str, trimesh.Trimesh]]:
    path = path or Path(__file__).with_name("street_props.yaml")
    if not path.is_file():
        return []
    with path.open(encoding="utf-8") as f:
        specs = yaml.safe_load(f) or []
    groups: dict[str, list] = {}
    counts: dict[str, int] = {}
    for spec in specs:
        kind = str(spec.get("kind", ""))
        build = BUILDERS.get(kind)
        if build is None:
            print(f"Peces de carrer: tipus desconegut {kind!r}")
            continue
        meshes = [m for m in build(spec, ground, ox, oy) if len(m.faces)]
        if not meshes:
            print(f"Peces de carrer: {kind} buit")
            continue
        # Una peça pot posar algunes malles a part (`mesh_name`), amb un altre material al joc.
        for m in meshes:
            groups.setdefault(m.metadata.get("mesh_name", NAMES[kind]), []).append(m)
        counts[kind] = counts.get(kind, 0) + 1
    out = []
    for name, meshes in groups.items():
        mesh = trimesh.util.concatenate(meshes)
        # `concatenate` no sempre conserva els atributs propis: es tornen a posar en el mateix ordre.
        if all(STREET_ATTR in m.vertex_attributes for m in meshes):
            mesh.vertex_attributes[STREET_ATTR] = np.concatenate([m.vertex_attributes[STREET_ATTR] for m in meshes])
        mesh.fix_normals()
        out.append((name, mesh))
    if counts:
        print("Peces de carrer: " + ", ".join(f"{n} {k}" for k, n in counts.items()))
    return out
