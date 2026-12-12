/**
 * Pure Business Rules for @Mentions (Individual + Group @전체/@all/@참석자),
 * Korean Choseong Autocomplete, Safe Tokenization, and Unread Mentions Inbox.
 * UI-independent module safe for browser and Node ESM execution.
 */

import { formatMemberNickname, isAdminUser } from './communityRules.js';
import {
  canAccessPrivateMeeting,
  canViewHealing78Meeting,
  formatScopedUserName,
  HEALING78_SPACE_ID,
  isHealing78SecretMeeting,
  isSpaceMember
} from './spaceRules.js';
import {
  canUserAccessMeetingLounge,
  parseCommentTimestamp,
  toSortTimestampMs
} from './messageStreamAggregator.js';

export const MENTION_GROUP_ALL = 'all';
export const MENTION_GROUP_ATTENDEES = 'attendees';

const HANGUL_CHOSEONG = [
  'ㄱ',
  'ㄲ',
  'ㄴ',
  'ㄷ',
  'ㄸ',
  'ㄹ',
  'ㅁ',
  'ㅂ',
  'ㅃ',
  'ㅅ',
  'ㅆ',
  'ㅇ',
  'ㅈ',
  'ㅉ',
  'ㅊ',
  'ㅋ',
  'ㅌ',
  'ㅍ',
  'ㅎ'
];

const INACTIVE_OR_UNAPPROVED_ROLES = new Set([
  'OnLeave',
  'Wanderer',
  'Expelled',
  'Withdrawn'
]);

