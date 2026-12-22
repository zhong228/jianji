'use strict';

const api = window.jianji;

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isRichNote(item) {
  return !!item && item.type === 'note' && String(item.content || '').startsWith('<!--rich-->');
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function timeOf(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function monthKeyOf(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

function keyOfDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

// Edge-snap folds the window down to a thin strip. Give the renderer a class
// so the strip can show a clean grip instead of a clipped piece of the list.
if (window.jianji && window.jianji.onEdgeSnap) {
  window.jianji.onEdgeSnap((side) => {
    ['top', 'bottom', 'left', 'right'].forEach((name) => {
      document.body.classList.toggle(`snapped-${name}`, name === side);
    });
  });
}

/** Small non-blocking message inside the mini window. */
function toastMini(message) {
  let node = document.querySelector('.mini-toast');
  if (!node) {
    node = document.createElement('div');
    node.className = 'mini-toast';
    document.body.appendChild(node);
  }
  node.textContent = String(message || '');
  node.classList.add('show');
  clearTimeout(toastMini.timer);
  toastMini.timer = setTimeout(() => node.classList.remove('show'), 2200);
}

/** Reminder schedule of an item, if it has one. */
function reminderOf(item) {
  const reminder = item && item.reminder;
  return reminder && reminder.enabled && reminder.nextAt ? reminder : null;
}

/** True when the item repeats on a monthly-ish cycle. */
function isMonthlyItem(item) {
  const reminder = reminderOf(item);
  if (!reminder) return false;
  return ['monthly', 'yearly', 'lunar', 'lunar-monthly'].includes(reminder.repeat);
}

/** Short label for a repeating schedule, used to tag reminder rows. */
function repeatLabel(item) {
  const reminder = reminderOf(item);
  if (!reminder) return '';
  if (reminder.repeat === 'monthly' || reminder.repeat === 'lunar-monthly') return '每月';
  if (reminder.repeat === 'yearly' || reminder.repeat === 'lunar') return '每年';
  if (reminder.repeat === 'weekly') return '每周';
  if (reminder.repeat === 'daily') return '每天';
  return '';
}

/** The month the recurring schedule starts in. */
function startMonthOf(item) {
  const reminder = reminderOf(item);
  return monthKeyOf((item && item.createdAt) || (reminder && reminder.at));
}

/**
 * True when the schedule has already started in the given month. A job that
 * begins in December must not show up as pending work in November.
 */
function startedIn(item, cycleKey) {
  const start = startMonthOf(item);
  if (!start) return true;
  return cycleKey >= start;
}

/** Completion state of a recurring item for the given month cycle. */
function cycleDone(item, cycleKey) {
  const cycles = (item && item.cycles) || {};
  return !!cycles[cycleKey];
}

/** Completion state matching the main window's pending/done scopes. */
function isDone(item, cycleKey) {
  const reminder = item && item.reminder;
  if (reminder && reminder.enabled && reminder.repeat && reminder.repeat !== 'none') {
    return cycleDone(item, cycleKey);
  }
  if (!item || !item.completed) return false;
  const stamp = item.completedAt || item.updatedAt || item.createdAt;
  return stamp ? monthKeyOf(stamp) === cycleKey : true;
}

/** A completed one-off item is open in no month, even after its month passes. */
function isOpen(item, cycleKey) {
  const reminder = item && item.reminder;
  if (reminder && reminder.enabled && reminder.repeat && reminder.repeat !== 'none') {
    return !cycleDone(item, cycleKey);
  }
  return !!(item && !item.completed);
}

/** Due timestamp inside the viewed month, for nearest-first ordering. */
function monthlyDueTime(item, cycleKey) {
  const reminder = item && item.reminder;
  if (!reminder || !reminder.at) return Infinity;
  const match = /^(\d{4})-(\d{2})$/.exec(String(cycleKey || ''));
  if (!match) return Infinity;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const at = new Date(reminder.at);
  if (Number.isNaN(at.getTime())) return Infinity;
  const lastDay = new Date(year, month, 0).getDate();
  const day = reminder.monthDay === 'last'
    ? lastDay
    : (Number.isInteger(reminder.monthDay) && reminder.monthDay >= 1 && reminder.monthDay <= 31
      ? Math.min(reminder.monthDay, lastDay)
      : Math.min(at.getDate(), lastDay));
  return new Date(year, month - 1, day, at.getHours(), at.getMinutes()).getTime();
}

function miniDueTime(item, cycleKey) {
  const reminder = reminderOf(item);
  if (!reminder) return Infinity;
  const value = isMonthlyItem(item)
    ? monthlyDueTime(item, cycleKey)
    : new Date(reminder.nextAt).getTime();
  return Number.isFinite(value) ? value : Infinity;
}

// A mini window can be scoped to one category via the query string supplied
// by the main process.
const miniParams = new URLSearchParams(window.location.search);
const windowScope = miniParams.get('scope') || 'all';
const padWid = miniParams.get('wid') || '';
let miniCategoryFilter = windowScope === 'all' ? 'all' : windowScope;

// Bottom mode used to force the window back to the bottom on a timer even
// while the pointer was inside it, which made the transparent card blink.
// Let the main process pause that guard during a real hover.
if (api.setMiniHover) {
  document.addEventListener('mouseenter', () => api.setMiniHover(true, padWid));
  document.addEventListener('mouseleave', () => api.setMiniHover(false, padWid));
  window.addEventListener('blur', () => api.setMiniHover(false, padWid));
}

let miniState = null;
let miniPanelItem = null;
let miniDraft = null;
let miniEditingId = null;

/** Apply this window's own mode/opacity to its controls. */
function applyWindowState({ mode, opacity } = {}) {
  mode = mode || 'normal';
  const locked = mode === 'bottom';
  const miniHead = document.querySelector('.mini-head');
  if (miniHead) miniHead.classList.toggle('locked', locked);
  applyActionState('bottom', mode === 'bottom');
  applyActionState('top', mode === 'top');

  const value = Math.min(100, Math.max(35, Number(opacity) || 100));
  const slider = document.getElementById('mini-opacity');
  if (slider && Number(slider.value) !== value) slider.value = String(value);
  const label = document.getElementById('mini-opacity-value');
  if (label) label.textContent = `${value}%`;
}

function applyActionState(action, active) {
  document.querySelectorAll(`[data-action="${action}"]`).forEach((button) => {
    button.classList.toggle('active', !!active);
  });
}

async function refreshWindowState() {
  try {
    const result = await api.getMiniWindowState(padWid || null);
    if (result && result.ok) applyWindowState(result);
  } catch (_) { /* ignore */ }
}

function applyMiniTheme(state) {
  const settings = (state && state.settings) || {};
  const theme = settings.theme || 'auto';
  const dark = theme === 'dark' || (theme === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.color = settings.colorTheme || 'cinnabar';
}

function render(state) {
  miniState = state;
  applyMiniTheme(state);
  // Each mini window renders its *own* state, not the shared global settings.
  refreshWindowState();

  const now = new Date();
  const todayKey = keyOfDate(now);
  const cycleKey = monthKeyOf(now);

  /* ---- category filter ---- */
  const filterCats = document.getElementById('mini-filter-cats');
  if (filterCats) {
    const categories = (state.categories || []).filter((c) => !c.locked);
    filterCats.innerHTML = categories.map((c) => `
      <button data-category="${escapeHtml(c.id)}" class="mini-cat-chip ${miniCategoryFilter === c.id ? 'active' : ''}"
        title="${escapeHtml(c.name)}"><i style="background:${escapeHtml(c.color || '#999')}"></i><span>${escapeHtml(c.name)}</span></button>
    `).join('');
    const allBtn = document.querySelector('#mini-filter button[data-category="all"]');
    if (allBtn) allBtn.classList.toggle('active', miniCategoryFilter === 'all');
  }
  const visible = (state.items || []).filter((item) => !isRichNote(item));
  const items = miniCategoryFilter === 'all'
    ? visible
    : visible.filter((item) => item.categoryId === miniCategoryFilter);
  const scopedState = { ...state, items };

  /* ---- today overview ---- */
  // Only work that is still open belongs here. Completing an item in the main
  // window used to leave it in "即将提醒" because reminders were filtered by
  // nextAt alone, ignoring the per-cycle completion state.
  const allReminders = items
    .map((item) => ({ item, reminder: reminderOf(item), due: miniDueTime(item, cycleKey) }))
    .filter((entry) => entry.reminder
      && Number.isFinite(entry.due)
      && isOpen(entry.item, cycleKey)
      && (!isMonthlyItem(entry.item) || startedIn(entry.item, cycleKey)));
  const overdue = allReminders
    .filter((entry) => entry.due < now.getTime())
    .sort((a, b) => a.due - b.due);
  const upcoming = allReminders
    .filter((entry) => entry.due >= now.getTime())
    .sort((a, b) => a.due - b.due);

  const monthly = items.filter((item) => isMonthlyItem(item) && startedIn(item, cycleKey));
  const monthlyDone = monthly.filter((item) => isDone(item, cycleKey)).length;

  // Mirror the main window's scope rules: monthly jobs are tracked per cycle
  // and shown in their own section, so plain todos must exclude them to avoid
  // counting the same task twice.
  const plainTodos = items.filter((item) => {
    if (item.type !== 'todo' || isMonthlyItem(item)) return false;
    const start = monthKeyOf(item.createdAt || item.updatedAt || (item.reminder && item.reminder.at));
    if (!start || start > cycleKey) return false;
    if (!item.completed) return true;
    const done = monthKeyOf(item.completedAt || item.updatedAt || item.createdAt);
    return !!done && done <= cycleKey;
  });
  const plainDone = plainTodos.filter((item) => isDone(item, cycleKey)).length;
  const totalProgress = monthly.length + plainTodos.length;
  const doneProgress = monthlyDone + plainDone;
  const titleEl = document.getElementById('mini-today-title');
  if (titleEl) titleEl.textContent = `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`;
  const subEl = document.getElementById('mini-today-sub');
  if (subEl) {
    const bits = [];
    if (upcoming.length) bits.push(`${upcoming.length} 项待提醒`);
    if (overdue.length) bits.push(`${overdue.length} 项逾期`);
    if (!bits.length) bits.push('暂无待办提醒');
    subEl.textContent = bits.join(' · ');
  }
  const doneCount = document.getElementById('mini-done-count');
  const totalCount = document.getElementById('mini-total-count');
  if (doneCount) doneCount.textContent = String(doneProgress);
  if (totalCount) totalCount.textContent = String(totalProgress);
  const fill = document.getElementById('mini-progress-fill');
  if (fill) {
    const ratio = totalProgress ? Math.round((doneProgress / totalProgress) * 100) : 0;
    fill.style.width = `${ratio}%`;
  }

  /* ---- sections ---- */
  const reminders = upcoming.slice(0, 4);
  document.getElementById('mini-reminder-badge').textContent = upcoming.length ? String(upcoming.length) : '';
  document.getElementById('mini-reminders').innerHTML = reminders.length
    ? reminders.map(({ item, due }) => {
        const tag = repeatLabel(item);
        return `
        <div class="mini-item" data-item-id="${escapeHtml(item.id)}" role="button" tabindex="0">
          <span class="mini-dot"></span>
          <span class="mini-text">${escapeHtml(item.title || '未命名内容')}${tag ? `<em class="mini-repeat-tag">${tag}</em>` : ''}</span>
          <time>${escapeHtml(timeOf(due))}</time>
        </div>
      `;}).join('')
    : '<div class="mini-empty">暂无即将到来的提醒</div>';

  const overdueList = overdue.slice(0, 3);
  document.getElementById('mini-overdue-badge').textContent = overdue.length ? String(overdue.length) : '';
  document.getElementById('mini-overdue-label').classList.toggle('hidden', !overdue.length);
  document.getElementById('mini-overdue').innerHTML = overdueList.length
    ? overdueList.map(({ item, due }) => {
        const tag = repeatLabel(item);
        return `
        <div class="mini-item overdue" data-item-id="${escapeHtml(item.id)}" role="button" tabindex="0">
          <span class="mini-dot warn"></span>
          <span class="mini-text">${escapeHtml(item.title || '未命名内容')}${tag ? `<em class="mini-repeat-tag">${tag}</em>` : ''}</span>
          <time>${escapeHtml(timeOf(due))}</time>
        </div>
      `;}).join('')
    : '';

  // The "待办" list mirrors the main window's pending scope: every task that
  // is still open for the current cycle, no matter if it repeats or not.
  // Monthly jobs are tagged so the source stays obvious.
  const pendingCycles = monthly.filter((item) => isOpen(item, cycleKey));
  const plainPending = plainTodos.filter((item) => isOpen(item, cycleKey));
  const todoEntries = plainPending
    .map((item) => ({ item, cycle: false }))
    .concat(pendingCycles.map((item) => ({ item, cycle: true })))
    .sort((a, b) => {
      const da = miniDueTime(a.item, cycleKey);
      const db = miniDueTime(b.item, cycleKey);
      if (da !== db) return da - db;
      return Number(b.item.pinned) - Number(a.item.pinned)
        || new Date(b.item.updatedAt) - new Date(a.item.updatedAt);
    });
  const todos = todoEntries.slice(0, 8);
  const todoTotal = todoEntries.length;

  // The cycle section now only summarises progress: pending jobs live in the
  // unified todo list below, so nothing is listed twice.
  const cyclePercent = monthly.length ? Math.round((monthlyDone / monthly.length) * 100) : 0;
  const cycleSummary = monthly.length
    ? `<div class="mini-cycle-card">
        <div class="mini-cycle-track"><span style="width:${cyclePercent}%"></span></div>
        <div class="mini-cycle-meta">
          <span class="mini-cycle-stat done"><i></i>已完成 ${monthlyDone} 项</span>
          <span class="mini-cycle-stat pending"><i></i>待完成 ${pendingCycles.length} 项</span>
        </div>
      </div>`
    : '';
  document.getElementById('mini-cycle-badge').textContent = monthly.length ? `${monthlyDone}/${monthly.length}` : '';
  document.getElementById('mini-cycle-label').classList.toggle('hidden', !monthly.length);
  document.getElementById('mini-cycle-block')?.classList.toggle('hidden', !monthly.length);
  document.getElementById('mini-cycles').innerHTML = cycleSummary;

  document.getElementById('mini-todo-badge').textContent = todoTotal ? String(todoTotal) : '';
  document.getElementById('mini-todos').innerHTML = todos.length
    ? todos.map(({ item, cycle }) => `
        <div class="mini-item${cycle ? ' cycle-pending' : ''}" data-item-id="${escapeHtml(item.id)}" role="button" tabindex="0">
          <span class="mini-dot${cycle ? '' : ' plain'}"></span>
          <span class="mini-text">${escapeHtml(item.title || '未命名待办')}</span>
          ${cycle ? '<time class="mini-cycle-tag">每月</time>' : ''}
        </div>
      `).join('')
    : '<div class="mini-empty">待办都完成了</div>';
}

// Category filter inside the mini window.
const miniFilter = document.getElementById('mini-filter');
if (miniFilter) {
  miniFilter.addEventListener('click', async (event) => {
    const catBtn = event.target.closest('button[data-category]');
    if (catBtn && catBtn.id !== 'mini-add') {
      miniCategoryFilter = catBtn.dataset.category;
      const state = await api.getState();
      render(state);
      return;
    }
    if (event.target.closest('#mini-add')) {
      openMiniEditor(null);
    }
  });
}

/* ------------------------------------------------------------------------ *
 * Mini detail / editor sheet
 * ------------------------------------------------------------------------ */

function miniCategoryLabel(id) {
  const category = (miniState && miniState.categories || []).find((entry) => entry.id === id);
  return category ? category.name : '未分类';
}

function miniCategoryLocked(id) {
  const category = (miniState && miniState.categories || []).find((entry) => entry.id === id);
  return !!(category && category.locked);
}

function miniPanelShow(view) {
  const panel = document.getElementById('mini-editor-panel');
  if (!panel) return;
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
  document.getElementById('mini-detail-view').classList.toggle('hidden', view !== 'detail');
  document.getElementById('mini-edit-view').classList.toggle('hidden', view !== 'edit');
  document.getElementById('mini-detail-actions').classList.toggle('hidden', view !== 'detail');
  document.getElementById('mini-edit-actions').classList.toggle('hidden', view !== 'edit');
}

function miniPanelClose() {
  const panel = document.getElementById('mini-editor-panel');
  if (!panel) return;
  panel.classList.remove('open');
  panel.setAttribute('aria-hidden', 'true');
  miniPanelItem = null;
  miniDraft = null;
  miniEditingId = null;
}

function miniPanelHeading(kicker, heading) {
  const kickerEl = document.getElementById('mini-editor-kicker');
  const headingEl = document.getElementById('mini-editor-heading');
  if (kickerEl) kickerEl.textContent = kicker;
  if (headingEl) headingEl.textContent = heading;
}

function openMiniDetail(id) {
  const item = miniState && miniState.items.find((entry) => entry.id === id);
  if (!item) return;
  if (miniCategoryLocked(item.categoryId)) {
    toastMini('分类已锁定，请先解锁');
    return;
  }
  miniPanelItem = item;
  miniEditingId = null;
  miniPanelHeading('内容详情', item.title || '未命名内容');

  const cycleKey = monthKeyOf(new Date());
  const done = isDone(item, cycleKey);
  const priority = { high: '高优先级', low: '低优先级' }[item.priority] || '普通';
  const reminder = reminderOf(item);
  const meta = [
    item.type === 'todo' ? '待办' : '便签',
    miniCategoryLabel(item.categoryId),
    priority,
    (item.tags || []).join(' · '),
    reminder ? `提醒 ${timeOf(reminder.nextAt || reminder.at)}` : '',
    done ? '已完成' : ''
  ].filter(Boolean).map((text) => `<span>${escapeHtml(text)}</span>`).join('');

  const metaEl = document.getElementById('mini-detail-meta');
  if (metaEl) metaEl.innerHTML = meta;
  const contentEl = document.getElementById('mini-detail-content');
  if (contentEl) contentEl.textContent = item.content || '（无正文）';

  const extra = document.getElementById('mini-detail-extra');
  if (extra) {
    const steps = (item.checklist || []).map((step) => `
      <div class="mini-detail-step${step.done ? ' done' : ''}"><i></i>${escapeHtml(step.text || '')}</div>
    `).join('');
    extra.innerHTML = `
      ${steps ? `<div class="mini-detail-steps">${steps}</div>` : ''}
      <div class="mini-detail-meta" style="margin-top:12px">
        <span>创建 ${escapeHtml(timeOf(item.createdAt))}</span>
        <span>更新 ${escapeHtml(timeOf(item.updatedAt))}</span>
      </div>
    `;
  }

  const toggle = document.getElementById('mini-detail-toggle');
  if (toggle) toggle.textContent = done ? '重新打开' : '标记完成';
  miniPanelShow('detail');
}

function miniIsMonthDayRepeat(repeat) {
  return repeat === 'monthly' || repeat === 'yearly';
}

function miniIsLunarRepeat(repeat) {
  return repeat === 'lunar' || repeat === 'lunar-monthly';
}

function miniBuildMonthDayOptions(selected) {
  const select = document.getElementById('mini-field-monthday');
  if (!select) return;
  const previous = selected === 'last' ? 'last' : String(Number(selected) || 1);
  const options = ['<option value="last">最后一天</option>'];
  for (let day = 1; day <= 31; day += 1) options.push(`<option value="${day}">${day} 号</option>`);
  select.innerHTML = options.join('');
  select.value = previous;
  miniUpdateMonthDayAvailability();
}

function miniUpdateMonthDayAvailability() {
  const select = document.getElementById('mini-field-monthday');
  const dateInput = document.getElementById('mini-field-date');
  if (!select || !dateInput) return;
  const [year, month] = String(dateInput.value || '').split('-').map(Number);
  const last = year && month ? new Date(year, month, 0).getDate() : 31;
  for (const option of select.options) {
    if (option.value === 'last') {
      option.textContent = `最后一天（${year || ''}${month ? `/${month}` : ''} 是 ${last} 号）`;
      continue;
    }
    const day = Number(option.value);
    option.textContent = day > last ? `${day} 号（本月无此日，会按月末提醒）` : `${day} 号`;
  }
}

function miniFillReminderFields(reminder) {
  const enabled = !!(reminder && reminder.enabled);
  const enabledEl = document.getElementById('mini-field-reminder-enabled');
  if (enabledEl) enabledEl.checked = enabled;
  const at = reminder && reminder.at ? new Date(reminder.at) : null;
  const fallback = new Date();
  fallback.setHours(9, 0, 0, 0);
  const source = at && !Number.isNaN(at.getTime()) ? at : fallback;
  const dateEl = document.getElementById('mini-field-date');
  const timeEl = document.getElementById('mini-field-time');
  if (dateEl) dateEl.value = keyOfDate(source);
  if (timeEl) timeEl.value = `${pad(source.getHours())}:${pad(source.getMinutes())}`;
  const calendarEl = document.getElementById('mini-field-calendar');
  if (calendarEl) calendarEl.value = (reminder && reminder.calendar) || 'solar';
  const repeatEl = document.getElementById('mini-field-repeat');
  const repeat = (reminder && reminder.repeat) || 'none';
  if (repeatEl) repeatEl.value = repeat;
  const intervalEl = document.getElementById('mini-field-interval');
  if (intervalEl) intervalEl.value = (reminder && reminder.intervalMinutes) || 60;
  miniBuildMonthDayOptions((reminder && reminder.monthDay) || source.getDate());
  document.getElementById('mini-interval-row').classList.toggle('hidden', repeat !== 'interval');
  document.getElementById('mini-monthday-row').classList.toggle('hidden', !miniIsMonthDayRepeat(repeat));
  document.getElementById('mini-reminder-fields').classList.toggle('disabled', !enabled);
  miniUpdateReminderHint();
}

function miniBuildReminder() {
  const date = document.getElementById('mini-field-date').value;
  const time = document.getElementById('mini-field-time').value || '09:00';
  const at = date ? new Date(`${date}T${time}:00`).toISOString() : null;
  let repeat = document.getElementById('mini-field-repeat').value;
  let calendar = document.getElementById('mini-field-calendar').value;
  if (miniIsLunarRepeat(repeat)) calendar = 'lunar';
  const monthDayRaw = document.getElementById('mini-field-monthday').value;
  const monthDay = miniIsMonthDayRepeat(repeat) && monthDayRaw
    ? (monthDayRaw === 'last' ? 'last' : Math.max(1, Math.min(31, Number(monthDayRaw) || 1)))
    : null;
  return {
    enabled: document.getElementById('mini-field-reminder-enabled').checked,
    at,
    calendar,
    repeat,
    monthDay,
    intervalMinutes: Math.max(1, Number(document.getElementById('mini-field-interval').value) || 60)
  };
}

async function miniUpdateReminderHint() {
  const hint = document.getElementById('mini-reminder-hint');
  const enabledEl = document.getElementById('mini-field-reminder-enabled');
  if (!hint || !enabledEl) return;
  if (!enabledEl.checked) {
    hint.textContent = '开启后，到点会弹窗并播放提示音。';
    return;
  }
  const reminder = miniBuildReminder();
  if (!reminder.at) {
    hint.textContent = '请选择提醒日期。';
    return;
  }
  let lunarText = '';
  if (reminder.calendar === 'lunar') {
    const info = await api.lunarInfo(document.getElementById('mini-field-date').value);
    if (info) {
      reminder.lunarMonth = info.month;
      reminder.lunarDay = info.day;
      lunarText = `${info.text} · `;
    }
  }
  const preview = await api.previewReminder(reminder);
  hint.textContent = preview ? `${lunarText}下次提醒：${preview}` : `${lunarText}请选择一个未来的时间。`;
}

function miniDefaultDraft() {
  const now = new Date();
  now.setMinutes(Math.ceil(now.getMinutes() / 15) * 15, 0, 0);
  const first = (miniState && miniState.categories || []).find((category) => !category.locked);
  return {
    type: 'note',
    categoryId: miniCategoryFilter === 'all' ? (first ? first.id : '') : miniCategoryFilter,
    title: '',
    content: '',
    checklist: [],
    tags: [],
    priority: 'normal',
    attachments: [],
    completed: false,
    pinned: false,
    reminder: {
      enabled: false,
      at: `${keyOfDate(now)}T${pad(now.getHours())}:${pad(now.getMinutes())}`,
      calendar: 'solar',
      repeat: 'none',
      intervalMinutes: 60
    }
  };
}

function miniSyncCategorySelect(selected) {
  const select = document.getElementById('mini-field-category');
  if (!select) return;
  const categories = (miniState && miniState.categories || []).filter((category) => !category.locked);
  select.innerHTML = categories.map((category) => `
    <option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>
  `).join('') || '<option value="">未分类</option>';
  select.value = categories.some((category) => category.id === selected) ? selected : (categories[0] ? categories[0].id : '');
}

function openMiniEditor(id) {
  const item = id ? (miniState && miniState.items.find((entry) => entry.id === id)) : null;
  if (item && miniCategoryLocked(item.categoryId)) {
    toastMini('分类已锁定，请先解锁');
    return;
  }
  miniPanelItem = item || null;
  miniEditingId = item ? item.id : null;
  miniDraft = item ? {
    type: item.type,
    categoryId: item.categoryId,
    title: item.title,
    content: item.content,
    checklist: item.checklist || [],
    tags: item.tags || [],
    priority: item.priority || 'normal',
    attachments: item.attachments || [],
    completed: item.completed,
    pinned: !!item.pinned,
    plannedAt: item.plannedAt || null,
    deadlineAt: item.deadlineAt || null,
    reminder: item.reminder || { enabled: false }
  } : miniDefaultDraft();

  miniPanelHeading(item ? '编辑内容' : '新建内容', item
    ? (item.type === 'todo' ? '编辑待办' : '编辑便签')
    : '记点什么');
  document.querySelectorAll('#mini-editor-type button').forEach((button) => {
    button.classList.toggle('active', button.dataset.type === miniDraft.type);
  });
  document.getElementById('mini-field-title').value = miniDraft.title || '';
  document.getElementById('mini-field-content').value = miniDraft.content || '';
  document.getElementById('mini-field-tags').value = (miniDraft.tags || []).join(', ');
  document.getElementById('mini-field-priority').value = miniDraft.priority || 'normal';
  document.getElementById('mini-field-pinned').checked = miniDraft.pinned;
  document.getElementById('mini-editor-chars').textContent =
    `${((miniDraft.title || '') + (miniDraft.content || '')).length} 字`;
  miniSyncCategorySelect(miniDraft.categoryId);
  miniFillReminderFields(miniDraft.reminder);
  miniPanelShow('edit');
}

async function miniSaveEditor() {
  if (!miniDraft) return;
  try {
    const reminder = miniBuildReminder();
    if (reminder.enabled && !reminder.at) throw new Error('请选择提醒日期');
    if (reminder.calendar === 'lunar') {
      const info = await api.lunarInfo(document.getElementById('mini-field-date').value);
      if (info) {
        reminder.lunarMonth = info.month;
        reminder.lunarDay = info.day;
      }
    }
    const payload = {
      type: miniDraft.type,
      categoryId: document.getElementById('mini-field-category').value,
      payload: {
        title: document.getElementById('mini-field-title').value.trim() || '未命名内容',
        content: document.getElementById('mini-field-content').value,
        checklist: (miniDraft.checklist || []).filter((step) => String(step.text || '').trim()),
        tags: document.getElementById('mini-field-tags').value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean).slice(0, 12),
        priority: document.getElementById('mini-field-priority').value,
        attachments: miniDraft.attachments || []
      },
      completed: miniDraft.completed,
      pinned: document.getElementById('mini-field-pinned').checked,
      plannedAt: miniDraft.plannedAt || null,
      deadlineAt: miniDraft.deadlineAt || null,
      reminder
    };
    if (miniEditingId) await api.updateItem(miniEditingId, payload);
    else await api.addItem(payload);
    miniPanelClose();
    const state = await api.getState();
    render(state);
    toastMini(miniEditingId ? '内容已更新' : '内容已创建');
  } catch (error) {
    toastMini(`保存失败：${error.message || '请重试'}`);
  }
}

async function miniTogglePanelItem() {
  const item = miniPanelItem;
  if (!item) return;
  const cycleKey = monthKeyOf(new Date());
  await api.toggleItem(item.id, isMonthlyItem(item) ? cycleKey : undefined, cycleKey);
  const state = await api.getState();
  render(state);
  openMiniDetail(item.id);
}

async function miniDeletePanelItem() {
  const item = miniPanelItem;
  if (!item) return;
  if (!window.confirm(`删除「${item.title || '未命名内容'}」？可在时间轴中看到记录。`)) return;
  await api.deleteItem(item.id);
  miniPanelClose();
  const state = await api.getState();
  render(state);
  toastMini('内容已删除');
}

// Open a task from any mini section.
const miniBody = document.querySelector('.mini-body');
if (miniBody) {
  miniBody.addEventListener('click', (event) => {
    const row = event.target.closest('[data-item-id]');
    if (row) openMiniDetail(row.dataset.itemId);
  });
  miniBody.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('[data-item-id]');
    if (!row) return;
    event.preventDefault();
    openMiniDetail(row.dataset.itemId);
  });
}

// Bind the detail/editor sheet.
document.getElementById('mini-editor-close').addEventListener('click', miniPanelClose);
document.getElementById('mini-detail-edit').addEventListener('click', () => {
  if (miniPanelItem) openMiniEditor(miniPanelItem.id);
});
document.getElementById('mini-detail-toggle').addEventListener('click', miniTogglePanelItem);
document.getElementById('mini-editor-save').addEventListener('click', miniSaveEditor);
document.getElementById('mini-editor-delete').addEventListener('click', miniDeletePanelItem);
document.querySelectorAll('#mini-editor-type button').forEach((button) => {
  button.addEventListener('click', () => {
    if (!miniDraft) return;
    miniDraft.type = button.dataset.type;
    document.querySelectorAll('#mini-editor-type button').forEach((entry) => {
      entry.classList.toggle('active', entry === button);
    });
  });
});
document.getElementById('mini-field-title').addEventListener('input', miniUpdateMiniCharCount);
document.getElementById('mini-field-content').addEventListener('input', miniUpdateMiniCharCount);
function miniUpdateMiniCharCount() {
  const el = document.getElementById('mini-editor-chars');
  if (!el) return;
  const title = document.getElementById('mini-field-title').value || '';
  const content = document.getElementById('mini-field-content').value || '';
  el.textContent = `${(title + content).length} 字`;
}
document.getElementById('mini-field-reminder-enabled').addEventListener('change', () => {
  document.getElementById('mini-reminder-fields').classList.toggle('disabled',
    !document.getElementById('mini-field-reminder-enabled').checked);
  miniUpdateReminderHint();
});
document.getElementById('mini-field-repeat').addEventListener('change', () => {
  const repeat = document.getElementById('mini-field-repeat').value;
  document.getElementById('mini-interval-row').classList.toggle('hidden', repeat !== 'interval');
  document.getElementById('mini-monthday-row').classList.toggle('hidden', !miniIsMonthDayRepeat(repeat));
  miniUpdateReminderHint();
});
document.getElementById('mini-field-date').addEventListener('change', () => {
  miniUpdateMonthDayAvailability();
  miniUpdateReminderHint();
});
document.getElementById('mini-field-calendar').addEventListener('change', miniUpdateReminderHint);
document.getElementById('mini-field-time').addEventListener('change', miniUpdateReminderHint);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const panel = document.getElementById('mini-editor-panel');
  if (panel && panel.classList.contains('open')) miniPanelClose();
});

