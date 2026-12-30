// Suivi léger de Game.log : session (build, shard, serveur DGS), zone (armistice, espace surveillé, juridiction),
// lieu, contrat en cours (objectifs, fin de mission), destination quantique (et arrivée), vaisseau piloté / à bord, bilan de
// combat, achats, blessures, respiration, équipement porté, groupe, et événements pour le Journal (vaisseaux détruits,
// hangar, morts, achats, butin, tram…).
//
// La télémétrie gRPC ne donne aucune info de session ; Game.log, si. Pour ne pas gêner le jeu :
//   - un simple stat() toutes les `intervalMs` (2 s), aucune surveillance système de fichiers ;
//   - seuls les octets ajoutés depuis la dernière lecture sont lus, par blocs de 256 Ko ;
//   - le fichier est ouvert en lecture seule le temps de la lecture (Node partage lecture/écriture/suppression :
//     le jeu peut continuer à écrire, renommer ou recréer le fichier) ;
//   - au lancement du jeu, Game.log est recréé → on le détecte (taille qui baisse / date de création) et on relit.
// Branche (LIVE, PTU…) : toujours automatique = le Game.log modifié le plus récemment, réévalué à chaque passage.
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { StringDecoder } from 'node:string_decoder';
import { T } from './i18n.js';

const BRANCHES = ['LIVE', 'PTU', 'EPTU', 'TECH-PREVIEW', 'HOTFIX'];
const CHUNK = 256 * 1024;

const REGIONS = [ // préfixe de la région dans le nom de shard (pub_euw1b_…)
  ['euw', T('Europe West', 'Europe Ouest')], ['eun', T('Europe North', 'Europe Nord')], ['euc', T('Europe Central', 'Europe Centre')], ['use', T('US East', 'États-Unis Est')],
  ['usw', T('US West', 'États-Unis Ouest')], ['usc', T('US Central', 'États-Unis Centre')], ['apse', T('Asia-Pacific Southeast', 'Asie-Pacifique Sud-Est')],
  ['apne', T('Asia-Pacific Northeast', 'Asie-Pacifique Nord-Est')], ['ape', T('Asia-Pacific East', 'Asie-Pacifique Est')], ['aps', T('Asia-Pacific South', 'Asie-Pacifique Sud')],
  ['aus', T('Australia', 'Australie')], ['sae', T('South America', 'Amérique du Sud')],
];
const regionName = (code) => REGIONS.find(([p]) => code?.startsWith(p))?.[1] ?? null;

const MAX_EVENTS = 40;

export const freshState = (file, branch) => ({
  file, branch,
  version: null, changelist: null, env: null, handle: null, playerId: null,
  gameStartedAt: null, logUpdatedAt: null,
  telemetryService: null, // 'on' | 'off' (service gRPC local enregistré ou non)
  phase: 'menu',          // menu | pu | disconnected
  server: null,           // {address, port, shard, region, regionName, locationId, joinedAt}
  disconnect: null,       // {at, reason}
  joins: 0,
  loading: false,         // changement de serveur en cours (Change Server Start → End)
  zone: { armistice: null, monitored: null, jurisdiction: null, private: null, at: null }, // notifications du HUD
  location: null,         // {raw, name, area, at} : station / ville (quand le jeu interroge l'inventaire du lieu)
  contract: null,         // {missionId, title, state: active|complete|failed|abandoned|expired|…, objective, acceptedAt, endedAt,
                          //  progress: {done, total} (objectifs visibles de la mission)}
  objectives: {},         // missionId → {objectiveId: 'inprogress'|'completed'|'withdrawn'|…} (20 missions au plus)
  contracts: {},          // missionId → {title, ended} : contrats acceptés pendant la session (50 au plus), pas seulement le dernier
  // missions terminées pendant la session (ended : ids déjà comptés ; done : 5 derniers contrats réussis {id, title, at})
  missions: { completed: 0, failed: 0, ended: [], done: [] },
  nav: null,              // {destination, label, start, fuel, at, arrivedAt} : dernière destination quantique choisie
  markers: [],            // [{id (objectif), missionId, title, pos: [x, y, z] km, at}] : objectifs placés dans le système solaire (carte)
  ship: null,             // {cls, name, piloting, at} : dernier vaisseau dont on a pris / relâché les commandes
  aboard: null,           // {name, owner, at} : canal de bord rejoint (« You have joined channel 'RSI Ursa Medivac : X' »)
  // kills : personnages tués (Actor Death, absent du log en 4.10) ; shipKills : vaisseaux détruits par le joueur ;
  // attacker : {name, target, at, hits} (impacts reçus, absent du log en 4.10)
  combat: { kills: 0, shipKills: 0, deaths: 0, lastKill: null, lastDeath: null, attacker: null },
  killedShips: [],        // identifiants des vaisseaux déjà comptés (neutralisé puis détruit = 1 seul)
  purchases: { total: 0, count: 0, last: [] }, // last : [{item, qty, price, shop, at}] (plus récent en premier)
  pendingBuy: null,       // demande d'achat en attente de la réponse de la boutique
  injuries: [],           // [{part, key, severity, tier, at}] : blessures signalées depuis la dernière mort (parties précédentes comprises)
  injuriesOf: null,       // personnage des blessures reprises des parties précédentes
  breathing: { suffocating: false, depressurized: false, at: null },
  gear: {},               // emplacement → {id, cls, name, at} : équipement porté (AttachmentReceived / StoreItem)
  // groupe : ids suivis par les marqueurs de groupe (soi compris), noms connus, dernière activité par membre
  party: { ids: [], names: {}, activity: [] },
  transit: null,          // {at} : à bord d'un tram / ascenseur
  events: [],             // [{id, at, text, level, icon, kind}] pour le Journal (les plus récents à la fin)
  eventSeq: 0,
});

const ts = (line) => line.match(/^<(\d{4}-\d\d-\d\dT[\d:.]+Z)>/)?.[1] ?? null;

/** kind : catégorie des filtres de la page (JOURNAL_CATS dans widgets.js ; absent = « Autres »).
 *  'combat', 'ships' (vaisseaux des autres) et 'injury' sont repris aussi par le journal de combat (fightlog.js). */
function addEvent(s, line, text, level = 'info', icon = 'log', kind = undefined) {
  const last = s.events.at(-1), at = ts(line);
  if (last && last.text === text && Math.abs(Date.parse(at) - Date.parse(last.at)) < 3000) return; // doublon rapproché
  s.events.push({ id: ++s.eventSeq, at, text, level, icon, kind });
  if (s.events.length > MAX_EVENTS) s.events.splice(0, s.events.length - MAX_EVENTS);
}

