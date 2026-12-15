// Camps conreats del SIGPAC (fields.json, de tools/mapgen/fields.py).
//
// - Terra: un ràster de 2048² (1,3 m/px) diu, a cada punt del mapa, la classe del camp, el sentit
//   dels solcs, una llavor i si és de regadiu. El shader del terreny (injectFieldShader) hi pinta la
//   superfície de cada cultiu en coordenades del món, amb relleu, i de l'ortofoto només en guarda
//   les clapes clares i fosques.
// - Blat de moro: cada camp és un bloc (sostre de fulles i paret de canyes, enretirat de la vora), que
//   es veu de lluny sense milers de plantes; a prop de la càmera, mates de debò a la franja de fora.
// - Rostolls embalats: bales rodones de palla escampades per les passades de la cosetxadora.

import * as THREE from "three";
import { buildMaizePlants } from "./vegetation";

/** Ordre de `CLASSES` de fields.py: l'índex és el que llegeix el shader. */
export const FIELD_CLASS = {
  panis: 0,
  cereal: 1,
  lleguminosa: 2,
  alfals: 3,
  patata: 4,
  guaret: 5,
  prat: 6,
  girasol: 7,
} as const;

type FieldRecord = { c: number; irr: number; a: number; s: number; p: number[]; h: number[][]; pi?: number[][] };
type FieldsFile = { classes: string[]; fields: FieldRecord[] };

const MAP_RES = 2048;
/** Alçada del blat de moro de juliol (el sostre del bloc), com les mates de vegetation.ts. */
const MAIZE_H = 2.2;
/** Mida de cel·la de les mates de la vora i radi fins on es fan (m). */
export const MAIZE_CELL_M = 40;
export const MAIZE_NEAR_M = 55;

const emptyMap = new THREE.DataTexture(new Uint8Array(4), 1, 1);
emptyMap.needsUpdate = true;

/** Uniforms del shader del terreny: es comparteixen, així el shader es pot compilar abans que arribi el fitxer. */
export const fieldUniforms = {
  uFieldMap: { value: emptyMap as THREE.Texture },
  uFieldHalf: { value: 350 },
  uHasFields: { value: 0 },
};

let fields: FieldRecord[] = [];
let raster: Uint8Array<ArrayBuffer> | null = null;
let half = 350;

/** Carrega fields.json i en fa el ràster. Sense fitxer, el terreny es queda amb l'ortofoto. */
export async function loadFields(url: string, sizeM: number): Promise<void> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      return;
    }
    const data = (await res.json()) as FieldsFile;
    fields = data.fields ?? [];
  } catch {
    return;
  }
  half = sizeM / 2;
  raster = rasterize(fields, sizeM);
  const tex = new THREE.DataTexture(raster, MAP_RES, MAP_RES);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  fieldUniforms.uFieldMap.value = tex;
  fieldUniforms.uFieldHalf.value = half;
  fieldUniforms.uHasFields.value = 1;
  console.info(`[camps] ${fields.length} camps del SIGPAC`);
}

/** Omple cada polígon (amb forats, parell-senar) sense antialiàsing: un píxel és d'un sol camp.
 * Fila r ↔ z = half − (r + 0,5)·mida/N, com la v del shader. */
function rasterize(list: FieldRecord[], sizeM: number): Uint8Array<ArrayBuffer> {
  const n = MAP_RES;
  const out = new Uint8Array(n * n * 4);
  const px = sizeM / n;
  for (const f of list) {
    const rings = [f.p, ...f.h];
    let zMin = Infinity;
    let zMax = -Infinity;
    for (let i = 1; i < f.p.length; i += 2) {
      zMin = Math.min(zMin, f.p[i]);
      zMax = Math.max(zMax, f.p[i]);
    }
    const r0 = Math.max(0, Math.floor((sizeM / 2 - zMax) / px));
    const r1 = Math.min(n - 1, Math.ceil((sizeM / 2 - zMin) / px));
    const g = Math.round((f.a / Math.PI) * 255);
    const b = Math.round(f.s * 255);
    const xs: number[] = [];
    for (let r = r0; r <= r1; r++) {
      const z = sizeM / 2 - (r + 0.5) * px;
      xs.length = 0;
      for (const ring of rings) {
        const m = ring.length / 2;
        for (let i = 0; i < m; i++) {
          const j = (i + 1) % m;
          const z1 = ring[i * 2 + 1];
          const z2 = ring[j * 2 + 1];
          if (z1 > z === z2 > z) {
            continue;
          }
          const x1 = ring[i * 2];
          const x2 = ring[j * 2];
          xs.push(x1 + ((z - z1) / (z2 - z1)) * (x2 - x1));
        }
      }
      xs.sort((a, c) => a - c);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] + sizeM / 2) / px - 0.5));
        const c1 = Math.min(n - 1, Math.floor((xs[k + 1] + sizeM / 2) / px - 0.5));
        for (let c = c0; c <= c1; c++) {
          const o = (r * n + c) * 4;
          out[o] = f.c + 1;
          out[o + 1] = g;
          out[o + 2] = b;
          out[o + 3] = f.irr ? 255 : 0;
        }
      }
    }
  }
  return out;
}

