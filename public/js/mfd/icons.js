// Icônes SVG (dessinées pour ce projet), viewBox 24×24, couleur = currentColor.

const s = (body, extra = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" ${extra}>${body}</svg>`;
const stroke = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

function radiation() {
  // trèfle : trois secteurs de 60° autour d'un disque
  const wedge = (a) => {
    const r1 = 3.2, r2 = 9.5, rad = (d) => (d - 90) * Math.PI / 180;
    const p = (r, d) => `${(12 + r * Math.cos(rad(d))).toFixed(2)} ${(12 + r * Math.sin(rad(d))).toFixed(2)}`;
    return `M${p(r1, a - 30)} L${p(r2, a - 30)} A${r2} ${r2} 0 0 1 ${p(r2, a + 30)} L${p(r1, a + 30)} A${r1} ${r1} 0 0 0 ${p(r1, a - 30)}Z`;
  };
  return s(`<circle cx="12" cy="12" r="2" fill="currentColor"/><path fill="currentColor" d="${wedge(0)} ${wedge(120)} ${wedge(240)}"/>`);
}

export const ICONS = {
  download: s(`<path ${stroke} d="M12 3v12M7 10.5l5 5 5-5M4 20.5h16"/>`),
  person: s('<circle cx="12" cy="7" r="4" fill="currentColor"/><path fill="currentColor" d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z"/>'),
  rover: s('<path fill="currentColor" fill-rule="evenodd" d="M3 6.2h11.5c.6 0 1.1.3 1.4.8l2.3 3.6 2.9.9c.6.2.9.7.9 1.3V16h-1.2a3 3 0 0 0-5.8 0H9.2a3 3 0 0 0-5.8 0H2V7.2c0-.6.4-1 1-1zM12 8v2.9h4L14.200 8zM4.500 8v2.900H10V8z"/>'
    + '<circle cx="6.300" cy="16.800" r="2.100" fill="currentColor"/><circle cx="17.900" cy="16.800" r="2.100" fill="currentColor"/>'),
  ship: s('<path fill="currentColor" d="M12 2l3 7 6 4v3l-6-1.5-1 4.5 2.5 2v1H7.5v-1L10 19l-1-4.5L3 16v-3l6-4z"/>'),
  health: s('<path fill="currentColor" d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z"/>'),
  drop: s('<path fill="currentColor" d="M12 2.5S5 10.2 5 14.6a7 7 0 0 0 14 0C19 10.2 12 2.5 12 2.5z"/>'),
  // fourchette (trois dents) et couteau (dos droit, tranchant courbe), pleins
  food: s('<path fill="currentColor" d="M5 3.2a.7.7 0 0 1 1.4 0V7.5h.9V3.2a.7.7 0 0 1 1.4 0V7.5h.9V3.2a.7.7 0 0 1 1.4 0V9c0 1.6-1 2.6-2 3v8.8a1 1 0 0 1-2 0V12c-1-.4-2-1.4-2-3z'
    + 'M19.2 3.2v17.6a1.2 1.2 0 0 1-2.4 0V14.2h-1c-.9 0-1.5-.7-1.5-1.6 0-4.9 1.6-8.5 3.8-9.9.5-.3 1.1 0 1.1.5z"/>'),
  pill: s('<g transform="rotate(-45 12 12)"><rect x="4" y="8.5" width="16" height="7" rx="3.5" ' + stroke + '/><path d="M12 8.5h4.5A3.5 3.5 0 0 1 20 12a3.5 3.5 0 0 1-3.5 3.5H12z" fill="currentColor"/></g>'),
  o2: s('<text x="11" y="17" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor" font-family="Bahnschrift, Segoe UI, sans-serif">O</text><text x="19" y="21" text-anchor="middle" font-size="8" font-weight="700" fill="currentColor" font-family="Bahnschrift, Segoe UI, sans-serif">2</text>'),
  radiation: radiation(),
  thermo: s('<path d="M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z" ' + stroke + '/><circle cx="12" cy="16.5" r="2" fill="currentColor"/>'),
  lungs: s('<path fill="currentColor" d="M11 3h2v7.2c.6 1 1.6 1.6 2.7 1.8L15 8.3c.1-1.4 1-2.3 2-2.3 2.6 0 4.5 5.2 4.5 10.6 0 3-1.9 4.2-4.2 3.3l-1.8-.7c-.9-.4-1.5-1.3-1.5-2.3v-3.4c-.8-.3-1.5-.8-2-1.4-.5.6-1.2 1.1-2 1.4V17c0 1-.6 1.9-1.5 2.3l-1.8.7C4.4 20.8 2.5 19.6 2.5 16.6 2.5 11.2 4.4 6 7 6c1 0 1.9.9 2 2.3l-.7 3.7c1.1-.2 2.1-.8 2.7-1.8z"/>'),
  pressure: s('<path d="M12 2v6M9.5 5.5 12 8l2.5-2.5M12 22v-6M9.5 18.5 12 16l2.5 2.5M2 12h6M5.5 9.5 8 12l-2.5 2.5M22 12h-6M18.5 9.5 16 12l2.5 2.5" ' + stroke + '/>'),
  gravity: s('<circle cx="12" cy="4" r="2" fill="currentColor"/><path d="M12 7.5v8M8 12l4 4 4-4M4 20.5h16" ' + stroke + '/>'),
  walk: s('<circle cx="13" cy="4" r="2" fill="currentColor"/><path d="M10 21l2.5-6 2.5 2.5V21M8 12l2.5-3.5h3L16 12l2 1M12.5 8.5 11 14" ' + stroke + '/>'),
  // siège de pilote vu de profil : appui-tête et dossier inclinés, accoudoir, assise, pied et socle
  seat: s('<g fill="currentColor"><path d="M6.6 2.2h2.3c.7 0 1.3.4 1.5 1.1l3 8.7H8.9L5.2 4.2a1.4 1.4 0 0 1 1.4-2z"/>'
    + '<rect x="10.6" y="9.4" width="6.6" height="1.8" rx=".9"/><rect x="7.6" y="12.8" width="11.6" height="3.2" rx="1.6"/>'
    + '<rect x="11.8" y="16" width="2.6" height="3.4"/><rect x="7.8" y="19.2" width="10.6" height="2.3" rx="1.15"/></g>'),
  eva: s('<circle cx="12" cy="7" r="4" ' + stroke + '/><path d="M9.5 6.5h5" ' + stroke + '/><path d="M6 21v-5a6 6 0 0 1 12 0v5M3 13l3 2M21 13l-3 2" ' + stroke + '/>'),
  role: s('<path d="M12 2l8 3v6c0 5-3.4 9-8 11-4.6-2-8-6-8-11V5z" ' + stroke + '/><path d="M8.5 12l2.5 2.5 4.5-5" ' + stroke + '/>'),
  coin: s('<circle cx="12" cy="12" r="9" ' + stroke + '/><path d="M15 8.5c-.7-.9-1.8-1.4-3-1.4-1.9 0-3.2 1-3.2 2.4 0 3.2 6.6 1.8 6.6 5 0 1.4-1.4 2.4-3.4 2.4-1.3 0-2.5-.5-3.2-1.4M12 5v2M12 17v2" ' + stroke + '/>'),
  alert: s('<path d="M12 3 2 20h20z" ' + stroke + '/><path d="M12 10v4" ' + stroke + '/><circle cx="12" cy="17" r="1.2" fill="currentColor"/>'),
  log: s('<path d="M5 4h14v16H5zM8.5 9h7M8.5 12.5h7M8.5 16h4" ' + stroke + '/>'),
  heart: s('<path fill="currentColor" d="M12 20.5 4.2 12.8A4.9 4.9 0 0 1 12 6.6a4.9 4.9 0 0 1 7.8 6.2z"/>'),
  data: s('<path d="M4 6h16M4 12h16M4 18h10" ' + stroke + '/>'),
  quantum: s('<ellipse cx="12" cy="12" rx="9.5" ry="4" ' + stroke + '/><path d="M12 3.5v17M8.5 7 12 3.5 15.5 7M8.5 17l3.5 3.5 3.5-3.5" ' + stroke + '/>'),
  grid: s('<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" ' + stroke + '/>'),
  edit: s('<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" ' + stroke + '/>'),
  plus: s('<path d="M12 5v14M5 12h14" ' + stroke + '/>'),
  close: s('<path d="M6 6l12 12M18 6 6 18" ' + stroke + '/>'),
  eyeOff: s('<path d="M3 3l18 18M10.6 6.2A10 10 0 0 1 12 6c5 0 9 6 9 6a17 17 0 0 1-3 3.6M6.6 7.7C4.3 9.3 3 12 3 12s4 6 9 6c1.5 0 2.9-.4 4.1-1.1M9.9 10a3 3 0 0 0 4.2 4.2" ' + stroke + '/>'),
  eye: s('<path d="M3 12s4-6 9-6 9 6 9 6-4 6-9 6-9-6-9-6z" ' + stroke + '/><circle cx="12" cy="12" r="3" ' + stroke + '/>'),
  resize: s('<path d="M20 10v10H10M20 20 13 13M20 15v5h-5" ' + stroke + '/>'),
  move: s('<path d="M12 3v18M3 12h18M12 3 9.5 5.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5" ' + stroke + '/>'),
  reset: s('<path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4" ' + stroke + '/>'),
  lock: s('<path d="M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3M12 14.5v2" ' + stroke + '/>'),
  lamp: s('<path d="M11 5c-5 0-7 3-7 7s2 7 7 7zM15 7h5M15 12h5M15 17h5" ' + stroke + '/>'),
  screens: s('<path d="M3 4h18v12H3zM12 16v4M8 20h8" ' + stroke + '/>'),
  fullscreen: s('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" ' + stroke + '/>'),
  check: s('<path d="M5 12.5l4.5 4.5L19 7.5" ' + stroke + '/>'),
  bullets: s('<path fill="currentColor" d="M5 9c0-3 1.5-5 1.5-5S8 6 8 9v10H5zM10.5 9c0-3 1.5-5 1.5-5s1.5 2 1.5 5v10h-3zM16 9c0-3 1.5-5 1.5-5S19 6 19 9v10h-3z"/><path d="M4 21h16" ' + stroke + '/>'),
  chevrons: s('<path d="M3 6l5 6-5 6M10 6l5 6-5 6M17 6l4 6-4 6" ' + stroke + '/>'),
  shield: s('<path d="M12 2.5l8 3v6c0 5-3.4 8.8-8 10.5C7.4 20.3 4 16.5 4 11.5v-6z" ' + stroke + '/><circle cx="12" cy="11.5" r="3" ' + stroke + '/>'),
  snow: s('<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 3.5l3 2.5 3-2.5M9 20.5l3-2.5 3 2.5" ' + stroke + '/>'),
  radar: s('<circle cx="12" cy="12" r="9" ' + stroke + '/><circle cx="12" cy="12" r="5" ' + stroke + '/><path d="M12 12l6-6" ' + stroke + '/><circle cx="12" cy="12" r="1.5" fill="currentColor"/>'),
  clock: s('<circle cx="12" cy="12" r="9" ' + stroke + '/><path d="M12 6.5V12l3.8 2.3" ' + stroke + '/>'),
  rotate: s('<path d="M20 12a8 8 0 1 1-2.6-5.9M20 3.5V8h-4.5" ' + stroke + '/>'),
  // carte : étoile, deux orbites, une planète sur chacune
  map: s('<circle cx="12" cy="12" r="2.2" fill="currentColor"/><circle cx="12" cy="12" r="5.6" ' + stroke + '/><circle cx="12" cy="12" r="9.6" ' + stroke + '/><circle cx="16" cy="8" r="1.9" fill="currentColor"/><circle cx="4.6" cy="17.400" r="2.3" fill="currentColor"/>'),
  locate: s('<circle cx="12" cy="12" r="6.500" ' + stroke + '/><circle cx="12" cy="12" r="2.200" fill="currentColor"/><path d="M12 2v3.500M12 18.500V22M2 12h3.500M18.500 12H22" ' + stroke + '/>'),
  minus: s('<path d="M5 12h14" ' + stroke + '/>'),
  cog: s('<path fill="currentColor" fill-rule="evenodd" stroke="currentColor" stroke-width=".8" stroke-linejoin="round" d="M10.03 4.87L10.26 1.85L13.74 1.85L13.97 4.87L15.65 5.56L17.95 3.59L20.41 6.05L18.44 8.35L19.13 10.03L22.15 10.26L22.15 13.74L19.13 13.97L18.44 15.65L20.41 17.95L17.95 20.41L15.65 18.44L13.97 19.13L13.74 22.15L10.26 22.15L10.03 19.13L8.35 18.44L6.05 20.41L3.59 17.95L5.56 15.65L4.87 13.97L1.85 13.74L1.85 10.26L4.87 10.03L5.56 8.35L3.59 6.05L6.05 3.59L8.35 5.56zM12 8.4a3.6 3.6 0 1 0 0 7.2a3.6 3.6 0 1 0 0-7.2z"/>'),
  reactor: s('<rect x="3" y="5" width="18" height="14" rx="2" ' + stroke + '/><path d="M13 8l-3 4.5h4L11 17" ' + stroke + '/>'),
  life: s('<path d="M12 21s-8-4.6-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 6.4-8 11-8 11z" ' + stroke + '/><path d="M7 12h3l1.5-3 2 6 1.5-3h2" ' + stroke + '/>'),
  emit: s('<path d="M12 21V11M8 7a5.6 5.6 0 0 1 8 0M5 4a10 10 0 0 1 14 0" ' + stroke + '/><circle cx="12" cy="11" r="2" fill="currentColor"/>'),
  fuel: s('<path d="M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h14M8 7h4M15 9h2a2 2 0 0 1 2 2v6a1.5 1.5 0 0 0 3 0V8l-3-3" ' + stroke + '/>'),
  flame: s('<path d="M12 22c4 0 7-2.7 7-7 0-4.5-4-7-4-11-2.5 1.5-4 4-4 6.5C9.5 9 8.5 8 8 6.5 6 8.5 5 11.5 5 15c0 4.3 3 7 7 7z" ' + stroke + '/>'),
  gear: s('<path d="M4 4h16M12 4v7M7 11h10l-1.5 4h-7zM9 15l-2 5M15 15l2 5" ' + stroke + '/><circle cx="7" cy="20.5" r="1.2" fill="currentColor"/><circle cx="17" cy="20.5" r="1.2" fill="currentColor"/>'),
  door: s('<path d="M5 21V4h11v17M3 21h18M13 12.5h.01" ' + stroke + '/>'),
  crosshair: s('<circle cx="12" cy="12" r="8" ' + stroke + '/><path d="M12 2v5M12 17v5M2 12h5M17 12h5" ' + stroke + '/>'),
  decoy: s('<circle cx="7" cy="16" r="2.5" fill="currentColor"/><circle cx="14" cy="10" r="2" fill="currentColor"/><circle cx="19" cy="5" r="1.5" fill="currentColor"/><path d="M4 21l3-3M9 14l3-2M16 8l2-1.5" ' + stroke + '/>'),
  noise: s('<path d="M3 12h2l2-6 3 12 3-9 2 6 2-3h4" ' + stroke + '/>'),
  battery: s('<rect x="2" y="7" width="18" height="11" rx="1.5" ' + stroke + '/><path d="M22 11v3M6 12.5h4M8 10.5v4M13 12.5h4" ' + stroke + '/>'),
  spark: s('<path fill="currentColor" d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2z"/>'),
};

export const icon = (name) => ICONS[name] ?? ICONS.data;
