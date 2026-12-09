/**
 * Unified Album Aggregator for Healing78, Private Spaces, Standalone Meetings, Posts, and Direct Uploads.
 * Enforces strict scope isolation and Random Box album locking.
 */

import { canViewMeetingAlbum } from '../services/randomBoxRegistry.js';
import {
  HEALING78_SPACE_ID,
  buildMeetingScope,
  canAccessPrivateMeeting,
  canViewHealing78Meeting,
  formatScopedUserName,
  isSpaceMember
} from './spaceRules.js';

function toSortTimestamp(val) {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const normalized = String(val).trim().replace(' ', 'T');
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function compareCreatedAtDesc(a, b) {
  const tsDiff = toSortTimestamp(b?.createdAt) - toSortTimestamp(a?.createdAt);
  if (tsDiff !== 0) return tsDiff;
  return String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''));
}

function matchesSpaceFilter(spaceId, filterSpaceId) {
  if (!filterSpaceId || filterSpaceId === 'ALL') return true;
  if (filterSpaceId === 'MINE') return spaceId !== HEALING78_SPACE_ID;
  return spaceId === filterSpaceId;
}

function resolveUploaderName({
  uid,
  rawName,
  space = null,
  meeting = null,
  scopeKind = 'healing78',
  currentUser = null
}) {
  if (rawName && String(rawName).trim()) {
    return String(rawName).trim();
  }
  const profile =
    meeting?.participantProfiles?.[uid] ||
    space?.memberProfiles?.[uid] ||
    (currentUser && currentUser.uid === uid ? currentUser : null);
  if (profile) {
    return formatScopedUserName(profile, scopeKind) || '회원';
  }
  return scopeKind === 'healing78' ? '회원' : '참석자';
}

function createUnifiedItem({
  uid,
  mediaId,
  sourceType,
  sourceKind,
  sourceId,
  spaceId,
  spaceName,
  baseSharePath = '',
  meetingId = null,
  meetingTitle = '',
  postId = null,
  replyId = null,
  uploaderUid = '',
  uploaderName = '',
  mediaType = 'image',
  url = '',
  thumbUrl = '',
  driveFileId = '',
  driveViewUrl = '',
  driveDownloadUrl = '',
  durationSec = 0,
  caption = '',
  likes = [],
  createdAt = ''
}) {
  return {
    uid,
    id: mediaId,
    mediaId,
    sourceType,
    sourceKind,
    sourceId,
    spaceId,
    spaceName,
    baseSharePath,
    meetingId,
    meetingTitle,
    postId,
    replyId,
    uploaderUid,
    uploaderName,
    mediaType,
    url,
    dataUrl: url,
    thumbUrl: thumbUrl || url,
    driveFileId,
    driveViewUrl,
    driveDownloadUrl,
    durationSec,
    caption,
    likes: Array.isArray(likes) ? likes : [],
    createdAt
  };
}

function mapMeetingMediaItems({ meeting, scope, space = null, currentUser = null }) {
  const rawAlbum = Array.isArray(meeting.album) ? meeting.album : [];
  const built = [];

  for (let i = 0; i < rawAlbum.length; i += 1) {
    const media = rawAlbum[i];
    if (!media) continue;
    const url = media.url || media.dataUrl || media.driveViewUrl || media.thumbUrl || '';
    if (!url) continue;
    const mediaId = media.id || `${meeting.id}_media_${i}`;
    built.push(
      createUnifiedItem({
        uid: `meeting:${scope.kind}:${meeting.id}:${mediaId}`,
        mediaId,
        sourceType: 'meeting',
        sourceKind: scope.kind,
        sourceId: meeting.id,
        spaceId: scope.spaceId,
        spaceName: scope.spaceName,
        baseSharePath: scope.baseSharePath,
        meetingId: meeting.id,
        meetingTitle: meeting.title || '',
        uploaderUid: media.uploaderUid || '',
        uploaderName: resolveUploaderName({
          uid: media.uploaderUid,
          rawName: media.uploaderName,
          space,
          meeting,
          scopeKind: scope.kind,
          currentUser
        }),
        mediaType: media.mediaType || 'image',
        url,
        thumbUrl: media.thumbUrl || url,
        driveFileId: media.driveFileId || '',
        driveViewUrl: media.driveViewUrl || '',
        driveDownloadUrl: media.driveDownloadUrl || '',
        durationSec: media.durationSec || 0,
        caption: media.caption || '',
        likes: media.likes,
        createdAt: media.createdAt || meeting.dateOnly || ''
      })
    );
  }

  return built;
}

function buildMeetingGroup({ meeting, scope, rawCount, isLocked, items }) {
  const dateOnly = meeting.dateOnly || String(meeting.date || '').slice(0, 10);
  return {
    id: meeting.id,
    meetingId: meeting.id,
    title: meeting.title || '',
    dateOnly,
    scopeKind: scope.kind,
    spaceId: scope.spaceId,
    spaceName: scope.spaceName,
    baseSharePath: scope.baseSharePath,
    isLocked: Boolean(isLocked),
    count: rawCount,
    mediaCount: rawCount,
    previewThumbs: isLocked
      ? []
      : items
          .slice(0, 4)
          .map((item) => item.thumbUrl || item.url)
          .filter(Boolean)
  };
}

