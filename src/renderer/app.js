'use strict';

const api = window.jianji;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const ICONS = {
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M9 4h6l-1 6 3 3H7l3-3-1-6zM12 13v7"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="10" rx="2.5"/><path d="M8 10V7a4 4 0 018 0v3"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  note: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3.5 7a2 2 0 012-2h4l2 2.5h7a2 2 0 012 2V18a2 2 0 01-2 2h-13a2 2 0 01-2-2V7z"/></svg>',
  chevronLeft: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  chevronRight: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>'
};

const COLORS = ['#C8462F', '#D98E3A', '#4F8A70', '#4B6EA8', '#8B5E9C', '#6B6560'];

const ACTION_LABELS = {
  'item-add': '新建内容',
  'item-update': '编辑内容',
  'item-delete': '删除内容',
  'item-complete': '标记完成',
  'item-reopen': '重新打开',
  'reminder': '提醒触发',
  'category-add': '新建分类',
  'category-update': '更新分类',
  'category-delete': '删除分类'
};

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const CN_NUMBERS = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12
};

function parseNumberToken(token) {
  const raw = String(token || '').trim();
  if (/^\d+$/.test(raw)) return Number(raw);
  if (Object.prototype.hasOwnProperty.call(CN_NUMBERS, raw)) return CN_NUMBERS[raw];
  return null;
}

/** Parse a Chinese quick-add phrase into title, time, priority and category. */
function parseQuickAddText(raw) {
  let text = String(raw || '').trim();
  if (!text) return null;
  let priority = 'normal';
  const priorityMatch = text.match(/[!！]\s*(高|低|普通|中)/);
  if (priorityMatch) {
    priority = priorityMatch[1] === '高' ? 'high'
      : priorityMatch[1] === '低' ? 'low' : 'normal';
    text = text.replace(priorityMatch[0], ' ');
  }
  const categoryNames = [];
  text = text.replace(/[#＃]([^\s#＃]+)/g, (_all, name) => {
    categoryNames.push(String(name));
    return ' ';
  });

  const now = new Date();
  let datePart = false;
  let dayDelta = null;
  let monthDay = null;
  const monthDayMatch = text.match(/(\d{1,2})月(\d{1,2})[日号]/);
  if (monthDayMatch) {
    monthDay = { month: Number(monthDayMatch[1]), day: Number(monthDayMatch[2]) };
    datePart = true;
    text = text.replace(monthDayMatch[0], ' ');
  } else if (/大后天/.test(text)) {
    dayDelta = 3; datePart = true; text = text.replace(/大后天/, ' ');
  } else if (/后天/.test(text)) {
    dayDelta = 2; datePart = true; text = text.replace(/后天/, ' ');
  } else if (/明天|明日/.test(text)) {
    dayDelta = 1; datePart = true; text = text.replace(/明天|明日/, ' ');
  } else if (/今天|今日/.test(text)) {
    dayDelta = 0; datePart = true; text = text.replace(/今天|今日/, ' ');
  } else {
    const weekMatch = text.match(/(下)?周([一二三四五六日天])/);
    if (weekMatch) {
      const target = weekMatch[2] === '日' || weekMatch[2] === '天' ? 0 : Number(CN_NUMBERS[weekMatch[2]] || 0);
      const current = now.getDay();
      dayDelta = (target - current + 7) % 7 || 7;
      if (weekMatch[1]) dayDelta += 7;
      datePart = true;
      text = text.replace(weekMatch[0], ' ');
    }
  }

  let hour = null;
  let minute = 0;
  let timePart = false;
  const colonMatch = text.match(/(上午|中午|下午|晚上|夜里)?\s*(\d{1,2}|[一二两三四五六七八九十]+)\s*[:：]\s*(\d{1,2})/);
  const oClockMatch = text.match(/(上午|中午|下午|晚上|夜里)?\s*(\d{1,2}|[一二两三四五六七八九十]+)\s*点(半)?/);
  const match = colonMatch || oClockMatch;
  if (match) {
    hour = parseNumberToken(match[2]);
    minute = colonMatch ? Number(colonMatch[3]) : (match[3] ? 30 : 0);
    const period = match[1] || '';
    if (/下午|晚上|夜里/.test(period) && hour < 12) hour += 12;
    if (/中午/.test(period) && hour < 12) hour = 12;
    if (!period && colonMatch && hour < 8) hour += 12;
    timePart = true;
    text = text.replace(match[0], ' ');
  }

  const when = new Date(now);
  if (monthDay) {
    when.setMonth(monthDay.month - 1, monthDay.day);
    if (when < now) when.setFullYear(when.getFullYear() + 1);
  } else if (dayDelta !== null) {
    when.setDate(when.getDate() + dayDelta);
  }
  if (hour !== null) {
    when.setHours(hour, minute, 0, 0);
    if (!datePart && when < now) when.setDate(when.getDate() + 1);
  } else if (datePart) {
    when.setHours(9, 0, 0, 0);
  }
  return {
    title: text.replace(/\s+/g, ' ').trim() || String(raw).trim(),
    type: datePart || timePart || /待办|提醒/.test(raw) ? 'todo' : 'note',
    priority,
    at: datePart || timePart ? when.toISOString() : null,
    categoryNames,
    tags: []
  };
}

function toLocalDateTimeInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${keyOfDate(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toIsoOrNull(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Visual identity for every timeline action: icon plus colour tone. */
const TIMELINE_ACTION_META = {
  'item-add': { label: ACTION_LABELS['item-add'], icon: ICONS.plus, tone: 'add' },
  'item-update': { label: ACTION_LABELS['item-update'], icon: ICONS.note, tone: 'update' },
  'item-delete': { label: ACTION_LABELS['item-delete'], icon: ICONS.trash, tone: 'delete' },
  'item-complete': { label: ACTION_LABELS['item-complete'], icon: ICONS.check, tone: 'complete' },
  'item-reopen': { label: ACTION_LABELS['item-reopen'], icon: ICONS.clock, tone: 'reopen' },
  'reminder': { label: ACTION_LABELS['reminder'], icon: ICONS.clock, tone: 'reminder' },
  'category-add': { label: ACTION_LABELS['category-add'], icon: ICONS.folder, tone: 'add' },
  'category-update': { label: ACTION_LABELS['category-update'], icon: ICONS.folder, tone: 'update' },
  'category-delete': { label: ACTION_LABELS['category-delete'], icon: ICONS.trash, tone: 'delete' }
};

let state = { categories: [], items: [], timeline: [], settings: {} };
let currentView = 'all';
let categoryFilter = null;
let typeFilter = 'all';
let searchTerm = '';
let sortMode = 'due';
let editingId = null;
let draft = null;
let editorBaseline = null;
let calendarCursor = new Date();
let calendarMode = 'month'; // month | week | day
let selectedDay = keyOfDate(new Date());
let cycleCursor = monthKeyOf(new Date());
let listScope = 'all';
let timelineFilter = 'all';
let batchMode = false;
const batchSelected = new Set();
const undoStack = [];
let dragItemId = null;
let tagFilter = '';
const calendarInfoCache = new Map();

function isRichNote(item) {
  return !!item && item.type === 'note' && String(item.content || '').startsWith('<!--rich-->');
}

function contentItems() {
  return state.items.filter((item) => !isRichNote(item));
}

let noteId = null;
let noteCreateMode = false;
let noteDirty = false;
let noteSaving = false;
let noteSaveQueued = false;
let noteSearch = '';
let noteFolder = '';
let noteFolderId = '';
let notePinned = false;
let noteSaveTimer = null;
let noteEditor = null;
let noteToolkit = null;
let noteMetaTimer = null;

function noteManualSaveEnabled() {
  return !!(state && state.settings && state.settings.noteManualSave);
}

function syncNoteManualSaveButton() {
  const on = noteManualSaveEnabled();
  $$('#note-save-mode .save-mode-btn').forEach((btn) => {
    const active = (btn.dataset.saveMode === 'manual') === on;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  const status = $('#note-status');
  if (status && !/^(保存中|保存失败)/.test(status.textContent || '')) {
    status.textContent = on ? '手动保存 · 需点保存' : '自动保存 · 已就绪';
  }
  noteUmoPost({ type: 'jianji-umo-mode', manual: on });
}

const NOTES_ICON_LIST = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>';
const NOTES_ICON_EXPAND = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M13 9l3 3-3 3"/>';
const NOTES_ICON_NAV = '<path d="M4 6h16M4 12h16M4 18h16"/>';

function syncNotesChrome() {
  const hidden = document.body.classList.contains('notes-hide-list');
  const navShown = document.body.classList.contains('notes-show-nav');
  [$('#notes-toggle-list'), $('#notes-bar-list')].forEach((btn) => {
    if (!btn) return;
    btn.title = hidden ? '展开笔记列表' : '收起笔记列表';
    btn.setAttribute('aria-label', btn.title);
    btn.classList.toggle('active', hidden);
    btn.innerHTML = `<svg viewBox="0 0 24 24">${hidden ? NOTES_ICON_EXPAND : NOTES_ICON_LIST}</svg>`;
  });
  [$('#notes-toggle-nav'), $('#notes-bar-nav')].forEach((btn) => {
    if (!btn) return;
    btn.title = navShown ? '隐藏主导航' : '显示主导航';
    btn.setAttribute('aria-label', btn.title);
    btn.classList.toggle('active', navShown);
    btn.innerHTML = `<svg viewBox="0 0 24 24">${NOTES_ICON_NAV}</svg>`;
  });
}

function toggleNotesList() {
  const hidden = document.body.classList.toggle('notes-hide-list');
  if (!hidden) document.body.classList.remove('notes-show-nav');
  syncNotesChrome();
}

function toggleNotesNav() {
  const shown = document.body.classList.toggle('notes-show-nav');
  if (shown) document.body.classList.remove('notes-hide-list');
  syncNotesChrome();
}

function exitUmoFullscreenFromParent() {
  document.body.classList.remove('umo-word-fullscreen');
  const frame = $('#note-umo-frame');
  if (frame && frame.contentWindow) {
    frame.contentWindow.postMessage({ type: 'jianji-umo-exit-fullscreen' }, '*');
    frame.contentWindow.postMessage({ type: 'jianji-umo-blur' }, '*');
  }
}

function guardNoteSwitch(action) {
  if (!noteManualSaveEnabled() || !noteDirty || !noteId) return true;
  openModal(`
    <h3>当前笔记有未保存的修改</h3>
    <p>可选择先保存再继续，或直接放弃本次修改继续；也可以取消并留在当前笔记。</p>
    <div class="modal-actions">
      <button class="ghost-btn" data-cancel>取消</button>
      <button class="danger-ghost" data-discard>不保存继续</button>
      <button class="primary-btn" data-save>保存并继续</button>
    </div>
  `, (modal, close) => {
    $('[data-cancel]', modal).addEventListener('click', close);
    $('[data-discard]', modal).addEventListener('click', () => {
      noteDirty = false;
      close();
      action();
    });
    $('[data-save]', modal).addEventListener('click', async () => {
      await saveNote(true);
      noteDirty = false;
      close();
      action();
    });
  });
  return false;
}

function openNoteGuide() {
  openModal(`
    <h3>笔记功能说明</h3>
    <div class="note-guide">
      <section>
        <h4>文字与格式</h4>
        <p><b>先选中文字</b>，再点工具栏的加粗、斜体、下划线、删除线、高亮、文字颜色、上下标或清除格式。字体、字号、A- / A+ 与正文样式在第二排。</p>
      </section>
      <section>
        <h4>段落与列表</h4>
        <p>项目符号、编号列表、待办清单（可勾选完成）、左/中/右对齐、增加/减少缩进、引用、代码块与分隔线，都在工具栏中。撤销 / 重做支持 Ctrl+Z / Ctrl+Y。</p>
      </section>
      <section>
        <h4>图片操作（WPS 式）</h4>
        <p>点击工具栏「插入图片」或直接把图片拖进笔记。点击任意图片后，上方会出现<b>常显悬浮工具栏</b>：替换、裁剪、对齐、文字环绕、宽度、左右旋转、上移/下移图层与删除；也可拖图片上的<b>圆形手柄</b>直接缩放。点工具栏里任意功能、或点其他地方后工具栏才会关闭。「整理图片排版」可一键统一宽度并居中。</p>
      </section>
      <section>
        <h4>视频操作</h4>
        <p>点击「插入视频」或直接把视频拖进笔记。点击视频后可输入宽度或删除，拖动右下角/右侧/底部手柄可调整播放窗大小；导出备份时视频会自动一起打包，导入时自动还原。</p>
      </section>
      <section>
        <h4>表格、查找与打印</h4>
        <p>「插入链接」「插入表格」「查找替换（Ctrl+F）」「打印当前笔记」和「页面缩放」位于第二排右侧。搜索笔记请使用左侧「搜索笔记」框与「全部文件夹」筛选。</p>
      </section>
      <section>
        <h4>标题、标签与导出</h4>
        <p>在左侧「我的笔记」栏顶部可直接编辑当前笔记的标题与标签，点击已选中的笔记卡片会聚焦标题；底部「导出 Word」会生成保留粗体、颜色、列表、表格与图片的 .docx 文档，与整机备份互不影响。</p>
      </section>
      <section>
        <h4>保存方式</h4>
        <p>底部「自动保存 / 手动保存」分段开关会常显当前模式，默认自动保存；切换到手动保存后<b>只有点「保存」按钮才会写入</b>，切换或新建笔记时会提示先保存，避免丢失内容。</p>
      </section>
    </div>
    <div class="modal-actions">
      <button class="primary-btn" data-guide-close type="button">知道了</button>
    </div>
  `, (modal, close) => {
    const btn = $('[data-guide-close]', modal);
    if (btn) btn.addEventListener('click', close);
  });
}
let noteSavedRange = null;
let noteCurrentFontSize = 14;

/* ------------------------------------------------------------------ */
/* utilities                                                           */
/* ------------------------------------------------------------------ */

function pad(n) {
  return String(n).padStart(2, '0');
}

function keyOfDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Cycle key in YYYY-MM form for the month a date belongs to. */
function monthKeyOf(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

function monthLabel(key) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  return match ? `${match[1]}年${Number(match[2])}月` : '';
}

function shiftMonth(key, delta) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!match) return key;
  const date = new Date(Number(match[1]), Number(match[2]) - 1 + delta, 1);
  return monthKeyOf(date);
}

/** True when the item repeats on a monthly-ish cycle. */
function isMonthlyItem(item) {
  const reminder = item && item.reminder;
  if (!reminder || !reminder.enabled) return false;
  return reminder.repeat === 'monthly' || reminder.repeat === 'yearly' ||
    reminder.repeat === 'lunar' || reminder.repeat === 'lunar-monthly';
}

/** True when the item repeats at all (any period). */
function isRecurringItem(item) {
  const reminder = item && item.reminder;
  if (!reminder || !reminder.enabled) return false;
  return reminder.repeat && reminder.repeat !== 'none';
}

/**
 * Due date of a monthly/yearly job inside the viewed month. Uses the
 * anchored day number (or month end) so the card always shows a date that
 * belongs to the month the user is browsing.
 */
function monthlyDueText(item, cycleKey) {
  const reminder = item && item.reminder;
  if (!reminder || !reminder.at) return '';
  const match = /^(\d{4})-(\d{2})$/.exec(String(cycleKey || ''));
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const at = new Date(reminder.at);
  if (Number.isNaN(at.getTime())) return '';
  const lastDay = new Date(year, month, 0).getDate();
  let day;
  if (reminder.monthDay === 'last') {
    day = lastDay;
  } else if (Number.isInteger(reminder.monthDay) && reminder.monthDay >= 1 && reminder.monthDay <= 31) {
    day = Math.min(reminder.monthDay, lastDay);
  } else {
    day = Math.min(at.getDate(), lastDay);
  }
  const due = new Date(year, month - 1, day, at.getHours(), at.getMinutes());
  return `${year}-${pad(month)}-${pad(due.getDate())} ${pad(due.getHours())}:${pad(due.getMinutes())}`;
}

/**
 * Completion state of a recurring item within the currently viewed cycle.
 * Monthly/yearly jobs key on YYYY-MM; other repeats key on their own period.
 */
function cycleStateOf(item, cycleKey, viewMonth = cycleCursor) {
  const cycles = (item && item.cycles) || {};
  const reminder = item && item.reminder;
  // One-off items (todos and notes) are frozen in the month they were
  // completed. Older data has no completedAt, so updatedAt is the best
  // available completion timestamp.
  if (!reminder || !reminder.enabled || reminder.repeat === 'none') {
    if (!item.completed) return { done: false, key: '' };
    const stamp = item.completedAt || item.updatedAt || item.createdAt;
    const doneMonth = stamp ? monthKeyOf(stamp) : '';
    return { done: doneMonth === viewMonth, key: doneMonth };
  }
  // A null cycle means the schedule has not started in the viewed month.
  if (!cycleKey) return { done: false, key: '' };
  return { done: !!cycles[cycleKey], key: cycleKey };
}

/** Completion state shown in the global archive (no month context). */
function globalDoneOf(item) {
  const reminder = item && item.reminder;
  const recurring = reminder && reminder.enabled && reminder.repeat && reminder.repeat !== 'none';
  if (!recurring) return !!item.completed;
  const monthKey = monthKeyOf(new Date());
  return cycleStateOf(item, cycleKeyForItem(item, monthKey), monthKey).done;
}

/** Done state used by cards: month-aware in a category, global in the archive. */
function doneForDisplay(item, monthKey) {
  if (!monthKey) return globalDoneOf(item);
  return cycleStateOf(item, cycleKeyForItem(item, monthKey), monthKey).done;
}

/**
 * Which list an item belongs to in the month being viewed. One-off items
 * completed in another month are archived out of both pending and done views.
 */
function itemScopeFor(item, cycleKey, viewMonth = cycleCursor) {
  const reminder = item && item.reminder;
  const recurring = reminder && reminder.enabled && reminder.repeat && reminder.repeat !== 'none';
  if (recurring) {
    if (!cycleKey) return null;
    return (item.cycles || {})[cycleKey] ? 'done' : 'pending';
  }
  if (!item.completed) {
    const start = monthKeyOf(item.createdAt || item.updatedAt || (reminder && reminder.at));
    if (start && viewMonth && start > viewMonth) return null;
    return 'pending';
  }
  const stamp = item.completedAt || item.updatedAt || item.createdAt;
  const doneMonth = stamp ? monthKeyOf(stamp) : '';
  return doneMonth === viewMonth ? 'done' : null;
}

/**
 * The cycle a recurring item belongs to for the month being viewed.
 * A repeating job belongs to every month from the month it was created,
 * not from reminder.at: reminder.at is the NEXT occurrence and is often in
 * a later month than the one where the user actually created the job.
 */
function cycleKeyForItem(item, cycleKey) {
  const reminder = item && item.reminder;
  // Plain todos use item.completed, NOT the per-cycle map. Returning a cycle
  // key here would make the main process toggle write cycles[YYYY-MM] while
  // the renderer keeps reading item.completed - the checkbox never updates
  // and the task looks impossible to complete.
  if (!reminder || !reminder.enabled || reminder.repeat === 'none') return null;
  if (!cycleKey) return null;
  const start = monthKeyOf(item.createdAt || reminder.at);
  if (start && cycleKey < start) return null;
  return cycleKey;
}

/**
 * Timestamp used for "nearest first" sorting. Monthly/yearly jobs are
 * anchored to the month being viewed because their nextAt points at a later
 * occurrence; everything without a usable time sinks to the end.
 */
/** Pending state used by sidebar counts: current month, same scope rules as the list. */
function pendingInCurrentCycle(item) {
  const cycleKey = cycleKeyForItem(item, cycleCursor);
  return itemScopeFor(item, cycleKey) === 'pending';
}

/** Whether an item belongs to the viewed month at all (either scope). */
function existsInCurrentCycle(item) {
  const cycleKey = cycleKeyForItem(item, cycleCursor);
  return itemScopeFor(item, cycleKey) !== null;
}

/** One definition of "today", shared by the sidebar badge and the list. */
function todayItems() {
  const today = keyOfDate(new Date());
  const monthKey = monthKeyOf(new Date());
  return contentItems().filter((item) => {
    if (!isRecurringItem(item) && item.completed) return false;
    if (isRecurringItem(item) && cycleStateOf(item, cycleKeyForItem(item, monthKey), monthKey).done) return false;
    const reminder = item && item.reminder;
    const stamps = [item.plannedAt, item.deadlineAt, reminder && reminder.enabled && reminder.nextAt].filter(Boolean);
    if (isMonthlyItem(item)) {
      const due = monthlyDueText(item, monthKey);
      if (due) stamps.push(new Date(due.replace(' ', 'T')).toISOString());
    }
    return stamps.some((stamp) => keyOfDate(stamp) === today);
  });
}

function dueTimeOf(item) {
  const reminder = item && item.reminder;
  let value = null;
  if (isMonthlyItem(item)) {
    const cycleKey = cycleKeyForItem(item, cycleCursor);
    value = cycleKey ? monthlyDueText(item, cycleKey) : null;
  } else if (item.deadlineAt) {
    value = item.deadlineAt;
  } else if (item.plannedAt) {
    value = item.plannedAt;
  } else if (reminder && reminder.enabled) {
    value = reminder.nextAt;
  }
  if (!value) return Infinity;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : Infinity;
}

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${keyOfDate(date)} ${formatTime(date)}`;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function friendlyToastMessage(message, fallback = '请稍后重试') {
  const raw = String(message == null ? '' : message).trim();
  if (!raw) return fallback;
  const match = raw.match(/Error invoking remote method[^\n]*?Error:\s*([^\n]+)/i);
  if (match && match[1]) return match[1].trim();
  if (/^Error invoking remote method/i.test(raw)) return fallback;
  return raw;
}

function toast(title, message, isError = false) {
  const root = $('#toast-root');
  const node = document.createElement('div');
  node.className = `toast${isError ? ' error' : ''}`;
  node.innerHTML = `<strong>${escapeHtml(title)}</strong><span>${escapeHtml(friendlyToastMessage(message))}</span>`;
  root.appendChild(node);
  setTimeout(() => node.remove(), 3200);
}

function toastWithAction(title, message, actionLabel, action) {
  const root = $('#toast-root');
  if (!root) return;
  const node = document.createElement('div');
  node.className = 'toast';
  node.innerHTML = `<strong>${escapeHtml(title)}</strong><span>${escapeHtml(message || '')}</span>`;
  if (actionLabel && action) {
    const button = document.createElement('button');
    button.className = 'toast-action';
    button.textContent = actionLabel;
    button.addEventListener('click', () => { action(); node.remove(); });
    node.appendChild(button);
  }
  root.appendChild(node);
  setTimeout(() => node.remove(), 5200);
}

function toastReminder(entry) {
  const root = $('#toast-root');
  if (!root) return;
  const node = document.createElement('div');
  node.className = 'toast reminder-toast';
  node.innerHTML = `<strong>到时间了 · ${escapeHtml(entry.title || '')}</strong><span>${escapeHtml(entry.body || '有一条提醒到期')}</span>`;
  const actions = document.createElement('div');
  actions.className = 'toast-reminder-actions';
  [['10 分钟', 10], ['1 小时', 60], ['明天', 1440]].forEach(([label, minutes]) => {
    const button = document.createElement('button');
    button.className = 'toast-action';
    button.textContent = label;
    button.addEventListener('click', async () => {
      await api.snoozeItem(entry.id, minutes);
      applyState(await api.getState());
      node.remove();
    });
    actions.appendChild(button);
  });
  node.appendChild(actions);
  root.appendChild(node);
  setTimeout(() => node.remove(), 12000);
}

async function pushUndo(label) {
  const state = await api.getState();
  undoStack.push({ label, items: clone(state.items || []), trash: clone(state.trash || []) });
  if (undoStack.length > 20) undoStack.shift();
}

async function undoLast() {
  const entry = undoStack.pop();
  if (!entry) {
    toast('没有可撤销的操作', '最近没有可撤销的修改');
    return;
  }
  await api.restoreSnapshot({ items: entry.items, trash: entry.trash });
  applyState(await api.getState());
  toast('已撤销', entry.label);
}

function renderBatchBar() {
  const bar = $('#batch-bar');
  if (!bar) return;
  bar.classList.toggle('hidden', !batchMode);
  const count = $('#batch-count');
  if (count) count.textContent = `已选 ${batchSelected.size} 项`;
  const select = $('#batch-category');
  if (select && select.options.length <= 1) {
    select.innerHTML = '<option value="">改分类…</option>' + state.categories.map((category) =>
      `<option value="${category.id}">${escapeHtml(category.name)}</option>`).join('');
  }
}

function setBatchMode(enabled) {
  batchMode = enabled;
  if (!enabled) batchSelected.clear();
  const toggle = $('#batch-toggle');
  if (toggle) toggle.classList.toggle('active', enabled);
  renderBatchBar();
  renderView();
  if (enabled) toast('批量模式', '点选卡片左上角的圆圈选择内容，可批量完成、改分类或删除');
}

function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.18].forEach((offset, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = index === 0 ? 740 : 940;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.16, ctx.currentTime + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + offset + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.17);
    });
    setTimeout(() => ctx.close(), 600);
  } catch (_) {
    /* audio is a nice-to-have */
  }
}

/* ------------------------------------------------------------------ */
/* modal                                                               */
/* ------------------------------------------------------------------ */

function openModal(content, onMount) {
  const root = $('#modal-root');
  // Keep the action row pinned while the body scrolls.
  const actionsMatch = content.match(/<div class="modal-actions">[\s\S]*?<\/div>\s*$/);
  const actions = actionsMatch ? actionsMatch[0] : '';
  const body = actions ? content.slice(0, actionsMatch.index) : content;
  root.innerHTML = `<div class="modal-backdrop"><div class="modal"><div class="modal-scroll">${body}</div>${actions}</div></div>`;
  const backdrop = $('.modal-backdrop', root);
  const close = () => {
    root.innerHTML = '';
  };
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) close();
  });
  if (onMount) onMount($('.modal', root), close);
  return close;
}

function openHelpCenter() {
  const help = window.JIANJI_HELP;
  if (!help || !Array.isArray(help.sections)) {
    toast('帮助中心', '帮助内容没有加载，请重启简记后再试', true);
    return;
  }
  const sectionHtml = help.sections.map((section, index) => {
    const steps = Array.isArray(section.steps)
      ? `<ol>${section.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`
      : '';
    const notes = Array.isArray(section.notes) && section.notes.length
      ? `<div class="help-notes">${section.notes.map((note) => `<p>${escapeHtml(note)}</p>`).join('')}</div>`
      : '';
    return `
      <section class="help-section${index === 0 ? ' active' : ''}" data-help-section="${escapeHtml(section.id)}">
        <div class="help-section-head">
          <span class="help-section-icon">${escapeHtml(section.icon || String(index + 1))}</span>
          <div><h3>${escapeHtml(section.title)}</h3><p>${escapeHtml(section.summary || '')}</p></div>
        </div>
        ${steps}
        ${notes}
      </section>`;
  }).join('');
  const navHtml = help.sections.map((section, index) => `
    <button class="help-nav-item${index === 0 ? ' active' : ''}" data-help-nav="${escapeHtml(section.id)}" type="button">
      <span>${escapeHtml(section.icon || String(index + 1))}</span>${escapeHtml(section.title)}
    </button>
  `).join('');
  openModal(`
    <div class="help-center">
      <div class="help-hero">
        <div><span class="help-version">v${escapeHtml(help.version)}</span><h2>${escapeHtml(help.title)}</h2><p>${escapeHtml(help.intro)}</p></div>
        <button class="ghost-btn" data-close-help type="button">关闭</button>
      </div>
      <div class="help-body">
        <nav class="help-nav">${navHtml}</nav>
        <div class="help-content">${sectionHtml}</div>
      </div>
    </div>
  `, (modal, close) => {
    $('[data-close-help]', modal).addEventListener('click', close);
    $$('[data-help-nav]', modal).forEach((button) => {
      button.addEventListener('click', () => {
        const id = button.dataset.helpNav;
        $$('[data-help-nav]', modal).forEach((node) => node.classList.toggle('active', node === button));
        $$('[data-help-section]', modal).forEach((node) => node.classList.toggle('active', node.dataset.helpSection === id));
        $('.help-content', modal).scrollTop = 0;
      });
    });
  });
}

function confirmModal(title, description, confirmText, onConfirm, compact = false) {
  openModal(`
    <h3>${escapeHtml(title)}</h3>
    <p>${escapeHtml(description)}</p>
    <div class="modal-actions">
      <button class="ghost-btn" data-cancel>取消</button>
      <button class="primary-btn" data-confirm>${escapeHtml(confirmText)}</button>
    </div>
  `, (modal, close) => {
    if (compact) modal.classList.add('compact-confirm');
    $('[data-cancel]', modal).addEventListener('click', close);
    $('[data-confirm]', modal).addEventListener('click', async () => {
      await onConfirm();
      close();
    });
  });
}

function categoryModal(existing) {
  const category = existing || null;
  const name = category ? category.name : '';
  const color = category ? category.color : COLORS[0];
  const isPrivate = category ? category.private : false;
  const swatches = COLORS.map((item) => `
    <button class="swatch${item === color ? ' active' : ''}" data-color="${item}" style="background:${item}" title="${item}"></button>
  `).join('');

  openModal(`
    <h3>${category ? '编辑分类' : '新建分类'}</h3>
    <p>分类用于把便签和待办分开管理，也可以单独加密。</p>
    <label for="cat-name">分类名称</label>
    <input id="cat-name" class="field" value="${escapeHtml(name)}" maxlength="24" placeholder="例如：工作" />
    <label>颜色</label>
    <div class="swatch-row">${swatches}</div>
    <div class="setting-row">
      <div><strong>私密分类</strong><small>内容在本机加密保存，需要密码解锁</small></div>
      <label class="switch"><input type="checkbox" id="cat-private" ${isPrivate ? 'checked' : ''} /><span></span></label>
    </div>
    <div id="cat-password-block" class="${isPrivate ? '' : 'hidden'}">
      <label for="cat-password">${category && isPrivate ? '修改密码（留空则不改）' : '设置密码'}</label>
      <input id="cat-password" class="field" type="password" autocomplete="new-password" placeholder="至少 4 位" />
      <label>解锁保持</label>
      <div class="segmented" id="cat-privacy-mode">
        <button data-value="0" class="${(Number(category && category.privacyMode) || 0) === 0 ? 'active' : ''}">不退出软件</button>
        <button data-value="1" class="${category && Number(category.privacyMode) === 1 ? 'active' : ''}">关闭主界面</button>
        <button data-value="2" class="${category && Number(category.privacyMode) === 2 ? 'active' : ''}">闲置后锁定</button>
      </div>
      <p id="cat-hello-note" class="hint hidden"></p>
      <div id="cat-idle-row" class="theme-row ${category && Number(category.privacyMode) === 2 ? '' : 'hidden'}">
        <label>闲置时长</label>
        <input id="cat-idle" class="field" type="number" min="1" max="60" value="${(category && Number(category.privacyIdleMinutes)) || 3}" style="width:72px" />
        <span class="mini-size-unit">分钟</span>
      </div>
    </div>
    <div class="modal-actions">
      ${category ? '<button class="ghost-btn danger-ghost" data-delete>删除分类</button>' : ''}
      <button class="ghost-btn" data-cancel>取消</button>
      <button class="primary-btn" data-confirm>保存</button>
    </div>
  `, (modal, close) => {
    let chosenColor = color;
    $$('.swatch', modal).forEach((button) => {
      button.addEventListener('click', () => {
        chosenColor = button.dataset.color;
        $$('.swatch', modal).forEach((node) => node.classList.toggle('active', node === button));
      });
    });
    const privateToggle = $('#cat-private', modal);
    const passwordBlock = $('#cat-password-block', modal);
    privateToggle.addEventListener('change', () => {
      passwordBlock.classList.toggle('hidden', !privateToggle.checked);
    });

    // Tell the user up front whether this machine can do Windows Hello.
    const helloNote = $('#cat-hello-note', modal);
    if (helloNote) {
      api.helloCapabilities().then((caps) => {
        if (!caps || !caps.available) {
          helloNote.textContent = caps && caps.label ? caps.label : '本机不支持 Windows Hello';
          helloNote.classList.remove('hidden');
          return;
        }
        const names = { face: '面容', fingerprint: '指纹', pin: 'PIN' };
        const parts = (caps.methods || []).map((m) => names[m] || m);
        helloNote.textContent = parts.length
          ? `本机可用：${parts.join(' / ')}，解锁时可直接验证身份`
          : '本机已支持 Windows Hello';
        helloNote.classList.remove('hidden');
      }).catch(() => {
        helloNote.textContent = '无法检测 Windows Hello';
        helloNote.classList.remove('hidden');
      });
    }

    let privacyMode = Number(category && category.privacyMode) || 0;
    const modeGroup = $('#cat-privacy-mode', modal);
    if (modeGroup) {
      modeGroup.addEventListener('click', (event) => {
        const button = event.target.closest('button[data-value]');
        if (!button) return;
        privacyMode = Number(button.dataset.value);
        $$('button', modeGroup).forEach((node) => node.classList.toggle('active', node === button));
        const idleRow = $('#cat-idle-row', modal);
        if (idleRow) idleRow.classList.toggle('hidden', privacyMode !== 2);
      });
    }

    const deleteButton = $('[data-delete]', modal);
    if (deleteButton) {
      deleteButton.addEventListener('click', () => {
        const count = contentItems().filter((item) => item.categoryId === category.id).length;
        confirmModal(
          `删除分类「${category.name}」？`,
          count
            ? `该分类下的 ${count} 条内容也会一并删除，操作会记录在时间轴中。`
            : '该分类目前没有内容，删除后可在时间轴中看到记录。',
          '删除分类',
          async () => {
            try {
              await api.deleteCategory(category.id);
              if (categoryFilter === category.id) categoryFilter = null;
              close();
              renderSidebar();
              renderView();
              toast('已删除', `分类「${category.name}」已移除`);
            } catch (error) {
              toast('删除失败', error.message, true);
            }
          }
        );
      });
    }

    $('[data-cancel]', modal).addEventListener('click', close);
    $('[data-confirm]', modal).addEventListener('click', async () => {
      const newName = $('#cat-name', modal).value.trim();
      const password = $('#cat-password', modal).value;
      if (!newName) {
        toast('提示', '请输入分类名称', true);
        return;
      }
      if (privateToggle.checked && (!category || !isPrivate) && password.length < 4) {
        toast('提示', '私密分类密码至少 4 位', true);
        return;
      }
      try {
        const privacyPatch = privateToggle.checked
          ? {
              privacyMode,
              privacyIdleMinutes: Math.min(60, Math.max(1, Number($('#cat-idle', modal).value) || 3))
            }
          : {};
        if (category) {
          const patch = { name: newName, color: chosenColor, ...privacyPatch };
          if (privateToggle.checked !== isPrivate) {
            patch.private = privateToggle.checked;
            patch.password = password;
          } else if (isPrivate && password) {
            patch.private = true;
            patch.password = password;
          }
          await api.updateCategory(category.id, patch);
          toast('已更新', `分类「${newName}」已保存`);
        } else {
          await api.addCategory({
            name: newName,
            color: chosenColor,
            isPrivate: privateToggle.checked,
            password,
            ...privacyPatch
          });
          toast('已创建', `分类「${newName}」已添加`);
        }
        close();
      } catch (error) {
        toast('操作失败', error.message, true);
      }
    });
  });
}

function unlockModal(category) {
  openModal(`
    <h3>${escapeHtml(category.name)} 已锁定</h3>
    <p>输入密码或使用 Windows Hello 验证身份后解锁。</p>
    <label for="unlock-password">分类密码</label>
    <input id="unlock-password" class="field" type="password" autocomplete="current-password" />
    <button class="ghost-btn hello-btn hidden" id="hello-unlock" style="width:100%;margin-top:10px">
      <svg viewBox="0 0 24 24" style="width:15px;height:15px;vertical-align:-2px;margin-right:6px"><path d="M12 2a5 5 0 015 5v4a5 5 0 01-10 0V7a5 5 0 015-5zM5 11v2a7 7 0 0014 0v-2"/></svg>
      <span id="hello-unlock-label">使用 Windows Hello 解锁</span>
    </button>
    <button class="ghost-btn hidden" id="hello-rebind" style="width:100%;margin-top:8px">重新绑定指纹（需输入上方密码）</button>
    <p id="hello-unlock-note" class="hint hidden"></p>
    <div class="modal-actions">
      <button class="ghost-btn" data-cancel>取消</button>
      <button class="primary-btn" data-confirm>解锁</button>
    </div>
  `, (modal, close) => {
    const input = $('#unlock-password', modal);
    input.focus();
    const submit = async () => {
      const result = await api.unlockCategory(category.id, input.value);
      if (!result.ok) {
        toast('解锁失败', result.error || '密码不正确', true);
        return;
      }
      toast('已解锁', category.name);
      close();
    };
    $('[data-cancel]', modal).addEventListener('click', close);
    $('[data-confirm]', modal).addEventListener('click', submit);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') submit();
    });
    const helloButton = $('#hello-unlock', modal);
    const helloNote = $('#hello-unlock-note', modal);
    const helloLabel = $('#hello-unlock-label', modal);
    const rebindButton = $('#hello-rebind', modal);
    if (helloButton) {
      // Detect what this machine can actually do before offering the button.
      api.helloCapabilities().then((caps) => {
        if (!caps || !caps.available) {
          if (helloNote) {
            helloNote.textContent = caps && caps.label ? caps.label : '本机不支持 Windows Hello，请使用密码解锁';
            helloNote.classList.remove('hidden');
          }
          return;
        }
        const names = { face: '面容', fingerprint: '指纹', pin: 'PIN' };
        const parts = (caps.methods || []).map((m) => names[m] || m);
        if (helloLabel) {
          helloLabel.textContent = parts.length
            ? `使用 ${parts.join(' / ')} 解锁`
            : '使用 Windows Hello 解锁';
        }
        if (helloNote) {
          helloNote.textContent = parts.length
            ? `本机可用：${parts.join(' / ')}`
            : (caps.label || '本机已支持 Windows Hello');
          helloNote.classList.remove('hidden');
        }
        helloButton.classList.remove('hidden');
      }).catch(() => {
        if (helloNote) {
          helloNote.textContent = '无法检测 Windows Hello，请使用密码解锁';
          helloNote.classList.remove('hidden');
        }
      });
      helloButton.addEventListener('click', async () => {
        helloButton.disabled = true;
        const original = helloLabel ? helloLabel.textContent : '';
        if (helloLabel) helloLabel.textContent = '等待验证…';
        const unlocked = await api.unlockWithHello(category.id);
        helloButton.disabled = false;
        if (helloLabel) helloLabel.textContent = original;
        if (!unlocked.ok) {
          if (unlocked.cancelled) return;
          if (unlocked.reason === 'key-stale') {
            if (helloNote) {
              helloNote.textContent = '系统重装后旧密钥失效：输入分类密码并点下方按钮，即可重新绑定指纹。';
              helloNote.classList.remove('hidden');
            }
            if (rebindButton) rebindButton.classList.remove('hidden');
            input.focus();
          } else if (unlocked.reason === 'not-bound') {
            if (helloNote) {
              helloNote.textContent = unlocked.error;
              helloNote.classList.remove('hidden');
            }
          } else {
            toast('解锁失败', unlocked.error || '未能通过 Windows 身份验证', true);
          }
          return;
        }
        toast('已解锁', `${category.name} · 通过 Windows Hello`);
        close();
      });
      if (rebindButton) {
        rebindButton.addEventListener('click', async () => {
          if (!input.value) {
            toast('需要密码', '请输入分类密码后再重新绑定', true);
            input.focus();
            return;
          }
          rebindButton.disabled = true;
          rebindButton.textContent = '验证中…';
          const result = await api.rebindHello(category.id, input.value);
          rebindButton.disabled = false;
          rebindButton.textContent = '重新绑定指纹（需输入上方密码）';
          if (!result.ok) {
            if (result.cancelled) return;
            toast('绑定失败', result.error || '未能完成重新绑定', true);
            return;
          }
          toast('已重新绑定', `${category.name} · 指纹解锁已恢复`);
          close();
        });
      }
    }
  });
}

function trashModal(onCloseSettings) {
  let trashCategory = 'all';
  let trashRange = 'all';
  const render = async (modal) => {
    const info = await api.trashList();
    const body = $('[data-trash-body]', modal);
    const now = Date.now();
    const rangeDays = { today: 1, week: 7, month: 30 }[trashRange] || 0;
    const items = (info.items || []).filter((item) => {
      if (trashCategory !== 'all' && item.categoryId !== trashCategory) return false;
      if (!rangeDays) return true;
      const deleted = new Date(item.deletedAt || item.updatedAt || item.createdAt).getTime();
      return Number.isFinite(deleted) && now - deleted <= rangeDays * 86400000;
    });
    if (!items.length) {
      body.innerHTML = '<div class="mini-empty">回收站是空的</div>';
      const clear = $('[data-trash-clear]', modal);
      if (clear) clear.classList.add('hidden');
      return;
    }
    const clear = $('[data-trash-clear]', modal);
    if (clear) clear.classList.remove('hidden');
    body.innerHTML = items.map((item) => `
      <div class="trash-row">
        <div><strong>${escapeHtml(item.title || '未命名')}</strong><small>${item.deletedAt ? new Date(item.deletedAt).toLocaleString('zh-CN') : ''}</small></div>
        <button class="ghost-btn" data-restore="${escapeHtml(item.id)}">恢复</button>
      </div>
    `).join('');
    body.querySelectorAll('[data-restore]').forEach((button) => {
      button.addEventListener('click', async () => {
        await api.trashRestore(button.dataset.restore);
        toast('已恢复', '内容已放回列表');
        await render(modal);
        applyState(await api.getState());
      });
    });
  };
  openModal(`
    <h3>回收站</h3>
    <p>删除的内容会保留在这里，可随时恢复。</p>
    <div class="trash-filters">
      <select id="trash-category" class="field" aria-label="按分类筛选">
        <option value="all">全部分类</option>
        ${(state.categories || []).map((category) => `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>`).join('')}
      </select>
      <select id="trash-range" class="field" aria-label="按时间筛选">
        <option value="all">全部时间</option>
        <option value="today">今天</option>
        <option value="week">最近 7 天</option>
        <option value="month">最近 30 天</option>
      </select>
    </div>
    <div data-trash-body class="trash-body"></div>
    <div class="modal-actions">
      <button class="ghost-btn danger-ghost" data-trash-clear>清空回收站</button>
      <button class="primary-btn" data-back>返回</button>
    </div>
  `, (modal, close) => {
    $('#trash-category', modal).addEventListener('change', (event) => {
      trashCategory = event.target.value;
      render(modal);
    });
    $('#trash-range', modal).addEventListener('change', (event) => {
      trashRange = event.target.value;
      render(modal);
    });
    render(modal);
    $('[data-back]', modal).addEventListener('click', () => { close(); if (onCloseSettings) onCloseSettings(); });
    $('[data-trash-clear]', modal).addEventListener('click', () => {
      confirmModal('清空回收站？', '清空后无法恢复，请确认。', '清空', async () => {
        await api.trashClear();
        toast('已清空', '回收站已清空');
        await render(modal);
      });
    });
  });
}

function tagManagerItems() {
  return state.items.filter((item) => {
    const category = categoryOf(item.categoryId);
    return !category || !category.locked;
  });
}

function tagSidebarItems() {
  return contentItems().filter((item) => {
    const category = categoryOf(item.categoryId);
    return !category || !category.locked;
  });
}

function tagManagerModal() {
  const counts = new Map();
  tagSidebarItems().forEach((item) => {
    (item.tags || []).forEach((tag) => counts.set(tag, (counts.get(tag) || 0) + 1));
  });
  const tags = [...counts.keys()].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const rows = tags.length ? tags.map((tag) => `
    <div class="tag-manager-row" data-old="${escapeHtml(tag)}">
      <input class="field" value="${escapeHtml(tag)}" maxlength="20" aria-label="标签名称" />
      <span class="tag-manager-count">${counts.get(tag)} 条</span>
      <button class="danger-ghost" type="button" data-remove-tag>删除</button>
    </div>
  `).join('') : '<p class="tag-manager-empty">还没有标签。给内容加上 #标签 后就能在这里管理。</p>';
  openModal(`
    <h3>管理标签</h3>
    <p>重命名或删除标签会同步更新使用它的内容；私密分类里的标签不会显示在这里。</p>
    <div class="tag-manager-list">${rows}</div>
    <div class="modal-actions">
      <button class="ghost-btn" data-cancel>取消</button>
      <button class="primary-btn" data-confirm>保存修改</button>
    </div>
  `, (modal, close) => {
    $('[data-cancel]', modal).addEventListener('click', close);
    $$('[data-remove-tag]', modal).forEach((button) => {
      button.addEventListener('click', () => {
        const row = button.closest('.tag-manager-row');
        row.classList.toggle('removed');
        button.textContent = row.classList.contains('removed') ? '恢复' : '删除';
      });
    });
    $('[data-confirm]', modal).addEventListener('click', async () => {
      const rename = new Map();
      const removed = new Set();
      $$('.tag-manager-row', modal).forEach((row) => {
        const next = $('input', row).value.trim();
        const old = row.dataset.old;
        if (row.classList.contains('removed')) { removed.add(old); return; }
        if (next && next !== old) rename.set(old, next);
      });
      const targets = tagManagerItems().filter((item) => (item.tags || []).some((tag) => rename.has(tag) || removed.has(tag)));
      try {
        for (const item of targets) {
          const nextTags = (item.tags || [])
            .filter((tag) => !removed.has(tag))
            .map((tag) => rename.get(tag) || tag);
          await api.updateItem(item.id, { payload: { tags: [...new Set(nextTags)] } });
        }
        state = await api.getState();
        renderSidebar();
        if (currentView === 'notes') renderNotes();
        else renderView();
        close();
        toast('标签已更新', `已同步 ${targets.length} 条内容`);
      } catch (error) {
        toast('保存失败', error.message || '请稍后重试', true);
      }
    });
  });
}

function settingsModal(restoreScroll = 0) {
  const settings = state.settings || {};
  const rows = [
    ['alwaysOnTop', '窗口置顶', '主窗口始终显示在其他窗口上方'],
    ['minimizeToTray', '关闭时最小化到托盘', '点击关闭按钮不退出程序，可在托盘继续运行'],
    ['startAtLogin', '开机自启动', '登录 Windows 后自动启动简记'],
    ['miniOnlyOnStartup', '自启动后只显示小窗', '开机自启时仅弹出桌面小窗，主窗口留在托盘'],
    ['showMini', '显示桌面小窗', '在桌面上显示一个可拖动的小提醒窗'],
    ['semanticSearch', '关联搜索', '搜索时按标签、摘要和同义词扩展匹配']
  ];
  const quiet = settings.quietHours || { enabled: false, start: '23:00', end: '08:00' };
  const miniWidth = Number(settings.miniWidth) || 360;
  const miniHeight = Number(settings.miniHeight) || 450;
  const sidebarGrid = document.body.classList.contains('sidebar-grid');
  const colorThemes = [
    ['cinnabar', '朱砂', '#c8462f'],
    ['indigo', '靛蓝', '#4a63b8'],
    ['jade', '竹青', '#3f8a6b'],
    ['amber', '琥珀', '#b8801f'],
    ['violet', '紫藤', '#7d51ad'],
    ['rose', '玫瑰', '#c24f77'],
    ['teal', '青碧', '#2f8997'],
    ['slate', '石墨', '#5b6570'],
    ['persimmon', '橙柿', '#d2693a'],
    ['lilac', '藕荷', '#9a6fb5']
  ];
  const sectionIcon = (paths, tone = '') => `<span class="settings-section-icon ${tone}"><svg viewBox="0 0 24 24">${paths}</svg></span>`;
  const ICON_SLIDERS = '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>';
  const ICON_MOON = '<path d="M20 14.5A8.5 8.5 0 019.5 4a8.5 8.5 0 1010.5 10.5z"/>';
  const ICON_SPARK = '<path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6zM18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z"/>';
  const ICON_PALETTE = '<path d="M12 4a8 8 0 000 16h2.2a2 2 0 001.6-3.2 1.8 1.8 0 011.5-2.8H19a3 3 0 003-3A7 7 0 0012 4z"/><circle cx="8" cy="10" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16" cy="10" r="1"/>';
  const ICON_WINDOW = '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 9h18M7 7.2h.01M10 7.2h.01"/>';
  const ICON_SWAP = '<path d="M7 7h11l-3-3M17 17H6l3 3"/>';
  const ICON_DB = '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>';
  openModal(`
    <div class="settings-hero">
      <span class="settings-hero-icon"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 13a7.8 7.8 0 000-2l2-1.5-2-3.4-2.4 1a7.8 7.8 0 00-1.7-1L14.9 3h-3.8l-.4 2.1a7.8 7.8 0 00-1.7 1l-2.4-1-2 3.4 2 1.5a7.8 7.8 0 000 2l-2 1.5 2 3.4 2.4-1a7.8 7.8 0 001.7 1l.4 2.1h3.8l.4-2.1a7.8 7.8 0 001.7-1l2.4 1 2-3.4z"/></svg></span>
      <div class="settings-hero-text">
        <div class="settings-hero-title"><h3>设置</h3><span class="settings-hero-badge">仅本机</span></div>
        <p>内容默认只存本机；语音笔记以可播放录音保存，支持导出与随备份一起保存。</p>
      </div>
    </div>

    <section class="settings-section">
      <div class="settings-section-head">${sectionIcon(ICON_SLIDERS)}<div><strong>通用</strong><small>窗口与启动</small></div></div>
      <div class="settings-card">
        ${rows.map(([key, title, desc]) => `
          <div class="setting-row">
            <div><strong>${title}</strong><small>${desc}</small></div>
            <label class="switch"><input type="checkbox" data-setting="${key}" ${settings[key] ? 'checked' : ''} /><span></span></label>
          </div>
        `).join('')}
      </div>
    </section>

    <section class="settings-section">
      <div class="settings-section-head">${sectionIcon(ICON_MOON)}<div><strong>提醒静默</strong><small>静默时段内的提醒会自动延后</small></div></div>
      <div class="settings-card">
        <div class="setting-row">
          <div><strong>启用静默时段</strong><small>到点提醒不弹窗，自动改到结束时间</small></div>
          <label class="switch"><input type="checkbox" id="quiet-enabled" ${quiet.enabled ? 'checked' : ''} /><span></span></label>
        </div>
        <div class="quiet-time-row">
          <label for="quiet-start">开始</label><input id="quiet-start" class="field" type="time" value="${escapeHtml(quiet.start || '23:00')}" />
          <label for="quiet-end">结束</label><input id="quiet-end" class="field" type="time" value="${escapeHtml(quiet.end || '08:00')}" />
        </div>
      </div>
    </section>

    <section class="settings-section">
      <div class="settings-section-head">${sectionIcon(ICON_SPARK, 'violet')}<div><strong>高级功能</strong><small>模板、字段与本地声明式插件</small></div><span class="settings-section-tag">本地</span></div>
      <div class="settings-card">
        <div class="convert-actions">
          <button class="ghost-btn" data-manage-templates>笔记模板</button>
          <button class="ghost-btn" data-manage-fields>自定义字段</button>
          <button class="ghost-btn" data-manage-plugins>插件管理</button>
        </div>
      </div>
    </section>

    <section class="settings-section">
      <div class="settings-section-head">${sectionIcon(ICON_PALETTE, 'blue')}<div><strong>外观</strong><small>自动跟随 Windows 系统主题</small></div></div>
      <div class="settings-card">
        <div class="theme-row">
          <label>显示模式</label>
          <div class="segmented" data-theme-mode>
            <button data-value="auto" class="${(settings.theme || 'auto') === 'auto' ? 'active' : ''}">自动</button>
            <button data-value="light" class="${settings.theme === 'light' ? 'active' : ''}">浅色</button>
            <button data-value="dark" class="${settings.theme === 'dark' ? 'active' : ''}">深色</button>
          </div>
        </div>
        <div class="theme-row">
          <label>侧栏布局</label>
          <div class="segmented" data-sidebar-layout>
            <button data-value="grid" class="${sidebarGrid ? 'active' : ''}">宫格</button>
            <button data-value="list" class="${sidebarGrid ? '' : 'active'}">列表</button>
          </div>
        </div>
        <div class="theme-row">
          <label>主题配色</label>
          <div class="theme-swatches" data-color-theme>
            ${colorThemes.map(([key, name, hex]) => `
              <button class="theme-swatch${(settings.colorTheme || 'cinnabar') === key ? ' active' : ''}" data-value="${key}" title="${name}">
                <i style="background:${hex}"></i><span>${name}</span>
              </button>
            `).join('')}
          </div>
        </div>
      </div>
    </section>

    <section class="settings-section">
      <div class="settings-section-head">${sectionIcon(ICON_WINDOW, 'green')}<div><strong>桌面小窗</strong><small>调整小窗尺寸</small></div></div>
      <div class="settings-card">
        <div class="mini-size-row">
          <label for="mini-width">宽度</label>
          <input id="mini-width" class="field" type="number" min="240" max="900" step="10" value="${miniWidth}" />
          <span class="mini-size-unit">px</span>
          <label for="mini-height">高度</label>
          <input id="mini-height" class="field" type="number" min="240" max="900" step="10" value="${miniHeight}" />
          <span class="mini-size-unit">px</span>
        </div>
      </div>
    </section>

    <section class="settings-section">
      <div class="settings-section-head">${sectionIcon(ICON_SWAP, 'amber')}<div><strong>格式转换</strong><small>备份文件与 WPS 表格（xlsx）/文档（docx）互转，不改动当前数据</small></div></div>
      <div class="settings-card">
        <div class="convert-actions">
          <button class="ghost-btn settings-action accent" data-backup-to-table><svg viewBox="0 0 24 24"><path d="M5 4h11l3 3v13H5zM16 4v4h3M8 12h8M8 16h8"/></svg>备份转表格</button>
          <button class="ghost-btn settings-action accent" data-backup-to-doc><svg viewBox="0 0 24 24"><path d="M6 3h9l3 3v15H6zM15 3v4h3M9 12h6M9 16h6"/></svg>备份转文档</button>
          <button class="ghost-btn settings-action" data-table-to-backup><svg viewBox="0 0 24 24"><path d="M4 5h16v14H4zM4 10h16M10 5v14M18 15l-3-3 3-3"/></svg>表格转备份</button>
          <button class="ghost-btn settings-action" data-doc-to-backup><svg viewBox="0 0 24 24"><path d="M6 3h9l3 3v15H6zM15 3v4h3M14 14l-4 4-4-4M10 18V9"/></svg>文档转备份</button>
        </div>
      </div>
    </section>

    <section class="settings-section">
      <div class="settings-section-head">${sectionIcon(ICON_DB, 'red')}<div><strong>数据管理</strong><small>备份、恢复与导出均在本机完成</small></div><span class="settings-section-tag">安全</span></div>
      <div class="settings-card">
        <div class="data-actions">
          <button class="ghost-btn settings-action accent" data-export><svg viewBox="0 0 24 24"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 18h14"/></svg>导出备份</button>
          <button class="ghost-btn settings-action" data-export-markdown><svg viewBox="0 0 24 24"><path d="M6 4h12v16H6zM9 9h6M9 13h6M9 17h4"/></svg>导出 Markdown</button>
          <button class="ghost-btn settings-action" data-export-pdf><svg viewBox="0 0 24 24"><path d="M7 8V3h10v5M7 17H5a2 2 0 01-2-2v-5a2 2 0 012-2h14a2 2 0 012 2v5a2 2 0 01-2 2h-2"/><path d="M7 14h10v7H7z"/></svg>导出 PDF</button>
          <button class="ghost-btn settings-action blue" data-import><svg viewBox="0 0 24 24"><path d="M12 20V9m0 0l-4 4m4-4l4 4M5 6h14"/></svg>导入备份</button>
          <button class="ghost-btn settings-action danger wide" data-trash><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13"/></svg>回收站</button>
        </div>
        <div class="data-path" data-data-path><span class="data-path-label">当前数据</span>数据文件：${escapeHtml(settings.dataPath || '未知')}<br />版本：${escapeHtml(settings.appVersion || '1.0.0')}</div>
      </div>
    </section>

    <div class="modal-actions">
      <button class="ghost-btn" data-choose-data>更改存储位置</button>
      <button class="ghost-btn" data-reset-data>恢复默认</button>
      <button class="ghost-btn" data-open-data>打开文件</button>
      <button class="primary-btn" data-confirm>完成</button>
    </div>
  `, (modal, close) => {
    const scroller = $('.modal-scroll', modal);
    if (scroller && Number(restoreScroll) > 0) scroller.scrollTop = Number(restoreScroll);
    const openFromSettings = (run) => {
      const top = scroller ? scroller.scrollTop : 0;
      run(() => { close(); settingsModal(top); });
    };
    $$('[data-setting]', modal).forEach((input) => {
      input.addEventListener('change', async () => {
        const patch = {};
        patch[input.dataset.setting] = input.checked;
        try {
          await api.updateSettings(patch);
        } catch (error) {
          toast('设置失败', error.message, true);
        }
      });
    });
    const refreshPath = (nextPath, version) => {
      $('[data-data-path]', modal).innerHTML =
        `数据文件：${escapeHtml(nextPath || '未知')}<br />版本：${escapeHtml(version || settings.appVersion || '1.0.0')}`;
    };
    $('[data-export]', modal).addEventListener('click', async () => {
      const result = await api.exportData();
      if (result.ok) toast('导出成功', result.path);
      else if (!result.cancelled) toast('导出失败', result.error, true);
    });
    $('[data-export-markdown]', modal).addEventListener('click', async () => {
      const result = await api.exportMarkdown();
      if (result.ok) toast('导出成功', `已导出 ${result.items} 条内容到 ${result.path}`);
      else if (!result.cancelled) toast('导出失败', result.error, true);
    });
    $('[data-export-pdf]', modal).addEventListener('click', async () => {
      const result = await api.exportPdf();
      if (result.ok) toast('导出成功', `已导出 ${result.items} 条内容到 ${result.path}`);
      else if (!result.cancelled) toast('导出失败', result.error, true);
    });
    const saveQuiet = async () => {
      await api.updateSettings({
        quietHours: {
          enabled: $('#quiet-enabled', modal).checked,
          start: $('#quiet-start', modal).value || '23:00',
          end: $('#quiet-end', modal).value || '08:00'
        }
      });
    };
    ['#quiet-enabled', '#quiet-start', '#quiet-end'].forEach((selector) => {
      const input = $(selector, modal);
      if (input) input.addEventListener('change', saveQuiet);
    });
    if (window.jianjiFeatures) {
      $('[data-manage-templates]', modal).addEventListener('click', () => openFromSettings(window.jianjiFeatures.templateManagerModal));
      $('[data-manage-fields]', modal).addEventListener('click', () => openFromSettings(window.jianjiFeatures.customFieldManagerModal));
      $('[data-manage-plugins]', modal).addEventListener('click', () => openFromSettings(window.jianjiFeatures.pluginManagerModal));
    }
    $('[data-import]', modal).addEventListener('click', async () => {
      confirmModal('导入备份？', '导入后会覆盖当前所有数据，建议先导出一份备份。', '确认导入', async () => {
        const result = await api.importData();
        if (result.ok) {
          toast('导入成功', `已恢复 ${result.items} 条内容`);
          close();
          const next = await api.getState();
          applyState(next);
        } else if (!result.cancelled) toast('导入失败', result.error, true);
      });
    });
    const bindConverter = (selector, run, label) => {
      const button = $(selector, modal);
      if (!button) return;
      button.addEventListener('click', async () => {
        button.disabled = true;
        const original = button.textContent;
        button.textContent = '转换中…';
        const result = await run();
        button.disabled = false;
        button.textContent = original;
        if (result.ok) toast(label, result.assetDir ? `${result.path}\n语音文件：${result.assetDir}` : result.path);
        else if (!result.cancelled) toast('转换失败', result.error, true);
      });
    };
    bindConverter('[data-backup-to-table]', () => api.convertBackup('xlsx'), '表格已生成');
    bindConverter('[data-backup-to-doc]', () => api.convertBackup('docx'), '文档已生成');
    bindConverter('[data-table-to-backup]', () => api.convertToBackup('xlsx'), '备份已生成');
    bindConverter('[data-doc-to-backup]', () => api.convertToBackup('docx'), '备份已生成');
    $('[data-trash]', modal).addEventListener('click', () => openFromSettings(trashModal));

    $('[data-choose-data]', modal).addEventListener('click', async () => {
      const nextPath = await api.chooseDataLocation();
      if (nextPath) {
        refreshPath(nextPath, settings.appVersion);
        toast('已更改', '数据已迁移到新位置');
      }
    });
    $('[data-reset-data]', modal).addEventListener('click', async () => {
      const nextPath = await api.resetDataLocation();
      refreshPath(nextPath, settings.appVersion);
      toast('已恢复', '数据文件已回到默认位置');
    });
    $('[data-open-data]', modal).addEventListener('click', () => api.openDataFile());

    const widthInput = $('#mini-width', modal);
    const heightInput = $('#mini-height', modal);

    // Theme controls
    const updateSettings = async (patch) => {
      try {
        const next = await api.updateSettings(patch);
        applyTheme(next);
        return next;
      } catch (error) {
        toast('设置失败', error.message, true);
        return null;
      }
    };
    const bindSegment = (selector, key, cast) => {
      const group = $(selector, modal);
      if (!group) return;
      group.addEventListener('click', async (event) => {
        const button = event.target.closest('button[data-value]');
        if (!button) return;
        $$('button', group).forEach((node) => node.classList.toggle('active', node === button));
        const value = cast ? cast(button.dataset.value) : button.dataset.value;
        if (key === 'privacyMode') {
          const row = $('[data-idle-row]', modal);
          if (row) row.style.display = value === 2 ? '' : 'none';
        }
        await updateSettings({ [key]: value });
      });
    };
    bindSegment('[data-theme-mode]', 'theme');
    const layoutGroup = $('[data-sidebar-layout]', modal);
    if (layoutGroup) layoutGroup.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-value]');
      if (!button) return;
      $$('button', layoutGroup).forEach((node) => node.classList.toggle('active', node === button));
      applySidebarLayout(button.dataset.value);
    });
    const colorGroup = $('[data-color-theme]', modal);
    if (colorGroup) {
      colorGroup.addEventListener('click', async (event) => {
        const button = event.target.closest('button[data-value]');
        if (!button) return;
        $$('button', colorGroup).forEach((node) => node.classList.toggle('active', node === button));
        await updateSettings({ colorTheme: button.dataset.value });
      });
    }
    const applyMiniSize = async () => {
      const width = Math.min(900, Math.max(240, Number(widthInput.value) || 360));
      const height = Math.min(900, Math.max(240, Number(heightInput.value) || 450));
      widthInput.value = String(width);
      heightInput.value = String(height);
      const result = await api.setMiniSize(width, height);
      if (result && result.ok === false) {
        toast('调整失败', result.error || '无法修改小窗尺寸', true);
        return;
      }
      toast('已调整', `小窗尺寸 ${width} × ${height}`);
    };
    [widthInput, heightInput].forEach((input) => {
      input.addEventListener('change', applyMiniSize);
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') applyMiniSize();
      });
    });

    $('[data-confirm]', modal).addEventListener('click', () => close());
  });
}

/* ------------------------------------------------------------------ */
/* state & render                                                      */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* theme                                                               */
/* ------------------------------------------------------------------ */

function applyTheme(settings = {}) {
  const theme = settings.theme || 'auto';
  const color = settings.colorTheme || 'cinnabar';
  const dark = theme === 'dark' || (theme === 'auto'
    && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.color = color;
  if (window.JIANJI_USE_UMO) noteUmoPost({ type: 'jianji-umo-theme', theme: dark ? 'dark' : 'light' });
}

/* ------------------------------------------------------------------ */

function applyState(next) {
  if (next && Array.isArray(next.items)) state = next;
  else if (next && next.settings) {
    state = { ...state, settings: { ...(state.settings || {}), ...next.settings } };
  }
  applyTheme(state.settings || {});
  // Keep the titlebar mini button and the settings toggle in sync.
  const miniBtn = $('[data-win="mini"]');
  if (miniBtn) miniBtn.classList.toggle('active', !!state.settings.showMini);
  const semanticToggle = $('#semantic-toggle');
  if (semanticToggle) semanticToggle.classList.toggle('active', !!state.settings.semanticSearch);
  syncNoteManualSaveButton();
  calendarInfoCache.clear();
  calendarYearCache.clear();
  renderSidebar();
  renderView();
  syncEditorCategories();
  renderShortcuts();
}

/* ------------------------------------------------------------------ */
/* Bottom shortcut bar                                                  */
/* ------------------------------------------------------------------ */

const shortcutIconCache = new Map();
// 读取 data URL 图标的 PNG 像素尺寸，用于区分 48x48 真实图标与 40x40 系统通用图标。
function iconPngSize(dataUrl) {
  try {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image')) return null;
    const bin = atob(dataUrl.replace(/^data:image\/\w+;base64,/, ''));
    if (bin.length > 24 && bin.charCodeAt(1) === 0x50 && bin.charCodeAt(2) === 0x4e && bin.charCodeAt(3) === 0x47) {
      const w = (bin.charCodeAt(16) << 24) | (bin.charCodeAt(17) << 16) | (bin.charCodeAt(18) << 8) | bin.charCodeAt(19);
      const h = (bin.charCodeAt(20) << 24) | (bin.charCodeAt(21) << 16) | (bin.charCodeAt(22) << 8) | bin.charCodeAt(23);
      return { w: Math.abs(w), h: Math.abs(h) };
    }
  } catch (_) { /* ignore */ }
  return null;
}
const SHORTCUT_ICONS = {
  program: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 7h6M9 11h6M9 15h3"/></svg>',
  folder: ICONS.folder,
  url: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>'
};

// 后台修正单个快捷入口图标：exe 被占用时提取会拿到通用图标或失败，
// 按 1s/3s/8s/15s 退避重试，最多 6 次，拿到 48x48 真实图标后同步内存并持久化。
const shortcutIconRetry = new Map();
function scheduleShortcutIconFix(entry, attempt = 0) {
  if (!entry || !api.getShortcutIcon) return;
  const id = entry.id;
  if (shortcutIconCache.get(`__ok__${id}`) || shortcutIconRetry.has(id)) return;
  const delays = [0, 1000, 3000, 8000, 15000, 30000];
  if (attempt >= delays.length) return;
  shortcutIconRetry.set(id, true);
  const run = () => {
    shortcutIconRetry.delete(id);
    api.getShortcutIcon({ kind: entry.kind, target: entry.target }).then((result) => {
      const fresh = result && result.ok ? result.icon : '';
      const dim = iconPngSize(fresh);
      if (fresh && dim && dim.w > 40) {
        shortcutIconCache.set(id, fresh);
        shortcutIconCache.set(`__ok__${id}`, true);
        if (Array.isArray(state.shortcuts)) {
          const e = state.shortcuts.find((x) => x && x.id === id);
          if (e) e.icon = fresh;
        }
        if (api.updateShortcutIcon) api.updateShortcutIcon({ id, icon: fresh }).catch(() => {});
        renderShortcuts();
        return;
      }
      // 拿到的是通用图标或失败：稍后重试。
      scheduleShortcutIconFix(entry, attempt + 1);
    }).catch(() => {
      scheduleShortcutIconFix(entry, attempt + 1);
    });
  };
  if (delays[attempt] > 0) setTimeout(run, delays[attempt]);
  else run();
}

function renderShortcuts() {
  const bar = $('#shortcut-bar');
  const host = $('#shortcut-items');
  if (!bar || !host) return;
  const list = Array.isArray(state.shortcuts) ? state.shortcuts : [];
  bar.classList.remove('hidden');
  if (!list.length) {
    host.innerHTML = '<span class="shortcut-empty">点击下方添加常用程序、文件夹或网址</span>';
    return;
  }
  // 主动重新提取图标：app 启动刷新发生在窗口创建前，广播可能丢失。
  // 对 program 类型，只要当前图标是 40x40 系统通用图标（真实程序图标为 48x48）
  // 就后台重新提取；exe 偶尔被占用时提取会失败，此时按退避定时重试，直到成功。
  // 注意：文件夹图标本身就是 40x40，属正常，不参与重试。
  for (const s of list) {
    if (s.kind !== 'program') continue; // 仅程序需要真实图标；文件夹小图标正常
    const current = s.icon || shortcutIconCache.get(s.id) || '';
    const dim = iconPngSize(current);
    const isGeneric = !dim || dim.w <= 40;
    if (!isGeneric || shortcutIconCache.get(`__ok__${s.id}`)) continue;
    scheduleShortcutIconFix(s);
  }
  host.innerHTML = list.map((s) => {
    const icon = s.icon || shortcutIconCache.get(s.id) || SHORTCUT_ICONS[s.kind] || SHORTCUT_ICONS.program;
    const iconHtml = String(icon).startsWith('data:image')
      ? `<img class="shortcut-real-icon" src="${escapeHtml(icon)}" alt="" />`
      : icon;
    return `
      <button class="shortcut-chip" data-sc="${escapeHtml(s.id)}" title="${escapeHtml(s.name)}&#10;${escapeHtml(s.target)}">
        <span class="shortcut-chip-icon">${iconHtml}</span>
        <span class="shortcut-chip-name">${escapeHtml(s.name)}</span>
        <i class="shortcut-remove" data-sc-remove="${escapeHtml(s.id)}" title="移除">×</i>
      </button>`;
  }).join('');
  updateShortcutScroll();
}

// 快捷入口较多时显示左右滚动箭头，并让滚轮可横向滚动。
function updateShortcutScroll() {
  const host = $('#shortcut-items');
  const bar = $('#shortcut-bar');
  if (!host || !bar) return;
  const canScroll = host.scrollWidth > host.clientWidth + 2;
  bar.classList.toggle('shortcut-scrollable', canScroll);
  const left = $('#shortcut-scroll-left');
  const right = $('#shortcut-scroll-right');
  if (left) left.classList.toggle('hidden', host.scrollLeft <= 2);
  if (right) right.classList.toggle('hidden', host.scrollLeft + host.clientWidth >= host.scrollWidth - 2);
}

function scrollShortcuts(direction) {
  const host = $('#shortcut-items');
  if (!host) return;
  host.scrollBy({ left: direction * Math.max(160, host.clientWidth * 0.7), behavior: 'smooth' });
}

function shortcutModal(editId) {
  const list = Array.isArray(state.shortcuts) ? state.shortcuts : [];
  const existing = list.find((s) => s.id === editId);
  const d = existing || { name: '', kind: 'program', target: '' };
  const types = [
    { value: 'program', label: '本地程序' },
    { value: 'folder', label: '文件夹' },
    { value: 'url', label: '网址' }
  ];
  openModal(`
    <div class="shortcut-modal">
      <div class="shortcut-modal-head">
        <span class="shortcut-modal-icon"><svg viewBox="0 0 24 24"><path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5"/></svg></span>
        <div><h3>${existing ? '编辑快捷入口' : '添加快捷入口'}</h3><p>在窗口底部放一个常用入口，点击即可启动。</p></div>
      </div>
      <div class="shortcut-form">
        <label class="shortcut-field"><span>名称</span><input id="sc-name" class="field" maxlength="24" value="${escapeHtml(d.name)}" placeholder="例如：工作文件夹" /></label>
        <div class="shortcut-field"><span>类型</span><div class="shortcut-type-grid" id="sc-kind">
          ${types.map((type) => `<button type="button" class="shortcut-type${d.kind === type.value ? ' active' : ''}" data-kind="${type.value}">${type.label}</button>`).join('')}
        </div></div>
        <div class="shortcut-field"><span id="sc-target-label">目标</span><div class="shortcut-target-row"><input id="sc-target" class="field" value="${escapeHtml(d.target)}" placeholder="程序路径 / 文件夹路径 / 网址" /><button type="button" class="ghost-btn" id="sc-browse">选择</button></div></div>
        <p class="shortcut-hint" id="sc-hint">路径可以是完整绝对路径，也可以是在系统 PATH 中可直接调用的程序名。</p>
      </div>
    </div>
    <div class="modal-actions">
      ${existing ? '<button class="ghost-btn danger-ghost" data-sc-delete>删除</button>' : ''}
      <button class="ghost-btn" data-sc-cancel>取消</button>
      <button class="primary-btn" data-sc-save>保存</button>
    </div>
  `, (modal, close) => {
    let kind = d.kind || 'program';
    let chosenIcon = d.icon || '';
    const updateKindUI = () => {
      const target = $('#sc-target', modal);
      const browse = $('#sc-browse', modal);
      const hint = $('#sc-hint', modal);
      const label = $('#sc-target-label', modal);
      if (kind === 'url') {
        target.placeholder = 'https://example.com';
        browse.classList.add('hidden');
        label.textContent = '网址';
        hint.textContent = '输入完整网址，需要包含 https:// 或 http://。';
      } else {
        target.placeholder = kind === 'folder' ? '选择文件夹或输入文件夹路径' : '选择 exe 文件或输入程序路径';
        browse.classList.remove('hidden');
        browse.textContent = kind === 'folder' ? '选择文件夹' : '选择程序';
        label.textContent = '目标';
        hint.textContent = kind === 'folder'
          ? '点击“选择文件夹”最省事，也可以直接粘贴文件夹路径。'
          : '点击“选择程序”找到 exe，或输入系统 PATH 中可直接调用的程序名。';
      }
    };
    $$('[data-kind]', modal).forEach((button) => {
      button.addEventListener('click', () => {
        kind = button.dataset.kind;
        $$('[data-kind]', modal).forEach((node) => node.classList.toggle('active', node === button));
        updateKindUI();
      });
    });
    updateKindUI();
    $('#sc-browse', modal).addEventListener('click', async () => {
      const result = await api.chooseShortcutTarget(kind);
      if (!result || !result.ok) return;
      $('#sc-target', modal).value = result.path;
      if (result.icon) chosenIcon = result.icon;
      const name = $('#sc-name', modal);
      if (!name.value.trim() && result.name) name.value = result.name;
    });
    $('[data-sc-cancel]', modal).addEventListener('click', close);
    $('[data-sc-save]', modal).addEventListener('click', async () => {
      const name = $('#sc-name', modal).value.trim();
      const target = $('#sc-target', modal).value.trim();
      if (!target) { toast('请填写目标', '', true); return; }
      const next = list.slice();
      const entry = { id: existing ? existing.id : `sc-${Date.now().toString(36)}`, name: name || '快捷入口', kind, target, icon: chosenIcon };
      if (existing) next[next.indexOf(existing)] = entry;
      else next.push(entry);
      try {
        const saved = await api.saveShortcuts(next);
        state.shortcuts = saved;
        renderShortcuts();
        close();
      } catch (error) { toast('保存失败', error.message, true); }
    });
    const del = $('[data-sc-delete]', modal);
    if (del) del.addEventListener('click', async () => {
      const next = list.filter((s) => s.id !== existing.id);
      try {
        const saved = await api.saveShortcuts(next);
        state.shortcuts = saved;
        renderShortcuts();
        close();
      } catch (error) { toast('删除失败', error.message, true); }
    });
  });
}

function bindShortcutEvents() {
  $('#shortcut-add').addEventListener('click', () => shortcutModal(null));
  const scrollLeft = $('#shortcut-scroll-left');
  const scrollRight = $('#shortcut-scroll-right');
  if (scrollLeft) scrollLeft.addEventListener('click', () => scrollShortcuts(-1));
  if (scrollRight) scrollRight.addEventListener('click', () => scrollShortcuts(1));
  const items = $('#shortcut-items');
  if (items) {
    items.addEventListener('scroll', updateShortcutScroll);
    // 鼠标滚轮纵向滚动时转为横向，方便一次看更多入口。
    items.addEventListener('wheel', (event) => {
      if (items.scrollWidth <= items.clientWidth + 2) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (!delta) return;
      event.preventDefault();
      items.scrollLeft += delta;
    }, { passive: false });
  }
  window.addEventListener('resize', updateShortcutScroll);
  $('#shortcut-items').addEventListener('click', async (event) => {
    const remove = event.target.closest('[data-sc-remove]');
    if (remove) {
      event.stopPropagation();
      try {
        const saved = await api.saveShortcuts(state.shortcuts.filter((s) => s.id !== remove.dataset.scRemove));
        state.shortcuts = saved;
        renderShortcuts();
      } catch (error) { toast('删除失败', error.message, true); }
      return;
    }
    const chip = event.target.closest('[data-sc]');
    if (!chip) return;
    const entry = state.shortcuts.find((s) => s.id === chip.dataset.sc);
    if (!entry) return;
    const result = await api.launchShortcut({ kind: entry.kind, target: entry.target });
    if (result && result.ok === false) toast('打开失败', result.error, true);
  });
}

/* ------------------------------------------------------------------ */
/* Quick add with natural-language parsing and optional voice capture.  */
/* ------------------------------------------------------------------ */

let voiceTimer = null;
let voiceStartedAt = 0;
let voiceRecorder = null;
let voiceChunks = [];
let voiceStream = null;
const voiceAudio = { element: null, path: '', cardId: '', speeds: [1, 1.25, 1.5, 2], speedIndex: 0, volume: 0.85 };

function formatAudioTime(seconds) {
  const value = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(value / 60);
  const secs = value % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function describeQuickAdd(parsed) {
  if (!parsed) return '支持日期、!优先级、#分类';
  const bits = [];
  if (parsed.at) bits.push(`时间 ${formatDateTime(parsed.at)}`);
  if (parsed.priority !== 'normal') bits.push(parsed.priority === 'high' ? '高优先级' : '低优先级');
  if (parsed.categoryNames.length) bits.push(`分类 ${parsed.categoryNames.join('、')}`);
  return bits.length ? `识别：${bits.join(' · ')}` : '支持日期、!优先级、#分类';
}

async function submitQuickAdd() {
  const input = $('#quick-add-input');
  const hint = $('#quick-add-hint');
  const raw = input && input.value.trim();
  if (!raw) {
    toast('提示', '先写点什么，例如“明天下午三点交报表 !高 #工作”', true);
    return;
  }
  const parsed = parseQuickAddText(raw);
  if (!parsed) return;
  const unlocked = state.categories.filter((category) => !category.locked);
  let categoryId = categoryFilter || (unlocked[0] ? unlocked[0].id : '');
  const tags = [];
  for (const name of parsed.categoryNames) {
    const found = unlocked.find((category) => category.name === name || category.name.includes(name));
    if (found) categoryId = found.id;
    else tags.push(name);
  }
  if (!categoryId) {
    toast('无法创建', '请至少先建立一个分类', true);
    return;
  }
  const reminder = {
    enabled: !!parsed.at,
    at: parsed.at,
    calendar: 'solar',
    repeat: 'none',
    intervalMinutes: 60
  };
  const result = await api.addItem({
    type: parsed.type,
    categoryId,
    payload: {
      title: parsed.title,
      content: parsed.title || raw,
      checklist: [],
      tags,
      priority: parsed.priority,
      attachments: [],
      summary: (window.jianjiFeatures && window.jianjiFeatures.makeSummary(raw)) || ''
    },
    completed: false,
    pinned: false,
    reminder,
    plannedAt: null,
    deadlineAt: parsed.at
  });
  if (!result) {
    toast('添加失败', '内容未能创建', true);
    return;
  }
  input.value = '';
  if (hint) hint.textContent = '已添加，可继续输入下一条';
  applyState(await api.getState());
  toast('已添加', parsed.title);
}

function clearVoiceTimer() { if (voiceTimer) clearInterval(voiceTimer); voiceTimer = null; }

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('读取录音失败'));
    reader.readAsDataURL(blob);
  });
}

async function saveVoiceNote() {
  if (!voiceChunks.length) { toast('没有录到声音', '请靠近麦克风再试一次', true); return; }
  clearVoiceTimer();
  if (voiceStream) { voiceStream.getTracks().forEach((track) => track.stop()); voiceStream = null; }
  setVoiceNoteButtonActive(false);
  try {
    const mime = voiceRecorder ? voiceRecorder.mimeType || 'audio/webm' : 'audio/webm';
    const blob = new Blob(voiceChunks, { type: mime });
    const data = await blobToBase64(blob);
    const saved = await api.saveVoiceAudio({ data, mime });
    if (!saved.ok) throw new Error(saved.error || '保存失败');
    const category = state.categories.find((entry) => !entry.locked) || state.categories[0];
    if (!category) throw new Error('请先建立一个分类');
    const time = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    await api.addItem({
      type: 'note',
      categoryId: category.id,
      payload: {
        title: "语音记录 " + time,
        content: '这是一条语音笔记，可直接在卡片播放器上播放。',
        checklist: [], tags: [], priority: 'normal',
        attachments: [{ type: "audio", path: saved.path, name: saved.name, mime: saved.mime }]
      },
      completed: false, pinned: false,
      reminder: { enabled: false },
      plannedAt: null, deadlineAt: null
    });
    applyState(await api.getState());
    toast('语音笔记已保存', '已加入全部内容');
    const hint = $('#quick-add-hint');
    if (hint) hint.textContent = '语音笔记已保存';
  } catch (error) {
    toast('保存失败', error.message || '请重试', true);
  } finally {
    voiceRecorder = null;
    voiceChunks = [];
  }
}

function setVoiceNoteButtonActive(active) {
  const button = $('#quick-add-voice-note');
  const bar = $('#voice-record-bar');
  if (button) {
    button.classList.toggle('active', !!active);
    button.title = active ? '停止录音并保存' : '语音笔记';
  }
  if (bar) bar.classList.toggle('hidden', !active);
  if (active) {
    const time = $('#voice-record-time');
    if (time) time.textContent = '00:00';
  }
}

function updateVoiceRecordTime() {
  const time = $('#voice-record-time');
  if (time) time.textContent = formatAudioTime(Math.floor((Date.now() - voiceStartedAt) / 1000));
}

function stopVoiceRecording() {
  clearVoiceTimer();
  if (voiceRecorder && voiceRecorder.state === 'recording') voiceRecorder.stop();
  if (voiceStream) { voiceStream.getTracks().forEach((track) => track.stop()); voiceStream = null; }
  setVoiceNoteButtonActive(false);
}

function cancelVoiceRecording(skipConfirm = false) {
  if (!voiceRecorder && !voiceStream) return;
  const doCancel = () => {
    if (voiceRecorder) voiceRecorder.onstop = null;
    stopVoiceRecording();
    voiceRecorder = null;
    voiceChunks = [];
    toast('录音已取消', '没有保存语音笔记');
  };
  if (skipConfirm) {
    doCancel();
    return;
  }
  confirmModal('取消录音', '确定要取消本次录音吗？取消后这段语音不会保存。', '确认取消', doCancel, true);
}

function startVoiceRecording() {
  if (voiceRecorder && voiceRecorder.state === 'recording') { stopVoiceRecording(); return; }
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    toast('当前环境不支持录音', '请使用最新版浏览器内核', true);
    return;
  }
  navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
    voiceStream = stream;
    voiceChunks = [];
    voiceRecorder = new MediaRecorder(stream);
    voiceRecorder.ondataavailable = (event) => { if (event.data && event.data.size) voiceChunks.push(event.data); };
    voiceRecorder.onstop = saveVoiceNote;
    voiceRecorder.start();
    setVoiceNoteButtonActive(true);
    toast('开始录音', '用下方录音条停止、保存或取消');
    voiceStartedAt = Date.now();
    clearVoiceTimer();
    voiceTimer = setInterval(() => {
      const seconds = Math.floor((Date.now() - voiceStartedAt) / 1000);
      updateVoiceRecordTime();
    }, 1000);
  }).catch(() => {
    toast('无法访问麦克风', '请检查麦克风权限后重试', true);
  });
}

function bindQuickAdd() {
  const input = $('#quick-add-input');
  const submit = $('#quick-add-submit');
  const hint = $('#quick-add-hint');
  if (input) {
    input.addEventListener('input', () => { if (hint) hint.textContent = describeQuickAdd(parseQuickAddText(input.value)); });
    input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submitQuickAdd(); } });
  }
  if (submit) submit.addEventListener('click', submitQuickAdd);
  const voiceNote = $('#quick-add-voice-note');
  if (voiceNote) voiceNote.addEventListener('click', startVoiceRecording);
  const stopRecord = $('#voice-record-stop');
  if (stopRecord) stopRecord.addEventListener('click', stopVoiceRecording);
  const cancelRecord = $('#voice-record-cancel');
  if (cancelRecord) cancelRecord.addEventListener('click', () => cancelVoiceRecording());
  window.addEventListener('beforeunload', () => cancelVoiceRecording(true));
}

function renderSidebar() {
  const allCount = contentItems().length;
  const todayCount = todayItems().length;

  const allCountEl = $('[data-count="all"]');
  const todayCountEl = $('[data-count="today"]');
  const notesCountEl = $('[data-count="notes"]');
  if (notesCountEl) notesCountEl.textContent = state.items.filter(isRichNote).length;
  if (allCountEl) {
    allCountEl.textContent = allCount;
    allCountEl.title = '全部月份 · 已完成与未完成';
  }
  if (todayCountEl) {
    todayCountEl.textContent = todayCount;
    todayCountEl.title = '今天待提醒且未完成';
  }

  $$('.nav-item[data-view]').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === currentView && !categoryFilter);
  });

  const list = $('#category-list');
  list.innerHTML = state.categories.map((category) => {
    const count = contentItems().filter((item) => item.categoryId === category.id && existsInCurrentCycle(item)).length;
    const active = categoryFilter === category.id && currentView === 'all';
    return `
      <div class="category-item${active ? ' active' : ''}" data-id="${category.id}" title="单击筛选，双击编辑">
        <span class="category-dot" style="background:${escapeHtml(category.color)}"></span>
        <span class="name">${escapeHtml(category.name)}</span>
        ${category.locked ? `<span class="lock">${ICONS.lock}</span>` : ''}
        <button class="category-edit" data-edit="${category.id}" title="编辑或删除分类" aria-label="编辑或删除分类">···</button>
        <span class="count" title="当前月份共 ${count} 项（含已完成）">${count}</span>
      </div>
    `;
  }).join('');

  const tagHost = $('#tag-list');
  if (tagHost) {
    const counts = new Map();
    for (const item of tagSidebarItems()) {
      for (const tag of (item.tags || [])) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    const tags = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
    tagHost.innerHTML = tags.length
      ? tags.map(([tag, count]) => `<button class="tag-item${tagFilter === tag ? ' active' : ''}" data-tag="${escapeHtml(tag)}"><span>#${escapeHtml(tag)}</span><b>${count}</b></button>`).join('')
      : '<span class="tag-empty">还没有标签。给内容加上 #标签，就能在这里快速筛选。</span>';
  }
}

function visibleItems() {
  let list = contentItems();
  if (currentView === 'today') list = todayItems();
  if (categoryFilter) list = list.filter((item) => item.categoryId === categoryFilter);
  if (typeFilter !== 'all') list = list.filter((item) => item.type === typeFilter);
  if (tagFilter) list = list.filter((item) => (item.tags || []).includes(tagFilter));
  if (searchTerm) {
    const term = searchTerm.toLowerCase();
    const semantic = !!(state.settings && state.settings.semanticSearch && window.jianjiFeatures);
    list = list.filter((item) => {
      const steps = (item.checklist || []).map((step) => step.text).join(' ');
      const category = categoryOf(item.categoryId);
      const tags = (item.tags || []).join(' ');
      const literal = `${item.title} ${item.content} ${steps} ${tags} ${category ? category.name : ''}`.toLowerCase().includes(term);
      if (!semantic) return literal;
      return literal || window.jianjiFeatures.semanticScore(searchTerm, item) > 0;
    });
  }
  // "全部内容" is the global archive; a category view narrows to the month
  // being browsed. Both scopes can be filtered with the segmented control.
  if (categoryFilter) list = list.filter(existsInCurrentCycle);
  if (currentView === 'all') {
    const monthKey = categoryFilter ? cycleCursor : null;
    list = list.filter((item) => {
      if (listScope === 'all') return true;
      const done = doneForDisplay(item, monthKey);
      return listScope === 'done' ? done : !done;
    });
  }
  return list.sort((a, b) => {
    if (sortMode === 'relevance' && searchTerm && window.jianjiFeatures) {
      return window.jianjiFeatures.semanticScore(searchTerm, b) - window.jianjiFeatures.semanticScore(searchTerm, a);
    }
    if (sortMode === 'due') {
      const da = dueTimeOf(a);
      const db = dueTimeOf(b);
      if (da !== db) return da - db;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.updatedAt) - new Date(a.updatedAt);
    }
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (sortMode === 'created') {
      return new Date(b.createdAt) - new Date(a.createdAt);
    }
    if (sortMode === 'title') {
      return String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN');
    }
    if (sortMode === 'priority') {
      const order = { high: 0, normal: 1, low: 2 };
      const diff = (order[a.priority] ?? 1) - (order[b.priority] ?? 1);
      if (diff) return diff;
      return new Date(b.updatedAt) - new Date(a.updatedAt);
    }
    if (sortMode === 'manual') {
      return (a.order || 0) - (b.order || 0);
    }
    return new Date(b.updatedAt) - new Date(a.updatedAt);
  });
}

/* ------------------------------------------------------------------ */
/* Daily review and activity heatmap.                                   */
/* ------------------------------------------------------------------ */

let reviewOffset = 0;
let reviewCurrent = null;

function hashText(value) {
  let hash = 0;
  for (let i = 0; i < String(value).length; i += 1) {
    hash = (hash * 31 + String(value).charCodeAt(i)) >>> 0;
  }
  return hash;
}

function activityCounts() {
  const counts = new Map();
  const noteIds = new Set(state.items.filter(isRichNote).map((item) => item.id));
  for (const entry of state.timeline || []) {
    if (entry.itemId && noteIds.has(entry.itemId)) continue;
    if (!entry.at) continue;
    const key = keyOfDate(entry.at);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

function streakOf(counts) {
  const day = new Date();
  day.setHours(0, 0, 0, 0);
  let streak = 0;
  for (;;) {
    const key = keyOfDate(day);
    if (!counts.get(key)) break;
    streak += 1;
    day.setDate(day.getDate() - 1);
  }
  return streak;
}

function ageLabel(value) {
  if (!value) return '很早以前';
  const days = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 86400000));
  if (days === 0) return '今天';
  if (days === 1) return '昨天';
  if (days < 30) return `${days} 天前`;
  if (days < 365) return `${Math.floor(days / 30)} 个月前`;
  return `${Math.floor(days / 365)} 年前`;
}

function reviewCandidates() {
  const monthKey = monthKeyOf(new Date());
  return contentItems()
    .filter((item) => {
      const category = categoryOf(item.categoryId);
      return !category || !category.locked;
    })
    .map((item) => {
      const recurringPending = isRecurringItem(item)
        && !cycleStateOf(item, cycleKeyForItem(item, monthKey), monthKey).done;
      const overdue = !globalDoneOf(item) && Number.isFinite(dueTimeOf(item)) && dueTimeOf(item) < Date.now();
      if (recurringPending) return { item, group: 0, reason: '本月循环未完成' };
      if (overdue) return { item, group: 1, reason: '已经逾期' };
      if (!globalDoneOf(item)) return { item, group: 2, reason: '待完成' };
      return { item, group: 3, reason: `${ageLabel(item.completedAt || item.createdAt)}的记录` };
    });
}

function renderReviewSummary(counts) {
  const host = $('#review-summary');
  if (!host) return;
  const monthKey = monthKeyOf(new Date());
  const monthly = contentItems().filter((item) => isMonthlyItem(item) && cycleKeyForItem(item, monthKey));
  const monthlyDone = monthly.filter((item) => cycleStateOf(item, cycleKeyForItem(item, monthKey), monthKey).done).length;
  let recent = 0;
  for (let i = 0; i < 30; i += 1) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    recent += counts.get(keyOfDate(d)) || 0;
  }
  host.innerHTML = `
    <div class="review-summary-card"><strong>${monthlyDone}<small>/${monthly.length}</small></strong><span>本月循环完成</span></div>
    <div class="review-summary-card"><strong>${monthly.length - monthlyDone}</strong><span>本月还欠着</span></div>
    <div class="review-summary-card"><strong>${streakOf(counts)}<small>天</small></strong><span>连续记录</span></div>
    <div class="review-summary-card"><strong>${recent}</strong><span>近 30 天痕迹</span></div>
  `;
}

