'use strict';

/**
 * Optional feature pack: command palette, templates, plugins, wiki links,
 * lightweight association search, version history and text summaries.
 * All work is local and uses only existing app APIs.
 */

(function () {
  const app = window.JianjiApp || {};
  const api = window.jianji;
  const esc = app.escapeHtml || ((value) => String(value == null ? '' : value));

  const SYNONYMS = {
    '会议': ['纪要', '会', '讨论', '同步'],
    '纪要': ['会议', '记录', '总结'],
    '待办': ['任务', '事项', '要做'],
    '任务': ['待办', '事项'],
    '提醒': ['闹钟', '定时', '到点'],
    '购物': ['买', '采购', '清单'],
    '买': ['购物', '采购'],
    '读书': ['阅读', '书', '笔记'],
    '阅读': ['读书', '书'],
    '复盘': ['总结', '回顾', '反思'],
    '总结': ['复盘', '汇总'],
    '笔记': ['记录', '便签'],
    '便签': ['笔记', '记录']
  };

  function plainText(value) {
    return String(value == null ? '' : value)
      .replace(/<!--rich-->/g, ' ')
      .replace(/data:image\/[^"'\s)]+/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|h[1-6]|blockquote)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function fuzzyScore(query, text) {
    const q = String(query || '').toLowerCase().trim();
    const t = String(text || '').toLowerCase();
    if (!q) return 0;
    if (t.includes(q)) return 100 + (t.startsWith(q) ? 20 : 0);
    let cursor = 0;
    let hits = 0;
    for (const char of q) {
      const found = t.indexOf(char, cursor);
      if (found < 0) return 0;
      hits += 1;
      cursor = found + 1;
    }
    return hits * 2;
  }

  function tokens(text) {
    const raw = plainText(text).toLowerCase();
    const result = new Set();
    for (const word of raw.match(/[a-z0-9]{2,}/g) || []) result.add(word);
    const han = raw.replace(/[^\u4e00-\u9fff]/g, '');
    for (const run of han.match(/[\u4e00-\u9fff]{2,}/g) || []) {
      for (let i = 0; i + 1 < run.length; i += 1) result.add(run.slice(i, i + 2));
      if (run.length <= 6) result.add(run);
    }
    return result;
  }

  function expandTerms(query) {
    const terms = tokens(query);
    for (const term of Array.from(terms)) {
      for (const [key, words] of Object.entries(SYNONYMS)) {
        if (term.includes(key) || key.includes(term)) words.forEach((word) => terms.add(word));
      }
    }
    return terms;
  }

  function semanticScore(query, item) {
    if (!query || !item) return 0;
    const terms = expandTerms(query);
    const title = tokens(item.title || '');
    const tags = tokens((item.tags || []).join(' '));
    const summary = tokens(item.summary || '');
    const body = tokens(item.content || '');
    let score = 0;
    for (const term of terms) {
      const weight = Array.from(term).length > 2 ? 3 : 2;
      if (title.has(term)) score += weight * 4;
      if (tags.has(term)) score += weight * 3;
      if (summary.has(term)) score += weight * 2;
      if (body.has(term)) score += weight;
    }
    if (!score) score = fuzzyScore(query, item.title || '') / 10 + fuzzyScore(query, plainText(item.content).slice(0, 120)) / 40;
    return score;
  }

  function makeSummary(text) {
    const clean = plainText(text);
    if (clean.length < 30) return '';
    const sentences = clean.split(/[。！？!?；;\n]+/).map((part) => part.trim()).filter((part) => part.length >= 4);
    if (!sentences.length) return '';
    const freq = new Map();
    sentences.forEach((sentence) => {
      tokens(sentence).forEach((token) => freq.set(token, (freq.get(token) || 0) + 1));
    });
    const scored = sentences.map((sentence, index) => {
      const score = Array.from(tokens(sentence)).reduce((sum, token) => sum + (freq.get(token) || 0), 0);
      return { sentence, index, score };
    });
    const picked = scored.sort((a, b) => b.score - a.score).slice(0, 2).sort((a, b) => a.index - b.index);
    return picked.map((entry) => entry.sentence).join('；').slice(0, 160);
  }

  function linkifyPlain(text) {
    const source = String(text == null ? '' : text);
    const parts = source.split(/(\[\[[^\[\]]{1,60}\]\])/g);
    return parts.map((part) => {
      const match = /^\[\[([^\[\]]{1,60})\]\]$/.exec(part);
      if (!match) return esc(part);
      const name = match[1].trim();
      return `<button type="button" class="wiki-link" data-wiki="${esc(name)}">${esc(name)}</button>`;
    }).join('');
  }

  function backlinksFor(title) {
    const items = (app.contentItems && app.contentItems()) || [];
    const needle = `[[${String(title || '').trim()}]]`;
    return items.filter((item) => plainText(item.content).includes(needle));
  }

  function openWikiTarget(name) {
    const items = (app.contentItems && app.contentItems()) || [];
    const target = items.find((item) => item.title === name)
      || items.find((item) => item.title && item.title.toLowerCase() === String(name).toLowerCase());
    if (target && app.openEditor) app.openEditor(target.id);
    else if (app.toast) app.toast('没有找到', `未找到名为「${name}」的内容`, true);
  }

  function backlinksModal(title) {
    const links = backlinksFor(title);
    const rows = links.length
      ? links.map((item) => `<button class="backlink-row" data-backlink-item="${esc(item.id)}"><strong>${esc(item.title)}</strong><small>${esc(plainText(item.content).slice(0, 80))}</small></button>`).join('')
      : '<p class="hint">还没有其他内容引用这条笔记。在内容里输入 [[标题]] 即可建立引用。</p>';
    app.openModal(`
      <h3>反向引用</h3>
      <p>引用「${esc(title)}」的内容共 ${links.length} 条。</p>
      <div class="backlink-list">${rows}</div>
      <div class="modal-actions"><button class="primary-btn" data-close>关闭</button></div>
    `, (modal, close) => {
      $('[data-close]', modal).addEventListener('click', close);
      modal.querySelectorAll('[data-backlink-item]').forEach((button) => {
        button.addEventListener('click', () => {
          close();
          app.openEditor(button.dataset.backlinkItem);
        });
      });
    });
  }

  function versionModal(id) {
    const items = (app.contentItems && app.contentItems()) || [];
    const item = items.find((entry) => entry.id === id);
    const versions = (item && item.versions) || [];
    const rows = versions.length
      ? versions.slice().reverse().map((version, reverseIndex) => {
        const index = versions.length - 1 - reverseIndex;
        return `<div class="version-row"><div><strong>${esc(version.title || '未命名内容')}</strong><small>${esc(new Date(version.at).toLocaleString('zh-CN'))}</small><p>${esc(plainText(version.content).slice(0, 100))}</p></div><button class="ghost-btn" data-restore-version="${index}">恢复</button></div>`;
      }).join('')
      : '<p class="hint">还没有历史版本。每次修改标题、正文或清单时会自动保存一份。</p>';
    app.openModal(`
      <h3>版本历史</h3>
      <p>最多保留最近 12 个版本，恢复时当前内容也会保存为历史版本。</p>
      <div class="version-list">${rows}</div>
      <div class="modal-actions"><button class="primary-btn" data-close>关闭</button></div>
    `, (modal, close) => {
      $('[data-close]', modal).addEventListener('click', close);
      modal.querySelectorAll('[data-restore-version]').forEach((button) => {
        button.addEventListener('click', async () => {
          const result = await api.restoreVersion(id, Number(button.dataset.restoreVersion));
          if (!result || !result.ok) {
            app.toast('恢复失败', '这个版本可能已不可用', true);
            return;
          }
          close();
          app.applyState(await api.getState());
          app.toast('已恢复', '当前内容已回退到所选版本');
        });
      });
    });
  }

  function persistExtras(patch) {
    return api.updateExtras(patch).then(() => api.getState()).then((next) => {
      app.applyState(next);
      return next;
    });
  }

  function templateManagerModal(onBack) {
    const state = app.getState ? app.getState() : {};
    const templates = Array.isArray(state.templates) ? state.templates : [];
    const rows = templates.map((tpl) => `
      <div class="template-row" data-tpl="${esc(tpl.id)}">
        <input class="field tpl-name" value="${esc(tpl.name)}" maxlength="24" aria-label="模板名称" />
        <textarea class="field tpl-content" rows="4" aria-label="模板内容">${esc(tpl.content)}</textarea>
        <button class="ghost-btn danger-ghost" data-tpl-remove>删除</button>
      </div>
    `).join('') || '<p class="hint">还没有模板。</p>';
    app.openModal(`
      <h3>笔记模板</h3>
      <p>模板会出现在 Ctrl+K 命令面板里，点击即可新建一篇带骨架的内容。</p>
      <div class="template-list">${rows}</div>
      <div class="modal-actions">
        ${onBack ? '<button class="ghost-btn" data-modal-back>返回设置</button>' : ''}
        <button class="ghost-btn" data-tpl-add>新增模板</button>
        <button class="primary-btn" data-tpl-save>保存</button>
      </div>
    `, (modal, close) => {
      if (onBack) $('[data-modal-back]', modal).addEventListener('click', () => { close(); onBack(); });
      $('[data-tpl-add]', modal).addEventListener('click', () => {
        $('.template-list', modal).insertAdjacentHTML('beforeend', `
          <div class="template-row" data-tpl="new-${Date.now()}">
            <input class="field tpl-name" maxlength="24" placeholder="模板名称" />
            <textarea class="field tpl-content" rows="4" placeholder="模板内容"></textarea>
            <button class="ghost-btn danger-ghost" data-tpl-remove>删除</button>
          </div>
        `);
      });
      modal.querySelectorAll('[data-tpl-remove]').forEach((button) => {
        button.addEventListener('click', () => button.closest('.template-row').remove());
      });
      $('[data-tpl-save]', modal).addEventListener('click', async () => {
        const next = Array.from(modal.querySelectorAll('.template-row')).map((row) => ({
          id: row.dataset.tpl,
          name: $('.tpl-name', row).value.trim(),
          type: 'note',
          content: $('.tpl-content', row).value
        })).filter((tpl) => tpl.name);
        await persistExtras({ templates: next });
        close();
        if (onBack) onBack();
        app.toast('已保存', `共 ${next.length} 个模板`);
      });
    });
  }

  function customFieldManagerModal(onBack) {
    const state = app.getState ? app.getState() : {};
    const fields = Array.isArray(state.customFields) ? state.customFields : [];
    const rows = fields.map((field) => `
      <div class="field-def-row" data-field="${esc(field.id)}">
        <input class="field field-name" value="${esc(field.name)}" maxlength="20" placeholder="字段名称" />
        <select class="field field-type">
          <option value="text"${field.type === 'text' ? ' selected' : ''}>文字</option>
          <option value="number"${field.type === 'number' ? ' selected' : ''}>数字</option>
          <option value="date"${field.type === 'date' ? ' selected' : ''}>日期</option>
          <option value="select"${field.type === 'select' ? ' selected' : ''}>选项</option>
        </select>
        <input class="field field-options" value="${esc((field.options || []).join(','))}" placeholder="选项用逗号分隔" />
        <button class="ghost-btn danger-ghost" data-field-remove>删除</button>
      </div>
    `).join('') || '<p class="hint">还没有自定义字段。</p>';
    app.openModal(`
      <h3>自定义字段</h3>
      <p>定义后会显示在新内容编辑器里，并随备份一起保存。</p>
      <div class="field-def-list">${rows}</div>
      <div class="modal-actions">
        ${onBack ? '<button class="ghost-btn" data-modal-back>返回设置</button>' : ''}
        <button class="ghost-btn" data-field-add>新增字段</button>
        <button class="primary-btn" data-field-save>保存</button>
      </div>
    `, (modal, close) => {
      if (onBack) $('[data-modal-back]', modal).addEventListener('click', () => { close(); onBack(); });
      $('[data-field-add]', modal).addEventListener('click', () => {
        $('.field-def-list', modal).insertAdjacentHTML('beforeend', `
          <div class="field-def-row" data-field="new-${Date.now()}">
            <input class="field field-name" maxlength="20" placeholder="字段名称" />
            <select class="field field-type"><option value="text">文字</option><option value="number">数字</option><option value="date">日期</option><option value="select">选项</option></select>
            <input class="field field-options" placeholder="选项用逗号分隔" />
            <button class="ghost-btn danger-ghost" data-field-remove>删除</button>
          </div>
        `);
      });
      modal.querySelectorAll('[data-field-remove]').forEach((button) => {
        button.addEventListener('click', () => button.closest('.field-def-row').remove());
      });
      $('[data-field-save]', modal).addEventListener('click', async () => {
        const next = Array.from(modal.querySelectorAll('.field-def-row')).map((row) => ({
          id: row.dataset.field,
          name: $('.field-name', row).value.trim(),
          type: $('.field-type', row).value,
          options: $('.field-options', row).value.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
          enabled: true
        })).filter((field) => field.name);
        await persistExtras({ customFields: next });
        close();
        if (onBack) onBack();
        app.toast('已保存', `共 ${next.length} 个自定义字段`);
      });
    });
  }

  function runPluginCommand(command) {
    const payload = command.payload || {};
    if (command.action === 'open-view') {
      app.switchView(payload.view || 'all');
      return;
    }
    if (command.action === 'insert-text' || command.action === 'create-note') {
      app.openEditor(null);
      const title = $('#field-title');
      const content = $('#field-content');
      if (title && payload.title) title.value = String(payload.title);
      if (content && payload.text) content.value = String(payload.text);
      if (app.updateCharCount) app.updateCharCount();
      return;
    }
    if (app.toast) app.toast('插件命令', `暂不支持的动作：${command.action}`, true);
  }

  function pluginManagerModal(onBack) {
    const state = app.getState ? app.getState() : {};
    const plugins = Array.isArray(state.plugins) ? state.plugins : [];
    const rows = plugins.map((plugin, index) => `
      <div class="plugin-row">
        <label><input type="checkbox" data-plugin-enabled="${index}"${plugin.enabled ? ' checked' : ''} /> <strong>${esc(plugin.name)}</strong></label>
        <small>${esc(plugin.description || '本地声明式插件')}</small>
        <span class="plugin-commands">${plugin.commands.map((command) => esc(command.name)).join(' · ')}</span>
      </div>
    `).join('') || '<p class="hint">还没有插件。</p>';
    app.openModal(`
      <h3>插件管理</h3>
      <p>插件只声明命令，不执行任意代码。导入 JSON 后可在 Ctrl+K 中使用。</p>
      <div class="plugin-list">${rows}</div>
      <div class="field-row"><label class="plugin-import-label" for="plugin-json">导入插件 JSON</label><textarea id="plugin-json" class="field" rows="6" placeholder='{"name":"示例","commands":[{"name":"动作","action":"open-view","payload":{"view":"review"}}]}'></textarea></div>
      <div class="modal-actions">
        ${onBack ? '<button class="ghost-btn" data-modal-back>返回设置</button>' : ''}
        <button class="ghost-btn" data-plugin-import>导入</button>
        <button class="primary-btn" data-plugin-save>保存状态</button>
      </div>
    `, (modal, close) => {
      if (onBack) $('[data-modal-back]', modal).addEventListener('click', () => { close(); onBack(); });
      $('[data-plugin-save]', modal).addEventListener('click', async () => {
        const next = plugins.map((plugin, index) => ({
          ...plugin,
          enabled: !!$('[data-plugin-enabled="' + index + '"]', modal).checked
        }));
        await persistExtras({ plugins: next });
        close();
        if (onBack) onBack();
        app.toast('已保存', '插件状态已更新');
      });
      $('[data-plugin-import]', modal).addEventListener('click', async () => {
        let parsed;
        try {
          parsed = JSON.parse($('#plugin-json', modal).value);
        } catch (_) {
          app.toast('导入失败', 'JSON 格式不正确', true);
          return;
        }
        if (!parsed || !Array.isArray(parsed.commands) || !parsed.commands.length) {
          app.toast('导入失败', '插件至少需要一个命令', true);
          return;
        }
        const plugin = {
          id: `plugin-${Date.now()}`,
          name: String(parsed.name || '导入插件'),
          description: String(parsed.description || ''),
          enabled: true,
          builtin: false,
          commands: parsed.commands.map((command, index) => ({
            id: `cmd-${Date.now()}-${index}`,
            name: String(command.name || '未命名命令'),
            action: String(command.action || ''),
            payload: command.payload && typeof command.payload === 'object' ? command.payload : {}
          })).filter((command) => ['open-view', 'insert-text', 'create-note'].includes(command.action))
        };
        if (!plugin.commands.length) {
          app.toast('导入失败', '没有受支持的命令动作', true);
          return;
        }
        await persistExtras({ plugins: [...plugins, plugin] });
        close();
        if (onBack) onBack();
        app.toast('已导入', plugin.name);
      });
    });
  }

  let palette = null;
  let paletteInput = null;
  let paletteList = null;
  let paletteResults = [];
  let paletteIndex = 0;

  function paletteCommands() {
    const state = app.getState ? app.getState() : {};
    const commands = [
      { id: 'new-note', title: '新建便签', subtitle: '创建一条普通内容', run: () => app.openEditor(null) },
      { id: 'new-todo', title: '新建待办', subtitle: '创建一条待办事项', run: () => { app.openEditor(null); const todo = $('#editor-type button[data-type="todo"]'); if (todo) todo.click(); } },
      { id: 'view-all', title: '切换到全部内容', subtitle: '查看所有内容', run: () => app.switchView('all') },
      { id: 'view-today', title: '切换到今日', subtitle: '今天要做的事', run: () => app.switchView('today') },
      { id: 'view-notes', title: '切换到笔记', subtitle: '富文本笔记区', run: () => app.switchView('notes') },
      { id: 'view-calendar', title: '切换到日历', subtitle: '排期与回顾', run: () => app.switchView('calendar') },
      { id: 'view-review', title: '切换到回顾', subtitle: '统计与热力图', run: () => app.switchView('review') },
      { id: 'open-settings', title: '打开设置', subtitle: '偏好、模板、插件与数据', run: () => app.settingsModal() },
      { id: 'export-pdf', title: '导出 PDF', subtitle: '生成可打印文档', run: async () => { const result = await api.exportPdf(); if (result.ok) app.toast('已导出', result.path); else if (!result.cancelled) app.toast('导出失败', result.error, true); } },
      { id: 'export-md', title: '导出 Markdown', subtitle: '生成纯文本文档', run: async () => { const result = await api.exportMarkdown(); if (result.ok) app.toast('已导出', result.path); else if (!result.cancelled) app.toast('导出失败', result.error, true); } },
      { id: 'templates', title: '管理笔记模板', subtitle: '新增或编辑模板', run: templateManagerModal },
      { id: 'fields', title: '管理自定义字段', subtitle: '给内容加自有属性', run: customFieldManagerModal },
      { id: 'plugins', title: '管理插件', subtitle: '启用声明式命令插件', run: pluginManagerModal }
    ];
    (state.templates || []).forEach((tpl) => commands.push({
      id: `tpl-${tpl.id}`,
      title: `模板：${tpl.name}`,
      subtitle: '用模板新建内容',
      run: () => app.openEditorFromTemplate(tpl)
    }));
    (state.plugins || []).filter((plugin) => plugin.enabled).forEach((plugin) => {
      (plugin.commands || []).forEach((command) => commands.push({
        id: `plugin-${plugin.id}-${command.id}`,
        title: command.name,
        subtitle: `插件 · ${plugin.name}`,
        run: () => runPluginCommand(command)
      }));
    });
    return commands;
  }

  function renderPalette() {
    if (!paletteList) return;
    if (!paletteResults.length) {
      paletteList.innerHTML = '<div class="palette-empty">没有匹配项</div>';
      return;
    }
    paletteIndex = Math.max(0, Math.min(paletteIndex, paletteResults.length - 1));
    paletteList.innerHTML = paletteResults.map((entry, index) => `
      <button class="palette-item${index === paletteIndex ? ' active' : ''}" data-palette-index="${index}">
        <strong>${esc(entry.title)}</strong><small>${esc(entry.subtitle || '')}</small>
      </button>
    `).join('');
  }

  function updatePaletteResults(query) {
    const state = app.getState ? app.getState() : {};
    const commands = paletteCommands();
    const semantic = state.settings && state.settings.semanticSearch;
    const commandHits = commands.map((command) => {
      const score = fuzzyScore(query, `${command.title} ${command.subtitle}`);
      return { ...command, score };
    }).filter((command) => command.score > 0).sort((a, b) => b.score - a.score);
    const itemHits = (state.items || []).map((item) => ({
      id: `item-${item.id}`,
      title: item.title || '未命名内容',
      subtitle: `${item.type === 'todo' ? '待办' : '便签'} · ${plainText(item.content).slice(0, 60)}`,
      score: semantic ? semanticScore(query, item) : fuzzyScore(query, `${item.title} ${plainText(item.content)}`) / 2,
      run: () => app.openEditor(item.id)
    })).filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score);
    paletteResults = [...commandHits, ...itemHits].slice(0, 14);
    paletteIndex = 0;
    renderPalette();
  }

  function closePalette() {
    if (!palette) return;
    palette.classList.add('hidden');
    paletteInput.value = '';
    paletteResults = [];
  }

  function openPalette() {
    if (!palette) return;
    palette.classList.remove('hidden');
    paletteInput.value = '';
    updatePaletteResults('命令 笔记 待办');
    setTimeout(() => paletteInput.focus(), 20);
  }

  function runPaletteIndex(index) {
    const entry = paletteResults[index];
    if (!entry) return;
    closePalette();
    try {
      const result = entry.run();
      if (result && typeof result.catch === 'function') result.catch((error) => app.toast('执行失败', error.message, true));
    } catch (error) {
      app.toast('执行失败', error.message, true);
    }
  }

  function initPalette() {
    palette = document.createElement('div');
    palette.id = 'command-palette';
    palette.className = 'command-palette hidden';
    palette.innerHTML = `
      <div class="palette-card">
        <input id="palette-input" class="field" placeholder="搜索内容或输入命令…" autocomplete="off" />
        <div class="palette-list"></div>
        <div class="palette-hint">↑↓ 选择 · Enter 执行 · Esc 关闭 · Ctrl+K 打开</div>
      </div>
    `;
    document.body.appendChild(palette);
    paletteInput = $('#palette-input', palette);
    paletteList = $('.palette-list', palette);
    paletteInput.addEventListener('input', () => updatePaletteResults(paletteInput.value.trim()));
    paletteInput.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        paletteIndex = Math.min(paletteIndex + 1, paletteResults.length - 1);
        renderPalette();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        paletteIndex = Math.max(paletteIndex - 1, 0);
        renderPalette();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        runPaletteIndex(paletteIndex);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        closePalette();
      }
    });
    palette.addEventListener('click', (event) => {
      if (event.target === palette) closePalette();
      const item = event.target.closest('[data-palette-index]');
      if (item) runPaletteIndex(Number(item.dataset.paletteIndex));
    });
    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (palette.classList.contains('hidden')) openPalette();
        else closePalette();
        return;
      }
      if (event.key === 'Escape' && !palette.classList.contains('hidden')) {
        event.preventDefault();
        closePalette();
      }
    });
  }

  function initWikiLinks() {
    document.addEventListener('click', (event) => {
      const link = event.target.closest('.wiki-link');
      if (!link) return;
      event.preventDefault();
      openWikiTarget(link.dataset.wiki);
    });
  }

  window.jianjiFeatures = {
    fuzzyScore,
    semanticScore,
    makeSummary,
    linkifyPlain,
    backlinksFor,
    backlinksModal,
    versionModal,
    templateManagerModal,
    customFieldManagerModal,
    pluginManagerModal,
    openPalette,
    runPluginCommand
  };

  function init() {
    initPalette();
    initWikiLinks();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
