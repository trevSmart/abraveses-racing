# Ferm de les vies de fora dels carrers

Fet el 2026-12-08. El camí de l'ermita sortia de terra perquè l'OSM el marca `surface=dirt`, i
l'etiqueta manava sobre la foto. Ara la vista des de dalt mana: fitxes a
`tools/mapgen/road_surfaces.yaml`.

## Com s'han triat les vies

1. Totes les vies de l'OSM (134 trams) amb el ferm que sortia al joc i per què: etiqueta, tipus de
   via (`track` → terra) o color de l'ortofoto (`tmp/vies_ferm.py`).
2. Retalls de l'ortofoto PNOA al llarg de cada via, ordenades per saturació: l'asfalt i el formigó
   són grisos (saturació < 0,11), la terra és beix (0,12–0,22).
3. Les grises que sortien de terra, i les pavimentades sense etiqueta, contrastades a la vista de
   satèl·lit de Google Maps (només referència; cap captura desada).

## Resultat

| Via | OSM | Abans | Satèl·lit | Fitxa |
|---|---|---|---|---|
| Camí de l'ermita (C. el Cristo → ermita, 689 m) | track, surface=dirt | terra | asfalt gris | paved |
| Camí del sud (C. el Cristo → E 260276 N 4652364, 394 m) | track | terra | formigó clar | paved |
| Camí del canal cap al nord (688 m) | track | terra | formigó gris | paved |
| Accés de la nau de la ZA-P-2547 (32 m) | track | terra | pavimentat | paved |
| Carreró de la C. Larga, Sitrama (119 m) | path | terra | formigó | paved |
| Camí llarg de l'est (1071 m) | track, grade1 | asfalt | terra compactada beix | dirt |

La resta de pistes i camins són de terra a totes dues fonts; els carrers dels pobles ja tenen
`surface: paved` a `sidewalks.yaml`.

Captures del joc: `joc/ermita_E260480_rumb136.jpg` (el lloc de la captura de l'usuari),
`joc/canal_E260508_rumb0.jpg` i `joc/est_grau1_E260930_rumb90.jpg`.