const ACTIVE_MENTION_QUERY_REGEX = /(?:^|[\s([{"'.,!?])@([^\s@#]{0,20})$/;
const MENTION_BOUNDARY_BEFORE_REGEX = /[\s([{"'.,!?]/;
const MENTION_VALID_SUFFIX_REGEX =
  /^(?:$|[\s.,!?:;)\]}"'~…]|(?:님들|님|씨|야|아|이|가|은|는|을|를|의|에서|에게서|에게|께|도|만|이랑|랑|와|과|한테|보고|부터|까지)(?=$|[\s.,!?:;)\]}"'~…]))/;
const HASHTAG_BODY_REGEX = /^([\uAC00-\uD7A3\u3131-\u318E\u1100-\u11FFa-zA-Z0-9_]+)/;

/**
 * Extracts Hangul initial consonants (초성) for consonant-only autocomplete matching.
 */
export function extractKoreanChoseong(str = '') {
  let out = '';
  for (const ch of String(str || '')) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) {
      const idx = Math.floor((code - 0xac00) / 588);
      out += HANGUL_CHOSEONG[idx] || ch;
    } else if (code >= 0x3131 && code <= 0x314e) {
      out += ch;
    } else {
      out += ch.toLowerCase();
    }
  }
  return out;
}

function collectMeetingParticipantUids(meeting) {
  const set = new Set();
  if (!meeting) return set;
  if (meeting.hostUid) set.add(String(meeting.hostUid));
  if (meeting.treasurerUid) set.add(String(meeting.treasurerUid));
  const arrays = [
    meeting.applicants,
    meeting.confirmedParticipants,
    meeting.loungeVisitors
  ];
  for (const arr of arrays) {
    if (!Array.isArray(arr)) continue;
    for (const u of arr) {
      if (u) set.add(String(u));
    }
  }
  if (Array.isArray(meeting.rounds)) {
    for (const r of meeting.rounds) {
      if (!Array.isArray(r?.participants)) continue;
      for (const u of r.participants) {
        if (u) set.add(String(u));
      }
    }
  }
  return set;
}

function matchesUidWithSubs(uid, subUids, targetSet) {
  if (!targetSet || targetSet.size === 0) return false;
  if (uid && targetSet.has(String(uid))) return true;
  if (Array.isArray(subUids)) {
    return subUids.some((s) => s && targetSet.has(String(s)));
  }
  return false;
}

/**
 * Builds space-isolated @mention candidates (group mentions + scoped members).
 */
export function buildMentionCandidates({
  scopeKind = 'healing78',
  members = [],
  space = null,
  meeting = null,
  includeGroupAll = true,
  includeGroupAttendees = false,
  excludeUid = ''
} = {}) {
  const candidates = [];
  const cleanExclude = String(excludeUid || '');
  const participantSet = collectMeetingParticipantUids(meeting);

  if (includeGroupAll) {
    candidates.push({
      key: 'group:all',
      kind: 'group',
      groupKey: MENTION_GROUP_ALL,
      uid: '',
      label: '전체',
      subLabel: '@전체 · @all',
      aliases: ['모두'],
      searchKeys: ['전체', 'all', '모두', 'everyone'],
      priority: 100
    });
    candidates.push({
      key: 'group:all_en',
      kind: 'group',
      groupKey: MENTION_GROUP_ALL,
      uid: '',
      label: 'all',
      subLabel: '전체 멤버',
      aliases: [],
      searchKeys: ['all', '전체'],
      priority: 99
    });
  }

  if (includeGroupAttendees) {
    candidates.push({
      key: 'group:attendees',
      kind: 'group',
      groupKey: MENTION_GROUP_ATTENDEES,
      uid: '',
      label: '참석자',
      subLabel: '모임 참석자',
      aliases: [],
      searchKeys: ['참석자', 'attendees'],
      priority: 98
    });
  }

  if (scopeKind === 'healing78') {
    for (const m of members || []) {
      if (!m?.uid) continue;
      if (INACTIVE_OR_UNAPPROVED_ROLES.has(m.role)) continue;
      if (m.approvalStatus === 'pending' || m.approvalStatus === 'rejected') {
        continue;
      }
      if (m.isSimulation) continue;

      const label =
        String(m.realName || '').trim() ||
        String(m.displayName || m.nickname || '').trim();
      if (!label) continue;

      const subLabel = formatMemberNickname(m) || m.city || '';
      const aliases = Array.isArray(m.aliases)
        ? m.aliases.map((a) => String(a || '').trim()).filter(Boolean)
        : [];
      const searchKeys = Array.from(
        new Set([label, subLabel, ...aliases, String(m.city || '').trim()].filter(Boolean))
      );

      const isSelf =
        cleanExclude &&
        (String(m.uid) === cleanExclude ||
          (Array.isArray(m.subUids) &&
            m.subUids.some((s) => String(s) === cleanExclude)));
      const isParticipant = matchesUidWithSubs(m.uid, m.subUids, participantSet);

      candidates.push({
        key: `member:${m.uid}`,
        kind: 'member',
        groupKey: '',
        uid: String(m.uid),
        label,
        subLabel,
        aliases,
        searchKeys,
        priority: isSelf ? -10 : isParticipant ? 20 : 10
      });
    }
    return candidates;
  }

  if (scopeKind === 'space' && space) {
    const uidSet = new Set();
    if (space.ownerUid) uidSet.add(String(space.ownerUid));
    if (Array.isArray(space.adminUids)) {
      space.adminUids.forEach((u) => u && uidSet.add(String(u)));
    }
    if (Array.isArray(space.memberUids)) {
      space.memberUids.forEach((u) => u && uidSet.add(String(u)));
    }
    if (space.memberProfiles && typeof space.memberProfiles === 'object') {
      Object.keys(space.memberProfiles).forEach((u) => u && uidSet.add(String(u)));
    }

    const adminSet = new Set(
      (Array.isArray(space.adminUids) ? space.adminUids : []).map(String)
    );

    for (const uid of uidSet) {
      const spProfile = space.memberProfiles?.[uid] || {};
      const mtgProfile = meeting?.participantProfiles?.[uid] || {};
      const label =
        String(
          spProfile.displayName ||
            spProfile.realName ||
            spProfile.nickname ||
            mtgProfile.displayName ||
            mtgProfile.realName ||
            ''
        ).trim() || '멤버';
      const roleLabel =
        String(space.ownerUid) === uid
          ? '방장'
          : adminSet.has(uid)
            ? '운영'
            : '멤버';
      const isSelf = cleanExclude && uid === cleanExclude;
      const isParticipant = participantSet.has(uid);

      candidates.push({
        key: `member:${uid}`,
        kind: 'member',
        groupKey: '',
        uid,
        label,
        subLabel: roleLabel,
        aliases: [],
        searchKeys: [label],
        priority: isSelf ? -10 : isParticipant ? 20 : 10
      });
    }
    return candidates;
  }

  // Standalone / scoped meeting pool
  const seenUids = new Set();
  const profilePool = [...(members || [])];
  if (meeting?.participantProfiles && typeof meeting.participantProfiles === 'object') {
    for (const [uid, prof] of Object.entries(meeting.participantProfiles)) {
      if (!uid) continue;
      profilePool.push({ uid, ...prof });
    }
  }
  for (const m of profilePool) {
    if (!m?.uid) continue;
    const uid = String(m.uid);
    if (seenUids.has(uid)) continue;
    seenUids.add(uid);

    const label =
      String(m.displayName || m.realName || m.nickname || '').trim() || '참석자';
    const isSelf = cleanExclude && uid === cleanExclude;
    const isParticipant = participantSet.has(uid);

    const subLabel =
      String(meeting?.hostUid || '') === uid
        ? '모임장'
        : m.role === 'owner'
          ? '방장'
          : m.role === 'admin'
            ? '운영'
            : '참석자';

    candidates.push({
      key: `member:${uid}`,
      kind: 'member',
      groupKey: '',
      uid,
      label,
      subLabel,
      aliases: [],
      searchKeys: [label],
      priority: isSelf ? -10 : isParticipant ? 20 : 10
    });
  }

  return candidates;
}

/**
 * Finds an active `@query` ending at `caretIndex`, skipping email-like patterns.
 */
export function findActiveMentionQuery(text = '', caretIndex = null) {
  const str = String(text || '');
  const end =
    typeof caretIndex === 'number' && caretIndex >= 0
      ? Math.min(caretIndex, str.length)
      : str.length;
  const before = str.slice(0, end);
  const match = before.match(ACTIVE_MENTION_QUERY_REGEX);
  if (!match) return null;

  const query = match[1] || '';
  const start = before.length - query.length - 1;
  if (start < 0 || before[start] !== '@') return null;

  return {
    start,
    end,
    query
  };
}

/**
 * Filters and ranks mention candidates by exact, prefix, substring, and Hangul choseong match.
 */
export function filterMentionCandidates(
  candidates = [],
  query = '',
  maxCount = 8
) {
  const q = String(query || '').trim().toLowerCase();
  const list = Array.isArray(candidates) ? candidates : [];

  if (!q) {
    return list
      .filter((c) => c && c.key !== 'group:all_en')
      .sort((a, b) => {
        const pDiff = (b.priority || 0) - (a.priority || 0);
        if (pDiff !== 0) return pDiff;
        return String(a.label || '').localeCompare(String(b.label || ''), 'ko');
      })
      .slice(0, maxCount);
  }

  const isAsciiQuery = /^[a-zA-Z]+$/.test(q);
  const isChoseongQuery = /^[\u3131-\u314e]+$/.test(q);
  const queryChoseong = isChoseongQuery ? extractKoreanChoseong(q) : '';

  const scored = [];
  for (const c of list) {
    if (!c) continue;
    if (c.key === 'group:all_en' && !isAsciiQuery) continue;

    const keys = Array.from(
      new Set(
        [c.label, ...(Array.isArray(c.searchKeys) ? c.searchKeys : [])]
          .filter(Boolean)
          .map((s) => String(s).trim())
      )
    );
    const labelLower = String(c.label || '').toLowerCase();

    let matchScore = 0;
    if (labelLower === q) {
      matchScore = 6;
    } else if (labelLower.startsWith(q)) {
      matchScore = 5;
    } else if (keys.some((k) => k.toLowerCase() === q)) {
      matchScore = 4;
    } else if (keys.some((k) => k.toLowerCase().startsWith(q))) {
      matchScore = 3;
    } else if (
      labelLower.includes(q) ||
      keys.some((k) => k.toLowerCase().includes(q))
    ) {
      matchScore = 2;
    } else if (isChoseongQuery) {
      const choseongKeys = keys.map((k) => extractKoreanChoseong(k));
      if (
        choseongKeys.some(
          (ck) => ck.startsWith(queryChoseong) || ck.includes(queryChoseong)
        )
      ) {
        matchScore = 1;
      }
    }

    if (matchScore > 0) {
      scored.push({ candidate: c, matchScore });
    }
  }

  scored.sort((a, b) => {
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    const pDiff = (b.candidate.priority || 0) - (a.candidate.priority || 0);
    if (pDiff !== 0) return pDiff;
    const lenDiff =
      String(a.candidate.label || '').length -
      String(b.candidate.label || '').length;
    if (lenDiff !== 0) return lenDiff;
    return String(a.candidate.label || '').localeCompare(
      String(b.candidate.label || ''),
      'ko'
    );
  });

  return scored.slice(0, maxCount).map((s) => s.candidate);
}

/**
 * Replaces the active `@query` slice with `@label ` and returns next text + caret position.
 */
export function applyMentionCandidate(text = '', activeQuery, candidate) {
  const str = String(text || '');
  if (!activeQuery || !candidate?.label) {
    return { nextText: str, nextCaret: str.length };
  }
  const prefix = str.slice(0, activeQuery.start);
  const suffix = str.slice(activeQuery.end);
  const needsSpace = !suffix.startsWith(' ');
  const tokenText = `@${candidate.label}${needsSpace ? ' ' : ''}`;
  const nextText = `${prefix}${tokenText}${suffix}`;
  const nextCaret =
    prefix.length + tokenText.length + (needsSpace ? 0 : 1);
  return { nextText, nextCaret };
}

function buildSortedMatchEntries(candidates = [], explicitList = []) {
  const byLabelLower = new Map();

  const registerEntry = (label, entry) => {
    const clean = String(label || '').trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    const existing = byLabelLower.get(lower);
    if (!existing || (entry.isExplicit && !existing.isExplicit)) {
      byLabelLower.set(lower, {
        label: clean,
        lower,
        kind: entry.kind,
        uid: entry.uid || '',
        groupKey: entry.groupKey || '',
        isExplicit: Boolean(entry.isExplicit)
      });
    }
  };

  // Fixed group aliases
  registerEntry('전체', { kind: 'group', groupKey: MENTION_GROUP_ALL });
  registerEntry('모두', { kind: 'group', groupKey: MENTION_GROUP_ALL });
  registerEntry('all', { kind: 'group', groupKey: MENTION_GROUP_ALL });
  registerEntry('참석자', { kind: 'group', groupKey: MENTION_GROUP_ATTENDEES });

  for (const c of candidates || []) {
    if (!c) continue;
    if (c.kind === 'group') {
      registerEntry(c.label, { kind: 'group', groupKey: c.groupKey || MENTION_GROUP_ALL });
      for (const al of c.aliases || []) {
        registerEntry(al, { kind: 'group', groupKey: c.groupKey || MENTION_GROUP_ALL });
      }
    } else if (c.uid) {
      registerEntry(c.label, { kind: 'member', uid: String(c.uid) });
      for (const al of c.aliases || []) {
        registerEntry(al, { kind: 'member', uid: String(c.uid) });
      }
    }
  }

  for (const ex of explicitList || []) {
    if (!ex?.label) continue;
    if (ex.kind === 'group' || ex.groupKey) {
      registerEntry(ex.label, {
        kind: 'group',
        groupKey: ex.groupKey || MENTION_GROUP_ALL,
        isExplicit: true
      });
    } else if (ex.uid) {
      registerEntry(ex.label, {
        kind: 'member',
        uid: String(ex.uid),
        isExplicit: true
      });
    }
  }

  return Array.from(byLabelLower.values()).sort(
    (a, b) => b.label.length - a.label.length
  );
}

function matchMentionAtPosition(str, atIndex, sortedEntries) {
  if (atIndex > 0 && !MENTION_BOUNDARY_BEFORE_REGEX.test(str[atIndex - 1])) {
    return null;
  }
  const rest = str.slice(atIndex + 1);
  if (!rest) return null;

  // Group English `@all` (case-insensitive, never matching `@allow`)
  const enAllMatch = rest.match(/^all(?![a-zA-Z0-9_])/i);
  if (enAllMatch) {
    const rawMatched = enAllMatch[0];
    const afterEn = rest.slice(rawMatched.length);
    if (MENTION_VALID_SUFFIX_REGEX.test(afterEn)) {
      return {
        rawToken: `@${rawMatched}`,
        length: 1 + rawMatched.length,
        kind: 'group',
        uid: '',
        groupKey: MENTION_GROUP_ALL,
        label: rawMatched
      };
    }
  }

  const restLower = rest.toLowerCase();
  for (const entry of sortedEntries) {
    if (entry.lower === 'all') continue;
    if (!restLower.startsWith(entry.lower)) continue;

    const after = rest.slice(entry.label.length);
    const isAsciiEntry = /^[a-zA-Z0-9_]+$/.test(entry.label);
    if (isAsciiEntry && /^[a-zA-Z0-9_]/.test(after)) {
      continue;
    }
    if (!MENTION_VALID_SUFFIX_REGEX.test(after)) {
      continue;
    }

    const exactSlice = rest.slice(0, entry.label.length);
    return {
      rawToken: `@${exactSlice}`,
      length: 1 + exactSlice.length,
      kind: entry.kind,
      uid: entry.uid,
      groupKey: entry.groupKey,
      label: exactSlice
    };
  }

  return null;
}

/**
 * Extracts mentionUids, mentionGroups, and structured mention entries from message text.
 */
export function extractMentionsFromText(
  text = '',
  candidates = [],
  explicitSelected = []
) {
  const str = String(text || '');
  if (!str) {
    return { mentionUids: [], mentionGroups: [], mentions: [] };
  }

  const sortedEntries = buildSortedMatchEntries(candidates, explicitSelected);
  const mentionUids = [];
  const seenUids = new Set();
  const mentionGroups = [];
  const seenGroups = new Set();
  const mentions = [];
  const seenMentionKeys = new Set();

  let i = 0;
  while (i < str.length) {
    if (str[i] === '@') {
      const hit = matchMentionAtPosition(str, i, sortedEntries);
      if (hit) {
        if (hit.kind === 'group' && hit.groupKey) {
          if (!seenGroups.has(hit.groupKey)) {
            seenGroups.add(hit.groupKey);
            mentionGroups.push(hit.groupKey);
          }
          const mKey = `group:${hit.groupKey}:${hit.label.toLowerCase()}`;
          if (!seenMentionKeys.has(mKey)) {
            seenMentionKeys.add(mKey);
            mentions.push({
              kind: 'group',
              uid: '',
              groupKey: hit.groupKey,
              label: hit.label
            });
          }
        } else if (hit.kind === 'member' && hit.uid) {
          if (!seenUids.has(hit.uid)) {
            seenUids.add(hit.uid);
            mentionUids.push(hit.uid);
          }
          const mKey = `member:${hit.uid}`;
          if (!seenMentionKeys.has(mKey)) {
            seenMentionKeys.add(mKey);
            mentions.push({
              kind: 'member',
              uid: hit.uid,
              groupKey: '',
              label: hit.label
            });
          }
        }
        i += hit.length;
        continue;
      }
    }
    i += 1;
  }

  return { mentionUids, mentionGroups, mentions };
}

/**
 * Single-pass tokenizer for `#hashtags` and `@mentions`.
 */
export function tokenizeTextWithMentionsAndHashtags(
  text = '',
  candidates = [],
  explicitMentions = []
) {
  const str = String(text || '');
  if (!str) return [];

  const sortedEntries = buildSortedMatchEntries(candidates, explicitMentions);
  const tokens = [];
  let textBuf = '';

  const flushText = () => {
    if (textBuf) {
      tokens.push({ type: 'text', value: textBuf });
      textBuf = '';
    }
  };

  let i = 0;
  while (i < str.length) {
    const ch = str[i];

    if (ch === '#') {
      const rest = str.slice(i + 1);
      const tagMatch = rest.match(HASHTAG_BODY_REGEX);
      if (tagMatch && tagMatch[1]) {
        flushText();
        const tag = tagMatch[1];
        tokens.push({
          type: 'hashtag',
          value: `#${tag}`,
          tag: tag.replace(/[A-Z]/g, (c) => c.toLowerCase())
        });
        i += 1 + tag.length;
        continue;
      }
    }

    if (ch === '@') {
      const hit = matchMentionAtPosition(str, i, sortedEntries);
      if (hit) {
        flushText();
        tokens.push({
          type: 'mention',
          value: hit.rawToken,
          kind: hit.kind,
          uid: hit.uid,
          groupKey: hit.groupKey,
          label: hit.label
        });
        i += hit.length;
        continue;
      }
    }

    textBuf += ch;
    i += 1;
  }

  flushText();
  return tokens;
}

function matchesScopeFilter(spaceId, kind, filterSpaceId) {
  if (!filterSpaceId || filterSpaceId === 'ALL') return true;
  if (filterSpaceId === 'healing78') return spaceId === HEALING78_SPACE_ID;
  if (filterSpaceId === 'mine') return spaceId !== HEALING78_SPACE_ID;
  if (filterSpaceId === 'space') {
    return kind === 'space' && spaceId !== HEALING78_SPACE_ID;
  }
  if (filterSpaceId === 'standalone') return kind === 'standalone';
  return spaceId === filterSpaceId;
}

/**
 * Aggregates every mention targeting `canonicalUid` (individual, subUid, or scoped group @전체/@all/@참석자)
 * across accessible posts, post replies, meeting comments, and individual lounge chat messages.
 */
export function buildUserMentionsInbox({
  canonicalUid = '',
  currentUser = null,
  isHealing78Member = false,
  members = [],
  spaces = [],
  posts = [],
  healingMeetings = [],
  privateMeetings = [],
  communityConfig = {},
  lastMentionSeenAt = '',
  filterSpaceId = 'ALL'
} = {}) {
  const actorUid = String(canonicalUid || currentUser?.uid || '');
  const userUids = new Set();
  if (actorUid) userUids.add(actorUid);
  if (currentUser?.uid) userUids.add(String(currentUser.uid));
  if (Array.isArray(currentUser?.subUids)) {
    currentUser.subUids.forEach((u) => u && userUids.add(String(u)));
  }

  if (userUids.size === 0) {
    return { items: [], unreadCount: 0 };
  }

  const myNames = new Set(
    [
      currentUser?.realName,
      currentUser?.displayName,
      currentUser?.nickname,
      ...(Array.isArray(currentUser?.aliases) ? currentUser.aliases : [])
    ]
      .map((s) => String(s || '').trim())
      .filter((s) => s && s !== '회원' && s !== '사용자')
  );

  const isHealingAdmin = Boolean(
    isHealing78Member && isAdminUser(currentUser, communityConfig)
  );

  const membersMap = new Map();
  for (const m of members || []) {
    if (m?.uid) membersMap.set(String(m.uid), m);
  }

  const spaceById = new Map();
  const accessibleSpaceIds = new Set();
  const spaceCandidatesMap = new Map();

  if (isHealing78Member) {
    accessibleSpaceIds.add(HEALING78_SPACE_ID);
    spaceCandidatesMap.set(
      HEALING78_SPACE_ID,
      buildMentionCandidates({
        scopeKind: 'healing78',
        members,
        includeGroupAll: true,
        excludeUid: ''
      })
    );
  }

  for (const sp of spaces || []) {
    if (!sp?.id) continue;
    const spId = String(sp.id);
    spaceById.set(spId, sp);
    if (isSpaceMember(actorUid, sp)) {
      accessibleSpaceIds.add(spId);
      spaceCandidatesMap.set(
        spId,
        buildMentionCandidates({
          scopeKind: 'space',
          space: sp,
          includeGroupAll: true,
          excludeUid: ''
        })
      );
    }
  }

  const items = [];

  const isMeetingParticipant = (mtg, includeCommenters = false) => {
    if (!mtg) return false;
    if (mtg.hostUid && userUids.has(String(mtg.hostUid))) return true;
    if (mtg.treasurerUid && userUids.has(String(mtg.treasurerUid))) return true;
    const arrs = [
      mtg.applicants,
      mtg.confirmedParticipants,
      mtg.loungeVisitors
    ];
    for (const arr of arrs) {
      if (Array.isArray(arr) && arr.some((u) => userUids.has(String(u)))) {
        return true;
      }
    }
    if (Array.isArray(mtg.rounds)) {
      for (const r of mtg.rounds) {
        if (
          Array.isArray(r?.participants) &&
          r.participants.some((u) => userUids.has(String(u)))
        ) {
          return true;
        }
      }
    }
    if (includeCommenters && Array.isArray(mtg.comments)) {
      if (mtg.comments.some((c) => c?.uid && userUids.has(String(c.uid)))) {
        return true;
      }
    }
    return false;
  };

  const resolveActorName = ({ uid, rawName, scopeKind, space = null, meeting = null }) => {
    if (scopeKind === 'healing78') {
      const m = uid ? membersMap.get(String(uid)) : null;
      if (m) return formatMemberNickname(m) || m.realName || rawName || '회원';
    }
    if (rawName && String(rawName).trim()) return String(rawName).trim();
    const prof =
      meeting?.participantProfiles?.[uid] ||
      space?.memberProfiles?.[uid] ||
      (uid && userUids.has(String(uid)) ? currentUser : null);
    if (prof) return formatScopedUserName(prof, scopeKind) || '참석자';
    return scopeKind === 'healing78' ? '회원' : '참석자';
  };

  const checkMyExplicitOrTextMatch = (
    obj,
    text,
    candidates,
    { allowAllGroup = true, allowAttendeesGroup = false, isParticipantForGroup = false } = {}
  ) => {
    const expUids = Array.isArray(obj?.mentionUids) ? obj.mentionUids : [];
    const expGroups = Array.isArray(obj?.mentionGroups) ? obj.mentionGroups : [];

    let individualMatched = expUids.some((u) => userUids.has(String(u)));
    if (!individualMatched && obj?.replyToUid && userUids.has(String(obj.replyToUid))) {
      individualMatched = true;
    }
    if (
      !individualMatched &&
      obj?.replyToAuthorName &&
      myNames.has(String(obj.replyToAuthorName).trim())
    ) {
      individualMatched = true;
    }

    const parsed = extractMentionsFromText(text || '', candidates);
    if (!individualMatched && parsed.mentionUids.some((u) => userUids.has(String(u)))) {
      individualMatched = true;
    }
    if (!individualMatched && myNames.size > 0 && text) {
      for (const myName of myNames) {
        const directCheck = extractMentionsFromText(text, [
          { kind: 'member', uid: actorUid, label: myName, aliases: [] }
        ]);
        if (directCheck.mentionUids.some((u) => userUids.has(String(u)))) {
          individualMatched = true;
          break;
        }
      }
    }

    const mergedGroups = Array.from(new Set([...expGroups, ...parsed.mentionGroups]));
    const groupMatched =
      isParticipantForGroup &&
      ((allowAllGroup && mergedGroups.includes(MENTION_GROUP_ALL)) ||
        (allowAttendeesGroup && mergedGroups.includes(MENTION_GROUP_ATTENDEES)));

    return {
      matched: individualMatched || groupMatched,
      isGroupOnly: !individualMatched && groupMatched,
      mentionUids: Array.from(new Set([...expUids, ...parsed.mentionUids])),
      mentionGroups: mergedGroups
    };
  };

  // 1. Posts & Post Replies
  for (const post of posts || []) {
    if (!post?.id || !post.spaceId) continue;
    const spId = String(post.spaceId);
    if (!accessibleSpaceIds.has(spId)) continue;
    const scopeKind = spId === HEALING78_SPACE_ID ? 'healing78' : 'space';
    if (!matchesScopeFilter(spId, scopeKind, filterSpaceId)) continue;

    const space = scopeKind === 'space' ? spaceById.get(spId) || null : null;
    const spaceName = scopeKind === 'healing78' ? '힐링78' : space?.name || '모임 공간';
    const candidates = spaceCandidatesMap.get(spId) || [];

    if (!userUids.has(String(post.authorUid || ''))) {
      const res = checkMyExplicitOrTextMatch(post, post.content, candidates, {
        allowAllGroup: true,
        allowAttendeesGroup: false,
        isParticipantForGroup: true
      });
      const sortMs = toSortTimestampMs(post.createdAt);
      if (res.matched && sortMs > 0) {
        items.push({
          id: `mnt:post:${post.id}`,
          streamKind: 'mention',
          sourceKind: 'post',
          badgeLabel: res.isGroupOnly ? '전체 멘션' : '게시글 멘션',
          spaceId: spId,
          spaceName,
          scopeKind,
          actorUid: String(post.authorUid || ''),
          actorName: resolveActorName({
            uid: post.authorUid,
            rawName: post.authorName,
            scopeKind,
            space
          }),
          contextTitle: post.attachedMeeting?.title || '',
          content: String(post.content || '').trim() || '게시글에서 회원님을 언급했습니다.',
          mentionUids: res.mentionUids,
          mentionGroups: res.mentionGroups,
          createdAt: post.createdAt,
          sortMs,
          target: {
            kind: 'post',
            scopeKind,
            spaceId: spId,
            postId: post.id
          }
        });
      }
    }

    const replies = Array.isArray(post.replies) ? post.replies : [];
    for (const rep of replies) {
      if (!rep?.id) continue;
      if (userUids.has(String(rep.authorUid || ''))) continue;

      const replyText = rep.replyToAuthorName
        ? `@${rep.replyToAuthorName} ${rep.content || ''}`.trim()
        : String(rep.content || '').trim();
      const res = checkMyExplicitOrTextMatch(rep, rep.content || '', candidates, {
        allowAllGroup: true,
        allowAttendeesGroup: false,
        isParticipantForGroup: true
      });
      const sortMs = toSortTimestampMs(rep.createdAt || post.updatedAt || post.createdAt);
      if (res.matched && sortMs > 0) {
        items.push({
          id: `mnt:reply:${post.id}:${rep.id}`,
          streamKind: 'mention',
          sourceKind: 'reply',
          badgeLabel: res.isGroupOnly ? '답글 전체 멘션' : '답글 멘션',
          spaceId: spId,
          spaceName,
          scopeKind,
          actorUid: String(rep.authorUid || ''),
          actorName: resolveActorName({
            uid: rep.authorUid,
            rawName: rep.authorName,
            scopeKind,
            space
          }),
          contextTitle: String(post.content || '').trim().slice(0, 28),
          content: replyText || '답글에서 회원님을 언급했습니다.',
          mentionUids: res.mentionUids,
          mentionGroups: res.mentionGroups,
          createdAt: rep.createdAt || post.createdAt,
          sortMs,
          target: {
            kind: 'post',
            scopeKind,
            spaceId: spId,
            postId: post.id,
            replyId: rep.id
          }
        });
      }
    }
  }

  // 2. Meeting Comments & Individual Lounge Chat Messages
  const scanMeeting = (mtg, scopeKind, space = null) => {
    const spaceId =
      scopeKind === 'healing78'
        ? HEALING78_SPACE_ID
        : scopeKind === 'space'
          ? space?.id || mtg.spaceId || ''
          : 'standalone';
    if (!matchesScopeFilter(spaceId, scopeKind, filterSpaceId)) return;

    const spaceName =
      scopeKind === 'healing78'
        ? isHealing78SecretMeeting(mtg)
          ? '비밀 모임'
          : '힐링78'
        : scopeKind === 'space'
          ? space?.name || '모임 공간'
          : '번개';

    const scopedList =
      scopeKind === 'healing78'
        ? members
        : scopeKind === 'standalone'
          ? Object.entries(mtg.participantProfiles || {}).map(([uid, prof]) => ({
              uid,
              ...prof
            }))
          : [];

    const mtgCandidates = buildMentionCandidates({
      scopeKind,
      members: scopedList,
      space,
      meeting: mtg,
      includeGroupAll: true,
      includeGroupAttendees: true,
      excludeUid: ''
    });

    const inMeetingWithComments = isMeetingParticipant(mtg, true);
    const comments = Array.isArray(mtg.comments) ? mtg.comments : [];
    for (let i = 0; i < comments.length; i += 1) {
      const cmt = comments[i];
      if (!cmt || !String(cmt.text || '').trim()) continue;
      if (userUids.has(String(cmt.uid || ''))) continue;

      const createdAt = parseCommentTimestamp(cmt, mtg);
      const sortMs = toSortTimestampMs(createdAt);
      if (!sortMs) continue;

      const res = checkMyExplicitOrTextMatch(cmt, cmt.text, mtgCandidates, {
        allowAllGroup: true,
        allowAttendeesGroup: true,
        isParticipantForGroup: inMeetingWithComments
      });

      if (res.matched) {
        items.push({
          id: `mnt:cmt:${mtg.id}:${cmt.id || i}`,
          streamKind: 'mention',
          sourceKind: 'meeting_comment',
          badgeLabel: res.isGroupOnly ? '일정 전체 멘션' : '일정 댓글 멘션',
          spaceId,
          spaceName,
          scopeKind,
          actorUid: String(cmt.uid || ''),
          actorName: resolveActorName({
            uid: cmt.uid,
            rawName: cmt.authorName,
            scopeKind,
            space,
            meeting: mtg
          }),
          contextTitle: mtg.title || '모임',
          content: String(cmt.text || '').trim(),
          mentionUids: res.mentionUids,
          mentionGroups: res.mentionGroups,
          createdAt,
          sortMs,
          target: {
            kind: 'meeting',
            scopeKind,
            spaceId,
            meetingId: mtg.id,
            focusSection: 'comments'
          }
        });
      }
    }

    const canSeeLounge = canUserAccessMeetingLounge({
      meeting: mtg,
      scopeKind,
      space,
      userUids,
      isHealingAdmin
    });
    if (canSeeLounge && mtg.requestAttendance !== false) {
      const inLoungeAsParticipant = isMeetingParticipant(mtg, false);
      const chatMessages = Array.isArray(mtg.chatMessages) ? mtg.chatMessages : [];
      for (let i = 0; i < chatMessages.length; i += 1) {
        const msg = chatMessages[i];
        if (!msg || !String(msg.text || '').trim()) continue;
        if (userUids.has(String(msg.senderUid || ''))) continue;

        const sortMs = toSortTimestampMs(msg.createdAt);
        if (!sortMs) continue;

        const res = checkMyExplicitOrTextMatch(msg, msg.text, mtgCandidates, {
          allowAllGroup: true,
          allowAttendeesGroup: true,
          isParticipantForGroup: inLoungeAsParticipant
        });

        if (res.matched) {
          items.push({
            id: `mnt:chat:${mtg.id}:${msg.id || i}`,
            streamKind: 'mention',
            sourceKind: 'lounge_chat',
            badgeLabel: res.isGroupOnly ? '대기실 전체 멘션' : '대기실 멘션',
            spaceId,
            spaceName,
            scopeKind,
            actorUid: String(msg.senderUid || ''),
            actorName: resolveActorName({
              uid: msg.senderUid,
              rawName: msg.senderName,
              scopeKind,
              space,
              meeting: mtg
            }),
            contextTitle: mtg.title || '모임',
            content: String(msg.text || '').trim(),
            mentionUids: res.mentionUids,
            mentionGroups: res.mentionGroups,
            createdAt: msg.createdAt,
            sortMs,
            target: {
              kind: 'lounge',
              scopeKind,
              spaceId,
              meetingId: mtg.id,
              loungeTab: 'chat'
            }
          });
        }
      }
    }
  };

  if (isHealing78Member) {
    for (const m of healingMeetings || []) {
      if (!m || !canViewHealing78Meeting(m, currentUser, communityConfig)) continue;
      scanMeeting(m, 'healing78', null);
    }
  }

  for (const pm of privateMeetings || []) {
    if (!pm) continue;
    const isSpaceMtg =
      pm.scopeType === 'space' || (pm.scopeType !== 'standalone' && Boolean(pm.spaceId));
    const scopeKind = isSpaceMtg ? 'space' : 'standalone';
    const space =
      scopeKind === 'space' && pm.spaceId
        ? spaceById.get(String(pm.spaceId)) || null
        : null;
    if (!canAccessPrivateMeeting(actorUid, pm, space)) continue;
    scanMeeting(pm, scopeKind, space);
  }

  items.sort((a, b) => (b.sortMs || 0) - (a.sortMs || 0));

  const lastSeenMs = toSortTimestampMs(lastMentionSeenAt);
  const unreadCount = items.filter((it) => (it.sortMs || 0) > lastSeenMs).length;

  return { items, unreadCount };
}
