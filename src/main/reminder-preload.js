'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('reminderApi', {
  getSeed: () => {
    const arg = process.argv.find((value) => value.startsWith('--jianji-reminder='));
    if (!arg) return null;
    try { return JSON.parse(decodeURIComponent(arg.slice('--jianji-reminder='.length))); }
    catch (_) { return null; }
  },
  complete: (cardId, id) => ipcRenderer.invoke('reminder-card:complete', { cardId, id }),
  snooze: (cardId, id, minutes) => ipcRenderer.invoke('reminder-card:snooze', { cardId, id, minutes }),
  dismiss: (cardId) => ipcRenderer.send('reminder-card:dismiss', cardId),
  open: (cardId, id) => ipcRenderer.send('reminder-card:open', { cardId, id })
});
