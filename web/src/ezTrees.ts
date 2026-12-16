// Arbres d'ez-tree: variants generades fora de línia (web/scripts/gen-eztree.mjs) i dibuixades amb
// instàncies. Cada quad de fulla és un ram sencer amb la textura d'aquí (canvas), no una sola fulla:
// així la copa queda plena amb pocs triangles. Els fan servir els frondosos i fruiters del mapa de
// vegetació (vegetation.ts) i, a prop del cotxe, els de l'ortofoto (main.ts).

import * as THREE from "three";

export type EzKind = "frondos" | "fruiter" | "chopo" | "figuera" | "arbust" | "herba";

type Packed = { p: number[]; n: number[]; uv: number[]; i: number[] };
type EzFile = Partial<Record<EzKind, { tris: string; wood: Packed; leaf: Packed }[]>>;
type Variant = { wood: THREE.BufferGeometry; leaf: THREE.BufferGeometry };

/** On va cada arbre. L'alçada i el radi de copa són en metres; `tint` és el color de les fulles. */
export type EzPlace = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  height: number;
  radius: number;
  tint: THREE.Color;
};

const variants: Partial<Record<EzKind, Variant[]>> = {};

function geometry(g: Packed): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(g.p, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(g.n, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(g.uv, 2));
  geo.setIndex(g.i);
  geo.computeBoundingSphere();
  return geo;
}

/** Ram de fulles: el·lipses grises (el color el posa cada instància), més denses al centre. */
function clusterTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  let seed = 29;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  // El quad d'ez-tree surt de la branca per la vora de baix (v = 0): el ram s'hi enganxa.
  for (let n = 0; n < 170; n++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * 0.46;
    const x = size * (0.5 + Math.cos(a) * r);
    const y = size * (0.48 + Math.sin(a) * r * 0.92);
    const l = 110 + rnd() * 120;
    ctx.fillStyle = `rgb(${l},${l},${l * 0.9})`;
    ctx.beginPath();
    ctx.ellipse(x, y, 9 + rnd() * 9, 4.5 + rnd() * 4, rnd() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  return tex;
}

let leafMat: THREE.MeshStandardMaterial | null = null;

/**
 * Vent. Dos moviments, el mateix per a la fusta i les fulles (si no, la copa se separa del tronc):
 * - un balanceig de tota la capçada, zero al peu i màxim a dalt (`y` de la geometria, que fa 1);
 * - un frec de cada ram (`uv.y`), només a les fulles.
 * L'amplitud del balanceig creix amb el quadrat de l'alçada. Un arbre de `WIND_REF_H_M` es mou
 * `WIND_BEND_M`; un chopo de 22 m, uns 5 m a la capçada, i un de 26 m encara més. `uWind*` a 0
 * és l'opció «Vent a les fulles» apagada. El sentit és el del vent dels núvols (`CLOUD_WIND` de sky.ts).
 */
const WIND_AMP_M = 0.22;
const WIND_BEND_M = 0.4;
const WIND_REF_H_M = 6;
const windUniforms = {
  uTime: { value: 0 },
  uWindAmp: { value: WIND_AMP_M },
  uWindBend: { value: WIND_BEND_M },
  uWindDir: { value: new THREE.Vector2(0.0022, 0.0009).normalize() },
};

/** Encén o apaga el vent. No recompila el shader: amb l'amplitud a zero l'arbre queda quiet. */
export function setLeafWind(enabled: boolean): void {
  windUniforms.uWindAmp.value = enabled ? WIND_AMP_M : 0;
  windUniforms.uWindBend.value = enabled ? WIND_BEND_M : 0;
}

/** Temps en segons. El crida el bucle del joc; les còpies del material comparteixen l'uniforme. */
export function updateLeafWind(time: number): void {
  windUniforms.uTime.value = time;
}

/**
 * Desplaçament al vertex shader. Cal conservar `instanceMatrix`: el d'ez-tree no ho fa.
 * `leaf` hi afegeix el frec de cada ram; la fusta només es balanceja, amb la mateixa fase.
 */
function installWind(mat: THREE.Material, leaf: boolean): void {
  const ref = WIND_REF_H_M.toFixed(1);
  const flutter = leaf
    ? `
        float gust = 0.45 * sin(uTime * 1.3 + phase)
          + 0.35 * sin(uTime * 2.6 + phase * 1.3)
          + 0.20 * sin(uTime * 5.2 + phase * 0.6);
        sway += uv.y * uWindAmp * gust * tall;
      `
    : "";
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindAmp = windUniforms.uWindAmp;
    shader.uniforms.uWindBend = windUniforms.uWindBend;
    shader.uniforms.uWindDir = windUniforms.uWindDir;
    shader.vertexShader =
      "uniform float uTime;\nuniform float uWindAmp;\nuniform float uWindBend;\nuniform vec2 uWindDir;\n" +
      shader.vertexShader.replace(
        "#include <project_vertex>",
        /* glsl */ `
        vec4 mvPosition = vec4(transformed, 1.0);
        float h01 = clamp(transformed.y, 0.0, 1.0);
        #ifdef USE_BATCHING
          mvPosition = batchingMatrix * mvPosition;
        #endif
        #ifdef USE_INSTANCING
          mvPosition = instanceMatrix * mvPosition;
        #endif
        vec4 worldPos = modelMatrix * mvPosition;
        float treeH = ${ref};
        vec2 baseXZ = worldPos.xz;
        #ifdef USE_INSTANCING
          treeH = length(instanceMatrix[1].xyz);
          baseXZ = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
        #endif
        float phase = baseXZ.x * 0.07 + baseXZ.y * 0.05;
        float tall = treeH / ${ref};
        float rock = 0.7 * sin(uTime * 0.75 + phase) + 0.3 * sin(uTime * 1.5 + phase * 1.2);
        float sway = h01 * h01 * uWindBend * rock * tall * tall;
        ${flutter}
        worldPos.x += uWindDir.x * sway;
        worldPos.y += sway * 0.08;
        worldPos.z += uWindDir.y * sway;
        mvPosition = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPosition;
        `,
      );
  };
}

