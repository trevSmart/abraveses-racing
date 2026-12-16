// Textures procedurals generades al navegador (sense recursos externs).
//
// - Textures de *detall* (mitjana ≈ 0,5): modulen el color que ja hi ha (ortofoto, color de
//   vèrtex) a escala del món; vegeu detail.ts. Es creen en espai lineal (no són colors).
//   Gairebé totes són grises; l'asfalt porta un pèl de color per còdol.
// - Textures de *color* (fullatge, escorça, pneumàtic, matrícula): mapes normals en sRGB.

import * as THREE from "three";

type Rng = () => number;

function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Soroll de valor fractal i enrajolable (la graella de cada octava fa la volta). */
function fbm(size: number, baseCells: number, octaves: number, seed: number, persistence = 0.5): Float32Array {
  const out = new Float32Array(size * size);
  const rng = mulberry32(seed);
  let amp = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const cells = baseCells << o;
    const lattice = new Float32Array(cells * cells);
    for (let i = 0; i < lattice.length; i++) {
      lattice[i] = rng();
    }
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * cells;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const r0 = (y0 % cells) * cells;
      const r1 = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const c0 = x0 % cells;
        const c1 = (x0 + 1) % cells;
        const a = lattice[r0 + c0] + (lattice[r0 + c1] - lattice[r0 + c0]) * sx;
        const b = lattice[r1 + c0] + (lattice[r1 + c1] - lattice[r1 + c0]) * sx;
        out[y * size + x] += (a + (b - a) * sy) * amp;
      }
    }
    total += amp;
    amp *= persistence;
  }
  for (let i = 0; i < out.length; i++) {
    out[i] /= total;
  }
  return out;
}

/** Normalitza a mitjana 0,5 amb el contrast demanat (desviació ~ `contrast`). */
function normalizeDetail(v: Float32Array, contrast: number): Float32Array {
  let mean = 0;
  for (const x of v) mean += x;
  mean /= v.length;
  let varSum = 0;
  for (const x of v) varSum += (x - mean) ** 2;
  const sd = Math.sqrt(varSum / v.length) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) {
    out[i] = Math.min(1, Math.max(0, 0.5 + ((v[i] - mean) / sd) * contrast));
  }
  return out;
}

/** Mida de les textures de detall. Es generen en carregar: 256 px és 4× més ràpid que 512 i, a
 * 1,5–3 m per repetició, encara són 6–12 mm per píxel. K escala les mides fixades en píxels. */
const DETAIL_SIZE = 256;
const K = DETAIL_SIZE / 512;

function grayTexture(size: number, values: Float32Array): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < values.length; i++) {
    const g = Math.round(values[i] * 255);
    data[i * 4] = g;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = g;
    data[i * 4 + 3] = 255;
  }
  return finishTexture(new THREE.DataTexture(data, size, size), false);
}

function finishTexture<T extends THREE.Texture>(tex: T, srgb: boolean): T {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Taques fosques o clares (còdols, grava) disperses, enrajolables. */
function speckles(v: Float32Array, size: number, count: number, rMin: number, rMax: number, delta: number, seed: number): void {
  const rng = mulberry32(seed);
  for (let n = 0; n < count; n++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const r = rMin + rng() * (rMax - rMin);
    const d = delta * (0.6 + rng() * 0.8) * (rng() < 0.5 ? -1 : 1);
    const ir = Math.ceil(r);
    for (let dy = -ir; dy <= ir; dy++) {
      for (let dx = -ir; dx <= ir; dx++) {
        const dist = Math.hypot(dx, dy) / r;
        if (dist > 1) continue;
        const x = (Math.floor(cx + dx) + size) % size;
        const y = (Math.floor(cy + dy) + size) % size;
        v[y * size + x] += d * (1 - dist * dist);
      }
    }
  }
}

// --- Detall (multiplicadors grisos) ---------------------------------------------------------

/** Terra en general (prats, camps, erms): gra fi, grumolls i alguna pedreta. ~3 m per repetició. */
export function groundDetail(): THREE.DataTexture {
  const size = DETAIL_SIZE;
  const v = fbm(size, 8, 5, 11, 0.55);
  const fine = fbm(size, 128, 2, 12);
  for (let i = 0; i < v.length; i++) v[i] = v[i] * 0.6 + fine[i] * 0.4;
  speckles(v, size, Math.round(900 * K * K), Math.max(0.5, 0.8 * K), 2.2 * K, 0.18, 13);
  return grayTexture(size, normalizeDetail(v, 0.16));
}

function cellHash(ix: number, iy: number, seed: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Voronoi enrajolable: distància a la vora (F2−F1, en unitats de cel·la) i id de la cel·la. */
function voronoi(size: number, cells: number, seed: number, jitter: number): { edge: Float32Array; id: Int32Array } {
  const jx = new Float32Array(cells * cells);
  const jy = new Float32Array(cells * cells);
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const i = y * cells + x;
      jx[i] = (cellHash(x, y, seed) - 0.5) * jitter;
      jy[i] = (cellHash(x, y, seed + 17) - 0.5) * jitter;
    }
  }
  const edge = new Float32Array(size * size);
  const id = new Int32Array(size * size);
  const cs = size / cells;
  for (let y = 0; y < size; y++) {
    const cy = Math.floor(y / cs);
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const cx = Math.floor(x / cs);
      let f1 = 1e9;
      let f2 = 1e9;
      let best = 0;
      for (let oy = -1; oy <= 1; oy++) {
        const iy = cy + oy;
        const ny = iy < 0 ? iy + cells : iy >= cells ? iy - cells : iy;
        for (let ox = -1; ox <= 1; ox++) {
          const ix = cx + ox;
          const nx = ix < 0 ? ix + cells : ix >= cells ? ix - cells : ix;
          const pi = ny * cells + nx;
          const dx = x - (ix + jx[pi]) * cs;
          const dy = y - (iy + jy[pi]) * cs;
          const d = Math.hypot(dx, dy);
          if (d < f1) {
            f2 = f1;
            f1 = d;
            best = pi;
          } else if (d < f2) {
            f2 = d;
          }
        }
      }
      edge[row + x] = (f2 - f1) / cs;
      id[row + x] = best;
    }
  }
  return { edge, id };
}

function cellTones(cells: number, seed: number): { tone: Float32Array; tint: Float32Array; h: Float32Array } {
  const n = cells * cells;
  const tone = new Float32Array(n);
  const tint = new Float32Array(n);
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = i % cells;
    const y = (i / cells) | 0;
    const hv = cellHash(x, y, seed);
    const u = cellHash(x, y, seed + 4);
    h[i] = hv;
    tint[i] = (cellHash(x, y, seed + 8) - 0.5) * 0.04;
    // Gairebé el mateix gris: uns pocs còdols clars i algun de fosc. Un mosaic de colors
    // es llegeix com a terratzo, no com a asfalt.
    tone[i] = hv < 0.06 ? 0.66 + u * 0.16 : hv > 0.94 ? 0.42 + u * 0.04 : 0.5 + (u - 0.5) * 0.045;
  }
  return { tone, tint, h };
}

function faceMask(edge: number): number {
  const t = Math.min(1, Math.max(0, (edge - 0.012) / 0.055));
  return t * t * (3 - 2 * t);
}

function blurWrap(src: Float32Array, size: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let y = 0; y < size; y++) {
    const y0 = (y + size - 1) % size;
    const y1 = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const x0 = (x + size - 1) % size;
      const x1 = (x + 1) % size;
      out[y * size + x] =
        (src[y0 * size + x0] + src[y0 * size + x] + src[y0 * size + x1] +
          src[y * size + x0] + src[y * size + x] + src[y * size + x1] +
          src[y1 * size + x0] + src[y1 * size + x] + src[y1 * size + x1]) / 9;
    }
  }
  return out;
}