// ---- noms lisibles
const MAKERS = {
  AEGS: 'Aegis', ANVL: 'Anvil', ARGO: 'Argo', BANU: 'Banu', CNOU: 'C.O.', CRUS: 'Crusader', DRAK: 'Drake', ESPR: 'Esperia',
  GAMA: 'Gatac', GLSN: 'Gallenson', GRIN: 'Greycat', KRIG: 'Kruger', MISC: 'MISC', MRAI: 'Mirai', ORIG: 'Origin', RSI: 'RSI',
  TMBL: 'Tumbril', VNCL: 'Vanduul', XIAN: 'Aopoa', XNAA: 'Aopoa', AOPOA: 'Aopoa', CONS: 'Consolidated Outland',
  // fabricants d'armes (arme utilisée pour une victime)
  KLWE: 'Klaus & Werner', HRST: 'Hurston', BEHR: 'Behring', GATS: 'Gallenson', APAR: 'Apocalypse Arms', MXOX: 'MaxOx',
  AMRS: 'Amon & Reese', KBAR: 'Knightbridge', JOKR: 'Joker', PRAR: 'Preacher', NOVP: 'Nova Pyrotechnica', KSAR: 'Kastak Arms',
};
const spaced = (t) => t.replace(/_/g, ' ').replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/\s+/g, ' ').trim();
export function prettyShip(cls) {
  if (!cls) return '?';
  const [maker, ...rest] = cls.replace(/_GS$/, '').split('_'); // _GS : suffixe interne (Constellation refaite)
  return MAKERS[maker] ? `${spaced(rest.join('_'))} (${MAKERS[maker]})` : spaced(cls);
}
const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
/** Destination quantique : LOC_rs_ext_stan-magnus_jp1 → « Point de saut Stanton → Magnus », levski_all-001 → « Levski » */
export function prettyPlace(raw) {
  if (!raw) return null;
  if (/^MISSION_QT/i.test(raw)) return T('Mission marker', 'Balise de mission');
  if (/^PartyMemberMarker/i.test(raw)) return T('Party member', 'Membre du groupe');
  if (/^NavPoint/i.test(raw)) return T('Nav Point', 'Point de navigation');
  let m = raw.match(/([a-z]+)-([a-z]+)_jp\d*/i);
  const SYS = { stan: 'Stanton', pyro: 'Pyro', nyx: 'Nyx', magnus: 'Magnus', terra: 'Terra', castra: 'Castra' };
  if (m) return T(`${SYS[m[1].toLowerCase()] ?? cap(m[1])} → ${SYS[m[2].toLowerCase()] ?? cap(m[2])} Jump Point`, `Point de saut ${SYS[m[1].toLowerCase()] ?? cap(m[1])} → ${SYS[m[2].toLowerCase()] ?? cap(m[2])}`);
  const t = raw.replace(/^LOC_/i, '').replace(/^rs_(ext|int)_/i, '').replace(/_all\b/i, '').replace(/[-_]\d+$/, '');
  return spaced(t.replace(/-/g, ' ')).split(' ').map(cap).join(' ');
}
/** Lieu d'inventaire : Stanton4_NewBabbage → {name: 'New Babbage', area: 'Stanton 4'} */
function prettyLocation(raw) {
  const named = raw.match(/\(([^)]+)\)\s*$/); // PTU : « location_ht_…_settlementmedium (Covalex Quarters S0KD16) »
  if (named) return { name: named[1].trim(), area: null };
  const parts = raw.split('_');
  const name = spaced(parts.length > 1 ? parts.slice(1).join('_') : raw);
  return { name, area: parts.length > 1 ? spaced(parts[0]) : null };
}
const REASONS = { Collision: 'collision', Ejection: T('ejection', 'éjection'), Combat: 'combat', SelfDestruct: T('self-destruct', 'autodestruction'), Crash: 'crash' };
const DAMAGE = {
  Crash: 'crash', Suicide: 'suicide', VehicleDestruction: T('vehicle destruction', 'destruction du vaisseau'), Bullet: T('bullet', 'balle'), Explosion: 'explosion',
  Energy: T('energy weapon', 'tir énergétique'), Melee: T('melee', 'corps à corps'), Collision: 'collision', Suffocation: T('asphyxiation', 'asphyxie'), Fall: T('fall', 'chute'),
  BleedOut: T('blood loss', 'hémorragie'), Radiation: T('radiation', 'radiations'), Hazard: T('hazard', 'environnement'),
};
/** Retire l'identifiant d'entité final (…_5171044411173) et le suffixe des vaisseaux PNJ (_PU_AI_CRIM). */
const stripId = (n) => n?.replace(/_\d{6,}$/, '').replace(/_PU_AI_\w+$/, '').replace(/_PU$/, '') ?? n;
const isShipClass = (n) => !!MAKERS[n?.split('_')[0]];
const NPC_WORDS = {
  Criminal: T('criminal', 'criminel'), Pirate: 'pirate', UEE: 'UEE', Security: T('security', 'sécurité'), Civilian: T('civilian', 'civil'), Outlaw: T('outlaw', 'hors-la-loi'),
  Vanduul: 'vanduul', Xenothreat: 'Xenothreat', Bounty: T('bounty', 'prime'), Mercenary: T('mercenary', 'mercenaire'), Advocacy: 'Advocacy',
};
const NPC_ROLES = { Pilot: T('pilot', 'pilote'), Gunner: T('gunner', 'artilleur'), Grunt: T('soldier', 'soldat'), Guard: T('guard', 'garde'), Soldier: T('soldier', 'soldat'), Crew: T('crew', 'équipage'), Sniper: T('sniper', 'tireur d’élite') };
const NPC_SIZE = { Light: T('light', 'léger'), Medium: T('medium', 'moyen'), Heavy: T('heavy', 'lourd'), Elite: T('elite', 'élite'), Boss: T('boss', 'chef') };
/** PU_Pilots-Human-Criminal-Pilot_Light → « PNJ pilote criminel (léger) » ; un joueur garde son pseudo. */
export function prettyActor(raw) {
  const n = stripId(raw);
  if (!n || n === 'unknown') return null;
  if (/^AIModule_Unmanned/i.test(n)) return T('Automated turret', 'Tourelle automatique');
  if (!/^(PU_|NPC_|AI_)/.test(n) && !n.includes('Human-')) return n; // pseudo de joueur
  const words = (n.split('Human-')[1] ?? n.replace(/^(PU|NPC|AI)_/, '')).split(/[-_]/).filter(Boolean);
  const role = words.map((w) => NPC_ROLES[w]).find(Boolean);
  const size = words.map((w) => NPC_SIZE[w]).find(Boolean);
  const rest = words.filter((w) => !NPC_ROLES[w] && !NPC_SIZE[w]).map((w) => NPC_WORDS[w] ?? w.toLowerCase());
  const sz = size ? ` (${size})` : '';
  return T(['NPC', ...rest, role].filter(Boolean).join(' ') + sz, ['PNJ', role, ...rest].filter(Boolean).join(' ') + sz);
}
const ITEM_MAKERS = {
  crlf: 'CureLife', grin: 'Greycat', behr: 'Behring', ksar: 'Kastak Arms', gmni: 'Gemini', klwe: 'Klaus & Werner', rrs: 'RRS',
  rsi: 'RSI', vgl: 'Virgil', volt: 'VOLT', nvtc: 'NV-TAC', cds: 'Clark Defense Systems', lbco: 'Lightning Bolt Co.', apar: 'Apocalypse Arms', sasu: 'Sakura Sun',
};
// noms courants des armes / consommables (les armures gardent leur nom de produit)
const ITEM_FR = [
  [/^consumable healing\b.*/i, T('MedPen', 'MédiPen')], [/^consumable\b\s*/i, ''], [/^gren frag\b/i, T('Frag Grenade', 'Grenade à fragmentation')],
  [/^gren\b/i, 'Grenade'], [/^medgun\b.*vial/i, T('Medical Gun Refill', 'Fiole de pistolet médical')], [/^medgun\b/i, T('Medical Gun', 'Pistolet médical')],
  [/^multitool\b/i, T('Multi-Tool', 'Multi-outil')], [/^tractor\b/i, T('Tractor Beam', 'Rayon tracteur')], [/^rifle ballistic\b/i, T('Ballistic Rifle', 'Fusil balistique')],
  [/^rifle energy\b/i, T('Energy Rifle', 'Fusil énergétique')], [/^sniper ballistic\b/i, T('Ballistic Sniper Rifle', 'Sniper balistique')], [/^sniper energy\b/i, T('Energy Sniper Rifle', 'Sniper énergétique')],
  [/^smg ballistic\b/i, T('Ballistic SMG', 'Pistolet-mitrailleur balistique')], [/^smg energy\b/i, T('Energy SMG', 'Pistolet-mitrailleur énergétique')],
  [/^pistol ballistic\b/i, T('Ballistic Pistol', 'Pistolet balistique')], [/^pistol energy\b/i, T('Energy Pistol', 'Pistolet énergétique')],
  [/^shotgun ballistic\b/i, T('Ballistic Shotgun', 'Fusil à pompe balistique')], [/^shotgun energy\b/i, T('Energy Shotgun', 'Fusil à pompe énergétique')],
  [/^lmg ballistic\b/i, T('Ballistic LMG', 'Mitrailleuse balistique')], [/^lmg energy\b/i, T('Energy LMG', 'Mitrailleuse énergétique')], [/^undersuit\b/i, T('Undersuit', 'Sous-combinaison')],
];
const ITEM_NOISE = /\b(msn|rwd|grey|gray|yellow|black|white|red|blue|green|tan|orange|purple|pink|brown|lux|[a-z]*\d+[a-z]*)\b/gi;
/** crlf_consumable_healing_01 → « MédiPen (CureLife) » ; behr_rifle_ballistic_03_mag → « Chargeur · Fusil balistique (Behring) » */
function prettyItem(raw) {
  const [maker, ...rest] = raw.replace(/_\d+$/, '').replace(/^Harvestable_(Trophy_)?(\dH_)?/i, '').split('_');
  let name = spaced((ITEM_MAKERS[maker] ? rest : [maker, ...rest]).join(' ')).replace(ITEM_NOISE, '').replace(/\s+/g, ' ').trim();
  const mag = /\bmag$/i.test(name);
  if (mag) name = name.replace(/\s*\bmag$/i, '');
  for (const [re, fr] of ITEM_FR) if (re.test(name)) { name = name.replace(re, fr).trim(); break; }
  name = cap(name || raw);
  return `${mag ? T('Magazine · ', 'Chargeur · ') : ''}${name}${ITEM_MAKERS[maker] ? ` (${ITEM_MAKERS[maker]})` : ''}`;
}
const prettyShop = (raw) => spaced(raw.replace(/^SCShop_/i, '').replace(/_\d+$/, ''));
const INJURY_SEV = { Minor: T('minor', 'légère'), Moderate: T('moderate', 'modérée'), Major: T('severe', 'grave'), Severe: T('severe', 'grave'), Critical: T('critical', 'critique') };
const BODY = { 'left arm': T('left arm', 'bras gauche'), 'right arm': T('right arm', 'bras droit'), 'left leg': T('left leg', 'jambe gauche'), 'right leg': T('right leg', 'jambe droite'), head: T('head', 'tête'), torso: T('torso', 'torse'), chest: T('torso', 'torse') };
/** Clé stable de la zone du corps (silhouette du MFD) : left_leg, head, torso… */
const bodyKey = (part) => ({ chest: 'torso', body: 'torso' })[part] ?? part.replace(/\s+/g, '_');
const fmtAuec = (n) => `${T(Math.round(n).toLocaleString('en-GB'), Math.round(n).toLocaleString('fr-FR'))} aUEC`;

