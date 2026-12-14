/**
 * Unified Activity & Message Stream Aggregator
 * Projects existing real-time sources (comments, lounge chats, albums, games, meetings)
 * together with persisted `activityEvents`, enforcing strict scope & privacy rules.
 */

import { canViewMeetingAlbum } from '../services/randomBoxRegistry.js';
import { formatMemberNickname, isAdminUser } from './communityRules.js';
import {
  buildMeetingScope,
  canAccessPrivateMeeting,
  canManageSpace,
  canViewHealing78Meeting,
  formatScopedUserName,
  HEALING78_SPACE_ID,
  isHealing78SecretMeeting,
  isSpaceMember
} from './spaceRules.js';

export const ACTIVITY_CATEGORIES = [
  { key: 'all', label: '전체' },
  { key: 'mentions', label: '@나' },
  { key: 'posts', label: '글' },
  { key: 'chat', label: '대화' },
  { key: 'media', label: '사진' },
  { key: 'games', label: '게임' },
  { key: 'activity', label: '활동' }
];

const CHAT_BURST_WINDOW_MS = 15 * 60 * 1000;
const ALBUM_BURST_WINDOW_MS = 30 * 60 * 1000;
const MAX_STREAM_ITEMS = 300;

export function toSortTimestampMs(val) {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const raw = String(val).trim();
  if (!raw) return 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = Date.parse(`${raw}T12:00:00Z`);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function toSafeIso(val, fallbackMs = 0) {
  const ms = toSortTimestampMs(val) || fallbackMs;
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toISOString();
  } catch {
    return '';
  }
}

export function parseCommentTimestamp(comment, meeting = null) {
  if (!comment) return '';
  if (comment.createdAtIso) {
    const iso = toSafeIso(comment.createdAtIso);
    if (iso) return iso;
  }

  const idMatch = String(comment.id || '').match(/(\d{13})/);
  if (idMatch) {
    const epochMs = Number(idMatch[1]);
    if (Number.isFinite(epochMs) && epochMs > 1500000000000) {
      return new Date(epochMs).toISOString();
    }
  }

  const rawCreated = String(comment.createdAt || '').trim();
  if (/\d{4}-\d{2}-\d{2}/.test(rawCreated)) {
    const iso = toSafeIso(rawCreated);
    if (iso) return iso;
  }

  const datePart =
    meeting?.dateOnly || String(meeting?.date || '').slice(0, 10) || '';
  if (datePart && /^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    const timePart = /^\d{1,2}:\d{2}$/.test(rawCreated)
      ? `${rawCreated.padStart(5, '0')}:00`
      : '12:00:00';
    const combined = toSafeIso(`${datePart}T${timePart}+09:00`);
    if (combined) return combined;
  }

  return '';
}

function matchesSpaceFilter(spaceId, kind, filterSpaceId) {
  if (!filterSpaceId || filterSpaceId === 'ALL') return true;
  if (filterSpaceId === 'healing78') return spaceId === HEALING78_SPACE_ID;
  if (filterSpaceId === 'mine') return spaceId !== HEALING78_SPACE_ID;
  if (filterSpaceId === 'space') {
    return kind === 'space' && spaceId !== HEALING78_SPACE_ID;
  }
  if (filterSpaceId === 'standalone') return kind === 'standalone';
  return spaceId === filterSpaceId;
}

function buildUserUidSet(canonicalUid, currentUser) {
  const set = new Set();
  if (canonicalUid) set.add(String(canonicalUid));
  if (currentUser?.uid) set.add(String(currentUser.uid));
  if (Array.isArray(currentUser?.subUids)) {
    currentUser.subUids.forEach((u) => {
      if (u) set.add(String(u));
    });
  }
  return set;
}

function resolveMemberName({
  uid,
  rawName,
  scopeKind = 'healing78',
  membersMap,
  space = null,
  meeting = null,
  currentUser = null
}) {
  if (scopeKind === 'healing78') {
    const m = uid ? membersMap.get(String(uid)) : null;
    if (m) return formatMemberNickname(m) || m.realName || rawName || '회원';
  }
  if (rawName && String(rawName).trim()) return String(rawName).trim();
  const profile =
    meeting?.participantProfiles?.[uid] ||
    space?.memberProfiles?.[uid] ||
    (currentUser && currentUser.uid === uid ? currentUser : null);
  if (profile) {
    return formatScopedUserName(profile, scopeKind) || '참석자';
  }
  return scopeKind === 'healing78' ? '회원' : '참석자';
}