export type AsphaltMaps = {
  /** Color lineal, mitjana ≈ 0,5: multiplica el gris de la calçada. */
  albedo: THREE.DataTexture;
  /** RGB = normal tangent (128, 128, 255 pla); A = rugositat. */
  surface: THREE.DataTexture;
};

/** Asfalt gastat de carrer: àrid fi atapeït, alguns còdols més grossos, junta de betum i relleu
 * a la vora de cada pedra. ~4 m per repetició (vegeu `scaleM` a main.ts). Les esquerdes i les
 * taques grosses les posa el shader, en coordenades del món, perquè no es repeteixin amb la rajola. */
export function asphaltMaps(): AsphaltMaps {
  const size = 1024;
  const coarseCells = 70;
  const fineCells = 210;
  const coarse = voronoi(size, coarseCells, 21, 0.9);
  const fine = voronoi(size, fineCells, 44, 0.92);
  const grit = fbm(size, 64, 2, 7);
  const cTone = cellTones(coarseCells, 3);
  const fTone = cellTones(fineCells, 19);
  const r = new Float32Array(size * size);
  const g = new Float32Array(size * size);
  const b = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);
  let lumSum = 0;
  for (let i = 0; i < r.length; i++) {
    const cid = coarse.id[i];
    const isCoarse = cTone.h[cid] < 0.28 && coarse.edge[i] > 0.03;
    const tone = isCoarse ? cTone.tone[cid] : fTone.tone[fine.id[i]];
    const tint = isCoarse ? cTone.tint[cid] : fTone.tint[fine.id[i]];
    const face = faceMask(isCoarse ? coarse.edge[i] : fine.edge[i]);
    const mineral = 0.96 + (grit[i] - 0.5) * 0.08;
    // La junta enfosqueix poc: si baixa gaire, la xarxa entre còdols es veu com línies negres.
    const ao = 0.84 + 0.16 * face;
    r[i] = (tone + tint) * mineral * ao;
    g[i] = tone * mineral * ao;
    b[i] = (tone - tint * 0.65) * mineral * ao;
    lumSum += 0.299 * r[i] + 0.587 * g[i] + 0.114 * b[i];
    const top = isCoarse ? 0.55 + 0.4 * cTone.h[cid] : 0.35 + 0.4 * fTone.h[fine.id[i]];
    height[i] = Math.min(1, Math.max(0, top * (0.62 + 0.38 * face) + (grit[i] - 0.5) * 0.04));
    rough[i] = 0.46 + 0.42 * face;
  }
  const shift = 0.5 - lumSum / r.length;
  for (let i = 0; i < r.length; i++) {
    r[i] = Math.min(1, Math.max(0, r[i] + shift));
    g[i] = Math.min(1, Math.max(0, g[i] + shift));
    b[i] = Math.min(1, Math.max(0, b[i] + shift));
  }
  const rb = blurWrap(r, size);
  const gb = blurWrap(g, size);
  const bb = blurWrap(b, size);
  r.set(rb);
  g.set(gb);
  b.set(bb);
  const h = blurWrap(height, size);
  const albedo = new Uint8Array(size * size * 4);
  const surface = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const y0 = (y + size - 1) % size;
    const y1 = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const x0 = (x + size - 1) % size;
      const x1 = (x + 1) % size;
      const i = y * size + x;
      const dx = (h[y * size + x0] - h[y * size + x1]) * 1.15;
      const dy = (h[y0 * size + x] - h[y1 * size + x]) * 1.15;
      const len = Math.hypot(dx, dy, 1);
      albedo[i * 4] = Math.round(r[i] * 255);
      albedo[i * 4 + 1] = Math.round(g[i] * 255);
      albedo[i * 4 + 2] = Math.round(b[i] * 255);
      albedo[i * 4 + 3] = 255;
      surface[i * 4] = Math.round((dx / len * 0.5 + 0.5) * 255);
      surface[i * 4 + 1] = Math.round((dy / len * 0.5 + 0.5) * 255);
      surface[i * 4 + 2] = Math.round((1 / len * 0.5 + 0.5) * 255);
      surface[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, rough[i])) * 255);
    }
  }
  return {
    albedo: finishTexture(new THREE.DataTexture(albedo, size, size), false),
    surface: finishTexture(new THREE.DataTexture(surface, size, size), false),
  };
}

/** Camí de terra: sorra fina, grava i algun còdol. ~2 m per repetició. Sense franges: la textura
 * es projecta des de dalt amb els eixos del món i uns solcs no seguirien la direcció del camí. */
export function dirtDetail(): THREE.DataTexture {
  const size = DETAIL_SIZE;
  const v = fbm(size, 12, 4, 31, 0.55);
  const grain = fbm(size, 128, 2, 33);
  for (let i = 0; i < v.length; i++) v[i] = v[i] * 0.55 + grain[i] * 0.45;
  speckles(v, size, Math.round(2600 * K * K), Math.max(0.5, 0.5 * K), 1.6 * K, 0.22, 32);
  speckles(v, size, Math.round(260 * K * K), 1.5 * K, 4.0 * K, 0.18, 34);
  return grayTexture(size, normalizeDetail(v, 0.15));
}

/** Mida en metres d'una repetició de `trackGravelDetail` (el shader del camí la fa servir). */
export const TRACK_GRAVEL_M = 1.5;

/** Grava menuda del camí de terra, a ~1,5 mm per píxel (1024 px per 1,5 m). Canals:
 * - R: lluminositat (mitjana ≈ 0,5): sorra fina i grumolls, i cada còdol amb la llum del sol des del
 *   sud (+y de la textura és +z del món, el sud) i l'ombreta de contacte cap al nord;
 * - G: màscara de còdol (0 sorra, 1 còdol);
 * - B: alçada (0 la sorra baixa, 1 el capdamunt d'un còdol gros): el relleu del shader;
 * - A: to de cada còdol (0–1), que el shader converteix en gres ocre, quarsita crema, rovell o gris.
 * Còdols de 5 a 28 mm, el·líptics i girats: molts de petits i pocs de més grossos. Més petits, a la
 * distància de la càmera del cotxe es fonien en un color pla. */
