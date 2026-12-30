// Tunnel d'un jump point, d'après les captures du jeu (Screenshots/*_color.png) : grandes ouvertures lumineuses, au cœur presque blanc, dans une
// paroi sombre et organique (surface gyroïde enroulée autour de l'axe). Cantonné aux bords de l'écran. Shader dessiné en basse résolution
// puis agrandi par le navigateur : tout est flou de nature, et c'est la carte graphique du jeu.

const W = 400, H = 250;
const FRAG = `precision highp float;
uniform float t, k; uniform vec3 ca, cb, o; uniform vec2 s;
void main() {
  vec2 u = gl_FragCoord.xy / s * 2. - 1.; u.y = -u.y;
  vec2 p = vec2(u.x * 1.6 - .22 * sin(t * .45), u.y - .16 * cos(t * .37));   // l'axe serpente
  float r = length(p) + .001, a = atan(p.y, p.x) + o.x + o.z * (t * .2 + .7 * sin(t * .13)), z = .9 / r + t * 1.5 + o.y;   // rotation lente, irrégulière
  float w = a + .25 * sin(z * .35 + t * .1);
  vec3 q = vec3(cos(w) * 2.3, sin(w) * 2.3, z * .85) * 1.7;
  float g = sin(q.x) * cos(q.y + .6) + sin(q.y) * cos(q.z) + sin(q.z) * cos(q.x) + .16 * sin(3. * a + z * .8 - t * .6);
  float hole = smoothstep(.12, .55, g), core = smoothstep(.45, 1.35, g), d = (g - .2) / .09, rim = exp(-d * d);
  float mixed = k <= 0. ? 0. : k >= 1. ? 1. : smoothstep(0., 1., k * 2. - .5 + (.9 - r) * .6);   // la nouvelle couleur arrive du fond
  vec3 col = pow(mix(ca, cb, mixed), vec3(1.35)), hot = mix(col, vec3(1.), .22);   // 1.35 : teinte plus profonde
  float m = smoothstep(.62, 1.02, max(length(u) * .92, max(abs(u.x), abs(u.y))));   // centre dégagé
  vec3 light = clamp((col * (hole * .55 + .06) + (hot - col * .3) * core * .36 + hot * rim * .2) * m, 0., 1.);
  float wall = (1. - m * .72 * (1. - hole)) * (1. - .45 * m * hole);
  gl_FragColor = vec4(light, 1. - wall * (1. - dot(light, vec3(.3333))));   // alpha prémultiplié
}`;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** → draw(secondes, part de la couleur d'arrivée 0–1, [couleur de départ, couleur d'arrivée]), sans effet si WebGL manque. */
export function createTunnel(canvas) {
  let gl = null, at = null, failed = false, lastT = Infinity;
  function init() {
    canvas.width = W; canvas.height = H;
    gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
    if (!gl) throw new Error('no WebGL');
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }'], [gl.FRAGMENT_SHADER, FRAG]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(prog, sh);
    }
    gl.bindAttribLocation(prog, 0, 'p');
    gl.linkProgram(prog); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // un triangle couvre tout
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, W, H);
    at = Object.fromEntries(['t', 'k', 'ca', 'cb', 's', 'o'].map((n) => [n, gl.getUniformLocation(prog, n)]));
    gl.uniform2f(at.s, W, H);
  }
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; failed = true; });
  canvas.addEventListener('webglcontextrestored', () => { failed = false; });
  return (t, k, [a, b]) => {
    if (failed) return;
    try { if (!gl) { init(); lastT = Infinity; } } catch (e) { failed = true; console.error('[jump]', e); return; }
    if (t < lastT) gl.uniform3f(at.o, Math.random() * 6.283, Math.random() * 200, Math.random() < 0.5 ? -1 : 1); // nouveau saut : autre départ, autre sens
    lastT = t;
    gl.uniform1f(at.t, t); gl.uniform1f(at.k, k); gl.uniform3fv(at.ca, rgb(a)); gl.uniform3fv(at.cb, rgb(b));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
