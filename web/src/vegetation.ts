// Models del mapa de vegetació (data/carrers/vegetacio.md) i col·locació a
// web/public/vegetation_map.json. Cada tipus és una malla pròpia. On el mapa
// cobreix un tram, l'arbre i l'hort detectats a l'ortofoto es treuen.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { buildEzTrees, hasEzTrees, type EzKind, type EzPlace } from "./ezTrees";
import { barkMap, foliageMap } from "./textures";

type Kind =
  | "cap"
  | "erm"
  | "herbassar"
  | "matoll"
  | "arbust"
  | "enfiladissa"
  | "gespa"
  | "fruiter"
  | "frondosa"
  | "figuera"
  | "filera"
  | "panis"
  | "hortalissa"
  | "tomaquera"
  | "palmera"
  | "conifera"
  | "vega";

type Stretch = {
  name: string;
  from: [number, number];
  to: [number, number];
  side: "L" | "R";
  kind: Kind;
  offset: number;
  depth?: number;
  spacing?: number;
  rowGap?: number;
  /** Mida dels arbres del tram (1 = la del model). */
  scale?: number;
  /** Irregularitat de la mida (0–1): clapes de ~3,5 m més altes i més baixes, i cada planta una
   * mica diferent de la del costat. Sense, tot el tram fa la mateixa mida (±14%). */
  vary?: number;
  /** Desplaçament a l'atzar de cada planta, en fraccions de l'espaiat (per defecte 0,35). */
  scatter?: number;
  /** Fracció de plantes que no es planten (clarianes). */
  gaps?: number;
  /** Alçada respecte de la del model, sense eixamplar-les (`scale` fa les dues coses). */
  height?: number;
};

type Spot = {
  name: string;
  at: [number, number];
  kind: Kind;
  cover?: number;
  scale?: number;
  /** Alçada respecte de la del model, sense eixamplar-lo (un arbre jove, prim i alt). */
  height?: number;
};

type MapFile = { stretches: Stretch[]; spots: Spot[] };

/** El que es planta. `cap` només amaga el que hi havia. */
type PlantKind = Exclude<Kind, "cap">;

type Band = {
  ax: number;
  az: number;
  len: number;
  dx: number;
  dz: number;
  lx: number;
  lz: number;
  sign: number;
  near: number;
  far: number;
};

type Disc = { x: number; z: number; r: number };

type Place = {
  kind: PlantKind;
  x: number;
  z: number;
  yaw: number;
  tilt: number;
  s: number;
  /** Alçada respecte de la mida (`s`): les plantes d'un tram `vary` no són totes igual d'altes. */
  hs?: number;
};

const foliage = foliageMap();
const bark = barkMap();

let bands: Band[] = [];
let discs: Disc[] = [];
let pending: Place[] = [];

function hash(x: number, z: number): number {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Soroll de valor suau (0–1) en cel·les de `cell` metres: clapes que canvien a poc a poc. */
function smoothNoise(x: number, z: number, cell: number): number {
  const gx = x / cell;
  const gz = z / cell;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const v = (i: number, k: number) => hash(i * 1.31 + 0.17, k * 0.97 + 0.53);
  const top = v(ix, iz) + (v(ix + 1, iz) - v(ix, iz)) * sx;
  const bottom = v(ix, iz + 1) + (v(ix + 1, iz + 1) - v(ix, iz + 1)) * sx;
  return top + (bottom - top) * sz;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geo = mergeGeometries(parts);
  if (!geo) {
    throw new Error("no s'ha pogut unir la geometria de la vegetació");
  }
  for (const p of parts) {
    p.dispose();
  }
  geo.computeVertexNormals();
  return geo;
}

/** Fulla llarga, de la base cap amunt, que es vincla. */
function blade(width: number, height: number, droop: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(width, height, 1, 6);
  g.translate(0, height / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / height;
    p.setZ(i, droop * t * t);
    p.setY(i, p.getY(i) - droop * 0.28 * t * t);
  }
  return g;
}

function lobe(radius: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(radius, radius > 0.7 ? 1 : 0);
  g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return g;
}

function branch(r0: number, r1: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): THREE.BufferGeometry {
  const dir = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const len = Math.max(0.05, dir.length());
  const g = new THREE.CylinderGeometry(r1, r0, len, 5);
  g.translate(0, len / 2, 0);
  dir.multiplyScalar(1 / len);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  g.translate(ax, ay, az);
  return g;
}

function trunk(radius: number, height: number, sides = 7): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius * 0.72, radius, height, sides);
  g.translate(0, height / 2, 0);
  return g;
}

