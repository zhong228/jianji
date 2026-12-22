'use strict';

/**
 * Edge-snap collapse for the mini windows (like 敬业签 / NoteX).
 *
 * Drag a window close to any screen edge (left / right / top / bottom) and it
 * slides into that edge, leaving a slim handle. Hover THAT handle and only
 * that window slides out; move the pointer away and it slides back in.
 *
 * Key design choices:
 *  - Hit testing uses WindowFromPoint on the window's real HWND, so several
 *    windows snapped to the same edge do not all pop out together.
 *  - Fold/unfold animate through setBounds over ~180ms for a smooth glide.
 *  - Folding starts from 'moved' (a real drag), never from the hover poll.
 *  - setBounds() itself fires 'moved', so those events are ignored while an
 *    animation is in progress.
 */

const koffi = require('koffi');
const { screen } = require('electron');
const nativeWindow = require('./native-window');

const user32 = koffi.load('user32.dll');
const POINT = koffi.struct('POINT', { x: 'int32', y: 'int32' });
const windowFromPoint = user32.func('void* WindowFromPoint(POINT)');
const getAncestor = user32.func('void* GetAncestor(void*, uint)');

const GA_ROOT = 2;
const HANDLE = 10;          // pixels left visible when collapsed (all edges)
const BOTTOM_HANDLE = 10;   // kept explicit for the bottom-edge snap
const bottomHandle = () => BOTTOM_HANDLE;
const SNAP_DISTANCE = 40;   // how close to an edge triggers collapse
const HOVER_PAD = 12;       // hover tolerance along the edge -> ~18px hot strip
const CROSS_PAD = 24;       // tolerance on the other axis (window extent + ends)
const COOLDOWN_MS = 200;    // small buffer after the glide finishes
const RE_FOLD_DELAY = 900;  // ms after pointer leaves before folding back
const ANIM_MS = 180;        // shorter glide feels more immediate and drops fewer frames
const ANIM_STEP = 8;        // drive ~120fps candidates; Windows paints at display rate
const TICK_MS = 70;         // hover poll interval
const animNow = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

const folded = new Map();

function cursorPoint() {
  // Use Electron's screen API: it returns coordinates in the same DPI-aware
  // logical space as BrowserWindow.getBounds(). Raw GetCursorPos returns
  // physical pixels, which misaligns the hover hot zone on scaled displays
  // (e.g. 125% DPI) - the window would pop out in the wrong place.
  try {
    const p = screen.getCursorScreenPoint();
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) return { x: p.x, y: p.y };
  } catch (_) { /* ignore */ }
  return null;
}

/** HWND under the pointer (root window), or null. */
function windowUnderPointer(point) {
  if (!point) return null;
  try {
    // windowFromPoint is a raw Win32 call and wants physical pixels. Convert
    // the logical point using the display's scale factor.
    const display = screen.getDisplayNearestPoint({ x: point.x, y: point.y });
    const scale = display && display.scaleFactor > 0 ? display.scaleFactor : 1;
    const raw = windowFromPoint({
      x: Math.round(point.x * scale),
      y: Math.round(point.y * scale)
    });
    if (!raw) return null;
    return getAncestor(raw, GA_ROOT);
  } catch (_) {
    return null;
  }
}

function nearestEdge(bounds, area) {
  const edges = [
    { side: 'left', dist: Math.abs(bounds.x - area.x) },
    { side: 'right', dist: Math.abs((bounds.x + bounds.width) - (area.x + area.width)) },
    { side: 'top', dist: Math.abs(bounds.y - area.y) },
    {
      side: 'bottom',
      dist: Math.abs((bounds.y + bounds.height) - (area.y + area.height))
    }
  ];
  edges.sort((a, b) => a.dist - b.dist);
  return edges[0].dist <= SNAP_DISTANCE ? edges[0].side : null;
}