// ---- équipement : emplacements suivis (port du log). Les accessoires d'arme (magazine_attach, optics_attach…)
// et les ports du corps (tête, mobiGlas…) sont ignorés.
const GEAR_PORT = /^(Armor_(Helmet|Undersuit|Torso|Arms|Legs)|backpack|wep_stocked_\d|wep_sidearm|utility_attach_\d|medPen_attach_\d|grenade_attach_\d|magazine_attach_\d|weapon_attach_hand_(right|left))$/;
/** Objet rangé / déplacé : retiré de son ancien emplacement. */
function gearRemove(s, id) {
  const port = Object.keys(s.gear).find((k) => s.gear[k].id === id);
  if (!port) return false;
  const { [port]: _, ...rest } = s.gear;
  s.gear = rest;
  return true;
}
/** Objectifs visibles de la mission du contrat → contract.progress. */
function syncProgress(s) {
  const c = s.contract, o = c?.missionId && s.objectives[c.missionId];
  if (!o) return;
  const st = Object.values(o).filter((v) => v !== 'withdrawn');
  const progress = { done: st.filter((v) => v === 'completed').length, total: st.length };
  if (progress.done !== c.progress?.done || progress.total !== c.progress?.total) s.contract = { ...c, progress };
}
const MISSION_END = { COMPLETED: 'complete', FAILED: 'failed', ABANDONED: 'abandoned', EXPIRED: 'expired', WITHDRAWN: 'abandoned' };
const END_FR = { complete: T('Complete', 'terminé'), failed: T('Failed', 'échoué'), abandoned: T('Withdrawn', 'abandonné'), expired: T('Expired', 'expiré') };
/** Fin d'un contrat accepté (MissionEnded, EndMission ou ancienne notification « Contract Complete ») : comptée une seule fois. */
function contractEnded(s, line, id, state, title = null) {
  const known = id ? s.contracts[id] : null, c = s.contract, at = ts(line);
  const current = !!c && (!id || !c.missionId || c.missionId === id);
  const name = title ?? known?.title ?? (current ? c.title : null);
  if (known?.ended || (!known && current && c.state !== 'active')) return false;
  if (id) s.contracts = { ...s.contracts, [id]: { title: name, ended: true } };
  if (current) s.contract = { ...c, title: name, state, endedAt: at };
  if (state === 'complete') s.missions = { ...s.missions, done: [...s.missions.done, { id: id ?? at, title: name, at }].slice(-5) };
  addEvent(s, line, T(`Contract ${END_FR[state] ?? state}${name ? ': ' + name : ''}`, `Contrat ${END_FR[state] ?? state}${name ? ' : ' + name : ''}`), state === 'complete' ? 'ok' : 'warn', 'data', 'contract');
  return true;
}
function missionEnded(s, line, id, state) {
  if (s.missions.ended.includes(id)) return false;
  s.missions = {
    ...s.missions,
    completed: s.missions.completed + (state === 'complete' ? 1 : 0),
    failed: s.missions.failed + (state === 'failed' || state === 'expired' ? 1 : 0),
    ended: [...s.missions.ended, id].slice(-50),
  };
  // missions cachées du jeu (jamais acceptées comme contrat) : comptées, mais ni Journal ni popup
  if (s.contracts[id] || s.contract?.missionId === id) contractEnded(s, line, id, state);
  return true;
}
/** Activité d'un membre du groupe (calibrage quantique…), la plus récente en premier, 8 au plus. */
function partyActivity(s, line, name, what, done) {
  s.party = { ...s.party, activity: [{ name, what, done, at: ts(line) }, ...s.party.activity.filter((a) => a.name !== name)].slice(0, 8) };
}

