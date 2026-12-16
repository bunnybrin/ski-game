// Keyboard, touch-button and canvas-tap input.
const DIRS = ['left', 'right', 'up', 'down'];
// Inputs whose held state is tracked (the grab button is held for grabs).
const HELD = [...DIRS, 'action'];
const KEY_MAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  Space: 'action', Enter: 'action', NumpadEnter: 'action',
  KeyP: 'pause', Escape: 'pause',
  KeyM: 'mute'
};

export function createInput(canvas) {
  const state = { left: false, right: false, up: false, down: false, action: false };
  let queue = [];
  const keysHeld = { left: new Set(), right: new Set(), up: new Set(), down: new Set(), action: new Set() };
  const ptrHeld = { left: new Set(), right: new Set(), up: new Set(), down: new Set(), action: new Set() };
  const cleanups = [];

  function on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  }
  function refresh(dir) {
    state[dir] = keysHeld[dir].size > 0 || ptrHeld[dir].size > 0;
  }
  function press(name) { queue.push(name); }

  // Keyboard
  on(window, 'keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const name = KEY_MAP[e.code];
    if (!name) return;
    e.preventDefault();
    if (HELD.includes(name)) {
      keysHeld[name].add(e.code);
      refresh(name);
    }
    if (!e.repeat) press(name);
  });
  on(window, 'keyup', (e) => {
    const name = KEY_MAP[e.code];
    if (!name) return;
    e.preventDefault();
    if (HELD.includes(name)) {
      keysHeld[name].delete(e.code);
      refresh(name);
    }
  });

  function clearHeld() {
    for (const d of HELD) {
      keysHeld[d].clear();
      ptrHeld[d].clear();
      state[d] = false;
    }
    document.querySelectorAll('[data-input].active').forEach((b) => b.classList.remove('active'));
  }
  on(window, 'blur', clearHeld);
  on(document, 'visibilitychange', () => { if (document.hidden) clearHeld(); });

  // Touch / on-screen buttons
  const buttons = Array.from(document.querySelectorAll('[data-input]'));
  for (const btn of buttons) {
    const name = btn.dataset.input;
    const isDir = HELD.includes(name);
    const release = (e) => {
      if (isDir) {
        ptrHeld[name].delete(e.pointerId);
        refresh(name);
      }
      if (!ptrIds.has(e.pointerId)) return;
      ptrIds.delete(e.pointerId);
      if (!ptrIds.size) btn.classList.remove('active');
      try { btn.releasePointerCapture(e.pointerId); } catch (_) {}
    };
    const ptrIds = new Set();
    on(btn, 'pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try { btn.setPointerCapture(e.pointerId); } catch (_) {}
      ptrIds.add(e.pointerId);
      btn.classList.add('active');
      if (isDir) {
        ptrHeld[name].add(e.pointerId);
        refresh(name);
      }
      press(name);
    });
    on(btn, 'pointerup', release);
    on(btn, 'pointercancel', release);
    on(btn, 'pointerleave', release);
    on(btn, 'lostpointercapture', release);
    on(btn, 'contextmenu', (e) => e.preventDefault());
    on(btn, 'dragstart', (e) => e.preventDefault());
    on(btn, 'touchstart', (e) => e.preventDefault(), { passive: false });
  }

  // Canvas tap -> action (press and hold anywhere = hold the grab)
  on(canvas, 'pointerdown', (e) => {
    if (e.target !== canvas) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    ptrHeld.action.add('c' + e.pointerId);
    refresh('action');
    press('action');
  });
  const canvasUp = (e) => {
    if (ptrHeld.action.delete('c' + e.pointerId)) refresh('action');
  };
  on(window, 'pointerup', canvasUp);
  on(window, 'pointercancel', canvasUp);
  on(canvas, 'contextmenu', (e) => e.preventDefault());
  on(document, 'contextmenu', (e) => {
    if (e.target && e.target.closest && e.target.closest('#controls')) e.preventDefault();
  });

  return {
    state,
    consume() {
      const q = queue;
      queue = [];
      return q;
    },
    destroy() {
      for (const fn of cleanups.splice(0)) fn();
      queue = [];
      clearHeld();
    }
  };
}
