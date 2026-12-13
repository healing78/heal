/**
 * Pure Business Rules for Multi-Community Spaces, Scoped Meetings, and Social Feed.
 * UI-independent module safe for browser and Node ESM execution.
 */

import { formatMemberNickname, isAdminUser, isSuperAdmin } from './communityRules.js';

export const HEALING78_SPACE_ID = 'healing78';

export const SPACE_CATEGORIES = [
  { key: 'social', label: '친목·번개' },
  { key: 'game', label: '보드·게임' },
  { key: 'sports', label: '운동' },
  { key: 'food', label: '맛집·카페' },
  { key: 'hobby', label: '취미·스터디' },
  { key: 'etc', label: '기타' }
];

export function getSpaceCategoryLabel(categoryKey) {
  if (!categoryKey) return '';
  const found = SPACE_CATEGORIES.find((c) => c.key === String(categoryKey));
  return found ? found.label : '';
}

export function normalizeSpaceVisibility(val) {
  return val === 'public' ? 'public' : 'private';
}

export function normalizeSpaceJoinPolicy(val) {
  return val === 'approval' ? 'approval' : 'open';
}

export function isPublicSpace(space) {
  return Boolean(space && space.visibility === 'public');
}

export function getSpaceJoinRequestsList(space) {
  const raw =
    space?.joinRequests && typeof space.joinRequests === 'object'
      ? space.joinRequests
      : {};
  return Object.entries(raw)
    .filter(([, val]) => val && typeof val === 'object')
    .map(([uid, val]) => ({
      uid: String(val.uid || uid),
      displayName: String(val.displayName || '회원').trim() || '회원',
      message: String(val.message || '').trim(),
      requestedAt: String(val.requestedAt || '')
    }))
    .sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)));
}

export function hasPendingSpaceJoinRequest(uid, space) {
  if (!uid || !space?.joinRequests || typeof space.joinRequests !== 'object') {
    return false;
  }
  return Boolean(space.joinRequests[String(uid)]);
}

const BASE36_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
const HASHTAG_REGEX = /#([\uAC00-\uD7A3\u3131-\u318E\u1100-\u11FFa-zA-Z0-9_]+)/g;
const MAX_HASHTAGS = 10;

/**
 * Generates a Base36 lowercase token using Web/Node crypto when available.
 */
export function generateSecureToken(prefix = '', length = 10) {
  const targetLength = Math.max(1, Math.floor(Number(length) || 10));
  let token = '';

  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const bytes = new Uint8Array(targetLength * 2);
    while (token.length < targetLength) {
      cryptoObj.getRandomValues(bytes);
      for (let i = 0; i < bytes.length && token.length < targetLength; i += 1) {
        if (bytes[i] < 252) {
          token += BASE36_CHARS[bytes[i] % 36];
        }
      }
    }
  } else {
    while (token.length < targetLength) {
      token += BASE36_CHARS[Math.floor(Math.random() * 36)];
    }
  }

  const cleanPrefix = String(prefix || '').trim();
  return cleanPrefix ? `${cleanPrefix}_${token}` : token;
}

/**
 * Generates a unique private space document ID.
 */
export function generateSpaceId() {
  return generateSecureToken('spc', 10);
}

/**
 * Generates a private/standalone meeting ID prefixed with pm_YYMMDD_.
 */
export function generatePrivateMeetingId(dateOnly) {
  const digits = String(dateOnly || '').replace(/\D/g, '');
  let yymmdd = '';
  if (digits.length >= 8) {
    yymmdd = digits.slice(2, 8);
  } else if (digits.length === 6) {
    yymmdd = digits;
  } else {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    yymmdd = `${yy}${mm}${dd}`;
  }
  return `pm_${yymmdd}_${generateSecureToken('', 6)}`;
}

/**
 * Generates an invite token for spaces, meetings, or game rooms.
 */
export function generateInviteToken(prefix = 'inv') {
  return generateSecureToken(prefix, 10);
}

/**
 * Checks whether a Healing78 meeting is hidden as a secret meeting.
 */
export function isHealing78SecretMeeting(meeting) {
  return Boolean(meeting && meeting.visibility === 'secret');
}

/**
 * Checks whether a Healing78 meeting counts toward official bung scores.
 * Public meetings always count; secret meetings count only when scoreEnabled === true.
 */
export function isHealing78ScoredMeeting(meeting) {
  return (
    Boolean(meeting) &&
    meeting.requestAttendance !== false &&
    (!isHealing78SecretMeeting(meeting) || meeting.scoreEnabled === true)
  );
}

/**
 * Checks whether a user (or invite token holder) can view a Healing78 meeting.
 */
