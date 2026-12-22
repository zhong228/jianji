'use strict';

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULT_FILE = path.join(app.getPath('userData'), 'jianji-data.json');
const CONFIG_FILE = path.join(app.getPath('userData'), 'jianji-config.json');
const ENV_OVERRIDE = process.env.JIANJI_DATA_FILE || '';

const DEFAULT_TEMPLATES = [
  { id: 'tpl-meeting', name: '会议纪要', type: 'note', content: '会议主题：\n参会人：\n议题：\n1. \n结论：\n待办：' },
  { id: 'tpl-diary', name: '每日日记', type: 'note', content: '今天完成：\n\n遇到的事：\n\n明天计划：' },
  { id: 'tpl-reading', name: '读书笔记', type: 'note', content: '书名：\n作者：\n核心观点：\n\n我的想法：\n\n可行动作：' },
  { id: 'tpl-review', name: '周复盘', type: 'note', content: '本周成果：\n\n不足：\n\n下周重点：' }
];

const DEFAULT_QUIET_HOURS = { enabled: false, start: '23:00', end: '08:00', action: 'defer' };

const DEFAULT_PLUGINS = [
  {
    id: 'plugin-quick-review',
    name: '快速回顾',
    description: '内置示例：一键打开每日回顾。',
    enabled: true,
    builtin: true,
    commands: [{ id: 'cmd-review', name: '打开每日回顾', action: 'open-view', payload: { view: 'review' } }]
  },
  {
    id: 'plugin-meeting-stub',
    name: '会议记录助手',
    description: '内置示例：插入会议纪要骨架。',
    enabled: true,
    builtin: true,
    commands: [{ id: 'cmd-meeting', name: '新建会议纪要', action: 'create-note', payload: { title: '会议纪要', text: '会议主题：\n参会人：\n议题：\n结论：\n待办：' } }]
  }
];

const DEFAULT_STATE = {
  version: 1,
  categories: [],
  items: [],
  timeline: [],
  trash: [],
  shortcuts: [],
  // Snapped mini-window positions: key -> { side, expanded:{x,y} }
  snapState: {},
  miniSizes: {},
  // displayId -> { bounds, snapState }
  miniDisplays: {},
  templates: [],
  customFields: [],
  plugins: [],
  settings: {
    alwaysOnTop: false,
    minimizeToTray: true,
    startAtLogin: false,
    miniOnlyOnStartup: false,
    showMini: false,
    miniMode: 'normal',
    miniLocked: false,
    miniOpacity: 100,
    miniWidth: 360,
    miniHeight: 450,
    miniBounds: null,
    // 0: until app exits, 1: until main window closes, 2: after idle timeout
    privacyMode: 0,
    privacyIdleMinutes: 3,
    theme: 'auto',
    colorTheme: 'cinnabar',
    quietHours: { ...DEFAULT_QUIET_HOURS },
    semanticSearch: true
  }
};

let dataFile = DEFAULT_FILE;
if (ENV_OVERRIDE) {
  dataFile = ENV_OVERRIDE;
} else {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
      if (config && typeof config.dataFile === 'string' && config.dataFile) {
        dataFile = config.dataFile;
      }
    }
  } catch (error) {
    console.error('[jianji] failed to read location config:', error);
  }
}

