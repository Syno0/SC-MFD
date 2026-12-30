// Onglets du MFD. Pour ajouter un onglet : ajouter une entrée ici (widgets intégrés autorisés + disposition par défaut).
// Grille : 20 colonnes × 12 lignes. scope = préfixes des variables proposées dans l'onglet (détection des nouvelles variables).

import { T } from '../i18n.js';

const v = (path, x, y, w, h) => ({ type: 'var', path, x, y, w, h });
const S = 'vehicle.state';
const IDENT = [`${S}.name`, `${S}.class_name`, `${S}.manufacturer`, `${S}.type`];
const VEHICLE_COMMON = ['vname', 'crew', 'journal', 'mastermode', 'hull', 'shields', 'annunciators', 'combatalerts', 'session', 'zone', 'contract', 'nav', 'combatlog', 'party', 'crimestat'];

export const PAGES = [
  {
    id: 'actor', label: T('Character', 'Personnage'), icon: 'person', cols: 20, rows: 12,
    swap: ['crew', 'crimestat'], // remplacé une fois, à la même place, dans les dispositions sauvegardées
    scope: ['actor'],
    widgets: ['conditions', 'journal', 'health', 'heart', 'bodytemp', 'body', 'hydration', 'nutrition', 'intox',
      'oxygen', 'locomotion', 'gravity', 'atmosphere', 'pressure', 'exttemp', 'radiation', 'crew', 'uec', 'session', 'zone', 'contract', 'nav', 'injuries', 'gear', 'party', 'crimestat', 'purchases', 'combatlog'],
    layout: [
      { type: 'conditions', x: 0, y: 0, w: 6, h: 3 },
      { type: 'injuries', x: 0, y: 3, w: 6, h: 3 },
      { type: 'journal', x: 0, y: 6, w: 6, h: 6 },
      { type: 'health', x: 6, y: 0, w: 2, h: 4 },
      { type: 'heart', x: 6, y: 4, w: 2, h: 4 },
      { type: 'bodytemp', x: 6, y: 8, w: 2, h: 4 },
      { type: 'body', x: 8, y: 0, w: 4, h: 12 },
      { type: 'hydration', x: 12, y: 0, w: 2, h: 4 },
      { type: 'nutrition', x: 12, y: 4, w: 2, h: 4 },
      { type: 'intox', x: 12, y: 8, w: 2, h: 4 },
      { type: 'oxygen', x: 14, y: 0, w: 2, h: 4 },
      { type: 'locomotion', x: 16, y: 0, w: 2, h: 4 },
      { type: 'gravity', x: 18, y: 0, w: 2, h: 4 },
      { type: 'atmosphere', x: 14, y: 4, w: 2, h: 4 },
      { type: 'pressure', x: 16, y: 4, w: 2, h: 4 },
      { type: 'exttemp', x: 18, y: 4, w: 2, h: 4 },
      { type: 'radiation', x: 14, y: 8, w: 2, h: 4 },
      { type: 'crimestat', x: 16, y: 8, w: 4, h: 2 },
      { type: 'uec', x: 16, y: 10, w: 4, h: 2 },
    ],
  },
  {
    id: 'flight', needsVehicle: true, label: T('Flight', 'Pilotage'), icon: 'ship', cols: 20, rows: 12, rev: 3,
    scope: [...IDENT, `${S}.flight.state`, `${S}.flight.instruments`, `${S}.master_mode`, `${S}.lights_enabled`],
    widgets: [...VEHICLE_COMMON, 'holo', 'landing', 'doors', 'heading', 'speed', 'altitude', 'fuel', 'boost', 'gmeter'],
    layout: [
      { type: 'vname', x: 0, y: 0, w: 5, h: 2 },
      { type: 'landing', x: 5, y: 0, w: 5, h: 2 },
      { type: 'doors', x: 10, y: 0, w: 5, h: 2 },
      { type: 'mastermode', x: 15, y: 0, w: 5, h: 2 },
      { type: 'speed', x: 0, y: 2, w: 5, h: 5 },
      { type: 'heading', x: 0, y: 7, w: 5, h: 5 },
      { type: 'holo', x: 5, y: 2, w: 10, h: 7 },
      { type: 'boost', x: 5, y: 9, w: 3, h: 3 },
      { type: 'gmeter', x: 8, y: 9, w: 2, h: 3 },
      { type: 'nav', x: 10, y: 9, w: 5, h: 3 },
      { type: 'altitude', x: 15, y: 2, w: 5, h: 3 },
      { type: 'fuel', x: 15, y: 5, w: 5, h: 4 },
      { type: 'combatalerts', x: 15, y: 9, w: 5, h: 3 },
    ],
  },
  {
    // Systèmes + assistances de vol (l'ancien onglet Assistances : IFCS ici, HUD/options et retour de force au fourre-tout).
    // rev : la disposition sauvegardée d'une révision antérieure est remplacée une fois par celle-ci (dashboard.js).
    id: 'systems', needsVehicle: true, label: T('Systems', 'Systèmes'), icon: 'reactor', cols: 20, rows: 12, rev: 5,
    scope: [`${S}.health`, `${S}.power`, `${S}.annunciators`, `${S}.shields`, `${S}.doors`, `${S}.flight.settings`],
    widgets: [...VEHICLE_COMMON, 'power', 'doors', 'ifcs', 'flightopts', 'ffb'],
    layout: [
      { type: 'ifcs', x: 0, y: 0, w: 14, h: 4 },
      { type: 'power', x: 0, y: 4, w: 14, h: 8 },
      { type: 'hull', x: 14, y: 0, w: 3, h: 6 },
      { type: 'shields', x: 17, y: 0, w: 3, h: 6 },
      { type: 'annunciators', x: 14, y: 6, w: 6, h: 6 },
    ],
  },
  {
    id: 'combat', needsVehicle: true, label: 'Combat', icon: 'crosshair', cols: 20, rows: 12, rev: 3,
    scope: ['weapons'],
    widgets: [...VEHICLE_COMMON, 'holo', 'fightlog', 'weapons', 'cms', 'wsettings'],
    layout: [
      { type: 'holo', x: 0, y: 0, w: 9, h: 6 },
      { type: 'weapons', x: 0, y: 6, w: 9, h: 6 },
      { type: 'cms', x: 9, y: 0, w: 3, h: 4 },
      { type: 'hull', x: 12, y: 0, w: 4, h: 4 },
      { type: 'shields', x: 16, y: 0, w: 4, h: 4 },
      { type: 'wsettings', x: 9, y: 4, w: 11, h: 3 },
      { type: 'fightlog', x: 9, y: 7, w: 7, h: 5 },
      { type: 'combatalerts', x: 16, y: 7, w: 4, h: 3 },
      { type: 'mastermode', x: 16, y: 10, w: 4, h: 2 },
    ],
  },
  {
    // Carte 3D : position tirée de la télémétrie (nom du lieu, saut en cours), coordonnées de data/starmap.json (starmap-pos.js).
    id: 'map', label: T('Map', 'Carte'), icon: 'map', cols: 20, rows: 12,
    scope: ['actor.state.location'],
    widgets: ['starmap', 'mappos', 'trips', 'nav', 'contract', 'zone', 'session', 'journal'],
    layout: [
      { type: 'starmap', x: 0, y: 0, w: 14, h: 12 },
      { type: 'mappos', x: 14, y: 0, w: 6, h: 4 },
      { type: 'nav', x: 14, y: 4, w: 6, h: 4 },
      { type: 'trips', x: 14, y: 8, w: 6, h: 4 },
    ],
  },
  {
    // Infos lues dans Game.log par le pont (shard, serveur, build) : s'affichent même sans télémétrie.
    id: 'session', label: 'Session', icon: 'data', cols: 20, rows: 12,
    scope: [],
    widgets: ['session', 'zone', 'contract', 'nav', 'journal', 'combatlog', 'purchases', 'injuries', 'gear', 'party', 'crimestat', 'perf', 'playtime', 'uec', 'crew', 'vname'],
    layout: [
      { type: 'session', x: 0, y: 0, w: 7, h: 8 },
      { type: 'purchases', x: 0, y: 8, w: 7, h: 4 },
      { type: 'zone', x: 7, y: 0, w: 6, h: 3 },
      { type: 'nav', x: 7, y: 3, w: 6, h: 4 },
      { type: 'contract', x: 7, y: 7, w: 6, h: 5 },
      { type: 'journal', x: 13, y: 0, w: 7, h: 6 },
      { type: 'combatlog', x: 13, y: 6, w: 7, h: 4 },
      { type: 'playtime', x: 13, y: 10, w: 7, h: 2 },
    ],
  },
  {
    // Fourre-tout : app.js y place, au démarrage, les widgets (et les tuiles `extra`) absents des dispositions des autres
    // onglets (sauvegardées ou par défaut). Le tiroir et le badge y listent les variables affichées nulle part.
    id: 'misc', label: T('Misc', 'Fourre-tout'), icon: 'grid', iconOnly: true, cols: 20, rows: 12, catchAll: true, rev: 2,
    scope: ['actor', 'vehicle', 'weapons', 'game', 'force_feedback', 'turret'],
    widgets: [], layout: [],
    extra: [v(`${S}.lights_enabled`, 0, 0, 3, 4), v(`${S}.flight.instruments.atmospheric_density`, 0, 0, 3, 4)],
    empty: T('Every widget is already shown on another tab.', 'Tous les widgets sont déjà affichés dans les autres onglets.'),
  },
];