export function canViewHealing78Meeting(
  meeting,
  currentUser,
  communityConfig = {},
  activeInviteToken = ''
) {
  if (!meeting) return false;
  if (!isHealing78SecretMeeting(meeting)) return true;

  if (activeInviteToken && meeting.inviteToken && activeInviteToken === meeting.inviteToken) {
    return true;
  }

  if (!currentUser) return false;

  if (isAdminUser(currentUser, communityConfig)) {
    return true;
  }

  const userUids = [
    currentUser.uid,
    ...(Array.isArray(currentUser.subUids) ? currentUser.subUids : [])
  ].filter(Boolean);
  if (userUids.length === 0) return false;

  const permittedSet = new Set(
    [
      meeting.hostUid,
      meeting.treasurerUid,
      ...(Array.isArray(meeting.allowedUids) ? meeting.allowedUids : []),
      ...(Array.isArray(meeting.applicants) ? meeting.applicants : []),
      ...(Array.isArray(meeting.confirmedParticipants) ? meeting.confirmedParticipants : [])
    ].filter(Boolean)
  );

  return userUids.some((uid) => permittedSet.has(uid));
}

/**
 * Checks whether the given UID is the owner of a private space.
 */
export function isSpaceOwner(uid, space) {
  return Boolean(uid && space && space.ownerUid === uid);
}

/**
 * Checks whether the given UID can administer a private space.
 */
export function canManageSpace(uid, space, isHealingLeaderOrMaster = false) {
  return Boolean(
    uid &&
      space &&
      (isHealingLeaderOrMaster ||
        space.ownerUid === uid ||
        (Array.isArray(space.adminUids) && space.adminUids.includes(uid)))
  );
}

/**
 * Checks whether the given UID belongs to a private space.
 */
export function isSpaceMember(uid, space) {
  return Boolean(
    uid &&
      space &&
      (space.ownerUid === uid ||
        (Array.isArray(space.memberUids) && space.memberUids.includes(uid)))
  );
}

/**
 * Checks whether a UID (or active invite token) can access a private or standalone meeting.
 */
export function canAccessPrivateMeeting(
  uid,
  meeting,
  space = null,
  activeInviteToken = '',
  isHealingLeaderOrMaster = false
) {
  if (!meeting) return false;

  if (
    activeInviteToken &&
    meeting.inviteEnabled !== false &&
    meeting.inviteToken &&
    activeInviteToken === meeting.inviteToken
  ) {
    return true;
  }

  if (!uid) return false;
  if (isHealingLeaderOrMaster) return true;

  const allowedUids = Array.isArray(meeting.allowedUids) ? meeting.allowedUids : [];
  if (meeting.scopeType === 'space') {
    return (
      isSpaceMember(uid, space) ||
      allowedUids.includes(uid) ||
      meeting.hostUid === uid ||
      meeting.treasurerUid === uid
    );
  }

  const applicants = Array.isArray(meeting.applicants) ? meeting.applicants : [];
  const confirmed = Array.isArray(meeting.confirmedParticipants)
    ? meeting.confirmedParticipants
    : [];

  return (
    meeting.hostUid === uid ||
    meeting.treasurerUid === uid ||
    allowedUids.includes(uid) ||
    applicants.includes(uid) ||
    confirmed.includes(uid)
  );
}

/**
 * Checks whether a UID can manage/edit/settle a private or standalone meeting.
 */
export function canManagePrivateMeeting(
  uid,
  meeting,
  space = null,
  isHealingLeaderOrMaster = false
) {
  return Boolean(
    uid &&
      meeting &&
      (isHealingLeaderOrMaster ||
        meeting.hostUid === uid ||
        meeting.treasurerUid === uid ||
        (meeting.scopeType === 'space' && canManageSpace(uid, space, isHealingLeaderOrMaster)))
  );
}

/**
 * Enforces strict same-space repost/quote isolation.
 */
export function canRepostAcrossSpaces(sourcePost, targetSpaceId) {
  return Boolean(sourcePost && targetSpaceId && sourcePost.spaceId === targetSpaceId);
}

/**
 * Extracts up to 10 deduplicated hashtags from post text (no # prefix, ASCII lowercased).
 */
export function extractHashtags(text = '') {
  const str = String(text || '');
  if (!str) return [];

  const tags = [];
  const seen = new Set();
  const regex = new RegExp(HASHTAG_REGEX.source, 'g');
  let match;

  while ((match = regex.exec(str)) !== null) {
    const normalized = match[1].replace(/[A-Z]/g, (ch) => ch.toLowerCase());
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    tags.push(normalized);
    if (tags.length >= MAX_HASHTAGS) break;
  }

  return tags;
}

/**
 * Formats a member's display name according to scope rules.
 */
export function formatScopedUserName(member, scopeKind = 'healing78') {
  if (scopeKind === 'healing78') {
    if (!member) return '';
    const formatted = formatMemberNickname(member);
    return formatted || member.displayName || member.nickname || '';
  }
  return member?.displayName || member?.realName || member?.nickname || '참석자';
}