function renderReview() {
  const host = $('#review-item');
  if (!host) return;
  const counts = activityCounts();
  renderReviewSummary(counts);
  const candidates = reviewCandidates();
  if (!candidates.length) {
    host.innerHTML = '<div class="mini-empty">还没有可回顾的内容，先记一条吧。</div>';
    reviewCurrent = null;
    $('#review-open').disabled = true;
    $('#review-complete').disabled = true;
    renderHeatmap(counts);
    return;
  }
  const seed = hashText(keyOfDate(new Date())) + reviewOffset;
  const minGroup = Math.min(...candidates.map((entry) => entry.group));
  const pool = candidates.filter((entry) => entry.group === minGroup);
  const picked = pool[seed % pool.length];
  const item = picked.item;
  reviewCurrent = item;
  const category = categoryOf(item.categoryId);
  host.innerHTML = `
    <div class="review-meta">
      <span class="chip highlight">${escapeHtml(picked.reason)}</span>
      <span class="chip"><i class="dot" style="background:${escapeHtml(category ? category.color : '#999')}"></i>${escapeHtml(category ? category.name : '未分类')}</span>
      <span class="chip">${item.type === 'todo' ? '待办' : '便签'}</span>
      <span class="chip">${globalDoneOf(item) ? '已完成' : '待完成'}</span>
    </div>
    <h3>${escapeHtml(item.title || '未命名内容')}</h3>
    <p class="review-content">${escapeHtml(item.content || '（这条没有正文）')}</p>
    <div class="review-time">记录于 ${escapeHtml(formatDateTime(item.createdAt))}</div>
    <div class="review-suggestion">建议：${escapeHtml(picked.reason)}。完成后可点「标记完成」，或换一条更轻量的内容。</div>
  `;
  $('#review-open').disabled = false;
  $('#review-open').dataset.id = item.id;
  const complete = $('#review-complete');
  complete.disabled = !!globalDoneOf(item);
  complete.dataset.id = item.id;
  renderHeatmap(counts);
}

