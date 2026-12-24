'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn, fork } = require('child_process');
const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  protocol,
  screen,
  shell,
  Tray
} = require('electron');

protocol.registerSchemesAsPrivileged([
  { scheme: 'jianji-audio', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } },
  { scheme: 'jianji-video', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }
]);

const { HolidayUtil, Solar } = require('lunar-javascript');
const store = require('./store');
const security = require('./security');
const reminders = require('./reminders');
const holidaySync = require('./holiday-sync');
const windowsHello = require('./windows-hello');
const multiMini = require('./multi-mini');
const { attachEdgeSnap } = require('./edge-snap');
const nativeWindow = require('./native-window');
const backupConverter = require('./backup-converter');
const pdfExport = require('./pdf-export');
const noteDocx = require('./note-docx');

const ICON = path.join(__dirname, '../../build/icon.ico');
const ICON_PNG = path.join(__dirname, '../../build/icon.png');
const TRAY_ICON = path.join(__dirname, '../../build/tray.png');
const RENDERER = path.join(__dirname, '../renderer');
const officialHolidaySearchUrl = (year) => {
  const selected = Number(year) || new Date().getFullYear();
  return `https://sousuo.www.gov.cn/sousuo/search.shtml?searchWord=${encodeURIComponent(`${selected}年部分节假日安排`)}&type=0`;
};

let mainWindow = null;
const reminderCardWindows = new Map();
let reminderCardSeq = 0;
let mainShapeApplied = false;
let mainShapeTimer = null;
let mainMaximizedState = null;
let mainResizeDrag = null;
let resizePoller = null;
let miniWindow = null;
let miniSnap = null;
let miniShapeApplied = false;
let miniShapeDetail = '';
let miniShapeCalls = 0;
let miniBottomGuard = null;
let miniHovered = false;
let miniHoverGraceUntil = 0;
// Main-window show/focus briefly changes Z-order. During that window the
// bottom guard and edge-snap hover poll must not repaint/move the mini card.
let miniUiPausedUntil = 0;
let miniAppliedState = '';
let miniShapeReady = false;
let miniBottomPins = 0;
let tray = null;
let scheduler = null;
let isQuitting = false;
const unlockedKeys = new Map();
const unlockTimers = new Map();
let lastActivityAt = Date.now();

/** Keep the mini card visually still while the main window changes Z-order. */
function pauseMiniUi(ms = 650) {
  const until = Date.now() + ms;
  miniUiPausedUntil = Math.max(miniUiPausedUntil, until);
  if (miniSnap && typeof miniSnap.pauseHover === 'function') miniSnap.pauseHover(ms);
}

/** Clear one or all unlocked categories. */
function lockCategories(ids) {
  const targets = ids || Array.from(unlockedKeys.keys());
  for (const id of targets) {
    unlockedKeys.delete(id);
    const timer = unlockTimers.get(id);
    if (timer) { clearTimeout(timer); unlockTimers.delete(id); }
  }
  broadcast();
}

/** Privacy mode of one category (0/1/2). */
function privacyModeOf(category) {
  return Number(category && category.privacyMode) || 0;
}

/** Re-arm idle locks after any user activity. */
function touchActivity() {
  lastActivityAt = Date.now();
  if (!unlockedKeys.size) return;
  const state = store.get();
  for (const id of Array.from(unlockedKeys.keys())) {
    const category = findCategory(state, id);
    if (privacyModeOf(category) === 2) scheduleCategoryIdleLock(category);
  }
}

/** Idle timer for a single category, using its own minutes setting. */
function scheduleCategoryIdleLock(category) {
  if (!category) return;
  const existing = unlockTimers.get(category.id);
  if (existing) clearTimeout(existing);
  const minutes = Math.max(1, Number(category.privacyIdleMinutes) || 3);
  const timer = setTimeout(() => {
    const state = store.get();
    const current = findCategory(state, category.id);
    if (privacyModeOf(current) !== 2) return;
    if (Date.now() - lastActivityAt >= minutes * 60000) lockCategories([category.id]);
  }, minutes * 60000);
  unlockTimers.set(category.id, timer);
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function findCategory(state, id) {
  return state.categories.find((category) => category.id === id) || null;
}

function isRevealed(state, categoryId) {
  const category = findCategory(state, categoryId);
  if (!category) return false;
  return !category.private || unlockedKeys.has(category.id);
}

function decodePayload(item) {
  if (!item) return null;
  if (typeof item.payload === 'string') {
    const key = unlockedKeys.get(item.categoryId);
    if (!key) return null;
    const text = security.decrypt(item.payload, key);
    try {
      return JSON.parse(text);
    } catch (_) {
      return { title: '', content: '', checklist: [] };
    }
  }
  return item.payload || { title: '', content: '', checklist: [] };
}

function encodePayload(category, payload) {
  if (!category) throw new Error('分类不存在');
  if (!category.private) return payload;
  const key = unlockedKeys.get(category.id);
  if (!key) throw new Error('分类已锁定，请先解锁');
  return security.encrypt(JSON.stringify(payload || {}), key);
}

function displayTitle(item) {
  const payload = decodePayload(item);
  return payload && payload.title ? payload.title : '未命名内容';
}

/** Human readable label for a cycle key, e.g. 2026-11 -> 2026年11月. */
function cycleLabel(cycle) {
  const match = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(String(cycle || ''));
  if (!match) return '';
  return `${match[1]}年${Number(match[2])}月`;
}

function addTimeline(state, action, item, category, customTitle) {
  const privateCategory = category && category.private;
  const title = privateCategory ? '私密分类内容变更' : customTitle || displayTitle(item);
  state.timeline.unshift({
    id: store.uid('log'),
    at: new Date().toISOString(),
    action,
    itemId: privateCategory ? null : item ? item.id : null,
    categoryId: category ? category.id : null,
    title,
    detail: privateCategory ? '内容已加密，解锁后可见' : ''
  });
  if (state.timeline.length > 3000) state.timeline.length = 3000;
}

function sanitizedState() {
  const raw = store.get();
  const categories = raw.categories.map((category) => ({
    id: category.id,
    name: category.name,
    color: category.color,
    private: !!category.private,
    locked: !!category.private && !unlockedKeys.has(category.id),
    createdAt: category.createdAt
  }));

  const items = raw.items
    .filter((item) => isRevealed(raw, item.categoryId))
    .map((item) => {
      const payload = decodePayload(item);
      return {
        id: item.id,
        type: item.type || 'note',
        categoryId: item.categoryId,
        title: payload.title || '',
        content: payload.content || '',
        checklist: Array.isArray(payload.checklist) ? payload.checklist : [],
        tags: Array.isArray(payload.tags) ? payload.tags : [],
        priority: payload.priority || 'normal',
        attachments: Array.isArray(payload.attachments) ? payload.attachments : [],
        fields: payload.fields && typeof payload.fields === 'object' ? { ...payload.fields } : {},
        summary: typeof payload.summary === 'string' ? payload.summary : '',
        versions: Array.isArray(item.versions) ? item.versions : [],
        order: item.order || 0,
        completed: !!item.completed,
        completedAt: item.completedAt || null,
        pinned: !!item.pinned,
        cycles: item.cycles && typeof item.cycles === 'object' ? { ...item.cycles } : {},
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        plannedAt: item.plannedAt || null,
        deadlineAt: item.deadlineAt || null,
        reminder: item.reminder || { enabled: false }
      };
    });

  const timeline = raw.timeline
    .filter((entry) => !entry.categoryId || isRevealed(raw, entry.categoryId))
    .map((entry) => ({ ...entry }));

  return {
    settings: {
      ...raw.settings,
      dataPath: store.getDataPath(),
      appVersion: app.getVersion()
    },
    categories,
    items,
    timeline,
    shortcuts: Array.isArray(raw.shortcuts) ? raw.shortcuts.map((s) => ({ ...s })) : [],
    templates: Array.isArray(raw.templates) ? raw.templates.map((t) => ({ ...t })) : [],
    customFields: Array.isArray(raw.customFields) ? raw.customFields.map((f) => ({ ...f })) : [],
    plugins: Array.isArray(raw.plugins) ? raw.plugins.map((p) => ({ ...p })) : [],
    miniDisplays: raw.miniDisplays && typeof raw.miniDisplays === 'object' ? { ...raw.miniDisplays } : {}
  };
}

function mimeForAudioFile(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.ogg') return 'audio/ogg';
  return 'audio/webm';
}

function mimeForVideoFile(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.ogv' || ext === '.ogg') return 'video/ogg';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mkv') return 'video/x-matroska';
  return 'video/mp4';
}

/** Embed note video binaries into a JSON backup so copies stay self-contained. */
function collectBackupVideoFiles(state) {
  const files = {};
  let index = 0;
  for (const item of (state && state.items) || []) {
    const payload = decodePayload(item) || {};
    for (const attachment of (Array.isArray(payload.attachments) ? payload.attachments : [])) {
      if (!attachment || attachment.type !== 'video' || !attachment.path) continue;
      try {
        if (!fs.existsSync(attachment.path)) continue;
        index += 1;
        const ext = path.extname(attachment.path) || (String(attachment.mime || '').includes('webm') ? '.webm' : '.mp4');
        const key = `video-${index}${ext}`;
        const mime = attachment.mime || mimeForVideoFile(attachment.path);
        const data = fs.readFileSync(attachment.path);
        files[attachment.path] = {
          key,
          name: attachment.name || key,
          mime,
          dataUrl: `data:${mime};base64,${data.toString('base64')}`
        };
      } catch (_) { /* keep the text-only backup when a video file is unreadable */ }
    }
  }
  return files;
}

function withEmbeddedVideo(backup) {
  const embedded = (backup && backup.videoFiles) || {};
  const copy = JSON.parse(JSON.stringify(backup || {}));
  for (const item of (copy.items || [])) {
    if (typeof item.payload !== 'object' || !item.payload) continue;
    const attachments = Array.isArray(item.payload.attachments) ? item.payload.attachments : [];
    for (const attachment of attachments) {
      if (!attachment || attachment.type !== 'video') continue;
      const entry = embedded[attachment.path];
      if (entry && entry.dataUrl) {
        attachment.dataUrl = entry.dataUrl;
        attachment.name = entry.name || attachment.name;
        attachment.mime = entry.mime || attachment.mime;
      }
    }
    item.payload.attachments = attachments;
  }
  return copy;
}

function restoreBackupVideoFiles(backup) {
  const embedded = (backup && backup.videoFiles) || {};
  const entries = Object.keys(embedded);
  if (!entries.length) return backup;
  const dir = path.join(path.dirname(store.getDataPath()), 'jianji-video');
  fs.mkdirSync(dir, { recursive: true });
  for (const original of entries) {
    const entry = embedded[original];
    if (!entry || !entry.dataUrl) continue;
    const match = String(entry.dataUrl).match(/^data:([^;,]+);base64,([\s\S]+)$/);
    if (!match) continue;
    const safeKey = path.basename(entry.key || `video${path.extname(original) || '.mp4'}`);
    const target = path.join(dir, safeKey);
    try { fs.writeFileSync(target, Buffer.from(match[2], 'base64')); } catch (_) { continue; }
    entry.restoredPath = target;
  }
  for (const item of (backup.items || [])) {
    if (typeof item.payload !== 'object' || !item.payload) continue;
    for (const attachment of (Array.isArray(item.payload.attachments) ? item.payload.attachments : [])) {
      if (!attachment || attachment.type !== 'video') continue;
      const entry = embedded[attachment.path];
      if (entry && entry.restoredPath) {
        attachment.path = entry.restoredPath;
        attachment.name = entry.name || attachment.name;
        attachment.mime = entry.mime || attachment.mime;
        delete attachment.dataUrl;
      }
    }
  }
  return backup;
}

/** Embed audio binaries into a JSON backup so copies stay self-contained. */
function collectBackupAudioFiles(state) {
  const files = {};
  let index = 0;
  for (const item of (state && state.items) || []) {
    const payload = decodePayload(item) || {};
    for (const attachment of (Array.isArray(payload.attachments) ? payload.attachments : [])) {
      if (!attachment || attachment.type !== 'audio' || !attachment.path) continue;
      try {
        if (!fs.existsSync(attachment.path)) continue;
        index += 1;
        const ext = path.extname(attachment.path) || (String(attachment.mime || '').includes('mp4') ? '.m4a' : '.webm');
        const key = `voice-${index}${ext}`;
        const mime = attachment.mime || mimeForAudioFile(attachment.path);
        const data = fs.readFileSync(attachment.path);
        files[attachment.path] = {
          key,
          name: attachment.name || key,
          mime,
          dataUrl: `data:${mime};base64,${data.toString('base64')}`
        };
      } catch (_) { /* keep the text-only backup when an audio file is unreadable */ }
    }
  }
  return files;
}

/** Add embedded audio data to attachments before converter/import use. */
function withEmbeddedAudio(backup) {
  const embedded = (backup && backup.audioFiles) || {};
  const copy = JSON.parse(JSON.stringify(backup || {}));
  for (const item of (copy.items || [])) {
    if (typeof item.payload !== 'object' || !item.payload) continue;
    const attachments = Array.isArray(item.payload.attachments) ? item.payload.attachments : [];
    for (const attachment of attachments) {
      if (!attachment || attachment.type !== 'audio') continue;
      const entry = embedded[attachment.path];
      if (entry && entry.dataUrl) {
        attachment.dataUrl = entry.dataUrl;
        attachment.name = entry.name || attachment.name;
        attachment.mime = entry.mime || attachment.mime;
      }
    }
    item.payload.attachments = attachments;
  }
  return copy;
}

/** Restore embedded audio files to the current data directory on import. */
function restoreBackupAudioFiles(backup) {
  const embedded = (backup && backup.audioFiles) || {};
  const entries = Object.keys(embedded);
  if (!entries.length) return backup;
  const dir = path.join(path.dirname(store.getDataPath()), 'jianji-audio');
  fs.mkdirSync(dir, { recursive: true });
  for (const original of entries) {
    const entry = embedded[original];
    if (!entry || !entry.dataUrl) continue;
    const match = String(entry.dataUrl).match(/^data:([^;,]+);base64,([\s\S]+)$/);
    if (!match) continue;
    const safeKey = path.basename(entry.key || `voice${path.extname(original) || '.webm'}`);
    const target = path.join(dir, safeKey);
    try { fs.writeFileSync(target, Buffer.from(match[2], 'base64')); } catch (_) { continue; }
    entry.restoredPath = target;
  }
  for (const item of (backup.items || [])) {
    if (typeof item.payload !== 'object' || !item.payload) continue;
    for (const attachment of (Array.isArray(item.payload.attachments) ? item.payload.attachments : [])) {
      if (!attachment || attachment.type !== 'audio') continue;
      const entry = embedded[attachment.path];
      if (entry && entry.restoredPath) {
        attachment.path = entry.restoredPath;
        attachment.name = entry.name || attachment.name;
        attachment.mime = entry.mime || attachment.mime;
        delete attachment.dataUrl;
      }
    }
  }
  return backup;
}