/** Classe del camp a (x, z) del món (FIELD_CLASS), o -1 fora de cap camp. */
export function fieldClassAt(x: number, z: number): number {
  if (!raster) {
    return -1;
  }
  const size = half * 2;
  const c = Math.floor(((x + half) / size) * MAP_RES);
  const r = Math.floor(((half - z) / size) * MAP_RES);
  if (c < 0 || r < 0 || c >= MAP_RES || r >= MAP_RES) {
    return -1;
  }
  return raster[(r * MAP_RES + c) * 4] - 1;
}

function fieldSeedAt(x: number, z: number): number {
  const size = half * 2;
  const c = Math.floor(((x + half) / size) * MAP_RES);
  const r = Math.floor(((half - z) / size) * MAP_RES);
  if (!raster || c < 0 || r < 0 || c >= MAP_RES || r >= MAP_RES) {
    return -1;
  }
  return raster[(r * MAP_RES + c) * 4 + 2];
}

// --- Terra -----------------------------------------------------------------------------------

const FIELD_PARS = /* glsl */ `
uniform sampler2D uFieldMap;
uniform float uFieldHalf;
uniform float uHasFields;
vec2 gFdH = vec2(0.0);
float fdHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fdNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(fdHash(i), fdHash(i + vec2(1.0, 0.0)), u.x),
             mix(fdHash(i + vec2(0.0, 1.0)), fdHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fdFbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int k = 0; k < 4; k++) { v += a * fdNoise(p); p *= 2.03; a *= 0.5; }
  return v;
}
// Franja d'amplada w (fracció del període) centrada a cada període; quan el període és més petit
// que un parell de píxels es fon en la seva mitjana (sense moaré).
float fdStripe(float c, float period, float w) {
  float fw = fwidth(c) / period;
  float s = 1.0 - smoothstep(w * 0.5 - fw, w * 0.5 + fw, abs(fract(c / period) - 0.5));
  return mix(s, w, smoothstep(0.25, 0.6, fw));
}
// Perfil de solc (cosinus 0–1), amb el mateix esvaïment.
float fdRidge(float c, float period) {
  float fw = fwidth(c) / period;
  return mix(0.5 + 0.5 * cos(6.2831853 * c / period), 0.5, smoothstep(0.2, 0.5, fw));
}
`;

