// Grille personnalisable : placement, redimensionnement et masquage des widgets au doigt, sauvegarde locale.
import { T } from '../i18n.js';
import { WIDGETS } from './widgets.js';
import { icon } from './icons.js';
import { describePath } from './format.js';
import { ctx } from './ui.js';

const KEY = (id) => `mfd.layout.v1.${id}`;
const KNOWN = (id) => `mfd.known.v1.${id}`; // types de la disposition par défaut déjà proposés à l'utilisateur
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const uidOf = (it) => (it.type === 'var' ? `var:${it.path}` : it.type);

/** `page.swap` = [ancien, nouveau] : remplace une fois un widget par un autre, même place et même taille ; le reste est gardé. */
function swapOnce(page, saved) {
  const [from, to] = page.swap, key = `mfd.layout.swap.${page.id}`, tag = `${from}>${to}`;
  if (localStorage.getItem(key) === tag) return saved;
  localStorage.setItem(key, tag);
  const old = saved.find((it) => it.type === from);
  if (!old || saved.some((it) => it.type === to)) return saved;
  old.type = to;
  localStorage.setItem(KEY(page.id), JSON.stringify(saved));
  return saved;
}

/** Disposition sauvegardée d'un onglet, ou null. Une sauvegarde faite avant la révision `page.rev` est abandonnée (une fois). */
export function readSaved(page) {
  const revKey = `mfd.layout.rev.${page.id}`;
  if (page.rev && Number(localStorage.getItem(revKey) ?? 1) < page.rev) {
    const old = localStorage.getItem(KEY(page.id));
    // l'ancienne disposition reste récupérable, sans écraser une sauvegarde plus ancienne
    const bak = `${KEY(page.id)}.bak`;
    if (old) localStorage.setItem(localStorage.getItem(bak) ? `${bak}${page.rev}` : bak, old);
    localStorage.removeItem(KEY(page.id));
    localStorage.removeItem(KNOWN(page.id));
    localStorage.setItem(revKey, String(page.rev));
    return null;
  }
  try {
    const saved = JSON.parse(localStorage.getItem(KEY(page.id)) ?? 'null');
    if (!Array.isArray(saved)) return null;
    return page.swap ? swapOnce(page, saved) : saved;
  } catch { return null; }
}

export class Dashboard {
  /** page : {id, cols, rows, widgets[], layout[] (par défaut), empty} */
  constructor(root, page, { onChange } = {}) {
    this.root = root;
    this.page = page;
    this.cols = page.cols;
    this.rows = page.rows;
    this.onChange = onChange ?? (() => {});
    this.edit = false;
    this.items = this._load();
    this.live = new Map(); // uid → {item, el, inst}
    this.frame = null;

    root.classList.add('grid');
    root.style.setProperty('--cols', this.cols);
    root.style.setProperty('--rows', this.rows);
    root.innerHTML = `<div class="grid-empty">${page.empty ?? ''}</div><div class="ghost" hidden></div>`;
    this.ghost = root.querySelector('.ghost');
    this.emptyEl = root.querySelector('.grid-empty');
    for (const it of this.items) this._mount(it);
    this._refreshEmpty();
  }

  // ---------------------------------------------------------------- état
  _load() {
    const saved = readSaved(this.page);
    if (saved) return this._addNewDefaults(saved.filter((it) => WIDGETS[it.type]));
    this._markKnown();
    return structuredClone(this.page.layout);
  }

  _markKnown() {
    localStorage.setItem(KNOWN(this.page.id), JSON.stringify(this.page.layout.map(uidOf)));
  }

