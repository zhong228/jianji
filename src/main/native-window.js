'use strict';

const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const gdi32 = koffi.load('gdi32.dll');

const CreateRoundRectRgn = gdi32.func(
  'void* CreateRoundRectRgn(int left, int top, int right, int bottom, int width, int height)'
);
const SetWindowRgn = user32.func(
  'int SetWindowRgn(void* hWnd, void* hRgn, bool redraw)'
);
const SetWindowPos = user32.func(
  'bool SetWindowPos(void* hWnd, int64 hWndInsertAfter, int x, int y, int cx, int cy, uint uFlags)'
);
const GetWindowLongPtrW = user32.func('int64 GetWindowLongPtrW(void* hWnd, int nIndex)');
const SetWindowLongPtrW = user32.func('int64 SetWindowLongPtrW(void* hWnd, int nIndex, int64 dwNewLong)');
const GetWindow = user32.func('void* GetWindow(void* hWnd, uint uCmd)');

const RECT = koffi.struct('RECT', {
  left: 'long', top: 'long', right: 'long', bottom: 'long'
});
// edge-snap.js already registers a global 'POINT' type; use a unique name.
const ResizePoint = koffi.struct('JianjiResizePoint', { x: 'long', y: 'long' });
const GetWindowRect = user32.func('bool GetWindowRect(void* hWnd, _Out_ RECT* lpRect)');
const GetCursorPos = user32.func('bool GetCursorPos(_Out_ JianjiResizePoint* lpPoint)');

const HWND_BOTTOM = 1n;
const HWND_NOTOPMOST = -2n;
const SWP_NOMOVE = 0x0002;
const SWP_NOSIZE = 0x0001;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_ASYNCWINDOWPOS = 0x4000;
const GWL_EXSTYLE = -20;
const WS_EX_NOACTIVATE = 0x08000000;
const WS_EX_TOOLWINDOW = 0x00000080;
const GW_HWNDPREV = 3;

/** Clip a frameless window into a true rounded rectangle (Windows only). */
function toHandle(window) {
  const buffer = window.getNativeWindowHandle();
  if (!buffer || !buffer.length) return null;
  return buffer.length === 8
    ? buffer.readBigUInt64LE(0)
    : BigInt(buffer.readUInt32LE(0));
}

function asBigInt(value) {
  if (typeof value === 'bigint') return value;
  const number = Number(value);
  return Number.isFinite(number) ? BigInt(Math.trunc(number)) : 0n;
}

function applyRoundedRegion(window, radius = 16, scaleFactor) {
  const handle = toHandle(window);
  if (!handle) return false;
  const bounds = window.getBounds();
  const display = screenDisplayFor(bounds);
  const scale = Number(scaleFactor) || (display && display.scaleFactor ? display.scaleFactor : 1);
  const width = Math.max(1, Math.round(bounds.width * scale));
  const height = Math.max(1, Math.round(bounds.height * scale));
  const corner = Math.max(2, Math.round(radius * scale)) * 2;
  const region = CreateRoundRectRgn(0, 0, width + 1, height + 1, corner, corner);
  if (!region) return false;
  // The window manager takes ownership of the region after SetWindowRgn.
  const result = SetWindowRgn(handle, region, true) !== 0;
  if (process.env.JIANJI_DEBUG) {
    console.log('[native region]', { handle: String(handle), region: String(region), width, height, corner, result });
  }
  return result;
}

function placeAtBottom(window) {
  const handle = toHandle(window);
  if (!handle) return false;
  return SetWindowPos(
    handle,
    HWND_BOTTOM,
    0,
    0,
    0,
    0,
    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
  );
}

function restoreNormalZ(window) {
  const handle = toHandle(window);
  if (!handle) return false;
  return SetWindowPos(
    handle,
    HWND_NOTOPMOST,
    0,
    0,
    0,
    0,
    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
  );
}

/**
 * Move an HWND directly, without going through Electron's setBounds/setSize.
 * Each Electron call is a synchronous IPC round trip and also re-runs Windows
 * DPI border compensation, which stalls transparent frameless windows during
 * an animation. A raw SetWindowPos only changes the position, leaving size and
 * z-order untouched, so glide frames stay at display refresh rate.
 * `x`/`y` are logical (DIP) coordinates; `scale` converts them to physical
 * pixels the Win32 API expects.
 */
function moveWindowHandle(handle, x, y, scale = 1, asyncMove = false) {
  if (!handle) return false;
  const s = Number(scale) > 0 ? Number(scale) : 1;
  const px = Number(x);
  const py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
  return !!SetWindowPos(
    asBigInt(handle),
    0n,
    Math.round(px * s),
    Math.round(py * s),
    0,
    0,
    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | (asyncMove ? SWP_ASYNCWINDOWPOS : 0)
  );
}

