'use strict';

/**
 * Multiple desktop mini windows: the primary note window plus one extra
 * window per category. Every window loads mini.html with `?scope=<id>` and
 * filters its content to that scope.
 */

const path = require('path');
const { BrowserWindow, screen } = require('electron');
const { attachEdgeSnap } = require('./edge-snap');
const nativeWindow = require('./native-window');
const store = require('./store');

const RENDERER = path.join(__dirname, '../renderer');
const ICON = path.join(__dirname, '../../build/icon.ico');

/** id -> BrowserWindow */
const windows = new Map();
/** id -> { opacity, mode } so every mini window keeps its own state. */
const windowState = new Map();
/** id -> scope, used to persist per-category window sizes. */
const windowScope = new Map();
let counter = 0;

function nextPosition(index) {
  const area = screen.getPrimaryDisplay().workArea;
  const step = 28;
  const w = 340;
  const h = 420;
  const baseX = area.x + area.width - w - 48;
  const baseY = area.y + 48;
  return {
    x: Math.max(area.x, baseX - (index % 5) * step),
    y: Math.max(area.y, baseY + (index % 7) * step),
    width: w,
    height: h
  };
}

function openMiniWindow({ scope = 'all', label = '' } = {}) {
  const id = `mini-${scope}-${Date.now().toString(36)}-${counter++}`;
  const snapKey = `cat-${scope}`;
  let snapController = null;
  const persistedSize = (store.get().miniSizes || {})[scope];
  const size = {
    width: Math.min(900, Math.max(240, Number(persistedSize && persistedSize.width) || 340)),
    height: Math.min(900, Math.max(240, Number(persistedSize && persistedSize.height) || 420))
  };
  const saved = (store.get().snapState || {})[snapKey];
  const bounds = saved && saved.expanded
    && Number.isFinite(saved.expanded.x) && Number.isFinite(saved.expanded.y)
    ? { x: saved.expanded.x, y: saved.expanded.y, width: size.width, height: size.height }
    : { ...nextPosition(windows.size), ...size };

  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 240,
    minHeight: 240,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    skipTaskbar: true,
    // A transparent resizable window accumulates DPI border padding on every
    // move, making it grow wider after each edge-snap cycle.
    resizable: false,
    show: false,
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.loadFile(path.join(RENDERER, 'mini.html'), { query: {
    scope, label: label || '', wid: id
  } });

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
    try { win.setSkipTaskbar(true); } catch (_) { /* ignore */ }
    try { nativeWindow.hideFromTaskbar(win); } catch (_) { /* ignore */ }
    snapController = attachEdgeSnap(win, () => screen.getPrimaryDisplay().workArea, {
      load: () => (store.get().snapState || {})[snapKey] || null,
      save: (state) => {
        store.update((s) => {
          if (!s.snapState || typeof s.snapState !== 'object') s.snapState = {};
          if (state) s.snapState[snapKey] = state;
          else delete s.snapState[snapKey];
        });
      }
    });
  });

  win.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      if (win.isDestroyed()) return;
      if (!win.isVisible()) win.show();
      const side = snapController && snapController.getSide
        ? snapController.getSide() : null;
      try { win.webContents.send('edge-snap:changed', side); } catch (_) { /* ignore */ }
    }, 400);
  });

  // Remember where the user parks this window when it is not snapped.
  let boundsTimer = null;
  win.on('moved', () => {
    if (boundsTimer) clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => {
      boundsTimer = null;
      if (win.isDestroyed()) return;
      const b = win.getBounds();
      if (b.x < -40 || b.y < -40) return; // folded off-screen; edge-snap owns it
      const prev = (store.get().snapState || {})[snapKey];
      if (prev && prev.side) return;
      store.update((s) => {
        if (!s.snapState || typeof s.snapState !== 'object') s.snapState = {};
        s.snapState[snapKey] = { side: null, expanded: { x: b.x, y: b.y } };
      });
    }, 300);
  });

  win.on('closed', () => {
    if (boundsTimer) { clearTimeout(boundsTimer); boundsTimer = null; }
    windows.delete(id);
    windowState.delete(id);
    windowScope.delete(id);
  });

  windows.set(id, win);
  windowState.set(id, { opacity: 100, mode: 'normal' });
  windowScope.set(id, scope);
  return { ok: true, id, scope, label };
}

/** Resize one category mini window and remember the size for that category. */
function resizeById(id, width, height) {
  const win = windows.get(id);
  if (!win || win.isDestroyed()) return { ok: false };
  const w = Math.min(900, Math.max(240, Math.round(Number(width) || 340)));
  const h = Math.min(900, Math.max(240, Math.round(Number(height) || 420)));
  const b = win.getBounds();
  win.setBounds({ x: b.x, y: b.y, width: w, height: h });
  const scope = windowScope.get(id) || 'all';
  store.update((state) => {
    if (!state.miniSizes || typeof state.miniSizes !== 'object') state.miniSizes = {};
    state.miniSizes[scope] = { width: w, height: h };
    const snap = (state.snapState || {})[`cat-${scope}`];
    if (snap && snap.expanded) snap.expanded = { ...snap.expanded, width: w, height: h };
  });
  return { ok: true, width: w, height: h };
}

function closeAll() {
  for (const win of Array.from(windows.values())) {
    if (!win.isDestroyed()) win.close();
  }
  windows.clear();
}

function list() {
  return Array.from(windows.entries()).map(([id, win]) => ({
    id,
    destroyed: win.isDestroyed()
  }));
}

/** Broadcast state to every extra mini window. */
function broadcastState(channel, payload) {
  for (const win of windows.values()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

/** Close a specific extra window by its id. */
function closeById(id) {
  const win = windows.get(id);
  if (!win || win.isDestroyed()) return false;
  win.close();
  windows.delete(id);
  return true;
}

/** Per-window opacity / mode, independent from the primary mini window. */
function stateOf(id) {
  if (!windowState.has(id)) windowState.set(id, { opacity: 100, mode: 'normal' });
  return windowState.get(id);
}

function setState(id, patch) {
  const state = stateOf(id);
  if (patch.opacity !== undefined) state.opacity = patch.opacity;
  if (patch.mode !== undefined) state.mode = patch.mode;
  windowState.set(id, state);
  return state;
}

function applyState(id, native) {
  const win = windows.get(id);
  if (!win || win.isDestroyed()) return;
  const state = stateOf(id);
  try {
    win.setAlwaysOnTop(state.mode === 'top');
    win.setOpacity(state.opacity / 100);
    if (native) native(win, state);
  } catch (_) { /* ignore */ }
}

module.exports = {
  openMiniWindow,
  closeAll,
  list,
  broadcastState,
  closeById,
  resizeById,
  windowIds: () => Array.from(windows.keys()),
  stateOf,
  setState,
  applyState
};