// Dropping a text file onto the mini window creates a note from its content.
document.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});
async function handleDroppedFile(filePath, fileName) {
  if (!filePath) { toastMini('无法识别该文件路径'); return; }
  const result = await api.readDroppedFile(filePath);
  if (!result) { toastMini('无法读取该文件'); return; }
  await api.addItem({
    title: result.name,
    type: 'note',
    content: result.text || '',
    categoryId: miniCategoryFilter === 'all' ? '' : miniCategoryFilter
  });
  toastMini(`已添加「${result.name}」`);
  const state = await api.getState();
  render(state);
}

// The preload bridge resolves the real file path (File.path was removed in
// Electron 32) and hands it over as a custom event.
window.addEventListener('jianji:file-dropped', (event) => {
  const detail = event.detail || {};
  handleDroppedFile(detail.path, detail.name);
});

document.addEventListener('drop', async (event) => {
  event.preventDefault();
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
  if (!file) return;
  const filePath = api.pathForFile ? api.pathForFile(file) : (file.path || '');
  if (!filePath) { toastMini('无法识别该文件路径'); return; }
  await handleDroppedFile(filePath, file.name);
});

async function setMode(mode) {
  const result = padWid
    ? await api.setMiniModeFor(padWid, mode)
    : await api.setMiniMode(mode);
  if (result && result.ok === false) {
    window.alert(result.error || '请先关闭已开启的模式');
    return;
  }
  if (result && result.mode) {
    applyActionState('bottom', result.mode === 'bottom');
    applyActionState('top', result.mode === 'top');
  }
  const miniHead = document.querySelector('.mini-head');
  const locked = result.mode === 'bottom';
  if (miniHead) miniHead.classList.toggle('locked', locked);
  refreshWindowState();
}

