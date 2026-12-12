/**
 * Pure Business Rules for Monthly Ranking Navigation & Per-Month Score Aggregation.
 * UI-independent module safe for browser and Node ESM execution.
 */

import {
  buildSubUidToPrimaryMap,
  calculateMeetingScoreForMember,
  getMeetingConfirmedUids,
  isMeetingEligibleForBungScore
} from './communityRules.js';
import { isHealing78ScoredMeeting } from './spaceRules.js';

const YM_REGEX = /^(\d{4})-(\d{2})$/;

function isValidMonthNum(monthNum) {
  return Number.isInteger(monthNum) && monthNum >= 1 && monthNum <= 12;
}

/**
 * Returns current local year, month (1..12), and 'YYYY-MM' key.
 */
export function getCurrentYearMonth(now = new Date()) {
  const dateObj =
    now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const year = dateObj.getFullYear();
  const month = dateObj.getMonth() + 1;
  return {
    year,
    month,
    ymKey: `${year}-${String(month).padStart(2, '0')}`
  };
}

/**
 * Shifts a 'YYYY-MM' string by `deltaMonths` across year boundaries.
 */
export function shiftYearMonth(ymKey, deltaMonths = 0) {
  const match = String(ymKey || '').trim().match(YM_REGEX);
  const baseYear = match ? Number(match[1]) : getCurrentYearMonth().year;
  const baseMonth = match ? Number(match[2]) : getCurrentYearMonth().month;

  const validMonth = isValidMonthNum(baseMonth)
    ? baseMonth
    : getCurrentYearMonth().month;
  const totalMonths =
    baseYear * 12 + (validMonth - 1) + Math.trunc(Number(deltaMonths) || 0);
  const nextYear = Math.floor(totalMonths / 12);
  const nextMonth = (((totalMonths % 12) + 12) % 12) + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
}

/**
 * Formats '2026-12' -> '2026년 12월'.
 */
export function formatYearMonthLabel(ymKey) {
  const match = String(ymKey || '').trim().match(YM_REGEX);
  if (!match) return String(ymKey || '');
  return `${Number(match[1])}년 ${Number(match[2])}월`;
}

/**
 * Formats '2026-12' -> '12월'.
 */
export function formatShortMonthLabel(ymKey) {
  const match = String(ymKey || '').trim().match(YM_REGEX);
  if (!match) return String(ymKey || '');
  return `${Number(match[2])}월`;
}

/**
 * Extracts 'YYYY-MM' from a meeting object (`dateOnly`, `date`, or 8-digit `id`) or date string.
 */
export function extractMeetingYearMonth(meetingOrDateStr) {
  const raw =
    typeof meetingOrDateStr === 'string'
      ? meetingOrDateStr
      : meetingOrDateStr?.dateOnly || meetingOrDateStr?.date || '';
  const text = String(raw || '').trim();

  const dashMatch = text.match(/^(\d{4})-(\d{2})/);
  if (dashMatch) {
    const monthNum = Number(dashMatch[2]);
    if (isValidMonthNum(monthNum)) {
      return `${dashMatch[1]}-${dashMatch[2]}`;
    }
  }

  const compactMatch = text.match(/^(\d{2})(\d{2})\d{2}/);
  if (compactMatch) {
    const monthNum = Number(compactMatch[2]);
    if (isValidMonthNum(monthNum)) {
      return `20${compactMatch[1]}-${compactMatch[2]}`;
    }
  }

  if (typeof meetingOrDateStr === 'object' && meetingOrDateStr !== null) {
    const idText = String(meetingOrDateStr.id || '').trim();
    const idMatch = idText.match(/^(\d{2})(\d{2})\d{4}$/);
    if (idMatch) {
      const monthNum = Number(idMatch[2]);
      if (isValidMonthNum(monthNum)) {
        return `20${idMatch[1]}-${idMatch[2]}`;
      }
    }
  }

  return '';
}

/**
 * Computes navigable month boundaries and active settled months from Healing78 scored meetings.
 */
