import { installReviewOrbit } from "./reviewOrbit";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { gunzipSync } from "three/examples/jsm/libs/fflate.module.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
import { addWorldDetail, houseWear, setGroundHeights, setHouseWear, weatherUniforms } from "./detail";
import {
  asphaltMaps,
  barkMap,
  concreteDetail,
  plasticDetail,
  dirtDetail,
  trackGravelDetail,
  TRACK_GRAVEL_M,
  foliageMap,
  groundDetail,
  plantSpriteMap,
  plasterDetail,
  plateMap,
  roofTileDetail,
  sheetRoofDetail,
  stoneDetail,
  drystoneDetail,
  flagstoneDetail,
  pavingDetail,
  brickDetail,
  adobeDetail,
  BRICK_GRID,
  ROOF_TILE_GRID,
  ARABIC_TILE,
  weatherMap,
  tyreMap,
  tyreSidewallMap,
  windowGlassMap,
} from "./textures";
import { Autopilot } from "./autopilot";
import { RoofEdgeTiles } from "./roofTiles";
import { AirParticles } from "./airParticles";
import { CraneFlocks } from "./birds";
import { Sky, type SkyLook, sunDirection } from "./sky";
import { EngineAudio } from "./engineAudio";
import { Speedometer } from "./speedometer";
import { engineLoad, newGearbox, R12, resetGearbox, shiftGear, stepGearbox, stepSpeed, stepSteer, turnRadius, yawRate } from "./vehicle";
import { applyWaterMaterial, setWaterEnvironment, waterTime } from "./water";
import { buildHouseCenters, houseCenterToClient, houseIdFromHit, resolveHouseRef } from "./housePick";
import { inject as injectAnalytics } from "@vercel/analytics";
import { MotionBlur } from "./motionBlur";
import { TouchControls } from "./touchControls";
import { StreetViewPane } from "./streetViewPane";
import { buildFieldProps, fieldClassAt, injectFieldShader, loadFields, MAIZE_CELL_M, MAIZE_NEAR_M, maizeEdgeCells } from "./fields";
import { buildSurveyVegetation, loadVegetationMap, surveyHides, surveyNearVegetation, type NearVegetation } from "./vegetation";
import {
  applyLeafAlpha,
  buildEzTrees,
  hasEzTrees,
  LEAF_TAG,
  loadEzTrees,
  setLeafHash,
  setLeafWind,
  updateLeafWind,
  type EzKind,
  type EzPlace,
} from "./ezTrees";
import { bakeImpostors, buildImpostors, impostorAtlas } from "./impostors";
import { type Lang, setLang, t } from "./i18n";

type SpawnData = {
  position: { x: number; y: number; z: number };
  rotation_y_deg: number;
};

// Raycast accelerat amb BVH: la calçada i les parets es consulten desenes de cops per fotograma.
THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
// El BVH del terreny i de la calçada (centenars de trossos) es construeix la primera vegada que un
// raig hi passa, no en carregar: només calen els trossos per on circula el cotxe.
// L'esfera envolupant es comprova abans de tot (acceleratedRaycast no ho fa: inverteix la matriu i
// baixa pel BVH de cada malla), així un raig descarta de seguida els centenars de trossos que no toca.
// Les malles estàtiques (matrixAutoUpdate = false) desen l'esfera en coordenades del món.
const raycastSphere = new THREE.Sphere();

/**
 * El BVH reordena l'índex de la geometria in situ. El GLTFLoader fa compartir el mateix índex a
 * les malles amb la mateixa topologia (els 256 trossos de terreny, per exemple): sense una còpia
 * pròpia, construir el BVH d'un tros desquadra el dels altres i el raig travessa el terra.
 */
function computeOwnBoundsTree(geometry: THREE.BufferGeometry): void {
  if (geometry.index) {
    geometry.setIndex(geometry.index.clone());
  }
  geometry.computeBoundsTree();
}

THREE.Mesh.prototype.raycast = function (this: THREE.Mesh, raycaster: THREE.Raycaster, intersects: THREE.Intersection[]) {
  let sphere = this.userData.worldSphere as THREE.Sphere | undefined;
  if (!sphere) {
    if (!this.geometry.boundingSphere) {
      this.geometry.computeBoundingSphere();
    }
    sphere = raycastSphere.copy(this.geometry.boundingSphere!).applyMatrix4(this.matrixWorld);
    if (!this.matrixAutoUpdate) {
      this.userData.worldSphere = sphere.clone();
    }
  }
  if (!raycaster.ray.intersectsSphere(sphere)) {
    return;
  }
  if (this.userData.lazyBvh && !this.geometry.boundsTree) {
    computeOwnBoundsTree(this.geometry);
  }
  acceleratedRaycast.call(this, raycaster, intersects);
};

type SurfaceKind = "road" | "building" | "roof" | "prop" | "terrain" | "green" | "water" | "water_volume";

/** Capa dels detalls petits (façanes, plantes): els veu la càmera principal però no el minimapa,
 * el mapa gran ni el mapa d'ombres. */
const DETAIL_LAYER = 1;

// Temps de càrrega per fase (consola: "[càrrega]"), per saber on cal optimitzar.
const LOAD_T0 = performance.now();
let loadLast = LOAD_T0;
const loadTimings: Record<string, number> = {};
function markLoad(phase: string): void {
  const now = performance.now();
  loadTimings[phase] = Math.round(now - loadLast);
  loadLast = now;
}
(window as unknown as { __loadTimings: Record<string, number> }).__loadTimings = loadTimings;

const keys = new Set<string>();

// --- Opcions (tecla O): es desen al navegador ---

type Settings = {
  /** Idioma de la interfície. */
  language: Lang;
  hideStreetNames: boolean;
  /** Amaga el minimapa (el mapa gran, amb la M, continua funcionant). */
  hideMinimap: boolean;
  hideSpeedometer: boolean;
  hideCoords: boolean;
  hideFps: boolean;
  motionBlur: boolean;
  airParticles: boolean;
  /** Gràfics: suavitzat de vores (MSAA) del context de WebGL, que només es fixa en carregar la pàgina.
   * Treu l'aliasing de les reixes i de les persianes fines quan es mou la càmera. */
  antialias: boolean;
  manualGears: boolean;
  engineSound: boolean;
  /** Gràfics: fulles amb alfa «hash», que deixen veure a través de la copa també de lluny. */
  foliageHash: boolean;
  /** Gràfics: les fulles dels arbres detallats es mouen amb el vent. */
  foliageWind: boolean;
  /** Gràfics: fins on els arbres són d'ez-tree en 3D (m). */
  treeDetailM: number;
  /** Gràfics: teulades. «basic»: relleu de teula al shader; «detailed»: a més, teules en 3D al
   * ràfec, als cantells i al carener, a prop de la càmera (roofTiles.ts). */
  roofDetail: RoofDetail;
  /** Gràfics: sostre de fotogrames per segon (0 = sense límit). */
  fpsCap: number;
  /** Gràfics: moment del dia (posició del sol, cel i llum). Fix: el dia no avança. */
  timeOfDay: TimeOfDay;
};
const SETTINGS_KEY = "abraveses-racing.settings";
type RoofDetail = "basic" | "detailed";

type TimeOfDay = "morning" | "midMorning" | "afternoon" | "dusk";
/**
 * Moments del dia fixos, amb el sol real d'Abraveses (41,99° N, 5,90° O) el 15 de juliol, en hora
 * oficial (CEST), calculat amb l'algorisme de la NOAA: surt a les 7:00 pel rumb 59° i es pon a les
 * 21:58 pel 301°; al migdia solar (14:30) és al sud a 70°, no es veuria mai des de la càmera i
 * no s'hi ofereix. `azimuthDeg` és el rumb des del nord. El sol que es veu
 * (`visibleElevationDeg`) pot ser més baix que la llum (`lightElevationDeg`): al mig matí, així surt
 * dins del pla de la càmera de persecució sense que les ombres s'allarguin tant que enfosqueixin els
 * carrers (a 34°, l'ombra del cotxe era una taca negra que tapava el carrer). Els valors del cel
 * (exposició, calitja, balanç de blancs) s'han triat calculant el color de pantalla del zenit i de
 * l'horitzó. El mig matí és el cel i la llum de sempre del joc.
 */
const TIME_OF_DAY: Record<
  TimeOfDay,
  {
    azimuthDeg: number;
    visibleElevationDeg: number;
    lightElevationDeg: number;
    exposure: number;
    haze: number;
    whiteBalance: [number, number, number];
    sun: [number, number];
    ambient: [number, number];
    hemi: [number, number, number];
  }
> = {
  // 9:30: rumb 82,9°, 25,3° d'alçada.
  morning: {
    azimuthDeg: 82.9,
    visibleElevationDeg: 18,
    lightElevationDeg: 25.3,
    exposure: 1.0,
    haze: 0.8,
    whiteBalance: [0.8, 0.94, 1.22],
    sun: [0xfff0dc, 1.0],
    ambient: [0xf2eee6, 0.46],
    hemi: [0xd2e0ec, 0xc2a06c, 0.6],
  },
  // Cap a les 12:00 (real: rumb 111°, 53°), amb la llum una mica més baixa.
  midMorning: {
    azimuthDeg: 116.565,
    visibleElevationDeg: 11,
    lightElevationDeg: 46,
    exposure: 0.9,
    haze: 0.7,
    whiteBalance: [0.78, 0.94, 1.24],
    sun: [0xfff6e8, 1.08],
    ambient: [0xf6f0e4, 0.5],
    hemi: [0xd5e2ea, 0xc9a56c, 0.62],
  },
  // 18:30: rumb 267,5°, 36,2° d'alçada.
  afternoon: {
    azimuthDeg: 267.5,
    visibleElevationDeg: 18,
    lightElevationDeg: 36.2,
    exposure: 1.0,
    haze: 0.8,
    whiteBalance: [0.8, 0.94, 1.22],
    sun: [0xffecd2, 1.02],
    ambient: [0xf6eee0, 0.46],
    hemi: [0xd5dde6, 0xc9a46a, 0.6],
  },
  // 21:15, hora daurada: rumb 293,5°. El sol és just sobre l'horitzó. El balanç de blancs és gairebé
  // neutre, perquè el cel passi per taronja i corall fins al blau-violeta de dalt (el color el posa la
  // dispersió de Rayleigh i Mie, no un filtre que ho groguegi tot).
  dusk: {
    azimuthDeg: 293.5,
    visibleElevationDeg: 3.0,
    lightElevationDeg: 4.0,
    exposure: 1.3,
    haze: 1.2,
    whiteBalance: [1.0, 0.9, 0.84],
    sun: [0xff9a5c, 1.0],
    ambient: [0xf0c0b0, 0.36],
    hemi: [0xb8b8e0, 0xa8704c, 0.42],
  },
};

/** Direcció del sol (vector del món: x = est, z = sud) a partir del rumb i l'elevació. */
function sunFromAzimuth(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  return sunDirection(Math.sin(az), -Math.cos(az), elevationDeg);
}

function skyLook(t: (typeof TIME_OF_DAY)[TimeOfDay]): SkyLook {
  return {
    sunDir: sunFromAzimuth(t.azimuthDeg, t.visibleElevationDeg),
    lightDir: sunFromAzimuth(t.azimuthDeg, t.lightElevationDeg),
    exposure: t.exposure,
    haze: t.haze,
    whiteBalance: t.whiteBalance,
  };
}

function loadSettings(): Settings {
  const defaults: Settings = {
    language: "ca",
    hideStreetNames: false,
    hideMinimap: false,
    hideSpeedometer: false,
    hideCoords: false,
    hideFps: false,
    motionBlur: false,
    airParticles: true,
    antialias: false,
    manualGears: false,
    engineSound: true,
    foliageHash: true,
    foliageWind: true,
    // Al mòbil, menys arbres detallats.
    treeDetailM: window.matchMedia("(pointer: coarse)").matches ? 70 : 150,
    // Al mòbil, sense teules 3D a les vores.
    roofDetail: window.matchMedia("(pointer: coarse)").matches ? "basic" : "detailed",
    fpsCap: 60,
    timeOfDay: "midMorning",
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const loaded: Settings = raw ? { ...defaults, ...(JSON.parse(raw) as Partial<Settings>) } : defaults;
    if (!(loaded.timeOfDay in TIME_OF_DAY)) {
      loaded.timeOfDay = defaults.timeOfDay;
    }
    if (loaded.roofDetail !== "basic" && loaded.roofDetail !== "detailed") {
      loaded.roofDetail = defaults.roofDetail;
    }
    return loaded;
  } catch {
    return defaults;
  }
}

function saveSettings(): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Sense emmagatzematge (finestra privada, etc.): l'opció val només per a aquesta sessió.
  }
}

const settings = loadSettings();
setLeafWind(settings.foliageWind);

/** Opcions per amagar cada element de l'HUD: casella, ajust i classe de `<html>` que l'amaga (CSS). */
const HUD_TOGGLES = [
  { input: "opt-hide-minimap", key: "hideMinimap", cls: "no-minimap" },
  { input: "opt-hide-speedometer", key: "hideSpeedometer", cls: "no-speedometer" },
  { input: "opt-hide-coords", key: "hideCoords", cls: "no-coords" },
  { input: "opt-hide-fps", key: "hideFps", cls: "no-fps" },
] as const;
setLang(settings.language);
setLoading(t("loading.village"));

const scene = new THREE.Scene();
// Color de reserva: la cúpula del cel tapa el fons i la boira pren el color del cel (vegeu sky.ts).
// Horitzó del cel (sky.ts): calitja clara, ja blava. El rebot de les parets continua càlid.
const SKY = 0xd2e3f0;
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 90, 480);
const sky = new Sky(skyLook(TIME_OF_DAY[settings.timeOfDay]), DETAIL_LAYER);
scene.add(sky.dome);
const craneFlocks = new CraneFlocks(scene);

/** Maj+V: el joc a la meitat esquerra i Street View a la dreta (independent del mode dev). */
let splitView = false;
/** Amplada CSS de la vista del joc: tota la finestra, o la meitat amb la pantalla partida. */
function gameWidth(): number {
  return splitView ? Math.floor(window.innerWidth / 2) : window.innerWidth;
}

// La boira tapa del tot a 480 m: més enllà no cal dibuixar res.
const camera = new THREE.PerspectiveCamera(60, gameWidth() / window.innerHeight, 0.2, 600);
camera.layers.enable(DETAIL_LAYER);
const airParticles = new AirParticles(
  scene,
  camera,
  sky.visibleSunDir,
  DETAIL_LAYER,
);
airParticles.setEnabled(settings.airParticles);
const renderer = new THREE.WebGLRenderer({
  // Per defecte, sense MSAA: a 1,5× ja es busca el refresc de 120 Hz, i les vores costaven més que
  // pintar el poble. L'opció «Suavitzat de vores» el torna a encendre (cal recarregar la pàgina).
  antialias: settings.antialias,
  powerPreference: "high-performance",
});
renderer.setSize(gameWidth(), window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.info.autoReset = false;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.14;
renderer.domElement.tabIndex = 0;
renderer.domElement.style.outline = "none";
document.body.appendChild(renderer.domElement);
const motionBlur = new MotionBlur();
renderer.domElement.addEventListener("pointerdown", () => {
  renderer.domElement.focus();
});

// L'ombra oberta ve del rebot, no d'apujar el sol. Una paret vertical rep la meitat del cel i
// la meitat del terra: el blau i l'herba la pintaven de formigó. Aquí el cel és pàl·lid i el
// terra és pols i calç, que és el que es reflecteix als carrers.
const ambientLight = new THREE.AmbientLight(0xf6f0e4, 0.5);
const hemiLight = new THREE.HemisphereLight(0xd5e2ea, 0xc9a56c, 0.62);
scene.add(ambientLight, hemiLight);
// El mapa d'ombres segueix el cotxe, desplaçat cap on mira la càmera (vegeu followSun).
// La caixa fa els mateixos 100 m que abans (2048 px, ~5 cm per texel; 1024 si el fotograma
// no hi cap, vegeu l'escala de qualitat): eixamplar-la omplia el mapa amb les choperes i es
// menjava els FPS. En canvi, posar-la més endavant fa que els arbres que es veuen davant hi
// entrin sense dibuixar-ne més.
// La llum ve de `lightElevationDeg` del moment del dia (vegeu TIME_OF_DAY), i la caixa de l'ombra
// se situa a 160 m en aquesta direcció.
const SUN_OFFSET = new THREE.Vector3();
const SHADOW_HALF_M = 50;
const SHADOW_AHEAD_M = 30;
const SHADOW_MAP_FULL = 2048;
const SHADOW_MAP_TIGHT = 1024;
/** Intensitat del sol sense núvols al davant (la del moment del dia). */
let sunIntensity = 1;
const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.castShadow = true;
sun.shadow.mapSize.set(SHADOW_MAP_FULL, SHADOW_MAP_FULL);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 400;
sun.shadow.camera.left = -SHADOW_HALF_M;
sun.shadow.camera.right = SHADOW_HALF_M;
sun.shadow.camera.top = SHADOW_HALF_M;
sun.shadow.camera.bottom = -SHADOW_HALF_M;
sun.shadow.camera.updateProjectionMatrix();
sun.shadow.bias = -0.00035;
sun.shadow.normalBias = 0.025;
// 3,4 i no 4,6: el nucli del PCF suau creix amb el radi i es menja els FPS. L'ombra
// oberta ve del rebot; el radi només n'estova la vora.
sun.shadow.radius = 3.4;
scene.add(sun);
scene.add(sun.target);

/** Aplica un moment del dia: cel, sol (direcció, color i intensitat), llum ambient i ombra. */
function applyTimeOfDay(name: TimeOfDay): void {
  const t = TIME_OF_DAY[name];
  const look = skyLook(t);
  sky.setLook(look);
  airParticles.setSunDirection(sky.visibleSunDir);
  SUN_OFFSET.copy(look.lightDir).multiplyScalar(160);
  sun.position.copy(SUN_OFFSET);
  sun.color.setHex(t.sun[0]);
  sunIntensity = t.sun[1];
  sun.intensity = sunIntensity;
  ambientLight.color.setHex(t.ambient[0]);
  ambientLight.intensity = t.ambient[1];
  hemiLight.color.setHex(t.hemi[0]);
  hemiLight.groundColor.setHex(t.hemi[1]);
  hemiLight.intensity = t.hemi[2];
}
applyTimeOfDay(settings.timeOfDay);

// L'escena i el món no es mouen: amb matrixAutoUpdate, three.js forçaria a recalcular la matriu de
// cada objecte estàtic a cada render (principal i minimapa), encara que estiguin congelats.
scene.matrixAutoUpdate = false;
const worldRoot = new THREE.Group();
worldRoot.matrixAutoUpdate = false;
scene.add(worldRoot);

const kart = new THREE.Group();
kart.rotation.order = "YXZ"; // rumb, després capcineig i balanceig segons el terreny
scene.add(kart);
// Rodes animades: `spin` giren amb la distància recorreguda, `steer` són les davanteres.
const kartWheels = { spin: [] as THREE.Object3D[], steer: [] as THREE.Object3D[] };
/** Pilots del darrere: s'il·luminen en frenar. */
let taillightMat: THREE.MeshStandardMaterial | null = null;
let brakeLightsOn = false;
const TAIL_IDLE = 0.08;
/** Enceses: es distingeixen de l'apagat, sense enlluernar. */
const TAIL_BRAKE = 0.38;

let spawn: SpawnData = {
  position: { x: 0, y: 3, z: 0 },
  rotation_y_deg: 0,
};

const state = {
  speed: 0,
  heading: 0,
  /** Posició del volant (−1..1), amb inèrcia. */
  steer: 0,
  /** El model té les rodes tocant y = 0; només un pèl per sobre de la calçada. */
  wheelOffset: 0.02,
  /** Inclinació de la carrosseria segons el terreny (rad). */
  pitch: 0,
  /** Capcineig extra per acceleració/frenada (rad), sumat a `pitch`. */
  accelPitch: 0,
  roll: 0,
  verticalVelocity: 0,
  /**
   * Derrapatge (rad): la marxa va cap a `heading + driftAngle`, el morro cap a `heading`.
   * Positiu quan la cua surt girant a la dreta.
   */
  driftAngle: 0,
};
const gearbox = newGearbox();

const GRAVITY = 38;
const HOP_VELOCITY = 10.5;

// Mostres de "és a la calçada": una mica dins la carrosseria (4,35 × 1,64 m) perquè
// els voladissos puguin sobresortir com als carrers estrets reals.
const KART_HALF_W = 0.7;
const KART_HALF_L = 1.6;
const WALL_CHECK_M = 2.3;

/**
 * Tres càmeres de persecució. La del mig és la de sempre; Z les alterna
 * (normal → oberta → curses). `back`/`up` són metres darrere i per sobre del cotxe.
 */
type CameraPreset = {
  back: number;
  up: number;
  /** Punt de mirada, metres sobre el terra del cotxe. */
  lookUp: number;
  /** Mirada avançada al llarg de la marxa (m): les de curses miren la carretera. */
  lookAhead: number;
  /** Camp de visió vertical (graus). */
  fov: number;
};
const CAM_PRESETS: CameraPreset[] = [
  // Curses: més a prop i més baixa que la normal, amb el cotxe sencer i la carretera al davant.
  { back: 6.8, up: 2.35, lookUp: 1.15, lookAhead: 12, fov: 62 },
  // La de sempre.
  { back: 10.5, up: 4.2, lookUp: 1.4, lookAhead: 0, fov: 60 },
  // Oberta: alta, enrere i inclinada, amb prou camp perquè hi entri l'horitzó.
  { back: 18, up: 11, lookUp: 2.2, lookAhead: 6, fov: 78 },
];
/** Es comença per la del mig. */
let camPresetIndex = 1;

function camPreset(): CameraPreset {
  return CAM_PRESETS[camPresetIndex];
}

function camPresetDist(preset: CameraPreset = camPreset()): number {
  return Math.hypot(preset.back, preset.up);
}

function camPresetPitch(preset: CameraPreset = camPreset()): number {
  return Math.atan2(preset.up, preset.back);
}

/** Textures de detall procedurals, generades un sol cop (vegeu textures.ts). */
const asphalt = asphaltMaps();
const detailTextures = {
  ground: groundDetail(),
  asphalt: asphalt.albedo,
  asphaltSurface: asphalt.surface,
  dirt: dirtDetail(),
  concrete: concreteDetail(),
  plastic: plasticDetail(),
  plaster: plasterDetail(),
  stone: stoneDetail(),
  drystone: drystoneDetail(),
  flagstone: flagstoneDetail(),
  paving: pavingDetail(),
  brick: brickDetail(),
  adobe: adobeDetail(),
  roofTiles: roofTileDetail(),
  // 17 cm d'ona al fibrociment i 40 cm de costella a la xapa grecada.
  roofFibro: sheetRoofDetail(10, 0, 62),
  roofMetal: sheetRoofDetail(8, 0.55, 63),
  weather: weatherMap(),
};
weatherUniforms.uWeatherMap.value = detailTextures.weather;
// Teulades, asfalt i murs es veuen de biaix: amb poca anisotropia el gra i el morter
// surten serrats (el mipmap isotròpic els esborra o els deixa a graons).
const detailAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
for (const tex of [
  detailTextures.roofTiles,
  detailTextures.roofFibro,
  detailTextures.roofMetal,
  detailTextures.asphalt,
  detailTextures.asphaltSurface,
  detailTextures.brick,
  detailTextures.stone,
  detailTextures.drystone,
  detailTextures.flagstone,
  detailTextures.paving,
  detailTextures.adobe,
  detailTextures.plaster,
  detailTextures.weather,
]) {
  tex.anisotropy = detailAniso;
  tex.needsUpdate = true;
}

const raycaster = new THREE.Raycaster();
raycaster.firstHitOnly = true;
const down = new THREE.Vector3(0, -1, 0);
const rayOrigin = new THREE.Vector3();
const rayDir = new THREE.Vector3();
// Només la calçada: el terreny dens faria el raycast massa car i no és conduïble.
const roadMeshes: THREE.Object3D[] = [];
/** Làmina d'aigua: el cotxe circula pel llit, per sota. */
const waterMeshes: THREE.Object3D[] = [];
/** Terra on es pot circular: calçada i terreny. Les col·lisions són només contra models 3D. */
const groundMeshes: THREE.Object3D[] = [];
const wallMeshes: THREE.Object3D[] = [];
/** Teulades: un tronc que hi cau a sota és dins la casa i no es planta. */
const roofMeshes: THREE.Object3D[] = [];
/** Parets de casa (sense pals): per saber si la càmera és a dins d'una. */
const houseShellMeshes: THREE.Mesh[] = [];

/** Graella (x, z) de les malles de terra: un raig vertical només prova els trossos que té a sota
 *  (2–6) en lloc dels ~400 de calçada i terreny. Es fan uns 17 raigs així per fotograma. */
const GROUND_CELL_M = 32;
const groundCells = new Map<number, { ground: THREE.Object3D[]; road: THREE.Object3D[] }>();
const NO_MESHES: { ground: THREE.Object3D[]; road: THREE.Object3D[] } = { ground: [], road: [] };

function groundCellKey(ix: number, iz: number): number {
  return (ix + 32768) * 65536 + (iz + 32768);
}

function indexGroundMeshes(): void {
  const box = new THREE.Box3();
  const roads = new Set(roadMeshes);
  for (const mesh of groundMeshes) {
    box.setFromObject(mesh);
    for (let ix = Math.floor(box.min.x / GROUND_CELL_M); ix <= Math.floor(box.max.x / GROUND_CELL_M); ix++) {
      for (let iz = Math.floor(box.min.z / GROUND_CELL_M); iz <= Math.floor(box.max.z / GROUND_CELL_M); iz++) {
        const key = groundCellKey(ix, iz);
        let cell = groundCells.get(key);
        if (!cell) {
          cell = { ground: [], road: [] };
          groundCells.set(key, cell);
        }
        cell.ground.push(mesh);
        if (roads.has(mesh)) {
          cell.road.push(mesh);
        }
      }
    }
  }
}

function groundCellAt(x: number, z: number): { ground: THREE.Object3D[]; road: THREE.Object3D[] } {
  return groundCells.get(groundCellKey(Math.floor(x / GROUND_CELL_M), Math.floor(z / GROUND_CELL_M))) ?? NO_MESHES;
}

const textureLoader = new THREE.TextureLoader();
let terrainSizeM = 700;
/** Costat (m) de la zona central amb ortofoto d'alta resolució; 0 = només la textura general. */
let orthoCenterM = 0;
let terrainMaterial: THREE.MeshStandardMaterial | null = null;
let roofMaterial: THREE.MeshStandardMaterial | null = null;
let roofFibroMaterial: THREE.MeshStandardMaterial | null = null;
let roofMetalMaterial: THREE.MeshStandardMaterial | null = null;
let assetCacheKey = "1";

type FetchedBytes = { ok: boolean; status: number; buffer: ArrayBuffer };

// Descàrregues en paral·lel: en saber la clau de memòria cau (world_meta) es demanen tots els
// fitxers alhora, i cada carregador reaprofita la seva petició en lloc de començar-la tard.
const prefetchCache = new Map<string, Promise<FetchedBytes>>();

/** Mida coneguda, per omplir la barra abans que arribi Content-Length. */
const LOAD_BYTES: Record<string, number> = {
  world: 15_286_363,
  village: 18_459_646,
  terrain: 5_306_572,
  "terrain-center": 3_205_057,
  cards: 141_773,
  streets: 47_255,
};

/** Les baixades omplen aquest tram; el muntatge (GLB, vegetació, shaders) la resta. */
const DOWNLOAD_BUDGET = 0.72;
const CPU_BUDGET = 1 - DOWNLOAD_BUDGET;
let trackedIds: string[] = [];
const trackedState = new Map<string, { loaded: number; total: number }>();
let cpuShare = 0;
let loadingShown = -1;
let loadingPaintQueued = false;

function armDownloadProgress(ids: string[]): void {
  trackedIds = ids;
  for (const id of ids) {
    trackedState.set(id, { loaded: 0, total: LOAD_BYTES[id] ?? 1 });
  }
}

function noteDownload(id: string, loaded: number, total: number): void {
  const planned = LOAD_BYTES[id] ?? Math.max(loaded, 1);
  const totalBytes = total > 0 ? total : planned;
  trackedState.set(id, { loaded: Math.min(loaded, totalBytes), total: totalBytes });
  scheduleLoadingPaint();
}

function downloadFraction(): number {
  let expect = 0;
  let got = 0;
  for (const id of trackedIds) {
    const slot = trackedState.get(id);
    const total = slot?.total || LOAD_BYTES[id] || 1;
    expect += total;
    got += Math.min(slot?.loaded ?? 0, total);
  }
  return expect > 0 ? got / expect : 0;
}

function paintLoading(): void {
  const percent = Math.round(Math.min(1, DOWNLOAD_BUDGET * downloadFraction() + cpuShare) * 100);
  if (percent === loadingShown) {
    return;
  }
  loadingShown = percent;
  const fill = document.getElementById("loading-fill");
  const bar = document.getElementById("loading-bar");
  const pct = document.getElementById("loading-pct");
  if (fill) {
    fill.style.width = `${percent}%`;
  }
  if (bar) {
    bar.setAttribute("aria-valuenow", String(percent));
  }
  if (pct) {
    pct.textContent = `${percent}%`;
  }
}

function scheduleLoadingPaint(): void {
  if (loadingPaintQueued) {
    return;
  }
  loadingPaintQueued = true;
  requestAnimationFrame(() => {
    loadingPaintQueued = false;
    paintLoading();
  });
}

/** Avança la part de la barra que no és baixada (muntar el GLB, plantar, compilar). */
function advanceLoading(share: number, text?: string): void {
  cpuShare = Math.min(CPU_BUDGET, cpuShare + share);
  if (text) {
    setLoading(text);
  }
  paintLoading();
}

function fetchAsset(url: string, trackId?: string): Promise<FetchedBytes> {
  let pending = prefetchCache.get(url);
  if (!pending) {
    pending = new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("GET", url);
      xhr.responseType = "arraybuffer";
      xhr.onprogress = (ev) => {
        if (trackId) {
          noteDownload(trackId, ev.loaded, ev.lengthComputable ? ev.total : 0);
        }
      };
      xhr.onload = () => {
        const buffer = (xhr.response as ArrayBuffer | null) ?? new ArrayBuffer(0);
        if (trackId) {
          noteDownload(trackId, buffer.byteLength, buffer.byteLength || LOAD_BYTES[trackId] || 1);
        }
        resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, buffer });
      };
      xhr.onerror = () => {
        if (trackId) {
          noteDownload(trackId, LOAD_BYTES[trackId] ?? 1, LOAD_BYTES[trackId] ?? 1);
        }
        reject(new Error(`No s'ha pogut baixar ${url}`));
      };
      xhr.send();
    });
    prefetchCache.set(url, pending);
  }
  return pending;
}

function decodeJson<T>(buffer: ArrayBuffer): T {
  return JSON.parse(new TextDecoder().decode(buffer)) as T;
}

/** En local, el GLB de `public/`. A Vercel, el de GitHub: el desplegament només té el punter LFS. */
function worldGlbUrl(): string {
  return __WORLD_GLB_URL__ || `/world.glb.gz?${assetCacheKey}`;
}

/** GitHub serveix el fitxer tal qual. Si un altre servidor ja l'ha descomprimit, ve sense la marca de gzip. */
function gunzipWorld(buffer: ArrayBuffer): ArrayBuffer {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return buffer;
  }
  const glb = gunzipSync(bytes);
  return glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
}

function prefetchAssets(): void {
  const jobs: [string, string | undefined][] = [
    [`/village.json?${assetCacheKey}`, "village"],
    [`/trees.json?${assetCacheKey}`, undefined],
    [`/streets.json?${assetCacheKey}`, "streets"],
    [`/house_cards.json?${assetCacheKey}`, "cards"],
    [`/terrain.jpg?${assetCacheKey}`, "terrain"],
    [worldGlbUrl(), "world"],
  ];
  if (trackedIds.includes("terrain-center")) {
    jobs.push([`/terrain_center.jpg?${assetCacheKey}`, "terrain-center"]);
  }
  for (const [url, id] of jobs) {
    void fetchAsset(url, id).catch(() => undefined);
  }
}

function setLoading(text: string): void {
  const el = document.getElementById("loading-text");
  if (el) {
    el.textContent = text;
  }
}

