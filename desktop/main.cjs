// Application MFD pour l'écran tactile : fenêtre NON ACTIVABLE (focusable:false → WS_EX_NOACTIVATE sous Windows).
// Toucher l'écran envoie les appuis à la page sans retirer le focus au jeu.
//
//   npm run app            → démarre le bridge si besoin, puis la fenêtre MFD sur l'écran tactile
//   npm run app -- --mock  → idem avec le faux jeu
//   npm run dist           → fabrique l'installeur Windows (dist/)
//   MFD_DISPLAY=1          → forcer l'écran (index affiché dans la console au démarrage)
const { app, BrowserWindow, screen, ipcMain, Tray, Menu, nativeImage, clipboard } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');

const PORT = Number(process.env.MFD_PORT || 8742);
const PAGE = `http://localhost:${PORT}/mfd.html`;
const MOCK = process.argv.includes('--mock');
let lang = 'en'; // langue de la page (Paramètres), pour le menu de l'icône ; gardée d'un lancement à l'autre
const T = (en, fr) => (lang === 'fr' ? fr : en);
let win = null, tray = null, bridge = null;

if (!app.requestSingleInstanceLock()) app.quit();

// ---------------------------------------------------------------- bridge
// Statut du pont, ou null s'il ne répond pas.
function ping() {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${PORT}/api/status`, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => { try { resolve(JSON.parse(text)); } catch { resolve({}); } });
    });
    req.on('error', () => resolve(null));
    req.setTimeout(800, () => { req.destroy(); resolve(null); });
  });
}

async function ensureBridge() {
  if (await ping()) { console.log(`[mfd] bridge already running on port ${PORT}`); return; }
  console.log(`[mfd] starting bridge${MOCK ? ' (fake game)' : ''}…`);
  const args = [path.join(__dirname, '..', 'server', 'bridge.js'), ...(MOCK ? ['--mock'] : [])];
  if (app.isPackaged) {
    // Appli installée : Node.js n'est pas forcément présent, on utilise celui d'Electron. Données et journal dans AppData.
    const dir = app.getPath('userData');
    fs.mkdirSync(dir, { recursive: true });
    const out = fs.openSync(path.join(dir, 'bridge.log'), 'w');
    bridge = spawn(process.execPath, args, {
      cwd: dir, stdio: ['ignore', out, out], windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MFD_PORT: String(PORT), MFD_DATA_DIR: dir, MFD_THREE_DIR: path.join(process.resourcesPath, 'three'), MFD_OWNED: '1' },
    });
    fs.closeSync(out);
  } else bridge = spawn(process.env.NODE_BIN || 'node', args, { stdio: 'inherit', windowsHide: true });
  bridge.on('error', (e) => console.log(`[mfd] bridge not started: ${e.message}`));
  bridge.on('exit', (code) => { console.log(`[mfd] bridge stopped (code ${code})`); bridge = null; });
  for (let i = 0; i < 60 && !(await ping()); i++) await new Promise((r) => setTimeout(r, 250));
}

// ---------------------------------------------------------------- écran
function displays() {
  const primary = screen.getPrimaryDisplay();
  return screen.getAllDisplays().map((d, i) => ({ d, i, primary: d.id === primary.id }));
}

// Écran choisi par l'utilisateur, gardé d'un lancement à l'autre (sauf si MFD_DISPLAY est donné). S'il est débranché, la
// fenêtre va ailleurs mais le choix reste : elle y revient quand l'écran réapparaît.
let chosen = null, current = null; // { id, bounds }
const choiceFile = () => path.join(app.getPath('userData'), 'mfd-display.json');
const refOf = (d) => ({ id: d.id, bounds: d.bounds });
const sameBounds = (a, b) => !!a && !!b && ['x', 'y', 'width', 'height'].every((k) => a[k] === b[k]);
const findDisplay = (all, ref) => (ref ? all.find((x) => x.d.id === ref.id) ?? all.find((x) => sameBounds(x.d.bounds, ref.bounds)) : null);

function loadChoice() {
  if (process.env.MFD_DISPLAY != null) return;
  try { chosen = JSON.parse(fs.readFileSync(choiceFile(), 'utf8')); } catch { /* pas encore de choix */ }
}

function chooseDisplay(id) {
  const hit = displays().find((x) => x.d.id === id);
  if (!hit || !win) return false;
  chosen = refOf(hit.d);
  try { fs.writeFileSync(choiceFile(), JSON.stringify(chosen)); } catch (e) { console.log(`[mfd] display choice not saved: ${e.message}`); }
  placeWindow();
  return true;
}

// définition réelle : la taille Electron est arrondie à l'unité logique, d'où 2561 au lieu de 2560 → pair inférieur
const pixels = (size, scale) => Math.floor(Math.round(size * scale) / 2) * 2;

function displayList() {
  return displays().map(({ d, i, primary }) => ({
    id: d.id, n: i + 1, label: d.label || '', primary, touch: d.touchSupport === 'available', current: d.id === current?.id,
    bounds: d.bounds, width: pixels(d.size.width, d.scaleFactor), height: pixels(d.size.height, d.scaleFactor),
  }));
}

function onDisplaysChanged() {
  if (!win) return;
  placeWindow();
  win.webContents.send('mfd:displays', displayList());
}

function pickDisplay() {
  const all = displays();
  console.log('[mfd] displays:');
  for (const { d, i, primary } of all) {
    console.log(`   ${i}: ${d.size.width}×${d.size.height} @ ${d.bounds.x},${d.bounds.y}${primary ? ' (primary)' : ''}${d.touchSupport === 'available' ? ' (touch)' : ''}`);
  }
  // ordre : choix fait dans l'appli → MFD_DISPLAY → écran déjà occupé → choix automatique
  return findDisplay(all, chosen)
    ?? (process.env.MFD_DISPLAY != null ? all[Number(process.env.MFD_DISPLAY)] : null)
    ?? findDisplay(all, current)
    ?? all.find((x) => x.d.touchSupport === 'available' && !x.primary)
    ?? all.filter((x) => !x.primary).sort((a, b) => a.d.size.width * a.d.size.height - b.d.size.width * b.d.size.height)[0]
    ?? all[0];
}

function placeWindow() {
  const { d, i } = pickDisplay();
  current = refOf(d);
  console.log(`[mfd] window on display ${i} (${d.size.width}×${d.size.height})`);
  win.setBounds(d.bounds);
  // passage entre écrans d'échelles différentes : Windows redimensionne la fenêtre à l'arrivée, on repose la taille
  if (!sameBounds(win.getBounds(), d.bounds)) win.setBounds(d.bounds);
}

// ---------------------------------------------------------------- fenêtre
function createWindow() {
  win = new BrowserWindow({
    show: false,
    frame: false,
    focusable: false,           // ← l'essentiel : la fenêtre ne prend jamais le focus
    resizable: false,
    autoHideMenuBar: true,
    backgroundColor: '#040912',
    title: 'SC MFD',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      backgroundThrottling: false,
      spellcheck: false, // sinon Chromium télécharge un dictionnaire : l'appli ne doit contacter personne d'elle-même
    },
  });
  placeWindow();
  win.loadURL(PAGE);
  win.once('ready-to-show', () => { placeWindow(); win.showInactive(); });
  win.webContents.on('did-fail-load', () => setTimeout(() => win?.loadURL(PAGE), 1500));
  win.on('closed', () => { win = null; });
}

const trayIcon = () => nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 32, height: 32, quality: 'best' });

function nextDisplay() {
  const all = displays();
  const at = all.findIndex((x) => x.d.id === current?.id);
  chooseDisplay(all[(at + 1) % all.length].d.id);
}

const langFile = () => path.join(app.getPath('userData'), 'mfd-lang');
function setLang(l) {
  l = l === 'fr' ? 'fr' : 'en';
  if (l === lang) return;
  lang = l;
  try { fs.writeFileSync(langFile(), l); } catch { /* sans importance */ }
  trayMenu();
}

function createTray() {
  try { if (fs.readFileSync(langFile(), 'utf8') === 'fr') lang = 'fr'; } catch { /* anglais */ }
  tray = new Tray(trayIcon());
  tray.setToolTip('SC MFD');
  trayMenu();
}

function trayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: T('Reload page', 'Recharger la page'), click: () => win?.reload() },
    { label: T('Restart bridge', 'Redémarrer le pont'), click: () => http.request(`http://127.0.0.1:${PORT}/api/restart`, { method: 'POST' }).on('error', () => {}).end() },
    { label: T('Restart app', 'Redémarrer l\'appli'), click: () => restartApp(false) },
    { label: T('Next display', 'Écran suivant'), click: nextDisplay },
    { label: T('Developer tools', 'Outils de développement'), click: () => win?.webContents.openDevTools({ mode: 'detach' }) },
    { type: 'separator' },
    { label: T('Quit', 'Quitter'), click: () => app.quit() },
  ]));
}

