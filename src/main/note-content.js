'use strict';

/**
 * Turn 简记 note payloads into readable, structured content for export.
 *
 * Rich notes are stored as "<!--rich-->" + HTML with inline <img data:image/...>.
 * This module strips the markup into plain text and lifts each image out into
 * a dedicated block, so spreadsheets/documents never see raw base64.
 */

const RICH_MARK = '<!--rich-->';

/** Convert a fragment of HTML text into plain text (tags -> line breaks). */
function fragmentToText(fragment) {
  return String(fragment || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|blockquote|pre|ul|ol|tr)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ');
}

function decodeEntities(text) {
  return String(text == null ? '' : text)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/gi, '&');
}

/** Split a rich HTML string into ordered text and image blocks. */
function parseRichHtml(html) {
  const source = String(html || '');
  const blocks = [];
  let text = '';
  const flush = () => {
    const clean = decodeEntities(text)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\s+|\s+$/g, '');
    if (clean) blocks.push({ type: 'text', text: clean });
    text = '';
  };
  const re = /<img\b[^>]*>/gi;
  let cursor = 0;
  let match;
  let imageIndex = 0;
  while ((match = re.exec(source))) {
    text += fragmentToText(source.slice(cursor, match.index));
    flush();
    const tag = match[0];
    const srcMatch = /src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const altMatch = /alt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const dataUrl = srcMatch ? (srcMatch[1] || srcMatch[2] || srcMatch[3] || '') : '';
    imageIndex += 1;
    blocks.push({
      type: 'image',
      dataUrl,
      name: decodeEntities(altMatch ? (altMatch[1] || altMatch[2] || altMatch[3] || '') : '') || `图片${imageIndex}`,
      index: imageIndex
    });
    cursor = match.index + tag.length;
  }
  text += fragmentToText(source.slice(cursor));
  flush();
  return blocks;
}

/** HTML -> readable plain text (no markup, no base64). */
function htmlToPlainText(html) {
  return parseRichHtml(html)
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
}

/**
 * Build export blocks for an item.
 * Returns { plain, blocks, images, audios, isRich }.
 */
function itemContent(item) {
  const payload = (item && item.payload && typeof item.payload === 'object') ? item.payload : {};
  const raw = String(payload.content || '');
  const isRich = raw.startsWith(RICH_MARK);
  let blocks = [];
  if (isRich) {
    blocks = parseRichHtml(raw.slice(RICH_MARK.length));
  } else if (raw) {
    blocks = [{ type: 'text', text: raw }];
  }
  const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
  const embeddedImages = blocks.filter((block) => block.type === 'image');
  // Attachments may duplicate inline images; only use ones not already embedded.
  const seen = new Set(embeddedImages.map((block) => block.dataUrl));
  const extraImages = attachments
    .filter((att) => att && att.type === 'image' && att.dataUrl && !seen.has(att.dataUrl))
    .map((att, index) => ({
      type: 'image',
      dataUrl: att.dataUrl,
      name: att.name || `附图${index + 1}`,
      index: embeddedImages.length + index + 1
    }));
  if (extraImages.length) blocks = blocks.concat(extraImages);
  const videos = attachments
    .filter((att) => att && att.type === 'video' && att.path)
    .map((att, index) => ({
      type: 'video',
      name: att.name || `视频${index + 1}`,
      path: att.path || '',
      mime: att.mime || ''
    }));
  const audios = attachments
    .filter((att) => att && att.type === 'audio' && (att.path || att.dataUrl))
    .map((att, index) => ({
      type: 'audio',
      name: att.name || `语音${index + 1}`,
      path: att.path || '',
      dataUrl: att.dataUrl || '',
      mime: att.mime || ''
    }));
  const images = embeddedImages.concat(extraImages);
  if (videos.length) blocks = blocks.concat(videos.map((video, index) => ({ type: 'video', name: video.name, index: images.length + audios.length + index + 1 })));
  const plain = blocks
    .map((block) => (block.type === 'text' ? block.text : (block.type === 'image' ? `【图片${block.index || ''}】` : (block.type === 'video' ? `【视频${block.index || ''}】` : `【语音${block.index || ''}】`))))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { plain, blocks, images, audios, videos, isRich };
}

function escapeHtmlText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Rebuild rich HTML from exported blocks (text + image data URLs). */
function blocksToRichHtml(blocks) {
  return (blocks || []).map((block) => {
    if (block.type === 'image') {
      return `<img src="${escapeHtmlText(block.dataUrl)}" alt="${escapeHtmlText(block.name || '图片')}" />`;
    }
    if (block.type === 'audio') return '';
    if (block.type === 'video') return `<div>【视频】${escapeHtmlText(block.name || '视频')}</div>`;
    return String(block.text || '')
      .split(/\r?\n/)
      .map((line) => `<div>${escapeHtmlText(line)}</div>`)
      .join('');
  }).join('');
}

module.exports = {
  RICH_MARK,
  decodeEntities,
  parseRichHtml,
  htmlToPlainText,
  itemContent,
  blocksToRichHtml,
  escapeHtmlText
};
