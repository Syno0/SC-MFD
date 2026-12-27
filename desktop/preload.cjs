// Expose à la page quelques commandes de l'application (la fenêtre n'ayant ni cadre ni focus).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mfdDesktop', {
  quit: () => ipcRenderer.send('mfd:quit'),
  reload: () => ipcRenderer.send('mfd:reload'),
  nextDisplay: () => ipcRenderer.send('mfd:next-display'),
  listDisplays: () => ipcRenderer.invoke('mfd:list-displays'),
  chooseDisplay: (id) => ipcRenderer.invoke('mfd:choose-display', id),
  onDisplays: (cb) => ipcRenderer.on('mfd:displays', (_e, list) => cb(list)), // écran branché, débranché ou modifié
  setLang: (lang) => ipcRenderer.send('mfd:lang', lang),
  restart: (withBridge = false) => ipcRenderer.send('mfd:restart', { withBridge }),
  readClipboard: () => ipcRenderer.invoke('mfd:read-clipboard'), // phrase secrète copiée depuis le menu du jeu
});