ipcMain.on('mfd:quit', () => app.quit());
ipcMain.on('mfd:reload', () => win?.reload());
ipcMain.on('mfd:next-display', nextDisplay);
ipcMain.on('mfd:lang', (_e, l) => setLang(l));
ipcMain.handle('mfd:list-displays', () => displayList());
ipcMain.handle('mfd:choose-display', (_e, id) => chooseDisplay(id));
ipcMain.on('mfd:restart', (_e, { withBridge } = {}) => restartApp(withBridge));
ipcMain.handle('mfd:read-clipboard', () => clipboard.readText());

// Relance l'appli (et, si demandé, le pont d'abord : on attend qu'il soit revenu pour ne pas en démarrer un second).
let restartingApp = false;
async function restartApp(withBridge) {
  if (restartingApp) return;
  restartingApp = true;
  if (withBridge) {
    console.log('[mfd] restarting bridge…');
    await new Promise((resolve) => {
      const req = http.request(`http://127.0.0.1:${PORT}/api/restart`, { method: 'POST' }, (res) => { res.resume(); res.on('end', resolve); });
      req.on('error', resolve);
      req.end();
    });
    bridge = null; // le nouveau pont est détaché : il ne doit pas être tué à la fermeture de l'appli
    await new Promise((r) => setTimeout(r, 600));
    for (let i = 0; i < 60 && !(await ping()); i++) await new Promise((r) => setTimeout(r, 250));
  }
  console.log('[mfd] restarting app…');
  // Pas d'app.relaunch() : sous Windows app.exit() peut rester bloqué en natif, et le relanceur d'Electron attend alors
  // la mort de ce processus indéfiniment. Un lanceur détaché (Electron en mode Node) attend la fin de cette appli, la
  // tue si elle traîne plus de 3 s, puis démarre la nouvelle.
  const script = `
    const { spawn } = require('node:child_process');
    const [pid, exe, ...args] = JSON.parse(process.env.MFD_RELAUNCH);
    const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const t0 = Date.now();
    (function wait() {
      if (alive() && Date.now() - t0 < 3000) return setTimeout(wait, 100);
      if (alive()) try { process.kill(pid); } catch {}
      const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.MFD_RELAUNCH;
      setTimeout(() => spawn(exe, args, { detached: true, stdio: 'ignore', env }).unref(), 300);
    })();`;
  spawn(process.execPath, ['-e', script], {
    detached: true, stdio: 'ignore', windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1',
      MFD_RELAUNCH: JSON.stringify([process.pid, process.execPath, ...(app.isPackaged ? process.argv.slice(1) : [path.join(__dirname, 'main.cjs'), ...process.argv.slice(2)])]) },
  }).unref();
  try { tray?.destroy(); tray = null; } catch { /* déjà détruite */ }
  try { win?.destroy(); } catch { /* déjà fermée */ }
  app.releaseSingleInstanceLock();
  app.exit(0);
}

app.whenReady().then(async () => {
  await ensureBridge();
  loadChoice();
  createWindow();
  createTray();
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(ev, onDisplaysChanged);
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { if (bridge) bridge.kill(); });
// Un pont relancé depuis les Paramètres est détaché : l'appli installée l'arrête aussi, sinon il resterait en arrière-plan.
let stopped = false;
app.on('will-quit', async (e) => {
  if (stopped || restartingApp || !app.isPackaged) return;
  e.preventDefault();
  const s = await ping();
  if (s?.owned && s.pid) try { process.kill(s.pid); } catch { /* déjà arrêté */ }
  stopped = true;
  app.quit();
});
