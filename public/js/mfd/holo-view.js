// Vue 3D holographique d'un véhicule (three.js, chargé à la demande). Le pont fournit le maillage : /api/holo?cls=<classe du jeu>.
// Rendu volontairement léger (le jeu tourne sur la même machine) : horloge commune (motion.js), un seul passage, arrêt complet quand la vue
// n'est pas visible ou que rien ne bouge. Mode potato : image fixe, redessinée seulement quand elle change.
import { T as tr, LANG } from '../i18n.js';
import { addJob, wake, potato, onPotato } from './motion.js';

const SPIN = 0.22; // rad/s
let libs = null;
const loadLibs = () => (libs ??= Promise.all([import('three'), import('three/addons/loaders/GLTFLoader.js'), import('three/addons/loaders/DRACOLoader.js')])
  .then(([THREE, { GLTFLoader }, { DRACOLoader }]) => {
    const draco = new DRACOLoader().setDecoderPath('/vendor/three/examples/jsm/libs/draco/gltf/');
    draco.setWorkerLimit(1);
    return { THREE, loader: new GLTFLoader().setDRACOLoader(draco) };
  }).catch((e) => { libs = null; throw e; }));

const VERT = `varying vec3 vN; varying vec3 vV; varying float vY;
void main() { vec4 p = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = normalize(-p.xyz);
  vY = (modelMatrix * vec4(position, 1.)).y; gl_Position = projectionMatrix * p; }`;
// Opaque au sens de la profondeur (les faces cachées ne se voient pas), translucide à l'écran : alpha prémultiplié, sans mélange.
const FRAG = `uniform vec3 uColor; uniform float uTime, uSize, uGlass; varying vec3 vN; varying vec3 vV; varying float vY;
void main() { vec3 n = normalize(vN); float f = abs(dot(n, normalize(vV))); float rim = pow(1. - f, 2.2);
  float key = max(dot(n, normalize(vec3(.35, .8, .5))), 0.);
  float line = .9 + .1 * sin(vY / uSize * 520.);
  float band = smoothstep(.035, 0., abs(fract(vY / uSize * .8 - uTime * .12) - .5));
  float l = (.07 + .42 * key + .95 * rim + .22 * band + uGlass * .25) * line;
  vec3 c = mix(uColor, vec3(1.), clamp(rim * .55 + key * .12, 0., 1.)) * l;
  gl_FragColor = vec4(c, clamp(.35 + l * .6, 0., 1.)); }`;

// Boucliers : une coque courbe par face autour du vaisseau. uP = niveau 0–1 : la coque se rétracte vers le centre de sa face.
const SH_VERT = `uniform vec3 uC, uR, uU, uRad; uniform vec2 uHalf; uniform float uP, uWrap; varying vec2 vUv; varying vec2 vA; varying vec3 vN; varying vec3 vV;
void main() { vUv = position.xy;
  vA = vUv * uHalf * vec2(mix(uP, 1., uWrap), mix(mix(.4, 1., uP), uP, uWrap));
  vec3 d = cos(vA.y) * (cos(vA.x) * uC + sin(vA.x) * uR) + sin(vA.y) * uU;
  vec4 p = modelViewMatrix * vec4(d * uRad, 1.); vN = normalize(normalMatrix * (d / uRad)); vV = normalize(-p.xyz); gl_Position = projectionMatrix * p; }`;
const SH_FRAG = `uniform vec3 uCol; uniform float uFlash, uWrap; varying vec2 vUv; varying vec2 vA; varying vec3 vN; varying vec3 vV;
float hex(vec2 p) { p = abs(p); return max(dot(p, vec2(.5, .8660254)), p.x); }
void main() { vec2 g = vA * 9.; vec2 r = vec2(1., 1.7320508), h = r * .5; vec2 a = mod(g, r) - h, b = mod(g - h, r) - h;
  float cell = smoothstep(.4, .5, hex(dot(a, a) < dot(b, b) ? a : b));
  vec2 e = abs(vUv); float m = uWrap > .5 ? e.y : max(e.x, e.y); float edge = smoothstep(.93, .985, m);
  float rim = pow(1. - abs(dot(normalize(vN), normalize(vV))), 2.);
  float a1 = .07 + .2 * cell + .75 * edge + .22 * rim + uFlash * (.3 + .4 * cell);
  a1 *= gl_FrontFacing ? 1. : .45;
  gl_FragColor = vec4(uCol * a1, a1 * .6); }`;
