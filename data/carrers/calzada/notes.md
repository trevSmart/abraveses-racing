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
