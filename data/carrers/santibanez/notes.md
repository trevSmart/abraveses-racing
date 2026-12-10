# Recorregut de tàpies de la Calle Santibáñez

Fet el 2026-10-08. El cotxe del joc i el panorama de Street View es posen al mateix punt i amb el
mateix rumb, de l'oest a l'est (`tmp/ruta_tapies.py` dona les parades). Captures:

- `streetview/pNN*.jpg`: Street View, set. 2024 (només referència; fora del git).
- `joc/pNN_<E>_rumb<R>.jpg`: el joc abans de les fitxes; `joc/pNN_despres.jpg`, després.

Les fitxes són a `tools/mapgen/walls.yaml`. La llargada és la vora cadastral i l'alçada surt de
comparar amb una porta (~2,1 m) o amb la vorera.

| Parada | Panell | Costat | Què hi ha | Fitxa |
|---|---|---|---|---|
| p01 | 7463 ZA-P-2547 | sud | bloc ~1,05 m, gira al camí de l'oest | `santibanez-sud-entrada(-2, -3)` |
| p02 | 7463 ZA-P-2547 | nord | muret de bloc ~0,8 m davant l'hort | `0032940-carrer` |
| p03 | 7742 ZA-P-2547 | nord | bloc i maó ~2,0 m, porta, bloc 1,1 m amb malla verda | `0032941-maó`, `0032941-baix` |
| p04 | 7742 C. Santibáñez | nord | muret de bloc ~0,8 m amb porteta verda | `0032942-carrer` |
| p04-p06 | | sud | bloc ~1,2 m amb reixa/malla verda (casa groga) | `0132131-carrer` (+ `rail_m`) |
| p05 | 7736 ZA-P-2547 | nord | muret de bloc ~0,8 m | `0032944-carrer` |
| p05-p07 | 7748 / 18 C. Santibáñez | nord | bloc ~1,0 m llarg davant el camp | `0132946-carrer`, `0132948-carrer` |
| p07 | 18 C. Santibáñez | sud | bloc ~1,0 m amb pilars i porta | `0132130-carrer` |
| p08 | 7728 ZA-P-2547 | sud | bloc ~1,1 m davant el blat de moro | `0132129-carrer`, `0331128-carrer` |
| p10 | 7725 C. Santibáñez | sud | bloc ~1,1 m amb portes de reixa verda | `0331124…0331127-carrer` |

## Sense fitxa i per què

- Nord, de E 260090 a E 260240: les façanes de les cases donen directament al carrer; els murs
  que hi ha ja eren fitxes (`0332504-carrer`, `0332001-carrer`).
- `0332006` i `0332005` (p09): garatges amb porta al carrer, no tàpies.
- `0332004` (p09): sòcol de pedra ~0,9 m i bloc al damunt fins a ~1,5 m, però la parcel·la encara
  té la casa en ruïna del Cadastre i el mur hi quedaria tallat. Pendent.

## Dubtes

- Al joc, alguns murs queden 2-3 m més enrere de la vorera que a la foto: segueixen la vora
  cadastral, i el carrer del joc és més estret que el real.
- `0132129` i `0331128` comparteixen un camí al sud; aquelles vores no es veuen des del carrer i
  no tenen mur a la fitxa (`near` només amb la vora del carrer).
- El camp del sud (`0331128` a `0331124`) té la vora nord dins la calçada de l'OSM, i el mur
  quedava al mig de la carretera. `resolve_wall_specs` l'enretira cap al camp fins a deixar-la.

## Correccions de l'usuari (2026-12-10): portals del camp del sud i contenidor

Davant del blat de moro (E 260097–260112, costat sud), el mur de bloc no tenia portals. Ara n'hi ha
tres (SV sfabp0SFC… rumbs 196 i 102, 893Zgb0I… rumb 102):

- `0331127-carrer`: portal de reixa rovellada (marró) de dues fulles, ~2,1 × 1,45 m, entre pilars
  de bloc d'~1,6 m.
- `0331126-carrer`: portal baix de reixa d'un blau molt gastat, ~2,9 m, amb planxa a baix i el
  capdamunt en punta (`peak_m`, element nou de `gates`).
- `0331125-carrer`: porteta baixa de reixa verda, ~1,2 m.

La reixa verda que hi havia per damunt del mur a `0331127` i `0331125` no existeix: eren aquests
portals. Les posicions són sobre el mur del joc, que el corredor del carrer (`road_m`) enretira
~3,5 m de la vora cadastral, i el repartiment segueix les parcel·les estretes (un portal per
parcel·la); el lloc exacte dins cada parcel·la és aproximat.

El contenidor d'escombraries verd és a `street_props.yaml` (`kind: bin`, element nou), arrambat al
mur entre el portal marró i el blau. Captura: `joc/portals_camp_sud_2026-12-10.jpg`.

Ajust del mateix dia: el contenidor és més petit (~800 l, 1,24 × 0,76 m) i toca el mur, perquè no
quedi a prop de la calçada. Al seu costat oest, davant el pilar del portal marró, hi ha el **mirall
doble de cruïlla** (`kind: mirror`, element nou): pal blanc i dos miralls rodons mirant al NNO i al
NNE, per als que surten de la C. Rinconada de Santibáñez, que hi desemboca just al davant.

La via que l'OSM diu «Calle La Rinconada» es diu **Calle Rinconada de Santibáñez**: el joc la
mostra amb aquest nom (`street_names` a `config.yaml`). Les fitxes de `sidewalks.yaml` encara la
busquen pel nom de l'OSM.
- Correcció de l'usuari (2026-12-10): els dos miralls es tocaven. Ara el pal es bifurca en Y a
  ~2,0 m, amb un braç cap a cada costat, i cada mirall va a la punta del seu braç, separats ~12 cm.
- Materials (2026-12-10): el contenidor porta plàstic satinat amb ratllades i brutícia (`plasticDetail`
  de `web/src/textures.ts`, material `bin`), i la cara dels miralls és una malla pròpia
  (`prop_mirror_glass`) de metall polit que reflecteix l'entorn; pal i marc, planxa pintada.
- Hort de darrere els tres portals (0331127, 0331126 i 0331125), com el de 0132946: tomaqueres amb
  canya a tocar del portal marró, feixes de patateres, files clares amb clarianes a la franja del
  portal blau, herbots al peu del mur i dos fruiters al fons (`vegetation_map.json`). Captura:
  `joc/hort_contenidor_mirall_2026-12-10.jpg`.