/** Deixa pintar el text de càrrega abans d'una fase llarga. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function loadSpawn(): Promise<void> {
  const res = await fetch("/spawn.json");
  if (res.ok) {
    spawn = (await res.json()) as SpawnData;
  }
}

type WorldMeta = {
  size_m: number;
  elevation_min_m: number;
  resolution: number;
  ortho_center_m?: number;
  ortho_center_offset_m?: [number, number];
  origin_utm_x?: number;
  origin_utm_y?: number;
  utm_epsg?: number;
};

let worldOriginUtm: { x: number; y: number; epsg: number } | null = null;

async function loadWorldMeta(): Promise<void> {
  const res = await fetch("/world_meta.json");
  if (!res.ok) {
    return;
  }
  const meta = (await res.json()) as WorldMeta;
  terrainSizeM = meta.size_m;
  orthoCenterM = meta.ortho_center_m ?? 0;
  const centerOff = meta.ortho_center_offset_m;
  if (centerOff && centerOff.length === 2) {
    orthoUniforms.uCenterAt.value.set(centerOff[0], centerOff[1]);
  }
  assetCacheKey = `${meta.size_m}-${meta.resolution}-${meta.elevation_min_m}`;
  if (meta.origin_utm_x != null && meta.origin_utm_y != null) {
    worldOriginUtm = { x: meta.origin_utm_x, y: meta.origin_utm_y, epsg: meta.utm_epsg ?? 25830 };
  }
}

// Ortofoto en dos nivells: tot el terreny a baixa resolució i un retall de 700 m (el poble) a ~17 cm/px.
// El retall pot anar desplaçat del centre del quadrat (uCenterAt, metres locals est/nord).
// El shader tria la textura per posició del món i les fon en una franja de 20 m a la vora, així no
// cal partir les malles per zones ni coordenades UV (la projecció és planar i surt de la posició).
const orthoUniforms = {
  uCenterMap: { value: null as THREE.Texture | null },
  uHalfFull: { value: 350 },
  uHalfCenter: { value: 175 },
  uCenterAt: { value: new THREE.Vector2(0, 0) },
  uHasCenter: { value: 0 },
};

function injectOrthoShader(shader: THREE.WebGLProgramParametersWithUniforms, banks?: boolean): void {
  // El segon argument només és el talús si el passem nosaltres: three crida onBeforeCompile
  // amb el renderer, que també és truthy.
  const withBanks = banks === true;
  Object.assign(shader.uniforms, orthoUniforms);
  if (withBanks) {
    shader.vertexShader =
      "attribute vec3 tone;\nattribute float bank;\nvarying vec3 vTone;\nvarying float vBank;\n" + shader.vertexShader;
    shader.fragmentShader = "varying vec3 vTone;\nvarying float vBank;\n" + shader.fragmentShader;
  }
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec3 vAbrWorld;")
    .replace(
      "#include <project_vertex>",
      `#include <project_vertex>
vAbrWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
${withBanks ? "vTone = tone;\nvBank = bank;" : ""}`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
varying vec3 vAbrWorld;
uniform sampler2D uCenterMap;
uniform float uHalfFull;
uniform float uHalfCenter;
uniform vec2 uCenterAt;
uniform float uHasCenter;`,
    )
    .replace(
      "#include <map_fragment>",
      `#ifdef USE_MAP
  vec2 abrUvFull = vec2(vAbrWorld.x, -vAbrWorld.z) / (2.0 * uHalfFull) + 0.5;
  vec4 abrTexel = texture2D(map, abrUvFull);
  if (uHasCenter > 0.5) {
    vec2 abrUvC = (vec2(vAbrWorld.x, -vAbrWorld.z) - uCenterAt) / (2.0 * uHalfCenter) + 0.5;
    // Mostreig sempre (fora del branch) perquè les derivades del mipmap siguin correctes.
    vec4 abrCenter = texture2D(uCenterMap, clamp(abrUvC, 0.0, 1.0));
    vec2 abrEdge = min(abrUvC, 1.0 - abrUvC) * 2.0 * uHalfCenter;
    abrTexel = mix(abrTexel, abrCenter, clamp(min(abrEdge.x, abrEdge.y) / 20.0, 0.0, 1.0));
  }
  ${
    withBanks
      ? `// Al peu del carrer asfaltat (bank = 1) la foto estira murs i voreres: es deixa el to
  // de terra. Cap al camp (bank → 0) es fon amb la foto. El factor és per vèrtex, així la
  // frontera entre dues cares no fa un tall.
  diffuseColor.rgb *= mix(abrTexel.rgb, vTone, clamp(vBank, 0.0, 1.0));
  diffuseColor.a *= abrTexel.a;`
      : "diffuseColor *= abrTexel;"
  }
#endif`,
    );
}

/** Ortofotos pendents: la pantalla de càrrega les espera perquè no aparegui el terreny sense foto. */
const orthoLoads: Promise<void>[] = [];

function textureFromBuffer(buffer: ArrayBuffer): Promise<THREE.Texture> {
  const blob = new Blob([buffer], { type: "image/jpeg" });
  const url = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    textureLoader.load(
      url,
      (tex) => {
        URL.revokeObjectURL(url);
        resolve(tex);
      },
      undefined,
      () => {
        URL.revokeObjectURL(url);
        reject(new Error("textura"));
      },
    );
  });
}

function loadOrthoTexture(url: string, trackId: string, onLoad: (tex: THREE.Texture) => void, onError?: () => void): void {
  orthoLoads.push(
    (async () => {
      try {
        const { ok, buffer } = await fetchAsset(url, trackId);
        if (!ok || buffer.byteLength < 32) {
          onError?.();
          return;
        }
        const tex = await textureFromBuffer(buffer);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
        // Pujada a la GPU (4096² amb mipmaps, ~0,25 s) ara, i no el primer fotograma que es dibuixa.
        renderer.initTexture(tex);
        onLoad(tex);
      } catch {
        onError?.();
      }
    })(),
  );
}

/** Terreny amb ortofoto projectada; teulades amb color de vèrtex (mostra de la foto) i detall de teula. */
function sharedTerrainMaterials(): { ground: THREE.MeshStandardMaterial; roof: THREE.MeshStandardMaterial } {
  if (!terrainMaterial || !roofMaterial) {
    const ground = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.96, metalness: 0 });
    ground.onBeforeCompile = (shader) => {
      injectOrthoShader(shader, true);
      // Camps del SIGPAC: la superfície de cada cultiu en lloc de la foto (fields.ts).
      injectFieldShader(shader);
    };
    const roof = new THREE.MeshStandardMaterial({
      vertexColors: true,
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    // L'ortofoto (17–44 cm/px) es veu borrosa de prop: gra de terra a escala real; les teules no
    // porten la foto projectada, només el to mitjà de l'ortofoto al color de vèrtex.
    addWorldDetail(ground, { map: detailTextures.ground, mode: "top", scaleM: 3, strength: 0.85, secondScale: 0.11, fade: [45, 170] });
    // Relleu de teula àrab al shader (canals i cobertores) a tots els nivells de «Teulades»; a
    // «Detallades», a més, teules de debò a les vores (roofTiles.ts).
    addWorldDetail(roof, {
      map: detailTextures.roofTiles,
      mode: "ridge",
      scaleM: ARABIC_TILE.scaleM,
      strength: 0.9,
      fade: [35, 140],
      weather: "roof",
      grid: ROOF_TILE_GRID,
      bump: ARABIC_TILE.reliefM,
      bumpFade: [25, 90],
    });
    installHouseHide(roof);
    // La teula de l'ortofoto, il·luminada, sortia taronja de cartell. Una mica menys de saturació.
    gradeVillageAlbedo(roof, 0.86, [1.02, 0.97, 0.9]);
    const sheet = (roughness: number, metalness: number) =>
      new THREE.MeshStandardMaterial({ vertexColors: true, color: 0xffffff, roughness, metalness, side: THREE.DoubleSide });
    roofFibroMaterial = sheet(0.92, 0);
    addWorldDetail(roofFibroMaterial, { map: detailTextures.roofFibro, mode: "ridge", scaleM: 1.77, strength: 0.8, fade: [30, 110], weather: "roof" });
    installHouseHide(roofFibroMaterial);
    roofMetalMaterial = sheet(0.55, 0.25);
    addWorldDetail(roofMetalMaterial, { map: detailTextures.roofMetal, mode: "ridge", scaleM: 3.2, strength: 0.7, fade: [40, 150] });
    installHouseHide(roofMetalMaterial);
    terrainMaterial = ground;
    roofMaterial = roof;
    orthoUniforms.uHalfFull.value = terrainSizeM / 2;
    orthoUniforms.uHalfCenter.value = orthoCenterM / 2;
    loadOrthoTexture(
      `/terrain.jpg?${assetCacheKey}`,
      "terrain",
      (tex) => {
        ground.map = tex;
        ground.needsUpdate = true;
      },
      () => {
        ground.color.setHex(0x8fbf75);
      },
    );
    if (orthoCenterM > 0 && orthoCenterM < terrainSizeM) {
      loadOrthoTexture(`/terrain_center.jpg?${assetCacheKey}`, "terrain-center", (tex) => {
        orthoUniforms.uCenterMap.value = tex;
        orthoUniforms.uHasCenter.value = 1;
      });
    }
  }
  return { ground: terrainMaterial, roof: roofMaterial };
}

/** Per defecte, teula. `roofs_fibro` i `roofs_metal` surten de `roofs.yaml` (vegeu AGENTS.md). */
function roofMaterialFor(meshName: string, tile: THREE.Material): THREE.Material {
  const name = meshName.toLowerCase();
  if (name.includes("fibro") && roofFibroMaterial) {
    return roofFibroMaterial;
  }
  if (name.includes("metal") && roofMetalMaterial) {
    return roofMetalMaterial;
  }
  return tile;
}

function applyTerrainMaterial(mesh: THREE.Mesh, kind: "terrain" | "roof"): void {
  const mats = sharedTerrainMaterials();
  mesh.material = kind === "roof" ? roofMaterialFor(mesh.name, mats.roof) : mats.ground;
}

// --- Renault 12 low-poly a mida real (4,35 × 1,64 m), +Z endavant, rodes tocant y = 0 ---

const R12_PAINT = 0x74264f; // granat tirant a lila
const R12_WHEEL_R = 0.3;
const R12_FRONT_AXLE_Z = 1.32;
const R12_REAR_AXLE_Z = R12_FRONT_AXLE_Z - R12.wheelbaseM;

/** Perfil lateral dibuixat en (z, y) i extrudit a l'amplada (eix X), centrat. El bisell arrodoneix
 *  els cantells sense engrandir el perfil (bevelOffset), perquè els passos de roda no toquin les rodes. */
function extrudeSide(shape: THREE.Shape, width: number, bevel: number): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width - 2 * bevel,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 5,
    curveSegments: 12,
  });
  geo.rotateY(-Math.PI / 2); // forma x → món z; extrusió → món −x
  geo.translate((width - 2 * bevel) / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

/** Materials del cotxe (i finestres) que reben reflexos d'entorn, amb la intensitat que els toca. */
const carEnvMaterials: { mat: THREE.MeshStandardMaterial; intensity: number }[] = [];

function applyCarEnvironment(): void {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  for (const { mat, intensity } of carEnvMaterials) {
    mat.envMap = env;
    mat.envMapIntensity = intensity;
    mat.needsUpdate = true;
  }
  setWaterEnvironment(env);
}

/** Materials que poden descartar la casa que envolta la càmera. Cal declarar-los abans de
 *  `createWindowGlassMaterial`, que ja crida `installHouseHide` en construir el món. */
const houseHideMaterials: THREE.Material[] = [];
let houseHideCompiled = false;

function createWindowGlassMaterial(sunDir: THREE.Vector3): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map: windowGlassMap(),
    color: 0x4a5c68,
    vertexColors: true,
    roughness: 0.48,
    metalness: 0.08,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWinSun = { value: sunDir };
    shader.uniforms.uWinSky = { value: new THREE.Color(0xc8dff0) };
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>",
      "#include <common>\nvarying vec3 vWinWorld;",
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      "#include <project_vertex>\nvWinWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\nvarying vec3 vWinWorld;\nuniform vec3 uWinSun;\nuniform vec3 uWinSky;",
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
  vec3 viewDir = normalize(vViewPosition);
  float fresnel = pow(1.0 - clamp(dot(normalize(normal), viewDir), 0.0, 1.0), 5.0);
  vec3 refl = reflect(-viewDir, normalize(normal));
  float sunHit = pow(max(dot(refl, normalize(uWinSun)), 0.0), 96.0);
  float skyBand = smoothstep(0.05, 0.4, refl.y);
  totalEmissiveRadiance += uWinSky * fresnel * (0.06 + 0.1 * skyBand);
  totalEmissiveRadiance += vec3(1.0, 0.96, 0.88) * sunHit * 0.14;`,
    );
  };
  carEnvMaterials.push({ mat, intensity: 0.32 });
  installHouseHide(mat);
  return mat;
}

function addPart(
  root: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material | THREE.Material[],
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  root.add(mesh);
  return mesh;
}

/** Sostre del Renault 12. No és una llosa: puja uns 4,5 cm al centre (al llarg i, una mica menys,
 *  d'ample) i baixa cap al parabrisa i el vidre posterior. El vidre de la cabina segueix la mateixa
 *  corba longitudinal. */
function r12RoofGeometry(): THREE.BufferGeometry {
  const xSeg = 14;
  const zSeg = 18;
  const halfW = 0.72;
  const zFront = 0.16;
  const zRear = -0.98;
  const yRim = 1.36;
  const rise = 0.045;
  const crown = 0.022;
  const thick = 0.04;
  const nx = xSeg + 1;
  const nz = zSeg + 1;
  const yTop = (u: number, v: number) =>
    yRim + Math.sin(v * Math.PI) * rise + Math.sin(u * Math.PI) * crown;
  const yBot = (u: number, v: number) => yRim + Math.sin(v * Math.PI) * rise - thick;

  const positions: number[] = [];
  const uvs: number[] = [];
  const pushGrid = (yOf: (u: number, v: number) => number) => {
    for (let iz = 0; iz < nz; iz++) {
      const v = iz / zSeg;
      const z = zFront + (zRear - zFront) * v;
      for (let ix = 0; ix < nx; ix++) {
        const u = ix / xSeg;
        positions.push(-halfW + 2 * halfW * u, yOf(u, v), z);
        uvs.push(u, v);
      }
    }
  };
  pushGrid(yTop);
  pushGrid(yBot);
  const topCount = nx * nz;

  const indices: number[] = [];
  const outward = (ia: number, ib: number, ic: number, dir: [number, number, number]) => {
    const ax = positions[ia * 3] ?? 0;
    const ay = positions[ia * 3 + 1] ?? 0;
    const az = positions[ia * 3 + 2] ?? 0;
    const bx = positions[ib * 3] ?? 0;
    const by = positions[ib * 3 + 1] ?? 0;
    const bz = positions[ib * 3 + 2] ?? 0;
    const cx = positions[ic * 3] ?? 0;
    const cy = positions[ic * 3 + 1] ?? 0;
    const cz = positions[ic * 3 + 2] ?? 0;
    const nxv = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const nyv = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nzv = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (nxv * dir[0] + nyv * dir[1] + nzv * dir[2] >= 0) {
      indices.push(ia, ib, ic);
    } else {
      indices.push(ia, ic, ib);
    }
  };
  const quad = (a: number, b: number, c: number, d: number, dir: [number, number, number]) => {
    outward(a, b, c, dir);
    outward(a, c, d, dir);
  };
  for (let iz = 0; iz < zSeg; iz++) {
    for (let ix = 0; ix < xSeg; ix++) {
      const a = iz * nx + ix;
      const b = a + 1;
      const d = a + nx;
      const c = d + 1;
      quad(a, b, c, d, [0, 1, 0]);
      quad(a + topCount, b + topCount, c + topCount, d + topCount, [0, -1, 0]);
    }
  }
  for (let ix = 0; ix < xSeg; ix++) {
    const a = ix;
    const b = ix + 1;
    quad(a, b, b + topCount, a + topCount, [0, 0, 1]);
    const rear = zSeg * nx + ix;
    quad(rear, rear + 1, rear + 1 + topCount, rear + topCount, [0, 0, -1]);
  }
  for (let iz = 0; iz < zSeg; iz++) {
    const left = iz * nx;
    quad(left, left + nx, left + nx + topCount, left + topCount, [-1, 0, 0]);
    const right = left + xSeg;
    quad(right, right + nx, right + nx + topCount, right + topCount, [1, 0, 0]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Canaló de la vora del sostre: segueix el bombament, una mica per sota del caire. */
function r12DripRail(side: number): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  const steps = 14;
  const zFront = 0.16;
  const zRear = -0.98;
  for (let i = 0; i <= steps; i++) {
    const v = i / steps;
    const z = zFront + (zRear - zFront) * v;
    const y = 1.36 + Math.sin(v * Math.PI) * 0.045 - 0.018;
    pts.push(new THREE.Vector3(side * 0.73, y, z));
  }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 28, 0.012, 6, false);
}

/** Tapacubos de plàstic gran del Renault 12: anell de ranures radials i el rombe al centre.
 *  Ni les ranures ni el rombe són de revolució, així es veu com gira la roda. */
function r12HubcapParts(): { slots: THREE.BufferGeometry; diamond: THREE.BufferGeometry } {
  const slots: THREE.BufferGeometry[] = [];
  const n = 16;
  const radius = 0.132;
  for (let i = 0; i < n; i++) {
    const g = new THREE.BoxGeometry(0.01, 0.026, 0.042);
    g.translate(0, 0, radius);
    g.rotateX((i / n) * Math.PI * 2);
    slots.push(g);
  }
  // Rombe de franges horitzontals (el logotip a partir del 1972), punta amunt.
  const bars: THREE.BufferGeometry[] = [];
  const stripes = 5;
  const halfH = 0.022;
  for (let i = 0; i < stripes; i++) {
    const y = halfH - ((i + 0.5) / stripes) * 2 * halfH;
    const k = 1 - Math.abs(y) / halfH;
    const g = new THREE.BoxGeometry(0.005, (2 * halfH / stripes) * 0.58, Math.max(0.03 * k, 0.004));
    g.translate(0, y, 0);
    bars.push(g);
  }
  return { slots: mergeGeometries(slots)!, diamond: mergeGeometries(bars)! };
}

function buildKartVisual(root: THREE.Group): void {
  // Reflexos d'entorn només al cotxe: pintura amb vernís, vidres i cromats en necessiten per
  // semblar-ho; al món sencer encariria el render i canviaria la il·luminació de la foto.
  // El mapa d'entorn (PMREM, ~250 ms) es genera després del primer fotograma: vegeu applyCarEnvironment.
  const env = null;
  const paint = new THREE.MeshPhysicalMaterial({
    color: R12_PAINT,
    roughness: 0.35,
    metalness: 0.1,
    clearcoat: 0.6,
    clearcoatRoughness: 0.15,
    envMap: env,
    // L'entorn és clar (sala blanca): amb més intensitat el granat es tornava rosa.
    envMapIntensity: 0.15,
  });
  // Vidre fumat lleugerament transparent: es veu l'habitacle. No escriu profunditat perquè
  // l'interior (opac, es pinta abans) no quedi tapat, i no fa ombra: el sostre ja la fa.
  const glass = new THREE.MeshStandardMaterial({
    color: 0x1c2a33,
    roughness: 0.04,
    metalness: 0.3,
    envMap: env,
    envMapIntensity: 0.9,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const upholstery = new THREE.MeshStandardMaterial({ color: 0x8a6a4c, roughness: 0.95 });
  const trim = new THREE.MeshStandardMaterial({ color: 0x2b2624, roughness: 0.85 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xe4e8ec, roughness: 0.16, metalness: 0.95, envMap: env, envMapIntensity: 1 });
  carEnvMaterials.push({ mat: paint, intensity: 0.15 }, { mat: glass, intensity: 0.9 }, { mat: chrome, intensity: 1 });
  const black = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.6 });
  const seam = new THREE.MeshStandardMaterial({ color: 0x1a0a12, roughness: 0.8 });
  const tyreTex = tyreMap();
  // Una volta de la textura és mitja volta de roda: els blocs queden de la mida d'un pneumàtic real.
  tyreTex.repeat.set(2, 1);
  const tyreTread = new THREE.MeshStandardMaterial({ color: 0xffffff, map: tyreTex, roughness: 0.92 });
  const tyreWall = new THREE.MeshStandardMaterial({ color: 0xffffff, map: tyreSidewallMap(), roughness: 0.96 });
  const tyre = [tyreTread, tyreWall, tyreWall];
  const headlight = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xfff1c0, emissiveIntensity: 0.35 });
  const taillight = new THREE.MeshStandardMaterial({
    color: 0xb3141b,
    emissive: 0xc41c18,
    emissiveIntensity: TAIL_IDLE,
  });
  taillight.name = "taillight";
  taillightMat = taillight;
  const amber = new THREE.MeshStandardMaterial({ color: 0xf29a1d, emissive: 0x4a2600, emissiveIntensity: 0.5 });
  const frontPlate = new THREE.MeshStandardMaterial({ map: plateMap("ZA-4721-C"), roughness: 0.5 });
  const rearPlate = frontPlate;

  // Carrosseria baixa: berlina de tres volums amb passos de roda.
  const arch = R12_WHEEL_R + 0.07;
  // Cantonades arrodonides: morro, capó bombat i maleter amb corbes en lloc d'arestes.
  const body = new THREE.Shape();
  body.moveTo(-2.06, 0.3);
  body.lineTo(R12_REAR_AXLE_Z - arch, 0.3);
  body.absarc(R12_REAR_AXLE_Z, R12_WHEEL_R, arch, Math.PI, 0, true);
  body.lineTo(R12_FRONT_AXLE_Z - arch, 0.3);
  body.absarc(R12_FRONT_AXLE_Z, R12_WHEEL_R, arch, Math.PI, 0, true);
  body.lineTo(2.06, 0.3);
  body.quadraticCurveTo(2.17, 0.3, 2.17, 0.42);
  body.lineTo(2.17, 0.62); // frontal
  body.quadraticCurveTo(2.17, 0.76, 2.0, 0.78); // vora del capó
  body.quadraticCurveTo(1.4, 0.845, 0.78, 0.86); // capó fins a la base del parabrisa
  body.lineTo(-1.5, 0.88); // línia de cintura fins al vidre posterior
  body.quadraticCurveTo(-1.9, 0.885, -2.06, 0.85); // tapa del maleter
  body.quadraticCurveTo(-2.17, 0.82, -2.17, 0.7);
  body.lineTo(-2.17, 0.42);
  body.quadraticCurveTo(-2.17, 0.3, -2.06, 0.3);
  addPart(root, extrudeSide(body, R12.widthM, 0.08), paint);

  // Habitacle de vidre, més estret que la carrosseria, amb sostre i pilars de color.
  const cabin = new THREE.Shape();
  cabin.moveTo(0.78, 0.86);
  cabin.lineTo(0.26, 1.29);
  cabin.quadraticCurveTo(0.18, 1.355, 0.06, 1.36);
  cabin.quadraticCurveTo(-0.39, 1.45, -0.84, 1.36); // sostre bombat, el centre uns 4,5 cm més alt
  cabin.quadraticCurveTo(-0.96, 1.36, -1.04, 1.29);
  cabin.lineTo(-1.52, 0.88);
  cabin.closePath();
  const cabinGlass = addPart(root, extrudeSide(cabin, 1.4, 0.05), glass);
  cabinGlass.castShadow = false;
  addPart(root, r12RoofGeometry(), paint);
  for (const side of [-1, 1]) {
    addPart(root, r12DripRail(side), black);
  }
  const pillars: [number, number, number, number][] = [
    [0.78, 0.87, 0.2, 1.35], // A
    [-0.3, 0.87, -0.33, 1.37], // B
    [-0.98, 1.35, -1.52, 0.88], // C
  ];
  for (const [z1, y1, z2, y2] of pillars) {
    const len = Math.hypot(z2 - z1, y2 - y1);
    for (const side of [-1, 1]) {
      const pillar = addPart(root, new RoundedBoxGeometry(0.05, len, 0.08, 2, 0.02), paint, side * 0.705, (y1 + y2) / 2, (z1 + z2) / 2);
      pillar.rotation.x = Math.atan2(z2 - z1, y2 - y1);
    }
  }

  // Interior, visible a través del vidre: tot cap entre la cintura (y ≈ 0,87) i el vidre.
  // Volant a l'esquerra (+X és l'esquerra mirant cap a +Z).
  addPart(root, new THREE.BoxGeometry(1.3, 0.02, 2.1), trim, 0, 0.895, -0.37); // terra i safates
  addPart(root, new RoundedBoxGeometry(1.3, 0.1, 0.24, 2, 0.03), trim, 0, 0.935, 0.5); // tauler
  const wheel = addPart(root, new THREE.TorusGeometry(0.16, 0.018, 8, 24), black, 0.33, 1.04, 0.22);
  wheel.rotation.x = 0.5;
  const column = addPart(root, new THREE.CylinderGeometry(0.02, 0.02, 0.26, 8), black, 0.33, 0.99, 0.34);
  column.rotation.x = Math.atan2(0.23, -0.1);
  for (const side of [-1, 1]) {
    addPart(root, new RoundedBoxGeometry(0.5, 0.1, 0.46, 2, 0.04), upholstery, side * 0.33, 0.95, -0.2); // seient
    const back = addPart(root, new RoundedBoxGeometry(0.5, 0.4, 0.1, 2, 0.04), upholstery, side * 0.33, 1.1, -0.47);
    back.rotation.x = -0.15;
  }
  addPart(root, new RoundedBoxGeometry(1.24, 0.1, 0.42, 2, 0.04), upholstery, 0, 0.95, -0.82); // banqueta
  const bench = addPart(root, new RoundedBoxGeometry(1.24, 0.3, 0.1, 2, 0.04), upholstery, 0, 1.04, -1.06);
  bench.rotation.x = -0.2;

  // Frontal: fars rectangulars amb la graella al mig i el rombe de Renault.
  for (const side of [-1, 1]) {
    addPart(root, new THREE.BoxGeometry(0.34, 0.15, 0.04), headlight, side * 0.5, 0.6, 2.18);
    addPart(root, new THREE.BoxGeometry(0.14, 0.06, 0.04), amber, side * 0.62, 0.47, 2.18);
    addPart(root, new THREE.BoxGeometry(0.32, 0.17, 0.04), taillight, side * 0.58, 0.66, -2.18);
    addPart(root, new THREE.BoxGeometry(0.1, 0.06, 0.04), amber, side * 0.58, 0.53, -2.18);
    addPart(root, new RoundedBoxGeometry(0.12, 0.08, 0.06, 2, 0.025), black, side * 0.87, 0.97, 0.62); // retrovisor
    addPart(root, new THREE.BoxGeometry(0.012, 0.03, 3.3), chrome, side * 0.83, 0.56, 0.05); // embellidor lateral
  }
  addPart(root, new THREE.BoxGeometry(0.58, 0.13, 0.04), black, 0, 0.6, 2.17);
  const logo = addPart(root, new THREE.BoxGeometry(0.07, 0.07, 0.02), chrome, 0, 0.6, 2.2);
  logo.rotation.z = Math.PI / 4;

  // Para-xocs cromats i matrícules.
  addPart(root, new RoundedBoxGeometry(1.7, 0.09, 0.12, 3, 0.04), chrome, 0, 0.4, 2.22);
  addPart(root, new RoundedBoxGeometry(1.7, 0.09, 0.12, 3, 0.04), chrome, 0, 0.4, -2.22);
  addPart(root, new THREE.BoxGeometry(0.52, 0.11, 0.02), frontPlate, 0, 0.4, 2.29);
  // Darrere, la cara visible és la −Z: es gira perquè el text no surti del revés.
  addPart(root, new THREE.BoxGeometry(0.52, 0.11, 0.02), rearPlate, 0, 0.5, -2.2).rotation.y = Math.PI;

  // Juntes de les portes i tiradors: línies fosques fines als laterals.
  for (const side of [-1, 1]) {
    for (const z of [0.78, -0.3, -1.3]) {
      addPart(root, new THREE.BoxGeometry(0.012, 0.52, 0.012), seam, side * 0.836, 0.6, z);
    }
    addPart(root, new THREE.BoxGeometry(0.012, 0.012, 2.08), seam, side * 0.836, 0.335, -0.26); // baix de les portes
    for (const z of [0.18, -0.8]) {
      addPart(root, new THREE.BoxGeometry(0.03, 0.03, 0.16), chrome, side * 0.845, 0.78, z); // tirador
    }
  }

  // Rodes: pivot (gir de direcció) → spinner (rodolament) → pneumàtic i tapacubos.
  // El tapacubos només mira enfora. El disc tapa la llanda de 13" (radi ~0,165 m).
  const tyreGeo = new THREE.CylinderGeometry(R12_WHEEL_R, R12_WHEEL_R, 0.18, 24);
  tyreGeo.rotateZ(Math.PI / 2);
  const HUB_R = 0.166;
  const hubGeo = new THREE.CylinderGeometry(HUB_R, HUB_R * 0.98, 0.016, 36);
  hubGeo.rotateZ(Math.PI / 2);
  const hubSilver = new THREE.MeshStandardMaterial({
    color: 0xd8dee3,
    roughness: 0.32,
    metalness: 0.78,
    envMap: env,
    envMapIntensity: 0.9,
  });
  const hubDark = new THREE.MeshStandardMaterial({ color: 0x121214, roughness: 0.7, metalness: 0.04 });
  carEnvMaterials.push({ mat: hubSilver, intensity: 0.9 });
  const { slots: slotGeo, diamond: diamondGeo } = r12HubcapParts();
  const badgeGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.005, 20);
  badgeGeo.rotateZ(Math.PI / 2);
  for (const z of [R12_FRONT_AXLE_Z, R12_REAR_AXLE_Z]) {
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.7, R12_WHEEL_R, z);
      root.add(pivot);
      const spinner = new THREE.Group();
      pivot.add(spinner);
      addPart(spinner, tyreGeo, tyre);
      addPart(spinner, hubGeo, hubSilver, side * 0.104, 0, 0);
      const slots = addPart(spinner, slotGeo, hubDark, side * 0.114, 0, 0);
      const badge = addPart(spinner, badgeGeo, hubDark, side * 0.116, 0, 0);
      const diamond = addPart(spinner, diamondGeo, chrome, side * 0.121, 0, 0);
      for (const piece of [slots, badge, diamond]) {
        piece.castShadow = false;
      }
      kartWheels.spin.push(spinner);
      if (z === R12_FRONT_AXLE_Z) {
        kartWheels.steer.push(pivot);
      }
    }
  }
}

/** Fon les peces fixes de la carrosseria en una malla per material (i per si fan ombra): de ~70
 *  draw calls a una desena, tant al render principal com al mapa d'ombres. Les rodes, que giren,
 *  pengen de grups i no es toquen. */
function mergeStaticParts(root: THREE.Group): void {
  root.updateMatrixWorld(true);
  const rootInverse = root.matrixWorld.clone().invert();
  const buckets = new Map<string, { mat: THREE.Material; castShadow: boolean; meshes: THREE.Mesh[] }>();
  for (const child of root.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) {
      continue;
    }
    const key = `${mesh.material.uuid}|${mesh.castShadow}`;
    const bucket = buckets.get(key) ?? { mat: mesh.material, castShadow: mesh.castShadow, meshes: [] };
    bucket.meshes.push(mesh);
    buckets.set(key, bucket);
  }
  const local = new THREE.Matrix4();
  for (const { mat, castShadow, meshes } of buckets.values()) {
    if (meshes.length < 2) {
      continue;
    }
    const geos = meshes.map((m) => {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.clearGroups();
      for (const name of Object.keys(g.attributes)) {
        if (!["position", "normal", "uv"].includes(name)) {
          g.deleteAttribute(name);
        }
      }
      return g.applyMatrix4(local.multiplyMatrices(rootInverse, m.matrixWorld));
    });
    const merged = mergeGeometries(geos);
    if (!merged) {
      continue;
    }
    for (const m of meshes) {
      root.remove(m);
    }
    const mesh = addPart(root, merged, mat);
    mesh.castShadow = castShadow;
  }
}

function animateWheels(distance: number): void {
  for (const w of kartWheels.spin) {
    w.rotation.x += distance / R12_WHEEL_R;
  }
  // Angle de les davanteres a topall: atan(batalla / radi de gir), més obert maniobrant.
  const maxWheelAngle = Math.atan(R12.wheelbaseM / turnRadius(state.speed));
  for (const w of kartWheels.steer) {
    w.rotation.y = -state.steer * maxWheelAngle;
  }
}

function surfaceKind(obj: THREE.Object3D): SurfaceKind {
  let node: THREE.Object3D | null = obj;
  while (node) {
    const name = node.name.toLowerCase();
    if (name.includes("road")) {
      return "road";
    }
    if (name.includes("building")) {
      return "building";
    }
    if (name.includes("roof")) {
      return "roof";
    }
    if (name.includes("prop")) {
      return "prop";
    }
    if (name.includes("terrain")) {
      return "terrain";
    }
    if (name.includes("green")) {
      return "green";
    }
    if (name.includes("water_volume")) {
      return "water_volume";
    }
    if (name.includes("water")) {
      return "water";
    }
    node = node.parent;
  }
  return "terrain";
}

function castGroundHits(x: number, z: number): THREE.Intersection[] {
  raycaster.set(rayOrigin.set(x, 400, z), down);
  raycaster.far = 800;
  return raycaster.intersectObjects(groundCellAt(x, z).road, false);
}

function roadHitAt(x: number, z: number): THREE.Intersection | null {
  for (const hit of castGroundHits(x, z)) {
    if (surfaceKind(hit.object) === "road") {
      return hit;
    }
  }
  return null;
}

function isOnRoad(x: number, z: number): boolean {
  return roadHitAt(x, z) !== null;
}

type Surface = "paved" | "dirt" | "offroad";

function surfaceAt(x: number, z: number): Surface {
  const hit = roadHitAt(x, z);
  if (!hit) {
    return "offroad";
  }
  // La vorera és ferma com l'asfalt; el voral, de terra.
  return /dirt|verge/.test(hit.object.name.toLowerCase()) ? "dirt" : "paved";
}

/** Alçada de la làmina si queda per damunt del terra de les rodes; null si el cotxe va eixut.
 *  Mira el centre i els dos eixos: en un gual estret les rodes hi entren abans que el centre.
 *  La vora de la malla s'enterra al talús, així que tocar-la amb un raig no vol dir que hi hagi aigua. */
function waterOverWheels(x: number, y: number, z: number): number | null {
  if (waterMeshes.length === 0) {
    return null;
  }
  const fx = Math.sin(state.heading);
  const fz = Math.cos(state.heading);
  let best: number | null = null;
  for (const along of [0, -1.12, 1.32]) {
    raycaster.set(rayOrigin.set(x + fx * along, y + 6, z + fz * along), down);
    raycaster.far = 12;
    const hits = raycaster.intersectObjects(waterMeshes, false);
    if (hits.length === 0) {
      continue;
    }
    const surfaceY = hits[0].point.y;
    if (surfaceY <= y - state.wheelOffset + 0.05) {
      continue;
    }
    if (best === null || surfaceY > best) {
      best = surfaceY;
    }
  }
  return best;
}

function sampleRoadY(x: number, z: number): number | null {
  const hit = roadHitAt(x, z);
  return hit ? hit.point.y : null;
}

function driveSamplePoints(x: number, z: number, heading: number): [number, number][] {
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  const rx = Math.cos(heading);
  const rz = -Math.sin(heading);
  return [
    [x, z],
    [x + fx * KART_HALF_L, z + fz * KART_HALF_L],
    [x - fx * KART_HALF_L, z - fz * KART_HALF_L],
    [x + rx * KART_HALF_W, z + rz * KART_HALF_W],
    [x - rx * KART_HALF_W, z - rz * KART_HALF_W],
  ];
}

function canDriveAt(x: number, z: number, heading: number): boolean {
  const points = driveSamplePoints(x, z, heading);
  const onRoad = points.filter(([px, pz]) => isOnRoad(px, pz)).length;
  return onRoad >= Math.max(3, points.length - 1);
}

function snapToDrivableRoad(x: number, z: number, heading: number): [number, number] {
  if (canDriveAt(x, z, heading)) {
    return [x, z];
  }
  for (let radius = 0.75; radius <= 48; radius += 0.75) {
    const steps = Math.max(12, Math.ceil(radius * 2));
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const tx = x + Math.cos(angle) * radius;
      const tz = z + Math.sin(angle) * radius;
      if (canDriveAt(tx, tz, heading)) {
        return [tx, tz];
      }
    }
  }
  return [x, z];
}

function blockedByWall(
  from: THREE.Vector3,
  dir: THREE.Vector3,
  distance: number,
): boolean {
  if (wallMeshes.length === 0) {
    return false;
  }
  raycaster.set(rayOrigin.set(from.x, from.y + 0.85, from.z), rayDir.copy(dir).normalize());
  raycaster.far = distance;
  const hits = raycaster.intersectObjects(wallMeshes, false);
  return hits.length > 0 && hits[0].distance < distance;
}

// Planta de la carrosseria sencera per xocar amb les parets, amb un pèl de marge.
const BODY_HALF_L = R12.lengthM / 2 + 0.05;
const BODY_HALF_W = R12.widthM / 2 + 0.05;
const BODY_RAY_HEIGHT_M = 0.5;
// Cantonades en ordre de recorregut: davant-dreta, davant-esquerra, darrere-esquerra, darrere-dreta.
const BODY_CORNER_SIGNS: [number, number][] = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
const bodyCorners = BODY_CORNER_SIGNS.map(() => new THREE.Vector3());

/**
 * Alguna paret talla el perímetre de la carrosseria posada a (x, z) amb aquesta orientació?
 * Es tira un raig per cada costat, seguint el contorn: si una cantonada ja és dins d'una casa,
 * el costat que hi arriba des de fora en troba la cara exterior.
 */
function bodyHitsWall(x: number, y: number, z: number, heading: number): boolean {
  if (wallMeshes.length === 0) {
    return false;
  }
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  const rx = Math.cos(heading);
  const rz = -Math.sin(heading);
  const ry = y + BODY_RAY_HEIGHT_M;
  BODY_CORNER_SIGNS.forEach(([l, w], i) => {
    bodyCorners[i].set(
      x + fx * BODY_HALF_L * l + rx * BODY_HALF_W * w,
      ry,
      z + fz * BODY_HALF_L * l + rz * BODY_HALF_W * w,
    );
  });
  for (let i = 0; i < bodyCorners.length; i++) {
    const from = bodyCorners[i];
    const to = bodyCorners[(i + 1) % bodyCorners.length];
    rayDir.subVectors(to, from);
    const length = rayDir.length();
    raycaster.set(from, rayDir.divideScalar(length));
    raycaster.far = length;
    if (raycaster.intersectObjects(wallMeshes, false).length > 0) {
      return true;
    }
  }
  return false;
}

/** Hi ha algun edifici, mur o turó entre la càmera i el sol en aquesta direcció? */
function sunOccluded(origin: THREE.Vector3, dir: THREE.Vector3): boolean {
  raycaster.set(origin, dir);
  raycaster.far = 450;
  return raycaster.intersectObjects(wallMeshes, false).length > 0 || raycaster.intersectObjects(groundMeshes, false).length > 0;
}

/** Alçada del terra (calçada o terreny, el que quedi més amunt) sota (x, z); null fora del món. */
function groundY(x: number, z: number): number | null {
  raycaster.set(rayOrigin.set(x, 3000, z), down);
  raycaster.far = 6000;
  const hits = raycaster.intersectObjects(groundCellAt(x, z).ground, false);
  let y: number | null = null;
  for (const h of hits) {
    y = y === null ? h.point.y : Math.max(y, h.point.y);
  }
  return y;
}

function groundFloorY(x: number, z: number): number | null {
  const gy = groundY(x, z);
  return gy === null ? null : gy + state.wheelOffset;
}

type GroundPose = { y: number; pitch: number; roll: number; slope: number };

// Punts en coordenades locals del cotxe (x a l'esquerra, z endavant).
const WHEEL_TRACK_HALF = 0.7;
/** Distància del terra als baixos de la carrosseria (el model té els baixos a ~0,27 m). */
const BODY_CLEARANCE = 0.25;
/** Contorn de la carrosseria (4,35 × 1,64 m): cantonades, laterals i para-xocs. */
const BODY_POINTS: [number, number][] = [
  [0.8, 2.1], [-0.8, 2.1], [0, 2.15],
  [0.8, 0.6], [-0.8, 0.6],
  [0.8, -0.6], [-0.8, -0.6],
  [0.8, -2.1], [-0.8, -2.1], [0, -2.15],
];

/**
 * Alçada (m) d'un microrelleu de la calçada. Ones d'uns 15–25 m i pocs centímetres: el pendent
 * combinat no arriba a un grau. Només serveix per tombar el cotxe; no és el terra de debò.
 */
function roadMicroHeight(x: number, z: number): number {
  const slow = Math.sin(x * 0.28 + z * 0.11);
  const cross = Math.sin(x * 0.13 - z * 0.33);
  return slow * 0.022 + cross * 0.014;
}

/**
 * Posa el cotxe sobre les quatre rodes: el pla que passa per l'alçada del terra sota cada roda
 * dóna el capcineig i el balanceig. Si algun punt del contorn de la carrosseria quedaria per sota
 * del terra (un talús, un caramull), el cotxe s'aixeca com si quedés recolzat sobre els baixos.
 * A la calçada, un microrelleu suau varia aquesta inclinació perquè el cotxe no quedi sempre
 * paral·lel al pla del carrer. No entra a l'alçada ni al pendent que empeny el cotxe.
 */
function sampleGroundPose(x: number, z: number, heading: number): GroundPose | null {
  const center = groundY(x, z);
  if (center === null) {
    return null;
  }
  const sinH = Math.sin(heading);
  const cosH = Math.cos(heading);
  const at = (lx: number, lz: number): number =>
    groundY(x + lx * cosH + lz * sinH, z - lx * sinH + lz * cosH) ?? center;

  const frontZ = R12_FRONT_AXLE_Z;
  const rearZ = R12_REAR_AXLE_Z;
  const wb = frontZ - rearZ;
  const hFL = at(WHEEL_TRACK_HALF, frontZ);
  const hFR = at(-WHEEL_TRACK_HALF, frontZ);
  const hRL = at(WHEEL_TRACK_HALF, rearZ);
  const hRR = at(-WHEEL_TRACK_HALF, rearZ);
  const front = (hFL + hFR) / 2;
  const rear = (hRL + hRR) / 2;
  const left = (hFL + hRL) / 2;
  const right = (hFR + hRR) / 2;
  const gradZ = (front - rear) / wb;
  const gradX = (left - right) / (2 * WHEEL_TRACK_HALF);
  // A la calçada, el desnivell entre rodes del microrelleu se suma al pla real.
  // L'alçada i el pendent físic es queden amb el terra de debò.
  let tiltZ = gradZ;
  let tiltX = gradX;
  if (isOnRoad(x, z)) {
    const base = roadMicroHeight(x, z);
    const micro = (lx: number, lz: number): number =>
      roadMicroHeight(x + lx * cosH + lz * sinH, z - lx * sinH + lz * cosH) - base;
    const mFL = micro(WHEEL_TRACK_HALF, frontZ);
    const mFR = micro(-WHEEL_TRACK_HALF, frontZ);
    const mRL = micro(WHEEL_TRACK_HALF, rearZ);
    const mRR = micro(-WHEEL_TRACK_HALF, rearZ);
    tiltZ += ((mFL + mFR) / 2 - (mRL + mRR) / 2) / wb;
    tiltX += ((mFL + mRL) / 2 - (mFR + mRR) / 2) / (2 * WHEEL_TRACK_HALF);
  }
  const midZ = (frontZ + rearZ) / 2;
  const plane = (lx: number, lz: number): number => (front + rear) / 2 + (lz - midZ) * gradZ + lx * gradX;

  let lift = 0;
  for (const [lx, lz] of BODY_POINTS) {
    lift = Math.max(lift, at(lx, lz) - plane(lx, lz) - BODY_CLEARANCE);
  }
  const slope = Math.atan(gradZ);
  return {
    y: plane(0, 0) + lift,
    // Rotació X positiva abaixa el morro (+Z): si el davant és més alt, cal negativa.
    pitch: -Math.atan(tiltZ),
    roll: Math.atan(tiltX),
    slope,
  };
}

// --- Col·lisions amb arbres: troncs en una graella espacial, cotxe com a tres cercles ---

const TREE_GRID_M = 4;
const CAR_CIRCLE_R = 0.85;
const CAR_CIRCLE_OFFSETS = [1.4, 0, -1.4];
const treeTrunks = new Map<string, { x: number; z: number; r: number }[]>();

function addTreeTrunk(x: number, z: number, r: number): void {
  const key = `${Math.floor(x / TREE_GRID_M)},${Math.floor(z / TREE_GRID_M)}`;
  const list = treeTrunks.get(key);
  if (list) {
    list.push({ x, z, r });
  } else {
    treeTrunks.set(key, [{ x, z, r }]);
  }
}

function hitsTree(x: number, z: number, heading: number): boolean {
  if (treeTrunks.size === 0) {
    return false;
  }
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  for (const off of CAR_CIRCLE_OFFSETS) {
    const cx = x + fx * off;
    const cz = z + fz * off;
    const gx = Math.floor(cx / TREE_GRID_M);
    const gz = Math.floor(cz / TREE_GRID_M);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const t of treeTrunks.get(`${gx + dx},${gz + dz}`) ?? []) {
          if (Math.hypot(t.x - cx, t.z - cz) < CAR_CIRCLE_R + t.r) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

/** Pot ser-hi el cotxe? Dins del món i sense tocar cap tronc (les parets van per raycast). */
function canOccupy(x: number, z: number, heading: number): boolean {
  const limit = terrainSizeM / 2 - 3;
  return Math.abs(x) < limit && Math.abs(z) < limit && !hitsTree(x, z, heading);
}

function tryHop(): void {
  if (state.verticalVelocity > 0.4) {
    return;
  }
  const floor = groundFloorY(kart.position.x, kart.position.z);
  if (floor === null) {
    return;
  }
  if (kart.position.y > floor + 0.12) {
    return;
  }
  state.verticalVelocity = HOP_VELOCITY;
}

function applySpawn(): void {
  state.speed = 0;
  resetGearbox(gearbox);
  state.verticalVelocity = 0;
  state.steer = 0;
  state.accelPitch = 0;
  state.driftAngle = 0;
  clearImpact();
  autopilot?.reset();
  state.heading = THREE.MathUtils.degToRad(spawn.rotation_y_deg);
  kart.rotation.y = state.heading;
  const [sx, sz] = snapToDrivableRoad(spawn.position.x, spawn.position.z, state.heading);
  const y = sampleRoadY(sx, sz) ?? spawn.position.y;
  kart.position.set(sx, y + state.wheelOffset, sz);
  placeCameraBehindKart();
}

/**
 * L'albedo de les fitxes ja ve corregit d'exposició. Abans de la llum se li lleva saturació
 * i s'escalfa: la calç deixa de ser gris fred i el maó deixa de ser cartell. `sat` 1 no toca
 * el color; `warm` és un guany en espai lineal (r, g, b).
 */
function gradeVillageAlbedo(material: THREE.Material, sat: number, warm: [number, number, number]): void {
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  const [wr, wg, wb] = warm;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_begin>",
      `{
  vec3 abrAlbedo = diffuseColor.rgb;
  float abrLuma = dot(abrAlbedo, vec3(0.2126, 0.7152, 0.0722));
  abrAlbedo = mix(vec3(abrLuma), abrAlbedo, ${sat.toFixed(3)});
  diffuseColor.rgb = abrAlbedo * vec3(${wr.toFixed(3)}, ${wg.toFixed(3)}, ${wb.toFixed(3)});
}
#include <lights_fragment_begin>`,
    );
  };
  material.customProgramCacheKey = () => `${previousKey}|village:${sat}:${wr},${wg},${wb}`;
}