/** Heura: fulles retallades, perquè el plafó no es vegi com una planxa. */
function ivyTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, size, size);
  let seed = 11;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed & 2147483647) / 2147483647;
  };
  for (let n = 0; n < 90; n++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const l = 150 + rnd() * 90;
    ctx.fillStyle = `rgba(${l},${l},${l * 0.92},0.92)`;
    ctx.beginPath();
    ctx.ellipse(x, y, 10 + rnd() * 16, 6 + rnd() * 9, rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 2);
  return tex;
}

const ivyMap = ivyTexture();

function leafMaterial(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    map: foliage,
    roughness: 0.82,
    side: THREE.DoubleSide,
  });
}

function flatMaterial(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.88, side: THREE.DoubleSide });
}

function barkMaterial(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, map: bark, roughness: 0.94 });
}

function buildFruiter(): { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry } {
  // Copa baixa i oberta: les masses queden separades i les branques en surten.
  const wood = merge([
    trunk(0.13, 1.35),
    branch(0.055, 0.03, 0, 1.15, 0, 1.2, 1.65, 0.15),
    branch(0.05, 0.028, 0, 1.2, 0, -1.1, 1.7, -0.1),
    branch(0.045, 0.024, 0, 1.25, 0, 0.1, 1.85, -1.05),
    branch(0.04, 0.022, 0, 1.1, 0, -0.2, 1.6, 1.1),
    branch(0.035, 0.018, 0.35, 1.5, 0.05, 1.45, 2.0, 0.5),
  ]);
  const leaf = merge([
    lobe(0.62, 1.15, 2.05, 0.15, 1.3, 0.5, 1.05),
    lobe(0.58, -1.05, 2.15, -0.1, 1.25, 0.48, 1),
    lobe(0.48, 0.05, 2.35, -0.95, 1.05, 0.45, 0.95),
    lobe(0.45, -0.15, 1.85, 1.05, 1.15, 0.42, 1.1),
    lobe(0.36, 1.4, 1.75, -0.4, 0.95, 0.4, 0.85),
  ]);
  return { wood, leaf };
}

function buildFrondosa(): { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry } {
  const wood = merge([
    trunk(0.32, 2.5, 8),
    branch(0.09, 0.05, 0, 2.2, 0, 1.4, 3.6, 0.3),
    branch(0.08, 0.045, 0, 2.15, 0, -1.5, 3.4, -0.2),
    branch(0.07, 0.04, 0, 2.3, 0, 0.3, 4.1, -1.3),
    branch(0.065, 0.035, 0, 2.1, 0, -0.4, 3.8, 1.35),
    branch(0.05, 0.028, 0.4, 3.2, 0.1, 1.8, 4.4, 0.8),
    branch(0.045, 0.024, -0.3, 3.1, 0, -1.6, 4.5, -0.7),
  ]);
  const leaf = merge([
    lobe(1.7, 0.2, 5.1, 0.1, 1.15, 0.85, 1.05),
    lobe(1.35, -1.5, 4.6, 0.3, 1.05, 0.8, 0.95),
    lobe(1.25, 1.6, 4.4, -0.2, 1, 0.75, 0.9),
    lobe(1.05, 0.3, 6.2, -0.4, 0.9, 0.8, 0.85),
    lobe(1.0, -0.4, 4.2, 1.4, 0.95, 0.7, 1),
    lobe(0.85, 0.9, 5.6, 1.1, 0.85, 0.75, 0.8),
    lobe(0.75, -1.2, 5.8, -0.9, 0.8, 0.7, 0.85),
  ]);
  return { wood, leaf };
}