// Bind every action button in this window so a click only affects the window
// it was pressed in.
document.querySelectorAll('[data-action="main"]').forEach((button) => {
  button.addEventListener('click', () => api.showWindow());
});
document.querySelectorAll('[data-action="close"]').forEach((button) => {
  button.addEventListener('click', async () => {
    // Extra windows close themselves; only the primary mini toggles showMini.
    const closed = await api.closeSelfMini(padWid);
    if (!closed.ok) api.toggleMini();
  });
});
document.querySelectorAll('[data-action="bottom"]').forEach((button) => {
  button.addEventListener('click', () => setMode('bottom'));
});
document.querySelectorAll('[data-action="top"]').forEach((button) => {
  button.addEventListener('click', () => setMode('top'));
});

const opacitySlider = document.getElementById('mini-opacity');
if (opacitySlider) {
  opacitySlider.addEventListener('input', (event) => {
    const value = Number(event.target.value);
    const label = document.getElementById('mini-opacity-value');
    if (label) label.textContent = `${value}%`;
    if (padWid) api.setMiniOpacityFor(padWid, value);
    else api.setMiniOpacity(value);
  });
}

// The opacity slider lives behind a header button so the default view stays
// focused on the reminders.
const opacityToggle = document.getElementById('mini-opacity-toggle');
const opacityPanel = document.getElementById('mini-opacity-panel');
if (opacityToggle && opacityPanel) {
  opacityToggle.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = opacityPanel.classList.toggle('open');
    opacityToggle.classList.toggle('active', open);
    opacityToggle.title = open ? '收起透明度设置' : '调整透明度';
    if (open) {
      const slider = document.getElementById('mini-opacity');
      if (slider) slider.focus({ preventScroll: true });
    }
  });
  // A translucent window lets clicks fall through to whatever is underneath,
  // so keep presses inside the panel from reaching other applications.
  opacityPanel.addEventListener('mousedown', (event) => event.stopPropagation());
  opacityPanel.addEventListener('pointerdown', (event) => event.stopPropagation());
  // Clicking anywhere else closes the panel again.
  document.addEventListener('click', (event) => {
    if (!opacityPanel.classList.contains('open')) return;
    if (opacityPanel.contains(event.target) || opacityToggle.contains(event.target)) return;
    opacityPanel.classList.remove('open');
    opacityToggle.classList.remove('active');
    opacityToggle.title = '调整透明度';
  });
}

