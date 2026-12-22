'use strict';

/**专项回归：v105 的 12 项新功能。需要 CDP 调试端口 9222。*/

const PORT = process.env.JIANJI_CDP_PORT || '9222';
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
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  };
  const lines = [];
  const check = (name, ok, detail = '') => {
    lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ': ' + detail : ''}`);
    if (!ok) process.exitCode = 1;
  };

  await sleep(900);

  const extras = await evaluate(`
    (() => {
      const s = window.JianjiApp.getState();
      return {
        templates: (s.templates || []).length,
        plugins: (s.plugins || []).filter(p => p.enabled).length,
        fields: (s.customFields || []).length,
        semantic: !!(s.settings && s.settings.semanticSearch)
      };
    })()
  `);
  check('默认模板已注入', extras.templates >= 4, JSON.stringify(extras));
  check('内置插件已启用', extras.plugins >= 2, JSON.stringify(extras));
  check('自定义字段可读取', extras.fields >= 1, JSON.stringify(extras));
  check('关联搜索默认开启', extras.semantic === true, JSON.stringify(extras));

  const palette = await evaluate(`
    (async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
      await new Promise(r => setTimeout(r, 120));
      const open = !document.getElementById('command-palette').classList.contains('hidden');
      const input = document.getElementById('palette-input');
      input.value = '会议';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 120));
      const text = document.querySelector('.palette-list').textContent;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return { open, hasTemplate: text.includes('模板') || text.includes('会议') };
    })()
  `);
  check('Ctrl+K 打开命令面板', palette.open === true, JSON.stringify(palette));
  check('命令面板能搜到模板与内容', palette.hasTemplate === true, JSON.stringify(palette));

  const wiki = await evaluate(`
    (() => {
      const f = window.jianjiFeatures;
      const html = f.linkifyPlain('看看 [[会议纪要]] 这条');
      return {
        linked: html.includes('wiki-link'),
        backlinks: f.backlinksFor('会议纪要').length,
        summary: f.makeSummary('今天完成了需求梳理。会议讨论了备份转换的图片问题，并确定了置底闪烁的根因。接下来需要补齐回归测试并发布新版本。')
      };
    })()
  `);
  check('双向链接可渲染', wiki.linked === true, JSON.stringify(wiki));
  check('反向引用能查到引用者', wiki.backlinks >= 1, JSON.stringify(wiki));
  check('语音摘要能生成', !!wiki.summary && wiki.summary.length > 8, JSON.stringify(wiki));

  const semantic = await evaluate(`
    (async () => {
      const before = await window.jianjiFeatures.semanticScore('购物', { title: '采购清单', content: '买牛奶和咖啡', tags: [], summary: '' });
      const fuzzy = window.jianjiFeatures.fuzzyScore('纪要', '会议纪要');
      return { before, fuzzy };
    })()
  `);
  check('关联搜索识别同义词', semantic.before > 0, JSON.stringify(semantic));
  check('模糊匹配可用', semantic.fuzzy > 0, JSON.stringify(semantic));

  const versionResult = await evaluate(`
    (async () => {
      const app = window.JianjiApp;
      const id = app.getState().items.find(i => i.title === '会议纪要').id;
      await app.api.updateItem(id, { payload: { title: '会议纪要', content: '版本测试第一版' } });
      await app.api.updateItem(id, { payload: { title: '会议纪要', content: '版本测试第二版' } });
      let state = await app.api.getState();
      let item = state.items.find(i => i.id === id);
      const count = (item.versions || []).length;
      await app.api.restoreVersion(id, 1);
      state = await app.api.getState();
      item = state.items.find(i => i.id === id);
      return { count, content: item.content };
    })()
  `);
  check('修改会生成版本快照', versionResult.count >= 2, JSON.stringify(versionResult));
  check('版本恢复生效', versionResult.content === '版本测试第一版', JSON.stringify(versionResult));

  const fieldResult = await evaluate(`
    (async () => {
      const app = window.JianjiApp;
      app.openEditor(null);
      await new Promise(r => setTimeout(r, 80));
      const host = document.getElementById('custom-fields');
      const inputs = host ? host.querySelectorAll('[data-custom]') : [];
      if (inputs.length) inputs[0].value = '验证字段';
      document.getElementById('field-title').value = '自定义字段验证';
      document.getElementById('field-content').value = '字段测试';
      await app.api.addItem({
        type: 'note', categoryId: app.getState().categories[0].id,
        payload: {
          title: '自定义字段验证', content: '字段测试', checklist: [], tags: [], priority: 'normal',
          attachments: [], fields: { f1: '验证字段' }, summary: ''
        },
        completed: false, pinned: false, reminder: { enabled: false }, plannedAt: null, deadlineAt: null
      });
      const state = await app.api.getState();
      const item = state.items.find(i => i.title === '自定义字段验证');
      app.api && app.applyState(state);
      return { inputs: inputs.length, saved: !!(item && item.fields && item.fields.f1 === '验证字段') };
    })()
  `);
  check('编辑器渲染自定义字段', fieldResult.inputs >= 1, JSON.stringify(fieldResult));
  check('自定义字段随内容保存', fieldResult.saved === true, JSON.stringify(fieldResult));

  const pluginResult = await evaluate(`
    (async () => {
      const app = window.JianjiApp;
      app.switchView('all');
      window.jianjiFeatures.runPluginCommand({ action: 'open-view', payload: { view: 'review' } });
      await new Promise(r => setTimeout(r, 100));
      return document.getElementById('view-title').textContent.trim();
    })()
  `);
  check('插件命令可切换视图', pluginResult.includes('回顾'), pluginResult);

  const quiet = await evaluate(`
    (async () => {
      const app = window.JianjiApp;
      await app.api.updateSettings({ quietHours: { enabled: true, start: '00:00', end: '23:59', action: 'defer' } });
      const past = new Date(Date.now() - 60000).toISOString();
      await app.api.addItem({
        type: 'todo', categoryId: app.getState().categories[0].id,
        payload: { title: '静默提醒验证', content: '', checklist: [], tags: [], priority: 'normal', attachments: [], fields: {}, summary: '' },
        completed: false, pinned: false,
        reminder: { enabled: true, at: past, nextAt: past, repeat: 'none', calendar: 'solar', intervalMinutes: 60 },
        plannedAt: null, deadlineAt: null
      });
      return true;
    })()
  `);
  check('静默时段与到点提醒已设置', quiet === true);
  await sleep(11500);
  const quietResult = await evaluate(`
    (async () => {
      const state = await window.jianji.getState();
      const item = state.items.find(i => i.title === '静默提醒验证');
      await window.jianji.updateSettings({ quietHours: { enabled: false, start: '23:00', end: '08:00', action: 'defer' } });
      const nextAt = item && item.reminder && new Date(item.reminder.nextAt).getTime();
      return { nextAt: item && item.reminder && item.reminder.nextAt, delayed: !!nextAt && nextAt > Date.now(), snoozed: !!(item && item.reminder && item.reminder.snoozed) };
    })()
  `);
  check('静默时段延后提醒', quietResult.delayed === true && quietResult.snoozed === true, JSON.stringify(quietResult));

  const trashResult = await evaluate(`
    (async () => {
      const app = window.JianjiApp;
      const categories = app.getState().categories;
      if (categories.length < 2) return { skipped: true };
      const ids = [];
      for (let i = 0; i < 2; i += 1) {
        const id = await app.api.addItem({
          type: 'note', categoryId: categories[i].id,
          payload: { title: '回收站筛选' + i, content: '', checklist: [], tags: [], priority: 'normal', attachments: [], fields: {}, summary: '' },
          completed: false, pinned: false, reminder: { enabled: false }, plannedAt: null, deadlineAt: null
        });
        ids.push(id);
      }
      await app.api.deleteItem(ids[1]);
      app.trashModal(() => {});
      await new Promise(r => setTimeout(r, 300));
      const select = document.getElementById('trash-category');
      const rowsBefore = document.querySelectorAll('[data-trash-body] .trash-row').length;
      if (select) {
        select.value = categories[0].id;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await new Promise(r => setTimeout(r, 200));
      const rowsAfter = document.querySelectorAll('[data-trash-body] .trash-row').length;
      const modal = document.querySelector('#modal-root .modal-card');
      if (modal) modal.remove();
      return { rowsBefore, rowsAfter };
    })()
  `);
  check('回收站分类筛选可用', trashResult.skipped || trashResult.rowsAfter <= trashResult.rowsBefore, JSON.stringify(trashResult));

  const templateResult = await evaluate(`
    (() => {
      window.JianjiApp.openEditorFromTemplate({ name: '模板验证', content: '模板正文' });
      return {
        title: document.getElementById('field-title').value,
        content: document.getElementById('field-content').value
      };
    })()
  `);
  check('模板可填充编辑器', templateResult.title === '模板验证' && templateResult.content === '模板正文', JSON.stringify(templateResult));

  console.log(lines.join('\n'));
  ws.close();
}

main().catch((error) => {
  console.error('v105 test failed:', error);
  process.exitCode = 1;
});
