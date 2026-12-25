'use strict';

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'help-content.js'), 'utf8');
const match = source.match(/version:\s*'([^']+)'/);
const helpVersion = match && match[1];

if (!helpVersion) {
  console.error('FAIL  help-content.js 缺少 version');
  process.exit(1);
}
if (helpVersion !== pkg.version) {
  console.error(`FAIL  帮助中心版本 ${helpVersion} 与应用版本 ${pkg.version} 不一致`);
  process.exit(1);
}
console.log(`PASS  帮助中心版本 ${helpVersion} 与应用版本一致`);

// Umo 的 options schema 校验：onSave / onFileUpload 必须是 async function，
// onFileDelete 必须是普通 function（不接受 AsyncFunction）。写错会导致 Umo 启动失败、编辑器空白。
const umoSource = fs.readFileSync(path.join(root, 'src', 'renderer', 'umo-src.js'), 'utf8');
for (const [name, mustBeAsync] of [['onSave', true], ['onFileUpload', true], ['onFileDelete', false]]) {
  const m = umoSource.match(new RegExp(`^\\s*(async\\s+)?${name}\\s*\\(`, 'm'));
  const isAsync = !!(m && m[1]);
  if (!m || isAsync !== mustBeAsync) {
    console.error(`FAIL  umo-src.js ${name} 必须为${mustBeAsync ? ' async ' : '普通'}函数`);
    process.exit(1);
  }
}
console.log('PASS  Umo 回调签名校验（onSave / onFileUpload 异步，onFileDelete 普通函数）');
