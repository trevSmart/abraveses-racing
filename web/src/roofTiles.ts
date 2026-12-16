// Teules de debò a les vores de les teulades (opció «Teulades: Detallades»).
//
// El vessant és un pla amb la teula àrab al shader (relleu, `detail.ts`). On es veu el perfil, la
// silueta delata que és pla: el ràfec (una línia recta en lloc del serrat de caps de teula), els
// cantells del frontó i el carener. Aquí s'hi posen teules en 3D, amb `InstancedMesh`:
//
// - ràfec: l'última filada sencera, canals i cobertores, que sobresurt uns centímetres;
// - cantells: una filera de cobertores al llarg de la vora inclinada;
// - carener i llimes: teules de carener al llarg de l'aresta.
//
// Les vores surten de la malla de teula del GLB (arestes de vessant), en carregar: no cal res del
// pipeline. Les columnes de canals i cobertores del ràfec cauen sobre les de la textura (mateixa
// coordenada u del món que `ridgeUv` de detail.ts, i mides d'`ARABIC_TILE`).
//
// Només es dibuixen les teules a menys de `rangeM` de la càmera: a 80 m una teula ja fa ~2 px. Les
// instàncies es guarden totes en memòria, en cel·les, i quan la càmera es mou es copien a les
// malles les de prop.

import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ARABIC_TILE } from "./textures";

const T = ARABIC_TILE;
const CELL_M = 24;
/** Torna a triar les teules de prop quan la càmera s'ha mogut aquests metres. */
const REFRESH_M = 6;
/** Les teules de les vores s'enfonsen aquests metres respecte del pla: el relleu del shader dona
 * la teula a mitja alçada del pla, i el canal de debò no ha de quedar penjat per damunt. */
const SINK_M = 0.06;
/** Cobertores del cantell i teules del carener: una cada aquests metres. */
const VERGE_STEP_M = T.rowM;
const RIDGE_STEP_M = 0.36;
const RIDGE_LEN_M = 0.42;

type TileKind = "canal" | "cover" | "ridge";
const KINDS: TileKind[] = ["canal", "cover", "ridge"];

/** Closca d'una teula àrab: mitja canya cònica de z = 0 (radi r0, cap de dalt) a z = len (r1, punta
 * de baix), amb gruix, la cara de dins i el cap de baix (l'anell que es veu des del carrer). La
 * convexa (cobertora) té el centre a l'origen; la còncava (canal), el fons a y = 0. */
