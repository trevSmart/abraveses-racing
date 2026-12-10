// Arbres d'ez-tree (https://github.com/dgreenheck/ez-tree, MIT) generats fora de línia: només se'n
// desa la geometria, a public/eztree/trees.json. El paquet porta les textures en base64 (~4 MB) i no
// s'importa al joc; les fulles són rams amb la textura pròpia de web/src/ezTrees.ts.
//
// Ús: node scripts/gen-eztree.mjs [espècie …]
// Amb espècies, només es tornen a generar aquestes; les altres es queden com són al fitxer.
//
// Cada variant queda normalitzada: peu del tronc a l'origen, alçada 1 i radi de copa 1. El joc
// l'escala amb el radi de copa i l'alçada de cada arbre.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// TextureLoader fa servir el DOM en importar el mòdul: aquí n'hi ha prou amb un objecte buit.
globalThis.document = { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) };
globalThis.self = globalThis;
const { Tree } = await import("@dgreenheck/ez-tree");

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "..", "public", "eztree");

/**
 * Retalla el preset per al joc: menys anells (`sections`) i costats (`segments`) a les branques i
 * menys quads de fulla, però més grans, perquè cada quad és un ram sencer i no una fulla.
 */
function lean(o, spec) {
  const b = o.branch;
  for (const k of Object.keys(b.sections)) {
    b.sections[k] = Math.max(1, Math.round(b.sections[k] * spec.sections));
  }
  for (const k of Object.keys(b.segments)) {
    b.segments[k] = Math.max(3, Math.round(b.segments[k] * spec.segments));
  }
  // Les branques de l'últim nivell només porten fulles: amb tres costats n'hi ha prou.
  b.segments[b.levels] = 3;
  Object.assign(b, spec.branch ?? {});
  o.leaves.count = spec.leaves;
  o.leaves.size *= spec.leafSize;
  o.leaves.billboard = spec.billboard ?? "single";
}

function round(arr, digits) {
  const f = 10 ** digits;
  return Array.from(arr, (v) => Math.round(v * f) / f);
}

/** Geometria normalitzada (alçada 1, radi de copa 1) en arrays plans. */
function variant(spec, seed, idx) {
  const tree = new Tree();
  if (spec.file) {
    // Preset propi, fet a https://www.eztree.dev («Save Preset») i passat a l'esquema del paquet.
    tree.options.copy(JSON.parse(readFileSync(join(here, "eztree-presets", spec.file), "utf8")));
  } else {
    // Una llista de presets s'alterna per variant (els arbustos: dos portes diferents).
    tree.loadPreset(Array.isArray(spec.preset) ? spec.preset[idx % spec.preset.length] : spec.preset);
  }
  tree.options.seed = seed;
  lean(tree.options, spec);
  tree.generate();
  const wood = tree.branchesMesh.geometry;
  const leaf = tree.leavesMesh.geometry;
  leaf.computeBoundingBox();
  wood.computeBoundingBox();
  const top = Math.max(leaf.boundingBox.max.y, wood.boundingBox.max.y);
  const lp = leaf.getAttribute("position");
  // Radi de copa: el de les fulles; una espècie sense fulles (l'herba) fa servir el de les tiges.
  const rp = lp.count ? lp : wood.getAttribute("position");
  let radius = 0;
  for (let i = 0; i < rp.count; i++) {
    radius = Math.max(radius, Math.hypot(rp.getX(i), rp.getZ(i)));
  }
  for (const g of [wood, leaf]) {
    g.scale(1 / radius, 1 / top, 1 / radius);
  }
  wood.computeVertexNormals();
  // Normals de les fulles cap enfora des del centre de la copa: el ram s'il·lumina com una
  // massa arrodonida i no com un quad pla que canvia de cara.
  const center = { x: 0, y: (leaf.boundingBox.min.y + leaf.boundingBox.max.y) / 2 / top, z: 0 };
  const normals = new Float32Array(lp.count * 3);
  for (let i = 0; i < lp.count; i++) {
    const nx = lp.getX(i) - center.x;
    const ny = (lp.getY(i) - center.y) * 1.6;
    const nz = lp.getZ(i) - center.z;
    const l = Math.hypot(nx, ny, nz) || 1;
    normals.set([nx / l, ny / l, nz / l], i * 3);
  }
  const pack = (g, n) => ({
    p: round(g.getAttribute("position").array, 4),
    n: round(n ?? g.getAttribute("normal").array, 3),
    uv: round(g.getAttribute("uv").array, 3),
    i: Array.from(g.getIndex().array),
  });
  const tris = `${tree.branches.indices.length / 3}+${tree.leaves.indices.length / 3}`;
  return { tris, wood: pack(wood), leaf: pack(leaf, normals) };
}

