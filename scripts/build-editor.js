'use strict';
const esbuild = require('esbuild');
const path = require('path');

const root = path.resolve(__dirname, '..');
esbuild.buildSync({
  entryPoints: [path.join(root, 'src/renderer/note-editor-src.js')],
  bundle: true,
  outfile: path.join(root, 'src/renderer/note-editor.bundle.js'),
  format: 'iife',
  globalName: 'JianjiNoteEditorBundle',
  platform: 'browser',
  target: ['chrome120'],
  minify: true,
  logLevel: 'info'
});
console.log('note-editor.bundle.js built');

esbuild.buildSync({
  entryPoints: [path.join(root, 'src/renderer/umo-src.js')],
  bundle: true,
  outfile: path.join(root, 'src/renderer/umo-bundle.js'),
  format: 'iife',
  platform: 'browser',
  target: ['chrome120'],
  minify: true,
  loader: { '.css': 'css' },
  logLevel: 'info'
});
console.log('umo-bundle.js built');
