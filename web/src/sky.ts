// Cel: atmosfera física (Rayleigh, Mie i ozó), cúmuls volumètrics amb raymarching, sol i lens flare.
//
// - L'atmosfera és una LUT (azimut × elevació) calculada a la CPU en arrencar: el sol no es mou.
//   La cúpula, la boira i la llum ambient dels núvols en llegeixen la mateixa radiància.
// - El sol es veu a 11° (SUN_VISUAL_ELEVATION_DEG), però la llum del joc ve de 46°: la LUT fa el camí
//   de la llum amb el sol de la llum (cel blau de migdia, no de posta) i la fase (la corona) amb el
//   sol que es veu. Els núvols fan igual: ombra interna amb la llum, contrallum amb el sol visible.
// - Els núvols (cúmuls entre 1,4 i 3,2 km sobre la Terra corba) es fan com a Horizon Zero Dawn:
//   soroll 3D de Perlin-Worley i Worley, llei de Beer amb «powder», fase de Henyey-Greenstein i
//   dispersió múltiple en octaves. Es calculen a 1/4 de resolució, amb el punt de partida de cada
//   raig diferent a cada fotograma, i s'acumulen amb el fotograma anterior reprojectat (només el gir de la càmera: són a
//   més d'un quilòmetre i el desplaçament del cotxe no s'hi nota).
// - La cúpula fa el tone mapping ACES ella mateixa i escriu en espai de pantalla, com la boira de
//   three.js, que es barreja després del tone mapping. La boira es redirigeix (ShaderChunk) perquè
//   prengui el color del cel en la direcció de cada píxel: el terreny llunyà es fon amb l'horitzó
//   que té just al darrere, també a la banda del sol.

import * as THREE from "three";

/** Elevació aparent del sol (graus): prou baixa perquè surti a la part alta del pla de la càmera. */
export const SUN_VISUAL_ELEVATION_DEG = 11;

/** Direcció unitària cap al sol a partir d'un azimut (vector horitzontal x, z) i una elevació. */
export function sunDirection(azX: number, azZ: number, elevationDeg: number): THREE.Vector3 {
  const el = THREE.MathUtils.degToRad(elevationDeg);
  const flat = new THREE.Vector2(azX, azZ).normalize();
  return new THREE.Vector3(flat.x * Math.cos(el), Math.sin(el), flat.y * Math.cos(el));
}

const DOME_RADIUS_M = 450;
/** Radi angular del disc del sol (una mica més gran que el real, 0,27°, perquè es vegi). */
const SUN_RADIUS_RAD = THREE.MathUtils.degToRad(0.38);

// --- Atmosfera ---
const R_EARTH = 6360e3;
const R_ATMO = 6420e3;
const H_RAYLEIGH = 7994;
const H_MIE = 1200;
const BETA_R = [5.802e-6, 13.558e-6, 33.1e-6];
/** Ozó: absorbeix al vermell i al verd i aprofundeix el blau del zenit (Hillaire 2020). */
const BETA_O = [0.65e-6, 1.881e-6, 0.085e-6];
/** Coeficient de Mie de l'atmosfera neta: `SkyLook.haze` el multiplica. */
const BETA_MIE_CLEAR = 3.996e-6;
const MIE_G = 0.8;
const SUN_IRRADIANCE = 20;

/** El cel d'un moment del dia (vegeu TIME_OF_DAY a main.ts). */
export interface SkyLook {
  /** Direcció del sol que es veu (disc, corona, contrallum dels núvols). */
  sunDir: THREE.Vector3;
  /** Direcció de la llum del joc (color del cel i ombra interna dels núvols). */
  lightDir: THREE.Vector3;
  /** Escala de la radiància física abans del tone mapping: com més baix el sol, més alta. */
  exposure: number;
  /** Calitja (multiplica el Mie de l'atmosfera neta). */
  haze: number;
  /** Balanç de blancs del cel (no dels núvols ni del sol): l'ACES dessatura els blaus clars, i les
   *  fotos d'estiu tenen el cel més fred. */
  whiteBalance: [number, number, number];
}
/** Saturació després del tone mapping (cel, núvols i boira, perquè lliguin a l'horitzó). */
const SKY_SATURATION = 1.3;
/** La mateixa exposició que `renderer.toneMappingExposure` (main.ts). */
const TONE_EXPOSURE = 1.14;
const LUT_W = 160;
const LUT_H = 64;

// --- Núvols ---
const CLOUD_BOTTOM_M = 1400;
const CLOUD_TOP_M = 3200;
/** Cobertura mitjana (0–1): cúmuls d'estiu escampats, amb clapes més netes i més carregades. */
const CLOUD_COVERAGE = 0.38;
/** Vent dels núvols (m/s, en x i z del món): van cap al sud-oest, com les motes de pols. */
const CLOUD_WIND = new THREE.Vector2(6, -3.7);
const NOISE_SIZE = 128;
/** Divisor de la resolució dels núvols respecte del framebuffer. */
const CLOUD_DOWNSCALE = 4;
/** Pes del fotograma anterior a l'acumulació temporal: el soroll dels passos (diferent a cada
 *  fotograma) es mitjana en uns 20 fotogrames. */
const CLOUD_HISTORY = 0.95;
const TOUCH = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
/** `?clouds=off`: cel sense núvols (per comparar el cost, o per a una GPU que no se'n surt). */
const CLOUDS_OFF = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("clouds") === "off";

function glslVec3(v: THREE.Vector3): string {
  return `vec3(${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)})`;
}

function exitSphere(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, r: number): number {
  const b = ox * dx + oy * dy + oz * dz;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  return -b + Math.sqrt(Math.max(b * b - c, 0));
}

function ozoneDensity(h: number): number {
  return Math.max(0, 1 - Math.abs(h - 25000) / 15000);
}