function buildPoplar(): { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry } {
  // El tronc entra a la copa, i les masses se solapen: una columna seguida, no boles penjades.
  const wood = merge([trunk(0.22, 13, 7)]);
  const leaf = merge([
    lobe(1.2, 0, 9.6, 0, 0.95, 1.6, 0.95),
    lobe(1.25, 0.08, 11.8, 0.05, 0.95, 1.6, 0.9),
    lobe(1.1, -0.06, 14.0, 0, 0.88, 1.55, 0.85),
    lobe(0.9, 0.05, 16.0, -0.04, 0.78, 1.45, 0.75),
    lobe(0.6, -0.04, 17.6, 0.06, 0.7, 1.3, 0.65),
  ]);
  return { wood, leaf };
}

function buildPalm(): { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry } {
  const wood = trunk(0.28, 6.8, 8);
  const fronds: THREE.BufferGeometry[] = [];
  const span = (droop: number, len: number) => {
    const seg = 7;
    const positions: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      const z = t * len;
      const y = -droop * t * t;
      const half = 0.05 + Math.sin(Math.PI * t) * 0.38;
      positions.push(-half, y, z, half, y, z);
    }
    for (let i = 0; i < seg; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  };
  for (let i = 0; i < 11; i++) {
    const g = span(1.15, 3.3);
    g.rotateX(-0.85);
    g.rotateY((i / 11) * Math.PI * 2);
    g.translate(0, 6.7, 0);
    fronds.push(g);
  }
  for (let i = 0; i < 4; i++) {
    const g = span(2.4, 2.6);
    g.rotateX(-0.25);
    g.rotateY((i / 4) * Math.PI * 2 + 0.4);
    g.translate(0, 6.35, 0);
    fronds.push(g);
  }
  return { wood, leaf: merge(fronds) };
}

function buildCypress(): THREE.BufferGeometry {
  const a = new THREE.ConeGeometry(1.05, 6.6, 9);
  a.translate(0, 3.6, 0);
  const b = new THREE.ConeGeometry(0.72, 4.2, 8);
  b.translate(0, 5.1, 0);
  const c = new THREE.ConeGeometry(0.38, 2.1, 7);
  c.translate(0, 6.5, 0);
  const d = trunk(0.12, 0.6, 6);
  return merge([d, a, b, c]);
}

function buildShrub(): { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry } {
  const wood = merge([
    branch(0.03, 0.016, 0, 0.05, 0, 0.25, 0.55, 0.1),
    branch(0.028, 0.014, 0, 0.05, 0, -0.22, 0.5, -0.08),
    branch(0.024, 0.012, 0, 0.08, 0, 0.05, 0.6, -0.28),
  ]);
  const leaf = merge([
    lobe(0.55, 0.15, 0.7, 0.05, 1.15, 0.8, 1),
    lobe(0.48, -0.35, 0.62, -0.1, 1.05, 0.75, 0.95),
    lobe(0.42, 0.05, 0.85, -0.3, 0.9, 0.7, 0.85),
    lobe(0.38, -0.1, 0.55, 0.35, 1, 0.7, 0.9),
    lobe(0.32, 0.4, 0.5, -0.15, 0.85, 0.65, 0.8),
  ]);
  return { wood, leaf };
}

/** Mata d'hort de fulla ampla (patatera, carabassera, mongetera baixa): una catifa d'~0,4 m, més ampla
 * que alta. Plantades a ~0,6 m, en files, tapen la terra de la feixa. */
function buildHortalissa(): THREE.BufferGeometry {
  return merge([
    lobe(0.2, 0, 0.2, 0, 1.25, 0.85, 1.25),
    lobe(0.15, 0.2, 0.13, 0.06, 1.2, 0.7, 1),
    lobe(0.14, -0.18, 0.12, -0.1, 1.15, 0.7, 1.1),
    lobe(0.13, 0.04, 0.12, 0.22, 1.1, 0.7, 1.1),
    lobe(0.12, -0.06, 0.1, -0.24, 1.1, 0.65, 1),
  ]);
}