function renderHeatmap(counts = activityCounts()) {
  const host = $('#review-heatmap');
  const summary = $('#review-heatmap-summary');
  const insight = $('#review-insight');
  if (!host) return;
  const days = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(start.getDate() - 83);
  for (let i = 0; i < 84; i += 1) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = keyOfDate(d);
    days.push({ key, count: counts.get(key) || 0 });
  }
  host.innerHTML = days.map((day, index) => {
    const col = [];
    for (let i = 0; i < 7; i += 1) {
      const entry = days[index + i];
      if (!entry) break;
      col.push(`<span class="heatmap-cell level${Math.min(4, entry.count)}" title="${entry.key}：${entry.count} 条记录"></span>`);
    }
    return `<span class="heatmap-col">${col.join('')}</span>`;
  }).filter((_, index) => index % 7 === 0).join('');
  const active = days.filter((day) => day.count > 0).length;
  const total = days.reduce((sum, day) => sum + day.count, 0);
  if (summary) summary.textContent = `近 12 周共 ${total} 条记录，活跃 ${active} 天`;
  if (insight) {
    const best = days.reduce((max, day) => Math.max(max, day.count), 0);
    insight.innerHTML = `
      <span>单日最多 <strong>${best}</strong> 条</span>
      <span>最长连续 <strong>${streakOf(counts)}</strong> 天</span>
      <span>建议：${active >= 20 ? '节奏稳定，继续处理本月未完成项' : '记录偏少，先补上今天的一条'}</span>
    `;
  }
}

/* ------------------------------------------------------------------ */
/* rich notes                                                         */
/* ------------------------------------------------------------------ */

const NOTE_RICH_MARK = '<!--rich-->';
const NOTE_ALLOWED_TAGS = new Set(['P', 'DIV', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'BLOCKQUOTE', 'PRE', 'CODE', 'SPAN', 'IMG', 'VIDEO', 'SOURCE', 'FIGURE', 'FIGCAPTION', 'SECTION', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH', 'COLGROUP', 'COL', 'MARK', 'HR', 'INPUT', 'SUB', 'SUP', 'A']);

function sanitizeNoteHtml(html) {
  const doc = new DOMParser().parseFromString(`<div>${String(html || '')}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';
  const clean = (node) => {
    Array.from(node.children).forEach((child) => {
      if (child.classList && child.classList.contains('note-resize-handle')) {
        child.remove();
        return;
      }
      if (!NOTE_ALLOWED_TAGS.has(child.tagName)) {
        child.replaceWith(doc.createTextNode(child.textContent || ''));
        return;
      }
      Array.from(child.attributes).forEach((attr) => {
        const name = attr.name.toLowerCase();
        const value = String(attr.value || '');
        const keep = name === 'alt' || name === 'class' || name === 'href' || name === 'target' || name === 'rel' || name === 'colspan' || name === 'rowspan' || name === 'width' || name === 'height' || name.startsWith('data-') ||
          (name === 'src' && (/^data:image\//i.test(value) || /^data:video\//i.test(value) || /^jianji-video:/i.test(value) || /^https?:\/\//i.test(value))) ||
          ((name === 'controls' || name === 'playsinline' || name === 'preload') && child.tagName === 'VIDEO') ||
          (name === 'style' && !/expression|javascript:|url\(/i.test(value)) ||
          ((name === 'checked' || name === 'type' || name === 'disabled') && child.tagName === 'INPUT');
        if (!keep) child.removeAttribute(attr.name);
      });
      if (child.tagName === 'INPUT') child.setAttribute('type', 'checkbox');
      clean(child);
    });
  };
  clean(root);
  return root.innerHTML;
}

function noteHtml(item) {
  const content = String((item && item.content) || '');
  if (content.startsWith(NOTE_RICH_MARK)) return sanitizeNoteHtml(content.slice(NOTE_RICH_MARK.length));
  return escapeHtml(content).replace(/\n/g, '<br>');
}

function notePlainText(html) {
  const node = document.createElement('div');
  node.innerHTML = sanitizeNoteHtml(html);
  return (node.textContent || '').replace(/\s+/g, ' ').trim();
}

function unlockedCategories() {
  return state.categories.filter((category) => !category.locked);
}

function noteItems() {
  const keyword = noteSearch.trim().toLowerCase();
  return state.items
    .filter(isRichNote)
    .filter((item) => {
      const category = categoryOf(item.categoryId);
      if (!category || category.locked) return false;
      if (noteFolder && item.categoryId !== noteFolder) return false;
      if (!keyword) return true;
      const text = `${item.title || ''} ${notePlainText(noteHtml(item))}`.toLowerCase();
      return text.includes(keyword);
    })
    .sort((a, b) => {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
    });
}

function setNoteStatus(text, dirty) {
  const status = $('#note-status');
  if (status) {
    const prefix = noteManualSaveEnabled() ? '手动保存 · ' : '自动保存 · ';
    status.textContent = /^(自动保存|手动保存)/.test(text || '') ? text : prefix + text;
  }
  if (typeof dirty === 'boolean') noteDirty = dirty;
  const curState = $('#note-current-state');
  if (curState) {
    curState.textContent = noteDirty ? '未保存' : '已保存';
    curState.classList.toggle('dirty', noteDirty);
  }
}

/* ---- 侧栏双模式：笔记库（浏览/修改）与新建笔记（独立创建）互斥 ---- */
function syncNoteStages() {
  const library = $('#notes-library-pane');
  const create = $('#notes-create-pane');
  const emptyStage = $('#notes-empty-stage');
  const createStage = $('#notes-create-stage');
  const currentCard = $('#note-current-card');
  if (library) library.classList.toggle('hidden', noteCreateMode);
  if (create) create.classList.toggle('hidden', !noteCreateMode);
  if (createStage) createStage.classList.toggle('hidden', !noteCreateMode);
  if (emptyStage) emptyStage.classList.toggle('hidden', noteCreateMode || !!noteId || currentView !== 'notes');
  if (currentCard) currentCard.classList.toggle('hidden', !noteId || noteCreateMode);
}

function setNoteCreateMode(active, opts) {
  noteCreateMode = !!active;
  if (noteCreateMode) {
    renderNoteFolders();
    const title = $('#note-create-title');
    const tags = $('#note-create-tags');
    const folder = $('#note-create-folder');
    if (title) title.value = '';
    if (tags) tags.value = '';
    if (folder) {
      const target = noteFolderId || (unlockedCategories()[0] || {}).id || '';
      if (target && Array.from(folder.options || []).some((option) => option.value === target)) folder.value = target;
    }
  }
  syncNoteStages();
  if (noteCreateMode && !(opts && opts.noFocus)) {
    setTimeout(() => {
      const title = $('#note-create-title');
      if (title && noteCreateMode) title.focus();
    }, 30);
  }
}

function openNoteCreate() {
  if (noteCreateMode) return;
  if (!guardNoteSwitch(() => openNoteCreate())) return;
  setNoteCreateMode(true);
}

function closeNoteCreate() {
  if (!noteCreateMode) return;
  const title = String(($('#note-create-title') && $('#note-create-title').value) || '').trim();
  const tags = String(($('#note-create-tags') && $('#note-create-tags').value) || '').trim();
  if (title || tags) confirmModal('放弃新建笔记？', '已填写的标题和标签将不会保存。', '放弃', () => setNoteCreateMode(false));
  else setNoteCreateMode(false);
}

async function submitNoteCreate() {
  if (!noteCreateMode) return;
  const title = String(($('#note-create-title') && $('#note-create-title').value || '').trim()) || '无标题笔记';
  const tags = String(($('#note-create-tags') && $('#note-create-tags').value) || '')
    .split(/[,，]/).map((tag) => tag.trim()).filter(Boolean).slice(0, 12);
  const categoryId = ($('#note-create-folder') && $('#note-create-folder').value) || noteFolderId;
  const doCreate = async () => {
    try {
      const payload = {
        title,
        content: `${NOTE_RICH_MARK}<p></p>`,
        checklist: [],
        tags,
        priority: 'normal',
        attachments: []
      };
      const result = await api.addItem({ type: 'note', categoryId, payload, completed: false, pinned: false });
      const createdId = typeof result === 'string' ? result : (result && result.id);
      state = await api.getState();
      noteDirty = false;
      setNoteCreateMode(false);
      renderSidebar();
      if (createdId) openNote(createdId);
      toast('已创建笔记', title);
      const frame = $('#note-umo-frame');
      if (frame && frame.contentWindow && frame.contentWindow.JianjiUmoEditor) {
        setTimeout(() => {
          try { frame.contentWindow.JianjiUmoEditor.focus(); } catch (_) { /* ignore */ }
        }, 80);
      }
    } catch (error) {
      toast('创建失败', error.message || '请稍后重试', true);
    }
  };
  if (noteDirty && noteId) guardNoteSwitch(doCreate);
  else await doCreate();
}

function renderNoteFolders() {
  const categories = unlockedCategories();
  if (noteFolder && !categories.some((category) => category.id === noteFolder)) noteFolder = '';
  if (!noteFolderId || !categories.some((category) => category.id === noteFolderId)) {
    noteFolderId = categories[0] ? categories[0].id : '';
  }
  const notes = state.items.filter(isRichNote);
  const counts = new Map();
  notes.forEach((note) => counts.set(note.categoryId, (counts.get(note.categoryId) || 0) + 1));
  const current = noteFolder ? categories.find((category) => category.id === noteFolder) : null;
  const chipName = $('#note-filter-name');
  const chipCount = $('#note-filter-count');
  if (chipName) chipName.textContent = current ? current.name : '全部文件夹';
  if (chipCount) chipCount.textContent = current ? (counts.get(current.id) || 0) : notes.length;
  const menu = $('#note-filter-menu');
  if (menu) {
    const all = `<button type="button" data-note-filter="" class="${noteFolder ? '' : 'active'}"><span class="filter-dot" style="background:var(--accent)"></span><span>全部文件夹</span><span class="filter-count">${notes.length}</span></button>`;
    const rows = categories.map((category) => `<button type="button" data-note-filter="${category.id}" class="${noteFolder === category.id ? 'active' : ''}"><span class="filter-dot" style="background:${escapeHtml(category.color)}"></span><span>${escapeHtml(category.name)}</span><span class="filter-count">${counts.get(category.id) || 0}</span></button>`).join('');
    menu.innerHTML = all + rows;
  }
  const editorChip = $('#note-folder-chip');
  const editorName = $('#note-folder-name');
  const editorMenu = $('#note-folder-menu');
  const editorCurrent = categories.find((category) => category.id === noteFolderId);
  if (editorName) editorName.textContent = editorCurrent ? editorCurrent.name : '未选择文件夹';
  if (editorMenu) {
    editorMenu.innerHTML = categories.map((category) => `<button type="button" data-folder="${category.id}" class="${category.id === noteFolderId ? 'active' : ''}"><span>${escapeHtml(category.name)}</span>${category.id === noteFolderId ? '<span>✓</span>' : ''}</button>`).join('') || '<div class="note-list-time">暂无可用文件夹</div>';
  }
  const createFolder = $('#note-create-folder');
  if (createFolder) {
    const preferred = createFolder.value || noteFolderId;
    createFolder.innerHTML = categories.map((category) => `<option value="${category.id}">${escapeHtml(category.name)}</option>`).join('');
    if (categories.some((category) => category.id === preferred)) createFolder.value = preferred;
    else if (categories[0]) createFolder.value = categories[0].id;
  }
}

function renderNotes() {
  renderNoteFolders();
  const totalCount = $('#notes-total-count');
  if (totalCount) totalCount.textContent = state.items.filter(isRichNote).length;
  const listCount = $('#note-list-count');
  const list = $('#note-list');
  syncNoteStages();
  if (listCount) {
    const shown = list ? noteItems().length : 0;
    listCount.textContent = `${shown} 篇`;
  }
  if (!list) return;
  const items = noteItems();
  list.innerHTML = items.length ? items.map((item) => {
    const html = noteHtml(item);
    const snippet = notePlainText(html) || '空白笔记';
    const time = formatDateTime(item.updatedAt || item.createdAt || new Date().toISOString());
    const tags = Array.isArray(item.tags) ? item.tags.slice(0, 3) : [];
    return `<div class="note-list-item${item.id === noteId ? ' active' : ''}${item.pinned ? ' pinned' : ''}" data-note-id="${item.id}">
      <div class="note-list-title">${item.pinned ? '<span class="note-list-pin">◆</span>' : ''}${escapeHtml(item.title || '无标题笔记')}</div>
      <div class="note-list-snippet">${escapeHtml(snippet)}</div>
      ${tags.length ? `<div class="note-tag-row">${tags.map((tag) => `<span class="note-tag-chip">${escapeHtml(tag)}</span>`).join('')}</div>` : ''}
      <div class="note-list-time">${escapeHtml(time)}</div>
    </div>`;
  }).join('') : (noteSearch || noteFolder
    ? '<div class="note-list-empty">没有匹配的笔记<small>换个关键词或文件夹试试</small></div>'
    : '<div class="note-list-empty">还没有笔记<small>点右上角「新建」写下第一篇</small></div>');
}

function updateNoteMeta() {
  const pin = $('#note-pin');
  if (pin) {
    pin.textContent = notePinned ? '已置顶' : '置顶';
    pin.classList.toggle('active', notePinned);
  }
  const body = $('#note-body');
  const count = $('#note-count');
  if (body && count) {
    const text = noteEditor ? noteEditor.getText().trim() : (body.innerText || body.textContent || '').trim();
    count.textContent = `${text.length} 字`;
  }
}

function resizeNoteTitle() {
  const title = $('#note-title');
  if (!title || title.tagName !== 'TEXTAREA') return;
  title.classList.toggle('long', String(title.value || '').length > 24);
  title.style.height = 'auto';
  title.style.height = `${Math.max(40, title.scrollHeight)}px`;
}

/* ---- Umo Word 文档编辑器桥接 -------------------------------------- */
window.JIANJI_USE_UMO = true;
let noteUmoReady = false;
let noteUmoPendingForceSave = false;
let noteUmoLoadedId = null;

function noteUmoPost(data) {
  const frame = $('#note-umo-frame');
  if (frame && frame.contentWindow) frame.contentWindow.postMessage(data, '*');
}

function noteUmoTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function noteUmoLoad(item) {
  const title = (item && item.title) || '';
  const content = item ? noteHtml(item) : '<p></p>';
  const mirrorTitle = $('#note-title');
  const mirrorBody = $('#note-body');
  if (mirrorTitle) mirrorTitle.value = title;
  if (mirrorBody) mirrorBody.innerHTML = content;
  const payload = {
    type: 'jianji-umo-load',
    title,
    content,
    theme: noteUmoTheme()
  };
  noteUmoLoadedId = (item && item.id) || null;
  if (noteUmoReady) noteUmoPost(payload);
  else window.__jianjiUmoPending = payload;
}

function requestNoteSave() {
  if (window.JIANJI_USE_UMO && noteUmoReady) {
    noteUmoPendingForceSave = true;
    noteUmoPost({ type: 'jianji-umo-save-now' });
  } else saveNote(false);
}

function noteUmoBindBridge() {
  window.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type === 'jianji-umo-ready') {
      noteUmoReady = true;
      const pending = window.__jianjiUmoPending;
      window.__jianjiUmoPending = null;
      if (pending) noteUmoPost(pending);
      else if (noteId) noteUmoLoad(state.items.find((entry) => entry.id === noteId));
      noteUmoPost({ type: 'jianji-umo-mode', manual: noteManualSaveEnabled() });
    } else if (data.type === 'jianji-umo-fullscreen') {
      document.body.classList.toggle('umo-word-fullscreen', !!data.active);
      if (api && api.setFullScreen) api.setFullScreen(!!data.active).catch(() => {});
    } else if (data.type === 'jianji-umo-upload-video') {
      const frame = $('#note-umo-frame');
      api.saveNoteVideo({ data: data.data, mime: data.mime, name: data.name }).then((saved) => {
        const ok = !!(saved && saved.ok && saved.path);
        const url = ok ? `jianji-video://local/${encodeURIComponent(saved.path)}` : '';
        if (frame && frame.contentWindow) frame.contentWindow.postMessage({
          type: 'jianji-umo-upload-video-result', reqId: data.reqId, ok, url, error: saved && saved.error
        }, '*');
      }).catch((err) => {
        if (frame && frame.contentWindow) frame.contentWindow.postMessage({
          type: 'jianji-umo-upload-video-result', reqId: data.reqId, ok: false, error: err.message
        }, '*');
      });
    } else if (data.type === 'jianji-umo-keydown') {
      const key = String(data.key || '');
      if (key === 'Escape') {
        if (document.body.classList.contains('umo-word-fullscreen')) exitUmoFullscreenFromParent();
      } else if (data.ctrlKey || data.metaKey) {
        const views = ['all', 'today', 'notes', 'calendar', 'timeline', 'review'];
        if (/^[1-6]$/.test(key)) {
          exitUmoFullscreenFromParent();
          switchView(views[Number(key) - 1]);
        }
      }
    } else if (data.type === 'jianji-umo-request-save') {
      requestNoteSave();
    } else if (data.type === 'jianji-umo-save') {
      const body = $('#note-body');
      if (body) body.innerHTML = data.html || '<p></p>';
      if (data.force || noteUmoPendingForceSave) {
        noteUmoPendingForceSave = false;
        saveNote(false);
      } else {
        markNoteDirty();
      }
    }
  });
}

function openNote(id) {
  if (noteCreateMode) setNoteCreateMode(false);
  if (!guardNoteSwitch(() => openNote(id))) return;
  const item = state.items.find((entry) => entry.id === id && entry.type === 'note');
  if (!item) return;
  noteId = item.id;
  noteDirty = false;
  const title = $('#note-title');
  const body = $('#note-body');
  const tags = $('#note-tags');
  if (title) title.value = item.title || '';
  resizeNoteTitle();
  if (window.JIANJI_USE_UMO) {
    noteUmoLoad(item);
  } else if (noteEditor) {
    noteEditor.setContent(noteHtml(item));
    if (noteToolkit) { noteToolkit.hideTools(); noteToolkit.updateToolbarState(); }
  } else if (body) {
    body.innerHTML = noteHtml(item);
    normalizeNoteImages();
    normalizeNoteVideos();
  }
  if (tags) tags.value = Array.isArray(item.tags) ? item.tags.join(', ') : '';
  noteFolderId = item.categoryId || noteFolderId;
  notePinned = !!item.pinned;
  const time = $('#note-time');
  if (time) time.textContent = formatDateTime(item.updatedAt || item.createdAt || new Date().toISOString());
  updateNoteMeta();
  setNoteStatus('已保存', false);
  renderNotes();
}

function collectNoteImages() {
  if (noteEditor) {
    const out = [];
    noteEditor.editor.state.doc.descendants((node) => {
      if (node.type.name === 'noteImage' && out.length < 20) {
        const src = String(node.attrs.src || '');
        if (!src.startsWith('data:image/')) return;
        out.push({ type: 'image', name: node.attrs.alt || `图片${out.length + 1}`,
          mime: src.slice(5, src.indexOf(';')), dataUrl: src });
      }
    });
    return out;
  }
  const body = $('#note-body');
  if (!body) return [];
  return Array.from(body.querySelectorAll('img'))
    .map((img, index) => ({
      type: 'image',
      name: `图片${index + 1}`,
      mime: String(img.src || '').startsWith('data:image/') ? String(img.src).slice(5, String(img.src).indexOf(';')) : 'image/jpeg',
      dataUrl: img.src
    }))
    .filter((attachment) => String(attachment.dataUrl || '').startsWith('data:image/'))
    .slice(0, 20);
}