/**
 * Merges space member profiles, meeting participant profiles, and matching global user
 * into standardized member objects for scoped meetings.
 */
export function buildScopedMembersList(meeting, space = null, globalUser = null) {
  const uidSet = new Set();
  const addUid = (uid) => {
    if (uid && typeof uid === 'string') uidSet.add(uid);
  };
  const addUids = (arr) => {
    if (Array.isArray(arr)) arr.forEach(addUid);
  };

  const spaceProfiles =
    space?.memberProfiles && typeof space.memberProfiles === 'object' ? space.memberProfiles : {};
  const meetingProfiles =
    meeting?.participantProfiles && typeof meeting.participantProfiles === 'object'
      ? meeting.participantProfiles
      : {};

  Object.keys(spaceProfiles).forEach(addUid);
  Object.keys(meetingProfiles).forEach(addUid);
  addUid(space?.ownerUid);
  addUids(space?.adminUids);
  addUids(space?.memberUids);

  addUid(meeting?.hostUid);
  addUid(meeting?.treasurerUid);
  addUids(meeting?.allowedUids);
  addUids(meeting?.applicants);
  addUids(meeting?.confirmedParticipants);
  addUids(meeting?.loungeVisitors);
  if (Array.isArray(meeting?.rounds)) {
    meeting.rounds.forEach((round) => addUids(round?.participants));
  }

  return Array.from(uidSet).map((uid) => {
    const sp = spaceProfiles[uid] || {};
    const mp = meetingProfiles[uid] || {};
    const gu = globalUser && globalUser.uid === uid ? globalUser : null;

    const displayName =
      mp.displayName ||
      sp.displayName ||
      mp.realName ||
      sp.realName ||
      gu?.displayName ||
      gu?.realName ||
      gu?.nickname ||
      '참석자';
    const role = mp.role || sp.role || 'Member';
    const bankAccount = mp.bankAccount || sp.bankAccount || gu?.bankAccount || '';

    return {
      uid,
      realName: displayName,
      displayName,
      city: '',
      homeCity: '',
      maritalStatus: '',
      gender: '',
      role,
      attendanceCount: 1,
      baseScore: 0,
      expeditionScore: 0,
      eventScore: 0,
      totalScore: 0,
      entryBadge: '',
      customBadge: '',
      bankAccount
    };
  });
}

/**
 * Builds normalized scope metadata for Healing78, private space, or standalone meetings.
 */
export function buildMeetingScope({
  meeting,
  kind,
  space = null,
  currentUid = '',
  healingMember = null,
  communityConfig = {}
}) {
  const resolvedKind =
    kind ||
    (meeting?.scopeType === 'space'
      ? 'space'
      : meeting?.scopeType === 'standalone'
        ? 'standalone'
        : 'healing78');

  const safeMeetingId = meeting?.id ? encodeURIComponent(String(meeting.id)) : '';
  const inviteToken = meeting?.inviteToken || '';

  if (resolvedKind === 'space') {
    const resolvedSpaceId = space?.id || meeting?.spaceId || '';
    const encodedSpaceId = encodeURIComponent(String(resolvedSpaceId));
    return {
      kind: 'space',
      spaceId: resolvedSpaceId,
      spaceName: space?.name || '모임 공간',
      scoreEnabled: false,
      isSpaceAdmin: canManageSpace(currentUid, space),
      canDeleteMeeting: canManagePrivateMeeting(currentUid, meeting, space),
      baseSharePath: safeMeetingId
        ? `/s/${encodedSpaceId}/meetings/${safeMeetingId}`
        : `/s/${encodedSpaceId}/meetings`,
      inviteToken
    };
  }

  if (resolvedKind === 'standalone') {
    return {
      kind: 'standalone',
      spaceId: null,
      spaceName: '프라이빗 모임',
      scoreEnabled: false,
      isSpaceAdmin: false,
      canDeleteMeeting: Boolean(currentUid && meeting && meeting.hostUid === currentUid),
      baseSharePath: safeMeetingId ? `/p/${safeMeetingId}` : '/p',
      inviteToken
    };
  }

  return {
    kind: 'healing78',
    spaceId: HEALING78_SPACE_ID,
    spaceName: '힐링78',
    scoreEnabled: isHealing78ScoredMeeting(meeting),
    isSpaceAdmin: Boolean(healingMember && isAdminUser(healingMember, communityConfig)),
    canDeleteMeeting: Boolean(
      healingMember &&
        (healingMember.role === 'Leader' || isSuperAdmin(healingMember, communityConfig))
    ),
    baseSharePath: safeMeetingId ? `/meetings/${safeMeetingId}` : '/meetings',
    inviteToken
  };
}
