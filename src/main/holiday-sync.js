'use strict';

/**
 * Holiday schedule data with online sync.
 *
 * Primary source is the Chinese government portal (www.gov.cn): we locate the
 * State Council notice through its own search API and parse the off days and
 * makeup work days straight out of the notice body.  This is the authoritative
 * source and is reachable from mainland China without a proxy.
 *
 * A community mirror of the same announcements is kept as a fallback for
 * networks where gov.cn is unavailable.  Everything is cached on disk so the
 * app keeps working offline with the bundled lunar-javascript tables.
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const { HolidayUtil } = require('lunar-javascript');

const GOV_SEARCH_URL =
  'https://sousuo.www.gov.cn/search-gov/data?t=zhengcelibrary_gw&q={query}&timetype=timezd&n=20&p=0';
const FALLBACK_SOURCES = [
  'https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/{year}.json',
  'https://ghproxy.net/https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/{year}.json'
];
const GOV_TIMEOUT_MS = 8000;
const FALLBACK_TIMEOUT_MS = 5000;

/** Resolved lazily so the module can also be exercised outside Electron. */
let cacheFile = null;
function cachePath() {
  if (cacheFile) return cacheFile;
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') {
      cacheFile = path.join(app.getPath('userData'), 'jianji-holidays.json');
      return cacheFile;
    }
  } catch (_) {
    /* not running inside Electron */
  }
  cacheFile = path.join(process.cwd(), 'jianji-holidays.json');
  return cacheFile;
}

/** Cached online data: { year: { days: [...] } } */
let cache = null;
let cacheUpdatedAt = null;

function readCache() {
  if (cache) return cache;
  cache = {};
  try {
    const file = cachePath();
    if (fs.existsSync(file)) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (raw && typeof raw === 'object' && raw.years) {
        cache = raw.years;
        cacheUpdatedAt = raw.updatedAt || null;
      }
    }
  } catch (_) {
    cache = {};
  }
  return cache;
}

function writeCache() {
  try {
    const file = cachePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    cacheUpdatedAt = new Date().toISOString();
    fs.writeFileSync(file, JSON.stringify({ updatedAt: cacheUpdatedAt, years: cache }, null, 2), 'utf8');
  } catch (_) {
    /* cache is best-effort */
  }
}

/** Minimal HTTPS GET with timeout + redirect support. */
function request(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    const get = (target, hops) => {
      if (hops > 5) {
        finish(reject, new Error('重定向过多'));
        return;
      }
      let req;
      try {
        req = https.get(target, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            let next = res.headers.location;
            try {
              next = new URL(next, target).toString();
            } catch (_) {
              /* keep the raw location */
            }
            get(next, hops + 1);
            return;
          }
          if (res.statusCode !== 200) {
            res.resume();
            finish(reject, new Error(`HTTP ${res.statusCode}`));
            return;
          }
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => finish(resolve, Buffer.concat(chunks).toString('utf8')));
          res.on('error', (error) => finish(reject, error));
        });
      } catch (error) {
        finish(reject, error);
        return;
      }
      req.setTimeout(timeoutMs, () => {
        req.destroy();
        finish(reject, new Error('请求超时'));
      });
      req.on('error', (error) => finish(reject, error));
    };
    get(url, 0);
  });
}

async function fetchJson(url, timeoutMs) {
  const text = await request(url, timeoutMs);
  return JSON.parse(text);
}

function stripTags(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&[a-z]+;/gi, '')
    .replace(/\s+/g, '')
    .trim();
}

/** Find the official State Council notice URL for a year. */
async function findOfficialNotice(year) {
  const query = encodeURIComponent(`${year}年部分节假日安排`);
  const payload = await fetchJson(GOV_SEARCH_URL.replace('{query}', query), GOV_TIMEOUT_MS);
  const list = payload && payload.searchVO && payload.searchVO.listVO;
  if (!Array.isArray(list)) throw new Error('政府网搜索结果格式异常');
  const expected = `国务院办公厅关于${year}年部分节假日安排的通知`;
  const hit = list.find((item) => stripTags(item && item.title) === expected);
  if (!hit || !/^https:\/\/www\.gov\.cn\//.test(hit.url || '')) {
    throw new Error('未找到官方通知');
  }
  return hit.url;
}

/** Expand a range like "1月1日（周四）至3日（周六）" into calendar dates. */
function parseHolidayRange(sentence, year) {
  const range = sentence.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日[\s\S]*?至\s*(\d{1,2})\s*(?:月\s*(\d{1,2})\s*日|日)/);
  if (range) {
    const startMonth = Number(range[1]);
    const startDay = Number(range[2]);
    let endMonth = range[4] ? Number(range[4]) : startMonth;
    const endDay = Number(range[3]);
    // "12月30日至1月1日" means the following January.
    if (endMonth < startMonth || (endMonth === startMonth && endDay < startDay)) endMonth += 1;
    const start = new Date(year, startMonth - 1, startDay);
    const end = new Date(year, endMonth - 1, endDay);
    const out = [];
    const cursor = new Date(start.getTime());
    while (cursor.getTime() <= end.getTime() && out.length < 40) {
      out.push({ y: cursor.getFullYear(), m: cursor.getMonth() + 1, d: cursor.getDate() });
      cursor.setDate(cursor.getDate() + 1);
    }
    return out;
  }
  const single = sentence.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  return single ? [{ y: year, m: Number(single[1]), d: Number(single[2]) }] : [];
}

