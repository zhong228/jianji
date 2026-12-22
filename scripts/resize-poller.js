'use strict';

// Density-independent helper process for main-window edge resizing.
// It reads the real OS cursor and mouse button in physical pixels and reports
// deltas to the main process. Keeping this outside Electron's renderer/WndProc
// avoids Chromium pointer capture loss and V8 re-entrancy during resize.

const path = require('path');
const koffi = require(path.join(__dirname, '..', 'node_modules', 'koffi'));
const user32 = koffi.load('user32.dll');

const POINT = koffi.struct('POINT', { x: 'long', y: 'long' });
const GetCursorPos = user32.func('bool GetCursorPos(_Out_ POINT* lpPoint)');
const GetAsyncKeyState = user32.func('short GetAsyncKeyState(int vKey)');

const VK_LBUTTON = 0x01;
const TICK_MS = 8;

let active = false;
let origin = { x: 0, y: 0 };
let last = { dx: 0, dy: 0 };

function send(message) {
  if (process.send) process.send(message);
}

const timer = setInterval(() => {
  if (!active) return;
  const point = { x: 0, y: 0 };
  if (!GetCursorPos(point)) return;

  const pressed = (GetAsyncKeyState(VK_LBUTTON) & 0x8000) !== 0;
  if (!pressed) {
    active = false;
    send({ type: 'end' });
    return;
  }

  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  if (dx === last.dx && dy === last.dy) return;
  last = { dx, dy };
  send({ type: 'move', dx, dy });
}, TICK_MS);

process.on('message', (message) => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'begin') {
    origin = {
      x: Number(message.origin && message.origin.x) || 0,
      y: Number(message.origin && message.origin.y) || 0
    };
    last = { dx: 0, dy: 0 };
    active = true;
    return;
  }
  if (message.type === 'end') active = false;
});

process.on('disconnect', () => {
  active = false;
  clearInterval(timer);
});