/** Profunditat òptica (Rayleigh, Mie, ozó) d'un punt fins al límit de l'atmosfera en una direcció. */
function opticalDepthTo(px: number, py: number, pz: number, d: THREE.Vector3, steps: number, out: number[]): void {
  const t = exitSphere(px, py, pz, d.x, d.y, d.z, R_ATMO);
  const ds = t / steps;
  let r = 0;
  let m = 0;
  let o = 0;
  for (let j = 0; j < steps; j++) {
    const s = (j + 0.5) * ds;
    const x = px + d.x * s;
    const y = py + d.y * s;
    const z = pz + d.z * s;
    const h = Math.sqrt(x * x + y * y + z * z) - R_EARTH;
    r += Math.exp(-h / H_RAYLEIGH) * ds;
    m += Math.exp(-h / H_MIE) * ds;
    o += ozoneDensity(h) * ds;
  }
  out[0] = r;
  out[1] = m;
  out[2] = o;
}

/** Transmitància del sol a una altitud (0–1 per canal). */
function sunTransmittance(altitudeM: number, light: THREE.Vector3, haze: number): [number, number, number] {
  const od = [0, 0, 0];
  opticalDepthTo(0, R_EARTH + altitudeM, 0, light, 64, od);
  const ext = (BETA_MIE_CLEAR * haze) / 0.9;
  return [0, 1, 2].map((k) => Math.exp(-(BETA_R[k] * od[0] + ext * od[1] + BETA_O[k] * od[2]))) as [number, number, number];
}

/**
 * Radiància del cel (dispersió simple de Nishita i un terme isòtrop que fa de dispersió múltiple), ja
 * multiplicada per l'exposició i el balanç de blancs del moment del dia. u = azimut (atan2(z, x)), v = sqrt(elevació / 90°): més files a
 * prop de l'horitzó, que és on el color canvia de pressa.
 */
function buildSkyLut(look: SkyLook): Float32Array {
  const view = look.sunDir;
  const light = look.lightDir;
  const BETA_MIE = BETA_MIE_CLEAR * look.haze;
  const out = new Float32Array(LUT_W * LUT_H * 4);
  const N = 32;
  const NL = 8;
  const ext = BETA_MIE / 0.9;
  const od = [0, 0, 0];
  const oy = R_EARTH + 2;
  const g = MIE_G;
  for (let yi = 0; yi < LUT_H; yi++) {
    const v = (yi + 0.5) / LUT_H;
    const el = v * v * Math.PI * 0.5;
    for (let xi = 0; xi < LUT_W; xi++) {
      const az = ((xi + 0.5) / LUT_W - 0.5) * 2 * Math.PI;
      const dx = Math.cos(el) * Math.cos(az);
      const dy = Math.sin(el);
      const dz = Math.cos(el) * Math.sin(az);
      const tmax = exitSphere(0, oy, 0, dx, dy, dz, R_ATMO);
      const ds = tmax / N;
      let odR = 0;
      let odM = 0;
      let odO = 0;
      let sr0 = 0, sr1 = 0, sr2 = 0;
      let sm0 = 0, sm1 = 0, sm2 = 0;
      for (let i = 0; i < N; i++) {
        const t = (i + 0.5) * ds;
        const px = dx * t;
        const py = oy + dy * t;
        const pz = dz * t;
        const h = Math.sqrt(px * px + py * py + pz * pz) - R_EARTH;
        const hr = Math.exp(-h / H_RAYLEIGH) * ds;
        const hm = Math.exp(-h / H_MIE) * ds;
        odR += hr;
        odM += hm;
        odO += ozoneDensity(h) * ds;
        opticalDepthTo(px, py, pz, light, NL, od);
        const tR = odR + od[0];
        const tM = (odM + od[1]) * ext;
        const tO = odO + od[2];
        const a0 = Math.exp(-(BETA_R[0] * tR + tM + BETA_O[0] * tO));
        const a1 = Math.exp(-(BETA_R[1] * tR + tM + BETA_O[1] * tO));
        const a2 = Math.exp(-(BETA_R[2] * tR + tM + BETA_O[2] * tO));
        sr0 += a0 * hr; sr1 += a1 * hr; sr2 += a2 * hr;
        sm0 += a0 * hm; sm1 += a1 * hm; sm2 += a2 * hm;
      }
      const mu = dx * view.x + dy * view.y + dz * view.z;
      const phR = (3 / (16 * Math.PI)) * (1 + mu * mu);
      const phM = ((3 / (8 * Math.PI)) * ((1 - g * g) * (1 + mu * mu))) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * mu, 1.5));
      const iso = (1 / (4 * Math.PI)) * 0.2;
      const k = SUN_IRRADIANCE * look.exposure;
      const o = (yi * LUT_W + xi) * 4;
      const wb = look.whiteBalance;
      out[o] = wb[0] * k * (sr0 * BETA_R[0] * (phR + iso) + sm0 * BETA_MIE * (phM + iso));
      out[o + 1] = wb[1] * k * (sr1 * BETA_R[1] * (phR + iso) + sm1 * BETA_MIE * (phM + iso));
      out[o + 2] = wb[2] * k * (sr2 * BETA_R[2] * (phR + iso) + sm2 * BETA_MIE * (phM + iso));
      out[o + 3] = 1;
    }
  }
  return out;
}

function toHalf(data: Float32Array, out: Uint16Array<ArrayBuffer> = new Uint16Array(data.length)): Uint16Array<ArrayBuffer> {
  for (let i = 0; i < data.length; i++) {
    out[i] = THREE.DataUtils.toHalfFloat(data[i]);
  }
  return out;
}

