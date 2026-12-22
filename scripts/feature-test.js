'use strict';

/** Regression test for the v1.1 feature set. */

const PORT = process.env.JIANJI_CDP_PORT || '9240';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const target = targets.find((entry) => entry.type === 'page' && entry.url.includes('index.html'));
  if (!target) throw new Error('main window target not found');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    pending.get(message.id)(message);
    pending.delete(message.id);
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (result.result.exceptionDetails) {
      throw new Error(
        result.result.exceptionDetails.exception?.description ||
          result.result.exceptionDetails.text
      );
    }
    return result.result.result.value;
  }

  const lines = [];
  const check = (name, ok, detail = '') => {
    lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ': ' + detail : ''}`);
    if (!ok) process.exitCode = 1;
  };

  await evaluate('window.jianji.showWindow();');

  const holiday = await evaluate(`
    window.jianji.calendarMonth(2026, 10).then((info) => ({
      off: info.summary.offDays,
      makeup: info.summary.makeupDays,
      day1: info.days[1].holiday,
      day10: info.days[10].holiday,
      supported: info.summary.supported
    }))
  `);
  check('holiday data from official schedule', holiday.off === 7 && holiday.makeup === 1 && holiday.day1.work === false && holiday.day10.work === true, JSON.stringify(holiday));

  const badges = await evaluate(`
    (async () => {
      document.querySelector('[data-view="calendar"]').click();
      await new Promise((resolve) => setTimeout(resolve, 400));
      document.getElementById('calendar-today').click();
      await new Promise((resolve) => setTimeout(resolve, 300));
      // October has the official National Day schedule. Navigate there
      // explicitly instead of assuming "today - 1 month" is October.
      for (let i = 0; i < 12; i += 1) {
        const label = document.getElementById('calendar-month').textContent;
        if (label.includes('10月')) break;
        document.getElementById('calendar-prev').click();
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
      return {
        holiday: document.querySelectorAll('.day-badge.holiday').length,
        makeup: document.querySelectorAll('.day-badge.makeup').length,
        summary: document.getElementById('calendar-summary').textContent
      };
    })()
  `);
  check('calendar shows holiday badges', badges.holiday >= 7 && badges.makeup >= 1, JSON.stringify(badges));

  const overlay = await evaluate(`
    (async () => {
      document.querySelector('[data-view="all"]').click();
      const main = document.querySelector('.main-area');
      const before = main.getBoundingClientRect().width;
      document.getElementById('new-item').click();
      await new Promise((resolve) => setTimeout(resolve, 300));
      const panel = document.getElementById('editor-panel');
      const after = main.getBoundingClientRect().width;
      const position = getComputedStyle(panel).position;
      document.getElementById('editor-close').click();
      return { before, after, position, openWasAbsolute: position === 'absolute' && before === after };
    })()
  `);
  check('editor no longer squeezes main area', overlay.openWasAbsolute, JSON.stringify(overlay));

  const shortcut = await evaluate(`
    (async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const opened = document.getElementById('editor-panel').classList.contains('open');
      document.getElementById('editor-close').click();
      return opened;
    })()
  `);
  check('Ctrl+N shortcut', shortcut === true);

  const deleted = await evaluate(`
    (async () => {
      const name = '删除测试分类';
      document.getElementById('add-category').click();
      document.getElementById('cat-name').value = name;
      document.querySelector('[data-confirm]').click();
      await new Promise((resolve) => setTimeout(resolve, 500));
      const node = Array.from(document.querySelectorAll('.category-item'))
        .find((item) => item.textContent.includes(name));
      if (!node) return { created: false };
      node.querySelector('[data-edit]').click();
      await new Promise((resolve) => setTimeout(resolve, 150));
      document.querySelector('[data-delete]').click();
      await new Promise((resolve) => setTimeout(resolve, 150));
      document.querySelector('.modal [data-confirm]').click();
      await new Promise((resolve) => setTimeout(resolve, 500));
      const stillThere = Array.from(document.querySelectorAll('.category-item'))
        .some((item) => item.textContent.includes(name));
      return { created: true, stillThere };
    })()
  `);
  check('category can be deleted', deleted.created && !deleted.stillThere, JSON.stringify(deleted));

  const mini = await evaluate(`
    (async () => {
      await window.jianji.setMiniMode('normal');
      await window.jianji.setMiniOpacity(100);
      // Make sure the mini window starts closed, then open it fresh so the
      // ready-to-show handlers have run before we inspect its state.
      const before = await window.jianji.getMiniInfo();
      if (before.windowPresent) {
        await window.jianji.toggleMini();
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      await window.jianji.toggleMini();
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const miniInfo = await window.jianji.getMiniInfo();
      const top = await window.jianji.setMiniMode('top');
      const conflict = await window.jianji.setMiniMode('bottom');
      await window.jianji.setMiniMode('top');
      const bottom = await window.jianji.setMiniMode('bottom');
      await window.jianji.setMiniOpacity(65);
      const afterBottom = await window.jianji.getMiniInfo();
      const state = await window.jianji.getState();
      return {
        top: top.mode,
        conflictOk: conflict.ok,
        conflictError: conflict.error,
        bottom: bottom.mode,
        mode: state.settings.miniMode,
        locked: state.settings.miniLocked,
        opacity: state.settings.miniOpacity,
        shapeApplied: miniInfo.shapeApplied,
        mainShapeApplied: miniInfo.mainShapeApplied,
        detail: miniInfo.detail,
        calls: miniInfo.calls,
        windowPresent: miniInfo.windowPresent,
        windowDestroyed: miniInfo.windowDestroyed,
        alwaysOnTop: afterBottom.alwaysOnTop,
        noActivate: afterBottom.noActivate,
        aboveMain: afterBottom.aboveMain,
        bottomGuard: afterBottom.bottomGuard
      };
    })()
  `);
  const allTargets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const miniTarget = allTargets.find((entry) => entry.type === 'page' && entry.url.includes('mini.html'));
  if (!miniTarget) throw new Error('mini window target not found');
  const miniWs = new WebSocket(miniTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { miniWs.onopen = resolve; miniWs.onerror = reject; });
  let miniId = 1;
  const miniPending = new Map();
  miniWs.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !miniPending.has(message.id)) return;
    miniPending.get(message.id)(message);
    miniPending.delete(message.id);
  };
  const miniSend = (method, params = {}) => new Promise((resolve) => {
    const id = miniId++;
    miniPending.set(id, resolve);
    miniWs.send(JSON.stringify({ id, method, params }));
  });
  const layers = await miniSend('Runtime.evaluate', {
    expression: `(() => {
      const before = getComputedStyle(document.body, '::before');
      const after = getComputedStyle(document.body, '::after');
      const shell = getComputedStyle(document.querySelector('.mini-shell'));
      return {
        bodyBg: getComputedStyle(document.body).backgroundColor,
        htmlBg: getComputedStyle(document.documentElement).backgroundColor,
        beforeDisplay: before.display,
        beforeContent: before.content,
        afterDisplay: after.display,
        afterContent: after.content,
        shellRadius: shell.borderRadius,
        shellShadow: shell.boxShadow
      };
    })()`,
    returnByValue: true
  });
  const layerInfo = layers.result.result.value;
  await miniSend('Input.dispatchMouseEvent', { type: 'mousePressed', x: 120, y: 240, button: 'left', clickCount: 1 });
  await miniSend('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 120, y: 240, button: 'left', clickCount: 1 });
  await sleep(400);
  const afterClick = await evaluate('window.jianji.getMiniInfo()');
  miniWs.close();
  await evaluate('window.jianji.toggleMini()');

  check('mini top mode', mini.top === 'top', JSON.stringify(mini));
  check('mini modes mutually exclusive', mini.conflictOk === false && /置顶/.test(mini.conflictError || ''), JSON.stringify(mini));
  check('mini bottom lock and opacity', mini.bottom === 'bottom' && mini.mode === 'bottom' && mini.locked === true && mini.opacity === 65 && mini.alwaysOnTop === false, JSON.stringify(mini));
  check('mini rounded corners without native shadow', mini.shapeApplied === false && mini.detail === 'transparent-css', JSON.stringify(mini));
  check('main window rounded corners applied', mini.mainShapeApplied === false && mini.detail === 'transparent-css', JSON.stringify(mini));
  check('locked mini stays below main window', mini.noActivate === true && mini.aboveMain === true, JSON.stringify({ before: mini, afterClick }));
  check('clicking locked mini does not raise it', afterClick.aboveMain === true, JSON.stringify({ before: mini, afterClick }));
  check('bottom guard active while locked', mini.bottomGuard === true && afterClick.bottomGuard === true, JSON.stringify({ before: mini, afterClick }));
  check('mini page has no leaking decorative layer',
    layerInfo.beforeDisplay === 'none' && layerInfo.beforeContent === 'none' &&
    layerInfo.afterDisplay === 'none' && layerInfo.afterContent === 'none' &&
    layerInfo.shellRadius === '16px' && layerInfo.shellShadow === 'none' &&
    /rgba\(0, 0, 0, 0\)|transparent/.test(layerInfo.bodyBg),
    JSON.stringify(layerInfo));

  console.log(lines.join('\n'));
  ws.close();
}

main().catch((error) => {
  console.error('feature test failed:', error);
  process.exitCode = 1;
});
