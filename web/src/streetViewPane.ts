// Panell de Street View (Maj+V, amb el mode dev o sense): la meitat dreta de la pantalla mostra la captura
// desada en local més propera al cotxe i més ben orientada cap on va.
//
// Les captures (data/streetview/, fora del git) només són referència: el servidor de
// desenvolupament de Vite les serveix a /__streetview/ i el build no les inclou mai.
// Es generen amb tools/streetview/route.py i el Chrome de l'usuari (vegeu AGENTS.md).

/** Una captura de `index.json`: posició local del panorama (x = est, z = −nord) i rumb. */
type Capture = {
  file: string;
  panoId: string;
  x: number;
  z: number;
  /** Rumb geogràfic de la captura (0 = nord, 90 = est). */
  heading: number;
  date?: string;
};

const BASE = "/__streetview/";
/** Més lluny no té sentit comparar res. */
const MAX_DIST_M = 35;
/** Metres de penalització per cada grau de diferència de rumb (30° ≈ 9 m). */
const HEADING_WEIGHT = 0.3;
/** Interval mínim entre dues cerques. */
const UPDATE_MS = 150;

/** URL de Google Maps que obre el panorama de la captura amb el mateix rumb. */
function mapsUrl(c: Capture): string {
  const q = new URLSearchParams({
    api: "1",
    map_action: "pano",
    pano: c.panoId,
    heading: c.heading.toFixed(1),
    pitch: "0",
  });
  return `https://www.google.com/maps/@?${q.toString()}`;
}

function angleDiff(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

export class StreetViewPane {
  private readonly root: HTMLElement | null;
  /** Les dues imatges apilades: `front` és la visible; la nova es carrega a l'altra i hi fa un fos. */
  private front: HTMLImageElement | null;
  private back: HTMLImageElement | null;
  private readonly label: HTMLElement | null;
  /** Enllaç a la captura visible a Google Maps (pestanya nova). */
  private readonly link: HTMLAnchorElement | null;
  private captures: Capture[] | null = null;
  private loading: Promise<void> | null = null;
  private current: Capture | null = null;
  /** La captura que s'està baixant: si n'arriba una altra abans, la primera no es mostra. */
  private pending: Capture | null = null;
  private lastUpdate = -Infinity;

  constructor() {
    this.root = document.getElementById("sv-pane");
    const imgs = this.root?.querySelectorAll("img");
    this.front = imgs?.[0] ?? null;
    this.back = imgs?.[1] ?? null;
    this.label = this.root?.querySelector<HTMLElement>(".sv-label") ?? null;
    this.link = this.root?.querySelector<HTMLAnchorElement>(".sv-open") ?? null;
    // Sense el focus, l'espai o l'Enter del joc no tornen a obrir l'enllaç.
    this.link?.addEventListener("click", () => this.link?.blur());
  }

  setVisible(on: boolean): void {
    this.root?.toggleAttribute("hidden", !on);
    if (on) {
      this.lastUpdate = -Infinity;
      void this.load();
    }
  }

  private load(): Promise<void> {
    if (!this.loading) {
      this.loading = fetch(`${BASE}index.json`)
        .then((r) => {
          if (!r.ok) {
            throw new Error(`HTTP ${r.status}`);
          }
          return r.json() as Promise<Capture[]>;
        })
        .then((list) => {
          this.captures = list;
          console.info(`Street View: ${list.length} captures locals`);
        })
        .catch((err) => {
          this.captures = [];
          console.warn("Street View: no hi ha captures locals", err);
          this.setLabel(
            "No hi ha captures de Street View. Genera-les amb tools/streetview/route.py (vegeu AGENTS.md).",
          );
        });
    }
    return this.loading;
  }

  private setLabel(text: string): void {
    if (this.label) {
      this.label.textContent = text;
    }
  }

  private setLink(c: Capture | null): void {
    if (!this.link) {
      return;
    }
    this.link.toggleAttribute("hidden", !c);
    if (c) {
      this.link.href = mapsUrl(c);
    } else {
      this.link.removeAttribute("href");
    }
  }

  /** Tria la captura per a la posició local (x, z) del cotxe i el seu rumb geogràfic. */
  update(now: number, x: number, z: number, headingDeg: number): void {
    if (!this.captures || now - this.lastUpdate < UPDATE_MS) {
      return;
    }
    this.lastUpdate = now;
    if (this.captures.length === 0) {
      return;
    }
    let best: Capture | null = null;
    let bestScore = Infinity;
    let bestDist = 0;
    for (const c of this.captures) {
      const dx = c.x - x;
      const dz = c.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 > MAX_DIST_M * MAX_DIST_M) {
        continue;
      }
      const d = Math.sqrt(d2);
      const score = d + HEADING_WEIGHT * angleDiff(c.heading, headingDeg);
      if (score < bestScore) {
        bestScore = score;
        best = c;
        bestDist = d;
      }
    }
    if (!best) {
      this.current = null;
      this.pending = null;
      this.front?.classList.remove("on");
      this.setLink(null);
      this.setLabel(`Cap captura a menys de ${MAX_DIST_M} m · cotxe ${headingDeg.toFixed(0)}°`);
      return;
    }
    const info = `pano a ${bestDist.toFixed(0)} m · rumb ${best.heading.toFixed(0)}° (cotxe ${headingDeg.toFixed(0)}°)${
      best.date ? ` · ${best.date}` : ""
    } · ${best.panoId}`;
    if (best === this.current || best === this.pending) {
      if (best === this.current) {
        this.setLabel(info);
      }
      return;
    }
    // Precarrega la imatge abans de canviar-la, perquè el panell no parpellegi.
    const next = best;
    this.pending = next;
    const pre = new Image();
    pre.onload = () => {
      if (this.pending !== next || !this.front || !this.back) {
        return;
      }
      // La imatge ja és a la memòria cau: es posa a la de sota i passa a sobre amb el fos del CSS.
      const incoming = this.back;
      incoming.src = pre.src;
      incoming.classList.add("on");
      this.front.classList.remove("on");
      this.back = this.front;
      this.front = incoming;
      this.current = next;
      this.pending = null;
      this.setLabel(info);
      this.setLink(next);
    };
    pre.onerror = () => {
      if (this.pending === next) {
        this.pending = null;
      }
    };
    pre.src = `${BASE}img/${encodeURIComponent(next.file)}`;
  }
}
