// Impostors dels arbres d'ez-tree: lluny de la càmera, cada arbre és un sol quad amb la «foto» de
// l'arbre 3D. Les fotos es fan en carregar el joc (bakeImpostors): per a cada variant, FRAMES vistes al
// voltant de l'arbre, amb el color (sense llum) i la normal de cada píxel. El quad gira cap a la càmera
// sobre l'eix vertical, tria la vista que toca segons des d'on se'l mira i s'il·lumina amb la llum del
// joc, el sol que va i ve amb els núvols inclòs.

import * as THREE from "three";
import { ezLeafTexture, ezVariantIndex, ezVariants, registerLeafMaterial, type EzKind } from "./ezTrees";

/** Vistes al voltant de l'arbre: cada 22,5°. */
const FRAMES = 16;

/** Fotos d'una espècie: una fila per variant i una columna per vista. */
export type ImpostorAtlas = {
  albedo: THREE.Texture;
  /** Normal a l'espai de la vista (rgb) i màscara de fulla (a): el tint de la foto només va a les fulles. */
  normal: THREE.Texture;
  rows: number;
};

const atlases: Partial<Record<EzKind, ImpostorAtlas>> = {};

export function impostorAtlas(kind: EzKind): ImpostorAtlas | undefined {
  return atlases[kind];
}