/**
 * Aggregates photos and videos from accessible meetings, posts, and direct albums
 * while enforcing strict Healing78/space isolation and Random Box locks.
 */
export function aggregateUnifiedAlbums({
  isHealing78Member = false,
  currentUser = null,
  canonicalUid = '',
  healingMeetings = [],
  privateMeetings = [],
  spaces = [],
  posts = [],
  directAlbums = [],
  filterSpaceId = 'ALL',
  communityConfig = {}
} = {}) {
  const actorUid = canonicalUid || currentUser?.uid || '';
  const items = [];
  const meetingGroups = [];

  const spaceById = new Map();
  const accessibleSpaceIds = new Set();
  if (isHealing78Member) {
    accessibleSpaceIds.add(HEALING78_SPACE_ID);
  }

  for (const sp of spaces || []) {
    if (!sp?.id) continue;
    spaceById.set(sp.id, sp);
    if (isSpaceMember(actorUid, sp)) {
      accessibleSpaceIds.add(sp.id);
    }
  }

  // 1. Healing78 Meetings (only when isHealing78Member === true)
  if (isHealing78Member && matchesSpaceFilter(HEALING78_SPACE_ID, filterSpaceId)) {
    for (const meeting of healingMeetings || []) {
      if (!meeting || !canViewHealing78Meeting(meeting, currentUser, communityConfig)) continue;
      const rawAlbum = Array.isArray(meeting.album) ? meeting.album : [];
      if (rawAlbum.length === 0) continue;

      const healingScope = buildMeetingScope({
        meeting,
        kind: 'healing78',
        currentUid: actorUid,
        healingMember: currentUser,
        communityConfig
      });
      const canView = canViewMeetingAlbum(currentUser, meeting, {
        ...healingScope,
        communityConfig
      });
      if (!canView) {
        meetingGroups.push(
          buildMeetingGroup({
            meeting,
            scope: healingScope,
            rawCount: rawAlbum.length,
            isLocked: true,
            items: []
          })
        );
        continue;
      }

      const mapped = mapMeetingMediaItems({
        meeting,
        scope: healingScope,
        currentUser
      });
      if (mapped.length > 0) {
        items.push(...mapped);
        meetingGroups.push(
          buildMeetingGroup({
            meeting,
            scope: healingScope,
            rawCount: mapped.length,
            isLocked: false,
            items: mapped
          })
        );
      }
    }
  }

  // 2. Private & Standalone Meetings
  for (const pm of privateMeetings || []) {
    if (!pm) continue;
    const isSpaceMeeting = pm.scopeType === 'space' || (pm.scopeType !== 'standalone' && Boolean(pm.spaceId));
    const kind = isSpaceMeeting ? 'space' : 'standalone';
    const space = kind === 'space' && pm.spaceId ? spaceById.get(pm.spaceId) || null : null;
    const pmSpaceId = kind === 'space' ? pm.spaceId || null : null;

    if (!canAccessPrivateMeeting(actorUid, pm, space)) continue;
    if (!matchesSpaceFilter(pmSpaceId, filterSpaceId)) continue;

    const rawAlbum = Array.isArray(pm.album) ? pm.album : [];
    if (rawAlbum.length === 0) continue;

    const pmScope = buildMeetingScope({
      meeting: pm,
      kind,
      space,
      currentUid: actorUid
    });
    const mapped = mapMeetingMediaItems({
      meeting: pm,
      scope: pmScope,
      space,
      currentUser
    });

    if (mapped.length > 0) {
      items.push(...mapped);
      meetingGroups.push(
        buildMeetingGroup({
          meeting: pm,
          scope: pmScope,
          rawCount: mapped.length,
          isLocked: false,
          items: mapped
        })
      );
    }
  }

  // 3. Community Feed Posts & Replies
  for (const post of posts || []) {
    if (!post) continue;
    const postSpaceId =
      post.spaceId || (post.scope === HEALING78_SPACE_ID ? HEALING78_SPACE_ID : '');
    if (!postSpaceId || !accessibleSpaceIds.has(postSpaceId)) continue;
    if (!matchesSpaceFilter(postSpaceId, filterSpaceId)) continue;

    const space = postSpaceId === HEALING78_SPACE_ID ? null : spaceById.get(postSpaceId) || null;
    const scopeKind = postSpaceId === HEALING78_SPACE_ID ? 'healing78' : 'space';
    const spaceName =
      postSpaceId === HEALING78_SPACE_ID ? '힐링78' : space?.name || '모임 공간';
    const baseSharePath = postSpaceId === HEALING78_SPACE_ID ? '/' : `/s/${encodeURIComponent(postSpaceId)}`;

    const postImages = Array.isArray(post.images)
      ? post.images
      : Array.isArray(post.media)
        ? post.media
        : [];

    for (let i = 0; i < postImages.length; i += 1) {
      const img = postImages[i];
      if (!img) continue;
      const isStr = typeof img === 'string';
      const url = isStr
        ? img
        : img.url || img.dataUrl || img.driveViewUrl || img.thumbUrl || '';
      if (!url) continue;

      const mediaId = (!isStr && img.id) || `${post.id}_img_${i}`;
      items.push(
        createUnifiedItem({
          uid: `post:${post.id}:${mediaId}`,
          mediaId,
          sourceType: 'post',
          sourceKind: scopeKind,
          sourceId: post.id,
          spaceId: postSpaceId,
          spaceName,
          baseSharePath,
          meetingId: post.attachedMeeting?.id || null,
          meetingTitle: post.attachedMeeting?.title || '',
          postId: post.id,
          uploaderUid: post.authorUid || '',
          uploaderName: resolveUploaderName({
            uid: post.authorUid,
            rawName: post.authorName,
            space,
            scopeKind,
            currentUser
          }),
          mediaType: (!isStr && img.mediaType) || 'image',
          url,
          thumbUrl: (!isStr && img.thumbUrl) || url,
          driveFileId: (!isStr && img.driveFileId) || '',
          driveViewUrl: (!isStr && img.driveViewUrl) || '',
          driveDownloadUrl: (!isStr && img.driveDownloadUrl) || '',
          caption: (!isStr && img.caption) || post.content || '',
          likes: (!isStr && img.likes) || post.likes,
          createdAt: (!isStr && img.createdAt) || post.createdAt || ''
        })
      );
    }

    const replies = Array.isArray(post.replies) ? post.replies : [];
    for (let i = 0; i < replies.length; i += 1) {
      const reply = replies[i];
      const replyUrl = reply?.imageUrl || reply?.url || reply?.dataUrl || '';
      if (!replyUrl) continue;

      const mediaId = reply.id || `${post.id}_reply_${i}`;
      items.push(
        createUnifiedItem({
          uid: `post:${post.id}:reply:${mediaId}`,
          mediaId,
          sourceType: 'post',
          sourceKind: scopeKind,
          sourceId: post.id,
          spaceId: postSpaceId,
          spaceName,
          baseSharePath,
          postId: post.id,
          replyId: reply.id || null,
          uploaderUid: reply.authorUid || '',
          uploaderName: resolveUploaderName({
            uid: reply.authorUid,
            rawName: reply.authorName,
            space,
            scopeKind,
            currentUser
          }),
          mediaType: 'image',
          url: replyUrl,
          thumbUrl: reply.thumbUrl || replyUrl,
          caption: reply.content || '',
          likes: reply.likes,
          createdAt: reply.createdAt || post.createdAt || ''
        })
      );
    }
  }

  // 4. Direct Community Albums
  for (const entry of directAlbums || []) {
    if (!entry) continue;
    const albumSpaceId =
      entry.spaceId || (entry.scope === HEALING78_SPACE_ID ? HEALING78_SPACE_ID : '');
    if (!albumSpaceId || !accessibleSpaceIds.has(albumSpaceId)) continue;
    if (!matchesSpaceFilter(albumSpaceId, filterSpaceId)) continue;

    const url = entry.url || entry.dataUrl || entry.driveViewUrl || entry.thumbUrl || '';
    if (!url) continue;

    const space = albumSpaceId === HEALING78_SPACE_ID ? null : spaceById.get(albumSpaceId) || null;
    const scopeKind = albumSpaceId === HEALING78_SPACE_ID ? 'healing78' : 'space';
    const spaceName =
      albumSpaceId === HEALING78_SPACE_ID ? '힐링78' : space?.name || '모임 공간';
    const baseSharePath =
      albumSpaceId === HEALING78_SPACE_ID ? '/albums' : `/s/${encodeURIComponent(albumSpaceId)}/albums`;

    items.push(
      createUnifiedItem({
        uid: `direct:${entry.id}`,
        mediaId: entry.id,
        sourceType: 'direct',
        sourceKind: scopeKind,
        sourceId: entry.id,
        spaceId: albumSpaceId,
        spaceName,
        baseSharePath,
        uploaderUid: entry.uploaderUid || '',
        uploaderName: resolveUploaderName({
          uid: entry.uploaderUid,
          rawName: entry.uploaderName,
          space,
          scopeKind,
          currentUser
        }),
        mediaType: entry.mediaType || 'image',
        url,
        thumbUrl: entry.thumbUrl || url,
        driveFileId: entry.driveFileId || '',
        driveViewUrl: entry.driveViewUrl || '',
        driveDownloadUrl: entry.driveDownloadUrl || '',
        durationSec: entry.durationSec || 0,
        caption: entry.caption || '',
        likes: entry.likes,
        createdAt: entry.createdAt || ''
      })
    );
  }

  items.sort(compareCreatedAtDesc);
  meetingGroups.sort((a, b) => {
    const dateCmp = String(b.dateOnly || '').localeCompare(String(a.dateOnly || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b.id || '').localeCompare(String(a.id || ''));
  });

  return { items, meetingGroups };
}
