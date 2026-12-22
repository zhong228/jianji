'use strict';

const { Solar } = require('lunar-javascript');

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date, amount) {
  const next = new Date(date.getTime());
  next.setDate(next.getDate() + amount);
  return next;
}

function withTimeOf(day, source) {
  return new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    source.getHours(),
    source.getMinutes(),
    0,
    0
  );
}

function addMonthsClamped(date, amount) {
  const day = date.getDate();
  const first = new Date(date.getFullYear(), date.getMonth() + amount, 1);
  const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const result = new Date(first.getTime());
  result.setDate(Math.min(day, lastDay));
  result.setHours(date.getHours(), date.getMinutes(), 0, 0);
  return result;
}

function lastDayOfMonth(year, monthIndex) {
  return new Date(year, monthIndex + 1, 0).getDate();
}

/**
 * Resolve the day-of-month a monthly recurrence should fire on.
 * `monthDay` may be a number (1-31) or the string 'last' (end of month).
 * When a short month truncates the day, the ORIGINAL day number is kept so
 * the schedule returns to the intended day (e.g. 31st -> Feb 28 -> Mar 31).
 */
function resolveMonthDay(reminder, reference) {
  const raw = reminder && reminder.monthDay;
  if (raw === 'last') return { last: true, day: lastDayOfMonth(reference.getFullYear(), reference.getMonth()) };
  const day = Number(raw);
  if (Number.isInteger(day) && day >= 1 && day <= 31) {
    const last = lastDayOfMonth(reference.getFullYear(), reference.getMonth());
    return { last: false, day: Math.min(day, last), wanted: day };
  }
  const fallback = reference.getDate();
  return {
    last: false,
    day: Math.min(fallback, lastDayOfMonth(reference.getFullYear(), reference.getMonth())),
    wanted: fallback
  };
}

/**
 * Next monthly occurrence for a given target month, honouring the anchored
 * day number (or "last day of month") instead of the truncated previous date.
 */
function nextMonthlyOccurrence(reminder, previous) {
  const base = new Date(reminder.at);
  const anchor = resolveMonthDay(reminder, base);
  const first = new Date(base.getFullYear(), base.getMonth() + 1, 1);
  for (let step = 0; step < 60; step += 1) {
    const monthDate = new Date(first.getFullYear(), first.getMonth() + step, 1);
    const last = lastDayOfMonth(monthDate.getFullYear(), monthDate.getMonth());
    let day;
    if (anchor.last) {
      day = last;
    } else {
      const wanted = anchor.wanted || anchor.day;
      day = Math.min(wanted, last);
    }
    const candidate = new Date(
      monthDate.getFullYear(),
      monthDate.getMonth(),
      day,
      base.getHours(),
      base.getMinutes(),
      0,
      0
    );
    if (candidate.getTime() > previous.getTime()) return candidate;
  }
  return null;
}

function nextLunarDate(lunarMonth, lunarDay, after, timeSource) {
  let cursor = startOfDay(after);
  for (let i = 0; i < 900; i += 1) {
    const solar = Solar.fromYmd(
      cursor.getFullYear(),
      cursor.getMonth() + 1,
      cursor.getDate()
    );
    const lunar = solar.getLunar();
    if (lunar.getMonth() === lunarMonth && lunar.getDay() === lunarDay) {
      return withTimeOf(cursor, timeSource);
    }
    cursor = addDays(cursor, 1);
  }
  // Leap months do not occur every year; fall back to the ordinary month.
  const ordinaryMonth = Math.abs(lunarMonth);
  cursor = startOfDay(after);
  for (let i = 0; i < 900; i += 1) {
    const solar = Solar.fromYmd(
      cursor.getFullYear(),
      cursor.getMonth() + 1,
      cursor.getDate()
    );
    const lunar = solar.getLunar();
    if (lunar.getMonth() === ordinaryMonth && lunar.getDay() === lunarDay) {
      return withTimeOf(cursor, timeSource);
    }
    cursor = addDays(cursor, 1);
  }
  return null;
}

/** Next date whose lunar DAY matches, regardless of month (e.g. every 1st). */
function nextLunarMonthly(day, after, timeSource) {
  let cursor = startOfDay(after);
  for (let i = 0; i < 900; i += 1) {
    const solar = Solar.fromYmd(
      cursor.getFullYear(),
      cursor.getMonth() + 1,
      cursor.getDate()
    );
    const lunar = solar.getLunar();
    if (lunar.getDay() === day) return withTimeOf(cursor, timeSource);
    cursor = addDays(cursor, 1);
  }
  return null;
}

/**
 * First occurrence strictly after `previous`, and never in the past.
 * Returns a Date, or null when the reminder is single-shot.
 */