function broadcast() {
  const snapshot = sanitizedState();
  for (const win of [mainWindow, miniWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('state:updated', snapshot);
    }
  }
  multiMini.broadcastState('state:updated', snapshot);
}

function isoDateOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function fail(error) {
  throw new Error(error && error.message ? error.message : String(error));
}

/* ------------------------------------------------------------------ */
/* windows                                                             */
/* ------------------------------------------------------------------ */

let boundsTimer = null;

function defaultWindowBounds() {
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(1080, Math.max(820, area.width - 96));
  const height = Math.min(680, Math.max(540, area.height - 96));
  return {
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    width,
    height
  };
}

function loadWindowBounds() {
  const fallback = defaultWindowBounds();
  const saved = store.get().settings.windowBounds;
  if (!saved || typeof saved !== 'object') return fallback;

  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(Math.max(Number(saved.width) || fallback.width, 820), area.width);
  const height = Math.min(Math.max(Number(saved.height) || fallback.height, 540), area.height);
  const x = Number(saved.x);
  const y = Number(saved.y);
  const usable =
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= area.x - width + 120 &&
    x <= area.x + area.width - 120 &&
    y >= area.y &&
    y <= area.y + area.height - 120;

  return usable ? { x, y, width, height } : { ...fallback, width, height };
}

function persistWindowBounds() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized()) return;
  const bounds = mainWindow.getBounds();
  store.update((state) => {
    state.settings.windowBounds = bounds;
  });
}

function schedulePersistBounds() {
  if (boundsTimer) clearTimeout(boundsTimer);
  boundsTimer = setTimeout(() => {
    boundsTimer = null;
    persistWindowBounds();
  }, 300);
}

function createMainWindow(options = {}) {
  const bounds = loadWindowBounds();
  mainWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 820,
    minHeight: 540,
    resizable: true,
    frame: false,
    // Use a transparent window with CSS rounding, the same proven approach as
    // the mini window. Native SetWindowRgn produced square corners here.
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.webContents.on('console-message', (...args) => {
    if (!process.env.JIANJI_DEBUG) return;
    const first = args[0];
    const message =
      first && typeof first === 'object' && 'message' in first
        ? first.message
        : args[2];
    console.log('[renderer]', message);
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error('[renderer crashed]', JSON.stringify(details));
  });

  mainWindow.loadFile(path.join(RENDERER, 'index.html'));
  mainWindow.once('ready-to-show', () => {
    if (!options.hidden) mainWindow.show();
    mainShapeApplied = false; // rounded entirely in CSS, no native region
    mainMaximizedState = !!mainWindow.isMaximized();
    mainWindow.webContents.send('window:maximized-state', mainMaximizedState);
    mainWindow.setAlwaysOnTop(!!store.get().settings.alwaysOnTop, 'floating');
    if (process.env.JIANJI_CAPTURE) {
      setTimeout(() => {
        mainWindow.webContents.capturePage().then((image) => {
          fs.writeFileSync(process.env.JIANJI_CAPTURE, image.toPNG());
          console.log('[capture]', process.env.JIANJI_CAPTURE);
        }).catch((error) => console.error('[capture failed]', error));
      }, 900);
    }
  });
  // Showing or focusing the main window momentarily reshuffles Z-order. Hold
  // the mini window's own guards still until the transition has settled.
  mainWindow.on('show', () => pauseMiniUi(650));
  mainWindow.on('focus', () => pauseMiniUi(250));
  mainWindow.on('resize', () => {
    schedulePersistBounds();
    scheduleMainWindowShape();
  });
  mainWindow.on('maximize', scheduleMainWindowShape);
  mainWindow.on('unmaximize', scheduleMainWindowShape);
  mainWindow.on('move', schedulePersistBounds);
  mainWindow.on('close', (event) => {
    persistWindowBounds();
    if (!isQuitting && store.get().settings.minimizeToTray) {
      event.preventDefault();
      // Each category decides whether closing the main window re-locks it.
      const state = store.get();
      const toLock = Array.from(unlockedKeys.keys()).filter((id) => {
        const category = findCategory(state, id);
        return privacyModeOf(category) === 1;
      });
      if (toLock.length) lockCategories(toLock);
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  pauseMiniUi(650);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function applyRoundedWindowShape(window, radius) {
  if (!window || window.isDestroyed()) return false;
  const bounds = window.getBounds();
  if (window.isMaximized()) {
    try { window.setShape([]); } catch (_) { /* ignore */ }
    try { nativeWindow.clearRegion(window); } catch (_) { /* ignore */ }
    return true;
  }

  const { width, height } = bounds;
  const corner = Math.min(radius, Math.floor(Math.min(width, height) / 2));
  const step = 2;
  const rects = [];
  for (let y = 0; y < height; y += step) {
    let inset = 0;
    if (y < corner) {
      inset = corner - Math.sqrt(Math.max(0, corner * corner - (corner - y) ** 2));
    } else if (y > height - corner) {
      const dy = y - (height - corner);
      inset = corner - Math.sqrt(Math.max(0, corner * corner - dy * dy));
    }
    const left = Math.max(0, Math.ceil(inset));
    rects.push({
      x: left,
      y,
      width: Math.max(1, width - left * 2),
      height: Math.min(step, height - y)
    });
  }

  let applied = false;
  try {
    window.setShape(rects);
    applied = true;
  } catch (error) {
    if (process.env.JIANJI_DEBUG) console.error('[window setShape]', error);
  }
  try {
    nativeWindow.setScaleFactor(screen.getDisplayMatching(bounds).scaleFactor);
    if (nativeWindow.applyRoundedRegion(window, corner)) applied = true;
  } catch (error) {
    if (process.env.JIANJI_DEBUG) console.error('[window region]', error);
  }
  return applied;
}

function scheduleMainWindowShape() {
  // Corner rounding is handled by CSS on a transparent window. maximized
  // windows must paint square corners otherwise the desktop shows through.
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const maximized = !!mainWindow.isMaximized();
  if (mainMaximizedState === maximized) return;
  mainMaximizedState = maximized;
  if (mainShapeTimer) clearTimeout(mainShapeTimer);
  mainShapeTimer = setTimeout(() => {
    mainShapeTimer = null;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('window:maximized-state', maximized);
  }, 40);
}

function applyMiniShape() {
  miniShapeCalls += 1;
  if (!miniWindow || miniWindow.isDestroyed()) return;
  // Clearing the native region with redraw is not idempotent on transparent
  // frameless windows: doing it again while the main window is appearing
  // repaints the mini card and looks like a blink. It only needs doing once
  // per window instance.
  if (miniShapeReady) return;
  try { miniWindow.setShape([]); } catch (_) { /* ignore */ }
  try { nativeWindow.clearRegion(miniWindow); } catch (_) { /* ignore */ }
  miniShapeReady = true;
  miniShapeApplied = false;
  miniShapeDetail = 'transparent-css';
}

function stopBottomGuard() {
  if (miniBottomGuard) {
    clearInterval(miniBottomGuard);
    miniBottomGuard = null;
  }
}

// Windows raises a clicked window's Z-order even when WS_EX_NOACTIVATE is set,
// so a periodic guard is required to keep a locked mini window pinned to the
// bottom. SetWindowPos(HWND_BOTTOM) on an already-bottom window is a no-op.
function startBottomGuard() {
  stopBottomGuard();
  miniBottomGuard = setInterval(() => {
    if (!miniWindow || miniWindow.isDestroyed()) { stopBottomGuard(); return; }
    const mode = store.get().settings.miniMode || 'normal';
    if (mode !== 'bottom') { stopBottomGuard(); return; }
    // Hovering is an explicit interaction: forcing the window back to the
    // bottom while the pointer is inside makes it visibly blink. Give it a
    // short grace period after leave so the whole card settles once.
    if (miniHovered || Date.now() < miniHoverGraceUntil || Date.now() < miniUiPausedUntil ||
      Date.now() < (global.__jianjiSnapAnimatingUntil || 0)) return;
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
    try {
      if (!nativeWindow.getNoActivate(miniWindow)) {
        nativeWindow.setNoActivate(miniWindow, true);
      }
      // isAbove() means "main is above mini" (the exposed aboveMain field).
      // Only re-pin when that is false. Calling SetWindowPos on an already
      // bottomed transparent window repaints it and looks like flicker.
      if (!nativeWindow.isAbove(miniWindow, mainWindow)) {
        miniBottomPins += 1;
        nativeWindow.placeAtBottom(miniWindow);
      }
    } catch (_) { /* ignore */ }
  }, 120);
}

function pinMiniToBottom() {
  if (!miniWindow || miniWindow.isDestroyed()) return;
  miniBottomPins += 1;
  try { nativeWindow.placeAtBottom(miniWindow); } catch (_) { /* ignore */ }
}

function applyMiniWindowMode() {
  if (!miniWindow || miniWindow.isDestroyed()) return;
  const settings = store.get().settings;
  const mode = settings.miniMode || 'normal';
  const opacity = Math.min(100, Math.max(35, Number(settings.miniOpacity) || 100));
  // Startup calls this from ready-to-show, did-finish-load and a short timer.
  // Re-applying the same state reorders Z and repaints a transparent window.
  const signature = `${mode}|${opacity}`;
  if (miniAppliedState === signature) return;
  miniAppliedState = signature;
  miniWindow.setAlwaysOnTop(mode === 'top');
  try { nativeWindow.setNoActivate(miniWindow, mode === 'bottom'); } catch (_) { /* ignore */ }
  if (mode === 'bottom') {
    stopBottomGuard();
    miniBottomPins += 1;
    try { nativeWindow.placeAtBottom(miniWindow); } catch (_) { /* ignore */ }
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
      mainWindow.moveTop();
    }
    startBottomGuard();
  } else {
    stopBottomGuard();
  }
  if (mode === 'normal') {
    try { nativeWindow.restoreNormalZ(miniWindow); } catch (_) { /* ignore */ }
  }
  miniWindow.setOpacity(opacity / 100);
  applyMiniShape();
}

/** Current mini window size, clamped to a sensible range. */
function miniSize() {
  const settings = store.get().settings || {};
  const width = Math.min(900, Math.max(240, Number(settings.miniWidth) || 360));
  const height = Math.min(900, Math.max(240, Number(settings.miniHeight) || 450));
  return { width: Math.round(width), height: Math.round(height) };
}

/** Apply a new size to the live mini window, keeping it on screen. */
function resizeMiniWindow(width, height) {
  if (!miniWindow || miniWindow.isDestroyed()) return false;
  const size = miniSize();
  const bounds = miniWindow.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const area = display.workArea;
  const nextWidth = Math.min(size.width, area.width);
  const nextHeight = Math.min(size.height, area.height);
  const left = Math.min(
    Math.max(bounds.x, area.x),
    Math.max(area.x, area.x + area.width - nextWidth)
  );
  const top = Math.min(
    Math.max(bounds.y, area.y),
    Math.max(area.y, area.y + area.height - nextHeight)
  );
  miniWindow.setBounds({ x: left, y: top, width: nextWidth, height: nextHeight });
  // Transparent frameless windows pick up DPI border padding from setBounds;
  // lock the real content size so the setting is applied exactly.
  try { miniWindow.setContentSize(nextWidth, nextHeight); } catch (_) { /* ignore */ }
  // Tell edge-snap immediately: waiting for the next fold lets the old size
  // animate the window back to its previous dimensions.
  if (miniSnap) miniSnap.setSize(nextWidth, nextHeight);
  return true;
}

function displayIdForBounds(bounds) {
  try {
    const display = screen.getDisplayMatching(bounds || miniWindow.getBounds());
    return display ? String(display.id) : 'primary';
  } catch (_) {
    return 'primary';
  }
}

function currentDisplayId() {
  if (miniWindow && !miniWindow.isDestroyed()) return displayIdForBounds(miniWindow.getBounds());
  return String(screen.getPrimaryDisplay().id);
}

/** Restore the mini window to where the user left it, if that still fits. */
function loadMiniBounds(width, height) {
  const primary = screen.getPrimaryDisplay();
  const records = store.get().miniDisplays || {};
  for (const display of screen.getAllDisplays()) {
    const saved = records[String(display.id)] && records[String(display.id)].bounds;
    if (!saved || !Number.isFinite(Number(saved.x)) || !Number.isFinite(Number(saved.y))) continue;
    const area = display.workArea;
    const x = Number(saved.x);
    const y = Number(saved.y);
    if (x >= area.x - width + 80 && x <= area.x + area.width - 80 &&
      y >= area.y && y <= area.y + area.height - 80) {
      return { x, y, width, height };
    }
  }
  const area = primary.workArea;
  const saved = store.get().settings.miniBounds;
  if (!saved || typeof saved !== 'object') {
    return {
      x: area.x + area.width - width - 48,
      y: area.y + 48,
      width,
      height
    };
  }
  const x = Number(saved.x);
  const y = Number(saved.y);
  const usable =
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    x >= area.x - width + 80 &&
    x <= area.x + area.width - 80 &&
    y >= area.y &&
    y <= area.y + area.height - 80;
  // The stored size follows the miniWidth/miniHeight settings; only the
  // position is restored from the last session.
  return {
    x: usable ? x : area.x + area.width - width - 48,
    y: usable ? y : area.y + 48,
    width,
    height
  };
}

/** Persist the mini window position so it reopens where it was closed. */
function persistMiniBounds() {
  if (!miniWindow || miniWindow.isDestroyed()) return;
  const bounds = miniWindow.getBounds();
  const displayId = displayIdForBounds(bounds);
  store.update((state) => {
    // Only the position is remembered; the size comes from the settings.
    const stored = {
      x: bounds.x,
      y: bounds.y,
      width: state.settings.miniWidth || bounds.width,
      height: state.settings.miniHeight || bounds.height
    };
    state.settings.miniBounds = stored;
    if (!state.miniDisplays || typeof state.miniDisplays !== 'object') state.miniDisplays = {};
    state.miniDisplays[displayId] = { ...(state.miniDisplays[displayId] || {}), bounds: stored };
  });
}

function createMiniWindow() {
  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.show();
    miniWindow.focus();
    return;
  }
  const size = miniSize();
  const bounds = loadMiniBounds(size.width, size.height);
  miniAppliedState = '';
  miniShapeReady = false;
  miniUiPausedUntil = 0;
  miniBottomPins = 0;
  miniWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    resizable: false,
    alwaysOnTop: false,
    hasShadow: false,
    // Mini windows never get their own taskbar button; only the main window
    // represents the app there.
    skipTaskbar: true,
    // Keep the window hidden until the page is painted, otherwise the
    // transparent window can flash an empty frame and the ready-to-show
    // handler may run before the renderer is ready.
    show: false,
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  miniWindow.loadFile(path.join(RENDERER, 'mini.html'));
  // A window restored already folded never fires fold() in this session.
  // Re-announce the current side after the page loads so the renderer can
  // show the clean grip strip instead of raw clipped content.
  miniWindow.webContents.on('did-finish-load', () => {
    setTimeout(() => {
      if (!miniWindow || miniWindow.isDestroyed()) return;
      const side = miniSnap && miniSnap.getSide ? miniSnap.getSide() : null;
      try { miniWindow.webContents.send('edge-snap:changed', side); } catch (_) { /* ignore */ }
    }, 400);
  });
  miniWindow.on('show', () => {
    // Re-assert after show: the constructor option can be ignored on
    // frameless transparent windows in some Electron/Windows versions.
    try { miniWindow.setSkipTaskbar(true); } catch (_) { /* ignore */ }
    try { nativeWindow.hideFromTaskbar(miniWindow); } catch (_) { /* ignore */ }
    miniHovered = false;
    miniHoverGraceUntil = 0;
  });
  miniWindow.on('hide', () => { miniHovered = false; miniHoverGraceUntil = 0; });
  miniWindow.on('blur', () => { miniHovered = false; miniHoverGraceUntil = Date.now() + 200; });
  miniWindow.once('ready-to-show', () => {
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.show();
      miniSnap = attachEdgeSnap(miniWindow, () => {
        if (!miniWindow || miniWindow.isDestroyed()) return screen.getPrimaryDisplay().workArea;
        return screen.getDisplayMatching(miniWindow.getBounds()).workArea;
      }, {
        load: () => {
          const id = currentDisplayId();
          const record = (store.get().miniDisplays || {})[id];
          return (record && record.snapState) || (store.get().snapState || {})['primary'] || null;
        },
        save: (state) => {
          const id = currentDisplayId();
          store.update((s) => {
            if (!s.miniDisplays || typeof s.miniDisplays !== 'object') s.miniDisplays = {};
            const record = s.miniDisplays[id] || {};
            if (state) record.snapState = state;
            else delete record.snapState;
            s.miniDisplays[id] = record;
            if (!s.snapState || typeof s.snapState !== 'object') s.snapState = {};
            if (state) s.snapState.primary = state;
            else delete s.snapState.primary;
          });
        }
      });
    }
    applyMiniWindowMode();
    setTimeout(() => {
      if (miniWindow && !miniWindow.isDestroyed()) applyMiniWindowMode();
    }, 160);
  });
  // Safety net: a transparent window can skip ready-to-show on some setups.
  miniWindow.webContents.once('did-finish-load', () => {
    setTimeout(() => {
      if (!miniWindow || miniWindow.isDestroyed()) return;
      if (!miniWindow.isVisible()) miniWindow.show();
      applyMiniWindowMode();
    }, 120);
  });
  // Remember where the user parks the mini window so it reopens in place.
  let miniBoundsTimer = null;
  const scheduleMiniBounds = () => {
    if (miniBoundsTimer) clearTimeout(miniBoundsTimer);
    miniBoundsTimer = setTimeout(() => {
      miniBoundsTimer = null;
      persistMiniBounds();
    }, 250);
  };
  miniWindow.on('move', scheduleMiniBounds);
  miniWindow.on('resize', scheduleMiniBounds);
  miniWindow.on('closed', () => {
    if (miniBoundsTimer) { clearTimeout(miniBoundsTimer); miniBoundsTimer = null; }
    persistMiniBounds();
    miniWindow = null;
    miniSnap = null;
    miniAppliedState = '';
    miniShapeReady = false;
    miniUiPausedUntil = 0;
    miniBottomPins = 0;
    stopBottomGuard();
    if (!isQuitting) {
      store.update((state) => {
        state.settings.showMini = false;
      });
      rebuildTray();
      broadcast();
    }
  });
}

function toggleMiniWindow() {
  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.close();
  } else {
    createMiniWindow();
    store.update((state) => { state.settings.showMini = true; });
    broadcast();
  }
}

