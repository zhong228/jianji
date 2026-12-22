'use strict';

/**
 * Pure file-to-file converters between 简记 JSON backups and WPS-friendly
 * files. No app state is modified.
 *
 * - CSV: readable plain text only (no HTML/base64).
 * - XLSX: real OOXML workbook with images embedded into cells.
 * - DOCX: real OOXML document with images embedded inline.
 * Audio attachments are copied next to the export and referenced by name.
 */

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { writeZip, readZip } = require('./docx-zip');
const { decodeDataUrl, extForMime, imageSize, displaySize, pxToEmu } = require('./media-utils');
const { RICH_MARK, itemContent, blocksToRichHtml, decodeEntities } = require('./note-content');


const HEADERS = [
  '标题', '类型', '分类', '内容', '清单', '标签', '优先级',
  '提醒启用', '提醒时间', '重复', '每月日期', '完成状态',
  '周期完成记录', '置顶', '创建时间', '更新时间', '附件'
];
const CONTENT_COL = 3; // 0-based index of 内容 column
const ATTACH_COL = HEADERS.length - 1;

function csvCell(value) {
  const text = value == null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const input = String(text || '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell); cell = '';
    } else if (ch === '\n') {
      row.push(cell); cell = '';
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
    } else if (ch !== '\r') {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((value) => value !== '')) rows.push(row);
  if (!rows.length) return [];
  const header = rows[0].map((name) => name.trim());
  return rows.slice(1).map((values) => {
    const entry = {};
    header.forEach((name, index) => { entry[name] = values[index] || ''; });
    return entry;
  });
}

function escapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;').replace(/\u0000/g, '');
}

