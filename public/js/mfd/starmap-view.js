// Vue 3D de la carte (three.js, chargé à la demande). Trois niveaux : les systèmes, un système, un astre et ses lieux.
// Léger : rendu seulement quand quelque chose bouge (horloge commune motion.js), un seul nuage de points pour tous les lieux, aucune
// texture (astres dessinés par shader). Étiquettes en HTML, sans chevauchement, les plus importantes d'abord.
// Échelles : système = distances réelles, astres grossis ; astre = lieux de surface exacts, distances autour en logarithme (une lune est à
// ~100 rayons : à l'échelle, on ne verrait rien). Les directions sont toujours exactes.
import { JUMP_COLOR } from './jump-watch.js';
import { addJob, wake, potato, onPotato } from './motion.js';
import { dist } from './starmap-pos.js';

const SIZE = 40;          // rayon d'un système dans la scène
const R0 = 6;             // rayon de l'astre central
const NEAR_BODY = 3e5;    // km : au-delà d'un astre, un lieu en orbite de l'étoile n'est plus « autour » de lui
const GALAXY = { stanton: [-13, 0, 5], pyro: [13, 0, 4], nyx: [0, 0, -13] }; // disposition schématique : pas de distance réelle entre systèmes
/** Portes reliées : [système, porte, système, porte] */
export const LINKS = [['stanton', 'RR_JP_StantonPyro', 'pyro', 'RR_JP_PyroStanton'], ['pyro', 'RR_JP_PyroNyx', 'nyx', 'RR_JP_NyxPyro'], ['nyx', 'RR_JP_NyxCastra', 'stanton', 'RR_JP_StantonMagnus']];
const STAR = { stanton: '#ffd9a0', pyro: '#ff8a4a', nyx: '#ffc9b0' };
const TINT = { Stanton1: '#d9a066', Stanton2: '#f0b9a0', Stanton3: '#d0826a', Stanton4: '#bfe2ff', Pyro1: '#8a7f78', Pyro2: '#b08a68', Pyro3: '#b9a25a', Pyro4: '#c48a72', Pyro5: '#a8cf8a', Pyro6: '#8c9099', Nyx1: '#9ab0c8' };
const COLOR = { station: '#4fc3ff', gate: '#c08bff', city: '#ffb547', outpost: '#7fe0b8', asteroid: '#8296ab', lagrange: '#5d7390', comm: '#8fa9ff', jump: '#c08bff', poi: '#ff9ad0', moon: '#a9c4dc', planet: '#cfe3f5', star: '#ffd9a0' };
/** Importance : ordre des étiquettes, taille du point (px), forme (0 rond, 1 losange, 2 carré, 3 anneau). */
const LOOK = { star: [100, 0, 0], planet: [90, 0, 0], city: [80, 11, 2], gate: [75, 13, 3], station: [70, 10, 1], moon: [65, 0, 0], jump: [30, 9, 3], poi: [28, 6, 0], outpost: [25, 6, 0], lagrange: [20, 6, 3], comm: [15, 6, 1], asteroid: [10, 5, 0] };

const BODY_VERT = `varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main() { vec4 p = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = normalize(-p.xyz); vP = normalize(position); gl_Position = projectionMatrix * p; }`;
const BODY_FRAG = `uniform vec3 uColor; uniform float uSeed, uGas, uStar; varying vec3 vN; varying vec3 vV; varying vec3 vP;
float h(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y), mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
void main() { float f = max(dot(normalize(vN), normalize(vV)), 0.); float rim = pow(1. - f, 2.6);
  if (uStar > .5) { gl_FragColor = vec4(mix(uColor, vec3(1.), pow(f, 1.6) * .85), 1.);
#include <colorspace_fragment>
    return; }
  vec3 q = vP * 2.6 + uSeed; float k = uGas > .5 ? n(vec3(q.x * .4, vP.y * 11. + n(q) * 1.4, uSeed)) : n(q) * .6 + n(q * 2.7) * .28 + n(q * 6.) * .12;
  float land = uGas > .5 ? k : smoothstep(.44, .56, k) * .7 + k * .3;
  float lat = abs(fract(asin(clamp(vP.y, -1., 1.)) / .5235988 + .5) - .5), lon = abs(fract(atan(vP.z, vP.x) / .5235988 + .5) - .5);
  float w1 = fwidth(lat) * 1.2, w2 = fwidth(lon) * 1.2; float grid = max(1. - smoothstep(0., w1 + .001, lat), (1. - smoothstep(0., w2 + .001, lon)) * step(abs(vP.y), .97));
  gl_FragColor = vec4(uColor * (.05 + .42 * land * (.3 + .7 * f) + grid * .06) + mix(uColor, vec3(.55, .85, 1.), .5) * rim * .85, 1.);
#include <colorspace_fragment>
}`;
const DOT_VERT = `attribute vec3 aColor; attribute vec2 aLook; uniform float uPx; varying vec3 vC; varying float vShape;
void main() { vC = aColor; vShape = aLook.y; vec4 p = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * p; gl_PointSize = aLook.x * uPx; }`;
const DOT_FRAG = `varying vec3 vC; varying float vShape;
void main() { vec2 p = gl_PointCoord * 2. - 1.; float r = length(p); float d = vShape < .5 ? r : vShape < 1.5 ? (abs(p.x) + abs(p.y)) : vShape < 2.5 ? max(abs(p.x), abs(p.y)) * 1.15 : abs(r - .7) * 3.4;
  float a = 1. - smoothstep(.75, 1., d); if (a < .05) discard; gl_FragColor = vec4(vC, a);
#include <colorspace_fragment>
}`;