function collectNoteVideos() {
  if (noteEditor) {
    const out = [];
    noteEditor.editor.state.doc.descendants((node) => {
      if (node.type.name === 'noteVideo' && out.length < 12 && node.attrs.path) {
        out.push({ type: 'video', name: node.attrs.name || `视频${out.length + 1}`,
          path: String(node.attrs.path), mime: node.attrs.mime || 'video/mp4' });
      }
    });
    return out;
  }
  const body = $('#note-body');
  if (!body) return [];
  return Array.from(body.querySelectorAll('video[data-video-path], video[src^="jianji-video://"]'))
    .map((video, index) => ({
      type: 'video',
      name: String(video.dataset.videoName || video.getAttribute('data-video-name') || `视频${index + 1}`),
      path: String(video.dataset.videoPath || (String(video.getAttribute('src') || '').startsWith('jianji-video://') ? decodeURIComponent(String(video.getAttribute('src')).replace(/^jianji-video:\/\/local\//, '')) : '')),
      mime: String(video.dataset.videoMime || 'video/mp4')
    }))
    .filter((attachment) => !!attachment.path)
    .slice(0, 12);
}

async function saveNote(silent) {
  if (noteSaving) { noteSaveQueued = true; return; }
  if (silent && !noteId) return;
  const title = ($('#note-title') && $('#note-title').value.trim()) || '无标题笔记';
  const body = $('#note-body');
  if (!body) return;
  if (!silent) {
    if (noteToolkit) noteToolkit.hideTools();
    hideNoteImageTools();
  }
  const html = sanitizeNoteHtml(noteEditor ? noteEditor.getHTML() : body.innerHTML);
  const categories = unlockedCategories();
  const categoryId = noteFolderId || (categories[0] ? categories[0].id : '');
  if (!categoryId) {
    toast('无法保存', '请先建立一个未锁定的分类作为文件夹', true);
    return;
  }
  noteSaving = true;
  setNoteStatus('保存中…', noteDirty);
  try {
    const tags = String(($('#note-tags') && $('#note-tags').value) || '')
      .split(/[,，]/).map((tag) => tag.trim()).filter(Boolean).slice(0, 12);
    const payload = {
      title,
      content: `${NOTE_RICH_MARK}${html}`,
      checklist: [],
      tags,
      priority: 'normal',
      attachments: collectNoteImages().concat(collectNoteVideos())
    };
    let savedId = noteId;
    if (savedId) {
      await api.updateItem(savedId, { categoryId, pinned: notePinned, payload });
    } else {
      const result = await api.addItem({ type: 'note', categoryId, payload, completed: false, pinned: notePinned });
      savedId = typeof result === 'string' ? result : (result && result.id);
    }
    noteId = savedId || noteId;
    const savedAt = new Date().toISOString();
    if (silent && savedId && Array.isArray(state.items)) {
      const current = state.items.find((entry) => entry.id === savedId);
      if (current) {
        current.title = title;
        current.updatedAt = savedAt;
        if (current.payload && typeof current.payload === 'object') {
          current.payload.content = payload.content;
          current.payload.tags = tags;
          current.payload.attachments = payload.attachments;
        }
      }
      renderNoteFolders();
    } else {
      state = await api.getState();
      renderSidebar();
      renderNotes();
    }
    const time = $('#note-time');
    if (time) time.textContent = formatDateTime(savedAt);
    updateNoteMeta();
    setNoteStatus('已保存', false);
    if (!silent) toast('已保存', title);
  } catch (error) {
    noteSaveQueued = false;
    setNoteStatus('保存失败', true);
    toast('保存失败', error.message || '请稍后重试', true);
  } finally {
    noteSaving = false;
    if (noteSaveQueued) {
      noteSaveQueued = false;
      setTimeout(() => saveNote(silent), 0);
    }
  }
}

function deleteNote() {
  if (!noteId) {
    openNoteCreate();
    return;
  }
  const title = ($('#note-title') && $('#note-title').value.trim()) || '这篇笔记';
  confirmModal('删除这篇笔记？', `${title} 删除后可在时间轴中看到记录。`, '删除', async () => {
    await api.deleteItem(noteId);
    state = await api.getState();
    noteId = null;
    setNoteStatus('已删除', false);
    renderSidebar();
    renderNotes();
  });
}

function saveNoteSelection() {
  const body = $('#note-body');
  const selection = window.getSelection();
  if (!body || !selection || !selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (body.contains(range.commonAncestorContainer)) noteSavedRange = range.cloneRange();
}

const NOTE_FONT_SIZES = [10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48];

function noteActiveRange() {
  const body = $('#note-body');
  const selection = window.getSelection();
  if (!body || !selection || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (body.contains(range.commonAncestorContainer)) return { selection, range };
  if (noteSavedRange && body.contains(noteSavedRange.commonAncestorContainer)) {
    selection.removeAllRanges();
    selection.addRange(noteSavedRange);
    return { selection, range: noteSavedRange };
  }
  return null;
}

function noteTopBlock(body, node) {
  let cur = node && node.nodeType === 1 ? node : (node && node.parentElement);
  while (cur && cur.parentElement !== body) cur = cur.parentElement;
  return cur && cur !== body ? cur : null;
}

/* Quill-style inline style attributor: <span style="prop: value"> */
function noteSetInlineStyle(property, value) {
  const body = $('#note-body');
  const active = noteActiveRange();
  if (!body || !active) return;
  const { selection, range } = active;
  if (range.collapsed) {
    const span = document.createElement('span');
    span.style.setProperty(property, value);
    span.appendChild(document.createTextNode('\u200b'));
    range.insertNode(span);
    const next = document.createRange();
    next.setStart(span.firstChild, 1);
    next.collapse(true);
    selection.removeAllRanges();
    selection.addRange(next);
    noteSavedRange = next.cloneRange();
    markNoteDirty();
    return;
  }
  const fragment = range.extractContents();
  const span = document.createElement('span');
  span.style.setProperty(property, value);
  span.appendChild(fragment);
  span.querySelectorAll('[style]').forEach((node) => {
    node.style.removeProperty(property);
    if (!node.getAttribute('style')) node.removeAttribute('style');
  });
  range.insertNode(span);
  const next = document.createRange();
  next.selectNodeContents(span);
  selection.removeAllRanges();
  selection.addRange(next);
  noteSavedRange = next.cloneRange();
  markNoteDirty();
}

/* Quill-style block indent: 24px per level via margin-left */
function noteAdjustIndent(delta) {
  const body = $('#note-body');
  const active = noteActiveRange();
  if (!body || !active) return;
  const blocks = [];
  const startBlock = noteTopBlock(body, active.range.startContainer);
  if (startBlock) blocks.push(startBlock);
  else Array.from(body.children).forEach((child) => {
    try { if (active.range.intersectsNode(child)) blocks.push(child); } catch (_) { /* ignore */ }
  });
  if (!blocks.length) {
    const p = document.createElement('p');
    p.appendChild(document.createElement('br'));
    body.appendChild(p);
    blocks.push(p);
  }
  blocks.forEach((block) => {
    const cur = parseInt(block.style.marginLeft, 10) || 0;
    const next = Math.max(0, Math.min(240, cur + delta * 24));
    if (next) block.style.marginLeft = `${next}px`;
    else block.style.removeProperty('margin-left');
  });
  markNoteDirty();
}

/* Insert a block element at the top level of the note body, never nested inside <p> */
function noteInsertBlock(html) {
  const body = $('#note-body');
  if (!body) return;
  const active = noteActiveRange();
  const temp = document.createElement('div');
  temp.innerHTML = html;
  const node = temp.firstElementChild;
  if (!node) return;
  if (active) {
    const { selection, range } = active;
    range.deleteContents();
    const block = noteTopBlock(body, range.startContainer);
    if (block && !block.textContent.trim() && !block.querySelector('img,video,table,hr')) {
      block.replaceWith(node);
    } else if (block) {
      block.after(node);
    } else if (body.lastElementChild) {
      body.lastElementChild.after(node);
    } else {
      body.appendChild(node);
    }
    const after = document.createElement('p');
    after.appendChild(document.createElement('br'));
    node.after(after);
    const next = document.createRange();
    next.setStart(after, 0);
    next.collapse(true);
    selection.removeAllRanges();
    selection.addRange(next);
    noteSavedRange = next.cloneRange();
  } else {
    body.appendChild(node);
  }
  markNoteDirty();
}

/* Toggle block tag (p / blockquote / pre) at top level */
function noteSetBlock(tag) {
  const body = $('#note-body');
  const active = noteActiveRange();
  if (!body || !active) return;
  const block = noteTopBlock(body, active.range.startContainer);
  if (!block) return;
  const target = tag.toLowerCase();
  if (block.tagName.toLowerCase() === target) {
    const p = document.createElement('p');
    while (block.firstChild) p.appendChild(block.firstChild);
    if (block.style.marginLeft) p.style.marginLeft = block.style.marginLeft;
    block.replaceWith(p);
  } else {
    const el = document.createElement(target);
    while (block.firstChild) el.appendChild(block.firstChild);
    if (block.style.marginLeft) el.style.marginLeft = block.style.marginLeft;
    block.replaceWith(el);
  }
  markNoteDirty();
}

/* Toggle bullet / ordered list without invalid <p><ul> nesting */
function noteToggleList(tag) {
  const body = $('#note-body');
  const active = noteActiveRange();
  if (!body || !active) return;
  const block = noteTopBlock(body, active.range.startContainer);
  if (!block) return;
  const parent = block.closest('ul, ol');
  const upper = tag.toUpperCase();
  if (parent && parent.parentElement === body && parent.tagName === upper) {
    const paragraphs = Array.from(parent.children).map((li) => {
      const p = document.createElement('p');
      while (li.firstChild) p.appendChild(li.firstChild);
      return p;
    });
    parent.replaceWith(...paragraphs);
  } else if (parent && parent.parentElement === body) {
    const list = document.createElement(tag);
    list.className = parent.className;
    while (parent.firstChild) list.appendChild(parent.firstChild);
    parent.replaceWith(list);
  } else {
    const list = document.createElement(tag);
    const li = document.createElement('li');
    while (block.firstChild) li.appendChild(block.firstChild);
    if (block.style.marginLeft) li.style.marginLeft = block.style.marginLeft;
    list.appendChild(li);
    block.replaceWith(list);
  }
  markNoteDirty();
}

function noteExec(command, value) {
  const body = $('#note-body');
  if (!body) return;
  body.focus();
  const selection = window.getSelection();
  if (noteSavedRange && body.contains(noteSavedRange.commonAncestorContainer) && selection) {
    selection.removeAllRanges();
    selection.addRange(noteSavedRange);
  }
  const styled = command === 'fontName' || command === 'fontSize' || command === 'hiliteColor' || command === 'foreColor' || command === 'backColor';
  document.execCommand('styleWithCSS', false, styled);
  document.execCommand(command, false, value || null);
  document.execCommand('styleWithCSS', false, false);
  if (selection && selection.rangeCount) noteSavedRange = selection.getRangeAt(0).cloneRange();
  markNoteDirty();
}

function noteTextNodes() {
  const body = $('#note-body');
  const nodes = [];
  if (!body) return nodes;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, null);
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

function noteFindNext(query) {
  const term = String(query || '').trim();
  if (!term || !noteEditor) return false;
  const ed = noteEditor.editor;
  const lower = term.toLowerCase();
  const cursor = ed.state.selection.from;
  let best = null;
  ed.state.doc.descendants((node, pos) => {
    if (!node.isText || best) return;
    let idx = node.text.toLowerCase().indexOf(lower);
    if (idx >= 0) {
      const from = pos + idx;
      const to = from + term.length;
      if (from >= cursor && (!best || from < best.from)) best = { from, to };
    }
  });
  if (!best) {
    ed.state.doc.descendants((node, pos) => {
      if (!node.isText || best) return;
      const idx = node.text.toLowerCase().indexOf(lower);
      if (idx >= 0) best = { from: pos + idx, to: pos + idx + term.length };
    });
  }
  if (!best) return false;
  ed.chain().setTextSelection(best).scrollIntoView().run();
  return true;
}

function noteReplaceText(query, replacement, all) {
  const term = String(query || '').trim();
  if (!term || !noteEditor) return 0;
  const ed = noteEditor.editor;
  const lower = term.toLowerCase();
  const matches = [];
  ed.state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    let idx = node.text.toLowerCase().indexOf(lower);
    while (idx >= 0) {
      matches.push({ from: pos + idx, to: pos + idx + term.length });
      idx = node.text.toLowerCase().indexOf(lower, idx + Math.max(1, term.length));
    }
  });
  const targets = all ? matches.reverse() : matches.slice(0, 1);
  if (!targets.length) return 0;
  const tr = ed.state.tr;
  targets.forEach((m) => tr.insertText(String(replacement == null ? '' : replacement), m.from, m.to));
  ed.view.dispatch(tr);
  markNoteDirty();
  return targets.length;
}

function noteFindModal() {
  openModal(`
    <h3>查找替换</h3>
    <p>在当前笔记中查找文字，替换不会改变已有排版结构。</p>
    <div class="field-row compact"><label for="note-find-term">查找</label><input id="note-find-term" class="field" placeholder="要查找的文字" /></div>
    <div class="field-row compact"><label for="note-replace-term">替换</label><input id="note-replace-term" class="field" placeholder="替换为（可留空）" /></div>
    <div class="modal-actions">
      <button class="ghost-btn" data-find-next>查找下一个</button>
      <button class="ghost-btn" data-replace-one>替换一处</button>
      <button class="primary-btn" data-replace-all>全部替换</button>
    </div>
  `, (modal) => {
    const find = () => $('#note-find-term', modal).value;
    const replace = () => $('#note-replace-term', modal).value;
    $('[data-find-next]', modal).addEventListener('click', () => {
      if (!noteFindNext(find())) toast('未找到', '没有匹配的文字', true);
    });
    $('[data-replace-one]', modal).addEventListener('click', () => {
      const count = noteReplaceText(find(), replace(), false);
      toast(count ? '已替换' : '未找到', count ? '已替换 1 处' : '没有匹配的文字', !count);
    });
    $('[data-replace-all]', modal).addEventListener('click', () => {
      const count = noteReplaceText(find(), replace(), true);
      toast(count ? '已替换' : '未找到', count ? `共替换 ${count} 处` : '没有匹配的文字', !count);
    });
  });
}

function noteLinkModal() {
  openModal(`
    <h3>插入链接</h3>
    <div class="field-row compact"><label for="note-link-text">显示文字</label><input id="note-link-text" class="field" placeholder="可留空，默认显示网址" /></div>
    <div class="field-row compact"><label for="note-link-url">链接地址</label><input id="note-link-url" class="field" placeholder="https://example.com" /></div>
    <div class="modal-actions">
      <button class="ghost-btn" data-cancel>取消</button>
      <button class="primary-btn" data-insert>插入</button>
    </div>
  `, (modal, close) => {
    $('[data-cancel]', modal).addEventListener('click', close);
    $('[data-insert]', modal).addEventListener('click', () => {
      let url = $('#note-link-url', modal).value.trim();
      const text = $('#note-link-text', modal).value.trim() || url;
      if (!url) { toast('请输入地址', '链接地址不能为空', true); return; }
      if (!/^(https?:|mailto:)/i.test(url)) url = `https://${url}`;
      if (noteEditor) noteEditor.run('insertLink', url);
      else insertNoteHtml(`<a href="${escapeHtml(url)}" target="_blank" rel="noreferrer">${escapeHtml(text)}</a>`);
      close();
    });
  });
}

function markNoteDirty() {
  setNoteStatus(noteId ? '有未保存的修改' : '点击保存创建笔记', true);
  clearTimeout(noteMetaTimer);
  noteMetaTimer = setTimeout(updateNoteMeta, 180);
  if (!noteId || noteManualSaveEnabled()) return;
  clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(() => saveNote(true), 1200);
}

function insertNoteHtml(html) {
  const body = $('#note-body');
  if (!body) return;
  body.focus();
  const selection = window.getSelection();
  if (noteSavedRange && body.contains(noteSavedRange.commonAncestorContainer) && selection &&
      (!selection.rangeCount || !body.contains(selection.getRangeAt(0).commonAncestorContainer))) {
    selection.removeAllRanges();
    selection.addRange(noteSavedRange);
  }
  if (selection && selection.rangeCount) {
    const range = selection.getRangeAt(0);
    if (body.contains(range.commonAncestorContainer)) {
      range.deleteContents();
      const temp = document.createElement('div');
      temp.innerHTML = html;
      const nodes = Array.from(temp.childNodes);
      let last = null;
      nodes.forEach((node) => { last = range.insertNode(node) || node; });
      if (last) {
        range.setStartAfter(last);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      markNoteDirty();
      return;
    }
  }
  noteExec('insertHTML', html);
}

function hideNoteImageTools() {
  const tools = $('#note-image-tools');
  if (tools) tools.classList.add('hidden');
}

function showNoteImageTools(wrap) {
  const tools = $('#note-image-tools');
  const editor = $('.notes-editor');
  if (!tools || !editor || !wrap) return;
  const img = wrap.querySelector('img');
  const wrapSelect = $('#note-image-wrap');
  const widthInput = $('#note-image-width');
  if (wrapSelect) wrapSelect.value = noteImageWrapMode(wrap);
  if (widthInput && img) widthInput.value = String(Math.round(img.getBoundingClientRect().width || 240));
  tools.classList.remove('hidden');
  const rect = wrap.getBoundingClientRect();
  const host = editor.getBoundingClientRect();
  const width = tools.offsetWidth || 150;
  let left = rect.left - host.left + rect.width / 2 - width / 2;
  let top = rect.top - host.top - 42;
  left = Math.max(8, Math.min(left, host.width - width - 8));
  top = Math.max(8, top);
  tools.style.left = `${left}px`;
  tools.style.top = `${top}px`;
}

function selectNoteImage(wrap) {
  $$('#note-body .note-image-wrap.selected').forEach((node) => node.classList.remove('selected'));
  if (!wrap) {
    hideNoteImageTools();
    return;
  }
  wrap.classList.add('selected');
  showNoteImageTools(wrap);
}

const NOTE_IMAGE_WRAPS = new Set(['inline', 'square', 'tight', 'through', 'top-bottom', 'behind', 'front']);

function noteImageWrapMode(wrap) {
  return wrap && NOTE_IMAGE_WRAPS.has(wrap.dataset.wrap) ? wrap.dataset.wrap : 'inline';
}

function setNoteImageWrap(wrap, mode) {
  if (!wrap || !NOTE_IMAGE_WRAPS.has(mode)) return;
  const img = wrap.querySelector('img');
  if (!img) return;
  const body = $('#note-body');
  const page = $('#note-doc .note-page') || body;
  const rect = wrap.getBoundingClientRect();
  const pageRect = page && page.getBoundingClientRect ? page.getBoundingClientRect() : rect;
  if (!wrap.dataset.absX || !wrap.dataset.absY) {
    wrap.dataset.absX = String(Math.max(0, Math.round(rect.left - pageRect.left)));
    wrap.dataset.absY = String(Math.max(0, Math.round(rect.top - pageRect.top)));
  }
  wrap.dataset.wrap = mode;
  wrap.style.float = '';
  wrap.style.position = '';
  wrap.style.left = '';
  wrap.style.top = '';
  wrap.style.zIndex = '';
  wrap.style.marginLeft = '';
  wrap.style.marginRight = '';
  if (mode === 'square' || mode === 'tight' || mode === 'through') {
    wrap.style.float = wrap.dataset.imageAlign === 'right' ? 'right' : 'left';
  } else if (mode === 'top-bottom') {
    wrap.style.marginLeft = 'auto';
    wrap.style.marginRight = 'auto';
  } else if (mode === 'behind' || mode === 'front') {
    wrap.style.position = 'absolute';
    wrap.style.left = `${wrap.dataset.absX}px`;
    wrap.style.top = `${wrap.dataset.absY}px`;
    wrap.style.zIndex = mode === 'front' ? String(Number(wrap.dataset.layer || 0) + 3) : '0';
  }
  markNoteDirty();
  showNoteImageTools(wrap);
}

function alignSelectedImage(mode) {
  const wrap = $('#note-body .note-image-wrap.selected');
  if (!wrap) return;
  const wrapMode = noteImageWrapMode(wrap);
  wrap.dataset.imageAlign = mode;
  if (wrapMode === 'square' || wrapMode === 'tight' || wrapMode === 'through') {
    wrap.style.float = mode === 'right' ? 'right' : 'left';
  } else {
    const block = wrap.closest('p, div') || wrap.parentNode;
    if (block && block.style) block.style.textAlign = mode;
    wrap.style.marginLeft = mode === 'center' ? 'auto' : '';
    wrap.style.marginRight = mode === 'center' ? 'auto' : '';
  }
  markNoteDirty();
  showNoteImageTools(wrap);
}

function setSelectedImageWidth(width) {
  const wrap = $('#note-body .note-image-wrap.selected');
  const img = wrap && wrap.querySelector('img');
  if (!img) return;
  const body = $('#note-body');
  const maxWidth = Math.max(600, (body ? body.clientWidth : 900) * 2);
  const value = Math.max(60, Math.min(maxWidth, Number(width) || 240));
  img.style.width = `${Math.round(value)}px`;
  img.style.height = 'auto';
  markNoteDirty();
  showNoteImageTools(wrap);
}

function rotateSelectedImage(degrees) {
  const wrap = $('#note-body .note-image-wrap.selected');
  const img = wrap && wrap.querySelector('img');
  if (!img) return;
  const current = Number(img.dataset.rotate || 0) || 0;
  const next = ((current + Number(degrees) || 0) % 360 + 360) % 360;
  img.dataset.rotate = String(next);
  img.style.transform = `rotate(${next}deg)`;
  markNoteDirty();
  showNoteImageTools(wrap);
}

function layerSelectedImage(direction) {
  const wrap = $('#note-body .note-image-wrap.selected');
  if (!wrap) return;
  const base = Number(wrap.dataset.layer || 0) || 0;
  const next = direction === 'front' ? base + 1 : base - 1;
  wrap.dataset.layer = String(next);
  if (noteImageWrapMode(wrap) === 'front') wrap.style.zIndex = String(next + 3);
  markNoteDirty();
}

function replaceSelectedImage(file, pos) {
  const wrap = $('#note-body .note-image-wrap.selected');
  const img = wrap && wrap.querySelector('img');
  if ((!img && !noteImageTiptapAttrs(pos)) || !file || !/^image\//.test(file.type)) return;
  const reader = new FileReader();
  reader.onload = () => {
    const image = new Image();
    image.onload = () => {
      const max = 1600;
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const next = canvas.toDataURL('image/jpeg', 0.82);
      if (noteImageTiptapUpdate({ src: next, alt: file.name || '图片' }, pos)) return;
      img.src = next;
      markNoteDirty();
      showNoteImageTools(wrap);
    };
    image.onerror = () => toast('替换失败', '图片读取失败', true);
    image.src = String(reader.result || '');
  };
  reader.readAsDataURL(file);
}

function removeSelectedImage() {
  if (noteEditor) {
    noteEditor.removeImage();
    if (noteToolkit) noteToolkit.hideTools();
    markNoteDirty();
    return;
  }
  const wrap = $('#note-body .note-image-wrap.selected');
  if (!wrap) return;
  wrap.remove();
  hideNoteImageTools();
  markNoteDirty();
}

function normalizeNoteImages() {
  const body = $('#note-body');
  if (!body) return;
  const selectedWrap = body.querySelector('.note-image-wrap.selected');
  const maxWidth = Math.max(240, body.clientWidth - 48);
  Array.from(body.querySelectorAll('img')).forEach((img) => {
    let wrap = img.closest('.note-image-wrap');
    if (!wrap) {
      wrap = document.createElement('span');
      wrap.className = 'note-image-wrap';
      if (img.parentNode) img.parentNode.insertBefore(wrap, img);
      wrap.appendChild(img);
    }
    if (wrap !== selectedWrap) wrap.classList.remove('selected');
    else wrap.classList.add('selected');
    if (!noteImageWrapMode(wrap)) wrap.dataset.wrap = 'inline';
    img.draggable = false;
    img.style.maxWidth = '100%';
    img.style.height = 'auto';
    let width = parseInt(img.style.width, 10);
    if (!Number.isFinite(width) || width <= 0) {
      width = Math.min(img.naturalWidth || maxWidth, maxWidth);
    }
    img.style.width = `${Math.max(80, Math.min(width, maxWidth))}px`;
    const rotate = Number(img.dataset.rotate || 0) || 0;
    if (rotate) img.style.transform = `rotate(${rotate}deg)`;
    wrap.querySelectorAll('.note-resize-handle').forEach((node) => node.remove());
    ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach((dir) => {
      const handle = document.createElement('span');
      handle.className = 'note-resize-handle';
      handle.dataset.handle = dir;
      handle.title = '拖动调整图片大小';
      wrap.appendChild(handle);
    });
  });
  return maxWidth;
}

function startNoteImageResize(event) {
  const handle = event.target.closest && event.target.closest('.note-resize-handle');
  if (!handle) return;
  event.preventDefault();
  event.stopPropagation();
  const wrap = handle.closest('.note-image-wrap');
  const img = wrap && wrap.querySelector('img');
  if (!img) return;
  selectNoteImage(wrap);
  const body = $('#note-body');
  const dir = handle.dataset.handle || 'se';
  const rect = img.getBoundingClientRect();
  const startX = event.clientX;
  const startY = event.clientY;
  const startWidth = rect.width || 240;
  const startHeight = rect.height || 160;
  const ratio = startWidth / Math.max(1, startHeight);
  const maxWidth = Math.max(600, (body ? body.clientWidth : 900) * 2);
  const locked = wrap.dataset.lockRatio !== '0';
  const onMove = (moveEvent) => {
    const dx = moveEvent.clientX - startX;
    const dy = moveEvent.clientY - startY;
    const widthDelta = dir.includes('e') ? dx : (dir.includes('w') ? -dx : 0);
    const heightDelta = dir.includes('s') ? dy : (dir.includes('n') ? -dy : 0);
    if (!locked && (dir === 'e' || dir === 'w')) {
      img.style.width = `${Math.round(Math.max(60, Math.min(maxWidth, startWidth + widthDelta)))}px`;
      img.style.height = 'auto';
      return;
    }
    if (!locked && (dir === 'n' || dir === 's')) {
      img.style.height = `${Math.round(Math.max(40, startHeight + heightDelta))}px`;
      return;
    }
    let width = startWidth;
    if (dir === 'e' || dir === 'w') width = startWidth + widthDelta;
    else if (dir === 'n' || dir === 's') width = startWidth + heightDelta * ratio;
    else width = Math.abs(widthDelta) >= Math.abs(heightDelta * ratio) ? startWidth + widthDelta : startWidth + heightDelta * ratio;
    width = Math.max(60, Math.min(maxWidth, width));
    img.style.width = `${Math.round(width)}px`;
    img.style.height = 'auto';
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    markNoteDirty();
    showNoteImageTools(wrap);
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

function heightRatioDelta(delta, ratio) {
  return delta * ratio;
}

function heightDeltaToWidth(delta, ratio) {
  return delta * ratio;
}

function startNoteImageDrag(event) {
  if (event.button !== 0 || (event.target.closest && event.target.closest('.note-resize-handle'))) return;
  const img = event.target.closest && event.target.closest('img');
  if (!img) return;
  const wrap = img.closest('.note-image-wrap');
  if (!wrap) return;
  const mode = noteImageWrapMode(wrap);
  if (mode === 'inline' || mode === 'top-bottom') return;
  event.preventDefault();
  selectNoteImage(wrap);
  const startX = event.clientX;
  const startY = event.clientY;
  const absolute = mode === 'behind' || mode === 'front';
  const baseX = absolute ? Number(wrap.dataset.absX || 0) : Number(wrap.dataset.offsetX || 0);
  const baseY = absolute ? Number(wrap.dataset.absY || 0) : Number(wrap.dataset.offsetY || 0);
  const onMove = (moveEvent) => {
    const x = baseX + moveEvent.clientX - startX;
    const y = baseY + moveEvent.clientY - startY;
    if (absolute) {
      wrap.dataset.absX = String(x);
      wrap.dataset.absY = String(y);
      wrap.style.left = `${x}px`;
      wrap.style.top = `${y}px`;
    } else {
      wrap.dataset.offsetX = String(x);
      wrap.dataset.offsetY = String(y);
      wrap.style.transform = `translate(${x}px, ${y}px)`;
    }
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    markNoteDirty();
    showNoteImageTools(wrap);
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

function insertNoteImage(file) {
  if (!file || !/^image\//.test(file.type)) {
    toast('无法插入', '请选择图片文件', true);
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const image = new Image();
    image.onload = () => {
      const max = 1600;
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      if (noteEditor) {
        noteEditor.insertImage({ src: dataUrl, alt: file.name || '图片', width: 480, wrap: 'inline' });
        if (noteToolkit) noteToolkit.showTools();
        markNoteDirty();
      } else {
        insertNoteHtml(`<img src="${dataUrl}" alt="${escapeHtml(file.name || '图片')}" />`);
        normalizeNoteImages();
        const wraps = $$('#note-body .note-image-wrap');
        const inserted = wraps[wraps.length - 1];
        if (inserted) {
          inserted.dataset.wrap = 'inline';
          selectNoteImage(inserted);
        }
        markNoteDirty();
      }
    };
    image.onerror = () => toast('插入失败', '图片读取失败', true);
    image.src = String(reader.result || '');
  };
  reader.readAsDataURL(file);
}

function hideNoteVideoTools() {
  const tools = $('#note-video-tools');
  if (tools) tools.classList.add('hidden');
}

function showNoteVideoTools(wrap) {
  const tools = $('#note-video-tools');
  if (!tools || !wrap) return;
  tools.classList.remove('hidden');
  const widthInput = $('#note-video-width');
  if (widthInput) widthInput.value = String(Math.round(wrap.getBoundingClientRect().width || 320));
}

function selectNoteVideo(wrap) {
  $$('#note-body .note-video-wrap.selected').forEach((node) => node.classList.remove('selected'));
  hideNoteImageTools();
  if (!wrap) { hideNoteVideoTools(); return; }
  wrap.classList.add('selected');
  showNoteVideoTools(wrap);
}

function normalizeNoteVideos() {
  const body = $('#note-body');
  if (!body) return;
  const selectedWrap = body.querySelector('.note-video-wrap.selected');
  const maxWidth = Math.max(240, body.clientWidth - 48);
  Array.from(body.querySelectorAll('video')).forEach((video) => {
    let wrap = video.closest('.note-video-wrap');
    if (!wrap) {
      wrap = document.createElement('span');
      wrap.className = 'note-video-wrap';
      if (video.parentNode) video.parentNode.insertBefore(wrap, video);
      wrap.appendChild(video);
    }
    if (wrap !== selectedWrap) wrap.classList.remove('selected');
    else wrap.classList.add('selected');
    video.controls = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.preload = 'metadata';
    video.style.maxWidth = 'none';
    let width = parseInt(video.style.width, 10);
    if (!Number.isFinite(width) || width <= 0) width = Math.min(480, maxWidth);
    video.style.width = `${Math.max(160, Math.min(width, maxWidth))}px`;
    wrap.querySelectorAll('.note-resize-handle').forEach((node) => node.remove());
    ['se', 'e', 's'].forEach((dir) => {
      const handle = document.createElement('span');
      handle.className = 'note-resize-handle';
      handle.dataset.handle = dir;
      handle.title = '拖动调整视频大小';
      wrap.appendChild(handle);
    });
  });
}

function startNoteVideoResize(event) {
  if (event.button !== 0) return;
  const handle = event.target.closest && event.target.closest('.note-resize-handle');
  if (!handle) return;
  const wrap = handle.closest('.note-video-wrap');
  if (!wrap || !wrap.classList.contains('note-video-wrap')) return;
  const video = wrap.querySelector('video');
  if (!video) return;
  event.preventDefault();
  event.stopPropagation();
  selectNoteVideo(wrap);
  const dir = handle.dataset.handle || 'se';
  const rect = video.getBoundingClientRect();
  const startX = event.clientX;
  const startY = event.clientY;
  const startWidth = rect.width || 320;
  const startHeight = rect.height || 180;
  const ratio = startWidth / Math.max(1, startHeight);
  const noteBody = $('#note-body');
  const maxWidth = Math.max(480, (noteBody && noteBody.clientWidth ? noteBody.clientWidth - 48 : 900));
  const onMove = (moveEvent) => {
    const dx = moveEvent.clientX - startX;
    const dy = moveEvent.clientY - startY;
    let width = startWidth;
    if (dir === 'e') width = startWidth + dx;
    else if (dir === 's') width = startWidth + dy * ratio;
    else width = Math.abs(dx) >= Math.abs(dy * ratio) ? startWidth + dx : startWidth + dy * ratio;
    width = Math.max(160, Math.min(maxWidth, width));
    video.style.width = `${Math.round(width)}px`;
    video.style.height = 'auto';
  };
  const onUp = () => {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    markNoteDirty();
    showNoteVideoTools(wrap);
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

function setSelectedVideoWidth(width) {
  const wrap = $('#note-body .note-video-wrap.selected');
  const video = wrap && wrap.querySelector('video');
  if (!video) return;
  const noteBody = $('#note-body');
  const maxWidth = Math.max(480, (noteBody && noteBody.clientWidth ? noteBody.clientWidth - 48 : 900));
  const value = Math.max(160, Math.min(maxWidth, Number(width) || 320));
  video.style.width = `${value}px`;
  markNoteDirty();
}

function removeSelectedVideo() {
  const wrap = $('#note-body .note-video-wrap.selected');
  if (!wrap) return;
  wrap.remove();
  hideNoteVideoTools();
  markNoteDirty();
}

async function insertNoteVideo(file) {
  if (!file || !/^video\//.test(file.type || '')) {
    toast('无法插入', '请选择视频文件', true);
    return;
  }
  if (file.size > 200 * 1024 * 1024) {
    toast('视频过大', '单个视频请控制在 200 MB 以内', true);
    return;
  }
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('视频读取失败'));
      reader.readAsDataURL(file);
    });
    const base64 = String(dataUrl.replace(/^data:[^;,]+;base64,/, ''));
    const saved = await api.saveNoteVideo({ data: base64, mime: file.type || 'video/mp4', name: file.name || '视频.mp4' });
    if (!saved || !saved.ok) throw new Error((saved && saved.error) || '视频保存失败');
    const src = `jianji-video://local/${encodeURIComponent(saved.path)}`;
    if (noteEditor) {
      noteEditor.insertVideo({ src, path: saved.path, name: saved.name || file.name || '视频', mime: saved.mime || file.type, width: 480 });
      if (noteToolkit) noteToolkit.showTools();
      markNoteDirty();
    } else {
      insertNoteHtml(`<video src="${src}" controls playsinline preload="metadata" data-video-path="${escapeHtml(saved.path)}" data-video-name="${escapeHtml(saved.name || file.name || '视频')}" data-video-mime="${escapeHtml(saved.mime || file.type)}" style="width:480px;max-width:none"></video>`);
      normalizeNoteVideos();
      const wraps = $$('#note-body .note-video-wrap');
      const inserted = wraps[wraps.length - 1];
      if (inserted) selectNoteVideo(inserted);
      markNoteDirty();
    }
    toast('视频已插入', '可拖动右下角手柄调整大小');
  } catch (error) {
    toast('插入失败', error.message || '视频无法插入', true);
  }
}

function noteImageTiptapAttrs(pos) {
  if (!noteEditor) return null;
  const found = pos != null
    ? { node: noteEditor.editor.state.doc.nodeAt(pos), pos }
    : noteEditor.getSelectedImage();
  return found && found.node && found.node.type.name === 'noteImage' ? found : null;
}

function noteImageTiptapUpdate(attrs, pos) {
  const found = noteImageTiptapAttrs(pos);
  if (!found) return false;
  noteEditor.updateImage(attrs, found.pos);
  markNoteDirty();
  if (noteToolkit) noteToolkit.showTools();
  return true;
}

function openNoteImageCrop(wrapOrAttrs, pos) {
  const found = noteImageTiptapAttrs(pos);
  const wrap = wrapOrAttrs && wrapOrAttrs.querySelector ? wrapOrAttrs : $('#note-body .note-image-wrap.selected');
  const img = wrap && wrap.querySelector('img');
  const cropSrc = found ? found.node.attrs.src : (img ? img.src : '');
  const savedCrop = found ? found.node.attrs.crop : (wrap && wrap.dataset.crop);
  if (!cropSrc) return;
  const modal = document.createElement('div');
  modal.className = 'note-crop-modal';
  const box = document.createElement('div');
  box.className = 'note-crop-box';
  const preview = document.createElement('img');
  preview.src = cropSrc;
  const selection = document.createElement('div');
  selection.className = 'note-crop-selection';
  const actions = document.createElement('div');
  actions.className = 'note-crop-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '取消';
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.className = 'primary';
  apply.textContent = '应用裁剪';
  actions.append(cancel, apply);
  ['nw', 'ne', 'se', 'sw'].forEach((dir) => {
    const handle = document.createElement('span');
    handle.className = 'note-crop-handle';
    handle.dataset.handle = dir;
    selection.appendChild(handle);
  });
  box.append(preview, selection, actions);
  modal.appendChild(box);
  document.body.appendChild(modal);
  let bounds = { left: 0, top: 0, width: 0, height: 0 };
  const setSelection = (left, top, width, height) => {
    bounds.left = Math.max(0, Math.min(left, bounds.width - 40));
    bounds.top = Math.max(0, Math.min(top, bounds.height - 40));
    bounds.width = Math.max(40, Math.min(width, bounds.width - bounds.left));
    bounds.height = Math.max(40, Math.min(height, bounds.height - bounds.top));
    selection.style.left = `${bounds.left}px`;
    selection.style.top = `${bounds.top}px`;
    selection.style.width = `${bounds.width}px`;
    selection.style.height = `${bounds.height}px`;
  };
  const close = () => modal.remove();
  preview.onload = () => {
    bounds = { left: 0, top: 0, width: preview.clientWidth, height: preview.clientHeight };
    const saved = String(savedCrop || '').split(',').map(Number);
    if (saved.length === 4 && saved.every((n) => Number.isFinite(n) && n >= 0)) {
      setSelection(bounds.width * saved[0], bounds.height * saved[1], bounds.width * saved[2], bounds.height * saved[3]);
    } else {
      setSelection(bounds.width * 0.12, bounds.height * 0.12, bounds.width * 0.76, bounds.height * 0.76);
    }
  };
  selection.addEventListener('mousedown', (event) => {
    if (event.target.dataset.handle) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const base = { ...bounds };
    const move = (e) => setSelection(base.left + e.clientX - startX, base.top + e.clientY - startY, base.width, base.height);
    const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  });
  selection.querySelectorAll('.note-crop-handle').forEach((handle) => {
    handle.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const dir = handle.dataset.handle;
      const startX = event.clientX;
      const startY = event.clientY;
      const base = { ...bounds };
      const move = (e) => {
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        let left = base.left;
        let top = base.top;
        let width = base.width;
        let height = base.height;
        if (dir.includes('e')) width = base.width + dx;
        if (dir.includes('s')) height = base.height + dy;
        if (dir.includes('w')) { left = base.left + dx; width = base.width - dx; }
        if (dir.includes('n')) { top = base.top + dy; height = base.height - dy; }
        setSelection(left, top, width, height);
      };
      const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    });
  });
  cancel.addEventListener('click', close);
  modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  apply.addEventListener('click', () => {
    const sx = Math.round(bounds.left / Math.max(1, preview.clientWidth) * preview.naturalWidth);
    const sy = Math.round(bounds.top / Math.max(1, preview.clientHeight) * preview.naturalHeight);
    const sw = Math.max(1, Math.round(bounds.width / Math.max(1, preview.clientWidth) * preview.naturalWidth));
    const sh = Math.max(1, Math.round(bounds.height / Math.max(1, preview.clientHeight) * preview.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(preview, sx, sy, sw, sh, 0, 0, sw, sh);
    const cropped = canvas.toDataURL('image/jpeg', 0.88);
    const cropMeta = [
      bounds.left / Math.max(1, preview.clientWidth),
      bounds.top / Math.max(1, preview.clientHeight),
      bounds.width / Math.max(1, preview.clientWidth),
      bounds.height / Math.max(1, preview.clientHeight)
    ].map((v) => v.toFixed(4)).join(',');
    close();
    if (noteImageTiptapUpdate({ src: cropped, crop: cropMeta }, pos)) return;
    if (!img) return;
    img.src = cropped;
    img.style.height = 'auto';
    if (wrap) wrap.dataset.crop = cropMeta;
    markNoteDirty();
    showNoteImageTools(wrap);
  });
}

let noteImagePanel = null;
function closeNoteImagePanel() {
  if (noteImagePanel) noteImagePanel.remove();
  noteImagePanel = null;
}

function applyNoteImagePanel(wrap, panel, pos) {
  const img = wrap && wrap.querySelector('img');
  if (!panel || (!img && !noteImageTiptapAttrs(pos))) return;
  const opacity = Number(panel.querySelector('[data-field="opacity"]').value) || 100;
  const border = Number(panel.querySelector('[data-field="border"]').value) || 0;
  const color = panel.querySelector('[data-field="color"]').value || '#c8462f';
  const shadow = panel.querySelector('[data-field="shadow"]').checked;
  const locked = panel.querySelector('[data-field="lock"]').checked;
  if (noteImageTiptapUpdate({ opacity, borderWidth: border, borderColor: color, shadow, lockRatio: locked }, pos)) return;
  wrap.dataset.lockRatio = locked ? '1' : '0';
  img.style.opacity = String(opacity / 100);
  img.style.border = border > 0 ? `${border}px solid ${color}` : '';
  img.style.boxShadow = shadow ? '0 10px 28px rgba(60,42,34,.22)' : '';
  markNoteDirty();
}

function openNoteImagePanel(wrapOrAttrs, pos) {
  const found = noteImageTiptapAttrs(pos);
  const attrs = found ? found.node.attrs : null;
  const wrap = wrapOrAttrs && wrapOrAttrs.querySelector ? wrapOrAttrs : $('#note-body .note-image-wrap.selected');
  const img = wrap && wrap.querySelector('img');
  if (!img && !attrs) return;
  closeNoteImagePanel();
  const tools = $('#note-image-tools');
  const rect = (tools && tools.getBoundingClientRect()) || (wrap ? wrap.getBoundingClientRect() : { left: 10, bottom: 80 });
  const panel = document.createElement('div');
  panel.className = 'note-image-panel';
  const locked = attrs ? attrs.lockRatio !== false : wrap.dataset.lockRatio !== '0';
  const opacity = attrs ? (Number(attrs.opacity) || 100) : Math.round((parseFloat(img.style.opacity) || 1) * 100);
  const borderMatch = /^(\d+)px/.exec((img && img.style.border) || '');
  const border = attrs ? (Number(attrs.borderWidth) || 0) : (borderMatch ? Number(borderMatch[1]) : 0);
  const color = attrs ? (attrs.borderColor || '#c8462f') : (/rgb/.test(img.style.borderColor) ? img.style.borderColor : '#c8462f');
  const hasShadow = attrs ? !!attrs.shadow : !!img.style.boxShadow;
  panel.innerHTML = `
    <h4>图片设置</h4>
    <label><span>透明度</span><input type="range" min="20" max="100" value="${opacity}" data-field="opacity"></label>
    <label><span>边框</span><input type="range" min="0" max="6" value="${border}" data-field="border"></label>
    <label><span>边框色</span><input type="color" value="#c8462f" data-field="color"></label>
    <label><span>阴影</span><input type="checkbox" ${hasShadow ? 'checked' : ''} data-field="shadow"></label>
    <label><span>锁定比例</span><input type="checkbox" ${locked ? 'checked' : ''} data-field="lock"></label>
    <div class="panel-actions">
      <button type="button" data-action="crop">裁剪</button>
      <button type="button" data-action="compress-high">高清压缩</button>
      <button type="button" data-action="compress-low">强力压缩</button>
      <button type="button" data-action="save">另存为图片</button>
      <button type="button" data-action="reset">重置样式</button>
      <button type="button" data-action="close">关闭</button>
    </div>`;
  document.body.appendChild(panel);
  noteImagePanel = panel;
  panel.style.left = `${Math.max(10, Math.min(window.innerWidth - 250, rect.left))}px`;
  panel.style.top = `${Math.max(10, rect.bottom + 8)}px`;
  panel.querySelectorAll('input').forEach((input) => input.addEventListener('input', () => applyNoteImagePanel(wrap, panel, pos)));
  panel.querySelector('[data-action="crop"]').addEventListener('click', () => { closeNoteImagePanel(); openNoteImageCrop(attrs || wrap, pos); });
  panel.querySelector('[data-action="compress-high"]').addEventListener('click', () => compressSelectedImage(wrap, 0.85, 0.86, pos));
  panel.querySelector('[data-action="compress-low"]').addEventListener('click', () => compressSelectedImage(wrap, 0.6, 0.72, pos));
  panel.querySelector('[data-action="save"]').addEventListener('click', () => saveSelectedImage(wrap));
  panel.querySelector('[data-action="reset"]').addEventListener('click', () => {
    if (!noteImageTiptapUpdate({ opacity: 100, borderWidth: 0, borderColor: '#c8462f', shadow: false, lockRatio: true }, pos)) {
      img.style.opacity = '';
      img.style.border = '';
      img.style.boxShadow = '';
      if (wrap) wrap.dataset.lockRatio = '1';
      markNoteDirty();
    }
    closeNoteImagePanel();
  });
  panel.querySelector('[data-action="close"]').addEventListener('click', closeNoteImagePanel);
}

function compressSelectedImage(wrap, scale, quality, pos) {
  const found = noteImageTiptapAttrs(pos);
  const img = wrap && wrap.querySelector('img');
  const source = found ? found.node.attrs.src : (img ? img.src : '');
  if (!source) return;
  const image = new Image();
  image.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const next = canvas.toDataURL('image/jpeg', quality);
    if (noteImageTiptapUpdate({ src: next }, pos)) return;
    img.src = next;
    markNoteDirty();
    showNoteImageTools(wrap);
  };
  image.src = source;
}

function saveSelectedImage(wrap) {
  const img = wrap && wrap.querySelector('img');
  if (!img) return;
  const link = document.createElement('a');
  link.href = img.src;
  link.download = (img.alt || '简记图片').replace(/[\\/:*?"<>|]/g, '_') + '.jpg';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function noteNodeToMarkdown(node) {
  if (!node) return '';
  if (node.nodeType === Node.TEXT_NODE) return node.textContent || '';
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const children = Array.from(node.childNodes).map((child) => noteNodeToMarkdown(child)).join('');
  switch (node.tagName) {
    case 'BR': return '\n';
    case 'P': case 'DIV': return `${children}\n\n`;
    case 'H1': return `# ${children}\n\n`;
    case 'H2': return `## ${children}\n\n`;
    case 'H3': return `### ${children}\n\n`;
    case 'B': case 'STRONG': return `**${children}**`;
    case 'I': case 'EM': return `*${children}*`;
    case 'S': case 'STRIKE': return `~~${children}~~`;
    case 'BLOCKQUOTE': return `${children.split('\n').map((line) => `> ${line}`).join('\n')}\n\n`;
    case 'PRE': return `\`\`\`\n${node.textContent || ''}\n\`\`\`\n\n`;
    case 'UL': return `${Array.from(node.children).map((li) => `- ${noteNodeToMarkdown(li).trim()}`).join('\n')}\n\n`;
    case 'OL': return `${Array.from(node.children).map((li, index) => `${index + 1}. ${noteNodeToMarkdown(li).trim()}`).join('\n')}\n\n`;
    case 'IMG': return `![${node.getAttribute('alt') || '图片'}](${node.getAttribute('src') || ''})\n\n`;
    case 'VIDEO': return `[视频](${node.getAttribute('data-video-name') || node.getAttribute('src') || ''})\n\n`;
    case 'HR': return '\n---\n\n';
    default: return children;
  }
}

async function exportNoteDocx() {
  const title = ($('#note-title') && $('#note-title').value.trim()) || '无标题笔记';
  const tags = String(($('#note-tags') && $('#note-tags').value) || '')
    .split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
  const frame = $('#note-umo-frame');
  let html = ($('#note-body') && $('#note-body').innerHTML) || '<p></p>';
  if (window.JIANJI_USE_UMO && frame && frame.contentWindow && frame.contentWindow.JianjiUmoEditor) {
    const umo = frame.contentWindow.JianjiUmoEditor;
    if (umo && typeof umo.getHTML === 'function') html = umo.getHTML() || html;
  }
  if (!api || typeof api.exportNoteDocx !== 'function') {
    toast('导出失败', '当前版本不支持 Word 导出', true);
    return;
  }
  const result = await api.exportNoteDocx({ title, html, tags });
  if (!result || result.cancelled) return;
  if (result.ok) toast('导出成功', `已保存带格式的 Word 文档：${title}.docx`);
  else toast('导出失败', (result && result.error) || '请稍后重试', true);
}

function toggleNotePin() {
  notePinned = !notePinned;
  updateNoteMeta();
  if (noteId) saveNote(true);
  else markNoteDirty();
}

function updateNoteToolbarState() {
  if (noteToolkit) { noteToolkit.updateToolbarState(); return; }
  const commands = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList', 'justifyLeft', 'justifyCenter', 'justifyRight'];
  $$('.note-tool[data-note-cmd]').forEach((button) => {
    if (!commands.includes(button.dataset.noteCmd)) return;
    try { button.classList.toggle('active', document.queryCommandState(button.dataset.noteCmd)); } catch (_) { /* ignore */ }
  });
}

function bindNotes() {
  const newBtn = $('#note-new');
  if (newBtn) newBtn.addEventListener('click', openNoteCreate);
  const emptyCreate = $('#notes-empty-create');
  if (emptyCreate) emptyCreate.addEventListener('click', openNoteCreate);
  const createBack = $('#note-create-back');
  if (createBack) createBack.addEventListener('click', closeNoteCreate);
  const createCancel = $('#note-create-cancel');
  if (createCancel) createCancel.addEventListener('click', closeNoteCreate);
  const createSubmit = $('#note-create-submit');
  if (createSubmit) createSubmit.addEventListener('click', submitNoteCreate);
  [$('#note-create-title'), $('#note-create-tags')].forEach((input) => {
    if (input) input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); submitNoteCreate(); }
    });
  });
  [$('#notes-toggle-nav'), $('#notes-bar-nav')].forEach((btn) => {
    if (btn) btn.addEventListener('click', toggleNotesNav);
  });
  [$('#notes-toggle-list'), $('#notes-bar-list')].forEach((btn) => {
    if (btn) btn.addEventListener('click', toggleNotesList);
  });
  const barAll = $('#notes-bar-all');
  if (barAll) barAll.addEventListener('click', () => {
    if (guardNoteSwitch(() => switchView('all'))) switchView('all');
  });
  syncNotesChrome();
  const search = $('#note-search');
  if (search) search.addEventListener('input', () => { noteSearch = search.value || ''; renderNotes(); });
  const filterChip = $('#note-filter-chip');
  const filterMenu = $('#note-filter-menu');
  if (filterChip && filterMenu) {
    filterChip.addEventListener('click', (event) => {
      event.stopPropagation();
      filterMenu.classList.toggle('hidden');
    });
    filterMenu.addEventListener('click', (event) => {
      const choice = event.target.closest('[data-note-filter]');
      if (!choice) return;
      event.stopPropagation();
      noteFolder = choice.dataset.noteFilter || '';
      filterMenu.classList.add('hidden');
      renderNotes();
    });
    document.addEventListener('click', (event) => {
      if (!event.target.closest('.notes-filter-wrap')) filterMenu.classList.add('hidden');
    });
  }
  const list = $('#note-list');
  if (list) list.addEventListener('click', (event) => {
    const item = event.target.closest('[data-note-id]');
    if (!item) return;
    if (item.dataset.noteId === noteId && currentView === 'notes') {
      const titleInput = $('#note-title');
      if (titleInput) titleInput.focus();
    } else openNote(item.dataset.noteId);
  });

  const folderChip = $('#note-folder-chip');
  const folderMenu = $('#note-folder-menu');
  if (folderChip && folderMenu) {
    folderChip.addEventListener('click', (event) => {
      event.stopPropagation();
      folderMenu.classList.toggle('hidden');
    });
    folderMenu.addEventListener('click', (event) => {
      const choice = event.target.closest('[data-folder]');
      if (!choice) return;
      event.stopPropagation();
      noteFolderId = choice.dataset.folder;
      folderMenu.classList.add('hidden');
      renderNoteFolders();
      if (noteId) saveNote(true);
      else markNoteDirty();
    });
    document.addEventListener('click', (event) => {
      if (!event.target.closest('.note-folder-wrap')) folderMenu.classList.add('hidden');
    });
  }

  const title = $('#note-title');
  const body = $('#note-body');
  const tags = $('#note-tags');
  if (title) {
    title.addEventListener('input', () => { resizeNoteTitle(); markNoteDirty(); });
    title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const frame = $('#note-umo-frame');
        if (window.JIANJI_USE_UMO && frame && frame.contentWindow && frame.contentWindow.JianjiUmoEditor) {
          frame.contentWindow.JianjiUmoEditor.focus();
        } else if (noteEditor) noteEditor.focus();
        else if (body) body.focus();
      }
    });
  }
  if (tags) tags.addEventListener('input', markNoteDirty);
  if (body) {
    body.addEventListener('dragover', (event) => {
      if (Array.from(event.dataTransfer && event.dataTransfer.types || []).includes('Files')) event.preventDefault();
    });
    body.addEventListener('drop', (event) => {
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file && /^video\//.test(file.type || '')) {
        event.preventDefault();
        insertNoteVideo(file);
      } else if (file && /^image\//.test(file.type)) {
        event.preventDefault();
        insertNoteImage(file);
      }
    });
    if (!window.JIANJI_USE_UMO && !noteEditor && window.JianjiNoteEditor) {
      noteEditor = window.JianjiNoteEditor.createNoteEditor({
        element: body,
        content: '<p></p>',
        onUpdate: () => markNoteDirty(),
        onSelectionUpdate: () => { if (noteToolkit) { noteToolkit.showTools(); noteToolkit.updateToolbarState(); } }
      });
      window.JianjiNoteEditorInstance = noteEditor;
      window.JianjiNoteEditorHooks = {};
    }
  }
  if (noteEditor && window.JianjiNoteEditor) {
    noteToolkit = window.JianjiNoteEditor.bindToolbar(noteEditor, {
      onInsertImage: (file) => insertNoteImage(file),
      onInsertVideo: (file) => insertNoteVideo(file),
      onReplaceImage: (file, pos) => replaceSelectedImage(file, pos),
      onCropImage: (attrs, pos) => openNoteImageCrop(attrs || null, pos),
      onImagePanel: (attrs, pos) => {
        if (noteImagePanel) closeNoteImagePanel();
        openNoteImagePanel(attrs || null, pos);
      },
      onFindModal: () => noteFindModal(),
      onLayoutDone: () => { markNoteDirty(); toast('图片排版已整理', '所有图片已统一宽度并居中'); },
      onToolbarState: () => updateNoteToolbarState()
    });
    noteToolkit.updateToolbarState();
  }
  const zoom = $('#note-zoom');
  if (zoom) zoom.addEventListener('change', () => {
    const doc = $('#note-doc');
    if (doc) doc.style.zoom = zoom.value;
  });
  const printBtn = $('#note-print');
  if (printBtn) printBtn.addEventListener('click', () => window.print());
  window.addEventListener('resize', () => { if (noteToolkit) noteToolkit.showTools(); resizeNoteTitle(); });
  document.addEventListener('click', (event) => {
    if (noteImagePanel && !event.target.closest('.note-image-panel') && !event.target.closest('#note-image-more')) closeNoteImagePanel();
  });
  const fullscreenBtn = $('#note-fullscreen');
  if (fullscreenBtn) fullscreenBtn.addEventListener('click', () => {
    const frame = $('#note-umo-frame');
    if (frame && frame.contentWindow && frame.contentWindow.JianjiUmoEditor) {
      frame.contentWindow.JianjiUmoEditor.toggleFullscreen();
    }
  });
  const pin = $('#note-pin');
  if (pin) pin.addEventListener('click', toggleNotePin);
  const exportBtn = $('#note-export');
  if (exportBtn) exportBtn.addEventListener('click', exportNoteDocx);
  const save = $('#note-save');
  if (save) save.addEventListener('click', () => requestNoteSave());
  if (window.JIANJI_USE_UMO) noteUmoBindBridge();
  $$('#note-save-mode .save-mode-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.dataset.saveMode === 'manual';
      if (next === noteManualSaveEnabled()) return;
      try {
        // settings:update 只返回 settings，绝不能把整个 state 覆盖成 settings 对象
        await api.updateSettings({ noteManualSave: next });
        applyState(await api.getState());
        if (next) {
          clearTimeout(noteSaveTimer);
          toast('已切换为手动保存', '编辑后需点击「保存」按钮才会保存');
        } else {
          toast('已切换为自动保存', '编辑后会自动保存');
          if (noteDirty && noteId) saveNote(true);
        }
      } catch (error) {
        toast('设置失败', error.message || '请稍后重试', true);
      }
    });
  });
  syncNoteManualSaveButton();
  const helpBtn = $('#note-help');
  if (helpBtn) helpBtn.addEventListener('click', openNoteGuide);
  const remove = $('#note-delete');
  if (remove) remove.addEventListener('click', deleteNote);
}

