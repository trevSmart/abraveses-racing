# 0431703TM6503S — cos groc d'una planta amb emmarcats de maó (14 C. el Cristo)

Fitxa: `tools/mapgen/cases.yaml` · dades i enllaços de
Street View: `expedient.txt`. Anàlisi detallada feta el 2026-10-09 amb la skill casa-a-mida.

Cadastre: 1900 · residencial · 344 m² · part1 2 pl., part2 1 pl., part3.

## Fonts consultades

- Foto de façana del Cadastre: `cadastre_facana.jpg` (data no indicada).
- Street View, set. 2024 (només referència visual; cap píxel al model):
  - `streetview/2024-09_10-Calle-El-Cristo_rumb150.jpg`: panell «10 Calle El Cristo», rumb 150.
  - `streetview/2024-09_10-Calle-El-Cristo_rumb240.jpg`: panell «10 Calle El Cristo», rumb 240.
- Vista zenital: `satellit/google_satellit.jpg` (https://www.google.com/maps/@41.99168,-5.89400,89m/data=!3m1!1e3) i `ortofoto.png`.
- Joc: `joc_NE.jpg` (després de regenerar el món).

## Volums

- **part2** (1 planta, ràfec a 3,4 m): el cos groc del carrer, teulada a dues aigües amb el
  carener paral·lel al carrer.
- **part1** i **part3**: cossos del darrere, sense fitxa (no es veuen des del carrer).

## Façanes

- **NE, part2** (al carrer): groc `[228, 190, 80]`, sòcol de pedra de 0,9 m. Emmarcats de maó
  a escacs (`frame_w` 0,18).
  - Portal de fusta de dues fulles (2,6 × 2,5 m) a t 0,13.
  - Finestres de 0,9 × 1,1 m a t 0,36 i 0,64, i una de 1,1 m a t 0,82, totes amb la persiana gairebé
    abaixada.
  - Porta blanca amb dos graons a t 0,5.
  - Mesures: amb la porta (2,0 m) com a referència i la llargada cadastral de la façana.

## Dubtes i decisions

- Les captures són de biaix: les `t` tenen un error d'uns ±0,05.

## Correccions de l'usuari

- Cap, de moment.

## Correccions de l'usuari (2026-12-08)

- Groc més viu [226, 178, 58] (SV fVj5HxEtcXmVFeQYjYM72Q rumb 256, el «14») i cornisa de maons a
  sardinell sota el ràfec (`bands`).