/** Camí de terra. El color de vèrtex és el to de terra mitjà de la foto (build_world.py) i
 * l'atribut `track` (`_TRACK`) dona x, la distància a l'eix del camí (m, amb signe), i y, la meitat
 * de l'amplada (0 a la terra que no és de cap camí: una placeta). Hi dibuixa:
 * - dues rodades més fosques i piconades, que serpentegen una mica;
 * - la franja del mig més clara i, als camins prou amples, a clapes amb herba;
 * - clapes de pols clara i de terra més fosca (humitat), en coordenades del món;
 * - la vora esparracada: l'herba hi entra i, al límit, el fragment es descarta i es veu el camp.
 * La grava menuda surt de trackGravelDetail (dues mostres girades, perquè no es vegi la repetició
 * d'1,5 m), amb el color de cada còdol; a les rodades n'hi ha menys (les rodes l'aparten). */
function dirtTrackMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0 });
  const gravel = trackGravelDetail();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGravel = { value: gravel };
    shader.uniforms.uGravelM = { value: TRACK_GRAVEL_M };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 track;\nvarying vec2 vTrack;\nvarying vec2 vDtWorld;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvTrack = track;\nvDtWorld = (modelMatrix * vec4(transformed, 1.0)).xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec2 vTrack;
varying vec2 vDtWorld;
uniform sampler2D uGravel;
uniform float uGravelM;
// Del color al relleu i a la rugositat (més avall al shader): pendent de l'alçada de la grava en
// els dos eixos de pantalla, i quanta grava hi ha al fragment.
vec2 gDtDH = vec2(0.0);
float gDtPeb = 0.0;
float dtHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float dtNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dtHash(i), dtHash(i + vec2(1.0, 0.0)), u.x),
             mix(dtHash(i + vec2(0.0, 1.0)), dtHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float dtFbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int k = 0; k < 4; k++) { v += a * dtNoise(p); p *= 2.03; a *= 0.5; }
  return v;
}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  vec2 wp = vDtWorld;
  // Derivades abans del discard de la vora (amb fragments descartats al quad no són fiables).
  vec2 gUv = wp / uGravelM;
  vec2 gUv2 = mat2(0.8, -0.6, 0.6, 0.8) * wp / (uGravelM * 1.37) + vec2(0.31, 0.77);
  vec2 gDx1 = dFdx(gUv), gDy1 = dFdy(gUv), gDx2 = dFdx(gUv2), gDy2 = dFdy(gUv2);
  // Terra més càlida que la mitjana de la foto (que surt descolorida pel sol de juliol).
  vec3 base = diffuseColor.rgb * vec3(1.07, 0.95, 0.78);
  float gGravelAmt = 1.0;
  float blot = dtFbm(wp * 0.22);
  float grain = dtNoise(wp * 3.1);
  // Pols clara a les clapes seques i terra fosca on s'hi entolla l'aigua.
  vec3 col = mix(base, base * 1.18 + vec3(0.015, 0.012, 0.006), smoothstep(0.5, 0.72, blot) * 0.7);
  col = mix(col, base * 0.72, smoothstep(0.36, 0.22, blot) * 0.6);
  // Herba seca d'estiu, amb tiges més verdes.
  vec3 grass = mix(vec3(0.15, 0.14, 0.06), vec3(0.08, 0.12, 0.035), dtNoise(wp * 1.7 + 4.0)) * (0.75 + 0.5 * grain);
  float halfW = vTrack.y;
  if (halfW > 0.1) {
    // Les rodades no van a regle: es desvien una mica de l'eix de l'OSM.
    float wob = (dtFbm(wp * 0.09 + 2.3) - 0.5) * 0.7 * clamp(halfW - 0.8, 0.0, 1.0);
    float x = vTrack.x + wob;
    float gauge = min(0.8, halfW * 0.55);
    float rd = (abs(x) - gauge) / (0.34 + 0.1 * dtNoise(wp * 0.8));
    float rut = exp(-rd * rd);
    col = mix(col, base * (0.84 + 0.08 * grain), rut * 0.6);
    gGravelAmt = 1.0 - rut * 0.55;
    // Franja del mig: més clara i, si el camí és ample, amb herba a clapes.
    float mid = 1.0 - smoothstep(gauge * 0.35, gauge * 0.7, abs(x));
    col = mix(col, col * 1.08, mid);
    float midGrass = mid * smoothstep(0.42, 0.62, dtFbm(wp * 0.45 + 7.0)) * step(1.15, halfW);
    // Vora esparracada: l'herba hi entra i, més enllà, es veu el camp.
    float ragged = (dtFbm(wp * 0.7 + 1.7) - 0.5) * 0.5 + (grain - 0.5) * 0.14;
    float e = abs(vTrack.x) / halfW + ragged;
    float edgeGrass = smoothstep(0.7, 0.97, e);
    col = mix(col, grass, max(midGrass * 0.8, edgeGrass * 0.9));
    gGravelAmt *= 1.0 - edgeGrass;
    if (e > 1.04) discard;
  }
  // Grava: dues mostres (una girada i d'una altra escala) triades per clapes, sense barrejar-les
  // (dos còdols a mitges farien taques).
  vec4 g1 = texture2D(uGravel, gUv);
  vec4 g2 = texture2D(uGravel, gUv2);
  float gSel = smoothstep(0.47, 0.53, dtNoise(wp * 0.9 + 11.0));
  vec4 gv = mix(g1, g2, gSel);
  // Més o menys grava a clapes (on n'hi ha poca, sorra i terra piconada).
  float gDensity = smoothstep(0.25, 0.65, dtFbm(wp * 0.35 + 5.0)) * 0.6 + 0.4;
  float peb = gv.g * gDensity * gGravelAmt;
  // Relleu: diferència d'alçada amb el fragment veí de pantalla, mostrejant la textura (com el
  // bumpMap de three). A les rodades i a l'herba la grava s'aplana.
  float gHx = mix(texture2D(uGravel, gUv + gDx1).b, texture2D(uGravel, gUv2 + gDx2).b, gSel);
  float gHy = mix(texture2D(uGravel, gUv + gDy1).b, texture2D(uGravel, gUv2 + gDy2).b, gSel);
  gDtDH = vec2(gHx - gv.b, gHy - gv.b) * 0.011 * (0.35 + 0.65 * gDensity * gGravelAmt);
  gDtPeb = clamp(peb, 0.0, 1.0);
  // Entre còdols, la sorra queda a l'ombra: més fosca com més grava hi ha.
  vec3 sandCol = col * (0.5 + 1.0 * gv.r) * (1.0 - 0.25 * gDensity * gGravelAmt);
  // Color de cada còdol, relatiu al to de la terra: gres ocre, quarsita crema, rovell o gris.
  float h = gv.a;
  vec3 tint = h < 0.4 ? vec3(1.06, 0.9, 0.7)
    : h < 0.65 ? vec3(1.35, 1.26, 1.12)
    : h < 0.82 ? vec3(0.92, 0.58, 0.38)
    : vec3(0.82, 0.83, 0.88);
  col = mix(sandCol, col * tint * (0.25 + 1.6 * gv.r), clamp(peb * 1.2, 0.0, 1.0));
  diffuseColor.rgb = col;
}`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        // Els còdols, rodats i polits per l'aigua, brillen una mica més que la sorra.
        "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.72, gDtPeb);",
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
{
  // perturbNormalArb de three (bumpmap_pars_fragment) amb el pendent de la grava.
  vec3 dtSx = dFdx(-vViewPosition), dtSy = dFdy(-vViewPosition);
  vec3 dtR1 = cross(dtSy, normal), dtR2 = cross(normal, dtSx);
  float dtDet = dot(dtSx, dtR1);
  vec3 dtGrad = sign(dtDet) * (gDtDH.x * dtR1 + gDtDH.y * dtR2);
  normal = normalize(abs(dtDet) * normal - dtGrad);
}`,
      );
  };
  material.customProgramCacheKey = () => "dirt-track";
  return material;
}

/** Pintura dels passos de vianants, gastada. L'atribut `street` (street_props.py) dona la posició
 * dins el pas: x a través del carrer i y al llarg (m, des del centre), i z la meitat de l'amplada.
 * La pintura se'n va sobretot a les rodades (dos carrils, dues rodes per carril) i a clapes
 * allargades en el sentit de la marxa; on no en queda, el fragment es descarta i es veu l'asfalt. */
function crosswalkMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 street;\nvarying vec3 vStreet;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvStreet = street;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vStreet;
float cwHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cwNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(cwHash(i), cwHash(i + vec2(1.0, 0.0)), u.x),
             mix(cwHash(i + vec2(0.0, 1.0)), cwHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float cwFbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int k = 0; k < 4; k++) { v += a * cwNoise(p); p *= 2.03; a *= 0.5; }
  return v;
}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  float across = vStreet.x, along = vStreet.y, halfSpan = vStreet.z;
  // Rodades: centre de cada carril a ±halfSpan/2, i les rodes a ±0,8 m del centre del carril.
  float track = 0.0;
  for (int k = 0; k < 4; k++) {
    float lane = (k < 2 ? -0.5 : 0.5) * halfSpan;
    float wheel = lane + (k == 0 || k == 2 ? -0.8 : 0.8);
    float d = (across - wheel) / 0.5;
    track = max(track, exp(-d * d));
  }
  // Clapes allargades en el sentit de la marxa; cada pas (amplada diferent) té les seves.
  vec2 q = vec2(across * 2.4, along * 0.7) + halfSpan * 7.31;
  float blot = cwFbm(q);
  float grain = cwNoise(vec2(across, along) * 11.0 + halfSpan);
  float wear = 0.31 + 0.45 * track + (blot - 0.5) * 1.1 + (grain - 0.5) * 0.4;
  float paint = 1.0 - smoothstep(0.5, 0.74, wear);
  if (paint < 0.04) discard;
  // La pintura que queda és prima i bruta: hi transparenta l'asfalt.
  vec3 asphalt = vec3(0.25, 0.25, 0.255);
  vec3 dirty = diffuseColor.rgb * (0.74 + 0.12 * blot);
  diffuseColor.rgb = mix(asphalt, dirty, paint);
}`,
      );
  };
  material.customProgramCacheKey = () => "crosswalk-wear";
  return material;
}

/** Pintura de la línia discontínua del mig del carrer. El mateix atribut `street`: x a través de
 * la ratlla (m), y al llarg del carrer i z la meitat de l'amplada. Es gasta poc, i menys que el
 * pas de vianants: no hi ha rodades al damunt, el traç es queda sencer i clar, amb la vora una
 * mica tova i alguna clapa. On no en queda, es veu l'asfalt. */
function centerlineMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.88,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1.5,
    polygonOffsetUnits: -2,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 street;\nvarying vec3 vStreet;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvStreet = street;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vStreet;
float clHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float clNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(clHash(i), clHash(i + vec2(1.0, 0.0)), u.x),
             mix(clHash(i + vec2(0.0, 1.0)), clHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float clFbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int k = 0; k < 3; k++) { v += a * clNoise(p); p *= 2.05; a *= 0.5; }
  return v;
}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  float halfW = max(vStreet.z, 0.02);
  float across = vStreet.x / halfW;
  float along = vStreet.y;
  // Sense descartar fragments: en una ratlla de 12 cm, un píxel llunyà cobreix tot el traç
  // i si es llença la línia desapareix. El desgast enfosqueix i taca, i el traç es queda sencer.
  // El pas de zebra sí que en llença: allà les franges fan mig metre i les rodades se les emporten.
  float edge = smoothstep(0.85, 1.05, abs(across));
  float fade = clNoise(vec2(along * 0.12, 1.7));
  float chip = clFbm(vec2(along * 0.85, across * 2.4));
  float flake = smoothstep(0.84, 0.98, chip);
  float paint = clamp(1.0 - edge * 0.08 - fade * 0.04 - flake * 0.08, 0.90, 1.0);
  vec3 asphalt = vec3(0.25, 0.25, 0.255);
  vec3 dirty = min(diffuseColor.rgb * (1.08 + 0.06 * (1.0 - fade)), vec3(1.0));
  diffuseColor.rgb = mix(asphalt, dirty, paint);
}`,
      );
  };
  material.customProgramCacheKey = () => "centerline-wear-5";
  return material;
}

/** El mateix vector que el sol del cel: el moment del dia el canvia i els vidres el segueixen. */
const worldSunDir = sky.visibleSunDir;
/**
 * Cables elèctrics (`prop_wires`, de poles.py). Opacs, de lluny el rasteritzat els engruixia fins a
 * un píxel sencer i es llegien com ratlles negres contra el cel. Ara són semitransparents i
 * s'esvaeixen amb la distància a la càmera: de prop encara es veuen, de lluny gairebé no.
 */
function wireMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0,
    transparent: true,
    depthWrite: false,
  });
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <dithering_fragment>",
      `#include <dithering_fragment>
      // Opacitat segons la distància: 0,55 a tocar, 0,12 a partir de ~90 m.
      float wireFade = 1.0 - smoothstep(8.0, 90.0, length(vViewPosition));
      gl_FragColor.a *= mix(0.12, 0.55, wireFade);`,
    );
  };
  return mat;
}

const worldMaterials = {
  building: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02 }),
  tapia: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }),
  stone: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }),
  // Pedra seca dels horts: pedres soltes sense morter, amb la junta fosca i fonda.
  drystone: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0 }),
  // Aplacat de pedra irregular (sòcols): lloses de colors barrejats amb la junta de morter clar.
  flagstone: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 }),
  // Terra de pati de pedres posades a mà amb junta de ciment ampla (`paving` de cases.yaml).
  paving: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 }),
  // Tova: fang mat, sense cap reflex.
  adobe: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0 }),
  // Barrots i marcs. Amb reflex (rugositat 0,6) el sol recorre la barana i es llegeix com un arc,
  // encara que cada cara tingui una sola normal.
  prop: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }),
  crosswalk: crosswalkMaterial(),
  centerline: centerlineMaterial(),
  // Formigó llis: l'arrebossat de les cases, a 2,5 m, es veia a un pal de 30 cm.
  pole: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.02 }),
  // Contenidors d'escombraries (`prop_bin`): polietilè satinat, amb ratllades i brutícia.
  bin: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0 }),
  // Cara dels miralls de cruïlla (`prop_mirror_glass`): metall polit que reflecteix l'entorn
  // (el rep amb el del cotxe, a applyCarEnvironment), una mica gris pel policarbonat i la pols.
  mirrorGlass: new THREE.MeshStandardMaterial({ color: 0xd6d8d2, roughness: 0.08, metalness: 1 }),
  // Pal i marc dels miralls: planxa pintada, amb una mica de reflex.
  mirrorFrame: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 }),
  wire: wireMaterial(),
  window: createWindowGlassMaterial(worldSunDir),
  green: new THREE.MeshStandardMaterial({ color: 0x6e9460, roughness: 0.92 }),
  // Color per vèrtex: asfalt o terra segons l'ortofoto (vegeu _road_surface al pipeline).
  road: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84 }),
  // Camí de terra: material propi, sense ortofoto (la foto hi estirava ombres i la textura del
  // camp). Rodades, herba al mig i vora esparracada: vegeu dirtTrackMaterial.
  roadDirt: dirtTrackMaterial(),
  // Voreres (sidewalks.py): formigó amb el color de la fitxa per vèrtex, sense ortofoto. Cada
  // llosa porta un to una mica diferent i la vorada és més clara.
  sidewalk: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
  // Voral de terra al peu de les cases on no hi ha vorera: tampoc porta la foto.
  verge: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97 }),
};
// Arrebossat amb antirepetició: les façanes són llises i grans i el patró de 2,5 m es veia repetit.
addWorldDetail(worldMaterials.building, { map: detailTextures.plaster, mode: "wall", scaleM: 2.5, strength: 0.35, fade: [30, 120], antiTile: true, weather: "plaster", bump: 0.006 });
// Tàpies de totxo amb la junta de morter clar; la maçoneria de l'església, amb junta fosca.
addWorldDetail(worldMaterials.tapia, { map: detailTextures.brick, mode: "wall", scaleM: 3.3, strength: 1, fade: [30, 120], mortar: new THREE.Color(0xe2dccd), weather: "brick", grid: BRICK_GRID, bump: 0.014 });
addWorldDetail(worldMaterials.stone, { map: detailTextures.stone, mode: "wall", scaleM: 3, strength: 1, fade: [30, 120], weather: "stone", bump: 0.018 });
// Pedra seca: la junta (canal G) és el forat fosc entre pedres, amb ombra i terra; cada pedra, bombada.
addWorldDetail(worldMaterials.drystone, { map: detailTextures.drystone, mode: "wall", scaleM: 2.4, strength: 1, fade: [30, 130], mortar: new THREE.Color(0x4a4036), weather: "drystone", bump: 0.04 });
// Aplacat: la llosa gairebé plana i la junta de morter clar, una mica enfonsada.
addWorldDetail(worldMaterials.flagstone, { map: detailTextures.flagstone, mode: "wall", scaleM: 2, strength: 1, fade: [30, 130], mortar: new THREE.Color(0xa59f94), weather: "flagstone", bump: 0.012 });
addWorldDetail(worldMaterials.paving, { map: detailTextures.paving, mode: "wall", scaleM: 2.2, strength: 0.6, fade: [30, 130], mortar: new THREE.Color(0xc4c0b6), weather: "paving", bump: 0.003 });
// Tova amb l'arrebossat de fang: clots i grumolls amb relleu, i les peces on el fang ha caigut.
addWorldDetail(worldMaterials.adobe, { map: detailTextures.adobe, mode: "wall", scaleM: 2.4, strength: 1, fade: [30, 130], weather: "adobe", bump: 0.022 });
addWorldDetail(worldMaterials.green, { map: detailTextures.ground, mode: "top", scaleM: 3, strength: 0.8, secondScale: 0.11 });
addWorldDetail(worldMaterials.road, {
  map: detailTextures.asphalt,
  surface: detailTextures.asphaltSurface,
  mode: "top",
  scaleM: 4,
  strength: 0.58,
  relief: 0.85,
  fade: [45, 170],
});
// El contenidor no és cap casa: sense envelliment de façana, només el detall del plàstic.
addWorldDetail(worldMaterials.bin, { map: detailTextures.plastic, mode: "wall", scaleM: 1.2, strength: 1, fade: [20, 80], bump: 0.004 });
addWorldDetail(worldMaterials.mirrorFrame, { map: detailTextures.plaster, mode: "wall", scaleM: 1.0, strength: 0.6, fade: [15, 60] });
carEnvMaterials.push({ mat: worldMaterials.mirrorGlass, intensity: 1 }, { mat: worldMaterials.mirrorFrame, intensity: 0.4 });
addWorldDetail(worldMaterials.sidewalk, { map: detailTextures.concrete, mode: "top", scaleM: 2, strength: 0.9, secondScale: 0.14, fade: [35, 140] });
addWorldDetail(worldMaterials.verge, { map: detailTextures.dirt, mode: "top", scaleM: 2.2, strength: 1, secondScale: 0.12, fade: [40, 150] });
// Dins d'una casa, parets, teulada i accessoris d'aquella casa no es dibuixen.
installHouseHide(worldMaterials.building);
installHouseHide(worldMaterials.tapia);
installHouseHide(worldMaterials.stone);
installHouseHide(worldMaterials.drystone);
installHouseHide(worldMaterials.flagstone);
installHouseHide(worldMaterials.paving);
installHouseHide(worldMaterials.adobe);
installHouseHide(worldMaterials.prop);
const WALL_GRADE: [number, number, number] = [1.06, 0.99, 0.88];
gradeVillageAlbedo(worldMaterials.building, 0.82, WALL_GRADE);
gradeVillageAlbedo(worldMaterials.tapia, 0.82, WALL_GRADE);
gradeVillageAlbedo(worldMaterials.stone, 0.86, WALL_GRADE);
gradeVillageAlbedo(worldMaterials.drystone, 0.86, WALL_GRADE);
gradeVillageAlbedo(worldMaterials.flagstone, 0.86, WALL_GRADE);
gradeVillageAlbedo(worldMaterials.paving, 0.86, WALL_GRADE);
// La tova és terra: menys saturada i sense l'escalfor de les parets (sortia taronja).
gradeVillageAlbedo(worldMaterials.adobe, 0.68, [1.0, 0.98, 0.95]);
gradeVillageAlbedo(worldMaterials.pole, 0.9, WALL_GRADE);
gradeVillageAlbedo(worldMaterials.prop, 0.9, WALL_GRADE);
gradeVillageAlbedo(worldMaterials.sidewalk, 0.92, [1.04, 1.0, 0.94]);

/** Casa que la càmera té al voltant (0 = cap). El mateix uniform el llegeixen tots els materials. */
const hideHouseUniform = { value: 0 };

/**
 * Descarta els fragments de la casa `hideHouseUniform` (parets, teulada, finestres, portes).
 * L'atribut `houseId` el posa el pipeline; si la malla no en té, val 0 i no es descarta res.
 */
function installHouseHide(material: THREE.Material): void {
  houseHideMaterials.push(material);
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    shader.uniforms.uHideHouse = hideHouseUniform;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float houseId;\nvarying float vHideHouse;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvHideHouse = houseId;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vHideHouse;\nuniform float uHideHouse;")
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
#ifdef ABR_HIDE_HOUSE
if (uHideHouse > 0.5 && abs(vHideHouse - uHideHouse) < 0.5) discard;
#endif`,
      );
  };
  material.customProgramCacheKey = () =>
    `${previousKey}|hideHouse|${material.defines?.ABR_HIDE_HOUSE !== undefined ? 1 : 0}`;
}

/** Activa el descart només quan la càmera és dins d'una casa. Fora, el programa no té `discard`. */
function setHouseHide(id: number): void {
  hideHouseUniform.value = id;
  const hide = id > 0;
  if (hide === houseHideCompiled) {
    return;
  }
  houseHideCompiled = hide;
  for (const mat of houseHideMaterials) {
    mat.defines = mat.defines ?? {};
    if (hide) {
      mat.defines.ABR_HIDE_HOUSE = "";
    } else {
      delete mat.defines.ABR_HIDE_HOUSE;
    }
    mat.needsUpdate = true;
  }
}

/** Normal de la cara a cada triangle. Les caixes (barrots, marcs) comparteixen els vuit vèrtexs
 *  i la normal de la cantonada és la mitjana de les tres cares: la llum pinta el barrot com un
 *  cilindre i, en una barana, els reflexos s'alineen en un arc. `flatShading` del material no
 *  serveix: la normal surt de derivades de pantalla i, en un barrot d'un píxel, el bloc de 2×2
 *  barreja el veí. */
function flatFaceNormals(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const geom = geometry.index ? geometry.toNonIndexed() : geometry;
  geom.computeVertexNormals();
  return geom;
}