function renderView() {
  const titles = {
    all: ['全部内容', '记录、整理、按时提醒，一切都在本机'],
    today: ['今日提醒', '今天需要留意的事项都在这里'],
    notes: ['笔记', '像笔记本一样写长文、插入图片和清单，全部保存在本机'],
    calendar: ['日历', '按月查看提醒安排，点击日期筛选当日内容'],
    timeline: ['时间轴', '新增、修改、完成与删除都会自动留痕'],
    review: ['每日回顾', '随机翻一条旧记录，看看近期的记录节奏']
  };
  let title = titles[currentView][0];
  let subtitle = titles[currentView][1];
  if (categoryFilter && currentView === 'all') {
    const category = state.categories.find((entry) => entry.id === categoryFilter);
    if (category) {
      title = category.name;
      subtitle = category.private ? '私密分类 · 内容已在本机加密' : '仅显示该分类中的内容';
    }
  }
  if (tagFilter && currentView === 'all') {
    title = `#${tagFilter}`;
    subtitle = `所有月份中带这个标签的内容`;
  }
  $('#view-title').textContent = title;
  document.body.classList.toggle('notes-focus', currentView === 'notes');
  if (currentView !== 'notes') {
    document.body.classList.remove('notes-show-nav', 'notes-hide-list');
    exitUmoFullscreenFromParent();
  }
  syncNotesChrome();
  const showListChrome = currentView === 'all' || currentView === 'today';
  const headerEl = $('#content-header');
  const quickBar = $('#quick-add-bar');
  if (headerEl) headerEl.classList.toggle('hidden', !showListChrome);
  if (quickBar) quickBar.classList.toggle('hidden', !showListChrome);

  const isListLike = currentView === 'all' || categoryFilter;
  const cycleLabelEl = $('#cycle-label');
  if (cycleLabelEl) cycleLabelEl.textContent = monthLabel(cycleCursor);
  const cycleSwitch = $('#cycle-switch');
  if (cycleSwitch) cycleSwitch.classList.toggle('hidden', !categoryFilter);
  const scopeFilter = $('#scope-filter');
  if (scopeFilter) {
    scopeFilter.classList.toggle('hidden', !isListLike);
    $$('button', scopeFilter).forEach((button) => {
      button.classList.toggle('active', button.dataset.scope === listScope);
    });
  }
  if (categoryFilter) {
    const isCurrent = cycleCursor === monthKeyOf(new Date());
    $('#cycle-current').classList.toggle('hidden', isCurrent);
    subtitle = `${monthLabel(cycleCursor)} · 已完成与未完成都在这里`;
  } else if (currentView === 'all') {
    subtitle = '全部月份 · 含已完成 · 循环任务按本月状态显示';
  }
  $('#view-subtitle').textContent = subtitle;
  // Monthly dashboard chips belong to the archive/category views, not to
  // "今日提醒" where the list itself is already scoped to today.
  const archiveStats = currentView === 'all';
  const overview = $('#overview-strip');
  const listStats = $('#list-stats');
  if (overview) overview.classList.toggle('hidden', !archiveStats);
  if (listStats) listStats.classList.toggle('hidden', !archiveStats);

  $$('.view').forEach((view) => view.classList.remove('active'));
  if (currentView === 'notes') {
    $('#notes-view').classList.add('active');
    renderNotes();
  } else if (currentView === 'calendar') {
    $('#calendar-view').classList.add('active');
    renderCalendar();
  } else if (currentView === 'timeline') {
    $('#timeline-view').classList.add('active');
    renderTimeline();
  } else if (currentView === 'review') {
    $('#review-view').classList.add('active');
    renderReview();
  } else {
    $('#list-view').classList.add('active');
    renderListView();
  }
}

/** One canonical view switch used by sidebar clicks and keyboard shortcuts. */
function switchView(view) {
  if (view !== currentView && currentView === 'notes' && !guardNoteSwitch(() => switchView(view))) return;
  exitUmoFullscreenFromParent();
  if (noteCreateMode) setNoteCreateMode(false);
  currentView = view;
  categoryFilter = null;
  listScope = 'all';
  tagFilter = '';
  searchTerm = '';
  typeFilter = 'all';
  cycleCursor = monthKeyOf(new Date());
  const search = $('#search-input');
  if (search) search.value = '';
  $$('#type-filter button').forEach((node) => {
    node.classList.toggle('active', node.dataset.type === 'all');
  });
  renderSidebar();
  renderView();
}

function categoryOf(id) {
  return state.categories.find((category) => category.id === id) || null;
}

function todaySummaryHtml() {
  if (currentView !== 'today') return '';
  const list = todayItems();
  const now = Date.now();
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  const due = list.filter((item) => {
    const time = dueTimeOf(item);
    return Number.isFinite(time) && time <= end.getTime();
  }).length;
  const overdue = list.filter((item) => {
    const time = dueTimeOf(item);
    return Number.isFinite(time) && time < now;
  }).length;
  const monthly = contentItems().filter((item) => isMonthlyItem(item) && cycleKeyForItem(item, cycleCursor));
  const monthlyDone = monthly.filter((item) => cycleStateOf(item, cycleKeyForItem(item, cycleCursor)).done).length;
  const hint = overdue
    ? `有 ${overdue} 项已经逾期，建议先把它们处理完或改期。`
    : (list.length ? '今天的事项都在左侧，完成后可切换「已完成」查看进度。' : '今天没有排期事项，可以用快速添加安排一件最重要的事。');
  return `
    <div class="today-summary">
      <div class="today-summary-card"><strong>${list.length}</strong><span>今日事项</span></div>
      <div class="today-summary-card"><strong>${due}</strong><span>今日到期</span></div>
      <div class="today-summary-card"><strong>${monthlyDone}/${monthly.length}</strong><span>本月循环</span></div>
      <div class="today-summary-hint"><strong>今日建议</strong><span>${escapeHtml(hint)}</span></div>
    </div>
  `;
}

function voicePlayerCard(item, attachment) {
  return `
    <div class="voice-player" data-audio-path="${escapeHtml(attachment.path)}" data-audio-id="${escapeHtml(item.id)}">
      <div class="voice-player-head">
        <span class="voice-disc">${ICONS.mic || '音'}</span>
        <div class="voice-track"><strong>语音笔记</strong><span>${escapeHtml(item.title || '未命名语音')}</span></div>
        <span class="voice-duration" data-voice-duration>0:00</span>
      </div>
      <div class="voice-waveform" aria-hidden="true">${Array.from({ length: 28 }, (_, index) => `<i style="--bar:${12 + ((index * 17) % 28)}"></i>`).join('')}</div>
      <input class="voice-seek" type="range" min="0" max="1000" value="0" data-audio-action="seek" aria-label="播放进度" />
      <div class="voice-time"><span data-voice-current>0:00</span><span data-voice-total>0:00</span></div>
      <div class="voice-controls">
        <button type="button" data-audio-action="back" title="后退 5 秒">-5秒</button>
        <button type="button" class="voice-play" data-audio-action="toggle" title="播放或暂停">播放</button>
        <button type="button" data-audio-action="forward" title="前进 5 秒">+5秒</button>
        <button type="button" data-audio-action="speed" title="切换倍速">1.0×</button>
        <button type="button" data-audio-action="volume" title="静音或恢复音量">音量</button>
        <button type="button" data-audio-action="open" title="打开录音文件">打开</button>
        <button type="button" data-audio-action="export" title="导出语音笔记">导出</button>
      </div>
    </div>`;
}

function currentVoiceCard() {
  return Array.from($$('.note-card')).find((card) => card.dataset.id === voiceAudio.cardId) || null;
}

function updateVoicePlayerUI() {
  const audio = voiceAudio.element;
  const card = currentVoiceCard();
  if (!audio || !card) return;
  const current = formatAudioTime(audio.currentTime || 0);
  const total = formatAudioTime(audio.duration || 0);
  const currentEl = $('[data-voice-current]', card);
  const totalEl = $('[data-voice-total]', card);
  const durationEl = $('[data-voice-duration]', card);
  const seek = $('[data-voice-seek], [data-audio-action="seek"]', card);
  const play = $('[data-audio-action="toggle"]', card);
  if (currentEl) currentEl.textContent = current;
  if (totalEl) totalEl.textContent = total;
  if (durationEl) durationEl.textContent = total;
  if (seek && !seek.dataset.dragging && audio.duration) seek.value = String(Math.round((audio.currentTime / audio.duration) * 1000));
  if (play) play.textContent = audio.paused ? '播放' : '暂停';
  card.classList.toggle('playing', !audio.paused);
}

async function toggleVoicePlayback(button) {
  const player = button.closest('.voice-player');
  if (!player) return;
  const targetPath = player.dataset.audioPath || '';
  const cardId = player.dataset.audioId || '';
  if (!targetPath) return;
  if (voiceAudio.element && voiceAudio.path === targetPath) {
    if (voiceAudio.element.paused) {
      try { await voiceAudio.element.play(); } catch (_) { toast('播放失败', '请重试或打开录音文件', true); }
    } else voiceAudio.element.pause();
    updateVoicePlayerUI();
    return;
  }
  if (voiceAudio.element) {
    voiceAudio.element.pause();
    voiceAudio.element.src = '';
    voiceAudio.element = null;
  }
  const src = `jianji-audio://local/${encodeURIComponent(targetPath.replace(/\\/g, '/'))}`;
  voiceAudio.path = targetPath;
  voiceAudio.cardId = cardId;
  voiceAudio.speedIndex = 0;
  const audio = new Audio(src);
  audio.volume = voiceAudio.volume;
  audio.addEventListener('timeupdate', updateVoicePlayerUI);
  audio.addEventListener('loadedmetadata', updateVoicePlayerUI);
  audio.addEventListener('play', updateVoicePlayerUI);
  audio.addEventListener('pause', updateVoicePlayerUI);
  audio.addEventListener('ended', updateVoicePlayerUI);
  audio.addEventListener('error', () => toast('播放失败', '音频文件无法播放，请点「打开」用系统播放器播放', true));
  voiceAudio.element = audio;
  try { await audio.play(); } catch (_) { toast('播放失败', '请重试或打开录音文件', true); }
  updateVoicePlayerUI();
}

function handleVoicePlayerAction(event) {
  const control = event.target.closest('[data-audio-action]');
  if (!control || !control.closest('.voice-player')) return false;
  const action = control.dataset.audioAction;
  if (action === 'toggle') {
    event.stopPropagation();
    toggleVoicePlayback(control);
    return true;
  }
  const audio = voiceAudio.element;
  if (action === 'open') {
    event.stopPropagation();
    const player = control.closest('.voice-player');
    api.launchShortcut({ kind: 'file', target: player.dataset.audioPath });
    return true;
  }
  if (action === 'export') {
    event.stopPropagation();
    const player = control.closest('.voice-player');
    api.exportVoiceAudio(player.dataset.audioPath).then((result) => {
      if (!result || (!result.ok && !result.cancelled)) toast('导出失败', (result && result.error) || '请重试', true);
      else if (result.ok) toast('语音已导出', result.path);
    });
    return true;
  }
  if (!audio) return true;
  event.stopPropagation();
  if (action === 'back') audio.currentTime = Math.max(0, audio.currentTime - 5);
  if (action === 'forward') audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5);
  if (action === 'speed') {
    voiceAudio.speedIndex = (voiceAudio.speedIndex + 1) % voiceAudio.speeds.length;
    audio.playbackRate = voiceAudio.speeds[voiceAudio.speedIndex];
    control.textContent = `${audio.playbackRate.toFixed(1)}×`;
  }
  if (action === 'volume') {
    voiceAudio.volume = voiceAudio.volume > 0 ? 0 : 0.85;
    audio.volume = voiceAudio.volume;
    control.textContent = voiceAudio.volume > 0 ? '音量' : '静音';
  }
  if (action === 'seek') {
    const seek = control.closest('.voice-player').querySelector('[data-audio-action="seek"]');
    if (seek) seek.dataset.dragging = event.type === 'pointerdown' ? '1' : '';
    if (audio.duration) audio.currentTime = (Number(control.value) / 1000) * audio.duration;
  }
  updateVoicePlayerUI();
  return true;
}

function renderListView() {
  const list = visibleItems();
  const grid = $('#item-grid');
  const stats = $('#list-stats');

  // A compact overview turns the top of the list into an at-a-glance dashboard.
  const strip = $('#overview-strip');
  if (strip) {
    const now = new Date();
    const todayKey = keyOfDate(now);
    const reminders = contentItems().filter((item) => {
      const r = (item.reminder && item.reminder.enabled && item.reminder.nextAt)
        || item.deadlineAt || item.plannedAt;
      if (!r) return false;
      const cycleKey = cycleKeyForItem(item, cycleCursor);
      // One-off items completed in any month are no longer pending reminders.
      if (!isRecurringItem(item) && item.completed) return false;
      if (isRecurringItem(item) && cycleStateOf(item, cycleKey).done) return false;
      return Number.isFinite(dueTimeOf(item));
    });
    const overdueCount = reminders.filter((item) => dueTimeOf(item) < now.getTime()).length;
    const pending = contentItems().filter((item) => item.type === 'todo' && !item.completed).length;
    const monthly = contentItems().filter((item) => {
      const cycleKey = cycleKeyForItem(item, cycleCursor);
      return isMonthlyItem(item) && !!cycleKey;
    });
    const monthlyDone = monthly.filter((item) => cycleStateOf(item, cycleKeyForItem(item, cycleCursor)).done).length;
    const rate = monthly.length ? Math.round((monthlyDone / monthly.length) * 100) : 0;
    strip.innerHTML = `
      <div class="overview-card"><span class="overview-icon reminder">${ICONS.clock}</span><div><strong>${reminders.length}</strong><span>待提醒</span></div></div>
      <div class="overview-card"><span class="overview-icon overdue"><svg viewBox="0 0 24 24"><path d="M12 4l9 16H3l9-16zM12 10v4M12 17v.5"/></svg></span><div><strong>${overdueCount}</strong><span>已逾期</span></div></div>
      <div class="overview-card"><span class="overview-icon todo">${ICONS.check}</span><div><strong>${pending}</strong><span>待办事项</span></div></div>
      <div class="overview-card"><span class="overview-icon cycle"><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 11-2.3-5.7M20 4v4h-4"/></svg></span><div><strong>${rate}%</strong><span>本月循环</span></div></div>
    `;
  }
  if (stats) {
    const monthly = contentItems().filter((item) => {
      const cycleKey = cycleKeyForItem(item, cycleCursor);
      return isMonthlyItem(item) && !!cycleKey;
    });
    const doneCount = monthly.filter((item) => cycleStateOf(item, cycleKeyForItem(item, cycleCursor)).done).length;
    stats.innerHTML = monthly.length
      ? `<span class="stat-chip">本月循环 <strong>${doneCount}</strong>/${monthly.length} 已完成</span>`
      : '';
    stats.classList.toggle('hidden', !monthly.length);
  }
  if (list.length === 0) {
    const filtered = !!(searchTerm || categoryFilter || tagFilter || typeFilter !== 'all' || listScope !== 'all');
    const title = filtered ? '没有符合条件的内容' : (listScope === 'done' ? '这个周期还没有已完成的内容' : '这里还没有内容');
    const desc = filtered
      ? '试试清除搜索词或切换筛选条件。'
      : (listScope === 'done' ? '完成循环任务后会归档到这里，可切换月份回看往期情况。' : '点击右上角「新建」开始记录，或用快速添加随手记一条。');
    grid.innerHTML = `
      ${todaySummaryHtml()}
      <div class="empty-state">
        ${ICONS.note}
        <strong>${title}</strong>
        <p>${desc}</p>
        ${filtered ? '<button class="ghost-btn clear-filters" type="button">清除筛选</button>' : ''}
        <button class="primary-btn small empty-create" type="button">${categoryFilter ? '在当前分类新建' : '新建一条'}</button>
      </div>
    `;
    return;
  }

  const sortHint = sortMode === 'manual'
    ? '<div class="sort-hint">按住卡片拖动即可调整显示顺序</div>'
    : '';
  grid.innerHTML = `${todaySummaryHtml()}${sortHint}${list.map((item) => {
    const category = categoryOf(item.categoryId);
    const steps = item.type === 'todo' && item.checklist && item.checklist.length
      ? item.checklist.slice(0, 3).map((step) => `
          <div class="card-step${step.done ? ' done' : ''}">
            <span class="tiny-check${step.done ? ' done' : ''}">${step.done ? '✓' : ''}</span>
            <span>${escapeHtml(step.text)}</span>
          </div>
        `).join('')
      : '';
    const excerpt = item.content
      ? `<p class="card-excerpt">${window.jianjiFeatures ? window.jianjiFeatures.linkifyPlain(item.content) : escapeHtml(item.content)}</p>`
      : '';
    const hasReminder = item.reminder && item.reminder.enabled && item.reminder.nextAt;
    const recurring = isRecurringItem(item);
    const monthContext = categoryFilter ? cycleCursor : null;
    const done = doneForDisplay(item, monthContext);
    const actionMonth = monthContext || monthKeyOf(new Date());
    const cycleKey = cycleKeyForItem(item, actionMonth);
    const monthly = isMonthlyItem(item) && monthContext && !!cycleKey;
    const recurringChip = isMonthlyItem(item);
    // Category views show the due date inside the viewed month; the global
    // archive shows the real next occurrence instead of a synthetic date.
    const dueText = monthly
      ? monthlyDueText(item, monthContext)
      : (hasReminder && isMonthlyItem(item) ? `下次 ${formatDateTime(item.reminder.nextAt)}` : '');
    const deadlineText = item.deadlineAt ? `截止 ${formatDateTime(item.deadlineAt)}` : '';
    const plannedText = item.plannedAt ? `计划 ${formatDateTime(item.plannedAt)}` : '';
    const audioAttachment = (item.attachments || []).find((attachment) => attachment && attachment.type === 'audio' && attachment.path);
    const voiceCard = audioAttachment ? voicePlayerCard(item, audioAttachment) : '';
    return `
      <article class="note-card${audioAttachment ? ' voice-note' : ''}${item.pinned ? ' pinned' : ''}${done ? ' done' : ''}${batchMode ? ' batch-mode' : ''}" data-id="${item.id}" data-type="${item.type === 'todo' ? 'todo' : 'note'}" draggable="${!batchMode}">
        ${batchMode ? `<label class="batch-check"><input type="checkbox" data-batch="${item.id}" ${batchSelected.has(item.id) ? 'checked' : ''} /><span></span></label>` : ''}
        ${(item.priority && item.priority !== 'normal') ? `<span class="priority-badge ${item.priority}">${item.priority === 'high' ? '高' : '低'}</span>` : ''}
        <div class="card-top">
          <button class="card-check${done ? ' checked' : ''}" data-toggle="${item.id}" data-cycle="${escapeHtml(cycleKey || '')}" data-view-month="${escapeHtml(actionMonth)}" title="${done ? '标记为未完成' : '标记为已完成'}">${ICONS.check}</button>
          <h3 class="card-title${done ? ' done' : ''}">${escapeHtml(item.title || '未命名内容')}</h3>
        </div>
        ${voiceCard || excerpt}
        ${steps}
        <div class="card-meta">
          <span class="chip"><i class="dot" style="background:${escapeHtml(category ? category.color : '#999')}"></i>${escapeHtml(category ? category.name : '未分类')}</span>
          <span class="chip status ${done ? 'done' : 'pending'}">${done ? '已完成' : '未完成'}</span>
          ${dueText ? `<span class="chip reminder">${ICONS.clock}${escapeHtml(dueText)}</span>` : ''}
          ${deadlineText ? `<span class="chip deadline">${ICONS.clock}${escapeHtml(deadlineText)}</span>` : ''}
          ${plannedText ? `<span class="chip planned">${ICONS.clock}${escapeHtml(plannedText)}</span>` : ''}
          ${!dueText && !deadlineText && !plannedText && hasReminder ? `<span class="chip reminder">${ICONS.clock}${escapeHtml(formatDateTime(item.reminder.nextAt))}</span>` : ''}
          ${recurringChip ? `<span class="chip cycle">每月循环</span>` : ''}
          ${(item.tags || []).slice(0, 3).map((tag) => `<span class="chip tag">#${escapeHtml(tag)}</span>`).join('')}
          ${item.pinned ? `<span class="card-pin" title="已置顶">${ICONS.pin}</span>` : ''}
        </div>
      </article>
    `;
  }).join('')}`;
}