let state = null;
let saveTimer = null;
let changeListeners = [];

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function writeConfig() {
  if (ENV_OVERRIDE) return;
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  fs.writeFileSync(
    CONFIG_FILE,
    JSON.stringify({ dataFile }, null, 2),
    'utf8'
  );
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function normalizeItem(raw) {
  const item = asObject(raw) ? { ...raw } : {};
  const payload = asObject(item.payload) ? { ...item.payload } : item.payload;
  if (asObject(payload)) {
    payload.fields = asObject(payload.fields) ? { ...payload.fields } : {};
    payload.summary = typeof payload.summary === 'string' ? payload.summary : '';
    item.payload = payload;
  }
  item.versions = Array.isArray(item.versions)
    ? item.versions.slice(-12).map((version) => ({ ...(asObject(version) || {}) }))
    : [];
  return item;
}

function normalizeTemplate(raw) {
  const tpl = asObject(raw) ? raw : {};
  return {
    id: String(tpl.id || uid('tpl')),
    name: String(tpl.name || '未命名模板'),
    type: tpl.type === 'todo' ? 'todo' : 'note',
    content: String(tpl.content || '')
  };
}

function normalizeField(raw) {
  const field = asObject(raw) ? raw : {};
  const type = ['text', 'number', 'date', 'select'].includes(field.type) ? field.type : 'text';
  return {
    id: String(field.id || uid('field')),
    name: String(field.name || ''),
    type,
    options: Array.isArray(field.options) ? field.options.map(String).filter(Boolean).slice(0, 20) : [],
    enabled: field.enabled !== false
  };
}

function normalizePlugin(raw) {
  const plugin = asObject(raw) ? raw : {};
  return {
    id: String(plugin.id || uid('plugin')),
    name: String(plugin.name || '未命名插件'),
    description: String(plugin.description || ''),
    enabled: plugin.enabled === true,
    builtin: plugin.builtin === true,
    commands: Array.isArray(plugin.commands)
      ? plugin.commands.map((command) => {
        const cmd = asObject(command) || {};
        return {
          id: String(cmd.id || uid('cmd')),
          name: String(cmd.name || '未命名命令'),
          action: String(cmd.action || ''),
          payload: asObject(cmd.payload) ? { ...cmd.payload } : {}
        };
      }).filter((command) => command.action)
      : []
  };
}

function normalize(raw) {
  const result = JSON.parse(JSON.stringify(DEFAULT_STATE));
  if (!raw || typeof raw !== 'object') return result;

  if (Array.isArray(raw.categories)) result.categories = raw.categories.map((category) => ({ ...(asObject(category) || {}) }));
  if (Array.isArray(raw.items)) result.items = raw.items.map(normalizeItem);
  if (Array.isArray(raw.timeline)) result.timeline = raw.timeline;
  if (Array.isArray(raw.trash)) result.trash = raw.trash.map(normalizeItem);
  // Preserve custom data added after the original schema: shortcut bar and
  // per-window snap state. Without these every launch silently wiped them.
  if (Array.isArray(raw.shortcuts)) result.shortcuts = raw.shortcuts;
  if (asObject(raw.snapState)) result.snapState = { ...raw.snapState };
  if (asObject(raw.miniSizes)) result.miniSizes = { ...raw.miniSizes };
  if (asObject(raw.miniDisplays)) result.miniDisplays = { ...raw.miniDisplays };
  result.templates = Array.isArray(raw.templates) && raw.templates.length
    ? raw.templates.map(normalizeTemplate)
    : DEFAULT_TEMPLATES.map(normalizeTemplate);
  result.customFields = Array.isArray(raw.customFields)
    ? raw.customFields.map(normalizeField).filter((field) => field.name)
    : [];
  result.plugins = Array.isArray(raw.plugins)
    ? raw.plugins.map(normalizePlugin).filter((plugin) => plugin.commands.length)
    : DEFAULT_PLUGINS.map(normalizePlugin);
  if (asObject(raw.settings)) {
    result.settings = { ...result.settings, ...raw.settings };
    result.settings.quietHours = { ...DEFAULT_QUIET_HOURS, ...(asObject(raw.settings.quietHours) || {}) };
    result.settings.semanticSearch = raw.settings.semanticSearch !== false;
  }
  result.version = raw.version || 1;

  if (result.categories.length === 0) {
    result.categories.push({
      id: 'cat-default',
      name: '默认分类',
      color: '#C8462F',
      private: false,
      salt: null,
      hash: null,
      createdAt: new Date().toISOString()
    });
  }
  return result;
}

function load() {
  if (!ENV_OVERRIDE && dataFile !== DEFAULT_FILE && !fs.existsSync(dataFile)) {
    console.warn('[jianji] custom data file missing, falling back to default');
    dataFile = DEFAULT_FILE;
  }
  try {
    if (fs.existsSync(dataFile)) {
      state = normalize(JSON.parse(fs.readFileSync(dataFile, 'utf8')));
      // 从数据里已有的真实图标初始化注册表，防止启动时保存把通用图标写回。
      if (state && Array.isArray(state.shortcuts)) {
        for (const s of state.shortcuts) {
          if (s && s.kind === 'program' && s.target && s.icon && pngW(s.icon) > 40) {
            rememberRealIcon(s.target, s.icon);
          }
        }
      }
    } else {
      state = normalize(null);
      saveNow();
    }
  } catch (error) {
    console.error('[jianji] failed to load data, starting fresh:', error);
    state = normalize(null);
  }
  return state;
}

function get() {
  if (!state) load();
  return state;
}

// 真实图标注册表：target -> 48x48 真实图标 dataUrl。
// 一旦主进程提取到真实图标就记住，任何保存都用真实图标覆盖通用图标，
// 避免旧 state / 写回竞争把通用图标（40x40）写回数据文件。
const realIconRegistry = new Map();
function rememberRealIcon(target, icon) {
  if (!target || !icon) return;
  if (typeof icon !== 'string' || !icon.startsWith('data:image')) return;
  realIconRegistry.set(target, icon);
}
function pngW(dataUrl) {
  try {
    const b = Buffer.from(String(dataUrl).replace(/^data:image\/\w+;base64,/, ''), 'base64');
    if (b.length > 24 && b.slice(1, 4).toString() === 'PNG') return b.readUInt32BE(16);
  } catch (_) { /* ignore */ }
  return 0;
}
function applyRealIcons(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.shortcuts)) return;
  for (const s of snapshot.shortcuts) {
    if (!s || s.kind !== 'program' || !s.target) continue;
    const remembered = realIconRegistry.get(s.target);
    if (!remembered) continue;
    const w = pngW(s.icon);
    // 当前是通用图标（<=40 或无尺寸）时，用记住的真实图标覆盖。
    if (!w || w <= 40) s.icon = remembered;
  }
}