export function canUserAccessMeetingLounge({
  meeting,
  scopeKind,
  space = null,
  userUids,
  isHealingAdmin = false
}) {
  if (!meeting) return false;
  const isParticipant =
    (meeting.hostUid && userUids.has(String(meeting.hostUid))) ||
    (meeting.treasurerUid && userUids.has(String(meeting.treasurerUid))) ||
    (Array.isArray(meeting.applicants) &&
      meeting.applicants.some((u) => userUids.has(String(u)))) ||
    (Array.isArray(meeting.confirmedParticipants) &&
      meeting.confirmedParticipants.some((u) => userUids.has(String(u))));

  if (isParticipant) return true;
  if (scopeKind === 'healing78') return Boolean(isHealingAdmin);
  if (scopeKind === 'space' && space) {
    for (const uid of userUids) {
      if (canManageSpace(uid, space)) return true;
    }
  }
  return false;
}

function resolveEventBadgeAndCategory(eventType, explicitCategory) {
  switch (eventType) {
    case 'meeting_created':
      return { badgeLabel: '새 일정', category: explicitCategory || 'media' };
    case 'lounge_opened':
      return { badgeLabel: '대기실 오픈', category: explicitCategory || 'media' };
    case 'golden_bell':
      return { badgeLabel: '골든벨', category: explicitCategory || 'media' };
    case 'meeting_settled':
      return { badgeLabel: '정산 마감', category: explicitCategory || 'media' };
    case 'profile_updated':
      return { badgeLabel: '프로필 변경', category: explicitCategory || 'games' };
    case 'member_approved':
      return { badgeLabel: '신입 환영', category: explicitCategory || 'games' };
    case 'member_role_changed':
      return { badgeLabel: '승급', category: explicitCategory || 'games' };
    case 'notice_created':
      return { badgeLabel: '새 공지', category: explicitCategory || 'games' };
    case 'space_member_joined':
      return { badgeLabel: '공간 합류', category: explicitCategory || 'games' };
    case 'album_unlocked':
      return { badgeLabel: '랜덤박스', category: explicitCategory || 'media' };
    default:
      return { badgeLabel: '소식', category: explicitCategory || 'games' };
  }
}