/** Material del bake: color pla o normal de la vista, i el forat dels rams com al 3D. */
function bakeMaterial(
  mode: "albedo" | "normal",
  leaf: boolean,
  color: THREE.Color,
  map: THREE.Texture | null,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: leaf ? ezLeafTexture() : map },
      uColor: { value: color },
    },
    defines: { NORMAL_PASS: mode === "normal" ? 1 : 0, LEAF: leaf ? 1 : 0, WOOD_MAP: !leaf && map ? 1 : 0 },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec2 vUv;
      void main() {
        vN = normalize(normalMatrix * normal);
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      varying vec3 vN;
      varying vec2 vUv;
      void main() {
        vec3 c = uColor;
        #if LEAF
          vec4 t = texture2D(uMap, vUv);
          if (t.a < 0.45) discard;
          c *= t.rgb;
        #elif WOOD_MAP
          c *= texture2D(uMap, vUv).rgb;
        #endif
        #if NORMAL_PASS
          gl_FragColor = vec4(normalize(vN) * 0.5 + 0.5, float(LEAF));
        #else
          gl_FragColor = vec4(c, 1.0);
        #endif
      }`,
  });
}

/**
 * Fa les fotos de totes les variants de `kind`. `frameW`×`frameH` és la mida de cada vista en píxels:
 * ha de tenir la proporció de l'arbre al joc (amplada de copa : alçada), perquè el quad la té.
 */
export function bakeImpostors(
  renderer: THREE.WebGLRenderer,
  kind: EzKind,
  bark: THREE.MeshStandardMaterial,
  frameW: number,
  frameH: number,
): void {
  const list = ezVariants(kind);
  if (!list.length) {
    return;
  }
  const width = FRAMES * frameW;
  const height = list.length * frameH;
  const target = (clear: THREE.Color, alpha: number) => {
    const rt = new THREE.WebGLRenderTarget(width, height, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      colorSpace: THREE.NoColorSpace,
    });
    return { rt, clear, alpha };
  };
  // El fons té el to de la copa (alfa 0): als mipmaps, la vora no s'enfosqueix.
  const albedoRt = target(new THREE.Color(0.2, 0.24, 0.15), 0);
  const normalRt = target(new THREE.Color(0.5, 0.5, 1.0), 0);

  // Espai normalitzat de les variants: peu a l'origen, alçada 1, radi de copa 1.
  const camera = new THREE.OrthographicCamera(-1, 1, 1, 0, 0.1, 10);
  const scene = new THREE.Scene();
  const passes: { rt: ReturnType<typeof target>; mode: "albedo" | "normal" }[] = [
    { rt: albedoRt, mode: "albedo" },
    { rt: normalRt, mode: "normal" },
  ];

  const prevTarget = renderer.getRenderTarget();
  const prevClear = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  const prevAutoClear = renderer.autoClear;
  const prevShadows = renderer.shadowMap.enabled;
  renderer.autoClear = false;
  renderer.shadowMap.enabled = false;

  for (const { rt, mode } of passes) {
    // L'escorça com al 3D: el color del material per la textura.
    const wood = bakeMaterial(mode, false, bark.color, bark.map);
    const leaf = bakeMaterial(mode, true, new THREE.Color(1, 1, 1), null);
    // Amb un render target, el viewport i el retall són els del target, no els del renderer.
    const t = rt.rt;
    t.viewport.set(0, 0, width, height);
    t.scissorTest = false;
    renderer.setRenderTarget(t);
    renderer.setClearColor(rt.clear, rt.alpha);
    renderer.clear(true, true, true);
    t.scissorTest = true;
    list.forEach((v, row) => {
      const meshes = [new THREE.Mesh(v.wood, wood), new THREE.Mesh(v.leaf, leaf)];
      scene.add(...meshes);
      for (let f = 0; f < FRAMES; f++) {
        // Vista f: la càmera a l'azimut f·360°/FRAMES (0 = +Z) mirant el tronc.
        const a = (f / FRAMES) * Math.PI * 2;
        camera.position.set(Math.sin(a) * 4, 0, Math.cos(a) * 4);
        camera.lookAt(0, 0, 0);
        t.viewport.set(f * frameW, row * frameH, frameW, frameH);
        t.scissor.set(f * frameW, row * frameH, frameW, frameH);
        renderer.setRenderTarget(t);
        renderer.render(scene, camera);
      }
      scene.remove(...meshes);
    });
    wood.dispose();
    leaf.dispose();
  }

  for (const { rt } of passes) {
    rt.rt.scissorTest = false;
    rt.rt.viewport.set(0, 0, width, height);
  }
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevClear, prevAlpha);
  renderer.autoClear = prevAutoClear;
  renderer.shadowMap.enabled = prevShadows;

  atlases[kind] = { albedo: albedoRt.rt.texture, normal: normalRt.rt.texture, rows: list.length };
  console.info(`[impostors] ${kind}: ${list.length} variants × ${FRAMES} vistes, ${width}×${height} px`);
}

// --- Material: el quad es gira cap a la càmera i agafa la vista i la normal de l'atles ---

const VERTEX_PARS = /* glsl */ `
  uniform float uImpFrames;
  uniform float uImpRows;
  attribute float aImpVariant;
  varying vec2 vImpUv;
  varying vec3 vImpRight;
  varying vec3 vImpDir;
`;

/** Substitueix project_vertex: posició del quad orientat i coordenades de la vista a l'atles. */
const VERTEX_PROJECT = /* glsl */ `
  vec4 impC = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float impSx = length(instanceMatrix[0].xyz);
  float impSy = length(instanceMatrix[1].xyz);
  vec2 impTo = cameraPosition.xz - impC.xz;
  vec3 impDir = normalize(vec3(impTo.x, 0.0, impTo.y) + vec3(1e-5, 0.0, 0.0));
  vec3 impRight = vec3(impDir.z, 0.0, -impDir.x);
  // Gir de la instància (al voltant de Y) i azimut de la càmera vist des de l'arbre: la vista és la
  // de l'azimut relatiu, com si la càmera del bake hagués girat amb l'arbre.
  float impYaw = atan(-instanceMatrix[0].z, instanceMatrix[0].x);
  float impAz = atan(impDir.x, impDir.z);
  float impStep = 6.2831853 / uImpFrames;
  float impF = mod(floor((impAz - impYaw) / impStep + 0.5), uImpFrames);
  vImpUv = vec2((impF + uv.x) / uImpFrames, (aImpVariant + uv.y) / uImpRows);
  vImpRight = impRight;
  vImpDir = impDir;
  vec3 impW = impC.xyz + impRight * (position.x * impSx) + vec3(0.0, position.y * impSy, 0.0);
  vec4 mvPosition = viewMatrix * vec4(impW, 1.0);
  gl_Position = projectionMatrix * mvPosition;
`;

const FRAGMENT_PARS = /* glsl */ `
  uniform sampler2D uImpAlbedo;
  uniform sampler2D uImpNormal;
  varying vec2 vImpUv;
  varying vec3 vImpRight;
  varying vec3 vImpDir;
`;

/** Llindar de l'alfa: més baix que al 3D, perquè als mipmaps la vora es mitjana amb el fons. */
const ALPHA_CUT = 0.4;

function patchVertex(shader: { vertexShader: string; uniforms: Record<string, THREE.IUniform> }, atlas: ImpostorAtlas) {
  shader.uniforms.uImpFrames = { value: FRAMES };
  shader.uniforms.uImpRows = { value: atlas.rows };
  shader.uniforms.uImpAlbedo = { value: atlas.albedo };
  shader.uniforms.uImpNormal = { value: atlas.normal };
  shader.vertexShader = VERTEX_PARS + shader.vertexShader
    .replace("#include <project_vertex>", VERTEX_PROJECT)
    .replace("#include <worldpos_vertex>", "vec4 worldPosition = vec4(impW, 1.0);");
}

/** Material estàndard del joc amb el quad orientat: llum, ombres rebudes i boira com la resta. */
class ImpostorMaterial extends THREE.MeshStandardMaterial {
  atlas: ImpostorAtlas | null = null;

  constructor() {
    super({ roughness: 0.85, alphaTest: ALPHA_CUT });
    this.onBeforeCompile = (shader) => {
      if (!this.atlas) {
        return;
      }
      patchVertex(shader, this.atlas);
      shader.fragmentShader = FRAGMENT_PARS + shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          /* glsl */ `
          // L'alfa de la foto passa al material: alphaTest o alphaHash (opció Gràfics) fan el retall.
          vec4 impA = texture2D(uImpAlbedo, vImpUv);
          diffuseColor.a *= impA.a;
          float impLeaf = texture2D(uImpNormal, vImpUv).a;
          #ifdef USE_COLOR
            diffuseColor.rgb *= impA.rgb * mix(vec3(1.0), vColor, step(0.5, impLeaf));
          #else
            diffuseColor.rgb *= impA.rgb;
          #endif
          `,
        )
        .replace(
          "#include <normal_fragment_begin>",
          /* glsl */ `
          vec3 impN = texture2D(uImpNormal, vImpUv).xyz * 2.0 - 1.0;
          vec3 impNw = normalize(vImpRight * impN.x + vec3(0.0, impN.y, 0.0) + vImpDir * impN.z);
          vec3 normal = normalize((viewMatrix * vec4(impNw, 0.0)).xyz);
          vec3 nonPerturbedNormal = normal;
          `,
        );
    };
  }

  override copy(source: ImpostorMaterial): this {
    super.copy(source);
    this.atlas = source.atlas;
    return this;
  }

  override customProgramCacheKey(): string {
    return "impostor";
  }
}

/** Ombra: el mateix quad (girat cap al sol) i el mateix retall. */
class ImpostorDepthMaterial extends THREE.MeshDepthMaterial {
  atlas: ImpostorAtlas | null = null;

  constructor() {
    super({ depthPacking: THREE.RGBADepthPacking });
    this.onBeforeCompile = (shader) => {
      if (!this.atlas) {
        return;
      }
      patchVertex(shader, this.atlas);
      shader.fragmentShader = FRAGMENT_PARS + shader.fragmentShader.replace(
        "#include <alphatest_fragment>",
        `if (texture2D(uImpAlbedo, vImpUv).a < ${ALPHA_CUT}) discard;`,
      );
    };
  }

  override copy(source: ImpostorDepthMaterial): this {
    super.copy(source);
    this.atlas = source.atlas;
    return this;
  }

  override customProgramCacheKey(): string {
    return "impostor-depth";
  }
}

const quad = new THREE.PlaneGeometry(2, 1).translate(0, 0.5, 0);
const materials: Partial<Record<EzKind, { color: ImpostorMaterial; depth: ImpostorDepthMaterial }>> = {};

function materialsFor(kind: EzKind, atlas: ImpostorAtlas) {
  let m = materials[kind];
  if (!m) {
    const color = new ImpostorMaterial();
    color.atlas = atlas;
    registerLeafMaterial(color, ALPHA_CUT);
    const depth = new ImpostorDepthMaterial();
    depth.atlas = atlas;
    m = materials[kind] = { color, depth };
  }
  return m;
}

/** On va cada impostor: com un arbre d'ez-tree (radi de copa i alçada en metres). */
export type ImpostorPlace = { x: number; y: number; z: number; yaw: number; height: number; radius: number; tint: THREE.Color };

/** Un InstancedMesh amb un quad per arbre. L'ordre de les instàncies és el de `places`. */
export function buildImpostors(kind: EzKind, places: ImpostorPlace[]): THREE.InstancedMesh | null {
  const atlas = atlases[kind];
  if (!atlas || !places.length) {
    return null;
  }
  const { color, depth } = materialsFor(kind, atlas);
  const geo = quad.clone();
  const variant = new Float32Array(places.length);
  const mesh = new THREE.InstancedMesh(geo, color, places.length);
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  places.forEach((p, i) => {
    variant[i] = ezVariantIndex(p.x, p.z, atlas.rows);
    quat.setFromAxisAngle(up, p.yaw);
    mesh.setMatrixAt(i, m.compose(pos.set(p.x, p.y, p.z), quat, scale.set(p.radius, p.height, p.radius)));
    mesh.setColorAt(i, p.tint);
  });
  geo.setAttribute("aImpVariant", new THREE.InstancedBufferAttribute(variant, 1));
  mesh.customDepthMaterial = depth;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // El quad és la copa: la seva ombra es treu amb la de les fulles quan el fotograma no hi cap.
  mesh.userData.foliageCast = true;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) {
    mesh.instanceColor.needsUpdate = true;
  }
  // El quad gira al shader: l'esfera ha de cobrir l'arbre sencer des de qualsevol banda.
  mesh.computeBoundingSphere();
  return mesh;
}
