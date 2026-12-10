# Mapa de vegetació (el que es veu des del carrer)

Fet a partir de les captures de Street View de la pantalla partida (set. 2024, `data/streetview/`,
fora del git). El joc el llegeix de `web/public/vegetation_map.json`.

## Per què el que hi ha ara no quadra

`village.py` pinta cada parcel·la amb un tipus a partir de l'ortofoto (`pati`, `jardi`, `hort`,
`conreu`, `arbrat`, `prat`, `erm`) i hi posa una copa per cada taca fosca, aprimada a un arbre
cada 12 m al centre. El joc (`classifyTrees` a `web/src/main.ts`) en tria l'espècie per la mida
del grup i la foscor del píxel: chopo, alzina, frondosa o fruiter, tots amb la mateixa mena de
bola. Els horts surten com a fileres de la mateixa planta.

Des del carrer, el setembre del 2024, això no és el que es veu:

- La majoria de façanes i tàpies no tenen ni un arbre. El verd és darrere el mur, i només entra
  al carrer quan la copa el sobrepassa.
- Un camp de blat de moro, un hort d'arbres i un pati d'herba seca són tres coses. L'ortofoto els
  pot pintar tots de «verd» o d'«arbrat».
- Hi ha palmeres, enfiladisses que tapen una tanca sencera i herbassar sec a la sortida del
  poble. Cap d'aquests no surt de la mida d'una copa.

## Com s'anota

Una passada per carrer, amb les captures que ja hi ha (rumb carrer avall). Cada tram és **un
costat** del carrer, de punt UTM a punt UTM, amb un tipus de la llista. El punt és sobre
l'eix, com a les voreres. Si un mur ja té fitxa a `walls.yaml`, s'hi cita la parcel·la.

Només s'hi posa el que es veu des del carrer: la copa que surt, el blat per damunt de la tàpia,
l'herba del voral. Un hort tancat que no treu el cap no es inventa; queda per a una passada
mirant portal endins o la vista de satèl·lit.

## Tipus

| Tipus | Què es veu |
|---|---|
| `cap` | Façana o mur sense verd. |
| `erm` | Terra nua o herba seca, sense arbres. |
| `herbassar` | Herba alta i seca, al voral de la sortida del poble. |
| `matoll` | Arbust o bardissa, sovint per damunt del mur. |
| `enfiladissa` | Verd que cobreix mur, reixa o façana. |
| `gespa` | Prat curt darrere una tanca. |
| `fruiter` | Arbre baix o mitjà, de copa oberta, sol o en hort. L'espècie, només si es distingeix. |
| `frondosa` | Arbre gran de fulla ampla; la copa entra al carrer. |
| `figuera` | Figuera: tronc gris partit arran de terra, copa ampla i baixa, verd clar (ez-tree, `figuera`). |
| `filera` | Arbres alineats darrere un mur o a la vora d'un camí. |
| `panis` | Blat de moro (al setembre, més alt que la tàpia). |
| `hortalissa` | Feixa d'hort: mates baixes de fulla ampla (~0,4 m), en files a ~0,6 m. |
| `tomaquera` | Tomaquera lligada a una canya (~1,2–1,6 m), en files. |
| `palmera` | Palmera. |
| `conifera` | Conífera fosca, de columna. |
| `vega` | Massa o filera alta al fons, fora del carrer (chopos i bosc de ribera). Es confirma tram a tram. |

Un tram en pot portar dos si es veuen junts (una frondosa sobre un erm, blat amb el bosc al fons).

## Al joc

Els models són a `web/src/vegetation.ts` i els trams, a `web/public/vegetation_map.json`.
On un tram o un punt del mapa cobreix el terra, l'arbre de l'ortofoto es treu. Les fileres
idèntiques d'hort no es planten enlloc: el blat, la gespa i l'herbassar els posa el mapa, i
el camp obert es queda amb l'ortofoto i els arbres detectats (pollancre de columna, alzina,
frondosa, fruiter).

Un tram pot portar `scale` (mida dels arbres; 1 = la del model, una frondosa d'uns 7 m) i
`depth` amb `rowGap` per fer-ne una massa de diverses fileres.

Els trams `Carrer · …` són les façanes: els dos costats de cada carrer amb nom, llevat de la
N-525, de la ZA-P-2547 a l'oest del rètol i de la sortida sud del Cristo. Surten de l'eix de
l'OSM. El que es veu de debò (blat, hort, chopera, un arbre que entra al carrer) va a sobre,
amb el seu nom.

## Recorregut

Street View de setembre del 2024, una captura cada ~40 m allà on n'hi ha. El patró dels carrers
construïts és el mateix: façana o tàpia, i el verd només quan una copa entra al carrer o el
carrer s'obre al camp.

| Carrer | El que es veu |
|---|---|
| ZA-P-2547, de l'oest fins al rètol (E 259394–259885) | Nord: blat de moro fins a E ~259582, després rostoll. Sud: voral sec i naus. Del E 259743 al rètol, chopera de pollancres arran del sud (dues fileres), que substitueix els arbres de l'ortofoto. |
| C. Santibáñez, del rètol a la plaça | Anotat a `santibanez/vegetacio.md` (hort, túnel de frondoses, blat). De E 260115 cap a la plaça, façanes. |
| C. Santiago | Façanes. Al tram nord (E 260256–260329) hort de fruiters a la dreta, anant al nord-est, i camp sec. Al final, la chopera: no es tapa. |
| C. Calzada | Murs. Una frondosa entra pel sud a E 260077. Gespa darrere la tanca de pilars. Un matoll a E 260186. La banda esquerra entrant per la Santibáñez són horts: noguerar, plàtans de l'àrea de les taules, fruiters i una parra (`calzada/notes.md`, 2026-12-09). |
| C. el Cristo | Façanes fins a la sortida. Palmera, conífera i enfiladissa al centre mèdic. Una frondosa de pati (E 260392, esquerra) i una al passeig (E 260460, dreta). Matolls a E 260335. Del E 260407 cap al sud-est, herbassar als dos vorals i chopos al fons. |
| Rinconada, Iglesia, Taburete, Viriato | Façanes. A la Rinconada, un arbre de pati. A la Iglesia es veu la chopera al fons del carrer, no a la calçada. |
| Sitrama (C. Real, Larga, Caño, Paneras, Álamo, Bodegas, Valdelatorre, Iglesia, travessies) | Sense captures. El carrer es tracta com els d'Abraveses: façana fins a uns 13 m de l'eix. La N-525 no es toca. |
| Camps, camins i la ZA-P més enllà del que hi ha fotografiat | Sense Street View. Es queden els arbres detectats, amb la silueta de l'espècie, i sense les plantes d'hort. |