function tintWorld(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) {
      return;
    }
    // Sense normals, els materials il·luminats donen NaN al shader i es pinten negres.
    if (!mesh.geometry.attributes.normal) {
      mesh.geometry.computeVertexNormals();
    }
    const kind = surfaceKind(mesh);
    // Només fan ombra les coses alçades; el terra, la calçada i els detalls només la reben.
    // El terra enllosat dels patis (`paving`) no fa ombra: sobre ell mateix, amb el sol baix, fa
    // franges en ventall (shadow acne).
    mesh.castShadow = (kind === "building" || kind === "roof") && !/paving/.test(mesh.name.toLowerCase());
    mesh.receiveShadow = kind !== "prop";

    if (kind === "building") {
      // Les parets tenen cares planes: la textura s'alinea amb la normal i, si fos la mitjana de la
      // cantonada, s'estiraria. El túnel té arcs i manté les normals suaus.
      if (!/pole|tunnel/.test(mesh.name.toLowerCase())) {
        const flat = flatFaceNormals(mesh.geometry);
        if (flat !== mesh.geometry) {
          mesh.geometry.dispose();
          mesh.geometry = flat;
        }
      }
      wallMeshes.push(mesh);
      computeOwnBoundsTree(mesh.geometry);
      if (mesh.name.toLowerCase().includes("pole")) {
        mesh.material = worldMaterials.pole;
        return;
      }
      houseShellMeshes.push(mesh);
      if (!mesh.geometry.attributes.color) {
        const plain = new THREE.MeshStandardMaterial({ color: 0xd9a088, roughness: 0.78 });
        installHouseHide(plain);
        mesh.material = plain;
      } else {
        mesh.material = /adobe/.test(mesh.name.toLowerCase())
          ? worldMaterials.adobe
          : /tapia|brick/.test(mesh.name.toLowerCase())
          ? worldMaterials.tapia
          : /drystone/.test(mesh.name.toLowerCase())
            ? worldMaterials.drystone
          : /flagstone/.test(mesh.name.toLowerCase())
            ? worldMaterials.flagstone
          : /paving/.test(mesh.name.toLowerCase())
            ? worldMaterials.paving
          : /stone/.test(mesh.name.toLowerCase())
            ? worldMaterials.stone
            : worldMaterials.building;
      }
      return;
    }
    if (kind === "prop") {
      const flat = flatFaceNormals(mesh.geometry);
      if (flat !== mesh.geometry) {
        mesh.geometry.dispose();
        mesh.geometry = flat;
      }
      const streetAttr = mesh.geometry.getAttribute("_street");
      if (streetAttr) {
        // El GLTFLoader el deixa com a `_street`; amb un nom normal per al shader.
        mesh.geometry.setAttribute("street", streetAttr);
        mesh.geometry.deleteAttribute("_street");
        const centreLine = mesh.name.toLowerCase().includes("centerline");
        mesh.material = centreLine ? worldMaterials.centerline : worldMaterials.crosswalk;
        if (centreLine) {
          mesh.receiveShadow = true;
        }
      } else {
        const lower = mesh.name.toLowerCase();
        mesh.material = lower.includes("windows")
          ? worldMaterials.window
          : lower.includes("mirror_glass")
            ? worldMaterials.mirrorGlass
            : lower.includes("mirror")
              ? worldMaterials.mirrorFrame
              : lower.includes("prop_bin")
                ? worldMaterials.bin
                : lower.includes("prop_wires")
                  ? worldMaterials.wire
                  : worldMaterials.prop;
      }
      mesh.layers.set(DETAIL_LAYER);
      return;
    }
    if (kind === "green") {
      mesh.material = worldMaterials.green;
      return;
    }
    if (kind === "water_volume") {
      applyWaterMaterial(mesh, "volume");
      return;
    }
    if (kind === "water") {
      // No és terra: el cotxe passa pel llit, per sota de la làmina.
      waterMeshes.push(mesh);
      mesh.userData.lazyBvh = true;
      applyWaterMaterial(mesh, "surface");
      return;
    }
    if (kind === "road") {
      roadMeshes.push(mesh);
      groundMeshes.push(mesh);
      mesh.userData.lazyBvh = true;
      const roadName = mesh.name.toLowerCase();
      const trackAttr = mesh.geometry.getAttribute("_track");
      if (trackAttr) {
        // Posició dins el camí de terra (dirtTrackMaterial), amb un nom normal per al shader.
        mesh.geometry.setAttribute("track", trackAttr);
        mesh.geometry.deleteAttribute("_track");
      }
      mesh.material = roadName.includes("sidewalk")
        ? worldMaterials.sidewalk
        : roadName.includes("verge")
          ? worldMaterials.verge
          : roadName.includes("dirt")
            ? worldMaterials.roadDirt
            : worldMaterials.road;
      return;
    }
    if (kind === "roof") {
      roofMeshes.push(mesh);
      mesh.userData.lazyBvh = true;
    }
    if (kind === "terrain") {
      groundMeshes.push(mesh);
      mesh.userData.lazyBvh = true;
      // El glTF exporta els atributs amb prefix _; el shader els vol sense.
      const bankAttr = mesh.geometry.getAttribute("_bank");
      const toneAttr = mesh.geometry.getAttribute("_tone");
      if (bankAttr) {
        mesh.geometry.setAttribute("bank", bankAttr);
        mesh.geometry.deleteAttribute("_bank");
      }
      if (toneAttr) {
        mesh.geometry.setAttribute("tone", toneAttr);
        mesh.geometry.deleteAttribute("_tone");
      }
    }
    applyTerrainMaterial(mesh, kind === "roof" ? "roof" : "terrain");
  });
}

type TreesFile = { trees: [number, number, number, number][] };

function buildCartoonTrees(instances: TreesFile["trees"]): THREE.InstancedMesh {
  const trunk = new THREE.CylinderGeometry(0.07, 0.1, 0.55, 6);
  trunk.translate(0, 0.28, 0);
  const crown = new THREE.ConeGeometry(0.52, 1.15, 7);
  crown.translate(0, 0.95, 0);
  const geo = mergeGeometries([trunk, crown], true);
  if (!geo) {
    throw new Error("tree geometry merge failed");
  }
  const mat = new THREE.MeshStandardMaterial({ color: 0x3d9e52, roughness: 0.82, flatShading: true });
  const trees = new THREE.InstancedMesh(geo, mat, instances.length);
  trees.castShadow = true;
  trees.receiveShadow = true;
  // Tronc i copa van junts: si el fotograma no hi cap, aquesta ombra es treu amb les fulles.
  trees.userData.foliageCast = true;
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  for (let i = 0; i < instances.length; i++) {
    const [x, y, z, s] = instances[i];
    pos.set(x, y, z);
    quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), (i * 2.399) % (Math.PI * 2));
    scale.set(s, s, s);
    m.compose(pos, quat, scale);
    trees.setMatrixAt(i, m);
  }
  trees.instanceMatrix.needsUpdate = true;
  return trees;
}

async function loadTrees(): Promise<void> {
  const { ok, buffer } = await fetchAsset(`/trees.json?${assetCacheKey}`);
  if (!ok) {
    return;
  }
  const data = decodeJson<TreesFile>(buffer);
  if (!data.trees?.length) {
    return;
  }
  cartoonTrees = buildCartoonTrees(data.trees);
  worldRoot.add(cartoonTrees);
}

// --- Poble de detall: arbres i plantes d'hort detectats a l'ortofoto (village.json) ---

type VillageFile = {
  trees: { x: number; y: number; z: number; r: number; h: number; c: [number, number, number] }[];
  /** Format compacte [x, y, z, r, g, b]. */
  plants: [number, number, number, number, number, number][];
  /** house_id → referència cadastral (mode DEV, hover). */
  houses?: Record<string, string>;
};

/** Fitxa breu del tooltip DEV (`house_cards.json`). */
type HouseCard = {
  street?: string;
  use?: string;
  year?: number;
  floors?: number;
  areaM2?: number;
  dwellings?: number;
  parts?: number;
  condition?: string;
  model?: string;
  photo?: string;
};

/** Color de la foto en sRGB; `gain` compensa que la foto inclou les ombres de dins la copa. */
function photoColor(c: [number, number, number] | number[], gain: number, target = new THREE.Color()): THREE.Color {
  return target.setRGB(
    Math.min(1, (c[0] / 255) * gain),
    Math.min(1, (c[1] / 255) * gain),
    Math.min(1, (c[2] / 255) * gain),
    THREE.SRGBColorSpace,
  );
}

// Arbres i plantes es parteixen en zones de 8×8: el frustum culling descarta les que queden
// fora de càmera, i les plantes (petites) només es dibuixen a prop.
const CHUNKS_PER_SIDE = 16;
const TREE_DRAW_DIST_M = 450;
const PLANT_DRAW_DIST_M = 140;
/** Zona de vegetació que es construeix la primera vegada que la càmera s'hi acosta. */
type LazyChunk = {
  x: number;
  z: number;
  reach: number;
  build: () => THREE.Object3D;
  obj: THREE.Object3D | null;
  /** performance.now() quan la zona ha aparegut (fade-in). */
  fadeStart?: number;
  /** Opacitat ja aplicada, per no recórrer la zona cada fotograma. */
  fadeAlpha?: number;
  /** Es treu a `reach × dropFactor` (per defecte 1,6). */
  dropFactor?: number;
  /** Sense fos a la vora del radi: la zona d'ez-tree es canvia pel cartró, no es desvaneix. */
  noEdgeFade?: boolean;
};
const lazyChunks: LazyChunk[] = [];
const vegetationRoot = new THREE.Group();
/** Arbres llunyans de `trees.json`. Fora de `vegetationRoot`: el minimapa els amaga a part. */
let cartoonTrees: THREE.Object3D | null = null;
/** Copes, fulles i impostors projecten ombra. Es treu quan el fotograma no entra al sostre. */
let foliageCastsShadow = true;

function applyFoliageCast(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj.userData.foliageCast) {
      (obj as THREE.Mesh).castShadow = foliageCastsShadow;
    }
  });
}
/** Zones noves que es poden construir per comprovació (cada 250 ms): sense estrebades. */
const CHUNK_BUILD_BUDGET = 3;
/** Apareixen en ~0,5 s; als últims metres del radi es desvaneixen en lloc de desaparèixer de cop. */
const CHUNK_FADE_IN_MS = 520;
const CHUNK_EDGE_FADE_M = 42;

function fadeMaterial(mat: THREE.Material): THREE.Material {
  const m = mat.clone();
  // El clon de three no copia el shader propi (el vent de les fulles, per exemple).
  m.onBeforeCompile = mat.onBeforeCompile;
  m.transparent = true;
  m.opacity = 0;
  return m;
}

function applyChunkFadeMaterials(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) {
      return;
    }
    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(fadeMaterial);
    } else {
      mesh.material = fadeMaterial(mesh.material);
    }
  });
}

function smoothFade(t: number): number {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function chunkCell(v: number): number {
  const size = terrainSizeM / CHUNKS_PER_SIDE;
  return THREE.MathUtils.clamp(Math.floor((v + terrainSizeM / 2) / size), 0, CHUNKS_PER_SIDE - 1);
}

function groupByChunk<T extends { x: number; z: number }>(items: T[]): T[][] {
  const groups = new Map<number, T[]>();
  for (const it of items) {
    const key = chunkCell(it.x) * CHUNKS_PER_SIDE + chunkCell(it.z);
    const list = groups.get(key);
    if (list) {
      list.push(it);
    } else {
      groups.set(key, [it]);
    }
  }
  return [...groups.values()];
}

function registerLazyChunk(x: number, z: number, maxDist: number, build: () => THREE.Object3D): void {
  // Radi de la zona (diagonal de mitja cel·la) perquè no desaparegui res a la vora.
  const reach = maxDist + (terrainSizeM / CHUNKS_PER_SIDE) * 0.71;
  lazyChunks.push({ x, z, reach, build, obj: null });
}

let lastCullCheck = -Infinity;

function cullByDistance(now: number, budget = CHUNK_BUILD_BUDGET, maxBuildDist = Infinity): void {
  if (budget !== Infinity && now - lastCullCheck < 250) {
    return;
  }
  lastCullCheck = now;
  const { x, z } = camera.position;
  // Primer les zones més properes: el que es veu de prop apareix abans.
  const order = lazyChunks
    .map((c) => ({ c, d: Math.hypot(c.x - x, c.z - z) }))
    .sort((a, b) => a.d - b.d);
  for (const { c, d } of order) {
    const near = d < c.reach;
    if (near && !c.obj && budget > 0 && d < maxBuildDist) {
      c.obj = c.build();
      applyFoliageCast(c.obj);
      applyChunkFadeMaterials(c.obj);
      c.fadeStart = now;
      vegetationRoot.add(c.obj);
      c.obj.updateMatrixWorld(true);
      freezeStatic(c.obj);
      budget--;
    }
    if (c.obj) {
      // Molt lluny: s'allibera (buffers de la GPU inclosos) i es tornarà a construir si cal.
      // Així la memòria no creix fins a tenir totes les zones del mapa construïdes.
      if (d > c.reach * (c.dropFactor ?? 1.6)) {
        disposeChunk(c.obj);
        vegetationRoot.remove(c.obj);
        c.obj = null;
        c.fadeStart = undefined;
      }
    }
  }
  if (ezCells.size) {
    updateEzSwap(now);
  }
}

function updateVegetationFade(now: number): void {
  const { x, z } = camera.position;
  for (const c of lazyChunks) {
    if (!c.obj) {
      continue;
    }
    const d = Math.hypot(c.x - x, c.z - z);
    const edge = c.noEdgeFade ? 1 : THREE.MathUtils.clamp((c.reach - d) / CHUNK_EDGE_FADE_M, 0, 1);
    const time =
      c.fadeStart === undefined ? 1 : smoothFade((now - c.fadeStart) / CHUNK_FADE_IN_MS);
    const alpha = time * smoothFade(edge);
    // Passos de 0,025: conduint, el valor gairebé no canvia i el recorregut de la zona és car.
    const q = Math.round(alpha * 40) / 40;
    if (c.fadeAlpha !== q) {
      c.fadeAlpha = q;
      c.obj.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) {
          return;
        }
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of mats) {
          mat.opacity = q;
        }
      });
    }
    c.obj.visible = q > 0.02;
    if (alpha >= 0.999 && c.fadeStart !== undefined) {
      c.fadeStart = undefined;
    }
  }
}

/** Allibera els InstancedMesh d'una zona. Geometries i materials són compartits: no es toquen. */
function disposeChunk(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) {
      const mesh = o as THREE.InstancedMesh;
      mesh.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        mat.dispose();
      }
    }
  });
}

const treeTrunkGeo = new THREE.CylinderGeometry(0.1, 0.16, 1, 6).translate(0, 0.5, 0);
const treeTrunkMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: barkMap(), roughness: 0.95 });
// El fullatge multiplica el color de la foto de cada arbre (mitjana ~0,85): fulles clares i fosques.
const treeCrownMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: foliageMap(), roughness: 0.85, flatShading: true });
/** Planta d'hort / arbust: tres plans creuats a 60° amb textura de fulles retallada per alfa.
 * Les normals miren amunt perquè els plans no s'enfosqueixin segons l'angle de la llum. */
function crossedPlantGeometry(width: number, height: number): THREE.BufferGeometry {
  const planes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.PlaneGeometry(width, height);
    g.translate(0, height / 2 - 0.03, 0);
    g.rotateY((i * Math.PI) / 3);
    planes.push(g);
  }
  const geo = mergeGeometries(planes)!;
  const normals = geo.attributes.normal;
  for (let i = 0; i < normals.count; i++) {
    normals.setXYZ(i, 0, 1, 0);
  }
  return geo;
}

const plantGeo = crossedPlantGeometry(0.7, 0.6);
const plantMat = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  map: plantSpriteMap(),
  alphaTest: 0.45,
  // Amb l'antialiàsing del canvas, les vores retallades queden suaus en lloc de serrades.
  alphaToCoverage: true,
  side: THREE.DoubleSide,
  roughness: 0.9,
});

// --- Espècies d'arbres ------------------------------------------------------------------------
//
// Street View, set. 2024: al fons de la vega, fileres de chopos alts i estrets (es queden).
// Als horts i patis, els altres arbres no són boles: fruiters baixos i oberts, amb el brancam
// a la vista, i algun frondós gran de copa irregular (noguer, freixe). Fora del poble, les
// copes fosques i aïllades són encines, amples i aixafades.

type TreeSpecies = "chopo" | "encina" | "frondos" | "fruiter";
type VillageTree = VillageFile["trees"][number];

const GROVE_LINK_M = 7;
// Amb aquests llindars, la meitat dels arbres són chopos (un 62% a l'est del terme).
const GROVE_MIN_TREES = 20;
const GROVE_MIN_TREES_EAST = 6;
const EAST_FROM_X = 150;
const VILLAGE_RADIUS_M = 300;
const ENCINA_MAX_LUMINANCE = 44;
// Per sota d'aquest radi de copa, l'arbre solitari del poble és un fruiter d'hort, no un frondós.
const FRUITER_MAX_RADIUS_M = 2.55;

/** Mida del grup de cada arbre (arbres enllaçats a menys de GROVE_LINK_M), amb una graella i union-find. */
function groveSizes(trees: VillageTree[]): number[] {
  const parent = trees.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const grid = new Map<string, number[]>();
  const key = (gx: number, gz: number) => `${gx},${gz}`;
  trees.forEach((t, i) => {
    const gx = Math.floor(t.x / GROVE_LINK_M);
    const gz = Math.floor(t.z / GROVE_LINK_M);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const j of grid.get(key(gx + dx, gz + dz)) ?? []) {
          if (Math.hypot(trees[j].x - t.x, trees[j].z - t.z) < GROVE_LINK_M) {
            parent[find(i)] = find(j);
          }
        }
      }
    }
    const k = key(gx, gz);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  });
  const counts = new Map<number, number>();
  trees.forEach((_, i) => counts.set(find(i), (counts.get(find(i)) ?? 0) + 1));
  return trees.map((_, i) => counts.get(find(i)) ?? 1);
}

function classifyTrees(trees: VillageTree[]): TreeSpecies[] {
  const sizes = groveSizes(trees);
  return trees.map((t, i) => {
    const grove = sizes[i];
    if (grove >= GROVE_MIN_TREES || (t.x > EAST_FROM_X && grove >= GROVE_MIN_TREES_EAST)) {
      return "chopo";
    }
    const lum = (t.c[0] + t.c[1] + t.c[2]) / 3;
    if (Math.hypot(t.x, t.z) > VILLAGE_RADIUS_M && lum < ENCINA_MAX_LUMINANCE) {
      return "encina";
    }
    if (t.r < FRUITER_MAX_RADIUS_M) {
      return "fruiter";
    }
    return "frondos";
  });
}

/** Massa de fulles a l'espai de la copa (la bola unitat va de -1 a 1; el tronc hi arriba a y ≈ -0,2). */
function foliageLobe(radius: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(radius, radius > 0.36 ? 1 : 0);
  g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return g;
}

/** Branca al mateix espai que la copa, perquè s'escali amb ella. */
function treeBranch(
  r0: number,
  r1: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): THREE.BufferGeometry {
  const dir = new THREE.Vector3(bx - ax, by - ay, bz - az);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(Math.max(0.012, r1), r0, len, 5);
  g.translate(0, len / 2, 0);
  dir.multiplyScalar(1 / len);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  g.translate(ax, ay, az);
  return g;
}

/** Encina: paraigua fosc, més ample que alt, amb la vora desigual. El tronc curt queda a sota. */
function encinaCrownGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    foliageLobe(0.78, 0, 0.05, 0, 1.2, 0.38, 1.12),
    foliageLobe(0.48, 0.55, -0.02, 0.18, 1.05, 0.42, 0.9),
    foliageLobe(0.5, -0.5, 0.0, -0.25, 1.08, 0.4, 0.95),
    foliageLobe(0.42, 0.05, -0.04, 0.55, 0.95, 0.4, 1.05),
    foliageLobe(0.4, -0.15, 0.02, -0.52, 1, 0.42, 0.9),
    foliageLobe(0.3, 0.2, 0.22, 0.02, 0.9, 0.45, 0.85),
    foliageLobe(0.24, -0.32, 0.12, 0.28, 1, 0.38, 0.8),
  ])!;
}

/** Frondós de pati (noguer, freixe): una sola massa irregular, enganxada al tronc, no una bola. */
function frondosCrownGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    foliageLobe(0.62, 0.0, 0.12, 0.0, 1.15, 0.85, 1.05),
    foliageLobe(0.4, -0.38, 0.32, 0.08, 1, 0.9, 0.9),
    foliageLobe(0.42, 0.42, 0.08, 0.1, 1.05, 0.75, 0.95),
    foliageLobe(0.32, 0.08, 0.48, -0.06, 0.9, 0.85, 0.85),
    foliageLobe(0.34, 0.12, -0.08, 0.38, 1, 0.7, 0.9),
    foliageLobe(0.3, -0.15, 0.02, -0.4, 0.95, 0.75, 1),
    foliageLobe(0.26, -0.48, -0.05, 0.15, 0.9, 0.65, 0.85),
  ])!;
}

/** Branques del frondós: surten del capdamunt del tronc (y ≈ -0,2) i es fiquen a la copa. */
function frondosBranchGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    treeBranch(0.045, 0.028, 0, -0.42, 0, 0.02, 0.22, 0),
    treeBranch(0.03, 0.016, 0.0, -0.05, 0, -0.32, 0.48, 0.06),
    treeBranch(0.028, 0.014, 0.02, -0.02, 0, 0.42, 0.22, 0.08),
    treeBranch(0.022, 0.012, 0, 0.05, 0, 0.08, 0.62, -0.04),
    treeBranch(0.02, 0.01, 0.02, -0.08, 0.02, 0.14, 0.08, 0.38),
    treeBranch(0.02, 0.01, -0.02, 0.0, 0, -0.08, 0.32, -0.32),
  ])!;
}

/** Fruiter d'hort: baix i obert, amb les masses juntes però amb forats, com a la foto. */
function fruiterCrownGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    foliageLobe(0.38, 0.28, 0.22, 0.05, 1, 0.8, 0.9),
    foliageLobe(0.34, -0.32, 0.32, -0.08, 0.95, 0.85, 0.85),
    foliageLobe(0.28, 0.02, 0.48, -0.22, 0.85, 0.75, 0.8),
    foliageLobe(0.26, -0.05, 0.08, 0.36, 0.9, 0.7, 0.95),
    foliageLobe(0.22, 0.4, 0.12, -0.28, 0.85, 0.65, 0.75),
    foliageLobe(0.18, -0.22, 0.42, 0.22, 0.8, 0.7, 0.75),
  ])!;
}

function fruiterBranchGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    treeBranch(0.055, 0.03, 0, -0.72, 0, 0, 0.08, 0),
    treeBranch(0.032, 0.016, 0, -0.02, 0, 0.4, 0.32, 0.08),
    treeBranch(0.03, 0.014, 0, 0.0, 0, -0.36, 0.4, -0.1),
    treeBranch(0.026, 0.012, 0, 0.02, 0, 0.0, 0.52, -0.28),
    treeBranch(0.024, 0.012, 0, -0.08, 0, -0.06, 0.14, 0.38),
    treeBranch(0.02, 0.01, 0.04, 0.02, -0.02, 0.22, 0.22, -0.3),
  ])!;
}

type SpeciesLook = {
  crownGeo: THREE.BufferGeometry;
  /** Branques al mateix espai que la copa; escorça, sense el color de la foto. */
  branchGeo?: THREE.BufferGeometry;
  trunkMat: THREE.Material;
  colorGain: number;
  /** Mides de tronc i copa a partir del radi de copa vist a la foto. */
  shape: (r: number, h: number) => { height: number; girth: number; crownR: number; crownH: number; trunkR: number };
};

/** Pollancre: columna estreta, no una bola. L'espai és el de la copa unitat (−1…1). */
function chopoCrownGeometry(): THREE.BufferGeometry {
  // Detall 0: n'hi ha milers, i des del cotxe la silueta ja es llegeix.
  const part = (r: number, x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    const g = new THREE.IcosahedronGeometry(r, 0);
    g.scale(sx, sy, sz);
    g.translate(x, y, z);
    return g;
  };
  return mergeGeometries([
    part(0.8, 0, 0.1, 0, 0.85, 0.95, 0.85),
    part(0.62, 0.05, 0.4, 0.02, 0.7, 0.75, 0.7),
    part(0.55, -0.04, -0.22, 0, 0.72, 0.7, 0.65),
    part(0.4, 0.02, 0.68, -0.03, 0.6, 0.55, 0.6),
    part(0.32, -0.06, 0.22, 0.08, 0.55, 0.6, 0.5),
  ])!;
}

const barkTexture = barkMap();
const SPECIES: Record<TreeSpecies, SpeciesLook> = {
  // Pollancre de plantació: tronc alt i clar, copa estreta a la part de dalt.
  chopo: {
    crownGeo: chopoCrownGeometry(),
    trunkMat: new THREE.MeshStandardMaterial({ color: 0xe0dccf, map: barkTexture, roughness: 0.9 }),
    colorGain: 1.6,
    shape: (r) => {
      const height = THREE.MathUtils.clamp(16 + r * 1.8, 18, 26);
      const crownR = THREE.MathUtils.clamp(1.7 + r * 0.12, 1.8, 2.5);
      const crownH = height * 0.42;
      return { height, girth: THREE.MathUtils.clamp(height / 12, 1.35, 2.1), crownR, crownH, trunkR: 0.22 };
    },
  },
  // Encina: tronc curt i fosc; la copa és un paraigua ample, no una bola.
  encina: {
    crownGeo: encinaCrownGeometry(),
    trunkMat: new THREE.MeshStandardMaterial({ color: 0x8a7a68, map: barkTexture, roughness: 0.95 }),
    colorGain: 1.45,
    shape: (r) => {
      const crownR = Math.max(2.2, r * 1.05);
      const crownH = crownR * 0.48;
      const height = 1.7 + 1.2 * crownH;
      return { height, girth: THREE.MathUtils.clamp(1.1 + r * 0.22, 1.3, 2.4), crownR, crownH, trunkR: 0.28 };
    },
  },
  // Frondós de pati: el tronc només es veu uns 2 m; la copa baixa fins a les branques.
  frondos: {
    crownGeo: frondosCrownGeometry(),
    branchGeo: frondosBranchGeometry(),
    trunkMat: treeTrunkMat,
    colorGain: 1.55,
    shape: (r) => {
      const crownR = r * 1.08;
      const crownH = crownR * 0.95;
      const trunkClear = THREE.MathUtils.clamp(1.5 + r * 0.18, 1.7, 2.6);
      const height = trunkClear + 1.2 * crownH;
      const girth = THREE.MathUtils.clamp(1.05 + r * 0.16, 1.25, 2.4);
      return { height, girth, crownR, crownH, trunkR: 0.22 };
    },
  },
  // Fruiter: més baix que l'alçada detectada, que allargava el tronc fins a fer una bola sobre un pal.
  fruiter: {
    crownGeo: fruiterCrownGeometry(),
    branchGeo: fruiterBranchGeometry(),
    trunkMat: treeTrunkMat,
    colorGain: 1.5,
    shape: (r) => {
      const height = THREE.MathUtils.clamp(2.6 + r * 0.85, 3.2, 5.4);
      const crownR = Math.max(1.35, r * 1.05);
      return {
        height,
        girth: THREE.MathUtils.clamp(0.75 + r * 0.12, 0.85, 1.45),
        crownR,
        crownH: crownR * 0.78,
        trunkR: 0.14,
      };
    },
  },
};

function buildTreeChunk(look: SpeciesLook, chunk: VillageTree[]): THREE.Object3D {
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  const trunks = new THREE.InstancedMesh(treeTrunkGeo, look.trunkMat, chunk.length);
  const crowns = new THREE.InstancedMesh(look.crownGeo, treeCrownMat, chunk.length);
  const branches = look.branchGeo ? new THREE.InstancedMesh(look.branchGeo, look.trunkMat, chunk.length) : null;
  chunk.forEach((t, i) => {
    const sh = look.shape(t.r, t.h);
    quat.setFromAxisAngle(up, (t.x * 7.1 + t.z * 3.7) % (Math.PI * 2));
    const trunkH = Math.max(1, sh.height - sh.crownH * 1.2);
    trunks.setMatrixAt(i, m.compose(pos.set(t.x, t.y, t.z), quat, scale.set(sh.girth, trunkH, sh.girth)));
    crowns.setMatrixAt(i, m.compose(pos.set(t.x, t.y + sh.height - sh.crownH, t.z), quat, scale.set(sh.crownR, sh.crownH, sh.crownR)));
    branches?.setMatrixAt(i, m);
    crowns.setColorAt(i, photoColor(t.c, look.colorGain, color));
  });
  const group = new THREE.Group();
  for (const mesh of [trunks, crowns, branches]) {
    if (!mesh) {
      continue;
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  crowns.userData.foliageCast = true;
  return group;
}

const houseRaycaster = new THREE.Raycaster();
houseRaycaster.firstHitOnly = true;
const houseRayOrigin = new THREE.Vector3();
const houseRayDown = new THREE.Vector3(0, -1, 0);

/** Cert si (x, z) cau sota una teulada: el tronc és dins la casa. */
function trunkUnderHouse(x: number, z: number): boolean {
  if (roofMeshes.length === 0) {
    return false;
  }
  houseRaycaster.set(houseRayOrigin.set(x, 80, z), houseRayDown);
  houseRaycaster.far = 120;
  return houseRaycaster.intersectObjects(roofMeshes, false).length > 0;
}

// --- Arbres d'ez-tree a prop (ezTrees.ts) ---
// A menys d'`ezNearSetting`, els frondosos i fruiters de l'ortofoto surten d'ez-tree, en cel·les de
// EZ_CELL_M; a la zona de cartró, la instància del mateix arbre s'amaga (escala 0) mentre la cel·la
// d'ez-tree hi és. `?eztree=off` ho treu (per comparar) i `?eztree=<metres>` canvia la distància.
// 150 m: en un Mac, fins a 250 m encara anava a 120 FPS sense sostre (2026-12-08). Al mòbil, 70 m.

const EZ_PARAM = new URLSearchParams(location.search).get("eztree");
/** Distància d'ez-tree en 3D: la de l'opció «Arbres detallats», o la de l'URL si n'hi ha. */
let ezNearSetting = Number(EZ_PARAM) || settings.treeDetailM;
const EZ_CELL_M = 40;
const EZ_VILLAGE: Partial<Record<TreeSpecies, EzKind>> = { frondos: "frondos", fruiter: "fruiter", chopo: "chopo" };
/** Radi de la copa d'ez-tree respecte del de cartró: el chopo d'ez-tree és una copa oberta, més ampla. */
const EZ_WIDEN: Partial<Record<TreeSpecies, number>> = { chopo: 1.35 };
const ezCells = new Map<string, LazyChunk>();

/** Clau de cel·la: `kind` és l'espècie de l'ortofoto o el tipus del mapa de vegetació (`herbassar`). */
function ezCellKey(kind: string, x: number, z: number): string {
  return `${kind}|${Math.floor(x / EZ_CELL_M)},${Math.floor(z / EZ_CELL_M)}`;
}

/** Herbassar del mapa de vegetació: mates petites (~0,85 m), que de més lluny no es distingeixen. */
const EZ_NEAR_HERBASSAR_M = 60;

/**
 * Chopos: n'hi ha milers en arbredes denses, i les fulles d'ez-tree superposades es menjaven els FPS
 * a les plantacions. Lluny són impostors (impostors.ts: la foto del mateix arbre en un quad) i en
 * 3D només a prop.
 */
const EZ_NEAR_BY_KIND: Partial<Record<string, number>> = { chopo: 45, herbassar: EZ_NEAR_HERBASSAR_M };
/** Mida de cada vista de l'atles d'impostors: la proporció del chopo al joc (~6 m d'ample per ~22 d'alt). */
const IMPOSTOR_FRAME: Partial<Record<EzKind, [number, number]>> = { chopo: [64, 256] };

/** Mode d'alfa de les fulles (opció «Fulles translúcides de lluny»): materials de base i còpies del fos. */
function applyFoliageAlpha(): void {
  setLeafHash(settings.foliageHash);
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) {
      return;
    }
    for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const cut = mat.userData[LEAF_TAG] as number | undefined;
      if (cut !== undefined) {
        applyLeafAlpha(mat, settings.foliageHash, cut);
      }
    }
  });
}

/** Opció «Arbres detallats»: el radi de cada cel·la d'ez-tree; cullByDistance fa la resta. */
function applyTreeDetail(): void {
  for (const [key, chunk] of ezCells) {
    const kind = key.slice(0, key.indexOf("|"));
    chunk.reach = ezNearM(kind) + EZ_CELL_M * 0.5;
  }
}

function ezNearM(kind: string): number {
  return Math.min(ezNearSetting, EZ_NEAR_BY_KIND[kind] ?? Infinity);
}

/** Posició, mida i tint de cada arbre, iguals per al 3D d'ez-tree i per a l'impostor. */
function ezPlaces(kind: TreeSpecies, look: SpeciesLook, trees: VillageTree[]): EzPlace[] {
  const widen = EZ_WIDEN[kind] ?? 1;
  return trees.map((t) => {
    const sh = look.shape(t.r, t.h);
    // El color de la foto, com la copa de cartró; una mica més clar perquè la copa d'ez-tree té
    // forats i ombra pròpia, i sortia més fosca que la de cartró del costat.
    const tint = photoColor(t.c, look.colorGain).multiplyScalar(1.35);
    return { x: t.x, y: t.y, z: t.z, yaw: (t.x * 7.1 + t.z * 3.7) % (Math.PI * 2), height: sh.height, radius: sh.crownR * widen, tint };
  });
}

function buildEzCell(kind: TreeSpecies, ez: EzKind, look: SpeciesLook, trees: VillageTree[]): THREE.Object3D {
  return buildEzTrees(ez, ezPlaces(kind, look, trees), look.trunkMat);
}

/** Zona d'impostors (en lloc de la de cartró): una instància per arbre, en l'ordre de `chunk`. */
function buildImpostorChunk(kind: TreeSpecies, ez: EzKind, look: SpeciesLook, chunk: VillageTree[]): THREE.Object3D {
  const group = new THREE.Group();
  const mesh = buildImpostors(ez, ezPlaces(kind, look, chunk));
  if (mesh) {
    group.add(mesh);
  }
  return group;
}

/** Fa les fotos dels impostors (un cop, en carregar): cal el renderer i les variants d'ez-tree. */
function bakeVillageImpostors(): void {
  for (const [kind, ez] of Object.entries(EZ_VILLAGE) as [TreeSpecies, EzKind][]) {
    const frame = IMPOSTOR_FRAME[ez];
    if (!frame || !hasEzTrees(ez)) {
      continue;
    }
    bakeImpostors(renderer, ez, SPECIES[kind].trunkMat as THREE.MeshStandardMaterial, frame[0], frame[1]);
  }
}