// A real mouse press makes Windows raise the mini window's Z-order even with
// WS_EX_NOACTIVATE set. Immediately re-pin it to the bottom in locked mode so
// it never visibly jumps in front of other windows.
['mousedown', 'pointerdown', 'touchstart'].forEach((type) => {
  document.addEventListener(type, () => {
    if (window.jianji && window.jianji.pinMiniBottom) {
      window.jianji.pinMiniBottom().catch(() => {});
    }
  }, { capture: true, passive: true });
});

api.onStateUpdated((state) => {
  try {
    render(state);
  } catch (error) {
    // Never leave the mini window blank when a render step fails.
    console.error('[mini] render failed:', error);
    const body = document.getElementById('mini-body');
    if (body && !body.querySelector('.mini-error')) {
      const note = document.createElement('div');
      note.className = 'mini-empty mini-error';
      note.textContent = '内容渲染出错，请重开小窗';
      body.appendChild(note);
    }
  }
});
api.onReminder(() => {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 820;
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
    setTimeout(() => ctx.close(), 500);
  } catch (_) {
    /* ignore */
  }
});

const notesView = document.getElementById('mini-shell-main');
if (notesView) notesView.classList.remove('hidden');
api.getState().then(render);

/* Per-category windows can be resized without making the transparent window
   natively resizable, which otherwise accumulates DPI padding on edge snap. */