function rebuildTray() {
  if (!tray || tray.isDestroyed()) return;
  const settings = store.get().settings;
  const template = [
    { label: '显示主界面', click: showMainWindow },
    { label: miniWindow && !miniWindow.isDestroyed() ? '关闭桌面小窗' : '打开桌面小窗', click: toggleMiniWindow },
    { type: 'separator' },
    {
      label: settings.alwaysOnTop ? '取消窗口置顶' : '窗口置顶',
      click: () => {
        store.update((state) => {
          state.settings.alwaysOnTop = !state.settings.alwaysOnTop;
        });
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(!!store.get().settings.alwaysOnTop, 'floating');
        }
        rebuildTray();
        broadcast();
      }
    },
    { label: '打开数据文件', click: () => shell.showItemInFolder(store.getDataPath()) },
    { type: 'separator' },
    {
      label: '退出简记',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function createTray() {
  tray = new Tray(TRAY_ICON);
  tray.setToolTip('简记 · 本地便签与待办');
  rebuildTray();
  tray.on('click', showMainWindow);
}

/* ------------------------------------------------------------------ */
/* reminder scheduler                                                  */
/* ------------------------------------------------------------------ */

function minutesOfClock(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function quietWindow(state, at = new Date()) {
  const config = (state.settings && state.settings.quietHours) || {};
  if (!config.enabled) return null;
  const start = minutesOfClock(config.start);
  const end = minutesOfClock(config.end);
  if (start == null || end == null || start === end) return null;
  const clock = at.getHours() * 60 + at.getMinutes();
  const active = start < end
    ? (clock >= start && clock < end)
    : (clock >= start || clock < end);
  if (!active) return null;
  const resume = new Date(at);
  resume.setHours(Math.floor(end / 60), end % 60, 0, 0);
  if (resume.getTime() <= at.getTime()) resume.setDate(resume.getDate() + 1);
  return { active: true, resumeAt: resume.toISOString() };
}

function reminderDisplay() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    const display = screen.getDisplayMatching(mainWindow.getBounds());
    if (display) return display;
  }
  return screen.getPrimaryDisplay();
}

function layoutReminderCards() {
  const area = reminderDisplay().workArea;
  const width = 408;
  const height = 160;
  const stepX = 0;
  const stepY = 14;
  const margin = 12;
  // Newest card sits at the bottom-right; older cards stack straight upward
  // so the whole group stays aligned with the right edge of the screen.
  const windows = Array.from(reminderCardWindows.values()).reverse();
  windows.forEach((win, index) => {
    if (!win || win.isDestroyed()) return;
    win.setBounds({
      x: area.x + area.width - width - margin - index * stepX,
      y: area.y + area.height - height - margin - index * stepY,
      width,
      height
    });
  });
}

function closeReminderCardWindow(win) {
  if (!win || win.isDestroyed()) return;
  try { win.close(); } catch (_) { /* ignore */ }
}

function closeReminderCard(cardId) {
  const win = reminderCardWindows.get(cardId);
  if (win) closeReminderCardWindow(win);
}

function closeReminderCardForSender(sender) {
  const win = BrowserWindow.fromWebContents(sender);
  if (win) closeReminderCardWindow(win);
}

function createReminderCardWindow(entry) {
  const cardId = entry.cardId || `${entry.id || 'reminder'}:${++reminderCardSeq}`;
  const cardEntry = { ...entry, cardId };
  const win = new BrowserWindow({
    width: 408,
    height: 160,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    roundedCorners: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, 'reminder-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: [`--jianji-reminder=${encodeURIComponent(JSON.stringify(cardEntry || {}))}`]
    }
  });
  reminderCardWindows.set(cardId, win);
  win.on('show', () => {
    try { win.setSkipTaskbar(true); } catch (_) { /* ignore */ }
    try { nativeWindow.hideFromTaskbar(win); } catch (_) { /* ignore */ }
    // Clip the real window, not just the CSS card, so the square corners
    // cannot show the transparent desktop through them.
    try { nativeWindow.applyRoundedRegion(win, 16, reminderDisplay().scaleFactor); } catch (_) { /* ignore */ }
  });
  win.on('closed', () => {
    reminderCardWindows.delete(cardId);
    layoutReminderCards();
  });
  win.loadFile(path.join(RENDERER, 'reminder.html'));
  win.setAlwaysOnTop(true, 'floating');
  layoutReminderCards();
  win.showInactive();
}

function pushReminderCard(entry) {
  const existing = reminderCardWindows.get(entry.id);
  if (existing) closeReminderCardWindow(existing);
  createReminderCardWindow(entry);
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send('reminder:fired', entry); } catch (_) { /* sound only */ }
  }
}

