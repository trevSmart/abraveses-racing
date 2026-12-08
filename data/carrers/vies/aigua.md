# Aigua que no es veu des de dalt

Fet el 2026-12-08. La sèquia de l'IGN que anava arran del camí de l'ermita sortia al joc com un
canal blau, però a la vista de satèl·lit no hi ha res: el traçat va sota el camí i pels camps. Ara
la vista des de dalt mana: fitxes a `tools/mapgen/water_hidden.yaml`.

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
| | est d'E 261080 | sequiola fosca arran de la carretera | es queda |
| Canal Margen Derecho del Tera | | canal ample amb aigua | es queda |
| Río Tera, Canal del Molino | | bosc de ribera, amb aigua a trossos | es queden |
| Resta de sèquies (Santiago, cementiri, camps del nord) | | sequioles de formigó o rases | es queden |

## Pendent

- Les sequioles de formigó (~0,5 m) surten al joc com sèquies de ~4 m d'aigua (`ditch` a
  `config.yaml`: llit d'1,2 m i talussos de 2,6 m). Caldria una secció més estreta per a les
  sequioles revestides.

Captures del joc: `joc/ermita_sense_aigua_E260480_rumb136.jpg` (el lloc de la captura de
l'usuari) i `joc/sequia_oest_E259930_rumb112.jpg` (el tram que es queda).