/** Mort du joueur (Actor Death et état Dead arrivent souvent à la suite → une seule mort comptée). */
function playerDied(s, line, cause, killer) {
  const at = ts(line), prev = s.combat.lastDeath;
  if (prev && Math.abs(Date.parse(at) - Date.parse(prev.at)) < 15e3) {
    if (!cause || prev.cause) return false;
    s.combat = { ...s.combat, lastDeath: { ...prev, cause, killer } };
    return true;
  }
  s.combat = { ...s.combat, deaths: s.combat.deaths + 1, lastDeath: { at, cause, killer } };
  s.injuries = [];
  s.gear = {};
  s.breathing = { suffocating: false, depressurized: false, at };
  addEvent(s, line, `${T('Death', 'Mort')}${cause ? ' · ' + cause : ''}${killer ? T(` · killed by ${killer}`, ` · tué par ${killer}`) : ''}`, 'crit', 'alert', 'combat');
  return true;
}

/** Applique une ligne au state ; renvoie true si quelque chose a changé. */
export function parseLine(s, line) {
  if (!s.gameStartedAt) s.gameStartedAt = ts(line);
  let m;
  if (!s.version && (m = line.match(/FileVersion: (\S+)/))) { s.version = m[1]; return true; }
  if (!s.changelist && (m = line.match(/ Build\((\d+)\)/))) { s.changelist = m[1]; return true; }
  if (!s.env && (m = line.match(/Process sc-client started .*Env: ([\w.-]+)\)/))) { s.env = m[1]; return true; }
  if (!s.handle && (m = line.match(/Starting HubAuth for name\[([^\]]+)\]|User Login Success - Handle\[([^\]]+)\]|nickname="([^"]+)"/))) {
    s.handle = m[1] ?? m[2] ?? m[3];
    if (s.injuriesOf && s.injuriesOf !== s.handle) s.injuries = []; // reprises d'une partie jouée avec un autre personnage
    if (!s.playerId && (m = line.match(/playerGEID=(\d+)/))) s.playerId = m[1];
    return true;
  }
  if (!s.playerId && (m = line.match(/playerGEID=(\d+)/))) { s.playerId = m[1]; return true; }
  if (line.includes('<GRPC Server>')) {
    if (line.includes('No services configured')) s.telemetryService = 'off';
    else if (/Services configured: [1-9]/.test(line)) s.telemetryService = 'on';
    return true;
  }
  if (line.includes('<Join PU>')) {
    // champs lus un par un : leur format varie (locationId peut être négatif)
    const field = (k) => line.match(new RegExp(`${k}\\[([^\\]]*)\\]`))?.[1] ?? null;
    const shard = field('shard');
    const region = shard?.split('_')[1] ?? null;
    const port = Number(field('port'));
    s.server = {
      address: field('address'), port: Number.isFinite(port) && port > 0 ? port : null, shard, region,
      regionName: regionName(region), locationId: field('locationId'), joinedAt: ts(line),
    };
    s.phase = 'pu';
    s.disconnect = null;
    s.loading = false;
    s.party = { ...s.party, ids: [] };
    s.joins++;
    addEvent(s, line, `${T('Connected to shard', 'Connecté à la shard')} ${region ?? '?'} · ${T('no.', 'n°')} ${shard?.split('_').pop() ?? '?'}`, 'ok', 'radar', 'server');
    return true;
  }
  if (line.includes('<Update Shard Id>') && (m = line.match(/New Shard Id: ([\w-]+)/)) && s.server && s.server.shard !== m[1]) {
    s.server = { ...s.server, shard: m[1] };
    return true;
  }
  if (line.includes('<Change Server Start>')) { s.loading = true; return true; }
  if (line.includes('<Change Server End>')) { s.loading = false; return true; }
  if (line.includes('<Channel Disconnected>') && !line.includes('SC_Frontend')) {
    s.phase = 'disconnected';
    s.disconnect = { at: ts(line), reason: line.match(/reason="([^"]*)"/)?.[1] ?? null };
    addEvent(s, line, `${T('Disconnected from server', 'Déconnecté du serveur')}${s.disconnect.reason ? ' — ' + s.disconnect.reason : ''}`, 'warn', 'alert', 'server');
    return true;
  }

  // ---- notifications du HUD : zone, contrats, objectifs, divers
  // (une notification peut continuer sur la ligne suivante : on garde la première ligne, le titre)
  if (line.includes('<SHUDEvent_OnNotification>') && (m = line.match(/Added notification "([^"]*)/))) {
    const text = m[1].replace(/<\/?EM\d*>/g, '').replace(/:\s*$/, '').replace(/\s+/g, ' ').trim();
    if (/UNINITIALIZED|<=/.test(text)) return false;
    const missionId = line.match(/MissionId: \[([0-9a-f-]+)\]/)?.[1];
    const z = s.zone, at = ts(line);
    if (/^Entering Armistice Zone/i.test(text)) { s.zone = { ...z, armistice: true, at }; return true; }
    if (/^Leaving Armistice Zone/i.test(text)) { s.zone = { ...z, armistice: false, at }; return true; }
    if (/^Entered Monitored Space/i.test(text)) { s.zone = { ...z, monitored: true, at }; return true; }
    if (/^Exited Monitored Space/i.test(text)) { s.zone = { ...z, monitored: false, at }; return true; }
    if ((m = text.match(/^Entered (.+?) Jurisdiction/i))) { s.zone = { ...z, jurisdiction: m[1], at }; return true; }
    if (/^Entering Private Property/i.test(text)) {
      s.zone = { ...z, private: true, at };
      addEvent(s, line, T('Entering Private Property', 'Entrée sur une propriété privée'), 'warn', 'shield', 'travel');
      return true;
    }
    if (/^Leaving Private Property/i.test(text)) {
      s.zone = { ...z, private: false, at };
      addEvent(s, line, T('Leaving Private Property', 'Sortie de la propriété privée'), 'info', 'shield', 'travel');
      return true;
    }
    if ((m = text.match(/^Quantum Travel Calibration (Started|Complete) By (.+)$/i))) {
      const done = m[1].toLowerCase() === 'complete', who = m[2].trim();
      if (who === s.handle) return false;
      partyActivity(s, line, who, done ? T('Quantum calibration complete', 'Calibrage quantique terminé') : T('Calibrating quantum travel', 'Calibre un saut quantique'), done);
      addEvent(s, line, done ? T(`${who}: quantum calibration complete`, `${who} : calibrage quantique terminé`) : T(`${who}: calibrating quantum travel`, `${who} : calibre un saut quantique`), done ? 'ok' : 'info', 'radar', 'travel');
      return true;
    }
    if (/^Transaction Complete/i.test(text)) { addEvent(s, line, T('Transaction Complete', 'Transaction effectuée'), 'ok', 'coin', 'money'); return true; }
    // sur la PTU les titres sont souvent vides (textes non localisés) : on garde l'événement sans titre
    if ((m = text.match(/^Contract (Accepted|Complete|Completed|Failed|Abandoned|Withdrawn|Shared)\b:?\s*(.*)$/i))) {
      const word = m[1].toLowerCase(), title = m[2].replace(/^:\s*/, '').trim() || null;
      const tail = title ? `${T(':', ' :')} ${title}` : '';
      const id = missionId && !/^0+-/.test(missionId) ? missionId : null;
      if (word === 'accepted' || word === 'shared') {
        if (id) s.contracts = Object.fromEntries([...Object.entries(s.contracts).filter(([k]) => k !== id), [id, { title, ended: false }]].slice(-50));
        s.contract = { missionId: id, title, state: 'active', objective: null, acceptedAt: at, endedAt: null, progress: null };
        syncProgress(s);
        addEvent(s, line, `${T('Contract', 'Contrat')} ${word === 'shared' ? T('Shared', 'partagé') : T('Accepted', 'accepté')}${tail}`, 'info', 'data', 'contract');
      } else {
        const state = word.startsWith('complete') ? 'complete' : word === 'failed' ? 'failed' : 'abandoned';
        s.contract ??= { missionId: id, title, state: 'active', objective: null, acceptedAt: null, endedAt: null, progress: null };
        return contractEnded(s, line, id, state, title);
      }
      return true;
    }
    if ((m = text.match(/^New Objective\b:?\s*(.*)$/i))) {
      const obj = m[1].replace(/^:\s*/, '').trim();
      if (obj && s.contract?.state === 'active') s.contract = { ...s.contract, objective: obj };
      addEvent(s, line, obj ? T(`New Objective: ${obj}`, `Nouvel objectif : ${obj}`) : T('New Objective', 'Nouvel objectif'), 'info', 'data', 'contract');
      return true;
    }
    if ((m = text.match(/^Objective Complete\b:?\s*(.*)$/i))) {
      const obj = m[1].replace(/^:\s*/, '').trim();
      addEvent(s, line, obj ? T(`Objective Complete: ${obj}`, `Objectif terminé : ${obj}`) : T('Objective Complete', 'Objectif terminé'), 'ok', 'check', 'contract');
      return true;
    }
    if (!text) return false;
    if ((m = text.match(/^(?:(\w+) )?Injury Detected - (.+?) - Tier (\d)/i))) {
      const part = m[2].trim(), rawSev = m[1], severity = INJURY_SEV[cap(m[1]?.toLowerCase() ?? '')] ?? m[1]?.toLowerCase() ?? null;
      const partFr = BODY[part.toLowerCase()] ?? part.toLowerCase(), tier = Number(m[3]);
      s.injuries = [...s.injuries.filter((i) => i.part !== partFr), { part: partFr, key: bodyKey(part.toLowerCase()), severity, tier, at }];
      addEvent(s, line, T(`${rawSev ? cap(rawSev.toLowerCase()) + ' ' : ''}Injury: ${partFr} · Tier ${tier} Treatment Required`, `Blessure${severity ? ' ' + severity : ''} : ${partFr} · soins de niveau ${tier}`),
        tier <= 1 || /^(major|severe|critical)$/i.test(rawSev ?? '') ? 'crit' : 'warn', 'health', 'injury');
      return true;
    }
    if ((m = text.match(/^You have (joined|left) (?:the )?channel '(.+?)(?: : (.+?))?'\.?$/i))) {
      const joined = m[1].toLowerCase() === 'joined', name = m[2].trim(), owner = m[3]?.trim() ?? null;
      if (joined) s.aboard = { name, owner, at };
      else if (s.aboard?.name === name) s.aboard = null;
      const of = owner && owner !== s.handle ? T(` (${owner}'s ship)`, ` (vaisseau de ${owner})`) : '';
      addEvent(s, line, `${joined ? T('On board: ', 'À bord : ') : T('Disembarked: ', 'Débarqué : ')}${name}${of}`, 'info', 'ship', 'ship');
      return true;
    }
    if (/^Joined hangar queue/i.test(text)) { addEvent(s, line, T('Joined hangar queue', 'En file d’attente pour un hangar'), 'info', 'ship', 'travel'); return true; }
    if ((m = text.match(/^Received Blueprint: (.+)/i))) { addEvent(s, line, T(`Received Blueprint: ${m[1]}`, `Plan reçu : ${m[1]}`), 'ok', 'data', 'contract'); return true; }
    if (/Emergency Services/i.test(text)) { addEvent(s, line, T('Emergency Services on the way', 'Secours en route'), 'crit', 'health', 'health'); return true; }
    if (/^Hangar Request Completed/i.test(text)) { addEvent(s, line, T('Hangar Request Completed', 'Demande de hangar acceptée'), 'ok', 'ship', 'travel'); return true; }
    if ((m = text.match(/Refinery Work Order has been Completed at (.+)/i))) {
      addEvent(s, line, T(`Refinery Work Order completed at ${m[1]}`, `Raffinage terminé à ${m[1]}`), 'ok', 'reactor', 'money');
      return true;
    }
    addEvent(s, line, text, 'info', 'log'); // autre notification : telle quelle
    return true;
  }
  if (line.includes('<CMissionLogEntry::UpdateActiveObjective>') && (m = line.match(/\[Text=([^\]]+)\]/))
    && !/~|<=|UNINITIALIZED/.test(m[1]) && s.contract?.state === 'active' && s.contract.objective !== m[1]) {
    s.contract = { ...s.contract, objective: m[1] };
    return true;
  }
  if (line.includes('<EndMission>') && (m = line.match(/MissionId\[([0-9a-f-]+)\].*CompletionType\[(\w+)\]/))) {
    const t = m[2].toLowerCase();
    if (!s.contracts[m[1]] && !(s.contract && (!s.contract.missionId || s.contract.missionId === m[1]))) return false;
    return contractEnded(s, line, m[1], t === 'complete' ? 'complete' : t === 'fail' || t === 'failed' ? 'failed' : t === 'abandon' ? 'abandoned' : t);
  }

  // ---- fin de mission et objectifs (messages du service de missions)
  if (line.includes('<MissionEnded>') && (m = line.match(/mission_id ([0-9a-f-]+) - mission_state MISSION_STATE_(\w+)/))) {
    const n = s.markers.length;
    s.markers = s.markers.filter((k) => k.missionId !== m[1]);
    return missionEnded(s, line, m[1], MISSION_END[m[2]] ?? m[2].toLowerCase()) || s.markers.length !== n;
  }
  if ((line.includes('<ObjectiveUpserted>') || line.includes('<ObjectiveComplete>'))
    && (m = line.match(/mission_id ([0-9a-f-]+) - objective_id ([0-9a-f-]+) - state MISSION_OBJECTIVE_STATE_(\w+)/))) {
    const [, mid, oid, st] = m, cur = s.objectives[mid];
    if (line.includes('<ObjectiveUpserted>') && !line.includes('ShowInLog') && !cur?.[oid]) return false; // objectif caché
    if (line.includes('<ObjectiveComplete>') && !cur?.[oid]) return false;
    const next = { ...s.objectives, [mid]: { ...(cur ?? {}), [oid]: st.toLowerCase() } };
    const keys = Object.keys(next);
    if (keys.length > 20) delete next[keys[0]];
    s.objectives = next;
    syncProgress(s);
    return mid === s.contract?.missionId || s.markers.some((k) => k.id === oid);
  }

  // ---- équipement porté par le joueur (l'id suit l'objet : arme dorsale → main → dos…)
  if (line.includes('<AttachmentReceived>') && s.handle && line.includes(`Player[${s.handle}]`)
    && (m = line.match(/Attachment\[[^,]*, ([^,]+), (\d+)\].*Port\[([^\]]+)\]/))) {
    const [, cls, id, port] = m;
    if (!GEAR_PORT.test(port)) return false;
    const moved = gearRemove(s, id);
    if (/^weapon_attach_hand/.test(port) && /_mag$/i.test(cls)) return moved; // chargeur en main pendant un rechargement
    s.gear = { ...s.gear, [port]: { id, cls, name: prettyItem(cls), at: ts(line) } };
    return true;
  }
  if (line.includes('<[ActorState] Place>') && s.handle && line.includes(`'${s.handle}'`) && (m = line.match(/ placed '[^']*' \[(\d+)\]/))) {
    return gearRemove(s, m[1]); // objet posé dans le décor
  }
  if (line.includes('<Add Inventory Management Move>') && s.handle && line.includes(`Player[${s.handle}] Type[Store]`)
    && (m = line.match(/StoredEntity\[[^\]]*?_(\d{9,})\b/))) {
    return gearRemove(s, m[1]);
  }
  if (line.includes('<StoreItem>') && s.handle && line.includes(`by '${s.handle}'`) && (m = line.match(/store '[^']*' \[(\d+)\]/))) {
    return gearRemove(s, m[1]);
  }

  // ---- groupe : marqueurs des membres (soi compris)
  if (line.includes('<CPartyMarkerComponent ') && (m = line.match(/TrackedEntityId: (\d+)/))) {
    const inn = line.includes('Streamed in'), has = s.party.ids.includes(m[1]);
    if (inn === has) return false;
    s.party = { ...s.party, ids: inn ? [...s.party.ids, m[1]] : s.party.ids.filter((x) => x !== m[1]) };
    return true;
  }
  if (line.includes('<MissionShared>') && (m = line.match(/ownerId\[(\d+)\]/))) {
    const who = s.party.names[m[1]];
    addEvent(s, line, who ? T(`${who} shared a contract`, `${who} partage un contrat`) : T('A party member shared a contract', 'Un membre du groupe partage un contrat'), 'info', 'data', 'contract');
    return true;
  }
  // nom d'un joueur repéré avec son id (ex. « user [Kyriale][204698927297] ») : nomme les membres du groupe
  if ((m = line.match(/\[([A-Za-z][A-Za-z0-9_-]{2,})\]\[(\d{12})\]/)) && s.party.ids.includes(m[2]) && s.party.names[m[2]] !== m[1]) {
    s.party = { ...s.party, names: { ...s.party.names, [m[2]]: m[1] } };
    return true;
  }

  // ---- butin, tram / ascenseur
  if (line.includes('<Update Container Items Add New Item>') && s.handle && line.includes(`Player '${s.handle}'`)
    && (m = line.match(/adding (\d+) stack\(s\).*Class\[([^\]]+)\]/))) {
    const n = Number(m[1]);
    addEvent(s, line, `${T('Picked up: ', 'Ramassé : ')}${n > 1 ? n + ' × ' : ''}${prettyItem(m[2])}`, 'info', 'data', 'money');
    return true;
  }
  if (line.includes('carriage> [TRANSPORT] Player ') && s.handle && line.includes(`Player ${s.handle}[`)) {
    const inn = line.includes('<Player entered carriage>');
    if (!!s.transit === inn) return false;
    s.transit = inn ? { at: ts(line) } : null;
    addEvent(s, line, inn ? T('Boarded the tram / elevator', 'À bord du tram / de l’ascenseur') : T('Left the tram / elevator', 'Descendu du tram / de l’ascenseur'), 'info', 'ship', 'travel');
    return true;
  }

  // ---- repère d'objectif : coordonnées dans la zone du repère. Sous 100 000 km, c'est une zone locale (astre, amas) que le log ne nomme
  //      pas → impossible à placer, ignoré ; au-delà, ce sont celles du système solaire (Levski : à 9 km de sa position réelle, 2026-12-30)
  if (line.includes('AddToPlayerDataBank>') && (m = line.match(/ZonePos: x: (-?[\d.]+), y: (-?[\d.]+), z: (-?[\d.]+), missionId\[([0-9a-f-]+)\], objectiveId\[([^\]]+)\]/))) {
    const pos = [m[1], m[2], m[3]].map((v) => Math.round(v / 10) / 100);
    if (Math.hypot(...pos) < 1e5 || s.contracts[m[4]]?.ended) return false;
    const old = s.markers.find((k) => k.id === m[5]);
    if (old && old.pos.every((v, i) => Math.abs(v - pos[i]) < 1)) return false;
    s.markers = [...s.markers.filter((k) => k.id !== m[5]), { id: m[5], missionId: m[4], title: s.contracts[m[4]]?.title ?? null, pos, at: ts(line) }].slice(-20);
    return true;
  }

  // ---- lieu, voyage quantique
  if (line.includes('<RequestLocationInventory>') && (m = line.match(/Location\[([^\]]+)\]/)) && m[1] !== s.location?.raw) {
    s.location = { raw: m[1], ...prettyLocation(m[1]), at: ts(line) };
    return true;
  }
  if (line.includes('<Player Requested Fuel to Quantum Target - Local>') && (m = line.match(/destination (\S+)/))) {
    if (s.nav?.requested === m[1] || s.nav?.destination === m[1]) return false;
    s.nav = { ...(s.nav ?? { destination: null, label: null, start: null, fuel: null, at: null }), requested: m[1], requestedLabel: prettyPlace(m[1]) };
    return true;
  }
  if (line.includes('Player has selected point') && (m = line.match(/selected point (\S+) as their destination/))) {
    s.nav = { destination: m[1], label: prettyPlace(m[1]), start: null, fuel: null, at: ts(line) };
    return true;
  }
  if (line.includes('<Calculate Route>') && s.nav) {
    if ((m = line.match(/Projected Start Location is (.+?) for route to destination (\S+)/)) && m[2] === s.nav.destination) {
      s.nav = { ...s.nav, start: m[1] };
      return true;
    }
    if ((m = line.match(/calculated route to (\S+) fuel estimate ([\d.]+)/)) && m[1] === s.nav.destination) {
      s.nav = { ...s.nav, fuel: Number(m[2]) };
      return true;
    }
    return false;
  }

  // ---- vaisseaux détruits à proximité (level 1 = neutralisé, 2 = détruit)
  if (line.includes('<Vehicle Destroyed>')
    && (m = line.match(/Vehicle '[^']*' \[(\d+)\] class '(\w+)' \(owner player \[(\d+)\].*?destroyed: reason \[(\w+)\] level \[\d\] -> \[(\d)\].*?killer '([^']*)' \[(\d+)\]/))) {
    const [, vid, rawCls, owner, reason, level, killer, killerId] = m;
    if (/^gamerules$/i.test(reason)) return false; // épave nettoyée par le jeu, pas une destruction
    const cls = stripId(rawCls), at = ts(line), cause = REASONS[reason] ?? reason.toLowerCase();
    const own = s.playerId && owner === s.playerId;
    const mine = !own && ((s.handle && killer === s.handle) || (s.playerId && killerId === s.playerId));
    if (mine && !s.killedShips.includes(vid)) { // vaisseau détruit par le joueur (compté une fois : neutralisé puis détruit)
      s.killedShips = [...s.killedShips, vid].slice(-200);
      s.combat = { ...s.combat, shipKills: s.combat.shipKills + 1, lastKill: { at, victim: prettyShip(cls), ship: null, weapon: null, cause } };
    }
    const by = mine ? T(' · by you', ' · par toi') : killerId === owner || !killer || killer === 'none' ? '' : T(` · by ${killer}`, ` · par ${killer}`);
    const what = level === '1' ? T('disabled', 'neutralisé') : T('destroyed', 'détruit');
    addEvent(s, line, `${own ? T('Your ship: ', 'Ton vaisseau : ') : ''}${prettyShip(cls)} ${what} · ${cause}${by}`,
      own ? 'crit' : mine ? 'ok' : 'info', own ? 'alert' : mine ? 'crosshair' : 'ship', own || mine ? 'combat' : 'ships');
    return true;
  }

  // ---- morts : le log ne cite que celles où le joueur est victime ou tueur
  if (line.includes('<Actor Death>')
    && (m = line.match(/'([^']+)' \[(\d+)\] in zone '([^']*)' killed by '([^']*)' \[(\d+)\] using '([^']*)' \[Class ([^\]]*)\] with damage type '(\w+)'/))) {
    const [, victim, victimId, zone, killer, killerId, weapon, , dmg] = m;
    const isMe = (name, id) => (s.handle && name === s.handle) || (s.playerId && id === s.playerId);
    const at = ts(line), cause = DAMAGE[dmg] ?? dmg.toLowerCase();
    if (isMe(victim, victimId)) {
      const by = isMe(killer, killerId) || killer === 'unknown' ? null : prettyActor(killer);
      return playerDied(s, line, cause, by);
    }
    if (isMe(killer, killerId)) {
      const who = prettyActor(victim) ?? victim;
      const ship = isShipClass(stripId(zone)) ? prettyShip(stripId(zone)) : null;
      const w = weapon && weapon !== 'unknown' && !isMe(weapon, null) ? prettyShip(stripId(weapon)) : null;
      s.combat = { ...s.combat, kills: s.combat.kills + 1, lastKill: { at, victim: who, ship, weapon: w, cause } };
      addEvent(s, line, T(`Kill: ${who}${ship ? ` · ${ship}` : ''}${w ? ` · ${w}` : ''}`, `Victime : ${who}${ship ? ` · ${ship}` : ''}${w ? ` · ${w}` : ''}`), 'ok', 'crosshair', 'combat');
      return true;
    }
    return false;
  }

  // 4.10 : seule trace de la mort du joueur (état « Dead », ex. éjecté d'un vaisseau détruit)
  if (line.includes('<[ActorState] Dead>') && s.handle && line.includes(`Actor '${s.handle}'`)) {
    m = line.match(/from zone '([^']*)'/);
    return playerDied(s, line, m && isShipClass(stripId(m[1])) ? T(`aboard ${prettyShip(stripId(m[1]))}`, `à bord du ${prettyShip(stripId(m[1]))}`) : null, null);
  }
  // 5.0 : plus de ligne de mort, mais la liste des objets laissés sur le corps. Elle est écrite aussi pour les corps des
  // autres joueurs : c'est le nôtre seulement si un des objets est notre équipement (même identifiant).
  if (line.includes('[CSCActorCorpseUtils::') && (m = line.match(/Item '\w+?_(\d{6,}) - Class/))) {
    return Object.values(s.gear).some((g) => g.id === m[1]) ? playerDied(s, line, null, null) : false;
  }
  if (line.includes('<MED BED HEAL>') && line.includes('surgery event Success') && (!s.handle || line.includes(`Actor: ${s.handle} `))) {
    // la ligne dit quelles zones ont été opérées (« leftArm: true ») ; les autres restent blessées
    const healed = [...line.matchAll(/\b(head|torso|leftArm|rightArm|leftLeg|rightLeg): true\b/g)].map((x) => x[1].replace(/[A-Z]/, (c) => `_${c.toLowerCase()}`));
    s.injuries = s.injuries.filter((i) => !healed.includes(i.key));
    addEvent(s, line, T('Treated in med bed', 'Soigné au lit médical'), 'ok', 'health', 'health');
    return true;
  }

  // ---- pris pour cible : impacts reçus par le joueur ou son vaisseau (ligne répétée à chaque impact)
  if (line.includes('<Debug Hostility Events>') && (m = line.match(/Fake hit FROM (\S+) TO (\S+?)\.? Being sent to child (\S+)/))) {
    const [, from, to, child] = m;
    if (s.handle && (child !== s.handle || from === s.handle)) return false;
    if (from === child) return false;
    const name = prettyActor(from) ?? from, at = ts(line), prev = s.combat.attacker;
    const fresh = !prev || prev.name !== name || Date.parse(at) - Date.parse(prev.at) > 60e3;
    s.combat = { ...s.combat, attacker: { name, target: isShipClass(stripId(to)) ? prettyShip(stripId(to)) : null, at, hits: fresh ? 1 : prev.hits + 1 } };
    if (fresh) addEvent(s, line, T(`Under fire: ${name}`, `Sous le feu : ${name}`), 'warn', 'crosshair', 'combat');
    return true;
  }

  // ---- vaisseau piloté (jeton de contrôle du client local)
  if (line.includes('<Vehicle Control Flow>') && line.includes('Local client node')) {
    if ((m = line.match(/granted control token for '([^']+)'/))) {
      const cls = stripId(m[1]);
      if (s.ship?.piloting && s.ship.cls === cls) return false;
      s.ship = { cls, name: prettyShip(cls), piloting: true, at: ts(line) };
      addEvent(s, line, T(`Piloting: ${s.ship.name}`, `Aux commandes : ${s.ship.name}`), 'info', 'ship', 'ship');
      return true;
    }
    if ((m = line.match(/releasing control token for '([^']+)'/))) { // seule ligne présente en 4.10
      const cls = stripId(m[1]);
      if (s.ship && !s.ship.piloting && s.ship.cls === cls) return false;
      s.ship = { cls, name: prettyShip(cls), piloting: false, at: ts(line) };
      return true;
    }
    return false;
  }

  // ---- arrivée du voyage quantique
  if (line.includes('<Quantum Drive Arrived')) {
    s.nav = { ...(s.nav ?? { destination: null, label: null, start: null, fuel: null, at: null }), arrivedAt: ts(line) };
    addEvent(s, line, `${T('Quantum arrival', 'Arrivée quantique')}${s.nav.label ? T(': ', ' : ') + s.nav.label : ''}`, 'ok', 'radar', 'travel');
    return true;
  }

  // ---- respiration : suffocation, dépressurisation
  if (line.includes('<[STAMINA] Player ') && (m = line.match(/Player (started|stopped) (suffocating|depressurization)>/))) {
    const on = m[1] === 'started', key = m[2] === 'suffocating' ? 'suffocating' : 'depressurized';
    if (s.breathing[key] === on) return false;
    s.breathing = { ...s.breathing, [key]: on, at: ts(line) };
    const what = key === 'suffocating' ? T('Asphyxiation', 'Suffocation') : T('Depressurization', 'Dépressurisation');
    addEvent(s, line, on ? T(`${what}!`, `${what} !`) : T(`${what} over`, `Fin de ${what.toLowerCase()}`), on ? 'crit' : 'ok', 'lungs', 'health');
    return true;
  }

  // ---- achats en boutique (demande puis réponse ; le prix est le total)
  if (line.includes('SendShopBuyRequest') && (m = line.match(/shopId\[(\d+)\] shopName\[([^\]]*)\].*client_price\[([\d.]+)\].*itemName\[([^\]]*)\](?: quantity\[(\d+)\])?/))) {
    s.pendingBuy = { shopId: m[1], shop: prettyShop(m[2]), price: Number(m[3]), item: prettyItem(m[4]), qty: Number(m[5] ?? 1) };
    return false;
  }
  if (line.includes('Received ShopFlowResponse') && (m = line.match(/shopId\[(\d+)\].*result\[(\w+)\] type\[Buying\]/))) {
    const p = s.pendingBuy;
    if (!p || p.shopId !== m[1]) return false;
    s.pendingBuy = null;
    const what = `${p.qty > 1 ? p.qty + ' × ' : ''}${p.item}`;
    if (m[2] !== 'Success') { addEvent(s, line, T(`Purchase declined: ${what}`, `Achat refusé : ${what}`), 'warn', 'coin', 'money'); return true; }
    const { shopId, ...buy } = p;
    s.purchases = { total: s.purchases.total + p.price, count: s.purchases.count + 1, last: [{ ...buy, at: ts(line) }, ...s.purchases.last].slice(0, 6) };
    addEvent(s, line, T(`Purchase: ${what} — ${fmtAuec(p.price)} · ${p.shop}`, `Achat : ${what} — ${fmtAuec(p.price)} · ${p.shop}`), 'info', 'coin', 'money');
    return true;
  }

  // ---- assurance
  if (line.includes('New Insurance Claim Request')) { addEvent(s, line, T('Insurance claim submitted', 'Réclamation d’assurance déposée'), 'info', 'ship', 'ship'); return true; }
  if (line.includes('<CWallet::RmMulticastOnProcessClaimCallback> Claim Complete')) {
    addEvent(s, line, T('Insurance claim complete', 'Réclamation d’assurance traitée'), 'ok', 'ship', 'ship');
    return true;
  }
  return false;
}