async function renderCalendar() {
  // Toggle which body is visible, then delegate to the active mode.
  const monthBody = $('#calendar-month-body');
  const weekGrid = $('#calendar-week-grid');
  const dayBody = $('#calendar-day-body');
  if (monthBody) monthBody.classList.toggle('hidden', calendarMode !== 'month');
  if (weekGrid) weekGrid.classList.toggle('hidden', calendarMode !== 'week');
  if (dayBody) dayBody.classList.toggle('hidden', calendarMode !== 'day');
  $$('[data-calendar-mode] button').forEach((b) => {
    b.classList.toggle('active', b.dataset.value === calendarMode);
  });
  if (calendarMode === 'week') return renderCalendarWeek();
  if (calendarMode === 'day') return renderCalendarDay();
  return renderCalendarMonth();
}

/**
 * Items that actually need attention on a given day.
 *
 * Monthly/yearly jobs are anchored to the month being viewed; their `nextAt`
 * often points at a future occurrence, so matching only nextAt made the
 * calendar look empty. Here we recompute the due date inside that month and
 * hide jobs already completed for the current cycle.
 */
function eventsOnDate(key) {
  const monthKey = monthKeyOf(key);
  return contentItems()
    .map((item) => {
      const reminder = item.reminder;
      if (isMonthlyItem(item)) {
        const cycleKey = cycleKeyForItem(item, monthKey);
        if (!cycleKey || cycleStateOf(item, cycleKey).done) return null;
      } else if (item.completed && item.type === 'todo') {
        return null;
      }
      let start = '';
      let kind = 'reminder';
      if (item.plannedAt && keyOfDate(item.plannedAt) === key) {
        start = item.plannedAt;
        kind = 'planned';
      } else if (item.deadlineAt && keyOfDate(item.deadlineAt) === key) {
        start = item.deadlineAt;
        kind = 'deadline';
      } else if (reminder && reminder.enabled && reminder.nextAt) {
        let due = reminder.nextAt;
        if (isMonthlyItem(item)) {
          const cycleKey = cycleKeyForItem(item, monthKey);
          if (!cycleKey) return null;
          due = monthlyDueText(item, cycleKey);
        }
        start = due;
      }
      if (!start || keyOfDate(start) !== key) return null;
      return { item, start, kind };
    })
    .filter(Boolean)
    .sort((a, b) => new Date(a.start) - new Date(b.start))
    .map((entry) => ({ ...entry.item, __start: entry.start, __kind: entry.kind }));
}

/** Shared day info (lunar / festival / holiday) for a given date key. */
async function dayInfoFor(date) {
  const key = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const cacheKey = `${date.getFullYear()}-${date.getMonth() + 1}`;
  let info = calendarInfoCache.get(cacheKey);
  if (!info) {
    info = await api.calendarMonth(date.getFullYear(), date.getMonth() + 1);
    calendarInfoCache.set(cacheKey, info);
  }
  const meta = (info.days || {})[parseInt(key.slice(-2), 10)] || {};
  return { key, meta, info };
}

function renderCalendarWeek() {
  // Week starts on Monday and follows calendarCursor's week.
  const start = new Date(calendarCursor);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  const fmt = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
  $('#calendar-month').textContent = `${start.getFullYear()}年 ${fmt(start)} – ${fmt(end)}（周）`;
  const todayKey = keyOfDate(new Date());
  const cols = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    const key = keyOfDate(d);
    const events = eventsOnDate(key);
    const shown = events.slice(0, 3);
    cols.push(`
      <div class="week-col${key === todayKey ? ' today' : ''}${key === selectedDay ? ' selected' : ''}" data-day="${key}">
        <div class="week-head">
          <strong>${WEEKDAY_LABELS[d.getDay()]}</strong>
          <span>${d.getDate()}</span>
          <small>${events.length ? `${events.length} 项` : '空闲'}</small>
        </div>
        <div class="week-events">
          ${shown.length ? shown.map((item) => `
            <button class="week-event" data-event-id="${escapeHtml(item.id)}" title="${escapeHtml(item.title || '未命名')}">
              <i></i><span>${escapeHtml(item.title || '未命名')}</span>
            </button>`).join('') : '<span class="week-empty">暂无安排</span>'}
          ${events.length > shown.length ? `<span class="week-more">还有 ${events.length - shown.length} 项</span>` : ''}
        </div>
      </div>
    `);
  }
  $('#calendar-week-grid').innerHTML = cols.join('');
  renderCalendarSide();
}

