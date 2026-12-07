# Voreres de Sitrama de Tera

Fet el 2026-12-07. Recorregut de Street View (set. 2024): una parada cada ~40 m de cada carrer
(`pNNN` són les parades de `tmp/parades.json`), mirant carrer avall amb el panell inclinat cap a
terra. Captures a `streetview/voreres_pNNN_<carrer>.jpg` (només referència; fora del git). Fitxes a
`tools/mapgen/sidewalks.yaml`.

**Cap carrer del poble té vorera**: l'asfalt o el formigó arriba a les façanes i les tàpies, i hi ha
terra davant dels horts i dels camps. Les voreres només són a trams de la N-525.

| Carrer | Parades | Què hi ha |
|---|---|---|
| N-525 (C. Bena Mombuey) | p56–p69 | Carretera amb vorals de terra. Vorera de formigó amb vorada al nord, E 259715–259770 (~1,5 m) i E 259380–259545 (~1,8 m), i al sud, E 259405–259545 (~1,2 m). p67: esplanada de formigó a nivell. |
| C. Real | p16–p28 | Sense vorera. Voral de terra davant dels horts (p16). p28 sense Street View. |
| C. Larga | p08, p11, p14 | Sense vorera; a trams, una franja de formigó més clar arran de casa (~0,6 m, a nivell). |
| C. Las Paneras | p30, p33, p36 | Sense vorera. Placeta a la cruïlla amb la C. La Iglesia. |
| C. Álamo | p51, p53 | Sense vorera; terra davant del camp. |
| C. Callejina | p71, p73 | Sense vorera; terra davant d'alguna casa. |
| C. La Iglesia, Travesía Baja | p76, p83 | Sense vorera; placeta pavimentada. |
| Travesía Alta | p55 | Sense vorera. |
| C. Valdelatorre, C. Caño, C. Las Bodegas | — | Sense Street View. A la vista de satèl·lit (`streetview/satellit_caño_valdelatorre_bodegas.jpg`), pavimentats i sense voreres. |

Captures del joc: `joc/voreres_c-real_E259677.jpg` i `joc/voreres_n-525_E259534.jpg`.

## Pendent

- La franja de formigó clar arran de casa de la C. Larga no s'ha modelat (és a nivell).
- N-525, nord de E ~259534: l'esplanada davant de les cases queda massa lluny de l'eix i hi surt el terreny (a Street View, vorera de ~2 m).