const SH_COLORS = { info: '#8ec8ff', warn: '#ffcf80', crit: '#ff7a80' };
const Q = Math.PI / 4;
/** Faces selon leur nombre (1 bulle, 2 avant/arrière, 4 quadrants), dans l'ordre de CIG (types.proto du SDK : Front, Back, Left, Right). Modèles : nez vers -Z, droite +X, haut +Y.
 *  c = centre de la face, r / u = axes horizontal / vertical, h = demi-angles. */
const F = { c: [0, 0, -1], r: [1, 0, 0], u: [0, 1, 0] }, B = { c: [0, 0, 1], r: [-1, 0, 0], u: [0, 1, 0] };
const L = { c: [-1, 0, 0], r: [0, 0, -1], u: [0, 1, 0] }, R = { c: [1, 0, 0], r: [0, 0, 1], u: [0, 1, 0] };
const GAP = 0.94;
const shieldLayout = (n) => (n === 1 ? [{ ...F, h: [Math.PI, 1.35], wrap: 1 }] : n === 2 ? [F, B].map((x) => ({ ...x, h: [2 * Q * GAP, 0.62] }))
  : [F, B, L, R].map((x) => ({ ...x, h: [Q * GAP, 0.62] })).slice(0, n));

/** classe du jeu → fiche + URL, mémorisée le temps de la page (nouvel essai après 1 min en cas d'échec) */
const infos = new Map();
function holoInfo(cls) {
  if (!infos.has(cls)) {
    infos.set(cls, fetch(`/api/holo?cls=${encodeURIComponent(cls)}&lang=${LANG}`).then((r) => r.json()).catch(() => ({ ok: false, error: tr('bridge unreachable', 'pont injoignable') }))
      .then((r) => { if (!r.ok) setTimeout(() => infos.delete(cls), 60e3); return r; }));
  }
  return infos.get(cls);
}