  /** Widgets ajoutés à la disposition par défaut après la sauvegarde de l'utilisateur : placés une seule fois s'il reste de la place
   *  (position par défaut si libre, sinon première place libre). Un widget retiré ensuite par l'utilisateur ne revient pas. */
  _addNewDefaults(items) {
    let known;
    try { known = JSON.parse(localStorage.getItem(KNOWN(this.page.id)) ?? 'null'); } catch { known = null; }
    const fresh = this.page.layout.filter((d) => !(known ?? []).includes(uidOf(d)) && !items.some((it) => uidOf(it) === uidOf(d)));
    if (!fresh.length) { if (!known) this._markKnown(); return items; }
    const free = (r) => r.x + r.w <= this.cols && r.y + r.h <= this.rows && !items.some((o) => overlap(r, o));
    let added = false;
    for (const d of fresh) {
      const def = WIDGETS[d.type];
      let spot = free(d) ? { ...d } : null;
      for (const [w, h] of [[d.w, d.h], def.size, def.min]) {
        if (spot) break;
        for (let y = 0; !spot && y + h <= this.rows; y++) {
          for (let x = 0; x + w <= this.cols; x++) if (free({ x, y, w, h })) { spot = { ...d, x, y, w, h }; break; }
        }
      }
      if (spot) { items.push(spot); added = true; }
    }
    this._markKnown();
    if (added) localStorage.setItem(KEY(this.page.id), JSON.stringify(items));
    return items;
  }

  save() {
    localStorage.setItem(KEY(this.page.id), JSON.stringify(this.items));
    this._refreshEmpty();
    this.onChange();
  }

  reset() {
    localStorage.removeItem(KEY(this.page.id));
    this._markKnown();
    for (const uid of [...this.live.keys()]) this._unmount(uid);
    this.items = structuredClone(this.page.layout);
    for (const it of this.items) this._mount(it);
    this._refreshEmpty();
    this.onChange();
  }

  has(uid) { return this.live.has(uid); }

  /** Chemins de variables affichés par les widgets en place. */
  displayedPaths() {
    const out = [];
    for (const it of this.items) {
      if (it.type === 'var') out.push(it.path);
      else out.push(...(WIDGETS[it.type].paths ?? []));
    }
    return out;
  }

  hiddenBuiltins() {
    return (this.page.widgets ?? []).filter((t) => !this.live.has(t));
  }

