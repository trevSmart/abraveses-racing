# Voreres de la Calle Santibáñez

Fet el 2026-12-07. Recorregut de Street View (set. 2024) d'oest a est, una parada cada ~25 m sobre
l'eix de l'OSM, mirant carrer avall amb el panell inclinat cap a terra per veure totes dues
voreres. Les captures són a `streetview/voreres_vNN_E<est>_rumb<R>.jpg` (només referència; fora del
git). La fitxa és a `tools/mapgen/sidewalks.yaml`.

| Parada | E (UTM) | Panell | Nord | Sud |
|---|---|---|---|---|
| v01 | 259839 | ZA-P-2547 | camí de terra, sense vorera | bionda, sense vorera |
| v02 | 259862 | ZA-P-2547 | pont, sense vorera | pont, sense vorera |
| v03 | 259886 | 7463 C. Santibáñez | formigó ~1,3–1,5 m, vorada; graons de la casa a sobre | formigó ~1,5 m, vorada |
| v04 | 259911 | 7463 C. Santibáñez | formigó ~1,2 m | formigó ~1,3 m (garatge granat) |
| v05 | 259936 | 7742 C. Santibáñez | ~1,0 m | ~1,5 m |
| v06 | 259960 | 7742 C. Santibáñez | ~1,2 m | ~0,8 m arran de la paret blanca; pas de vianants davant |
| v07 | 259984 | 19 C. Santibáñez | cruïlla amb la C. Calzada | ~1,5 m davant els portals |
| v08, v08b | 260008 | 7735 ZA-P-2547 | ~1,2 m amb vorada baixa davant l'hort | ~1,2 m |
| v09 | 260030 | 15 ZA-P-2547 | ~1,0 m | ~1,8 m davant el mur de pedra del 15 |
| v10 | 260053 | 15 ZA-P-2547 | ~0,8 m | ~1,4 m |
| v11 | 260077 | 7728 C. Santibáñez | ~1,0 m | ~1,2 m davant el camp de blat de moro |
| v12 | 260116 | 7725 C. Santibáñez | ~1,5 m (rampes de garatge) | ~1,2 m davant els portals verds |
| v13 | 260151 | 11 C. Santibáñez | ~0,9 m | ~0,8 m |
| v14 | 260198 | 4 C. Santibáñez | ~1,1 m | ~1,1 m |
| v15 | 260222 | 1 C. Santibáñez | ~1,5 m (marquesina del bus) | **sense vorera**: l'asfalt arriba a la casa blanca, terra al peu |

- Vorera de formigó llis, gris càlid; la vorada és una mica més clara i fa uns 12–15 cm.
- L'amplada surt de comparar amb un carril (~3 m) i amb les portes (~0,9 m). És aproximada: al
  joc, la vorera no pot passar de l'espai que deixen les parcel·les.

## Com queda al joc

- El tram modelat va del pont (E 259878) a la cruïlla amb la C. el Cristo (E 260243).
- Entre les parcel·les del Cadastre la C. Santibáñez fa de 4,8 a 8 m, menys que a la realitat.
  Fins al 2026-12-09, on no hi cabia tot, les voreres s'aprimaven i la calçada es quedava en 4,4 m
  (`min_road_m`): amb prou feines hi passaven dos cotxes.
- Des del 2026-12-09, la fitxa porta `road_m: 5.6`. A l'ortofoto, a E 259922 i a E 260014, hi ha ~5,5 m
  d'asfalt entre les línies de vora i ~8–8,5 m de paret a paret. Les façanes es fan enrere fins a
  1,5 m (E 259917), i la calçada fa de 5,7 a 6,8 m amb les voreres senceres.
- L'eix de l'OSM no va centrat: entre E 260080 i 260120 passa a 1 m de les parcel·les del sud. La
  calçada es desplaça cap al nord i la vorera sud cobreix part de la calçada de l'OSM.
- Les parcel·les que entren a fons a la calçada de l'OSM (el camp del sud, E 260080–260120) no
  són on queda la tàpia: `walls.py` l'enretira a la vora de la calçada, i la vorera hi arriba.

Captures del joc amb les voreres, des de les mateixes parades que Street View:
`joc/voreres_v03_E259886_rumb97.jpg`, `joc/voreres_v12_E260116_rumb97.jpg` i
`joc/voreres_v14_E260198_rumb108.jpg`.

## Pendent

- Els passos de vianants (E ~259990 i E ~260232) no hi són.
- Les voreres no giren les cantonades de les cruïlles: s'acaben on comença el carrer lateral.
