# 0431702TM6503S — casa de pis de maó amb balcó corregut (6 C. El Cristo)

Fitxa: `tools/mapgen/cases.yaml` · dades i enllaços de Street View: `expedient.txt`.
Fitxa feta el 2026-10-08.

## Fonts consultades

- Foto de façana del Cadastre: `cadastre_facana.jpg`. Planta baixa groga amb aplacat de pedra i portes blanques; pis de maó amb balcó corregut i ràfec vermell.
- Street View, set. 2024 (només referència visual; cap píxel al model):
  - `streetview/2024-09_6-C-El-Cristo_rumb230.jpg`: (de 0431701) façana NE, meitat nord-oest.
- Vista zenital: `satellit/google_satellit.jpg` (https://www.google.com/maps/@41.99215,-5.89456,92m/data=!3m1!1e3). 

## Façanes

- **part3, NE** (12,2 m, 2 plantes, ràfec ~5,8 m, t = 0 al sud-est): baixa groga (porta blanca t 0,1, finestres t 0,32 / 0,52 / 0,7, porta doble blanca t 0,9); pis de maó amb finestres a t 0,14 / 0,32 / 0,5 / 0,66 i porta de balcó a t 0,84; balcó corregut de 0,8 m i ràfec vermell.

## Dubtes i decisions

- El maó del pis i l'arrebossat groc de baix es fan amb `wall` de maó i `cladding` groc de 3 m; el sòcol de pedra no hi cap.
- part1 i part2 (coberts) com sempre.

## Anàlisi detallada (2026-10-09, skill casa-a-mida)

- Fonts noves: `streetview/2024-09_8-Calle-El-Cristo_rumb250.jpg` i `2024-09_10-Calle-El-Cristo_rumb330.jpg`.
- **Nou**: la planta baixa porta un sòcol de pedra de 0,9 m sota l'arrebossat crema. Ara es fa amb `cladding` per capes (pedra i arrebossat fins a 3 m), i el pis és de maó.

## Correccions de l'usuari

- Cap, de moment.

## Correccions de l'usuari (2026-12-08)

- La fitxa era a la **part3** (cobert de 6 m² del darrere) i la casa (part1, façana NE de 12,2 m)
  sortia genèrica, grisa i amb el frontó al carrer. Ara la fitxa és a la part1.
- Pis de maó amb balcó corregut de ferro i ràfec vermell; planta baixa crema amb sòcol de pedra.
  Finestres del pis d'alumini marró (`frame` per obertura) i les de baix blanques. Testera N cega,
  arrebossada (es veu per damunt del portal).
