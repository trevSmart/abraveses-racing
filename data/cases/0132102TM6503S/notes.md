# 0132102TM6503S — casa B, granat (Calle Santibáñez, costat sud, davant de la casa A)

Fitxa: `tools/mapgen/cases.yaml` · tàpia: `tools/mapgen/walls.yaml` (`0132102-oest`) · dades i
enllaços de Street View: `expedient.txt`.
Primera fitxa el 2026-10-08; anàlisi detallada (skill `casa-a-mida`) el 2026-10-09.

## Fonts consultades

- Foto de façana del Cadastre: `cadastre_facana.jpg` (d'estiu i de cara).
- Street View, set. 2024 (només referència visual):
  - `streetview/2024-09_7742-ZA-P-2547_rumb200.jpg`: façana N de cara. **Captura clau**.
  - `streetview/2024-09_7463-ZA-P-2547_rumb102.jpg`, `…_rumb130.jpg` i `…_rumb70.jpg`: des de
    l'oest, l'annex amb el garatge, la teulada d'una aigua i el mur granat del costat.
  - `streetview/2024-09_7742-ZA-P-2547-est_rumb280.jpg`: frontó de l'est, cec.
- Vista zenital: `satellit/google_satellit.jpg`
  (https://www.google.com/maps/@41.992567,-5.898425,42m/data=!3m1!1e3).
- Correccions de l'usuari: cap encara.

## Volums

- **part2** (10,8 × 7,7 m, 2 plantes): granat amb emmarcats crema gruixuts, sòcol ocre; dues
  aigües, carener E-O.
- **part1** (annex de l'oest, 6,3 × 8,4 m): **teulada d'una aigua** que baixa cap al carrer (N) i
  puja cap al sud (la fitxa vella la feia a dues aigües); xemeneia de barret.

## Façanes

- **part2 N** (10,8 m): planta baixa amb finestres a t 0,16 i 0,73 i porta de fusta amb 3 graons
  de terracota a t 0,4; pis amb finestres a t 0,17 / 0,39 / 0,73 (sense canvis, confirmades).
- **part2 E**: frontó cec (abans hi sortien finestres generades).
- **part2 O**: finestreta al frontó, per damunt de l'annex.
- **part1 N** (6,3 m): cega.
- **part1 O** (8,36 m): porta de garatge blanca a **t 0,45** (abans 0,68). A rumb 130 la cantonada
  N és a 520 px i el garatge a 600–670 px; a rumb 102, a 620 i 750–870 px.

## Tàpies

- `0132102-oest`: mur arrebossat de granat de ~2,3 m amb sòcol ocre, a continuació de l'annex cap
  al sud (6,9 m de la vora oest). La fitxa vella hi posava un muret de formigó de 0,75 m: aquell
  muret és de la parcel·la veïna de l'oest.

## Dubtes i decisions

- L'alçada del mur granat surt de comparar-lo amb la porta del garatge (2,25 m) i amb una correcció
  de perspectiva; pot variar ±0,3 m.

## Correccions de l'usuari (2026-12-08)

- El color de la façana sortia massa vermell al joc: `wall` passa de [198, 96, 108] a [182, 124, 118]
  (rosa apagat; a SV 2024, panell k1thrKTEdYs98H4maZWU2w rumb 94, la façana dona ~(170, 107, 97) a l'ombra).