let lib = null;
const load3D = () => (lib ??= import('three').catch((e) => { lib = null; throw e; }));

/** Astre dont dépend un lieu (planète ou lune), null s'il est en orbite de l'étoile. */
export function bodyOf(map, o) {
  for (let p = o; p; p = map.byId.get(p.parent)) if (p.cat === 'planet' || p.cat === 'moon') return p;
  return null;
}

/** Planète du voisinage : la lune d'une planète → la planète. */
export function planetOf(map, o) {
  let b = bodyOf(map, o);
  for (let up = b; (up = up && bodyOf(map, map.byId.get(up.parent)));) b = up;
  return b;
}

export function createMapView(el, map, { onSelect = () => {}, onLevel = () => {}, onTouch = () => {}, onError = () => {} } = {}) {
  let T = null, renderer, scene, camera, root = null, dots = null, visible = false, dead = false, dirty = true, once = 0;
  let level = null, items = [], project = () => null, W = 1, H = 1, bodyR = 0, swell = 1, globes = [];
  let shown = { outpost: true, asteroid: true };
  const cam = { yaw: 0.5, pitch: 0.75, dist: 100 }, goal = { ...cam }, at = [0, 0, 0], goalAt = [0, 0, 0];
  let limits = [10, 160], selected = null, me = null, trip = null, markers = [];
  let route = null, framed = null, track = false, markSig = '[]';

  el.classList.add('smap');
  const labels = document.createElement('div'); labels.className = 'smap-labels';
  const meEl = document.createElement('div'); meEl.className = 'smap-me'; meEl.innerHTML = '<i></i><span></span>'; meEl.hidden = true;
  const routeEls = ['done', 'left'].map((c) => { const e = document.createElement('div'); e.className = `smap-route ${c}`; e.hidden = true; return e; });
  labels.append(...routeEls, meEl);
  const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize);

  function init(three) {
    T = three;
    renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
    el.append(renderer.domElement, labels);
    scene = new T.Scene();
    camera = new T.PerspectiveCamera(38, 1, 0.05, 1000);
    // fond d'étoiles : fixe, un seul appel
    const p = new Float32Array(700 * 3);
    for (let i = 0; i < 700; i++) { const u = Math.random() * 2 - 1, a = Math.random() * 6.2832, r = Math.sqrt(1 - u * u); p.set([Math.cos(a) * r * 480, u * 480, Math.sin(a) * r * 480], i * 3); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(p, 3));
    scene.add(new T.Points(g, new T.PointsMaterial({ color: '#6f8db0', size: 1.4, sizeAttenuation: false, transparent: true, opacity: 0.55, depthWrite: false })));
    resize();
  }
  function resize() {
    W = el.clientWidth; H = el.clientHeight;
    if (!renderer || !W || !H) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, potato() ? 1 : 1.5));
    renderer.setSize(W, H);
    camera.aspect = W / H; camera.updateProjectionMatrix();
    if (dots) dots.material.uniforms.uPx.value = pointScale();
    for (const it of items) it.w = 0;
    start();
  }
  const pointScale = () => renderer.getPixelRatio() * rem() / 12.8;
  const start = () => { dirty = true; if (visible && !dead) wake(); };

  // ---------------------------------------------------------------- construction d'un niveau
  const toScene = (v, k) => [v[0] * k, v[2] * k, -v[1] * k]; // jeu : Z vers le haut
  function clear() {
    root?.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    if (root) scene.remove(root);
    for (const it of items) it.el?.remove();
    root = new T.Group(); scene.add(root);
    items = []; globes = []; swell = 1; dots = null; route = null; bodyR = 0;
  }
  const seed = (id) => [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7) / 10;
  function sphere(o, r, p, color) {
    const m = new T.Mesh(new T.SphereGeometry(r, r > 3 ? 64 : 32, r > 3 ? 40 : 20), new T.ShaderMaterial({ vertexShader: BODY_VERT, fragmentShader: BODY_FRAG,
      uniforms: { uColor: { value: new T.Color(color) }, uSeed: { value: seed(o.id) }, uGas: { value: o.cat === 'planet' && o.r > 5000 ? 1 : 0 }, uStar: { value: o.cat === 'star' ? 1 : 0 } } }));
    m.position.set(...p); root.add(m); globes.push(m);
    return m;
  }
  function circle(r, p = [0, 0, 0], color = '#3d6c96', opacity = 0.45) {
    const v = new Float32Array(160 * 3);
    for (let i = 0; i < 160; i++) { const a = (i / 160) * Math.PI * 2; v.set([Math.cos(a) * r, 0, Math.sin(a) * r], i * 3); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(v, 3));
    const l = new T.LineLoop(g, new T.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    l.position.set(...p); root.add(l);
  }
  function belt(inner, outer, thick, count, p = [0, 0, 0], tilt = null) {
    const v = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) { const a = Math.random() * 6.2832, r = inner + Math.random() * (outer - inner); v.set([Math.cos(a) * r, (Math.random() - 0.5) * thick, Math.sin(a) * r], i * 3); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(v, 3));
    const m = new T.Points(g, new T.PointsMaterial({ color: '#93a7bb', size: 1.3, sizeAttenuation: false, transparent: true, opacity: 0.5, depthWrite: false }));
    m.position.set(...p); if (tilt) m.rotation.set(...tilt); root.add(m);
  }
  function add(o, p, { r = 0, name = o.name, prio = LOOK[o.cat][0], color = COLOR[o.cat], enter = null } = {}) {
    const it = { o, p, r, prio, color, enter, el: document.createElement('div'), w: 0, h: 0, x: 0, y: 0, on: false };
    it.el.className = `smap-label c-${o.cat}`; it.el.textContent = name; it.el.style.setProperty('--k', color); it.el.hidden = true;
    labels.append(it.el); items.push(it);
    return it;
  }
  function buildDots() {
    const list = items.filter((it) => LOOK[it.o.cat]?.[1]);
    if (!list.length) return;
    const pos = new Float32Array(list.length * 3), col = new Float32Array(list.length * 3), look = new Float32Array(list.length * 2), c = new T.Color();
    list.forEach((it, i) => { pos.set(it.p, i * 3); c.set(it.color); col.set([c.r, c.g, c.b], i * 3); look.set([LOOK[it.o.cat][1], LOOK[it.o.cat][2]], i * 2); });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('aColor', new T.BufferAttribute(col, 3)); g.setAttribute('aLook', new T.BufferAttribute(look, 2));
    dots = new T.Points(g, new T.ShaderMaterial({ vertexShader: DOT_VERT, fragmentShader: DOT_FRAG, uniforms: { uPx: { value: pointScale() } }, transparent: true, depthWrite: false }));
    dots.renderOrder = 2; root.add(dots);
  }
  const wanted = (o) => !o.hidden && shown[o.cat] !== false && o.cat !== 'jump';

  function buildGalaxy() {
    for (const s of map.systems) {
      const c = GALAXY[s.code], k = 6.5 / Math.max(...s.objects.filter((o) => o.cat === 'planet').map((o) => Math.hypot(o.pos[0], o.pos[1])));
      sphere(s.star, 1.1, c, STAR[s.code]);
      for (const o of s.objects) if (o.cat === 'planet' && !bodyOf(map, map.byId.get(o.parent))) {
        const p = toScene(o.pos, k); circle(Math.hypot(p[0], p[2]), c, '#3d6c96', 0.35);
        sphere(o, 0.32, [c[0] + p[0], c[1] + p[1], c[2] + p[2]], TINT[o.id] ?? COLOR.planet);
      }
      add(s.star, c, { r: 1.1, enter: { mode: 'system', code: s.code } }).el.classList.add('big');
    }
    // liens d'un bord à l'autre des systèmes, sans traverser les étoiles
    for (const [a, , b] of LINKS) {
      const from = new T.Vector3(...GALAXY[a]), to = new T.Vector3(...GALAXY[b]), d = to.clone().sub(from).normalize().multiplyScalar(7.6);
      line([from.add(d), to.sub(d)], COLOR.gate, 0.8, true);
    }
    project = (pos, code) => { const c = GALAXY[code]; return [c[0], c[1] + 2, c[2]]; }; // au-dessus de l'étoile du système
    limits = [16, 75]; view({ yaw: 0.25, pitch: 0.95, dist: 48 });
  }
  const extent = (s) => (s.extent ??= Math.max(...s.objects.filter((o) => o.cat === 'planet' || o.cat === 'gate').map((o) => Math.hypot(o.pos[0], o.pos[1]))));
  const line = (points, color, opacity, dashed = false) => {
    const dash = Math.min(0.5, points[0].distanceTo(points[1]) / 16 || 0.1);
    const l = new T.Line(new T.BufferGeometry().setFromPoints(points), dashed ? new T.LineDashedMaterial({ color, transparent: true, opacity, dashSize: dash, gapSize: dash * 0.8, depthWrite: false }) : new T.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    if (dashed) l.computeLineDistances();
    l.renderOrder = 1; root.add(l);
    return l;
  };

  function buildSystem(s) {
    const k = SIZE / extent(s);
    project = (pos, code) => (code === s.code ? toScene(pos, k) : null);
    add(s.star, [0, 0, 0], { r: 2.2 }); sphere(s.star, 2.2, [0, 0, 0], STAR[s.code]);
    for (const b of s.belts) { // Nyx : simple cercle dans les données → épaisseur d'affichage
      const mid = (b.inner + b.outer) / 2 * k, half = Math.max((b.outer - b.inner) / 2 * k, mid * 0.018);
      belt(mid - half, mid + half, 0.25, potato() ? 900 : 2200);
    }
    for (const o of s.objects) {
      const body = bodyOf(map, o);
      if (o.cat === 'planet') {
        if (bodyOf(map, map.byId.get(o.parent))) continue; // Pyro IV tourne autour de Pyro V : visible au niveau de Pyro V
        const p = toScene(o.pos, k), r = 0.95 + 0.55 * Math.log10(o.r / 250);
        circle(Math.hypot(p[0], p[2])); sphere(o, r, p, TINT[o.id] ?? COLOR.planet);
        add(o, p, { r, enter: { mode: 'body', code: s.code, id: o.id } });
      } else if (!body && o.cat !== 'star' && wanted(o)) {
        const near = o.cat !== 'gate' && o.cat !== 'city' && s.objects.some((b) => b.cat === 'planet' && dist(b.pos, o.pos) < NEAR_BODY);
        const same = o.cat === 'lagrange' && s.objects.some((b) => b.cat === 'station' && dist(b.pos, o.pos) < NEAR_BODY); // la station du point de Lagrange suffit
        if (!near && !same) add(o, toScene(o.pos, k));
      }
    }
    limits = [6, 130]; view({ yaw: 0.5, pitch: 0.8, dist: 92 });
  }

  function buildBody(s, body) {
    const R = body.r;
    /** direction exacte ; hauteur : exacte à la surface, puis logarithmique */
    project = (pos, code) => {
      if (code !== s.code) return null;
      const v = [pos[0] - body.pos[0], pos[1] - body.pos[1], pos[2] - body.pos[2]], d = Math.hypot(...v) / R;
      if (d < 1e-6) return [0, 0, 0];
      const h = d <= 1.02 ? 1.006 : 1.02 + 1.35 * Math.log10(d) ** 0.8;
      return toScene(v, (h * R0) / (d * R));
    };
    bodyR = R0;
    add(body, [0, 0, 0], { r: R0 }); sphere(body, R0, [0, 0, 0], TINT[body.id] ?? COLOR[body.cat]);
    if (body.ring) belt(project([body.pos[0] + body.ring[0], body.pos[1], body.pos[2]], s.code)[0], project([body.pos[0] + body.ring[1], body.pos[1], body.pos[2]], s.code)[0], 0.1, 1400);
    for (const o of s.objects) {
      if (o === body || o.cat === 'star') continue;
      const own = bodyOf(map, o), p = project(o.pos, s.code);
      if (o.cat === 'moon' || o.cat === 'planet') {
        if (o.parent !== body.id) continue;
        const r = R0 * Math.min(0.24, 0.1 + 0.12 * Math.sqrt(o.r / R));
        circle(Math.hypot(p[0], p[2])); sphere(o, r, p, TINT[o.id] ?? COLOR.moon);
        add(o, p, { r, enter: { mode: 'body', code: s.code, id: o.id } });
      } else if (wanted(o) && (own === body || (!own && body.cat === 'planet' && dist(o.pos, body.pos) < NEAR_BODY))) add(o, p);
    }
    const far = Math.max(R0, ...items.map((it) => Math.hypot(...it.p)));
    limits = [R0 * 1.5, far * 3.6]; view({ yaw: 0.5, pitch: 0.45, dist: Math.max(R0 * 3.4, Math.min(far * 2.3, 42)) });
  }

  /** Arrivée dans un niveau : on part d'un peu plus loin et on s'approche. */
  function view({ yaw, pitch, dist: d }) {
    Object.assign(goal, { yaw, pitch, dist: d });
    if (potato()) Object.assign(cam, goal); else Object.assign(cam, { yaw: yaw - 0.25, pitch: pitch + 0.1, dist: d * 1.45 });
    goalAt.fill(0); at.fill(0);
  }
  function setLevel(next, force = false) {
    if (!force && level && next.mode === level.mode && next.code === level.code && next.id === level.id) return false;
    level = { ...next }; selected = null; framed = null;
    if (T) build();
    onLevel(level); onSelect(null);
    return true;
  }
  function build() {
    clear();
    const s = level.code ? map.system(level.code) : null;
    if (level.mode === 'galaxy') buildGalaxy(); else if (level.mode === 'system') buildSystem(s); else buildBody(s, map.byId.get(level.id));
    for (const m of markers) addMarker(m);
    items.sort((a, b) => b.prio - a.prio);
    buildDots(); updateTrip(); aim();
    start();
  }
  /** Même niveau, contenu changé : le cadrage ne bouge pas. */
  function rebuild() {
    if (!root) return;
    const c = { ...cam }, g = { ...goal }, a = [...at], ga = [...goalAt], id = selected?.o.id;
    build();
    Object.assign(cam, c); Object.assign(goal, g); at.splice(0, 3, ...a); goalAt.splice(0, 3, ...ga);
    selected = items.find((it) => it.o.id === id) ?? null; selected?.el.classList.add('sel');
  }
  function addMarker(m) {
    if (level.mode === 'galaxy') return;
    if (level.mode === 'body') { const b = map.byId.get(level.id); if (dist(m.pos, b.pos) > (b.cat === 'planet' ? NEAR_BODY : b.r * 5)) return; }
    const p = project(m.pos, m.system);
    if (p) add(m, p, { color: '#ffe066' }).el.classList.add('mission');
  }
  LOOK.mission = [95, 13, 1]; COLOR.mission = '#ffe066';

  // ---------------------------------------------------------------- joueur et trajet
  /** Position à l'écran du niveau affiché. Dans la vue d'un astre, seulement si on est près de lui. */
  function place(pos, code) {
    if (!pos || !level) return null;
    if (level.mode === 'body') { const b = map.byId.get(level.id); if (code !== level.code || dist(pos, b.pos) > Math.max(b.r * 60, b.cat === 'planet' ? NEAR_BODY : 0)) return null; }
    return project(pos, code);
  }
  /** « Me suivre » : zoome sur le joueur quand son lieu change ; pendant un saut, cadre le trajet entier. Entre-temps, le doigt garde la main. */
  function aim() {
    if (!track || !level || level.mode === 'galaxy') { framed = null; return; }
    const system = level.mode === 'system', t = system && trip?.fromPos && trip.to ? trip : null;
    const key = t ?? (trip || !me?.pos ? 'all' : me.pos.join());
    if (key === framed) return;
    if (t) {
      const a = project(t.fromPos, t.system), b = project(t.to.pos, t.system);
      if (!a || !b) return;
      goalAt.splice(0, 3, ...a.map((v, i) => (v + b[i]) / 2));
      goal.dist = Math.max(13, Math.min(92, dist(a, b) * 2.6));
    } else if (key === 'all') { if (system) { goalAt.fill(0); goal.dist = 92; } }
    else {
      const p = place(me.pos, me.system);
      if (!p) return;
      const r = Math.hypot(...p);
      if (system) { goalAt.splice(0, 3, ...p); goal.dist = 22; }
      else if (r > 0.01) { // on tourne autour de l'astre jusqu'à avoir le lieu en face, sans quitter son centre
        const yaw = Math.atan2(p[0], p[2]) - 0.15;
        goalAt.fill(0);
        goal.yaw = yaw + Math.round((cam.yaw - yaw) / (2 * Math.PI)) * 2 * Math.PI;
        goal.pitch = Math.max(-1.3, Math.min(1.3, Math.asin(p[1] / r) + 0.15));
        goal.dist = Math.min(limits[1], r + 8);
      }
    }
    framed = key;
  }
  /** Vue des systèmes : point entre les deux étoiles pendant un passage de jump point. */
  const inTunnel = (j) => { const a = project(null, j.from), b = project(null, j.to); return a.map((v, i) => v + (b[i] - v) * j.p); };
  function updateTrip() {
    route = null;
    const j = me?.tunnel;
    routeEls.forEach((e, i) => { const c = JUMP_COLOR[i ? j?.to : j?.from]; if (c) e.style.setProperty('--ok', c); else e.style.removeProperty('--ok'); }); // une moitié par système
    if (j && root && level.mode === 'galaxy') { if (GALAXY[j.from] && GALAXY[j.to]) route = [project(null, j.from), inTunnel(j), project(null, j.to)]; return; }
    if (!root || !trip?.fromPos || !trip.to || !me?.pos || level.mode === 'galaxy') return;
    const pts = [trip.fromPos, me.pos, trip.to.pos].map((p) => place(p, trip.system));
    if (pts.every(Boolean)) route = pts;
  }
  /** Route quantique en vert : trait plein parcouru, pointillé restant. En HTML, car WebGL ne trace que des traits d'un pixel. */
  function drawRoute() {
    const s = route?.map((p) => { const q = screen(p); return v3.z < 1 ? q : null; });
    routeEls.forEach((e, i) => {
      const a = s?.[i], b = s?.[i + 1], on = !!(a && b);
      if (e.hidden === on) e.hidden = !on;
      if (!on) return;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      e.style.width = `${Math.hypot(dx, dy).toFixed(1)}px`;
      e.style.transform = `translate(${a[0].toFixed(1)}px, ${a[1].toFixed(1)}px) rotate(${Math.atan2(dy, dx).toFixed(4)}rad)`;
    });
  }

  // ---------------------------------------------------------------- image
  function frame(now, dt) {
    if (!visible || dead || !level || !root || document.hidden || !W) return false;
    if (potato()) { if (!dirty) return false; Object.assign(cam, goal); goalAt.forEach((v, i) => { at[i] = v; }); }
    const k = 1 - Math.exp(-dt * 6);
    let moving = false;
    for (const f of ['yaw', 'pitch', 'dist']) { const d = goal[f] - cam[f]; if (Math.abs(d) > (f === 'dist' ? goal.dist * 0.0008 : 0.0008)) { cam[f] += d * k; moving = true; } else cam[f] = goal[f]; }
    for (let i = 0; i < 3; i++) { const d = goalAt[i] - at[i]; if (Math.abs(d) > goal.dist * 0.0004) { at[i] += d * k; moving = true; } else at[i] = goalAt[i]; }
    if (!moving && !dirty) return false;
    dirty = false;
    // vue système : astres grossis pour être visibles de loin, réduits à mesure qu'on s'approche (sinon ils cachent les stations voisines)
    const sw = level.mode === 'system' ? Math.max(0.12, Math.min(1, cam.dist / 80)) : 1;
    if (sw !== swell) { swell = sw; for (const g of globes) g.scale.setScalar(sw); }
    const cp = Math.cos(cam.pitch);
    camera.position.set(at[0] + Math.sin(cam.yaw) * cp * cam.dist, at[1] + Math.sin(cam.pitch) * cam.dist, at[2] + Math.cos(cam.yaw) * cp * cam.dist);
    camera.lookAt(...at); camera.updateMatrixWorld();
    renderer.render(scene, camera);
    layout();
    return moving;
  }

  let v3 = null;
  /** → [x, y, visible] en pixels ; caché derrière l'astre central */
  function screen(p) {
    v3 ??= new T.Vector3();
    v3.set(...p).project(camera);
    let ok = v3.z < 1 && Math.abs(v3.x) < 1.02 && Math.abs(v3.y) < 1.02;
    const x = (v3.x * 0.5 + 0.5) * W, y = (0.5 - v3.y * 0.5) * H;
    if (ok && bodyR && Math.hypot(...p) > 0.01) { // droite caméra → point contre la sphère
      const c = camera.position, d = [p[0] - c.x, p[1] - c.y, p[2] - c.z], L = Math.hypot(...d), t = -(c.x * d[0] + c.y * d[1] + c.z * d[2]) / L;
      if (t > 0 && t < L && c.x ** 2 + c.y ** 2 + c.z ** 2 - t * t < (bodyR * 0.995) ** 2) ok = false;
    }
    return [x, y, ok];
  }
  function layout() {
    const u = rem(), taken = [[0, 0, W, 4.4 * u], [W - 5 * u, H - 9 * u, W, H]], max = level.mode === 'body' ? 26 : 34; // zones des boutons réservées
    const free = (r) => r[0] > 2 && r[1] > 2 && r[2] < W - 2 && r[3] < H - 2 && !taken.some((o) => r[0] < o[2] && o[0] < r[2] && r[1] < o[3] && o[1] < r[3]);
    drawRoute();
    let mp = null;
    if (!meEl.w && !meEl.hidden) { const s = meEl.lastElementChild; meEl.w = s.offsetWidth; meEl.h = s.offsetHeight; }
    const mine = me && (level.mode === 'galaxy' ? (me.tunnel && GALAXY[me.tunnel.from] && GALAXY[me.tunnel.to] ? inTunnel(me.tunnel) : me.system ? project(null, me.system) : null) : place(me.pos, me.system));
    if (mine) { const s = screen(mine); if (s[2]) { mp = s; const h = Math.max(1.1 * u, (meEl.h || 0) / 2); taken.push([s[0] - 1.1 * u, s[1] - h, s[0] + 1.1 * u + (meEl.w || 0), s[1] + h]); } }
    if (meEl.hidden !== !mp) { meEl.hidden = !mp; if (mp && !meEl.w) start(); } // vient d'apparaître : une image de plus, avec sa vraie taille
    if (mp) meEl.style.transform = `translate(${mp[0].toFixed(1)}px, ${mp[1].toFixed(1)}px)`;
    let n = 0;
    const order = selected ? [selected, ...items.filter((it) => it !== selected)] : items;
    for (const it of order) {
      const [x, y, ok] = screen(it.p);
      it.x = x; it.y = y; it.seen = ok;
      let on = false;
      if (ok && (n < max || it === selected)) {
        if (!it.w) { it.el.hidden = false; it.w = it.el.offsetWidth; it.h = it.el.offsetHeight; }
        // rayon apparent de l'astre : étiquette sous lui, sinon à droite du point
        const px = it.r ? (it.r * swell / Math.hypot(camera.position.x - it.p[0], camera.position.y - it.p[1], camera.position.z - it.p[2])) * H / (2 * Math.tan(camera.fov * Math.PI / 360)) : 0;
        it.px = px;
        const spots = px ? [[x - it.w / 2, y + px + 0.2 * u], [x - it.w / 2, y - px - it.h - 0.2 * u]] : [[x + 0.8 * u, y - it.h / 2], [x - 0.8 * u - it.w, y - it.h / 2], [x - it.w / 2, y + 0.7 * u], [x - it.w / 2, y - 0.7 * u - it.h]];
        if (level.mode === 'body' && it.r === R0) spots.length = 0; // l'astre central est déjà nommé en haut
        for (const [lx, ly] of spots) if (free([lx, ly, lx + it.w, ly + it.h])) { on = true; taken.push([lx, ly, lx + it.w, ly + it.h]); it.el.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px)`; n++; break; }
      }
      if (it.el.hidden === on) it.el.hidden = !on;
    }
  }

  // ---------------------------------------------------------------- doigts : tourner, pincer, toucher
  const touches = new Map();
  let pinch = 0, moved = 0;
  const zoom = (f) => { goal.dist = Math.min(limits[1], Math.max(limits[0], goal.dist * f)); start(); };
  const nudge = () => { start(); if (potato()) once ||= requestAnimationFrame((t) => { once = 0; frame(t, 0); }); };
  const editing = () => document.body.classList.contains('editing');
  el.addEventListener('pointerdown', (e) => { if (editing() || e.target.closest('button')) return; touches.set(e.pointerId, [e.clientX, e.clientY]); el.setPointerCapture(e.pointerId); if (touches.size === 1) moved = 0; pinch = 0; });
  el.addEventListener('pointermove', (e) => {
    const t = touches.get(e.pointerId);
    if (!t) return;
    const dx = e.clientX - t[0], dy = e.clientY - t[1];
    moved += Math.abs(dx) + Math.abs(dy);
    t[0] = e.clientX; t[1] = e.clientY;
    if (touches.size >= 2) {
      const [a, b] = [...touches.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) { zoom(pinch / d); cam.dist = goal.dist; onTouch(); }
      pinch = d; moved = 99;
    } else if (moved > 6) {
      goal.yaw = cam.yaw -= dx * 0.006; goal.pitch = cam.pitch = Math.max(-1.45, Math.min(1.5, cam.pitch + dy * 0.006));
      onTouch('turn');
    }
    nudge();
  });
  const release = (e) => {
    if (!touches.delete(e.pointerId)) return;
    pinch = 0;
    if (e.type === 'pointerup' && moved <= 6 && !touches.size) tap(e);
  };
  el.addEventListener('pointerup', release); el.addEventListener('pointercancel', release);
  el.addEventListener('wheel', (e) => { if (editing()) return; e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); onTouch(); }, { passive: false });
  function tap(e) {
    const b = el.getBoundingClientRect(), x = (e.clientX - b.left) * W / b.width, y = (e.clientY - b.top) * H / b.height, u = rem();
    let best = null, score = 2.4 * u;
    for (const it of items) {
      if (!it.seen) continue;
      const d = Math.max(0, Math.hypot(it.x - x, it.y - y) - (it.r === R0 ? 0 : it.px ?? 0)) - it.prio * 0.004 * u;
      if (d < score) { best = it; score = d; }
    }
    // une étiquette se touche aussi
    for (const it of items) if (!it.el.hidden) { const r = it.el.getBoundingClientRect(); if (e.clientX >= r.left - 4 && e.clientX <= r.right + 4 && e.clientY >= r.top - 4 && e.clientY <= r.bottom + 4) best = it; }
    if (best && best === selected && best.enter) return setLevel(best.enter);
    select(best);
  }
  function select(it) {
    selected?.el.classList.remove('sel');
    selected = it ?? null;
    selected?.el.classList.add('sel');
    if (it && !(level.mode === 'body' && Math.hypot(...it.p) <= R0 * 1.03)) goalAt.splice(0, 3, ...it.p); // surface : on ne quitte pas l'astre
    onSelect(it?.o ?? null, it?.enter ?? null);
    start();
  }

  const removeJob = addJob(frame), offPotato = onPotato(() => resize());
  const io = new IntersectionObserver((es) => { visible = es.at(-1).isIntersecting; if (visible && !T) boot(); start(); });
  const ro = new ResizeObserver(resize);
  io.observe(el); ro.observe(el);
  let booting = false;
  async function boot() {
    if (booting || T || dead) return;
    booting = true;
    try { const three = await load3D(); if (dead) return; init(three); if (level) build(); } catch (e) { onError(e); } finally { booting = false; }
  }

  return {
    get level() { return level; },
    setLevel, zoom,
    center() { goalAt.fill(0); start(); },
    setTrack(on) { track = on; },
    /** Le prochain setPlayer() recadre sur le joueur, même s'il n'a pas bougé. */
    refocus() { framed = null; },
    select(id) { select(items.find((it) => it.o.id === id) ?? null); },
    /** Joueur : {pos, system, label, kind, heading} et saut en cours ; follow = voir aim(). */
    setPlayer(next, nextTrip, follow) {
      me = next; trip = nextTrip; track = follow;
      const text = next?.label ?? '';
      const s = meEl.querySelector('span');
      if (s.textContent !== text) { s.textContent = text; meEl.w = meEl.h = 0; } // mesurée une fois visible, dans layout()
      meEl.dataset.kind = next?.kind ?? '';
      if (!root) return;
      updateTrip();
      aim();
      start();
    },
    setMarkers(list) {
      const sig = JSON.stringify(list.map((m) => [m.id, m.pos]));
      if (sig === markSig) return;
      markSig = sig; markers = list;
      rebuild();
    },
    setShown(next) { shown = next; selected = null; onSelect(null); rebuild(); },
    destroy() { dead = true; cancelAnimationFrame(once); removeJob(); offPotato(); io.disconnect(); ro.disconnect(); if (root) clear(); renderer?.dispose(); renderer?.forceContextLoss(); },
  };
}