function unescapeXml(value) {
  return String(value == null ? '' : value)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function categoryNameOf(id, categories) {
  const category = (categories || []).find((entry) => entry.id === id);
  return category ? category.name : '未分类';
}

function decodeItemPayload(item) {
  if (!item || !item.payload) return { title: '', content: '', checklist: [], tags: [] };
  if (typeof item.payload === 'string') {
    return { title: '[已加密内容]', content: '', checklist: [], tags: [] };
  }
  return item.payload;
}

function attachmentLabel(item) {
  const payload = (item && item.payload && typeof item.payload === 'object') ? item.payload : {};
  const list = Array.isArray(payload.attachments) ? payload.attachments : [];
  const audios = list.filter((a) => a && a.type === 'audio' && (a.path || a.dataUrl));
  if (!audios.length) return '';
  return audios.map((a, i) => `【语音${i + 1}】${a.name || `语音${i + 1}`}`).join('\n');
}

/** Rows for export. Content is readable text; images/audio are handled separately. */
function itemRows(backup) {
  const categories = backup.categories || [];
  return (backup.items || []).map((item) => {
    const payload = decodeItemPayload(item);
    const reminder = item.reminder || {};
    const checklist = (payload.checklist || []).map((step) => `${step.done ? '[x]' : '[ ]'} ${step.text || ''}`).join('\n');
    const done = Object.values(item.cycles || {}).length > 0 || !!item.completed;
    const content = itemContent(item);
    return [
      payload.title || '未命名内容',
      item.type === 'todo' ? '待办' : '便签',
      categoryNameOf(item.categoryId, categories),
      content.plain,
      checklist,
      (payload.tags || []).join('|'),
      payload.priority === 'high' ? '高' : (payload.priority === 'low' ? '低' : '普通'),
      reminder.enabled ? '是' : '否',
      reminder.at || reminder.nextAt || '',
      reminder.repeat || 'none',
      reminder.monthDay == null ? '' : String(reminder.monthDay),
      done ? '已完成' : '未完成',
      JSON.stringify(item.cycles || {}),
      item.pinned ? '是' : '否',
      item.createdAt || '',
      item.updatedAt || '',
      attachmentLabel(item)
    ];
  });
}

function backupToCsv(backup) {
  const lines = [HEADERS.map(csvCell).join(',')];
  for (const row of itemRows(backup)) lines.push(row.map(csvCell).join(','));
  return `\uFEFF${lines.join('\r\n')}`;
}

/* ------------------------------------------------------------------ *
 * Shared asset collection (images + audio) for xlsx / docx export
 * ------------------------------------------------------------------ */

/**
 * @param {object} backup
 * @param {string|null} assetDir  directory to copy audio files into; null = skip copies
 * @returns {{ rows: string[][], assets: Array, audios: Array }}
 */
function collectExportAssets(backup, assetDir) {
  const categories = backup.categories || [];
  const rows = [];
  const assets = [];
  const audios = [];
  for (const item of (backup.items || [])) {
    const payload = decodeItemPayload(item);
    const reminder = item.reminder || {};
    const checklist = (payload.checklist || []).map((step) => `${step.done ? '[x]' : '[ ]'} ${step.text || ''}`).join('\n');
    const done = Object.values(item.cycles || {}).length > 0 || !!item.completed;
    const content = itemContent(item);
    const rowImages = [];
    for (const image of content.images) {
      const decoded = decodeDataUrl(image.dataUrl);
      if (!decoded) continue;
      const size = imageSize(decoded.buffer);
      const asset = {
        id: assets.length + 1,
        name: image.name || `图片${assets.length + 1}`,
        mime: decoded.mime,
        ext: extForMime(decoded.mime),
        buffer: decoded.buffer,
        size: size || { width: 480, height: 320 },
        row: rows.length + 1 // 0-based data row index; +1 for header
      };
      assets.push(asset);
      rowImages.push(asset);
    }
    const audioLabels = [];
    const audioLinks = [];
    for (const audio of content.audios) {
      let storedName = audio.name || `语音${audios.length + 1}`;
      if (!path.extname(storedName)) {
        storedName += (audio.mime && audio.mime.includes('mp4')) ? '.m4a' : '.webm';
      }
      if (assetDir) {
        try {
          if (audio.path && fs.existsSync(audio.path)) {
            const ext = path.extname(audio.path) || path.extname(storedName) || '.webm';
            storedName = `语音${audios.length + 1}${ext}`;
            fs.copyFileSync(audio.path, path.join(assetDir, storedName));
          } else if (audio.dataUrl) {
            const decoded = decodeDataUrl(audio.dataUrl);
            if (decoded) {
              const mime = String(decoded.mime || audio.mime || '').toLowerCase();
              let ext = path.extname(storedName) || '.webm';
              if (/mp4|mpeg|aac/.test(mime)) ext = '.m4a';
              else if (/wav/.test(mime)) ext = '.wav';
              else if (/ogg/.test(mime)) ext = '.ogg';
              else if (/webm/.test(mime)) ext = '.webm';
              storedName = `语音${audios.length + 1}${ext}`;
              fs.writeFileSync(path.join(assetDir, storedName), decoded.buffer);
            }
          }
        } catch (_) { /* keep the original name when copy fails */ }
      }
      audios.push({ name: storedName, original: audio.path || '', mime: audio.mime });
      audioLinks.push({ name: storedName, label: `【语音】${storedName}` });
      audioLabels.push(`【语音】${storedName}`);
    }
    rows.push({
      cells: [
        payload.title || '未命名内容',
        item.type === 'todo' ? '待办' : '便签',
        categoryNameOf(item.categoryId, categories),
        content.plain,
        checklist,
        (payload.tags || []).join('|'),
        payload.priority === 'high' ? '高' : (payload.priority === 'low' ? '低' : '普通'),
        reminder.enabled ? '是' : '否',
        reminder.at || reminder.nextAt || '',
        reminder.repeat || 'none',
        reminder.monthDay == null ? '' : String(reminder.monthDay),
        done ? '已完成' : '未完成',
        JSON.stringify(item.cycles || {}),
        item.pinned ? '是' : '否',
        item.createdAt || '',
        item.updatedAt || '',
        audioLabels.join('\n')
      ],
      images: rowImages,
      audioLinks,
      content
    });
  }
  return { rows, assets, audios };
}

function ensureAssetDir(filePath, kind) {
  const base = path.basename(filePath, path.extname(filePath));
  const dir = path.join(path.dirname(filePath), `${base}-${kind}`);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* ignore */ }
  return dir;
}

/* ------------------------------------------------------------------ *
 * XLSX export — real OOXML workbook with embedded images
 * ------------------------------------------------------------------ */

function colName(index) {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    n -= 1;
    name = String.fromCharCode(65 + (n % 26)) + name;
    n = Math.floor(n / 26);
  }
  return name;
}