/** Extract every "M月D日" from a makeup-work sentence. */
function parseMakeupDates(sentence, year) {
  const out = [];
  const re = /(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
  let match;
  while ((match = re.exec(sentence))) {
    out.push({ y: year, m: Number(match[1]), d: Number(match[2]) });
  }
  return out;
}

/**
 * Parse the notice body into holiday-cn compatible entries.
 * Exported so the parser can be verified against real notices.
 */
function parseOfficialNotice(html, year) {
  const clean = String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&');
  const lines = clean.split('\n').map((line) => line.trim()).filter(Boolean);
  const byDate = new Map();
  let currentName = '';
  const add = (date, name, off) => {
    if (date.getFullYear() !== year) return;
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    if (!byDate.has(key)) byDate.set(key, { date: key, name, off });
  };

  for (const line of lines) {
    const heading = line.match(/^[一二三四五六七八九十]+、\s*([^：:]{1,20})[：:]/);
    if (heading) {
      currentName = heading[1].trim();
      continue;
    }
    if (!currentName || (!line.includes('放假') && !line.includes('上班'))) continue;
    for (const sentence of line.split(/[。；;]/)) {
      if (!sentence.trim()) continue;
      if (sentence.includes('放假')) {
        for (const part of parseHolidayRange(sentence, year)) {
          add(new Date(part.y, part.m - 1, part.d), currentName, true);
        }
      }
      if (sentence.includes('上班')) {
        for (const part of parseMakeupDates(sentence, year)) {
          add(new Date(part.y, part.m - 1, part.d), currentName, false);
        }
      }
    }
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Download the holiday schedule for one year.
 * Returns { year, days, papers, source } or throws when every source fails.
 */
async function fetchYear(year) {
  let lastError = null;

  // 1) Authoritative source: the State Council notice on www.gov.cn.
  try {
    const noticeUrl = await findOfficialNotice(year);
    const html = await request(noticeUrl, GOV_TIMEOUT_MS);
    const days = parseOfficialNotice(html, year);
    if (!days.length) throw new Error('官方通知正文未解析出节假日');
    return { year, days, papers: [noticeUrl], source: 'gov.cn' };
  } catch (error) {
    lastError = error;
  }

  // 2) Fallback mirrors of the same announcements.
  for (const template of FALLBACK_SOURCES) {
    const url = template.replace('{year}', String(year));
    try {
      const payload = await fetchJson(url, FALLBACK_TIMEOUT_MS);
      if (!payload || !Array.isArray(payload.days) || !payload.days.length) {
        lastError = new Error('数据为空');
        continue;
      }
      const days = payload.days
        .filter((entry) => entry && typeof entry.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.date))
        .map((entry) => ({
          date: entry.date,
          name: String(entry.name || ''),
          off: entry.isOffDay !== false
        }));
      return {
        year,
        days,
        papers: Array.isArray(payload.papers) ? payload.papers : [],
        source: 'mirror'
      };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('所有数据源均不可用');
}

/** Download and cache the given years plus the next one. */
async function syncYears(years) {
  const targets = Array.from(new Set(years.map((year) => Number(year)).filter((year) => Number.isInteger(year))));
  const store = readCache();
  const results = [];
  const errors = [];
  for (const year of targets) {
    try {
      const payload = await fetchYear(year);
      store[year] = payload;
      results.push({ year, ok: true, days: payload.days.length, papers: payload.papers, source: payload.source });
    } catch (error) {
      errors.push({ year, ok: false, error: error.message });
    }
  }
  writeCache();
  return { updatedAt: new Date().toISOString(), results, errors };
}

/** Dynamic government search URL for a year, used when no cached notice exists. */
function officialSearchUrl(year) {
  const selected = Number(year) || new Date().getFullYear();
  const query = encodeURIComponent(`${selected}年部分节假日安排`);
  return `https://sousuo.www.gov.cn/sousuo/search.shtml?searchWord=${query}&type=0`;
}

/** Resolve the authoritative notice URL for the selected year, dynamically. */
async function officialNoticeUrl(year) {
  const selected = Number(year) || new Date().getFullYear();
  try {
    return await findOfficialNotice(selected);
  } catch (_) {
    return officialSearchUrl(selected);
  }
}

/** Online entries for a year, if we have them. */
function onlineDaysFor(year) {
  const store = readCache();
  const entry = store[year];
  return entry && Array.isArray(entry.days) ? entry.days : null;
}

/** True when the online holiday cache is missing or older than maxAgeDays. */
function needsRefresh(maxAgeDays = 7) {
  readCache();
  if (!cacheUpdatedAt) return true;
  const age = Date.now() - Date.parse(cacheUpdatedAt);
  return !Number.isFinite(age) || age > maxAgeDays * 24 * 60 * 60 * 1000;
}

/** Years that currently have online data cached. */
function cachedYears() {
  return Object.keys(readCache())
    .map(Number)
    .filter((year) => Number.isInteger(year))
    .sort((a, b) => a - b);
}

/** Papers (official announcement links) for a year. */
function papersFor(year) {
  const store = readCache();
  const entry = store[year];
  return entry && Array.isArray(entry.papers) ? entry.papers : [];
}

/** True when the bundled library has an official schedule for the year. */
function bundledYears() {
  const years = [];
  for (let year = 2020; year <= 2040; year += 1) {
    const list = HolidayUtil.getHolidays(year) || [];
    if (list.length) years.push(year);
  }
  return years;
}

module.exports = {
  syncYears,
  onlineDaysFor,
  cachedYears,
  papersFor,
  bundledYears,
  needsRefresh,
  officialSearchUrl,
  officialNoticeUrl,
  parseOfficialNotice,
  cachePath: () => cachePath()
};