function registerEzCells(kind: TreeSpecies, ez: EzKind, look: SpeciesLook, trees: VillageTree[]): void {
  const cells = new Map<string, VillageTree[]>();
  for (const t of trees) {
    const k = ezCellKey(kind, t.x, t.z);
    const list = cells.get(k);
    if (list) list.push(t);
    else cells.set(k, [t]);
  }
  for (const [k, list] of cells) {
    const chunk: LazyChunk = {
      x: list.reduce((a, t) => a + t.x, 0) / list.length,
      z: list.reduce((a, t) => a + t.z, 0) / list.length,
      reach: ezNearM(kind) + EZ_CELL_M * 0.5,
      build: () => buildEzCell(kind, ez, look, list),
      obj: null,
      // Una mica de marge perquè la cel·la no entri i surti a la vora del radi.
      dropFactor: 1.15,
      noEdgeFade: true,
    };
    lazyChunks.push(chunk);
    ezCells.set(k, chunk);
  }
}

type EzSwap = { keys: string[]; meshes: THREE.InstancedMesh[]; base: Float32Array[]; hidden: boolean[] };

/** Desa les matrius de la zona de cartró per poder amagar i tornar a mostrar cada arbre. */
function withEzSwap(group: THREE.Object3D, chunk: readonly { x: number; z: number }[], kind: string): THREE.Object3D {
  const meshes = group.children.filter((o): o is THREE.InstancedMesh => (o as THREE.InstancedMesh).isInstancedMesh);
  const swap: EzSwap = {
    keys: chunk.map((t) => ezCellKey(kind, t.x, t.z)),
    meshes,
    base: meshes.map((m) => (m.instanceMatrix.array as Float32Array).slice()),
    hidden: chunk.map(() => false),
  };
  group.userData.ezSwap = swap;
  return group;
}

/** L'arbre de cartró s'amaga quan la cel·la d'ez-tree ja ha acabat d'aparèixer, i torna quan se'n va. */
function updateEzSwap(now: number): void {
  for (const c of lazyChunks) {
    const swap = c.obj?.userData.ezSwap as EzSwap | undefined;
    if (!swap) {
      continue;
    }
    let changed = false;
    swap.keys.forEach((k, i) => {
      const cell = ezCells.get(k);
      // `fadeStart` torna a undefined quan el fos s'ha acabat.
      const hide = !!cell?.obj && (cell.fadeStart === undefined || now - cell.fadeStart > CHUNK_FADE_IN_MS);
      if (hide === swap.hidden[i]) {
        return;
      }
      swap.hidden[i] = hide;
      changed = true;
      swap.meshes.forEach((mesh, j) => {
        const arr = mesh.instanceMatrix.array as Float32Array;
        if (hide) {
          arr.fill(0, i * 16, i * 16 + 16);
        } else {
          arr.set(swap.base[j].subarray(i * 16, i * 16 + 16), i * 16);
        }
      });
    });
    if (changed) {
      for (const mesh of swap.meshes) {
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }
}

/**
 * Tipus del mapa de vegetació que van amb ez-tree només a prop (l'herbassar), com els arbres de
 * l'ortofoto: cel·les d'ez-tree de EZ_CELL_M i, lluny, el model de sempre, amb cada planta amagada
 * mentre la seva cel·la d'ez-tree hi és.
 */
function registerNearVegetation(set: NearVegetation): void {
  const cells = new Map<string, typeof set.places>();
  for (const p of set.places) {
    const k = ezCellKey(set.kind, p.x, p.z);
    const list = cells.get(k);
    if (list) list.push(p);
    else cells.set(k, [p]);
  }
  for (const [k, list] of cells) {
    const chunk: LazyChunk = {
      x: list.reduce((a, p) => a + p.x, 0) / list.length,
      z: list.reduce((a, p) => a + p.z, 0) / list.length,
      reach: ezNearM(set.kind) + EZ_CELL_M * 0.5,
      build: () => buildEzTrees(set.ezKind, list, set.barkMat),
      obj: null,
      dropFactor: 1.15,
      noEdgeFade: true,
    };
    lazyChunks.push(chunk);
    ezCells.set(k, chunk);
  }
  // El model de sempre de tot el mapa: una sola zona que no es treu mai.
  const far = withEzSwap(set.far, set.places, set.kind);
  lazyChunks.push({ x: 0, z: 0, reach: Infinity, build: () => far, obj: null, dropFactor: Infinity, noEdgeFade: true });
}

/** Classifica les espècies, registra els troncs per a les col·lisions (tots, des del principi) i
 * deixa les malles per construir zona a zona quan la càmera s'hi acosti. */
function registerVillageTrees(trees: VillageFile["trees"]): void {
  const outdoors = trees.filter((t) => !trunkUnderHouse(t.x, t.z));
  const indoors = trees.length - outdoors.length;
  if (indoors) {
    console.info(`[vegetació] ${indoors} arbres de l'ortofoto trets de dins de les cases`);
  }
  trees = outdoors;
  const kept = trees.filter((t) => !surveyHides(t.x, t.z));
  const dropped = trees.length - kept.length;
  if (dropped) {
    console.info(`[vegetació] ${dropped} arbres de l'ortofoto trets on el mapa en posa un de propi`);
  }
  trees = kept;
  const species = classifyTrees(trees);
  const counts: Record<TreeSpecies, number> = { chopo: 0, encina: 0, frondos: 0, fruiter: 0 };
  species.forEach((s) => counts[s]++);
  console.info("[arbres]", counts);
  trees.forEach((t, i) => addTreeTrunk(t.x, t.z, SPECIES[species[i]].shape(t.r, t.h).trunkR));
  for (const kind of Object.keys(SPECIES) as TreeSpecies[]) {
    const look = SPECIES[kind];
    for (const chunk of groupByChunk(trees.filter((_, i) => species[i] === kind))) {
      const cx = chunk.reduce((a, t) => a + t.x, 0) / chunk.length;
      const cz = chunk.reduce((a, t) => a + t.z, 0) / chunk.length;
      const ez = EZ_VILLAGE[kind];
      registerLazyChunk(cx, cz, TREE_DRAW_DIST_M, () => {
        if (!ez || !hasEzTrees(ez)) {
          return buildTreeChunk(look, chunk);
        }
        const far = impostorAtlas(ez) ? buildImpostorChunk(kind, ez, look, chunk) : buildTreeChunk(look, chunk);
        return withEzSwap(far, chunk, kind);
      });
    }
    const ez = EZ_VILLAGE[kind];
    if (ez && hasEzTrees(ez)) {
      registerEzCells(kind, ez, look, trees.filter((_, i) => species[i] === kind));
    }
  }
}

type PlantRow = VillageFile["plants"][number];

function buildPlantChunk(rows: PlantRow[]): THREE.Object3D {
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  const mesh = new THREE.InstancedMesh(plantGeo, plantMat, rows.length);
  rows.forEach(([x, y, z, r, g, b], i) => {
    // Variació de mida i proporció: enciams i cols baixos, tomaqueres i mongeteres més altes.
    const r1 = ((((x + z) * 0.618) % 1) + 1) % 1;
    const r2 = ((((x * 0.37 - z * 0.71) * 1.3) % 1) + 1) % 1;
    const s = 0.65 + r1 * 0.6;
    const tall = 0.6 + r2 * 0.9;
    quat.setFromAxisAngle(up, (x * 1.7 + z) % (Math.PI * 2));
    mesh.setMatrixAt(i, m.compose(pos.set(x, y, z), quat, scale.set(s, s * tall, s)));
    mesh.setColorAt(i, photoColor([r, g, b], 1.35, color));
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.receiveShadow = true;
  mesh.layers.set(DETAIL_LAYER);
  return mesh;
}

/** Plantes d'hort (centenars de milers): només es reparteixen per zones; cada zona es construeix
 * quan la càmera hi arriba a menys de PLANT_DRAW_DIST_M. */
function registerHortPlants(plants: PlantRow[]): void {
  const kept = plants.filter((row) => !surveyHides(row[0], row[2]));
  if (kept.length !== plants.length) {
    console.info(`[vegetació] ${plants.length - kept.length} plantes d'hort tretes on el mapa en posa un tipus`);
  }
  plants = kept;
  const groups = new Map<number, PlantRow[]>();
  for (const row of plants) {
    const key = chunkCell(row[0]) * CHUNKS_PER_SIDE + chunkCell(row[2]);
    const list = groups.get(key);
    if (list) {
      list.push(row);
    } else {
      groups.set(key, [row]);
    }
  }
  for (const rows of groups.values()) {
    const cx = rows.reduce((a, r) => a + r[0], 0) / rows.length;
    const cz = rows.reduce((a, r) => a + r[2], 0) / rows.length;
    registerLazyChunk(cx, cz, PLANT_DRAW_DIST_M, () => buildPlantChunk(rows));
  }
}

async function loadVillage(): Promise<void> {
  const [{ ok, buffer }] = await Promise.all([
    fetchAsset(`/village.json?${assetCacheKey}`, "village"),
    EZ_PARAM !== "off" ? loadEzTrees(assetCacheKey) : Promise.resolve(),
  ]);
  if (!ok) {
    return;
  }
  const data = decodeJson<VillageFile>(buffer);
  houseRefs = data.houses ?? {};
  applyHouseWear();
  // Abans de fer cap material de fulla: tots neixen amb el mode d'alfa de l'opció.
  setLeafHash(settings.foliageHash);
  bakeVillageImpostors();
  if (data.trees?.length) {
    registerVillageTrees(data.trees);
  }
  // Les fileres idèntiques de l'ortofoto no són el que es veu (blat, pati sec o mur).
  // El que es planta surt del mapa de vegetació.
  if (data.plants?.length) {
    console.info(`[vegetació] ${data.plants.length} plantes d'hort de l'ortofoto no es planten`);
  }
  // Ni damunt dels camins ni dins dels camps del SIGPAC (els camps porten el seu cultiu).
  const survey = buildSurveyVegetation(groundY, trunkUnderHouse, (x, z) => isOnRoad(x, z) || fieldClassAt(x, z) >= 0);
  if (survey) {
    vegetationRoot.add(survey);
  }
  for (const set of surveyNearVegetation()) {
    registerNearVegetation(set);
  }
  vegetationRoot.matrixAutoUpdate = false;
  worldRoot.add(vegetationRoot);
}

/** Desgast de les parets segons l'any i l'estat de cada casa. village.json i house_cards.json
 * arriben en paral·lel: es torna a calcular quan arriba cadascun. */
function applyHouseWear(): void {
  const wear = new Map<number, number>();
  for (const [id, ref] of Object.entries(houseRefs)) {
    const card = houseCards[ref];
    if (card) {
      wear.set(Number(id), houseWear(Number(id), card.year, card.condition));
    }
  }
  setHouseWear(wear);
}

async function loadHouseCards(): Promise<void> {
  const { ok, buffer } = await fetchAsset(`/house_cards.json?${assetCacheKey}`, "cards");
  if (!ok) {
    return;
  }
  houseCards = decodeJson<Record<string, HouseCard>>(buffer);
  applyHouseWear();
  const ref = houseTooltip?.dataset.ref;
  if (ref && devHoverHouseId && houseTooltip && !houseTooltip.hasAttribute("hidden")) {
    renderHouseCard(ref);
  }
}

const shadowLook = new THREE.Vector3();
const shadowCenter = new THREE.Vector3();
const lightX = new THREE.Vector3();
const lightY = new THREE.Vector3();
const lightZ = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/** El mapa d'ombres segueix el cotxe, una mica endavant d'on mira la càmera, i ajustat a la
 * mida del texel perquè les vores no tremolin. L'ajust es fa en els eixos de la càmera de la
 * llum (els mateixos que el `lookAt` de three), no en X/Z del món: amb el sol baix del capvespre
 * els texels queden de biaix i estirats, i arrodonir en el món (sense l'alçada) movia la caixa
 * fraccions de texel a cada fotograma: les ombres tremolaven mentre el cotxe anava. */
function followSun(): void {
  const texel = (2 * SHADOW_HALF_M) / sun.shadow.mapSize.x;
  camera.getWorldDirection(shadowLook);
  shadowLook.y = 0;
  if (shadowLook.lengthSq() < 1e-4) {
    shadowLook.set(Math.sin(state.heading), 0, Math.cos(state.heading));
  } else {
    shadowLook.normalize();
  }
  shadowCenter.set(
    kart.position.x + shadowLook.x * SHADOW_AHEAD_M,
    kart.position.y,
    kart.position.z + shadowLook.z * SHADOW_AHEAD_M,
  );
  // Base de la càmera de la llum: Z cap al sol, X i Y al pla del mapa d'ombres.
  lightZ.copy(SUN_OFFSET).normalize();
  lightX.crossVectors(WORLD_UP, lightZ);
  if (lightX.lengthSq() < 1e-8) {
    lightX.set(1, 0, 0);
  } else {
    lightX.normalize();
  }
  lightY.crossVectors(lightZ, lightX);
  const a = Math.round(shadowCenter.dot(lightX) / texel) * texel;
  const b = Math.round(shadowCenter.dot(lightY) / texel) * texel;
  const d = shadowCenter.dot(lightZ);
  shadowCenter.copy(lightX).multiplyScalar(a).addScaledVector(lightY, b).addScaledVector(lightZ, d);
  const { x, y, z } = shadowCenter;
  sun.target.position.set(x, y, z);
  sun.position.set(x + SUN_OFFSET.x, y + SUN_OFFSET.y, z + SUN_OFFSET.z);
  sun.target.updateMatrixWorld();
}

async function loadWorld(): Promise<void> {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const { ok, status, buffer } = await fetchAsset(worldGlbUrl(), "world");
  if (!ok) {
    throw new Error(`world.glb HTTP ${status}`);
  }
  if (buffer.byteLength < 512) {
    const head = new TextDecoder().decode(buffer);
    if (head.startsWith("version https://git-lfs.github.com/spec/v1")) {
      throw new Error("world.glb és un punter de Git LFS, no el model");
    }
  }
  setLoading(t("loading.mount"));
  await nextPaint();
  const gltf = await loader.parseAsync(gunzipWorld(buffer), "");
  const world = gltf.scene;
  tintWorld(world);
  prepareDevTint(world);
  worldRoot.add(world);
  world.updateMatrixWorld(true);
  buildRoofEdgeTiles(world);
  bakeGroundHeights(world);
  freezeStatic(world);
  indexGroundMeshes();
  advanceLoading(0.12);
}

/** Teules en 3D a les vores de les teulades (opció «Teulades: Detallades»). */
let roofEdgeTiles: RoofEdgeTiles | null = null;
const ROOF_EDGE_M = 80;
/** A l'esglaó de qualitat més baix, les teules de les vores arriben menys lluny. */
const ROOF_EDGE_TIGHT_M = 40;

function buildRoofEdgeTiles(root: THREE.Object3D): void {
  const tileRoofs: THREE.Mesh[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    const name = mesh.name.toLowerCase();
    if (mesh.isMesh && name.startsWith("roof") && !name.includes("fibro") && !name.includes("metal")) {
      tileRoofs.push(mesh);
    }
  });
  if (!tileRoofs.length) {
    return;
  }
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
  installHouseHide(material);
  // El mateix retoc de color que el pla de la teulada, perquè les teules de la vora hi lliguin.
  gradeVillageAlbedo(material, 0.86, [1.02, 0.97, 0.9]);
  roofEdgeTiles = new RoofEdgeTiles(tileRoofs, material);
  scene.add(roofEdgeTiles.group);
  applyRoofDetail();
}

/** Aplica l'opció «Teulades» i l'esglaó de qualitat (que només en pot treure, mai afegir-ne). */
function applyRoofDetail(): void {
  if (!roofEdgeTiles) {
    return;
  }
  roofEdgeTiles.setEnabled(settings.roofDetail === "detailed");
  roofEdgeTiles.setRange(qualityRung >= 2 ? ROOF_EDGE_TIGHT_M : ROOF_EDGE_M);
  roofEdgeTiles.setCastShadow(qualityRung < 1);
}

/** Alçada del terreny per al shader de les parets (brutícia i humitat a tocar de terra). Les malles
 * `terrain_*` formen una graella regular; n'hi ha prou amb un vèrtex de cada dos. */
function bakeGroundHeights(root: THREE.Object3D): void {
  const half = terrainSizeM / 2;
  const tiles: THREE.BufferAttribute[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && mesh.name.startsWith("terrain_")) {
      tiles.push(mesh.geometry.attributes.position as THREE.BufferAttribute);
    }
  });
  if (!tiles.length) {
    return;
  }
  const spacing = Math.abs(tiles[0].getX(1) - tiles[0].getX(0));
  const cells = Math.round(terrainSizeM / spacing);
  const stride = cells % 2 === 0 ? 2 : 1;
  const n = cells / stride + 1;
  const heights = new Float32Array(n * n);
  for (const pos of tiles) {
    for (let i = 0; i < pos.count; i++) {
      const ix = Math.round((pos.getX(i) + half) / spacing);
      const iz = Math.round((pos.getZ(i) + half) / spacing);
      if (ix % stride === 0 && iz % stride === 0) {
        heights[(iz / stride) * n + ix / stride] = pos.getY(i);
      }
    }
  }
  setGroundHeights(heights, n, half);
}

/** El món no es mou: sense recalcular matrius a cada fotograma. */
function freezeStatic(root: THREE.Object3D): void {
  root.traverse((o) => {
    o.matrixAutoUpdate = false;
  });
}

// --- Mode dev (Maj+D): cada model de casa d'un color diferent i el camí d'un color fix ---

/** Color del camí en mode dev; les cases eviten aquesta franja de to (vegeu houseDevMaterial). */
const DEV_ROAD_COLOR = 0xffd400;
const devBadge = document.getElementById("dev-badge");
const houseTooltip = document.getElementById("house-tooltip");
const houseTooltipPhoto = houseTooltip?.querySelector("img") ?? null;
const houseTooltipMissing = houseTooltip?.querySelector<HTMLElement>(".missing") ?? null;
const houseTooltipCredit = houseTooltip?.querySelector<HTMLElement>(".credit") ?? null;
const houseTooltipStreet = houseTooltip?.querySelector<HTMLElement>(".street") ?? null;
const houseTooltipFacts = houseTooltip?.querySelector("dl") ?? null;
const houseTooltipRef = houseTooltip?.querySelector<HTMLElement>(".ref") ?? null;
let devMode = false;
/** house_id → referència cadastral (village.json). */
let houseRefs: Record<string, string> = {};
/** Referència cadastral → fitxa breu (house_cards.json). */
let houseCards: Record<string, HouseCard> = {};
/** Malles amb atribut houseId: raycast del hover en mode DEV. */
const housePickMeshes: THREE.Object3D[] = [];
const housePickRaycaster = new THREE.Raycaster();
housePickRaycaster.firstHitOnly = true;
housePickRaycaster.layers.enable(DETAIL_LAYER);
const housePickNdc = new THREE.Vector2();
/** Centres 3D de cada casa (malla estàtica) per posar el tooltip DEV al mig de la casa. */
let houseCenters = new Map<number, THREE.Vector3>();
const houseTooltipProj = new THREE.Vector3();
let devHoverHouseId = 0;
let devTooltipCopyTimer: ReturnType<typeof setTimeout> | null = null;
let devTooltipHideTimer: ReturnType<typeof setTimeout> | null = null;
/** Foto que ja hem demanat, per no recarregar-la a cada fotograma. */
let houseTooltipPhotoUrl = "";
/** Malles que canvien de material en mode dev, amb el material normal per tornar-hi. */
const devTinted: { mesh: THREE.Mesh; normal: THREE.Material | THREE.Material[]; dev: THREE.Material }[] = [];

/**
 * Pinta cada vèrtex segons l'identificador de casa que hi posa el pipeline (atribut glTF `_HOUSE`,
 * vegeu village.py): totes les peces d'una casa (parets, teulada, façana, finestres) surten del
 * mateix color. `shade` enfosqueix teulades i detalls perquè es llegeixi la forma.
 */
function houseDevMaterial(shade: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setScalar(shade),
    roughness: 0.85,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uHideHouse = hideHouseUniform;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float houseId;\nvarying float vHouseId;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvHouseId = houseId;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying float vHouseId;
uniform float uHideHouse;
vec3 abrHouseColor(float id) {
  id = floor(id + 0.5);
  if (id < 0.5) {
    return vec3(0.3); // no és cap casa
  }
  // Proporció àuria: identificadors consecutius (cases veïnes) queden amb tons ben separats.
  // Se salta la franja groga (0,10–0,20), que és la del camí.
  float h = fract(id * 0.61803399) * 0.9;
  h += step(0.1, h) * 0.1;
  float s = 0.55 + 0.4 * fract(id * 0.75487767);
  float v = 0.65 + 0.35 * fract(id * 0.56984029);
  vec3 rgb = v * mix(vec3(1.0), clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0), s);
  return pow(rgb, vec3(2.2));
}`,
      )
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
#ifdef ABR_HIDE_HOUSE
if (uHideHouse > 0.5 && abs(vHouseId - uHideHouse) < 0.5) discard;
#endif`,
      )
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= abrHouseColor(vHouseId);");
  };
  houseHideMaterials.push(mat);
  return mat;
}

/** Prepara els materials del mode dev de les cases (les que porten identificador) i de la calçada. */
function prepareDevTint(root: THREE.Object3D): void {
  const road = new THREE.MeshStandardMaterial({ color: DEV_ROAD_COLOR, roughness: 0.9 });
  const house = { building: houseDevMaterial(1), roof: houseDevMaterial(0.72), prop: houseDevMaterial(0.85) };
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) {
      return;
    }
    const kind = surfaceKind(mesh);
    const houseIds = mesh.geometry.getAttribute("_house");
    let dev: THREE.Material | null = null;
    if (kind === "road") {
      dev = road;
    } else if (houseIds && (kind === "building" || kind === "roof" || kind === "prop")) {
      // El GLTFLoader el deixa com a `_house`; amb un nom normal per al shader.
      mesh.geometry.setAttribute("houseId", houseIds);
      mesh.geometry.deleteAttribute("_house");
      housePickMeshes.push(mesh);
      if (!mesh.geometry.boundsTree) {
        mesh.userData.lazyBvh = true;
      }
      dev = house[kind];
    }
    if (dev) {
      devTinted.push({ mesh, normal: mesh.material, dev });
    }
  });
  houseCenters = buildHouseCenters(housePickMeshes);
}

/** Durada del fade, igual que la transició d'opacitat de `#house-tooltip`. */
const HOUSE_TOOLTIP_FADE_MS = 180;
let houseTooltipFadeOut: ReturnType<typeof setTimeout> | null = null;
/** Cert mentre la fitxa s'ha de veure (inclou el fade-in). El fade-out el deixa a fals. */
let houseTooltipShown = false;

function showHouseTooltip(): void {
  if (!houseTooltip) {
    return;
  }
  if (houseTooltipFadeOut) {
    clearTimeout(houseTooltipFadeOut);
    houseTooltipFadeOut = null;
  }
  const start = !houseTooltipShown;
  houseTooltipShown = true;
  houseTooltip.toggleAttribute("hidden", false);
  if (!start) {
    houseTooltip.classList.add("visible");
    return;
  }
  // Un fotograma a opacitat 0, i després el fade-in. Si mentrestant s'amaga, no apareix.
  houseTooltip.classList.remove("visible");
  void houseTooltip.offsetWidth;
  requestAnimationFrame(() => {
    if (houseTooltipShown) {
      houseTooltip?.classList.add("visible");
    }
  });
}

function hideHouseTooltip(): void {
  if (!houseTooltip || !houseTooltipShown) {
    return;
  }
  houseTooltipShown = false;
  houseTooltip.classList.remove("copied");
  houseTooltip.classList.remove("visible");
  if (houseTooltipRef && houseTooltip.dataset.ref) {
    houseTooltipRef.textContent = houseTooltip.dataset.ref;
  }
  if (houseTooltipFadeOut) {
    clearTimeout(houseTooltipFadeOut);
  }
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  houseTooltipFadeOut = setTimeout(() => {
    houseTooltipFadeOut = null;
    if (!houseTooltipShown) {
      houseTooltip?.toggleAttribute("hidden", true);
    }
  }, reduce ? 0 : HOUSE_TOOLTIP_FADE_MS);
}

function cancelDevTooltipHide(): void {
  if (devTooltipHideTimer) {
    clearTimeout(devTooltipHideTimer);
    devTooltipHideTimer = null;
  }
}

/** Deixa un instant per passar del model al requadre i poder-hi fer clic. */
function scheduleDevTooltipHide(): void {
  if (devTooltipHideTimer || !devHoverHouseId) {
    return;
  }
  devTooltipHideTimer = setTimeout(() => {
    devTooltipHideTimer = null;
    devHoverHouseId = 0;
    hideHouseTooltip();
  }, 280);
}

function clearDevHouseHover(): void {
  cancelDevTooltipHide();
  devHoverHouseId = 0;
  hideHouseTooltip();
}

function addHouseFact(label: string, value: string): void {
  if (!houseTooltipFacts) {
    return;
  }
  const dt = document.createElement("dt");
  dt.textContent = label;
  const dd = document.createElement("dd");
  dd.textContent = value;
  houseTooltipFacts.append(dt, dd);
}

function showHousePhoto(ok: boolean): void {
  if (houseTooltipPhoto) {
    houseTooltipPhoto.hidden = !ok;
  }
  if (houseTooltipMissing) {
    houseTooltipMissing.hidden = ok;
  }
  if (houseTooltipCredit) {
    houseTooltipCredit.hidden = !ok;
  }
}

function setHousePhoto(photo: string, ref: string): void {
  if (!houseTooltipPhoto || photo === houseTooltipPhotoUrl) {
    return;
  }
  houseTooltipPhotoUrl = photo;
  if (!photo) {
    houseTooltipPhoto.removeAttribute("src");
    showHousePhoto(false);
    return;
  }
  const token = photo;
  houseTooltipPhoto.hidden = true;
  if (houseTooltipMissing) {
    houseTooltipMissing.hidden = true;
  }
  if (houseTooltipCredit) {
    houseTooltipCredit.hidden = true;
  }
  houseTooltipPhoto.alt = `Façana de ${ref}`;
  houseTooltipPhoto.onload = () => {
    if (houseTooltipPhotoUrl === token) {
      showHousePhoto(true);
    }
  };
  houseTooltipPhoto.onerror = () => {
    if (houseTooltipPhotoUrl === token) {
      showHousePhoto(false);
    }
  };
  houseTooltipPhoto.src = photo;
}

/** Omple la fitxa. No es torna a cridar mentre el ratolí segueix sobre la mateixa casa. */
function renderHouseCard(ref: string): void {
  if (!houseTooltip || !houseTooltipRef || !houseTooltipFacts || !houseTooltipStreet) {
    return;
  }
  houseTooltip.dataset.ref = ref;
  houseTooltip.classList.remove("copied");
  houseTooltipRef.textContent = ref;
  const card = houseCards[ref];
  houseTooltipStreet.textContent = card?.street ?? "";
  houseTooltipFacts.replaceChildren();
  if (card?.use) {
    addHouseFact("Ús", card.use);
  }
  if (card?.year) {
    addHouseFact("Any", String(card.year));
  }
  if (card?.floors) {
    addHouseFact("Plantes", String(card.floors));
  }
  if (card?.areaM2) {
    addHouseFact("Construïts", `${card.areaM2} m²`);
  }
  if (card?.dwellings != null) {
    addHouseFact("Habitatges", String(card.dwellings));
  }
  if (card?.parts) {
    addHouseFact("Parts", String(card.parts));
  }
  if (card?.condition) {
    addHouseFact("Estat", card.condition);
  }
  if (card?.model) {
    addHouseFact("Model", card.model);
  }
  setHousePhoto(card?.photo ?? "", ref);
}

/** Coloca la fitxa vora el centre projectat de la casa (no segueix el ratolí). */
function positionDevHouseTooltip(): void {
  if (!devMode || !devHoverHouseId || !houseTooltip) {
    return;
  }
  const ref = resolveHouseRef(houseRefs, devHoverHouseId);
  if (!ref) {
    clearDevHouseHover();
    return;
  }
  const rect = renderer.domElement.getBoundingClientRect();
  const pos = houseCenterToClient(houseCenters, devHoverHouseId, camera, rect, houseTooltipProj);
  if (!pos) {
    hideHouseTooltip();
    return;
  }
  if (houseTooltip.dataset.ref !== ref) {
    renderHouseCard(ref);
  }
  showHouseTooltip();
  const w = houseTooltip.offsetWidth;
  const h = houseTooltip.offsetHeight;
  const margin = 12;
  // El HUD de baix (velocímetre, FPS i el rètol DEV) i el minimapa de dalt a la dreta.
  const bottomHud = 240;
  const miniLeft = gameWidth() - 16 - 200;
  let left = pos.x - w / 2;
  let top = pos.y - h - 18;
  if (top < margin) {
    top = pos.y + 18;
  }
  const maxTop = Math.max(margin, window.innerHeight - h - bottomHud);
  top = Math.min(Math.max(top, margin), maxTop);
  if (top + h > window.innerHeight - margin) {
    top = Math.max(margin, window.innerHeight - h - margin);
  }
  left = Math.min(Math.max(left, margin), gameWidth() - w - margin);
  if (top < 16 + 200 && left + w > miniLeft) {
    left = Math.max(margin, miniLeft - w - 8);
  }
  houseTooltip.style.left = `${Math.round(left)}px`;
  houseTooltip.style.top = `${Math.round(top)}px`;
}

function pickHouse(clientX: number, clientY: number): { ref: string; houseId: number } | null {
  if (!housePickMeshes.length) {
    return null;
  }
  const rect = renderer.domElement.getBoundingClientRect();
  housePickNdc.set(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  );
  housePickRaycaster.setFromCamera(housePickNdc, camera);
  const hits = housePickRaycaster.intersectObjects(housePickMeshes, false);
  if (!hits.length) {
    return null;
  }
  const houseId = houseIdFromHit(hits[0]);
  const ref = resolveHouseRef(houseRefs, houseId);
  if (!ref) {
    return null;
  }
  return { ref, houseId };
}

function onDevHousePointerMove(e: PointerEvent): void {
  if (!devMode || bigMapOpen || optionsOpen) {
    clearDevHouseHover();
    return;
  }
  const hit = pickHouse(e.clientX, e.clientY);
  if (hit) {
    cancelDevTooltipHide();
    devHoverHouseId = hit.houseId;
    positionDevHouseTooltip();
  } else {
    scheduleDevTooltipHide();
  }
}

function onDevPointerLeaveCanvas(e: PointerEvent): void {
  const rel = e.relatedTarget;
  if (rel instanceof Node && houseTooltip?.contains(rel)) {
    return;
  }
  scheduleDevTooltipHide();
}

function onDevPointerLeaveTooltip(e: PointerEvent): void {
  const rel = e.relatedTarget;
  if (rel === renderer.domElement) {
    return;
  }
  scheduleDevTooltipHide();
}

async function copyDevHouseRef(): Promise<void> {
  if (!houseTooltip || !houseTooltipRef || houseTooltip.hasAttribute("hidden")) {
    return;
  }
  const ref = houseTooltip.dataset.ref;
  if (!ref) {
    return;
  }
  try {
    await navigator.clipboard.writeText(ref);
  } catch {
    return;
  }
  houseTooltipRef.textContent = "Copiat";
  houseTooltip.classList.add("copied");
  if (devTooltipCopyTimer) {
    clearTimeout(devTooltipCopyTimer);
  }
  devTooltipCopyTimer = setTimeout(() => {
    devTooltipCopyTimer = null;
    if (houseTooltipRef && houseTooltip?.dataset.ref === ref) {
      houseTooltipRef.textContent = ref;
      houseTooltip.classList.remove("copied");
    }
  }, 1200);
}

function setDevMode(on: boolean): void {
  devMode = on;
  for (const t of devTinted) {
    t.mesh.material = on ? t.dev : t.normal;
  }
  devBadge?.toggleAttribute("hidden", !on);
  if (!on) {
    clearDevHouseHover();
  }
  lastMinimapRender = -Infinity; // el minimapa també es pinta amb els colors del mode dev
}

renderer.domElement.addEventListener("pointermove", onDevHousePointerMove);
renderer.domElement.addEventListener("pointerleave", onDevPointerLeaveCanvas);
houseTooltip?.addEventListener("pointerenter", () => cancelDevTooltipHide());
houseTooltip?.addEventListener("pointerleave", onDevPointerLeaveTooltip);
houseTooltip?.addEventListener("click", () => {
  void copyDevHouseRef();
});

// --- Minimapa: vista cenital orientada amb el kart, zoom segons la velocitat ---

const MINIMAP_PX = 200;
const MINIMAP_MARGIN = 20;
// Al mòbil és més petit (ha de coincidir amb `.touch #minimap` a index.html).
const MINIMAP_TOUCH_PX = 110;
const MINIMAP_TOUCH_MARGIN = 8;
let minimapPx = MINIMAP_PX;
const MINIMAP_HALF_SLOW = 45;
const MINIMAP_HALF_FAST = 110;
/** Velocitat (m/s) a partir de la qual el minimapa ja és al zoom més llunyà (~90 km/h). */
const MINIMAP_FAST_SPEED = 25;
const MINIMAP_BG = new THREE.Color(0x26302a);
const LABEL_SPACING_M = 35;

type WaterwayLine = { kind: string; width: number; points: [number, number][] };
type StreetsFile = {
  streets: { name: string; points: [number, number][] }[];
  roads?: [number, number][][];
  waterways?: WaterwayLine[];
};
type StreetLabel = { text: string; x: number; z: number; dx: number; dz: number };

const minimapCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1000);
let minimapHalf = MINIMAP_HALF_SLOW;
// Sense MSAA: a 200 px el minimapa no ho nota i estalvia un resolve per actualització.
const minimapTarget = new THREE.WebGLRenderTarget(1, 1);
const hudScene = new THREE.Scene();
const hudCam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
const minimapQuad = new THREE.Mesh(
  new THREE.PlaneGeometry(MINIMAP_PX, MINIMAP_PX),
  new THREE.MeshBasicMaterial({
    map: minimapTarget.texture,
    alphaMap: circleMaskTexture(),
    transparent: true,
    depthTest: false,
    depthWrite: false,
  }),
);
hudScene.add(minimapQuad);

const minimapCanvas = document.getElementById("minimap") as HTMLCanvasElement | null;
const minimapCtx = minimapCanvas?.getContext("2d") ?? null;
// Punxa del nord: canvas sense retall rodó, més gran que el minimapa (ha de coincidir amb
// `#minimap-north` a index.html), perquè la punta surti fora del cercle.
const minimapNorthCanvas = document.getElementById("minimap-north") as HTMLCanvasElement | null;
const minimapNorthCtx = minimapNorthCanvas?.getContext("2d") ?? null;
const MINIMAP_NORTH_PAD = 22;
/** Gruix de la vora blanca del minimapa (px CSS). */
const MINIMAP_RING_PX = 2;
/** Vora del cercle i de la punxa: beige clar, no blanc pur. */
const MINIMAP_RIM = "rgba(240, 228, 204, 0.95)";
const MINIMAP_TOUCH_NORTH_PAD = 10;
let minimapNorthPad = MINIMAP_NORTH_PAD;
const streetLabels: StreetLabel[] = [];
const streetLines: { name: string; points: [number, number][] }[] = [];
const roadPolylines: [number, number][][] = [];
const waterPolylines: WaterwayLine[] = [];
const projA = new THREE.Vector3();
const projB = new THREE.Vector3();

function circleMaskTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(128, 128, 126, 0, Math.PI * 2);
  ctx.fill();
  return new THREE.CanvasTexture(c);
}

function layoutMinimap(): void {
  const touchLayout = document.documentElement.classList.contains("touch");
  minimapPx = touchLayout ? MINIMAP_TOUCH_PX : MINIMAP_PX;
  const margin = touchLayout ? MINIMAP_TOUCH_MARGIN : MINIMAP_MARGIN;
  const dpr = renderer.getPixelRatio();
  const px = Math.round(minimapPx * dpr);
  minimapTarget.setSize(px, px);
  hudCam.right = gameWidth();
  hudCam.top = window.innerHeight;
  hudCam.updateProjectionMatrix();
  minimapQuad.scale.setScalar(minimapPx / MINIMAP_PX);
  minimapQuad.position.set(gameWidth() - margin - minimapPx / 2, window.innerHeight - margin - minimapPx / 2, 0);
  if (minimapCanvas) {
    minimapCanvas.width = px;
    minimapCanvas.height = px;
  }
  minimapNorthPad = touchLayout ? MINIMAP_TOUCH_NORTH_PAD : MINIMAP_NORTH_PAD;
  if (minimapNorthCanvas) {
    const npx = Math.round((minimapPx + 2 * minimapNorthPad) * dpr);
    minimapNorthCanvas.width = npx;
    minimapNorthCanvas.height = npx;
  }
}

function shortStreetName(name: string): string {
  return name.replace(/^Calle\s+/i, "C/ ").replace(/^Carretera\s+/i, "Ctra. ");
}

async function loadStreets(): Promise<void> {
  const { ok, buffer } = await fetchAsset(`/streets.json?${assetCacheKey}`, "streets");
  if (!ok) {
    return;
  }
  const data = decodeJson<StreetsFile>(buffer);
  roadPolylines.push(...(data.roads ?? data.streets.map((s) => s.points)));
  waterPolylines.push(...(data.waterways ?? []));
  autopilot = new Autopilot(roadPolylines);
  for (const street of data.streets ?? []) {
    streetLines.push(street);
    const text = shortStreetName(street.name);
    let carry = LABEL_SPACING_M / 2;
    for (let i = 1; i < street.points.length; i++) {
      const [ax, az] = street.points[i - 1];
      const [bx, bz] = street.points[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.01) {
        continue;
      }
      const dx = (bx - ax) / len;
      const dz = (bz - az) / len;
      let d = carry;
      for (; d < len; d += LABEL_SPACING_M) {
        streetLabels.push({ text, x: ax + dx * d, z: az + dz * d, dx, dz });
      }
      carry = d - len;
    }
  }
}

function updateMinimapCamera(dt: number, forward: THREE.Vector3): void {
  const t = THREE.MathUtils.clamp(Math.abs(state.speed) / MINIMAP_FAST_SPEED, 0, 1);
  const target = THREE.MathUtils.lerp(MINIMAP_HALF_SLOW, MINIMAP_HALF_FAST, t);
  minimapHalf += (target - minimapHalf) * (1 - Math.exp(-2.5 * dt));
  minimapCam.left = -minimapHalf;
  minimapCam.right = minimapHalf;
  minimapCam.top = minimapHalf;
  minimapCam.bottom = -minimapHalf;
  minimapCam.updateProjectionMatrix();

  // Centre una mica per davant del kart: més mapa visible en la direcció de marxa.
  const ahead = minimapHalf * 0.3;
  const cx = kart.position.x + forward.x * ahead;
  const cz = kart.position.z + forward.z * ahead;
  minimapCam.position.set(cx, kart.position.y + 300, cz);
  minimapCam.up.set(forward.x, 0, forward.z);
  minimapCam.lookAt(cx, kart.position.y, cz);
  minimapCam.updateMatrixWorld();
}

function toMinimapPx(x: number, y: number, z: number, out: THREE.Vector3, size: number): THREE.Vector3 {
  out.set(x, y, z).project(minimapCam);
  return out.set(((out.x + 1) / 2) * size, ((1 - out.y) / 2) * size, 0);
}

function drawWaterways(
  ctx: CanvasRenderingContext2D,
  toPx: (x: number, z: number, out: THREE.Vector3) => THREE.Vector3,
  size: number,
  viewHalf: number,
  dpr: number,
): void {
  if (waterPolylines.length === 0) {
    return;
  }
  const mPerPx = (2 * viewHalf) / size;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const course of waterPolylines) {
    const pts = course.points;
    if (pts.length < 2) {
      continue;
    }
    // Traç fi i poc opac: només un indici, no un riu destacat sobre el terreny.
    const lw = Math.max(1.2 * dpr, course.width / mPerPx * 0.7);
    ctx.beginPath();
    pts.forEach(([px, pz], i) => {
      const q = toPx(px, pz, projB);
      if (i === 0) {
        ctx.moveTo(q.x, q.y);
      } else {
        ctx.lineTo(q.x, q.y);
      }
    });
    ctx.strokeStyle = "rgba(40, 90, 105, 0.35)";
    ctx.lineWidth = lw + 1 * dpr;
    ctx.stroke();
    ctx.strokeStyle = "rgba(90, 150, 170, 0.4)";
    ctx.lineWidth = lw;
    ctx.stroke();
  }
  ctx.restore();
}

function drawStreetLabels(
  ctx: CanvasRenderingContext2D,
  toPx: (x: number, z: number, out: THREE.Vector3) => THREE.Vector3,
  dpr: number,
  fits: (p: THREE.Vector3, textWidth: number) => boolean,
  fontPx = 11,
): void {
  ctx.save();
  ctx.font = `600 ${fontPx * dpr}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3 * dpr;
  ctx.strokeStyle = "rgba(20, 20, 24, 0.85)";
  ctx.fillStyle = "#ffffff";
  const placed: { x: number; y: number; w: number; text: string }[] = [];
  for (const label of streetLabels) {
    const p = toPx(label.x, label.z, projA);
    const w = ctx.measureText(label.text).width;
    if (!fits(p, w)) {
      continue;
    }
    const clash = placed.some((o) => {
      const dist = Math.hypot(o.x - p.x, o.y - p.y);
      return o.text === label.text ? dist < 140 * dpr : dist < (o.w + w) * 0.45 + 8 * dpr;
    });
    if (clash) {
      continue;
    }
    const q = toPx(label.x + label.dx, label.z + label.dz, projB);
    let angle = Math.atan2(q.y - p.y, q.x - p.x);
    if (angle > Math.PI / 2) {
      angle -= Math.PI;
    } else if (angle < -Math.PI / 2) {
      angle += Math.PI;
    }
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(angle);
    ctx.strokeText(label.text, 0, 0);
    ctx.fillText(label.text, 0, 0);
    ctx.restore();
    placed.push({ x: p.x, y: p.y, w, text: label.text });
  }
  ctx.restore();
}

function drawMinimapOverlay(): void {
  if (!minimapCanvas || !minimapCtx) {
    return;
  }
  const ctx = minimapCtx;
  const size = minimapCanvas.width;
  const dpr = size / minimapPx;
  const r = size / 2;
  ctx.clearRect(0, 0, size, size);

  ctx.save();
  ctx.beginPath();
  ctx.arc(r, r, r - 2 * dpr, 0, Math.PI * 2);
  ctx.clip();

  const y = kart.position.y;
  drawWaterways(ctx, (x, z, out) => toMinimapPx(x, y, z, out, size), size, minimapHalf, dpr);

  if (!settings.hideStreetNames) {
    drawStreetLabels(
      ctx,
      (x, z, out) => toMinimapPx(x, y, z, out, size),
      dpr,
      (p, w) => Math.hypot(p.x - r, p.y - r) <= r - w / 2 - 6 * dpr,
    );
  }

  if (autopilotOn && autopilot) {
    const path = autopilot.plannedPath();
    if (path.length > 1) {
      ctx.beginPath();
      path.forEach(([px, pz], i) => {
        const q = toMinimapPx(px, y, pz, projB, size);
        if (i === 0) {
          ctx.moveTo(q.x, q.y);
        } else {
          ctx.lineTo(q.x, q.y);
        }
      });
      ctx.strokeStyle = "rgba(64, 200, 255, 0.95)";
      ctx.lineWidth = 3 * dpr;
      ctx.lineCap = "round";
      ctx.stroke();
    }
  }

  // Marcador del kart: el mapa gira amb el kart, així que sempre apunta amunt.
  const k = toMinimapPx(kart.position.x, kart.position.y, kart.position.z, projA, size);
  ctx.translate(k.x, k.y);
  ctx.beginPath();
  ctx.moveTo(0, -9 * dpr);
  ctx.lineTo(6.5 * dpr, 7 * dpr);
  ctx.lineTo(0, 3.5 * dpr);
  ctx.lineTo(-6.5 * dpr, 7 * dpr);
  ctx.closePath();
  ctx.fillStyle = "#f5c518";
  ctx.lineWidth = 2 * dpr;
  ctx.stroke();
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(r, r, r - 2 * dpr, 0, Math.PI * 2);
  ctx.lineWidth = MINIMAP_RING_PX * dpr;
  ctx.strokeStyle = MINIMAP_RIM;
  ctx.stroke();
  drawCompass(ctx, r, dpr);
}

function drawCompass(ctx: CanvasRenderingContext2D, r: number, dpr: number): void {
  // El nord UTM és -Z al món local; el mapa gira, així que el projectem.
  const size = r * 2;
  const a = toMinimapPx(kart.position.x, kart.position.y, kart.position.z, projA, size);
  const b = toMinimapPx(kart.position.x, kart.position.y, kart.position.z - 10, projB, size);
  const north = Math.atan2(b.y - a.y, b.x - a.x);
  const ring = r - 2 * dpr;

  ctx.save();
  ctx.translate(r, r);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
  ctx.lineWidth = 2 * dpr;
  for (let i = 1; i < 4; i++) {
    const t = north + (i * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(t) * (ring - 7 * dpr), Math.sin(t) * (ring - 7 * dpr));
    ctx.lineTo(Math.cos(t) * ring, Math.sin(t) * ring);
    ctx.stroke();
  }

  ctx.restore();
  drawNorthSpike(north, ring / dpr);
}

/** Punxa clara cap al nord, tota fora del cercle: la base segueix la vora del minimapa. */
function drawNorthSpike(north: number, ringCss: number): void {
  if (!minimapNorthCanvas || !minimapNorthCtx) {
    return;
  }
  const ctx = minimapNorthCtx;
  const size = minimapNorthCanvas.width;
  const dpr = size / (minimapPx + 2 * minimapNorthPad);
  ctx.clearRect(0, 0, size, size);
  // Al mòbil el minimapa és més petit: la punxa s'hi encongeix, però no tant.
  const s = Math.max(0.6, minimapPx / MINIMAP_PX) * dpr;
  // La base, 1 px per fora de la cara interior de la vora del minimapa (centrada a `ringCss`):
  // la punxa la tapa i hi posa una línia fina.
  const base = (ringCss - MINIMAP_RING_PX / 2 + 1) * dpr;
  // La punta queda a 1 px de la vora de la pantalla quan el nord apunta amunt.
  const tip = (ringCss + minimapNorthPad - 1) * dpr;
  const halfW = 18 * s;
  const halfA = Math.asin(Math.min(1, halfW / base));
  const left = { x: Math.cos(halfA) * base, y: Math.sin(halfA) * base };

  ctx.save();
  ctx.translate(size / 2, size / 2);
  ctx.save();
  ctx.rotate(north);
  ctx.beginPath();
  ctx.moveTo(tip, 0);
  ctx.lineTo(left.x, left.y);
  ctx.arc(0, 0, base, halfA, -halfA, true);
  ctx.closePath();
  ctx.fillStyle = MINIMAP_RIM;
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 4 * dpr;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = MINIMAP_RIM;
  ctx.lineJoin = "round";
  // Els dos costats, amb la vora de 2 px.
  ctx.beginPath();
  ctx.moveTo(left.x, left.y);
  ctx.lineTo(tip, 0);
  ctx.lineTo(left.x, -left.y);
  ctx.lineWidth = 2 * dpr;
  ctx.stroke();
  // La base, fina.
  ctx.beginPath();
  ctx.arc(0, 0, base, halfA, -halfA, true);
  ctx.lineWidth = 1 * dpr;
  ctx.stroke();
  ctx.restore();

  // La N, dreta (sense girar), a la part ampla de la punxa.
  const d = base + (tip - base) * 0.4;
  ctx.fillStyle = "#1a1814";
  ctx.font = `800 ${12 * s}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("N", Math.cos(north) * d, Math.sin(north) * d + 0.5 * dpr);
  ctx.restore();
}

// --- Rètol de carrer: apareix uns segons quan el kart entra en un carrer nou ---

const STREET_SNAP_M = 7;
const STREET_CONFIRM_S = 0.35;
const STREET_BANNER_MS = 2600;
const streetBanner = document.getElementById("street-banner");
let currentStreet: string | null = null;
let candidateStreet: string | null = null;
let candidateTime = 0;
let bannerTimer: number | undefined;

function nearestStreet(x: number, z: number): string | null {
  let best = STREET_SNAP_M;
  let name: string | null = null;
  for (const street of streetLines) {
    const pts = street.points;
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1];
      const [bx, bz] = pts[i];
      const vx = bx - ax;
      const vz = bz - az;
      const len2 = vx * vx + vz * vz;
      const t = len2 > 0 ? THREE.MathUtils.clamp(((x - ax) * vx + (z - az) * vz) / len2, 0, 1) : 0;
      const d = Math.hypot(x - (ax + vx * t), z - (az + vz * t));
      if (d < best) {
        best = d;
        name = street.name;
      }
    }
  }
  return name;
}

function showStreetBanner(name: string): void {
  if (!streetBanner || settings.hideStreetNames) {
    return;
  }
  streetBanner.textContent = name;
  streetBanner.classList.add("visible");
  window.clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(() => streetBanner.classList.remove("visible"), STREET_BANNER_MS);
}

function updateCurrentStreet(dt: number): void {
  // Petita histèresi perquè als encreuaments no parpellegi entre dos carrers.
  const name = nearestStreet(kart.position.x, kart.position.z);
  if (name === null || name === currentStreet) {
    candidateStreet = null;
    return;
  }
  if (name !== candidateStreet) {
    candidateStreet = name;
    candidateTime = 0;
  }
  candidateTime += dt;
  if (candidateTime >= STREET_CONFIRM_S) {
    currentStreet = name;
    candidateStreet = null;
    showStreetBanner(name);
  }
}

/** La textura del minimapa es refà a ~20 Hz (estalvia un render complet de cada tres); entre renders,
 * `updateMinimapUv()` la gira i la desplaça amb la càmera. */
const MINIMAP_INTERVAL_MS = 50;
let lastMinimapRender = -Infinity;

/** Vista de mapa sense boira visible. No es pot posar `scene.fog = null`: Three reutilitza programes
 * sense uniforms de boira i el render següent petarà a `refreshFogUniforms`. */
function beginMapView(): () => void {
  const background = scene.background;
  scene.background = MINIMAP_BG;
  const fog = scene.fog;
  let restoreFog = () => {};
  if (fog && (fog as THREE.Fog).isFog) {
    const linear = fog as THREE.Fog;
    const near = linear.near;
    const far = linear.far;
    linear.near = 1e7;
    linear.far = 1e7 + 1;
    restoreFog = () => {
      linear.near = near;
      linear.far = far;
    };
  }
  return () => {
    restoreFog();
    scene.background = background;
  };
}

// Càmera del minimapa a l'últim render de la textura: centre, eixos de la pantalla (dreta i amunt,
// en x/z del món) i mitja amplada vista.
const minimapShot = { cx: 0, cz: 0, rx: 1, rz: 0, ux: 0, uz: -1, half: 1 };
const minimapCamAxis = new THREE.Vector3();

function readMinimapCam(out: typeof minimapShot): void {
  const e = minimapCam.matrixWorld.elements;
  out.cx = minimapCam.position.x;
  out.cz = minimapCam.position.z;
  minimapCamAxis.set(e[0], e[1], e[2]);
  out.rx = minimapCamAxis.x;
  out.rz = minimapCamAxis.z;
  minimapCamAxis.set(e[4], e[5], e[6]);
  out.ux = minimapCamAxis.x;
  out.uz = minimapCamAxis.z;
  out.half = minimapHalf;
}

const minimapNow = { ...minimapShot };

/** Entre dos renders de la textura (20 Hz), la gira i la desplaça fins on és la càmera ara: el mapa
 * gira suau a cada fotograma sense refer el render de l'escena. */
function updateMinimapUv(): void {
  readMinimapCam(minimapNow);
  const a = minimapShot;
  const b = minimapNow;
  const k = b.half / a.half;
  const rr = b.rx * a.rx + b.rz * a.rz;
  const ur = b.ux * a.rx + b.uz * a.rz;
  const ru = b.rx * a.ux + b.rz * a.uz;
  const uu = b.ux * a.ux + b.uz * a.uz;
  const dx = b.cx - a.cx;
  const dz = b.cz - a.cz;
  const offR = (dx * a.rx + dz * a.rz) / (2 * a.half);
  const offU = (dx * a.ux + dz * a.uz) / (2 * a.half);
  const tex = minimapTarget.texture;
  tex.matrixAutoUpdate = false;
  tex.matrix.set(
    k * rr, k * ur, 0.5 + offR - 0.5 * k * (rr + ur),
    k * ru, k * uu, 0.5 + offU - 0.5 * k * (ru + uu),
    0, 0, 1,
  );
}

/** Amaga els elements de l'HUD que les opcions demanen (CSS `html.no-…`). Sense minimapa, a més,
 * no es fa cap render del mapa. */
function applyHudVisibility(): void {
  for (const h of HUD_TOGGLES) {
    document.documentElement.classList.toggle(h.cls, settings[h.key]);
  }
  lastMinimapRender = -Infinity; // en tornar a mostrar el minimapa, es refà de seguida
}
applyHudVisibility();

function renderMinimap(now: number): void {
  if (settings.hideMinimap) {
    return;
  }
  if (now - lastMinimapRender >= MINIMAP_INTERVAL_MS) {
    lastMinimapRender = now;
    const endMapView = beginMapView();
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(minimapTarget);
    // Amb l'esglaó d'ombres lleugeres, el segon render no torna a dibuixar la vegetació.
    const hideVegetation = qualityRung >= 1;
    const vegetationWas = vegetationRoot.visible;
    const cartoonWas = cartoonTrees?.visible;
    if (hideVegetation) {
      vegetationRoot.visible = false;
      if (cartoonTrees) {
        cartoonTrees.visible = false;
      }
    }
    renderer.render(scene, minimapCam);
    if (hideVegetation) {
      vegetationRoot.visible = vegetationWas;
      if (cartoonTrees && cartoonWas !== undefined) {
        cartoonTrees.visible = cartoonWas;
      }
    }
    renderer.setRenderTarget(null);
    renderer.shadowMap.autoUpdate = true;
    endMapView();
    readMinimapCam(minimapShot);
  }
  updateMinimapUv();
  // Rètols, kart i punxa del nord, a cada fotograma: van amb la càmera d'ara, com la textura girada.
  drawMinimapOverlay();
  // El quad del HUD sí que cal cada fotograma: el render principal esborra la pantalla.
  renderer.autoClear = false;
  renderer.render(hudScene, hudCam);
  renderer.autoClear = true;
}

// --- Mapa gran: clic al minimapa (o M) l'obre; clic a prop d'un carrer hi fa respawn ---

type RespawnPick = { x: number; z: number; heading: number; dist: number };

const RESPAWN_MAX_M = 25;
const bigMap = document.getElementById("bigmap");
const bigMapCanvas = document.getElementById("bigmap-canvas") as HTMLCanvasElement | null;
const bigMapCtx = bigMapCanvas?.getContext("2d") ?? null;
const bigMapHint = document.getElementById("bigmap-hint");
const bigMapImage = document.createElement("canvas");
const bigMapCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1000);
const roadHighlightMat = new THREE.MeshBasicMaterial({ color: 0xffc93c });
let bigMapOpen = false;
let bigMapPx = 0;
let hoverPx: [number, number] | null = null;
let hoverPick: RespawnPick | null = null;

/** Punt més proper de l'eix d'un carrer, orientat seguint la via (el sentit més semblant a l'actual). */
function nearestRoadPoint(x: number, z: number): RespawnPick | null {
  let best: RespawnPick | null = null;
  for (const line of roadPolylines) {
    for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1];
      const [bx, bz] = line[i];
      const vx = bx - ax;
      const vz = bz - az;
      const len2 = vx * vx + vz * vz;
      if (len2 < 1e-6) {
        continue;
      }
      const t = THREE.MathUtils.clamp(((x - ax) * vx + (z - az) * vz) / len2, 0, 1);
      const px = ax + vx * t;
      const pz = az + vz * t;
      const dist = Math.hypot(x - px, z - pz);
      if (!best || dist < best.dist) {
        const along = Math.atan2(vx, vz);
        const flip = Math.cos(along - state.heading) < 0;
        best = { x: px, z: pz, heading: flip ? along + Math.PI : along, dist };
      }
    }
  }
  return best;
}

// Finestra visible del mapa gran (món local): centre i mitja amplada. Zoom = menys mitja amplada.
const MAP_MIN_HALF_M = 20;
let mapViewX = 0;
let mapViewZ = 0;
let mapViewHalf = 350;
let mapDrag: { x: number; y: number; viewX: number; viewZ: number; moved: boolean } | null = null;
let suppressMapClick = false;

function clampMapView(): void {
  const maxHalf = terrainSizeM / 2;
  mapViewHalf = THREE.MathUtils.clamp(mapViewHalf, MAP_MIN_HALF_M, maxHalf);
  const limit = maxHalf - mapViewHalf;
  mapViewX = THREE.MathUtils.clamp(mapViewX, -limit, limit);
  mapViewZ = THREE.MathUtils.clamp(mapViewZ, -limit, limit);
}

// Barra de zoom del mapa gran: 0 = tot el terreny, 1 = el zoom més proper. Escala logarítmica,
// perquè cada pas de la barra apropi el mateix factor; el mig és la mitjana geomètrica.
const bigMapZoomSlider = document.getElementById("bigmap-zoom-level") as HTMLInputElement | null;
const ZOOM_SLIDER_STEPS = 1000;

function mapZoomLevel(): number {
  const maxHalf = terrainSizeM / 2;
  return Math.log(maxHalf / mapViewHalf) / Math.log(maxHalf / MAP_MIN_HALF_M);
}

function mapHalfAtLevel(level: number): number {
  const maxHalf = terrainSizeM / 2;
  return maxHalf * Math.pow(MAP_MIN_HALF_M / maxHalf, level);
}

function syncBigMapZoomSlider(): void {
  if (bigMapZoomSlider) {
    bigMapZoomSlider.value = String(Math.round(mapZoomLevel() * ZOOM_SLIDER_STEPS));
  }
}

function mapCssToWorld(px: number, py: number): [number, number] {
  return [
    mapViewX + (px / bigMapPx - 0.5) * 2 * mapViewHalf,
    mapViewZ + (py / bigMapPx - 0.5) * 2 * mapViewHalf,
  ];
}

function worldToMapPx(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  const scale = (bigMapCanvas?.width ?? 1) / (2 * mapViewHalf);
  return out.set((x - mapViewX + mapViewHalf) * scale, (z - mapViewZ + mapViewHalf) * scale, 0);
}

function layoutBigMap(): void {
  bigMapPx = Math.max(240, Math.floor(Math.min(gameWidth(), window.innerHeight - 56) - 48));
  const w = Math.round(bigMapPx * renderer.getPixelRatio());
  bigMapImage.width = w;
  bigMapImage.height = w;
  if (bigMapCanvas) {
    bigMapCanvas.width = w;
    bigMapCanvas.height = w;
    bigMapCanvas.style.width = `${bigMapPx}px`;
    bigMapCanvas.style.height = `${bigMapPx}px`;
  }
}

function captureBigMap(): void {
  // Vista cenital fixa com un mapa oficial: nord (−Z) sempre amunt, est (+X) a la dreta.
  // Es torna a renderitzar a cada zoom perquè es vegi nítid, no com una imatge ampliada.
  clampMapView();
  syncBigMapZoomSlider();
  bigMapCam.left = -mapViewHalf;
  bigMapCam.right = mapViewHalf;
  bigMapCam.top = mapViewHalf;
  bigMapCam.bottom = -mapViewHalf;
  bigMapCam.position.set(mapViewX, 300, mapViewZ);
  // up = −Z → el nord queda al mig de la vora superior (no gira amb el kart).
  bigMapCam.up.set(0, 0, -1);
  bigMapCam.lookAt(mapViewX, 0, mapViewZ);
  bigMapCam.updateProjectionMatrix();
  bigMapCam.updateMatrixWorld();

  const savedRoads = roadMeshes.map((m) => [m, (m as THREE.Mesh).material] as const);
  for (const m of roadMeshes) {
    (m as THREE.Mesh).material = roadHighlightMat;
  }
  const terrainColor = terrainMaterial?.color.getHex();
  terrainMaterial?.color.setScalar(0.42);
  const endMapView = beginMapView();
  renderer.shadowMap.autoUpdate = false;

  renderer.setViewport(0, 0, bigMapPx, bigMapPx);
  renderer.setScissor(0, 0, bigMapPx, bigMapPx);
  renderer.setScissorTest(true);
  renderer.render(scene, bigMapCam);
  // Copiem el framebuffer a la mateixa tasca, abans que el navegador el presenti i el buidi.
  const w = bigMapImage.width;
  bigMapImage
    .getContext("2d")
    ?.drawImage(renderer.domElement, 0, renderer.domElement.height - w, w, w, 0, 0, w, w);

  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, gameWidth(), window.innerHeight);
  renderer.shadowMap.autoUpdate = true;
  endMapView();
  if (terrainColor !== undefined) {
    terrainMaterial?.color.setHex(terrainColor);
  }
  for (const [m, mat] of savedRoads) {
    (m as THREE.Mesh).material = mat;
  }
}

function drawArrow(ctx: CanvasRenderingContext2D, x: number, y: number, heading: number, scale: number, fill: string): void {
  // heading 0 = +Z (sud) = avall al mapa; el fletxa dibuixada apunta amunt (−Y).
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(Math.sin(heading), -Math.cos(heading)));
  ctx.beginPath();
  ctx.moveTo(0, -9 * scale);
  ctx.lineTo(6.5 * scale, 7 * scale);
  ctx.lineTo(0, 3.5 * scale);
  ctx.lineTo(-6.5 * scale, 7 * scale);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.strokeStyle = "rgba(20, 20, 24, 0.9)";
  ctx.lineWidth = 2 * scale;
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

function drawScaleBar(ctx: CanvasRenderingContext2D, size: number, dpr: number): void {
  const pxPerM = size / (2 * mapViewHalf);
  const meters = [5, 10, 20, 50, 100, 200].find((m) => m * pxPerM >= 70 * dpr) ?? 200;
  const len = meters * pxPerM;
  const x = 14 * dpr;
  const y = size - 16 * dpr;
  ctx.save();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 3 * dpr;
  ctx.shadowColor = "rgba(0,0,0,.8)";
  ctx.shadowBlur = 4 * dpr;
  ctx.beginPath();
  ctx.moveTo(x, y - 6 * dpr);
  ctx.lineTo(x, y);
  ctx.lineTo(x + len, y);
  ctx.lineTo(x + len, y - 6 * dpr);
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.font = `600 ${12 * dpr}px system-ui, sans-serif`;
  ctx.textBaseline = "bottom";
  ctx.fillText(`${meters} m`, x + 4 * dpr, y - 6 * dpr);
  ctx.restore();
}