function checkReminders() {
  const now = Date.now();
  let changed = false;
  const fired = [];
  let quiet = null;

  store.update((state) => {
    quiet = quietWindow(state);
    for (const item of state.items) {
      const reminder = item.reminder;
      if (!reminder || !reminder.enabled || !reminder.nextAt) continue;
      const due = new Date(reminder.nextAt).getTime();
      if (Number.isNaN(due) || due > now) continue;

      if (quiet) {
        reminder.nextAt = quiet.resumeAt;
        reminder.snoozed = true;
        changed = true;
        addTimeline(state, 'reminder', item, findCategory(state, item.categoryId), `静默时段延后到 ${new Date(quiet.resumeAt).toLocaleString('zh-CN')}`);
        continue;
      }

      const revealed = isRevealed(state, item.categoryId);
      const category = findCategory(state, item.categoryId);
      const title = revealed ? displayTitle(item) : '私密分类提醒';
      const body = revealed && item.type === 'todo' ? '有一条待办事项到期了' : '有一条便签到时间了';

      fired.push({
        id: item.id,
        title,
        body,
        type: item.type || 'note',
        category: revealed && category ? category.name : '提醒',
        accent: revealed && category && category.color ? category.color : '#d45345'
      });
      addTimeline(state, 'reminder', item, findCategory(state, item.categoryId), `提醒触发：${title}`);

      // Keep the reminder armed but wait for the user to choose: complete,
      // snooze, or let the recurring schedule continue. This is what makes
      // "稍后提醒" possible instead of silently skipping the occurrence.
      reminder.nextAt = null;
      reminder.snoozed = true;
      changed = true;
    }
  }, { immediate: false });

  if (changed) {
    store.saveNow();
    broadcast();
  }
  for (const entry of fired) pushReminderCard(entry);
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function registerIpc() {
  ipcMain.handle('state:get', () => sanitizedState());

  /** Persist optional feature sets without touching ordinary item data. */
  ipcMain.handle('extras:update', (_event, patch) => {
    if (!patch || typeof patch !== 'object') return { ok: false };
    store.update((state) => {
      if (Array.isArray(patch.templates)) state.templates = patch.templates;
      if (Array.isArray(patch.customFields)) state.customFields = patch.customFields;
      if (Array.isArray(patch.plugins)) state.plugins = patch.plugins;
      if (patch.miniDisplays && typeof patch.miniDisplays === 'object' && !Array.isArray(patch.miniDisplays)) {
        state.miniDisplays = { ...state.miniDisplays, ...patch.miniDisplays };
      }
    });
    broadcast();
    return { ok: true };
  });

  ipcMain.handle('util:lunarInfo', (_event, dateString) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateString || ''));
    if (!match) return null;
    const lunar = Solar.fromYmd(
      Number(match[1]),
      Number(match[2]),
      Number(match[3])
    ).getLunar();
    return {
      month: lunar.getMonth(),
      day: lunar.getDay(),
      text: `农历${lunar.getMonthInChinese()}月${lunar.getDayInChinese()}`
    };
  });

  ipcMain.handle('util:previewReminder', (_event, reminder) => {
    const normalized = reminders.normalizeReminder(reminder || { enabled: false });
    return reminders.formatNext(normalized);
  });

  ipcMain.handle('util:calendarMonth', (_event, input) => {
    const year = Number(input && input.year);
    const month = Number(input && input.month);
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      return { days: {}, summary: {} };
    }
    const days = new Date(year, month, 0).getDate();
    const dayMap = {};
    const allHolidays = HolidayUtil.getHolidays(year) || [];
    const groups = new Map();
    let offDays = 0;
    let makeupDays = 0;

    // Online schedule (when synced) takes priority over the bundled tables.
    const onlineDays = holidaySync.onlineDaysFor(year);
    const onlineMap = new Map();
    if (onlineDays) {
      for (const entry of onlineDays) {
        const parts = entry.date.split('-').map(Number);
        if (parts[0] === year && parts[1] === month) {
          onlineMap.set(parts[2], entry);
        }
      }
    }

    for (let day = 1; day <= days; day += 1) {
      const solar = Solar.fromYmd(year, month, day);
      const lunar = solar.getLunar();
      const festival = [
        ...(solar.getFestivals() || []),
        ...(lunar.getFestivals() || []),
        lunar.getJieQi() || ''
      ].filter(Boolean)[0] || '';
      const online = onlineMap.get(day);
      const holidayRow = HolidayUtil.getHoliday(year, month, day);
      const holiday = online
        ? { name: online.name, work: !online.off, target: online.date }
        : (holidayRow
          ? {
              name: holidayRow.getName(),
              work: holidayRow.isWork(),
              target: holidayRow.getTarget()
            }
          : null);
      const weekday = new Date(year, month - 1, day).getDay();
      dayMap[day] = {
        lunar: day === 1
          ? `${lunar.getMonthInChinese()}月`
          : lunar.getDayInChinese(),
        lunarFull: `农历${lunar.getMonthInChinese()}月${lunar.getDayInChinese()}`,
        festival,
        holiday,
        weekend: weekday === 0 || weekday === 6,
        weekday,
        // Almanac details, matching the layout of mainstream CN calendars.
        constellation: solar.getXingZuo() || '',
        ganZhi: `${lunar.getYearInGanZhi()}年 ${lunar.getMonthInGanZhi()}月 ${lunar.getDayInGanZhi()}日`,
        shengXiao: lunar.getYearShengXiao() || '',
        naYin: lunar.getDayNaYin() || '',
        yi: (lunar.getDayYi() || []).slice(0, 6),
        ji: (lunar.getDayJi() || []).slice(0, 6),
        chong: lunar.getDayChongDesc() || '',
        chongShengXiao: lunar.getDayChongShengXiao() || '',
        sha: lunar.getDaySha() || '',
        tianShen: lunar.getDayTianShen() || '',
        tianShenLuck: lunar.getDayTianShenLuck() || '',
        xi: lunar.getDayPositionXiDesc() || '',
        cai: lunar.getDayPositionCaiDesc() || '',
        fu: lunar.getDayPositionFuDesc() || '',
        season: lunar.getSeason() || '',
        jieQi: lunar.getJieQi() || '',
        prevJieQi: (lunar.getPrevJieQi() && lunar.getPrevJieQi().getName()) || '',
        nextJieQi: (lunar.getNextJieQi() && lunar.getNextJieQi().getName()) || ''
      };
      if (holiday && holiday.work) makeupDays += 1;
      if (holiday && !holiday.work) {
        offDays += 1;
        if (!groups.has(holiday.name)) {
          groups.set(holiday.name, { name: holiday.name, days: [], start: day, end: day });
        }
        const group = groups.get(holiday.name);
        group.days.push(day);
        group.start = Math.min(group.start, day);
        group.end = Math.max(group.end, day);
      }
    }

    return {
      days: dayMap,
      summary: {
        year,
        month,
        offDays,
        makeupDays,
        supported: allHolidays.length > 0 || !!onlineDays,
        groups: Array.from(groups.values()),
        source: onlineDays ? '国务院办公厅节假日安排 · 在线同步' : '国务院办公厅节假日安排 · 内置数据',
        url: officialHolidaySearchUrl(year)
      }
    };
  });

  ipcMain.handle('app:openHolidayNotice', async (_event, year) => {
    const selectedYear = Number(year) || new Date().getFullYear();
    const papers = holidaySync.papersFor(selectedYear);
    const official = papers.find((url) => typeof url === 'string' && /^https:\/\//.test(url));
    shell.openExternal(official || await holidaySync.officialNoticeUrl(selectedYear));
  });

  /**
   * Year overview: official holiday schedule plus upcoming festival countdowns,
   * the two things mainstream CN calendars always surface.
   */
  ipcMain.handle('util:calendarYear', (_event, input) => {
    const year = Number(input && input.year) || new Date().getFullYear();
    const allHolidays = HolidayUtil.getHolidays(year) || [];
    const onlineDays = holidaySync.onlineDaysFor(year);
    // Scan every day so each holiday collects its real off/work dates
    // (getHolidays only exposes the anchor date of each holiday).
    const groups = new Map();
    for (let month = 1; month <= 12; month += 1) {
      const days = new Date(year, month, 0).getDate();
      for (let day = 1; day <= days; day += 1) {
        const row = HolidayUtil.getHoliday(year, month, day);
        if (!row) continue;
        const name = row.getName();
        if (!groups.has(name)) {
          groups.set(name, { name, off: [], work: [] });
        }
        const bucket = groups.get(name);
        bucket[row.isWork() ? 'work' : 'off'].push(day);
      }
    }
    // Online schedule wins: it carries the official per-day off/work split.
    if (onlineDays) {
      groups.clear();
      for (const entry of onlineDays) {
        const parts = entry.date.split('-').map(Number);
        if (parts[0] !== year) continue;
        const name = entry.name || '假期';
        if (!groups.has(name)) groups.set(name, { name, off: [], work: [] });
        groups.get(name)[entry.off ? 'off' : 'work'].push(parts[2]);
      }
    }
    const holidays = Array.from(groups.values())
      .map((group) => ({
        name: group.name,
        offDays: group.off.length,
        workDays: group.work.length,
        offDaysList: group.off.slice().sort((a, b) => a - b),
        workDates: group.work.slice().sort((a, b) => a - b)
      }))
      .filter((item) => item.offDays || item.workDays);

    // Upcoming festival countdowns (solar + lunar + solar terms).
    const now = new Date();
    const today = Solar.fromDate(now);
    const countdowns = [];
    const pushCountdown = (name, date, type) => {
      const diff = Math.ceil((date.getTime() - now.getTime()) / 86400000);
      if (diff < 0 || diff > 400) return;
      countdowns.push({ name, type, days: diff, date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` });
    };
    for (let offset = 0; offset <= 400; offset += 1) {
      const probe = new Date(now.getTime());
      probe.setDate(probe.getDate() + offset);
      const solar = Solar.fromDate(probe);
      const lunar = solar.getLunar();
      for (const name of solar.getFestivals() || []) {
        if (!countdowns.some((entry) => entry.name === name)) pushCountdown(name, probe, 'solar');
      }
      for (const name of lunar.getFestivals() || []) {
        if (!countdowns.some((entry) => entry.name === name)) pushCountdown(name, probe, 'lunar');
      }
      if (lunar.getJieQi() && !countdowns.some((entry) => entry.name === lunar.getJieQi())) {
        pushCountdown(lunar.getJieQi(), probe, 'jieqi');
      }
    }
    countdowns.sort((a, b) => a.days - b.days);
    const papers = holidaySync.papersFor(year);
    return {
      year,
      holidays,
      countdowns: countdowns.slice(0, 12),
      todayConstellation: today.getXingZuo() || '',
      source: onlineDays ? '国务院办公厅节假日安排 · 在线同步' : '国务院办公厅节假日安排 · 内置数据',
      online: !!onlineDays,
      papers: papers.length ? papers : [],
      url: officialHolidaySearchUrl(year)
    };
  });

  /** Download the latest official holiday schedule and cache it locally. */
  ipcMain.handle('util:syncHolidays', async (_event, input) => {
    const now = new Date();
    const years = Array.isArray(input && input.years) && input.years.length
      ? input.years
      : [now.getFullYear(), now.getFullYear() + 1];
    const result = await holidaySync.syncYears(years);
    return result;
  });

  /** Report which years have online data cached. */
  ipcMain.handle('util:holidayStatus', () => ({
    cachedYears: holidaySync.cachedYears(),
    bundledYears: holidaySync.bundledYears(),
    cachePath: holidaySync.cachePath()
  }));

  ipcMain.handle('data:getDefaultPath', () => store.getDefaultPath());

  ipcMain.handle('data:chooseLocation', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择数据存储文件夹',
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) return null;
    const target = path.join(result.filePaths[0], 'jianji-data.json');
    if (path.resolve(target) === path.resolve(store.getDataPath())) {
      return store.getDataPath();
    }
    if (fs.existsSync(target)) {
      const answer = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        buttons: ['覆盖', '取消'],
        defaultId: 1,
        cancelId: 1,
        message: '目标位置已有 jianji-data.json，是否覆盖？',
        detail: '覆盖后将使用当前应用里的数据。'
      });
      if (answer.response !== 0) return null;
    }
    store.setDataPath(target);
    broadcast();
    return store.getDataPath();
  });

  ipcMain.handle('data:setLocation', (_event, filePath) => {
    if (!filePath) return store.getDataPath();
    store.setDataPath(filePath);
    broadcast();
    return store.getDataPath();
  });

  ipcMain.handle('data:resetLocation', () => {
    store.resetDataPath();
    broadcast();
    return store.getDataPath();
  });

  ipcMain.handle('settings:update', (_event, patch) => {
    const allowed = ['alwaysOnTop', 'minimizeToTray', 'startAtLogin', 'showMini',
      'miniOnlyOnStartup', 'privacyMode', 'privacyIdleMinutes', 'theme', 'colorTheme',
      'azureSpeechKey', 'azureSpeechRegion', 'miniWidth', 'miniHeight',
      'quietHours', 'semanticSearch', 'noteManualSave'];
    const booleanKeys = ['alwaysOnTop', 'minimizeToTray', 'startAtLogin', 'showMini',
      'miniOnlyOnStartup', 'semanticSearch', 'noteManualSave'];
    const numberKeys = ['privacyMode', 'privacyIdleMinutes', 'miniWidth', 'miniHeight'];
    const clean = {};
    for (const key of allowed) {
      if (!Object.prototype.hasOwnProperty.call(patch || {}, key)) continue;
      if (booleanKeys.includes(key)) clean[key] = !!patch[key];
      else if (numberKeys.includes(key)) clean[key] = Number(patch[key]);
      else if (key === 'quietHours') {
        const input = patch.quietHours && typeof patch.quietHours === 'object' ? patch.quietHours : {};
        const clock = (value, fallback) => (/^\d{1,2}:\d{2}$/.test(String(value || '')) ? String(value) : fallback);
        clean.quietHours = {
          enabled: !!input.enabled,
          start: clock(input.start, '23:00'),
          end: clock(input.end, '08:00'),
          action: 'defer'
        };
      } else clean[key] = String(patch[key] || '');
    }
    store.update((state) => {
      state.settings = { ...state.settings, ...clean };
    });
    if ('alwaysOnTop' in clean && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(clean.alwaysOnTop, 'floating');
    }
    // Never let a development instance register itself for auto-start. Doing
    // so once left a plain Electron splash window launching on every login.
    if (app.isPackaged && 'startAtLogin' in clean) {
      try {
        app.setLoginItemSettings({
          openAtLogin: clean.startAtLogin,
          args: ['--opened-at-login']
        });
      } catch (_) { /* ignore */ }
    }
    if ('showMini' in clean) {
      if (clean.showMini && (!miniWindow || miniWindow.isDestroyed())) createMiniWindow();
      if (!clean.showMini && miniWindow && !miniWindow.isDestroyed()) miniWindow.close();
    }
    rebuildTray();
    broadcast();
    return sanitizedState().settings;
  });

  ipcMain.handle('category:add', (_event, input) => {
    const name = String((input && input.name) || '').trim();
    if (!name) fail(new Error('请输入分类名称'));
    const color = (input && input.color) || '#C8462F';
    const isPrivate = !!(input && input.isPrivate);
    const category = {
      id: store.uid('cat'),
      name,
      color,
      private: isPrivate,
      salt: null,
      hash: null,
      createdAt: new Date().toISOString()
    };
    if (isPrivate) {
      const secret = security.createCategorySecrets((input && input.password) || '');
      category.salt = secret.salt;
      category.hash = secret.hash;
      // A newly protected category is locked right away - the user unlocks it
      // explicitly with the password or Windows Hello.
      // Store a DPAPI-wrapped copy of the key so Windows Hello can unlock it.
      const wrapped = windowsHello.protect(secret.key.toString('hex'));
      if (wrapped) category.helloKey = wrapped;
      if (input && input.privacyMode !== undefined) category.privacyMode = Number(input.privacyMode) || 0;
      if (input && input.privacyIdleMinutes !== undefined) category.privacyIdleMinutes = Number(input.privacyIdleMinutes) || 3;
    }
    store.update((state) => {
      state.categories.push(category);
      addTimeline(state, 'category-add', null, category, `新建分类「${name}」`);
    });
    broadcast();
    return category.id;
  });

  ipcMain.handle('category:unlock', (_event, { id, password }) => {
    const category = findCategory(store.get(), id);
    if (!category || !category.private) return { ok: false, error: '分类不存在' };
    const key = security.verifyCategory(category, password);
    if (!key) return { ok: false, error: '密码不正确' };
    // If the stored Hello blob belongs to a previous Windows account, silently
    // re-wrap it with the current account while the correct password is known.
    if (category.helloKey && !windowsHello.unprotect(category.helloKey)) {
      const wrapped = windowsHello.protect(key.toString('hex'));
      if (wrapped) {
        store.update((state) => {
          const target = findCategory(state, id);
          if (target) target.helloKey = wrapped;
        });
      }
    }
    unlockedKeys.set(id, key);
    const mode = Number((store.get().settings || {}).privacyMode) || 0;
    if (mode === 2) {
      lastActivityAt = Date.now();
      scheduleIdleLock();
    }
    broadcast();
    return { ok: true };
  });

  ipcMain.handle('category:lock', (_event, id) => {
    lockCategories(id ? [id] : null);
    return { ok: true };
  });

  /**
   * Windows Hello's system dialog cannot be replaced by an app-drawn window:
   * WinRT owns the biometric match. On some builds it opens behind our app,
   * so briefly clear the way - drop every always-on-top flag and minimise the
   * main window - then restore everything afterwards.
   */
  async function verifyWithHelloVisible(options) {
    const states = BrowserWindow.getAllWindows().map((win) => ({
      win,
      top: !win.isDestroyed() && win.isAlwaysOnTop(),
      minimized: !win.isDestroyed() && win.isMinimized(),
      visible: !win.isDestroyed() && win.isVisible()
    }));
    try {
      // Give the helper process permission to focus the system dialog.
      nativeWindow.allowAnyForeground();
      for (const state of states) {
        if (state.top && !state.win.isDestroyed()) state.win.setAlwaysOnTop(false);
      }
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isMinimized()) {
        mainWindow.minimize();
      }
      return await windowsHello.verify(options);
    } finally {
      for (const state of states) {
        const win = state.win;
        if (win.isDestroyed()) continue;
        if (state.top) win.setAlwaysOnTop(true);
        if (win === mainWindow && state.visible && !state.minimized) {
          win.restore();
          win.show();
          win.focus();
        }
      }
    }
  }

  /** Authenticate with Windows Hello (PIN / fingerprint / face). */
  ipcMain.handle('category:helloAvailable', () => windowsHello.isAvailable());

  /** Which Windows Hello methods does this machine offer? */
  ipcMain.handle('category:helloCapabilities', async () => {
    const capabilities = await windowsHello.detectCapabilities();
    return capabilities;
  });

  /** Verify with Windows Hello and unlock in one atomic step. */
  ipcMain.handle('category:helloUnlock', async (_event, id) => {
    const category = findCategory(store.get(), id);
    if (!category || !category.private) {
      return { ok: false, error: '分类不存在' };
    }
    if (!category.helloKey) {
      return {
        ok: false,
        reason: 'not-bound',
        error: '该分类尚未绑定 Windows Hello，请先在分类设置里保存一次'
      };
    }
    const auth = await verifyWithHelloVisible({
      message: `验证身份以解锁「${category.name}」`
    });
    if (!auth.ok) return auth;
    const hex = windowsHello.unprotect(category.helloKey);
    if (!hex) {
      // DPAPI keys are bound to the Windows account. Reinstalling Windows (or
      // changing account) makes the old blob undecryptable even though the new
      // account's fingerprint/face works fine. Ask for a one-time re-bind.
      return {
        ok: false,
        reason: 'key-stale',
        error: '系统重装后旧的 Hello 密钥已失效，请输入分类密码重新绑定一次'
      };
    }
    unlockedKeys.set(id, Buffer.from(hex, 'hex'));
    if (privacyModeOf(category) === 2) scheduleCategoryIdleLock(category);
    broadcast();
    return { ok: true };
  });

  /**
   * Re-bind Windows Hello after the DPAPI master key was replaced (e.g. after
   * reinstalling Windows). The user verifies with Hello AND enters the
   * category password once, so the new key blob is genuine and recoverable.
   */
  ipcMain.handle('category:helloRebind', async (_event, input) => {
    const id = input && input.id;
    const password = input && input.password;
    const category = findCategory(store.get(), id);
    if (!category || !category.private) return { ok: false, error: '分类不存在' };
    const auth = await verifyWithHelloVisible({
      message: `验证身份以重新绑定「${category.name}」的指纹解锁`
    });
    if (!auth.ok) return auth;
    const key = security.verifyCategory(category, password);
    if (!key) return { ok: false, error: '分类密码不正确，请重试' };
    const wrapped = windowsHello.protect(key.toString('hex'));
    if (!wrapped) return { ok: false, error: '无法写入新的 Hello 密钥，请使用密码解锁' };
    store.update((state) => {
      const target = findCategory(state, id);
      if (target) target.helloKey = wrapped;
    });
    unlockedKeys.set(id, key);
    if (privacyModeOf(category) === 2) scheduleCategoryIdleLock(category);
    broadcast();
    return { ok: true };
  });

  /** Open an extra mini window for a category. */
  ipcMain.handle('mini:openExtra', (_event, input) => {
    const scope = String((input && input.scope) || 'all');
    const label = String((input && input.label) || '');
    return multiMini.openMiniWindow({ scope, label });
  });

  ipcMain.handle('mini:resizeExtra', (_event, payload) => multiMini.resizeById(
    payload && payload.wid,
    payload && payload.width,
    payload && payload.height
  ));

  ipcMain.handle('mini:listExtra', () => multiMini.list());
  ipcMain.handle('mini:closeExtraAll', () => { multiMini.closeAll(); return { ok: true }; });
  ipcMain.handle('mini:closeExtraById', (_event, wid) => ({ ok: multiMini.closeById(wid) }));
  ipcMain.handle('mini:closeSelf', (_event, wid) => {
    // Extra mini windows carry their id in the URL; close exactly that one.
    if (wid && multiMini.closeById(wid)) return { ok: true };
    const win = mainWindow;
    return { ok: false, isMain: !!(win && !win.isDestroyed()) };
  });

  ipcMain.handle('shortcut:list', () => {
    const raw = store.get();
    return Array.isArray(raw.shortcuts) ? raw.shortcuts : [];
  });

  /** Persist the shortcut bar. Each entry: { id, name, kind, target }. */
  // 读取 PNG 像素尺寸（data URL），用于判断是否为程序真实图标（48x48）还是系统通用图标（40x40）。
  const pngSizeOf = (dataUrl) => {
    try {
      const b = Buffer.from(String(dataUrl).replace(/^data:image\/\w+;base64,/, ''), 'base64');
      if (b.length > 24 && b.slice(1, 4).toString() === 'PNG') {
        return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
      }
    } catch (_) { /* ignore */ }
    return null;
  };

  const shortcutIconDataUrl = async (kind, target) => {
    if (!target || kind === 'url') return '';
    // 由真实到兜底，依次尝试多个候选路径。
    const candidates = [];
    const add = (p) => {
      if (!p || typeof p !== 'string') return;
      const clean = p.trim();
      if (clean && !candidates.includes(clean)) candidates.push(clean);
    };
    let isLnk = false;
    try {
      const ext = path.extname(target).toLowerCase();
      isLnk = ext === '.lnk';
      if (isLnk) {
        // 解析快捷方式真实目标，带重试：exe 偶尔被占用/更新时会失败。
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const link = shell.readShortcutLink(target);
            if (link) {
              add(link.target);
              if (link.icon) add(String(link.icon).replace(/,?\s*-?\d+\s*$/, ''));
              if (link.target) break;
            }
          } catch (_) { /* retry */ }
          if (attempt < 2) await new Promise((r) => setTimeout(r, 150));
        }
        add(target); // 最后才用 .lnk 自身（通常是 40x40 通用图标）
      } else if (ext === '.url') {
        // 网页快捷方式没有本地图标，交给渲染层用网址图标。
      } else {
        add(target); // exe / 文件夹 / 其它
      }
    } catch (_) { /* keep the original target */ }
    add(target);

    // 收集所有候选结果：优先 large，再 small。对程序图标优先选 48x48 真实图标，
    // 只有当没有任何大图标时才退回 .lnk 的 40x40 通用图标。
    let fallback = '';
    for (const candidate of candidates) {
      for (const size of ['large', 'small']) {
        try {
          const icon = await app.getFileIcon(candidate, { size });
          if (!icon || icon.isEmpty()) continue;
          const url = icon.toDataURL();
          const dim = pngSizeOf(url);
          const isGenericSmall = dim && dim.w <= 40 && dim.h <= 40;
          // 程序/文件夹：48x48 视为真实图标。记住它，保证后续保存不会被通用图标覆盖。
          if (!isGenericSmall) {
            if (kind === 'program') store.rememberRealIcon(target, url);
            return url;
          }
          // 记下通用小图标作为兜底，但继续找更好的。
          if (!fallback) fallback = url;
        } catch (_) { /* try next size / candidate */ }
      }
    }
    return fallback;
  };

  const refreshShortcutIcons = async () => {
    try {
      const shortcuts = (store.get().shortcuts || []).filter((s) => s && s.target && s.kind !== 'url');
      let changed = false;
      for (const shortcut of shortcuts) {
        // 只刷新图标仍是通用（<=40x40）的入口；已有真实图标绝不动，
        // 避免 exe 被占用时拿到通用图标反而覆盖掉好的图标。
        const curDim = pngSizeOf(shortcut.icon);
        if (curDim && curDim.w > 40) continue;
        const icon = await shortcutIconDataUrl(shortcut.kind, shortcut.target);
        const dim = pngSizeOf(icon);
        // 只接受 48x48 真实图标，拒绝通用小图标。
        if (icon && dim && dim.w > 40 && icon !== shortcut.icon) {
          shortcut.icon = icon;
          changed = true;
          store.rememberRealIcon(shortcut.target, icon);
        }
      }
      if (changed) {
        store.update((state) => { state.shortcuts = shortcuts.concat((state.shortcuts || []).filter((s) => !s || !s.target || s.kind === 'url')); });
        broadcast();
      }
    } catch (_) { /* best effort on startup */ }
  };

  ipcMain.handle('shortcut:icon', async (_event, input) => {
    const kind = String((input && input.kind) || 'program');
    const target = String((input && input.target) || '');
    return { ok: true, icon: await shortcutIconDataUrl(kind, target) };
  });
  // 渲染层取到真实图标后回写单个图标，确保持久化，避免依赖启动时广播时序。
  ipcMain.handle('shortcut:updateIcon', (_event, input) => {
    const id = String((input && input.id) || '');
    const icon = String((input && input.icon) || '');
    if (!id || !icon) return { ok: false };
    let changed = false;
    let target = '';
    store.update((state) => {
      const list = Array.isArray(state.shortcuts) ? state.shortcuts : [];
      const entry = list.find((s) => s && s.id === id);
      if (entry && entry.icon !== icon) { entry.icon = icon; changed = true; target = entry.target || ''; }
    });
    // 记住这个真实图标，防止后续导入/保存把它覆盖回通用图标。
    if (target && icon) {
      store.rememberRealIcon(target, icon);
      broadcast();
    }
    return { ok: true, changed };
  });
  refreshShortcutIcons().catch(() => {});

  ipcMain.handle('shortcut:save', async (_event, list) => {
    const clean = [];
    for (const [i, s] of (Array.isArray(list) ? list : []).slice(0, 24).entries()) {
      const kind = ['program', 'folder', 'url'].includes(s && s.kind) ? s.kind : 'program';
      const target = String((s && s.target) || '').trim().slice(0, 1000);
      if (!target) continue;
      // 关键：导入/编辑一个入口时，此列表包含所有已有入口。
      // 绝不能把已有入口的好图标重新提取（存在 exe 被占用拿到通用图标的风险，
      // 会导致"导入一个新的，全部变通用"）。已有真实图标直接保留。
      const existingIcon = String((s && s.icon) || '');
      const existingDim = pngSizeOf(existingIcon);
      const hasGoodIcon = existingDim && existingDim.w > 40;
      let icon = existingIcon;
      if (kind !== 'url' && !hasGoodIcon) {
        // 仅新增或图标仍是通用的时候才提取；提取到的真实图标会被 store 记住。
        const fresh = await shortcutIconDataUrl(kind, target);
        const freshDim = pngSizeOf(fresh);
        if (fresh && freshDim && freshDim.w > 40) icon = fresh;
      }
      clean.push({
        id: String((s && s.id) || `sc-${Date.now()}-${i}`),
        name: String((s && s.name) || '').trim().slice(0, 24) || '快捷入口',
        kind,
        target,
        icon
      });
    }
    store.update((state) => { state.shortcuts = clean; });
    broadcast();
    return clean;
  });

  /** Launch a user-configured shortcut: program, folder or web URL. */
  ipcMain.handle('shortcut:launch', async (_event, input) => {
    const kind = String((input && input.kind) || '');
    const target = String((input && input.target) || '').trim();
    if (!target) return { ok: false, error: '快捷入口目标不能为空' };
    try {
      if (kind === 'url') {
        const url = /^https?:\/\//i.test(target) ? target : `https://${target}`;
        await shell.openExternal(url);
      } else if (kind === 'folder') {
        const result = await shell.openPath(target);
        if (result) return { ok: false, error: result };
      } else {
        const result = await shell.openPath(target);
        if (result) return { ok: false, error: result };
      }
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  /** Save an offline voice recording next to the data file. */
  ipcMain.handle('voice:saveAudio', async (_event, payload) => {
    try {
      const base64 = String((payload && payload.data) || '');
      if (!base64) return { ok: false, error: '录音内容为空' };
      const mime = String((payload && payload.mime) || 'audio/webm');
      const ext = mime.includes('mp4') ? 'm4a' : 'webm';
      const dir = path.join(path.dirname(store.getDataPath()), 'jianji-audio');
      await fs.promises.mkdir(dir, { recursive: true });
      const name = `voice-${Date.now()}.${ext}`;
      const filePath = path.join(dir, name);
      await fs.promises.writeFile(filePath, Buffer.from(base64, 'base64'));
      return { ok: true, path: filePath, name, mime };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('note:exportDocx', async (_event, payload) => {
    try {
      const title = String((payload && payload.title) || '无标题笔记').trim() || '无标题笔记';
      const html = String((payload && payload.html) || '<p></p>');
      const tags = (payload && payload.tags) || [];
      const safeName = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || '无标题笔记';
      const saved = await dialog.showSaveDialog(mainWindow, {
        title: '导出带格式的 Word 文档',
        defaultPath: `${safeName}.docx`,
        filters: [{ name: 'Word 文档', extensions: ['docx'] }]
      });
      if (saved.canceled || !saved.filePath) return { ok: false, cancelled: true };
      const buffer = noteDocx.htmlToDocx({ title, html, tags });
      await fs.promises.writeFile(saved.filePath, buffer);
      return { ok: true, path: saved.filePath };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  /** Save a note video next to the data file. */
  ipcMain.handle('note:saveVideo', async (_event, payload) => {
    try {
      const base64 = String((payload && payload.data) || '');
      if (!base64) return { ok: false, error: '视频内容为空' };
      const mime = String((payload && payload.mime) || 'video/mp4');
      const name = String((payload && payload.name) || '').replace(/[\\/:*?"<>|]/g, '_') || 'video.mp4';
      const ext = path.extname(name) || (mime.includes('webm') ? '.webm' : '.mp4');
      const dir = path.join(path.dirname(store.getDataPath()), 'jianji-video');
      await fs.promises.mkdir(dir, { recursive: true });
      const savedName = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`;
      const filePath = path.join(dir, savedName);
      await fs.promises.writeFile(filePath, Buffer.from(base64, 'base64'));
      return { ok: true, path: filePath, name: name, mime: mime };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('voice:exportAudio', async (_event, targetPath) => {
    try {
      const source = String(targetPath || '');
      if (!source || !fs.existsSync(source)) return { ok: false, error: '语音文件不存在' };
      const ext = path.extname(source) || '.webm';
      const saved = await dialog.showSaveDialog(mainWindow, {
        title: '导出语音笔记',
        defaultPath: path.basename(source),
        filters: [{ name: '语音文件', extensions: [ext.replace('.', '') || 'webm'] }]
      });
      if (saved.canceled || !saved.filePath) return { ok: false, cancelled: true };
      await fs.promises.copyFile(source, saved.filePath);
      return { ok: true, path: saved.filePath };
    } catch (error) {
      return { ok: false, error: error.message || '导出失败' };
    }
  });

  ipcMain.handle('voice:getAudio', async (_event, targetPath) => {
    try {
      const dir = path.resolve(path.join(path.dirname(store.getDataPath()), 'jianji-audio'));
      const target = path.resolve(String(targetPath || ''));
      if (!target.startsWith(`${dir}${path.sep}`)) return { ok: false, error: '语音文件不存在' };
      const data = await fs.promises.readFile(target);
      const ext = path.extname(target).toLowerCase();
      const mime = ext === '.m4a' ? 'audio/mp4' : ext === '.mp3' ? 'audio/mpeg' : 'audio/webm';
      return { ok: true, src: `data:${mime};base64,${data.toString('base64')}`, mime };
    } catch (error) {
      return { ok: false, error: '语音文件读取失败' };
    }
  });

  /** Export all data to a user-chosen file. */
  ipcMain.handle('data:export', async () => {
    const saved = await dialog.showSaveDialog(mainWindow, {
      title: '导出简记数据',
      defaultPath: `简记备份-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON 备份', extensions: ['json'] }]
    });
    if (saved.canceled || !saved.filePath) return { ok: false, cancelled: true };
    try {
      const snapshot = store.get();
      const audioFiles = collectBackupAudioFiles(snapshot);
      const videoFiles = collectBackupVideoFiles(snapshot);
      await fs.promises.writeFile(saved.filePath, JSON.stringify({ ...snapshot, audioFiles, videoFiles }, null, 2), 'utf8');
      return { ok: true, path: saved.filePath, audioCount: Object.keys(audioFiles).length, videoCount: Object.keys(videoFiles).length };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  /** Human-readable Markdown export, grouped by category. */
  ipcMain.handle('data:exportMarkdown', async () => {
    const saved = await dialog.showSaveDialog(mainWindow, {
      title: '导出为 Markdown 文档',
      defaultPath: `简记-${new Date().toISOString().slice(0, 10)}.md`,
      filters: [{ name: 'Markdown 文档', extensions: ['md', 'markdown'] }]
    });
    if (saved.canceled || !saved.filePath) return { ok: false, cancelled: true };
    try {
      const snapshot = sanitizedState();
      const categoryNames = new Map(snapshot.categories.map((c) => [c.id, c.name]));
      const fmt = (value) => (value
        ? new Date(value).toLocaleString('zh-CN', { hour12: false })
        : '—');
      const lines = [
        `# 简记导出`,
        ``,
        `导出时间：${fmt(new Date().toISOString())}`,
        `内容 ${snapshot.items.length} 条 · 时间轴 ${snapshot.timeline.length} 条`,
        ``
      ];
      for (const category of snapshot.categories) {
        const items = snapshot.items.filter((item) => item.categoryId === category.id);
        lines.push(`## ${category.name}`, ``);
        if (!items.length) {
          lines.push(`_暂无内容_`, ``);
          continue;
        }
        for (const item of items) {
          lines.push(`### ${item.title || '未命名内容'}`);
          lines.push(`- 类型：${item.type === 'todo' ? '待办' : '便签'}`);
          lines.push(`- 状态：${item.completed ? '已完成' : '待完成'}`);
          lines.push(`- 优先级：${item.priority || 'normal'}`);
          lines.push(`- 计划日期：${fmt(item.plannedAt)}`);
          lines.push(`- 截止日期：${fmt(item.deadlineAt)}`);
          if (item.reminder && item.reminder.enabled) lines.push(`- 提醒：${fmt(item.reminder.nextAt || item.reminder.at)}`);
          if (item.tags && item.tags.length) lines.push(`- 标签：${item.tags.map((tag) => `#${tag}`).join(' ')}`);
          lines.push(`- 创建：${fmt(item.createdAt)} · 更新：${fmt(item.updatedAt)}`);
          lines.push(``);
          if (item.content) lines.push(String(item.content), ``);
          if (item.checklist && item.checklist.length) {
            for (const step of item.checklist) lines.push(`- [${step.done ? 'x' : ' '}] ${step.text || ''}`);
            lines.push(``);
          }
        }
      }
      await fs.promises.writeFile(saved.filePath, lines.join('\n'), 'utf8');
      return { ok: true, path: saved.filePath, items: snapshot.items.length };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  /** Printable PDF export using Electron's built-in renderer, no extra deps. */
  ipcMain.handle('data:exportPdf', async () => {
    const saved = await dialog.showSaveDialog(mainWindow, {
      title: '导出为 PDF 文档',
      defaultPath: `简记-${new Date().toISOString().slice(0, 10)}.pdf`,
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }]
    });
    if (saved.canceled || !saved.filePath) return { ok: false, cancelled: true };
    try {
      return await pdfExport.exportPdf(sanitizedState(), saved.filePath);
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  /**
   * Spreadsheet export/import. The renderer builds the CSV from its
   * decrypted state and passes the text here purely for the file dialog and
   * disk I/O. UTF-8 BOM makes the file open correctly in WPS/Excel on Windows.
   */
  ipcMain.handle('data:exportCsv', async (_event, payload) => {
    const csv = String((payload && payload.csv) || '');
    const name = String((payload && payload.name) || '简记任务表');
    const saved = await dialog.showSaveDialog(mainWindow, {
      title: '导出为 WPS 表格',
      defaultPath: `${name}.csv`,
      filters: [{ name: 'WPS 表格 (CSV)', extensions: ['csv'] }]
    });
    if (saved.canceled || !saved.filePath) return { ok: false, cancelled: true };
    try {
      await fs.promises.writeFile(saved.filePath, `\uFEFF${csv}`, 'utf8');
      return { ok: true, path: saved.filePath };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('data:importCsv', async () => {
    const opened = await dialog.showOpenDialog(mainWindow, {
      title: '从 WPS 表格导入',
      properties: ['openFile'],
      filters: [{ name: 'WPS 表格 (CSV)', extensions: ['csv', 'txt'] }]
    });
    if (opened.canceled || !opened.filePaths.length) return { ok: false, cancelled: true };
    try {
      const text = await fs.promises.readFile(opened.filePaths[0], 'utf8');
      return { ok: true, text: text.replace(/^\uFEFF/, '') };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  /**
   * File-to-file conversion: backup JSON -> WPS spreadsheet/document.
   * The normal backup export/import stays exactly as it was.
   */
  ipcMain.handle('data:convertBackup', async (_event, payload) => {
    const requested = payload && payload.to;
    const to = requested === 'docx' || requested === 'xlsx' ? requested : 'csv';
    const opened = await dialog.showOpenDialog(mainWindow, {
      title: '选择要转换的备份文件',
      properties: ['openFile'],
      filters: [{ name: '简记备份', extensions: ['json'] }]
    });
    if (opened.canceled || !opened.filePaths.length) return { ok: false, cancelled: true };
    try {
      const parsedBackup = JSON.parse(await fs.promises.readFile(opened.filePaths[0], 'utf8'));
      const backup = withEmbeddedVideo(withEmbeddedAudio(parsedBackup));
      if (!backup || !Array.isArray(backup.items) || !Array.isArray(backup.categories)) {
        return { ok: false, error: '不是有效的简记备份文件' };
      }
      // Reveal private items only when their key is currently unlocked.
      const preview = {
        ...backup,
        items: backup.items.map((item) => {
          if (typeof item.payload === 'string' && unlockedKeys.has(item.categoryId)) {
            const decoded = decodePayload(item);
            return decoded ? { ...item, payload: decoded } : item;
          }
          return item;
        })
      };
      const labels = {
        docx: { title: '保存为 WPS 文档', ext: 'docx', name: 'WPS 文档' },
        xlsx: { title: '保存为 WPS 表格', ext: 'xlsx', name: 'WPS 表格' },
        csv: { title: '保存为 WPS 表格 (CSV)', ext: 'csv', name: 'WPS 表格 (CSV)' }
      };
      const label = labels[to];
      const saved = await dialog.showSaveDialog(mainWindow, {
        title: label.title,
        defaultPath: `${path.basename(opened.filePaths[0], path.extname(opened.filePaths[0]))}.${label.ext}`,
        filters: [{ name: label.name, extensions: [label.ext] }]
      });
      if (saved.canceled || !saved.filePath) return { ok: false, cancelled: true };
      let result;
      if (to === 'docx') result = backupConverter.backupToDocx(preview, saved.filePath);
      else if (to === 'xlsx') result = backupConverter.backupToXlsx(preview, saved.filePath);
      else result = { buffer: backupConverter.backupToCsv(preview) };
      await fs.promises.writeFile(saved.filePath, result.buffer);
      return { ok: true, path: saved.filePath, assetDir: result.assetDir || '' };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  /** WPS spreadsheet/document -> backup JSON. Does not touch current data. */
  ipcMain.handle('data:convertToBackup', async (_event, payload) => {
    const requested = payload && payload.from;
    const from = requested === 'docx' || requested === 'xlsx' ? requested : 'csv';
    const filters = from === 'docx'
      ? [{ name: 'WPS 文档', extensions: ['docx'] }]
      : (from === 'xlsx'
        ? [{ name: 'WPS 表格', extensions: ['xlsx'] }]
        : [{ name: 'WPS 表格 (CSV)', extensions: ['csv', 'txt'] }]);
    const opened = await dialog.showOpenDialog(mainWindow, {
      title: '选择要转换的 WPS 文件',
      properties: ['openFile'],
      filters
    });
    if (opened.canceled || !opened.filePaths.length) return { ok: false, cancelled: true };
    try {
      const input = await fs.promises.readFile(opened.filePaths[0]);
      const template = store.get();
      const uid = (prefix) => store.uid(prefix);
      let backup;
      if (from === 'docx') backup = backupConverter.docxRowsToBackup(input, template, uid);
      else if (from === 'xlsx') backup = backupConverter.xlsxRowsToBackup(input, template, uid);
      else backup = backupConverter.csvRowsToBackup(input.toString('utf8').replace(/^\uFEFF/, ''), template, uid);
      if (!backup || !backup.items.length) return { ok: false, error: '没有读到可转换的内容行' };
      const saved = await dialog.showSaveDialog(mainWindow, {
        title: '保存为简记备份',
        defaultPath: `简记备份-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'JSON 备份', extensions: ['json'] }]
      });
      if (saved.canceled || !saved.filePath) return { ok: false, cancelled: true };
      await fs.promises.writeFile(saved.filePath, JSON.stringify(backup, null, 2), 'utf8');
      return { ok: true, path: saved.filePath, items: backup.items.length };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  /** Import a previous backup, replacing all data after confirmation in UI. */
  ipcMain.handle('data:import', async () => {
    const opened = await dialog.showOpenDialog(mainWindow, {
      title: '导入简记数据',
      properties: ['openFile'],
      filters: [{ name: 'JSON 备份', extensions: ['json'] }]
    });
    if (opened.canceled || !opened.filePaths.length) return { ok: false, cancelled: true };
    try {
      const raw = JSON.parse(await fs.promises.readFile(opened.filePaths[0], 'utf8'));
      if (!raw || !Array.isArray(raw.items) || !Array.isArray(raw.categories)) {
        return { ok: false, error: '不是有效的简记备份文件' };
      }
      restoreBackupAudioFiles(raw);
      restoreBackupVideoFiles(raw);
      // Let the store normalise and persist it.
      store.replace(raw);
      broadcast();
      return { ok: true, items: raw.items.length };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });

  ipcMain.handle('category:touch', () => {
    touchActivity();
    return true;
  });

  ipcMain.handle('category:update', (_event, { id, patch }) => {
    const state = store.get();
    const category = findCategory(state, id);
    if (!category) fail(new Error('分类不存在'));
    const clean = {};
    let relockAfterPassword = false;
    if (patch && typeof patch.name === 'string' && patch.name.trim()) clean.name = patch.name.trim();
    if (patch && typeof patch.color === 'string') clean.color = patch.color;
    if (patch && patch.privacyMode !== undefined) clean.privacyMode = Number(patch.privacyMode) || 0;
    if (patch && patch.privacyIdleMinutes !== undefined) clean.privacyIdleMinutes = Number(patch.privacyIdleMinutes) || 3;
    if (patch && 'private' in patch && !!patch.private !== !!category.private) {
      if (patch.private) {
        const secret = security.createCategorySecrets(patch.password || '');
        clean.private = true;
        clean.salt = secret.salt;
        clean.hash = secret.hash;
        const wrappedNew = windowsHello.protect(secret.key.toString('hex'));
        if (wrappedNew) clean.helloKey = wrappedNew;
        relockAfterPassword = true;
        store.update((draft) => {
          for (const item of draft.items) {
            if (item.categoryId !== id) continue;
            const payload = decodePayload(item);
            item.payload = security.encrypt(JSON.stringify(payload), secret.key);
          }
        });
      } else {
        if (!unlockedKeys.has(id)) fail(new Error('请先解锁该分类'));
        const key = unlockedKeys.get(id);
        store.update((draft) => {
          for (const item of draft.items) {
            if (item.categoryId !== id) continue;
            const text = security.decrypt(item.payload, key);
            try {
              item.payload = JSON.parse(text);
            } catch (_) {
              item.payload = { title: '', content: '', checklist: [] };
            }
          }
        });
        clean.private = false;
        clean.salt = null;
        clean.hash = null;
        clean.helloKey = null;
        unlockedKeys.delete(id);
      }
    }
    if (
      category.private &&
      patch &&
      patch.password &&
      !(patch.private === false)
    ) {
      const oldKey = unlockedKeys.get(id);
      if (!oldKey) fail(new Error('请先解锁该分类'));
      const secret = security.createCategorySecrets(patch.password);
      store.update((draft) => {
        for (const item of draft.items) {
          if (item.categoryId !== id) continue;
          const text = security.decrypt(item.payload, oldKey);
          item.payload = security.encrypt(text, secret.key);
        }
      });
      clean.salt = secret.salt;
      clean.hash = secret.hash;
      const wrapped = windowsHello.protect(secret.key.toString('hex'));
      if (wrapped) clean.helloKey = wrapped;
      relockAfterPassword = true;
    }
    store.update((draft) => {
      const target = findCategory(draft, id);
      Object.assign(target, clean);
      addTimeline(draft, 'category-update', null, target, `更新分类「${target.name}」`);
    });
    // Setting/changing a password locks the category immediately.
    if (relockAfterPassword) lockCategories([id]);
    broadcast();
    return { ok: true };
  });

  ipcMain.handle('category:delete', (_event, id) => {
    const state = store.get();
    const category = findCategory(state, id);
    if (!category) return { ok: true };
    if (state.categories.length === 1) fail(new Error('至少保留一个分类'));
    store.update((draft) => {
      draft.items = draft.items.filter((item) => item.categoryId !== id);
      draft.categories = draft.categories.filter((entry) => entry.id !== id);
      addTimeline(draft, 'category-delete', null, category, `删除分类「${category.name}」`);
    });
    unlockedKeys.delete(id);
    broadcast();
    return { ok: true };
  });

  ipcMain.handle('item:add', (_event, input) => {
    const state = store.get();
    const category = findCategory(state, input.categoryId)
      || findCategory(state, 'cat-default')
      || (state.categories || []).find((entry) => entry && !entry.locked && !entry.private)
      || (state.categories || [])[0];
    if (!category) fail(new Error('请先创建一个分类'));
    const payload = {
      title: String((input.payload && input.payload.title) || '').trim(),
      content: String((input.payload && input.payload.content) || ''),
      checklist: Array.isArray(input.payload && input.payload.checklist)
        ? input.payload.checklist
        : [],
      tags: Array.isArray(input.payload && input.payload.tags)
        ? input.payload.tags.filter((t) => typeof t === 'string').slice(0, 12)
        : [],
      priority: ['high', 'normal', 'low'].includes(input.payload && input.payload.priority)
        ? input.payload.priority : 'normal',
      attachments: Array.isArray(input.payload && input.payload.attachments)
        ? input.payload.attachments.slice(0, 20) : [],
      fields: (input.payload && input.payload.fields && typeof input.payload.fields === 'object' && !Array.isArray(input.payload.fields))
        ? { ...input.payload.fields } : {},
      summary: String((input.payload && input.payload.summary) || '')
    };
    const now = new Date().toISOString();
    const item = {
      id: store.uid('item'),
      type: input.type === 'todo' ? 'todo' : 'note',
      categoryId: category.id,
      payload: encodePayload(category, payload),
      completed: !!input.completed,
      completedAt: input.completed ? new Date().toISOString() : null,
      pinned: !!input.pinned,
      order: Number(input.order) || Date.now(),
      cycles: input.cycles && typeof input.cycles === 'object' && !Array.isArray(input.cycles)
        ? input.cycles : {},
      plannedAt: isoDateOrNull(input.plannedAt),
      deadlineAt: isoDateOrNull(input.deadlineAt),
      createdAt: now,
      updatedAt: now,
      reminder: reminders.normalizeReminder(input.reminder || { enabled: false })
    };
    store.update((draft) => {
      draft.items.unshift(item);
      addTimeline(draft, 'item-add', { ...item, payload }, category, `新建${item.type === 'todo' ? '待办' : '便签'}「${payload.title || '未命名'}」`);
    });
    broadcast();
    return item.id;
  });

  ipcMain.handle('item:update', (_event, { id, patch }) => {
    const state = store.get();
    const item = state.items.find((entry) => entry.id === id);
    if (!item) fail(new Error('内容不存在'));
    const oldCategory = findCategory(state, item.categoryId);
    if (!isRevealed(state, item.categoryId)) fail(new Error('分类已锁定'));
    const payload = decodePayload(item) || {};
    const oldPayload = JSON.parse(JSON.stringify(payload));
    if (patch && patch.payload) {
      payload.title = String(patch.payload.title || '').trim();
      payload.content = String(patch.payload.content || '');
      payload.checklist = Array.isArray(patch.payload.checklist) ? patch.payload.checklist : [];
      if ('tags' in patch.payload) {
        payload.tags = Array.isArray(patch.payload.tags)
          ? patch.payload.tags.filter((t) => typeof t === 'string').slice(0, 12) : [];
      }
      if ('priority' in patch.payload) {
        payload.priority = ['high', 'normal', 'low'].includes(patch.payload.priority)
          ? patch.payload.priority : 'normal';
      }
      if ('attachments' in patch.payload) {
        payload.attachments = Array.isArray(patch.payload.attachments)
          ? patch.payload.attachments.slice(0, 20) : [];
      }
      if ('fields' in patch.payload) {
        payload.fields = (patch.payload.fields && typeof patch.payload.fields === 'object' && !Array.isArray(patch.payload.fields))
          ? { ...patch.payload.fields } : {};
      }
      if ('summary' in patch.payload) payload.summary = String(patch.payload.summary || '');
    }
    const targetId = patch && patch.categoryId ? patch.categoryId : item.categoryId;
    const newCategory = findCategory(state, targetId);
    if (!newCategory) fail(new Error('目标分类不存在'));
    const nextType = patch && patch.type ? (patch.type === 'todo' ? 'todo' : 'note') : item.type;
    const nextReminder = reminders.normalizeReminder({
      ...(item.reminder || { enabled: false }),
      ...((patch && patch.reminder) || {})
    });

    store.update((draft) => {
      const target = draft.items.find((entry) => entry.id === id);
      const contentChanged = oldPayload.title !== payload.title
        || oldPayload.content !== payload.content
        || JSON.stringify(oldPayload.checklist || []) !== JSON.stringify(payload.checklist || []);
      if (contentChanged) {
        const version = {
          at: new Date().toISOString(),
          title: oldPayload.title || '',
          content: oldPayload.content || '',
          encoded: encodePayload(oldCategory || newCategory, oldPayload)
        };
        target.versions = [...(Array.isArray(target.versions) ? target.versions : []), version].slice(-12);
      }
      target.type = nextType;
      target.categoryId = targetId;
      target.payload = encodePayload(newCategory, payload);
      target.reminder = nextReminder;
      target.completed = patch && 'completed' in patch ? !!patch.completed : target.completed;
      target.pinned = patch && 'pinned' in patch ? !!patch.pinned : target.pinned;
      if (patch && 'plannedAt' in patch) target.plannedAt = isoDateOrNull(patch.plannedAt);
      if (patch && 'deadlineAt' in patch) target.deadlineAt = isoDateOrNull(patch.deadlineAt);
      if (patch && 'order' in patch) target.order = Number(patch.order) || target.order;
      target.updatedAt = new Date().toISOString();
      addTimeline(draft, 'item-update', { ...target, payload }, newCategory, `编辑「${payload.title || '未命名'}」`);
    });
    broadcast();
    return { ok: true };
  });

  /** Restore a full items/trash snapshot for undo. */
  ipcMain.handle('items:restoreSnapshot', (_event, payload) => {
    if (!payload || !Array.isArray(payload.items) || !Array.isArray(payload.trash)) {
      return { ok: false };
    }
    store.update((state) => {
      state.items = payload.items;
      state.trash = payload.trash;
    });
    broadcast();
    return { ok: true };
  });

  /** Restore one content version. The current state becomes a new version. */
  ipcMain.handle('item:restoreVersion', (_event, { id, index } = {}) => {
    const state = store.get();
    const item = state.items.find((entry) => entry.id === id);
    if (!item || !isRevealed(state, item.categoryId)) return { ok: false };
    const version = Array.isArray(item.versions) ? item.versions[Number(index)] : null;
    if (!version || (!version.encoded && !version.payload)) return { ok: false };
    const category = findCategory(state, item.categoryId);
    const current = decodePayload(item) || {};
    store.update((draft) => {
      const target = draft.items.find((entry) => entry.id === id);
      target.versions = [...(Array.isArray(target.versions) ? target.versions : []), {
        at: new Date().toISOString(),
        title: current.title || '',
        content: current.content || '',
        encoded: encodePayload(category, current)
      }].slice(-12);
      target.payload = version.encoded || encodePayload(category, version.payload);
      target.updatedAt = new Date().toISOString();
    });
    broadcast();
    return { ok: true };
  });

  ipcMain.handle('item:delete', (_event, id) => {
    const state = store.get();
    const item = state.items.find((entry) => entry.id === id);
    if (!item) return { ok: true };
    const category = findCategory(state, item.categoryId);
    store.update((draft) => {
      draft.items = draft.items.filter((entry) => entry.id !== id);
      draft.trash.unshift({ ...item, deletedAt: new Date().toISOString() });
      draft.trash = draft.trash.slice(0, 200);
      addTimeline(draft, 'item-delete', item, category, `删除「${displayTitle(item)}」`);
    });
    broadcast();
    return { ok: true };
  });

  ipcMain.handle('trash:list', () => ({
    items: (store.get().trash || []).map((entry) => ({
      id: entry.id,
      title: displayTitle(entry),
      deletedAt: entry.deletedAt,
      categoryId: entry.categoryId
    }))
  }));

  ipcMain.handle('trash:restore', (_event, id) => {
    let restored = false;
    store.update((draft) => {
      const index = (draft.trash || []).findIndex((entry) => entry.id === id);
      if (index < 0) return;
      const [item] = draft.trash.splice(index, 1);
      delete item.deletedAt;
      draft.items.unshift(item);
      restored = true;
    });
    if (restored) broadcast();
    return { ok: restored };
  });

  ipcMain.handle('trash:clear', () => {
    store.update((draft) => { draft.trash = []; });
    return { ok: true };
  });

  ipcMain.handle('item:snooze', (_event, payload) => {
    const id = payload && payload.id;
    const minutes = Math.max(1, Math.min(10080, Number(payload && payload.minutes) || 10));
    let nextAt = null;
    store.update((state) => {
      const item = state.items.find((entry) => entry.id === id);
      if (!item || !item.reminder) return;
      nextAt = new Date(Date.now() + minutes * 60000).toISOString();
      item.reminder.enabled = true;
      item.reminder.nextAt = nextAt;
      item.reminder.snoozed = true;
      item.updatedAt = new Date().toISOString();
      addTimeline(state, 'reminder', item, findCategory(state, item.categoryId), `稍后提醒：${displayTitle(item)} · ${minutes} 分钟后`);
    });
    broadcast();
    return { ok: !!nextAt, nextAt };
  });

  ipcMain.handle('item:toggle', (_event, payload) => {
    const id = payload && typeof payload === 'object' ? payload.id : payload;
    const cycleKey = payload && typeof payload === 'object' ? payload.cycleKey : null;
    const viewMonth = payload && typeof payload === 'object' ? payload.viewMonth : null;
    store.update((state) => {
      const item = state.items.find((entry) => entry.id === id);
      if (!item) return;
      const cycle = typeof cycleKey === 'string' && cycleKey ? cycleKey : null;
      if (cycle) {
        // Recurring jobs track completion per cycle (e.g. per month) so the
        // next period starts fresh and history stays browsable.
        if (!item.cycles || typeof item.cycles !== 'object') item.cycles = {};
        const done = !item.cycles[cycle];
        if (done) item.cycles[cycle] = new Date().toISOString();
        else delete item.cycles[cycle];
        item.completed = false;
        item.updatedAt = new Date().toISOString();
        addTimeline(
          state,
          done ? 'item-complete' : 'item-reopen',
          item,
          findCategory(state, item.categoryId),
          `${done ? '完成' : '重新打开'}「${displayTitle(item)}」${cycleLabel(cycle)}`
        );
        return;
      }
      item.completed = !item.completed;
      const realNow = new Date();
      // Freeze a one-off item in the month the user was VIEWING when they
      // clicked done, not the computer's current month.
      if (item.completed) {
        const stamp = new Date(realNow);
        const match = /^(\d{4})-(\d{2})$/.exec(String(viewMonth || ''));
        if (match) {
          const year = Number(match[1]);
          const month = Number(match[2]);
          const lastDay = new Date(year, month, 0).getDate();
          stamp.setFullYear(year, month - 1, Math.min(stamp.getDate(), lastDay));
        }
        item.completedAt = stamp.toISOString();
      } else {
        delete item.completedAt;
      }
      item.updatedAt = realNow.toISOString();
      addTimeline(state, item.completed ? 'item-complete' : 'item-reopen', item, findCategory(state, item.categoryId));
    });
    broadcast();
    return { ok: true };
  });

  ipcMain.handle('item:pin', (_event, id) => {
    store.update((state) => {
      const item = state.items.find((entry) => entry.id === id);
      if (!item) return;
      item.pinned = !item.pinned;
      item.updatedAt = new Date().toISOString();
    });
    broadcast();
    return { ok: true };
  });

  ipcMain.handle('timeline:clear', () => {
    store.update((state) => {
      state.timeline = [];
    });
    broadcast();
    return { ok: true };
  });

  // Frameless windows have no native resize border: dragging the very edge
  // was being treated as a titlebar drag and moved the whole window. The
  // renderer shows slim hit strips and we resize from here, where we know the
  // canonical bounds and can enforce the same minimums as BrowserWindow.
  const applyResizeDelta = (dx, dy) => {
    const drag = mainResizeDrag;
    if (!drag || !mainWindow || mainWindow.isDestroyed()) return;
    const rect = drag.rect;
    let left = rect.left;
    let top = rect.top;
    let right = rect.right;
    let bottom = rect.bottom;
    if (drag.edge.includes('left')) left = Math.min(rect.right - drag.minWidth, rect.left + dx);
    if (drag.edge.includes('right')) right = Math.max(rect.left + drag.minWidth, rect.right + dx);
    if (drag.edge.includes('top')) top = Math.min(rect.bottom - drag.minHeight, rect.top + dy);
    if (drag.edge.includes('bottom')) bottom = Math.max(rect.top + drag.minHeight, rect.bottom + dy);
    const next = { x: left, y: top, width: right - left, height: bottom - top };
    try {
      nativeWindow.resizeWindowHandle(drag.handle, next.x, next.y, next.width, next.height, 1);
      drag.last = next;
    } catch (_) { /* ignore */ }
  };

  const finishResizeDrag = () => {
    const drag = mainResizeDrag;
    mainResizeDrag = null;
    if (resizePoller && !resizePoller.killed) {
      try { resizePoller.send({ type: 'end' }); } catch (_) { /* ignore */ }
    }
    if (!drag || !drag.last || !mainWindow || mainWindow.isDestroyed()) return;
    const scale = drag.scale || 1;
    const bounds = {
      x: Math.round(drag.last.x / scale),
      y: Math.round(drag.last.y / scale),
      width: Math.round(drag.last.width / scale),
      height: Math.round(drag.last.height / scale)
    };
    try {
      mainWindow.setBounds(bounds);
      mainWindow.setContentSize(bounds.width, bounds.height);
    } catch (_) { /* ignore */ }
  };

  const ensureResizePoller = () => {
    if (resizePoller && !resizePoller.killed) return resizePoller;
    resizePoller = fork(
      path.join(__dirname, '..', '..', 'scripts', 'resize-poller.js'),
      [],
      {
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        // Electron's execPath launches another app unless this is set.
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
      }
    );
    resizePoller.on('message', (message) => {
      if (!message || typeof message !== 'object') return;
      if (message.type === 'move') {
        const dx = Number(message.dx);
        const dy = Number(message.dy);
        if (Number.isFinite(dx) && Number.isFinite(dy)) applyResizeDelta(dx, dy);
      } else if (message.type === 'end') {
        finishResizeDrag();
      }
    });
    resizePoller.on('error', (error) => {
      console.error('[resize-poller]', error);
      resizePoller = null;
      if (mainResizeDrag) finishResizeDrag();
    });
    resizePoller.on('exit', () => {
      resizePoller = null;
      if (mainResizeDrag) finishResizeDrag();
    });
    return resizePoller;
  };

  ipcMain.on('window:resize-start', (event, payload) => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized()) return;
    if (mainResizeDrag) return;
    const bounds = mainWindow.getBounds();
    let handle = null;
    let scale = 1;
    try {
      const buf = mainWindow.getNativeWindowHandle();
      handle = buf && buf.length === 8 ? buf.readBigUInt64LE(0) : (buf ? BigInt(buf.readUInt32LE(0)) : null);
      const display = screen.getDisplayMatching(bounds);
      if (display && display.scaleFactor > 0) scale = display.scaleFactor;
    } catch (_) { return; }
    const rect = handle ? nativeWindow.getWindowRect(handle) : null;
    const origin = nativeWindow.getCursorPosition();
    if (!handle || !rect || !origin) return;
    mainResizeDrag = {
      edge: String((payload && payload.edge) || ''),
      handle,
      scale,
      rect,
      minWidth: Math.round(820 * scale),
      minHeight: Math.round(540 * scale),
      last: null
    };
    ensureResizePoller().send({ type: 'begin', origin });
  });
  ipcMain.handle('reminder-card:complete', (event, payload) => {
    const data = payload && typeof payload === 'object' ? payload : { id: payload };
    const id = data.id;
    const cardId = data.cardId;
    let ok = false;
    store.update((state) => {
      const item = state.items.find((entry) => entry.id === id);
      if (!item) return;
      item.completed = true;
      item.updatedAt = new Date().toISOString();
      if (item.reminder) {
        item.reminder.enabled = false;
        item.reminder.nextAt = null;
      }
      addTimeline(state, 'item-complete', item, findCategory(state, item.categoryId), `完成「${displayTitle(item)}」`);
      ok = true;
    });
    if (ok) broadcast();
    if (cardId) closeReminderCard(cardId);
    else closeReminderCardForSender(event.sender);
    return { ok };
  });

  const snoozeReminderIds = (ids, minutes) => {
    const target = new Set(Array.isArray(ids) ? ids : [ids]);
    const nextAt = new Date(Date.now() + minutes * 60000).toISOString();
    let count = 0;
    store.update((state) => {
      for (const item of state.items) {
        if (!target.has(item.id) || !item.reminder) continue;
        item.reminder.enabled = true;
        item.reminder.nextAt = nextAt;
        item.reminder.snoozed = true;
        item.updatedAt = new Date().toISOString();
        addTimeline(state, 'reminder', item, findCategory(state, item.categoryId), `稍后提醒：${displayTitle(item)} · ${minutes} 分钟后`);
        count += 1;
      }
    });
    if (count) broadcast();
    return { ok: count > 0, nextAt, count };
  };

  ipcMain.handle('reminder-card:snooze', (event, payload) => {
    const data = payload || {};
    const minutes = Math.max(1, Math.min(10080, Number(data.minutes) || 10));
    const result = snoozeReminderIds(data.id, minutes);
    if (result.ok) {
      if (data.cardId) closeReminderCard(data.cardId);
      else closeReminderCardForSender(event.sender);
    }
    return result;
  });

  ipcMain.on('reminder-card:dismiss', (event, cardId) => {
    if (cardId) closeReminderCard(cardId);
    else closeReminderCardForSender(event.sender);
  });

  ipcMain.on('reminder-card:open', (event, payload) => {
    const data = payload && typeof payload === 'object' ? payload : { id: payload };
    showMainWindow();
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app:open-item', data.id);
      }
    }, 120);
    if (data.cardId) closeReminderCard(data.cardId);
    else closeReminderCardForSender(event.sender);
  });

  ipcMain.handle('window:setFullScreen', async (_event, flag) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setFullScreen(!!flag);
      return mainWindow.isFullScreen();
    }
    return false;
  });

  ipcMain.handle('window:minimize', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize();
  });
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    persistWindowBounds();
    if (store.get().settings.minimizeToTray) {
      mainWindow.hide();
    } else {
      isQuitting = true;
      app.quit();
    }
  });
  ipcMain.handle('window:getMiniInfo', () => ({
    shapeApplied: miniShapeApplied,
    mainShapeApplied,
    detail: miniShapeDetail,
    calls: miniShapeCalls,
    windowPresent: !!miniWindow,
    windowDestroyed: miniWindow ? miniWindow.isDestroyed() : null,
    alwaysOnTop: miniWindow && !miniWindow.isDestroyed() ? miniWindow.isAlwaysOnTop() : null,
    noActivate: miniWindow && !miniWindow.isDestroyed() ? nativeWindow.getNoActivate(miniWindow) : null,
    aboveMain: miniWindow && mainWindow ? nativeWindow.isAbove(miniWindow, mainWindow) : null,
    mode: store.get().settings.miniMode || 'normal',
    opacity: Number(store.get().settings.miniOpacity) || 100,
    bottomGuard: !!miniBottomGuard,
    uiPaused: Date.now() < miniUiPausedUntil,
    bottomPins: miniBottomPins
  }));

  /** Extra mini windows keep their own opacity / stacking mode. */
  ipcMain.handle('mini:getWindowState', (_event, wid) => {
    if (wid) return { ok: true, ...multiMini.stateOf(wid) };
    const settings = store.get().settings;
    return {
      ok: true,
      mode: settings.miniMode || 'normal',
      opacity: Number(settings.miniOpacity) || 100
    };
  });

  ipcMain.handle('mini:setWindowState', (_event, { wid, patch } = {}) => {
    if (!wid) return { ok: false };
    const state = multiMini.setState(wid, patch || {});
    multiMini.applyState(wid, (win, st) => {
      try {
        nativeWindow.setNoActivate(win, st.mode === 'bottom');
        if (st.mode === 'bottom') nativeWindow.placeAtBottom(win);
        else if (st.mode === 'normal') nativeWindow.restoreNormalZ(win);
      } catch (_) { /* ignore */ }
    });
    return { ok: true, state };
  });

  ipcMain.handle('window:setMiniMode', (_event, input) => {
    // A specific extra window handles its own mode.
    const wid = input && input.wid;
    const requested = input && typeof input === 'object' ? input.mode : input;
    if (wid) {
      const state = multiMini.stateOf(wid);
      const target = requested === 'top' || requested === 'bottom' ? requested : 'normal';
      const next = state.mode === target ? 'normal' : target;
      multiMini.setState(wid, { mode: next });
      multiMini.applyState(wid, (win, st) => {
        try {
          nativeWindow.setNoActivate(win, st.mode === 'bottom');
          if (st.mode === 'bottom') nativeWindow.placeAtBottom(win);
          else if (st.mode === 'normal') nativeWindow.restoreNormalZ(win);
        } catch (_) { /* ignore */ }
      });
      return { ok: true, mode: next };
    }
    const target = requested === 'top' || requested === 'bottom' ? requested : 'normal';
    const current = store.get().settings.miniMode || 'normal';
    if (target !== 'normal' && current !== 'normal' && current !== target) {
      return {
        ok: false,
        error: current === 'top'
          ? '请先关闭置顶后重试'
          : '请先关闭置底锁定后重试'
      };
    }
    const next = current === target ? 'normal' : target;
    store.update((state) => {
      state.settings.miniMode = next;
      state.settings.miniLocked = next === 'bottom';
    });
    applyMiniWindowMode();
    broadcast();
    return { ok: true, mode: next };
  });

  ipcMain.handle('window:setMiniOpacity', (_event, input) => {
    const wid = input && typeof input === 'object' ? input.wid : null;
    const value = input && typeof input === 'object' ? input.value : input;
    // A specific extra window handles its own opacity.
    if (wid) {
      const opacity = Math.min(100, Math.max(35, Number(value) || 100));
      multiMini.setState(wid, { opacity });
      multiMini.applyState(wid);
      return { ok: true, opacity, scoped: true };
    }
    const opacity = Math.min(100, Math.max(35, Number(value) || 100));
    store.update((state) => {
      state.settings.miniOpacity = opacity;
    });
    applyMiniWindowMode();
    broadcast();
    return opacity;
  });

  ipcMain.handle('util:chooseShortcutTarget', async (_event, kind) => {
    const type = kind === 'folder' ? 'folder' : kind === 'url' ? 'url' : 'program';
    if (type === 'url') return { ok: false, cancelled: true };
    const opened = await dialog.showOpenDialog(mainWindow, {
      title: type === 'folder' ? '选择文件夹' : '选择本地程序',
      properties: type === 'folder' ? ['openDirectory', 'createDirectory'] : ['openFile'],
      filters: type === 'program'
        ? [{ name: '可执行程序', extensions: ['exe', 'bat', 'cmd', 'lnk', 'ps1'] }, { name: '所有文件', extensions: ['*'] }]
        : undefined
    });
    if (opened.canceled || !opened.filePaths.length) return { ok: false, cancelled: true };
    const target = opened.filePaths[0];
    return {
      ok: true,
      path: target,
      name: path.basename(target, path.extname(target)),
      icon: await shortcutIconDataUrl(type, target)
    };
  });

  ipcMain.handle('util:readDroppedFile', async (_event, filePath) => {
    try {
      if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return null;
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return null;
      const ext = path.extname(filePath).toLowerCase();
      if (!['.txt', '.md', '.json', '.csv', '.log', '.ini', '.xml', '.html', '.js', '.py'].includes(ext)) {
        return { name: path.basename(filePath), text: '', unsupported: true };
      }
      const text = await fs.promises.readFile(filePath, 'utf8');
      return { name: path.basename(filePath), text };
    } catch (error) {
      return null;
    }
  });

  // The renderer knows precisely when the pointer is over the mini card.
  // Only the primary window has a periodic bottom guard, so scoped mini
  // windows report their own id and must not affect it.
  ipcMain.on('mini:hover', (_event, payload) => {
    const wid = payload && payload.wid;
    if (wid) return;
    miniHovered = !!(payload && payload.hovering);
    if (!miniHovered) miniHoverGraceUntil = Date.now() + 320;
  });

  ipcMain.handle('window:pinMiniBottom', () => {
    if ((store.get().settings.miniMode || 'normal') === 'bottom') pinMiniToBottom();
    return true;
  });

  ipcMain.handle('window:setMiniSize', (_event, payload) => {
    const width = Math.min(900, Math.max(240, Math.round(Number(payload && payload.width) || 360)));
    const height = Math.min(900, Math.max(240, Math.round(Number(payload && payload.height) || 450)));
    store.update((state) => {
      state.settings.miniWidth = width;
      state.settings.miniHeight = height;
    });
    resizeMiniWindow(width, height);
    broadcast();
    return { ok: true, width, height };
  });

  ipcMain.handle('window:show', showMainWindow);
  ipcMain.handle('window:mini', toggleMiniWindow);
  ipcMain.handle('window:hide', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
  });
  ipcMain.handle('app:openData', () => shell.showItemInFolder(store.getDataPath()));
}

/* ------------------------------------------------------------------ */
/* app lifecycle                                                       */
/* ------------------------------------------------------------------ */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    // A second launch carrying the login flag (e.g. Windows auto-start while
    // a stale instance still holds the lock) must still restore the mini
    // window, not just the main window.
    const atLogin = (argv || []).includes('--opened-at-login');
    const settings = store.get().settings;
    if (atLogin && settings.miniOnlyOnStartup) {
      if (!miniWindow || miniWindow.isDestroyed()) createMiniWindow();
      else { miniWindow.show(); miniWindow.focus(); }
    } else {
      showMainWindow();
      return;
    }
  });

  app.whenReady().then(() => {
    store.load();
    if (holidaySync.needsRefresh()) {
      const now = new Date();
      holidaySync.syncYears([now.getFullYear(), now.getFullYear() + 1]).catch(() => {});
    }
    protocol.registerBufferProtocol('jianji-audio', (request, callback) => {
      try {
        const encoded = String(request.url || '').replace(/^jianji-audio:\/\/local\//, '');
        const target = path.resolve(decodeURIComponent(encoded));
        const dir = path.resolve(path.join(path.dirname(store.getDataPath()), 'jianji-audio'));
        if (!target.startsWith(`${dir}${path.sep}`)) return callback({ statusCode: 403, data: Buffer.alloc(0) });
        const data = fs.readFileSync(target);
        const ext = path.extname(target).toLowerCase();
        const mimeType = ext === '.m4a' ? 'audio/mp4' : ext === '.mp3' ? 'audio/mpeg' : 'audio/webm';
        const range = String((request.headers && (request.headers.Range || request.headers.range)) || '');
        const match = range.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = Math.min(Number(match[1]) || 0, data.length - 1);
          const end = match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1;
          return callback({
            statusCode: 206,
            mimeType,
            data: data.subarray(start, end + 1),
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Length': String(end - start + 1),
              'Content-Range': `bytes ${start}-${end}/${data.length}`,
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'no-store'
            }
          });
        }
        return callback({
          statusCode: 200,
          mimeType,
          data,
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(data.length),
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store'
          }
        });
      } catch (_) {
        return callback({ statusCode: 400, data: Buffer.alloc(0) });
      }
    });
    protocol.registerBufferProtocol('jianji-video', (request, callback) => {
      try {
        const encoded = String(request.url || '').replace(/^jianji-video:\/\/local\//, '');
        const target = path.resolve(decodeURIComponent(encoded));
        const dir = path.resolve(path.join(path.dirname(store.getDataPath()), 'jianji-video'));
        if (!target.startsWith(`${dir}${path.sep}`)) return callback({ statusCode: 403, data: Buffer.alloc(0) });
        const data = fs.readFileSync(target);
        const mimeType = mimeForVideoFile(target);
        const range = String((request.headers && (request.headers.Range || request.headers.range)) || '');
        const match = range.match(/bytes=(\d+)-(\d*)/);
        if (match) {
          const start = Math.min(Number(match[1]) || 0, data.length - 1);
          const end = match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1;
          return callback({
            statusCode: 206,
            mimeType,
            data: data.subarray(start, end + 1),
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Length': String(end - start + 1),
              'Content-Range': `bytes ${start}-${end}/${data.length}`,
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'no-store'
            }
          });
        }
        return callback({
          statusCode: 200,
          mimeType,
          data,
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(data.length),
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store'
          }
        });
      } catch (_) {
        return callback({ statusCode: 400, data: Buffer.alloc(0) });
      }
    });
    Menu.setApplicationMenu(null);
    registerIpc();
    store.onChange(() => {});
    // When the app is launched by Windows itself (auto start), the user may
    // prefer only the mini window on screen.
    // Detect an auto-start robustly: Electron's wasOpenedAtLogin is unreliable
    // for NSIS-installed apps, so also honour our own flag argument. The flag
    // may arrive as --opened-at-login or as a bare token in argv.
    const loginInfo = app.getLoginItemSettings();
    const launchedAtLogin = loginInfo.wasOpenedAtLogin
      || process.argv.includes('--opened-at-login');
    const miniOnly = !!store.get().settings.miniOnlyOnStartup && launchedAtLogin;
    createMainWindow({ hidden: miniOnly });
    if (miniOnly) {
      createMiniWindow();
      store.update((state) => {
        state.settings.showMini = true;
      });
    }
    createTray();
    // Keep the OS login item in sync with the saved setting. Re-apply on
    // every start: if a previous run left a stale/missing entry (or the user
    // toggled it in task manager), this repairs it silently.
    if (app.isPackaged) {
      try {
        const wantLogin = !!store.get().settings.startAtLogin;
        const current = app.getLoginItemSettings();
        if (current.openAtLogin !== wantLogin) {
          app.setLoginItemSettings({
            openAtLogin: wantLogin,
            args: ['--opened-at-login']
          });
        }
      } catch (_) { /* ignore */ }
    }
    checkReminders();
    scheduler = setInterval(checkReminders, 10000);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
      else showMainWindow();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (boundsTimer) clearTimeout(boundsTimer);
    persistWindowBounds();
    if (scheduler) clearInterval(scheduler);
    if (resizePoller && !resizePoller.killed) resizePoller.kill();
    for (const win of reminderCardWindows.values()) {
      if (!win.isDestroyed()) win.destroy();
    }
    store.saveNow();
  });

  app.on('window-all-closed', (event) => {
    if (!isQuitting) event.preventDefault();
  });
}