export function trackGravelDetail(): THREE.DataTexture {
  const size = 1024;
  const sand = fbm(size, 24, 3, 91, 0.55);
  const fine = fbm(size, 256, 1, 92);
  const lum = new Float32Array(size * size);
  for (let i = 0; i < lum.length; i++) lum[i] = sand[i] * 0.55 + fine[i] * 0.45;
  const norm = normalizeDetail(lum, 0.13);
  const mask = new Float32Array(size * size);
  // La sorra fa ondulacions baixes; els còdols s'hi aixequen.
  const height = new Float32Array(size * size);
  for (let i = 0; i < height.length; i++) height[i] = 0.05 + 0.18 * sand[i];
  const hue = new Float32Array(size * size).fill(0.5);
  const rng = mulberry32(93);
  const stamp = (count: number, rMin: number, rMax: number): void => {
    for (let n = 0; n < count; n++) {
      const cx = rng() * size;
      const cy = rng() * size;
      const r = rMin + rng() * rng() * (rMax - rMin);
      const elong = 0.6 + rng() * 0.4;
      const ang = rng() * Math.PI;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const tone = 0.5 + (rng() - 0.5) * 0.6;
      const top = 0.35 + 0.65 * Math.min(1, r / 7);
      const h = rng();
      const ir = Math.ceil(r * 1.5);
      for (let dy = -ir; dy <= ir; dy++) {
        for (let dx = -ir; dx <= ir; dx++) {
          const u = (dx * ca + dy * sa) / r;
          const v = (-dx * sa + dy * ca) / (r * elong);
          const d2 = u * u + v * v;
          const x = (Math.floor(cx + dx) + size) % size;
          const y = (Math.floor(cy + dy) + size) % size;
          const i = y * size + x;
          if (d2 <= 1) {
            // Còdol bombat: la cara del sud (dy > 0) clara, la del nord fosca.
            const z = Math.sqrt(1 - d2);
            const lit = 0.5 + 0.5 * (dy / (r + 0.5)) * (1 - z * 0.5) + 0.15 * z;
            norm[i] = Math.min(1, Math.max(0, tone * (0.5 + 1.0 * lit)));
            mask[i] = 1;
            height[i] = Math.max(height[i], 0.12 + top * z);
            hue[i] = h;
          } else if (dy < 0 && d2 <= 2.2 && mask[i] < 0.5) {
            // Ombreta de contacte cap al nord.
            norm[i] *= 0.4 + 0.6 * ((d2 - 1) / 1.2);
          }
        }
      }
    }
  };
  stamp(20000, 1.8, 4.2); // 5–12 mm: el gruix de la grava
  stamp(2800, 3.5, 6.5); // 10–19 mm
  stamp(240, 6.0, 9.5); // fins a 28 mm, pocs
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < norm.length; i++) {
    data[i * 4] = Math.round(norm[i] * 255);
    data[i * 4 + 1] = Math.round(mask[i] * 255);
    data[i * 4 + 2] = Math.round(Math.min(1, height[i]) * 255);
    data[i * 4 + 3] = Math.round(hue[i] * 255);
  }
  const tex = finishTexture(new THREE.DataTexture(data, size, size), false);
  tex.anisotropy = 8;
  return tex;
}

/** Formigó de vorera: gra fi i pla, clapes de brutícia suaus i alguna pedreta. ~2 m per repetició. */
export function concreteDetail(): THREE.DataTexture {
  const size = DETAIL_SIZE;
  const v = fbm(size, 4, 4, 51, 0.5);
  const grain = fbm(size, 160, 1, 52);
  for (let i = 0; i < v.length; i++) v[i] = v[i] * 0.5 + grain[i] * 0.5;
  speckles(v, size, Math.round(1800 * K * K), Math.max(0.5, 0.5 * K), 1.2 * K, 0.12, 53);
  speckles(v, size, Math.round(90 * K * K), 3 * K, 9 * K, 0.06, 54);
  return grayTexture(size, normalizeDetail(v, 0.09));
}

/** Arrebossat de façana: taques, regalims verticals i gra. ~2,5 m per repetició. */
export function plasterDetail(): THREE.DataTexture {
  const size = DETAIL_SIZE;
  const v = fbm(size, 6, 5, 41, 0.5);
  const grain = fbm(size, 128, 1, 42);
  const rng = mulberry32(43);
  for (let i = 0; i < v.length; i++) v[i] = v[i] * 0.75 + grain[i] * 0.25;
  // Regalims de pluja: franges verticals fosques que s'esvaeixen cap avall.
  for (let n = 0; n < 40; n++) {
    const x0 = Math.floor(rng() * size);
    const w = Math.max(1, Math.round((2 + Math.floor(rng() * 6)) * K));
    const len = size * (0.15 + rng() * 0.4);
    const y0 = Math.floor(rng() * size);
    for (let y = 0; y < len; y++) {
      for (let dx = 0; dx < w; dx++) {
        const idx = (((y0 + y) % size) * size) + ((x0 + dx) % size);
        v[idx] -= 0.08 * (1 - y / len);
      }
    }
  }
  // Porus i grumolls de l'arrebossat fet a mà. El canal B (igual que R) fa de relleu al shader.
  speckles(v, size, 420, 0.5, 1.8, 0.1, 44);
  return grayTexture(size, normalizeDetail(v, 0.12));
}

/** Plàstic de contenidor d'escombraries: polietilè amb gra fi, ratllades horitzontals clares (de
 * fregar contra la vorada i el camió), regalims de brutícia cap avall i clapes de sol que el
 * descoloreixen. ~1,2 m per repetició. */
export function plasticDetail(): THREE.DataTexture {
  const size = DETAIL_SIZE;
  const v = fbm(size, 5, 4, 71, 0.5);
  const grain = fbm(size, 192, 1, 72);
  const rng = mulberry32(73);
  for (let i = 0; i < v.length; i++) v[i] = v[i] * 0.6 + grain[i] * 0.4;
  // Regalims de brutícia: franges fosques verticals que s'esvaeixen cap avall.
  for (let n = 0; n < 26; n++) {
    const x0 = Math.floor(rng() * size);
    const w = Math.max(1, Math.round((3 + Math.floor(rng() * 8)) * K));
    const len = size * (0.12 + rng() * 0.35);
    const y0 = Math.floor(rng() * size);
    for (let y = 0; y < len; y++) {
      for (let dx = 0; dx < w; dx++) {
        const idx = (((y0 + y) % size) * size) + ((x0 + dx) % size);
        v[idx] -= 0.1 * (1 - y / len);
      }
    }
  }
  // Ratllades: traços prims i clars, gairebé horitzontals, de llargades diferents.
  for (let n = 0; n < 70; n++) {
    let x = rng() * size;
    let y = rng() * size;
    const len = size * (0.04 + rng() * 0.18);
    const slope = (rng() - 0.5) * 0.15;
    const d = 0.1 + rng() * 0.12;
    for (let s = 0; s < len; s++) {
      const idx = ((Math.floor(y) + size) % size) * size + ((Math.floor(x) + size) % size);
      v[idx] += d;
      x += 1;
      y += slope;
    }
  }
  // Taques (enganxines velles, cops) i porus.
  speckles(v, size, 60, 3 * K, 10 * K, 0.08, 74);
  speckles(v, size, 900, 0.5, 1.2, 0.06, 75);
  return grayTexture(size, normalizeDetail(v, 0.11));
}

/** Vidre de finestres: pla, blau-gris uniforme amb un toc de grà (estil joc, no foto). */
export function windowGlassMap(): THREE.DataTexture {
  const size = 64;
  const n = fbm(size, 6, 2, 771, 0.4);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const grain = n[i];
      const base = 0.26 + grain * 0.035;
      const r = Math.round(255 * base);
      const g = Math.round(255 * (base + 0.025));
      const b = Math.round(255 * (base + 0.055));
      data[i * 4] = r;
      data[i * 4 + 1] = g;
      data[i * 4 + 2] = b;
      data[i * 4 + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  return finishTexture(tex, true);
}

/** Maçoneria (església, ermita, sòcols): filades de carreus irregulars, vores gastades i cops.
 * R = to (mitjana 0,5); B = relleu (1 a la cara, 0 al fons de la junta). ~3 m per repetició. */
export function stoneDetail(): THREE.DataTexture {
  const size = 512;
  const noise = fbm(size, 32, 3, 51);
  const wobble = fbm(size, 10, 3, 53);
  const pits = new Float32Array(size * size);
  speckles(pits, size, 700, 0.8, 3.2, 0.5, 54);
  const v = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const rng = mulberry32(52);
  const rows = 10;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    // Peça que toca a cada columna de la filada. Les peces fan la volta a la rajola.
    const start = rng() * 80;
    const owner = new Int32Array(size);
    const blocks: { x0: number; x1: number; tone: number; dome: number }[] = [];
    let x = start;
    while (x < start + size) {
      const w = Math.min(36 + rng() * 120, start + size - x);
      blocks.push({ x0: x, x1: x + w, tone: 0.38 + rng() * 0.3, dome: 0.5 + rng() * 0.5 });
      for (let px = Math.floor(x); px < x + w; px++) owner[px % size] = blocks.length - 1;
      x += w;
    }
    for (let y = Math.floor(r * rowH); y < Math.floor((r + 1) * rowH); y++) {
      const ly = y - r * rowH;
      for (let px = 0; px < size; px++) {
        const i = y * size + px;
        const b = blocks[owner[px]];
        const ax = px < b.x0 ? px + size : px;
        // La vora ondula: els carreus no són rectangles perfectes.
        const edge = Math.min(ly, rowH - ly, ax - b.x0, b.x1 - ax) + (wobble[i] - 0.5) * 11 + (noise[i] - 0.5) * 3;
        const face = Math.min(1, Math.max(0, (edge - 2) / 3.5));
        const dome = Math.min(1, Math.max(0, edge / 16));
        // La junta enfosqueix poc: la maçoneria real té el morter del color de la pedra.
        v[i] = (0.62 + 0.38 * face) * (b.tone + noise[i] * 0.3) * (0.9 + 0.1 * dome) + pits[i] * face * 0.16;
        height[i] = face * (0.72 + 0.2 * dome * b.dome + (noise[i] - 0.5) * 0.14) + pits[i] * face * 0.2;
      }
    }
  }
  return detailWithHeight(size, normalizeDetail(v, 0.14), new Float32Array(size * size), height);
}

