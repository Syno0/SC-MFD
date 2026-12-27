// Vue 3D holographique d'un véhicule (three.js, chargé à la demande). Le pont fournit le maillage : /api/holo?cls=<classe du jeu>.
// Rendu volontairement léger (le jeu tourne sur la même machine) : 24 images/s, un seul passage, arrêt complet quand la vue n'est pas visible.
import { T as tr, LANG } from '../i18n.js';

const FPS = 24, SPIN = 0.22; // rad/s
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

/** classe du jeu → fiche + URL, mémorisée le temps de la page (nouvel essai après 1 min en cas d'échec) */
const infos = new Map();
function holoInfo(cls) {
  if (!infos.has(cls)) {
    infos.set(cls, fetch(`/api/holo?cls=${encodeURIComponent(cls)}&lang=${LANG}`).then((r) => r.json()).catch(() => ({ ok: false, error: tr('bridge unreachable', 'pont injoignable') }))
      .then((r) => { if (!r.ok) setTimeout(() => infos.delete(cls), 60e3); return r; }));
  }
  return infos.get(cls);
}

export function createHoloView(el, { onState = () => {} } = {}) {
  el.classList.add('holo');
  let cls = null, landed = false, info = null, url = null, seq = 0, visible = false, dead = false, retryAt = 0;
  let T = null, renderer, scene, camera, pivot, mesh = null, uniforms, raf = 0, last = 0, yaw = 0.7, pitch = 0.32, holdUntil = 0, radius = 1, color = '#4fc3ff';

  const setState = (state, detail) => { el.dataset.state = state; onState(state, detail); };
  function init(THREE) {
    if (renderer) return;
    T = THREE;
    renderer = new T.WebGLRenderer({ alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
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
    pivot.remove(mesh);
    mesh.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    mesh = null;
  }
  function resize() {
    const w = el.clientWidth, h = el.clientHeight;
    if (!renderer || !w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // tient entier quel que soit l'angle de rotation
    const v = T.MathUtils.degToRad(camera.fov / 2), hz = Math.atan(Math.tan(v) * camera.aspect);
    camera.position.z = radius / Math.sin(Math.min(v, hz)) * (hz < v ? 1 : 0.72);
    camera.near = camera.position.z / 100; camera.far = camera.position.z * 4;
    camera.updateProjectionMatrix();
  }
  function frame(t) {
    raf = 0;
    if (!visible || !mesh || dead) return;
    raf = requestAnimationFrame(frame);
    if (t - last < 1000 / FPS - 2) return;
    const dt = Math.min((t - last) / 1000, 0.1);
    last = t;
    if (t > holdUntil) { yaw += SPIN * dt; pitch += (0.32 - pitch) * Math.min(dt * 1.5, 1); }
    pivot.rotation.set(pitch, yaw, 0, 'XYZ');
    uniforms.uTime.value = (t / 1000) % 1000;
    renderer.render(scene, camera);
  }
  const start = () => { if (!raf && visible && mesh && !dead) raf = requestAnimationFrame(frame); };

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
      g.scene.position.sub(c);
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        const glass = /glass/i.test(o.material?.name ?? '') ? 1 : 0;
        o.material?.dispose();
        o.material = new T.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, side: T.DoubleSide, blending: T.NoBlending, uniforms: { ...uniforms, uGlass: { value: glass } } });
      });
      mesh = g.scene; url = next; info = { ...r, cls: want };
      pivot.add(mesh);
      resize();
      setState('ready', info);
      start();
    } catch (e) {
      if (my !== seq || dead) return;
      retryAt = Date.now() + 65e3;
      setState('error', e.message);
    }
  }

  // tourner au doigt ; la rotation automatique reprend après 4 s
  let drag = null;
  el.addEventListener('pointerdown', (e) => { if (document.body.classList.contains('editing')) return; drag = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    yaw += (e.clientX - drag[0]) * 0.009;
    pitch = Math.max(-1.4, Math.min(1.4, pitch + (e.clientY - drag[1]) * 0.009));
    drag = [e.clientX, e.clientY]; holdUntil = performance.now() + 4000;
  });
  for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, () => { drag = null; });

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
    setColor(c) { if (c !== color) { color = c; uniforms?.uColor.value.set(c); } },
    destroy() { dead = true; cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); clearMesh(); renderer?.dispose(); renderer?.forceContextLoss(); },
  };
}
