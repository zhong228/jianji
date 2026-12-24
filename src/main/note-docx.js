'use strict';

/** Convert a rich note HTML document into a formatted OOXML .docx buffer.
 *  Uses only Node built-ins plus the project's existing zip/media helpers. */

const { writeZip } = require('./docx-zip');
const { decodeDataUrl, extForMime, imageSize, displaySize, pxToEmu } = require('./media-utils');

const BLOCK_TAGS = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'hr',
  'ul', 'ol', 'li', 'table', 'tr', 'td', 'th', 'figure', 'figcaption',
  'section', 'article', 'header', 'footer', 'br'
]);

function escapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeEntities(value) {
  return String(value == null ? '' : value)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n) || 32))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16) || 32));
}

function parseAttrs(raw) {
  const attrs = {};
  const re = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let m;
  while ((m = re.exec(raw || ''))) {
    attrs[m[1].toLowerCase()] = decodeEntities(m[2] || m[3] || m[4] || '');
  }
  return attrs;
}

function parseStyle(style) {
  const out = {};
  for (const piece of String(style || '').split(';')) {
    const idx = piece.indexOf(':');
    if (idx < 0) continue;
    out[piece.slice(0, idx).trim().toLowerCase()] = piece.slice(idx + 1).trim().toLowerCase();
  }
  return out;
}

function cssColorToHex(value) {
  const text = String(value || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.slice(1).toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(text)) {
    return text.slice(1).split('').map((c) => c + c).join('').toUpperCase();
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(text);
  if (rgb) {
    return [rgb[1], rgb[2], rgb[3]]
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0'))
      .join('').toUpperCase();
  }
  return null;
}

function fontSizeToHalfPoints(value) {
  const px = /^([\d.]+)px$/i.exec(String(value || ''));
  const pt = /^([\d.]+)pt$/i.exec(String(value || ''));
  if (px) return Math.max(14, Math.min(96, Math.round(Number(px[1]) * 0.75 * 2)));
  if (pt) return Math.max(14, Math.min(96, Math.round(Number(pt[1]) * 2)));
  return null;
}

function tokenize(html) {
  const tokens = [];
  const re = /<!--[\s\S]*?-->|<[^>]+>|[^<]+/g;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const text = m[0];
    if (text.startsWith('<!--')) continue;
    if (text.startsWith('<')) {
      const closing = /^<\//.test(text);
      const selfClosing = /\/>$/.test(text) || /^<(?:img|br|hr|input|source|wbr|col|area|meta|link)\b/i.test(text);
      const inside = text.replace(/^<\/?/, '').replace(/\/?>$/, '');
      const nameMatch = /^([a-zA-Z][\w:-]*)/.exec(inside);
      if (!nameMatch) continue;
      tokens.push({
        type: closing ? 'close' : (selfClosing ? 'self' : 'open'),
        name: nameMatch[1].toLowerCase(),
        attrs: parseAttrs(inside.slice(nameMatch[1].length))
      });
    } else {
      tokens.push({ type: 'text', text: decodeEntities(text) });
    }
  }
  return tokens;
}

