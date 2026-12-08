# 0132131TM6503S — casa groga, retirada de la calçada

Fitxa: `tools/mapgen/cases.yaml` · dades i enllaços de Street View: `expedient.txt`.

## Fonts consultades

- Foto de façana del Cadastre: `cadastre_facana.jpg`. De cara, amb el mur de bloc i la
  vegetació al davant. És la referència de les obertures: des del carrer (set. 2024) la casa
  queda tapada.
- Ortofoto: `ortofoto.png`. part4 és el cos principal (~187 m²); la planta té graons, i la
  fitxa en fa el rectangle mínim (façana NE de 18,3 m).
- Vista zenital: `satellit/google_satellit.jpg`
  (https://www.google.com/maps/@41.992530,-5.897674,55m/data=!3m1!1e3). Casa retirada, teulada
  a quatre aigües i accés pel nord. No es veu des del carrer; el model no canvia.
- Street View: no se n'ha desat captura. Els enllaços de l'expedient cauen al carrer, al nord,
  i la vegetació no deixa veure la façana.

## Façanes

- **NE, part4** (rectangle, 18,3 m, 1 planta). Mirant-la, t = 0 és el cap sud-est.
  Arrebossat groc `[228, 186, 58]`, sòcol marró d'uns 0,95 m, teulada a quatre aigües.
  - Finestra a t 0,14 (darrere l'arbre de la foto).
  - Porta blanca a t 0,36.
  - Porta de garatge amb reixat a t 0,58 i una altra, més llisa, a t 0,84.
  - Xemeneies grogues als extrems del carener (t 0,10 i 0,78, uns 6,4 m endins).
- part2, part6 i els coberts petits es deixen genèrics: no surten a la foto de façana.

## Dubtes i decisions

- El groc i el marró són de la foto, pujats d'exposició (el blanc de referència cap a 225).
- El mur de bloc del carrer és la fitxa `0132131-carrer` de `walls.yaml`: totes les vores
  de la parcel·la que donen al carrer, 1,20 m (la porta de vianants de la foto en fa ~1,8 i
  el mur n'és uns dos terços). Bloc gris `[186, 178, 166]`, sense reixa.

## Cobert fora del Cadastre

Nau d'uns 27 × 7 m al sud de la parcel·la (centre UTM 259953.7, 4653019.6). A l'ortofoto PNOA
és una teula vermellosa `(195, 142, 142)` que no cau sobre cap part. Al Street View de setembre
de 2024 (7742 ZA-P-2547, mirant cap al sud-est) el costat del carrer és un mur de bloc cec.
`wall_material: block`, color `[176, 172, 164]`, ràfec 2,6 m (estimat: no hi ha obertura de
referència). Les quatre façanes van sense obertures.

## Correccions de l'usuari (2026-12-08)

- La nau del carrer (`extra_parts`) no és a dues aigües. Panells k1thrKTEdYs98H4maZWU2w rumb 94 i
  gfmxW52ODL1FTDse8JSb9g rumb 86: és un cobert de parets de bloc (beix fins a ~1,3 m, gris a dalt)
  acabades rectes a ~2,5 m, amb una coberta fosca d'una sola aigua per damunt, sobre pals. Entre la
  paret i la coberta hi queda un buit. Es fa amb `walls_top_m` (element nou de `village.py`), `shed`
  cap al sud i `material: metal`. El costat d'on cau l'aigua és una estimació: des del carrer només
  se'n veu el cantell.
- El cobert arriba a l'oest fins a la vora amb el solar `0132136` (E 259944), on la paret és
  préssec arrebossada. Abans s'aturava a E 259949.
- El muret de davant del solar `0132136` és de tova amb teula, no de pedra amb reixa (`walls.yaml`).