function tileGeometry(convex: boolean, r0: number, r1: number, len: number, segments: number): THREE.BufferGeometry {
  const shell = 0.012;
  const alpha = convex ? Math.PI / 2 : Math.asin(T.canalHalfW / T.canalR);
  const ring = (r: number, inner: boolean, z: number): number[][] => {
    const pts: number[][] = [];
    const rr = inner ? r - shell : r;
    for (let i = 0; i <= segments; i++) {
      const a = -alpha + (2 * alpha * i) / segments;
      pts.push(convex ? [rr * Math.sin(a), rr * Math.cos(a), z] : [rr * Math.sin(a), r - rr * Math.cos(a), z]);
    }
    return pts;
  };
  const o0 = ring(r0, false, 0);
  const o1 = ring(r1, false, len);
  const i0 = ring(r0, true, 0);
  const i1 = ring(r1, true, len);
  // Cada cara a part (fora, dins, cap de baix): normals suaus dins de la cara, amb l'aresta viva.
  const part = (quads: number[][][]): THREE.BufferGeometry => {
    const pos: number[] = [];
    for (const [a, b, c, d] of quads) {
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    const merged = mergeVertices(g);
    merged.computeVertexNormals();
    return merged;
  };
  const outer: number[][][] = [];
  const inner: number[][][] = [];
  const cap: number[][][] = [];
  for (let i = 0; i < segments; i++) {
    outer.push([o0[i], o1[i], o1[i + 1], o0[i + 1]]);
    inner.push([i0[i + 1], i1[i + 1], i1[i], i0[i]]);
    cap.push([o1[i], i1[i], i1[i + 1], o1[i + 1]]);
  }
  return mergeGeometries([part(outer), part(inner), part(cap)])!;
}

type Instances = {
  /** Matriu (16), color (3) i casa (1) de cada teula. */
  matrix: Float32Array;
  color: Float32Array;
  house: Float32Array;
  x: Float32Array;
  z: Float32Array;
  count: number;
  /** Índexs de les teules de cada cel·la. */
  cells: Map<string, number[]>;
};

function emptyInstances(): Instances {
  return {
    matrix: new Float32Array(0),
    color: new Float32Array(0),
    house: new Float32Array(0),
    x: new Float32Array(0),
    z: new Float32Array(0),
    count: 0,
    cells: new Map(),
  };
}

class InstanceBuilder {
  private readonly m: number[] = [];
  private readonly c: number[] = [];
  private readonly h: number[] = [];

  push(matrix: THREE.Matrix4, color: THREE.Color, house: number): void {
    this.m.push(...matrix.elements);
    this.c.push(color.r, color.g, color.b);
    this.h.push(house);
  }

  build(): Instances {
    const count = this.h.length;
    const out = emptyInstances();
    out.matrix = new Float32Array(this.m);
    out.color = new Float32Array(this.c);
    out.house = new Float32Array(this.h);
    out.x = new Float32Array(count);
    out.z = new Float32Array(count);
    out.count = count;
    for (let i = 0; i < count; i++) {
      const x = out.matrix[i * 16 + 12];
      const z = out.matrix[i * 16 + 14];
      out.x[i] = x;
      out.z[i] = z;
      const key = `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`;
      let list = out.cells.get(key);
      if (!list) {
        list = [];
        out.cells.set(key, list);
      }
      list.push(i);
    }
    return out;
  }
}

/** Un triangle de vessant de teula, en coordenades del món. */
type Face = {
  a: THREE.Vector3;
  b: THREE.Vector3;
  c: THREE.Vector3;
  n: THREE.Vector3;
  /** Pendent avall, dins del pla. */
  down: THREE.Vector3;
  centroid: THREE.Vector3;
  color: THREE.Color;
  house: number;
};

type EdgeRef = { face: number; a: THREE.Vector3; b: THREE.Vector3 };

const tmpColor = new THREE.Color();

/** Llegeix els triangles inclinats (ni parets ni terrats) de les malles de teula. */
function collectFaces(meshes: THREE.Mesh[]): Face[] {
  const faces: Face[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const pos = g.getAttribute("position");
    if (!pos) {
      continue;
    }
    const col = g.getAttribute("color");
    const house = g.getAttribute("houseId") ?? g.getAttribute("_house");
    const index = g.getIndex();
    const triCount = index ? index.count / 3 : pos.count / 3;
    const vi = (k: number) => (index ? index.getX(k) : k);
    for (let t = 0; t < triCount; t++) {
      const ia = vi(t * 3);
      const ib = vi(t * 3 + 1);
      const ic = vi(t * 3 + 2);
      const a = new THREE.Vector3().fromBufferAttribute(pos, ia).applyMatrix4(mesh.matrixWorld);
      const b = new THREE.Vector3().fromBufferAttribute(pos, ib).applyMatrix4(mesh.matrixWorld);
      const c = new THREE.Vector3().fromBufferAttribute(pos, ic).applyMatrix4(mesh.matrixWorld);
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
      const area2 = n.length();
      if (area2 < 1e-4) {
        continue;
      }
      n.divideScalar(area2);
      if (n.y < 0) {
        n.negate();
      }
      // Parets (frontals, caixes del ràfec) i terrats no porten teula.
      if (n.y < 0.45 || n.y > 0.985) {
        continue;
      }
      const down = n.clone().multiplyScalar(n.y).sub(up).normalize();
      const color = new THREE.Color(0.55, 0.3, 0.2);
      if (col) {
        color.fromBufferAttribute(col, ia);
        tmpColor.fromBufferAttribute(col, ib);
        color.add(tmpColor);
        tmpColor.fromBufferAttribute(col, ic);
        color.add(tmpColor).multiplyScalar(1 / 3);
      }
      faces.push({
        a,
        b,
        c,
        n,
        down,
        centroid: new THREE.Vector3().add(a).add(b).add(c).multiplyScalar(1 / 3),
        color,
        house: house ? house.getX(ia) : 0,
      });
    }
  }
  return faces;
}

const Q = 50; // 2 cm
const vkey = (v: THREE.Vector3) => `${Math.round(v.x * Q)},${Math.round(v.y * Q)},${Math.round(v.z * Q)}`;

/** Petita variació de to per teula (sense atzar: el mateix lloc, el mateix to a cada càrrega). */
function tileTone(base: THREE.Color, x: number, z: number, out: THREE.Color): THREE.Color {
  const h = Math.abs(Math.sin(x * 127.1 + z * 311.7) * 43758.5453) % 1;
  const h2 = Math.abs(Math.sin(x * 269.5 + z * 183.3) * 24634.6345) % 1;
  // El pla de la teulada ja s'enfosqueix una mica amb l'envelliment (detail.ts): ~0,93 de mitjana.
  let k = 0.82 + 0.22 * h;
  if (h2 < 0.06) {
    k *= 0.75;
  } else if (h2 > 0.96) {
    k *= 1.18;
  }
  return out.copy(base).multiplyScalar(k);
}

const mBasis = new THREE.Matrix4();
const mTilt = new THREE.Matrix4();
const vX = new THREE.Vector3();
const vP = new THREE.Vector3();

/** Matriu d'una teula: z local al llarg de `axis` (cap de dalt a `start`), y local cap a `up`. */
function tileMatrix(start: THREE.Vector3, axis: THREE.Vector3, up: THREE.Vector3, tilt: number): THREE.Matrix4 {
  vX.crossVectors(up, axis).normalize();
  const upOrtho = new THREE.Vector3().crossVectors(axis, vX).normalize();
  mBasis.makeBasis(vX, upOrtho, axis).setPosition(start);
  if (tilt) {
    mBasis.multiply(mTilt.makeRotationX(-tilt));
  }
  return mBasis;
}

function buildInstances(faces: Face[]): Record<TileKind, Instances> {
  const builders: Record<TileKind, InstanceBuilder> = {
    canal: new InstanceBuilder(),
    cover: new InstanceBuilder(),
    ridge: new InstanceBuilder(),
  };
  // Arestes compartides (2 cm de tolerància): les vores lliures són ràfec o cantell; les que
  // comparteixen dos vessants que s'ajunten per dalt són carener o llima.
  const edges = new Map<string, EdgeRef[]>();
  faces.forEach((f, i) => {
    for (const [p, q] of [
      [f.a, f.b],
      [f.b, f.c],
      [f.c, f.a],
    ]) {
      const kp = vkey(p);
      const kq = vkey(q);
      const key = kp < kq ? `${kp}|${kq}` : `${kq}|${kp}`;
      let list = edges.get(key);
      if (!list) {
        list = [];
        edges.set(key, list);
      }
      list.push({ face: i, a: p, b: q });
    }
  });

  const tilt = Math.atan(T.liftM / T.lengthM);
  const tone = new THREE.Color();
  const e = new THREE.Vector3();
  const out = new THREE.Vector3();
  const toC = new THREE.Vector3();

  for (const list of edges.values()) {
    if (list.length === 1) {
      const { face, a, b } = list[0];
      const f = faces[face];
      e.subVectors(b, a);
      const len = e.length();
      if (len < 0.3) {
        continue;
      }
      e.divideScalar(len);
      // Cap a fora del triangle, dins del pla.
      out.crossVectors(e, f.n).normalize();
      if (out.dot(toC.subVectors(f.centroid, a)) > 0) {
        out.negate();
      }
      const outDown = out.dot(f.down);
      if (outDown > 0.6) {
        // Ràfec: canals i cobertores a les mateixes u que la textura.
        const rd = new THREE.Vector2(-f.n.z, f.n.x).normalize();
        const ua = a.x * rd.x + a.z * rd.y;
        const ub = b.x * rd.x + b.z * rd.y;
        if (Math.abs(ub - ua) < 0.2) {
          continue;
        }
        const lo = Math.min(ua, ub);
        const hi = Math.max(ua, ub);
        const over = 0.05; // la teula sobresurt del ràfec
        for (let k = Math.ceil(lo / (T.pitchM / 2)); k * (T.pitchM / 2) < hi; k++) {
          const u = k * (T.pitchM / 2);
          const cover = k % 2 !== 0;
          const t = (u - ua) / (ub - ua);
          vP.lerpVectors(a, b, t)
            .addScaledVector(f.down, -(T.lengthM - over))
            .addScaledVector(f.n, cover ? T.coverBase - SINK_M : -SINK_M);
          const m = tileMatrix(vP, f.down, f.n, tilt);
          builders[cover ? "cover" : "canal"].push(m, tileTone(f.color, vP.x, vP.z, tone), f.house);
        }
      } else if (Math.abs(e.dot(f.down)) > 0.6) {
        // Cantell: cobertores pendent avall, sobre la vora.
        const dir = e.dot(f.down) > 0 ? e.clone() : e.clone().negate();
        const top = e.dot(f.down) > 0 ? a : b;
        const n = Math.max(1, Math.floor(len / VERGE_STEP_M));
        for (let i = 0; i < n; i++) {
          vP.copy(top)
            .addScaledVector(dir, i * VERGE_STEP_M + (len - n * VERGE_STEP_M))
            .addScaledVector(out, -0.04)
            .addScaledVector(f.n, T.coverBase - SINK_M * 0.5);
          const m = tileMatrix(vP, dir, f.n, tilt);
          builders.cover.push(m, tileTone(f.color, vP.x, vP.z, tone), f.house);
        }
      }
    } else if (list.length === 2) {
      const f1 = faces[list[0].face];
      const f2 = faces[list[1].face];
      if (f1.n.dot(f2.n) > 0.995) {
        continue; // dos triangles del mateix vessant
      }
      const { a, b } = list[0];
      e.subVectors(b, a);
      const len = e.length();
      if (len < 0.5) {
        continue;
      }
      e.divideScalar(len);
      // Convexa (el segon vessant baixa des de l'aresta) i per damunt dels dos: carener o llima.
      if (toC.subVectors(f2.centroid, a).dot(f1.n) > -0.01) {
        continue;
      }
      const up = f1.n.clone().add(f2.n).normalize();
      // Les llimes, pendent avall: el cap ample de cada teula cavalca la de sota.
      const dir = e.y > 0 ? e.clone().negate() : e.clone();
      const top = e.y > 0 ? b : a;
      const n = Math.max(1, Math.round(len / RIDGE_STEP_M));
      const step = len / n;
      const color = f1.color.clone().add(f2.color).multiplyScalar(0.5);
      for (let i = 0; i < n; i++) {
        vP.copy(top)
          .addScaledVector(dir, i * step - 0.03)
          .addScaledVector(up, 0.02 - SINK_M * 0.5);
        const m = tileMatrix(vP, dir, up, 0);
        builders.ridge.push(m, tileTone(color, vP.x, vP.z, tone), f1.house);
      }
    }
  }
  return { canal: builders.canal.build(), cover: builders.cover.build(), ridge: builders.ridge.build() };
}

export class RoofEdgeTiles {
  readonly group = new THREE.Group();
  private readonly data: Record<TileKind, Instances>;
  private readonly meshes: Record<TileKind, THREE.InstancedMesh>;
  private rangeM = 80;
  private enabled = true;
  private lastAt = new THREE.Vector2(Infinity, Infinity);

  constructor(roofMeshes: THREE.Mesh[], material: THREE.Material) {
    const faces = collectFaces(roofMeshes);
    this.data = buildInstances(faces);
    const geoms: Record<TileKind, THREE.BufferGeometry> = {
      canal: tileGeometry(false, T.canalR, T.canalR * 0.92, T.lengthM + 0.05, 6),
      cover: tileGeometry(true, T.coverR0, T.coverR1, T.lengthM, 6),
      ridge: tileGeometry(true, 0.11, 0.13, RIDGE_LEN_M, 7),
    };
    this.group.name = "prop_roof_edge_tiles";
    this.meshes = {} as Record<TileKind, THREE.InstancedMesh>;
    for (const kind of KINDS) {
      const d = this.data[kind];
      const capacity = Math.max(1, d.count);
      const mesh = new THREE.InstancedMesh(geoms[kind], material, capacity);
      mesh.name = `prop_roof_edge_${kind}`;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      // Per amagar la casa on és la càmera (installHouseHide llegeix l'atribut `houseId`).
      const house = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
      house.setUsage(THREE.DynamicDrawUsage);
      geoms[kind].setAttribute("houseId", house);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.meshes[kind] = mesh;
      this.group.add(mesh);
    }
    const total = KINDS.reduce((s, k) => s + this.data[k].count, 0);
    console.info(
      `[teulades] ${total} teules de vora (${this.data.canal.count} canals, ${this.data.cover.count} cobertores, ` +
        `${this.data.ridge.count} de carener) de ${faces.length} triangles de vessant`,
    );
  }

  /** Fins on es dibuixen (m). */
  setRange(m: number): void {
    if (m !== this.rangeM) {
      this.rangeM = m;
      this.lastAt.set(Infinity, Infinity);
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    this.group.visible = on;
    this.lastAt.set(Infinity, Infinity);
  }

  setCastShadow(on: boolean): void {
    for (const kind of KINDS) {
      this.meshes[kind].castShadow = on;
    }
  }

  /** Tria les teules de prop de la càmera, si s'ha mogut prou. */
  update(camera: THREE.Vector3): void {
    if (!this.enabled) {
      return;
    }
    if (Math.hypot(camera.x - this.lastAt.x, camera.z - this.lastAt.y) < REFRESH_M) {
      return;
    }
    this.lastAt.set(camera.x, camera.z);
    const r = this.rangeM;
    const r2 = r * r;
    const c0x = Math.floor((camera.x - r) / CELL_M);
    const c1x = Math.floor((camera.x + r) / CELL_M);
    const c0z = Math.floor((camera.z - r) / CELL_M);
    const c1z = Math.floor((camera.z + r) / CELL_M);
    for (const kind of KINDS) {
      const d = this.data[kind];
      const mesh = this.meshes[kind];
      const mDst = mesh.instanceMatrix.array as Float32Array;
      const cDst = mesh.instanceColor!.array as Float32Array;
      const houseAttr = mesh.geometry.getAttribute("houseId") as THREE.InstancedBufferAttribute;
      const hDst = houseAttr.array as Float32Array;
      let n = 0;
      for (let cx = c0x; cx <= c1x; cx++) {
        for (let cz = c0z; cz <= c1z; cz++) {
          const list = d.cells.get(`${cx},${cz}`);
          if (!list) {
            continue;
          }
          for (const i of list) {
            const dx = d.x[i] - camera.x;
            const dz = d.z[i] - camera.z;
            if (dx * dx + dz * dz > r2) {
              continue;
            }
            mDst.set(d.matrix.subarray(i * 16, i * 16 + 16), n * 16);
            cDst[n * 3] = d.color[i * 3];
            cDst[n * 3 + 1] = d.color[i * 3 + 1];
            cDst[n * 3 + 2] = d.color[i * 3 + 2];
            hDst[n] = d.house[i];
            n++;
          }
        }
      }
      mesh.count = n;
      for (const attr of [mesh.instanceMatrix, mesh.instanceColor!, houseAttr]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, n * attr.itemSize);
        attr.needsUpdate = true;
      }
    }
  }
}
