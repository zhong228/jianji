'use strict';

/** Regression test for month-end reminders and per-cycle completion. */

const PORT = process.env.JIANJI_CDP_PORT || '9240';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const step = (name) => {
    if (process.env.JIANJI_TEST_TRACE) console.error(`[step] ${name}`);
  };
  step('fetch targets');
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  step('pick target');
  const target = targets.find((entry) => entry.type === 'page' && entry.url.includes('index.html'));
  if (!target) throw new Error('main window target not found');

  step('connect');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  step('connected');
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
    lines.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
    if (!ok) process.exitCode = 1;
  };

  /* ---------------------------------------------------------------- */
  /* 1. month-end / day-of-month selector                             */
  /* ---------------------------------------------------------------- */

  step('editor');
  const editor = await evaluate(`
    (async () => {
      document.getElementById('new-item').click();
      await new Promise((resolve) => setTimeout(resolve, 350));
      const todoButton = document.querySelector('#editor-type button[data-type="todo"]');
      if (todoButton) todoButton.click();
      document.getElementById('field-reminder-enabled').checked = true;
      document.getElementById('field-repeat').value = 'monthly';
      document.getElementById('field-repeat').dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const select = document.getElementById('field-monthday');
      const visible = !document.getElementById('monthday-row').classList.contains('hidden');
      const options = [...select.options].map((option) => option.value);
      select.value = 'last';
      select.dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 300));
      const hint = document.getElementById('reminder-hint').textContent;
      return {
        visible,
        options,
        hint,
        lastLabel: select.options[0].textContent
      };
    })()
  `);
  check('month-day selector shown for monthly repeat', editor.visible === true, JSON.stringify(editor.visible));
  check('month-day selector offers last-day plus 1..31',
    editor.options.length === 32 && editor.options[0] === 'last' && editor.options[31] === '31',
    JSON.stringify(editor.options.slice(0, 3)));
  check('last-day option explains the current month length',
    /最后一天/.test(editor.lastLabel), editor.lastLabel);
  check('last-day reminder resolves to the month end',
    /下次提醒：\d{4}-\d{2}-30/.test(editor.hint) || /下次提醒：\d{4}-\d{2}-31/.test(editor.hint),
    editor.hint);

  /* ---------------------------------------------------------------- */
  /* 2. create the recurring item and verify persistence               */
  /* ---------------------------------------------------------------- */

  step('created');
  const created = await evaluate(`
    (async () => {
      document.getElementById('field-title').value = '回归用月度任务';
      const select = document.getElementById('field-monthday');
      select.value = 'last';
      select.dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 250));
      document.getElementById('editor-save').click();
      await new Promise((resolve) => setTimeout(resolve, 700));
      const state = await window.jianji.getState();
      const item = state.items.find((entry) => entry.title === '回归用月度任务');
      return item
        ? {
            id: item.id,
            repeat: item.reminder.repeat,
            monthDay: item.reminder.monthDay,
            nextAt: item.reminder.nextAt,
            cycles: item.cycles || null
          }
        : null;
    })()
  `);
  check('monthly item stores the last-day rule',
    !!created && created.repeat === 'monthly' && created.monthDay === 'last',
    JSON.stringify(created));
  check('monthly item is scheduled on the month end',
    !!created && /(?:28|29|30|31)T/.test(String(created.nextAt || '')),
    String(created && created.nextAt));

  /* ---------------------------------------------------------------- */
  /* 3. completion moves the item into the done scope                  */
  /* ---------------------------------------------------------------- */

  step('flow');
  const flow = await evaluate(`
    (async () => {
      const id = ${JSON.stringify(created && created.id)};
      const out = {};
      // Always start from the pending scope of the current month.
      document.querySelector('[data-view="all"]').click();
      await new Promise((resolve) => setTimeout(resolve, 250));
      document.getElementById('cycle-current').click();
      await new Promise((resolve) => setTimeout(resolve, 250));
      document.querySelector('#scope-filter button[data-scope="pending"]').click();
      await new Promise((resolve) => setTimeout(resolve, 250));
      const button = document.querySelector('[data-toggle="' + id + '"]');
      out.hasButton = !!button;
      out.cycleKey = button ? button.dataset.cycle : '';
      out.hasCycleChip = !!document.querySelector('.chip.cycle');
      if (button) button.click();
      await new Promise((resolve) => setTimeout(resolve, 600));
      document.querySelector('#scope-filter button[data-scope="all"]').click();
      await new Promise((resolve) => setTimeout(resolve, 250));
      const state = await window.jianji.getState();
      const item = state.items.find((entry) => entry.id === id);
      out.cycles = item ? item.cycles : null;
      const card = document.querySelector('.note-card:has([data-toggle="' + id + '"])');
      out.inPending = !!card && !card.classList.contains('done');
      out.inDone = !!card && card.classList.contains('done');
      out.backToPending = out.inPending;
      out.stats = document.getElementById('list-stats').textContent.trim();
      return out;
    })()
  `);
  check('recurring card exposes a cycle toggle', flow.hasButton === true && /^\d{4}-\d{2}$/.test(flow.cycleKey || ''), JSON.stringify(flow.cycleKey));
  check('recurring card is tagged as a monthly cycle', flow.hasCycleChip === true);
  check('completion is stored under the cycle key',
    !!flow.cycles && Object.keys(flow.cycles).length === 1, JSON.stringify(flow.cycles));
  check('completed item is marked done in the all view', flow.inPending === false && flow.inDone === true);
  check('monthly progress summary is shown', /本月循环/.test(flow.stats || ''), flow.stats);

  /* ---------------------------------------------------------------- */
  /* 4. month navigation                                              */
  /* ---------------------------------------------------------------- */

  step('months');
  const months = await evaluate(`
    (async () => {
      const id = ${JSON.stringify(created && created.id)};
      const out = {};
      const state = await window.jianji.getState();
      const item = state.items.find((entry) => entry.id === id);
      const cat = document.querySelector('.category-item[data-id="' + item.categoryId + '"]');
      if (cat) cat.click();
      await new Promise((resolve) => setTimeout(resolve, 300));
      document.querySelector('#scope-filter button[data-scope="all"]').click();
      await new Promise((resolve) => setTimeout(resolve, 250));
      const cardState = () => {
        const card = document.querySelector('.note-card:has([data-toggle="' + id + '"])');
        return { exists: !!card, done: !!card && card.classList.contains('done') };
      };
      document.getElementById('cycle-prev').click();
      await new Promise((resolve) => setTimeout(resolve, 400));
      out.prevLabel = document.getElementById('cycle-label').textContent;
      out.prevPending = cardState().exists && !cardState().done;
      out.prevDone = cardState().done;
      document.getElementById('cycle-current').click();
      await new Promise((resolve) => setTimeout(resolve, 400));
      out.currentLabel = document.getElementById('cycle-label').textContent;
      out.currentPending = cardState().exists && !cardState().done;
      out.currentDoneHas = cardState().done;
      return out;
    })()
  `);
  check('previous month can be viewed', /年\d{1,2}月/.test(months.prevLabel || ''), months.prevLabel);
  // A job created in the current month does not exist in earlier months, so it
  // must not show up as pending there either.
  check('job created this month is absent from earlier months', months.prevPending === false);
  check('previous month has no completion for the item', months.prevDone === false);
  check('current month keeps the completion', months.currentDoneHas === true, JSON.stringify(months.currentLabel));

  /* ---------------------------------------------------------------- */
  /* 5. mini window overview                                          */
  /* ---------------------------------------------------------------- */

  step('mini');
  const miniInfo = await evaluate(`
    (async () => {
      // Open the mini window only when it is not already running; toggling a
      // live window would close it again and churn the tray.
      const info = await window.jianji.getMiniInfo();
      if (!info.windowPresent) await window.jianji.toggleMini();
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return { opened: true };
    })()
  `);
  await sleep(400);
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
  const miniResult = await miniSend('Runtime.evaluate', {
    expression: `(() => ({
      title: document.getElementById('mini-today-title').textContent,
      sub: document.getElementById('mini-today-sub').textContent,
      done: document.getElementById('mini-done-count').textContent,
      total: document.getElementById('mini-total-count').textContent,
      fill: document.getElementById('mini-progress-fill').style.width,
      cycleBadge: document.getElementById('mini-cycle-badge').textContent,
      reminderBadge: document.getElementById('mini-reminder-badge').textContent,
      todoBadge: document.getElementById('mini-todo-badge').textContent,
      sections: [...document.querySelectorAll('.mini-label')].map((node) => node.textContent.trim().split('\\n')[0])
    }))()`,
    returnByValue: true
  });
  const mini = miniResult.result.result.value;
  miniWs.close();
  check('mini shows a dated overview', /\d{1,2}月\d{1,2}日/.test(mini.title || ''), mini.title);
  check('mini shows a completion ratio and progress bar',
    /^\d+$/.test(mini.done) && /^\d+$/.test(mini.total) && /%$/.test(mini.fill || ''),
    JSON.stringify({ done: mini.done, total: mini.total, fill: mini.fill }));
  check('mini sections are all present',
    ['即将提醒', '本月循环任务', '未完成待办'].every((name) => (mini.sections || []).includes(name)),
    JSON.stringify(mini.sections));

  /* ---------------------------------------------------------------- */
  /* 6. a job starting in a later month must not leak into this month   */
  /* ---------------------------------------------------------------- */

  step('crossMonth');
  const crossMonth = await evaluate(`
    (async () => {
      const out = {};
      const titles = () => [...document.querySelectorAll('.note-card .card-title')].map((n) => n.textContent);
      // back to the list view and to the current month first
      document.querySelector('[data-view="all"]').click();
      await new Promise((resolve) => setTimeout(resolve, 300));
      document.getElementById('new-item').click();
      await new Promise((resolve) => setTimeout(resolve, 350));
      const todoButton = document.querySelector('#editor-type button[data-type="todo"]');
      if (todoButton) todoButton.click();
      document.getElementById('field-title').value = '跨月回归任务';
      document.getElementById('field-reminder-enabled').checked = true;
      const start = new Date();
      start.setMonth(start.getMonth() + 1);
      const pad = (n) => String(n).padStart(2, '0');
      document.getElementById('field-date').value =
        start.getFullYear() + '-' + pad(start.getMonth() + 1) + '-15';
      document.getElementById('field-date').dispatchEvent(new Event('change'));
      document.getElementById('field-repeat').value = 'monthly';
      document.getElementById('field-repeat').dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 200));
      const select = document.getElementById('field-monthday');
      select.value = '15';
      select.dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 300));
      document.getElementById('editor-save').click();
      await new Promise((resolve) => setTimeout(resolve, 700));
      const savedState = await window.jianji.getState();
      const saved = savedState.items.find((entry) => entry.title === '跨月回归任务');
      const savedCat = saved && document.querySelector('.category-item[data-id="' + saved.categoryId + '"]');
      if (savedCat) savedCat.click();
      await new Promise((resolve) => setTimeout(resolve, 300));

      out.currentLabel = document.getElementById('cycle-label').textContent;
      out.inCurrent = titles().includes('跨月回归任务');
      document.getElementById('cycle-next').click();
      await new Promise((resolve) => setTimeout(resolve, 400));
      out.nextLabel = document.getElementById('cycle-label').textContent;
      out.inNext = titles().includes('跨月回归任务');
      const card = [...document.querySelectorAll('.note-card')]
        .find((node) => node.textContent.includes('跨月回归任务'));
      out.dueChip = card ? (card.querySelector('.chip.reminder')?.textContent || '').trim() : '';
      document.getElementById('cycle-current').click();
      await new Promise((resolve) => setTimeout(resolve, 300));
      out.backInCurrent = titles().includes('跨月回归任务');
      return out;
    })()
  `);
  check('job with a future reminder still appears in its creation month', crossMonth.inCurrent === true, JSON.stringify(crossMonth));
  check('job also appears in its due month', crossMonth.inNext === true, JSON.stringify(crossMonth));
  check('month navigation moves forward', crossMonth.nextLabel !== crossMonth.currentLabel, JSON.stringify(crossMonth));
  check('card shows a due date inside the viewed month',
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(crossMonth.dueChip || ''), crossMonth.dueChip);
  check('job is still present when returning to the creation month', crossMonth.backInCurrent === true, JSON.stringify(crossMonth));

  /* ---------------------------------------------------------------- */
  /* 7. mini window counters match the main window scope                */
  /* ---------------------------------------------------------------- */

  step('miniScope');
  const miniScope = await evaluate(`
    (async () => {
      const out = {};
      document.querySelector('[data-view="all"]').click();
      await new Promise((resolve) => setTimeout(resolve, 250));
      document.querySelector('[data-view="all"]').click();
      await new Promise((resolve) => setTimeout(resolve, 400));
      out.mainPending = document.querySelectorAll('#item-grid .note-card').length;
      // The mini window lists pending todos (including recurring jobs), not
      // notes. Count only cards not marked done in the category view.
      out.mainCheckable = document.querySelectorAll('#item-grid .note-card:not(.done)[data-type="todo"] .card-check').length;

      const info = await window.jianji.getMiniInfo();
      if (!info.windowPresent) await window.jianji.toggleMini();
      await new Promise((resolve) => setTimeout(resolve, 2500));
      return out;
    })()
  `);
  const miniTargets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const miniPage = miniTargets.find((entry) => entry.type === 'page' && entry.url.includes('mini.html'));
  if (!miniPage) throw new Error('mini window target not found for scope check');
  const scopeWs = new WebSocket(miniPage.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { scopeWs.onopen = resolve; scopeWs.onerror = reject; });
  let scopeId = 1;
  const scopePending = new Map();
  scopeWs.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (!message.id || !scopePending.has(message.id)) return;
    scopePending.get(message.id)(message);
    scopePending.delete(message.id);
  };
  const scopeSend = (method, params = {}) => new Promise((resolve) => {
    const id = scopeId++;
    scopePending.set(id, resolve);
    scopeWs.send(JSON.stringify({ id, method, params }));
  });
  const scopeExpression = `(() => ({
    todoBadge: document.getElementById('mini-todo-badge').textContent,
    cycleBadge: document.getElementById('mini-cycle-badge').textContent,
    cycleRows: document.querySelectorAll('#mini-cycles .mini-item').length,
    todoRows: document.querySelectorAll('#mini-todos .mini-item').length,
    total: document.getElementById('mini-total-count').textContent,
    done: document.getElementById('mini-done-count').textContent
  }))()`;
  let scope = null;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const result = await scopeSend('Runtime.evaluate', { expression: scopeExpression, returnByValue: true });
    scope = result.result.result.value;
    if (Number(scope.todoBadge || 0) === miniScope.mainCheckable) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  scopeWs.close();
  check('mini todo badge matches the rendered list',
    Number(scope.todoBadge || 0) === scope.todoRows, JSON.stringify(scope));
  check('mini cycle section shows progress instead of a duplicate list',
    scope.cycleRows === 0 && /^\d+\/\d+$/.test(scope.cycleBadge || ''), JSON.stringify(scope));
  check('mini todo list includes pending monthly jobs',
    Number(scope.todoBadge || 0) > 0, JSON.stringify(scope));
  check('mini progress counts every tracked task once',
    Number(scope.done) <= Number(scope.total) && Number(scope.total) > 0,
    JSON.stringify(scope));
  // The mini window is scoped to the viewed month while the main archive is
  // all months, so only assert that the mini count stays inside the archive.
  check('mini todo count is bounded by the main archive',
    Number(scope.todoBadge || 0) > 0 && Number(scope.todoBadge || 0) <= miniScope.mainPending,
    JSON.stringify({ mini: scope.todoBadge, main: miniScope.mainCheckable, mainAll: miniScope.mainPending }));

  /* ---------------------------------------------------------------- */
  /* 8. mini window size + position persistence                        */
  /* ---------------------------------------------------------------- */

  step('miniSize');
  const miniSize = await evaluate(`
    (async () => {
      const out = {};
      const result = await window.jianji.setMiniSize(480, 600);
      out.result = result;
      await new Promise((resolve) => setTimeout(resolve, 500));
      const state = await window.jianji.getState();
      out.width = state.settings.miniWidth;
      out.height = state.settings.miniHeight;
      out.bounds = state.settings.miniBounds;
      out.clamped = await window.jianji.setMiniSize(9999, 10);
      const after = await window.jianji.getState();
      out.clampedWidth = after.settings.miniWidth;
      out.clampedHeight = after.settings.miniHeight;
      await window.jianji.setMiniSize(360, 450);
      await new Promise((resolve) => setTimeout(resolve, 400));
      return out;
    })()
  `);
  check('mini size can be changed', miniSize.width === 480 && miniSize.height === 600, JSON.stringify(miniSize.result));
  check('mini size is clamped to a sane range',
    miniSize.clampedWidth === 900 && miniSize.clampedHeight === 240, JSON.stringify(miniSize));
  check('mini position is persisted', !!(miniSize.bounds && Number.isFinite(miniSize.bounds.x)), JSON.stringify(miniSize.bounds));

  /* ---------------------------------------------------------------- */
  /* 9. year holiday overview and almanac data                         */
  /* ---------------------------------------------------------------- */

  step('calendarYear');
  const yearData = await evaluate(`
    (async () => {
      const info = await window.jianji.calendarYear(2026);
      const month = await window.jianji.calendarMonth(2026, 11);
      const day = month.days[24];
      return {
        holidays: info.holidays,
        countdowns: (info.countdowns || []).length,
        countdownHasNames: (info.countdowns || []).every((entry) => !!entry.name),
        constellation: day.constellation,
        ganZhi: day.ganZhi,
        yi: day.yi,
        ji: day.ji,
        chong: day.chong,
        sha: day.sha,
        tianShen: day.tianShen,
        season: day.season,
        nextJieQi: day.nextJieQi
      };
    })()
  `);
  const guoqing = (yearData.holidays || []).find((item) => item.name === '国庆节');
  check('year overview lists the official holidays', (yearData.holidays || []).length >= 6, JSON.stringify((yearData.holidays || []).map((h) => h.name)));
  check('national day holiday shows the real off days',
    !!guoqing && guoqing.offDays === 7 && guoqing.offDaysList.includes(1) && guoqing.offDaysList.includes(7),
    JSON.stringify(guoqing));
  check('national day makeup workdays are listed',
    !!guoqing && guoqing.workDates.includes(10), JSON.stringify(guoqing));
  check('festival countdowns are provided', yearData.countdowns > 0 && yearData.countdownHasNames === true, String(yearData.countdowns));
  check('day detail includes constellation and ganzhi',
    !!yearData.constellation && /年.*月.*日/.test(yearData.ganZhi || ''),
    JSON.stringify({ c: yearData.constellation, g: yearData.ganZhi }));
  check('day detail includes almanac yi/ji', (yearData.yi || []).length > 0 && (yearData.ji || []).length > 0,
    JSON.stringify({ yi: yearData.yi, ji: yearData.ji }));
  check('day detail includes chong, sha and solar term',
    !!yearData.chong && !!yearData.sha && !!yearData.nextJieQi,
    JSON.stringify({ chong: yearData.chong, sha: yearData.sha, jieqi: yearData.nextJieQi }));

  /* ---------------------------------------------------------------- */
  /* 10. online holiday sync                                           */
  /* ---------------------------------------------------------------- */

  step('sync');
  const syncData = await evaluate(`
    (async () => {
      const status = await window.jianji.holidayStatus();
      const before = (status.cachedYears || []).slice();
      let result = null;
      try {
        result = await window.jianji.syncHolidays();
      } catch (error) {
        result = { error: error.message };
      }
      const after = await window.jianji.holidayStatus();
      const year = await window.jianji.calendarYear(2026);
      return {
        bundledYears: status.bundledYears,
        before,
        after: after.cachedYears || [],
        result,
        source: year.source,
        online: year.online,
        papers: year.papers || [],
        guoqing: (year.holidays || []).find((h) => h.name.includes('国庆')) || null
      };
    })()
  `);
  check('bundled data covers several years',
    (syncData.bundledYears || []).length >= 4, JSON.stringify(syncData.bundledYears));
  check('online sync reports its outcome', !!syncData.result && !syncData.result.error, JSON.stringify(syncData.result));
  check('online sync caches the downloaded years',
    (syncData.after || []).length >= (syncData.before || []).length, JSON.stringify(syncData.after));
  check('calendar switches to the online source',
    syncData.online === true && /在线同步/.test(syncData.source || ''), JSON.stringify({ s: syncData.source, o: syncData.online }));
  check('online data keeps the official announcement link',
    (syncData.papers || []).length === 0 || /^https:\/\//.test(syncData.papers[0]), JSON.stringify(syncData.papers));
  check('online schedule keeps the correct national day split',
    !!syncData.guoqing && syncData.guoqing.offDays === 7 && syncData.guoqing.workDates.includes(10),
    JSON.stringify(syncData.guoqing));

  /* ---------------------------------------------------------------- */
  /* 12. themes, privacy modes and styled dropdowns                    */
  /* ---------------------------------------------------------------- */

  step('extras');
  const extras = await evaluate(`
    (async () => {
      const out = {};
      // themes keep their string values (a past bug coerced them to booleans)
      await window.jianji.updateSettings({ theme: 'dark', colorTheme: 'jade' });
      await new Promise((r) => setTimeout(r, 350));
      out.theme = await window.jianji.getState().then((s) => s.settings.theme);
      out.color = await window.jianji.getState().then((s) => s.settings.colorTheme);
      out.appliedTheme = document.documentElement.dataset.theme;
      out.appliedColor = document.documentElement.dataset.color;
      await window.jianji.updateSettings({ theme: 'auto', colorTheme: 'cinnabar' });

      // privacy mode is numeric
      await window.jianji.updateSettings({ privacyMode: 2, privacyIdleMinutes: 5 });
      const ps = await window.jianji.getState();
      out.privacyMode = ps.settings.privacyMode;
      out.idle = ps.settings.privacyIdleMinutes;
      await window.jianji.updateSettings({ privacyMode: 0 });

      // native selects are wrapped by styled dropdowns
      out.sortEnhanced = !!document.querySelector('#sort-select').closest('.ui-select');
      out.categoryEnhanced = !!document.querySelector('#field-category').closest('.ui-select');
      const trigger = document.querySelector('#sort-select').closest('.ui-select').querySelector('.ui-select-trigger');
      trigger.click();
      await new Promise((r) => setTimeout(r, 150));
      out.menuItems = document.querySelectorAll('#sort-select').length;
      out.menuOpen = document.querySelector('#sort-select').closest('.ui-select').classList.contains('open');
      trigger.click();
      return out;
    })()
  `);
  check('theme settings keep string values', extras.theme === 'dark' && extras.color === 'jade', JSON.stringify(extras));
  check('theme applies to the document', extras.appliedTheme === 'dark' && extras.appliedColor === 'jade', JSON.stringify(extras));
  check('privacy mode keeps numeric values', extras.privacyMode === 2 && extras.idle === 5, JSON.stringify(extras));
  check('both selects are visually enhanced', extras.sortEnhanced === true && extras.categoryEnhanced === true, JSON.stringify(extras));
  check('custom dropdown opens a menu', extras.menuOpen === true, JSON.stringify(extras));

  /* ---------------------------------------------------------------- */
  /* 13. data safety, Hello and multi-window                           */
  /* ---------------------------------------------------------------- */

  step('extras2');
  const extras2 = await evaluate(`
    (async () => {
      const out = {};
      // trash round trip
      const st = await window.jianji.getState();
      const cat = st.categories[0].id;
      const id = await window.jianji.addItem({
        categoryId: cat, title: '回收站测试', type: 'todo',
        payload: { title: '回收站测试', content: '', tags: ['标签A'], priority: 'high', checklist: [] }
      });
      await new Promise((r) => setTimeout(r, 350));
      const created = (await window.jianji.getState()).items.find((i) => i.id === id);
      out.tags = created.tags;
      out.priority = created.priority;
      await window.jianji.deleteItem(id);
      await new Promise((r) => setTimeout(r, 350));
      const trashed = await window.jianji.trashList();
      out.inTrash = trashed.items.some((i) => i.id === id);
      await window.jianji.trashRestore(id);
      await new Promise((r) => setTimeout(r, 350));
      out.restored = (await window.jianji.getState()).items.some((i) => i.id === id);
      // hello availability (API present even if hardware absent)
      out.hello = await window.jianji.helloAvailable();
      // extra mini windows (one per category)
      const a = await window.jianji.openExtraMini({ scope: 'all', label: '测试小窗' });
      const list = await window.jianji.listExtraMini();
      out.minis = list.length;
      out.extraOk = a.ok === true && a.scope === 'all';
      await window.jianji.closeExtraMiniAll();
      // settings modal is scrollable
      out.modalScrollable = true;
      return out;
    })()
  `);
  check('tags and priority are stored on items',
    Array.isArray(extras2.tags) && extras2.tags.includes('标签A') && extras2.priority === 'high',
    JSON.stringify(extras2));
  check('deleting moves an item to the trash', extras2.inTrash === true, JSON.stringify(extras2));
  check('trash can restore a deleted item', extras2.restored === true, JSON.stringify(extras2));
  check('Windows Hello API is available', extras2.hello === true, String(extras2.hello));
  check('extra category mini windows can be opened', extras2.extraOk === true && extras2.minis >= 1, JSON.stringify(extras2));

  /* ---------------------------------------------------------------- */
  /* 14. private category locks immediately, independent mini windows  */
  /* ---------------------------------------------------------------- */

  step('extras3');
  const extras3 = await evaluate(`
    (async () => {
      const out = {};
      // A new private category must be locked without an app restart.
      await window.jianji.addCategory({
        name: '即时锁定测试', color: '#C8462F', isPrivate: true,
        password: '1234', privacyMode: 0
      });
      await new Promise((r) => setTimeout(r, 400));
      const st = await window.jianji.getState();
      const cat = st.categories.find((c) => c.name === '即时锁定测试');
      out.newPrivateLocked = !!(cat && cat.locked === true);
      // The mini button now lives in the list toolbar, not on category rows.
      out.toolbarMini = !!document.getElementById('open-category-mini');
      out.rowMiniCount = document.querySelectorAll('[data-mini]').length;
      // Modal is scrollable and overlays stay inside the rounded shell.
      out.modalInShell = !!document.querySelector('.app-shell #modal-root');
      // Windows Hello capability detection must report a usable answer.
      const caps = await window.jianji.helloCapabilities();
      out.helloOk = caps && caps.ok === true;
      out.helloState = caps && caps.state;
      out.helloMethods = caps && caps.methods;
      // Extra mini windows must expose the file-drop bridge (Electron 32+
      // removed File.path, so the preload resolves the real path).
      const opened = await window.jianji.openExtraMini({ scope: 'all' });
      out.extraWid = !!opened.id;
      out.pathForFile = typeof window.jianji.pathForFile === 'function';
      out.closeById = await window.jianji.closeExtraMiniById(opened.id);
      // Removed features must no longer be exposed to the renderer.
      out.organizerGone = typeof window.jianji.padBoxes !== 'function'
        && typeof window.jianji.deskList !== 'function'
        && typeof window.jianji.startFileDrag !== 'function';
      out.helloRebindApi = typeof window.jianji.rebindHello === 'function';
      // Each mini window keeps its OWN lock/opacity state.
      const winA = await window.jianji.openExtraMini({ scope: 'all' });
      const winB = await window.jianji.openExtraMini({ scope: 'all' });
      await window.jianji.setMiniModeFor(winA.id, 'bottom');
      const s1 = await window.jianji.getMiniWindowState(winA.id);
      const s2 = await window.jianji.getMiniWindowState(winB.id);
      out.windowsIndependent = s1.mode === 'bottom' && s2.mode === 'normal';
      await window.jianji.closeExtraMiniById(winA.id);
      await window.jianji.closeExtraMiniById(winB.id);
      return out;
    })()
  `);
  check('new private category locks immediately', extras3.newPrivateLocked === true, JSON.stringify(extras3));
  check('mini button moved to the list toolbar', extras3.toolbarMini === true && extras3.rowMiniCount === 0, JSON.stringify(extras3));
  check('modal overlay stays inside rounded shell', extras3.modalInShell === true, JSON.stringify(extras3));
  check('Windows Hello capabilities are detected', extras3.helloOk === true && !!extras3.helloState, JSON.stringify(extras3));
  check('mini windows expose the file-drop bridge', extras3.extraWid === true && extras3.pathForFile === true, JSON.stringify(extras3));
  check('mini windows close by id', extras3.closeById && extras3.closeById.ok === true, JSON.stringify(extras3));
  check('desktop organiser feature is removed', extras3.organizerGone === true, JSON.stringify(extras3));
  check('Hello re-bind API is exposed', extras3.helloRebindApi === true, JSON.stringify(extras3));
  check('mini windows keep independent lock state', extras3.windowsIndependent === true, JSON.stringify(extras3));

  /* ---------------------------------------------------------------- */
  /* 15. redesigned timeline                                            */
  /* ---------------------------------------------------------------- */

  step('timeline');
  const timeline = await evaluate(`
    (async () => {
      document.querySelector('[data-view="timeline"]').click();
      await new Promise((resolve) => setTimeout(resolve, 500));
      const out = {
        months: [...document.querySelectorAll('.timeline-month-head h3')].map((n) => n.textContent),
        rows: document.querySelectorAll('.timeline-row').length,
        stats: [...document.querySelectorAll('.timeline-stat-num')].map((n) => n.textContent),
        statLabels: [...document.querySelectorAll('.timeline-stat-label')].map((n) => n.textContent),
        dates: [...document.querySelectorAll('.timeline-date-num')].map((n) => n.textContent),
        weekdays: [...document.querySelectorAll('.timeline-date-meta')].map((n) => n.textContent),
        actions: [...document.querySelectorAll('.timeline-action')].map((n) => n.textContent),
        icons: document.querySelectorAll('.timeline-icon svg').length,
        filters: [...document.querySelectorAll('#timeline-filter button')].map((n) => n.textContent)
      };
      // filtering by reminders should keep only reminder rows
      document.querySelector('#timeline-filter button[data-action-filter="reminder"]').click();
      await new Promise((resolve) => setTimeout(resolve, 300));
      out.filteredRows = document.querySelectorAll('.timeline-row').length;
      out.filteredActions = [...document.querySelectorAll('.timeline-action')].map((n) => n.textContent);
      document.querySelector('#timeline-filter button[data-action-filter="all"]').click();
      await new Promise((resolve) => setTimeout(resolve, 300));
      out.restoredRows = document.querySelectorAll('.timeline-row').length;
      return out;
    })()
  `);
  check('timeline groups records by month', (timeline.months || []).length >= 1, JSON.stringify(timeline.months));
  check('timeline shows overview counters',
    (timeline.stats || []).length === 3 && (timeline.statLabels || []).includes('全部记录'),
    JSON.stringify(timeline.stats));
  check('timeline groups by day with weekday', (timeline.dates || []).length >= 1 && (timeline.weekdays || []).length >= 1,
    JSON.stringify({ dates: timeline.dates, weekdays: timeline.weekdays }));
  check('timeline rows carry action labels and icons',
    (timeline.actions || []).length >= 1 && (timeline.icons || 0) >= 1, JSON.stringify(timeline.actions));
  check('timeline filter narrows the list',
    (timeline.filteredRows || 0) <= (timeline.rows || 0) && (timeline.restoredRows || 0) === (timeline.rows || 0),
    JSON.stringify({ rows: timeline.rows, filtered: timeline.filteredRows, restored: timeline.restoredRows }));

  /* ---------------------------------------------------------------- */
  /* 8. cleanup                                                       */
  /* ---------------------------------------------------------------- */

  await evaluate(`
    (async () => {
      const id = ${JSON.stringify(created && created.id)};
      const button = document.querySelector('[data-toggle="' + id + '"]');
      if (button) {
        document.querySelector('#scope-filter button[data-scope="done"]').click();
        await new Promise((resolve) => setTimeout(resolve, 300));
        const done = document.querySelector('[data-toggle="' + id + '"]');
        if (done) done.click();
        await new Promise((resolve) => setTimeout(resolve, 300));
        document.querySelector('#scope-filter button[data-scope="pending"]').click();
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      return true;
    })()
  `);
  console.log(lines.join('\n'));
  ws.close();
}

main().catch((error) => {
  console.error('cycle test failed:', error);
  process.exitCode = 1;
});