/** Fusta amb el mateix balanceig que les fulles. El material original el fan servir els arbres de cartró. */
const woodWind = new WeakMap<THREE.Material, THREE.Material>();

function swayingWood(bark: THREE.Material): THREE.Material {
  let mat = woodWind.get(bark);
  if (!mat) {
    mat = bark.clone();
    installWind(mat, false);
    woodWind.set(bark, mat);
  }
  return mat;
}

let leafDepth: THREE.MeshDepthMaterial | null = null;
let woodDepth: THREE.MeshDepthMaterial | null = null;

/** Ombra amb el mateix balanceig. Sense això, la copa es mou i l'ombra es queda. */
function windDepth(leaf: boolean): THREE.MeshDepthMaterial {
  if (leaf) {
    if (!leafDepth) {
      leafDepth = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
        map: leafMaterial().map,
        alphaTest: LEAF_ALPHA_TEST,
        side: THREE.DoubleSide,
      });
      installWind(leafDepth, true);
    }
    return leafDepth;
  }
  if (!woodDepth) {
    woodDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    installWind(woodDepth, false);
  }
  return woodDepth;
}

/** Marca dels materials de fulla (també de les còpies del fos de cada zona): `setLeafHash` les troba. */
export const LEAF_TAG = "ezLeaf";
const LEAF_ALPHA_TEST = 0.45;
let leafHash = false;

/**
 * Fulles amb alfa «hash» (opció Gràfics): cada píxel es pinta amb la probabilitat de la seva alfa.
 * De lluny, els mipmaps fan la mitjana de fulles i forats, i amb un llindar fix la copa es tornava
 * opaca; amb el hash hi passa tanta llum com forats té. Fa una mica de gra. L'`alphaTest` mínim que
 * queda fa que l'ombra continuï retallant els rams (el mapa d'ombres només retalla amb alphaTest > 0).
 */
export function applyLeafAlpha(mat: THREE.Material, hashed: boolean, cut = LEAF_ALPHA_TEST): void {
  if (mat.alphaHash === hashed) {
    return;
  }
  mat.alphaHash = hashed;
  mat.alphaTest = hashed ? 0.02 : cut;
  mat.needsUpdate = true;
}

/** Materials de fulla de base (el d'ez-tree i el dels impostors): els que es clonen per a cada zona. */
const leafMaterials = new Set<THREE.Material>();

/** Apunta un material de fulla de base i li posa el mode d'alfa actual. `userData[LEAF_TAG]` = llindar. */
export function registerLeafMaterial(mat: THREE.Material, cut: number): void {
  mat.userData[LEAF_TAG] = cut;
  leafMaterials.add(mat);
  applyLeafAlpha(mat, leafHash, cut);
}

