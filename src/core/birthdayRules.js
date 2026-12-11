/**
 * Pure Business Rules for Member Birthdays (Solar & KST Lunar Conversion, Parsing, Filtering).
 * UI-independent module safe for browser and Node ESM execution.
 */

import KoreanLunarCalendarPkg from 'korean-lunar-calendar';
import { computeDdayLabel, getTodayDateString } from './routeMeta.js';

const KoreanLunarCalendar =
  KoreanLunarCalendarPkg?.default || KoreanLunarCalendarPkg;

export const INACTIVE_BIRTHDAY_ROLES = [
  'OnLeave',
  'Wanderer',
  'Expelled',
  'Withdrawn'
];

const SOLAR_MONTH_MAX_DAYS = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function pad2(n) {
  return String(Number(n) || 0).padStart(2, '0');
}

function daysInSolarMonthForYear(year, month) {
  return new Date(year, month, 0).getDate();
}

function normalizeBirthMonthDay(member) {
  if (!member) return null;
  const month = Number(member.birthMonth);
  const day = Number(member.birthDay);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  const calendar = member.birthdayCalendar === 'lunar' ? 'lunar' : 'solar';
  if (calendar === 'solar' && day > SOLAR_MONTH_MAX_DAYS[month]) return null;
  if (calendar === 'lunar' && day > 30) return null;
  return {
    month,
    day,
    calendar,
    isLeapMonth: calendar === 'lunar' && Boolean(member.birthdayIsLeapMonth)
  };
}

/**
 * Checks whether a member's birthday should appear in active calendars and auto-posts.
 */
export function isMemberBirthdayActive(member) {
  if (!normalizeBirthMonthDay(member)) return false;
  if (INACTIVE_BIRTHDAY_ROLES.includes(member.role)) return false;
  if (member.approvalStatus === 'pending' || member.approvalStatus === 'rejected') {
    return false;
  }
  if (member.birthdayPublic === false) return false;
  return true;
}

/**
 * Converts a Korean (KST) lunar date into a Gregorian solar date string (YYYY-MM-DD).
 * Handles years without matching leap months and 30th-day small-month fallbacks.
 */
export function lunarToSolarKST(
  lunarYear,
  lunarMonth,
  lunarDay,
  isLeapMonth = false
) {
  const y = Number(lunarYear);
  const m = Number(lunarMonth);
  const d = Number(lunarDay);
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(m) ||
    m < 1 ||
    m > 12 ||
    !Number.isInteger(d) ||
    d < 1 ||
    d > 30
  ) {
    return '';
  }

  const cal = new KoreanLunarCalendar();
  const leap = Boolean(isLeapMonth);

  const attempts = [[d, leap]];
  if (leap) attempts.push([d, false]);
  if (d === 30) {
    attempts.push([29, leap]);
    if (leap) attempts.push([29, false]);
  }

  for (const [tryDay, tryLeap] of attempts) {
    try {
      if (cal.setLunarDate(y, m, tryDay, tryLeap)) {
        const solar = cal.getSolarCalendar();
        if (solar && solar.year && solar.month && solar.day) {
          return `${solar.year}-${pad2(solar.month)}-${pad2(solar.day)}`;
        }
      }
    } catch {
      // Try next fallback attempt
    }
  }
  return '';
}

/**
 * Formats a solar date for a target year, clamping Feb 29 to Feb 28 in non-leap years.
 */
export function solarDateForYear(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return '';
  if (!Number.isInteger(d) || d < 1 || d > 31) return '';
  const maxDay = daysInSolarMonthForYear(y, m);
  const clamped = Math.min(d, maxDay);
  return `${y}-${pad2(m)}-${pad2(clamped)}`;
}

/**
 * Resolves the member's next upcoming birthday solar date (>= todayStr).
 */
