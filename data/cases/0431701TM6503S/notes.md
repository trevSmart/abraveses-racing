# 0431701TM6503S — casa groga d'una planta amb aplacat de pedra (6 C. El Cristo)

Fitxa: `tools/mapgen/cases.yaml` · dades i enllaços de Street View: `expedient.txt`.
Fitxa feta el 2026-10-08.

## Fonts consultades

- Foto de façana del Cadastre: `cadastre_facana.jpg`. Casa groga d'una planta amb porta de fusta, finestra enreixada, cantonades de pedra.
- Street View, set. 2024 (només referència visual; cap píxel al model):
  - `streetview/2024-09_6-C-El-Cristo_rumb230.jpg`: panell «6 Calle El Cristo», viewpoint 41.9919496,-5.894433, rumb 230: façana SE de cara, porta grisa del pati (part2) i 0431702.
- Vista zenital: `satellit/google_satellit.jpg` (https://www.google.com/maps/@41.99215,-5.89456,92m/data=!3m1!1e3). 

## Façanes

- **part1, SE** (8,7 m, 1 planta, ~3,3 m, t = 0 al sud-oest): groc, aplacat de pedra de 0,8 m. Porta de fusta t 0,23; finestra enreixada d'1,6 m t 0,5.
- **part1, E** (5,5 m): finestra enreixada al mig.
- **part2, E** (3,5 m): porta grisa del pati d'1,3 m.

## Dubtes i decisions

- El Cadastre diu dues plantes a part1; a les fotos se'n veu una (amb golfa). Es fa d'una.
- La façana N (al pati de 0332508) no es veu: finestres generades.

## Anàlisi detallada (2026-10-09, skill casa-a-mida)

- Fonts noves: `streetview/2024-09_8-Calle-El-Cristo_rumb250.jpg` (panell «8 Calle El Cristo», 41.9918988,-5.894405).
- El garatge gris i la porta de fusta amb el sòcol de pedra quadren amb la fitxa. No hi ha canvis.

## Correccions de l'usuari

- Cap, de moment.

## Correccions de l'usuari (2026-12-08)

- «La sèrie de finques de la vorera dreta no s'assemblen res amb les reals» (SV KaKdKCD5JTN33V9_UEz-mQ, rumb 171).
- La façana del carrer és la **NE** (5,55 m, t = 0 al sud), no la SE (que dona al pati del portal).
  Casa groga d'una planta (ràfec 3,1 m; el Cadastre en diu 2): sòcol de pedra de 0,9 m i cantoneres
  de pedra, porta de fusta a t 0,24 i finestra amb reixa a t 0,64 (`grille`, element nou).
  Teulada a quatre aigües per ales (`wings`): sobre el rectangle mínim sobresortia cap al carrer.
- Entre aquesta casa i la de maó (0431702) hi ha un portal de planxa gris de dues fulles sota un
  teuladí (`walls.yaml`, `0431701-portal`, 2,5 m d'alt amb teula).