/** Tomaquera lligada a la canya: una canya d'~1,6 m i la mata, estreta, fins a ~1,2 m. */
function buildTomaquera(): { cane: THREE.BufferGeometry; leaf: THREE.BufferGeometry } {
  const cane = merge([branch(0.012, 0.009, 0.04, 0, 0, 0.06, 1.6, 0.02)]);
  const leaf = merge([
    lobe(0.2, 0.02, 0.3, 0, 1.1, 1.1, 1),
    lobe(0.19, -0.04, 0.62, 0.03, 1, 1.2, 1),
    lobe(0.17, 0.05, 0.92, -0.02, 0.95, 1.1, 0.95),
    lobe(0.12, 0.0, 1.16, 0.02, 0.9, 1, 0.9),
  ]);
  return { cane, leaf };
}

function buildTuft(height: number, width: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = width > 0.16 ? 8 : 5;
  for (let i = 0; i < n; i++) {
    const b = blade(width, height * (0.7 + (i % 3) * 0.14), height * 0.22);
    b.rotateY((i * Math.PI) / (n / 2));
    b.rotateZ((i % 2 === 0 ? 1 : -1) * 0.18);
    parts.push(b);
  }
  return merge(parts);
}

function buildIvyPanel(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1.35, 2.75, 1, 3);
  g.translate(0, 1.35, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    p.setZ(i, Math.sin(y * 2.2) * 0.06);
  }
  g.computeVertexNormals();
  return g;
}

/** Fulla de blat de moro: estreta, puja des de la canya, s'arqueja i la punta cau. */
function cornLeaf(len: number, width: number): THREE.BufferGeometry {
  const seg = 4;
  const g = new THREE.PlaneGeometry(width, len, 1, seg);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = (p.getY(i) + len / 2) / len;
    const side = p.getX(i) / (width / 2);
    // Més ampla a la meitat i acabada en punta.
    const w = (width / 2) * Math.min(1, 0.45 + t * 2.2) * (1 - t * t * 0.92);
    p.setXYZ(i, side * w, len * (0.62 * t - 0.6 * t * t), len * 0.82 * t);
  }
  g.computeVertexNormals();
  return g;
}

function buildCorn(): { stalk: THREE.BufferGeometry; leaf: THREE.BufferGeometry; tassel: THREE.BufferGeometry } {
  // Cada instància és una mata de tres canyes de la mateixa filera: el camp es llegeix ple sense
  // milers d'instàncies, i les fulles estretes no fan de cartell.
  const stalks: THREE.BufferGeometry[] = [];
  const leaves: THREE.BufferGeometry[] = [];
  const tassels: THREE.BufferGeometry[] = [];
  const plants: [number, number, number][] = [
    [-0.28, 0.04, 2.15],
    [0.02, -0.05, 2.35],
    [0.3, 0.03, 2.05],
  ];
  plants.forEach(([px, pz, h], k) => {
    const s = trunk(0.022, h, 4);
    s.translate(px, 0, pz);
    stalks.push(s);
    const n = 7;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      // Fulles alternes, més llargues a mitja canya.
      const len = 0.55 + 0.45 * Math.sin(Math.PI * (0.2 + t * 0.75));
      const b = cornLeaf(len, 0.085);
      b.rotateY(i * Math.PI + (i % 2 ? 0.35 : -0.3) + k * 1.1);
      b.translate(px, 0.35 + t * (h - 0.75), pz);
      leaves.push(b);
    }
    const tassel = new THREE.ConeGeometry(0.07, 0.38, 4);
    tassel.translate(px, h + 0.12, pz);
    tassels.push(tassel);
    const cob = new THREE.CylinderGeometry(0.035, 0.045, 0.2, 5);
    cob.rotateZ(0.35);
    cob.translate(px + 0.05, h * 0.5, pz);
    tassels.push(cob);
  });
  return { stalk: merge(stalks), leaf: merge(leaves), tassel: merge(tassels) };
}

type Part = { geo: THREE.BufferGeometry; mat: THREE.Material };

const fruiter = buildFruiter();
const frondosa = buildFrondosa();
const poplar = buildPoplar();
const palm = buildPalm();
const shrub = buildShrub();
const corn = buildCorn();
const tomaquera = buildTomaquera();

