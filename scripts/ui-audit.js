'use strict';

/** Capture key UI states for visual audit. Requires CDP on port 9222. */

const fs = require('fs');
const path = require('path');
const PORT = process.env.JIANJI_CDP_PORT || '9222';
const OUT = path.join(__dirname, '..', '.ui-audit');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 1;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !pending.has(message.id)) return;
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const n = id++;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const screenshot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false, fromSurface: true });
    fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(result.data, 'base64'));
    console.log(`captured ${name}.png`);
  };
  return { ws, send, evaluate, screenshot };
}

const clean = `
  (() => {
    document.querySelectorAll('#modal-root > *').forEach(node => node.remove());
    const palette = document.getElementById('command-palette');
    if (palette) palette.classList.add('hidden');
    const editor = document.getElementById('editor-panel');
    if (editor) { editor.classList.remove('open'); editor.setAttribute('aria-hidden', 'true'); }
  })()
`;

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const mainTarget = targets.find((entry) => entry.type === 'page' && entry.url.includes('index.html'));
  if (!mainTarget) throw new Error('main target not found');
  const main = await connect(mainTarget);
  await main.send('Page.enable');
  await sleep(800);

  const states = [
    ['01-all', "window.JianjiApp.switchView('all')"],
    ['02-today', "window.JianjiApp.switchView('today')"],
    ['03-notes', "window.JianjiApp.switchView('notes')"],
    ['04-calendar-month', "window.JianjiApp.switchView('calendar'); document.querySelector('[data-calendar-mode] button[data-value=\"month\"]')?.click()"],
    ['05-calendar-week', "window.JianjiApp.switchView('calendar'); document.querySelector('[data-calendar-mode] button[data-value=\"week\"]')?.click()"],
    ['06-calendar-day', "window.JianjiApp.switchView('calendar'); document.querySelector('[data-calendar-mode] button[data-value=\"day\"]')?.click()"],
    ['07-timeline', "window.JianjiApp.switchView('timeline')"],
    ['08-review', "window.JianjiApp.switchView('review')"],
    ['09-editor', "window.JianjiApp.openEditor('ui-1')"],
    ['10-settings', 'window.JianjiApp.settingsModal()'],
    ['11-palette', "window.jianjiFeatures.openPalette(); document.getElementById('palette-input').value='会议'; document.getElementById('palette-input').dispatchEvent(new Event('input',{bubbles:true}))"],
    ['12-trash', 'window.JianjiApp.trashModal(()=>{})'],
    ['13-templates', 'window.jianjiFeatures.templateManagerModal()'],
    ['14-fields', 'window.jianjiFeatures.customFieldManagerModal()'],
    ['15-plugins', 'window.jianjiFeatures.pluginManagerModal()'],
    ['16-versions', "window.jianjiFeatures.versionModal('ui-1')"],
    ['17-backlinks', "window.jianjiFeatures.backlinksModal('会议纪要')"]
  ];
  for (const [name, expression] of states) {
    await main.evaluate(clean);
    await main.evaluate(expression);
    await sleep(420);
    await main.screenshot(name);
  }

  await main.evaluate(clean);
  await main.evaluate("window.JianjiApp.switchView('all'); window.jianji.toggleMini()");
  await sleep(900);
  const all = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const miniTarget = all.find((entry) => entry.type === 'page' && entry.url.includes('mini.html'));
  if (miniTarget) {
    const mini = await connect(miniTarget);
    await mini.send('Page.enable');
    await sleep(400);
    await mini.screenshot('18-mini');
    mini.ws.close();
  }
  main.ws.close();
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
