'use strict';

/** Print-friendly PDF export without adding any dependency. */

const fs = require('fs');
const { BrowserWindow } = require('electron');
const { RICH_MARK, itemContent } = require('./note-content');

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function fieldLines(item) {
  const fields = item.fields || {};
  const keys = Object.keys(fields).filter((key) => fields[key] !== '' && fields[key] != null);
  if (!keys.length) return '';
  return `<div class="fields">${keys.map((key) => `<span><b>${escapeHtml(key)}</b> ${escapeHtml(fields[key])}</span>`).join('')}</div>`;
}

function itemHtml(item) {
  const raw = String(item.content || '');
  const rich = raw.startsWith(RICH_MARK);
  const content = itemContent({ payload: item });
  const parts = content.blocks.map((block) => {
    if (block.type === 'image') {
      return `<img src="${escapeHtml(block.dataUrl)}" alt="${escapeHtml(block.name || '图片')}" />`;
    }
    if (!block.text) return '';
    return `<p>${escapeHtml(block.text)}</p>`;
  }).join('');
  const summary = item.summary ? `<div class="summary"><b>摘要</b> ${escapeHtml(item.summary)}</div>` : '';
  const meta = [
    item.categoryName || '',
    item.type === 'todo' ? '待办' : '便签',
    item.completed ? '已完成' : '未完成'
  ].filter(Boolean).join(' · ');
  return `<article><h3>${escapeHtml(item.title || '未命名内容')}</h3><div class="meta">${escapeHtml(meta)}</div>${summary}${parts}${fieldLines(item)}${rich ? '' : ''}</article>`;
}

function renderPdfHtml(state) {
  const items = Array.isArray(state.items) ? state.items : [];
  const categories = Array.isArray(state.categories) ? state.categories : [];
  const decorated = items.map((item) => ({
    ...item,
    categoryName: (categories.find((category) => category.id === item.categoryId) || {}).name || ''
  }));
  const generated = new Date().toLocaleString('zh-CN');
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /><style>
    @page { size: A4; margin: 16mm 14mm; }
    body { font-family: "Microsoft YaHei", "Segoe UI", sans-serif; color: #33251f; font-size: 12px; line-height: 1.7; }
    h1 { font-size: 22px; margin: 0 0 4px; }
    .sub { color: #7d6f68; margin-bottom: 18px; }
    article { border-left: 3px solid #c8462f; padding: 2px 0 2px 12px; margin: 0 0 18px; break-inside: avoid; }
    h3 { font-size: 15px; margin: 0 0 2px; }
    .meta { color: #8a7c74; font-size: 11px; margin-bottom: 8px; }
    p { white-space: pre-wrap; margin: 4px 0; }
    img { max-width: 100%; max-height: 260px; display: block; margin: 8px 0; }
    .summary, .fields { background: #faf6f2; border-radius: 8px; padding: 7px 10px; margin: 8px 0; }
    .fields span { margin-right: 12px; }
  </style></head><body><h1>简记备份</h1><div class="sub">共 ${decorated.length} 条内容 · ${escapeHtml(generated)}</div>${decorated.map(itemHtml).join('')}</body></html>`;
}

async function exportPdf(state, filePath) {
  const html = renderPdfHtml(state);
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { offscreen: true, javascript: false, nodeIntegration: false }
  });
  try {
    await win.loadURL(`data:text/html;base64,${Buffer.from(html, 'utf8').toString('base64')}`);
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      marginsType: 0,
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    });
    await fs.promises.writeFile(filePath, pdf);
    return { ok: true, items: (state.items || []).length, path: filePath };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

module.exports = { renderPdfHtml, exportPdf };