export function resolveNextBirthday(member, todayStr = getTodayDateString()) {
  const norm = normalizeBirthMonthDay(member);
  if (!norm) return null;

  const cleanToday = /^\d{4}-\d{2}-\d{2}$/.test(String(todayStr || ''))
    ? String(todayStr)
    : getTodayDateString();
  const refYear = Number(cleanToday.slice(0, 4)) || new Date().getFullYear();

  const candidates = [];
  if (norm.calendar === 'lunar') {
    for (const ly of [refYear - 1, refYear, refYear + 1]) {
      const solar = lunarToSolarKST(ly, norm.month, norm.day, norm.isLeapMonth);
      if (solar) candidates.push(solar);
    }
  } else {
    for (const sy of [refYear, refYear + 1]) {
      const solar = solarDateForYear(sy, norm.month, norm.day);
      if (solar) candidates.push(solar);
    }
  }

  const uniqueSorted = Array.from(new Set(candidates)).sort();
  const nextSolar = uniqueSorted.find((d) => d >= cleanToday) || uniqueSorted[0];
  if (!nextSolar) return null;

  const birthdayYear = Number(nextSolar.slice(0, 4)) || refYear;
  const [ny, nm, nd] = nextSolar.split('-').map(Number);
  const [ry, rm, rd] = cleanToday.split('-').map(Number);
  const daysUntil = Math.round(
    (Date.UTC(ny, nm - 1, nd) - Date.UTC(ry, rm - 1, rd)) / 86400000
  );
  const lunarLabel =
    norm.calendar === 'lunar'
      ? `음 ${norm.isLeapMonth ? '윤' : ''}${norm.month}.${norm.day}`
      : '';

  return {
    solarDateOnly: nextSolar,
    birthdayYear,
    daysUntil,
    isToday: nextSolar === cleanToday,
    ddayLabel: computeDdayLabel(nextSolar, cleanToday),
    calendar: norm.calendar,
    birthMonth: norm.month,
    birthDay: norm.day,
    isLeapMonth: norm.isLeapMonth,
    lunarLabel
  };
}

/**
 * Filters resolved birthday entries occurring within maxDays (0..maxDays, default 7 days).
 */
export function filterBirthdaysWithinDays(entries = [], maxDays = 7) {
  return (entries || []).filter(
    (entry) =>
      entry &&
      typeof entry.daysUntil === 'number' &&
      entry.daysUntil >= 0 &&
      entry.daysUntil <= maxDays
  );
}

/**
 * Deterministic yearly post ID to guarantee at most one birthday post per member per year.
 */
export function buildBirthdayPostId(birthdayYear, uid) {
  return `bday_${Number(birthdayYear)}_${String(uid || '')}`;
}

/**
 * Formats a member's stored birthday into a concise Korean label.
 */
export function formatMemberBirthdayLabel(member) {
  const norm = normalizeBirthMonthDay(member);
  if (!norm) return '';
  if (norm.calendar === 'lunar') {
    return `음력 ${norm.isLeapMonth ? '윤' : ''}${norm.month}월 ${norm.day}일`;
  }
  return `양력 ${norm.month}월 ${norm.day}일`;
}

/**
 * Builds sorted upcoming birthday virtual schedule entries for all eligible active members.
 */
export function buildUpcomingBirthdayEntries(
  members = [],
  todayStr = getTodayDateString()
) {
  const entries = [];
  for (const m of members || []) {
    if (!isMemberBirthdayActive(m)) continue;
    const resolved = resolveNextBirthday(m, todayStr);
    if (!resolved) continue;
    entries.push({
      key: `bday:${resolved.birthdayYear}:${m.uid}`,
      entryKind: 'birthday',
      member: m,
      uid: m.uid,
      realName: m.realName || '회원',
      postId: buildBirthdayPostId(resolved.birthdayYear, m.uid),
      ...resolved
    });
  }
  return entries.sort((a, b) => {
    const dateCmp = String(a.solarDateOnly).localeCompare(String(b.solarDateOnly));
    if (dateCmp !== 0) return dateCmp;
    return String(a.realName || '').localeCompare(String(b.realName || ''), 'ko');
  });
}

/**
 * Returns active members whose birthday falls on todayStr.
 */
export function getTodayBirthdayEntries(
  members = [],
  todayStr = getTodayDateString()
) {
  return buildUpcomingBirthdayEntries(members, todayStr).filter((e) => e.isToday);
}

