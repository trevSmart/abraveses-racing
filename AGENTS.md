# AGENTS.md — Abraveses Racing

Joc de conducció arcade (Three.js) pel poble real d'**Abraveses de Tera** (Micereces de Tera,
Zamora). El món surt de dades obertes: OpenStreetMap, MDT de l'IGN, ortofoto PNOA i Cadastre.

## Normes del projecte

- **Català** a comentaris, docstrings, missatges de consola i documentació. Els identificadors van
  en anglès. Segueix la densitat de comentaris del codi que tens al voltant.
- 1 unitat = 1 metre.
- Coordenades:
  - **UTM**: EPSG:25830 (ETRS89 / UTM 30N).
  - **Local** (pipeline): x = est, y = nord, relatives a `utm_origin(cfg)`.
  - **Món** (glTF / joc): `[x, alçada, -nord]` (vegeu `_w()` a `village.py`). Al joc, el
    *heading* 0 apunta al sud (+Z).
- **Colors de vèrtex**: el glTF els desa en espai **lineal**. Els colors sRGB (els de les fotos)
  es passen per `_lin()` / `_srgb_to_linear()`.
- **Materials del joc**: es trien pel nom de la malla, a `tintWorld()` de `web/src/main.ts`:
  - `building*` és sòlid i té col·lisió;
  - si el nom conté `adobe`, fa servir la textura de tova (fang amb clots i palla, i les peces
    de tova on el fang ha caigut); si conté `tapia` o `brick`, la de maó; si conté `drystone`, la
    de pedra seca (pedres soltes sense morter); si conté `flagstone`, la d'aplacat de pedra
    irregular (lloses poligonals de colors barrejats amb junta de ciment); si conté `stone`, la de pedra;
    si no, la d'arrebossat;
  - `roof*` porta el color mitjà de teula de l'ortofoto al color de vèrtex (sense projectar la
    foto, amb el contrast ampliat per `_grade_tile`) i un detall de teula àrab alineat segons la
    normal de cada vessant, amb relleu al shader (vegeu «Teulades al joc»); `roofs_fibro` i
    `roofs_metal` porten planxa ondulada en lloc de teula;
  - `prop*` són detalls sense col·lisió, i `prop_windows` és el vidre.
- **Imperfeccions de parets i teulades** (`web/src/detail.ts`): es calculen al shader en
  coordenades del món, perquè no es repeteixin: to de cada totxo i teula, taques, regalims,
  brutícia i humitat a tocar de terra, esquerdes, arrebossat caigut i liquen. La quantitat depèn del
  desgast de cada casa (`houseWear`: any i estat de `house_cards.json`), o sigui que no cal posar-ho
  a la fitxa. Els colors de `cases.yaml` hi queden a sota: una casa vella es veurà una mica més fosca
  que el color de la fitxa.
- Hi pot haver **altres agents treballant alhora** al mateix repo. Abans d'editar un fitxer,
  rellegeix-lo, i no revertis canvis que no siguin teus.
- No facis commits si no te'ls demanen.

## Ordres

```bash
source .venv/bin/activate                       # Python 3.9+ (tools/requirements.txt)
python tools/mapgen/build_world.py              # regenera web/public/world.glb.gz (~4 min)
python tools/mapgen/build_world.py --all        # també torna a baixar OSM i DEM
python tools/mapgen/build_world.py --obj        # també exporta data/processed/world.obj (depuració)
python tools/mapgen/fetch_cadastre.py           # torna a baixar el Cadastre (data/raw/catastro)
python tools/mapgen/fetch_sigpac.py             # baixa els cultius declarats (SIGPAC) i en retalla el mapa
python tools/mapgen/fields.py                   # camps conreats → web/public/fields.json
python tools/mapgen/casa_info.py <ref>          # expedient d'una casa (vegeu més avall)
python tools/mapgen/preview_casa.py <ref>       # previsualitza una casa i les seves tàpies (tmp/)
python tools/mapgen/cases_status.py             # recompte de cases → data/cases/ESTAT.md
python tools/mapgen/preview_sidewalks.py        # planta de les voreres sobre l'ortofoto (tmp/)
python tools/streetview/route.py route|add|index  # captures de Street View de la pantalla partida (Maj+V)
cd web && npm run dev                           # joc a http://localhost:5173
cd web && npm run build                         # tsc + vite build
cd web && npm run gen-eztree                    # regenera els arbres d'ez-tree (public/eztree/trees.json)
```

`data/raw` i `data/processed` no són al repo. `web/public/world.glb.gz` sí (Git LFS), perquè el joc el
necessita.

## Estructura