function halfFloatTexture(data: Float32Array, w: number, h: number): THREE.DataTexture {
  const half = toHalf(data);
  const tex = new THREE.DataTexture(half, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** GLSL: radiància del cel (LUT) i el mateix tone mapping que el renderer, en espai de pantalla. */
const SKY_LUT_GLSL = /* glsl */ `
uniform sampler2D skyLut;
vec3 skyRadiance(vec3 d) {
  float el = asin(clamp(d.y, 0.0, 1.0));
  vec2 uv = vec2(atan(d.z, d.x) * 0.15915494 + 0.5, sqrt(el * 0.63661977));
  return texture2D(skyLut, uv).rgb;
}
vec3 skyAces(vec3 v) {
  const mat3 IN = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 OUT = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  v *= ${(TONE_EXPOSURE / 0.6).toFixed(5)};
  v = IN * v;
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  v = OUT * (a / b);
  v = mix(vec3(dot(v, vec3(0.2126, 0.7152, 0.0722))), v, ${SKY_SATURATION.toFixed(3)});
  v = clamp(v, 0.0, 1.0);
  // sRGB
  return mix(v * 12.92, 1.055 * pow(v, vec3(0.41666)) - 0.055, step(0.0031308, v));
}
vec3 skyDisplay(vec3 d) { return skyAces(skyRadiance(d)); }
`;

let fogPatched = false;

/**
 * Fa que la boira de tots els materials agafi el color del cel en la direcció de la vista. La LUT
 * entra com a uniform `skyLut` a tots els materials amb boira (ShaderLib): una DataTexture es pot
 * clonar (three en clona els uniforms per material) i tots comparteixen la mateixa textura de GPU.
 */
function patchFog(lut: THREE.DataTexture): void {
  if (fogPatched) {
    return;
  }
  fogPatched = true;
  const libs = THREE.ShaderLib as unknown as Record<string, { uniforms: Record<string, THREE.IUniform> }>;
  for (const lib of Object.values(libs)) {
    if (lib.uniforms && "fogColor" in lib.uniforms) {
      lib.uniforms.skyLut = { value: lut };
    }
  }
  (THREE.UniformsLib.fog as Record<string, THREE.IUniform>).skyLut = { value: lut };
  const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
  chunks.fog_pars_vertex = `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogDir;
#endif
`;
  chunks.fog_vertex = `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  // Vector de vista en coordenades del món (rotació inversa de la matriu de vista).
  vFogDir = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;
#endif
`;
  chunks.fog_pars_fragment = `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogDir;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  ${SKY_LUT_GLSL}
#endif
`;
  chunks.fog_fragment = `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  // A menys de fogNear (la majoria de píxels) no hi ha boira: s'estalvia el color del cel.
  if ( fogFactor > 0.0 ) {
    gl_FragColor.rgb = mix( gl_FragColor.rgb, skyDisplay( normalize( vFogDir ) ), fogFactor );
  }
#endif
`;
}

// --- Soroll 3D dels núvols, generat a la GPU (es repeteix sense costures) ---
// R: Perlin-Worley (forma de coliflor), G, B, A: Worley fBm a freqüències 4, 8 i 16.

const NOISE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uZ;
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float worley(vec3 p, float period) {
  vec3 id = floor(p);
  vec3 f = fract(p);
  float md = 1.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 o = vec3(x, y, z);
    vec3 dd = o + hash33(mod(id + o, period) + 0.5) - f;
    md = min(md, dot(dd, dd));
  }
  return 1.0 - sqrt(md);
}
vec3 grad(vec3 c, float period) { return normalize(hash33(mod(c, period) + 7.3) * 2.0 - 1.0); }
float gnoise(vec3 p, float period) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(grad(i, period), f);
  float n100 = dot(grad(i + vec3(1, 0, 0), period), f - vec3(1, 0, 0));
  float n010 = dot(grad(i + vec3(0, 1, 0), period), f - vec3(0, 1, 0));
  float n110 = dot(grad(i + vec3(1, 1, 0), period), f - vec3(1, 1, 0));
  float n001 = dot(grad(i + vec3(0, 0, 1), period), f - vec3(0, 0, 1));
  float n101 = dot(grad(i + vec3(1, 0, 1), period), f - vec3(1, 0, 1));
  float n011 = dot(grad(i + vec3(0, 1, 1), period), f - vec3(0, 1, 1));
  float n111 = dot(grad(i + vec3(1, 1, 1), period), f - vec3(1, 1, 1));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
             mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}
