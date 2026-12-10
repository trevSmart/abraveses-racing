# C. Calzada: banda esquerra entrant per la C. Santibáñez

Recorregut del 2026-12-09 amb Google Street View (set. del 2024, només referència). Les captures
són a `streetview/` (fora del git) i les de la pantalla partida, a `data/streetview/img/`.
Entrant per la C. Santibáñez i girant a l'esquerra, la Calzada va cap al nord i després cap al
nord-est. Per tant, la banda esquerra és l'oest i el nord del carrer.

Abans d'aquesta passada, al joc no hi havia res en aquesta banda: ni murs (cap fitxa i cap tàpia
detectada a l'ortofoto) ni arbres. El tram genèric `Carrer · Calle Calzada` del mapa de vegetació
la marcava com a façana sense verd (`cap`) i treia els arbres de l'ortofoto fins a ~13 m de l'eix.

## Murs i entrades, en ordre (`walls.yaml`)

| Tros | Parcel·la | Què hi ha | Fitxa | Captures |
|---|---|---|---|---|
| Cantonada amb la Santibáñez | 0032944 | Muret de bloc (ja hi era), amb una porteta de reixa blanca i vorera al davant | `0032944-carrer` (porteta nova) | `8SZ5_rumb300` |
| Noguerar | 0032945 | Pedra seca d'~0,9 m, emblanquinada a trossos, que gira per la cara de la Calzada i entra uns metres pel camí | `0032945-pedra`, `0032945-nord` | `hlZf_rumb320`, `hlZf_rumb0`, `hlZf_rumb15` |
| Àrea de les taules | sense parcel·la | Plataforma enrajolada sota els plàtans, amb una vorada de formigó d'~0,4 m i la rampa a l'oest. Dues taules de pícnic de fusta | `placeta-calzada-vorada` (traçat `line`); taules a `street_props.yaml` | `hlZf_rumb15`, `2XAV_rumb295` |
| Hort tancat | 0032953 | Pedra a baix (~0,55 m), arrebossat de fang fins a ~1,75 m i una filada de maó de remat. A l'est, un portal de fusta vella de dues fulles (~2,3 × 2,45 m) amb un pilar de maó foradat i un teuladí de teula | `0032953-carrer` | `2XAV_rumb345`, `7CpB_rumb340`, `ZyVG_rumb330` |
| Cases | 0233702, 0233701 | Ja tenien fitxa | | |
| Hort | 0233152 | Muret de formigó d'~0,6 m, sense tanca. A l'est, una porteta verda de reixa entre dos pilars de formigó vells | `0233152-carrer` | `1gtl_rumb332`; `1gtlwcki…_62` (pantalla partida) |
| Hort | 0233151 | Vorada de formigó d'~0,3 m amb una tanca de malla d'~1,3 m i pals galvanitzats, coberta per una parra a la punta est. Portal de reixa negre de dues fulles | `0233151-carrer` (`rail_style: mesh`) | `Dfw0_rumb332`, `E8u3_rumb330` |
| Pati | 0233150 | Mur de bloc gris d'~1,15 m, pilar de bloc i porteta negra | `0233150-carrer` | `VboH_rumb320` |
| Casa nova | 0233149 | Bloc d'arenisca groc d'~1,0 m amb pilars d'~1,45 m. Entrada de vianants i, a l'est, entrada del cotxe oberta fins a La Fragua | `0233149-carrer` | `anJF_rumb322`, `kgTe_rumb335` |
| La Fragua, el 16, el 14 | 0334601… | Cases, no horts: queden fora d'aquesta passada | | `wXUA_rumb330`, `zUHp_rumb320` |

Les alçades surten de comparar amb referències de la foto: el contenidor (~1,4 m) davant del mur de
fang, una porta (~2,1 m) o el gruix d'un bloc (~0,2 m per filada). Els portals se situen a partir del
rumb del panorama i de la distància a la vora cadastral.

## Vegetació (`web/public/vegetation_map.json`)

- El tram genèric `cap` de la banda esquerra (de la Santibáñez fins a E 260118) es treu. Només
  queda `cap` davant les cases de 0233702 i 0233701.
- Noguerar de 0032945: `frondosa` en dues fileres (nogueres).
- Àrea de les taules: tres plàtans grossos (`frondosa`, `scale` 1,2–1,4).
- Hort de 0032953: fruiters arran del mur (les copes hi treuen el cap) i arbres grans al darrere.
- Hort de 0233152: fruiters baixos i un llorer gros arran del mur, al costat del pal de la llum.
- Hort de 0233151: una pomera al mig del prat i la parra (`enfiladissa`) sobre la malla. Al fons,
  la chopera, que ja surt dels arbres de l'ortofoto (a més de 13 m de l'eix).
- 0233150: una pomera darrere el mur.

## Dubtes

- La posició exacta de les taules i dels plàtans surt de les vistes des del carrer: poden anar un o
  dos metres desplaçades.
- La vorera de la cantonada (davant la porteta de 0032944) no s'ha tocat a `sidewalks.yaml`.

# C. Calzada: banda dreta entrant per la C. Santibáñez

Recorregut del 2026-12-09 amb Google Street View (set. del 2024, només referència). Entrant per la
C. Santibáñez, la banda dreta és l'interior del revolt: els horts entre la Calzada i la Santibáñez,
fins a la casa del garatge verd (0232109). Abans d'aquesta passada, al joc no hi havia res: ni murs
ni vegetació (només el tram genèric `cap`). Les captures són a `streetview/` (fora del git).

## Murs i entrades, en ordre (`walls.yaml`)