function runProperties(stack) {
  const props = [];
  let bold = false;
  let italic = false;
  let underline = false;
  let strike = false;
  let color = null;
  let highlight = null;
  let size = null;
  let font = null;
  let sub = false;
  let sup = false;
  for (const frame of stack) {
    const name = frame.name;
    if (name === 'b' || name === 'strong') bold = true;
    if (name === 'i' || name === 'em') italic = true;
    if (name === 'u' || name === 'ins') underline = true;
    if (name === 's' || name === 'del' || name === 'strike') strike = true;
    if (name === 'sub') sub = true;
    if (name === 'sup') sup = true;
    if (name === 'code') font = 'Consolas';
    const style = frame.style;
    if (style['font-weight'] === 'bold' || Number(style['font-weight']) >= 600) bold = true;
    if (style['font-style'] === 'italic') italic = true;
    if (style['text-decoration-line'] === 'underline' || style['text-decoration'] === 'underline') underline = true;
    if (style['text-decoration-line'] === 'line-through' || style['text-decoration'] === 'line-through') strike = true;
    if (style.color) color = cssColorToHex(style.color) || color;
    if (style['background-color'] && style['background-color'] !== 'transparent') {
      highlight = cssColorToHex(style['background-color']) || highlight;
    }
    if (style['font-size']) size = fontSizeToHalfPoints(style['font-size']) || size;
    if (style['font-family']) font = String(style['font-family']).split(',')[0].replace(/["']/g, '').trim() || font;
  }
  if (bold) props.push('<w:b/>');
  if (italic) props.push('<w:i/>');
  if (underline) props.push('<w:u w:val="single"/>');
  if (strike) props.push('<w:strike/>');
  if (sub) props.push('<w:vertAlign w:val="subscript"/>');
  if (sup) props.push('<w:vertAlign w:val="superscript"/>');
  if (color) props.push(`<w:color w:val="${color}"/>`);
  if (highlight) props.push(`<w:shd w:val="clear" w:fill="${highlight}"/>`);
  if (size) props.push(`<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`);
  if (font) props.push(`<w:rFonts w:ascii="${escapeXml(font)}" w:hAnsi="${escapeXml(font)}" w:eastAsia="微软雅黑"/>`);
  return props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
}

function textRun(text, stack) {
  if (!text) return '';
  return `<w:r>${runProperties(stack)}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function drawingRun(rid, docId, widthPx, heightPx, name) {
  const shown = displaySize({ width: widthPx, height: heightPx }, 520, 620);
  const cx = pxToEmu(shown.width);
  const cy = pxToEmu(shown.height);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${docId}" name="${escapeXml(name || '图片')}"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="${docId}" name="${escapeXml(name || '图片')}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
    `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

function htmlToDocx(options) {
  const opts = options || {};
  const title = String(opts.title || '无标题笔记').trim() || '无标题笔记';
  const tags = Array.isArray(opts.tags) ? opts.tags : String(opts.tags || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  const html = String(opts.html || '<p></p>');
  const tokens = tokenize(html);

  const paragraphs = [];
  const tables = [];
  const mediaEntries = [];
  const relEntries = [];
  const extSet = new Set();

  let stack = [];
  let current = null;
  let table = null;
  let row = null;
  let cell = null;
  let listLevels = [];
  let imageIndex = 0;
  let docId = 1;

  function newParagraph() {
    return { pPr: [], runs: [] };
  }
  function flush() {
    if (cell) {
      cell.push(current);
      current = null;
      return;
    }
    if (current && (current.runs.length || current.pPr.length)) paragraphs.push(current);
    current = null;
  }
  function ensureParagraph() {
    if (!current) current = newParagraph();
    return current;
  }
  function pushRun(runXml) {
    if (!runXml) return;
    if (cell) {
      ensureParagraph();
      current.runs.push(runXml);
      return;
    }
    ensureParagraph().runs.push(runXml);
  }
  function listStyle() {
    const top = listLevels[listLevels.length - 1];
    if (!top) return null;
    if (top.type === 'task') {
      top.count += 1;
      return { prefix: top.checked ? '☑ ' : '☐ ', indent: 360 * listLevels.length };
    }
    if (top.type === 'ol') {
      top.count += 1;
      return { prefix: `${top.count}. `, indent: 360 * listLevels.length };
    }
    return { prefix: '• ', indent: 360 * listLevels.length };
  }

  for (const token of tokens) {
    const name = token.type === 'text' ? null : token.name;
    const style = token.type === 'text' ? {} : parseStyle(token.attrs.style);
    const frame = token.type === 'text' ? null : { name, attrs: token.attrs, style };

    if (token.type === 'text') {
      if (table && !cell) continue;
      const value = token.text.replace(/\s+/g, ' ');
      if (value) pushRun(textRun(value, stack));
      continue;
    }

    if (token.type === 'close') {
      // Unwind stack to the matching open tag
      const idx = stack.map((f) => f.name).lastIndexOf(name);
      if (idx >= 0) stack.length = idx;
      if (name === 'ul' || name === 'ol') {
        if (listLevels.length) listLevels.pop();
      } else if (name === 'p' || name === 'div' || name === 'h1' || name === 'h2' || name === 'h3' ||
        name === 'h4' || name === 'h5' || name === 'h6' || name === 'blockquote' || name === 'pre' ||
        name === 'li' || name === 'figure' || name === 'figcaption' || name === 'section' || name === 'article') {
        flush();
      } else if (name === 'td' || name === 'th') {
        flush();
        if (row && cell) row.cells.push(cell);
        cell = null;
      } else if (name === 'tr') {
        if (row && table) table.rows.push(row);
        row = null;
      } else if (name === 'table') {
        if (table) tables.push(table);
        table = null;
      }
      continue;
    }

    // Open or self-closing tag
    if (token.type === 'open') stack.push(frame);

    if (name === 'br') {
      if (table && !cell) continue;
      pushRun(`<w:r>${runProperties(stack)}<w:br/></w:r>`);
      continue;
    }

    if (name === 'img') {
      const decoded = decodeDataUrl(token.attrs.src);
      if (decoded) {
        const ext = extForMime(decoded.mime);
        const rid = `rIdImg${++imageIndex}`;
        extSet.add(ext);
        relEntries.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${imageIndex}.${ext}"/>`);
        mediaEntries.push({ name: `word/media/image${imageIndex}.${ext}`, data: decoded.buffer });
        const size = imageSize(decoded.buffer) || { width: 400, height: 300 };
        const widthAttr = parseFloat(token.attrs.width || style.width || '0');
        const heightAttr = parseFloat(token.attrs.height || style.height || '0');
        pushRun(drawingRun(rid, docId++, widthAttr || size.width, heightAttr || size.height, token.attrs.alt || '图片'));
      }
      continue;
    }

    if (name === 'video') {
      const src = String(token.attrs.src || '');
      const fileName = /^jianji-video:\/\/local\//.test(src)
        ? decodeURIComponent(src.slice('jianji-video://local/'.length)).split(/[\\/]/).pop()
        : (token.attrs['data-video-name'] || '视频');
      pushRun(textRun(`【视频：${fileName || '视频'}】`, stack));
      continue;
    }

    if (name === 'hr') {
      flush();
      paragraphs.push({ pPr: ['<w:pBdr><w:bottom w:val="single" w:sz="6" w:color="D8D0CB"/></w:pBdr>'], runs: [] });
      continue;
    }

    if (name === 'table') {
      flush();
      table = { rows: [] };
      continue;
    }
    if (name === 'tr' && table) {
      row = { cells: [] };
      continue;
    }
    if ((name === 'td' || name === 'th') && row) {
      cell = [];
      continue;
    }

    if (name === 'ul' || name === 'ol') {
      flush();
      listLevels.push({
        type: token.attrs['data-type'] === 'taskList' ? 'task' : name,
        count: 0,
        checked: false
      });
      continue;
    }

    if (name === 'li') {
      flush();
      const top = listLevels[listLevels.length - 1];
      if (top && top.type === 'task') top.checked = /true|1/i.test(String(token.attrs['data-checked'] || ''));
      const list = listStyle();
      current = newParagraph();
      if (list) {
        current.pPr.push(`<w:ind w:left="${list.indent}" w:hanging="360"/>`);
        current.runs.push(textRun(list.prefix, stack));
      }
      continue;
    }

    if (name === 'h1' || name === 'h2' || name === 'h3' || name === 'h4' || name === 'h5' || name === 'h6') {
      flush();
      const level = Number(name[1]);
      const sz = [36, 32, 28, 25, 23, 21][level - 1];
      current = newParagraph();
      current.pPr.push(`<w:spacing w:before="240" w:after="120"/>`);
      current.runs.push(`<w:r><w:rPr><w:b/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/><w:color w:val="33251F"/></w:rPr><w:t xml:space="preserve"></w:t></w:r>`);
      continue;
    }

    if (name === 'blockquote' || name === 'pre') {
      flush();
      current = newParagraph();
      current.pPr.push('<w:ind w:left="360"/><w:shd w:val="clear" w:fill="F5F2EF"/>');
      if (name === 'pre') current.pPr.push('<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/></w:rPr>');
      continue;
    }

    if (BLOCK_TAGS.has(name) && name !== 'br' && name !== 'img' && name !== 'video' && name !== 'hr') {
      flush();
      current = newParagraph();
      const align = style['text-align'];
      if (align === 'center' || align === 'right' || align === 'justify') {
        current.pPr.push(`<w:jc w:val="${align}"/>`);
      }
      if (style['margin-left'] && /^\d+px$/.test(style['margin-left'])) {
        current.pPr.push(`<w:ind w:left="${Math.round(parseFloat(style['margin-left']) * 15)}"/>`);
      }
    }
  }
  flush();
  if (table) tables.push(table);

  const titleXml = `<w:p><w:pPr><w:spacing w:after="140"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="40"/><w:szCs w:val="40"/><w:color w:val="33251F"/></w:rPr><w:t xml:space="preserve">${escapeXml(title)}</w:t></w:r></w:p>`;
  const metaText = tags.length ? `标签：${tags.join('、')}` : '';
  const metaXml = metaText
    ? `<w:p><w:pPr><w:spacing w:after="240"/></w:pPr><w:r><w:rPr><w:color w:val="8A817A"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${escapeXml(metaText)}</w:t></w:r></w:p>`
    : '';

  const bodyXml = [];
  if (paragraphs.length) {
    bodyXml.push(...paragraphs.map((p) => {
      const pPr = p.pPr.length ? `<w:pPr>${p.pPr.join('')}</w:pPr>` : '';
      return `<w:p>${pPr}${p.runs.join('') || '<w:r><w:t></w:t></w:r>'}</w:p>`;
    }));
  }
  for (const tbl of tables) {
    const trs = tbl.rows.map((r) => `<w:tr>${r.cells.map((c) => {
      const inner = c.length ? c.map((p) => `<w:p>${p.pPr.length ? `<w:pPr>${p.pPr.join('')}</w:pPr>` : ''}${p.runs.join('')}</w:p>`).join('')
        : '<w:p><w:r><w:t></w:t></w:r></w:p>';
      return `<w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/></w:tcPr>${inner}</w:tc>`;
    }).join('')}</w:tr>`).join('');
    bodyXml.push(`<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>` +
      ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
        .map((side) => `<w:${side} w:val="single" w:sz="4" w:color="D8D0CB"/>`).join('') +
      `</w:tblBorders></w:tblPr>${trs}</w:tbl>`);
  }
  if (!bodyXml.length) bodyXml.push('<w:p><w:r><w:t></w:t></w:r></w:p>');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<w:body>${titleXml}${metaXml}${bodyXml.join('')}` +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
    `<w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="720" w:footer="720" w:gutter="0"/>` +
    `</w:sectPr></w:body></w:document>`;

  const imageDefaults = Array.from(extSet)
    .map((ext) => `<Default Extension="${ext}" ContentType="image/${ext === 'jpg' ? 'jpeg' : ext}"/>`).join('');
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>${imageDefaults}` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `</Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;
  const entries = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'word/document.xml', data: documentXml },
    ...mediaEntries
  ];
  if (relEntries.length) {
    entries.push({
      name: 'word/_rels/document.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relEntries.join('')}</Relationships>`
    });
  }
  return writeZip(entries);
}

module.exports = { htmlToDocx };