float perlinFbm(vec3 p, float freq) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 6; i++) { s += a * gnoise(p * freq, freq); freq *= 2.0; a *= 0.5; }
  return s * 0.5 + 0.5;
}
float worleyFbm(vec3 p, float freq) {
  return worley(p * freq, freq) * 0.625 + worley(p * freq * 2.0, freq * 2.0) * 0.25 + worley(p * freq * 4.0, freq * 4.0) * 0.125;
}
void main() {
  vec3 p = vec3(vUv, uZ);
  // Perlin amb el contrast estirat (0–1) i modulat per Worley: formes repartides per tot el rang,
  // perquè el llindar de cobertura sigui lineal.
  float pf = clamp((perlinFbm(p, 4.0) - 0.5) * 2.2 + 0.5, 0.0, 1.0);
  float w4 = worleyFbm(p, 4.0);
  float pw = clamp(pf * (0.45 + 0.55 * w4) * 1.35, 0.0, 1.0);
  gl_FragColor = vec4(pw, w4, worleyFbm(p, 8.0), worleyFbm(p, 16.0));
}
`;

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** Densitat dels núvols: compartida pel raymarching i per la sonda del sol. */
const CLOUD_DENSITY_GLSL = /* glsl */ `
precision highp sampler3D;
uniform sampler3D uNoise;
uniform float uTime;
uniform vec2 uWind;
const float R_EARTH = ${R_EARTH.toFixed(1)};
const float CLOUD_BOTTOM = ${CLOUD_BOTTOM_M.toFixed(1)};
const float CLOUD_TOP = ${CLOUD_TOP_M.toFixed(1)};
const float COVERAGE = ${CLOUD_COVERAGE.toFixed(3)};
/** Extinció per metre amb densitat 1. */
const float SIGMA = 0.045;
float remap(float v, float a, float b, float c, float d) { return c + (v - a) / (b - a) * (d - c); }
float raySphereExit(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  return -b + sqrt(max(b * b - c, 0.0));
}
float heightFrac(vec3 p) { return (length(p) - R_EARTH - CLOUD_BOTTOM) / (CLOUD_TOP - CLOUD_BOTTOM); }
float cloudDensity(vec3 p, bool cheap) {
  float hf = heightFrac(p);
  if (hf < 0.0 || hf > 1.0) return 0.0;
  vec3 w = p;
  w.xz += uWind * uTime;
  // Cobertura que varia a gran escala: clapes de cel net i zones més carregades.
  float cov = clamp(COVERAGE + (texture(uNoise, vec3(w.xz / 42000.0, 0.61)).g - 0.5) * 0.8, 0.0, 1.0);
  // Cúmul: base plana i capdamunt arrodonit; on n'hi ha més, creixen més amunt.
  float topH = mix(0.35, 1.0, cov);
  float shape = smoothstep(0.0, 0.08, hf) * (1.0 - smoothstep(topH * 0.55, topH, hf));
  float base = texture(uNoise, vec3(w.x, w.y + uTime * 1.5, w.z) / 7000.0).r * shape;
  float c = clamp(remap(base, 1.0 - cov, 1.0, 0.0, 1.0), 0.0, 1.0) * cov;
  if (c <= 0.0 || cheap) return c;
  // Erosió de detall: volutes a la base i vores esfilagarsades a dalt.
  vec4 dn = texture(uNoise, w / 1100.0 + vec3(0.0, uTime * 0.004, 0.0));
  float det = dn.g * 0.625 + dn.b * 0.25 + dn.a * 0.125;
  det = mix(det, 1.0 - det, clamp(hf * 4.0, 0.0, 1.0));
  return clamp(remap(c, det * 0.38, 1.0, 0.0, 1.0), 0.0, 1.0);
}
`;

const CLOUD_STEPS = TOUCH ? 40 : 64;
const CLOUD_LIGHT_STEPS = TOUCH ? 4 : 6;

const CLOUDS_FRAG = /* glsl */ `
${SKY_LUT_GLSL}
${CLOUD_DENSITY_GLSL}
varying vec2 vUv;
uniform mat4 uInvProj;
uniform mat4 uCamRot;
uniform mat4 uPrevViewProj;
uniform sampler2D uHistory;
uniform float uHistoryValid;
uniform float uFrame;
uniform vec3 uSunDir;
uniform vec3 uLightDir;
uniform vec3 uSunColor;
uniform vec2 uCamXZ;
#define PI 3.14159265
float hg(float mu, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(1.0 + g2 - 2.0 * g * mu, 1.5));
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