async function renderCalendarDay() {
  const d = new Date(calendarCursor);
  d.setHours(0, 0, 0, 0);
  $('#calendar-month').textContent = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（日）`;
  const key = keyOfDate(d);
  const { meta } = await dayInfoFor(d);
  const events = eventsOnDate(key);
  const bits = [meta.lunarFull, meta.festival, meta.holiday && meta.holiday.name].filter(Boolean);
  $('#calendar-day-body').innerHTML = `
    <div class="day-hero${key === keyOfDate(new Date()) ? ' today' : ''}">
      <div class="day-hero-num">${d.getDate()}</div>
      <div class="day-hero-meta">
        <strong>${WEEKDAY_LABELS[d.getDay()]}${bits.length ? ' · ' + escapeHtml(bits.join(' · ')) : ''}</strong>
        <span>${events.length} 项安排</span>
      </div>
    </div>
    <div class="day-timeline">
      ${events.length ? events.map((item) => {
        const at = item.__start || item.reminder.nextAt;
        const kindLabel = item.__kind === 'planned' ? '计划' : item.__kind === 'deadline' ? '截止' : '提醒';
        const time = new Date(at);
        const hhmm = `${pad(time.getHours())}:${pad(time.getMinutes())}`;
        return `
          <button class="day-event-row" data-event-id="${escapeHtml(item.id)}">
            <span class="day-event-time">${hhmm}</span>
            <span class="day-event-mark"></span>
            <span class="day-event-body"><strong>${escapeHtml(item.title || '未命名')}</strong><small class="day-event-kind">${kindLabel}</small>${item.content ? `<small>${escapeHtml(item.content.slice(0, 80))}</small>` : ''}</span>
          </button>`;
      }).join('') : '<div class="day-empty">这一天没有安排</div>'}
    </div>
  `;
  renderCalendarSide();
}

async function renderCalendarMonth() {
  const year = calendarCursor.getFullYear();
  const month = calendarCursor.getMonth();
  $('#calendar-month').textContent = `${year}年${month + 1}月`;

  const cacheKey = `${year}-${month + 1}`;
  let info = calendarInfoCache.get(cacheKey);
  if (!info) {
    info = await api.calendarMonth(year, month + 1);
    calendarInfoCache.set(cacheKey, info);
  }
  if (calendarCursor.getFullYear() !== year || calendarCursor.getMonth() !== month) return;

  const summary = info.summary || {};
  const sourceEl = $('#calendar-data-source');
  if (sourceEl) {
    const online = /在线同步/.test(summary.source || '');
    sourceEl.textContent = online ? '在线数据' : '内置数据';
    sourceEl.classList.toggle('online', online);
    sourceEl.title = summary.source || '';
  }
  $('#calendar-summary').innerHTML = summary.supported
    ? `
      <span class="summary-chip">放假 <strong>${summary.offDays || 0}</strong> 天</span>
      <span class="summary-chip">调休上班 <strong>${summary.makeupDays || 0}</strong> 天</span>
      ${(summary.groups || []).slice(0, 3).map((group) => `
        <span class="summary-chip">${escapeHtml(group.name)} ${group.start}–${group.end}日</span>
      `).join('')}
    `
    : '<span class="summary-chip">该年度放假安排尚未发布，已显示农历与节日节气</span>';

  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayKey = keyOfDate(new Date());
  const dayMap = info.days || {};

  const cells = [];
  for (let i = 0; i < offset; i += 1) {
    cells.push('<div class="day-cell blank"></div>');
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const key = `${year}-${pad(month + 1)}-${pad(day)}`;
    const events = eventsOnDate(key);
    const meta = dayMap[day] || {};
    const holiday = meta.holiday;
    const lunarText = meta.lunar || '';
    const festivalText = meta.festival || '';
    const holidayText = holiday ? holiday.name : '';
    const badge = holiday
      ? `<span class="day-badge ${holiday.work ? 'makeup' : 'holiday'}">${holiday.work ? '班' : '休'}</span>`
      : '';
    const titleBits = [meta.lunarFull, festivalText, holidayText].filter(Boolean).join(' · ');
    // The month grid stays quiet on purpose: one highlight line and at most
    // one event. Full details live in the inspector on the right.
    const highlight = festivalText || holidayText || lunarText;
    const primary = events[0];
    const eventLine = primary
      ? `<span class="day-event time-block ${escapeHtml(primary.__kind || 'reminder')}">${primary.__start ? `<b>${formatTime(primary.__start)}</b>` : ''}${escapeHtml(primary.title || '未命名')}${events.length > 1 ? ` +${events.length - 1}` : ''}</span>`
      : '';
    cells.push(`
      <button class="day-cell${holiday && !holiday.work ? ' holiday' : ''}${holiday && holiday.work ? ' makeup' : ''}${key === todayKey ? ' today' : ''}${key === selectedDay ? ' selected' : ''}" data-day="${key}" title="${escapeHtml(titleBits)}">
        <span class="day-head"><span class="day-num">${day}</span>${badge}</span>
        ${highlight ? `<span class="day-lunar${festivalText ? ' festival' : ''}${holidayText ? ' holiday-name' : ''}">${escapeHtml(highlight)}</span>` : ''}
        ${eventLine}
      </button>
    `);
  }
  const trailing = (7 - ((offset + daysInMonth) % 7)) % 7;
  for (let i = 1; i <= trailing; i += 1) {
    cells.push(`<div class="day-cell blank"><span class="day-num" style="color:#bbb">${i}</span></div>`);
  }
  $('#calendar-grid').innerHTML = cells.join('');
  renderCalendarSide();
  renderCalendarYear(year);
}

let calendarYearCache = new Map();

async function renderCalendarYear(year) {
  const body = $('#calendar-year-body');
  if (!body) return;
  let info = calendarYearCache.get(year);
  if (!info) {
    info = await api.calendarYear(year);
    calendarYearCache.set(year, info);
  }
  const title = $('#calendar-year-title');
  if (title) title.textContent = `${year} 年假期一览`;
  const holidays = info.holidays || [];
  const countdowns = info.countdowns || [];
  body.innerHTML = `
    <div class="calendar-year-grid">
      ${holidays.length ? holidays.map((item) => `
        <div class="year-holiday">
          <span class="year-holiday-name">${escapeHtml(item.name)}</span>
          <span class="year-holiday-off">放假 ${item.offDays} 天${item.offDaysList.length ? ` · ${escapeHtml(item.offDaysList.join('、'))} 号` : ''}</span>
          ${item.workDates.length ? `<span class="year-holiday-work">调休上班 ${item.workDates.join('、')} 号</span>` : ''}
        </div>
      `).join('') : '<div class="mini-empty">该年度放假安排尚未发布</div>'}
    </div>
    ${countdowns.length ? `
      <div class="year-countdown-title">节日倒计时</div>
      <div class="year-countdown-list">
        ${countdowns.map((entry) => `
          <span class="countdown-chip${entry.days === 0 ? ' today' : ''}">
            ${escapeHtml(entry.name)}<b>${entry.days === 0 ? '就是今天' : `${entry.days} 天`}</b>
          </span>
        `).join('')}
      </div>
    ` : ''}
  `;
}

function metaForDay(key) {
  const [year, month, day] = String(key || '').split('-').map(Number);
  if (!year || !month || !day) return null;
  const cached = calendarInfoCache.get(`${year}-${month}`);
  return cached && cached.days ? cached.days[day] || null : null;
}

function renderCalendarSide() {
  const meta = metaForDay(selectedDay);
  const weekNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const [year, month, day] = String(selectedDay || '').split('-').map(Number);
  const weekName = meta && Number.isFinite(meta.weekday)
    ? weekNames[meta.weekday]
    : '';
  const tags = [];
  if (meta && meta.lunarFull) tags.push(meta.lunarFull);
  if (meta && meta.festival) tags.push(meta.festival);
  if (meta && meta.holiday) {
    tags.push(meta.holiday.work
      ? `${meta.holiday.name} · 调休上班`
      : `${meta.holiday.name} · 放假`);
  }

  // 紧凑黄历：常用项平铺为小网格，次级项收进一行摘要，宜忌合并单行。
  const almanac = meta && meta.ganZhi
    ? `
      <div class="almanac almanac-compact">
        <div class="almanac-grid">
          <span>农历<b>${escapeHtml(meta.lunarFull || '—')}</b></span>
          <span>干支<b>${escapeHtml(meta.ganZhi || '—')}</b></span>
          <span>生肖<b>${escapeHtml(meta.shengXiao || '—')}</b></span>
          <span>星座<b>${escapeHtml(meta.constellation || '—')}</b></span>
          <span>节气<b>${escapeHtml(meta.jieQi || (meta.prevJieQi ? `距${meta.prevJieQi}` : '—'))}</b></span>
          <span>冲煞<b>${escapeHtml([meta.chong, meta.sha].filter(Boolean).join(' ') || '—')}</b></span>
        </div>
        ${(meta.yi && meta.yi.length) || (meta.ji && meta.ji.length) ? `
          <div class="almanac-yiji">
            ${meta.yi && meta.yi.length ? `<span class="almanac-tag good">宜</span><p>${escapeHtml(meta.yi.slice(0, 5).join('、'))}</p>` : ''}
            ${meta.ji && meta.ji.length ? `<span class="almanac-tag bad">忌</span><p>${escapeHtml(meta.ji.slice(0, 5).join('、'))}</p>` : ''}
          </div>
        ` : ''}
      </div>
    `
    : '';

  $('#calendar-day-info').innerHTML = `
    <div class="inspector-date">
      <span class="inspector-kicker">SELECTED DAY</span>
      <strong>${month}月${day}日</strong>
      <span>${year} 年 · ${weekName || '—'}</span>
    </div>
    <div class="day-tags">${tags.map((tag) => `<span class="chip">${escapeHtml(tag)}</span>`).join('')}${tags.length ? '' : '<span class="chip">普通工作日</span>'}</div>
    ${almanac}
  `;

  const events = eventsOnDate(selectedDay);

  $('#calendar-side-title').textContent = `${year}年${pad(month)}月${pad(day)}日 安排`;
  $('#calendar-side-list').innerHTML = events.length
    ? events.map((item) => `
        <button class="compact-item" data-open="${item.id}" data-drag-item="${item.id}" draggable="true" title="拖动到日历日期可改期">
          <strong>${escapeHtml(item.title || '未命名内容')}</strong>
          <small>${formatTime(item.__start || item.reminder.nextAt)} · ${escapeHtml((categoryOf(item.categoryId) || {}).name || '未分类')}</small>
        </button>
      `).join('')
    : '<div class="mini-empty">这一天没有提醒安排</div>';
}

function timelineAt(entry) {
  const raw = (entry && (entry.at || entry.createdAt || entry.deletedAt || entry.updatedAt)) || '';
  const date = new Date(raw);
  return Number.isFinite(date.getTime()) ? date : null;
}

function renderTimeline() {
  const noteIds = new Set(state.items.filter(isRichNote).map((item) => item.id));
  const all = (state.timeline || []).filter((entry) => !entry.itemId || !noteIds.has(entry.itemId));
  const entries = all.filter((entry) => matchesTimelineFilter(entry, timelineFilter));

  const summary = $('#timeline-summary');
  if (summary) {
    const today = keyOfDate(new Date());
    const todayCount = all.filter((entry) => { const at = timelineAt(entry); return at && keyOfDate(at) === today; }).length;
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const weekCount = all.filter((entry) => { const at = timelineAt(entry); return at && at.getTime() >= weekAgo; }).length;
    summary.innerHTML = `
      <div class="timeline-stat">
        <span class="timeline-stat-num">${all.length}</span>
        <span class="timeline-stat-label">全部记录</span>
      </div>
      <div class="timeline-stat">
        <span class="timeline-stat-num">${todayCount}</span>
        <span class="timeline-stat-label">今天</span>
      </div>
      <div class="timeline-stat">
        <span class="timeline-stat-num">${weekCount}</span>
        <span class="timeline-stat-label">近 7 天</span>
      </div>
    `;
  }

  if (!entries.length) {
    $('#timeline-list').innerHTML = `
      <div class="empty-state">
        ${ICONS.note}
        <strong>${all.length ? '没有符合筛选的记录' : '还没有操作记录'}</strong>
        <p>${all.length ? '换个筛选条件看看，或切回「全部」。' : '新建、编辑、完成或删除内容后，这里会自动留下记录。'}</p>
      </div>
    `;
    return;
  }

  // Group by month, then by day inside each month.
  const groups = new Map();
  for (const entry of entries) {
    const at = timelineAt(entry);
    const monthKey = at ? monthKeyOf(at) : 'unknown';
    if (!groups.has(monthKey)) groups.set(monthKey, []);
    groups.get(monthKey).push(entry);
  }

  const blocks = [];
  for (const [monthKey, monthEntries] of groups) {
    const days = new Map();
    for (const entry of monthEntries) {
      const at = timelineAt(entry);
      const day = at ? keyOfDate(at) : 'unknown';
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(entry);
    }
    const rows = [];
    for (const [day, dayEntries] of days) {
      const unknown = day === 'unknown';
      const weekday = unknown ? '未标注' : (WEEKDAY_LABELS[new Date(`${day}T00:00:00`).getDay()] || '');
      rows.push(`
        <div class="timeline-date">
          <span class="timeline-date-num">${unknown ? '—' : Number(day.slice(-2))}</span>
          <span class="timeline-date-meta">${weekday}</span>
        </div>
        <div class="timeline-day-items">
          ${dayEntries.map((entry) => timelineRow(entry)).join('')}
        </div>
      `);
    }
    blocks.push(`
      <section class="timeline-month">
        <header class="timeline-month-head">
          <h3>${monthKey === 'unknown' ? '未标注日期' : monthLabel(monthKey)}</h3>
          <span>${monthEntries.length} 条记录</span>
        </header>
        ${rows.join('')}
      </section>
    `);
  }
  $('#timeline-list').innerHTML = blocks.join('');
}

function timelineRow(entry) {
  const meta = TIMELINE_ACTION_META[entry.action] || { label: '操作', icon: ICONS.note, tone: 'default' };
  return `
    <div class="timeline-row tone-${escapeHtml(meta.tone)}${entry.itemId && contentItems().some((item) => item.id === entry.itemId) ? ' openable' : ''}" ${entry.itemId ? `data-open="${escapeHtml(entry.itemId)}" role="button" tabindex="0"` : ''}>
      <span class="timeline-icon">${meta.icon}</span>
      <div class="timeline-body">
        <div class="timeline-title-line">
          <span class="timeline-action">${escapeHtml(meta.label)}</span>
          <strong>${escapeHtml(entry.title || '未命名内容')}</strong>
        </div>
        ${entry.detail ? `<p>${escapeHtml(entry.detail)}</p>` : ''}
      </div>
      <span class="timeline-time">${timelineAt(entry) ? formatTime(entry.at || entry.createdAt || entry.deletedAt || entry.updatedAt) : ''}</span>
    </div>
  `;
}

function matchesTimelineFilter(entry, filter) {
  if (!filter || filter === 'all') return true;
  if (filter === 'item') return String(entry.action || '').startsWith('item-');
  if (filter === 'complete') return entry.action === 'item-complete' || entry.action === 'item-reopen';
  if (filter === 'reminder') return entry.action === 'reminder';
  if (filter === 'category') return String(entry.action || '').startsWith('category-');
  return true;
}

/* ------------------------------------------------------------------ */
/* editor                                                              */
/* ------------------------------------------------------------------ */

function syncEditorCategories() {
  const select = $('#field-category');
  const previous = select.value;
  select.innerHTML = state.categories
    .filter((category) => !category.locked)
    .map((category) => `<option value="${category.id}">${escapeHtml(category.name)}</option>`)
    .join('');
  if (previous && $$('option', select).some((option) => option.value === previous)) {
    select.value = previous;
  } else if (draft && draft.categoryId && $$('option', select).some((option) => option.value === draft.categoryId)) {
    select.value = draft.categoryId;
  }
  if (categorySelectEnhance) categorySelectEnhance.refresh();
}

function renderCustomFields() {
  const host = $('#custom-fields');
  if (!host) return;
  const defs = (state.customFields || []).filter((field) => field.enabled !== false && field.name);
  if (!defs.length) { host.innerHTML = ''; host.classList.add('hidden'); return; }
  host.classList.remove('hidden');
  const values = (draft && draft.fields) || {};
  host.innerHTML = defs.map((field) => {
    const id = `custom-${field.id}`;
    const value = values[field.id] == null ? '' : String(values[field.id]);
    let control;
    if (field.type === 'select') {
      control = `<select id="${id}" class="field" data-custom="${escapeHtml(field.id)}"><option value=""></option>${(field.options || []).map((option) => `<option value="${escapeHtml(option)}"${option === value ? ' selected' : ''}>${escapeHtml(option)}</option>`).join('')}</select>`;
    } else {
      const type = field.type === 'number' ? 'number' : (field.type === 'date' ? 'date' : 'text');
      control = `<input id="${id}" class="field" type="${type}" value="${escapeHtml(value)}" data-custom="${escapeHtml(field.id)}" />`;
    }
    return `<div class="field-row compact"><label for="${id}">${escapeHtml(field.name)}</label>${control}</div>`;
  }).join('');
}

function collectCustomFields() {
  const values = {};
  $$('#custom-fields [data-custom]').forEach((input) => {
    const value = input.value.trim();
    if (value) values[input.dataset.custom] = value;
  });
  return values;
}

function defaultDraft() {
  const now = new Date();
  now.setMinutes(Math.ceil(now.getMinutes() / 15) * 15, 0, 0);
  const first = state.categories.find((category) => !category.locked);
  return {
    type: typeFilter === 'todo' ? 'todo' : 'note',
    categoryId: categoryFilter || (first ? first.id : ''),
    title: '',
    content: '',
    checklist: [],
    tags: [],
    priority: 'normal',
    attachments: [],
    fields: {},
    summary: '',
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

function fillReminderFields(reminder) {
  const enabled = !!(reminder && reminder.enabled);
  $('#field-reminder-enabled').checked = enabled;
  const at = reminder && reminder.at ? new Date(reminder.at) : null;
  const fallback = new Date();
  fallback.setHours(9, 0, 0, 0);
  const source = at && !Number.isNaN(at.getTime()) ? at : fallback;
  $('#field-date').value = keyOfDate(source);
  $('#field-time').value = formatTime(source);
  $('#field-calendar').value = (reminder && reminder.calendar) || 'solar';
  $('#field-repeat').value = (reminder && reminder.repeat) || 'none';
  $('#field-interval').value = (reminder && reminder.intervalMinutes) || 60;
  buildMonthDayOptions((reminder && reminder.monthDay) || source.getDate());
  $('#interval-row').classList.toggle('hidden', $('#field-repeat').value !== 'interval');
  $('#monthday-row').classList.toggle('hidden', !isMonthDayRepeat($('#field-repeat').value));
  $('#reminder-fields').classList.toggle('disabled', !enabled);
  updateReminderHint();
}

function isMonthDayRepeat(repeat) {
  return repeat === 'monthly' || repeat === 'yearly';
}

/** Repeats anchored to a lunar date (yearly or monthly). */
function isLunarRepeat(repeat) {
  return repeat === 'lunar' || repeat === 'lunar-monthly';
}

/**
 * Build the "几号" options. "最后一天" is always available so a monthly job
 * can be pinned to the month end even when the current month is shorter.
 */
function buildMonthDayOptions(selected) {
  const select = $('#field-monthday');
  if (!select) return;
  const previous = selected === 'last' ? 'last' : String(Number(selected) || 1);
  const options = ['<option value="last">最后一天</option>'];
  for (let day = 1; day <= 31; day += 1) {
    options.push(`<option value="${day}">${day} 号</option>`);
  }
  select.innerHTML = options.join('');
  select.value = previous;
  if (!select.value) select.value = '1';
  // Mark day numbers that do not exist in the currently selected month.
  updateMonthDayAvailability();
}

/** Warn when the picked day does not exist in the chosen month. */
function updateMonthDayAvailability() {
  const select = $('#field-monthday');
  if (!select) return;
  const dateValue = $('#field-date').value;
  const [year, month] = String(dateValue || '').split('-').map(Number);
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

/** Snapshot of every editor field, used to detect edits that were not saved. */
function editorSnapshot() {
  if (!draft) return null;
  return JSON.stringify({
    title: $('#field-title').value,
    content: $('#field-content').value,
    tags: $('#field-tags').value,
    category: $('#field-category').value,
    priority: $('#field-priority').value,
    pinned: $('#field-pinned').checked,
    planned: $('#field-planned').value,
    deadline: $('#field-deadline').value,
    reminderOn: $('#field-reminder-enabled').checked,
    date: $('#field-date').value,
    time: $('#field-time').value,
    calendar: $('#field-calendar').value,
    repeat: $('#field-repeat').value,
    monthday: $('#field-monthday').value,
    interval: $('#field-interval').value,
    checklist: draft.checklist || [],
    fields: collectCustomFields()
  });
}

function editorHasChanges() {
  return !!draft && editorBaseline !== null && editorSnapshot() !== editorBaseline;
}

function discardDraftThen(action) {
  confirmModal('放弃未保存的修改？', '你填写的内容还没有保存，继续后会丢失这些修改。', '放弃修改', action);
}

function openEditor(id) {
  if (editorHasChanges() && $('#editor-panel').classList.contains('open')) {
    discardDraftThen(() => {
      doCloseEditor();
      openEditor(id);
    });
    return;
  }
  const item = id ? state.items.find((entry) => entry.id === id) : null;
  if (item && categoryOf(item.categoryId) && categoryOf(item.categoryId).locked) {
    toast('分类已锁定', '请先解锁分类再编辑', true);
    return;
  }
  editingId = item ? item.id : null;
  draft = item
    ? clone({
        type: item.type,
        categoryId: item.categoryId,
        title: item.title,
        content: item.content,
        checklist: item.checklist || [],
        tags: item.tags || [],
        priority: item.priority || 'normal',
        attachments: item.attachments || [],
        fields: item.fields || {},
        summary: item.summary || '',
        completed: item.completed,
        pinned: item.pinned,
        reminder: item.reminder || { enabled: false }
      })
    : defaultDraft();

  $('#editor-kicker').textContent = item ? '编辑内容' : '新建内容';
  $('#editor-heading').textContent = item ? (item.type === 'todo' ? '编辑待办' : '编辑便签') : '记点什么';
  $$('#editor-type button').forEach((button) => {
    button.classList.toggle('active', button.dataset.type === draft.type);
  });
  $('#field-title').value = draft.title;
  $('#field-content').value = draft.content;
  $('#field-tags').value = (draft.tags || []).join(', ');
  $('#field-planned').value = toLocalDateTimeInput(item && item.plannedAt);
  $('#field-deadline').value = toLocalDateTimeInput(item && item.deadlineAt);
  $('#field-priority').value = draft.priority || 'normal';
  if (prioritySelectEnhance) prioritySelectEnhance.refresh();
  updateCharCount();
  $('#field-pinned').checked = draft.pinned;
  $('#editor-delete').classList.toggle('hidden', !item);
  syncEditorCategories();
  $('#field-category').value = draft.categoryId;
  $('#checklist-block').classList.toggle('hidden', draft.type !== 'todo');
  renderChecklist();
  fillReminderFields(draft.reminder);
  renderCustomFields();
  $('#editor-panel').classList.add('open');
  $('#editor-panel').setAttribute('aria-hidden', 'false');
  editorBaseline = editorSnapshot();
  setTimeout(() => $('#field-title').focus(), 220);
}

function openEditorFromTemplate(template) {
  openEditor(null);
  if (!template || !$('#field-content')) return;
  if (template.name) $('#field-title').value = template.name;
  $('#field-content').value = String(template.content || '');
  updateCharCount();
  editorBaseline = editorSnapshot();
}

function closeEditor(force = false) {
  if (!force && editorHasChanges()) {
    discardDraftThen(doCloseEditor);
    return;
  }
  doCloseEditor();
}

function doCloseEditor() {
  $('#editor-panel').classList.remove('open');
  $('#editor-panel').setAttribute('aria-hidden', 'true');
  editingId = null;
  draft = null;
  editorBaseline = null;
}

function renderChecklist() {
  if (!draft) return;
  $('#checklist-list').innerHTML = (draft.checklist || []).map((step, index) => `
    <div class="step-row${step.done ? ' done' : ''}" data-index="${index}">
      <button class="step-check${step.done ? ' done' : ''}" data-step-toggle="${index}">${ICONS.check}</button>
      <input type="text" value="${escapeHtml(step.text)}" data-step-text="${index}" placeholder="待办事项" />
      <button class="step-remove" data-step-remove="${index}" title="删除">${ICONS.close}</button>
    </div>
  `).join('');
}

function buildReminderFromFields() {
  const date = $('#field-date').value;
  const time = $('#field-time').value || '09:00';
  const at = date ? new Date(`${date}T${time}:00`).toISOString() : null;
  let repeat = $('#field-repeat').value;
  let calendar = $('#field-calendar').value;
  if (isLunarRepeat(repeat)) calendar = 'lunar';
  const monthDayRaw = $('#field-monthday') ? $('#field-monthday').value : '';
  const monthDay = isMonthDayRepeat(repeat) && monthDayRaw
    ? (monthDayRaw === 'last' ? 'last' : Math.max(1, Math.min(31, Number(monthDayRaw) || 1)))
    : null;
  return {
    enabled: $('#field-reminder-enabled').checked,
    at,
    calendar,
    repeat,
    monthDay,
    intervalMinutes: Math.max(1, Number($('#field-interval').value) || 60)
  };
}

async function updateReminderHint() {
  const hint = $('#reminder-hint');
  if (!$('#field-reminder-enabled').checked) {
    hint.textContent = '开启后，到点会弹窗并播放提示音。';
    return;
  }
  const reminder = buildReminderFromFields();
  if (!reminder.at) {
    hint.textContent = '请选择提醒日期。';
    return;
  }
  let lunarText = '';
  if (reminder.calendar === 'lunar') {
    const info = await api.lunarInfo($('#field-date').value);
    if (info) {
      reminder.lunarMonth = info.month;
      reminder.lunarDay = info.day;
      lunarText = `${info.text} · `;
    }
  }
  const preview = await api.previewReminder(reminder);
  hint.textContent = preview ? `${lunarText}下次提醒：${preview}` : `${lunarText}请选择一个未来的时间。`;
}

function updateCharCount() {
  const el = $('#editor-chars');
  if (!el) return;
  const text = $('#field-content').value || '';
  const title = $('#field-title').value || '';
  el.textContent = `${(title + text).length} 字`;
}

async function collectDraft() {
  const reminder = buildReminderFromFields();
  if (reminder.enabled && !reminder.at) throw new Error('请选择提醒日期');
  if (reminder.calendar === 'lunar') {
    const info = await api.lunarInfo($('#field-date').value);
    if (info) {
      reminder.lunarMonth = info.month;
      reminder.lunarDay = info.day;
    }
  }
  return {
    type: draft.type,
    categoryId: $('#field-category').value,
    payload: {
      title: $('#field-title').value.trim() || '未命名内容',
      content: $('#field-content').value,
      checklist: (draft.checklist || []).filter((step) => step.text.trim()),
      tags: $('#field-tags').value.split(/[,，]/).map((t) => t.trim()).filter(Boolean).slice(0, 12),
      priority: $('#field-priority').value,
      attachments: draft.attachments || [],
      fields: collectCustomFields(),
      summary: draft.summary || ''
    },
    completed: draft.completed,
    pinned: $('#field-pinned').checked,
    plannedAt: toIsoOrNull($('#field-planned').value),
    deadlineAt: toIsoOrNull($('#field-deadline').value),
    reminder
  };
}

async function saveEditor() {
  if (!draft) return;
  try {
    const payload = await collectDraft();
    if (editingId) {
      await api.updateItem(editingId, payload);
      toast('已保存', '内容已更新');
    } else {
      await api.addItem(payload);
      toast('已创建', '新内容已添加到列表');
    }
    closeEditor(true);
  } catch (error) {
    toast('保存失败', error.message, true);
  }
}

function deleteEditor() {
  if (!editingId) return;
  confirmModal('删除这条内容？', '删除后可在时间轴中看到记录，但正文无法直接恢复。', '删除', async () => {
    await api.deleteItem(editingId);
    closeEditor(true);
    toast('已删除', '内容已移除');
  });
}

/* ------------------------------------------------------------------ */
/* events                                                              */
/* ------------------------------------------------------------------ */

function applySidebarLayout(mode) {
  const grid = mode !== 'list';
  document.body.classList.toggle('sidebar-grid', grid);
  document.body.classList.toggle('sidebar-list', !grid);
  const label = $('#sidebar-layout-toggle span');
  if (label) label.textContent = grid ? '列表视图' : '宫格视图';
  try { localStorage.setItem('jianji-sidebar-layout', grid ? 'grid' : 'list'); } catch (_) { /* ignore */ }
}

function bindEvents() {
  bindShortcutEvents();
  bindNotes();
  $$('.win-btn').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.dataset.win;
      if (action === 'help') openHelpCenter();
      if (action === 'mini') api.toggleMini();
      if (action === 'minimize') api.minimize();
      if (action === 'maximize') api.maximize();
      if (action === 'close') api.closeWindow();
    });
  });

  $('.titlebar').addEventListener('dblclick', (event) => {
    if (!event.target.closest('.win-btn')) api.maximize();
  });

  // Edge resizing is driven by a main-process mouse poller. The renderer only
  // reports which edge was pressed; pointer capture and mousemove are useless
  // because the cursor immediately leaves this frameless window.
  $$('.window-resize-edge').forEach((strip) => {
    strip.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || document.body.classList.contains('window-maximized')) return;
      event.preventDefault();
      event.stopPropagation();
      if (api.startWindowResize) api.startWindowResize(strip.dataset.resize);
    });
  });

  $$('.nav-item[data-view]').forEach((button) => {
    button.addEventListener('click', () => switchView(button.dataset.view));
  });

  $('#category-list').addEventListener('click', (event) => {
    const editButton = event.target.closest('[data-edit]');
    if (editButton) {
      event.stopPropagation();
      const category = categoryOf(editButton.dataset.edit);
      if (category && !category.locked) categoryModal(category);
      else if (category) unlockModal(category);
      return;
    }
    const node = event.target.closest('.category-item');
    if (!node) return;
    const category = categoryOf(node.dataset.id);
    if (!category) return;
    if (category.locked) {
      unlockModal(category);
      return;
    }
    categoryFilter = node.dataset.id;
    tagFilter = '';
    currentView = 'all';
    renderSidebar();
    renderView();
  });

  $('#tag-list').addEventListener('click', (event) => {
    const button = event.target.closest('[data-tag]');
    if (!button) return;
    currentView = 'all';
    categoryFilter = null;
    tagFilter = tagFilter === button.dataset.tag ? '' : button.dataset.tag;
    renderSidebar();
    renderView();
  });
  $('#category-list').addEventListener('dblclick', (event) => {
    const node = event.target.closest('.category-item');
    if (!node) return;
    const category = categoryOf(node.dataset.id);
    if (category && !category.locked) categoryModal(category);
  });

  $('#category-list').addEventListener('contextmenu', (event) => {
    const node = event.target.closest('.category-item');
    if (!node) return;
    event.preventDefault();
    const category = categoryOf(node.dataset.id);
    if (category && !category.locked) categoryModal(category);
    else if (category) unlockModal(category);
  });

  $('#add-category').addEventListener('click', () => categoryModal(null));
  $('#settings-btn').addEventListener('click', () => settingsModal());
  const tagFilterChip = $('#tag-filter-chip');
  const tagFilterPanel = $('#tag-filter-panel');
  if (tagFilterChip && tagFilterPanel) {
    tagFilterChip.addEventListener('click', (event) => {
      event.stopPropagation();
      tagFilterPanel.classList.toggle('hidden');
    });
    document.addEventListener('click', (event) => {
      if (!event.target.closest('.tag-filter-wrap')) tagFilterPanel.classList.add('hidden');
    });
  }
  const tagManage = $('#tag-manage');
  if (tagManage) tagManage.addEventListener('click', tagManagerModal);

  $('#search-input').addEventListener('input', (event) => {
    searchTerm = event.target.value.trim();
    renderView();
  });
  const semanticToggle = $('#semantic-toggle');
  if (semanticToggle) {
    const syncSemantic = () => semanticToggle.classList.toggle('active', !!state.settings.semanticSearch);
    syncSemantic();
    semanticToggle.addEventListener('click', async () => {
      const next = !state.settings.semanticSearch;
      await api.updateSettings({ semanticSearch: next });
      applyState(await api.getState());
      syncSemantic();
      renderView();
    });
  }

  $('#type-filter').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    typeFilter = button.dataset.type;
    $$('#type-filter button').forEach((node) => node.classList.toggle('active', node === button));
    renderView();
  });

  $('#sort-select').addEventListener('change', (event) => {
    sortMode = event.target.value;
    renderView();
  });

  $('#scope-filter').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    listScope = ['all', 'pending', 'done'].includes(button.dataset.scope) ? button.dataset.scope : 'all';
    $$('#scope-filter button').forEach((node) => node.classList.toggle('active', node === button));
    renderView();
  });

  $('#timeline-list').addEventListener('click', (event) => {
    const row = event.target.closest('[data-open]');
    if (row) openEditor(row.dataset.open);
  });
  $('#timeline-list').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const row = event.target.closest('[data-open]');
    if (!row) return;
    event.preventDefault();
    openEditor(row.dataset.open);
  });

  $('#cycle-prev').addEventListener('click', () => {
    cycleCursor = shiftMonth(cycleCursor, -1);
    renderSidebar();
    renderView();
  });

  $('#cycle-next').addEventListener('click', () => {
    cycleCursor = shiftMonth(cycleCursor, 1);
    renderSidebar();
    renderView();
  });

  $('#cycle-current').addEventListener('click', () => {
    cycleCursor = monthKeyOf(new Date());
    renderSidebar();
    renderView();
  });

  $('#timeline-filter').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    timelineFilter = button.dataset.actionFilter || 'all';
    $$('#timeline-filter button').forEach((node) => node.classList.toggle('active', node === button));
    renderTimeline();
  });

  $('#field-repeat').addEventListener('change', () => {
    if (isLunarRepeat($('#field-repeat').value)) $('#field-calendar').value = 'lunar';
    $('#interval-row').classList.toggle('hidden', $('#field-repeat').value !== 'interval');
    $('#monthday-row').classList.toggle('hidden', !isMonthDayRepeat($('#field-repeat').value));
    updateReminderHint();
  });

  $('#field-monthday').addEventListener('change', () => {
    updateReminderHint();
  });

  $('#field-date').addEventListener('change', () => {
    updateMonthDayAvailability();
    updateReminderHint();
  });

  $('#new-item').addEventListener('click', () => openEditor(null));
  const batchToggle = $('#batch-toggle');
  if (batchToggle) batchToggle.addEventListener('click', () => setBatchMode(!batchMode));
  const batchCancel = $('#batch-cancel');
  if (batchCancel) batchCancel.addEventListener('click', () => setBatchMode(false));
  const batchComplete = $('#batch-complete');
  if (batchComplete) batchComplete.addEventListener('click', async () => {
    if (!batchSelected.size) return;
    await pushUndo('批量完成');
    const monthKey = categoryFilter ? cycleCursor : monthKeyOf(new Date());
    for (const id of batchSelected) {
      const item = state.items.find((entry) => entry.id === id);
      if (!item || doneForDisplay(item, categoryFilter ? monthKey : null)) continue;
      const cycle = isRecurringItem(item) ? (cycleKeyForItem(item, monthKey) || '') : '';
      await api.toggleItem(id, cycle || undefined, monthKey);
    }
    applyState(await api.getState());
    toastWithAction('批量完成', `已处理 ${batchSelected.size} 项`, '撤销', undoLast);
    setBatchMode(false);
  });
  const batchCategory = $('#batch-category');
  if (batchCategory) batchCategory.addEventListener('change', async () => {
    const id = batchCategory.value;
    if (!id || !batchSelected.size) return;
    await pushUndo('批量改分类');
    for (const itemId of batchSelected) await api.updateItem(itemId, { categoryId: id });
    applyState(await api.getState());
    toastWithAction('批量改分类', `已移动 ${batchSelected.size} 项`, '撤销', undoLast);
    setBatchMode(false);
  });
  const batchDelete = $('#batch-delete');
  if (batchDelete) batchDelete.addEventListener('click', async () => {
    if (!batchSelected.size) return;
    await pushUndo('批量删除');
    for (const id of batchSelected) await api.deleteItem(id);
    const count = batchSelected.size;
    applyState(await api.getState());
    toastWithAction('批量删除', `已删除 ${count} 项`, '撤销', undoLast);
    setBatchMode(false);
  });
  bindQuickAdd();
  $('#review-shuffle').addEventListener('click', () => {
    reviewOffset += 1;
    renderReview();
  });
  $('#review-open').addEventListener('click', (event) => {
    const id = event.currentTarget.dataset.id;
    if (id) openEditor(id);
  });
  $('#review-complete').addEventListener('click', async (event) => {
    const id = event.currentTarget.dataset.id;
    const item = state.items.find((entry) => entry.id === id);
    if (!item) return;
    const monthKey = monthKeyOf(new Date());
    const cycle = isRecurringItem(item) ? (cycleKeyForItem(item, monthKey) || '') : '';
    await api.toggleItem(id, cycle || undefined, monthKey);
    applyState(await api.getState());
    toast('已完成', `已完成「${item.title || '未命名内容'}」`);
  });

  $('#item-grid').addEventListener('change', (event) => {
    const box = event.target.closest('[data-batch]');
    if (!box) return;
    if (box.checked) batchSelected.add(box.dataset.batch);
    else batchSelected.delete(box.dataset.batch);
    renderBatchBar();
  });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) {
      const target = event.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      event.preventDefault();
      undoLast();
    }
  });
  $('#item-grid').addEventListener('click', (event) => {
    const create = event.target.closest('.empty-create');
    if (create) {
      openEditor(null);
      return;
    }
    const clear = event.target.closest('.clear-filters');
    if (clear) {
      searchTerm = '';
      categoryFilter = null;
      tagFilter = '';
      typeFilter = 'all';
      listScope = 'all';
      const search = $('#search-input');
      if (search) search.value = '';
      $$('#type-filter button').forEach((node) => node.classList.toggle('active', node.dataset.type === 'all'));
      $$('#scope-filter button').forEach((node) => node.classList.toggle('active', node.dataset.scope === 'all'));
      renderSidebar();
      renderView();
      return;
    }
    if (batchMode) return;
    if (handleVoicePlayerAction(event)) return;
    const audio = event.target.closest('[data-audio]');
    if (audio) {
      event.stopPropagation();
      api.launchShortcut({ kind: 'file', target: audio.dataset.audio });
      return;
    }
    const toggle = event.target.closest('[data-toggle]');
    if (toggle) {
      event.stopPropagation();
      const cycle = toggle.dataset.cycle || '';
      api.toggleItem(toggle.dataset.toggle, cycle || undefined, toggle.dataset.viewMonth || undefined);
      return;
    }
    const card = event.target.closest('.note-card');
    if (card) openEditor(card.dataset.id);
  });
  $('#item-grid').addEventListener('input', (event) => {
    if (event.target.closest('[data-audio-action="seek"]')) handleVoicePlayerAction(event);
  });
  $('#item-grid').addEventListener('pointerdown', (event) => {
    const seek = event.target.closest('[data-audio-action="seek"]');
    if (seek) seek.dataset.dragging = '1';
  });
  $('#item-grid').addEventListener('pointerup', (event) => {
    const seek = event.target.closest('[data-audio-action="seek"]');
    if (seek) { seek.dataset.dragging = ''; updateVoicePlayerUI(); }
  });

  // Manual ordering: drag cards to reassign their order index.
  let draggedId = null;
  $('#item-grid').addEventListener('dragstart', (event) => {
    const card = event.target.closest('.note-card');
    if (!card || sortMode !== 'manual') return;
    draggedId = card.dataset.id;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', draggedId);
    card.classList.add('dragging');
  });
  $('#item-grid').addEventListener('dragend', (event) => {
    const card = event.target.closest('.note-card');
    if (card) card.classList.remove('dragging');
    draggedId = null;
  });
  $('#item-grid').addEventListener('dragover', (event) => {
    if (sortMode !== 'manual' || !draggedId) return;
    event.preventDefault();
    const card = event.target.closest('.note-card');
    if (!card || card.dataset.id === draggedId) return;
    $$('.note-card', $('#item-grid')).forEach((node) => node.classList.remove('drag-over'));
    card.classList.add('drag-over');
  });
  $('#item-grid').addEventListener('drop', async (event) => {
    if (sortMode !== 'manual' || !draggedId) return;
    event.preventDefault();
    const target = event.target.closest('.note-card');
    if (!target || target.dataset.id === draggedId) return;
    const items = [...$$('.note-card', $('#item-grid'))].map((n) => n.dataset.id);
    const from = items.indexOf(draggedId);
    const to = items.indexOf(target.dataset.id);
    if (from < 0 || to < 0) return;
    items.splice(from, 1);
    items.splice(to, 0, draggedId);
    for (let i = 0; i < items.length; i += 1) {
      await api.updateItem(items[i], { order: i });
    }
    renderView();
  });

  $('#open-category-mini').addEventListener('click', () => {
    const category = categoryFilter ? categoryOf(categoryFilter) : null;
    api.openExtraMini({
      scope: categoryFilter || 'all',
      label: category ? category.name : '全部内容'
    });
  });

  const shiftCalendar = (delta) => {
    const next = new Date(calendarCursor);
    if (calendarMode === 'month') {
      calendarCursor = new Date(next.getFullYear(), next.getMonth() + delta, 1);
    } else if (calendarMode === 'week') {
      next.setDate(next.getDate() + delta * 7);
      calendarCursor = next;
    } else {
      next.setDate(next.getDate() + delta);
      calendarCursor = next;
    }
    selectedDay = keyOfDate(calendarCursor);
    renderCalendar();
  };
  $('#calendar-prev').addEventListener('click', () => shiftCalendar(-1));
  $('#calendar-next').addEventListener('click', () => shiftCalendar(1));
  $$('[data-calendar-mode] button').forEach((button) => {
    button.addEventListener('click', () => {
      calendarMode = button.dataset.value;
      renderCalendar();
    });
  });
  $('#calendar-source').addEventListener('click', () => api.openHolidayNotice(calendarCursor.getFullYear()));
  $('#calendar-today').addEventListener('click', () => {
    calendarCursor = new Date();
    selectedDay = keyOfDate(new Date());
    renderCalendar();
  });

  $('#calendar-year-toggle').addEventListener('click', (event) => {
    const body = $('#calendar-year-body');
    const collapsed = body.classList.toggle('collapsed');
    event.currentTarget.textContent = collapsed ? '展开' : '收起';
  });

  $('#calendar-sync').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.textContent = '同步中…';
    button.disabled = true;
    try {
      const result = await api.syncHolidays();
      const okCount = (result.results || []).filter((entry) => entry.ok).length;
      const failed = (result.errors || []).length;
      calendarInfoCache.clear();
      calendarYearCache.clear();
      await renderCalendar();
      if (okCount) {
        toast('同步完成', failed ? `${okCount} 个年度已更新，${failed} 个失败` : '已更新到最新官方安排');
      } else {
        toast('同步失败', '网络不可用，继续使用内置数据', true);
      }
    } catch (error) {
      toast('同步失败', error.message || '网络不可用，继续使用内置数据', true);
    } finally {
      button.textContent = '在线同步';
      button.disabled = false;
    }
  });
  $('#calendar-grid').addEventListener('click', (event) => {
    const cell = event.target.closest('[data-day]');
    if (!cell) return;
    selectedDay = cell.dataset.day;
    const [y, m] = selectedDay.split('-').map(Number);
    calendarCursor = new Date(y, m - 1, 1);
    renderCalendar();
  });
  $('#calendar-week-grid').addEventListener('click', (event) => {
    const ev = event.target.closest('[data-event-id]');
    if (ev) { openEditor(ev.dataset.eventId); return; }
    const col = event.target.closest('[data-day]');
    if (!col) return;
    selectedDay = col.dataset.day;
    const [y, m, d] = selectedDay.split('-').map(Number);
    calendarCursor = new Date(y, m - 1, d);
    renderCalendar();
  });
  $('#item-grid').addEventListener('dragstart', (event) => {
    const card = event.target.closest('.note-card');
    if (!card || batchMode) return;
    dragItemId = card.dataset.id;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragItemId);
  });
  $('#calendar-side-list').addEventListener('dragstart', (event) => {
    const row = event.target.closest('[data-drag-item]');
    if (!row) return;
    dragItemId = row.dataset.dragItem;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', dragItemId);
  });
  $('#item-grid').addEventListener('dragend', () => { dragItemId = null; });
  $('#calendar-side-list').addEventListener('dragend', () => { dragItemId = null; });
  const calendarNav = document.querySelector('[data-view="calendar"]');
  if (calendarNav) {
    calendarNav.addEventListener('dragover', (event) => {
      if (dragItemId) event.preventDefault();
    });
    calendarNav.addEventListener('drop', async (event) => {
      if (!dragItemId) return;
      event.preventDefault();
      const id = dragItemId;
      const item = state.items.find((entry) => entry.id === id);
      if (!item) return;
      const today = new Date();
      const planned = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 9, 0, 0);
      await pushUndo('拖到日历排到今天');
      await api.updateItem(id, { plannedAt: planned.toISOString() });
      selectedDay = keyOfDate(planned);
      calendarCursor = new Date(planned);
      currentView = 'calendar';
      categoryFilter = null;
      applyState(await api.getState());
      toastWithAction('已排到今天', formatDateTime(planned.toISOString()), '撤销', undoLast);
      dragItemId = null;
    });
  }
  ['#calendar-month-body', '#calendar-week-grid', '#calendar-day-body'].forEach((selector) => {
    const host = $(selector);
    if (!host) return;
    host.addEventListener('dragover', (event) => {
      if (event.target.closest('[data-day]')) event.preventDefault();
    });
    host.addEventListener('drop', async (event) => {
      const cell = event.target.closest('[data-day]');
      if (!cell) return;
      event.preventDefault();
      const id = dragItemId || event.dataTransfer.getData('text/plain');
      const item = state.items.find((entry) => entry.id === id);
      if (!item) return;
      const original = item.plannedAt ? new Date(item.plannedAt) : null;
      const day = new Date(`${cell.dataset.day}T${original ? pad(original.getHours()) : '09'}:${original ? pad(original.getMinutes()) : '00'}:00`);
      await pushUndo('日历拖拽排期');
      await api.updateItem(id, { plannedAt: day.toISOString() });
      applyState(await api.getState());
      toastWithAction('已排到', `${formatDateTime(day.toISOString())}`, '撤销', undoLast);
      dragItemId = null;
    });
  });
  $('#calendar-day-body').addEventListener('click', (event) => {
    const row = event.target.closest('[data-event-id]');
    if (row) openEditor(row.dataset.eventId);
  });
  $('#calendar-side-list').addEventListener('click', (event) => {
    const item = event.target.closest('[data-open]');
    if (item) openEditor(item.dataset.open);
  });

  $('#timeline-clear').addEventListener('click', () => {
    confirmModal('清空时间轴？', '只会清除操作记录，不会删除任何便签或待办。', '清空', async () => {
      await api.clearTimeline();
      toast('已清空', '时间轴记录已移除');
    });
  });

  $('#editor-versions').addEventListener('click', () => {
    if (editingId && window.jianjiFeatures) window.jianjiFeatures.versionModal(editingId);
    else toast('暂无历史', '保存内容后才会产生版本记录', true);
  });
  $('#editor-backlinks').addEventListener('click', () => {
    if (!window.jianjiFeatures) return;
    const title = $('#field-title').value.trim();
    if (!title) { toast('请输入标题', '标题是建立双向链接的依据', true); return; }
    window.jianjiFeatures.backlinksModal(title);
  });
  $('#editor-close').addEventListener('click', () => closeEditor());
  $('#editor-save').addEventListener('click', saveEditor);
  $('#field-content').addEventListener('input', updateCharCount);
  $('#field-title').addEventListener('input', updateCharCount);
  $('#editor-delete').addEventListener('click', deleteEditor);

  $$('#editor-type button').forEach((button) => {
    button.addEventListener('click', () => {
      if (!draft) return;
      draft.type = button.dataset.type;
      $$('#editor-type button').forEach((node) => node.classList.toggle('active', node === button));
      $('#checklist-block').classList.toggle('hidden', draft.type !== 'todo');
      $('#editor-heading').textContent = draft.type === 'todo' ? (editingId ? '编辑待办' : '新建待办') : (editingId ? '编辑便签' : '新建便签');
    });
  });

  $('#add-step').addEventListener('click', () => {
    if (!draft) return;
    draft.checklist.push({ id: `step-${Date.now()}`, text: '', done: false });
    renderChecklist();
    const inputs = $$('[data-step-text]');
    if (inputs.length) inputs[inputs.length - 1].focus();
  });

  $('#checklist-list').addEventListener('click', (event) => {
    if (!draft) return;
    const toggle = event.target.closest('[data-step-toggle]');
    const remove = event.target.closest('[data-step-remove]');
    if (toggle) {
      const index = Number(toggle.dataset.stepToggle);
      draft.checklist[index].done = !draft.checklist[index].done;
      renderChecklist();
    }
    if (remove) {
      draft.checklist.splice(Number(remove.dataset.stepRemove), 1);
      renderChecklist();
    }
  });

  $('#checklist-list').addEventListener('input', (event) => {
    if (!draft) return;
    const input = event.target.closest('[data-step-text]');
    if (input) draft.checklist[Number(input.dataset.stepText)].text = input.value;
  });

  $('#field-reminder-enabled').addEventListener('change', () => {
    $('#reminder-fields').classList.toggle('disabled', !$('#field-reminder-enabled').checked);
    updateReminderHint();
  });
  $('#field-date').addEventListener('change', () => {
    updateMonthDayAvailability();
    updateReminderHint();
  });
  $('#field-time').addEventListener('change', updateReminderHint);
  $('#field-calendar').addEventListener('change', updateReminderHint);
  $('#field-interval').addEventListener('change', updateReminderHint);

  document.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey;
    if (mod && key === 'n') {
      event.preventDefault();
      openEditor(null);
      return;
    }
    if (mod && key === 'f') {
      event.preventDefault();
      if (currentView === 'notes') {
        const noteSearchInput = $('#note-search');
        if (noteSearchInput) noteSearchInput.focus();
      } else {
        if (currentView !== 'all' && currentView !== 'today') switchView('all');
        $('#search-input').focus();
      }
      return;
    }
    if (event.key === 'Escape') {
      if ($('#modal-root').children.length) {
        $('#modal-root').innerHTML = '';
      } else if (document.body.classList.contains('umo-word-fullscreen')) {
        exitUmoFullscreenFromParent();
      } else if ($('#editor-panel').classList.contains('open')) {
        closeEditor();
      }
      return;
    }
    if (mod && /^[1-6]$/.test(event.key)) {
      event.preventDefault();
      const views = ['all', 'today', 'notes', 'calendar', 'timeline', 'review'];
      switchView(views[Number(event.key) - 1]);
    }
  });

  api.onStateUpdated(applyState);
  if (api.onWindowMaximized) {
    api.onWindowMaximized((maximized) => document.body.classList.toggle('window-maximized', !!maximized));
  }
  api.onReminder(() => {
    // Reminder cards are owned by the dedicated bottom-right window now.
    beep();
  });
  api.onOpenItem((id) => {
    if (id) openEditor(id);
  });
}

/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* custom select                                                       */
/* ------------------------------------------------------------------ */

/**
 * Replace a native <select> with a styled dropdown while keeping the select
 * as the source of truth, so all existing .value / change listeners work.
 */
function enhanceSelect(select) {
  if (!select || select.dataset.enhanced) return;
  select.dataset.enhanced = '1';
  const wrap = document.createElement('div');
  wrap.className = 'ui-select';
  select.parentNode.insertBefore(wrap, select);
  wrap.appendChild(select);
  select.classList.add('ui-select-native');

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'ui-select-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  wrap.appendChild(trigger);

  const menu = document.createElement('div');
  menu.className = 'ui-select-menu';
  menu.setAttribute('role', 'listbox');
  wrap.appendChild(menu);

  const syncTrigger = () => {
    const option = select.selectedOptions[0];
    trigger.textContent = option ? option.textContent : '';
  };
  const renderMenu = () => {
    menu.innerHTML = Array.from(select.options).map((option) => `
      <button type="button" role="option" data-value="${escapeHtml(option.value)}"
        class="${option.selected ? 'active' : ''}">${escapeHtml(option.textContent)}</button>
    `).join('');
  };
  const close = () => {
    wrap.classList.remove('open');
    trigger.setAttribute('aria-expanded', 'false');
  };
  trigger.addEventListener('click', (event) => {
    event.stopPropagation();
    const willOpen = !wrap.classList.contains('open');
    document.querySelectorAll('.ui-select.open').forEach((node) => {
      node.classList.remove('open');
      const btn = node.querySelector('.ui-select-trigger');
      if (btn) btn.setAttribute('aria-expanded', 'false');
    });
    if (willOpen) {
      renderMenu();
      wrap.classList.add('open');
      trigger.setAttribute('aria-expanded', 'true');
    }
  });
  menu.addEventListener('click', (event) => {
    const option = event.target.closest('[data-value]');
    if (!option) return;
    select.value = option.dataset.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    syncTrigger();
    close();
  });
  document.addEventListener('click', (event) => {
    if (!wrap.contains(event.target)) close();
  });
  select.addEventListener('change', syncTrigger);
  syncTrigger();
  return {
    refresh() { renderMenu(); syncTrigger(); }
  };
}

let categorySelectEnhance = null;
let prioritySelectEnhance = null;

/* ------------------------------------------------------------------ */

window.JianjiApp = {
  api,
  getState: () => state,
  applyState,
  switchView,
  openEditor,
  openEditorFromTemplate,
  settingsModal,
  trashModal,
  toast,
  openModal,
  confirmModal,
  escapeHtml,
  renderView,
  contentItems,
  categoryOf,
  defaultDraft,
  clone
};

async function init() {
  let savedLayout = 'grid';
  try { savedLayout = localStorage.getItem('jianji-sidebar-layout') || 'grid'; } catch (_) { /* ignore */ }
  applySidebarLayout(savedLayout);
  bindEvents();
  enhanceSelect(document.getElementById('sort-select'));
  categorySelectEnhance = enhanceSelect(document.getElementById('field-category'));
  prioritySelectEnhance = enhanceSelect(document.getElementById('field-priority'));
  const initial = await api.getState();
  applyState(initial);
}

init().catch((error) => {
  toast('启动失败', error.message, true);
});