export function getAvailableRankingMonthBounds(
  meetings = [],
  currentYm = getCurrentYearMonth().ymKey
) {
  const monthSet = new Set();

  for (const mtg of meetings || []) {
    if (!isHealing78ScoredMeeting(mtg)) continue;
    if (mtg.status !== 'settled') continue;
    const attendees = getMeetingConfirmedUids(mtg);
    if (!isMeetingEligibleForBungScore(attendees.length)) continue;
    const ym = extractMeetingYearMonth(mtg);
    if (ym) monthSet.add(ym);
  }

  const activeMonthsDesc = Array.from(monthSet).sort((a, b) =>
    b.localeCompare(a)
  );
  const latestActiveYm = activeMonthsDesc[0] || null;
  const earliestActive =
    activeMonthsDesc.length > 0
      ? activeMonthsDesc[activeMonthsDesc.length - 1]
      : currentYm;
  const minYm = earliestActive > currentYm ? currentYm : earliestActive;
  const maxYm =
    latestActiveYm && latestActiveYm > currentYm ? latestActiveYm : currentYm;

  return {
    minYm,
    maxYm,
    latestActiveYm,
    activeMonthsDesc
  };
}

/**
 * Returns the nearest active month strictly before `selectedYm`, or null.
 */
export function findNearestPreviousActiveMonth(
  activeMonthsDesc = [],
  selectedYm
) {
  if (!selectedYm || !Array.isArray(activeMonthsDesc)) return null;
  const candidates = activeMonthsDesc
    .filter((ym) => typeof ym === 'string' && ym < selectedYm)
    .sort((a, b) => b.localeCompare(a));
  return candidates[0] || null;
}

/**
 * Aggregates attendance, base, expedition, and total bung scores for a single 'YYYY-MM' month.
 */
export function computeMonthlyRankingStats({
  meetings = [],
  members = [],
  yearMonth,
  regionAliases = {}
}) {
  const statsByUid = new Map();
  if (!yearMonth) {
    return { statsByUid, meetingCount: 0 };
  }

  const memberByUid = new Map();
  for (const m of members || []) {
    if (m?.uid) memberByUid.set(m.uid, m);
  }
  const { subToPrimary } = buildSubUidToPrimaryMap(members);

  let meetingCount = 0;

  for (const mtg of meetings || []) {
    if (!isHealing78ScoredMeeting(mtg)) continue;
    if (mtg.status !== 'settled') continue;
    if (extractMeetingYearMonth(mtg) !== yearMonth) continue;

    const attendees = getMeetingConfirmedUids(mtg);
    if (!isMeetingEligibleForBungScore(attendees.length)) continue;

    meetingCount += 1;
    const seenPrimaryUids = new Set();

    for (const rawUid of attendees) {
      const primaryUid = memberByUid.has(rawUid)
        ? rawUid
        : subToPrimary.get(rawUid) || '';
      if (!primaryUid || seenPrimaryUids.has(primaryUid)) continue;

      const mem = memberByUid.get(primaryUid);
      if (!mem) continue;
      seenPrimaryUids.add(primaryUid);

      const calc = calculateMeetingScoreForMember(
        mem,
        mtg.location,
        regionAliases,
        { participantCount: attendees.length }
      );
      const snapEarned =
        mtg.memberScoreSnapshots?.[rawUid]?.earned ??
        mtg.memberScoreSnapshots?.[mem.uid]?.earned;
      const earned =
        snapEarned !== undefined && snapEarned !== null
          ? Number(snapEarned)
          : calc.total;

      let base = 0;
      let expedition = 0;
      if (earned > 0) {
        if (earned === calc.total) {
          base = calc.base;
          expedition = calc.expedition;
        } else {
          base = 1;
          expedition = Math.max(0, earned - 1);
        }
      }

      const prev = statsByUid.get(mem.uid) || {
        attendanceCount: 0,
        baseScore: 0,
        expeditionScore: 0,
        totalScore: 0
      };
      statsByUid.set(mem.uid, {
        attendanceCount: prev.attendanceCount + 1,
        baseScore: prev.baseScore + base,
        expeditionScore: prev.expeditionScore + expedition,
        totalScore: prev.totalScore + (earned > 0 ? earned : 0)
      });
    }
  }

  return { statsByUid, meetingCount };
}