const FIELD_COLOR = /* glsl */ `
{
  vec2 fp = vAbrWorld.xz;
  float fdHgt = 0.0;
  if (uHasFields > 0.5) {
    // La vora del camp no va a regle: es mira el ràster en un punt mogut fins a ±0,7 m.
    vec2 q = fp + (vec2(fdNoise(fp * 0.9), fdNoise(fp * 0.9 + 17.3)) - 0.5) * 1.4;
    ivec2 sz = textureSize(uFieldMap, 0);
    vec2 uvF = vec2(q.x + uFieldHalf, uFieldHalf - q.y) / (2.0 * uFieldHalf);
    ivec2 ij = clamp(ivec2(floor(uvF * vec2(sz))), ivec2(0), sz - 1);
    vec4 fd = texelFetch(uFieldMap, ij, 0);
    int cls = int(fd.r * 255.0 + 0.5) - 1;
    if (cls >= 0) {
      // A tocar de la vora (un veí d'un altre camp o de fora), el camp es fon amb l'ortofoto: el marge.
      float same = 0.0;
      for (int k = 0; k < 4; k++) {
        ivec2 o = k == 0 ? ivec2(1, 0) : k == 1 ? ivec2(-1, 0) : k == 2 ? ivec2(0, 1) : ivec2(0, -1);
        vec4 nb = texelFetch(uFieldMap, clamp(ij + o, ivec2(0), sz - 1), 0);
        same += step(abs(nb.r - fd.r) + abs(nb.b - fd.b), 0.002);
      }
      float mask = 0.35 + 0.1625 * same;
      float ang = fd.g * 3.14159265;
      vec2 dir = vec2(cos(ang), sin(ang));
      float along = dot(fp, dir);
      float across = dot(fp, vec2(-dir.y, dir.x));
      float seed = fd.b;
      float irr = fd.a;
      float big = fdFbm(fp * 0.045 + seed * 31.0);
      float mid = fdFbm(fp * 0.35 + seed * 13.0);
      float fine = fdNoise(fp * 5.0);
      vec3 col = vec3(0.3);
      if (cls == 0) {
        // Blat de moro: fileres de 75 cm, gairebé tancades (el bloc del camp ho tapa quasi tot).
        float row = fdRidge(across, 0.75);
        col = mix(vec3(0.15, 0.1, 0.06), mix(vec3(0.045, 0.1, 0.022), vec3(0.085, 0.14, 0.04), mid), 0.72 + 0.28 * row);
        fdHgt = row * 0.08;
      } else if (cls == 1 || cls == 2) {
        // Rostoll: les fileres de la sembradora (17 cm) i, a cada passada de la cosetxadora (6–8 m),
        // el cordó de palla al mig. Si la palla ja s'ha embalat (mig camps), només hi queden les bales.
        bool legume = cls == 2;
        vec3 straw = legume ? vec3(0.36, 0.28, 0.17) : vec3(0.56, 0.42, 0.19);
        vec3 dark = legume ? vec3(0.24, 0.18, 0.11) : vec3(0.38, 0.28, 0.13);
        straw *= 1.0 + (seed - 0.5) * 0.14;
        float pass = 6.0 + floor(seed * 3.0);
        float sw = abs(fract(across / pass + seed) - 0.5);
        float windrow = (1.0 - smoothstep(0.07, 0.12, sw)) * step(seed, 0.5);
        windrow *= 0.55 + 0.45 * fdNoise(vec2(along * 0.35, across * 1.3));
        float drill = fdStripe(across, 0.17, 0.4);
        // Rodades de la cosetxadora a banda i banda de la passada.
        float track = (1.0 - smoothstep(0.015, 0.04, abs(sw - 0.33))) * 0.6;
        col = mix(dark, straw, 0.5 + 0.25 * drill + 0.25 * mid);
        col *= 1.0 - track * 0.18;
        col = mix(col, straw * 1.2 + vec3(0.03, 0.025, 0.0), windrow * 0.85);
        col = mix(col, vec3(0.3, 0.22, 0.13), smoothstep(0.6, 0.78, big) * 0.45);
        col *= 0.9 + 0.2 * fine;
        fdHgt = windrow * 0.14 + drill * 0.025;
      } else if (cls == 3) {
        // Alfals: verd dens, i les franges de la segadora (~2,8 m) alternes de to.
        // Al juliol se sega per talls: franges de ~22 m ja segades, amb el rebrot curt i groguenc.
        vec3 g = mix(vec3(0.14, 0.17, 0.06), vec3(0.1, 0.16, 0.05), irr);
        float strip = smoothstep(0.4, 0.6, fract(across / 5.6 + seed));
        float cut = smoothstep(0.47, 0.53, fract(across / 45.0 + seed));
        g = mix(g, vec3(0.2, 0.19, 0.08), cut * 0.75);
        col = g * (0.82 + 0.36 * mid) * (0.88 + 0.24 * strip) * (0.82 + 0.36 * fine);
        fdHgt = fine * 0.04 * (1.0 - cut * 0.6);
      } else if (cls == 4) {
        // Patata: cavallons de 75 cm amb una mata cada ~35 cm, que gairebé tanca; al solc es veu la
        // terra. A clapes la mata ja grogueja (juliol) o hi falta.
        float ridge = fdRidge(across, 0.75);
        float lump = fdNoise(vec2(along * 2.9, across * 1.4) + seed * 7.0);
        float cover = smoothstep(0.35, 0.75, ridge * 0.55 + lump * 0.45 + (mid - 0.5) * 0.7);
        vec3 leaf = mix(vec3(0.085, 0.13, 0.045), vec3(0.16, 0.15, 0.06), smoothstep(0.55, 0.75, big));
        leaf *= 0.7 + 0.5 * lump * fine + 0.2 * fine;
        col = mix(vec3(0.31, 0.23, 0.15) * (0.85 + 0.3 * fine), leaf, cover);
        fdHgt = ridge * 0.1 + cover * lump * 0.06;
      } else if (cls == 5) {
        // Guaret: terra llaurada amb solcs de 40 cm, terrossos i herba seca a clapes.
        float furrow = fdRidge(across, 0.4);
        float clod = fdNoise(fp * 4.0);
        col = mix(vec3(0.3, 0.22, 0.14), vec3(0.21, 0.15, 0.095), mid) * (0.84 + 0.32 * furrow) * (0.88 + 0.24 * clod);
        float weed = smoothstep(0.6, 0.74, fdFbm(fp * 1.3 + seed * 5.0));
        col = mix(col, vec3(0.24, 0.22, 0.09), weed * 0.7);
        fdHgt = furrow * 0.11 + clod * 0.03;
      } else if (cls == 6) {
        // Prat: herba de pastura, clapejada.
        col = mix(vec3(0.17, 0.17, 0.06), vec3(0.08, 0.14, 0.04), mid) * (0.85 + 0.3 * fine);
        fdHgt = fine * 0.03;
      } else {
        // Gira-sol: fileres de 70 cm i els caps grocs.
        float row = fdRidge(across, 0.7);
        col = mix(vec3(0.2, 0.15, 0.09), vec3(0.07, 0.13, 0.035), 0.6 + 0.4 * row);
        float head = step(0.78, fdNoise(fp * 3.2)) * row;
        col = mix(col, vec3(0.72, 0.48, 0.03), head * 0.8);
        fdHgt = row * 0.06;
      }
      // De l'ortofoto només les clapes: la lluminositat de la foto respecte de la seva mitjana a ~10 m.
      #ifdef USE_MAP
      vec2 uvO = vec2(fp.x, -fp.y) / (2.0 * uHalfFull) + 0.5;
      float lS = dot(texture2D(map, uvO).rgb, vec3(0.3333));
      float lB = dot(textureLod(map, uvO, 4.0).rgb, vec3(0.3333));
      col *= clamp(pow((lS + 0.03) / (lB + 0.03), 0.6), 0.78, 1.22);
      #endif
      diffuseColor.rgb = mix(diffuseColor.rgb, col, mask);
      fdHgt *= mask;
    }
  }
  gFdH = vec2(dFdx(fdHgt), dFdy(fdHgt));
}
`;

