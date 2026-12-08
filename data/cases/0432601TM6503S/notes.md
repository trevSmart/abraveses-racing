# 0432601TM6503S — centre mèdic i velatori amb la torre del rellotge

Fitxa: `tools/mapgen/cases.yaml` · dades i enllaços de Street View: `expedient.txt`.
Fitxa feta el 2026-10-08.

## Fonts consultades

- Foto de façana del Cadastre: `cadastre_facana.jpg`. Façana groga (testera) amb porta blanca i façana de maó amb finestres; torre del rellotge damunt la teulada.
- Street View, set. 2024 (només referència visual; cap píxel al model):
  - `streetview/2024-09_17-C-El-Cristo_rumb100.jpg`: panell «17 Calle El Cristo», viewpoint 41.9922304,-5.8944853, rumb 100: façana oest de cara, torre del rellotge (any 1992).
  - `streetview/2024-09_1-C-Santibanez_rumb140.jpg`: (de 0332508) des de l'oest.
- Vista zenital: `satellit/google_satellit.jpg` (https://www.google.com/maps/@41.99215,-5.89456,92m/data=!3m1!1e3). Teulada a dues aigües amb la torre.

## Façanes

- **O** (11 m, 1 planta, ràfec ~3,4 m amb voladís de 0,8 m, t = 0 al nord): maó crema amb franges vermelles, sòcol groc. Tres finestres grans (t 0,22 / 0,52 / 0,75) i porta blanca d'alumini a t 0,93 amb rampa.
- **S** (7,2 m, testera groga): porta blanca t 0,4 i finestreta t 0,78.
- Torre del rellotge: es fa amb una xemeneia de 2,2 m de costat que surt 2,8 m de la teulada.

## Dubtes i decisions

- Les franges vermelles del maó no es modelen (color pla crema).

## Anàlisi detallada (2026-10-09, skill casa-a-mida)

- Fonts noves: `streetview/2024-09_23-Calle-El-Cristo_rumb90.jpg` i `_rumb150.jpg` (panell «23 Calle El Cristo»).
- **Nou**: davant de la façana oest hi ha una barana de ferro sobre un muret groc (`fence`, de t −0,05 a 0,85), que s'obre a l'entrada.
- La façana i la torre del rellotge quadren amb la fitxa.

## Correccions de l'usuari (2026-12-08): el model es refà

L'usuari: «és un edifici molt típic del poble i l'hem de clavar». Colors, alçada, rellotge,
persianes, porta i la reixa del davant no quadraven.

- **Alçada**: ràfec a 3,75 m (abans 3,4), volada groga de 0,9 m. Amb la porta (2,2 m) de
  referència a SV rumb 100, el plafó queda a ~3,2 m sobre la plataforma, i la plataforma, a ~0,45 m.
- **Façana O**: maó crema [214, 190, 146]; franja de maons a sardinell vermells i crems a 2,65–2,95 m
  (`bands`, `dash_m` 0,12); cantoneres i brancals de la porta de filades alternes vermelles (`quoins`).
  Tres finestrals de 2,1 × 1,55 m amb persianes blanques baixades (t 0,145 / 0,417 / 0,69: pilar de
  0,55 m al nord, pilars de 0,9 m entre finestres; la porta queda a t 0,915, com abans).
  La posició del panorama no és fiable (la triangulació donava finestres fora de la façana): les t
  surten de les proporcions de la foto.
- **Porta**: d'alumini blanc amb quatre vidres verticals foscos (`glass: 4`).
- **Plataforma**: elevada 0,45 m només a la part dreta (t 0,66–1,0, 1,6 m de fondària), amb barana
  de ferro al davant i a la cantonada sud, i escales que hi pugen per l'esquerra (`terrace` amb
  `rail_style: iron` i `side_steps: left`). Abans hi havia una balustrada a tota la façana, arran de
  terra.
- **Torre del rellotge** (`towers`, element nou): 2,6 m de costat, 2,8 m sobre el carener, arrebossat
  [176, 120, 94] amb cantoneres de pedra blanca alternes, cornisa i teulada piramidal amb pinacle.
  Cara O: rellotge (Ø 1 m), placa «AÑO 1992» a sobre i escut a sota. Cares N i S: ull de bou
  (foto del Cadastre i SV 23 C. El Cristo rumb 90). Situada a t 0,4 sobre el carener.
- **La foto del Cadastre és presa des del NO**: la testera groga amb la porta blanca és la **N**
  (t = 0 a l'est; porta a t ~0,82, vidriada de dues fulles, amb dos graons), no la S. Totes dues
  testeres són grogues [218, 172, 84]; la S no té obertures visibles.
- **Pal**: n'hi faltava un a la cantonada sud-oest, tocant a la plataforma (`cr-00` a `poles.yaml`).