function groupAlbumItemsIntoBursts({
  items,
  sourceKey,
  scopeKind,
  spaceId,
  spaceName,
  contextTitle,
  isLocked,
  target,
  resolveActorName
}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const normalized = items
    .map((media, idx) => {
      const url =
        media?.url || media?.dataUrl || media?.driveViewUrl || media?.thumbUrl || '';
      if (!url) return null;
      const ms = toSortTimestampMs(media.createdAt);
      if (!ms) return null;
      return {
        idx,
        media,
        url,
        thumbUrl: media.thumbUrl || url,
        uploaderUid: String(media.uploaderUid || ''),
        rawName: media.uploaderName || '',
        caption: String(media.caption || '').trim(),
        ms,
        createdAt: toSafeIso(media.createdAt, ms)
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.ms - a.ms);

  const bursts = [];
  for (const entry of normalized) {
    const existing = bursts.find(
      (b) =>
        b.uploaderUid === entry.uploaderUid &&
        Math.abs(b.latestMs - entry.ms) <= ALBUM_BURST_WINDOW_MS
    );
    if (existing) {
      existing.entries.push(entry);
      if (entry.ms > existing.latestMs) {
        existing.latestMs = entry.ms;
        existing.latestCreatedAt = entry.createdAt;
      }
      if (!existing.caption && entry.caption && entry.caption !== '대화방 공유 사진') {
        existing.caption = entry.caption;
      }
    } else {
      bursts.push({
        uploaderUid: entry.uploaderUid,
        rawName: entry.rawName,
        latestMs: entry.ms,
        latestCreatedAt: entry.createdAt,
        caption:
          entry.caption && entry.caption !== '대화방 공유 사진'
            ? entry.caption
            : '',
        entries: [entry]
      });
    }
  }

  return bursts.map((burst, bIdx) => {
    const count = burst.entries.length;
    const actorName = resolveActorName(burst.uploaderUid, burst.rawName);
    const images = isLocked
      ? []
      : burst.entries.slice(0, 4).map((e, i) => ({
          id: e.media.id || `${sourceKey}_${bIdx}_${i}`,
          url: e.url,
          thumbUrl: e.thumbUrl
        }));
    const countText = count > 1 ? `사진 ${count}장을 올렸습니다.` : '사진을 올렸습니다.';
    const content = isLocked
      ? `🔒 랜덤박스 해제 후 사진 ${count}장을 확인할 수 있습니다.`
      : burst.caption
        ? `${burst.caption} (${countText})`
        : countText;

    return {
      id: `act:alb:${sourceKey}:${burst.uploaderUid || 'anon'}:${burst.latestMs}`,
      streamKind: 'activity',
      eventType: 'album_upload',
      category: 'media',
      displayStyle: 'card',
      badgeLabel: '사진 업로드',
      spaceId,
      spaceName,
      scopeKind,
      actorUid: burst.uploaderUid,
      actorName,
      contextTitle,
      content,
      images,
      isLocked: Boolean(isLocked),
      extraCount: count > 4 ? count - 4 : 0,
      createdAt: burst.latestCreatedAt,
      sortMs: burst.latestMs,
      target
    };
  });
}

function groupLoungeChatMessages({
  chatMessages = [],
  meeting,
  scopeKind,
  spaceId,
  spaceName,
  space = null,
  membersMap,
  currentUser
}) {
  if (!Array.isArray(chatMessages) || chatMessages.length === 0) return [];
  const normalized = chatMessages
    .map((msg) => {
      const ms = toSortTimestampMs(msg?.createdAt);
      if (!ms) return null;
      const text = String(msg.text || '').trim();
      const imageUrl = msg.imageUrl || '';
      const thumbUrl = msg.thumbUrl || imageUrl;
      if (!text && !imageUrl) return null;
      return {
        id: msg.id || '',
        senderUid: String(msg.senderUid || ''),
        rawName: msg.senderName || '',
        text,
        imageUrl,
        thumbUrl,
        mentionUids: Array.isArray(msg.mentionUids) ? msg.mentionUids : [],
        mentionGroups: Array.isArray(msg.mentionGroups) ? msg.mentionGroups : [],
        ms,
        createdAt: toSafeIso(msg.createdAt, ms)
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.ms - a.ms);

  const bursts = [];
  for (const msg of normalized) {
    const existing = bursts.find(
      (b) => Math.abs(b.latestMs - msg.ms) <= CHAT_BURST_WINDOW_MS
    );
    if (existing) {
      existing.messages.push(msg);
      if (msg.ms > existing.latestMs) {
        existing.latestMs = msg.ms;
        existing.latest = msg;
      }
      if (!existing.photo && msg.imageUrl) {
        existing.photo = {
          id: msg.id || `chat_img_${msg.ms}`,
          url: msg.imageUrl,
          thumbUrl: msg.thumbUrl
        };
      }
    } else {
      bursts.push({
        latestMs: msg.ms,
        latest: msg,
        photo: msg.imageUrl
          ? {
              id: msg.id || `chat_img_${msg.ms}`,
              url: msg.imageUrl,
              thumbUrl: msg.thumbUrl
            }
          : null,
        messages: [msg]
      });
    }
  }

  return bursts.map((burst) => {
    const latest = burst.latest;
    const actorName = resolveMemberName({
      uid: latest.senderUid,
      rawName: latest.rawName,
      scopeKind,
      membersMap,
      space,
      meeting,
      currentUser
    });
    const extraCount = Math.max(0, burst.messages.length - 1);
    const bodyText = latest.text || '사진을 공유했습니다.';
    const burstMentionUids = Array.from(
      new Set(
        burst.messages.flatMap((m) => (Array.isArray(m.mentionUids) ? m.mentionUids : []))
      )
    );
    const burstMentionGroups = Array.from(
      new Set(
        burst.messages.flatMap((m) => (Array.isArray(m.mentionGroups) ? m.mentionGroups : []))
      )
    );

    return {
      id: `act:chat:${meeting.id}:${burst.latestMs}`,
      streamKind: 'activity',
      eventType: 'lounge_chat',
      category: 'chat',
      displayStyle: 'card',
      badgeLabel: '대기실 대화',
      spaceId,
      spaceName,
      scopeKind,
      actorUid: latest.senderUid,
      actorName,
      contextTitle: meeting.title || '모임',
      content: bodyText,
      mentionUids: burstMentionUids,
      mentionGroups: burstMentionGroups,
      images: burst.photo ? [burst.photo] : [],
      extraCount,
      extraLabel: extraCount > 0 ? `외 ${extraCount}건의 대화` : '',
      createdAt: latest.createdAt,
      sortMs: burst.latestMs,
      target: {
        kind: 'lounge',
        scopeKind,
        spaceId,
        meetingId: meeting.id,
        loungeTab: 'chat'
      }
    };
  });
}

/**
 * Builds the unified chronological activity stream from live data + persisted `activityEvents`.
 */
export function buildUnifiedMessageStream({
  isHealing78Member = false,
  currentUser = null,
  canonicalUid = '',
  members = [],
  healingMeetings = [],
  privateMeetings = [],
  spaces = [],
  directAlbums = [],
  gameRooms = [],
  gameMatches = [],
  activityEvents = [],
  communityConfig = {},
  filterSpaceId = 'ALL'
} = {}) {
  const actorUid = String(canonicalUid || currentUser?.uid || '');
  const userUids = buildUserUidSet(actorUid, currentUser);
  const isHealingAdmin = Boolean(
    isHealing78Member && isAdminUser(currentUser, communityConfig)
  );

  const membersMap = new Map();
  for (const m of members || []) {
    if (m?.uid) membersMap.set(String(m.uid), m);
  }

  const spaceById = new Map();
  const accessibleSpaceIds = new Set();
  if (isHealing78Member) {
    accessibleSpaceIds.add(HEALING78_SPACE_ID);
  }
  for (const sp of spaces || []) {
    if (!sp?.id) continue;
    spaceById.set(String(sp.id), sp);
    if (isSpaceMember(actorUid, sp)) {
      accessibleSpaceIds.add(String(sp.id));
    }
  }

  const streamItems = [];
  const loggedCreatedMeetingIds = new Set();
  for (const ev of activityEvents || []) {
    if (ev?.eventType === 'meeting_created' && ev?.target?.meetingId) {
      loggedCreatedMeetingIds.add(String(ev.target.meetingId));
    }
  }

  const projectMeetingStreams = (meeting, scopeKind, space = null) => {
    const scope = buildMeetingScope({
      meeting,
      kind: scopeKind,
      space,
      currentUid: actorUid,
      healingMember: scopeKind === 'healing78' ? currentUser : null,
      communityConfig
    });
    const spaceId =
      scopeKind === 'healing78'
        ? HEALING78_SPACE_ID
        : scopeKind === 'space'
          ? space?.id || meeting.spaceId || ''
          : 'standalone';
    const spaceName =
      scopeKind === 'healing78'
        ? isHealing78SecretMeeting(meeting)
          ? '비밀 모임'
          : '힐링78'
        : scopeKind === 'space'
          ? space?.name || '모임 공간'
          : '번개';

    if (!matchesSpaceFilter(spaceId, scopeKind, filterSpaceId)) return;

    const resolveActor = (uid, rawName) =>
      resolveMemberName({
        uid,
        rawName,
        scopeKind,
        membersMap,
        space,
        meeting,
        currentUser
      });

    // 1. Meeting Comments
    const comments = Array.isArray(meeting.comments) ? meeting.comments : [];
    for (let i = 0; i < comments.length; i += 1) {
      const cmt = comments[i];
      if (!cmt || !String(cmt.text || '').trim()) continue;
      const createdAt = parseCommentTimestamp(cmt, meeting);
      const sortMs = toSortTimestampMs(createdAt);
      if (!sortMs) continue;

      streamItems.push({
        id: `act:cmt:${meeting.id}:${cmt.id || i}`,
        streamKind: 'activity',
        eventType: 'meeting_comment',
        category: 'chat',
        displayStyle: 'card',
        badgeLabel: '일정 댓글',
        spaceId,
        spaceName,
        scopeKind,
        actorUid: String(cmt.uid || ''),
        actorName: resolveActor(cmt.uid, cmt.authorName),
        contextTitle: meeting.title || '모임',
        content: String(cmt.text || '').trim(),
        mentionUids: Array.isArray(cmt.mentionUids) ? cmt.mentionUids : [],
        mentionGroups: Array.isArray(cmt.mentionGroups) ? cmt.mentionGroups : [],
        images: [],
        createdAt,
        sortMs,
        target: {
          kind: 'meeting',
          scopeKind,
          spaceId,
          meetingId: meeting.id,
          focusSection: 'comments'
        }
      });
    }

    // 2. Lounge Chat Bursts (attendees & scope admins only)
    const canSeeLounge = canUserAccessMeetingLounge({
      meeting,
      scopeKind,
      space,
      userUids,
      isHealingAdmin
    });
    if (canSeeLounge && meeting.requestAttendance !== false) {
      streamItems.push(
        ...groupLoungeChatMessages({
          chatMessages: meeting.chatMessages,
          meeting,
          scopeKind,
          spaceId,
          spaceName,
          space,
          membersMap,
          currentUser
        })
      );
    }

    // 3. Meeting Album Uploads (Random Box lock respected strictly)
    const rawAlbum = Array.isArray(meeting.album) ? meeting.album : [];
    if (rawAlbum.length > 0) {
      const unlocked = canViewMeetingAlbum(currentUser, meeting, {
        ...scope,
        communityConfig
      });
      streamItems.push(
        ...groupAlbumItemsIntoBursts({
          items: rawAlbum,
          sourceKey: `mtg_${meeting.id}`,
          scopeKind,
          spaceId,
          spaceName,
          contextTitle: meeting.title || '모임',
          isLocked: !unlocked,
          target: {
            kind: 'lounge',
            scopeKind,
            spaceId,
            meetingId: meeting.id,
            loungeTab: 'album'
          },
          resolveActorName: resolveActor
        })
      );
    }

    // 4. Recently Created Meeting Fallback (if not already in activityEvents)
    if (
      meeting.createdAt &&
      !loggedCreatedMeetingIds.has(String(meeting.id))
    ) {
      const createdMs = toSortTimestampMs(meeting.createdAt);
      if (createdMs > 0) {
        const hostName = resolveActor(meeting.hostUid, '');
        const whenPlace = [
          meeting.dateOnly || String(meeting.date || '').slice(0, 10),
          meeting.startTime || '',
          meeting.placeDetail || meeting.location || ''
        ]
          .filter(Boolean)
          .join(' · ');
        streamItems.push({
          id: `act:mtg_created:${meeting.id}`,
          streamKind: 'activity',
          eventType: 'meeting_created',
          category: 'media',
          displayStyle: 'compact',
          badgeLabel: '새 일정',
          spaceId,
          spaceName,
          scopeKind,
          actorUid: String(meeting.hostUid || ''),
          actorName: hostName,
          contextTitle: meeting.title || '모임',
          content: whenPlace
            ? `${meeting.title || '새 모임'} (${whenPlace})`
            : `${meeting.title || '새 모임'} 일정을 등록했습니다.`,
          createdAt: toSafeIso(meeting.createdAt, createdMs),
          sortMs: createdMs,
          target: {
            kind: 'meeting',
            scopeKind,
            spaceId,
            meetingId: meeting.id
          }
        });
      }
    }
  };

  // Healing78 Meetings
  if (isHealing78Member) {
    for (const m of healingMeetings || []) {
      if (!m || !canViewHealing78Meeting(m, currentUser, communityConfig)) continue;
      projectMeetingStreams(m, 'healing78', null);
    }
  }

  // Private & Standalone Meetings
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
    projectMeetingStreams(pm, scopeKind, space);
  }

  // 5. Direct Album Uploads
  const directGroups = new Map();
  for (const entry of directAlbums || []) {
    if (!entry) continue;
    const albumSpaceId =
      entry.spaceId || (entry.scope === HEALING78_SPACE_ID ? HEALING78_SPACE_ID : '');
    if (!albumSpaceId || !accessibleSpaceIds.has(String(albumSpaceId))) continue;
    const scopeKind = albumSpaceId === HEALING78_SPACE_ID ? 'healing78' : 'space';
    if (!matchesSpaceFilter(albumSpaceId, scopeKind, filterSpaceId)) continue;
    const key = albumSpaceId;
    if (!directGroups.has(key)) directGroups.set(key, []);
    directGroups.get(key).push(entry);
  }

  for (const [albumSpaceId, list] of directGroups.entries()) {
    const scopeKind = albumSpaceId === HEALING78_SPACE_ID ? 'healing78' : 'space';
    const space =
      scopeKind === 'space' ? spaceById.get(String(albumSpaceId)) || null : null;
    const spaceName = scopeKind === 'healing78' ? '힐링78' : space?.name || '모임 공간';
    streamItems.push(
      ...groupAlbumItemsIntoBursts({
        items: list,
        sourceKey: `dir_${albumSpaceId}`,
        scopeKind,
        spaceId: albumSpaceId,
        spaceName,
        contextTitle: '직접 업로드',
        isLocked: false,
        target: {
          kind: 'album',
          scopeKind,
          spaceId: albumSpaceId
        },
        resolveActorName: (uid, rawName) =>
          resolveMemberName({
            uid,
            rawName,
            scopeKind,
            membersMap,
            space,
            currentUser
          })
      })
    );
  }

  // 6. Game Rooms & Game Matches
  const finishedRoomIds = new Set();
  for (const match of gameMatches || []) {
    if (!match) continue;
    if (match.roomId) finishedRoomIds.add(String(match.roomId));
    const gSpaceId = String(match.spaceId || 'standalone');
    const scopeKind =
      gSpaceId === HEALING78_SPACE_ID
        ? 'healing78'
        : gSpaceId === 'standalone'
          ? 'standalone'
          : 'space';
    const hasAccess =
      scopeKind === 'standalone'
        ? Array.isArray(match.playerUids) &&
          match.playerUids.some((u) => userUids.has(String(u)))
        : accessibleSpaceIds.has(gSpaceId);
    if (!hasAccess || !matchesSpaceFilter(gSpaceId, scopeKind, filterSpaceId)) continue;

    const ms = toSortTimestampMs(match.playedAt || match.finishedAt || match.createdAt);
    if (!ms) continue;
    const space = scopeKind === 'space' ? spaceById.get(gSpaceId) || null : null;
    const spaceName =
      scopeKind === 'healing78'
        ? '힐링78'
        : scopeKind === 'space'
          ? space?.name || '모임 공간'
          : '게임';

    streamItems.push({
      id: `act:gmatch:${match.id}`,
      streamKind: 'activity',
      eventType: 'game_match',
      category: 'games',
      displayStyle: 'compact',
      badgeLabel: '게임 결과',
      spaceId: gSpaceId,
      spaceName,
      scopeKind,
      actorUid: '',
      actorName: match.title || '게임',
      contextTitle: spaceName,
      content: match.summaryText || `${match.title || '게임'} 경기가 종료되었습니다.`,
      createdAt: toSafeIso(match.playedAt || match.finishedAt || match.createdAt, ms),
      sortMs: ms,
      target: {
        kind: 'game',
        scopeKind,
        spaceId: gSpaceId,
        roomId: match.roomId || null
      }
    });
  }

  for (const room of gameRooms || []) {
    if (!room || room.status === 'finished' || finishedRoomIds.has(String(room.id))) {
      continue;
    }
    const gSpaceId = String(room.spaceId || 'standalone');
    const scopeKind =
      gSpaceId === HEALING78_SPACE_ID
        ? 'healing78'
        : gSpaceId === 'standalone'
          ? 'standalone'
          : 'space';
    const hasAccess =
      scopeKind === 'standalone'
        ? Array.isArray(room.playerUids) &&
          room.playerUids.some((u) => userUids.has(String(u)))
        : accessibleSpaceIds.has(gSpaceId);
    if (!hasAccess || !matchesSpaceFilter(gSpaceId, scopeKind, filterSpaceId)) continue;

    const ms = toSortTimestampMs(room.createdAt || room.updatedAt);
    if (!ms) continue;
    const space = scopeKind === 'space' ? spaceById.get(gSpaceId) || null : null;
    const spaceName =
      scopeKind === 'healing78'
        ? '힐링78'
        : scopeKind === 'space'
          ? space?.name || '모임 공간'
          : '게임';
    const hostName = resolveMemberName({
      uid: room.hostUid,
      rawName: room.hostName,
      scopeKind,
      membersMap,
      space,
      currentUser
    });

    streamItems.push({
      id: `act:groom:${room.id}`,
      streamKind: 'activity',
      eventType: 'game_room',
      category: 'games',
      displayStyle: 'compact',
      badgeLabel: '게임 모집',
      spaceId: gSpaceId,
      spaceName,
      scopeKind,
      actorUid: String(room.hostUid || ''),
      actorName: hostName,
      contextTitle: room.title || '게임방',
      content: `${room.title || '게임방'} (${room.mode === 'team' ? '팀전' : '개인전'})`,
      createdAt: toSafeIso(room.createdAt || room.updatedAt, ms),
      sortMs: ms,
      target: {
        kind: 'game',
        scopeKind,
        spaceId: gSpaceId,
        roomId: room.id
      }
    });
  }

  // 7. Persisted `activityEvents` (Profile updates, approvals, golden bell, settled, notices, space joins)
  // 7. Persisted activity events
  const knownMeetingIds = new Set();
  for (const hm of healingMeetings || []) {
    if (hm?.id) knownMeetingIds.add(String(hm.id));
  }
  for (const pm of privateMeetings || []) {
    if (pm?.id) knownMeetingIds.add(String(pm.id));
  }

  for (const ev of activityEvents || []) {
    if (!ev || !ev.id) continue;
    const evSpaceId = String(ev.spaceId || '');
    const scopeKind =
      evSpaceId === HEALING78_SPACE_ID
        ? 'healing78'
        : evSpaceId === 'standalone'
          ? 'standalone'
          : 'space';

    if (scopeKind === 'healing78') {
      if (!isHealing78Member) continue;
      if (ev.visibility === 'secret') {
        const allowed = Array.isArray(ev.allowedUids) ? ev.allowedUids : [];
        const canSeeSecret =
          allowed.some((u) => userUids.has(String(u))) || userUids.has(String(ev.actorUid));
        if (!canSeeSecret) continue;
      }
    } else if (scopeKind === 'standalone') {
      const allowed = Array.isArray(ev.allowedUids) ? ev.allowedUids : [];
      const canSee =
        allowed.some((u) => userUids.has(String(u))) || userUids.has(String(ev.actorUid));
      if (!canSee) continue;
    } else if (!accessibleSpaceIds.has(evSpaceId)) {
      continue;
    }

    if (!matchesSpaceFilter(evSpaceId, scopeKind, filterSpaceId)) continue;

    const ms = toSortTimestampMs(ev.createdAt);
    if (!ms) continue;
    const space = scopeKind === 'space' ? spaceById.get(evSpaceId) || null : null;
    const spaceName =
      scopeKind === 'healing78'
        ? ev.visibility === 'secret'
          ? '비밀 모임'
          : '힐링78'
        : scopeKind === 'space'
          ? space?.name || '모임 공간'
          : '번개';
    const meta = resolveEventBadgeAndCategory(ev.eventType, ev.category);

    const targetMeetingId = ev?.target?.meetingId
      ? String(ev.target.meetingId)
      : '';
    const isMeetingEvent =
      Boolean(targetMeetingId) &&
      (ev.target?.kind === 'meeting' ||
        ev.target?.kind === 'lounge' ||
        ev.eventType === 'meeting_created' ||
        ev.eventType === 'meeting_settled' ||
        ev.eventType === 'lounge_opened' ||
        ev.eventType === 'golden_bell');
    const isDeletedMeeting =
      isMeetingEvent && !knownMeetingIds.has(targetMeetingId);

    streamItems.push({
      id: `act:ev:${ev.id}`,
      eventDocId: String(ev.id),
      streamKind: 'activity',
      eventType: ev.eventType,
      category: meta.category,
      displayStyle: 'compact',
      badgeLabel: isDeletedMeeting ? '삭제된 모임' : meta.badgeLabel,
      isDeletedMeeting,
      spaceId: evSpaceId,
      spaceName,
      scopeKind,
      actorUid: String(ev.actorUid || ''),
      actorName: resolveMemberName({
        uid: ev.actorUid,
        rawName: ev.actorName,
        scopeKind,
        membersMap,
        space,
        currentUser
      }),
      contextTitle: ev.title || spaceName,
      content: ev.summary || ev.title || '',
      createdAt: toSafeIso(ev.createdAt, ms),
      sortMs: ms,
      target: isDeletedMeeting ? null : ev.target || null
    });
  }

  streamItems.sort((a, b) => (b.sortMs || 0) - (a.sortMs || 0));
  return streamItems.slice(0, MAX_STREAM_ITEMS);
}

/**
 * Builds role-aware activity log items (logins, visits, pending requests, system events)
 * dedicated to the Home folder tab '활동' so they never clutter the main '전체' feed.
 */
export function buildActivityLogItems({
  isHealing78Member = false,
  currentUser = null,
  canonicalUid = '',
  members = [],
  loginLogs = [],
  activityEvents = [],
  communityConfig = {}
} = {}) {
  const actorUid = String(canonicalUid || currentUser?.uid || '');
  const adminUser = Boolean(
    isHealing78Member && currentUser && isAdminUser(currentUser, communityConfig)
  );
  const membersMap = new Map();
  (members || []).forEach((m) => {
    if (m?.uid) membersMap.set(String(m.uid), m);
  });

  const items = [];

  // 1. Pending membership / device change / sub-phone requests
  if (isHealing78Member) {
    (members || []).forEach((m) => {
      if (!m?.uid || m.isSimulation) return;
      const isPending = m.approvalStatus === 'pending';
      const isSelf = actorUid && String(m.uid) === actorUid;
      if (!isPending) return;
      if (!adminUser && !isSelf) return;

      const reqKind = m.subPhoneRequest
        ? '서브폰 연동 요청'
        : m.accountLinkRequest
          ? '기기변경 요청'
          : '가입 승인 요청';
      const name = formatMemberNickname(m) || m.realName || '회원';
      const rawTs = m.requestedAt || m.createdAt || m.updatedAt || '';
      const ms = toSortTimestampMs(rawTs) || Date.now();

      items.push({
        id: `log:req:${m.uid}`,
        streamKind: 'activity',
        eventType: 'request',
        category: 'activity',
        displayStyle: 'compact',
        badgeLabel: '요청',
        spaceId: HEALING78_SPACE_ID,
        spaceName: '힐링78',
        scopeKind: 'healing78',
        actorUid: String(m.uid),
        actorName: name,
        contextTitle: reqKind,
        content: `${name}님의 ${reqKind}이 대기 중입니다.`,
        createdAt: toSafeIso(rawTs, ms),
        sortMs: ms,
        target: adminUser ? { kind: 'admin_requests' } : null
      });
    });
  }

  // 2. Login / access logs
  const safeLoginLogs = Array.isArray(loginLogs) ? loginLogs : [];
  let loginCount = 0;
  const maxLogins = adminUser ? 100 : 30;
  const sortedLogins = [...safeLoginLogs].sort(
    (a, b) =>
      toSortTimestampMs(
        b?.lastVisitedAt || b?.lastLoginAt || b?.timestamp || b?.createdAt || b?.loginAt
      ) -
      toSortTimestampMs(
        a?.lastVisitedAt || a?.lastLoginAt || a?.timestamp || a?.createdAt || a?.loginAt
      )
  );
  for (const log of sortedLogins) {
    if (loginCount >= maxLogins) break;
    if (!log) continue;
    const logUid = String(log.uid || log.userUid || '');
    if (!adminUser && (!actorUid || logUid !== actorUid)) continue;

    const visitMs = toSortTimestampMs(log.lastVisitedAt);
    const loginMs = toSortTimestampMs(
      log.lastLoginAt || log.timestamp || log.createdAt || log.loginAt
    );
    const isAccess =
      log.type === 'access' ||
      log.action === 'visit' ||
      (visitMs > 0 && visitMs >= loginMs);
    const rawTs = isAccess
      ? log.lastVisitedAt || log.lastLoginAt || log.timestamp || ''
      : log.lastLoginAt || log.timestamp || log.createdAt || log.loginAt || '';
    const ms = toSortTimestampMs(rawTs);
    if (!ms) continue;

    const matchedMember = logUid ? membersMap.get(logUid) : null;
    const name =
      (matchedMember && formatMemberNickname(matchedMember)) ||
      log.realName ||
      log.displayName ||
      log.kakaoNickname ||
      '회원';
    const badgeLabel = isAccess ? '접속' : '로그인';

    items.push({
      id: `log:auth:${log.id || `${logUid}:${ms}`}`,
      streamKind: 'activity',
      eventType: isAccess ? 'visit' : 'login',
      category: 'activity',
      displayStyle: 'compact',
      badgeLabel,
      spaceId: HEALING78_SPACE_ID,
      spaceName: '힐링78',
      scopeKind: 'healing78',
      actorUid: logUid,
      actorName: name,
      contextTitle: log.platform || '',
      content: isAccess ? `${name}님이 접속했습니다.` : `${name}님이 로그인했습니다.`,
      createdAt: toSafeIso(rawTs, ms),
      sortMs: ms,
      target:
        adminUser && matchedMember?.uid
          ? {
              kind: 'member',
              scopeKind: 'healing78',
              spaceId: HEALING78_SPACE_ID,
              uid: matchedMember.uid
            }
          : null
    });
    loginCount += 1;
  }

  // 3. System & community activity events
  const safeEvents = Array.isArray(activityEvents) ? activityEvents : [];
  for (const ev of safeEvents.slice(0, adminUser ? 100 : 60)) {
    if (!ev?.id) continue;
    if (!adminUser && ev.visibility === 'secret') {
      const allowed = Array.isArray(ev.allowedUids) ? ev.allowedUids.map(String) : [];
      if (!actorUid || !allowed.includes(actorUid)) continue;
    }
    const rawTs = ev.createdAt || '';
    const ms = toSortTimestampMs(rawTs);
    if (!ms) continue;
    const meta = resolveEventBadgeAndCategory(ev.eventType, ev.category);
    items.push({
      id: `log:ev:${ev.id}`,
      eventDocId: String(ev.id),
      streamKind: 'activity',
      eventType: ev.eventType,
      category: 'activity',
      displayStyle: 'compact',
      badgeLabel: meta.badgeLabel,
      spaceId: String(ev.spaceId || HEALING78_SPACE_ID),
      spaceName: ev.spaceId === HEALING78_SPACE_ID ? '힐링78' : '',
      scopeKind: ev.spaceId === HEALING78_SPACE_ID ? 'healing78' : 'space',
      actorUid: String(ev.actorUid || ''),
      actorName: String(ev.actorName || '회원'),
      contextTitle: ev.title || '',
      content: ev.summary || ev.title || '',
      createdAt: toSafeIso(rawTs, ms),
      sortMs: ms,
      target: ev.target || null
    });
  }

  items.sort((a, b) => (b.sortMs || 0) - (a.sortMs || 0));
  return items.slice(0, 200);
}
