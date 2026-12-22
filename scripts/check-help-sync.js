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