function attachEdgeSnap(win, getWorkArea, persist = null) {
  if (!win || win.isDestroyed()) return () => {};
  const id = win.id;
  let collapsed = false;
  let snappedSide = null;
  let collapsedSide = null;
  let timer = null;
  let animTimer = null;
  let cooldownUntil = 0;
  let wasOnHandle = false;
  let leftHandleAt = 0;
  let animating = false;
  let holdExpandedUntil = 0;
  let hoverPausedUntil = 0;

  // Electron/Windows transparent frameless windows gain ~1-2px of width on
  // every setPosition call (DPI border compensation). Pin a canonical size
  // in SIZE and use it everywhere - never getBounds().width for layout math,
  // or the window grows a little each snap cycle. SIZE is refreshed from the
  // real content size at each fold, so a user-resized window (the primary
  // mini allows resizing) is respected instead of being forced back.
  const SIZE = { w: 340, h: 420 };
  const refreshSize = () => {
    const s = win.getContentSize();
    if (!s || !Number.isFinite(s[0]) || !Number.isFinite(s[1]) || s[0] <= 0 || s[1] <= 0) return;
    // Only accept a *significant* change (a real user/program resize). Small
    // 1-2px differences are DPI compensation drift and must be ignored,
    // otherwise each snap cycle would grow the window again.
    if (Math.abs(s[0] - SIZE.w) > 6 || Math.abs(s[1] - SIZE.h) > 6) {
      SIZE.w = s[0];
      SIZE.h = s[1];
    }
  };
  refreshSize();

  const workArea = () => {
    try {
      const area = getWorkArea ? getWorkArea() : null;
      if (area && typeof area.x === 'number' && typeof area.width === 'number') return area;
    } catch (_) { /* ignore */ }
    return { x: 0, y: 0, width: 1920, height: 1080 };
  };

  const myHandle = () => {
    try {
      const buf = win.getNativeWindowHandle();
      return buf && buf.length ? buf.readBigUInt64LE(0) : null;
    } catch (_) {
      return null;
    }
  };

  /** True only when the pointer is over THIS window's visible handle. */
  const pointerOnMe = () => {
    const point = cursorPoint();
    if (!point) return false;
    const bounds = win.getBounds();
    const area = workArea();

    // When collapsed, react to a comfortable strip at the edge (~18px) but
    // keep the other axis bound to the window's actual extent, so it never
    // pops out while the pointer is far from that window.
    if (collapsed) {
      const side = collapsedSide;
      if (side === 'left') {
        return point.x >= area.x && point.x <= area.x + HANDLE + HOVER_PAD &&
          point.y >= bounds.y - CROSS_PAD && point.y <= bounds.y + bounds.height + CROSS_PAD;
      }
      if (side === 'right') {
        const edge = area.x + area.width;
        return point.x >= edge - HANDLE - HOVER_PAD && point.x <= edge &&
          point.y >= bounds.y - CROSS_PAD && point.y <= bounds.y + bounds.height + CROSS_PAD;
      }
      if (side === 'top') {
        return point.y >= area.y && point.y <= area.y + HANDLE + HOVER_PAD &&
          point.x >= bounds.x - CROSS_PAD && point.x <= bounds.x + bounds.width + CROSS_PAD;
      }
      const edge = area.y + area.height;
      return point.y >= edge - bottomHandle() - HOVER_PAD && point.y <= edge &&
        point.x >= bounds.x - CROSS_PAD && point.x <= bounds.x + bounds.width + CROSS_PAD;
    }

    // Expanded: the whole window counts. Also keep the edge strip hot for
    // the snapped side: after unfold the pointer often sits on the border
    // where the transparent HWND hit test briefly fails, which used to start
    // a fold -> hover -> unfold loop (visible flicker).
    const side = snappedSide;
    if (side === 'left' && point.x >= area.x && point.x <= area.x + HANDLE + HOVER_PAD &&
      point.y >= bounds.y - CROSS_PAD && point.y <= bounds.y + bounds.height + CROSS_PAD) return true;
    if (side === 'right' && point.x >= area.x + area.width - HANDLE - HOVER_PAD && point.x <= area.x + area.width &&
      point.y >= bounds.y - CROSS_PAD && point.y <= bounds.y + bounds.height + CROSS_PAD) return true;
    if (side === 'top' && point.y >= area.y && point.y <= area.y + HANDLE + HOVER_PAD &&
      point.x >= bounds.x - CROSS_PAD && point.x <= bounds.x + bounds.width + CROSS_PAD) return true;
    if (side === 'bottom' && point.y >= area.y + area.height - bottomHandle() - HOVER_PAD && point.y <= area.y + area.height &&
      point.x >= bounds.x - CROSS_PAD && point.x <= bounds.x + bounds.width + CROSS_PAD) return true;
    const hwnd = windowUnderPointer(point);
    const mine = myHandle();
    if (hwnd && mine && hwnd === mine) return true;
    const pad = 6;
    return point.x >= bounds.x - pad && point.x <= bounds.x + bounds.width + pad &&
      point.y >= bounds.y - pad && point.y <= bounds.y + bounds.height + pad;
  };

  /** Smoothly move the window from its current position to the target.
   *
   *  The old version called setBounds() + setContentSize() on every frame.
   *  Each is a synchronous IPC round trip and each re-runs Windows DPI border
   *  compensation on a transparent frameless window, so a 240ms glide often
   *  rendered only a handful of frames. Now the size is pinned once via
   *  Electron at the start, the intermediate frames are raw SetWindowPos
   *  moves (one cheap Win32 call, no resize, no z-order change), and Electron
   *  is used again only on the final frame to sync its internal bounds cache.
   */
  const glideTo = (target, done) => {
    if (animTimer) clearTimeout(animTimer);
    const pos = win.getPosition();
    const from = {
      x: Number.isFinite(pos && pos[0]) ? pos[0] : target.x,
      y: Number.isFinite(pos && pos[1]) ? pos[1] : target.y
    };
    const to = {
      x: Number.isFinite(target.x) ? target.x : from.x,
      y: Number.isFinite(target.y) ? target.y : from.y
    };
    // Pin the canonical size once. Re-reading getSize() mid-flight would
    // inherit the DPI padding drift.
    const w = SIZE.w;
    const h = SIZE.h;
    const t0 = animNow();
    let lastX = Math.round(from.x);
    let lastY = Math.round(from.y);
    animating = true;
    global.__jianjiSnapAnimatingUntil = Date.now() + ANIM_MS + 60;
    try {
      win.setBounds({ x: from.x, y: from.y, width: w, height: h });
      win.setContentSize(w, h);
    } catch (_) { /* ignore transient window errors */ }

    // SetWindowPos works in physical pixels; Electron bounds are logical DIPs.
    // Resolve the scale once from the starting display.
    let scale = 1;
    try {
      const display = screen.getDisplayNearestPoint(from);
      if (display && display.scaleFactor > 0) scale = display.scaleFactor;
    } catch (_) { /* ignore */ }
    const handle = myHandle();

    const frame = () => {
      if (win.isDestroyed()) {
        animTimer = null;
        animating = false;
        global.__jianjiSnapAnimatingUntil = 0;
        return;
      }
      const t = Math.min(1, (animNow() - t0) / ANIM_MS);
      const e = 1 - Math.pow(1 - t, 3); // easeOutCubic
      const x = Math.round(from.x + (to.x - from.x) * e);
      const y = Math.round(from.y + (to.y - from.y) * e);
      if (x !== lastX || y !== lastY || t >= 1) {
        lastX = x;
        lastY = y;
        let moved = false;
        if (handle) {
          try { moved = nativeWindow.moveWindowHandle(handle, x, y, scale, true); } catch (_) { /* ignore */ }
        }
        if (!moved) {
          // Fallback if the native handle is unavailable (non-Windows / tests).
          try { win.setBounds({ x, y, width: w, height: h }); } catch (_) { /* ignore */ }
        }
      }
      if (t >= 1) {
        animTimer = null;
        animating = false;
        global.__jianjiSnapAnimatingUntil = 0;
        // Flush any queued async moves before Electron syncs its bounds cache.
        if (handle) {
          try { nativeWindow.moveWindowHandle(handle, to.x, to.y, scale, false); } catch (_) { /* ignore */ }
        }
        // Electron caches bounds internally; a native move does not update it.
        // Land through Electron once so later getBounds()/drag/snap math uses
        // the real position, and correct any DPI padding in the same call.
        try {
          win.setBounds({ x: to.x, y: to.y, width: w, height: h });
          win.setContentSize(w, h);
        } catch (_) { /* ignore */ }
        if (done) done();
        return;
      }
      animTimer = setTimeout(frame, ANIM_STEP);
    };
    animTimer = setTimeout(frame, 0);
  };

  const fold = (side) => {
    if (collapsed || win.isDestroyed()) return;
    // Re-read the real size each time so windows the user resized (primary
    // mini) keep their size across snap cycles.
    refreshSize();
    const pos = win.getPosition();
    const area = workArea();
    const from = {
      x: Number.isFinite(pos && pos[0]) ? pos[0] : area.x,
      y: Number.isFinite(pos && pos[1]) ? pos[1] : area.y
    };
    const target = { x: from.x, y: from.y };
    if (side === 'left') target.x = area.x - SIZE.w + HANDLE;
    else if (side === 'right') target.x = area.x + area.width - HANDLE;
    else if (side === 'top') target.y = area.y - SIZE.h + HANDLE;
    else target.y = area.y + area.height - bottomHandle();

    folded.set(id, from);
    collapsed = true;
    collapsedSide = side;
    snappedSide = side;
    holdExpandedUntil = 0;
    cooldownUntil = Date.now() + ANIM_MS + COOLDOWN_MS;
    wasOnHandle = false;
    leftHandleAt = 0;
    glideTo(target);
    // Persist the expanded position + edge, not the folded (off-screen) one.
    if (persist && persist.save) {
      try { persist.save({ side, expanded: { ...from } }); } catch (_) { /* ignore */ }
    }
    try { win.webContents.send('edge-snap:changed', side); } catch (_) { /* ignore */ }
  };

  const unfold = () => {
    if (!collapsed || win.isDestroyed()) return;
    const saved = folded.get(id);
    const posNow = win.getPosition();
    const bounds = {
      x: saved && Number.isFinite(saved.x) ? saved.x : (Number.isFinite(posNow[0]) ? posNow[0] : 0),
      y: saved && Number.isFinite(saved.y) ? saved.y : (Number.isFinite(posNow[1]) ? posNow[1] : 0)
    };
    collapsed = false;
    collapsedSide = null;
    holdExpandedUntil = Date.now() + ANIM_MS + 900;
    cooldownUntil = Date.now() + ANIM_MS + 200;
    wasOnHandle = true;
    leftHandleAt = 0;
    glideTo(bounds);
    if (persist && persist.save) {
      try { persist.save({ side: null, expanded: { ...bounds } }); } catch (_) { /* ignore */ }
    }
    try { win.webContents.send('edge-snap:changed', null); } catch (_) { /* ignore */ }
  };

  const onMoved = () => {
    if (win.isDestroyed() || animating) return;
    // The final Electron setBounds that syncs a glide also fires 'moved'.
    // Ignore it briefly so an unfold is not immediately undone by a re-fold.
    if (Date.now() < holdExpandedUntil) return;
    const bounds = win.getBounds();
    const area = workArea();
    if (collapsed) {
      // Pulled out of the edge by the user - leave snap mode entirely.
      const stillAtEdge = collapsedSide === 'left' ? bounds.x <= area.x + SNAP_DISTANCE
        : collapsedSide === 'right' ? (bounds.x + bounds.width) >= area.x + area.width - SNAP_DISTANCE
        : collapsedSide === 'top' ? bounds.y <= area.y + SNAP_DISTANCE
        : (bounds.y + bounds.height) >= area.y + area.height - SNAP_DISTANCE;
      if (!stillAtEdge) {
        collapsed = false;
        collapsedSide = null;
        snappedSide = null;
        folded.delete(id);
        if (persist && persist.save) {
          try { persist.save(null); } catch (_) { /* ignore */ }
        }
      }
      return;
    }
    const side = nearestEdge(bounds, area);
    if (side) fold(side);
    else snappedSide = null;
  };

  const tick = () => {
    if (win.isDestroyed()) { detach(); return; }
    if (!snappedSide || animating) return;
    // Main-window show/focus briefly changes Z-order and hit testing. A hover
    // decision made in that instant can fold/unfold the handle and look like
    // a flicker, so keep the last state until the transition settles.
    if (Date.now() < hoverPausedUntil) {
      wasOnHandle = pointerOnMe();
      leftHandleAt = 0;
      return;
    }
    const onMe = pointerOnMe();
    const now = Date.now();

    // Cooldown right after a fold: remember whether the pointer is still on
    // the handle. If it is, we wait for it to leave and come back; if the
    // drag ended away from the edge, the very next hover can expand.
    if (now < cooldownUntil) {
      wasOnHandle = onMe;
      if (!onMe) leftHandleAt = now;
      return;
    }

    if (collapsed) {
      // Expand whenever the pointer is on this window's handle. No fiddly
      // "leave and re-enter" requirement: if the drag ended away from the
      // edge it expands on the first hover; if it ended on the edge the
      // cooldown's wasOnHandle gate still requires a fresh entry.
      if (onMe && !wasOnHandle) unfold();
    } else {
      // Keep the just-unfolded window stable while the pointer settles.
      if (now < holdExpandedUntil) {
        leftHandleAt = 0;
        wasOnHandle = onMe;
        return;
      }
      // Expanded: fold back shortly after the pointer leaves this window.
      if (!onMe) {
        if (!leftHandleAt) leftHandleAt = now;
        if (now - leftHandleAt >= RE_FOLD_DELAY) fold(snappedSide);
      } else {
        leftHandleAt = 0;
      }
    }
    wasOnHandle = onMe;
  };

  // Restore a snapped window on startup. Place it at the saved expanded
  // position first, then fold instantly to the saved edge (no animation) so
  // it reappears exactly where the user left it before shutdown.
  const restore = () => {
    if (!persist || !persist.load) return;
    let saved = null;
    try { saved = persist.load(); } catch (_) { return; }
    if (!saved || !saved.side || !saved.expanded) return;
    const e = saved.expanded;
    if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) return;
    const area = workArea();
    SIZE.w = win.getBounds().width || SIZE.w;
    SIZE.h = win.getBounds().height || SIZE.h;
    const from = { x: e.x, y: e.y };
    const target = { x: from.x, y: from.y };
    if (saved.side === 'left') target.x = area.x - SIZE.w + HANDLE;
    else if (saved.side === 'right') target.x = area.x + area.width - HANDLE;
    else if (saved.side === 'top') target.y = area.y - SIZE.h + HANDLE;
    else target.y = area.y + area.height - bottomHandle();
    collapsed = true;
    collapsedSide = saved.side;
    snappedSide = saved.side;
    folded.set(id, from);
    cooldownUntil = Date.now() + ANIM_MS + COOLDOWN_MS;
    wasOnHandle = true;
    leftHandleAt = 0;
    try {
      win.setBounds({ x: target.x, y: target.y, width: SIZE.w, height: SIZE.h });
    } catch (_) { /* ignore transient window errors */ }
    setTimeout(() => {
      try { win.webContents.send('edge-snap:changed', saved.side); } catch (_) { /* ignore */ }
    }, 300);
  };
  restore();

  win.on('moved', onMoved);
  timer = setInterval(tick, TICK_MS);

  function detach() {
    if (timer) { clearInterval(timer); timer = null; }
    if (animTimer) { clearTimeout(animTimer); animTimer = null; }
    animating = false;
    global.__jianjiSnapAnimatingUntil = 0;
    folded.delete(id);
  }
  win.once('closed', detach);
  // Expose a controller so the app can tell edge-snap about programmatic
  // resizes (e.g. changing miniWidth/miniHeight in settings). Without this the
  // closure keeps the old SIZE and the next unfold animates back to it.
  return {
    detach,
    refreshSize,
    setSize(width, height) {
      if (Number.isFinite(width) && width > 0) SIZE.w = Math.round(width);
      if (Number.isFinite(height) && height > 0) SIZE.h = Math.round(height);
    },
    getSize: () => ({ w: SIZE.w, h: SIZE.h }),
    getSide: () => collapsedSide,
    pauseHover(ms = 650) {
      hoverPausedUntil = Math.max(hoverPausedUntil, Date.now() + ms);
    }
  };
}

module.exports = {
  cursorPoint, attachEdgeSnap, HANDLE, SNAP_DISTANCE, nearestEdge, windowUnderPointer
};
