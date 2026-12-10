# 0232302TM6503S — casa crema en L amb pati, terrassa i garatge (12 C. Santibáñez)

Fitxa: `tools/mapgen/cases.yaml` · tàpia: `tools/mapgen/walls.yaml` (`0232302-carrer`) ·
dades i enllaços de Street View: `expedient.txt`.
Fitxa feta el 2026-10-08; refeta el mateix dia (la primera versió només modelava la façana del
carrer i deixava la resta de la casa genèrica).

## Fonts consultades

- Foto de façana del Cadastre: `cadastre_facana.jpg`. Cantonada sud-est: façana sud amb porta de fusta i finestra enreixada, ràfec ample, xemeneia al fons; a la dreta el passatge est.
- Street View, set. 2024 (només referència visual; cap píxel al model):
  - `streetview/2024-09_12-C-Santibanez_rumb15.jpg`: panell «12 C. Santibáñez», viewpoint 41.9924458,-5.8958315, rumb 15. Façana sud de cara; a l'esquerra, la tàpia i el porxo de la terrassa.
  - `streetview/2024-09_12-C-Santibanez_rumb330.jpg`: mateix panell, rumb 330. Tàpia de cara a l'oest fins al portal.
  - `streetview/2024-09_13-C-Santibanez_rumb320.jpg`: panell «13 C. Santibáñez», viewpoint 41.9924314,-5.8957127, rumb 320. Cantonada SE: teulada a quatre aigües i xemeneia.
  - `streetview/2024-09_14-C-Santibanez_rumb28.jpg`, `_rumb60.jpg`: panell «14 C. Santibáñez», viewpoint 41.9924561,-5.8959525 (l'enllaç el va passar l'usuari). Per damunt de la tàpia: la terrassa en L del pis de dalt, amb ampit, sota el ràfec.
  - `streetview/2024-09_14-C-Santibanez_rumb345.jpg`, `_rumb15.jpg`: mateix panell. El portal de fusta de dues fulles amb teuladí i, per damunt, l'ampit del terrat del garatge, més baix que el de la terrassa de l'ala.
  - `streetview/2024-09_14-C-Santibanez_rumb2.jpg`, `_rumb27.jpg`: panell «14 C. Santibáñez» (pano MN11iBI0gmqwFp1wSvacvw), viewpoint 41.9924561,-5.8959525 (captures de l'usuari, 2026-12-10). El portal de cara i la tàpia de biaix: claus, escaires, postigo, bústies, aplacat i teula àrab.
  - `streetview/2024-09_12-C-Santibanez_rumb334.jpg`: panell «12 C. Santibáñez» (pano UgiqU5BVhSFn_6Flu0h0Gw), viewpoint 41.9924458,-5.8958315 (de l'usuari). La tàpia i la porta de la casa, de biaix des de l'est.
- Vista zenital: `satellit/google_satellit.jpg` (https://www.google.com/maps/@41.99245,-5.89575,92m/data=!3m1!1e3) i `ortofoto.png`.
- Correccions de l'usuari, des del joc: la part1 (el garatge) està unida a la casa i a dalt és un terrat; té una porta de garatge en línia amb el portal de la tàpia.

## Volums

- **part2** (2 plantes, ràfec a ~5,9 m): planta en L. El cos del carrer (5,2 m de façana sud) i l'ala oest, enretirada ~5,5 m darrere el pati. Teulada a quatre aigües per ales (`wings`): carener N-S al cos del carrer i ala E-O, amb aiguafons al racó.
- **Terrassa del pis de dalt** (`loggia`): en L, al racó del pati. Ocupa tota la façana sud de l'ala (t 0,06–1) i el costat oest del cos del carrer fins a ~1 m de la cantonada (t 0–0,82). Fondària 1,2 m (estimada), ampit d'1,0 m, i el ràfec de 0,8 m fa de porxo. Al fons, finestres amb persiana i una porta amb fanal.
- **part1** (1 planta): garatge del pati. Al Cadastre queda separat de l'ala per un buit de ~3,5 m, i és així: el buit és pati, sense construcció (correcció de l'usuari del 2026-12-10; abans s'unia amb `join: [part2]`). Terrat a 3,0 m, amb ampit d'1,0 m. Porta de garatge de dues fulles a la façana SO, davant del portal; la cara E, que dona al pati, cega.

## Façanes

- **S** (part2, 5,2 m), refeta el 2026-12-10: crema `[222, 212, 192]`, aplacat de lloses irregulars (`flagstone`: gres ocre, pedra rovellada i pissarra, junta clara) fins a ~0,8 m, amb el capdamunt de llosa en llosa.
  - Porta de fusta clara de plafons (2 columnes; a baix un plafó alt, a dalt tres files petites) a t 0,13, just a tocar de la tàpia (foto 3 i Cadastre: el muntant esquerre és a ~0,2 m de la cantonada), 0,9 × 2,1 m sobre un graó de pedra de 0,15 m; pany a l'esquerra; sense marc blanc.
  - Finestra de baix amb reixa de ferro, sense persiana, a t 0,67, 0,95 × 1,5 m, ampit 1,15 (Cadastre: 58 × 99 px a 60 px/m).
  - Finestra de dalt a t 0,40, 0,75 × 1,25 m, persiana gairebé baixada (Cadastre).
- **E** (10,5 m, al passatge): finestreta enreixada (sense persiana) a la cantonada del carrer (t 0,12) i una finestra de dalt (t 0,45), de la foto del Cadastre.
- **Façanes del pati** (S de l'ala, `nth: 2`; O del cos del carrer): la planta baixa queda darrere la tàpia i no es veu; les obertures de baix són suposades.

## Tàpia del pati (`walls.yaml`, `0232302-carrer`)

- Tota la vora de la parcel·la al carrer (11 m), de la casa veïna `0232301` fins a la cantonada de la casa.
- Mur de 2,0 m (la porta de la casa, de 2,1 m, en dona l'escala) més l'albardilla de teula àrab (~0,22 m; `style: arabic`, cobertores de través amb el cap rodó per fora). Arrebossat crema, sòcol d'aplacat irregular de ~0,6 m (foto de cara: 0,64 m a l'esquerra del portal, 0,5–0,55 a la dreta; foto 3: 0,66 m a tocar de la casa). Cable negre de la llum sota l'albardilla.
- Portal de fusta vella de dues fulles iguals a la punta oest, 2,0 × 2,05 m (foto de cara, rumb 2: 365 × 368 px, 180 px/m), centrat a 260125.22, 4652999.38 (0,75 m de mur fins a la punta oest). Posts verticals, claus de cap gros en files cada ~0,3 m, escaires de ferro a les cantonades de cada fulla, regalims foscos i postigo de ~0,62 × 1,5 m a la fulla de l'est (centre 260125.60, 4652999.31). Llinda crema de ~0,18 m i teuladí de teula àrab (~0,33 m) que passa ~0,6 m per cada costat.
- Al pilar de l'esquerra del portal, dues bústies: una de fusta (0,17 × 0,3 m, a 1,17 m) i una de vermella sota (0,21 × 0,33 m, a 0,85 m) (`fixtures`).

## Dubtes i decisions

- La fondària de la terrassa (1,2 m) i on s'acaba al costat oest del cos del carrer són estimacions fetes a partir de les fotos de biaix.
- L'ortofoto detectava un cobert dins del pati (l'ombra de la tàpia i un arbret). La fitxa porta `extra_roofs: false` perquè no surti.
- No s'han fet: l'arbret del pati, els baixants i cables de la façana, i el dibuix de volutes de la reixa (es fa de barrots rectes).
- La paret alta amb el capdamunt inclinat que es veu per damunt del portal és de la casa veïna (`0232301`), no d'aquesta.

## Correccions de l'usuari

- 2026-10-08: el garatge és a tocar de la casa i té terrat; la porta de garatge, davant del portal.
- 2026-12-10: la franja entre el garatge i l'ala oest no té construcció (és pati): fora el `join`. Va demanar molt més detall a la façana del carrer (captures del 12 i el 14 C. Santibáñez).
