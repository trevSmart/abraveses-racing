// Idioma de la interfície: català (per defecte) o castellà.
//
// L'HTML porta els textos en català i els marca amb atributs:
//   data-i18n="clau"        → textContent
//   data-i18n-aria="clau"   → aria-label
//   data-i18n-title="clau"  → title
//   data-i18n-alt="clau"    → alt
// El codi fa servir `t("clau")`. Les eines del mode dev (fitxa de casa, Street View) queden en català.

export type Lang = "ca" | "es";

const STRINGS = {
  // Pantalla de càrrega
  "loading.escut": { ca: "Escut de Micereces de Tera", es: "Escudo de Micereces de Tera" },
  "loading.village": { ca: "Carregant el poble…", es: "Cargando el pueblo…" },
  "loading.mount": { ca: "Muntant el poble…", es: "Montando el pueblo…" },
  "loading.trees": { ca: "Plantant arbres i horts…", es: "Plantando árboles y huertos…" },
  "loading.landscape": { ca: "Preparant el paisatge…", es: "Preparando el paisaje…" },
  "loading.failed": {
    ca: "No s'ha pogut carregar el món. Executa: python tools/mapgen/build_world.py --all",
    es: "No se ha podido cargar el mundo. Ejecuta: python tools/mapgen/build_world.py --all",
  },
  // Insígnies i HUD
  "badge.autopilotExit": { ca: " · I per sortir", es: " · I para salir" },
  "badge.dev": { ca: "DEV · Maj+D per sortir", es: "DEV · Mayús+D para salir" },
  "hud.title": {
    ca: "Clic per copiar les coordenades i l'orientació",
    es: "Clic para copiar las coordenadas y la orientación",
  },
  "hud.copied": { ca: "Copiat al porta-retalls", es: "Copiado al portapapeles" },
  "credit": {
    ca: "Ortofoto PNOA © Instituto Geográfico Nacional (CC BY 4.0) · marges © Esri, Maxar · Mapes © OpenStreetMap · Edificis i parcel·les © Dirección General del Catastro · Cultius © FEGA (SIGPAC, CC BY 4.0) · Escut © Totemkin (CC BY-SA 3.0)",
    es: "Ortofoto PNOA © Instituto Geográfico Nacional (CC BY 4.0) · márgenes © Esri, Maxar · Mapas © OpenStreetMap · Edificios y parcelas © Dirección General del Catastro · Cultivos © FEGA (SIGPAC, CC BY 4.0) · Escudo © Totemkin (CC BY-SA 3.0)",
  },
  // Mapa gran
  "map.close": { ca: "Tancar el mapa", es: "Cerrar el mapa" },
  "map.zoomIn": { ca: "Apropar", es: "Acercar" },
  "map.zoomOut": { ca: "Allunyar", es: "Alejar" },
  "map.zoomLevel": { ca: "Nivell de zoom", es: "Nivel de zoom" },
  "map.zoomReset": { ca: "Veure tot el poble", es: "Ver todo el pueblo" },
  "map.hintTouch": { ca: "Toca a prop d'un carrer per reaparèixer", es: "Toca cerca de una calle para reaparecer" },
  "map.hintDesktop": {
    ca: "Roda: zoom · Arrossega: moure · Clic a prop d'un carrer: reaparèixer · M o Esc: tancar",
    es: "Rueda: zoom · Arrastra: mover · Clic cerca de una calle: reaparecer · M o Esc: cerrar",
  },
  "map.hintHere": { ca: "Clic per reaparèixer aquí", es: "Clic para reaparecer aquí" },
  "map.hintOut": { ca: "Fora de la zona circulable", es: "Fuera de la zona circulable" },
  // Opcions
  "opt.title": { ca: "Opcions", es: "Opciones" },
  "opt.tabs": { ca: "Seccions de les opcions", es: "Secciones de las opciones" },
  "opt.tabGeneral": { ca: "General", es: "General" },
  "opt.tabHud": { ca: "HUD", es: "HUD" },
  "opt.tabGraphics": { ca: "Gràfics", es: "Gráficos" },
  "opt.language": { ca: "Idioma", es: "Idioma" },
  "opt.driving": { ca: "Conducció", es: "Conducción" },
  "opt.sound": { ca: "So", es: "Sonido" },
  "opt.interface": { ca: "Interfície", es: "Interfaz" },
  "opt.environment": { ca: "Entorn", es: "Entorno" },
  "opt.manualGears": { ca: "Canvi de marxes manual", es: "Cambio de marchas manual" },
  "opt.engineSound": { ca: "So del motor", es: "Sonido del motor" },
  "opt.hideStreetNames": { ca: "Amaga els noms dels carrers", es: "Ocultar los nombres de las calles" },
  "opt.hideMinimap": { ca: "Amaga el minimapa", es: "Ocultar el minimapa" },
  "opt.hideSpeedometer": { ca: "Amaga el velocímetre", es: "Ocultar el velocímetro" },
  "opt.hideCoords": { ca: "Amaga les coordenades", es: "Ocultar las coordenadas" },
  "opt.hideFps": { ca: "Amaga el comptador de FPS", es: "Ocultar el contador de FPS" },
  "opt.motionBlur": { ca: "Desenfoc de moviment", es: "Desenfoque de movimiento" },
  "opt.airParticles": { ca: "Partícules de l'aire", es: "Partículas del aire" },
  "opt.antialias": { ca: "Suavitzat de vores", es: "Suavizado de bordes" },
  "opt.antialiasTitle": {
    ca: "Suavitza les vores de reixes i persianes fines. Cal recarregar la pàgina",
    es: "Suaviza los bordes de rejas y persianas finas. Hay que recargar la página",
  },
  "opt.foliageWind": { ca: "Vent a les fulles", es: "Viento en las hojas" },
  "opt.timeOfDay": { ca: "Moment del dia", es: "Momento del día" },
  "opt.morning": { ca: "Matí", es: "Mañana" },
  "opt.midMorning": { ca: "Mig matí", es: "Media mañana" },
  "opt.afternoon": { ca: "Tarda", es: "Tarde" },
  "opt.dusk": { ca: "Capvespre", es: "Atardecer" },
  "opt.foliageWindTitle": {
    ca: "Els arbres detallats de prop mouen les fulles",
    es: "Los árboles detallados de cerca mueven las hojas",
  },
  "opt.foliageHash": { ca: "Fulles translúcides de lluny", es: "Hojas translúcidas de lejos" },
  "opt.foliageHashTitle": {
    ca: "De lluny es veu a través de les copes, amb una mica de gra",
    es: "De lejos se ve a través de las copas, con algo de grano",
  },
  "opt.treeDetail": { ca: "Arbres detallats", es: "Árboles detallados" },
  "opt.upTo70": { ca: "fins a 70 m", es: "hasta 70 m" },
  "opt.upTo150": { ca: "fins a 150 m", es: "hasta 150 m" },
  "opt.upTo250": { ca: "fins a 250 m", es: "hasta 250 m" },
  "opt.roofDetail": { ca: "Teulades", es: "Tejados" },
  "opt.roofBasic": { ca: "Bàsiques", es: "Básicos" },
  "opt.roofDetailed": { ca: "Detallades", es: "Detallados" },
  "opt.roofDetailTitle": {
    ca: "Detallades: teules en 3D al ràfec, als cantells i al carener",
    es: "Detallados: tejas en 3D en el alero, los bordes y la cumbrera",
  },
  "opt.fpsCap": { ca: "Límit de fotogrames", es: "Límite de fotogramas" },
  "opt.noLimit": { ca: "Sense límit", es: "Sin límite" },
  "opt.tabControls": { ca: "Controls", es: "Controles" },
  "opt.controlsTouch": { ca: "Controls tàctils", es: "Controles táctiles" },
  "opt.controlsGame": { ca: "Controls del joc", es: "Controles del juego" },
  // Pestanya Controls: un control per línia
  "key.space": { ca: "Espai", es: "Espacio" },
  "key.shift": { ca: "Maj", es: "Mayús" },
  "ctl.accel": { ca: "Accelerar", es: "Acelerar" },
  "ctl.brake": { ca: "Frenar i marxa enrere", es: "Frenar y marcha atrás" },
  "ctl.steer": { ca: "Girar", es: "Girar" },
  "ctl.hop": { ca: "Saltar", es: "Saltar" },
  "ctl.shift": { ca: "Pujar / baixar de marxa (canvi manual)", es: "Subir / bajar de marcha (cambio manual)" },
  "ctl.respawn": { ca: "Tornar al carrer més proper", es: "Volver a la calle más cercana" },
  "ctl.start": { ca: "Tornar a l'inici", es: "Volver al inicio" },
  "ctl.autopilot": { ca: "Autopilot", es: "Autopilot" },
  "ctl.map": { ca: "Mapa", es: "Mapa" },
  "ctl.perspective": { ca: "Canviar la perspectiva", es: "Cambiar la perspectiva" },
  "ctl.camera": { ca: "Moure la càmera", es: "Mover la cámara" },
  "ctl.options": { ca: "Opcions", es: "Opciones" },
  "ctl.dev": { ca: "Mode dev", es: "Modo dev" },
  "ctl.streetview": { ca: "Street View", es: "Street View" },
  "ctl.tSteerKey": { ca: "Lliscant de l'esquerra", es: "Deslizador izquierdo" },
  "ctl.tThrottleKey": { ca: "Lliscant de la dreta", es: "Deslizador derecho" },
  "ctl.tThrottle": {
    ca: "Amunt accelera; avall frena i fa marxa enrere",
    es: "Arriba acelera; abajo frena y da marcha atrás",
  },
  "ctl.tHopKey": { ca: "Fletxa groga", es: "Flecha amarilla" },
  "ctl.tShiftKey": { ca: "+ i −", es: "+ y −" },
  "ctl.tShift": { ca: "Canvi de marxes manual", es: "Cambio de marchas manual" },
  "ctl.tTopKey": { ca: "Botons de dalt", es: "Botones de arriba" },
  "ctl.tTop": {
    ca: "Opcions, perspectiva, tornar al carrer i autopilot",
    es: "Opciones, perspectiva, volver a la calle y autopilot",
  },
  "ctl.tMinimapKey": { ca: "Minimapa", es: "Minimapa" },
  "ctl.tMinimap": { ca: "Toca'l per obrir el mapa", es: "Tócalo para abrir el mapa" },
  "opt.escToClose": { ca: "Esc per tancar", es: "Esc para cerrar" },
  "opt.close": { ca: "Tancar les opcions", es: "Cerrar las opciones" },
  // Controls tàctils
  "touch.steer": { ca: "Volant", es: "Volante" },
  "touch.throttle": {
    ca: "Accelerador: amunt accelera, avall frena i fa marxa enrere",
    es: "Acelerador: arriba acelera, abajo frena y da marcha atrás",
  },
  "touch.hop": { ca: "Saltar", es: "Saltar" },
  "touch.shiftUp": { ca: "Pujar de marxa", es: "Subir de marcha" },
  "touch.shiftDown": { ca: "Baixar de marxa", es: "Bajar de marcha" },
  "touch.options": { ca: "Opcions", es: "Opciones" },
  "touch.camera": { ca: "Canviar la perspectiva", es: "Cambiar la perspectiva" },
  "touch.respawn": { ca: "Tornar al carrer més proper", es: "Volver a la calle más cercana" },
  "touch.autopilot": { ca: "Autopilot", es: "Autopilot" },
} satisfies Record<string, Record<Lang, string>>;

export type StringKey = keyof typeof STRINGS;

let current: Lang = "ca";

export function t(key: StringKey): string {
  return STRINGS[key][current];
}

function lookup(key: string | undefined): string | null {
  return key && key in STRINGS ? STRINGS[key as StringKey][current] : null;
}

/** Canvia l'idioma i reescriu tots els textos marcats de la pàgina. */
export function setLang(lang: Lang): void {
  current = lang === "es" ? "es" : "ca";
  document.documentElement.lang = current;
  const each = (attr: string, apply: (el: HTMLElement, text: string) => void): void => {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(`[${attr}]`))) {
      const text = lookup(el.getAttribute(attr) ?? undefined);
      if (text !== null) {
        apply(el, text);
      }
    }
  };
  each("data-i18n", (el, text) => (el.textContent = text));
  each("data-i18n-aria", (el, text) => el.setAttribute("aria-label", text));
  each("data-i18n-title", (el, text) => (el.title = text));
  each("data-i18n-alt", (el, text) => el.setAttribute("alt", text));
}
