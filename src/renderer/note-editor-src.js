import { Editor, Node, Extension, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextStyle from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import FontFamily from '@tiptap/extension-font-family';
import TextAlign from '@tiptap/extension-text-align';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';

const NOTE_FONT_SIZES = [10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48];

function escapeAttr(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* 块级缩进：margin-left 24px/级（对标 Quill indent 与 Word 缩进） */
const NoteIndent = Extension.create({
  name: 'noteIndent',
  addGlobalAttributes() {
    return [{
      types: ['paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'taskItem'],
      attributes: {
        indent: {
          default: 0,
          parseHTML: (element) => {
            const ml = parseInt(element.style.marginLeft, 10) || 0;
            return Math.round(ml / 24);
          },
          renderHTML: (attributes) => attributes.indent ? { style: `margin-left: ${attributes.indent * 24}px` } : {}
        }
      }
    }];
  },
  addCommands() {
    return {
      indentBlock: () => ({ commands }) => commands.updateAttributes(this.type || 'paragraph', { indent: 1 }),
      noteIndent: () => ({ state, tr, dispatch }) => {
        const { $from } = state.selection;
        const node = $from.node($from.depth);
        const type = node && node.type;
        if (!type || !type.spec.attrs || !type.spec.attrs.indent) return false;
        if (dispatch) {
          const current = node.attrs.indent || 0;
          tr.setNodeMarkup($from.before($from.depth), undefined, { ...node.attrs, indent: Math.min(10, current + 1) });
          dispatch(tr);
        }
        return true;
      },
      noteOutdent: () => ({ state, tr, dispatch }) => {
        const { $from } = state.selection;
        const node = $from.node($from.depth);
        const type = node && node.type;
        if (!type || !type.spec.attrs || !type.spec.attrs.indent) return false;
        if (dispatch) {
          const current = node.attrs.indent || 0;
          if (current <= 0) return false;
          tr.setNodeMarkup($from.before($from.depth), undefined, { ...node.attrs, indent: current - 1 });
          dispatch(tr);
        }
        return true;
      }
    };
  }
});

/* 图片节点：兼容现有 <span class="note-image-wrap"><img ...></span> 与纯 <img> */
const NoteImage = Node.create({
  name: 'noteImage',
  group: 'inline',
  inline: true,
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      src: { default: null, parseHTML: (el) => {
        const img = el.tagName === 'IMG' ? el : el.querySelector('img');
        return img ? img.getAttribute('src') : null;
      } },
      alt: { default: '', parseHTML: (el) => {
        const img = el.tagName === 'IMG' ? el : el.querySelector('img');
        return img ? (img.getAttribute('alt') || '') : '';
      } },
      width: { default: '', parseHTML: (el) => el.getAttribute('data-width') || '' },
      wrap: { default: 'inline', parseHTML: (el) => el.getAttribute('data-wrap') || 'inline' },
      rotate: { default: 0, parseHTML: (el) => Number(el.getAttribute('data-rotate')) || 0 },
      layer: { default: '', parseHTML: (el) => el.getAttribute('data-layer') || '' },
      align: { default: '', parseHTML: (el) => el.getAttribute('data-align') || '' },
      crop: { default: '', parseHTML: (el) => el.getAttribute('data-crop') || '' },
      opacity: { default: 100, parseHTML: (el) => {
        const img = el.tagName === 'IMG' ? el : el.querySelector('img');
        const raw = parseFloat((img && img.style.opacity) || '1');
        return Number.isFinite(raw) ? Math.round(raw * 100) : 100;
      } },
      borderWidth: { default: 0, parseHTML: (el) => {
        const img = el.tagName === 'IMG' ? el : el.querySelector('img');
        const m = /(\d+(?:\.\d+)?)px/.exec((img && img.style.border) || '');
        return m ? Number(m[1]) : 0;
      } },
      borderColor: { default: '#c8462f', parseHTML: (el) => {
        const img = el.tagName === 'IMG' ? el : el.querySelector('img');
        return (img && img.style.borderColor) || el.getAttribute('data-border-color') || '#c8462f';
      } },
      shadow: { default: false, parseHTML: (el) => {
        const img = el.tagName === 'IMG' ? el : el.querySelector('img');
        return !!(img && img.style.boxShadow) || el.getAttribute('data-shadow') === '1';
      } },
      lockRatio: { default: true, parseHTML: (el) => el.getAttribute('data-lock-ratio') !== '0' },
      dataPath: { default: '', parseHTML: (el) => el.getAttribute('data-path') || '' }
    };
  },
  parseHTML() {
    return [{ tag: 'span.note-image-wrap' }, { tag: 'img[src]' }];
  },
  renderHTML({ node }) {
    const a = node.attrs;
    const wrapAttrs = {
      class: 'note-image-wrap',
      'data-wrap': a.wrap || 'inline',
      'data-width': a.width || '',
      'data-rotate': a.rotate || 0,
      'data-layer': a.layer || '',
      'data-align': a.align || '',
      'data-crop': a.crop || '',
      'data-shadow': a.shadow ? '1' : '0',
      'data-border-color': a.borderColor || '#c8462f',
      'data-lock-ratio': a.lockRatio === false ? '0' : '1',
      'data-path': a.dataPath || ''
    };
    const imgAttrs = { src: a.src, alt: a.alt || '' };
    const styles = [];
    if (a.width) styles.push(`width:${Number(a.width) || parseInt(a.width, 10) || a.width}px`);
    if (a.rotate) styles.push(`transform:rotate(${a.rotate}deg)`);
    if (Number(a.opacity) < 100) styles.push(`opacity:${Number(a.opacity) / 100}`);
    if (Number(a.borderWidth) > 0) styles.push(`border:${Number(a.borderWidth)}px solid ${a.borderColor || '#c8462f'}`);
    if (a.shadow) styles.push('box-shadow:0 10px 28px rgba(60,42,34,.22)');
    if (styles.length) imgAttrs.style = styles.join(';');
    return ['span', wrapAttrs, ['img', imgAttrs]];
  },
  addNodeView() {
    return ({ node, updateAttributes, editor }) => {
      const a = node.attrs;
      const wrap = document.createElement('span');
      wrap.className = 'note-image-wrap';
      wrap.contentEditable = 'false';
      const img = document.createElement('img');
      img.src = a.src || '';
      img.alt = a.alt || '';
      wrap.appendChild(img);
      ['se', 'e', 's'].forEach((dir) => {
        const h = document.createElement('span');
        h.className = 'note-resize-handle';
        h.dataset.handle = dir;
        h.title = '拖动调整图片大小';
        wrap.appendChild(h);
      });
      const apply = (attrs) => {
        const next = { ...node.attrs, ...attrs };
        wrap.dataset.wrap = next.wrap || 'inline';
        wrap.dataset.width = next.width || '';
        wrap.dataset.rotate = String(next.rotate || 0);
        wrap.dataset.layer = next.layer || '';
        wrap.dataset.align = next.align || '';
        wrap.dataset.crop = next.crop || '';
        wrap.dataset.shadow = next.shadow ? '1' : '0';
        wrap.dataset.borderColor = next.borderColor || '#c8462f';
        wrap.dataset.lockRatio = next.lockRatio === false ? '0' : '1';
        wrap.dataset.path = next.dataPath || '';
        img.src = next.src || '';
        img.alt = next.alt || '';
        img.style.width = next.width ? `${Number(next.width) || parseInt(next.width, 10) || next.width}px` : '';
        img.style.transform = next.rotate ? `rotate(${next.rotate}deg)` : '';
        img.style.opacity = Number(next.opacity) < 100 ? String(Number(next.opacity) / 100) : '';
        img.style.border = Number(next.borderWidth) > 0 ? `${Number(next.borderWidth)}px solid ${next.borderColor || '#c8462f'}` : '';
        img.style.boxShadow = next.shadow ? '0 10px 28px rgba(60,42,34,.22)' : '';
      };
      apply({});
      wrap.addEventListener('mousedown', (event) => {
        const handle = event.target.closest('.note-resize-handle');
        if (!handle) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = img.getBoundingClientRect();
        const sx = event.clientX;
        const sy = event.clientY;
        const sw = rect.width || 240;
        const sh = rect.height || 160;
        const ratio = sw / Math.max(1, sh);
        const dir = handle.dataset.handle;
        const onMove = (e) => {
          const dx = e.clientX - sx;
          const dy = e.clientY - sy;
          let w = sw;
          if (dir === 'e') w = sw + dx;
          else if (dir === 's') w = sw + dy * ratio;
          else w = Math.abs(dx) >= Math.abs(dy * ratio) ? sw + dx : sw + dy * ratio;
          w = Math.max(60, Math.min(1600, Math.round(w)));
          img.style.width = `${w}px`;
          img.style.height = 'auto';
        };
        const onUp = () => {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          updateAttributes({ width: `${Math.round(img.getBoundingClientRect().width)}` });
          if (window.JianjiNoteEditor && window.JianjiNoteEditor.refreshImageTools) {
            window.JianjiNoteEditor.refreshImageTools(editor);
          }
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
      return {
        dom: wrap,
        update(updatedNode) {
          if (updatedNode.type.name !== 'noteImage') return false;
          apply(updatedNode.attrs);
          return true;
        },
        stopEvent: (event) => !!event.target.closest('.note-resize-handle')
      };
    };
  }
});

/* 视频节点：兼容 <span class="note-video-wrap"><video ...></span> 与纯 <video> */
const NoteVideo = Node.create({
  name: 'noteVideo',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  addAttributes() {
    return {
      src: { default: null, parseHTML: (el) => {
        const v = el.tagName === 'VIDEO' ? el : el.querySelector('video');
        return v ? v.getAttribute('src') : null;
      } },
      path: { default: '', parseHTML: (el) => el.getAttribute('data-video-path') || '' },
      name: { default: '视频', parseHTML: (el) => el.getAttribute('data-video-name') || '视频' },
      mime: { default: 'video/mp4', parseHTML: (el) => el.getAttribute('data-video-mime') || 'video/mp4' },
      width: { default: 480, parseHTML: (el) => {
        const v = el.tagName === 'VIDEO' ? el : el.querySelector('video');
        return parseInt((v && v.style.width) || el.getAttribute('data-width'), 10) || 480;
      } }
    };
  },
  parseHTML() {
    return [{ tag: 'span.note-video-wrap' }, { tag: 'video[src]' }];
  },
  renderHTML({ node }) {
    const a = node.attrs;
    return ['span', { class: 'note-video-wrap' }, ['video', {
      src: a.src,
      controls: '',
      playsinline: '',
      preload: 'metadata',
      'data-video-path': a.path || '',
      'data-video-name': a.name || '视频',
      'data-video-mime': a.mime || 'video/mp4',
      style: `width:${a.width || 480}px;max-width:none`
    }]];
  },
  addNodeView() {
    return ({ node, updateAttributes, editor }) => {
      const a = node.attrs;
      const wrap = document.createElement('span');
      wrap.className = 'note-video-wrap';
      wrap.contentEditable = 'false';
      const video = document.createElement('video');
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.setAttribute('data-video-path', a.path || '');
      video.setAttribute('data-video-name', a.name || '视频');
      video.setAttribute('data-video-mime', a.mime || 'video/mp4');
      video.style.width = `${a.width || 480}px`;
      video.style.maxWidth = 'none';
      video.src = a.src || '';
      wrap.appendChild(video);
      ['se', 'e', 's'].forEach((dir) => {
        const h = document.createElement('span');
        h.className = 'note-resize-handle';
        h.dataset.handle = dir;
        h.title = '拖动调整视频大小';
        wrap.appendChild(h);
      });
      wrap.addEventListener('mousedown', (event) => {
        const handle = event.target.closest('.note-resize-handle');
        if (!handle) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = video.getBoundingClientRect();
        const sx = event.clientX;
        const sy = event.clientY;
        const sw = rect.width || 480;
        const sh = rect.height || 270;
        const ratio = sw / Math.max(1, sh);
        const dir = handle.dataset.handle;
        const onMove = (e) => {
          const dx = e.clientX - sx;
          const dy = e.clientY - sy;
          let w = sw;
          if (dir === 'e') w = sw + dx;
          else if (dir === 's') w = sw + dy * ratio;
          else w = Math.abs(dx) >= Math.abs(dy * ratio) ? sw + dx : sw + dy * ratio;
          w = Math.max(160, Math.min(1600, Math.round(w)));
          video.style.width = `${w}px`;
          video.style.height = 'auto';
        };
        const onUp = () => {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          updateAttributes({ width: Math.round(video.getBoundingClientRect().width) });
          if (window.JianjiNoteEditor && window.JianjiNoteEditor.refreshVideoTools) {
            window.JianjiNoteEditor.refreshVideoTools(editor);
          }
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
      return {
        dom: wrap,
        update(updatedNode) {
          if (updatedNode.type.name !== 'noteVideo') return false;
          const n = updatedNode.attrs;
          video.src = n.src || '';
          video.style.width = `${n.width || 480}px`;
          video.setAttribute('data-video-path', n.path || '');
          video.setAttribute('data-video-name', n.name || '视频');
          video.setAttribute('data-video-mime', n.mime || 'video/mp4');
          return true;
        }
      };
    };
  }
});

const NoteFontSize = Extension.create({
  name: 'noteFontSize',
  addGlobalAttributes() {
    return [{
      types: ['textStyle'],
      attributes: {
        fontSize: {
          default: null,
          parseHTML: (element) => element.style.fontSize || null,
          renderHTML: (attributes) => attributes.fontSize ? { style: `font-size: ${attributes.fontSize}` } : {}
        }
      }
    }];
  },
  addCommands() {
    return {
      setFontSize: (size) => ({ chain }) => chain().setMark('textStyle', { fontSize: String(size) }).run(),
      unsetFontSize: () => ({ chain }) => chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run()
    };
  }
});

function buildExtensions() {
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
    Underline,
    TextStyle,
    Color,
    Highlight.configure({ multicolor: true }),
    FontFamily,
    NoteFontSize,
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Subscript,
    Superscript,
    Table.configure({ resizable: true }),
    TableRow,
    TableHeader,
    TableCell,
    TaskList,
    TaskItem.configure({ nested: true }),
    Link.configure({ openOnClick: false, autolink: false }),
    Placeholder.configure({ placeholder: '开始记录…' }),
    NoteIndent,
    NoteImage,
    NoteVideo
  ];
}

function getNoteAttrs(editor, type) {
  const { state } = editor;
  const { from, $from } = state.selection;
  const node = state.doc.nodeAt(from);
  if (node && node.type.name === type) return { node, pos: from };
  for (let d = $from.depth; d > 0; d--) {
    const parent = $from.node(d);
    let offset = $from.start(d);
    let found = null;
    parent.forEach((child) => {
      if (!found && child.type.name === type) found = { node: child, pos: offset };
      offset += child.nodeSize;
    });
    if (found) return found;
  }
  return null;
}

function runCommand(editor, command, value) {
  if (!editor) return;
  const c = editor.chain().focus();
  switch (command) {
    case 'undo': return c.undo().run();
    case 'redo': return c.redo().run();
    case 'bold': return c.toggleBold().run();
    case 'italic': return c.toggleItalic().run();
    case 'underline': return c.toggleUnderline().run();
    case 'strikeThrough': return c.toggleStrike().run();
    case 'hiliteColor': return c.toggleHighlight({ color: value || '#fff2a8' }).run();
    case 'foreColor': return value ? c.setColor(value).run() : c.unsetColor().run();
    case 'fontName': return value ? c.setFontFamily(value).run() : c.unsetFontFamily().run();
    case 'fontSize': {
      const raw = String(value || '');
      const px = /^\d+$/.test(raw) ? `${raw}px` : raw;
      return px ? c.setFontSize(px).run() : c.unsetFontSize().run();
    }
    case 'fontSizeUp':
    case 'fontSizeDown': {
      const cur = parseInt(editor.getAttributes('textStyle').fontSize, 10) || 14;
      const idx = NOTE_FONT_SIZES.indexOf(cur);
      const nextIdx = command === 'fontSizeUp'
        ? Math.min(NOTE_FONT_SIZES.length - 1, idx < 0 ? 3 : idx + 1)
        : Math.max(0, idx < 0 ? 2 : idx - 1);
      const size = NOTE_FONT_SIZES[nextIdx];
      const sizeSelect = document.querySelector('#note-font-size');
      if (sizeSelect) sizeSelect.value = String(size);
      return c.setFontSize(`${size}px`).run();
    }
    case 'formatBlock':
      if (value === 'blockquote' || value === '<blockquote>') return c.toggleBlockquote().run();
      if (value === 'pre' || value === '<pre>') return c.toggleCodeBlock().run();
      if (value === 'h1' || value === '<h1>') return c.toggleHeading({ level: 1 }).run();
      if (value === 'h2' || value === '<h2>') return c.toggleHeading({ level: 2 }).run();
      if (value === 'h3' || value === '<h3>') return c.toggleHeading({ level: 3 }).run();
      return c.setParagraph().run();
    case 'insertUnorderedList': return c.toggleBulletList().run();
    case 'insertOrderedList': return c.toggleOrderedList().run();
    case 'checklist': return c.toggleTaskList().run();
    case 'justifyLeft': return c.setTextAlign('left').run();
    case 'justifyCenter': return c.setTextAlign('center').run();
    case 'justifyRight': return c.setTextAlign('right').run();
    case 'subscript': return c.toggleSubscript().run();
    case 'superscript': return c.toggleSuperscript().run();
    case 'removeFormat': return c.unsetAllMarks().clearNodes().run();
    case 'indent': return c.noteIndent().run();
    case 'outdent': return c.noteOutdent().run();
    case 'insertTable': return c.insertTable({ rows: 3, cols: 3, withHeaderRow: false }).run();
    case 'horizontalRule': return c.setHorizontalRule().run();
    case 'insertLink': return value ? c.setLink({ href: value }).run() : c.unsetLink().run();
    default: return false;
  }
}

function createNoteEditor(options) {
  const opts = options || {};
  const editor = new Editor({
    element: opts.element,
    extensions: buildExtensions(),
    content: opts.content || '<p></p>',
    editorProps: { attributes: { class: 'note-body-prosemirror' } },
    onUpdate: opts.onUpdate,
    onSelectionUpdate: opts.onSelectionUpdate,
    onFocus: opts.onFocus
  });
  return {
    editor,
    getHTML: () => editor.getHTML(),
    getText: () => editor.getText(),
    setContent: (html, emitUpdate = false) => editor.commands.setContent(html || '<p></p>', emitUpdate),
    focus: () => editor.commands.focus(),
    destroy: () => editor.destroy(),
    canUndo: () => editor.can().undo(),
    canRedo: () => editor.can().redo(),
    getSelectedImage: () => getNoteAttrs(editor, 'noteImage'),
    getSelectedVideo: () => getNoteAttrs(editor, 'noteVideo'),
    insertImage: (attrs) => {
      editor.chain().focus().insertContent({ type: 'noteImage', attrs }).run();
    },
    insertVideo: (attrs) => {
      editor.chain().focus().insertContent({ type: 'noteVideo', attrs }).run();
    },
    updateImage: (attrs, pos) => {
      const found = pos != null
        ? { node: editor.state.doc.nodeAt(pos), pos }
        : getNoteAttrs(editor, 'noteImage');
      if (found && found.node && found.node.type.name === 'noteImage') {
        editor.view.dispatch(editor.state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, ...attrs }));
      }
    },
    updateVideo: (attrs, pos) => {
      const found = pos != null
        ? { node: editor.state.doc.nodeAt(pos), pos }
        : getNoteAttrs(editor, 'noteVideo');
      if (found && found.node && found.node.type.name === 'noteVideo') {
        editor.view.dispatch(editor.state.tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, ...attrs }));
      }
    },
    removeImage: () => {
      const found = getNoteAttrs(editor, 'noteImage');
      if (found) editor.chain().focus().deleteRange({ from: found.pos, to: found.pos + found.node.nodeSize }).run();
    },
    removeVideo: () => {
      const found = getNoteAttrs(editor, 'noteVideo');
      if (found) editor.chain().focus().deleteRange({ from: found.pos, to: found.pos + found.node.nodeSize }).run();
    },
    run: (command, value) => runCommand(editor, command, value)
  };
}

function showFloatingTools(api, hooks) {
  const imageTools = document.querySelector('#note-image-tools');
  const videoTools = document.querySelector('#note-video-tools');
  const editor = api && api.editor;
  const imgFound = api ? api.getSelectedImage() : null;
  const vidFound = api ? api.getSelectedVideo() : null;
  const editorHost = document.querySelector('.notes-editor');
  if (!editorHost) return;

  document.querySelectorAll('#note-body .note-image-wrap.selected, #note-body .note-video-wrap.selected')
    .forEach((n) => n.classList.remove('selected'));
  if (imageTools) {
    if (imgFound) {
      const dom = editor.view.nodeDOM(imgFound.pos);
      if (dom) dom.classList.add('selected');
      const img = imageTools.querySelector('img');
      const a = imgFound.node.attrs;
      const wrapSelect = document.querySelector('#note-image-wrap');
      const widthInput = document.querySelector('#note-image-width');
      if (wrapSelect) wrapSelect.value = a.wrap || 'inline';
      if (widthInput) widthInput.value = String(Math.round(Number(a.width) || 240));
      imageTools.classList.remove('hidden');
      const rect = dom ? dom.getBoundingClientRect() : null;
      if (rect) {
        const host = editorHost.getBoundingClientRect();
        let left = rect.left - host.left + rect.width / 2 - (imageTools.offsetWidth || 150) / 2;
        let top = rect.top - host.top - 42;
        left = Math.max(8, Math.min(left, host.width - (imageTools.offsetWidth || 150) - 8));
        top = Math.max(8, top);
        imageTools.style.left = `${left}px`;
        imageTools.style.top = `${top}px`;
      }
    } else {
      imageTools.classList.add('hidden');
    }
  }
  if (videoTools) {
    if (vidFound) {
      const dom = editor.view.nodeDOM(vidFound.pos);
      if (dom) dom.classList.add('selected');
      const widthInput = document.querySelector('#note-video-width');
      if (widthInput) widthInput.value = String(vidFound.node.attrs.width || 480);
      videoTools.classList.remove('hidden');
      const rect = dom ? dom.getBoundingClientRect() : null;
      if (rect) {
        const host = editorHost.getBoundingClientRect();
        let left = rect.left - host.left + rect.width / 2 - (videoTools.offsetWidth || 140) / 2;
        let top = rect.top - host.top - 40;
        left = Math.max(8, Math.min(left, host.width - (videoTools.offsetWidth || 140) - 8));
        top = Math.max(8, top);
        videoTools.style.left = `${left}px`;
        videoTools.style.top = `${top}px`;
      }
    } else {
      videoTools.classList.add('hidden');
    }
  }
  if (hooks && hooks.onToolbarState) hooks.onToolbarState();
}

function hideFloatingTools() {
  const imageTools = document.querySelector('#note-image-tools');
  const videoTools = document.querySelector('#note-video-tools');
  if (imageTools) imageTools.classList.add('hidden');
  if (videoTools) videoTools.classList.add('hidden');
  document.querySelectorAll('#note-body .note-image-wrap.selected, #note-body .note-video-wrap.selected')
    .forEach((n) => n.classList.remove('selected'));
}

function bindToolbar(api, hooks) {
  const h = hooks || {};
  const qs = (s) => document.querySelector(s);
  const qsa = (s) => Array.from(document.querySelectorAll(s));

  qsa('.note-word-ribbon .note-tool[data-note-cmd]').forEach((button) => {
    button.addEventListener('click', () => {
      api.run(button.dataset.noteCmd, button.dataset.value);
      if (h.onToolbarState) h.onToolbarState();
    });
  });

  const color = qs('#note-color');
  if (color) color.addEventListener('input', () => api.run('foreColor', color.value));
  const fontFamily = qs('#note-font-family');
  if (fontFamily) fontFamily.addEventListener('change', () => api.run('fontName', fontFamily.value));
  const fontSize = qs('#note-font-size');
  if (fontSize) fontSize.addEventListener('change', () => api.run('fontSize', fontSize.value));
  const blockStyle = qs('#note-block-style');
  if (blockStyle) blockStyle.addEventListener('change', () => api.run('formatBlock', blockStyle.value));
  qsa('.nwr-tab').forEach((tab) => tab.addEventListener('click', () => {
    const name = tab.dataset.nwrTab;
    qsa('.nwr-tab').forEach((t) => t.classList.toggle('active', t === tab));
    qsa('.nwr-panel').forEach((p) => p.classList.toggle('hidden', p.dataset.nwrPanel !== name));
  }));

  const linkBtn = qs('#note-link');
  if (linkBtn) linkBtn.addEventListener('click', () => {
    if (h.onLinkModal) h.onLinkModal((href, text) => {
      if (text) api.run('insertLink', href);
      else api.run('insertLink', href);
    });
  });
  const tableBtn = qs('#note-table');
  if (tableBtn) tableBtn.addEventListener('click', () => api.run('insertTable'));
  const hrBtn = qs('#note-hr');
  if (hrBtn) hrBtn.addEventListener('click', () => api.run('horizontalRule'));
  const findBtn = qs('#note-find');
  if (findBtn) findBtn.addEventListener('click', () => { if (h.onFindModal) h.onFindModal(); });

  const imageBtn = qs('#note-image');
  const imageInput = qs('#note-image-input');
  if (imageBtn && imageInput) imageBtn.addEventListener('click', () => imageInput.click());
  if (imageInput) imageInput.addEventListener('change', () => {
    const file = imageInput.files && imageInput.files[0];
    if (file && h.onInsertImage) h.onInsertImage(file);
    imageInput.value = '';
  });
  const videoBtn = qs('#note-video');
  const videoInput = qs('#note-video-input');
  if (videoBtn && videoInput) videoBtn.addEventListener('click', () => videoInput.click());
  if (videoInput) videoInput.addEventListener('change', () => {
    const file = videoInput.files && videoInput.files[0];
    if (file && h.onInsertVideo) h.onInsertVideo(file);
    videoInput.value = '';
  });
  const imageLayout = qs('#note-image-layout');
  if (imageLayout) imageLayout.addEventListener('click', () => {
    const tr = api.editor.state.tr;
    api.editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'noteImage') tr.setNodeMarkup(pos, undefined, { ...node.attrs, width: 480, align: 'center' });
    });
    api.editor.view.dispatch(tr);
    if (h.onLayoutDone) h.onLayoutDone();
  });

  // 图片悬浮工具栏：常显，点击功能或点其他地方才消失
  qsa('#note-image-tools [data-image-align]').forEach((button) => {
    button.addEventListener('click', () => {
      api.updateImage({ align: button.dataset.imageAlign });
      hideFloatingTools();
    });
  });
  const wrapSelect = qs('#note-image-wrap');
  if (wrapSelect) wrapSelect.addEventListener('change', () => {
    api.updateImage({ wrap: wrapSelect.value });
    hideFloatingTools();
  });
  const widthInput = qs('#note-image-width');
  if (widthInput) widthInput.addEventListener('change', () => {
    api.updateImage({ width: Number(widthInput.value) || 240 });
    hideFloatingTools();
  });
  qsa('#note-image-tools [data-image-rotate]').forEach((button) => {
    button.addEventListener('click', () => {
      const found = api.getSelectedImage();
      if (found) api.updateImage({ rotate: ((found.node.attrs.rotate || 0) + Number(button.dataset.imageRotate || 0) + 360) % 360 });
      hideFloatingTools();
    });
  });
  qsa('#note-image-tools [data-image-layer]').forEach((button) => {
    button.addEventListener('click', () => {
      api.updateImage({ layer: button.dataset.imageLayer });
      hideFloatingTools();
    });
  });
  const imageReplace = qs('#note-image-replace');
  const imageReplaceInput = qs('#note-image-replace-input');
  let replaceTargetPos = null;
  if (imageReplace && imageReplaceInput) imageReplace.addEventListener('click', () => {
    const found = api.getSelectedImage();
    replaceTargetPos = found ? found.pos : null;
    imageReplaceInput.click();
  });
  if (imageReplaceInput) imageReplaceInput.addEventListener('change', () => {
    const file = imageReplaceInput.files && imageReplaceInput.files[0];
    if (file && h.onReplaceImage) h.onReplaceImage(file, replaceTargetPos);
    imageReplaceInput.value = '';
    replaceTargetPos = null;
    hideFloatingTools();
  });
  const imageCrop = qs('#note-image-crop');
  if (imageCrop) imageCrop.addEventListener('click', () => {
    const found = api.getSelectedImage();
    if (found && h.onCropImage) h.onCropImage(found.node.attrs, found.pos);
    hideFloatingTools();
  });
  const imageMore = qs('#note-image-more');
  if (imageMore) imageMore.addEventListener('click', () => {
    const found = api.getSelectedImage();
    if (found && h.onImagePanel) h.onImagePanel(found.node.attrs, found.pos);
  });
  const imageRemove = qs('#note-image-remove');
  if (imageRemove) imageRemove.addEventListener('click', () => {
    api.removeImage();
    hideFloatingTools();
  });

  // 视频工具条
  const videoWidth = qs('#note-video-width');
  if (videoWidth) videoWidth.addEventListener('change', () => {
    api.updateVideo({ width: Math.max(160, Math.min(1600, Number(videoWidth.value) || 480)) });
    hideFloatingTools();
  });
  const videoRemove = qs('#note-video-remove');
  if (videoRemove) videoRemove.addEventListener('click', () => {
    api.removeVideo();
    hideFloatingTools();
  });

  document.addEventListener('click', (event) => {
    if (currentView !== 'notes') return;
    if (event.target.closest('#note-image-tools') || event.target.closest('#note-video-tools') ||
        event.target.closest('.note-image-wrap') || event.target.closest('.note-video-wrap')) return;
    hideFloatingTools();
  });

  const noteDoc = qs('#note-doc');
  if (noteDoc) noteDoc.addEventListener('scroll', () => showFloatingTools(api, h));

  return {
    showTools: () => showFloatingTools(api, h),
    hideTools: hideFloatingTools,
    updateToolbarState: () => {
      qsa('.note-word-ribbon .note-tool[data-note-cmd]').forEach((button) => {
        const cmd = button.dataset.noteCmd;
        const map = {
          bold: 'isActive(\'bold\')', italic: 'isActive(\'italic\')',
          underline: 'isActive(\'underline\')', strikeThrough: 'isActive(\'strike\')',
          insertUnorderedList: 'isActive(\'bulletList\')', insertOrderedList: 'isActive(\'orderedList\')',
          checklist: 'isActive(\'taskList\')', justifyLeft: 'isActive({textAlign:\'left\'})',
          justifyCenter: 'isActive({textAlign:\'center\'})', justifyRight: 'isActive({textAlign:\'right\'})',
          subscript: 'isActive(\'subscript\')', superscript: 'isActive(\'superscript\')'
        };
        const expr = map[cmd];
        if (expr) {
          let active = false;
          try { active = Function('e', `return e.${expr};`)(api.editor); } catch (_) { /* ignore */ }
          button.classList.toggle('active', !!active);
        }
      });
      const blockStyle = qs('#note-block-style');
      if (blockStyle) {
        const e = api.editor;
        blockStyle.value = e.isActive('heading', { level: 1 }) ? 'h1'
          : e.isActive('heading', { level: 2 }) ? 'h2'
          : e.isActive('heading', { level: 3 }) ? 'h3'
          : e.isActive('blockquote') ? 'blockquote'
          : e.isActive('codeBlock') ? 'pre' : 'p';
      }
      const fontSize = qs('#note-font-size');
      if (fontSize) {
        const size = String(api.editor.getAttributes('textStyle').fontSize || '').replace('px', '');
        if (size) fontSize.value = size;
      }
    }
  };
}

window.JianjiNoteEditor = {
  createNoteEditor,
  runCommand,
  bindToolbar,
  showFloatingTools,
  hideFloatingTools,
  refreshImageTools: (editor) => {
    if (window.JianjiNoteEditorInstance) {
      showFloatingTools(window.JianjiNoteEditorInstance, window.JianjiNoteEditorHooks || {});
    }
  },
  refreshVideoTools: (editor) => {
    if (window.JianjiNoteEditorInstance) {
      showFloatingTools(window.JianjiNoteEditorInstance, window.JianjiNoteEditorHooks || {});
    }
  },
  NOTE_FONT_SIZES
};
