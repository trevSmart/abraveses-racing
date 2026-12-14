# 0432818TM6503S — casa de maó de 1998

Anàlisi detallada el 2026-10-10.

## Fonts

- Foto de façana del Cadastre: `cadastre_facana.jpg`. Maó, portal marró, finestreta al damunt i balcó curt a l'altra cara.
- Street View, set. 2024, panell «1 Calle Santiago», només referència:
  - `streetview/2024-09_1-Calle-Santiago_rumb80.jpg`: el portal i la cantonada.
  - `streetview/2024-09_1-Calle-Santiago_rumb120.jpg`: les dues façanes, amb el balcó.
- Vista zenital: `satellit/google_satellit.jpg` i `ortofoto.png`. Una sola part, teulada de pendent baix.

## Volums

- **part1** (2 plantes, ràfec ~6,2 m): tot el volum. Teulada a quatre aigües, ràfec blanc, com a la foto i al panorama.

## Façanes

- **S** (8,74 m): portal marró d'una fulla ~2,5 × 2,3 m a t 0,32, i finestreta al pis (t 0,30, persiana abaixada). El sòcol de formigó fa ~0,4 m.
- **SO** (10,07 m): finestra a t 0,28 i una altra a t 0,62, amb balcó de t 0,48 a 0,78 (fondària ~0,75 m). Les t són una estimació del panorama de biaix, lligades a l'amplada cadastral.
- **N**: no es veu des de la placeta; cega.
- **E**: mitgera amb 0432817.

## Tàpies

- **2026-12-11** (`0432818-cantonada`): la punta sud de la parcel·la (el pati, entre la casa i
  0432817) arriba al carrer per la vora sud (4,9 m, de 260237,0 a 260241,9, N 4653003,4), arran de la
  façana de 0432817. Hi ha una tàpia de maó clar d'~1,8 m amb un sòcol arrebossat clar d'~0,3 m i una
  porta negra de dues fulles d'~2,05 m, centrada a ~260239,7: els costats a ~1,6 m i el capdamunt en
  punta, ~0,15 m més amunt. Hi ha ~1,1 m de mur a cada banda. Mesures de Street View set. 2024, panell
  6VmA2GsCF7bBZM9L4Q3tTw (7 C. el Cristo), rumb 337, amb la porta d'alumini de 0432817 (~2,2 m) de
  referència.

## Dubtes i decisions

- El 2024 coincideix amb la foto del Cadastre (portal, maó, balcó, ràfec blanc).
- `extra_roofs: false`.

## Correccions de l'usuari

- 2026-12-11: al racó buit (cotxe a E 260243, N 4652978, rumb 354) hi falta la tàpia de maó amb la
  porta negra de capdamunt triangular → `0432818-cantonada`. El terra del racó portava l'ortofoto:
  `plazas.py` hi veia un cobert (l'ombra de davant la casa crema) que el poble ja no feia, per
  `extra_roofs: false`. Ara les places fan servir el mateix filtre (`drop_clean_roofs`).
