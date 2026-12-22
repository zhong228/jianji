'use strict';

const cardRoot = document.querySelector('#card');
const entry = window.reminderApi.getSeed() || {};

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeAccent(value) {
  return /^#[0-9a-f]{3,8}$/i.test(String(value || '')) ? value : '#d45345';
}

cardRoot.style.setProperty('--card-accent', safeAccent(entry.accent));
cardRoot.innerHTML = `
  <div class="notification-head">
    <img class="app-icon" src="../../build/icon.png" alt="" />
    <div class="app-meta">
      <strong>简记</strong>
      <span>${entry.type === 'todo' ? '待办到期' : '便签提醒'} · ${escapeHtml(entry.category || '提醒')}</span>
    </div>
    <button class="notif-close" data-action="dismiss" title="关闭" aria-label="关闭">×</button>
  </div>
  <div class="notification-body">
    <h3 class="card-title">${escapeHtml(entry.title || '简记提醒')}</h3>
    <p class="card-body">${escapeHtml(entry.body || '有一条提醒到期')}</p>
  </div>
  <div class="notification-actions">
    <div class="snooze-links">
      <button data-action="snooze" data-minutes="10">10 分钟</button>
      <span>·</span>
      <button data-action="snooze" data-minutes="60">1 小时</button>
      <span>·</span>
      <button data-action="snooze" data-minutes="1440">明天</button>
    </div>
    <div class="primary-actions">
      <button class="text-action" data-action="open">打开</button>
      <button class="done-action" data-action="complete">完成</button>
    </div>
  </div>`;

cardRoot.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'complete') {
    await window.reminderApi.complete(entry.cardId, entry.id);
  } else if (action === 'snooze') {
    await window.reminderApi.snooze(entry.cardId, entry.id, Number(button.dataset.minutes) || 10);
  } else if (action === 'dismiss') {
    window.reminderApi.dismiss(entry.cardId);
  } else if (action === 'open') {
    window.reminderApi.open(entry.cardId, entry.id);
  }
});