export function createHoloView(el, { onState = () => {}, onTurn = () => {} } = {}) {
  el.classList.add('holo');
  let cls = null, landed = false, info = null, url = null, seq = 0, visible = false, dead = false, retryAt = 0;
  let T = null, renderer, scene, camera, pivot, mesh = null, uniforms, dirty = true, once = 0, yaw = 0.7, pitch = 0.32, holdUntil = 0, radius = 1, color = '#4fc3ff';
  let dist = 1, wide = true;
  let spin = true, goal = null; // rotation automatique ; goal = [yaw, pitch] à rejoindre (vue choisie)
  let levels = [], shells = [], shellRad = null;

  const setState = (state, detail) => { el.dataset.state = state; onState(state, detail); };
  function init(THREE) {
    if (renderer) return;
    T = THREE;
    renderer = new T.WebGLRenderer({ alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' });
    el.append(renderer.domElement);
    scene = new T.Scene();
    camera = new T.PerspectiveCamera(28, 1, 0.1, 5000);
    pivot = new T.Group();
    scene.add(pivot);
    uniforms = { uColor: { value: new T.Color(color) }, uTime: { value: 0 }, uSize: { value: 1 } };
    resize();
  }
  function clearMesh() {
    if (!mesh) return;
    clearShells();
    pivot.remove(mesh);
    mesh.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    mesh = null;
  }
  function clearShells() {
    for (const s of shells) { pivot.remove(s.obj); s.obj.geometry.dispose(); s.obj.material.dispose(); }
    shells = [];
  }
  function buildShells() {
    if (!mesh || !shellRad) return;
    clearShells();
    const vec = (a) => ({ value: new T.Vector3(...a) });
    shells = shieldLayout(levels.length).map((f, i) => {
      const geo = new T.PlaneGeometry(2, 2, f.wrap ? 64 : 24, 16);
      const u = { uC: vec(f.c), uR: vec(f.r), uU: vec(f.u), uRad: { value: shellRad }, uHalf: { value: new T.Vector2(...f.h) },
        uP: { value: levels[i] }, uWrap: { value: f.wrap ?? 0 }, uCol: { value: new T.Color(SH_COLORS.info) }, uFlash: { value: 0 } };
      const obj = new T.Mesh(geo, new T.ShaderMaterial({ vertexShader: SH_VERT, fragmentShader: SH_FRAG, uniforms: u, side: T.DoubleSide,
        transparent: true, premultipliedAlpha: true, blending: T.AdditiveBlending, depthWrite: false }));
      obj.frustumCulled = false; // la forme est calculée dans le shader
      obj.renderOrder = 1;
      pivot.add(obj);
      return { obj, u, lv: null };
    });
  }
  function animateShells(dt) {
    shells.forEach((s, i) => {
      const to = levels[i] ?? 0, p = s.u.uP;
      p.value += (to - p.value) * Math.min(dt * 6, 1);
      s.u.uFlash.value = Math.max(0, s.u.uFlash.value - dt * 1.6);
      s.obj.visible = p.value > 0.01;
      const lv = to < 0.25 ? 'crit' : to < 0.5 ? 'warn' : 'info'; // mêmes seuils que la tuile Boucliers
      if (lv !== s.lv) { s.lv = lv; s.u.uCol.value.set(SH_COLORS[lv]); }
    });
  }
  function resize() {
    const w = el.clientWidth, h = el.clientHeight;
    if (!renderer || !w || !h) return;
    renderer.setPixelRatio(potato() ? Math.min(devicePixelRatio, 1) : Math.min(devicePixelRatio, 1.5));
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // tient entier quel que soit l'angle de rotation
    const v = T.MathUtils.degToRad(camera.fov / 2), hz = Math.atan(Math.tan(v) * camera.aspect);
    dist = radius / Math.sin(Math.min(v, hz));
    wide = hz >= v;
    camera.near = dist / 100; camera.far = dist * 5;
    camera.updateProjectionMatrix();
    start();
  }
  function frame(t, dt) {
    if (!visible || !mesh || dead || document.hidden) return false;
    const still = potato();
    if (still && !dirty) return false;
    dirty = false;
    if (still) {
      if (goal) { [yaw, pitch] = goal; goal = null; }
    } else if (goal) {
      const k = Math.min(dt * 7, 1), dy = goal[0] - yaw, dp = goal[1] - pitch;
      yaw += dy * k; pitch += dp * k;
      if (Math.abs(dy) + Math.abs(dp) < 0.002) { [yaw, pitch] = goal; goal = null; }
    } else if (spin && t > holdUntil) { yaw += SPIN * dt; pitch += (0.32 - pitch) * Math.min(dt * 1.5, 1); }
    // tuile large : on s'approche, sauf vu de dessus / dessous où toute la longueur est à la verticale
    camera.position.z = dist * (wide ? 0.72 + 0.4 * T.MathUtils.smoothstep(Math.abs(Math.sin(pitch)), 0.35, 1) : 1);
    pivot.rotation.set(pitch, yaw, 0, 'XYZ');
    uniforms.uTime.value = (t / 1000) % 1000;
    animateShells(still ? 10 : dt); // potato : niveau final tout de suite, sans éclair
    renderer.render(scene, camera);
    return !still;
  }
  const removeJob = addJob(frame);
  const start = () => { dirty = true; if (visible && mesh && !dead) wake(); };
  const offPotato = onPotato(() => resize());

  async function load() {
    const my = ++seq, want = cls;
    if (!want) { info = null; url = null; clearMesh(); renderer?.clear(); return setState('empty'); }
    if (!mesh || info?.cls !== want) { clearMesh(); renderer?.clear(); url = null; setState('loading'); }
    try {
      const r = await holoInfo(want);
      if (my !== seq || dead) return;
      if (!r.ok) throw new Error(r.error);
      const next = (landed && r.landed) || r.flight;
      if (mesh && next === url) return;
      const { THREE, loader } = await loadLibs();
      const g = await loader.loadAsync(next);
      if (my !== seq || dead) { g.scene.traverse((o) => o.geometry?.dispose()); return; }
      init(THREE);
      clearMesh();
      const box = new T.Box3().setFromObject(g.scene), c = box.getCenter(new T.Vector3()), s = box.getSize(new T.Vector3());
      radius = Math.hypot(s.x, s.y, s.z) / 2 || 1;
      uniforms.uSize.value = radius * 2;
      // ellipsoïde nettement plus grand que le vaisseau, jamais trop plat
      shellRad = new T.Vector3(s.x * 0.72, 0, s.z * 0.69);
      shellRad.y = Math.max(s.y * 0.85, Math.min(shellRad.x, shellRad.z) * 0.45);
      radius = Math.max(radius, shellRad.x, shellRad.z);
      g.scene.position.sub(c);
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        const glass = /glass/i.test(o.material?.name ?? '') ? 1 : 0;
        o.material?.dispose();
        o.material = new T.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: T.DoubleSide, blending: T.NoBlending, uniforms: { ...uniforms, uGlass: { value: glass } } });
      });
      mesh = g.scene; url = next; info = { ...r, cls: want };
      pivot.add(mesh);
      buildShells();
      resize();
      setState('ready', info);
      start();
    } catch (e) {
      if (my !== seq || dead) return;
      retryAt = Date.now() + 65e3;
      setState('error', e.message);
    }
  }

  // tourner au doigt ; la rotation automatique (si elle est active) reprend après 4 s
  let drag = null, moved = false;
  el.addEventListener('pointerdown', (e) => { if (document.body.classList.contains('editing')) return; drag = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    goal = null; moved = true;
    yaw += (e.clientX - drag[0]) * 0.009;
    pitch = Math.max(-1.4, Math.min(1.4, pitch + (e.clientY - drag[1]) * 0.009));
    drag = [e.clientX, e.clientY]; holdUntil = performance.now() + 4000;
    dirty = true;
    if (potato()) once ||= requestAnimationFrame((t) => { once = 0; frame(t, 0); }); // le doigt reste suivi sans attendre l'horloge
  });
  for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, () => { if (drag && moved) onTurn(yaw, pitch); drag = null; moved = false; });

  const io = new IntersectionObserver((es) => { visible = es.at(-1).isIntersecting; start(); });
  const ro = new ResizeObserver(resize);
  io.observe(el); ro.observe(el);
  setState('empty');
  return {
    /** À appeler à chaque frame : ne recharge que si la classe ou la pose change. */
    set(nextCls, onGround = false) {
      nextCls = nextCls || null;
      if (nextCls === cls && onGround === landed && !(el.dataset.state === 'error' && Date.now() > retryAt)) return;
      cls = nextCls; landed = onGround; retryAt = Infinity;
      load();
    },
    /** Niveau de chaque face de bouclier (0–1) ; liste vide = pas de bouclier. */
    setShields(faces) {
      const next = (faces ?? []).slice(0, 4).map((v) => Math.max(0, Math.min(1, Number(v) || 0)));
      const prev = levels;
      levels = next;
      if (next.length !== prev.length) { buildShells(); return start(); }
      if (next.some((v, i) => Math.abs(v - prev[i]) > 0.001)) start();
      next.forEach((v, i) => { if (v < prev[i] - 0.01 && shells[i]) shells[i].u.uFlash.value = 1; }); // face touchée : éclair
    },
    angles: () => [yaw, pitch],
    /** Rotation automatique ou vue fixe [yaw, pitch] (yaw 0 = vu de l'arrière) ; animate : rejoint la vue en douceur, par le plus court. */
    setView({ spin: s, at = null, animate = true }) {
      spin = s; holdUntil = 0; goal = null;
      start();
      if (!at) return;
      const turn = 2 * Math.PI, d = at[0] - yaw;
      goal = [yaw + d - turn * Math.round(d / turn), at[1]];
      if (!animate) { [yaw, pitch] = goal; goal = null; }
    },
    setColor(c) { if (c !== color) { color = c; uniforms?.uColor.value.set(c); start(); } },
    destroy() { dead = true; cancelAnimationFrame(once); removeJob(); offPotato(); io.disconnect(); ro.disconnect(); clearMesh(); renderer?.dispose(); renderer?.forceContextLoss(); },
  };
}