(function bindResizeGrip() {
  const grip = document.getElementById('mini-resize-grip');
  const shell = document.querySelector('.mini-shell');
  if (!grip || !shell || !padWid) return;
  grip.classList.remove('hidden');
  let drag = null;
  let pending = null;
  const clamp = (value) => Math.min(900, Math.max(240, Math.round(value)));
  const apply = () => {
    if (!pending) return;
    const size = pending;
    pending = null;
    api.resizeExtraMini(padWid, size.w, size.h).catch(() => {});
  };
  grip.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    const rect = shell.getBoundingClientRect();
    drag = { x: event.clientX, y: event.clientY, w: rect.width, h: rect.height };
  });
  grip.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const w = clamp(drag.w + event.clientX - drag.x);
    const h = clamp(drag.h + event.clientY - drag.y);
    pending = { w, h };
    shell.style.width = `${w}px`;
    shell.style.height = `${h}px`;
    if (!grip._timer) grip._timer = setTimeout(() => { grip._timer = null; apply(); }, 80);
  });
  const finish = () => {
    if (!drag) return;
    drag = null;
    if (grip._timer) { clearTimeout(grip._timer); grip._timer = null; }
    apply();
  };
  grip.addEventListener('pointerup', finish);
  grip.addEventListener('pointercancel', finish);
})();