/** Rosa dels vents fixa al mig de dalt: el mapa gran sempre té el nord amunt. */
function drawBigMapNorth(ctx: CanvasRenderingContext2D, size: number, dpr: number): void {
  const cx = size / 2;
  // Deixa marge perquè el distintiu N no es talli amb la vora superior.
  const cy = 40 * dpr;
  const needle = 14 * dpr;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = "rgba(0,0,0,.75)";
  ctx.shadowBlur = 5 * dpr;

  // Agulla: meitat nord vermella, meitat sud blanca.
  ctx.beginPath();
  ctx.moveTo(0, -needle);
  ctx.lineTo(5.5 * dpr, 1 * dpr);
  ctx.lineTo(0, 0);
  ctx.closePath();
  ctx.fillStyle = "#d8322b";
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, -needle);
  ctx.lineTo(-5.5 * dpr, 1 * dpr);
  ctx.lineTo(0, 0);
  ctx.closePath();
  ctx.fillStyle = "#9a1e18";
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, needle * 0.65);
  ctx.lineTo(5.5 * dpr, 1 * dpr);
  ctx.lineTo(-5.5 * dpr, 1 * dpr);
  ctx.closePath();
  ctx.fillStyle = "rgba(255,255,255,.95)";
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, -needle - 11 * dpr, 11 * dpr, 0, Math.PI * 2);
  ctx.fillStyle = "#d8322b";
  ctx.fill();
  ctx.lineWidth = 2 * dpr;
  ctx.strokeStyle = "rgba(255,255,255,.95)";
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#fff";
  ctx.font = `700 ${12 * dpr}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("N", 0, -needle - 11 * dpr + 0.5 * dpr);
  ctx.restore();
}

function drawBigMap(): void {
  if (!bigMapCanvas || !bigMapCtx) {
    return;
  }
  const ctx = bigMapCtx;
  const size = bigMapCanvas.width;
  const dpr = size / bigMapPx;
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(bigMapImage, 0, 0);
  drawWaterways(ctx, (x, z, out) => worldToMapPx(x, z, out), size, mapViewHalf, dpr);
  drawStreetLabels(ctx, worldToMapPx, dpr, (p, w) => p.x > w / 2 && p.x < size - w / 2 && p.y > 8 && p.y < size - 8, 13);

  const k = worldToMapPx(kart.position.x, kart.position.z, projA);
  drawArrow(ctx, k.x, k.y, state.heading, dpr * 1.2, "#f5c518");
  drawScaleBar(ctx, size, dpr);
  drawBigMapNorth(ctx, size, dpr);

  let hint = touch.enabled ? t("map.hintTouch") : t("map.hintDesktop");
  if (hoverPx && hoverPick && !mapDrag?.moved) {
    const [hx, hy] = hoverPx;
    const ok = hoverPick.dist <= RESPAWN_MAX_M;
    const p = worldToMapPx(hoverPick.x, hoverPick.z, projB);
    ctx.save();
    ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.strokeStyle = ok ? "rgba(120, 255, 160, 0.9)" : "rgba(255, 110, 100, 0.9)";
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(hx * dpr, hy * dpr);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    ctx.restore();
    if (ok) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 11 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(120, 255, 160, 0.25)";
      ctx.fill();
      drawArrow(ctx, p.x, p.y, hoverPick.heading, dpr, "#78ffa0");
      hint = t("map.hintHere");
    } else {
      hint = t("map.hintOut");
    }
  }
  if (bigMapHint) {
    bigMapHint.textContent = hint;
  }
}

function refreshBigMap(): void {
  captureBigMap();
  if (hoverPx) {
    hoverPick = nearestRoadPoint(...mapCssToWorld(...hoverPx));
  }
  drawBigMap();
}

/** Zoom mantenint fix el punt del món que hi ha sota (px, py) en px CSS del canvas. */
function zoomBigMap(factor: number, px = bigMapPx / 2, py = bigMapPx / 2): void {
  const [wx, wz] = mapCssToWorld(px, py);
  mapViewHalf = THREE.MathUtils.clamp(mapViewHalf * factor, MAP_MIN_HALF_M, terrainSizeM / 2);
  mapViewX = wx - (px / bigMapPx - 0.5) * 2 * mapViewHalf;
  mapViewZ = wz - (py / bigMapPx - 0.5) * 2 * mapViewHalf;
  refreshBigMap();
}

function resetBigMapView(): void {
  mapViewX = 0;
  mapViewZ = 0;
  mapViewHalf = terrainSizeM / 2;
}

/** En obrir el mapa: zoom mig (el centre de la barra), centrat on és el cotxe. */
function openBigMapView(): void {
  mapViewX = kart.position.x;
  mapViewZ = kart.position.z;
  mapViewHalf = mapHalfAtLevel(0.5);
}

function toggleBigMap(open: boolean): void {
  if (!bigMap || !bigMapCanvas || open === bigMapOpen) {
    return;
  }
  bigMapOpen = open;
  keys.clear();
  touch.reset();
  hoverPx = null;
  hoverPick = null;
  mapDrag = null;
  if (open) {
    openBigMapView();
    layoutBigMap();
    refreshBigMap();
  }
  bigMap.hidden = !open;
  if (!open) {
    renderer.domElement.focus();
  }
}

function respawnAt(pick: RespawnPick): void {
  state.speed = 0;
  resetGearbox(gearbox);
  state.steer = 0;
  state.verticalVelocity = 0;
  state.accelPitch = 0;
  state.driftAngle = 0;
  clearImpact();
  state.heading = pick.heading;
  kart.rotation.y = pick.heading;
  const y = sampleRoadY(pick.x, pick.z) ?? kart.position.y - state.wheelOffset;
  kart.position.set(pick.x, y + state.wheelOffset, pick.z);
  autopilot?.reset();
  // Càmera directament darrere el cotxe, sense travessar el poble lliscant.
  placeCameraBehindKart();
}

/** R: torna al punt conduïble més proper d'on és el cotxe (eix del carrer més proper, en el
 *  sentit de la marxa). Sense carrers carregats, el punt conduïble més proper al voltant. */
function respawnNearby(): void {
  const pick = nearestRoadPoint(kart.position.x, kart.position.z);
  const heading = pick?.heading ?? state.heading;
  const [x, z] = snapToDrivableRoad(pick?.x ?? kart.position.x, pick?.z ?? kart.position.z, heading);
  respawnAt({ x, z, heading, dist: 0 });
}

function pointerOnBigMap(e: MouseEvent): [number, number] | null {
  if (!bigMapCanvas) {
    return null;
  }
  const rect = bigMapCanvas.getBoundingClientRect();
  return [e.clientX - rect.left, e.clientY - rect.top];
}

bigMapCanvas?.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const at = pointerOnBigMap(e);
    // El pessic del trackpad arriba com a wheel amb ctrlKey i deltas petits.
    const factor = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    if (at) {
      zoomBigMap(factor, at[0], at[1]);
    }
  },
  { passive: false },
);
bigMapCanvas?.addEventListener("mousedown", (e) => {
  if (e.button !== 0) {
    return;
  }
  const at = pointerOnBigMap(e);
  if (at) {
    mapDrag = { x: at[0], y: at[1], viewX: mapViewX, viewZ: mapViewZ, moved: false };
  }
});
window.addEventListener("mouseup", () => {
  suppressMapClick = !!mapDrag?.moved;
  mapDrag = null;
});
bigMapCanvas?.addEventListener("mousemove", (e) => {
  hoverPx = pointerOnBigMap(e);
  if (mapDrag && hoverPx && (e.buttons & 1) === 1) {
    const dx = hoverPx[0] - mapDrag.x;
    const dy = hoverPx[1] - mapDrag.y;
    if (mapDrag.moved || Math.hypot(dx, dy) > 4) {
      mapDrag.moved = true;
      const mPerPx = (2 * mapViewHalf) / bigMapPx;
      mapViewX = mapDrag.viewX - dx * mPerPx;
      mapViewZ = mapDrag.viewZ - dy * mPerPx;
      captureBigMap();
    }
  }
  hoverPick = hoverPx ? nearestRoadPoint(...mapCssToWorld(...hoverPx)) : null;
  drawBigMap();
});
bigMapCanvas?.addEventListener("mouseleave", () => {
  hoverPx = null;
  hoverPick = null;
  drawBigMap();
});
bigMapCanvas?.addEventListener("click", (e) => {
  if (suppressMapClick) {
    suppressMapClick = false;
    return;
  }
  const at = pointerOnBigMap(e);
  const pick = at ? nearestRoadPoint(...mapCssToWorld(...at)) : null;
  if (pick && pick.dist <= RESPAWN_MAX_M) {
    respawnAt(pick);
    toggleBigMap(false);
  }
});
bigMap?.addEventListener("click", (e) => {
  if (e.target === bigMap) {
    toggleBigMap(false);
  }
});
document.getElementById("bigmap-close")?.addEventListener("click", () => toggleBigMap(false));
document.getElementById("bigmap-zoom-in")?.addEventListener("click", () => zoomBigMap(1 / 1.6));
document.getElementById("bigmap-zoom-out")?.addEventListener("click", () => zoomBigMap(1.6));
document.getElementById("bigmap-zoom-reset")?.addEventListener("click", () => {
  resetBigMapView();
  refreshBigMap();
});
// La barra fa zoom sobre el centre de la vista, com els botons + i −.
bigMapZoomSlider?.addEventListener("input", () => {
  const level = Number(bigMapZoomSlider.value) / ZOOM_SLIDER_STEPS;
  zoomBigMap(mapHalfAtLevel(level) / mapViewHalf);
});minimapCanvas?.addEventListener("click", () => toggleBigMap(true));

// --- Moviment: lliure pel terreny; només xoca amb models 3D (cases, tàpies, arbres) ---

// Desviacions (radians) provades quan el moviment recte xoca amb una paret o un tronc.
const SLIDE_OFFSETS = [0, 0.2, -0.2, 0.45, -0.45, 0.8, -0.8, 1.2, -1.2];
const STUCK_SECONDS = 1.0;
let stuckTime = 0;

/**
 * Cop contra una paret o un tronc. La carrosseria és una molla: el para-xocs clava,
 * el cul s'aixeca i trontolla, i un xoc de biaix fa sortir la cua.
 * Rotació X positiva abaixa el morro (el cul puja). `side` > 0 tomba cap a la dreta del cotxe.
 */
const impactBody = {
  pitch: 0,
  pitchVel: 0,
  roll: 0,
  rollVel: 0,
  /** Gir residual (rad/s) que continua desviant el morro després del cop. */
  yawRate: 0,
};
const IMPACT_PITCH_K = 68;
const IMPACT_PITCH_C = 3.6;
const IMPACT_ROLL_K = 110;
const IMPACT_ROLL_C = 4.4;
const IMPACT_MIN_SPEED = 2.4;
/** Segons amb el volant esponjós i el derrapatge que no s'agafa. */
let impactLoose = 0;
let impactCooldown = 0;
/** Ja estem en contacte: el següent fotograma frega, no és un cop nou. */
let impactContact = false;
/** Metres que el cotxe s'ha aixecat pel cop; no compten com a salt. */
let appliedBodyLift = 0;

function clearImpact(): void {
  impactBody.pitch = 0;
  impactBody.pitchVel = 0;
  impactBody.roll = 0;
  impactBody.rollVel = 0;
  impactBody.yawRate = 0;
  impactLoose = 0;
  impactCooldown = 0;
  impactContact = false;
  appliedBodyLift = 0;
}

/** +1 si el cop ha d'enviar la cua cap a la dreta (volant a la dreta, o ja derrapant). */
function impactSide(): number {
  if (Math.abs(state.steer) > 0.2) {
    return Math.sign(state.steer);
  }
  if (Math.abs(state.driftAngle) > 0.12) {
    return Math.sign(state.driftAngle);
  }
  return Math.random() < 0.5 ? -1 : 1;
}

/** Gira el morro sense ficar-lo dins la paret. El derrapatge es queda: el cotxe queda creuat. */
function applyImpactYaw(yaw: number): void {
  if (Math.abs(yaw) < 1e-5) {
    return;
  }
  const next = state.heading + yaw;
  const pos = kart.position;
  const embedded = bodyHitsWall(pos.x, pos.y, pos.z, state.heading);
  if (!embedded && bodyHitsWall(pos.x, pos.y, pos.z, next)) {
    return;
  }
  state.heading = next;
  state.driftAngle = THREE.MathUtils.clamp(state.driftAngle - yaw * 0.82, -1.2, 1.2);
}

/**
 * `headOn` 1 = de cara, ~0 = frec. `kind` "scrape" només fa trontollar, sense rebot ni gir.
 * Retorna si el cop ha agafat (prou velocitat i fora de la pausa entre cops).
 */
function kickImpact(speed: number, headOn: number, side: number, kind: "hit" | "scrape"): boolean {
  const v = Math.abs(speed);
  if (v < IMPACT_MIN_SPEED || impactCooldown > 0) {
    return false;
  }
  const strength = THREE.MathUtils.clamp((v - IMPACT_MIN_SPEED) / 12, 0, 1);
  const forward = Math.sign(speed) || 1;
  const shove = kind === "hit" ? 1 : 0.35;
  // De cara, el davant clava i el cul puja; marxa enrere, al revés.
  impactBody.pitchVel += forward * (0.8 + 2.6 * headOn) * strength * shove;
  impactBody.rollVel += side * (1.2 + 2.0 * headOn) * strength * shove;
  impactBody.rollVel += (Math.random() - 0.5) * strength * 1.5 * shove;
  impactBody.pitchVel += (Math.random() - 0.5) * strength * 0.7 * shove;

  if (kind === "hit" && headOn > 0.34) {
    const yawKick = side * strength * (headOn - 0.2) * 0.9;
    impactBody.yawRate += yawKick * 2.6;
    applyImpactYaw(yawKick * 0.25);
    impactLoose = Math.max(impactLoose, 0.25 + 0.7 * strength * headOn);
  }

  if (kind === "hit" && headOn >= 0.72) {
    // Rebot: se separa de la paret en lloc de quedar-hi enganxat.
    state.speed = -forward * Math.min(6.5, v * (0.14 + 0.26 * strength));
  } else if (kind === "hit" && headOn > 0.45) {
    state.speed *= 1 - 0.4 * strength * headOn;
  }

  impactCooldown = kind === "hit" ? 0.22 + 0.2 * headOn : 0.14;
  return true;
}

function springImpact(
  pos: "pitch" | "roll",
  vel: "pitchVel" | "rollVel",
  k: number,
  c: number,
  limit: number,
  dt: number,
): void {
  impactBody[vel] += (-k * impactBody[pos] - c * impactBody[vel]) * dt;
  impactBody[pos] += impactBody[vel] * dt;
  if (impactBody[pos] > limit) {
    impactBody[pos] = limit;
    impactBody[vel] = Math.min(0, impactBody[vel]);
  } else if (impactBody[pos] < -limit) {
    impactBody[pos] = -limit;
    impactBody[vel] = Math.max(0, impactBody[vel]);
  }
}

/** Metres que cal pujar el centre perquè el cap que baixa continuï tocant a terra. */
function impactBodyLift(): number {
  return (
    Math.sin(Math.abs(impactBody.pitch)) * (R12.lengthM * 0.5) +
    Math.sin(Math.abs(impactBody.roll)) * (R12.widthM * 0.5)
  );
}

function updateImpact(dt: number): void {
  impactCooldown = Math.max(0, impactCooldown - dt);
  impactLoose = Math.max(0, impactLoose - dt);
  springImpact("pitch", "pitchVel", IMPACT_PITCH_K, IMPACT_PITCH_C, 0.36, dt);
  springImpact("roll", "rollVel", IMPACT_ROLL_K, IMPACT_ROLL_C, 0.42, dt);
  if (Math.abs(impactBody.yawRate) < 1e-3) {
    impactBody.yawRate = 0;
    return;
  }
  applyImpactYaw(impactBody.yawRate * dt);
  impactBody.yawRate *= Math.exp(-2.2 * dt);
}

function moveCar(move: number, dt: number): number {
  if (Math.abs(move) < 1e-5) {
    impactContact = false;
    return 0;
  }
  const travelSign = Math.sign(move);
  const pos = kart.position;
  // Si la carrosseria ja és encastada (aparició, aterratge), només es vigila el centre perquè en pugui sortir.
  const embedded = bodyHitsWall(pos.x, pos.y, pos.z, state.heading);
  const dir = new THREE.Vector3();
  for (const off of SLIDE_OFFSETS) {
    // Derrapant, el cotxe avança cap on va la marxa però ocupa l'espai segons on mira el morro.
    const h = state.heading + off;
    const travel = h + state.driftAngle;
    dir.set(Math.sin(travel) * travelSign, 0, Math.cos(travel) * travelSign);
    const dist = Math.abs(move) * Math.cos(off);
    const nx = pos.x + dir.x * dist;
    const nz = pos.z + dir.z * dist;
    // Fregant, el morro només gira una part de la desviació en aquest fotograma.
    const nextHeading = state.heading + off * Math.min(1, 6 * dt);
    if (
      embedded
        ? blockedByWall(pos, dir, WALL_CHECK_M + dist * 1.2)
        : bodyHitsWall(nx, pos.y, nz, nextHeading)
    ) {
      continue;
    }
    if (!canOccupy(nx, nz, h)) {
      continue;
    }
    pos.x = nx;
    pos.z = nz;
    if (off === 0) {
      impactContact = false;
      return dist;
    }
    // Alinea el cotxe amb l'obstacle i frega una mica, en lloc d'aturar-lo en sec.
    state.heading = nextHeading;
    kart.rotation.y = state.heading;
    const scrape = Math.abs(Math.sin(off));
    state.speed *= Math.exp(-5 * scrape * dt);
    const deflect = Math.min(1, Math.abs(off) / 1.2);
    const side = Math.sign(off) || impactSide();
    if (!impactContact) {
      kickImpact(state.speed, 0.22 + 0.55 * deflect, side, "hit");
      impactContact = true;
    } else if (scrape > 0.15) {
      kickImpact(state.speed, 0.15, side, "scrape");
    }
    // Un frec lleuger assenta el derrapatge; un cop de biaix el deixa creuat.
    if (Math.abs(off) < 0.4) {
      state.driftAngle *= Math.exp(-4 * dt);
    }
    return dist;
  }
  const side = impactSide();
  const kicked = kickImpact(state.speed, impactContact ? 0.45 : 1, side, impactContact ? "scrape" : "hit");
  impactContact = true;
  if (!kicked) {
    state.speed *= 0.35;
    state.driftAngle *= 0.6;
  }
  return 0;
}

function unstick(direction: number): void {
  const pos = kart.position;
  if (!canOccupy(pos.x, pos.z, state.heading)) {
    const [sx, sz] = snapToDrivableRoad(pos.x, pos.z, state.heading);
    pos.x = sx;
    pos.z = sz;
  }
  // L'orientació lliure més propera a l'actual, en el sentit en què s'accelera.
  // Primer, una orientació on hi càpiga la carrosseria sencera; si no n'hi ha, n'hi ha prou amb el centre.
  const dir = new THREE.Vector3();
  for (const wholeBody of [true, false]) {
    for (let step = 1; step <= 12; step++) {
      for (const sign of [1, -1]) {
        const h = state.heading + sign * step * (Math.PI / 12);
        dir.set(Math.sin(h) * direction, 0, Math.cos(h) * direction);
        const nx = pos.x + dir.x * 1.5;
        const nz = pos.z + dir.z * 1.5;
        if (
          canOccupy(nx, nz, h) &&
          !blockedByWall(pos, dir, 2) &&
          !(wholeBody && bodyHitsWall(nx, pos.y, nz, h))
        ) {
          state.heading = h;
          state.driftAngle = 0;
          kart.rotation.y = h;
          return;
        }
      }
    }
  }
}

function updateStuckWatchdog(throttle: number, moved: number, dt: number): void {
  if (throttle === 0 || moved > 0.002 || state.verticalVelocity !== 0) {
    stuckTime = 0;
    return;
  }
  stuckTime += dt;
  if (stuckTime >= STUCK_SECONDS) {
    stuckTime = 0;
    unstick(Math.sign(throttle));
  }
}

// --- Autopilot: P l'activa; qualsevol tecla de conducció hi torna el control manual ---

let autopilot: Autopilot | null = null;
let autopilotOn = false;
const DRIVE_KEYS = ["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"];

function setAutopilot(on: boolean): void {
  autopilotOn = on && !!autopilot?.ready;
  autopilot?.reset();
  document.getElementById("autopilot-badge")?.toggleAttribute("hidden", !autopilotOn);
  touch.setAutopilot(autopilotOn);
}

function readInput(dt: number): { throttle: number; steer: number; brake: boolean } {
  if (autopilotOn && autopilot) {
    return autopilot.update(kart.position.x, kart.position.z, state.heading, state.speed, dt);
  }
  const throttle =
    (keys.has("w") || keys.has("arrowup") ? 1 : 0) - (keys.has("s") || keys.has("arrowdown") ? 1 : 0);
  const steer = (keys.has("d") || keys.has("arrowright") ? 1 : 0) - (keys.has("a") || keys.has("arrowleft") ? 1 : 0);
  return {
    throttle: THREE.MathUtils.clamp(throttle + touch.throttle, -1, 1),
    steer: THREE.MathUtils.clamp(steer + touch.steer, -1, 1),
    brake: false,
  };
}

const speedometer = new Speedometer(document.getElementById("speedometer") as HTMLCanvasElement | null);
const engineAudio = new EngineAudio();
engineAudio.setEnabled(settings.engineSound);

function updateSpeedometer(): void {
  if (settings.hideSpeedometer) {
    return;
  }
  speedometer.update({
    speed: state.speed,
    rpm: gearbox.rpm,
    gear: gearbox.gear,
    manual: gearbox.manual,
    shifting: gearbox.shift > 0,
  });
}

/** Tecles E i Q i botons tàctils. Amb el canvi automàtic o l'autopilot no fan res. */
function shiftManual(delta: number): void {
  if (settings.manualGears && !autopilotOn) {
    shiftGear(gearbox, delta, state.speed);
  }
}

const hudEl = document.getElementById("hud");
const hudCoordsEl = document.getElementById("hud-coords");
let hudCoordsText = "";
let hudCoordsClipboard = "";
let hudCoordsCopiedUntil = 0;

/** Rumb geogràfic 0–360° (0 = nord UTM/−Z, 90 = est/+X). El heading del joc 0 apunta al sud (+Z). */
function geographicHeadingDeg(): number {
  const deg = THREE.MathUtils.radToDeg(Math.atan2(Math.sin(state.heading), -Math.cos(state.heading)));
  return ((deg % 360) + 360) % 360;
}

function formatHudCoords(): { display: string; clipboard: string } {
  const heading = geographicHeadingDeg();
  const headingLabel = `${heading.toFixed(0)}°`;
  if (worldOriginUtm) {
    const e = worldOriginUtm.x + kart.position.x;
    const n = worldOriginUtm.y - kart.position.z;
    const alt = kart.position.y;
    const display = `E ${e.toFixed(1)} · N ${n.toFixed(1)} · ${alt.toFixed(1)} m · ${headingLabel}`;
    const clipboard = `${e.toFixed(1)}, ${n.toFixed(1)}, ${alt.toFixed(1)}, ${heading.toFixed(0)}`;
    return { display, clipboard };
  }
  const { x, y, z } = kart.position;
  const display = `X ${x.toFixed(1)} · Z ${z.toFixed(1)} · Y ${y.toFixed(1)} m · ${headingLabel}`;
  const clipboard = `${x.toFixed(1)}, ${z.toFixed(1)}, ${y.toFixed(1)}, ${heading.toFixed(0)}`;
  return { display, clipboard };
}

function updateHudCoords(): void {
  if (!hudCoordsEl) {
    return;
  }
  const { display, clipboard } = formatHudCoords();
  hudCoordsClipboard = clipboard;
  if (performance.now() < hudCoordsCopiedUntil) {
    return;
  }
  if (display !== hudCoordsText) {
    hudCoordsText = display;
    hudCoordsEl.textContent = display;
  }
}

async function copyHudCoords(): Promise<void> {
  if (!hudCoordsClipboard || !hudCoordsEl) {
    return;
  }
  try {
    await navigator.clipboard.writeText(hudCoordsClipboard);
  } catch {
    return;
  }
  hudCoordsCopiedUntil = performance.now() + 1200;
  hudCoordsEl.textContent = t("hud.copied");
  hudEl?.classList.add("copied");
  window.setTimeout(() => {
    hudEl?.classList.remove("copied");
    hudCoordsCopiedUntil = 0;
    hudCoordsText = "";
    updateHudCoords();
  }, 1200);
}

hudEl?.addEventListener("click", () => {
  void copyHudCoords();
});

// --- Càmera orbital: O/L amunt/avall, K/Ñ esquerra/dreta; en accelerar torna darrere el cotxe ---
// Z alterna la perspectiva (distància, inclinació i camp). L'òrbita és dins de la perspectiva activa.

const CAM_MIN_PITCH = 0.05; // gairebé arran de terra
const CAM_MAX_PITCH = 1.35; // gairebé zenital
// A marxa ràpida la càmera s'allunya, s'inclina (mira més avall) i eixampla una mica
// el camp. El centre es queda llegible; el desenfoc de la marxa va als marges.
// A ple efecte, cap a ~115 km/h.
const CAM_SPEED_MIN = 4;
const CAM_SPEED_FULL = 32;
/** Metres extres de distància a ple efecte. */
const CAM_SPEED_EXTRA_DIST = 4.2;
/** Inclinació extra (rad) a ple efecte, per damunt de la perspectiva. */
const CAM_SPEED_PITCH = 0.22;
/** Graus extra de camp vertical a ple efecte. */
const CAM_SPEED_FOV = 7;
const CAM_KEY_YAW_RATE = 1.8; // rad/s
const CAM_KEY_PITCH_RATE = 0.9;
// "Velocitat mitja" de retorn: ~80°/s de gir i ~35°/s d'inclinació.
const CAM_RECENTER_YAW_RATE = 1.4;
const CAM_RECENTER_PITCH_RATE = 0.6;
/** `yaw`: gir respecte de darrere el cotxe (negatiu = cap a l'esquerra del cotxe). */
const cameraOrbit = { yaw: 0, pitch: camPresetPitch() };
/** Mirada i camp que s'acosten a la perspectiva triada; la posició ja es interpola a part. */
const camBlend = {
  lookUp: camPreset().lookUp,
  lookAhead: camPreset().lookAhead,
  fov: camPreset().fov,
};

function approach(value: number, target: number, maxStep: number): number {
  return value + THREE.MathUtils.clamp(target - value, -maxStep, maxStep);
}

function updateCameraOrbit(dt: number, throttle: number): void {
  const left = keys.has("k");
  const right = keys.has("ñ") || keys.has("semicolon");
  const up = keys.has("l");
  const lower = keys.has("o");
  // K porta la càmera cap a la dreta del cotxe (yaw positiu) i Ñ cap a l'esquerra.
  if (left) cameraOrbit.yaw += CAM_KEY_YAW_RATE * dt;
  if (right) cameraOrbit.yaw -= CAM_KEY_YAW_RATE * dt;
  // L baixa la càmera cap a arran de terra (la vista "puja" cap a l'horitzó); O la puja cap a zenital.
  if (up) cameraOrbit.pitch -= CAM_KEY_PITCH_RATE * dt;
  if (lower) cameraOrbit.pitch += CAM_KEY_PITCH_RATE * dt;
  cameraOrbit.pitch = THREE.MathUtils.clamp(cameraOrbit.pitch, CAM_MIN_PITCH, CAM_MAX_PITCH);
  cameraOrbit.yaw = Math.atan2(Math.sin(cameraOrbit.yaw), Math.cos(cameraOrbit.yaw)); // dins (−π, π]
  if (throttle > 0 && !left && !right && !up && !lower) {
    cameraOrbit.yaw = approach(cameraOrbit.yaw, 0, CAM_RECENTER_YAW_RATE * dt);
    cameraOrbit.pitch = approach(cameraOrbit.pitch, camPresetPitch(), CAM_RECENTER_PITCH_RATE * dt);
  }
}

/** 0 aturat, 1 a partir de `CAM_SPEED_FULL`: distància, inclinació i camp de la persecució. */
function camSpeedT(): number {
  return THREE.MathUtils.smoothstep(Math.abs(state.speed), CAM_SPEED_MIN, CAM_SPEED_FULL);
}

/** Posició de la càmera respecte del cotxe segons l'òrbita, la perspectiva i la velocitat. */
function cameraOffset(heading: number, out: THREE.Vector3): THREE.Vector3 {
  const t = camSpeedT();
  const dist = camPresetDist() + CAM_SPEED_EXTRA_DIST * t;
  const pitch = THREE.MathUtils.clamp(cameraOrbit.pitch + CAM_SPEED_PITCH * t, CAM_MIN_PITCH, CAM_MAX_PITCH);
  const a = heading + cameraOrbit.yaw;
  const flat = Math.cos(pitch) * dist;
  return out.set(-Math.sin(a) * flat, Math.sin(pitch) * dist, -Math.cos(a) * flat);
}

const camOffset = new THREE.Vector3();
const camLook = new THREE.Vector3();
/** Material només per al raig: les parets es dibuixen per fora, però des de dins cal veure-hi la cara. */
const insideRayMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
const insideHitNormal = new THREE.Vector3();
const INSIDE_RAYS: THREE.Vector3[] = [];
for (let i = 0; i < 8; i++) {
  const a = (i % 4) * (Math.PI / 2) + (i < 4 ? 0 : Math.PI / 4);
  INSIDE_RAYS.push(new THREE.Vector3(Math.cos(a), i < 4 ? 0 : -0.45, Math.sin(a)).normalize());
}
/** Casa dins la qual és la càmera; 0 si és al carrer. */
let insideHouseId = 0;

/**
 * Si la càmera és dins d'una casa, en torna l'identificador. Un raig que surt de dins
 * toca primer la cara interior (la normal mira cap on va el raig). Cal que diversos
 * raigs hi coincideixin: un de sol pot travessar una lògia i encertar la paret del fons.
 */
/** True si el centre de la càmera cau dins l'esfera de la malla (més grossa que la casa).
 *  L'esfera es calcula un sol cop: les cases no es mouen. */
function shellMayContainCamera(mesh: THREE.Mesh): boolean {
  let sphere = mesh.userData.shellSphere as THREE.Sphere | undefined;
  if (!sphere) {
    const geo = mesh.geometry;
    if (!geo.boundingSphere) {
      geo.computeBoundingSphere();
    }
    if (!geo.boundingSphere) {
      return false;
    }
    sphere = geo.boundingSphere.clone().applyMatrix4(mesh.matrixWorld);
    mesh.userData.shellSphere = sphere;
  }
  return sphere.containsPoint(camera.position);
}

function houseAroundCamera(): number {
  if (houseShellMeshes.length === 0) {
    return 0;
  }
  // Al carrer, cap esfera no conté la càmera: no es llença cap raig ni es toca cap material.
  const near: THREE.Mesh[] = [];
  for (const mesh of houseShellMeshes) {
    if (shellMayContainCamera(mesh)) {
      near.push(mesh);
    }
  }
  if (near.length === 0) {
    return 0;
  }
  const saved = near.map((mesh) => mesh.material);
  for (const mesh of near) {
    mesh.material = insideRayMat;
  }
  const votes = new Map<number, number>();
  try {
    for (const dir of INSIDE_RAYS) {
      raycaster.set(camera.position, dir);
      raycaster.far = 40;
      const hits = raycaster.intersectObjects(near, false);
      for (const hit of hits) {
        if (!hit.face) {
          break;
        }
        insideHitNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
        if (insideHitNormal.dot(dir) <= 0.25) {
          break;
        }
        const id = houseIdFromHit(hit);
        if (id >= 1) {
          votes.set(id, (votes.get(id) ?? 0) + 1);
          break;
        }
      }
    }
  } finally {
    near.forEach((mesh, i) => {
      mesh.material = saved[i];
    });
  }
  let bestId = 0;
  let bestVotes = 0;
  for (const [id, count] of votes) {
    if (count > bestVotes) {
      bestId = id;
      bestVotes = count;
    }
  }
  return bestVotes >= 3 ? bestId : 0;
}

function applyCamBlend(dt: number, snap = false): void {
  const preset = camPreset();
  if (snap) {
    camBlend.lookUp = preset.lookUp;
    camBlend.lookAhead = preset.lookAhead;
    camBlend.fov = preset.fov;
  } else {
    const k = 1 - Math.exp(-4 * dt);
    camBlend.lookUp += (preset.lookUp - camBlend.lookUp) * k;
    camBlend.lookAhead += (preset.lookAhead - camBlend.lookAhead) * k;
    camBlend.fov += (preset.fov - camBlend.fov) * k;
    if (Math.abs(preset.lookUp - camBlend.lookUp) < 0.01) {
      camBlend.lookUp = preset.lookUp;
    }
    if (Math.abs(preset.lookAhead - camBlend.lookAhead) < 0.02) {
      camBlend.lookAhead = preset.lookAhead;
    }
    if (Math.abs(preset.fov - camBlend.fov) < 0.05) {
      camBlend.fov = preset.fov;
    }
  }
  const fov = camBlend.fov + CAM_SPEED_FOV * camSpeedT();
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}

function aimCamera(heading: number): void {
  camLook.set(
    kart.position.x + Math.sin(heading) * camBlend.lookAhead,
    kart.position.y + camBlend.lookUp,
    kart.position.z + Math.cos(heading) * camBlend.lookAhead,
  );
  camera.lookAt(camLook);
}

/** Z: normal → oberta → curses. Torna a quedar darrere el cotxe, amb la inclinació d'aquella vista. */
function cycleCameraPreset(): void {
  camPresetIndex = (camPresetIndex + 1) % CAM_PRESETS.length;
  cameraOrbit.yaw = 0;
  cameraOrbit.pitch = camPresetPitch();
  motionBlur.reset();
}

function placeCameraBehindKart(): void {
  cameraOrbit.yaw = 0;
  cameraOrbit.pitch = camPresetPitch();
  applyCamBlend(0, true);
  camera.position.copy(kart.position).add(cameraOffset(state.heading, camOffset));
  aimCamera(state.heading);
  motionBlur.reset();
}

// Fora de l'asfalt el cotxe roda pitjor i no hi pot anar gaire de pressa: al camp de terra una
// mica, i fora de camí (herba, rostolls, terra llaurada) bastant més.
const SURFACE_DRAG: Record<Surface, { drag: number; maxSpeed: number }> = {
  paved: { drag: 0, maxSpeed: Infinity },
  dirt: { drag: 0.5, maxSpeed: 25 }, // ~90 km/h
  offroad: { drag: 1.2, maxSpeed: 20 }, // ~70 km/h
};
const GRAVITY_ACCEL = 9.81;
/** rad per (m/s²): negatiu = morro amunt en accelerar. */
const ACCEL_PITCH_GAIN = 0.009;
const MAX_ACCEL_PITCH = 0.065;
/** Capcineig (rad per m/s d'impacte) quan el cotxe toca terra i rebota. */
const LANDING_PITCH_GAIN = 0.006;
const LANDING_PITCH_MAX = 0.06;
/** Frec dels pneumàtics de costat (1/s per sin de l'angle de derrapatge). */
const DRIFT_SCRUB = 1.2;
let lastSlope = 0;

/**
 * Frenar fort amb el volant girat i prou velocitat fa perdre les rodes del darrere: el morro
 * gira més que la marxa. En deixar-ho, les rodes tornen a agafar i la marxa s'alinea amb el morro.
 * Retorna si ara mateix està derrapant.
 */
function updateDrift(throttle: number, brake: boolean, dt: number): boolean {
  const v = state.speed;
  const braking = brake || (throttle < 0 && v > 0.1);
  const drifting =
    !autopilotOn &&
    state.verticalVelocity === 0 &&
    braking &&
    v > R12.driftMinSpeed &&
    Math.abs(state.steer) > 0.3;
  if (drifting) {
    // Com més ràpid, més es descontrola la cua, però les rodes la van tornant a agafar.
    const slip = THREE.MathUtils.clamp((v - R12.driftMinSpeed) / 6, 0.4, 1);
    const extra = R12.driftYawRate * state.steer * slip * dt;
    const held = state.driftAngle * Math.exp(-R12.driftGrip * dt);
    const next = THREE.MathUtils.clamp(held + extra, -R12.maxDriftAngle, R12.maxDriftAngle);
    // El morro gira; la marxa es manté on anava.
    state.heading -= next - state.driftAngle;
    state.driftAngle = next;
  } else {
    // Després d'un cop el cotxe triga a tornar a agafar.
    const recovery = R12.driftRecovery * (impactLoose > 0 ? 0.28 : 1);
    state.driftAngle *= Math.exp(-recovery * dt);
    if (Math.abs(state.driftAngle) < 1e-3) {
      state.driftAngle = 0;
    }
  }
  if (state.driftAngle !== 0) {
    state.speed *= Math.exp(-DRIFT_SCRUB * Math.abs(Math.sin(state.driftAngle)) * dt);
  }
  return drifting;
}

/** S (o el fre) amb el cotxe encara avançant, o accelerar endavant mentre va enrere. */
function updateBrakeLights(throttle: number, brake: boolean, speed: number): void {
  const on = brake || (throttle < -0.05 && speed > 0.2) || (throttle > 0.05 && speed < -0.2);
  if (!taillightMat || on === brakeLightsOn) {
    return;
  }
  brakeLightsOn = on;
  taillightMat.emissiveIntensity = on ? TAIL_BRAKE : TAIL_IDLE;
}

function applyTerrainForces(dt: number, brake: boolean): void {
  const v = state.speed;
  // Amb el fre premut i gairebé aturat, el cotxe aguanta a la costa.
  if (brake && Math.abs(v) < 0.5) {
    state.speed = 0;
    return;
  }
  if (Math.abs(v) < 0.05 && Math.abs(lastSlope) < 0.05) {
    return;
  }
  // La gravitat al llarg del pendent: frena en pujada i empeny en baixada.
  let a = -GRAVITY_ACCEL * Math.sin(lastSlope);
  const surface = SURFACE_DRAG[surfaceAt(kart.position.x, kart.position.z)];
  a -= Math.sign(v) * surface.drag;
  if (Math.abs(v) > surface.maxSpeed) {
    a -= Math.sign(v) * 3;
  }
  const next = v + a * dt;
  // La fricció no pot invertir la marxa; la gravitat sí (cotxe aturat en una costa).
  state.speed = Math.sign(next) !== Math.sign(v) && Math.abs(lastSlope) < 0.08 ? 0 : next;
  state.speed = THREE.MathUtils.clamp(state.speed, -R12.maxReverse * 2, R12.maxSpeed);
}

function update(dt: number): void {
  const { throttle, steer, brake } = readInput(dt);
  const speedBefore = state.speed;
  updateBrakeLights(throttle, brake, speedBefore);

  // Física d'un R12 a escala real (vegeu vehicle.ts). Aturat no gira: cal maniobrar.
  const headingBefore = state.heading;
  const drifting = updateDrift(throttle, brake, dt);
  const speedSliding = state.speed;
  gearbox.manual = settings.manualGears && !autopilotOn;
  stepGearbox(gearbox, state.speed, throttle, dt);
  engineAudio.update(gearbox.rpm, engineLoad(state.speed, throttle, brake, gearbox));
  state.speed = stepSpeed(state.speed, throttle, brake, dt, gearbox);
  if (drifting) {
    state.speed = speedSliding + (state.speed - speedSliding) * R12.driftBrakeFactor;
  }
  state.steer = stepSteer(state.steer, steer, state.speed, dt);
  // Amb el cop acabat de rebre el volant mana menys: el cotxe se'n va de cul.
  const steerGrip = impactLoose > 0 ? 0.42 : 1;
  state.heading -= yawRate(state.speed, state.steer) * dt * steerGrip;
  // Girar arran d'una paret no pot ficar el morro ni la cua dins la casa.
  const p = kart.position;
  if (
    state.heading !== headingBefore &&
    bodyHitsWall(p.x, p.y, p.z, state.heading) &&
    !bodyHitsWall(p.x, p.y, p.z, headingBefore)
  ) {
    state.heading = headingBefore;
  }
  applyTerrainForces(dt, brake);
  const longAccel = (state.speed - speedBefore) / Math.max(dt, 1e-4);
  const targetAccelPitch = THREE.MathUtils.clamp(
    -longAccel * ACCEL_PITCH_GAIN,
    -MAX_ACCEL_PITCH,
    MAX_ACCEL_PITCH,
  );
  updateSpeedometer();

  const moved = moveCar(state.speed * dt, dt);
  updateImpact(dt);
  updateStuckWatchdog(throttle, moved, dt);
  animateWheels(Math.sign(state.speed) * moved);
  const forward = new THREE.Vector3(Math.sin(state.heading), 0, Math.cos(state.heading));

  const pose = sampleGroundPose(kart.position.x, kart.position.z, state.heading);
  const floorY = pose ? pose.y + state.wheelOffset : null;
  // `appliedBodyLift` és el que ja hem sumat: el trontoll no s'ha de confondre amb un salt.
  const airborne =
    state.verticalVelocity !== 0 ||
    (floorY !== null && kart.position.y > floorY + appliedBodyLift + 0.08);
  if (pose && !airborne) {
    const k = Math.min(1, 15 * dt);
    state.pitch += (pose.pitch - state.pitch) * k;
    state.roll += (pose.roll - state.roll) * k;
    lastSlope = pose.slope;
  }
  const accelK = Math.min(1, (airborne ? 6 : 10) * dt);
  state.accelPitch += (targetAccelPitch - state.accelPitch) * accelK;
  kart.rotation.set(
    state.pitch + state.accelPitch + impactBody.pitch,
    state.heading,
    state.roll + impactBody.roll,
  );

  if (airborne) {
    appliedBodyLift = 0;
    state.verticalVelocity -= GRAVITY * dt;
    kart.position.y += state.verticalVelocity * dt;
    const landY = floorY ?? kart.position.y;
    if (floorY !== null && kart.position.y <= landY && state.verticalVelocity <= 0) {
      kart.position.y = landY;
      // Les molles tornen part del cop: un rebot petit (i un altre de més petit) abans d'assentar-se.
      const impact = -state.verticalVelocity;
      const bounces = impact > R12.minBounceSpeed;
      state.verticalVelocity = bounces ? impact * R12.landingRestitution : 0;
      if (bounces) {
        state.accelPitch += Math.min(LANDING_PITCH_MAX, impact * LANDING_PITCH_GAIN);
      }
    }
  } else if (floorY !== null) {
    appliedBodyLift = impactBodyLift();
    kart.position.y = floorY + appliedBodyLift;
  }

  if (kart.position.y < -20) {
    applySpawn();
  }

  updateCameraOrbit(dt, throttle);
  applyCamBlend(dt);
  // La càmera segueix la marxa, no el morro: derrapant es veu el cotxe creuat.
  const travel = state.heading + state.driftAngle;
  const camPos = kart.position.clone().add(cameraOffset(travel, camOffset));
  camera.position.lerp(camPos, 1 - Math.exp(-4 * dt));
  // Darrere d'un turó la càmera no pot quedar enterrada.
  const camGround = groundY(camera.position.x, camera.position.z);
  if (camGround !== null && camera.position.y < camGround + 1.5) {
    camera.position.y = camGround + 1.5;
  }
  aimCamera(travel);
  insideHouseId = houseAroundCamera();
  setHouseHide(insideHouseId);
  updateMinimapCamera(dt, forward);
  updateCurrentStreet(dt);
  followSun();
}

function onResize(): void {
  camera.aspect = gameWidth() / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(gameWidth(), window.innerHeight);
  layoutMinimap();
  if (bigMapOpen) {
    layoutBigMap();
    refreshBigMap();
  }
}

window.addEventListener("resize", onResize);

const streetViewPane = new StreetViewPane();
/** Pantalla partida: el joc a l'esquerra i la captura de Street View a la dreta. */
function setSplitView(on: boolean): void {
  if (splitView === on) {
    return;
  }
  splitView = on;
  document.documentElement.classList.toggle("split", on);
  streetViewPane.setVisible(on);
  onResize();
}
const optionsModal = document.getElementById("options");
const optLanguage = document.getElementById("opt-language") as HTMLSelectElement | null;
const optHideStreetNames = document.getElementById("opt-hide-street-names") as HTMLInputElement | null;
const optMotionBlur = document.getElementById("opt-motion-blur") as HTMLInputElement | null;
const optAirParticles = document.getElementById("opt-air-particles") as HTMLInputElement | null;
const optAntialias = document.getElementById("opt-antialias") as HTMLInputElement | null;
const optManualGears = document.getElementById("opt-manual-gears") as HTMLInputElement | null;
const optEngineSound = document.getElementById("opt-engine-sound") as HTMLInputElement | null;
const optFoliageHash = document.getElementById("opt-foliage-hash") as HTMLInputElement | null;
const optFoliageWind = document.getElementById("opt-foliage-wind") as HTMLInputElement | null;
const optTreeDetail = document.getElementById("opt-tree-detail") as HTMLSelectElement | null;
const optRoofDetail = document.getElementById("opt-roof-detail") as HTMLSelectElement | null;
const optFpsCap = document.getElementById("opt-fps-cap") as HTMLSelectElement | null;
const optTimeOfDay = document.getElementById("opt-time-of-day") as HTMLSelectElement | null;
let optionsOpen = false;
/** Fotograma congelat sota el modal: sense `preserveDrawingBuffer` el llenç es buida si no es torna a pintar. */
let optionsFreeze: HTMLCanvasElement | null = null;
let optionsFrozen = false;

function showOptionsFreeze(): void {
  const src = renderer.domElement;
  if (!optionsFreeze) {
    optionsFreeze = document.createElement("canvas");
    optionsFreeze.style.position = "fixed";
    optionsFreeze.style.zIndex = "1";
    optionsFreeze.style.pointerEvents = "none";
    document.body.appendChild(optionsFreeze);
  }
  const rect = src.getBoundingClientRect();
  optionsFreeze.width = src.width;
  optionsFreeze.height = src.height;
  optionsFreeze.style.left = `${rect.left}px`;
  optionsFreeze.style.top = `${rect.top}px`;
  optionsFreeze.style.width = `${rect.width}px`;
  optionsFreeze.style.height = `${rect.height}px`;
  optionsFreeze.getContext("2d")!.drawImage(src, 0, 0);
  optionsFreeze.hidden = false;
}

function hideOptionsFreeze(): void {
  optionsFrozen = false;
  if (optionsFreeze) {
    optionsFreeze.hidden = true;
  }
}
// Pestanyes del modal d'opcions (General, HUD, Gràfics, Controls). La triada es manté entre obertures.
const optionTabs = Array.from(optionsModal?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);

function selectOptionsTab(tab: HTMLButtonElement, focus = false): void {
  for (const t of optionTabs) {
    const on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    const panel = document.getElementById(t.getAttribute("aria-controls") ?? "");
    if (panel) {
      panel.hidden = !on;
    }
  }
  if (focus) {
    tab.focus();
  }
}
for (const tab of optionTabs) {
  tab.addEventListener("click", () => selectOptionsTab(tab));
  // Fletxes, Inici i Fi canvien de pestanya, com a qualsevol tablist.
  tab.addEventListener("keydown", (e) => {
    const i = optionTabs.indexOf(tab);
    const n = optionTabs.length;
    const next =
      e.key === "ArrowRight" ? (i + 1) % n
      : e.key === "ArrowLeft" ? (i - 1 + n) % n
      : e.key === "Home" ? 0
      : e.key === "End" ? n - 1
      : -1;
    if (next >= 0) {
      e.preventDefault();
      selectOptionsTab(optionTabs[next], true);
    }
  });
}

function toggleOptions(open: boolean): void {
  if (!optionsModal || open === optionsOpen) {
    return;
  }
  optionsOpen = open;
  keys.clear();
  touch.reset();
  optionsModal.hidden = !open;
  if (open) {
    if (optLanguage) {
      optLanguage.value = settings.language;
    }
    if (optHideStreetNames) {
      optHideStreetNames.checked = settings.hideStreetNames;
    }
    for (const h of HUD_TOGGLES) {
      const input = document.getElementById(h.input) as HTMLInputElement | null;
      if (input) {
        input.checked = settings[h.key];
      }
    }
    if (optMotionBlur) {
      optMotionBlur.checked = settings.motionBlur;
    }
    if (optAirParticles) {
      optAirParticles.checked = settings.airParticles;
    }
    if (optAntialias) {
      optAntialias.checked = settings.antialias;
    }
    if (optManualGears) {
      optManualGears.checked = settings.manualGears;
    }
    if (optEngineSound) {
      optEngineSound.checked = settings.engineSound;
    }
    if (optFoliageHash) {
      optFoliageHash.checked = settings.foliageHash;
    }
    if (optFoliageWind) {
      optFoliageWind.checked = settings.foliageWind;
    }
    if (optTreeDetail) {
      optTreeDetail.value = String(settings.treeDetailM);
    }
    if (optRoofDetail) {
      optRoofDetail.value = settings.roofDetail;
    }
    if (optFpsCap) {
      optFpsCap.value = String(settings.fpsCap);
    }
    if (optTimeOfDay) {
      optTimeOfDay.value = settings.timeOfDay;
    }
    optionTabs.find((t) => t.getAttribute("aria-selected") === "true")?.focus();
  } else {
    renderer.domElement.focus();
  }
}

optLanguage?.addEventListener("change", () => {
  settings.language = optLanguage.value === "es" ? "es" : "ca";
  saveSettings();
  setLang(settings.language);
  if (bigMapOpen) {
    refreshBigMap(); // la pista del mapa es torna a escriure amb l'idioma nou
  }
});
optHideStreetNames?.addEventListener("change", () => {
  settings.hideStreetNames = optHideStreetNames.checked;
  saveSettings();
  if (settings.hideStreetNames) {
    window.clearTimeout(bannerTimer);
    streetBanner?.classList.remove("visible");
  }
  lastMinimapRender = -Infinity; // redibuixa el minimapa amb o sense noms de seguida
});
for (const h of HUD_TOGGLES) {
  const input = document.getElementById(h.input) as HTMLInputElement | null;
  input?.addEventListener("change", () => {
    settings[h.key] = input.checked;
    saveSettings();
    applyHudVisibility();
  });
}
optMotionBlur?.addEventListener("change", () => {
  settings.motionBlur = optMotionBlur.checked;
  saveSettings();
  if (!settings.motionBlur) {
    motionBlur.reset();
  }
});
optAirParticles?.addEventListener("change", () => {
  settings.airParticles = optAirParticles.checked;
  saveSettings();
  airParticles.setEnabled(settings.airParticles);
});
// El context de WebGL no es pot canviar en calent: el canvi val a la pròxima càrrega.
optAntialias?.addEventListener("change", () => {
  settings.antialias = optAntialias.checked;
  saveSettings();
});
optManualGears?.addEventListener("change", () => {
  settings.manualGears = optManualGears.checked;
  saveSettings();
  touch.setManualGears(settings.manualGears);
});
optEngineSound?.addEventListener("change", () => {
  settings.engineSound = optEngineSound.checked;
  saveSettings();
  engineAudio.setEnabled(settings.engineSound);
});
// --- Gràfics: s'apliquen en calent, sense recarregar ---
optFoliageHash?.addEventListener("change", () => {
  settings.foliageHash = optFoliageHash.checked;
  saveSettings();
  applyFoliageAlpha();
});
optFoliageWind?.addEventListener("change", () => {
  settings.foliageWind = optFoliageWind.checked;
  saveSettings();
  setLeafWind(settings.foliageWind);
});
optRoofDetail?.addEventListener("change", () => {
  settings.roofDetail = optRoofDetail.value === "basic" ? "basic" : "detailed";
  saveSettings();
  applyRoofDetail();
});
optTreeDetail?.addEventListener("change", () => {
  settings.treeDetailM = Number(optTreeDetail.value);
  saveSettings();
  ezNearSetting = treeDetailMeters();
  applyTreeDetail();
});
optFpsCap?.addEventListener("change", () => {
  settings.fpsCap = Number(optFpsCap.value);
  saveSettings();
  frameCapMs = capMs(settings.fpsCap);
  refreshMs = frameCapMs || 1000 / 120;
  // El ritme nou fa unes mostres estranyes: la resolució no s'adapta fins que s'assenta.
  adaptWarmupUntil = performance.now() + ADAPT_WARMUP_MS;
});
optTimeOfDay?.addEventListener("change", () => {
  const value = optTimeOfDay.value as TimeOfDay;
  if (!(value in TIME_OF_DAY)) {
    return;
  }
  settings.timeOfDay = value;
  saveSettings();
  applyTimeOfDay(value);
});
optionsModal?.addEventListener("click", (e) => {
  if (e.target === optionsModal) {
    toggleOptions(false);
  }
});
document.getElementById("options-close")?.addEventListener("click", () => toggleOptions(false));

function trackKey(e: KeyboardEvent, down: boolean): void {
  const fromKey = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  const fromCode =
    e.code === "Space"
      ? " "
      : e.code.startsWith("Key")
        ? e.code.slice(3).toLowerCase()
        : e.code.replace("Arrow", "arrow").toLowerCase();
  if (down && !e.repeat && !bigMapOpen && fromKey === "escape") {
    toggleOptions(!optionsOpen);
    e.preventDefault();
    return;
  }
  if (optionsOpen) {
    return;
  }
  if (down && !e.repeat && (fromKey === "m" || fromCode === "m" || (bigMapOpen && fromKey === "escape"))) {
    toggleBigMap(!bigMapOpen);
    e.preventDefault();
    return;
  }
  if (bigMapOpen) {
    if (down && (fromKey === "+" || fromKey === "=")) {
      zoomBigMap(1 / 1.6);
    } else if (down && (fromKey === "-" || fromKey === "_")) {
      zoomBigMap(1.6);
    }
    return;
  }
  // Maj+D: mode dev. No arriba a `keys`, perquè la D sola és girar a la dreta.
  if (down && !e.repeat && e.shiftKey && (fromKey === "d" || fromCode === "d")) {
    setDevMode(!devMode);
    e.preventDefault();
    return;
  }
  // Maj+V: pantalla partida amb Street View a la dreta, amb el mode dev o sense.
  if (down && !e.repeat && e.shiftKey && (fromKey === "v" || fromCode === "v")) {
    setSplitView(!splitView);
    e.preventDefault();
    return;
  }
  for (const k of [fromKey, fromCode]) {
    if (down) {
      keys.add(k);
    } else {
      keys.delete(k);
    }
  }
  if (down && !e.repeat && (fromKey === "r" || fromCode === "r")) {
    // R: carrer més proper; Maj+R: sortida del joc.
    if (e.shiftKey) {
      applySpawn();
    } else {
      respawnNearby();
    }
  }
  if (down && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && (fromKey === "z" || fromCode === "z")) {
    cycleCameraPreset();
  }
  if (down && !e.repeat && (fromKey === "i" || fromCode === "i")) {
    setAutopilot(!autopilotOn);
  } else if (down && autopilotOn && (DRIVE_KEYS.includes(fromKey) || DRIVE_KEYS.includes(fromCode))) {
    setAutopilot(false);
  }
  if (down && !e.repeat && e.code === "Space") {
    tryHop();
  }
  if (down && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (fromKey === "e" || fromCode === "e") {
      shiftManual(1);
    } else if (fromKey === "q" || fromCode === "q") {
      shiftManual(-1);
    }
  }
  if ([" ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(fromKey)) {
    e.preventDefault();
  }
}

window.addEventListener("keydown", (e) => trackKey(e, true));
window.addEventListener("keyup", (e) => trackKey(e, false));

const touch = new TouchControls({
  hop: tryHop,
  camera: cycleCameraPreset,
  respawn: respawnNearby,
  options: () => toggleOptions(true),
  autopilot: () => setAutopilot(!autopilotOn),
  drive: () => {
    if (autopilotOn) {
      setAutopilot(false);
    }
  },
  shift: shiftManual,
});
touch.setManualGears(settings.manualGears);

// --- Rendiment: indicador de FPS, resolució adaptativa i escala de qualitat ---
// La qualitat plena és el punt de partida a tot arreu. Només es baixa un esglaó quan el treball
// del fotograma no entra al sostre (60, o el límit de l'opció): un Mac que ja hi arriba no el creua.

const perfEl = document.getElementById("perf");
// 1,5× és el sostre: a 2× (retina nativa) el fotograma passa del refresc de 120 Hz i es nota
// l'estrebada, encara que la mitjana superi els 50 FPS. Per sota es baixa si cal.
const MAX_PIXEL_RATIO = Math.min(window.devicePixelRatio, 1.5);
const MIN_PIXEL_RATIO = 0.6;
let perfFrames = 0;
let perfElapsed = 0;
let workElapsed = 0;
let slowSamples = 0;
let fastSamples = 0;
/** Fotogrames de la finestra de mig segon, per mirar el pitjor i no només la mitjana. */
const perfTimes: number[] = [];
/** Temps de treball (simular i dibuixar), sense l'espera del sostre de fotogrames. */
const workTimes: number[] = [];
/** Sostre de fotogrames: 60 FPS. Amb una pantalla de 120 Hz es dibuixa un refresc de cada dos, i el
 *  marge que queda és per a la vegetació. `?fps=0` el treu (per mesurar), `?fps=<n>` el canvia. */
const FPS_PARAM = new URLSearchParams(location.search).get("fps");
const capMs = (fps: number) => (fps > 0 ? 1000 / fps : 0);
/** El de l'opció «Límit de fotogrames», o el de l'URL si n'hi ha. */
let frameCapMs = capMs(FPS_PARAM === null ? settings.fpsCap : Number(FPS_PARAM) || 0);
/** Període del refresc (ms): el del sostre, o 120 Hz sense sostre; si els fotogrames cauen al ritme
 *  de 60 Hz, es corregeix (vegeu updatePerf). */
let refreshMs = frameCapMs || 1000 / 120;
/** La compilació de shaders i la vegetació inicial fan fotogrames lents que no representen el joc. */
const ADAPT_WARMUP_MS = 5000;
let adaptWarmupUntil = 0;
/** Després de baixar, no es torna a pujar per sobre d'aquest sostre durant un temps: cada canvi
 *  realoca el framebuffer (una estrebada) i, sense això, la resolució oscil·la entre dos valors. */
let prCeiling = MAX_PIXEL_RATIO;
let prCeilingUntil = 0;
const PR_CEILING_MS = 20000;
/** Relació i p95 just abans de l'últim descens, per desfer-lo si el fotograma no s'escurça. */
let prBeforeDrop = 0;
let p95BeforeDrop = 0;
let awaitDropResult = false;
/** Finestres a ignorar després d'un canvi: realocar el framebuffer fa una estrebada. */
let dropSettle = 0;
/** No baixem per sota d'aquí mentre un descens no hagi escurçat el fotograma. */
let prFloor = MIN_PIXEL_RATIO;
let prFloorUntil = 0;

/** Metres d'ez-tree a l'esglaó curt. Per sota, el cartró ja fa el fet. */
const TIGHT_TREE_M = 40;
/** 0 = qualitat plena. 1 = ombres lleugeres. 2 = arbres en 3D més curts. */
const QUALITY_RUNGS = 2;
let qualityRung = 0;
/** Esglaó que no ha escurçat el fotograma: no es torna a provar fins aleshores. */
const qualityRungUselessUntil = [0, 0, 0];
/** No es recupera qualitat fins aleshores: l'últim intent de pujar ha tornat a anar just. */
let qualityRestoreUntil = 0;
let awaitQualityResult = false;
let awaitQualityUp = false;
let p95BeforeQuality = 0;
let qualityBefore = 0;
/** Finestres seguides en què el treball del fotograma no entra al sostre. */
let tightSamples = 0;
/** Finestres seguides amb prou marge per tornar a pujar un esglaó. */
let spareSamples = 0;

function applyPixelRatio(next: number): void {
  renderer.setPixelRatio(next);
  motionBlur.setSizeFromRenderer(renderer);
  layoutMinimap();
}

/** `?eztree=` fixa la distància: l'escala no la toca. */
function treeDetailLocked(): boolean {
  return EZ_PARAM !== null && EZ_PARAM !== "off";
}

/** Distància d'ez-tree: l'opció, o l'URL, i 40 m si l'esglaó curt és actiu. */
function treeDetailMeters(): number {
  const base = treeDetailLocked() ? Number(EZ_PARAM) || settings.treeDetailM : settings.treeDetailM;
  if (!treeDetailLocked() && qualityRung >= 2) {
    return Math.min(base, TIGHT_TREE_M);
  }
  return base;
}

function treeRungChanges(): boolean {
  return !treeDetailLocked() && settings.treeDetailM > TIGHT_TREE_M;
}

/** Aplica un esglaó. El 0 deixa el mapa d'ombres, les fulles i els arbres com l'opció. */
function applyQualityRung(rung: number): void {
  const next = THREE.MathUtils.clamp(Math.round(rung), 0, QUALITY_RUNGS);
  if (next === qualityRung) {
    return;
  }
  qualityRung = next;
  foliageCastsShadow = qualityRung < 1;
  applyRoofDetail();
  const shadowSize = qualityRung >= 1 ? SHADOW_MAP_TIGHT : SHADOW_MAP_FULL;
  if (sun.shadow.mapSize.x !== shadowSize) {
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    sun.shadow.dispose();
    sun.shadow.map = null;
  }
  applyFoliageCast(vegetationRoot);
  if (cartoonTrees) {
    applyFoliageCast(cartoonTrees);
  }
  if (!treeDetailLocked()) {
    ezNearSetting = treeDetailMeters();
    applyTreeDetail();
  }
  lastMinimapRender = -Infinity;
  console.info(`[qualitat] esglaó ${qualityRung}`);
}

function tryStepQualityDown(now: number, p95: number): boolean {
  for (let rung = qualityRung + 1; rung <= QUALITY_RUNGS; rung++) {
    if (now < qualityRungUselessUntil[rung]) {
      continue;
    }
    if (rung >= 2 && !treeRungChanges()) {
      continue;
    }
    qualityBefore = qualityRung;
    p95BeforeQuality = p95;
    applyQualityRung(rung);
    awaitQualityResult = true;
    dropSettle = 1;
    slowSamples = 0;
    tightSamples = 0;
    spareSamples = 0;
    return true;
  }
  return false;
}

/** Baixa la resolució si el fotograma pitjor no entra al refresc, i la recupera quan hi cap.
 *  Si el descens no escurça el fotograma, el cost és fora dels píxels (ombres, fulles): llavors
 *  es baixa un esglaó de qualitat. Un equip que ja entra al sostre no en baixa cap. */
function adaptResolution(fps: number, p95: number, workP95: number): void {
  const pr = renderer.getPixelRatio();
  const now = performance.now();
  // El sostre de l'opció, o 60 si no n'hi ha. No es persegueixen els 120 Hz.
  const budgetMs = frameCapMs > 0 ? frameCapMs : 1000 / 60;
  if (now > prCeilingUntil) {
    prCeiling = MAX_PIXEL_RATIO;
  }
  if (now > prFloorUntil) {
    prFloor = MIN_PIXEL_RATIO;
  }
  if (dropSettle > 0) {
    dropSettle--;
    return;
  }
  if (awaitDropResult) {
    awaitDropResult = false;
    // Menys d'un 12%: el cost no és el nombre de píxels. Tornem a la relació d'abans.
    if (p95 > p95BeforeDrop * 0.88 && prBeforeDrop > pr) {
      applyPixelRatio(prBeforeDrop);
      prCeiling = prBeforeDrop;
      prCeilingUntil = now + PR_CEILING_MS;
      prFloor = prBeforeDrop;
      prFloorUntil = now + 60000;
      dropSettle = 1;
      slowSamples = 0;
      fastSamples = 0;
      if (workP95 > budgetMs * 1.02) {
        tryStepQualityDown(now, p95);
      }
      return;
    }
  }
  if (awaitQualityResult) {
    awaitQualityResult = false;
    // Menys d'un 8%: aquest esglaó no era el cost. Es desfà i no es reprova durant un minut.
    if (p95 > p95BeforeQuality * 0.92) {
      const failed = qualityRung;
      applyQualityRung(qualityBefore);
      qualityRungUselessUntil[failed] = now + 60000;
      dropSettle = 1;
      tightSamples = 0;
      spareSamples = 0;
      return;
    }
  }
  if (awaitQualityUp) {
    awaitQualityUp = false;
    if (workP95 > budgetMs * 1.02) {
      applyQualityRung(qualityRung + 1);
      qualityRestoreUntil = now + PR_CEILING_MS;
      dropSettle = 1;
      spareSamples = 0;
      tightSamples = 0;
      return;
    }
  }
  // Un fotograma que es passa del refresc es veu com una estrebada, encara que la mitjana sigui alta.
  const targetFps = 1000 / refreshMs;
  if (p95 > refreshMs * 1.35) {
    slowSamples++;
    fastSamples = 0;
  } else if (p95 <= refreshMs * 1.08 && fps >= targetFps * 0.96) {
    fastSamples++;
    slowSamples = 0;
  } else {
    slowSamples = 0;
    fastSamples = 0;
  }
  const qualityTarget = 1000 / budgetMs;
  if (workP95 > budgetMs * 1.02 && fps < qualityTarget * 0.92) {
    tightSamples++;
    spareSamples = 0;
  } else if (workP95 < budgetMs * 0.78 && fps >= qualityTarget * 0.96) {
    spareSamples++;
    tightSamples = 0;
  } else {
    tightSamples = 0;
    spareSamples = 0;
  }
  const floor = Math.max(MIN_PIXEL_RATIO, prFloor);
  if (slowSamples >= 2 && pr > floor) {
    prBeforeDrop = pr;
    p95BeforeDrop = p95;
    awaitDropResult = true;
    dropSettle = 1;
    const next = Math.max(floor, Math.round((pr - 0.15) * 20) / 20);
    slowSamples = 0;
    prCeiling = next;
    prCeilingUntil = now + PR_CEILING_MS;
    applyPixelRatio(next);
    return;
  }
  // Els píxels ja no es poden abaixar més (o abaixar-los no ha servit): es prova la qualitat.
  if (tightSamples >= 4 && pr <= floor + 0.001) {
    if (tryStepQualityDown(now, p95)) {
      return;
    }
  }
  if (spareSamples >= 8 && qualityRung > 0 && now >= qualityRestoreUntil) {
    applyQualityRung(qualityRung - 1);
    awaitQualityUp = true;
    dropSettle = 1;
    spareSamples = 0;
    return;
  }
  if (fastSamples >= 6 && pr < Math.min(MAX_PIXEL_RATIO, prCeiling)) {
    fastSamples = 0;
    applyPixelRatio(Math.min(MAX_PIXEL_RATIO, prCeiling, Math.round((pr + 0.1) * 20) / 20));
  }
}

function updatePerf(frameMs: number, workMs: number): void {
  if (adaptWarmupUntil === 0) {
    adaptWarmupUntil = performance.now() + ADAPT_WARMUP_MS;
  }
  perfFrames++;
  perfElapsed += frameMs;
  workElapsed += workMs;
  // Una estrebada de compilació (desenes de ms) no és el refresc: no entra a la mostra.
  const sampleCap = Math.max(40, refreshMs * 3);
  if (frameMs < sampleCap) {
    perfTimes.push(frameMs);
    workTimes.push(workMs);
    if (frameMs > 7.2 && frameMs < 9.4 && !frameCapMs) {
      refreshMs = 1000 / 120;
    } else if (frameMs > 15.2 && frameMs < 18.2 && refreshMs > 12) {
      refreshMs = 1000 / 60;
    }
  }
  if (perfElapsed < 500) {
    return;
  }
  const fps = (perfFrames * 1000) / perfElapsed;
  const ms = perfElapsed / perfFrames;
  const workAvg = workElapsed / perfFrames;
  perfFrames = 0;
  perfElapsed = 0;
  workElapsed = 0;
  const sorted = perfTimes.slice().sort((a, b) => a - b);
  perfTimes.length = 0;
  const workSorted = workTimes.slice().sort((a, b) => a - b);
  workTimes.length = 0;
  if (ms > 200) {
    return; // pestanya en segon pla: la mostra no és representativa
  }
  const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : ms;
  const workP95 = workSorted.length
    ? workSorted[Math.min(workSorted.length - 1, Math.floor(workSorted.length * 0.95))]
    : workAvg;
  if (performance.now() >= adaptWarmupUntil) {
    adaptResolution(fps, p95, workP95);
  }
  if (perfEl) {
    const info = renderer.info.render;
    const qualityNote =
      qualityRung >= 2 ? ` · arbres ${TIGHT_TREE_M} m` : qualityRung >= 1 ? " · ombres lleugeres" : "";
    perfEl.textContent =
      `${Math.round(fps)} FPS · ${ms.toFixed(1)} ms · ${renderer.getPixelRatio().toFixed(2)}× · ` +
      `${info.calls} draws · ${Math.round(info.triangles / 1000)}k tri${qualityNote}`;
    perfEl.classList.toggle("slow", fps < (1000 / refreshMs) * 0.9);
  }
}

let last = performance.now();
/** Rellotge del sostre: avança de `frameCapMs` en `frameCapMs`, perquè amb 144 Hz la mitjana també
 *  quedi a ~60 i no salti a 48 (un de cada tres refrescos). */
let capClock = last;
function loop(now: number): void {
  if (frameCapMs) {
    const sinceCap = now - capClock;
    // 1 ms de marge: el refresc de 120 Hz no arriba mai exactament a 16,67 ms.
    if (sinceCap < frameCapMs - 1) {
      requestAnimationFrame(loop);
      return;
    }
    // El que ha fet tard es recupera al fotograma següent, però mai més de mig període.
    capClock = now - THREE.MathUtils.clamp(sinceCap - frameCapMs, 0, frameCapMs / 2);
  }
  const frameMs = now - last;
  const dt = Math.min(0.05, frameMs / 1000);
  last = now;
  renderer.info.reset();
  // Amb el mapa gran o les opcions obertes el joc està en pausa i no es torna a dibuixar.
  // Les opcions es veuen al damunt: el primer fotograma es copia, perquè si no el llenç es buida.
  const viewPaused = bigMapOpen || optionsOpen;
  engineAudio.setPaused(viewPaused);
  if (optionsOpen && !optionsFrozen) {
    presentFrame(now);
    showOptionsFreeze();
    optionsFrozen = true;
  } else if (!viewPaused) {
    const workT0 = performance.now();
    update(dt);
    roofEdgeTiles?.update(camera.position);
    cullByDistance(now);
    updateVegetationFade(now);
    waterTime.value = now / 1000;
    updateLeafWind(now / 1000);
    sky.update(dt, camera, sunOccluded);
    craneFlocks.update(dt, camera);
    airParticles.syncFog(scene.fog);
    airParticles.update(dt, camera, {
      position: kart.position,
      heading: state.heading,
      speed: state.speed,
      driftAngle: state.driftAngle,
      surface: surfaceAt(kart.position.x, kart.position.z),
      waterY: waterOverWheels(kart.position.x, kart.position.y, kart.position.z),
    });
    // Un núvol davant del sol atenua la llum directa (i suavitza les ombres).
    sun.intensity = sunIntensity * (1 - 0.4 * sky.cloudOverSun);
    presentFrame(now);
    updateHudCoords();
    if (splitView) {
      streetViewPane.update(now, kart.position.x, kart.position.z, geographicHeadingDeg());
    }
    if (devMode && devHoverHouseId) {
      positionDevHouseTooltip();
    }
    updatePerf(frameMs, performance.now() - workT0);
  }
  if (!optionsOpen && optionsFrozen) {
    hideOptionsFreeze();
  }
  requestAnimationFrame(loop);
}

/** Escena, borrós, flare i minimapa. No avança la simulació. */
function presentFrame(now: number): void {
  hideHouseUniform.value = insideHouseId;
  sky.renderClouds(renderer, camera);
  renderer.render(scene, camera);
  if (settings.motionBlur) {
    motionBlur.render(renderer, camera, state.speed);
  }
  // El minimapa i el mapa gran ensenyen la casa sencera.
  hideHouseUniform.value = 0;
  sky.renderFlare(renderer);
  renderMinimap(now);
}

/** Camps del SIGPAC: blocs de blat de moro i bales (tot el mapa) i, a prop de la càmera, les mates
 * de la vora dels camps de blat de moro (fields.ts). */
function addFields(): void {
  const props = buildFieldProps(groundY);
  if (!props) {
    return;
  }
  worldRoot.add(props);
  for (const cell of maizeEdgeCells(groundY)) {
    lazyChunks.push({ x: cell.x, z: cell.z, reach: MAIZE_NEAR_M + MAIZE_CELL_M * 0.5, build: cell.build, obj: null, dropFactor: 1.15 });
  }
}

async function boot(): Promise<void> {
  try {
    injectAnalytics();
    // Aquí i no a dalt: les constants del model (R12_*) es defineixen més avall del mòdul.
    markLoad("mòdul i textures procedurals");
    await Promise.all([loadSpawn(), loadWorldMeta()]);
    const fieldsReady = loadFields(`/fields.json?${assetCacheKey}`, terrainSizeM);
    const downloadIds = ["world", "village", "terrain", "cards", "streets"];
    if (orthoCenterM > 0 && orthoCenterM < terrainSizeM) {
      downloadIds.push("terrain-center");
    }
    armDownloadProgress(downloadIds);
    prefetchAssets();
    buildKartVisual(kart);
    mergeStaticParts(kart);
    markLoad("cotxe, spawn i meta");
    setLoading(t("loading.village"));
    await nextPaint();
    await loadWorld();
    markLoad("món");
    if (worldOriginUtm) {
      await loadVegetationMap(worldOriginUtm);
    }
    setLoading(t("loading.trees"));
    await nextPaint();
    await fieldsReady;
    await Promise.all([loadTrees(), loadVillage(), loadStreets(), loadHouseCards()]);
    addFields();
    markLoad("vegetació i carrers");
    advanceLoading(0.07);
    layoutMinimap();
    applySpawn();
    markLoad("spawn");
    // La vegetació de prop del punt de sortida, ja; la resta es va construint mentre es juga.
    cullByDistance(performance.now(), Infinity, 160);
    markLoad("vegetació propera");
    advanceLoading(0.03, t("loading.landscape"));
    await nextPaint();
    await Promise.all(orthoLoads);
    markLoad("ortofotos");
    advanceLoading(0.03);
    await nextPaint();
    renderer.compile(scene, camera);
    markLoad("compilació de shaders");
    advanceLoading(0.03);
    document.getElementById("loading")?.remove();
    const hud = document.getElementById("hud");
    if (hud) {
      hud.hidden = false;
    }
    document.getElementById("credit")?.removeAttribute("hidden");
    minimapCanvas?.removeAttribute("hidden");
    minimapNorthCanvas?.removeAttribute("hidden");
    touch.show();
    engineAudio.arm();
    renderer.domElement.focus();
    requestAnimationFrame((t) => {
      loop(t);
      markLoad("primer fotograma");
      setTimeout(applyCarEnvironment, 0);
      loadTimings.total = Math.round(performance.now() - LOAD_T0);
      console.info("[càrrega]", JSON.stringify(loadTimings));
    });
  } catch (err) {
    document.getElementById("loading")?.classList.add("failed");
    setLoading(t("loading.failed"));
    console.error(err);
  }
}

boot();
// `?orbit=E,N[,h]`: càmera orbital al ratolí al voltant d'una casa, per revisar-la (reviewOrbit.ts).
installReviewOrbit(scene, camera, renderer.domElement, kart);

(window as unknown as { __dbg: unknown }).__dbg = {
  scene,
  kart,
  state,
  gearbox,
  engineAudio,
  camera,
  placeCameraBehindKart,
  get qualityRung() {
    return qualityRung;
  },
}; // TEMP