| Tros | Parcel·la | Què hi ha | Fitxa | Captures |
|---|---|---|---|---|
| Cantonada | 0132946 | Arbust alt (~4,5 m, sembla un llorer) a la punta de l'hort. La cara de la Santibáñez ja tenia el mur de bloc (`0132946-carrer`) | spot de vegetació | `8SZ5_rumb128` |
| Hort | 0132946 | Vorada de formigó d'~0,15 m (a l'oest gairebé colgada) amb una tanca de malla vella d'~1 m sobre pals prims. Uns rosers a tocar de la porteta | `0132946-calzada` (`rail_style: mesh`) | `hlZf_rumb140`, `2XAV_rumb225` |
| Porteta | 0132946 | Porteta de tub i malla d'~1,0 × 1,1 m, a ~1,5 m de la punta del mur de bloc | `0132946-calzada` (`gates`) | `2XAV_rumb170` |
| Solar | 0132947 | Mur de bloc beix d'~1,0 m (cinc filades d'~0,2 m), sense albardilla. Herba seca alta i cotxes al darrere | `0132947-carrer` | `fjEX_rumb190`, `7CpB_rumb175` |
| Entrada | 0132947 | Entrada oberta de terra (~8,7 m) des del final del mur (E ~260051,5) fins a la casa de 0232109 | `0132947-carrer` (`open: true`) | `ZyVG_rumb150`, `ZyVG_rumb205` |
| Partió | 0132947 / 0232109 | Paret de maó vermell d'~1,8 m que baixa cap al sud des del racó de darrere la casa; es veu per l'entrada | `0132947-mitgera` | `ZyVG_rumb205` |

- **Cobert fals de 0132947.** `cases.yaml` hi tenia un cobert de 4 × 4,5 m (`extra_parts`) tret d'una
  taca de l'ortofoto. A `7CpB_rumb175`, mirant just on era, només hi ha herba alta i un cotxe: la
  taca devien ser vehicles. S'ha tret, i la fitxa porta `extra_roofs: false` perquè la detecció no
  l'hi torni a posar.
- La posició de la porteta i del final del mur surt del rumb de cada panorama i de la distància a la
  vora cadastral (~5 m): pot anar ±1 m.

## Vegetació (`web/public/vegetation_map.json`)

- El tram genèric `cap` de la banda dreta es manté (davant del carrer no hi ha arbres).
- Hort de 0132946: rosers (`matoll`, petit) arran de la tanca, a tocar de la porteta, i l'arbust alt de
  la cantonada (spot `frondosa`, `scale` 0,6).
- Solar de 0132947: herbassar alt (`height` 1,6, `vary` 0,4) darrere el mur de bloc.

## Al joc

`joc_dreta_tanca.jpg` (tanca i porteta), `joc_dreta_mur.jpg` (mur de bloc) i `joc_dreta_entrada.jpg`
(entrada oberta i paret de maó).

## Dubtes

- A la placa de terra de l'entrada i al solar, el terreny porta l'ortofoto projectada, amb la taca fosca
  dels vehicles.
- El muret de bloc d'~0,9 m enganxat a la cantonada de la casa de 0232109 no s'ha tocat (al joc ja hi ha
  un pilaret en aquest punt).

# Pedra seca i figuera del noguerar (2026-12-09)

- El mur del noguerar (`0032945-pedra`, `0032945-nord`) és de pedra seca: còdols i lloses marrons i grisos,
  de mides diferents i sense morter. Abans era `stone`, que al joc surt com a carreus en filades
  (semblaven maons). Ara és `material: drystone`: textura pròpia (`drystoneDetail` a `web/src/textures.ts`),
  juntes fosques i fondes, relleu a cada pedra, tons gris, ocre i rogenc per pedra, i el capdamunt desigual
  (`tapia_meshes`, `village.py`). Malla `building_walls_drystone`.
- Al racó del noguerar, tocant al mur i a l'àrea de les taules, hi ha una figuera gran (SV hlZf… rumbs 15 i
  39): tronc gris i llis que es parteix en dues o tres branques inclinades cap al carrer, copa ampla per damunt
  del mur. Model propi d'ez-tree (`figuera`, preset fet a eztree.dev) i spot al mapa de vegetació. La darrera
  columna de nogueres del tram queia just allà: s'ha escurçat el tram.

# Interior de l'hort de 0132946 (2026-12-09)

Fet amb SV hlZf… rumbs 140 i 175, 2XAV… rumbs 170, 200 i 225, i l'ortofoto ampliada (les feixes es veuen
bé des de dalt). Abans, a dins només hi havia el terreny amb l'ortofoto projectada.

- **Feixa gran** (meitat sud, fins al mur de la Santibáñez): una catifa de patateres d'~0,4 m en files
  paral·leles a la sendera (rumb ~113). Tipus nou `hortalissa` al mapa de vegetació.
- **Sendera de terra** en diagonal entre la feixa i la part de la tanca: es deixa buida.
- **Part de la tanca**: files més clares, amb clarianes (`hortalissa`, `gaps`); tomaqueres amb canya al
  costat de la porteta (tipus nou `tomaquera`); un arbre jove a tocar de la tanca i un altre al fons
  (`fruiter`); herbots al peu de la tanca (`herbassar`).
- **Dipòsit de 1000 l** de regar, a tocar de la porteta: peça nova `ibc` a `street_props.yaml` (bidó blanc,
  gàbia galvanitzada i palet; `prop_ibc`, sense col·lisió).
- **Solar 0132947**: la feixa continua per la part oest (E 260028–260036); l'herba seca, només a l'est.
- **Santibáñez**: la filera nord de frondoses («hort d'arbres») començava a la cantonada i plantava arbres
  dins l'hort. A Street View (0JRA… rumb 119, hlZf… rumb 175) no n'hi ha: ara comença a E 260036.
- Al joc: `joc_hort_0132946.jpg` (des del mateix punt que SV 2XAV… rumb 200).