vec4 march(vec3 d) {
  if (d.y < -0.01) return vec4(0.0, 0.0, 0.0, 1.0);
  vec3 ro = vec3(uCamXZ.x, R_EARTH + 2.0, uCamXZ.y);
  float t0 = raySphereExit(ro, d, R_EARTH + CLOUD_BOTTOM);
  if (t0 > 70000.0) return vec4(0.0, 0.0, 0.0, 1.0);
  float t1 = min(raySphereExit(ro, d, R_EARTH + CLOUD_TOP), t0 + 22000.0);
  const int N = ${CLOUD_STEPS};
  float dt = (t1 - t0) / float(N);
  float jitter = fract(ign(gl_FragCoord.xy) + uFrame * 0.61803399);
  float mu = dot(d, uSunDir);
  float ph0 = mix(hg(mu, 0.8), hg(mu, -0.2), 0.5);
  float ph1 = mix(hg(mu, 0.4), hg(mu, -0.1), 0.5);
  float ph2 = mix(hg(mu, 0.2), hg(mu, -0.05), 0.5);
  // Ambient: mitjana del zenit i de l'horitzó (menys saturada que el blau del zenit sol). La base
  // rep la llum del terra, més fosca i una mica càlida.
  vec3 ambTop = (skyRadiance(vec3(0.0, 1.0, 0.0)) + skyRadiance(normalize(vec3(-uSunDir.x, 0.15, -uSunDir.z)))) * 0.9;
  vec3 ambBot = mix(ambTop, vec3(dot(ambTop, vec3(0.333))) * vec3(1.05, 1.0, 0.92), 0.5) * 0.28;
  float trans = 1.0;
  vec3 scat = vec3(0.0);
  float depthW = 0.0;
  for (int i = 0; i < N; i++) {
    float t = t0 + (float(i) + jitter) * dt;
    vec3 p = ro + d * t;
    float dens = cloudDensity(p, false);
    if (dens > 0.002) {
      float sigmaE = dens * SIGMA;
      float odL = 0.0;
      float ls = 60.0;
      vec3 lp = p;
      for (int j = 0; j < ${CLOUD_LIGHT_STEPS}; j++) {
        lp += uLightDir * ls;
        odL += cloudDensity(lp, j > 2) * ls;
        ls *= 1.8;
      }
      odL *= SIGMA;
      // Dispersió múltiple (Wrenninge): octaves amb menys extinció i fase més isòtropa.
      float ms = exp(-odL) * ph0 + 0.34 * exp(-odL * 0.45) * ph1 + 0.12 * exp(-odL * 0.2) * ph2;
      float powder = 1.0 - exp(-dens * 12.0);
      vec3 S = (uSunColor * ms * mix(0.35, 1.0, powder) * 4.0 + mix(ambBot, ambTop, heightFrac(p))) * sigmaE;
      float tr = exp(-sigmaE * dt);
      scat += trans * (S - S * tr) / sigmaE;
      depthW += t * trans * (1.0 - tr);
      trans *= tr;
      if (trans < 0.01) break;
    }
  }
  float covered = 1.0 - trans;
  if (covered > 0.0) {
    // Perspectiva aèria: els núvols llunyans es fonen amb el cel de l'horitzó.
    float fade = exp(-(depthW / covered) / 30000.0);
    scat = mix(skyRadiance(d) * covered, scat, fade);
  }
  return vec4(scat, trans);
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 v = uInvProj * vec4(ndc, 1.0, 1.0);
  vec3 d = normalize((uCamRot * vec4(v.xyz / v.w, 0.0)).xyz);
  vec4 cur = march(d);
  // Reprojecció: on era aquesta direcció al fotograma anterior (només el gir de la càmera).
  vec4 clip = uPrevViewProj * vec4(d * 1000.0, 1.0);
  vec2 prevUv = clip.xy / clip.w * 0.5 + 0.5;
  float ok = uHistoryValid * step(0.0, clip.w) * step(0.0, prevUv.x) * step(prevUv.x, 1.0) * step(0.0, prevUv.y) * step(prevUv.y, 1.0);
  vec4 hist = texture2D(uHistory, prevUv);
  gl_FragColor = mix(cur, hist, ${CLOUD_HISTORY.toFixed(3)} * ok);
}
`;

/** Transmitància dels núvols en la direcció del sol visible (per a la llum i el lens flare). */
const PROBE_FRAG = /* glsl */ `
${CLOUD_DENSITY_GLSL}
uniform vec3 uProbeDir;
uniform vec2 uCamXZ;
void main() {
  vec3 ro = vec3(uCamXZ.x, R_EARTH + 2.0, uCamXZ.y);
  vec3 d = uProbeDir;
  float t0 = raySphereExit(ro, d, R_EARTH + CLOUD_BOTTOM);
  float t1 = min(raySphereExit(ro, d, R_EARTH + CLOUD_TOP), t0 + 22000.0);
  float dt = (t1 - t0) / 48.0;
  float od = 0.0;
  for (int i = 0; i < 48; i++) {
    od += cloudDensity(ro + d * (t0 + (float(i) + 0.5) * dt), false) * dt;
  }
  gl_FragColor = vec4(exp(-od * SIGMA), 0.0, 0.0, 1.0);
}
`;

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  // Just davant del pla llunyà: amb el test de profunditat, només es pinten els píxels on es veu
  // el cel. El que hi ha més enllà (> 599 m) ja és del tot dins la boira, que té el mateix color.
  gl_Position.z = gl_Position.w * (1.0 - 1e-6);
}
`;

const SKY_FRAGMENT = /* glsl */ `
${SKY_LUT_GLSL}
uniform sampler2D uClouds;
uniform vec2 uResolution;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
varying vec3 vDir;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec3 d = normalize(vDir);
  vec3 col = skyRadiance(d);
  float mu = dot(d, uSunDir);
  float disk = smoothstep(${Math.cos(SUN_RADIUS_RAD * 1.25).toFixed(7)}, ${Math.cos(SUN_RADIUS_RAD * 0.8).toFixed(7)}, mu);
  // Disc i una mica de corona: el sol no és un disc net.
  col += uSunColor * (disk * 30.0 + pow(max(mu, 0.0), 900.0) * 0.6 + pow(max(mu, 0.0), 90.0) * 0.08);
  vec4 cl = texture2D(uClouds, gl_FragCoord.xy / uResolution);
  col = col * cl.a + cl.rgb;
  col = skyAces(col);
  // Tramat d'un bit per evitar bandes al gradient.
  col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

// --- Textures del lens flare (dibuixades en un canvas) ---

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function radial(ctx: CanvasRenderingContext2D, s: number, stops: [number, number][]): void {
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  for (const [at, a] of stops) {
    g.addColorStop(at, `rgba(255,255,255,${a})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
}

const glowTexture = () =>
  canvasTexture(256, (ctx, s) =>
    radial(ctx, s, [
      [0, 1],
      [0.06, 0.85],
      [0.18, 0.32],
      [0.45, 0.08],
      [1, 0],
    ]),
  );