const SPECIES = {
  // Frondós de pati (noguer, freixe): copa ampla, plena i baixa.
  frondos: {
    preset: "Oak Medium",
    seeds: [11, 23, 37, 53],
    sections: 0.5,
    segments: 0.6,
    leaves: 5,
    leafSize: 2.2,
  },
  // Fruiter d'hort: baix i obert, amb les branques que es veuen entre els rams.
  fruiter: {
    preset: "Oak Small",
    seeds: [7, 19, 31],
    sections: 0.5,
    segments: 0.7,
    leaves: 6,
    leafSize: 3.2,
    branch: { length: { 0: 14, 1: 9, 2: 8, 3: 5 } },
  },
  // Pollancre de plantació: tronc recte i nu fins a un terç, copa en fus amb les branques arran del
  // tronc. N'hi ha milers en arbredes denses: és el més retallat.
  chopo: {
    file: "chopo.json",
    seeds: [5, 17, 29],
    sections: 0.5,
    segments: 0.6,
    leaves: 5,
    leafSize: 2.6,
    branch: { children: { 0: 22, 1: 2, 2: 0 } },
  },
  // Figuera: tronc gris, curt i gruixut, que es parteix a ~1 m en tres branques grosses i sinuoses que
  // s'obren cap enfora; copa ampla i baixa, més ampla que alta. Preset propi (eztree-presets/figuera.json),
  // fet al simulador d'eztree.dev mirant la del racó del noguerar de la C. Calzada.
  figuera: {
    file: "figuera.json",
    seeds: [1203],
    sections: 0.6,
    segments: 0.7,
    leaves: 5,
    leafSize: 2.1,
  },
  // Arbust de solar o d'hort tancat: mata baixa i rodona, amb les branques que surten de terra.
  arbust: {
    preset: ["Bush 1", "Bush 2"],
    seeds: [3, 13, 41, 67],
    sections: 0.5,
    segments: 0.6,
    leaves: 6,
    leafSize: 1.6,
  },
  // Herbassar sec (voral, solars): mata de tiges primes que s'obren en ventall i es vinclen. Sense
  // fulles: els rams d'el·lipses semblaven fulles seques. Preset propi (eztree-presets/herba.json).
  herba: {
    file: "herba.json",
    seeds: [2, 9, 21, 44],
    sections: 1,
    segments: 1,
    leaves: 0,
    // ez-tree encara posa una fulla a la punta d'algunes tiges: tan petita que no es veu.
    leafSize: 0.001,
  },
};

mkdirSync(outDir, { recursive: true });
const only = process.argv.slice(2);
for (const name of only) {
  if (!SPECIES[name]) {
    throw new Error(`No hi ha l'espècie ${name} (${Object.keys(SPECIES).join(", ")})`);
  }
}
const outFile = join(outDir, "trees.json");
const out = only.length && existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf8")) : {};
for (const [name, spec] of Object.entries(SPECIES)) {
  if (only.length && !only.includes(name)) {
    continue;
  }
  out[name] = spec.seeds.map((seed, idx) => variant(spec, seed, idx));
  console.log(`${name}: ${out[name].map((v) => v.tris).join(", ")} triangles (branques+fulles)`);
}
writeFileSync(outFile, JSON.stringify(out));
console.log(`Desat a ${outDir}/trees.json`);
