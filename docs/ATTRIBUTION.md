# Attribucions i llicències de dades

## OpenStreetMap

© [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.  
Dades del mapa disponibles sota la [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/).

## Ortofoto (textura del terreny)

- **Preferit:** PNOA Máxima Actualidad — «PNOA cedido por © [Instituto Geográfico Nacional](https://www.ign.es/)», llicència [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) ([scne.es](https://www.scne.es/)). Descarregat via WMS `https://www.ign.es/wms-inspire/pnoa-ma` en EPSG:25830.
- **Fallback:** Esri World Imagery (© Esri, Maxar i col·laboradors), només per a ús de desenvolupament / educatiu.

## Cadastre (cases i parcel·les de la zona de detall)

Edificis (`BuildingPart`, amb nombre de plantes) i parcel·les cadastrals — © [Dirección General del Catastro](https://www.catastro.hacienda.gob.es/), serveis INSPIRE (`ovc.catastro.meh.es/INSPIRE`). Ús lliure citant la font.

## Cultius declarats (camps conreats)

Recintes i cultius declarats a la PAC (SIGPAC, campanya 2025) — © [Fondo Español de Garantía Agraria (FEGA)](https://www.fega.gob.es/), [servei de descàrregues del SIGPAC](https://sigpac-hubcloud.es/html/sdsigpac/modelos/cultivos-declarados-SIGPAC.html), llicència [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.es). Al joc només hi ha la classe de cultiu de cada camp i el contorn (`web/public/fields.json`), cap dada de l'expedient.

## Model digital del terreny

- **Preferit:** MDT05 — © [Instituto Geográfico Nacional (IGN) / CNIG](https://www.ign.es/), descàrrega via [Centro de Descargas CNIG](https://centrodedescargas.cnig.es/). Consulta les condicions d’ús del producte al portal d’IGN.
- **Fallback automàtic del pipeline:** DEM sintètic en UTM (~718 m + relleu suau) si Copernicus no es pot descarregar; preferible col·locar un GeoTIFF **MDT05** local a `config.yaml` → `mdt_local_path`.

## Escut municipal

Escut de Micereces de Tera (l’alzina és la de la Virgen de las Encinas, a Abraveses). Dibuix de [Totemkin](https://commons.wikimedia.org/wiki/File:Escudo_de_Micereces_de_Tera.svg), llicència [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Al fitxer `web/public/escut.svg` només s’hi ha afegit un comentari d’atribució.

## Arbres d'ez-tree

La geometria dels frondosos i fruiters (`web/public/eztree/trees.json`) es genera amb
[ez-tree](https://github.com/dgreenheck/ez-tree) de Daniel Greenheck, llicència MIT
(`web/scripts/gen-eztree.mjs`). Les textures del paquet no es fan servir: la dels rams de fulles es
dibuixa al joc (`web/src/ezTrees.ts`).

## Codi d’aquest repositori

Codi del joc i scripts del pipeline: MIT (vegeu `LICENSE` si s’afegeix).