/** Mur de pedra seca (els horts): pedres de riu i lloses de mides diferents, aplanades i posades
 * de pla, sense morter. R = to (cada pedra el seu, amb gra i taques); G = junta (1 al forat fosc
 * entre pedres); B = relleu (cada pedra bombada, la junta fonda); A = família de color de la pedra
 * (el shader la fa grisa, ocre o rogenca: `weather: "drystone"` a detail.ts). ~2,4 m per repetició.
 * Les vores entre pedres surten d'un Voronoi amb pesos (diagrama d'Apol·loni): corbes, com un
 * còdol, i amb pedres grosses entre les petites. */
export function drystoneDetail(): THREE.DataTexture {
  const size = 512;
  const cols = 11;
  const rows = 18;
  const cw = size / cols;
  const ch = size / rows;
  // Les pedres van de pla: la distància vertical compta més (pedres més amples que altes).
  const flat = 1.55;
  const rng = mulberry32(81);
  const n = cols * rows;
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const weight = new Float32Array(n);
  const tone = new Float32Array(n);
  const hue = new Float32Array(n);
  const gap = new Float32Array(n);
  const bulge = new Float32Array(n);
  for (let r = 0; r < rows; r++) {
    // Cada filada, desplaçada: les juntes verticals no s'alineen.
    const shift = (r % 2) * 0.5 + (rng() - 0.5) * 0.3;
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      px[i] = (c + shift + (rng() - 0.5) * 0.7) * cw;
      py[i] = (r + 0.5 + (rng() - 0.5) * 0.55) * ch;
      // Unes poques pedres grosses s'empassen les veïnes; la resta, mides semblants.
      const big = rng();
      weight[i] = big > 0.84 ? (0.7 + rng() * 0.6) * ch : big < 0.25 ? -0.35 * ch : rng() * 0.3 * ch;
      const t = rng();
      tone[i] = t < 0.1 ? 0.24 + rng() * 0.1 : t > 0.9 ? 0.72 + rng() * 0.12 : 0.4 + rng() * 0.26;
      hue[i] = rng();
      gap[i] = 0.7 + rng() * 1.8;
      bulge[i] = 0.45 + rng() * 0.55;
    }
  }
  const grain = fbm(size, 96, 2, 82);
  const blotch = fbm(size, 14, 3, 83, 0.55);
  const wobble = fbm(size, 24, 2, 84);
  const v = new Float32Array(size * size);
  const mask = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const hueOut = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const cy = Math.floor(y / ch);
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      // La vora ondula una mica: cap pedra no és un arc perfecte.
      const wx = x + (wobble[i] - 0.5) * 7;
      const wy = y + (wobble[(i + size * 97) % v.length] - 0.5) * 5;
      let f1 = 1e9;
      let f2 = 1e9;
      let best = 0;
      for (let oy = -2; oy <= 2; oy++) {
        const ry = cy + oy;
        const rr = ((ry % rows) + rows) % rows;
        for (let ox = -2; ox <= 2; ox++) {
          const cx = Math.floor(x / cw) + ox;
          const cc = ((cx % cols) + cols) % cols;
          const p = rr * cols + cc;
          // El punt de la pedra, repetit a la rajola veïna si cal (la textura fa la volta).
          const dx = wx - (px[p] + Math.floor(cx / cols) * size);
          const dy = (wy - (py[p] + Math.floor(ry / rows) * size)) * flat;
          const d = Math.hypot(dx, dy) - weight[p];
          if (d < f1) {
            f2 = f1;
            f1 = d;
            best = p;
          } else if (d < f2) {
            f2 = d;
          }
        }
      }
      const edge = (f2 - f1) * 0.5;
      const g = gap[best];
      const face = Math.min(1, Math.max(0, (edge - g) / 1.8));
      const faceS = face * face * (3 - 2 * face);
      const dome = Math.sqrt(Math.min(1, Math.max(0, (edge - g) / (ch * 0.42))));
      // La cara de la pedra: gra fi, taques de terra i de rovell, i més clara al bombat (el sol).
      const stone = tone[best] * (0.82 + 0.3 * blotch[i]) + (grain[i] - 0.5) * 0.12 + dome * 0.05;
      // Al forat entre pedres hi ha ombra i terra: fosc.
      v[i] = stone * faceS + 0.16 * (1 - faceS);
      mask[i] = 1 - faceS;
      height[i] = faceS * (0.38 + 0.52 * dome * bulge[best] + (grain[i] - 0.5) * 0.12);
      hueOut[i] = hue[best];
    }
  }
  const toneN = normalizeDetail(v, 0.17);
  const data = new Uint8Array(size * size * 4);
  const byte = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255);
  for (let i = 0; i < toneN.length; i++) {
    data[i * 4] = byte(toneN[i]);
    data[i * 4 + 1] = byte(mask[i]);
    data[i * 4 + 2] = byte(height[i]);
    data[i * 4 + 3] = byte(hueOut[i]);
  }
  return finishTexture(new THREE.DataTexture(data, size, size), false);
}

type FlagstoneOpts = {
  seed?: number;
  /** Lloses per rajola de 2 m. */
  stones?: number;
  /** Mig ample de la junta (px, a 256 px/m), de la més prima a la més ampla. */
  gap?: [number, number];
  /** Ondulació de la vora de cada pedra (px) i mida de l'ondulació (cel·les per rajola). */
  wobble?: number;
  wobbleCells?: number;
  /** Radi de les cantonades arrodonides (px); 0 = cantonades vives. */
  round?: number;
  /** To de les pedres: mínim i amplada del ventall (pedres gastades: totes semblants). */
  tone?: [number, number];
  /** Contrast final del canal de to (desviació). */
  contrast?: number;
};

/** Terra d'un pati de pedres posades a mà: com `flagstoneDetail`, però les pedres són arrodonides,
 * no encaixen (junta de ciment de 4 a 7 cm, més ampla on es troben tres pedres) i són totes d'un to
 * semblant i gastat. ~2 m per repetició. */
export function pavingDetail(): THREE.DataTexture {
  return flagstoneDetail({
    seed: 131, stones: 40, gap: [5, 8.5], wobble: 6, wobbleCells: 12, round: 26, tone: [0.58, 0.1], contrast: 0.05,
  });
}