const FIELD_NORMAL = /* glsl */ `
{
  // perturbNormalArb de three (bumpmap_pars_fragment): solcs, cavallons i cordons de palla.
  vec3 fdSx = dFdx(-vViewPosition), fdSy = dFdy(-vViewPosition);
  vec3 fdR1 = cross(fdSy, normal), fdR2 = cross(normal, fdSx);
  float fdDet = dot(fdSx, fdR1);
  vec3 fdGrad = sign(fdDet) * (gFdH.x * fdR1 + gFdH.y * fdR2);
  normal = normalize(abs(fdDet) * normal - fdGrad);
}
`;

/** Afegeix els camps al shader del terreny. Va després d'injectOrthoShader (en fa servir `vAbrWorld`,
 * `map` i `uHalfFull`). */
export function injectFieldShader(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, fieldUniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n${FIELD_PARS}`)
    .replace("#include <color_fragment>", `#include <color_fragment>\n${FIELD_COLOR}`)
    .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${FIELD_NORMAL}`);
}

// --- Blat de moro i bales ----------------------------------------------------------------------

type GroundY = (x: number, z: number) => number | null;

/** Alçada del terra amb memòria a 1 m: les mates i els blocs en demanen milers de punts veïns. */
function memoGround(groundY: GroundY): (x: number, z: number) => number {
  const memo = new Map<number, number>();
  return (x, z) => {
    const k = Math.round(x) * 100003 + Math.round(z);
    let y = memo.get(k);
    if (y === undefined) {
      y = groundY(Math.round(x), Math.round(z)) ?? 0;
      memo.set(k, y);
    }
    return y;
  };
}

function rng(seed: number): () => number {
  let a = Math.floor(seed * 4294967295) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Punts del contorn cada `step` m (anell pla [x, z, x, z…], tancat implícitament). */
function densify(ring: number[], step: number): [number, number][] {
  const out: [number, number][] = [];
  const m = ring.length / 2;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const x1 = ring[i * 2];
    const z1 = ring[i * 2 + 1];
    const dx = ring[j * 2] - x1;
    const dz = ring[j * 2 + 1] - z1;
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / step));
    for (let k = 0; k < n; k++) {
      out.push([x1 + (dx * k) / n, z1 + (dz * k) / n]);
    }
  }
  return out;
}

/** Àrea amb signe al pla (x, z): positiva si l'anell va en sentit antihorari amb x a la dreta i z amunt. */
function signedArea(pts: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % pts.length];
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
}

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, r: () => number) => void, srgb = true): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  draw(ctx, rng(0.37));
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Soroll de valor 2D (0–1) per a la variació del blat de moro: clapes més altes i més baixes. */
function vnoise(x: number, z: number): number {
  const h = (i: number, j: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const i = Math.floor(x);
  const j = Math.floor(z);
  const fx = x - i;
  const fz = z - j;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = h(i, j) + (h(i + 1, j) - h(i, j)) * ux;
  const b = h(i, j + 1) + (h(i + 1, j + 1) - h(i, j + 1)) * ux;
  return a + (b - a) * uz;
}

/** Alçada del blat de moro a (x, z), en fracció de MAIZE_H: clapes de ~25 m (reg, sembra), mates de
 * ~4 m i el gra de cada planta. Les mates de prop, el sostre i la paret en fan servir la mateixa. */
function maizeHeight(x: number, z: number, seed: number): number {
  const big = vnoise(x / 25 + seed * 17, z / 25);
  const mid = vnoise(x / 4 + 31, z / 4 + seed * 9);
  const fine = vnoise(x / 1.1 + 7, z / 1.1);
  return 0.72 + 0.32 * big + 0.14 * (mid - 0.5) + 0.08 * (fine - 0.5);
}

function insideRing(ring: number[], x: number, z: number): boolean {
  let inside = false;
  const m = ring.length / 2;
  for (let i = 0, j = m - 1; i < m; j = i++) {
    const xi = ring[i * 2];
    const zi = ring[i * 2 + 1];
    const xj = ring[j * 2];
    const zj = ring[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** Paret del bloc: canyes de cada alçada i fulles que s'arquegen. El fons (l'ombra de dins) puja
 * fins a una línia irregular, i a trams hi ha forats on es veu la capa del darrere. 4 m d'ample per
 * l'alçada del blat de moro. */
function maizeWallTexture(): THREE.CanvasTexture {
  return canvasTexture(1024, (ctx, r) => {
    const w = 1024;
    const h = 512;
    ctx.canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    // Fons: fins a una vora de dalt que puja i baixa, i més clar o més fosc a trams.
    const tops: number[] = [];
    for (let x = 0; x <= w; x += 16) {
      tops.push(h * (0.22 + 0.22 * vnoise(x / 90, 3.1) + 0.08 * r()));
    }
    for (let k = 0; k < tops.length - 1; k++) {
      const shade = 0.75 + 0.5 * vnoise((k * 16) / 140, 8.3);
      const grad = ctx.createLinearGradient(0, tops[k], 0, h);
      grad.addColorStop(0, `rgba(${56 * shade},${80 * shade},${30 * shade},0.85)`);
      grad.addColorStop(0.15, `rgba(${48 * shade},${70 * shade},${26 * shade},1)`);
      grad.addColorStop(1, `rgba(${32 * shade},${44 * shade},${18 * shade},1)`);
      ctx.fillStyle = grad;
      ctx.fillRect(k * 16, tops[k], 17, h - tops[k]);
    }
    // Forats: s'hi veu la capa de darrere (o el cel, a dalt).
    for (let i = 0; i < 18; i++) {
      ctx.clearRect(r() * w, h * (0.25 + r() * 0.55), 6 + r() * 14, 20 + r() * 60);
    }
    // Canyes: cadascuna de la seva alçada, una mica tortes.
    for (let i = 0; i < 70; i++) {
      const x = r() * w;
      const top = h * (0.02 + r() * 0.3);
      const g = 0.8 + r() * 0.45;
      ctx.strokeStyle = `rgb(${125 * g},${145 * g},${72 * g})`;
      ctx.lineWidth = 3 + r() * 3;
      ctx.beginPath();
      ctx.moveTo(x, h);
      ctx.quadraticCurveTo(x + (r() - 0.5) * 14, (h + top) / 2, x + (r() - 0.5) * 18, top);
      ctx.stroke();
      if (r() < 0.8) {
        ctx.strokeStyle = `rgb(${200 + r() * 35},${172 + r() * 30},${105 + r() * 25})`;
        ctx.lineWidth = 2;
        for (let k = 0; k < 4; k++) {
          ctx.beginPath();
          ctx.moveTo(x, top);
          ctx.lineTo(x + (r() - 0.5) * 24, top - 8 - r() * 20);
          ctx.stroke();
        }
      }
    }
    // Fulles: verds de tota mena, algunes ja seques a baix.
    for (let i = 0; i < 620; i++) {
      const x = r() * w;
      const y = h * (0.1 + r() * 0.88);
      const len = 30 + r() * 70;
      const side = r() < 0.5 ? -1 : 1;
      const dry = y > h * 0.75 && r() < 0.25;
      const g = 95 + r() * 95;
      ctx.strokeStyle = dry ? `rgb(${g * 0.95},${g * 0.85},${g * 0.5})` : `rgb(${g * 0.6},${g},${g * 0.38})`;
      ctx.lineWidth = 4 + r() * 6;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + side * len * 0.6, y - len * (0.25 + r() * 0.4), x + side * len, y + len * (0.1 + r() * 0.3));
      ctx.stroke();
    }
  });
}

/** Sostre del bloc vist des de dalt: fulles, plomalls i buits foscos entre mates (3 m per repetició). */
function maizeTopTexture(): THREE.CanvasTexture {
  const tex = canvasTexture(512, (ctx, r) => {
    const w = 512;
    ctx.fillStyle = "rgb(58,82,30)";
    ctx.fillRect(0, 0, w, w);
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = `rgba(20,32,12,${0.25 + r() * 0.35})`;
      ctx.beginPath();
      ctx.arc(r() * w, r() * w, 6 + r() * 16, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 2000; i++) {
      const x = r() * w;
      const y = r() * w;
      const a = r() * Math.PI * 2;
      const len = 10 + r() * 30;
      const g = 95 + r() * 115;
      ctx.strokeStyle = `rgb(${g * 0.68},${g},${g * 0.4})`;
      ctx.lineWidth = 3 + r() * 4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + Math.cos(a + 0.6) * len * 0.6, y + Math.sin(a + 0.6) * len * 0.6, x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
    for (let i = 0; i < 300; i++) {
      ctx.fillStyle = `rgb(${200 + r() * 35},${176 + r() * 30},${110 + r() * 25})`;
      ctx.beginPath();
      ctx.arc(r() * w, r() * w, 2 + r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Desplaça un anell `d` m cap a dins (o cap a fora si és negatiu), vèrtex a vèrtex. */
function offsetRing(pts: [number, number][], d: number): [number, number][] {
  // Àrea positiva = antihorari al pla (x, z): (dz, −dx) apunta enfora.
  const inward = signedArea(pts) > 0 ? -1 : 1;
  return pts.map(([x, z], i) => {
    const [xa, za] = pts[(i + pts.length - 1) % pts.length];
    const [xb, zb] = pts[(i + 1) % pts.length];
    const dx = xb - xa;
    const dz = zb - za;
    const len = Math.hypot(dx, dz) || 1;
    return [x + (dz / len) * inward * d, z + (-dx / len) * inward * d];
  });
}

/** Bloc de cada camp de blat de moro:
 * - sostre: una graella de 2 m dins de l'anell interior, cada vèrtex a l'alçada del blat de moro
 *   d'aquell punt (maizeHeight) i amb el to de la clapa;
 * - paret: tres capes, a 0, 0,8 i 1,7 m cap a dins, cadascuna amb el capdamunt irregular i la
 *   textura desplaçada: es veu fondària i no un pla. */
function buildMaizeBlocks(ground: (x: number, z: number) => number): THREE.Group {
  const top: number[] = [];
  const topCol: number[] = [];
  const topIdx: number[] = [];
  const wall: number[] = [];
  const wallUv: number[] = [];
  const wallN: number[] = [];
  const wallIdx: number[] = [];
  const GRID = 2;
  for (const f of fields) {
    if (f.c !== FIELD_CLASS.panis || !f.pi) {
      continue;
    }
    for (const ring of f.pi) {
      // Sostre en graella: vèrtexs compartits per cel·la, i només les cel·les de dins de l'anell.
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (let i = 0; i < ring.length; i += 2) {
        minX = Math.min(minX, ring[i]);
        maxX = Math.max(maxX, ring[i]);
        minZ = Math.min(minZ, ring[i + 1]);
        maxZ = Math.max(maxZ, ring[i + 1]);
      }
      const nx = Math.ceil((maxX - minX) / GRID) + 1;
      const nz = Math.ceil((maxZ - minZ) / GRID) + 1;
      const vid = new Int32Array(nx * nz).fill(-1);
      const vertex = (i: number, j: number): number => {
        const k = j * nx + i;
        if (vid[k] < 0) {
          const x = minX + i * GRID;
          const z = minZ + j * GRID;
          const hh = maizeHeight(x, z, f.s);
          vid[k] = top.length / 3;
          top.push(x, ground(x, z) + MAIZE_H * hh, z);
          // Clapes més clares i més grogues on el blat de moro és més alt (ja treu el plomall).
          const t = Math.min(1, Math.max(0, (hh - 0.7) / 0.45));
          const v = 0.66 + 0.24 * t + 0.14 * (vnoise(x / 7, z / 7 + 5) - 0.5);
          topCol.push(v * (1 + 0.08 * t), v, v * (0.92 - 0.1 * t));
        }
        return vid[k];
      };
      for (let j = 0; j < nz - 1; j++) {
        for (let i = 0; i < nx - 1; i++) {
          const cx = minX + (i + 0.5) * GRID;
          const cz = minZ + (j + 0.5) * GRID;
          if (!insideRing(ring, cx, cz)) {
            continue;
          }
          const a = vertex(i, j);
          const b = vertex(i + 1, j);
          const c = vertex(i + 1, j + 1);
          const d = vertex(i, j + 1);
          topIdx.push(a, c, b, a, d, c);
        }
      }
      // Paret en tres capes.
      const base = densify(ring, 1.5);
      if (base.length < 3) {
        continue;
      }
      const out = signedArea(base) > 0 ? 1 : -1;
      [0, 0.8, 1.7].forEach((depth, layer) => {
        const pts = depth ? offsetRing(base, depth) : base;
        let u = layer * 1.37;
        for (let i = 0; i < pts.length; i++) {
          const [x1, z1] = pts[i];
          const [x2, z2] = pts[(i + 1) % pts.length];
          const len = Math.hypot(x2 - x1, z2 - z1);
          if (len < 0.05) {
            continue;
          }
          const nxw = ((z2 - z1) / len) * out;
          const nzw = (-(x2 - x1) / len) * out;
          // La capa de davant, més baixa i esparracada; les de darrere arriben al sostre.
          const lift = layer === 0 ? -0.25 : 0.1;
          const h1 = MAIZE_H * maizeHeight(x1, z1, f.s) + lift + (vnoise(x1 * 0.9 + layer * 3, z1 * 0.9) - 0.5) * 0.4;
          const h2 = MAIZE_H * maizeHeight(x2, z2, f.s) + lift + (vnoise(x2 * 0.9 + layer * 3, z2 * 0.9) - 0.5) * 0.4;
          const y1 = ground(x1, z1);
          const y2 = ground(x2, z2);
          const v = wall.length / 3;
          wall.push(x1, y1 - 0.15, z1, x2, y2 - 0.15, z2, x2, y2 + h2 + 0.3, z2, x1, y1 + h1 + 0.3, z1);
          wallUv.push(u / 4, 0, (u + len) / 4, 0, (u + len) / 4, 1, u / 4, 1);
          for (let k = 0; k < 4; k++) wallN.push(nxw, 0, nzw);
          wallIdx.push(v, v + 1, v + 2, v, v + 2, v + 3);
          u += len;
        }
      });
    }
  }
  const group = new THREE.Group();
  group.name = "fields-maize";
  if (top.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(top, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(topCol, 3));
    // UV del món (3 m per repetició).
    const uv: number[] = [];
    for (let i = 0; i < top.length; i += 3) {
      uv.push(top[i] / 3, top[i + 2] / 3);
    }
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(topIdx);
    g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ map: maizeTopTexture(), vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = "prop_fields_maize_top";
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  if (wall.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(wall, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(wallUv, 2));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(wallN, 3));
    g.setIndex(wallIdx);
    const mat = new THREE.MeshStandardMaterial({ map: maizeWallTexture(), alphaTest: 0.5, roughness: 0.85, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = "prop_fields_maize_wall";
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** Mates de la franja de fora dels camps de blat de moro (entre la vora i la paret del bloc),
 * agrupades en cel·les de MAIZE_CELL_M. Quatre fileres que segueixen la vora, sense anar a regle:
 * clapes de mates més baixes i més altes (les mateixes del sostre), mates que falten, algunes de
 * torçades i, a la filera de fora, plantes soltes que han nascut al marge. */
export function maizeEdgeCells(groundY: GroundY): { x: number; z: number; build: () => THREE.Object3D }[] {
  const ground = memoGround(groundY);
  type P = { x: number; z: number; yaw: number; s: number; hs: number; tilt: number };
  const cells = new Map<string, P[]>();
  const add = (p: P) => {
    const key = `${Math.floor(p.x / MAIZE_CELL_M)},${Math.floor(p.z / MAIZE_CELL_M)}`;
    const list = cells.get(key) ?? [];
    list.push(p);
    cells.set(key, list);
  };
  for (const f of fields) {
    if (f.c !== FIELD_CLASS.panis) {
      continue;
    }
    const r = rng(f.s + 0.53);
    const pts = densify(f.p, 0.7);
    const inward = signedArea(pts) > 0 ? -1 : 1;
    for (let i = 0; i < pts.length; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[(i + 1) % pts.length];
      const len = Math.hypot(x2 - x1, z2 - z1) || 1;
      const nx = ((z2 - z1) / len) * inward;
      const nz = (-(x2 - x1) / len) * inward;
      // Trams sense mates a la vora (~15 %): la sembradora gira o s'ha perdut.
      const gap = vnoise(x1 / 6 + f.s * 11, z1 / 6) < 0.18;
      for (let k = -1; k < 4; k++) {
        // La filera -1 són plantes soltes al marge; la 0, la de vora, a trossos.
        if (k === -1 && r() > 0.06) continue;
        if (k === 0 && (gap || r() < 0.2)) continue;
        if (k > 0 && r() < 0.08) continue;
        const d = 0.45 + k * 0.7 + (r() - 0.5) * 0.3;
        const along = (r() - 0.5) * 0.45;
        const x = x1 + nx * d + ((x2 - x1) / len) * along;
        const z = z1 + nz * d + ((z2 - z1) / len) * along;
        if (k >= 0 && fieldClassAt(x, z) !== FIELD_CLASS.panis) {
          continue;
        }
        // La vora creix menys (més sol i menys aigua) i cada planta té la seva alçada.
        const edge = k <= 0 ? 0.88 : 1;
        const hs = maizeHeight(x, z, f.s) * edge * (0.88 + r() * 0.24);
        const tilt = r() < 0.12 ? (r() - 0.5) * 0.5 : (r() - 0.5) * 0.12;
        add({ x, z, yaw: r() * Math.PI * 2, s: 0.82 + r() * 0.3, hs, tilt });
      }
    }
  }
  return [...cells.values()].map((list) => ({
    x: list.reduce((a, p) => a + p.x, 0) / list.length,
    z: list.reduce((a, p) => a + p.z, 0) / list.length,
    build: () => buildMaizePlants(list.map((p) => ({ ...p, y: ground(p.x, p.z) }))),
  }));
}

/** Bales rodones de palla als rostolls de cereal embalats (llavor ≥ 0,5: el shader no hi posa el
 * cordó de palla), una cada ~65 m a la meitat de les passades, ajagudes al sentit dels solcs. */
function buildBales(ground: (x: number, z: number) => number): THREE.Object3D | null {
  type Bale = { x: number; z: number; yaw: number };
  const bales: Bale[] = [];
  for (const f of fields) {
    if (f.c !== FIELD_CLASS.cereal || f.s < 0.5) {
      continue;
    }
    const r = rng(f.s + 0.71);
    const dir = [Math.cos(f.a), Math.sin(f.a)];
    const perp = [-dir[1], dir[0]];
    let minA = Infinity;
    let maxA = -Infinity;
    let minC = Infinity;
    let maxC = -Infinity;
    for (let i = 0; i < f.p.length; i += 2) {
      const a = f.p[i] * dir[0] + f.p[i + 1] * dir[1];
      const c = f.p[i] * perp[0] + f.p[i + 1] * perp[1];
      minA = Math.min(minA, a);
      maxA = Math.max(maxA, a);
      minC = Math.min(minC, c);
      maxC = Math.max(maxC, c);
    }
    const pass = 6 + Math.floor(f.s * 3);
    const seedByte = Math.round(f.s * 255);
    for (let c = Math.ceil(minC / pass) * pass + pass * 0.5; c < maxC; c += pass) {
      // Una passada de cada dues, de mitjana, i una bala cada ~65 m.
      if (r() < 0.45) {
        continue;
      }
      for (let a = minA + r() * 60; a < maxA; a += 50 + r() * 30) {
        const x = dir[0] * a + perp[0] * c + (r() - 0.5) * 1.5;
        const z = dir[1] * a + perp[1] * c + (r() - 0.5) * 1.5;
        if (fieldClassAt(x, z) === FIELD_CLASS.cereal && fieldSeedAt(x, z) === seedByte) {
          bales.push({ x, z, yaw: f.a + (r() - 0.5) * 0.5 });
        }
      }
    }
  }
  if (!bales.length) {
    return null;
  }
  const geo = new THREE.CylinderGeometry(0.72, 0.72, 1.2, 20, 1);
  geo.rotateZ(Math.PI / 2);
  // Palla enrotllada: espiral a les cares i fils al cos.
  const tex = canvasTexture(256, (ctx, r) => {
    ctx.fillStyle = "rgb(196,162,92)";
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 900; i++) {
      const g = 150 + r() * 80;
      ctx.strokeStyle = `rgba(${g},${g * 0.82},${g * 0.45},0.8)`;
      ctx.lineWidth = 1 + r() * 1.5;
      const x = r() * 256;
      const y = r() * 256;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (r() - 0.5) * 8, y + 6 + r() * 14);
      ctx.stroke();
    }
  });
  tex.wrapT = THREE.RepeatWrapping;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 });
  const mesh = new THREE.InstancedMesh(geo, mat, bales.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const tint = new THREE.Color();
  bales.forEach((b, i) => {
    // Yaw al pla x, z: l'eix del cilindre (x local) va al llarg de la passada.
    q.setFromAxisAngle(up, -b.yaw);
    mesh.setMatrixAt(i, m.compose(pos.set(b.x, ground(b.x, b.z) + 0.68, b.z), q, one));
    tint.setScalar(0.85 + ((i * 0.618) % 1) * 0.25);
    mesh.setColorAt(i, tint);
  });
  mesh.name = "prop_fields_bales";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  console.info(`[camps] ${bales.length} bales de palla`);
  return mesh;
}

/** Blocs de blat de moro i bales: tot el mapa d'una vegada (són poques malles). */
export function buildFieldProps(groundY: GroundY): THREE.Group | null {
  if (!fields.length) {
    return null;
  }
  const ground = memoGround(groundY);
  const group = new THREE.Group();
  group.name = "fields";
  group.add(buildMaizeBlocks(ground));
  const bales = buildBales(ground);
  if (bales) {
    group.add(bales);
  }
  return group;
}