const PARTS: Record<PlantKind, Part[]> = {
  fruiter: [
    { geo: fruiter.wood, mat: barkMaterial(0xc4aa8a) },
    { geo: fruiter.leaf, mat: leafMaterial(0x6d8a3e) },
  ],
  frondosa: [
    { geo: frondosa.wood, mat: barkMaterial(0x8d7058) },
    { geo: frondosa.leaf, mat: leafMaterial(0x4e7340) },
  ],
  // Figuera (sense el fitxer d'ez-tree, el frondós de sempre amb l'escorça grisa).
  figuera: [
    { geo: frondosa.wood, mat: barkMaterial(0xa49e94) },
    { geo: frondosa.leaf, mat: leafMaterial(0x7c9e52) },
  ],
  filera: [
    { geo: fruiter.wood, mat: barkMaterial(0xc4aa8a) },
    { geo: fruiter.leaf, mat: leafMaterial(0x6d8a3e) },
  ],
  vega: [
    { geo: poplar.wood, mat: barkMaterial(0xe4ddcf) },
    { geo: poplar.leaf, mat: leafMaterial(0x8aa25a) },
  ],
  palmera: [
    { geo: palm.wood, mat: barkMaterial(0xb49668) },
    { geo: palm.leaf, mat: leafMaterial(0x3f7a3c) },
  ],
  conifera: [{ geo: buildCypress(), mat: leafMaterial(0x234433) }],
  matoll: [
    { geo: shrub.wood, mat: barkMaterial(0x7a6550) },
    { geo: shrub.leaf, mat: leafMaterial(0x5c7344) },
  ],
  // Arbust d'ez-tree (sense el fitxer, el matoll de sempre).
  arbust: [
    { geo: shrub.wood, mat: barkMaterial(0x7a6550) },
    { geo: shrub.leaf, mat: leafMaterial(0x58703f) },
  ],
  erm: [{ geo: buildTuft(0.55, 0.1), mat: flatMaterial(0xc6ae78) }],
  herbassar: [{ geo: buildTuft(0.72, 0.22), mat: flatMaterial(0xb79a62) }],
  gespa: [{ geo: buildTuft(0.22, 0.07), mat: flatMaterial(0x4f8a3c) }],
  enfiladissa: [
    {
      geo: buildIvyPanel(),
      mat: new THREE.MeshStandardMaterial({
        color: 0x356b38,
        map: ivyMap,
        alphaTest: 0.35,
        side: THREE.DoubleSide,
        roughness: 0.85,
      }),
    },
  ],
  // Hort: feixa de mates baixes i tomaqueres amb canya (l'hort de 0132946 de la C. Calzada).
  hortalissa: [{ geo: buildHortalissa(), mat: leafMaterial(0x5f8f3a) }],
  tomaquera: [
    { geo: tomaquera.cane, mat: flatMaterial(0xc9b88e) },
    { geo: tomaquera.leaf, mat: leafMaterial(0x4f7e34) },
  ],
  panis: [
    { geo: corn.stalk, mat: flatMaterial(0x9aa25a) },
    { geo: corn.leaf, mat: leafMaterial(0x7f9a42) },
    { geo: corn.tassel, mat: flatMaterial(0xc9b47a) },
  ],
};

const DEFAULT_SPACING: Partial<Record<Kind, number>> = {
  filera: 5,
  frondosa: 8,
  figuera: 9,
  vega: 4.5,
  fruiter: 5,
  matoll: 2.2,
  arbust: 1.8,
  erm: 1.5,
  herbassar: 0.8,
  gespa: 0.4,
  panis: 0.85,
  hortalissa: 0.6,
  tomaquera: 0.6,
  enfiladissa: 0.7,
  palmera: 8,
  conifera: 4,
};

/** El que és un arbre: si el tronc cau sota una teulada, no es planta. */
const TREE_KINDS: ReadonlySet<PlantKind> = new Set(["fruiter", "frondosa", "figuera", "filera", "vega", "palmera", "conifera"]);

/** Cert si (x, z) cau on el mapa substitueix la vegetació de l'ortofoto. */
export function surveyHides(x: number, z: number): boolean {
  for (const b of bands) {
    const vx = x - b.ax;
    const vz = z - b.az;
    const along = vx * b.dx + vz * b.dz;
    if (along < -5 || along > b.len + 5) {
      continue;
    }
    const side = b.sign * (vx * b.lx + vz * b.lz);
    if (side >= b.near && side <= b.far) {
      return true;
    }
  }
  for (const d of discs) {
    if (Math.hypot(x - d.x, z - d.z) <= d.r) {
      return true;
    }
  }
  return false;
}

