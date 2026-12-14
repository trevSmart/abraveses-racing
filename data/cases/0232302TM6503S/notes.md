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
- **part1** (1 planta): garatge del pati amb terrat a 3,0 m. Del Cadastre, més una franja estreta (~1,4 m) al fons nord del buit que l'uneix amb l'ala oest: el terrat fa L i arriba a una porta del pis de l'ala (`outline` propi i `touch: [part2]`, sense ampit on toca l'ala). La resta del buit és pati (correccions de l'usuari del 2026-12-10). Porta de garatge de dues fulles a la façana SO, davant del portal; les cares que donen al pati, cegues.
- **Porxo de la planta baixa** (`loggia` de planta 0, `sides: closed`): franja d'1,2 m al llarg de la façana oest del cos del carrer, de la façana del carrer fins al pati. La porta petita del carrer (t 0,13 de la façana S) hi dona: s'entra sota el terra de la terrassa del pis i es surt a l'extrem est del pati (correcció de l'usuari). A la paret del fons, la finestra que abans era a la façana.
- **Pati**: enllosat de pedres irregulars amb junta de ciment (`paving`, foto de l'usuari des de la terrassa).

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
- Afegits el 2026-12-10, a petició de l'usuari: l'arbret del pati (frondosa jove i prima, ~4,5 m, a 260133.3, 4653001.2, a `vegetation_map.json`), el baixant fosc i el cable de la llum de la cantonada de la tàpia (cable sota el ràfec de les façanes S i E), el baixant gris de la punta oest de l'ala i la reixa de forja amb volutes (`grille_style: scroll`) a les dues finestres enreixades. La posició de l'arbre i el traçat del cable surten de les fotos de biaix: aproximats.
- La paret alta amb el capdamunt inclinat que es veu per damunt del portal és de la casa veïna (`0232301`), no d'aquesta.

## Correccions de l'usuari

- 2026-10-08: el garatge és a tocar de la casa i té terrat; la porta de garatge, davant del portal.
- 2026-12-10: la franja entre el garatge i l'ala oest no té construcció (és pati): fora el `join`. Va demanar molt més detall a la façana del carrer (captures del 12 i el 14 C. Santibáñez).
- 2026-12-10: sí que hi ha una franja estreta al fons que uneix garatge i ala, amb el terrat en L fins al pis de l'ala; el pati és enllosat; la porta petita dona a un porxo sota la terrassa, que porta al pati.

## Canvis del 2026-12-11 (revisió amb l'usuari al joc)

- Garatge (part1) més gran que al Cadastre: la façana de la porta és ~2,5 m més a prop de la tàpia i
  gairebé paral·lela a ella; porta de quatre fulles de lames horitzontals de fusta, en línia amb el
  portal i del color de les portes del carrer. La franja del fons l'uneix amb l'ala: el terrat fa L i
  arriba a la porta del pis de l'ala (O, segona). El camí de l'OSM de darrere retallava la franja:
  una part amb `outline` ja no s'enretira de les vies.
- Porta petita del carrer: t 0,19, de fusta vella claveteada com el portal (fusta clara
  `[182, 132, 82]`, la mateixa que el portal). Dona al porxo de la planta baixa (1,5 m de fons).
- Bústia: només la verda, molt gastada.
- Tàpia del carrer: 2,3 m (una mica més alta que la porta), i arriba a tocar la cantonada de la casa
  (`reach_house`). Paret alta de partió a l'oest (`0232302-oest`, 4,9 m, estimada): abans es creia de
  la casa veïna.
- Pati: pedres arrodonides, molt ciment entre elles, clares i de poc contrast (foto de l'usuari).
- Finestres de la façana del carrer, de SV rumb 15 i la foto del Cadastre: la de dalt petita i alta
  (0,72 × 0,95 m, t 0,45, persiana tancada), la de baix de 0,85 × 1,4 m a t 0,72 amb la persiana
  blanca abaixada darrere la reixa de forja grisa fosca. Marcs i persianes blanc trencat.
- El ràfec (frontal i plafó) segueix el cantell de la teulada a trossos: les dues ales tenen pendents
  diferents i el cantell no és a la mateixa alçada a tot el contorn.
- Totes les finestres de la finca (també les generades del pati i de darrere) com la de dalt de la
  façana del carrer: 0,72 × 0,95 m, ampit 1,25 m, persiana beige clar `[228, 214, 188]` tancada. Les
  dues enreixades (baix del carrer i finestreta de la cantonada est) conserven la seva mida.
- Porta del garatge centrada a la paret (t 0,5).
- `retract: false`: el camí de l'OSM de darrere escurçava l'ala per la banda nord, i la porta del pis
  (O, segona, t 0,12) quedava fora de la franja. Ara dona al passadís que porta al terrat del garatge,
  arran del seu terra.
- Porta d'entrada a la casa des del pati: a la cara sud de la franja del fons (sota el pas del terrat),
  a tocar de l'ala, de fusta de posts com les del carrer (t 0,74). La que s'havia posat al fons del
  porxo no hi és (correcció de l'usuari). La finestra del porxo és a t 0,62.
- Totes les finestres amb marc de fusta `[150, 104, 62]` i persiana beige clar.
- Teuladí de teula àrab sobre la porta del garatge (`canopies` amb `style: arabic`), del color de
  l'albardilla de la tàpia.