// ---- blessures des parties précédentes : le jeu les garde d'une connexion à l'autre mais ne les annonce qu'une fois
const PAST_LOGS = 10, PAST_MS = 14 * 86400e3;
/** Relit les derniers journaux archivés d'une branche → {injuries, handle} à la fin du dernier. */
export async function pastInjuries(branchDir, now = Date.now()) {
  const dir = path.join(branchDir, 'logbackups');
  const files = [];
  for (const n of await fs.readdir(dir).catch(() => [])) {
    if (!/^Game.*\.log$/i.test(n)) continue;
    const st = await fs.stat(path.join(dir, n)).catch(() => null);
    if (st && now - st.mtimeMs < PAST_MS) files.push({ file: path.join(dir, n), t: st.mtimeMs });
  }
  files.sort((a, b) => a.t - b.t);
  let injuries = [], handle = null;
  for (const { file } of files.slice(-PAST_LOGS)) {
    const s = { ...freshState(file, null), injuries, injuriesOf: handle };
    try {
      for await (const l of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
        if (l.charCodeAt(0) === 60 /* < */) parseLine(s, l);
      }
    } catch { /* journal illisible : on garde ce qui a été lu */ }
    injuries = s.injuries;
    handle = s.handle ?? handle;
  }
  return { injuries, handle };
}