const starTexture = () =>
  canvasTexture(512, (ctx, s) => {
    ctx.globalCompositeOperation = "lighter";
    const rays = 8;
    for (let i = 0; i < rays; i++) {
      ctx.save();
      ctx.translate(s / 2, s / 2);
      ctx.rotate((i / rays) * Math.PI + (i % 2) * 0.09);
      ctx.scale(1, i % 2 ? 0.012 : 0.02);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, s / 2);
      const a = i % 2 ? 0.45 : 0.8;
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(0.25, `rgba(255,255,255,${a * 0.35})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, s / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });

const hexTexture = () =>
  canvasTexture(128, (ctx, s) => {
    ctx.filter = "blur(2px)";
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const r = s * 0.44;
      ctx.lineTo(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s * 0.44);
    g.addColorStop(0, "rgba(255,255,255,0.35)");
    g.addColorStop(0.8, "rgba(255,255,255,0.55)");
    g.addColorStop(1, "rgba(255,255,255,0.9)");
    ctx.fillStyle = g;
    ctx.fill();
  });

const ringTexture = () =>
  canvasTexture(256, (ctx, s) =>
    radial(ctx, s, [
      [0, 0],
      [0.62, 0],
      [0.8, 0.5],
      [0.88, 0.22],
      [1, 0],
    ]),
  );

const PROBE_OFFSETS = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7]];

type FlareElement = { mesh: THREE.Mesh; t: number; size: number; opacity: number; spin?: number };

export type SunOcclusion = (origin: THREE.Vector3, dir: THREE.Vector3) => boolean;

export class Sky {
  readonly dome: THREE.Mesh;
  /** Direcció del sol que es veu. És sempre el mateix vector: `setLook` el canvia a lloc. */
  get visibleSunDir(): THREE.Vector3 {
    return this.sunDir;
  }
  /** Fracció del sol tapada pels núvols (0–1), suavitzada: serveix per atenuar la llum directa. */
  cloudOverSun = 0;

  private readonly sunDir: THREE.Vector3;
  private readonly lightDir: THREE.Vector3;
  private readonly sunColor: THREE.Vector3;
  private readonly lut: THREE.DataTexture;
  private readonly domeUniforms: {
    uClouds: { value: THREE.Texture };
    uResolution: { value: THREE.Vector2 };
  };
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private noise: THREE.WebGL3DRenderTarget | null = null;
  private readonly cloudsMat: THREE.ShaderMaterial;
  private readonly probeMat: THREE.ShaderMaterial;
  private history: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private historyValid = false;
  private readonly prevViewProj = new THREE.Matrix4();
  private readonly viewRot = new THREE.Matrix4();
  private readonly probeRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly probeBuf = new Uint8Array(4);
  private probePending = false;
  private probeAge = Infinity;
  private probeCloud = 0;
  private frame = 0;
  private readonly drawSize = new THREE.Vector2();

  private readonly flareScene = new THREE.Scene();
  private readonly flareCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  private readonly flares: FlareElement[] = [];
  private readonly size = new THREE.Vector2();
  private readonly sunNdc = new THREE.Vector3();
  private readonly camDir = new THREE.Vector3();
  private readonly probeDirs: THREE.Vector3[];
  private readonly probe = new THREE.Vector3();
  private time = 0;
  private visibility = 0;
  private probeIndex = 0;
  private readonly probeHits: boolean[];

  constructor(look: SkyLook, layer: number) {
    this.sunDir = look.sunDir.clone().normalize();
    this.lightDir = look.lightDir.clone().normalize();
    const t0 = performance.now();
    this.lut = halfFloatTexture(buildSkyLut(look), LUT_W, LUT_H);
    console.log(`Cel: LUT de l'atmosfera en ${(performance.now() - t0).toFixed(0)} ms`);
    patchFog(this.lut);
    this.sunColor = new THREE.Vector3();
    this.setSunColor(look);

    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    const makeHistory = () =>
      new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        magFilter: THREE.LinearFilter,
        minFilter: THREE.LinearFilter,
      });
    this.history = [makeHistory(), makeHistory()];

    const shared = {
      uNoise: { value: null as THREE.Texture | null },
      uTime: { value: 0 },
      uWind: { value: CLOUD_WIND.clone() },
      uCamXZ: { value: new THREE.Vector2() },
    };
    this.cloudsMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: CLOUDS_FRAG,
      uniforms: {
        ...shared,
        skyLut: { value: this.lut },
        uInvProj: { value: new THREE.Matrix4() },
        uCamRot: { value: new THREE.Matrix4() },
        uPrevViewProj: { value: new THREE.Matrix4() },
        uHistory: { value: null as THREE.Texture | null },
        uHistoryValid: { value: 0 },
        uFrame: { value: 0 },
        uSunDir: { value: this.sunDir },
        uLightDir: { value: this.lightDir },
        uSunColor: { value: this.sunColor },
      },
      depthTest: false,
      depthWrite: false,
    });
    // La sonda comparteix els uniforms del vent i del temps: es mou amb els núvols que es veuen.
    this.probeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: PROBE_FRAG,
      uniforms: {
        uNoise: shared.uNoise,
        uTime: shared.uTime,
        uWind: shared.uWind,
        uCamXZ: shared.uCamXZ,
        uProbeDir: { value: this.sunDir },
      },
      depthTest: false,
      depthWrite: false,
    });
    // Els dos materials han de veure el mateix objecte uniform (el temps i la càmera s'hi escriuen un cop).
    this.cloudsMat.uniforms.uNoise = shared.uNoise;
    this.cloudsMat.uniforms.uTime = shared.uTime;
    this.cloudsMat.uniforms.uWind = shared.uWind;
    this.cloudsMat.uniforms.uCamXZ = shared.uCamXZ;

    this.domeUniforms = {
      uClouds: { value: this.history[0].texture },
      uResolution: { value: new THREE.Vector2(1, 1) },
    };
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(DOME_RADIUS_M, 48, 24),
      new THREE.ShaderMaterial({
        uniforms: {
          ...this.domeUniforms,
          skyLut: { value: this.lut },
          uSunDir: { value: this.sunDir },
          uSunColor: { value: this.sunColor },
        },
        vertexShader: SKY_VERTEX,
        fragmentShader: SKY_FRAGMENT,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      }),
    );
    // Després de tots els opacs (abans dels transparents, com el vidre del cotxe): el shader del cel
    // és car i així no es calcula als píxels que tapen el terreny i les cases. Només per a la càmera
    // principal (ni minimapa, ni mapa gran, ni ombres).
    this.dome.renderOrder = 1000;
    this.dome.frustumCulled = false;
    this.dome.layers.set(layer);

    this.probeDirs = PROBE_OFFSETS.map(() => new THREE.Vector3());
    this.placeProbeDirs();
    this.probeHits = this.probeDirs.map(() => false);

    this.buildFlare();
  }

  /** Color del sol a l'altura dels núvols (la llum que hi arriba després de travessar l'atmosfera). */
  private setSunColor(look: SkyLook): void {
    const tr = sunTransmittance(2000, this.lightDir, look.haze);
    const k = SUN_IRRADIANCE * look.exposure;
    this.sunColor.set(tr[0] * k, tr[1] * k, tr[2] * k);
  }

  /** Rajos de prova repartits pel disc del sol: l'oclusió parcial (vora d'una teulada) és gradual. */
  private placeProbeDirs(): void {
    const up = Math.abs(this.sunDir.y) < 0.99 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(this.sunDir, up).normalize();
    const v = new THREE.Vector3().crossVectors(u, this.sunDir).normalize();
    const spread = SUN_RADIUS_RAD * 1.6;
    PROBE_OFFSETS.forEach(([a, b], i) => {
      this.probeDirs[i]
        .copy(this.sunDir)
        .addScaledVector(u, a * spread)
        .addScaledVector(v, b * spread)
        .normalize();
    });
  }

  /**
   * Canvia el moment del dia: recalcula la LUT (~70 ms) i el color del sol. Tots els materials amb
   * boira comparteixen la textura de GPU de la LUT, i els uniforms del sol són els mateixos vectors.
   */
  setLook(look: SkyLook): void {
    this.sunDir.copy(look.sunDir).normalize();
    this.lightDir.copy(look.lightDir).normalize();
    toHalf(buildSkyLut(look), this.lut.image.data as unknown as Uint16Array<ArrayBuffer>);
    this.lut.needsUpdate = true;
    this.setSunColor(look);
    this.placeProbeDirs();
    this.probeHits.fill(false);
    this.probeAge = Infinity;
    this.historyValid = false;
  }

  /** Soroll 3D dels núvols: 128 capes renderitzades una sola vegada, el primer fotograma. */
  private buildNoise(renderer: THREE.WebGLRenderer): THREE.WebGL3DRenderTarget {
    const t0 = performance.now();
    const rt = new THREE.WebGL3DRenderTarget(NOISE_SIZE, NOISE_SIZE, NOISE_SIZE, { depthBuffer: false });
    rt.texture.wrapS = rt.texture.wrapT = rt.texture.wrapR = THREE.RepeatWrapping;
    rt.texture.magFilter = THREE.LinearFilter;
    rt.texture.minFilter = THREE.LinearFilter;
    const mat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: NOISE_FRAG,
      uniforms: { uZ: { value: 0 } },
      depthTest: false,
      depthWrite: false,
    });
    this.quad.material = mat;
    for (let z = 0; z < NOISE_SIZE; z++) {
      mat.uniforms.uZ.value = (z + 0.5) / NOISE_SIZE;
      renderer.setRenderTarget(rt, z);
      renderer.render(this.quadScene, this.quadCam);
    }
    renderer.setRenderTarget(null);
    mat.dispose();
    console.log(`Cel: soroll 3D dels núvols (${NOISE_SIZE}³) en ${(performance.now() - t0).toFixed(0)} ms`);
    return rt;
  }

  private buildFlare(): void {
    const glow = glowTexture();
    const star = starTexture();
    const hex = hexTexture();
    const ring = ringTexture();
    const add = (map: THREE.Texture, color: number, t: number, size: number, opacity: number, spin?: number) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({
          map,
          color,
          transparent: true,
          opacity,
          blending: THREE.AdditiveBlending,
          depthTest: false,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      this.flareScene.add(mesh);
      this.flares.push({ mesh, t, size, opacity, spin });
    };
    // t = 1 és el sol, 0 el centre de la pantalla, negatiu a l'altra banda. Mida en fracció d'alçada.
    add(glow, 0xfff1d8, 1, 0.14, 0.32);
    add(glow, 0xffffff, 1, 0.045, 0.8);
    add(star, 0xfff6e6, 1, 0.22, 0.4, 0.25);
    add(ring, 0xffd9a8, 1, 0.14, 0.06);
    add(hex, 0xffb35c, 0.7, 0.04, 0.16);
    add(glow, 0xffe2a0, 0.48, 0.045, 0.2);
    add(ring, 0x9fc6ff, 0.28, 0.1, 0.1);
    add(hex, 0x7fe0c0, -0.22, 0.07, 0.1);
    add(glow, 0xb59cff, -0.55, 0.16, 0.08);
    add(hex, 0xffc070, -0.9, 0.038, 0.18);
    add(hex, 0x8fb4ff, -1.15, 0.1, 0.07);
    add(ring, 0xffa0d0, -1.45, 0.28, 0.05);
    add(glow, 0xffc090, -1.7, 0.12, 0.04);
  }

  /** Cada fotograma: la cúpula segueix la càmera, el vent mou els núvols i es recalcula el flare. */
  update(dt: number, camera: THREE.PerspectiveCamera, occluded: SunOcclusion): void {
    this.time += dt;
    this.cloudsMat.uniforms.uTime.value = this.time;
    this.dome.position.copy(camera.position);

    this.probeAge += dt;
    this.cloudOverSun += (this.probeCloud - this.cloudOverSun) * (1 - Math.exp(-6 * dt));

    // Posició del sol a la pantalla; fora del pla (amb marge) el flare s'esvaeix.
    camera.getWorldDirection(this.camDir);
    let onScreen = 0;
    if (this.camDir.dot(this.sunDir) > 0.05) {
      this.sunNdc.copy(camera.position).addScaledVector(this.sunDir, DOME_RADIUS_M).project(camera);
      const edge = Math.max(Math.abs(this.sunNdc.x), Math.abs(this.sunNdc.y));
      onScreen = 1 - THREE.MathUtils.smoothstep(edge, 0.95, 1.25);
    }
    // Oclusió per edificis i turons: uns quants rajos per fotograma, en roda.
    if (onScreen > 0) {
      for (let k = 0; k < 3; k++) {
        const i = this.probeIndex;
        this.probeIndex = (this.probeIndex + 1) % this.probeDirs.length;
        this.probeHits[i] = occluded(this.probe.copy(camera.position), this.probeDirs[i]);
      }
    }
    const open = this.probeHits.reduce((a, hit) => a + (hit ? 0 : 1), 0) / this.probeHits.length;
    const target = onScreen * open * (1 - 0.92 * this.cloudOverSun);
    this.visibility += (target - this.visibility) * (1 - Math.exp(-14 * dt));
  }

  /**
   * Núvols a 1/4 de resolució, acumulats amb el fotograma anterior. S'ha de cridar abans de
   * renderitzar l'escena amb la mateixa càmera (la cúpula en llegeix el resultat).
   */
  renderClouds(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera): void {
    if (CLOUDS_OFF) {
      if (!this.historyValid) {
        // Sense núvols: transmitància 1 a tot arreu.
        const color = renderer.getClearColor(new THREE.Color());
        const alpha = renderer.getClearAlpha();
        renderer.setRenderTarget(this.history[0]);
        renderer.setClearColor(0x000000, 1);
        renderer.clear(true, false, false);
        renderer.setRenderTarget(null);
        renderer.setClearColor(color, alpha);
        this.historyValid = true;
      }
      renderer.getDrawingBufferSize(this.domeUniforms.uResolution.value);
      return;
    }
    if (!this.noise) {
      this.noise = this.buildNoise(renderer);
      this.cloudsMat.uniforms.uNoise.value = this.noise.texture;
    }
    renderer.getDrawingBufferSize(this.drawSize);
    const w = Math.max(1, Math.ceil(this.drawSize.x / CLOUD_DOWNSCALE));
    const h = Math.max(1, Math.ceil(this.drawSize.y / CLOUD_DOWNSCALE));
    if (this.history[0].width !== w || this.history[0].height !== h) {
      this.history[0].setSize(w, h);
      this.history[1].setSize(w, h);
      this.historyValid = false;
    }
    this.domeUniforms.uResolution.value.copy(this.drawSize);

    const u = this.cloudsMat.uniforms;
    camera.updateMatrixWorld();
    this.viewRot.extractRotation(camera.matrixWorld);
    u.uInvProj.value.copy(camera.projectionMatrixInverse);
    u.uCamRot.value.copy(this.viewRot);
    u.uCamXZ.value.set(camera.position.x, camera.position.z);
    u.uPrevViewProj.value.copy(this.prevViewProj);
    u.uHistoryValid.value = this.historyValid ? 1 : 0;
    // Només el punt de partida de cada raig canvia d'un fotograma a l'altre. Un jitter dins del
    // píxel no: a 1/4 de resolució, movia la imatge sencera dels núvols ±2 px i el cel tremolava.
    this.frame = (this.frame + 1) % 1024;
    u.uFrame.value = this.frame;
    const [prev, next] = this.history;
    u.uHistory.value = prev.texture;
    this.quad.material = this.cloudsMat;
    renderer.setRenderTarget(next);
    renderer.render(this.quadScene, this.quadCam);

    // Sonda del sol, cada quart de segon, llegida sense aturar la GPU.
    if (!this.probePending && this.probeAge > 0.25) {
      this.probeAge = 0;
      this.quad.material = this.probeMat;
      renderer.setRenderTarget(this.probeRT);
      renderer.render(this.quadScene, this.quadCam);
      this.probePending = true;
      renderer
        .readRenderTargetPixelsAsync(this.probeRT, 0, 0, 1, 1, this.probeBuf)
        .then(() => {
          this.probeCloud = 1 - this.probeBuf[0] / 255;
        })
        .catch(() => {})
        .finally(() => {
          this.probePending = false;
        });
    }
    renderer.setRenderTarget(null);

    this.history = [next, prev];
    this.domeUniforms.uClouds.value = next.texture;
    this.historyValid = true;
    // Vista sense translació: la reprojecció només té en compte el gir.
    this.prevViewProj.copy(this.viewRot).transpose();
    this.prevViewProj.premultiply(camera.projectionMatrix);
  }

  /** Dibuixa el lens flare a sobre de l'escena ja renderitzada. */
  renderFlare(renderer: THREE.WebGLRenderer): void {
    if (this.visibility < 0.004) {
      return;
    }
    renderer.getSize(this.size);
    const w = this.size.x;
    const h = this.size.y;
    if (this.flareCam.right !== w / 2 || this.flareCam.top !== h / 2) {
      this.flareCam.left = -w / 2;
      this.flareCam.right = w / 2;
      this.flareCam.top = h / 2;
      this.flareCam.bottom = -h / 2;
      this.flareCam.updateProjectionMatrix();
    }
    const sx = (this.sunNdc.x * w) / 2;
    const sy = (this.sunNdc.y * h) / 2;
    // Com més centrat el sol, més intensos els reflexos interns de les lents.
    const centered = 1 - Math.min(1, Math.hypot(this.sunNdc.x, this.sunNdc.y) / 1.4);
    for (const f of this.flares) {
      const mat = f.mesh.material as THREE.MeshBasicMaterial;
      const ghost = f.t === 1 ? 1 : 0.55 + 0.75 * centered;
      mat.opacity = f.opacity * this.visibility * ghost;
      f.mesh.position.set(sx * f.t, sy * f.t, 0);
      f.mesh.scale.setScalar(f.size * h);
      if (f.spin !== undefined) {
        f.mesh.rotation.z = Math.atan2(sy, sx) * f.spin;
      }
    }
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.flareScene, this.flareCam);
    renderer.autoClear = autoClear;
  }
}