/** Aplacat i enllosat de pedra irregular (opus incertum): lloses planes de pissarra, gres i
 * pedra calcària, anguloses, de 4 a 7 costats i de mides diferents (algunes allargades), amb una
 * junta de ciment d'1–2 cm. És el sòcol de moltes cases i tàpies dels anys 60–90 i el terra dels
 * patis. Mateixos canals que `drystoneDetail`: R = to; G = junta; B = relleu (la llosa, gairebé
 * plana; la junta, enfonsada); A = família de color (el shader la fa ocre, rovell, gris o blavosa:
 * `weather: "flagstone"` a detail.ts). ~2 m per repetició.
 * Les lloses són un diagrama de potència (Voronoi amb pesos) de punts a l'atzar, no en graella (que
 * fa hexàgons iguals): vores rectes, juntes que no s'allarguen d'una llosa a l'altra. Algunes de
 * les grosses es parteixen pel llarg. */
export function flagstoneDetail(opts: FlagstoneOpts = {}): THREE.DataTexture {
  const size = 512;
  const rng = mulberry32(opts.seed ?? 97);
  const n = opts.stones ?? 58;
  const [gapMin, gapMax] = opts.gap ?? [1.3, 2.4];
  const wobbleAmp = opts.wobble ?? 2.2;
  // Radi (px) de les cantonades arrodonides: on es troben tres pedres hi queda una taca de ciment.
  const round = opts.round ?? 0;
  const [toneLo, toneSpan] = opts.tone ?? [0.42, 0.3];
  const spacing = size / Math.sqrt(n);
  const sx = new Float32Array(n);
  const sy = new Float32Array(n);
  const sw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    sx[i] = rng() * size;
    sy[i] = rng() * size;
    sw[i] = (rng() - 0.35) * 0.55 * spacing * spacing;
  }
  // Cubetes per trobar els punts veïns de pressa (la rajola fa la volta).
  const nb = 6;
  const bs = size / nb;
  const buckets: number[][] = Array.from({ length: nb * nb }, () => []);
  for (let i = 0; i < n; i++) {
    buckets[Math.min(nb - 1, Math.floor(sy[i] / bs)) * nb + Math.min(nb - 1, Math.floor(sx[i] / bs))].push(i);
  }
  const id = new Int32Array(size * size);
  const edgeD = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const by = Math.floor(y / bs);
    for (let x = 0; x < size; x++) {
      const bx = Math.floor(x / bs);
      let f1 = 1e12;
      let f2 = 1e12;
      let f3 = 1e12;
      let best = 0;
      let c1x = 0;
      let c1y = 0;
      let c2x = 0;
      let c2y = 0;
      let c3x = 0;
      let c3y = 0;
      for (let oy = -2; oy <= 2; oy++) {
        const ry = by + oy;
        const wy = Math.floor(ry / nb);
        const ty = ry - wy * nb;
        for (let ox = -2; ox <= 2; ox++) {
          const rx = bx + ox;
          const wx = Math.floor(rx / nb);
          const tx = rx - wx * nb;
          for (const k of buckets[ty * nb + tx]) {
            const px = sx[k] + wx * size;
            const py = sy[k] + wy * size;
            const d = (x - px) ** 2 + (y - py) ** 2 - sw[k];
            if (d < f1) {
              f3 = f2;
              c3x = c2x;
              c3y = c2y;
              f2 = f1;
              c2x = c1x;
              c2y = c1y;
              f1 = d;
              best = k;
              c1x = px;
              c1y = py;
            } else if (d < f2) {
              f3 = f2;
              c3x = c2x;
              c3y = c2y;
              f2 = d;
              c2x = px;
              c2y = py;
            } else if (d < f3) {
              f3 = d;
              c3x = px;
              c3y = py;
            }
          }
        }
      }
      const i = y * size + x;
      id[i] = best;
      const d2 = (f2 - f1) / (2 * Math.max(1, Math.hypot(c2x - c1x, c2y - c1y)));
      if (round > 0) {
        // Mínim suau entre les dues vores més properes: la cantonada surt arrodonida.
        const d3 = (f3 - f1) / (2 * Math.max(1, Math.hypot(c3x - c1x, c3y - c1y)));
        edgeD[i] = -round * Math.log(Math.exp(-d2 / round) + Math.exp(-d3 / round)) + round * Math.LN2 * 0.35;
      } else {
        edgeD[i] = d2;
      }
    }
  }
  // Mida i eix llarg de cada llosa; les grosses (i allargades) es parteixen pel llarg.
  const m0 = new Float64Array(n);
  const mx = new Float64Array(n);
  const my = new Float64Array(n);
  const mxx = new Float64Array(n);
  const myy = new Float64Array(n);
  const mxy = new Float64Array(n);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = id[y * size + x];
      // Coordenades relatives al punt de la llosa (la llosa pot fer la volta a la rajola).
      let dx = x - sx[k];
      let dy = y - sy[k];
      dx -= Math.round(dx / size) * size;
      dy -= Math.round(dy / size) * size;
      m0[k]++;
      mx[k] += dx;
      my[k] += dy;
      mxx[k] += dx * dx;
      myy[k] += dy * dy;
      mxy[k] += dx * dy;
    }
  }
  const cutN = new Float32Array(n * 2);
  const cutC = new Float32Array(n);
  const cut = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    if (!m0[k]) continue;
    const cx = mx[k] / m0[k];
    const cy = my[k] / m0[k];
    const vxx = mxx[k] / m0[k] - cx * cx;
    const vyy = myy[k] / m0[k] - cy * cy;
    const vxy = mxy[k] / m0[k] - cx * cy;
    const big = m0[k] > spacing * spacing * 1.15;
    if (!big || rng() > 0.75) continue;
    // Tall paral·lel a l'eix llarg: dues lloses allargades.
    const major = 0.5 * Math.atan2(2 * vxy, vxx - vyy) + (rng() - 0.5) * 0.5;
    const nx = -Math.sin(major);
    const ny = Math.cos(major);
    cut[k] = 1;
    cutN[k * 2] = nx;
    cutN[k * 2 + 1] = ny;
    cutC[k] = cx * nx + cy * ny + (rng() - 0.5) * 6;
  }
  const tone = new Float32Array(n * 2);
  const hue = new Float32Array(n * 2);
  const gap = new Float32Array(n * 2);
  const tilt = new Float32Array(n * 4);
  for (let k = 0; k < n * 2; k++) {
    tone[k] = toneLo + rng() * toneSpan;
    hue[k] = rng();
    gap[k] = gapMin + rng() * (gapMax - gapMin);
    tilt[k * 2] = (rng() - 0.5) * 0.003;
    tilt[k * 2 + 1] = (rng() - 0.5) * 0.003;
  }
  const grain = fbm(size, 96, 2, 92);
  const blotch = fbm(size, 12, 3, 93, 0.55);
  const wobble = fbm(size, opts.wobbleCells ?? 48, 2, 94);
  const v = new Float32Array(size * size);
  const mask = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const hueOut = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      let k = id[i];
      let dx = x - sx[k];
      let dy = y - sy[k];
      dx -= Math.round(dx / size) * size;
      dy -= Math.round(dy / size) * size;
      let edge = edgeD[i];
      let sub = k;
      if (cut[k]) {
        const d = dx * cutN[k * 2] + dy * cutN[k * 2 + 1] - cutC[k];
        edge = Math.min(edge, Math.abs(d));
        if (d < 0) sub = k + n;
      }
      k = sub;
      // La vora de la llosa no és un tall de serra: el ciment hi entra i en surt.
      edge += (wobble[i] - 0.5) * wobbleAmp;
      const face = Math.min(1, Math.max(0, (edge - gap[k]) / 1.1));
      const faceS = face * face * (3 - 2 * face);
      const lean = dx * tilt[k * 2] + dy * tilt[k * 2 + 1];
      const stone = tone[k] * (0.86 + 0.26 * blotch[i]) + (grain[i] - 0.5) * 0.09 + lean;
      // Junta de ciment gris, una mica bruta.
      v[i] = stone * faceS + (0.5 + (grain[i] - 0.5) * 0.08) * (1 - faceS);
      mask[i] = 1 - faceS;
      height[i] = faceS * (0.75 + lean * 2 + (grain[i] - 0.5) * 0.08);
      hueOut[i] = hue[k];
    }
  }
  const toneN = normalizeDetail(v, opts.contrast ?? 0.15);
  const data = new Uint8Array(size * size * 4);
  const byte = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255);
  for (let i = 0; i < toneN.length; i++) {
    data[i * 4] = byte(toneN[i]);
    data[i * 4 + 1] = byte(mask[i]);
    data[i * 4 + 2] = byte(height[i]);
    data[i * 4 + 3] = byte(hueOut[i]);
  }
  return finishTexture(new THREE.DataTexture(data, size, size), false);
}