| Camí | Què hi ha |
|---|---|
| `tools/mapgen/config.yaml` | bbox, origen, zona de detall, camins de sortida, `spawn_utm` (on comença el joc: E, N i el rumb del HUD), i `street_names` (nom real dels carrers que l'OSM diu d'una altra manera; només el que es veu al joc) |
| `tools/mapgen/build_world.py` | orquestra el món: terreny, carrers, aigua, poble i export a GLB (`data/processed/world.glb`, per obrir-lo amb altres eines) |
| `web/scripts/compress-world.mjs` | comprimeix el GLB per al joc (Meshopt i gzip): manté els atributs propis, els `Float32` i els noms de malla |
| `tools/mapgen/village.py` | poble en 3D: cases (Cadastre), tàpies, arbres, parcel·les, fitxes de casa |
| `tools/mapgen/cases.yaml` | **fitxes de casa a mida**, per referència cadastral |
| `tools/mapgen/walls.yaml` | **fitxes de tàpia a mida**: llargada de la vora cadastral, alçada de la foto |
| `tools/mapgen/roofs.yaml` | **teulades vistes des de dalt**: forma i material de cada part, també de les cases sense fitxa (vegeu «Teulades vistes des de dalt») |
| `tools/mapgen/walls.py` | quines vores tenen tàpia segons l'ombra de l'ortofoto, i com es resolen les fitxes |
| `tools/mapgen/sidewalks.yaml`, `sidewalks.py` | **voreres i vorals per carrer**, de Street View (vegeu «Voreres») |
| `tools/mapgen/road_surfaces.yaml` | **ferm de cada via** (asfalt o terra) vist des de dalt, quan l'OSM s'equivoca (vegeu «Ferm de les vies») |
| `tools/mapgen/plazas.py` | **places i racons de carrer**: l'espai sense parcel·la a tocar de la calçada passa a calçada (vegeu «Ferm de les vies») |
| `tools/mapgen/water.yaml` | **aigua vista des de dalt**: trams de l'IGN que no es veuen i sequioles de formigó (vegeu «Aigua vista des de dalt») |
| `tools/mapgen/street_props.yaml` | **peces de carrer**: barreres, rètols, passos de vianants i marquesines (vegeu «Peces de carrer») |
| `tools/mapgen/fetch_sigpac.py`, `fields.py`, `web/src/fields.ts` | **camps conreats** del SIGPAC: cultiu declarat de cada camp, terra i plantes de cada cultiu (vegeu «Camps conreats») |
| `tools/mapgen/poles.yaml`, `poles.py` | **postes elèctrics** situats a Street View: pal de formigó (`building_poles`, amb col·lisió) i cables (`prop_wires`, sense; al joc, semitransparents i més esvaïts com més lluny: `wireMaterial` de `main.ts`) |
| `tools/mapgen/casa_info.py` | expedient d'una casa per preparar-ne la fitxa |
| `tools/mapgen/preview_casa.py`, `preview_casa.html` | previsualització d'una casa sobre terreny pla, amb les arestes i les vores de la parcel·la |
| `tools/mapgen/cases_status.py` | recompte: quines cases tenen model propi i anàlisi detallada (`data/cases/ESTAT.md`) |
| `.claude/skills/casa-a-mida/` | **skill** amb el procediment complet i les lliçons per fer l'anàlisi detallada d'una casa |
| `tools/mapgen/church.py`, `hermitage.py` | models propis de l'església i l'ermita |
| `web/src/main.ts` | joc: càrrega del món, materials, física, HUD, minimapa, mode dev |
| `web/src/roofTiles.ts` | **teules en 3D a les vores** de les teulades (opció «Teulades: Detallades», vegeu «Teulades al joc») |
| `web/src/vehicle.ts` | física del cotxe i caixa de 4 marxes (automàtica, o manual amb l'opció del menú: E/Q) |
| `web/src/sky.ts` | **cel**: atmosfera física (Rayleigh, Mie i ozó, LUT calculada en arrencar), cúmuls volumètrics amb raymarching a 1/4 de resolució i acumulació temporal, sol i lens flare; la boira de tots els materials pren el color de la mateixa LUT. Opció «Moment del dia» (matí, mig matí, tarda, capvespre; fixos, amb el sol real del juliol): `TIME_OF_DAY` de `main.ts` dona el sol, la llum i el cel de cadascun, i `Sky.setLook` recalcula la LUT en calent. `?clouds=off` treu els núvols (per comparar-ne el cost, ~1 ms) |
| `web/src/speedometer.ts` | velocímetre d'agulla del HUD: km/h, anell de voltes i marxa |
| `web/src/engineAudio.ts` | so del motor, sintetitzat amb Web Audio segons les voltes i el gas (sense fitxers de so) |
| `web/src/touchControls.ts` | controls tàctils per al mòbil (l'HTML i el CSS són a `web/index.html`) |
| `web/src/ezTrees.ts`, `web/scripts/gen-eztree.mjs` | **arbres d'ez-tree**: frondosos i fruiters amb branques i rams de fulles (vegeu «Arbres d'ez-tree») |
| `web/src/streetViewPane.ts` | **Maj+V**: pantalla partida, el joc a l'esquerra i la captura de Street View més propera a la dreta (vegeu «Street View al costat del joc») |
| `tools/streetview/route.py` | ruta, desat i índex de les captures de Street View de la pantalla partida (`data/streetview/`, fora del git) |
| `docs/MAP_PIPELINE.md` | detall del pipeline de dades |

## Cases a mida: substituir les cases genèriques una per una

Per defecte, `village.py` construeix cada part cadastral (`BuildingPart`) amb un estil a l'atzar:
color de la paleta, finestres, porticons, teulada a dues aigües. Les cases que tenen fitxa a
`cases.yaml` es construeixen amb les dades reals. L'objectiu és anar posant fitxa a totes les
cases del poble, començant per la Calle Santibáñez.

**Per a cada casa, segueix la skill `casa-a-mida`** (`.claude/skills/casa-a-mida/SKILL.md`): és
el procediment d'aquesta secció ampliat amb el que es va aprendre fent l'anàlisi detallada de
`0232302TM6503S`. Hi ha tota la parcel·la, no només la façana: volums, terrasses, pati, tàpies i
verificació al joc. Quan una casa està acabada, la fitxa porta `review: {level: full, date: …}`.
`python tools/mapgen/cases_status.py` en fa el recompte a `data/cases/ESTAT.md` (generat: no
l'editis a mà).

### Fonts i quin pes té cadascuna

1. **Cadastre (la base geomètrica i de dades).** Ja és a `data/raw/catastro`.
   - `BuildingPart`: planta exacta de cada part i **nombre de plantes**. Una casa sol tenir
     diverses parts: cos principal, annex, cobert, porxo.
   - `Building`: ús (`currentUse`), habitatges, superfície construïda (`value`, en m²), any de
     construcció (`beginning`), estat, i `documentLink`, que és la **foto de façana del
     Cadastre**.
   - Fes servir el Cadastre per a la planta, el nombre de plantes de cada part i les mides. Com
     més antiga és la casa, més probable és que sigui de tova o de pedra; a partir dels anys 70,
     sol ser de maó amb arrebossat.
   - Fes-la servir també per contrastar el que veus: si la foto mostra dues plantes on el
     Cadastre en diu una, pot ser que l'edifici s'hagi reformat o que t'hagis equivocat de
     casa. Comprova-ho abans de seguir.
2. **Foto de façana del Cadastre.** Tens l'URL a `documentLink`, i `casa_info.py` la baixa sola.
   És una foto de cara, d'estiu, i les dades del Cadastre es poden reutilitzar citant-ne la
   font. És la millor referència visual, encara que de vegades no hi és o el servei no respon.
   Torna-ho a provar.
3. **Google Street View.** Serveix per veure més angles, laterals, la data i les obertures
   tapades a la foto del Cadastre. **Només com a referència visual**: els termes de Google no
   permeten obres derivades, així que mai no se'n posen píxels al model (ni textures ni
   retalls). Mira-ho amb el navegador i anota'n el que veus a la fitxa.
4. **Vista de satèl·lit de Google Maps.** És una vista zenital de la casa, sovint més recent i
   més nítida que l'ortofoto PNOA. Serveix per veure la teulada i el seu carener, xemeneies,
   patis, tanques i què toca a cada façana. Té la mateixa restricció que Street View: només
   referència.
5. **Ortofoto PNOA** (`data/processed/ortho_master.jpg`, ~18 cm/px). Serveix per veure la forma
   de la teulada (a dues o a quatre aigües, on cau el carener), xemeneies, patis i què hi ha
   davant de la casa. Les teulades del joc ja agafen el color de l'ortofoto.

### Procediment per a cada casa

1. **Identifica la casa amb la referència cadastral (14 caràcters).**
   - L'usuari la pot treure del joc: amb el mode dev (**Maj+D**), en passar el ratolí per sobre
     d'una casa en surt la referència.
   - Les coordenades del HUD del joc (`E … · N …`) són les del **cotxe**, no les de la casa. Fes
     servir `casa_info.py --near E N` i comprova-ho igualment.
   - Les etiquetes del tipus «part1 f1» no són referències: diuen la part i el nombre de plantes.
2. **Fes-ne l'expedient:** `python tools/mapgen/casa_info.py <ref>`. Obtindràs:
   - les dades del `Building`;
   - per a cada part, les plantes, l'àrea i cada façana amb la seva orientació, la llargada i
     quina cantonada fa de `t = 0`. Les **mitgeres** (parets que toquen una altra part o un
     altre edifici) surten marcades;
   - un enllaç de Street View des del carrer, mirant cada façana de cara;
   - l'**expedient permanent** de la casa a `data/cases/<ref>/` (vegeu més avall).
3. **Fes les captures de Street View des de tots els angles necessaris i la vista zenital.**
   Totes van a l'expedient.
   - **Street View:** recorre **tots els carrers, places i camins que envolten la casa** i fes
     les captures necessàries per veure-la sencera des de fora:
     - almenys una captura de cara de **cada façana visible**;
     - captures de biaix des de les cantonades, perquè s'hi veuen dues façanes juntes, les
       teulades i els volums;
     - una de més lluny si la façana no hi cap sencera;
     - els detalls que no es distingeixin bé (portes, balcons, xemeneies).
   - `casa_info.py` dona un enllaç de Street View per a cada façana que té carrer al davant:
     obre'ls tots. Després, mou-te pel panell (fletxes, clic al carrer) cap a les cantonades i
     els altres carrers on doni la casa.
   - **Vista zenital:** fes una captura de la casa des de dalt a la vista de satèl·lit de Google
     Maps, amb el nord a dalt i prou zoom perquè la casa ocupi bona part de la imatge. Inclou-hi
     els carrers del voltant i les cases veïnes, que serveixen de referència. Compara-la amb
     `ortofoto.png` i amb les parts del Cadastre.
4. **Modela totes les façanes visibles, no només la principal.** Si la casa dona a més d'un
   carrer, a una plaça o a un camí (cantonades, cases aïllades), cada façana visible es modela
   amb les seves obertures reals (`facades` a la fitxa). Una façana que es veu des del carrer
   no pot quedar amb finestres inventades.
   - Només les façanes que no es veuen des de cap carrer (patis, mitgeres, darreres) es poden
     deixar amb les finestres generades.
5. **Assegura't que és la casa.**
   - A Street View, comprova l'adreça del panell i la brúixola: la punta vermella és el nord.
   - L'orientació de la façana ha de quadrar amb la que dona `casa_info.py`.
   - Si la casa de la foto no lliga amb la planta (amplada de la façana, nombre de plantes,
     teulada), **no és aquesta casa**. Busca-la abans de modelar res.
6. **Mesura cada façana.** Situa cada obertura com una fracció `t` de l'amplada del mur, de
   l'esquerra (0) a la dreta (1) mirant-lo des de fora.
   - Treu les mides en metres comparant amb la llargada cadastral de la façana i amb
     referències conegudes: una porta fa ~0,9 × 2,1 m i cada planta ~2,9 m.
   - Treu els colors de la foto i corregeix-ne l'exposició: un blanc de referència ha de quedar
     a ~225.
7. **Escriu la fitxa a `cases.yaml`** (copia l'estructura d'una casa semblant que ja hi sigui) i
   **completa l'expedient** de `data/cases/<ref>/`: desa-hi les captures i omple `notes.md`.
   Si a les fotos es veu un mur de parcel·la, fes-ne també la fitxa a `walls.yaml` (més avall).
8. **Previsualitza-la** abans de regenerar tot el món. Construeix només aquesta casa amb
   `house_meshes(…, spec=…)` sobre un terreny pla, exporta-la a GLB i mira-la al navegador, per
   exemple amb una pàgina Three.js a `tmp/` servida amb `python3 -m http.server`.
9. **Regenera el món** (`build_world.py`). El registre ha de dir `Village: N parts de casa amb
   fitxa`, sense avisos de «fitxa … sense parts».
10. **Verifica-la al joc** des de cada carrer on doni. Per ensenyar-la a l'usuari, `?orbit=E,N[,h]`
   (`web/src/reviewOrbit.ts`) obre el joc amb una càmera orbital al voltant d'aquest punt UTM:
   arrossegar gira, la roda apropa i el botó dret desplaça. A la consola del navegador:
   - `window.__dbg` dona `kart`, `state` i `placeCameraBehindKart`.
   - Posa el cotxe al carrer davant la casa, en coordenades locals: `x = E − origin_utm_x`,
     `z = −(N − origin_utm_y)`. L'origen és a `web/public/world_meta.json`.
   - Posa `state.heading` i `kart.rotation.y` (0 = sud, π = nord) i crida
     `placeCameraBehindKart()`.
   - Compara la captura amb la foto.

### Expedient de cada casa: tot es desa

Tot el que s'ha fet servir per fer la fitxa d'una casa s'ha de **deixar desat** a
`data/cases/<ref>/`, perquè es pugui revisar o refer en el futur sense tornar a buscar res.
Cap foto ni mesura no ha de quedar només a `tmp/`, a la conversa o en una carpeta temporal.

| Fitxer | Què hi va | Qui el fa |
|---|---|---|
| `expedient.txt` | sortida de `casa_info.py`: dades del Cadastre, façanes, enllaços de Street View | `casa_info.py` |
| `cadastre_facana.jpg` | foto de façana del Cadastre | `casa_info.py` (no la sobreescriu si el servei falla) |
| `ortofoto.png` | retall de l'ortofoto amb les parts en groc | `casa_info.py` |
| `streetview/` | **totes** les captures de Street View: almenys una de cara per a cada façana visible, més les de les cantonades i de tots els carrers del voltant | l'agent, en desar la captura |
| `satellit/` | vista zenital de la casa a la vista de satèl·lit de Google Maps, amb el nord a dalt (`google_satellit.jpg`) | l'agent |
| `notes.md` | fonts (data, adreça del panell, viewpoint i rumb de cada captura de Street View; enllaç de la vista de satèl·lit), mesures de cada façana, d'on surt cada valor, dubtes i decisions | l'agent (plantilla de `casa_info.py`) |
| captures del joc (opcional) | com ha quedat el model, des de cada carrer: `joc_<orientació>.jpg` | l'agent |

- Anomena les captures de Street View amb la data del panell, l'adreça i el rumb, per exemple
  `2024-09_7742-ZA-P-2547_rumb180.jpg`. Si l'eina del navegador les desa en una carpeta
  temporal, copia-les a `streetview/` abans d'acabar.
- Una fitxa no està acabada fins que l'expedient té les captures de **tots** els carrers del
  voltant i la vista zenital.
- `data/cases/*/streetview/` i `data/cases/*/satellit/` són al `.gitignore`: les captures de
  Google només es guarden en local com a referència i **no es publiquen**. La resta de
  l'expedient sí que va al repo.
- Si refàs o corregeixes una fitxa, actualitza'n també `notes.md`.

### Format de `cases.yaml`

```yaml
<referència cadastral>:
  photo: "font i data de les fotos (només referència)"
  facade: S                  # orientació (N, NE, E, SE, S, SO, O, "NO"): NO va entre cometes (és un booleà YAML)
  footprint: rect            # opcional: rectangle mínim en lloc de la planta amb graons
  extra_roofs: false         # opcional: el pati no té coberts fora del Cadastre (treu els de l'ortofoto)
  extra_parts:               # opcional: volums que no surten al Cadastre (contorn UTM + fitxa de part)
    - {outline: [[E, N], [E, N], [E, N], [E, N]], floors: 1, eave_m: 2.8, facade: S, roof: {...}, openings: [...]}
  review: {level: full, date: "2026-10-08"}   # anàlisi detallada acabada (skill casa-a-mida)
  # Opcional. Llista: les parts s'uneixen en una sola casa (i les altres no es fan).
  # Diccionari: cada part porta la seva fitxa, amb els camps comuns d'aquí dalt, i les parts que
  # no hi surten es fan com sempre.
  parts:
    part2:
      floors: 2              # per defecte, el del Cadastre
      eave_m: 6.0            # alçada del ràfec sobre el terra (per defecte 0,3 + plantes × 2,9)
      wall: [178, 98, 72]    # sRGB
      wall_material: brick   # opcional: brick | stone (per defecte, arrebossat)
      plinth: [176, 150, 108]
      plinth_h: 0.35
      cladding: {material: stone, color: [168, 124, 92], height_m: 1.1}  # revestiment de baix
      # o capes de baix a dalt: [{material: stone, height_m: 0.85, …}, {color: […], height_m: 2.95}]
      roof: {type: hip | gable, ridge: along | across, pitch_deg: 20, overhang_m: 0.9, fascia: [r, g, b], wings: true}
      # o d'una aigua: {type: shed, pitch_deg: 8, toward: E}   (ràfec a la façana `toward`, per defecte `facade`)
      # o terrat: {type: flat, parapet_m: 1.0, cap: [r, g, b], floor_color: [r, g, b]}
      # o ruïna / solar amb murets: {type: none}   (parets fins a `eave_m`, sense teulada)
      join: [part2]          # opcional: la part arriba fins a una altra (omple el buit del Cadastre)
      outline: [[E, N], [E, N], [E, N], [E, N]]   # opcional: contorn UTM en lloc de la planta del Cadastre
      windows: {frame: [r, g, b], frame_w: 0.14, roller: [r, g, b]}      # estil de tota la casa
      openings:              # només a la façana `facade`; [] = cap obertura
        - {kind: window, t: 0.3, w: 1.2, h: 1.3, sill_m: 1.0, roller: 0.4, floor: 0, fill: [r, g, b]}
        - {kind: window, t: 0.4, w: 0.9, h: 1.0, sill_m: 1.1, awning: {depth_m: 0.7, color: [r, g, b], stripe: [r, g, b]}}
        - {kind: door, t: 0.6, w: 0.95, h: 2.2, bottom_m: 0.7, color: [r, g, b],
           steps: 4, step_color: [r, g, b], step_rail: [right], sidelight: left, lamp: true}
        - {kind: garage, t: 0.2, w: 4.6, h: 2.6, color: [r, g, b], frame: [r, g, b], leaves: 4, glass_top_m: 0.4}
      balconies: [{floor: 1, from: 0.0, to: 1.0, depth_m: 1.2, slab: [r, g, b], edge: [r, g, b],
                   rail: [r, g, b], rail_bar_m: 0.06}]   # barana: per defecte de ferro; de fusta amb color i barrots gruixuts
      facades:               # les altres façanes vistes des d'un carrer, cadascuna amb el seu `t`
        - facade: E
          nth: 2             # opcional: la segona façana més ben orientada cap a E (plantes en L)
          openings: [...]    # mateix format que a dalt; [] = mur cec
          balconies: [...]   # també chimneys, terrace, fence i loggia, relatius a aquesta façana
          loggia: {from: 0.0, to: 0.8, depth_m: 1.2, floor: 1, parapet_m: 1.0, cap: [r, g, b],
                   floor_color: [r, g, b], openings: [...]}   # terrassa encastada sota el ràfec
      chimneys: [{t: 0.4, depth_m: 2.5, size_m: 0.6, above_m: 1.0, color: [r, g, b], cap: [r, g, b]}]
      terrace: {from: 0.47, to: 0.97, depth_m: 2.2, height_m: 0.36, floor: [r, g, b], steps: [0.56, 0.7], rail: [r, g, b]}
      fence: {offset_m: 3.6, from: -0.12, to: 1.18, height_m: 1.0, gate: [0.56, 0.67], rail: [r, g, b], base: [r, g, b]}
      canopies: [{from: 0.3, to: 0.43, height_m: 2.45, depth_m: 0.6, color: [r, g, b]}]  # teuladí
      bands: [{z_m: 2.65, h_m: 0.3, color: [r, g, b], dash_m: 0.12}]   # franja de maó (dash: a sardinell)
      quoins: {at: [0.0, 1.0], w_m: 0.24, course_m: 0.075, from_m: 0.4, to_m: 3.6, color: [r, g, b]}
      towers: [{t: 0.4, depth_m: 3.6, size_m: 2.6, above_m: 2.8, color: [r, g, b], quoins: [r, g, b],
                roof: {pitch_deg: 24, overhang_m: 0.35, color: [r, g, b], finial_m: 0.5},
                faces: {O: [{kind: clock, below_top_m: 1.1, size_m: 1.0}], N: [{kind: rosette}]}}]
```

- A la planta baixa, les alçades (`sill_m`, `bottom_m`) es compten des del terra davant de
  l'obertura. Als pisos (`floor: 1…`), es compten des del forjat.
- Una finestra pot portar `grille: [r, g, b]` (reixa de ferro al davant) i `frame` propi (mana sobre el de
  `windows`: p. ex. pis d'alumini marró i planta baixa blanca).
- `roller` és la fracció abaixada de la persiana enrotllable. `fill` tapa el vidre (finestra tapiada).
  `awning` és un tendal a dalt de la finestra; `stripe` hi alterna franges.
- `ridge: along` vol dir carener paral·lel a la façana (el ràfec dona al carrer); `across`, que
  és perpendicular (frontó al carrer).
- Les façanes que no són ni `facade` ni a `facades` (patis, darreres que no es veuen) es fan amb finestres generades amb l'estil de
  `windows`.
- Si cal un element nou (porxo amb columnes, galeria, porta corredissa…), afegeix-lo a
  `village.py` de manera genèrica, perquè serveixi per a altres cases, i documenta'l aquí.
- `canopies` són teuladins: un voladís de teula sobre una porta o un tram de façana, de `from` a
  `to`, a `height_m` sobre el terra. No tenen col·lisió. Amb `posts: true` són un porxo de
  cotxe: pals a la vora de fora (`post_color`, `post_m`) i `from`/`to` poden sortir de la façana
  (p. ex. `from: -0.9` s'allarga més enllà de la cantonada de t = 0).
  Amb `style: arabic` el teuladí és de teula àrab d'un vessant (llit inclinat de `rise_m` i
  cobertores de través amb el cap rodó a la vora), com l'albardilla de les tàpies.
- `towers` és una torre quadrada que surt de la teulada (la del rellotge del centre mèdic): cos
  arrebossat de `above_m` sobre la teulada, cantoneres de pedra alternes, cornisa, teulada piramidal
  amb pinacle i, a cada cara (per orientació), `clock`, `rosette` (ull de bou) o `plaque`. Abans es
  feia amb una `chimneys` grossa.
- `bands` són franges d'un altre maó al llarg de la façana (`dash_m`: peces alternes, com un
  sardinell de dos colors); `quoins`, cantoneres o brancals de filades alternes a cada `at`.
- Una porta amb `glass: N` és d'alumini: N vidres verticals foscos (`glass_color`) entre muntants
  del color de la porta.
- `terrace` amb `rail_style: iron` porta barana de ferro en lloc de balustres, i amb
  `side_steps: left | right` les escales hi pugen pel costat, al llarg del mur.
- `stairs` és una escala exterior enganxada a la façana: graons de `from` a `to` que pugen fins al
  forjat `floor` i surten `depth_m`. `rail` és el passamà dels dos costats. No té col·lisió pròpia
  més enllà dels graons (sòlids).
- `fence` és una barana lligada a una façana. El mur de la parcel·la (llargada i alçada
  pròpies, sovint d'una altra parcel·la) va a `walls.yaml`, no a la fitxa de la casa.
- `wings: true` fa la teulada d'una planta en L per ales, amb aiguafons al racó, en lloc d'una
  sola teulada sobre el rectangle mínim (que tapa el pati del racó). Amb `ridge`, el cos
  principal porta el carener en aquesta direcció.
- `type: shed` és una teulada d'una aigua (garatges i coberts adossats): el ràfec a la façana de
  la fitxa, o a la que diu `toward`, i el capdamunt a la paret del fons.
- `walls_top_m` fa un cobert de parets baixes: les parets s'acaben rectes a aquesta alçada sobre el
  terra, i la teulada queda més amunt sobre pals de ferro (`post_color`) a les cantonades i cada
  ~3,5 m. Entre la paret i la teulada hi queda el buit (el cobert de bloc de `0132131`).
- `loggia` amb `floor: 0` i `parapet_m: 0` és un porxo d'entrada encastat a la planta baixa: el
  forat també travessa el sòcol. Amb `posts` (gruix en m; `post_color`) hi posa pilars a la línia
  de façana cada ~3 m: així es fa un cobert obert per un costat.
- `loggia` és una terrassa encastada a un pis (`floor`): el mur es buida per damunt de l'ampit
  (`parapet_m`), el pis queda enretirat `depth_m` i el sostre és a l'altura del plafó del ràfec,
  de manera que la teulada fa de porxo. Les obertures van a la paret del fons, amb `t` sobre el tram
  `from`..`to`. Dues lògies que es troben en un racó entrant tanquen la terrassa en L. Una part pot
  tenir lògies a plantes diferents (un porxo a la planta baixa sota la terrassa del pis: una segona
  entrada de `facades` per a la mateixa façana, només amb `loggia`). Amb `sides: closed`, el mur només
  es buida a la façana de la lògia, no a la del costat que la franja toca de biaix (el porxo de
  `0232302` arriba fins a la façana del carrer, on hi ha la porta).
- `touch: [part2]`: una part amb `outline` propi que arriba a tocar una altra sense omplir el buit
  (el garatge en L de `0232302`): el terrat no hi porta ampit.
- `paving: [{outline, material: paving, color}]` (a la fitxa de la casa): terra enllosat d'un pati,
  una llosa de 3 cm per damunt del terreny més alt del pati, que tapa l'ortofoto. Es fa després de les
  tàpies: no surt de la parcel·la (enretirada del carrer, si cal) ni entra al gruix dels murs amb fitxa.
  `material: paving` és la textura de pedres arrodonides posades a mà, amb molt ciment i poc contrast
  (`pavingDetail` de `textures.ts`); al joc, `building_houses_paving`, sense ombra pròpia.
- Una part amb `outline` propi no s'enretira de les vies de l'OSM: el contorn ja és el bo. Amb
  `retract: false` (a la casa o a una part), tampoc la planta del Cadastre.
- `windows: {w, h, roller_down}`: totes les finestres generades de la casa d'aquesta mida, sense
  muntant i amb la persiana abaixada `roller_down` (a joc amb les de les fotos).
- Una porta de casa també admet `planks_m`, `studs`, `straps` i `streaks`, com els portals de les tàpies;
  una porta de garatge, `slats_m` (fulles de lames horitzontals de fusta).
- `join: [part2]`: el Cadastre de vegades deixa un buit entre dues parts que a la foto estan
  unides. La part s'allarga fins a l'aresta més propera de l'altra.
- `outline` a una part: contorn propi (UTM) en lloc de la planta del Cadastre, quan la part hi
  surt girada o desplaçada. A `0132102` les façanes del carrer del cos baix i del cos alt fan colze
  al Cadastre i a la realitat són una sola línia recta.
- `type: flat` és un terrat: coberta plana a `eave_m`, amb ampit (`parapet_m`) a les vores que
  no toquen la part unida. Amb `floor_color`, és un terra enrajolat i no porta textura de teula.
- `extra_parts`: una nau o un cobert que es veu a les fotos però no és cap `BuildingPart`. El
  contorn és en UTM (de les vores de la parcel·la i l'ortofoto) i porta la mateixa fitxa que una
  part. El contorn també treu el cobert detectat a l'ortofoto que hi cau a sobre, encara que
  sigui fora de la parcel·la. Amb `extra_roofs: false` es treuen, a més, les altres taques del pati.
- `extra_roofs: false`: l'ortofoto de vegades veu un cobert al pati (ombres de la tàpia, arbres).
  Si a les fotos no n'hi ha cap, es treuen els coberts detectats dins de la parcel·la i els que
  toquen les parts de la casa (a menys de 0,5 m), encara que siguin fora de la parcel·la: la
  perspectiva de l'ortofoto desplaça les teulades cap a la placeta o el carrer del davant.
- `cladding` com a llista: capes de la part baixa, cadascuna fins al seu `height_m` sobre el
  terra (p. ex. sòcol de pedra i tota la planta baixa arrebossada, amb el pis de maó a `wall`).
- `cladding` amb `material: flagstone` és un aplacat de lloses irregulars: sobresurt 2,5 cm del mur
  i acaba amb el capdamunt de llosa en llosa (±6 cm), no en una línia recta.
- Una porta pot portar `panels: {cols: 2, rows: [2.2, 1, 1, 1], tone: 1.1}` (plafons en relleu; files
  d'alçada relativa de baix a dalt), `handle: left | right` (pany de ferro) i `frame` propi (p. ex. el
  color del mur, per a una porta sense marc vist). `roller: 0` és una finestra sense persiana.
  `grille_style: scroll` fa la reixa de forja: volutes i anells a les franges de dalt i de baix.
- `downpipes: [{t, color, size_m, top_m, bottom_m}]` (a la part o a una entrada de `facades`):
  baixant del ràfec (o `top_m` sobre el terra) fins a terra, amb colze i abraçadores.
  `cables: [{points: [[t, z_m], …]}]`: cable negre grapat a la façana, una polilínia (z sobre el terra
  més alt de la façana). Cap dels dos té col·lisió.
- Una entrada de `facades` pot portar `wall` i `wall_material`: aquella cara es pinta diferent
  de la resta de la part (el sòcol es queda). El `roof` d'una part, també d'`extra_parts`, pot
  portar `material: fibro | metal` (i `color`) com a `roofs.yaml`.

### Tàpies amb fitxa (`walls.yaml`)

Les tàpies van a **fitxes separades** de les cases. Un mur és una vora de parcel·la: té la
seva llargada (la del Cadastre) i sovint no és davant d'una sola façana, ni de la mateixa
parcel·la que la casa. `fence`, a la fitxa de la casa, continua sent només la barana lligada
a una façana.

Sense fitxa, `walls.py` posa tàpia on l'ortofoto en mostra l'ombra, amb una alçada a l'atzar
(entre 1,45 i 2,35 m). Amb fitxa, el tram del mateix lloc es treu i es fa el mur real.

**Com es fa cada mur**

1. **Identifica la parcel·la**, no la casa. A l'expedient, les coordenades de les façanes són
   UTM. La parcel·la del mur pot ser la de la casa o una de rústica del jardí: comprova quina
   vora cau on es veu el mur a la foto i a l'ortofoto.
2. **La llargada és la vora cadastral.** No es mesura a la foto. Si el mur ocupa tota la vora
   que dona al carrer, `along: street`. Si només n'és un tros, `near` (un punt UTM sobre el
   mur) i `length_m` (metres, centrats en aquest punt).
   `near` també pot ser una llista de punts (una vora per punt), per quan `along: street` agafa
   vores d'un altre camí que no es veuen. Les vores triades que van seguides i gairebé alineades
   (el Cadastre de vegades parteix una façana en dos trams) s'uneixen en un sol mur.
3. **L'alçada es mesura a la foto**, comparant amb una referència: una porta fa ~2,1 m i una
   planta ~2,9 m. Anota el valor i d'on surt a `notes.md` de la casa de l'expedient, i a
   `photo` de la fitxa.
4. **Material i color de la foto.** `brick` (totxo), `stone` (pedra), `drystone` (pedra seca:
   còdols i lloses de mides diferents sense morter, amb la junta fosca i fonda i el capdamunt
   desigual, com els murs dels horts), `block` (formigó, sense
   junta de totxo) o `adobe` (tova amb l'arrebossat de fang: el color és el del fang), o `none` si
   a la foto no n'hi ha (només treu la tàpia generada). `cap` és l'albardilla; `rail_m` és una reixa per damunt del mur, sense
   col·lisió. `plinth` és un sòcol (pedra) a les dues cares i `tiles`, una albardilla de teula
   àrab. Els portals van a `gates`, amb el punt UTM del centre (`near`), les fulles i un teuladí
   opcional (`canopy`); amb `solid_m`, són de reixa (planxa plena fins a `solid_m` i barrots), i amb
   `peak_m` el capdamunt de la reixa puja en punta cap al mig aquests metres. Una porta plena
   (sense `solid_m`) també: `peak_m` positiu puja cap al mig (la punta triangular) i negatiu hi baixa.
   També hi van les portes de vianants. Amb `open: true`, el portal és una entrada sense porta (només el forat), i amb `mesh` hi
   queden panells de malla recolzats, sense col·lisió. `pillars` posa pilars (amb capitell en punta) als
   extrems de cada tram i a banda i banda de cada portal. Pot ser una llista; un pilar amb `near`
   (punts UTM) només va en aquests punts, `material` en canvia el del mur i `cap: none` el deixa
   sense capitell. `rail_style: mesh` fa de la reixa (`rail_m`) una tanca de malla d'hort: pals
   galvanitzats cada `post_m` (2,5 m) i malla en quadrícula de `grid_m` (0,2 m), sense col·lisió.
   El sòcol pot ser `material: flagstone` (aplacat de lloses irregulars, amb el capdamunt irregular;
   `jagged_m` en dona l'amplitud, també per a un altre material). `tiles: {style: arabic}` fa l'albardilla
   teula a teula (cobertores de través amb el cap rodó per fora del mur, i carener); el `canopy` d'un
   portal també admet `style: arabic`. `cable: {below_m}` és el cable negre de la llum grapat a la cara
   de fora, sota l'albardilla. `fixtures` són caixes penjades a la cara de fora (bústies: `near`, `z_m`,
   `w`, `h`, `depth_m`, `color`, `kind: mailbox`). Un portal de fusta vella pot portar `planks_m`
   (juntes de les posts), `studs: {step_m, rows_m}` (claus de cap gros), `straps: {length_m}` (escaires
   de ferro), `wicket: {near, w, h, bottom_m}` (postigo dins d'una fulla) i `streaks: N` (regalims). La
   cara de fora és la del carrer (fora de la parcel·la). `reach_house: true` allarga les puntes del mur
   fins a tocar la casa que té a menys de 0,8 m (sense, el mur s'aparta 0,2 m de les cases), i
   `over_buildings: true` el fa encara que toqui una casa (una paret de partió que en sobresurt).
   Un mur que no és la vora de cap parcel·la (la vorada d'una placeta) porta `line` (punts UTM) en
   lloc de `parcel`: la cara de fora és la línia i el gruix va a l'esquerra del sentit.
   Cada mur es resol pel seu compte, i després `join_wall_ends` (`walls.py`) en fa encaixar les
   puntes a tot el mapa: dos murs seguits amb un graó (fitxes veïnes enretirades de la calçada
   una distància diferent) s'uneixen, les cantonades es tanquen i la tàpia genèrica que arriba de
   través a un mur s'hi allarga. Un forat de més de 0,6 m es considera una entrada i es deixa obert.
   Les vores curtes (< 2,5 m) que continuen recta una façana del Cadastre s'enganxen a la vora del costat.
5. **Regenera el món.** El registre ha de dir `Tàpies: fitxa <id>, N m` sense l'avís «no
   encaixa amb cap vora». Al joc, el totxo és la malla `building_tapias`, la pedra
   `building_walls_stone`, la pedra seca `building_walls_drystone`, el bloc `building_walls_block`,
   la tova `building_walls_adobe` i l'aplacat `building_walls_flagstone`.

```yaml
<id>:
  parcel: "<referència de la parcel·la>"
  along: street          # totes les vores d'aquesta parcel·la que donen a un carrer
  # o bé un sol tram: `near` és un punt UTM (EPSG:25830) sobre el mur
  near: [260010.0, 4653010.0]
  length_m: 6.0          # opcional; si no hi és, tota la vora
  height_m: 1.2
  thick_m: 0.28
  material: block        # brick | stone | drystone (pedra seca) | block (formigó, sense junta) | adobe (tova)
  color: [186, 178, 166] # sRGB
  cap: [146, 124, 98]    # opcional: albardilla
  rail_m: 0.6            # opcional: reixa per damunt del mur (sense col·lisió)
  rail: [32, 32, 34]
  plinth: {material: stone, color: [176, 146, 104], height_m: 0.8}  # opcional: sòcol
  tiles: {color: [176, 112, 84], height_m: 0.22, over_m: 0.1}       # opcional: albardilla de teula
  gates:                 # opcional: portals (forat al mur, fulles amb col·lisió)
    - {near: [260124.9, 4652999.45], w: 1.8, h: 2.05, color: [r, g, b], leaves: 2,
       canopy: {color: [r, g, b], lift_m: 0.3, side_m: 0.25, over_m: 0.25, height_m: 0.3}}
    - {near: [E, N], w: 0.9, h: 1.9, color: [r, g, b], leaves: 1, solid_m: 0.85}   # de reixa
  pillars: {w: 0.45, h: 2.0, color: [r, g, b], cap: [r, g, b]}   # opcional (ends, gates: true)
  # o una llista, amb pilars en punts concrets:
  # pillars: [{near: [E, N], w: 0.55, h: 1.5, color: [r, g, b], cap: none, material: brick}]
  # entrada oberta amb panells de malla recolzats:
  # gates: [{near: [E, N], w: 3.7, open: true, mesh: {panels: 2, h_m: 1.7, lean_deg: 14, color: [r, g, b]}}]
  photo: "d'on surt l'alçada"
  # tanca de malla d'hort damunt d'una vorada baixa:
  # rail_m: 1.3
  # rail_style: mesh
  # sense parcel·la, amb traçat propi:
  # line: [[E, N], [E, N]]
```

### Teulades vistes des de dalt (`roofs.yaml`)

Sense entrada, una part genèrica té dues aigües sobre l'eix llarg i teula. `roofs.yaml` diu la forma
i el material reals, per part cadastral, a partir de la vista de satèl·lit de Google Maps (només
referència: al fitxer només hi ha el tipus, cap píxel). Mana sobre `cases.yaml` en la forma de la
teulada: des del carrer no es veu si és a quatre aigües, i diverses fitxes s'hi equivocaven.
Es manté el que no es veu des de dalt (ràfec, frontal).

```yaml
<referència cadastral>:
  part2: {type: hip}                       # gable | hip | shed | flat
  part3: {type: gable, ridge_az: 90}       # carener: 0 = N-S, 90 = E-O, 45 = NE-SO, 135 = NO-SE
  part4: {type: shed, toward: "NO"}        # ràfec cap a aquesta banda
  part5: {type: gable, wings: true}        # planta en L, una teulada per ala
  part6: {material: fibro}                 # metal | fibro (per defecte, teula); sense canviar la forma
  part7: {material: metal, color: [r, g, b]}  # sRGB, si l'ortofoto no dona el to
```

- Només s'hi posa el que es veu clar. El dubtós es deixa sense entrada.
- Si dues parts són els dos vessants d'una sola teulada, fes-les `shed` cap a bandes contràries: amb
  `gable` en sortirien dos careners.
- `wings` només funciona si la planta té un vèrtex entrant (el registre avisa «teulada per ales»).
- Per comparar, posa la càmera del joc a la vertical amb la mateixa escala que Google Maps a
  zoom 20 (0,111 m/px): el sol ve del sud, així que el vessant nord surt fosc.

### Teulades al joc

- **Relleu** (sempre): la textura de teula (`roofTileDetail` de `textures.ts`) és teula àrab en
  columnes, un canal cada 0,36 m i una cobertora al mig, en filades de 0,42 m. El canal B n'és
  l'alçada, i el `bump` de `detail.ts` (el mateix de les parets) en pertorba la normal fins a 90 m.
  Les mides són a `ARABIC_TILE`.
- **Opció «Teulades»** (Gràfics): «Bàsiques» és només el relleu, i és el valor per defecte al mòbil.
  «Detallades» hi afegeix teules de debò on es veu el perfil (`roofTiles.ts`): l'última filada del
  ràfec (canals i cobertores, a les mateixes columnes que la textura), una filera de cobertores als
  cantells, i teules de carener al carener i a les llimes. Les vores surten de les arestes de la
  malla `roofs` en carregar (no cal regenerar el món): ~142.000 teules a tot el mapa, en cel·les de
  24 m, i només es dibuixen les que són a menys de 80 m de la càmera (3 `InstancedMesh`).
- L'escala de qualitat automàtica només en treu: a l'esglaó 1 les teules de les vores no fan ombra,
  i al 2 arriben fins a 40 m.
- El 2026-12-16, en un Mac, «Detallades» afegia ~0,75 M de triangles (amb l'ombra) i el joc es
  quedava a 60 FPS. Un tercer nivell («Màximes», paral·laxi a prop) queda pendent.

## Voreres (`sidewalks.yaml`)

Sense fitxa, entre la calçada i les cases hi ha el terreny elevat amb l'ortofoto projectada, i s'hi
veuen les ombres i les teulades estirades. Amb fitxa, cada costat del carrer es modela en 3D:

- **Quins carrers**: tots els carrers dels dos pobles del mapa, Abraveses i Sitrama de Tera (al
  nord, travessat per la N-525). Els recorreguts són a `data/carrers/santibanez/voreres.md`,
  `data/carrers/abraveses/voreres.md` i `data/carrers/sitrama/voreres.md`. A Sitrama no hi ha
  voreres fora de la N-525; a Abraveses, a la C. Santibáñez, la C. el Cristo i trams de la C.
  Santiago i la C. Calzada. La resta de carrers són `kind: asphalt`: la calçada fins a les façanes.
- **Com es fa un carrer nou**: recorre'l a Street View cada 25–40 m, mirant carrer avall amb el
  panell inclinat cap a terra (`…,90y,<rumb>h,75t`), i anota a cada costat si hi ha vorera,
  l'amplada (compara amb un carril, ~3 m, o una porta, ~0,9 m) i si té vorada. Sense Street View,
  mira la vista de satèl·lit. Desa les captures a `data/carrers/<poble o carrer>/streetview/` i la
  taula a `data/carrers/<poble o carrer>/voreres.md`.
- **Peces i cruïlles**: un carrer pot fer diverses peces a l'OSM (branques). Per defecte, l'eix es
  retalla a la zona edificada (cases del Cadastre + 30 m), i `within` el retalla a una capsa UTM
  (una carretera). A les cruïlles, el carrer que surt abans a la fitxa es queda l'espai.
- **Geometria** (`sidewalks.py`): per a cada punt de l'eix de l'OSM, la distància a la parcel·la del
  Cadastre de cada costat és on queda la façana o la tàpia (o la vora de la calçada, si la parcel·la
  hi entra a fons: allà la casa i la tàpia s'enretiren). La vorada és aquesta distància menys
  `width_m`, suavitzada. Entre la vorada i la calçada de l'OSM s'hi afegeix asfalt; si no hi cap
  tot, les voreres s'aprimen fins a deixar `min_road_m` de calçada. Els buits de menys de 14 m entre
  parcel·les (un portal, un camp sense parcel·la) es tracten com a façana; un buit més llarg és una
  cruïlla i la vorera s'hi acaba.
- **Calçada real (`road_m`)**: el Cadastre sovint fa entrar les parcel·les al carrer (a la C. Santibáñez hi
  havia trams de 4,8 m entre parcel·les, amb ~8 m de paret a paret a l'ortofoto). Amb `road_m`, la
  calçada no s'estreny: les façanes de banda i banda es fan enrere a parts iguals fins que hi caben la
  calçada i les dues voreres senceres. Aquest corredor (`StreetLayout.clear`) arriba a `village.py`
  com a `ground.street_clear`, i hi retalla les `BuildingPart` i les parcel·les, i per tant les tàpies
  generades i les de `along: street`. Mesura `road_m` entre les línies de vora de l'ortofoto. El
  registre diu `Village: el corredor dels carrers (`road_m`) retalla N cases i M parcel·les`.
- **Al món**: les lloses (de 2 m, cadascuna amb un to lleugerament diferent) i la vorada van a
  `road_sidewalk_*`, i el voral a `road_verge_*`. Són terra per al cotxe (hi pot pujar). El terreny
  de sota s'enfonsa, i `Ground.height` hi dona l'alçada de la vorera: cases, tàpies i pals hi
  queden recolzats. Al joc, la vorera és formigó amb el color de vèrtex (sense ortofoto) i el voral,
  terra (frena com un camí de terra).

```yaml
Calle Santibáñez:
  osm: {ref: ZA-P-2547, highway: tertiary}   # vies de l'eix (`name` o `ref`) i tipus (ample a l'OSM)
  from: [E, N]               # tram modelat, de punt a punt (UTM, sobre l'eix)
  to: [E, N]
  road_m: 5.6                # opcional: calçada real, de vorada a vorada (les façanes es fan enrere)
  min_road_m: 4.4            # opcional: calçada mínima entre vorades
  default: {kind: sidewalk, width_m: 1.2, kerb_m: 0.13, color: [r, g, b], kerb_color: [r, g, b]}
  stretches:                 # trams que canvien el `default`, per costat (N, S, E, O)
    - {side: N, from: [E, N], to: [E, N], width_m: 1.4}
    - {side: S, from: [E, N], kind: asphalt, verge_m: 0.35, verge_color: [r, g, b]}  # sense vorera
    - {side: S, from: [E, N], to: [E, N], kind: verge, color: [r, g, b]}             # voral de terra
```

- `from`/`to` d'un tram es projecten sobre l'eix; sense `from`, des del començament, i sense `to`,
  fins al final. El tram s'aplica a les peces on cau algun dels seus extrems, i el costat es mira
  amb la direcció del mateix tram.
- `kind: asphalt` també és «sense vorera»: la calçada afegida és del mateix ferm que el carrer
  (asfalt o terra) i arriba sota la façana. Davant d'un camp s'atura a 2 m de la calçada de l'OSM
  (`fill_max_m`) i hi segueix un voral de terra de 2,5 m (`verge_max_m`). Un `verge` no passa de
  4,5 m (`max_m`).
- `surface: paved | dirt` és el ferm del carrer. Mana sobre el que la foto dona a la calçada de l'OSM
  (el formigó clar dels carrers de Sitrama sortia com a terra, amb l'ortofoto projectada).
- Les claus que comencen per `_` són valors compartits (àncores YAML: `*vorera`, `*sense_vorera`,
  `*voral`).
- `centerline` a la fitxa: línia discontínua al mig de la calçada, que separa els sentits.
  Al tram de voreres va entre les dues vorades. Amb `extent: road` continua per tota la via de
  l'OSM, sobre l'eix, fora d'aquest tram (la carretera fora del poble). `ref` la limita a les
  peces d'aquesta referència (el tram de la ZA-P-2547 dins la C. el Cristo, sense els ramals).
  `place: axis` la posa sempre sobre l'eix. S'interromp a les cruïlles amb altres carrers i als
  passos de vianants. Al joc és `prop_centerline`. La pintura es gasta poc al shader
  (`centerlineMaterial`), menys que la dels passos de zebra: la ratlla es llegeix sencera i
  clara, amb la vora una mica tova i alguna clapa. `sidewalks: false` és una via que només porta la ratlla.
- El poble (`village.py`) només veu la calçada de l'OSM, no l'afegida: si no, trauria les tàpies que
  hi toquen com si fossin dins la carretera.
- Per revisar la planta abans de regenerar el món: `python tools/mapgen/preview_sidewalks.py` dibuixa les voreres
  (blanc), el voral (marró) i l'asfalt afegit (blau) sobre l'ortofoto, a `tmp/voreres_planta.png`.

## Ferm de les vies (`road_surfaces.yaml`)

Cada via de l'OSM és asfalt (`paved`) o terra (`dirt`). Sense fitxa, mana l'etiqueta `surface` de
l'OSM; si no n'hi ha, les pistes (`track`, `path`) són de terra llevat de les de grau 1, i la resta es
classifica pel color de l'ortofoto. **La vista des de dalt sempre guanya**: si la vista de satèl·lit de
Google Maps (només referència) i l'ortofoto PNOA no lliguen amb l'OSM, la via porta fitxa.

```yaml
Camí de l'ermita:
  near: [260442.7, 4652599.2]   # punt UTM sobre l'eix, lluny de les cruïlles
  surface: paved                # paved (asfalt o formigó) | dirt (terra o grava)
  photo: "d'on surt"
```

- La fitxa s'aplica a tots els trams de l'OSM que passen a menys de 8 m del punt.
- El registre diu `N fitxes de ferm` i avisa si una fitxa no toca cap via.
- Per trobar-ne de noves: a l'ortofoto, l'asfalt i el formigó són grisos (saturació < 0,11) i la terra
  és beix. El recorregut de 2026-12-08 és a `data/carrers/vies/ferm.md`.
- Els carrers amb fitxa de vorera porten el ferm a `sidewalks.yaml` (`surface`).
- **Al joc, el camí de terra no porta l'ortofoto**: és un material propi (`dirtTrackMaterial` de
  `main.ts`) amb el to de terra mitjà de la foto al color de vèrtex (escalfat), grava menuda de 5 a
  28 mm de colors diferents (`trackGravelDetail` de `textures.ts`, 1024 px per 1,5 m, il·luminada des
  del sud; dues mostres girades contra la repetició) amb relleu (el canal B és l'alçada: el shader en
  pertorba la normal com el `bumpMap` de three, i els còdols són menys rugosos que la sorra), dues
  rodades fosques que
  serpentegen, la franja del mig més clara (amb herba a clapes si el camí fa més de 2,3 m), clapes de
  pols i d'humitat, i la vora esparracada on entra l'herba i es veu el camp. La posició dins el camí
  surt de l'atribut `_TRACK` (`build_world.py`: distància amb signe a l'eix de l'OSM i meitat de
  l'amplada; 0 a la terra que no és de cap camí, com una placeta, que queda llisa).
- El conreu i les mates del mapa de vegetació no es planten damunt de carrers ni camins (els arbres
  sí: les fileres van arran del camí).
- **Places i racons** (`plazas.py`): dins la zona edificada, el que no és de cap parcel·la del Cadastre
  ni calçada (una placeta a la cruïlla, un eixamplament) és carrer, i es fa calçada del ferm del carrer
  que hi toca. Sense això, hi quedava el terreny elevat amb l'ortofoto projectada. Es deixen els buits
  verds a l'ortofoto (marges d'herba, arbres) i es resten les cases i els coberts detectats a la foto.
  El registre diu `Places: N buits sense parcel·la passen a calçada`.

## Camps conreats (SIGPAC)

Els camps surten dels **cultius declarats a la PAC** (SIGPAC, FEGA, CC BY 4.0), no de l'ortofoto: cada
recinte declarat porta el codi del cultiu. `fetch_sigpac.py` baixa el geopackage de la província (~170 MB,
`sigpac` a `config.yaml`) i en desa el retall del mapa a `data/raw/sigpac/` (fora del git); `fields.py`
(també el crida `build_world.py`) agrupa els codis en classes i escriu `web/public/fields.json`: contorn
de cada camp (enretirat 0,7 m: el marge es queda amb l'ortofoto), sentit dels solcs (l'eix llarg del camp),
regadiu i una llavor. Els codis sense classe (chopera, vinya, horta, síndria) es queden com eren.

Campanya 2025, 415 camps: cereal (blat, ordi, civada, sègol, tritical) 92 ha, blat de moro 83 ha, guaret
22 ha, lleguminoses (veça, pèsol, cigró, barreja de civada i veça) 13 ha, patata 11,5 ha, alfals i trèvol
10 ha, gira-sol 2 ha, pastures 1 ha.

Al joc (`web/src/fields.ts`), l'estiu (juliol, com l'ortofoto):

- **Terra**: el shader del terreny (`injectFieldShader`, després d'`injectOrthoShader`) mira un ràster de
  2048² (1,3 m/px: classe, sentit dels solcs, llavor i regadiu) i hi pinta el cultiu en coordenades del
  món, amb relleu (com el `bumpMap` de three): rostoll amb les fileres de la sembradora, les rodades i,
  a mig camps, el cordó de palla de cada passada; alfals amb franges de segadora i talls ja segats;
  patata en cavallons; guaret llaurat amb terrossos i herba seca; gira-sol amb els caps. De l'ortofoto
  només en queden les clapes (la lluminositat respecte de la mitjana a ~10 m), i a la vora del camp es
  fon amb la foto. La vora no va a regle (el ràster es llegeix en un punt mogut ±0,7 m).
- **Blat de moro**: cada camp és un bloc enretirat 2,6 m de la vora (`pi` a fields.json), sense res a
  regle: l'alçada surt de `maizeHeight` (clapes de ~25 m, mates de ~4 m i cada planta: del 72 al 110 %
  de 2,2 m), la mateixa per al sostre, la paret i les mates. El sostre (`prop_fields_maize_top`) és una
  graella de 2 m amb aquesta alçada i el to de la clapa (més clar i groguenc on és més alt); la paret
  (`prop_fields_maize_wall`) són tres capes a 0, 0,8 i 1,7 m cap a dins, cadascuna amb el capdamunt
  irregular i forats. A menys de 55 m de la càmera, quatre fileres de mates de debò (les de `panis` de
  `vegetation.ts`) a la franja de fora, en cel·les de 40 m: trams sense mates, la filera de vora a
  trossos, algunes torçades i plantes soltes al marge. No té col·lisió: el cotxe hi entra.
- **Bales**: als camps de cereal embalats (llavor ≥ 0,5, sense cordó de palla) bales rodones de palla
  (`prop_fields_bales`) a la meitat de les passades, una cada ~65 m. Sense col·lisió.
- La vegetació del mapa (`vegetation_map.json`) no es planta dins dels camps del SIGPAC.

## Aigua vista des de dalt (`water.yaml`)

L'aigua surt de la xarxa hidrogràfica de l'IGN (`fetch_water.py`), que també dibuixa sèquies
soterrades o que ja no hi són, i fa de totes les sèquies una rasa excavada de ~4 m. **La vista des de
dalt sempre guanya**: la vista de satèl·lit de Google Maps (només referència) i l'ortofoto diuen com
és cada tram, i el que no és una rasa porta fitxa.

```yaml
Sèquia del camí de l'ermita:
  near: [260455.0, 4652580.0]   # punt UTM sobre el traçat de l'IGN (a menys de 10 m)
  from: [260200.0, 4652765.0]   # opcional: el tram comença aquí (sense, al començament)
  to: [E, N]                    # opcional: el tram acaba aquí (sense, al final del curs)
  show: none                    # none: no es veu | lined: sequiola de formigó
  photo: "d'on surt"
```

- `show: none`: no s'hi veu ni llera, ni sequiola, ni rasa (va sota un camí, per un camp llaurat o
  sota bosc tancat). El tram no s'excava ni porta aigua.
- `show: lined`: sequiola de formigó de ~0,5 m (una línia fosca i recta a les fotos, sovint arran
  d'un camí). Es fa una canaleta en U sobre el terreny, sense excavar-lo (`prop_ditch_lined`, sense
  col·lisió) amb la làmina d'aigua a dins (`water_ditch_lined`). Les mides són a `water.py`
  (`LINED_*`): sobresurt ~16 cm i s'assenta a l'alçada mitjana del terreny. No es posa sobre la
  calçada, i arran d'un camí s'aparta fins a la part plana, fora de la rampa de l'elevació (fins a 3 m).
- Sense fitxa, el curs és una rasa o un riu excavat (`waterways` de `config.yaml`). Una rasa amb
  vegetació entre camps es deixa així.
- Les fitxes s'apliquen en ordre: una fitxa posterior ja no veu el tram que n'ha tret una d'anterior.
- El minimapa fa servir les mateixes fitxes.
- El registre diu `Water: N trams amagats i M sequioles de formigó` i avisa si una fitxa no toca cap
  curs.
- Recorregut de 2026-12-08: `data/carrers/vies/aigua.md`.

## Arbres d'ez-tree

Els frondosos, els fruiters, les figueres, els chopos (pollancres), els arbustos dels solars i l'herbassar es fan amb [ez-tree](https://github.com/dgreenheck/ez-tree)
(MIT): tronc i branques de debò, i fulles en rams. La resta d'arbres (encines, palmeres, xiprers)
continuen sent els models fets a mà.

- **Fora de línia**: `web/scripts/gen-eztree.mjs` genera unes quantes variants per espècie i en desa
  només la geometria, normalitzada (alçada 1, radi de copa 1), a `web/public/eztree/trees.json`. El
  paquet no s'importa al joc: porta ~4 MB de textures en base64. Les espècies i el retall de cada preset
  (anells, costats, quants rams i de quina mida) són a `SPECIES` del script.
- **Presets propis**: `web/scripts/eztree-presets/<espècie>.json` (el chopo). Es fan a
  [eztree.dev](https://www.eztree.dev) i es carreguen allà amb «Load Preset» per veure'ls. La web fa
  servir l'esquema nou: `bark.type` de la llista `Bark001`…, `bark.maps` i el `trellis` sencer; el
  paquet del script vol `bark.type` = `birch | oak | pine | willow`. La còpia per a la web és al costat
  (`<espècie>.eztree-dev.json`).
- **Figuera** (`figuera`): preset propi `eztree-presets/figuera.json` (la còpia per a la web,
  `figuera.eztree-dev.json`), fet al simulador mirant la del racó del noguerar de la C. Calzada: tronc gris,
  curt i gruixut, que es parteix a ~1 m en tres branques sinuoses que s'obren, i copa ampla i baixa (~6 m d'alt
  i ~9 m d'ample). Al mapa de vegetació és el tipus `figuera` (un spot per figuera).
- **Rams de fulles**: cada quad de fulla d'ez-tree és un ram sencer, amb la textura de canvas de
  `ezTrees.ts` (grisa; el color el posa cada instància). Amb una fulla per quad, la copa quedava clara.
- **On es fan servir**:
  - mapa de vegetació (`vegetation.ts`): `frondosa`, `fruiter`, `filera` i `vega` (chopo), a qualsevol distància (en
    són poques);
  - arbres de l'ortofoto (`main.ts`): `frondos` i `fruiter`, només a menys de 150 m de la càmera (70 m
    al mòbil), en cel·les de 40 m. Més enllà, la copa de cartró; mentre la cel·la d'ez-tree hi és,
    la instància de cartró del mateix arbre s'amaga (escala 0);
  - `arbust` (Bush 1 i Bush 2, mata d'~1,3 m): tipus propi del mapa de vegetació, per als solars i
    horts tancats (el `matoll` de sempre es queda als altres llocs). `node scripts/gen-eztree.mjs arbust`
    regenera només aquesta espècie i deixa les altres com són a `trees.json`;
  - `herba` (preset propi `eztree-presets/herba.json`, de Bush 2): mates de tiges seques que s'obren en
    ventall, sense fulles (els rams d'el·lipses hi semblaven fulles seques). És l'`herbassar` del mapa de
    vegetació, a tot arreu. Com els arbres de l'ortofoto, només en 3D a prop: cel·les de 40 m fins a 60 m
    de la càmera (`EZ_NEAR_HERBASSAR_M`, o menys si l'opció «Arbres detallats» és més curta), i més
    enllà els brins plans de sempre, amagats planta a planta on la cel·la d'ez-tree hi és
    (`NEAR_ONLY` de `vegetation.ts`, `registerNearVegetation` de `main.ts`);
  - un tram del mapa de vegetació pot portar `vary` (0–1: clapes de ~3,5 m més altes i més baixes, i
    alçades diferents per planta), `scatter` (desplaçament de cada planta, en fraccions de l'espaiat;
    0,35 per defecte), `gaps` (fracció de plantes que no es planten) i `height` (alçada sense
    eixamplar-les): així no surt en fileres;
  - `chopo`: en 3D només a menys de 45 m (`EZ_NEAR_BY_KIND`), i fins a 450 m, **impostors**
    (`impostors.ts`). La copa és un 35% més ampla que la de cartró (`EZ_WIDEN`).
- **Impostors**: en carregar, `bakeImpostors` fa la «foto» de cada variant des de 16 bandes (color sense
  llum i normal, en un atles de 1024×768 per al chopo). Al joc, cada arbre llunyà és un sol quad que gira
  cap a la càmera sobre l'eix vertical, agafa la vista que toca segons des d'on se'l mira (i el gir de
  l'arbre) i s'il·lumina amb la llum del joc. També fa ombra (`customDepthMaterial`). La variant és la
  mateixa que la del 3D (`ezVariantIndex`), i la mida de cada vista ha de tenir la proporció de l'arbre
  al joc (`IMPOSTOR_FRAME`).
- Un arbre puntual (`spots` de `vegetation_map.json`) pot portar `height` (alçada sense eixamplar-lo,
  com als trams): un arbre jove, prim i alt (el del pati de `0232302`).
- `?eztree=off` torna als models de sempre (per comparar) i `?eztree=<metres>` canvia la distància.
- **Rendiment**: el joc té un sostre de 60 FPS (`?fps=0` el treu per mesurar, `?fps=<n>` el canvia).
  El 2026-12-08, en un Mac i sense sostre, el joc anava a 120 FPS amb ez-tree fins a 250 m; ez-tree a
  tots els arbres, sense distància, el feia baixar a ~60. Amb els chopos en 3D fins a 150 m, les
  plantacions de l'est baixaven a 35–50 FPS (les fulles superposades); amb els impostors, 57–60.

## Peces de carrer (`street_props.yaml`)

Barreres, rètols, passos de vianants, marquesines, taules de pícnic, bancs, dipòsits d'hort, contenidors d'escombraries i miralls de cruïlla, en un sol fitxer. `village.py` el llegeix i
fa les malles amb color de vèrtex. El nom decideix la col·lisió, com a la resta del món:
`building_guardrail` i `building_sign` són sòlids (el cotxe hi topa); `prop_crosswalk`,
`prop_shelter`, `prop_picnic`, `prop_bench`, `prop_ibc`, `prop_bin`, `prop_mirror` i `prop_cartwheel` no en tenen. Al joc, `prop_bin` porta plàstic
satinat amb ratllades (`plasticDetail`) i la cara dels miralls és `prop_mirror_glass`, metall polit amb reflex d'entorn
(una peça hi posa malles a part amb `metadata["mesh_name"]`). Les coordenades són UTM (EPSG:25830).

```yaml
- kind: guardrail          # barrera metàl·lica; pals cada ~2 m i una biga
  along: [[E, N], [E, N]]  # eix, en el sentit de la llista
  offset_m: -4.4           # a l'esquerra del sentit (negatiu: a la dreta)
- kind: sign
  at: [E, N]
  facing: E                # el tauler mira cap aquí (N, NE, E, SE, S, SO, O, "NO")
- kind: crosswalk          # franges blanques damunt l'asfalt, planes
  at: [E, N]               # centre, sobre la calçada
  heading: 110             # rumb del carrer (graus des del nord)
  span_m: 8.5              # d'ample, a través de la calçada
  depth_m: 4.2             # de llarg, en el sentit del carrer
- kind: shelter            # marquesina oberta per la cara `facing`
  at: [E, N]
  facing: E
  length_m: 4.2
  depth_m: 1.6
  height_m: 2.35
- kind: picnic             # taula de fusta amb dos bancs
  at: [E, N]
  heading: 80              # rumb del llarg de la taula
- kind: bench              # banc de fusta amb respatller i potes de ferro
  at: [E, N]
  facing: 28               # rumb cap on mira qui s'hi asseu
- kind: ibc                # dipòsit de 1000 l d'hort: bidó blanc, gàbia galvanitzada i palet
  at: [E, N]
  heading: 95              # rumb del costat llarg (1,2 m)
- kind: bin                # contenidor d'escombraries de rodes, de ~800 l (verd per defecte, `color`)
  at: [E, N]
  heading: 95              # rumb del costat llarg (1,24 m; `length_m`, `width_m`, `height_m`)
- kind: mirror             # mirall convex de cruïlla: pal blanc i un mirall rodó per rumb
  at: [E, N]
  facing: [328, 32]        # rumb cap on mira cada mirall
  height_m: 2.45           # centre dels miralls
  diameter_m: 0.6          # amb dos miralls, el pal es bifurca en Y (`gap_m`: separació entre miralls)
- kind: cartwheel          # roda de carro recolzada a una paret; sense eix, el forat del cub és buit
  along: [[E, N], [E, N]]  # cara de fora de la paret (vora cadastral)
  at: [E, N]               # on es recolza, sobre aquesta cara
  inward: [1, 0]           # sentit cap al pati
  thick_m: 0.25            # el gruix entra a la parcel·la; la roda toca la cara de dins
  lean_deg: 17             # inclinació respecte de la vertical
```

- El registre diu `Peces de carrer: N guardrail, …` i avisa si un tipus no es coneix.
- El rètol és un tauler blanc amb una franja vermella (el text no es modela).
- La pintura del pas de vianants es gasta al shader (`crosswalkMaterial` de `web/src/main.ts`): sobretot
  a les rodades de cada carril i a clapes allargades en el sentit de la marxa. On no en queda, es veu
  l'asfalt. Per saber on cau cada punt, els vèrtexs porten l'atribut `_STREET` (posició dins el pas i
  meitat de l'amplada), que el compressor conserva.

### Street View al costat del joc (Maj+V)

**Maj+V** parteix la pantalla, amb el mode dev (Maj+D) o sense: el joc a l'esquerra i, a la dreta, la captura
de Street View més propera al cotxe i més ben orientada cap on va (distància + 0,3 m per grau de
diferència de rumb, fins a 35 m). L'etiqueta de sota diu la distància al panorama, el rumb, la data i
el panoId. Quan canvia la captura, la nova entra amb un fos de 180 ms. A dalt a la dreta, «Obre a
Google Maps ↗» obre aquell mateix panorama i rumb en una pestanya nova (`map_action=pano&pano=<panoId>`),
per mirar-lo al voltant o anar endavant. Amb la pantalla partida, el minimapa, el bàner del carrer i
els crèdits es mouen a la meitat del joc (`html.split` a `web/index.html`). Les captures són a `data/streetview/` (fora del git): el servidor de desenvolupament les
serveix a `/__streetview/` i el build no les inclou mai.

Les captures es fan amb el Chrome de l'usuari (l'extensió Claude in Chrome). Un navegador automatitzat
(Playwright) no serveix: Google no hi dona cap panorama, i no s'ha de provar d'esquivar-ho.

1. `python tools/streetview/route.py route --street "Santib" --step 20 --aspect <amplada/alçada>`:
   parades pel carrer (OSM) amb l'URL de cada rumb, a `data/streetview/route.json`. L'aspecte és el
   de la finestra de Chrome (fes-la estreta, ~800×800, com el panell): el FOV que es demana fa que el
   vertical sigui el de la càmera del joc (62°).
2. Per a cada URL: navega-hi, espera que el camí de l'URL tingui `!1s<panoId>!2e`, llegeix
   `location.pathname` (posició real i panoId) i la data («Captura de la imatge: …»), amaga la
   interfície amb CSS (`body * {visibility:hidden} canvas {visibility:visible}`) i fes la captura a
   escala 1 desada a disc (amb menys escala, el fitxer també surt petit).
3. `python tools/streetview/route.py add <parada> <rumb> <captura> "<@lat,lon,…h !1s<panoId>!2e>" "<data>"`
   la copia a `data/streetview/img/` i l'anota a `captures.jsonl`.
4. `python tools/streetview/route.py index` escriu `index.json` (coordenades locals del joc).

- Abans de capturar, resol el panorama de cada parada (només navegar i llegir el panoId): sovint
  dues parades veïnes cauen al mateix panorama, i n'hi ha prou amb una captura per panorama i rumb.
- Si la finestra de Chrome és ampla (pantalla completa), les tessel·les nítides triguen molt i les
  captures surten borroses: estreny-la abans de començar.
- Retalla la ruta a la zona edificada: l'OSM allarga alguns carrers fins al camp, sovint sense
  Street View.

Fet el 2026-12-08: 474 captures de 208 panorames (set. del 2024; un tram de la C. Santiago, nov. del
2008), una cada ~8–10 m a la C. Santibáñez, la C. Santiago, la C. el Cristo, la C. Calzada, la C.
Taburete i la Rinconada, i a la ZA-P-2547 de l'entrada oest (cada ~20 m). La C. Viriato i el tram sud de
la C. de la Iglesia no tenen Street View. Sitrama i els camins de fora del poble no hi són.

- Per densificar un carrer, primer resol el panorama de cada parada nova (sovint dues parades cauen al
  mateix) i captura només els panorames que no hi són. Google pot enganxar una parada a un panorama a
  desenes de metres: l'índex fa servir la posició real del panorama, no la de la parada.
- La captura de l'extensió dibuixa la fletxa del ratolí al centre: s'ha esborrat (inpainting) de totes les
  captures. Si en fas de noves, fes-ho també.

### Recorregut de tàpies d'un carrer

Per revisar tots els murs d'un carrer alhora: `python tmp/ruta_tapies.py 20` dona una parada cada
20 m (UTM, lat/lon i rumb), i a cada parada es posa el cotxe al joc (`window.__dbg`, vegeu el pas 10)
i el panorama de Street View al mateix punt i rumb. Les captures i la taula de murs van a
`data/carrers/<carrer>/` (les de Street View, a `streetview/`, fora del git).

### Errors que ja s'han comès

- Modelar la casa d'una foto en un lloc equivocat. Una foto que s'havia passat com «la primera
  casa entrant pel carrer Santibáñez» era en realitat d'una casa 390 m a l'oest
  (`002000300TM55D`). Compara sempre l'orientació, l'amplada de la façana i les plantes amb el
  Cadastre.
- L'ortofoto té perspectiva: les teulades surten desplaçades uns metres respecte de la planta.
  No en dedueixis distàncies fines, com la del jardí al carrer.
- La parcel·la cadastral d'una casa pot coincidir exactament amb la planta. En aquest cas, el
  jardí i el mur són d'una altra parcel·la, i el mur va a `walls.yaml` (la barana lligada a
  una façana continua a `fence`).
- Fer la fitxa només de la façana del carrer. A `0232302TM6503S` hi faltaven la tàpia amb el
  portal, la terrassa en L, la teulada en L i el garatge amb terrat, i al pati hi havia un cobert
  fals de l'ortofoto. Les lliçons són a la skill `casa-a-mida`.

### Estat

**Recompte de models (persisteix entre sessions).** Cada casa del joc és en un d'aquests tres grups:

- **genèric**: no té fitxa;
- **propi bàsic**: té fitxa (o model per script), però no anàlisi detallada;
- **propi refinat**: la fitxa porta `review: {level: full}`.

Executa `python tools/mapgen/cases_status.py` a l'inici de cada sessió i després de cada tanda de
cases. El script:

- regenera `data/cases/ESTAT.md`, amb el recompte i les llistes per carrer;
- afegeix o actualitza la fila del dia a `data/cases/historial.csv`.

Tots dos fitxers van al repo. No els editis a mà. Abans d'informar de quantes cases hi ha de cada
grup, torna a executar el script: hi pot haver altres agents fent-ne.

Cases amb fitxa (vegeu `cases.yaml`):

Les fitxes fetes abans de les normes de l'expedient (captures de tots els carrers del voltant i
vista zenital) s'han de completar quan es revisin. Cal mirar-ne l'expedient a `data/cases/<ref>/`.

- `002000300TM55D`: casa d'una planta, 390 m a l'oest de l'entrada.
- `0032901TM6503S`, `0032941TM6503S` i `0132102TM6503S`: entrada per la Calle Santibáñez (casa A
  de pedra, casa de maó amb balcó i cobert obert, casa B granat amb l'annex d'una aigua).
- `0132131TM6503S`: casa groga retirada, amb la foto del Cadastre (el carrer no la veu).
- `0132103TM6503S`: casa de maó del 15 (costat sud), dos cossos, porxo de cotxe vermell.
- `0232108TM6503S`: cantonada salmó amb tendals (7727), garatge d'una aigua amb balcó de fusta al damunt i pati amb portal.
- `0232303TM6503S`: casa gris d'una planta de la cantonada de la Rinconada, quatre aigües i porxo d'entrada.
- `0232301TM6503S`: bloc ocre nou amb garatge (7725); la casa de la foto del Cadastre ja no hi és.
- `0132135TM6503S`: finca del 17: garatge amb maó a franges i casa del fons (maó groc, balcó, baixos grisos).
- `0232302TM6503S`: casa crema en L (12), refeta el 2026-12-10 i 11 amb l'usuari: aplacat, porta
  claveteada que dona a un porxo sota la terrassa, reixa de forja, pati enllosat, i garatge gran (porta
  de lames) unit a l'ala per una franja al fons: el terrat fa L fins a la porta del pis de l'ala.
- `0332501TM6503S`: casa rosa amb teuladí corregut i garatge (13).
- `0332704TM6503S`: casa vella emblanquinada amb xemeneies i porta al racó del pati de davant (11).
- `0332502TM6503S`: casa de maó i cobert blanc (9).
- `0332503TM6503S`: casa blanca amb balcó i portal de fusta (7 ZA-P-2547).
- `0332504TM6503S`: casa crema retirada darrere el jardí (4), cos baix d'una aigua i portals a la tanca.
- `0332003TM6503S`: casa estreta de maó amb portal blau (4 ZA-P-2547).
- `0332002TM6503S`: casa blanca amb sòcol ocre i garatge.
- `0332505TM6503S`: casa groga amb emmarcats ocre i garatge gris.
- `0332506TM6503S`: magatzem emblanquinat amb portal blau (1).
- `0332507TM6503S`: cobert blanc amb terrat a la cruïlla.
- `0332508TM6503S`: casa crema de la placeta del Cristo i garatge groc.
- `0432827TM6503S`: casa rosa amb la xemeneia vermella a la façana.
- `0432601TM6503S`: centre mèdic i velatori; refet el 2026-12-08 amb `towers` (rellotge), `bands`, `quoins` i plataforma amb escales.
- `0332001TM6503S`: casa de maó amb balcó darrere el jardí de la cruïlla.
- `0431701TM6503S` i `0431702TM6503S`: primeres cases de la Calle el Cristo.
- `002000100TM55D` i `002000200TM55D`: casa vella i nau de l'entrada oest.
- Refinades el 2026-10-09 (segona tanda de la cruïlla i la C. el Cristo): `0332506`, `0332507`
  (terrat amb ampit de maó), `0332508`, `0332001`, `0332004` (ruïna amb murets i caseta),
  `0432601` (barana del centre mèdic), `0432827`, `0431701`, `0431702` i `0232107` (nau grisa
  com a `extra_parts`).
- Refinades el 2026-10-09 (tercera tanda: C. el Cristo cap al sud, C. Taburete i la placeta del
  Cristo):
  - C. el Cristo: `0431703` (groc amb emmarcats de maó), `0431704` (blanca amb terrat i botiga),
    `0431705` (maó, persianes verdes, pati amb portal), `0432828` (crema i salmó, pati amb el mur
    ocre alt), `0432826` (blanca i capçal crema), `0431001` (rosa de 1973), `0431706` (tova amb
    porticons blaus) i `0431501` (paller de la cantonada del camí).
  - C. Taburete: `0432829` (cobert de bloc amb portal de fusta), `0431101` (groga llarga amb
    balcó corregut), `0432830` (paret de tova i caseta blanca) i `0432839` (garatge de maó).
  - Placeta: `0432824` (portal de fusta), `0432822` (maó amb balconets) i `0432821` (terrassa
    corrida).
  - `0432825` s'ha deixat fora: el Cadastre en diu «declined», però a la foto és una casa de maó
    reformada. Cal mirar-la a part.

Tàpies amb fitxa (vegeu `walls.yaml`):

- `0132131-carrer`: mur de bloc d'1,20 m a tot el carrer de la casa groga.
- `0132103-carrer`: muret de pedra de 0,9 m amb reixa, pilars i dos portals de reixa (15).
- `0132103-oest`: mur de pedra d'1,3 m del carrer a la casa, pel costat oest (15).
- `0132102-oest`: mur granat de 2,3 m a continuació de l'annex de la casa B.
- `0032901-est`: paret alta de bloc gris al costat est de la casa A.
- `0332504-carrer`: mur de pedra d'1,0 m amb reixa verda, davant la casa crema.
- `0332001-carrer`: mur de bloc d'1,35 m al sud i l'est del jardí de la cruïlla.
- `0332001-davant`: sòcol de maó amb reixa davant de la casa de la cruïlla (C. el Cristo).
- `0332004-oest`, `0332004-caseta`: mur de pedra i bloc i caseta de tova amb porta de la ruïna.
- `0232107-carrer`: tàpia alta arrebossada entre la part3 i la nau grisa (18).
- `0232302-carrer`: tàpia crema de 2,3 m amb sòcol d'aplacat, teula àrab, bústia verda i portal claveteat amb postigo (12; refeta el 2026-12-10 i 11).
- `0232302-oest`: paret alta i quadrada de partió amb la finca de l'oest (4,9 m, per damunt del garatge veí).
- `0132135-carrer`: muret de maó a franges amb reixa, pilars i portals de reixa (17).
- `0232108-carrer`, `0232108-porta`, `0232108-tova`: pati de la cantonada de la Rinconada (salmó, portal de vianants i tova).
- `0332501-carrer`: mur emblanquinat de ~3 m del pati de l'est (13).
- `0332704-davant`, `0332704-est`: murs blancs del pati de davant i de l'extrem est (11).
- `0332502-portal`: tàpia blanca amb portal de reixa negre (9).
- `0431705-carrer`: mur de maó de 2,8 m amb portal gris de garatge (18 ZA-P-2547).
- `0432828-pati`: mur de bloc ocre de 3,6 m amb remat vermell al voltant del pati (C. el Cristo).
- Calle Santibáñez, tàpies de banda i banda: 17 fitxes més del recorregut de Street View (vegeu
  `data/carrers/santibanez/notes.md`).

- C. Calzada, banda esquerra entrant per la C. Santibáñez (horts, 2026-12-09): `0032945-pedra`,
  `0032945-nord`, `placeta-calzada-vorada`, `0032953-carrer`, `0233152-carrer`, `0233151-carrer`,
  `0233150-carrer` i `0233149-carrer`, i la porteta de `0032944-carrer`. Recorregut, vegetació i
  taules de l'àrea de descans a `data/carrers/calzada/notes.md`.

- C. Calzada, banda dreta entrant per la C. Santibáñez (2026-12-09): `0132946-calzada` (vorada i
  malla de l'hort, amb porteta), `0132947-carrer` (mur de bloc i entrada oberta) i `0132947-mitgera`
  (maó). S'hi ha tret el cobert fals de 0132947 a `cases.yaml`. Notes a `data/carrers/calzada/notes.md`.

- `0530101-reixa`, `0530106-tanca`, `0530103-balustres`, `0530501-bloc`, `0530112-portal`:
  tancaments del tram sud de la C. el Cristo (reixa del 26, tanca de Casa Gracia, balustres,
  mur de bloc i portal de planxa).

Refinades el 2026-10-09 (quarta tanda: les fitxes que quedaven a mig fer, i el tram sud de la
C. el Cristo):

- Entrada oest: `002000100TM55D`, `002000200TM55D` i `002000300TM55D`.
- C. Santibáñez: `0132131TM6503S` (casa groga retirada).
- C. de la Iglesia i la cantonada amb la C. Calzada: `0232104TM6503S`, `0232103TM6503S`,
  `0232102TM6503S`, `0232101TM6503S`, `0333609TM6503S`, `0333610TM6503S` i `0333611TM6503S`.
  El tram sud de la Iglesia no té Street View: la fitxa surt de la foto del Cadastre.
- C. Viriato: `0332703TM6503S` (sense Street View).
- C. el Cristo, del 24 cap al sud-est: `0530102TM6503S` (salmó del 24), `0530101TM6503S` (maó
  del 26), `0530103TM6503S` (blanca de tres plantes), `0530104TM6503S` (nau miniplant),
  `0530106TM6503S` (Casa Gracia), `0530107TM6503S` (magatzem gris), `0530108TM6503S` (arcs),
  `0530111TM6503S` (blanca amb sòcol vermell), `0530112TM6503S` (groga), `0530501TM6503S`
  (frontó beix), `0530503TM6503S` (portal blau) i `0530507TM6503S` (blanca amb garatge de fusta).
- Placeta: `0432825TM6503S`. El Cadastre la marca declined; al Street View del 2024 és la casa
  emblanquinada amb el cos de tova i els portals de fusta.

Refinades el 2026-10-09 (cinquena tanda: el que quedava de la C. el Cristo, i les últimes de
Taburete, la Iglesia i Santibáñez):

- C. el Cristo, cap al sud-est: `0530504TM6502N` (beix i nau blanca), `0530506TM6502N` (pedra i
  balcó), `0630501TM6502N` (crema llarga), `0630502TM6502N` (mur de formigó), `0630504TM6502N`
  (portal blau), `0630505TM6502N` (mur blanc), `0630506TM6502N` (casa rosa), `0429498TM6502N`
  (torre de maó), `0331103TM6503S` (bungalou), `49130A50100371` (ocre amb frontó),
  `0531965TM6503S` (nova, porxo) i `0531998TM6503S` (ocre de 2016).
- Entre la placeta i Taburete: `0432823TM6503S` (portals), `0432831TM6503S` (crema, declined al
  Cadastre), `0432832TM6503S` (salmó), `0432833TM6503S` (portal verd), `0432835TM6503S` (tova),
  `0432836TM6503S` (mur de bloc) i `0432837TM6503S` (arc de reixa).
- Bar: `0432819TM6503S` (Llamas). Nau nova: `0432384TM6503S`.
- C. Santiago / Iglesia: `0333601TM6503S` (blanca) i `0333602TM6503S` (rosa).
- Nau de bloc: `0331111TM6503S`. C. Calzada: `0232106TM6503S` (portal de fusta i balcó).

- `0432818-cantonada`: tàpia de maó amb porta negra de capdamunt en punta al racó de la C. el Cristo, a
  l'esquerra de la casa crema (`0432817`): la vora sud de la parcel·la 0432818.
- `0432842-placeta`: mur blanc amb sòcol vermellós i portal de fusta a tocar del bar Llamas
  (`0432819`, refet el 2026-12-09: la façana del rètol és la cara oest, no la SE).
- `0331103-tanca`, `0432832-carrer`, `0432836-mur`, `0432833-mur`, `0432837-mur`, `0531998-portal`:
  tancaments d'aquesta tanda (gelosia del bungalou, mur de la casa salmó, portal verd, mur groc,
  mur de l'arc i portal de la casa de 2016).

La C. Santibáñez ja té model propi a totes les cases. Les genèriques que queden són a `ESTAT.md`.

Refinades el 2026-10-10 (Calle Viriato, les 10 que quedaven genèriques):

- `0332007TM6503S` (salmó, sòcol de pedra; garatge de planxa al sud), `0333608TM6503S`
  (blanca de la placeta, balcó i pedra), `0432811TM6503S` (beix de la C. Santiago),
  `0432812TM6503S` (cantonada, portal groc), `0432813TM6503S` (maó retirat, tanca de bloc),
  `0432814TM6503S` (blanca amb galeria i tendals), `0432815TM6503S` (salmó i garatge),
  `0432816TM6503S` (cobert entre arbres), `0432817TM6503S` (crema amb balcó) i
  `0432818TM6503S` (maó de 1998, portal marró).
- Tàpia: `0432813-tanca`.

Refinades el 2026-10-10 (C. Calzada, un tram seguit):

- `0232109TM6503S` (maó groc, portal verd), `0232110TM6503S` (crema de 2014, porxo i balcó),
  `0232111TM6503S` (emblanquinada, gelosia), `0233401TM6503S` (nau de maó i portal blau),
  `0233402TM6503S` (mur blanc amb sòcol rosa i frontó), `0233403TM6503S` (garatge beix),
  `0233404TM6503S` (ocre llarga, reixes), `0233405TM6503S` (tova i pedra),
  `0233701TM6503S` (baixos grocs, escala exterior) i `0233702TM6503S` (cobert ocre, portal blau).
- Tàpies: `0232110-carrer`, `0233402-carrer` i `0233401-carrer`.
- L'escala de `0233701` fa servir l'element nou `stairs` de la fitxa.

Refinades el 2026-10-10 (C. Santiago, el tram sud):

- `0333607TM6503S` (mur blanc, sòcol vermellós i portal blau), `0333606TM6503S` (groga,
  sòcol de pedra i balcó), `0432809TM6503S` (blanca amb balcó corregut), `0333605TM6503S`
  (grisa, persianes marrons), `0432807TM6503S` (cobert blanc, sòcol groc),
  `0333603TM6503S` (garatge ocre), `0432806TM6503S` (blanca, emmarcats grocs i teuladí),
  `0432805TM6503S` (el 10: reixa al carrer i garatge de xapa), `0432383TM6503S` (portal
  de xapa entre murs) i `0432804TM6503S` (portals blaus).
- Tàpia: `0432805-carrer`.

Refinades el 2026-10-10 (C. Santiago, el tram de la placeta cap a la C. Calzada):

- `0432803TM6503S` (mur blanc del revolt), `0432802TM6503S` (garatge beix), `0432801TM6503S`
  (garatge blanc amb frontó), `0333224TM6503S` (pati beix amb balcó), `49130A50107682`
  (nau beix del pati), `0333223TM6503S` (tova del pati), `0333221TM6503S` (maó i porta
  fosca), `0333219TM6503S` (cantonada crema, sòcol de pedra), `0333218TM6503S` (porta
  blanca amb graons) i `0334603TM6503S` (galeria i portal verd; el rètol diu C. Calzada).

Refinades el 2026-10-10 (C. Santiago, de la casa de maó cap a La Mullidora i el 56):

- `0333217TM6503S` (maó vist, sòcol de pedra), `0333216TM6503S` (blanca amb porticons
  marrons), `0334211TM6503S` (cantonada de pedra), `0334210TM6503S` (La Mullidora, el
  mateix carreu), `0334209TM6503S` (bloc groc i franja blanca), `0333214TM6503S`
  (blanca, sòcol gris i portal de xapa), `0333212TM6503S` (mur amb portal verd),
  `0334208TM6503S` (balcó i tendal al 46), `0333208TM6503S` (crema amb tanca de
  maó i reixa) i `0333207TM6503S` (galeria al pati i cos ocre al carrer).

## Atribucions

Ortofoto © IGN (CC BY 4.0) · © col·laboradors d'OpenStreetMap · Edificis, parcel·les i fotos de
façana © Dirección General del Catastro. Vegeu `docs/ATTRIBUTION.md`.