function inlineCell(value, row, col, style) {
  const parts = String(value == null ? '' : value).split(/\r?\n/);
  const text = parts.join('\n');
  return `<c r="${colName(col)}${row}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function drawingXml(assets) {
  if (!assets.length) return '';
  const anchors = assets.map((asset, index) => {
    const shown = displaySize(asset.size, 260, 190);
    const cx = pxToEmu(shown.width);
    const cy = pxToEmu(shown.height);
    // Anchor to the 内容 column, on the row of its parent item.
    return `<xdr:oneCellAnchor><xdr:from><xdr:col>${CONTENT_COL}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${asset.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${index + 2}" name="${escapeXml(asset.name)}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${index + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors}</xdr:wsDr>`;
}

/** Build an .xlsx workbook with images embedded in the 内容 column. */
function backupToXlsx(backup, filePath) {
  const assetDir = ensureAssetDir(filePath, '附件');
  const { rows, assets, audios } = collectExportAssets(backup, assetDir);
  const width = HEADERS.length;
  const colWidths = [2200, 900, 1400, 6200, 2600, 1600, 1000, 1000, 1800, 1000, 1000, 1000, 1800, 800, 1800, 1800, 2400]
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.round(w / 90)}" customWidth="1"/>`).join('');
  const sheetRows = [];
  const audioHyperlinks = [];
  const audioRels = [];
  // Row 1: header
  sheetRows.push(`<row r="1" ht="26" customHeight="1">${HEADERS.map((name, col) => inlineCell(name, 1, col, 1)).join('')}</row>`);
  rows.forEach((entry, index) => {
    const rowNumber = index + 2;
    const height = entry.images.length ? 150 : 34;
    sheetRows.push(`<row r="${rowNumber}" ht="${height}" customHeight="1">${entry.cells.map((value, col) => inlineCell(value, rowNumber, col)).join('')}</row>`);
    if (entry.audioLinks && entry.audioLinks.length) {
      const first = entry.audioLinks[0];
      const rid = `rIdAudio${audioRels.length + 1}`;
      const target = pathToFileURL(path.join(assetDir, first.name)).href;
      audioRels.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(target)}" TargetMode="External"/>`);
      audioHyperlinks.push(`<hyperlink ref="${colName(ATTACH_COL)}${rowNumber}" r:id="${rid}" tooltip="点击播放语音笔记"/>`);
    }
  });
  // Shift anchor rows: assets recorded data-row index (header = 0), sheet row = index + 2
  const shiftedAssets = assets.map((asset) => ({ ...asset, row: asset.row + 1 }));
  const hyperlinkXml = audioHyperlinks.length ? `<hyperlinks>${audioHyperlinks.join('')}</hyperlinks>` : '';
  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>${colWidths}</cols><sheetData>${sheetRows.join('')}</sheetData>${hyperlinkXml}${shiftedAssets.length ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Default Extension="webp" ContentType="image/webp"/><Default Extension="bmp" ContentType="image/bmp"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${shiftedAssets.length ? '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : ''}</Types>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="简记备份" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FF33251F"/><name val="Microsoft YaHei"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>`;
  const entries = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml }
  ];
  const sheetRels = audioRels.slice();
  if (shiftedAssets.length) {
    const drawingRels = shiftedAssets.map((asset, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${index + 1}.${asset.ext}"/>`).join('');
    sheetRels.push('<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>');
    entries.push(
      { name: 'xl/drawings/drawing1.xml', data: drawingXml(shiftedAssets) },
      { name: 'xl/drawings/_rels/drawing1.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${drawingRels}</Relationships>` }
    );
    shiftedAssets.forEach((asset, index) => {
      entries.push({ name: `xl/media/image${index + 1}.${asset.ext}`, data: asset.buffer });
    });
  }
  if (sheetRels.length) {
    entries.push({ name: 'xl/worksheets/_rels/sheet1.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels.join('')}</Relationships>` });
  }
  return { buffer: writeZip(entries), assets: shiftedAssets.length, audios: audios.length, assetDir };
}

/* ------------------------------------------------------------------ *
 * DOCX export — real OOXML document with inline images
 * ------------------------------------------------------------------ */

function docxCell(parts, header) {
  const runs = parts.map((part) => {
    if (part.type === 'audio') {
      return `<w:hyperlink r:id="${part.rid}"><w:r><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr><w:t xml:space="preserve">${escapeXml(part.text)}</w:t></w:r></w:hyperlink>`;
    }
    if (part.type === 'image') {
      const rid = part.rid;
      const shown = displaySize(part.size, 300, 210);
      const cx = pxToEmu(shown.width);
      const cy = pxToEmu(shown.height);
      // Keep a readable marker beside each inline image so the image can be
      // put back into the right position when converting this document back.
      const marker = `<w:r><w:t xml:space="preserve">【图片${Math.max(1, Number(part.id || 1) - 1)}】</w:t></w:r>`;
      return `${marker}<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${part.id}" name="${escapeXml(part.name)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${part.id}" name="${escapeXml(part.name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    }
    const props = header ? '<w:rPr><w:b/><w:color w:val="33251F"/></w:rPr>' : '';
    return `<w:r>${props}<w:t xml:space="preserve">${escapeXml(part.text)}</w:t></w:r>`;
  }).join('');
  return `<w:tc><w:tcPr><w:tcW w:w="1900" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${runs}</w:p></w:tc>`;
}

function backupToDocx(backup, filePath) {
  const assetDir = ensureAssetDir(filePath, '附件');
  const { rows, assets } = collectExportAssets(backup, assetDir);
  const mediaEntries = [];
  const relEntries = [];
  rows.forEach((entry) => {
    (entry.audioLinks || []).forEach((link) => {
      link.rid = `rIdAudio${relEntries.filter((rel) => rel.includes('hyperlink')).length + 1}`;
      const target = pathToFileURL(path.join(assetDir, link.name)).href;
      relEntries.push(`<Relationship Id="${link.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(target)}" TargetMode="External"/>`);
    });
  });
  assets.forEach((asset, index) => {
    const rid = `rIdImg${index + 1}`;
    relEntries.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${index + 1}.${asset.ext}"/>`);
    mediaEntries.push({ name: `word/media/image${index + 1}.${asset.ext}`, data: asset.buffer });
  });
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:color="D8D0CB"/>`).join('');
  const headerRow = `<w:tr>${HEADERS.map((name) => docxCell([{ type: 'text', text: name }], true)).join('')}</w:tr>`;
  const bodyRows = rows.map((entry) => {
    const cells = entry.cells.map((value, col) => {
      if (col === ATTACH_COL && entry.audioLinks && entry.audioLinks.length) {
        return docxCell(entry.audioLinks.map((link) => ({ type: 'audio', rid: link.rid, text: link.label })));
      }
      if (col !== CONTENT_COL || !entry.images.length) {
        return docxCell(String(value).split(/\r?\n/).map((line) => ({ type: 'text', text: line })));
      }
      // Content cell: interleave plain text and images in order using the
      // original block sequence (text with 【图片N】 markers).
      const blocks = entry.content.blocks;
      const parts = [];
      let imageCursor = 0;
      for (const block of blocks) {
        if (block.type === 'image') {
          const asset = entry.images.find((a) => a.name === block.name) || entry.images[imageCursor];
          if (asset) {
            const index = assets.findIndex((a) => a.id === asset.id);
            parts.push({
              type: 'image',
              rid: `rIdImg${index + 1}`,
              size: asset.size,
              name: asset.name,
              id: index + 2
            });
            imageCursor += 1;
          }
        } else {
          String(block.text).split(/\r?\n/).forEach((line, lineIndex) => {
            if (lineIndex) parts.push({ type: 'text', text: '\n' });
            parts.push({ type: 'text', text: line });
          });
        }
      }
      if (!parts.length) parts.push({ type: 'text', text: String(value) });
      return docxCell(parts);
    });
    return `<w:tr>${cells.join('')}</w:tr>`;
  }).join('');
  const title = `<w:p><w:pPr><w:spacing w:after="120"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>简记备份表</w:t></w:r></w:p>`;
  const subtitle = `<w:p><w:pPr><w:spacing w:after="200"/></w:pPr><w:r><w:t>共 ${rows.length} 条内容 · 由简记转换生成</w:t></w:r></w:p>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${title}${subtitle}<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr>${headerRow}${bodyRows}</w:tbl><w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr></w:body></w:document>`;
  const imageDefaults = Array.from(new Set(assets.map((a) => a.ext)))
    .map((ext) => `<Default Extension="${ext}" ContentType="image/${ext === 'jpg' ? 'jpeg' : ext}"/>`).join('');
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${imageDefaults}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relEntries.join('')}</Relationships>`;
  const entries = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: documentXml },
    ...mediaEntries
  ];
  if (relEntries.length) entries.push({ name: 'word/_rels/document.xml.rels', data: docRels });
  return { buffer: writeZip(entries), assets: assets.length, assetDir };
}

/* ------------------------------------------------------------------ *
 * Import back to backup
 * ------------------------------------------------------------------ */

function rowsToBackup(rows, template, uid) {
  const categories = (template.categories || []).map((category) => ({ ...category }));
  const colors = ['#C8462F', '#D98E3A', '#4F8A70', '#4B6EA8', '#8B5E9C', '#6B6560'];
  const repeatMap = {
    '每月': 'monthly', '每年': 'yearly', '每周': 'weekly', '每天': 'daily',
    '农历每月': 'lunar-monthly', '农历每年': 'lunar', '不重复': 'none', none: 'none'
  };
  const items = rows.map((row, index) => {
    const name = String(row['分类'] || '').trim();
    let category = categories.find((entry) => entry.name === name);
    if (!category && name) {
      category = {
        id: uid('cat'), name, color: colors[categories.length % colors.length],
        private: false, salt: null, hash: null, createdAt: new Date().toISOString()
      };
      categories.push(category);
    }
    if (!category) category = categories[0] || { id: 'cat-default', name: '默认分类' };
    const checklist = String(row['清单'] || '').split(/\r?\n/).map((line) => {
      const match = /^\[([ xX])\]\s*(.*)$/.exec(line);
      return {
        id: uid('step'),
        text: match ? match[2] : line.trim(),
        done: match ? match[1].toLowerCase() === 'x' : false
      };
    }).filter((step) => step.text);
    const tags = String(row['标签'] || '').split(/[|,，、]/).map((tag) => tag.trim()).filter(Boolean).slice(0, 12);
    const at = String(row['提醒时间'] || '').trim();
    const repeatRaw = String(row['重复'] || 'none').trim();
    const repeat = repeatMap[repeatRaw] || repeatRaw;
    const monthRaw = String(row['每月日期'] || '').trim();
    const monthDay = monthRaw === 'last' ? 'last' : (/^\d+$/.test(monthRaw) ? Number(monthRaw) : null);
    let cycles = {};
    try { cycles = JSON.parse(String(row['周期完成记录'] || '{}')) || {}; } catch (_) { /* ignore */ }
    const done = /已完成|是|true/i.test(String(row['完成状态'] || ''));
    const enabled = /是|true|1/i.test(String(row['提醒启用'] || '')) && !!at;
    const now = new Date(Date.now() - index).toISOString();
    const contentText = String(row['内容'] || '');
    // Exported cells carry 【图片N】 markers where images belonged. Rebuild a
    // rich note with the original image data URLs inserted at those spots.
    const imageList = row.__images || [];
    const hasImages = imageList.length > 0;
    const hasMarkers = /【图片\d*】/.test(contentText) && hasImages;
    const restoreRich = hasImages;
    const attachments = [];
    for (const line of String(row['附件'] || '').split(/\r?\n/)) {
      const match = /^【语音】(.+)$/.exec(line.trim());
      if (match) attachments.push({ type: 'audio', name: match[1], path: match[1] });
    }
    let restoredContent = contentText;
    if (restoreRich) {
      // Hand-edited WPS files may keep images without our markers; append the
      // images after the text so no image is silently lost on the way back.
      const markedText = hasMarkers ? contentText
        : `${contentText}${imageList.map((_, i) => `\n【图片${i + 1}】`).join('')}`;
      const blocks = [];
      let imageCursor = 0;
      for (const piece of markedText.split(/(【图片\d*】)/)) {
        if (/^【图片\d*】$/.test(piece)) {
          const image = imageList[imageCursor];
          imageCursor += 1;
          if (image) blocks.push({ type: 'image', dataUrl: image.dataUrl, name: image.name || '图片' });
          continue;
        }
        for (const line of piece.split(/\r?\n/)) {
          if (line) blocks.push({ type: 'text', text: line });
        }
      }
      restoredContent = blocksToRichHtml(blocks);
    }
    return {
      id: uid('item'),
      type: String(row['类型'] || '') === '待办' ? 'todo' : 'note',
      categoryId: category.id,
      payload: {
        title: String(row['标题'] || '未命名内容'),
        content: restoreRich ? `${RICH_MARK}${restoredContent}` : contentText,
        checklist, tags,
        priority: String(row['优先级'] || '') === '高' ? 'high'
          : (String(row['优先级'] || '') === '低' ? 'low' : 'normal'),
        attachments
      },
      completed: done && (!enabled || repeat === 'none'),
      pinned: /是|true|1/i.test(String(row['置顶'] || '')),
      order: Date.now() + index,
      cycles: done && enabled && repeat !== 'none'
        ? { ...cycles, [new Date().toISOString().slice(0, 7)]: now }
        : cycles,
      createdAt: String(row['创建时间'] || now),
      updatedAt: String(row['更新时间'] || now),
      reminder: { enabled, at, nextAt: at, repeat, monthDay, calendar: 'solar', intervalMinutes: 60 }
    };
  });
  return {
    version: 1,
    categories,
    items,
    timeline: Array.isArray(template.timeline) ? template.timeline : [],
    settings: template.settings || {}
  };
}

function resolvePart(base, target) {
  const raw = String(target || '');
  if (/^\//.test(raw)) return raw.slice(1);
  const stack = String(base || '').split('/').slice(0, -1);
  for (const piece of raw.split('/')) {
    if (!piece || piece === '.') continue;
    if (piece === '..') stack.pop();
    else stack.push(piece);
  }
  return stack.join('/');
}

function imageEntry(files, name, label) {
  const file = files[name];
  if (!file) return null;
  const ext = path.extname(name).slice(1).toLowerCase() || 'png';
  const mime = (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg' : `image/${ext}`;
  return { name: label || '图片', mime, dataUrl: `data:${mime};base64,${file.toString('base64')}` };
}

/** Read image parts from an xlsx/docx package into data URLs. */
function readImageParts(buffer) {
  const files = readZip(buffer);
  const names = Object.keys(files)
    .filter((name) => /^(?:xl|word)\/media\/image\d+\.[a-z0-9]+$/i.test(name))
    .sort((a, b) => {
      const numberA = Number(/image(\d+)/i.exec(a)?.[1] || 0);
      const numberB = Number(/image(\d+)/i.exec(b)?.[1] || 0);
      return numberA - numberB || a.localeCompare(b);
    });
  return names.map((name) => imageEntry(files, name, '图片')).filter(Boolean);
}

function relationshipMap(files, relsName, base) {
  const xml = (files[relsName] || Buffer.alloc(0)).toString('utf8');
  const map = new Map();
  for (const rel of xml.match(/<Relationship\b[^>]*>/g) || []) {
    const id = /Id="([^"]+)"/.exec(rel);
    const target = /Target="([^"]+)"/.exec(rel);
    if (id && target) map.set(id[1], resolvePart(base, target[1]));
  }
  return map;
}