  // ---------------------------------------------------------------- ajout / retrait
  /** Ajoute un widget à la première place libre (taille par défaut puis minimale). Renvoie false si plus de place. */
  add(type, opts = {}) {
    const def = WIDGETS[type];
    const it = { type, ...opts };
    if (this.live.has(uidOf(it))) return true;
    for (const [w, h] of [def.size, def.min]) {
      const spot = this._findSpot(w, h);
      if (spot) {
        Object.assign(it, spot, { w, h });
        this.items.push(it);
        this._mount(it);
        if (this.frame) this.live.get(uidOf(it)).inst.update(this.frame);
        this.save();
        const el = this.live.get(uidOf(it)).el;
        el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1200);
        return true;
      }
    }
    return false;
  }

  remove(uid) {
    this.items = this.items.filter((it) => uidOf(it) !== uid);
    this._unmount(uid);
    this.save();
  }

  _findSpot(w, h) {
    for (let y = 0; y + h <= this.rows; y++) {
      for (let x = 0; x + w <= this.cols; x++) {
        const r = { x, y, w, h };
        if (!this.items.some((o) => overlap(r, o))) return { x, y };
      }
    }
    return null;
  }

  // ---------------------------------------------------------------- rendu
  _mount(it) {
    const uid = uidOf(it);
    const def = WIDGETS[it.type];
    const el = document.createElement('div');
    el.className = 'widget';
    el.dataset.uid = uid;
    const content = document.createElement('div');
    content.className = 'w-content';
    const title = it.type === 'var' ? describePath(it.path).title : def.title;
    el.append(content);
    // widget limité par des données que CIG ne transmet pas (encore) : pastille rouge, détail au toucher
    if (def.cigGap) {
      el.classList.add('soon');
      el.insertAdjacentHTML('beforeend', `<button class="w-gap" type="button" title="${def.cigGap.short}"><span>Soon™</span></button>`);
      el.querySelector('.w-gap').addEventListener('click', (e) => { e.stopPropagation(); ctx.toast(def.cigGap.detail, 'bad'); });
    }
    el.insertAdjacentHTML('beforeend', `<div class="w-edit">
        <div class="w-edit-name">${icon('move')}<span>${title}</span></div>
        <button class="w-hide" type="button" aria-label="${T('Hide', 'Masquer')}">${icon('eyeOff')}</button>
        <div class="w-resize" aria-label="${T('Resize', 'Redimensionner')}">${icon('resize')}</div></div>`);
    this._place(el, it);
    this.root.append(el);
    let inst;
    try { inst = def.create(content, it); } catch (e) { console.error(e); inst = { update() {} }; }
    this.live.set(uid, { item: it, el, inst });
    this._bindEdit(el, it);
  }

  _unmount(uid) {
    const l = this.live.get(uid);
    if (!l) return;
    l.inst.destroy?.();
    l.el.remove();
    this.live.delete(uid);
  }

  _place(el, r) {
    el.style.gridColumn = `${r.x + 1} / span ${r.w}`;
    el.style.gridRow = `${r.y + 1} / span ${r.h}`;
  }

  _refreshEmpty() { this.emptyEl.hidden = this.items.length > 0; }

  update(frame) {
    this.frame = frame;
    for (const { inst } of this.live.values()) {
      try { inst.update(frame); } catch (e) { console.error('[widget]', e); }
    }
  }

  setEdit(on) {
    this.edit = on;
    this.root.classList.toggle('editing', on);
  }

  // ---------------------------------------------------------------- interactions tactiles
  _cell(e) {
    const r = this.root.getBoundingClientRect();
    return { cx: ((e.clientX - r.left) / r.width) * this.cols, cy: ((e.clientY - r.top) / r.height) * this.rows, r };
  }

  _valid(it, cand) {
    return cand.x >= 0 && cand.y >= 0 && cand.x + cand.w <= this.cols && cand.y + cand.h <= this.rows
      && !this.items.some((o) => o !== it && overlap(cand, o));
  }

  _bindEdit(el, it) {
    const ov = el.querySelector('.w-edit');
    el.querySelector('.w-hide').addEventListener('click', (e) => { e.stopPropagation(); this.remove(uidOf(it)); });

    ov.addEventListener('pointerdown', (e) => {
      if (!this.edit || e.button > 0 || e.target.closest('.w-hide')) return;
      e.preventDefault();
      const resizing = !!e.target.closest('.w-resize');
      const start = this._cell(e);
      const sx = e.clientX, sy = e.clientY;
      const offX = start.cx - it.x, offY = start.cy - it.y;
      const min = WIDGETS[it.type].min ?? [1, 1];
      let cand = { x: it.x, y: it.y, w: it.w, h: it.h };
      ov.setPointerCapture(e.pointerId);
      el.classList.add(resizing ? 'resizing' : 'dragging');
      this.ghost.hidden = false;
      this._place(this.ghost, cand);
      this.ghost.classList.remove('bad');

      const move = (ev) => {
        const c = this._cell(ev);
        if (resizing) {
          cand = { x: it.x, y: it.y, w: clamp(Math.ceil(c.cx - it.x), min[0], this.cols - it.x), h: clamp(Math.ceil(c.cy - it.y), min[1], this.rows - it.y) };
        } else {
          cand = { x: clamp(Math.round(c.cx - offX), 0, this.cols - it.w), y: clamp(Math.round(c.cy - offY), 0, this.rows - it.h), w: it.w, h: it.h };
          el.style.transform = `translate(${ev.clientX - sx}px, ${ev.clientY - sy}px)`;
        }
        this._place(this.ghost, cand);
        this.ghost.classList.toggle('bad', !this._valid(it, cand));
      };
      const end = () => {
        ov.removeEventListener('pointermove', move);
        ov.removeEventListener('pointerup', end);
        ov.removeEventListener('pointercancel', end);
        el.classList.remove('dragging', 'resizing');
        el.style.transform = '';
        this.ghost.hidden = true;
        if (this._valid(it, cand) && (cand.x !== it.x || cand.y !== it.y || cand.w !== it.w || cand.h !== it.h)) {
          Object.assign(it, cand);
          this._place(el, it);
          this.save();
        }
      };
      ov.addEventListener('pointermove', move);
      ov.addEventListener('pointerup', end);
      ov.addEventListener('pointercancel', end);
    });
  }
}