/** Mur de tova (adob) amb l'arrebossat de fang. R = to del fang: grumolls, porus i clots petits
 * (el gra de la terra i la palla que s'ha podrit) i alguna brinça de palla clara; G = to de les
 * peces de tova de sota (filades de ~40 × 12 cm amb la junta enfonsada), que el shader fa sortir
 * on el fang ha caigut (vegeu `weather: "adobe"` a detail.ts); B = relleu del fang. ~2,4 m per
 * repetició. */
export function adobeDetail(): THREE.DataTexture {
  const size = 512;
  const lumps = fbm(size, 20, 3, 71, 0.55);
  const broad = fbm(size, 5, 3, 72, 0.5);
  const grain = fbm(size, 160, 1, 73);
  const rng = mulberry32(74);
  const tone = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  for (let i = 0; i < tone.length; i++) {
    tone[i] = lumps[i] * 0.55 + broad[i] * 0.15 + grain[i] * 0.3;
    height[i] = 0.55 + (lumps[i] - 0.5) * 0.7 + (grain[i] - 0.5) * 0.15;
  }
  // Clots: el fang ple de forats d'1 a 4 cm, més foscos al fons i amb la vora una mica aixecada.
  const pits = 2600;
  for (let n = 0; n < pits; n++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const big = rng() < 0.12;
    const r = big ? 3 + rng() * 4.5 : 0.9 + rng() * 2.2;
    const depth = (big ? 0.55 : 0.4) * (0.6 + rng() * 0.6);
    const ir = Math.ceil(r * 1.4);
    for (let dy = -ir; dy <= ir; dy++) {
      for (let dx = -ir; dx <= ir; dx++) {
        const d = Math.hypot(dx, dy) / r;
        if (d > 1.4) continue;
        const i = ((Math.floor(cy + dy) + size) % size) * size + ((Math.floor(cx + dx) + size) % size);
        if (d <= 1) {
          const k = 1 - d * d;
          tone[i] -= depth * 0.22 * k;
          height[i] -= depth * k;
        } else {
          height[i] += depth * 0.15 * (1.4 - d) / 0.4;
        }
      }
    }
  }
  // Brinces de palla: traços curts i clars en qualsevol direcció.
  for (let n = 0; n < 520; n++) {
    let x = rng() * size;
    let y = rng() * size;
    const ang = rng() * Math.PI;
    const len = 4 + rng() * 9;
    const lift = 0.1 + rng() * 0.12;
    for (let t = 0; t < len; t++) {
      const i = ((Math.floor(y) + size) % size) * size + ((Math.floor(x) + size) % size);
      tone[i] += lift;
      height[i] += 0.08;
      x += Math.cos(ang);
      y += Math.sin(ang);
    }
  }
  // Peces de tova: filades a trencajunt, cada peça del seu to, amb la vora gastada i arrodonida.
  const bricks = new Float32Array(size * size);
  const rows = 20;
  const cols = 6;
  const rowH = size / rows;
  const colW = size / cols;
  const wobble = fbm(size, 14, 3, 75);
  for (let y = 0; y < size; y++) {
    const r = Math.floor(y / rowH);
    const ly = y - r * rowH;
    const shift = (r % 2) * 0.5 * colW + (((r * 0.618034) % 1) - 0.5) * colW * 0.3;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const sx = (x + shift + size) % size;
      const c = Math.floor(sx / colW);
      const lx = sx - c * colW;
      const pieceTone = 0.42 + (((Math.sin((r * 31 + c) * 12.9898) * 43758.5453) % 1) + 1) % 1 * 0.22;
      const edge = Math.min(ly, rowH - ly, lx, colW - lx) + (wobble[i] - 0.5) * 7;
      const face = Math.min(1, Math.max(0, (edge - 1.2) / 2.5));
      bricks[i] = (0.55 + 0.45 * face) * (pieceTone + (lumps[i] - 0.5) * 0.25 + (grain[i] - 0.5) * 0.15);
    }
  }
  return detailWithHeight(size, normalizeDetail(tone, 0.1), normalizeDetail(bricks, 0.14), normalizeDetail(height, 0.2));
}

/** Filades i peces per repetició del totxo, també per al shader (vegeu `grid` a detail.ts). */
export const BRICK_GRID = { cols: 9, rows: 22, jitter: 0.12 };
/** Teules per repetició (canals i cobertores, en columnes): u = al llarg del carener, v = pendent.
 * La primera peça (canal) és centrada a u = 0: el shader la desplaça mitja peça. */
export const ROOF_TILE_GRID = { cols: 8, rows: 3, jitter: 0, stagger: false, shift: 0.5 };

/** Paret de totxo a trencajunt, feta de peces desiguals. R = gra de la peça (el to de cada totxo el
 * posa el shader, perquè no es repeteixi); G = màscara de la junta de morter, que el shader pinta
 * d'un color clar propi (`mortar` a detail.ts); B = relleu. A 3,3 m per repetició, totxos de
 * 37 × 15 cm amb junta d'~1,3 cm. Les filades són parells: si no, la junta s'alinea a cada volta. */
export function brickDetail(): THREE.DataTexture {
  const size = 512;
  const { cols: bricks, rows: courses, jitter } = BRICK_GRID;
  const joint = 2.1; // px
  const courseH = size / courses;
  const brickW = size / bricks;
  const rng = mulberry32(55);
  const noise = fbm(size, 64, 3, 56);
  const stain = fbm(size, 4, 3, 57);
  const wobble = fbm(size, 24, 2, 58);
  const pits = new Float32Array(size * size);
  speckles(pits, size, 1100, 0.5, 1.9, 0.6, 59);
  // La fórmula del desplaçament és la mateixa que `detPiece` del shader.
  const shift = Array.from({ length: courses }, (_, r) => (r % 2) * 0.5 + (((r * 0.618034) % 1) - 0.5) * jitter);
  // Cada totxo és lleugerament desigual: fa la junta més ampla o més estreta a cada costat. Alguns
  // tenen una cantonada trencada, que omple el morter.
  const pieces = Array.from({ length: courses * bricks }, () => ({
    left: rng() * 1.3,
    right: rng() * 1.3,
    top: rng() * 1.0,
    bottom: rng() * 1.0,
    chipR: rng() < 0.16 ? 3 + rng() * 6 : 0,
    chipX: rng() < 0.5 ? 0 : 1,
    chipY: rng() < 0.5 ? 0 : 1,
    face: 0.9 + rng() * 0.1,
  }));
  const v = new Float32Array(size * size);
  const mortar = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / courseH);
    const ly = y - row * courseH;
    for (let x = 0; x < size; x++) {
      const fx = x / brickW + shift[row];
      const col = ((Math.floor(fx) % bricks) + bricks) % bricks;
      const lx = (fx - Math.floor(fx)) * brickW;
      const i = y * size + x;
      const p = pieces[row * bricks + col];
      // Distància a la junta, amb la vora del totxo irregular.
      let edge = Math.min(ly - p.bottom, courseH - ly - p.top, lx - p.left, brickW - lx - p.right);
      edge += (noise[i] - 0.5) * 1.8 + (wobble[i] - 0.5) * 2.2;
      if (p.chipR > 0) {
        const d = Math.hypot(lx - p.chipX * brickW, ly - p.chipY * courseH) - p.chipR * (0.7 + wobble[i] * 0.6);
        edge = Math.min(edge, d + joint);
      }
      const m = Math.min(1, Math.max(0, (joint - edge) / 1.2 + 0.5));
      mortar[i] = m;
      // La vora del totxo, enfonsada respecte a la cara, queda una mica més fosca.
      const rim = Math.min(1, Math.max(0, (edge - joint) / 3));
      const brick = (0.92 + 0.08 * rim) * (0.92 + noise[i] * 0.14) * (0.96 + stain[i] * 0.08) - pits[i] * 0.16;
      // Al morter, el to només hi aporta un gra suau (el color el posa el shader).
      v[i] = brick * (1 - m) + (0.88 + noise[i] * 0.24) * m;
      height[i] = (1 - m) * (0.55 + 0.45 * Math.min(1, rim * 1.6)) * p.face - pits[i] * 0.3 * (1 - m) + m * (noise[i] * 0.12);
    }
  }
  return detailWithHeight(size, normalizeDetail(v, 0.08), mortar, height);
}