/** Map xlsx drawing anchors (sheet row -> media file) back to image entries. */
function xlsxImageRows(buffer) {
  const files = readZip(buffer);
  const drawing = (files['xl/drawings/drawing1.xml'] || Buffer.alloc(0)).toString('utf8');
  const relMap = relationshipMap(files, 'xl/drawings/_rels/drawing1.xml.rels', 'xl/drawings/drawing1.xml');
  const result = new Map();
  for (const anchor of drawing.match(/<xdr:oneCellAnchor[\s\S]*?<\/xdr:oneCellAnchor>/g) || []) {
    const rowMatch = /<xdr:row>(\d+)<\/xdr:row>/.exec(anchor);
    const embed = /r:embed="([^"]+)"/.exec(anchor);
    if (!rowMatch || !embed || !relMap.has(embed[1])) continue;
    const mediaName = relMap.get(embed[1]);
    const image = imageEntry(files, mediaName, `图片${(result.get(Number(rowMatch[1])) || []).length + 1}`);
    if (!image) continue;
    const row = Number(rowMatch[1]);
    if (!result.has(row)) result.set(row, []);
    result.get(row).push(image);
  }
  return result;
}

function docxCellImages(tc, files, relMap) {
  const images = [];
  for (const drawing of tc.match(/<w:drawing[\s\S]*?<\/w:drawing>/g) || []) {
    const embed = /r:embed="([^"]+)"/.exec(drawing) || /r:link="([^"]+)"/.exec(drawing);
    if (!embed || !relMap.has(embed[1])) continue;
    const image = imageEntry(files, relMap.get(embed[1]), `图片${images.length + 1}`);
    if (image) images.push(image);
  }
  return images;
}

