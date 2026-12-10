"""Peces de carrer de `street_props.yaml`: barreres, rètols, passos de vianants, marquesines,
taules de pícnic i bancs.

Coordenades UTM (EPSG:25830). El nom de la malla decideix la col·lisió: `building_*` (el cotxe
hi topa) o `prop_*` (s'hi passa per sobre). Els colors són de vèrtex, en sRGB de la fitxa.
"""

from __future__ import annotations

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