function saveNow() {
  if (!state) return;
  applyRealIcons(state);
  const payload = JSON.stringify(state, null, 2);
  try {
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  } catch (_) { return; }
  const tmp = `${dataFile}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
  } catch (_) {
    // 临时文件都写不进去时，尝试直接写目标，避免静默丢失数据。
    try { fs.writeFileSync(dataFile, payload, 'utf8'); } catch (__) { /* 磁盘被占用，下次再试 */ }
    return;
  }
  if (fs.existsSync(dataFile)) {
    try {
      fs.copyFileSync(dataFile, `${dataFile}.bak`);
    } catch (_) {
      /* backup is best-effort */
    }
  }
  // Windows 上目标文件若被杀毒软件/其它进程短暂占用，rename 会抛 EPERM。
  // 这里同步重试若干次，仍失败则直接覆盖写入，绝不让异常冒泡成错误弹窗。
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(tmp, dataFile);
      return;
    } catch (err) {
      try {
        // Atomics.wait 提供同步短等待，避免异步化 saveNow 的调用契约。
        const sab = new SharedArrayBuffer(4);
        Atomics.wait(new Int32Array(sab), 0, 0, 60 + attempt * 40);
      } catch (_) { /* no-op */ }
    }
  }
  try {
    fs.writeFileSync(dataFile, payload, 'utf8');
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
  } catch (_) { /* 保留 tmp，下次保存可重试；不抛异常 */ }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveNow();
  }, 180);
}

function update(mutator, options = {}) {
  const current = get();
  const result = mutator(current);
  // 任何 state 变更后立刻应用图标锁，保证广播/读取看到的都是真实图标，
  // 避免"导入新的后界面全部变通用"。
  applyRealIcons(current);
  if (options.immediate) {
    saveNow();
  } else {
    scheduleSave();
  }
  for (const listener of changeListeners) {
    try {
      listener(current);
    } catch (error) {
      console.error('[jianji] change listener failed:', error);
    }
  }
  return result;
}

/** Move all data to a user-chosen file and remember the location. */
function setDataPath(nextPath) {
  const target = path.resolve(String(nextPath || ''));
  if (!target || target === dataFile) return dataFile;

  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (state) saveNow();

  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(dataFile) && fs.existsSync(target) === false) {
    fs.copyFileSync(dataFile, target);
  } else if (fs.existsSync(dataFile) && target !== dataFile) {
    fs.copyFileSync(dataFile, target);
  }

  dataFile = target;
  writeConfig();
  saveNow();
  return dataFile;
}

function resetDataPath() {
  return setDataPath(DEFAULT_FILE);
}

function onChange(listener) {
  changeListeners.push(listener);
  return () => {
    changeListeners = changeListeners.filter((fn) => fn !== listener);
  };
}

module.exports = {
  uid,
  getDataPath: () => dataFile,
  getDefaultPath: () => DEFAULT_FILE,
  setDataPath,
  resetDataPath,
  load,
  get,
  update,
  replace(raw) {
    state = normalize(raw);
    saveNow();
    for (const listener of changeListeners) { try { listener(state); } catch (_) {} }
  },
  saveNow,
  rememberRealIcon,
  onChange
};
