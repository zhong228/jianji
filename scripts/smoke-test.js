'use strict';

/** Minimal CDP smoke test for the running app (requires --remote-debugging-port=9222). */

const PORT = process.env.JIANJI_CDP_PORT || '9222';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const target = targets.find(
    (entry) => entry.type === 'page' && entry.url.includes('index.html')
  );
  if (!target) throw new Error('main window target not found');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let nextId = 1;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  };

  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (result.exceptionDetails) {
      const detail =
        result.exceptionDetails.exception &&
        result.exceptionDetails.exception.description;
      throw new Error(detail || result.exceptionDetails.text || 'evaluation failed');
    }
    return result.result.value;
  }

  const results = [];
  function check(name, value, expected) {
    const ok = expected === undefined ? !!value : value === expected;
    results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${JSON.stringify(value)}`);
    if (!ok) process.exitCode = 1;
  }

  // "全部内容" is the full archive: both pending and completed seeded items
  // are visible in one list.
  check('initial cards', await evaluate(`document.querySelectorAll('.note-card').length`), 5);
  check('all view shows both scopes', await evaluate(`
    ({ pending: document.querySelectorAll('.chip.status.pending').length,
       done: document.querySelectorAll('.chip.status.done').length })
  `).then((value) => `${value.pending}/${value.done}`), '4/1');
  check('new button opens editor', await evaluate(`
    document.getElementById('new-item').click();
    document.getElementById('editor-panel').classList.contains('open');
  `), true);
  check('editor todo toggle', await evaluate(`
    document.querySelector('#editor-type button[data-type="todo"]').click();
    document.getElementById('checklist-block').classList.contains('hidden') === false;
  `), true);
  await evaluate(`
    document.getElementById('field-title').value = '冒烟测试待办';
    document.getElementById('field-content').value = '由自动测试创建';
    document.getElementById('editor-save').click();
  `);
  await sleep(700);
  check('after save cards', await evaluate(`document.querySelectorAll('.note-card').length`), 6);

  check('calendar view', await evaluate(`
    (async () => {
      document.querySelector('[data-view="calendar"]').click();
      await new Promise((resolve) => setTimeout(resolve, 400));
      return document.querySelectorAll('.day-cell').length > 27;
    })()
  `), true);
  check('timeline view', await evaluate(`
    document.querySelector('[data-view="timeline"]').click();
    document.querySelectorAll('.timeline-row').length >= 4;
  `), true);
  check('search filter', await evaluate(`
    document.querySelector('[data-view="all"]').click();
    var input = document.getElementById('search-input');
    input.value = '会议纪要';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelectorAll('.note-card').length;
  `), 1);
  await evaluate(`
    var input = document.getElementById('search-input');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  `);

  await evaluate(`
    document.getElementById('add-category').click();
    document.getElementById('cat-name').value = '私密测试';
    document.getElementById('cat-private').checked = true;
    document.getElementById('cat-private').dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('cat-password').value = '1234';
    document.querySelector('[data-confirm]').click();
  `);
  await sleep(700);
  const privateId = await evaluate(`
    (async () => {
      const state = await window.jianji.getState();
      const found = state.categories.find((item) => item.private);
      return found ? found.id : null;
    })()
  `);
  check('private category created', !!privateId, true);

  check('lock hides category', await evaluate(`
    (async () => {
      await window.jianji.lockCategory(${JSON.stringify(privateId)});
      const state = await window.jianji.getState();
      return state.categories.find((item) => item.id === ${JSON.stringify(privateId)}).locked;
    })()
  `), true);
  check('wrong password rejected', await evaluate(`
    window.jianji.unlockCategory(${JSON.stringify(privateId)}, 'wrong')
      .then((result) => result.ok === false)
  `), true);
  check('correct password unlocks', await evaluate(`
    window.jianji.unlockCategory(${JSON.stringify(privateId)}, '1234')
      .then((result) => result.ok === true)
  `), true);

  check('private item hidden when locked', await evaluate(`
    (async () => {
      const categoryId = ${JSON.stringify(privateId)};
      await window.jianji.addItem({
        type: 'note',
        categoryId,
        payload: { title: '私密内容', content: '不该在锁定时出现', checklist: [] },
        reminder: { enabled: false }
      });
      await window.jianji.lockCategory(categoryId);
      const state = await window.jianji.getState();
      return state.items.every((item) => item.title !== '私密内容');
    })()
  `), true);
  check('private item visible when unlocked', await evaluate(`
    (async () => {
      const categoryId = ${JSON.stringify(privateId)};
      await window.jianji.unlockCategory(categoryId, '1234');
      const state = await window.jianji.getState();
      return state.items.some((item) => item.title === '私密内容');
    })()
  `), true);

  check('lunar lookup', await evaluate(`
    window.jianji.lunarInfo('2026-11-23').then((info) => info && info.text)
  `), '农历十月十五');
  check('reminder preview', await evaluate(`
    window.jianji.previewReminder({
      enabled: true,
      at: '2027-01-01T09:00:00',
      repeat: 'daily'
    }).then((text) => typeof text === 'string' && text.length > 0)
  `), true);

  console.log(results.join('\n'));
  ws.close();
}

main().catch((error) => {
  console.error('smoke test failed:', error);
  process.exitCode = 1;
});
