// Appli de bureau : mode fenêtré et « toujours au premier plan » (options de la popup de choix de l'écran).
// La fenêtre ne prend jamais le focus : la page gère elle-même le déplacement (en-tête) et le redimensionnement (bords, coins).
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

export function setupWindowMode(desktop, opts, header) {
  const [bWin, bTop] = ['windowed', 'onTop'].map((k) => opts.querySelector(`[data-win="${k}"]`));
  let state = { windowed: false, onTop: false };
  const show = (s) => {
    state = s;
    document.body.classList.toggle('windowed', s.windowed);
    bWin.classList.toggle('on', s.windowed);
    bTop.classList.toggle('on', s.onTop);
    bTop.disabled = !s.windowed;
  };
  opts.hidden = false;
  opts.addEventListener('click', async (e) => {
    const k = e.target.closest('[data-win]')?.dataset.win;
    if (k) show(await desktop.setWindow({ [k]: !state[k] }));
  });
  desktop.onWindow(show);
  desktop.windowState().then(show);

  function grip(el, edge) {
    let from = null, last = null, raf = 0;
    const send = (phase) => desktop.dragWindow({ phase, edge, ...last });
    el.addEventListener('pointerdown', (e) => {
      if (!state.windowed || !e.isPrimary || e.button || (edge === 'move' && e.target.closest('button'))) return;
      from = [e.screenX, e.screenY]; last = { dx: 0, dy: 0 };
      el.setPointerCapture(e.pointerId);
      send('start');
    });
    el.addEventListener('pointermove', (e) => {
      if (!from) return;
      last = { dx: e.screenX - from[0], dy: e.screenY - from[1] };
      raf ||= requestAnimationFrame(() => { raf = 0; if (from) send('move'); });
    });
    for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, () => { if (from) { from = null; send('end'); } });
  }
  grip(header, 'move');
  for (const edge of EDGES) {
    const el = document.createElement('div');
    el.className = 'win-grip';
    el.dataset.edge = edge;
    document.body.append(el);
    grip(el, edge);
  }
}