export async function loadVegetationMap(origin: { x: number; y: number }): Promise<void> {
  bands = [];
  discs = [];
  pending = [];
  const res = await fetch("/vegetation_map.json");
  if (!res.ok) {
    console.warn("Vegetació: no hi ha vegetation_map.json");
    return;
  }
  const data = (await res.json()) as MapFile;
  const local = (e: number, n: number): [number, number] => [e - origin.x, -(n - origin.y)];

  for (const s of data.stretches ?? []) {
    const [ax, az] = local(s.from[0], s.from[1]);
    const [bx, bz] = local(s.to[0], s.to[1]);
    const vx = bx - ax;
    const vz = bz - az;
    const len = Math.hypot(vx, vz);
    if (len < 0.5) {
      continue;
    }
    const dx = vx / len;
    const dz = vz / len;
    // Esquerra del sentit de la marxa: anant a l'est, el nord (z negatiu).
    const lx = dz;
    const lz = -dx;
    const sign = s.side === "L" ? 1 : -1;
    const depth = s.depth ?? 0;
    const offset = s.offset;
    const band: Band = {
      ax,
      az,
      len,
      dx,
      dz,
      lx,
      lz,
      sign,
      near: Math.max(2.5, offset - 3.5),
      far: offset + Math.max(depth, 0) + 5,
    };
    bands.push(band);
    if (s.kind === "cap") {
      continue;
    }
    const spacing = s.spacing ?? DEFAULT_SPACING[s.kind] ?? 2;
    const rowGap = s.rowGap ?? spacing;
    const rows = depth <= 0.25 ? 1 : Math.max(1, Math.round(depth / rowGap));
    const rowStep = rows === 1 ? 0 : depth / (rows - 1);
    const steps = Math.max(1, Math.round(len / spacing));
    const scatter = s.scatter ?? 0.35;
    const vary = s.vary ?? 0;
    for (let i = 0; i <= steps; i++) {
      const along = (len * i) / steps;
      for (let row = 0; row < rows; row++) {
        const h = hash(ax + along, az + row * 3.1);
        if (s.gaps && hash(az + row * 7.7, ax + along * 1.3) < s.gaps) {
          continue;
        }
        const jitterA = s.kind === "enfiladissa" || s.kind === "gespa" ? 0 : (h - 0.5) * spacing * scatter;
        const jitterL = s.kind === "enfiladissa" ? 0 : (hash(az + along, ax + row) - 0.5) * (rowGap * scatter);
        const lateral = sign * (offset + row * rowStep + jitterL);
        const x = ax + dx * (along + jitterA) + lx * lateral;
        const z = az + dz * (along + jitterA) + lz * lateral;
        const face = Math.atan2(-sign * lx, -sign * lz);
        // Clapes: soroll suau (cel·les de 3,5 m) per a la mida, i una mica d'alçada per planta.
        const patch = vary ? 1 + vary * (smoothNoise(x, z, 3.5) * 2 - 1) : 1;
        const hs = (s.height ?? 1) * (vary ? 1 + vary * 0.6 * (hash(x * 1.7, z * 2.3) - 0.5) : 1);
        pending.push({
          kind: s.kind,
          x,
          z,
          yaw: s.kind === "enfiladissa" ? face : h * Math.PI * 2,
          tilt: s.kind === "panis" || s.kind === "erm" || s.kind === "herbassar" ? (h - 0.5) * 0.22 : 0,
          s: (s.scale ?? 1) * (0.86 + h * 0.28) * patch,
          hs,
        });
        if (s.kind === "enfiladissa") {
          pending.push({
            kind: s.kind,
            x: x + -sign * lx * 0.18,
            z: z + -sign * lz * 0.18,
            yaw: face + 0.12,
            tilt: 0,
            s: 0.92 + h * 0.1,
          });
        }
      }
    }
  }

  for (const spot of data.spots ?? []) {
    const [x, z] = local(spot.at[0], spot.at[1]);
    const cover = spot.cover ?? 4;
    discs.push({ x, z, r: cover });
    if (spot.kind === "cap") {
      continue;
    }
    const h = hash(x, z);
    pending.push({
      kind: spot.kind,
      x,
      z,
      yaw: h * Math.PI * 2,
      tilt: 0,
      s: (spot.scale ?? 1) * (0.94 + h * 0.12),
      hs: spot.height ?? 1,
    });
  }
}

