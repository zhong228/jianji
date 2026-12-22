'use strict';

const fs = require('fs');
const path = require('path');

const now = '2026-11-23T08:40:00.000Z';
const sample = {
  version: 1,
  categories: [
    { id: 'cat-default', name: '默认分类', color: '#C8462F', private: false, salt: null, hash: null, createdAt: '2026-11-20T09:00:00.000Z' },
    { id: 'cat-work', name: '工作', color: '#4B6EA8', private: false, salt: null, hash: null, createdAt: '2026-11-20T09:01:00.000Z' },
    { id: 'cat-life', name: '生活', color: '#4F8A70', private: false, salt: null, hash: null, createdAt: '2026-11-20T09:02:00.000Z' }
  ],
  items: [
    {
      id: 'item-1', type: 'todo', categoryId: 'cat-work',
      payload: { title: '整理本周迭代需求', content: '把书悦 Android 移植剩余批次列成清单，逐项核对。', checklist: [{ id: 's1', text: '确认剩余批次', done: true }, { id: 's2', text: '同步到项目看板', done: false }] },
      completed: false, pinned: true, createdAt: '2026-11-23T08:00:00.000Z', updatedAt: now,
      reminder: { enabled: true, at: '2026-11-23T16:30:00', nextAt: '2026-11-23T16:30:00', repeat: 'none', calendar: 'solar', intervalMinutes: 60 }
    },
    {
      id: 'item-2', type: 'note', categoryId: 'cat-default',
      payload: { title: '灵感：阅读页配色', content: '把强调色收敛到朱砂红，卡片背景用半透明暖白，减少视觉噪音。', checklist: [] },
      completed: false, pinned: false, createdAt: '2026-11-23T07:20:00.000Z', updatedAt: '2026-11-23T07:20:00.000Z',
      reminder: { enabled: false }
    },
    {
      id: 'item-3', type: 'todo', categoryId: 'cat-life',
      payload: { title: '取快递', content: '', checklist: [] },
      completed: false, pinned: false, createdAt: '2026-11-23T06:00:00.000Z', updatedAt: '2026-11-23T06:00:00.000Z',
      reminder: { enabled: true, at: '2026-11-23T18:00:00', nextAt: '2026-11-23T18:00:00', repeat: 'daily', calendar: 'solar', intervalMinutes: 60 }
    },
    {
      id: 'item-4', type: 'note', categoryId: 'cat-work',
      payload: { title: '会议纪要', content: '下周一对齐移植验收标准，重点检查多语言切换和视频源内嵌播放。', checklist: [] },
      completed: false, pinned: false, createdAt: '2026-11-22T10:00:00.000Z', updatedAt: '2026-11-22T10:00:00.000Z',
      reminder: { enabled: false }
    },
    {
      id: 'item-5', type: 'todo', categoryId: 'cat-default',
      payload: { title: '回复邮件', content: '', checklist: [] },
      completed: true, completedAt: new Date().toISOString(), pinned: false, createdAt: '2026-11-21T10:00:00.000Z', updatedAt: '2026-11-22T11:00:00.000Z',
      reminder: { enabled: false }
    }
  ],
  timeline: [
    { id: 'log-1', at: now, action: 'item-update', itemId: 'item-1', categoryId: 'cat-work', title: '整理本周迭代需求', detail: '' },
    { id: 'log-2', at: '2026-11-23T07:20:00.000Z', action: 'item-add', itemId: 'item-2', categoryId: 'cat-default', title: '灵感：阅读页配色', detail: '' },
    { id: 'log-3', at: '2026-11-22T11:00:00.000Z', action: 'item-complete', itemId: 'item-5', categoryId: 'cat-default', title: '回复邮件', detail: '' }
  ],
  settings: { alwaysOnTop: false, minimizeToTray: true, startAtLogin: false, showMini: false }
};

const target = path.join(__dirname, '../.test-data.json');
fs.writeFileSync(target, JSON.stringify(sample, null, 2));
console.log(target);