function nextOccurrence(reminder, previous) {
  if (!reminder || !reminder.enabled || !reminder.at) return null;
  const base = new Date(reminder.at);
  const from = previous instanceof Date ? previous : new Date(previous);
  const now = new Date();
  let candidate = null;

  switch (reminder.repeat) {
    case 'interval': {
      const minutes = Math.max(1, Number(reminder.intervalMinutes) || 60);
      candidate = new Date(from.getTime() + minutes * 60 * 1000);
      break;
    }
    case 'daily':
      candidate = addDays(from, 1);
      break;
    case 'weekly':
      candidate = addDays(from, 7);
      break;
    case 'monthly':
      candidate = nextMonthlyOccurrence(reminder, from);
      break;
    case 'yearly':
      candidate = addMonthsClamped(from, 12);
      break;
    case 'lunar': {
      const month = Number(reminder.lunarMonth) || 1;
      const day = Number(reminder.lunarDay) || 1;
      candidate = nextLunarDate(month, day, addDays(from, 1), base);
      break;
    }
    case 'lunar-monthly': {
      const day = Number(reminder.lunarDay) || 1;
      candidate = nextLunarMonthly(day, addDays(from, 1), base);
      break;
    }
    case 'none':
    default:
      return null;
  }

  if (!candidate) return null;
  // Guard against stale stored times (e.g. app closed for several days).
  let guard = 0;
  while ((candidate <= from || candidate <= now) && guard < 2000) {
    guard += 1;
    const advanced = nextOccurrence(
      { ...reminder, at: candidate.toISOString() },
      candidate
    );
    if (!advanced) return null;
    candidate = advanced;
  }
  return candidate;
}

/** Fill nextAt and disable reminders whose one-shot time has already passed. */
function normalizeReminder(reminder) {
  if (!reminder || !reminder.enabled || !reminder.at) return reminder;
  const normalized = { ...reminder };
  const base = new Date(normalized.at);
  if (Number.isNaN(base.getTime())) {
    normalized.enabled = false;
    return normalized;
  }
  if (normalized.repeat === 'none') {
    normalized.nextAt = normalized.at;
    return normalized;
  }
  if (normalized.repeat === 'monthly' && normalized.monthDay) {
    // "last day of month" and fixed day-of-month schedules must start on the
    // resolved day of the start month, not on an arbitrary stored date.
    const resolved = resolveMonthDay(normalized, base);
    const last = lastDayOfMonth(base.getFullYear(), base.getMonth());
    const day = resolved.last ? last : Math.min(resolved.wanted || resolved.day, last);
    const anchored = new Date(
      base.getFullYear(),
      base.getMonth(),
      day,
      base.getHours(),
      base.getMinutes(),
      0,
      0
    );
    normalized.at = anchored.toISOString();
    normalized.nextAt = anchored.toISOString();
    if (anchored.getTime() > Date.now()) return normalized;
    const next = nextOccurrence(normalized, anchored);
    normalized.nextAt = next ? next.toISOString() : null;
    return normalized;
  }
  if (base.getTime() > Date.now()) {
    normalized.nextAt = normalized.at;
    return normalized;
  }
  const next = nextOccurrence(normalized, base);
  normalized.nextAt = next ? next.toISOString() : null;
  return normalized;
}

function formatNext(reminder) {
  if (!reminder || !reminder.enabled || !reminder.nextAt) return '';
  const date = new Date(reminder.nextAt);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Cycle key for a recurring reminder, used to track completion per period.
 * Monthly/yearly schedules use YYYY-MM, weekly uses YYYY-Www, daily uses
 * YYYY-MM-DD. One-off reminders have no cycle.
 */
function cycleKeyOf(reminder, reference) {
  if (!reminder || !reminder.enabled || reminder.repeat === 'none') return null;
  const date = reference ? new Date(reference) : (reminder.nextAt ? new Date(reminder.nextAt) : new Date());
  if (Number.isNaN(date.getTime())) return null;
  const pad = (n) => String(n).padStart(2, '0');
  switch (reminder.repeat) {
    case 'monthly':
    case 'yearly':
    case 'lunar':
    case 'lunar-monthly':
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
    case 'weekly': {
      const tmp = new Date(date.getTime());
      tmp.setHours(0, 0, 0, 0);
      tmp.setDate(tmp.getDate() - ((tmp.getDay() + 6) % 7));
      return `${tmp.getFullYear()}-${pad(tmp.getMonth() + 1)}`;
    }
    case 'daily':
    case 'interval':
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    default:
      return null;
  }
}

/** Cycle key for the month a monthly schedule is anchored to. */
function monthCycleKey(reference) {
  const date = reference ? new Date(reference) : new Date();
  if (Number.isNaN(date.getTime())) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}

/** True when the reminder repeats on a monthly-ish cycle. */
function isMonthlyCycle(reminder) {
  if (!reminder || !reminder.enabled) return false;
  return reminder.repeat === 'monthly' || reminder.repeat === 'yearly' ||
    reminder.repeat === 'lunar' || reminder.repeat === 'lunar-monthly';
}

module.exports = {
  addDays,
  nextOccurrence,
  normalizeReminder,
  formatNext,
  cycleKeyOf,
  monthCycleKey,
  isMonthlyCycle,
  lastDayOfMonth
};