/** Textura de detall amb els tres canals: R = to, G = màscara, B = relleu. */
function detailWithHeight(size: number, tone: Float32Array, mask: Float32Array, height: Float32Array): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const byte = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255);
  for (let i = 0; i < tone.length; i++) {
    data[i * 4] = byte(tone[i]);
    data[i * 4 + 1] = byte(mask[i]);
    data[i * 4 + 2] = byte(height[i]);
    data[i * 4 + 3] = 255;
  }
  return finishTexture(new THREE.DataTexture(data, size, size), false);
}

/** Soroll enrajolable d'envelliment, per mostrejar en coordenades del món (vegeu detail.ts).
 * R = taques; G = clapat fi; B = regalims (molt estirats en v); A = línies d'on surten les
 * esquerdes. Tots quatre canals tenen mitjana 0,5 i desviació 0,18, per poder triar llindars. */
export function weatherMap(): THREE.DataTexture {
  const size = 256;
  const r = normalizeDetail(fbm(size, 4, 6, 301, 0.55), 0.18);
  const g = normalizeDetail(fbm(size, 24, 3, 302, 0.55), 0.18);
  const a = normalizeDetail(fbm(size, 8, 3, 303, 0.42), 0.18);
  const b = new Float32Array(size * size);
  const rng = mulberry32(304);
  // Cada columna té la seva foscor i s'esvaeix al llarg de v: una textura de franges verticals.
  for (const [cols, spans, amp] of [[48, 3, 1], [96, 5, 0.6]] as const) {
    const lattice = new Float32Array(cols * spans).map(() => rng());
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * spans;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cols;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const at = (cx: number, cy: number) => lattice[(cy % spans) * cols + (cx % cols)];
        const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
        const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
        b[y * size + x] += (top + (bottom - top) * sy) * amp;
      }
    }
  }
  const streaks = normalizeDetail(b, 0.18);
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < r.length; i++) {
    data[i * 4] = Math.round(r[i] * 255);
    data[i * 4 + 1] = Math.round(g[i] * 255);
    data[i * 4 + 2] = Math.round(streaks[i] * 255);
    data[i * 4 + 3] = Math.round(a[i] * 255);
  }
  return finishTexture(new THREE.DataTexture(data, size, size), false);
}

/** Teula àrab, en metres: la textura de detall i les teules en 3D de les vores (roofTiles.ts) en
 * comparteixen les mides, perquè les teules de debò caiguin sobre les columnes de la textura. Al
 * llarg del carener, un canal cada `pitchM` (centrat a u = k · pitchM, amb u = la coordenada del
 * món sobre el carener, com a `detail.ts`) i una cobertora al mig de cada dos canals. */
export const ARABIC_TILE = {
  /** Repetició de la textura al llarg del carener (m): 4 parelles de canal i cobertora. */
  scaleM: 1.44,
  pairs: 4,
  /** Filades per repetició; pendent avall la repetició fa `scaleM · 0,875` (detail.ts): 1,26 m. */
  rows: 3,
  pitchM: 0.36,
  /** Filada vista (m). */
  rowM: 0.42,
  /** Llargada de cada teula: cavalca la de sota uns 8 cm. */
  lengthM: 0.5,
  /** Canal: radi de la corba i mitja amplada. */
  canalR: 0.15,
  canalHalfW: 0.12,
  /** Cobertora: radi a dalt i a baix (és cònica), i alçada on recolza sobre els canals. */
  coverR0: 0.07,
  coverR1: 0.085,
  coverBase: 0.04,
  /** La punta de baix de cada teula s'aixeca sobre el cap de la de sota. */
  liftM: 0.02,
  /** Relleu màxim (m): el canal B de la textura hi va de 0 a 1. */
  reliefM: 0.15,
};

/** Alçada de la teula àrab (m, sobre el fons del canal) en un punt del vessant. `vDown`: metres
 * pendent avall dins de la filada. */
function arabicTileHeight(u: number, vDown: number): { h: number; cover: boolean; gap: boolean; ty: number } {
  const T = ARABIC_TILE;
  const fu = ((u % T.pitchM) + T.pitchM) % T.pitchM;
  const duCanal = Math.min(fu, T.pitchM - fu);
  const duCover = T.pitchM / 2 - duCanal;
  const fv = vDown / T.rowM;
  const ty = fv - Math.floor(fv); // 0 = cap de dalt de la teula, 1 = punta de baix
  const canalDepth = T.canalR - Math.sqrt(T.canalR ** 2 - T.canalHalfW ** 2);
  const hc = duCanal <= T.canalHalfW ? T.canalR - Math.sqrt(T.canalR ** 2 - duCanal ** 2) : canalDepth;
  const r = T.coverR0 + (T.coverR1 - T.coverR0) * ty;
  const hb = duCover < r ? T.coverBase + Math.sqrt(r * r - duCover * duCover) : -1;
  const cover = hb > hc;
  return { h: Math.max(hc, hb) + T.liftM * ty, cover, gap: !cover && duCover < r + 0.012, ty };
}

/** Teula àrab: canals i cobertores en columnes (sense trencajunt), amb el cavalcament de cada
 * filada. R = to (un ombrejat suau, perquè de lluny, sense relleu, encara es llegeixi la teula);
 * B = alçada, per al relleu del shader (`bump` de detail.ts). El to de cada teula el posa el shader.
 * u = al llarg del carener, v = pendent amunt (com `ridgeUv` de detail.ts). */
export function roofTileDetail(): THREE.DataTexture {
  const size = DETAIL_SIZE * 2;
  const T = ARABIC_TILE;
  const vRepeat = T.scaleM * 0.875;
  const noise = fbm(size, 64, 2, 62);
  const tone = new Float32Array(size * size);
  const height = new Float32Array(size * size);
  const zero = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const vDown = (1 - (y + 0.5) / size) * vRepeat;
    for (let x = 0; x < size; x++) {
      const t = arabicTileHeight(((x + 0.5) / size) * T.scaleM, vDown);
      const i = y * size + x;
      const rel = t.h / T.reliefM;
      // Lloms clars, canals i escletxes més fosques, i l'ombra del cap de la teula de dalt.
      const overlap = t.ty < 0.1 ? 0.7 + t.ty * 3 : 1;
      tone[i] = (0.62 + 0.38 * rel) * overlap * (t.gap ? 0.75 : 1) * (0.92 + noise[i] * 0.16);
      height[i] = Math.min(1, rel);
    }
  }
  return detailWithHeight(size, normalizeDetail(tone, 0.18), zero, height);
}