/**
 * Arbres que surten d'ez-tree (si public/eztree/trees.json hi és): variant i mida en metres a escala
 * 1, la dels models de sempre (alçada fins dalt de la copa i radi de copa).
 */
const EZ: Partial<Record<PlantKind, { kind: EzKind; height: number; radius: number }>> = {
  frondosa: { kind: "frondos", height: 7.0, radius: 3.3 },
  // Figuera gran d'hort: ~6 m d'alt i una copa de ~9 m d'ample.
  figuera: { kind: "figuera", height: 6.0, radius: 4.4 },
  fruiter: { kind: "fruiter", height: 2.9, radius: 2.1 },
  filera: { kind: "fruiter", height: 2.9, radius: 2.1 },
  // Chopo de la vega: el d'ez-tree, de la mida dels de les plantacions (main.ts, `chopo`).
  vega: { kind: "chopo", height: 19, radius: 2.6 },
  // Arbust de Bush 1 / Bush 2: mata d'1,3 m, una mica més ampla que alta.
  arbust: { kind: "arbust", height: 1.3, radius: 0.85 },
  // Herbassar sec: mata de tiges d'~0,85 m, ampla (sense el fitxer, els brins plans de sempre).
  herbassar: { kind: "herba", height: 0.85, radius: 0.6 },
};

/** El color de fulla del tipus, amb la mateixa variació per arbre que els models de sempre. */
function ezPlaces(kind: PlantKind, ez: { height: number; radius: number }, places: (Place & { y: number })[]): EzPlace[] {
  // Les fulles prenen el color de la part de fulla; l'herbassar només en té una (els brins).
  const leaf = (PARTS[kind][PARTS[kind].length > 1 ? 1 : 0].mat as THREE.MeshStandardMaterial).color;
  return places.map((p, i) => ({
    x: p.x,
    y: p.y,
    z: p.z,
    yaw: p.yaw,
    height: ez.height * p.s * (p.hs ?? 1),
    radius: ez.radius * p.s,
    tint: leaf.clone().multiplyScalar(0.9 + hash(p.x + i, p.z) * 0.2),
  }));
}

/**
 * Tipus que van amb ez-tree només a prop de la càmera, com els arbres de l'ortofoto (main.ts): n'hi ha
 * centenars i cada mata d'herba fa ~1.200 triangles. Lluny, el model de sempre.
 */
const NEAR_ONLY: ReadonlySet<PlantKind> = new Set(["herbassar"]);

/** Un tipus «només a prop»: les mates d'ez-tree i el grup del model de sempre, en el mateix ordre. */
export type NearVegetation = {
  kind: PlantKind;
  ezKind: EzKind;
  places: EzPlace[];
  barkMat: THREE.Material;
  /** Model de sempre: una instància per planta, en l'ordre de `places` (per amagar-les una a una). */
  far: THREE.Group;
};

let nearSets: NearVegetation[] = [];

/** Els tipus que main.ts ha de fer per cel·les (després de `buildSurveyVegetation`). */
export function surveyNearVegetation(): readonly NearVegetation[] {
  return nearSets;
}

