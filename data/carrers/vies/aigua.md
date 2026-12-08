# Aigua que no es veu des de dalt

Fet el 2026-12-08. La sèquia de l'IGN que anava arran del camí de l'ermita sortia al joc com un
canal blau, però a la vista de satèl·lit no hi ha res: el traçat va sota el camí i pels camps. Ara
la vista des de dalt mana: fitxes a `tools/mapgen/water.yaml`.

## Com s'ha fet

1. Retalls de l'ortofoto PNOA cada 60–80 m al llarg dels 25 cursos de l'IGN, amb el punt on hi entra
   i en surt el traçat (`tmp/aigua_retalls.py`).
2. Els dubtosos, a la vista de satèl·lit de Google Maps (només referència; cap captura desada).
3. Criteri: es queda tot el que es veu com una llera, una sequiola de formigó (línia fosca) o una
   rasa amb vegetació entre camps. Es treu on no hi ha cap rastre: sota un camí, en un camp llaurat,
   en un matollar o sota bosc tancat.

## Resultat

| Curs (IGN) | On | Què s'hi veu | Al joc |
|---|---|---|---|
| Sèquia 2 km, de la C. Santibáñez a l'est | oest d'E 260200 | sequiola de formigó arran del camí | es queda |
| | camí de l'ermita i a l'est | res (sota el camí, arbres, camps) | **treta** |
| Rierol de 705 m dels camps del sud | | camps llaurats | **tret** |
| Rierol de 580 m de la bardissa (oest) | | matolls | **tret** |
| Rierol de 318 m del bosc de l'est | | bosc tancat | **tret** |
| Sèquia de la ZA-P-2547 | oest d'E 261080 | carretera nova, sense sèquia | **treta** |
| Sèquia de l'entrada oest | calçada i voral, E 259802–259891 | res (vorera i barrera) | **treta** |
| | est d'E 261080 | sequiola fosca arran de la carretera | es queda |
| Canal Margen Derecho del Tera | | canal ample amb aigua | es queda |
| Río Tera, Canal del Molino | | bosc de ribera, amb aigua a trossos | es queden |
| Resta de sèquies (Santiago, cementiri, camps del nord) | | sequioles de formigó o rases | es queden |

## Sequioles de formigó

Les sequioles de formigó (~0,5 m) sortien al joc com sèquies excavades de ~4 m d'aigua. Ara porten
`show: lined` i són una canaleta estreta sobre el terreny, amb l'aigua a dins:

| Sequiola | Curs de l'IGN |
|---|---|
| C. Santibáñez, a l'oest d'E 260200 | la del camí de l'ermita |
| Camí del canal, de la C. el Cristo a la C. Santiago | quatre trams seguits |
| Cementiri | |
| C. Santiago, fins a la cantonada de l'est i cap al sud | |
| Camps del nord, al llarg dels camins | |
| Oest de la C. Calzada, entre oliveres i horts | |
| ZA-P-2547, a l'est d'E 261080 | |
| Camí del nord-est, el tram arran del camí | |

Les rases amb vegetació entre camps (camps de l'est i del nord-oest) es queden com a rasa excavada.

Captures del joc: `joc/ermita_sense_aigua_E260480_rumb136.jpg` (el lloc de la captura de
l'usuari), `joc/sequiola_santibanez_E259930_rumb112.jpg` i `joc/sequiola_canal_E260508_rumb0.jpg`
(les canaletes) i `joc/sequiola_santiago_E260640_rumb90.jpg`.