export function startGameLogWatcher({ dirs, intervalMs = 2000, onChange = () => {}, log = () => {} }) {
  const candidates = [...new Set(dirs.filter(Boolean))]
    .flatMap((d) => BRANCHES.map((b) => ({ file: path.join(d, b, 'Game.log'), branch: b })));
  let cur = null;           // {file, branch, offset, birth, rest}
  let state = null;
  let busy = false;

  async function pickFile() {
    let best = null;
    for (const c of candidates) {
      const st = await fs.stat(c.file).catch(() => null);
      if (st && (!best || st.mtimeMs > best.st.mtimeMs)) best = { ...c, st };
    }
    return best;
  }

  async function readFrom(file, start, end) {
    const fh = await fs.open(file, 'r');
    try {
      const buf = Buffer.allocUnsafe(CHUNK);
      let pos = start, changed = false;
      while (pos < end) {
        const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, end - pos), pos);
        if (!bytesRead) break;
        pos += bytesRead;
        // Game.log est en UTF-8 (tirets « – », accents) ; le décodeur garde un caractère coupé entre deux lectures
        cur.dec ??= new StringDecoder('utf8');
        const text = cur.rest + cur.dec.write(buf.subarray(0, bytesRead));
        const lines = text.split('\n');
        cur.rest = lines.pop();
        for (const l of lines) if (l.charCodeAt(0) === 60 /* < */ && parseLine(state, l)) changed = true;
      }
      cur.offset = pos;
      return changed;
    } finally {
      await fh.close();
    }
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const best = await pickFile();
      if (!best) { if (state) { state = null; cur = null; onChange(null); } return; }
      const { st } = best;
      const restarted = !cur || cur.file !== best.file || st.size < cur.offset || st.birthtimeMs !== cur.birth;
      if (restarted) {
        cur = { file: best.file, offset: 0, birth: st.birthtimeMs, rest: '' };
        const past = await pastInjuries(path.dirname(best.file));
        state = { ...freshState(best.file, best.branch), injuries: past.injuries, injuriesOf: past.handle };
        log(`[gamelog] reading ${best.file}`);
      }
      const prevUpdated = state.logUpdatedAt;
      state.logUpdatedAt = new Date(st.mtimeMs).toISOString();
      const changed = st.size > cur.offset ? await readFrom(best.file, cur.offset, st.size) : false;
      if (restarted || changed || prevUpdated !== state.logUpdatedAt) onChange({ ...state });
    } catch (err) {
      log(`[gamelog] ${err.message}`);
    } finally {
      busy = false;
    }
  }

  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return {
    get: () => {
      if (!state) return null;
      const { killedShips, pendingBuy, contracts, injuriesOf, ...pub } = state; // états internes du parseur, inutiles aux pages
      return pub;
    },
    /** Mort annoncée par la télémétrie (at : heure ISO). */
    died: (at) => { if (state && playerDied(state, `<${at}>`, null, null)) onChange({ ...state }); },
    stop: () => clearInterval(timer),
  };
}