function xlsxRowsToBackup(buffer, template, uid) {
  const files = readZip(buffer);
  const xml = (files['xl/worksheets/sheet1.xml'] || Buffer.alloc(0)).toString('utf8');
  const rows = [];
  const rowNodes = xml.match(/<row(?:\s[^>]*)?>[\s\S]*?<\/row>/g) || [];
  rowNodes.forEach((rowNode, index) => {
    const cells = [];
    const cellNodes = rowNode.match(/<c(?:\s[^>]*)?>[\s\S]*?<\/c>/g) || [];
    for (const cellNode of cellNodes) {
      const inline = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/.exec(cellNode);
      cells.push(inline ? decodeEntities(unescapeXml(inline[1])) : '');
    }
    const rowMatch = /<row[^>]*\br="(\d+)"/.exec(rowNode);
    rows.push({ cells, row: Number(rowMatch ? rowMatch[1] : index + 1) });
  });
  if (!rows.length) return null;
  const header = rows[0].cells.map((name) => String(name).trim());
  const imagesByRow = xlsxImageRows(buffer);
  const fallbackImages = readImageParts(buffer).filter((image) => /^data:image\//.test(image.dataUrl));
  const entryRows = rows.slice(1).map(({ cells, row }, index) => {
    const entry = {};
    header.forEach((name, cellIndex) => { entry[name] = cells[cellIndex] || ''; });
    const rowImages = imagesByRow.get(row);
    entry.__images = rowImages && rowImages.length
      ? rowImages
      : (!imagesByRow.size && fallbackImages[index] ? [fallbackImages[index]] : []);
    return entry;
  });
  return entryRows.length ? rowsToBackup(entryRows, template, uid) : null;
}

function docxRowsToBackup(buffer, template, uid) {
  const files = readZip(buffer);
  const xml = files['word/document.xml'];
  if (!xml) return null;
  const tableMatch = /<w:tbl[\s\S]*?<\/w:tbl>/.exec(xml.toString('utf8'));
  if (!tableMatch) return null;
  const rows = [];
  const trs = tableMatch[0].match(/<w:tr(?:\s[^>]*)?>[\s\S]*?<\/w:tr>/g) || [];
  const relMap = relationshipMap(files, 'word/_rels/document.xml.rels', 'word/document.xml');
  for (const tr of trs) {
    const images = [];
    const cells = (tr.match(/<w:tc(?:\s[^>]*)?>[\s\S]*?<\/w:tc>/g) || []).map((tc) => {
      const texts = (tc.match(/<w:t(?:\s[^>]*)?>[\s\S]*?<\/w:t>/g) || [])
        .map((node) => decodeEntities(unescapeXml(node.replace(/^<w:t(?:\s[^>]*)?>/, '').replace(/<\/w:t>$/, ''))));
      images.push(...docxCellImages(tc, files, relMap));
      return texts.join('\n').trim();
    });
    if (!cells.length || cells[0] === '标题') continue; // skip header row
    const entry = {};
    HEADERS.forEach((name, index) => { entry[name] = cells[index] || ''; });
    entry.__images = images;
    rows.push(entry);
  }
  return rows.length ? rowsToBackup(rows, template, uid) : null;
}

module.exports = {
  HEADERS,
  backupToCsv,
  backupToXlsx,
  backupToDocx,
  csvRowsToBackup: (text, template, uid) => rowsToBackup(parseCsv(text), template, uid),
  xlsxRowsToBackup,
  docxRowsToBackup
};