/** Canvia el mode dels materials de base; les còpies que ja són a l'escena les canvia main.ts. */
export function setLeafHash(hashed: boolean): void {
  leafHash = hashed;
  for (const mat of leafMaterials) {
    applyLeafAlpha(mat, hashed, mat.userData[LEAF_TAG] as number);
  }
}

function leafMaterial(): THREE.MeshStandardMaterial {
  if (!leafMat) {
    leafMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: clusterTexture(),
      alphaTest: LEAF_ALPHA_TEST,
      side: THREE.DoubleSide,
      roughness: 0.85,
    });
    registerLeafMaterial(leafMat, LEAF_ALPHA_TEST);
    installWind(leafMat, true);
  }
  return leafMat;
}

/** Carrega les variants. Sense el fitxer, `hasEzTrees` és fals i es fan els arbres de sempre. */
export async function loadEzTrees(cacheKey: string): Promise<void> {
  const res = await fetch(`/eztree/trees.json?${cacheKey}`);
  if (!res.ok) {
    console.warn("[ez-tree] no hi ha public/eztree/trees.json (node scripts/gen-eztree.mjs)");
    return;
  }
  const data = (await res.json()) as EzFile;
  for (const kind of Object.keys(data) as EzKind[]) {
    const list = data[kind];
    if (!list?.length) {
      continue;
    }
    variants[kind] = list.map((v) => ({ wood: geometry(v.wood), leaf: geometry(v.leaf) }));
    console.info(`[ez-tree] ${kind}: ${list.length} variants de ${list[0].tris} triangles (branques+fulles)`);
  }
}

export function hasEzTrees(kind: EzKind): boolean {
  return !!variants[kind]?.length;
}

/** Geometria de les variants (per fer-ne els impostors, impostors.ts). */
export function ezVariants(kind: EzKind): readonly Variant[] {
  return variants[kind] ?? [];
}

/** Textura dels rams (grisa): la mateixa per al model 3D i per a la foto de l'impostor. */
export function ezLeafTexture(): THREE.Texture {
  return leafMaterial().map!;
}

/** Variant de l'arbre que hi ha a (x, z): l'impostor de lluny fa servir la mateixa que el 3D de prop. */
export function ezVariantIndex(x: number, z: number, n: number): number {
  return Math.abs(Math.floor(x * 13.7 + z * 5.3)) % n;
}

/** Variant de cada arbre: fixa per a cada lloc, perquè no canviï en tornar a construir la zona. */
function variantOf(p: EzPlace, n: number): number {
  return ezVariantIndex(p.x, p.z, n);
}

/** Una malla de fusta i una de fulles per variant, amb una instància per arbre. */
export function buildEzTrees(kind: EzKind, places: EzPlace[], barkMat: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  const list = variants[kind];
  if (!list?.length || !places.length) {
    return group;
  }
  const byVariant: EzPlace[][] = list.map(() => []);
  for (const p of places) {
    byVariant[variantOf(p, list.length)].push(p);
  }
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  byVariant.forEach((trees, v) => {
    if (!trees.length) {
      return;
    }
    const wood = new THREE.InstancedMesh(list[v].wood, swayingWood(barkMat), trees.length);
    const leaf = new THREE.InstancedMesh(list[v].leaf, leafMaterial(), trees.length);
    wood.customDepthMaterial = windDepth(false);
    leaf.customDepthMaterial = windDepth(true);
    trees.forEach((p, i) => {
      quat.setFromAxisAngle(up, p.yaw);
      m.compose(pos.set(p.x, p.y, p.z), quat, scale.set(p.radius, p.height, p.radius));
      wood.setMatrixAt(i, m);
      leaf.setMatrixAt(i, m);
      leaf.setColorAt(i, p.tint);
    });
    for (const mesh of [wood, leaf]) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) {
        mesh.instanceColor.needsUpdate = true;
      }
      mesh.computeBoundingSphere();
      // El balanceig d'un chopo alt surt uns quants metres de l'esfera de la geometria.
      if (mesh.boundingSphere) {
        mesh.boundingSphere.radius += 8;
      }
      group.add(mesh);
    }
    // La fusta continua fent ombra; les fulles (alfa retallat) només quan hi ha marge de fotograma.
    leaf.userData.foliageCast = true;
  });
  return group;
}