/**
 * Resize an HWND directly in physical pixels. Electron's setBounds re-applies
 * DPI border compensation on every transparent frameless window call, so a
 * real-time edge drag accumulated several pixels of drift per frame and the
 * opposite edge visibly crept. One native SetWindowPos with explicit size
 * keeps the anchored edge exactly still; Electron is only synced at drag end.
 */
function resizeWindowHandle(handle, x, y, width, height, scale = 1) {
  if (!handle) return false;
  const s = Number(scale) > 0 ? Number(scale) : 1;
  const px = Number(x), py = Number(y);
  const pw = Number(width), ph = Number(height);
  if (![px, py, pw, ph].every(Number.isFinite) || pw <= 0 || ph <= 0) return false;
  return !!SetWindowPos(
    asBigInt(handle),
    0n,
    Math.round(px * s),
    Math.round(py * s),
    Math.round(pw * s),
    Math.round(ph * s),
    SWP_NOZORDER | SWP_NOACTIVATE
  );
}

function getCursorPosition() {
  const point = { x: 0, y: 0 };
  if (!GetCursorPos(point)) return null;
  return { x: point.x, y: point.y };
}

function getWindowRect(handle) {
  const rect = { left: 0, top: 0, right: 0, bottom: 0 };
  if (!GetWindowRect(asBigInt(handle), rect)) return null;
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
}

function screenDisplayFor(_bounds) {
  // Avoid requiring electron here; main.js passes the scale factor in.
  return { scaleFactor: global.__jianjiScaleFactor || 1 };
}

function setNoActivate(window, enabled) {
  const handle = toHandle(window);
  if (!handle) return false;
  const raw = GetWindowLongPtrW(handle, GWL_EXSTYLE);
  const style = BigInt.asIntN(
    64,
    typeof raw === 'bigint' ? raw : BigInt(Number(raw))
  );
  const next = enabled
    ? style | BigInt(WS_EX_NOACTIVATE)
    : style & ~BigInt(WS_EX_NOACTIVATE);
  const result = SetWindowLongPtrW(handle, GWL_EXSTYLE, next);
  const code = typeof result === 'bigint' ? result : BigInt(Number(result));
  return code !== 0n;
}

function getNoActivate(window) {
  const handle = toHandle(window);
  if (!handle) return false;
  const raw = asBigInt(GetWindowLongPtrW(handle, GWL_EXSTYLE));
  return (raw & BigInt(WS_EX_NOACTIVATE)) !== 0n;
}

/** True when `other` is above `window` in the Z-order.
 *
 * Historically exposed as `aboveMain`, where `true` means the main window is
 * correctly above the bottom-locked mini. Callers must not treat it as
 * "window is above other" when deciding whether to re-pin.
 */
function isAbove(window, other) {
  if (!window || !other || window.isDestroyed() || other.isDestroyed()) return false;
  const target = toHandle(other);
  let current = asBigInt(GetWindow(toHandle(window), GW_HWNDPREV));
  let guard = 0;
  while (current !== 0n && guard < 2000) {
    if (current === target) return true;
    current = asBigInt(GetWindow(current, GW_HWNDPREV));
    guard += 1;
  }
  return false;
}

function clearRegion(window) {
  const handle = toHandle(window);
  if (!handle) return false;
  return SetWindowRgn(handle, null, true) !== 0;
}

function setScaleFactor(value) {
  global.__jianjiScaleFactor = Number(value) || 1;
}

/**
 * Force a window out of the Windows taskbar by setting WS_EX_TOOLWINDOW.
 * Electron's skipTaskbar option is unreliable on transparent frameless
 * windows, so we set the native style directly after the window is shown.
 */
function hideFromTaskbar(window) {
  const handle = toHandle(window);
  if (!handle) return false;
  try {
    const ex = asBigInt(GetWindowLongPtrW(handle, GWL_EXSTYLE));
    if (ex & BigInt(WS_EX_TOOLWINDOW)) return true;
    SetWindowLongPtrW(handle, GWL_EXSTYLE, asBigInt(ex | BigInt(WS_EX_TOOLWINDOW)));
    return true;
  } catch (_) {
    return false;
  }
}

/** Let a helper process (the Hello window pump) steal foreground if needed. */
const AllowSetForegroundWindow = user32.func('bool AllowSetForegroundWindow(uint pid)');
function allowAnyForeground() {
  try { return !!AllowSetForegroundWindow(0xffffffff); } catch (_) { return false; }
}

module.exports = {
  allowAnyForeground,
  getCursorPosition,
  getWindowRect,
  resizeWindowHandle,
  applyRoundedRegion,
  clearRegion,
  setNoActivate,
  getNoActivate,
  isAbove,
  moveWindowHandle,
  placeAtBottom,
  restoreNormalZ,
  setScaleFactor,
  hideFromTaskbar
};
