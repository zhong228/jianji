'use strict';

/** Verifies that a due reminder fires, disables itself and writes a timeline entry. */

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
    const handlers = pending.get(message.id);
    pending.delete(message.id);
    handlers(message);
  };

  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve) => {
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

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

  const id = await evaluate(`
    (async () => {
      const at = new Date(Date.now() + 1200);
      const pad = (n) => String(n).padStart(2, '0');
      const local = at.getFullYear() + '-' + pad(at.getMonth() + 1) + '-' + pad(at.getDate())
        + 'T' + pad(at.getHours()) + ':' + pad(at.getMinutes()) + ':' + pad(at.getSeconds());
      const state = await window.jianji.getState();
      const categoryId = state.categories[0].id;
      const id = await window.jianji.addItem({
        type: 'note',
        categoryId,
        payload: { title: '提醒触发测试', content: '', checklist: [] },
        reminder: { enabled: true, at: local, repeat: 'none', calendar: 'solar' }
      });
      return id;
    })()
  `);

  await sleep(12500);

  const result = await evaluate(`
    (async () => {
      const state = await window.jianji.getState();
      const item = state.items.find((entry) => entry.id === ${JSON.stringify(id)});
      const log = state.timeline.some((entry) => entry.action === 'reminder' && entry.itemId === ${JSON.stringify(id)});
      return { disabled: item && item.reminder.enabled === false, logged: log };
    })()
  `);

  const ok = result.disabled === true && result.logged === true;
  console.log(`${ok ? 'PASS' : 'FAIL'}  reminder fired: ${JSON.stringify(result)}`);
  if (!ok) process.exitCode = 1;
  ws.close();
}

main().catch((error) => {
  console.error('reminder test failed:', error);
  process.exitCode = 1;
});
