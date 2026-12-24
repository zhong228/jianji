'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

function invoke(channel, payload) {
  return ipcRenderer.invoke(channel, payload);
}

function send(channel, payload) {
  ipcRenderer.send(channel, payload);
}

/**
 * Resolve the absolute path of a dropped file. Electron 32+ removed
 * File.path, so webUtils.getPathForFile is the supported route. It has to run
 * in the preload world where the File prototype is intact, so the drop is
 * intercepted here and the path is forwarded to the renderer.
 */
function pathForFile(file) {
  try {
    return webUtils.getPathForFile(file) || '';
  } catch (_) {
    return '';
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.addEventListener('drop', (event) => {
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (!file) return;
    try {
      event.preventDefault();
      event.stopPropagation();
      const resolved = pathForFile(file);
      if (resolved) {
        window.dispatchEvent(new CustomEvent('jianji:file-dropped', {
          detail: { path: resolved, name: file.name }
        }));
      }
    } catch (_) { /* ignore */ }
  }, true);
});

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('jianji', {
  pathForFile,
  getState: () => invoke('state:get'),
  lunarInfo: (dateString) => invoke('util:lunarInfo', dateString),
  previewReminder: (reminder) => invoke('util:previewReminder', reminder),
  calendarMonth: (year, month) => invoke('util:calendarMonth', { year, month }),
  calendarYear: (year) => invoke('util:calendarYear', { year }),
  syncHolidays: (years) => invoke('util:syncHolidays', { years }),
  holidayStatus: () => invoke('util:holidayStatus'),
  openHolidayNotice: (year) => invoke('app:openHolidayNotice', year),
  getDefaultDataPath: () => invoke('data:getDefaultPath'),
  chooseDataLocation: () => invoke('data:chooseLocation'),
  setDataLocation: (filePath) => invoke('data:setLocation', filePath),
  resetDataLocation: () => invoke('data:resetLocation'),
  onStateUpdated: (callback) => subscribe('state:updated', callback),
  onWindowMaximized: (callback) => subscribe('window:maximized-state', callback),
  onReminder: (callback) => subscribe('reminder:fired', callback),
  onOpenItem: (callback) => subscribe('app:open-item', callback),
  onEdgeSnap: (callback) => subscribe('edge-snap:changed', callback),

  updateSettings: (patch) => invoke('settings:update', patch),

  addCategory: (input) => invoke('category:add', input),
  updateCategory: (id, patch) => invoke('category:update', { id, patch }),
  deleteCategory: (id) => invoke('category:delete', id),
  unlockCategory: (id, password) => invoke('category:unlock', { id, password }),
  lockCategory: (id) => invoke('category:lock', id),

  addItem: (input) => invoke('item:add', input),
  updateItem: (id, patch) => invoke('item:update', { id, patch }),
  deleteItem: (id) => invoke('item:delete', id),
  toggleItem: (id, cycleKey, viewMonth) => invoke('item:toggle', { id, cycleKey, viewMonth }),
  restoreSnapshot: (payload) => invoke('items:restoreSnapshot', payload),
  restoreVersion: (id, index) => invoke('item:restoreVersion', { id, index }),
  updateExtras: (patch) => invoke('extras:update', patch),
  snoozeItem: (id, minutes) => invoke('item:snooze', { id, minutes }),
  pinItem: (id) => invoke('item:pin', id),

  clearTimeline: () => invoke('timeline:clear'),

  startWindowResize: (edge) => send('window:resize-start', { edge }),
  setFullScreen: (flag) => invoke('window:setFullScreen', flag),
  minimize: () => invoke('window:minimize'),
  maximize: () => invoke('window:maximize'),
  closeWindow: () => invoke('window:close'),
  showWindow: () => invoke('window:show'),
  toggleMini: () => invoke('window:mini'),
  getMiniInfo: () => invoke('window:getMiniInfo'),
  setMiniHover: (hovering, wid) => send('mini:hover', { hovering: !!hovering, wid: wid || null }),
  setMiniMode: (mode) => invoke('window:setMiniMode', mode),
  setMiniModeFor: (wid, mode) => invoke('window:setMiniMode', { mode, wid }),
  getMiniWindowState: (wid) => invoke('mini:getWindowState', wid),
  setMiniOpacity: (value) => invoke('window:setMiniOpacity', value),
  setMiniOpacityFor: (wid, value) => invoke('window:setMiniOpacity', { value, wid }),
  pinMiniBottom: () => invoke('window:pinMiniBottom'),
  setMiniSize: (width, height) => invoke('window:setMiniSize', { width, height }),
  helloVerify: () => invoke('category:helloVerify'),
  helloAvailable: () => invoke('category:helloAvailable'),
  helloCapabilities: () => invoke('category:helloCapabilities'),
  unlockWithHello: (id) => invoke('category:helloUnlock', id),
  rebindHello: (id, password) => invoke('category:helloRebind', { id, password }),
  openExtraMini: (input) => invoke('mini:openExtra', input),
  resizeExtraMini: (wid, width, height) => invoke('mini:resizeExtra', { wid, width, height }),
  listExtraMini: () => invoke('mini:listExtra'),
  closeExtraMiniAll: () => invoke('mini:closeExtraAll'),
  closeExtraMiniById: (wid) => invoke('mini:closeExtraById', wid),
  closeSelfMini: (wid) => invoke('mini:closeSelf', wid),
  launchShortcut: (input) => invoke('shortcut:launch', input),
  listShortcuts: () => invoke('shortcut:list'),
  saveShortcuts: (list) => invoke('shortcut:save', list),
  getShortcutIcon: (input) => invoke('shortcut:icon', input),
  updateShortcutIcon: (input) => invoke('shortcut:updateIcon', input),
  exportData: () => invoke('data:export'),
  exportMarkdown: () => invoke('data:exportMarkdown'),
  exportNoteDocx: (payload) => invoke('note:exportDocx', payload),
  exportPdf: () => invoke('data:exportPdf'),
  saveVoiceAudio: (payload) => invoke('voice:saveAudio', payload),
  saveNoteVideo: (payload) => invoke('note:saveVideo', payload),
  getVoiceAudio: (targetPath) => invoke('voice:getAudio', targetPath),
  exportVoiceAudio: (targetPath) => invoke('voice:exportAudio', targetPath),
  importData: () => invoke('data:import'),
  exportCsv: (payload) => invoke('data:exportCsv', payload),
  importCsv: () => invoke('data:importCsv'),
  convertBackup: (to) => invoke('data:convertBackup', { to }),
  convertToBackup: (from) => invoke('data:convertToBackup', { from }),
  trashList: () => invoke('trash:list'),
  trashRestore: (id) => invoke('trash:restore', id),
  trashClear: () => invoke('trash:clear'),
  readDroppedFile: (filePath) => invoke('util:readDroppedFile', filePath),
  chooseShortcutTarget: (kind) => invoke('util:chooseShortcutTarget', kind),
  hideWindow: () => invoke('window:hide'),
  openDataFile: () => invoke('app:openData')
});