/** Model de sempre (sense ez-tree): una InstancedMesh per part, amb una instància per planta. */
function buildSimple(kind: PlantKind, places: (Place & { y: number })[]): THREE.Group {
  const group = new THREE.Group();
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const tiltQ = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const axis = new THREE.Vector3(1, 0, 0);
  const tint = new THREE.Color();
  for (const part of PARTS[kind]) {
    const mesh = new THREE.InstancedMesh(part.geo, part.mat, places.length);
    places.forEach((p, i) => {
      const y = p.y + (kind === "gespa" || kind === "erm" ? 0.02 : 0);
      quat.setFromAxisAngle(up, p.yaw);
      if (p.tilt) {
        tiltQ.setFromAxisAngle(axis, p.tilt);
        quat.multiply(tiltQ);
      }
      mesh.setMatrixAt(i, m.compose(pos.set(p.x, y, p.z), quat, scale.set(p.s, p.s * (p.hs ?? 1), p.s)));
      tint.setScalar(0.9 + hash(p.x + i, p.z) * 0.2);
      mesh.setColorAt(i, tint);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.castShadow = kind !== "gespa" && kind !== "erm" && kind !== "herbassar" && kind !== "panis" && kind !== "hortalissa";
    if (mesh.castShadow) {
      mesh.userData.foliageCast = true;
    }
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

/** Mates de blat de moro (la mateixa de `panis`) en els punts donats: les vores dels camps de
 * blat de moro del SIGPAC (fields.ts). */
export function buildMaizePlants(
  places: { x: number; y: number; z: number; yaw: number; s: number; hs?: number; tilt?: number }[],
): THREE.Group {
  return buildSimple(
    "panis",
    places.map((p) => ({ kind: "panis" as PlantKind, ...p, tilt: p.tilt ?? 0 })),
  );
}

/** Planta el mapa. El terra ja ha d'estar carregat: l'alçada surt del raig.
 * `trunkUnderHouse` és cert si (x, z) cau sota una teulada: aquell arbre no es planta.
 * `onRoad` és cert damunt d'una calçada o un camí: el conreu i les mates no s'hi planten (els trams
 * del mapa travessen els camins dels camps). Els arbres sí: les fileres van arran del camí. */
export function buildSurveyVegetation(
  groundY: (x: number, z: number) => number | null,
  trunkUnderHouse?: (x: number, z: number) => boolean,
  onRoad?: (x: number, z: number) => boolean,
): THREE.Group | null {
  if (!pending.length) {
    return null;
  }
  const byKind = new Map<PlantKind, Place[]>();
  let missed = 0;
  let indoors = 0;
  let onPath = 0;
  for (const p of pending) {
    if (trunkUnderHouse && TREE_KINDS.has(p.kind) && trunkUnderHouse(p.x, p.z)) {
      indoors++;
      continue;
    }
    if (onRoad && !TREE_KINDS.has(p.kind) && onRoad(p.x, p.z)) {
      onPath++;
      continue;
    }
    const y = groundY(p.x, p.z);
    if (y == null) {
      missed++;
      continue;
    }
    const list = byKind.get(p.kind);
    const placed = { ...p, y };
    if (list) {
      list.push(placed as Place & { y: number });
    } else {
      byKind.set(p.kind, [placed as Place & { y: number }]);
    }
  }
  const group = new THREE.Group();
  group.name = "survey-vegetation";
  nearSets = [];
  const counts: string[] = [];
  for (const [kind, places] of byKind) {
    const ez = EZ[kind];
    const placed = places as (Place & { y: number })[];
    if (ez && hasEzTrees(ez.kind) && NEAR_ONLY.has(kind)) {
      // Només a prop: lluny es queda el model de sempre, i main.ts el canvia per cel·les.
      nearSets.push({ kind, ezKind: ez.kind, places: ezPlaces(kind, ez, placed), barkMat: PARTS[kind][0].mat, far: buildSimple(kind, placed) });
      counts.push(`${kind} ${places.length} (ez-tree a prop)`);
      continue;
    }
    if (ez && hasEzTrees(ez.kind)) {
      group.add(buildEzTrees(ez.kind, ezPlaces(kind, ez, placed), PARTS[kind][0].mat));
      counts.push(`${kind} ${places.length} (ez-tree)`);
      continue;
    }
    group.add(buildSimple(kind, placed));
    counts.push(`${kind} ${places.length}`);
  }
  if (indoors) {
    console.info(`[vegetació] ${indoors} arbres trets de dins de les cases`);
  }
  if (onPath) {
    console.info(`[vegetació] ${onPath} plantes tretes de damunt de carrers i camins`);
  }
  if (missed) {
    console.info(`[vegetació] ${missed} peus fora del món, sense terra`);
  }
  console.info(`[vegetació] ${counts.join(", ")}`);
  return group;
}