/** Planxa ondulada (fibrociment, xapa): costelles al llarg del pendent. u = al llarg del carener,
 * v = pendent avall. `ribs` per repetició; `flat` és la part plana de cada costella (xapa grecada). */
export function sheetRoofDetail(ribs: number, flat: number, seed: number): THREE.DataTexture {
  const size = 256;
  const noise = fbm(size, 16, 3, seed);
  const v = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const t = ((x / size) * ribs) % 1;
      const wave = Math.sin(t * Math.PI * 2) * 0.5 + 0.5;
      const rib = flat > 0 ? Math.min(1, wave / (1 - flat)) : wave;
      v[y * size + x] = rib * 0.8 + noise[y * size + x] * 0.2;
    }
  }
  return grayTexture(size, normalizeDetail(v, 0.16));
}

// --- Color -------------------------------------------------------------------------------------

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  draw(ctx);
  return finishTexture(new THREE.CanvasTexture(c), srgb);
}

/** Fullatge: pinzellades de fulles clares i fosques. És un multiplicador lineal (mitjana ~0,85)
 * del color de la foto de cada arbre, no un color. */
export function foliageMap(): THREE.CanvasTexture {
  return canvasTexture(256, (ctx) => {
    const rng = mulberry32(71);
    ctx.fillStyle = "rgb(232,232,232)";
    ctx.fillRect(0, 0, 256, 256);
    for (let n = 0; n < 1400; n++) {
      const x = rng() * 256;
      const y = rng() * 256;
      const l = Math.floor(150 + rng() * 105);
      ctx.fillStyle = `rgb(${l},${Math.min(255, l + 10)},${l})`;
      ctx.beginPath();
      ctx.ellipse(x, y, 2 + rng() * 5, 1.5 + rng() * 3, rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }, false);
}

/** Escorça: estries verticals irregulars. */
export function barkMap(): THREE.CanvasTexture {
  return canvasTexture(128, (ctx) => {
    const rng = mulberry32(81);
    ctx.fillStyle = "rgb(120,96,72)";
    ctx.fillRect(0, 0, 128, 128);
    for (let n = 0; n < 160; n++) {
      const x = rng() * 128;
      const l = Math.floor(60 + rng() * 90);
      ctx.strokeStyle = `rgb(${l},${Math.floor(l * 0.82)},${Math.floor(l * 0.62)})`;
      ctx.lineWidth = 1 + rng() * 3;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.bezierCurveTo(x + rng() * 8 - 4, 40, x + rng() * 8 - 4, 90, x + rng() * 6 - 3, 128);
      ctx.stroke();
    }
  });
}

/** Banda de rodolament del pneumàtic (u = al voltant, v = amplada) i flanc.
 *  Els blocs són grossos i contrastats: un dibuix fi i fosc, en girar, es veu igual. */
export function tyreMap(): THREE.CanvasTexture {
  return canvasTexture(256, (ctx) => {
    ctx.fillStyle = "#2c2c30";
    ctx.fillRect(0, 0, 256, 256);
    // Marques del flanc, curtes, perquè es vegi que la goma també gira.
    ctx.fillStyle = "#8a8680";
    for (let i = 0; i < 8; i++) {
      ctx.fillRect(i * 32 + 4, 16, 16, 7);
      ctx.fillRect(i * 32 + 16, 233, 16, 7);
    }
    ctx.fillStyle = "#141416";
    ctx.fillRect(0, 40, 256, 176);
    const n = 8;
    const w = 256 / n;
    for (let i = 0; i < n; i++) {
      const x = i * w;
      // Un bloc més clar fa de referència: es pot seguir amb la vista.
      const block = i === 0 ? "#b4b4bc" : "#72727c";
      const lip = i === 0 ? "#e4e4ea" : "#a0a0a8";
      ctx.fillStyle = block;
      ctx.fillRect(x + 4, 50, w * 0.46, 72);
      ctx.fillStyle = lip;
      ctx.fillRect(x + 4, 50, w * 0.46, 10);
      ctx.fillStyle = block;
      ctx.fillRect(x + w * 0.52, 134, w * 0.46, 72);
      ctx.fillStyle = lip;
      ctx.fillRect(x + w * 0.52, 134, w * 0.46, 10);
    }
    ctx.fillStyle = "#0a0a0c";
    ctx.fillRect(0, 118, 256, 18);
  });
}

/** Flanc del pneumàtic, vist de cara: marques que donen la volta, fora del tapacubos. */
export function tyreSidewallMap(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  const mid = size / 2;
  ctx.fillStyle = "#1c1c1e";
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = "#8e8a84";
  ctx.lineWidth = 16;
  ctx.lineCap = "butt";
  const n = 8;
  const r = mid * 0.78;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2 + 0.2;
    ctx.beginPath();
    ctx.arc(mid, mid, r, a0, a0 + 0.38);
    ctx.stroke();
  }
  // Una de més clara, per poder seguir el gir.
  ctx.strokeStyle = "#f4f1ea";
  ctx.lineWidth = 18;
  ctx.beginPath();
  ctx.arc(mid, mid, r, -0.05, 0.42);
  ctx.stroke();
  const tex = finishTexture(new THREE.CanvasTexture(c), true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** Matrícula espanyola de l'època (província de Zamora), amb la proporció real de 520 × 110 mm. */
export function plateMap(text: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 520;
  c.height = 110;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#f4f4ee";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, c.width - 8, c.height - 8);
  ctx.fillStyle = "#111";
  ctx.font = "bold 78px 'Arial Narrow', Arial, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, c.width / 2, c.height / 2 + 4, c.width - 30);
  const tex = finishTexture(new THREE.CanvasTexture(c), true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/** Planta d'hort / arbust per a plans creuats: fulles que surten de la base, fons transparent.
 * Grisos (multiplicador lineal del color de la foto de cada planta), alfa per al retall. */
export function plantSpriteMap(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  const rng = mulberry32(91);
  const baseX = size / 2;
  const baseY = size - 6;
  // Primer les fulles del fons (més fosques), després les del davant (més clares).
  for (let layer = 0; layer < 2; layer++) {
    const count = layer === 0 ? 34 : 46;
    for (let n = 0; n < count; n++) {
      const spread = (rng() * 2 - 1) * (Math.PI * 0.46);
      const len = size * (0.38 + rng() * 0.5) * (1 - Math.abs(spread) * 0.35);
      const dirX = Math.sin(spread);
      const dirY = -Math.cos(spread);
      const tipX = baseX + dirX * len;
      const tipY = baseY + dirY * len;
      const l = layer === 0 ? 120 + rng() * 60 : 170 + rng() * 85;
      // Tija.
      ctx.strokeStyle = `rgb(${l * 0.8},${l * 0.85},${l * 0.7})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(baseX + (rng() - 0.5) * 10, baseY);
      ctx.quadraticCurveTo(baseX + dirX * len * 0.3, baseY + dirY * len * 0.55, tipX, tipY);
      ctx.stroke();
      // Fulla: el·lipse al llarg de la tija, a la part de dalt.
      const leafLen = 22 + rng() * 34;
      const leafW = 8 + rng() * 12;
      ctx.save();
      ctx.translate(baseX + dirX * len * 0.78, baseY + dirY * len * 0.78);
      ctx.rotate(spread + (rng() - 0.5) * 0.6);
      ctx.fillStyle = `rgb(${l},${l},${l * 0.95})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, leafW, leafLen, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = `rgba(${l * 0.7},${l * 0.7},${l * 0.65},0.8)`; // nervi central
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -leafLen * 0.9);
      ctx.lineTo(0, leafLen * 0.9);
      ctx.stroke();
      ctx.restore();
    }
  }
  const tex = finishTexture(new THREE.CanvasTexture(c), false);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}