function parseSingleBirthdayLine(rawLine) {
  const cleaned = String(rawLine || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned) return { empty: true };

  // Pattern: "<name> [양력|음력|음] [윤|윤달] (<MMDD> | <M>[./-]<D> | <M>월 <D>일)"
  const datePartMatch = cleaned.match(
    /^(.+?)\s+(?:(양력|양|음력|음)\s*)?(?:(윤달|윤)\s*)?(?:(\d{1,2})\s*월\s*(\d{1,2})\s*일?|(\d{1,2})\s*[./-]\s*(\d{1,2})|(\d{4}))\s*$/
  );

  if (!datePartMatch) {
    return { error: '형식 오류', rawLine: cleaned };
  }

  let nameToken = datePartMatch[1].trim();
  let calToken = datePartMatch[2] || '';
  let leapToken = datePartMatch[3] || '';

  // Support attached prefixes on name/date tokens if separated differently
  if (nameToken.endsWith('음력') || nameToken.endsWith('음')) {
    nameToken = nameToken.replace(/(음력|음)$/, '').trim();
    calToken = calToken || '음력';
  } else if (nameToken.endsWith('양력') || nameToken.endsWith('양')) {
    nameToken = nameToken.replace(/(양력|양)$/, '').trim();
    calToken = calToken || '양력';
  }

  let month = 0;
  let day = 0;
  if (datePartMatch[4] && datePartMatch[5]) {
    month = Number(datePartMatch[4]);
    day = Number(datePartMatch[5]);
  } else if (datePartMatch[6] && datePartMatch[7]) {
    month = Number(datePartMatch[6]);
    day = Number(datePartMatch[7]);
  } else if (datePartMatch[8]) {
    month = Number(datePartMatch[8].slice(0, 2));
    day = Number(datePartMatch[8].slice(2, 4));
  }

  const isLeapMonth = Boolean(leapToken);
  const calendar =
    calToken === '음력' || calToken === '음' || isLeapMonth ? 'lunar' : 'solar';

  if (!nameToken) {
    return { error: '이름 누락', rawLine: cleaned };
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    return { error: '월 범위 오류', rawLine: cleaned };
  }
  if (
    calendar === 'solar' &&
    (!Number.isInteger(day) || day < 1 || day > SOLAR_MONTH_MAX_DAYS[month])
  ) {
    return { error: '양력 일자 오류', rawLine: cleaned };
  }
  if (calendar === 'lunar' && (!Number.isInteger(day) || day < 1 || day > 30)) {
    return { error: '음력 일자 오류', rawLine: cleaned };
  }

  return {
    empty: false,
    name: nameToken,
    birthMonth: month,
    birthDay: day,
    birthdayCalendar: calendar,
    birthdayIsLeapMonth: isLeapMonth,
    rawLine: cleaned
  };
}

/**
 * Parses a bulk birthday text list ("슈맨 음력 0622\n다온 1029") and validates against members.
 */
export function parseBirthdayListText(rawText = '', members = []) {
  const lines = String(rawText || '').split(/\r?\n/);

  const realNameMap = new Map();
  const aliasMap = new Map();
  for (const m of members || []) {
    if (!m?.uid) continue;
    const real = String(m.realName || '').trim().toLowerCase();
    if (real && !realNameMap.has(real)) {
      realNameMap.set(real, m);
    }
    if (Array.isArray(m.aliases)) {
      for (const alias of m.aliases) {
        const cleanAlias = String(alias || '').trim().toLowerCase();
        if (cleanAlias && !aliasMap.has(cleanAlias)) {
          aliasMap.set(cleanAlias, m);
        }
      }
    }
  }

  const matched = [];
  const unmatched = [];
  const duplicates = [];
  const invalidLines = [];
  const seenUids = new Set();

  for (const line of lines) {
    const parsed = parseSingleBirthdayLine(line);
    if (parsed.empty) continue;
    if (parsed.error) {
      invalidLines.push({ rawLine: parsed.rawLine, reason: parsed.error });
      continue;
    }

    const lookupKey = parsed.name.toLowerCase();
    const member = realNameMap.get(lookupKey) || aliasMap.get(lookupKey) || null;
    if (!member) {
      unmatched.push({ name: parsed.name, rawLine: parsed.rawLine });
      continue;
    }

    if (seenUids.has(member.uid)) {
      duplicates.push({
        uid: member.uid,
        realName: member.realName,
        rawLine: parsed.rawLine
      });
      continue;
    }

    seenUids.add(member.uid);
    const isInactive =
      INACTIVE_BIRTHDAY_ROLES.includes(member.role) ||
      member.approvalStatus === 'pending' ||
      member.approvalStatus === 'rejected';

    matched.push({
      uid: member.uid,
      realName: member.realName,
      role: member.role,
      isInactive,
      birthMonth: parsed.birthMonth,
      birthDay: parsed.birthDay,
      birthdayCalendar: parsed.birthdayCalendar,
      birthdayIsLeapMonth: parsed.birthdayIsLeapMonth,
      rawLine: parsed.rawLine
    });
  }

  return { matched, unmatched, duplicates, invalidLines };
}
