/**
 * Mode de revisió d'una casa: `?orbit=E,N[,h]` (UTM, EPSG:25830) posa la càmera en òrbita al
 * voltant d'aquest punt, amb el ratolí: arrossega per girar, roda per apropar-se, botó dret (o
 * Maj + arrossega) per desplaçar. És el joc de sempre (materials, arbres, llum), sense la càmera de
 * seguiment: serveix perquè l'usuari doni el vistiplau a una casa des de qualsevol angle.
 * `h` és l'alçada del punt mirat al món del joc (el terra del poble és a uns 5 m); per defecte, 7.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

export function installReviewOrbit(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dom: HTMLElement, kart: THREE.Object3D): void {
  const param = new URLSearchParams(location.search).get("orbit");
  if (!param) return;
  const [E, N, h] = param.split(",").map(Number);
  if (!Number.isFinite(E) || !Number.isFinite(N)) {
    console.warn("orbit: cal ?orbit=E,N[,h] en UTM");
    return;
  }
  void (async () => {
    const meta = await (await fetch("/world_meta.json")).json();
    const target = new THREE.Vector3(E - meta.origin_utm_x, Number.isFinite(h) ? h : 7, -(N - meta.origin_utm_y));
    // Càmera pròpia per als controls: el bucle del joc mou la de veritat cada fotograma, i just
    // abans de dibuixar se li copia aquesta.
    const eye = new THREE.PerspectiveCamera(camera.fov, camera.aspect, camera.near, camera.far);
    // Per defecte, des del sud (al joc, +Z) i per damunt de les teulades del davant: els carrers del
    // poble són estrets i, arran de terra, la càmera quedaria dins d'una casa.
    eye.position.copy(target).add(new THREE.Vector3(2, 9, 12));
    const controls = new OrbitControls(eye, dom);
    controls.target.copy(target);
    controls.enableDamping = true;
    controls.minDistance = 2;
    controls.maxDistance = 120;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.update();
    // El cotxe, lluny: no ha de tapar la casa.
    kart.position.x = target.x + 300;
    kart.position.z = target.z + 300;
    const previous = scene.onBeforeRender;
    scene.onBeforeRender = (...args) => {
      previous.apply(scene, args);
      controls.update();
      camera.position.copy(eye.position);
      camera.quaternion.copy(eye.quaternion);
      camera.updateMatrixWorld();
    };
    console.info(`orbit: revisió al voltant de ${E}, ${N}`);
  })();
}
