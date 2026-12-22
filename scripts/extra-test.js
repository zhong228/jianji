'use strict';

/** Tests: lunar calendar labels, custom data location, and close-to-tray behavior. */

const fs = require('fs');
const path = require('path');

const PORT = process.env.JIANJI_CDP_PORT || '9232';
const CUSTOM = path.resolve(__dirname, '../.custom-data/jianji-data.json');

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
    pending.get(message.id)(message);
    pending.delete(message.id);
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

  const lines = [];
  function check(name, ok, detail = '') {
    lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ': ' + detail : ''}`);
    if (!ok) process.exitCode = 1;
  }

  const lunar = await evaluate(`
    (async () => {
      document.querySelector('[data-view="calendar"]').click();
      await new Promise((resolve) => setTimeout(resolve, 500));
      const nodes = Array.from(document.querySelectorAll('.day-lunar'));
      return {
        count: nodes.length,
        hasFestival: nodes.some((node) => node.classList.contains('festival')),
        sample: nodes.map((node) => node.textContent.trim()).slice(0, 5)
      };
    })()
  `);
  check('calendar lunar labels', lunar.count >= 28, JSON.stringify(lunar));

  if (fs.existsSync(CUSTOM)) fs.unlinkSync(CUSTOM);
  const customPath = await evaluate(`
    window.jianji.setDataLocation(${JSON.stringify(CUSTOM)})
  `);
  check('custom data location applied', customPath === CUSTOM.replace(/\\/g, '\\\\') || customPath === CUSTOM, String(customPath));
  await sleep(400);
  check('custom data file created', fs.existsSync(CUSTOM), CUSTOM);
  const reported = await evaluate(`
    window.jianji.getState().then((state) => state.settings.dataPath)
  `);
  check('settings shows custom path', reported === customPath, String(reported));

  const defaultPath = await evaluate('window.jianji.getDefaultDataPath()');
  const restored = await evaluate('window.jianji.resetDataLocation()');
  check('data location restored', restored === defaultPath, String(restored));

  await evaluate('window.jianji.closeWindow()');
  await sleep(600);
  const stillRunning = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const visible = await evaluate('document.visibilityState');
  check('close hides instead of quitting', stillRunning.length > 0 && visible === 'hidden', `visibility=${visible}`);

  console.log(lines.join('\n'));
  ws.close();
}

main().catch((error) => {
  console.error('extra test failed:', error);
  process.exitCode = 1;
});
