import React, { useEffect, useMemo, useRef, useState } from 'react';
import { aggregateUnifiedAlbums } from '../core/albumAggregator';
import { isAdminUser } from '../core/communityRules';
import {
  canManageSpace,
  HEALING78_SPACE_ID,
  isSpaceMember
} from '../core/spaceRules';
import {
  createDirectAlbumItem,
  deleteDirectAlbumItem,
  toggleDirectAlbumLike
} from '../services/albumService';
import {
  deletePost,
  togglePostLike,
  toggleReplyLike
} from '../services/feedService';
import {
  buildDriveFolderPath,
  getGoogleDriveBridgeUrl,
  uploadMediaToGoogleDrive
} from '../services/googleDriveBridge';
import {
  estimateUtf8Bytes,
  MAX_DOCUMENT_PAYLOAD_BYTES
} from '../services/spaceService';
import { compressImage } from '../utils/mediaCompressor';
import { useArmedAction } from '../utils/useArmedAction';

const PAGE_CHUNK = 30;

function getOptimizedLightboxUrl(item) {
  if (!item) return '';
  if (item.driveFileId) {
    return `https://drive.google.com/thumbnail?id=${item.driveFileId}&sz=w1600`;
  }
  return item.url || item.dataUrl || item.driveViewUrl || item.thumbUrl || '';
}

function formatCompactDateTime(val) {
  if (!val) return '';
  const str = String(val).trim();
  if (str.length >= 16) {
    return str.slice(0, 16).replace('T', ' ');
  }
  return str;
}

export default function AlbumsPage({
  isHealing78Member = false,
  currentUser = null,
  canonicalUid = '',
  healingMeetings = [],
  privateMeetings = [],
  spaces = [],
  posts = [],
  directAlbums = [],
  lockedSpaceId = null,
  communityConfig = {},
  onOpenMeetingAlbum,
  onOpenPost,
  onDirectMediaMutate,
  onUpdateHealingMeeting,
  onUpdatePrivateMeeting
}) {
  const actorUid = canonicalUid || currentUser?.uid || '';

  const [activeSubTab, setActiveSubTab] = useState('all'); // 'all' | 'meetings' | 'mine'
  const [spaceFilter, setSpaceFilter] = useState('ALL'); // 'ALL' | 'healing78' | 'MINE'
  const [selectedMeetingGroup, setSelectedMeetingGroup] = useState(null);
  const [displayLimit, setDisplayLimit] = useState(PAGE_CHUNK);
  const sentinelRef = useRef(null);

  const [isDesktop, setIsDesktop] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(min-width: 768px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(min-width: 768px)');
    const onChange = (e) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    if (mq.addEventListener) {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  const [showUploadPanel, setShowUploadPanel] = useState(false);
  const [uploadCaption, setUploadCaption] = useState('');
  const [selectedUploadSpaceId, setSelectedUploadSpaceId] = useState('');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [uploadError, setUploadError] = useState('');
  const fileInputRef = useRef(null);

  const [lightboxState, setLightboxState] = useState(null); // { listUids: string[], currentUid: string }
  const [lightboxBusy, setLightboxBusy] = useState(false);
  const [lightboxError, setLightboxError] = useState('');

  const { isArmed, runArmed } = useArmedAction();

  const effectiveFilterSpaceId = lockedSpaceId || spaceFilter || 'ALL';

  const myUidSet = useMemo(() => {
    const set = new Set();
    if (actorUid) set.add(actorUid);
    if (Array.isArray(currentUser?.subUids)) {
      currentUser.subUids.forEach((uid) => {
        if (uid) set.add(uid);
      });
    }
    return set;
  }, [actorUid, currentUser]);

  const spaceById = useMemo(() => {
    const map = new Map();
    for (const sp of spaces || []) {
      if (sp?.id) map.set(sp.id, sp);
    }
    return map;
  }, [spaces]);

  const healingMeetingById = useMemo(() => {
    const map = new Map();
    for (const m of healingMeetings || []) {
      if (m?.id) map.set(String(m.id), m);
    }
    return map;
  }, [healingMeetings]);

  const privateMeetingById = useMemo(() => {
    const map = new Map();
    for (const m of privateMeetings || []) {
      if (m?.id) map.set(String(m.id), m);
    }
    return map;
  }, [privateMeetings]);

  const postById = useMemo(() => {
    const map = new Map();
    for (const p of posts || []) {
      if (p?.id) map.set(String(p.id), p);
    }
    return map;
  }, [posts]);

  const uploadTargetSpaces = useMemo(() => {
    if (lockedSpaceId) {
      const sp = spaceById.get(lockedSpaceId);
      return [
        {
          id: lockedSpaceId,
          label:
            lockedSpaceId === HEALING78_SPACE_ID
              ? '힐링78'
              : sp?.name || '현재 공간'
        }
      ];
    }
    const list = [];
    if (isHealing78Member) {
      list.push({ id: HEALING78_SPACE_ID, label: '힐링78' });
    }
    for (const sp of spaces || []) {
      if (sp?.id && isSpaceMember(actorUid, sp)) {
        list.push({ id: sp.id, label: sp.name || '모임 공간' });
      }
    }
    return list;
  }, [lockedSpaceId, isHealing78Member, spaces, spaceById, actorUid]);

  useEffect(() => {
    if (uploadTargetSpaces.length === 0) {
      setSelectedUploadSpaceId('');
      return;
    }
    if (lockedSpaceId) {
      setSelectedUploadSpaceId(lockedSpaceId);
      return;
    }
    if (
      spaceFilter === HEALING78_SPACE_ID &&
      uploadTargetSpaces.some((s) => s.id === HEALING78_SPACE_ID)
    ) {
      setSelectedUploadSpaceId(HEALING78_SPACE_ID);
      return;
    }
    if (spaceFilter === 'MINE') {
      const firstMine = uploadTargetSpaces.find(
        (s) => s.id !== HEALING78_SPACE_ID
      );
      if (firstMine) {
        setSelectedUploadSpaceId(firstMine.id);
        return;
      }
    }
    const stillValid = uploadTargetSpaces.some(
      (s) => s.id === selectedUploadSpaceId
    );
    if (!stillValid) {
      setSelectedUploadSpaceId(uploadTargetSpaces[0].id);
    }
  }, [uploadTargetSpaces, lockedSpaceId, spaceFilter, selectedUploadSpaceId]);

  const { items: allUnifiedItems, meetingGroups } = useMemo(
    () =>
      aggregateUnifiedAlbums({
        isHealing78Member,
        currentUser,
        canonicalUid: actorUid,
        healingMeetings,
        privateMeetings,
        spaces,
        posts,
        directAlbums,
        filterSpaceId: effectiveFilterSpaceId,
        communityConfig
      }),
    [
      isHealing78Member,
      currentUser,
      actorUid,
      healingMeetings,
      privateMeetings,
      spaces,
      posts,
      directAlbums,
      effectiveFilterSpaceId,
      communityConfig
    ]
  );

  const itemsByUid = useMemo(() => {
    const map = new Map();
    for (const item of allUnifiedItems) {
      map.set(item.uid, item);
    }
    return map;
  }, [allUnifiedItems]);

  const myAttendedMeetingKeys = useMemo(() => {
    const keys = new Set();
    const checkList = (list, kind) => {
      for (const m of list || []) {
        if (!m?.id) continue;
        const relatedUids = [
          m.hostUid,
          m.treasurerUid,
          ...(Array.isArray(m.applicants) ? m.applicants : []),
          ...(Array.isArray(m.confirmedParticipants)
            ? m.confirmedParticipants
            : [])
        ];
        if (relatedUids.some((u) => myUidSet.has(u))) {
          keys.add(`${kind}:${m.id}`);
        }
      }
    };
    if (isHealing78Member) checkList(healingMeetings, 'healing78');
    checkList(privateMeetings, 'private');
    return keys;
  }, [isHealing78Member, healingMeetings, privateMeetings, myUidSet]);

  const myItems = useMemo(() => {
    if (myUidSet.size === 0) return [];
    return allUnifiedItems.filter((item) => {
      if (item.uploaderUid && myUidSet.has(item.uploaderUid)) return true;
      if (
        Array.isArray(item.likes) &&
        item.likes.some((uid) => myUidSet.has(uid))
      ) {
        return true;
      }
      if (item.sourceType === 'meeting' && item.meetingId) {
        const keyPrefix =
          item.sourceKind === 'healing78' ? 'healing78' : 'private';
        return myAttendedMeetingKeys.has(`${keyPrefix}:${item.meetingId}`);
      }
      return false;
    });
  }, [allUnifiedItems, myUidSet, myAttendedMeetingKeys]);

  const selectedMeetingItems = useMemo(() => {
    if (!selectedMeetingGroup) return [];
    return allUnifiedItems.filter(
      (item) =>
        item.sourceType === 'meeting' &&
        item.sourceKind === selectedMeetingGroup.scopeKind &&
        String(item.meetingId) === String(selectedMeetingGroup.meetingId)
    );
  }, [allUnifiedItems, selectedMeetingGroup]);

  useEffect(() => {
    setSelectedMeetingGroup(null);
  }, [activeSubTab, effectiveFilterSpaceId]);

  useEffect(() => {
    setDisplayLimit(PAGE_CHUNK);
  }, [activeSubTab, effectiveFilterSpaceId, selectedMeetingGroup?.id]);

  const activeList = useMemo(() => {
    if (activeSubTab === 'mine') return myItems;
    if (activeSubTab === 'meetings') {
      return selectedMeetingGroup ? selectedMeetingItems : meetingGroups;
    }
    return allUnifiedItems;
  }, [
    activeSubTab,
    myItems,
    selectedMeetingGroup,
    selectedMeetingItems,
    meetingGroups,
    allUnifiedItems
  ]);

  const displayedList = useMemo(
    () => activeList.slice(0, displayLimit),
    [activeList, displayLimit]
  );

  useEffect(() => {
    if (!sentinelRef.current) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setDisplayLimit((prev) =>
            prev < activeList.length ? prev + PAGE_CHUNK : prev
          );
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [activeList.length]);

  const lightboxItems = useMemo(() => {
    if (!lightboxState) return [];
    return lightboxState.listUids
      .map((uid) => itemsByUid.get(uid))
      .filter(Boolean);
  }, [lightboxState, itemsByUid]);

  const currentLightboxIndex = useMemo(() => {
    if (!lightboxState || lightboxItems.length === 0) return -1;
    return lightboxItems.findIndex((i) => i.uid === lightboxState.currentUid);
  }, [lightboxState, lightboxItems]);

  const activeLightboxItem =
    currentLightboxIndex >= 0 ? lightboxItems[currentLightboxIndex] : null;

  useEffect(() => {
    if (lightboxState && !activeLightboxItem) {
      setLightboxState(null);
    }
  }, [lightboxState, activeLightboxItem]);

  useEffect(() => {
    if (!activeLightboxItem || lightboxItems.length === 0) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setLightboxState(null);
      } else if (e.key === 'ArrowLeft' && lightboxItems.length > 1) {
        const prevIdx =
          (currentLightboxIndex - 1 + lightboxItems.length) %
          lightboxItems.length;
        setLightboxState((prev) =>
          prev ? { ...prev, currentUid: lightboxItems[prevIdx].uid } : null
        );
      } else if (e.key === 'ArrowRight' && lightboxItems.length > 1) {
        const nextIdx = (currentLightboxIndex + 1) % lightboxItems.length;
        setLightboxState((prev) =>
          prev ? { ...prev, currentUid: lightboxItems[nextIdx].uid } : null
        );
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeLightboxItem, lightboxItems, currentLightboxIndex]);

  const handleDirectUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!files.length || !actorUid) return;

    const targetSpaceId =
      lockedSpaceId || selectedUploadSpaceId || uploadTargetSpaces[0]?.id || '';
    if (!targetSpaceId) {
      setUploadError('업로드할 공간을 선택해 주세요.');
      return;
    }

    const uploaderName =
      targetSpaceId === HEALING78_SPACE_ID
        ? currentUser?.realName ||
          currentUser?.displayName ||
          currentUser?.nickname ||
          '회원'
        : currentUser?.displayName ||
          currentUser?.realName ||
          currentUser?.nickname ||
          '멤버';

    const bridgeUrl = getGoogleDriveBridgeUrl(communityConfig);
    const canUseDrive = Boolean(bridgeUrl);
    const targetSpaceMeta = (spaces || []).find(
      (s) => s && String(s.id) === String(targetSpaceId)
    );
    const albumFolderPath = buildDriveFolderPath({
      scopeKind: targetSpaceId === HEALING78_SPACE_ID ? 'healing78' : 'space',
      spaceId: targetSpaceId,
      spaceName: targetSpaceMeta?.name || '',
      area: 'albums'
    });

    setUploadingMedia(true);
    setUploadError('');
    setUploadStatus(`총 ${files.length}개 처리 중...`);

    const errors = [];
    let successCount = 0;

    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      setUploadStatus(`${i + 1}/${files.length} 처리 중`);
      try {
        const compressed = await compressImage(file, 960, 0.72);
        let nextUrl = compressed.dataUrl;
        let driveFileId = '';
        let driveDownloadUrl = '';

        if (canUseDrive) {
          const driveRes = await uploadMediaToGoogleDrive({
            bridgeUrl,
            meetingId: 'community-album',
            meetingTitle: '커뮤니티 앨범',
            uploaderName,
            mimeType: compressed.mimeType || 'image/jpeg',
            base64Data: compressed.dataUrl,
            folderPath: albumFolderPath
          });
          if (driveRes?.ok && (driveRes.fileId || driveRes.viewUrl)) {
            driveFileId = driveRes.fileId || '';
            const driveViewUrl = driveFileId
              ? `https://drive.google.com/thumbnail?id=${driveFileId}&sz=w1600`
              : driveRes.viewUrl || '';
            if (driveViewUrl) nextUrl = driveViewUrl;
            driveDownloadUrl =
              driveRes.downloadUrl ||
              (driveFileId
                ? `https://drive.google.com/uc?export=download&id=${driveFileId}`
                : '');
          }
        }

        const candidate = {
          id: 'alb_0000000000',
          spaceId: String(targetSpaceId),
          uploaderUid: String(actorUid),
          uploaderName: String(uploaderName).trim() || '회원',
          mediaType: 'image',
          url: nextUrl,
          thumbUrl: compressed.thumbUrl,
          driveFileId,
          driveDownloadUrl,
          durationSec: 0,
          caption: String(uploadCaption || '').trim().slice(0, 200),
          likes: [],
          createdAt: new Date().toISOString()
        };

        if (estimateUtf8Bytes(candidate) > MAX_DOCUMENT_PAYLOAD_BYTES) {
          errors.push('이미지 용량이 850KB를 초과했습니다.');
          continue;
        }

        await createDirectAlbumItem({
          spaceId: String(targetSpaceId),
          uploaderUid: String(actorUid),
          uploaderName: String(uploaderName).trim() || '회원',
          mediaType: 'image',
          url: nextUrl,
          thumbUrl: compressed.thumbUrl,
          driveFileId,
          driveDownloadUrl,
          caption: String(uploadCaption || '').trim().slice(0, 200)
        });
        successCount += 1;
      } catch (err) {
        console.error('Direct album upload error:', err);
        errors.push(err?.message || '업로드 실패');
      }
    }

    if (successCount > 0 && onDirectMediaMutate) {
      onDirectMediaMutate();
    }
    if (successCount > 0 && errors.length === 0) {
      setUploadCaption('');
      setShowUploadPanel(false);
    }

    setUploadingMedia(false);
    setUploadStatus('');
    if (errors.length > 0) {
      setUploadError(
        errors.length > 1
          ? `${errors[0]} 외 ${errors.length - 1}건`
          : errors[0]
      );
    }
  };

  const handleToggleLightboxLike = async (item) => {
    if (!item || !actorUid || lightboxBusy) return;
    setLightboxBusy(true);
    setLightboxError('');
    try {
      if (item.sourceType === 'direct') {
        await toggleDirectAlbumLike(item.sourceId, actorUid);
        if (onDirectMediaMutate) onDirectMediaMutate();
      } else if (item.sourceType === 'post') {
        if (item.replyId) {
          await toggleReplyLike(item.postId, item.replyId, actorUid);
        } else {
          await togglePostLike(item.postId, actorUid);
        }
      } else if (item.sourceType === 'meeting') {
        const isHealing = item.sourceKind === 'healing78';
        const meeting = isHealing
          ? healingMeetingById.get(String(item.meetingId))
          : privateMeetingById.get(String(item.meetingId));
        const updater = isHealing
          ? onUpdateHealingMeeting
          : onUpdatePrivateMeeting;
        if (!meeting || !updater) return;
        const currentAlbum = Array.isArray(meeting.album) ? meeting.album : [];
        const nextAlbum = currentAlbum.map((media, idx) => {
          const id = String(media?.id || `${meeting.id}_media_${idx}`);
          if (id !== String(item.mediaId)) return media;
          const likes = Array.isArray(media.likes) ? media.likes : [];
          const hasLiked = likes.includes(actorUid);
          return {
            ...media,
            likes: hasLiked
              ? likes.filter((u) => u !== actorUid)
              : [...likes, actorUid]
          };
        });
        await updater(meeting.id, { album: nextAlbum });
      }
    } catch (err) {
      console.error('Album like toggle failed:', err);
      setLightboxError(err?.message || '공감 처리에 실패했습니다.');
    } finally {
      setLightboxBusy(false);
    }
  };

  const canDeleteLightboxItem = (item) => {
    if (!item || !actorUid) return false;
    const isUploader = Boolean(
      item.uploaderUid && myUidSet.has(item.uploaderUid)
    );

    let isScopeAdmin = false;
    if (item.sourceKind === 'healing78') {
      isScopeAdmin = isAdminUser(currentUser, communityConfig);
    } else if (item.sourceKind === 'space') {
      isScopeAdmin = canManageSpace(actorUid, spaceById.get(item.spaceId));
    } else if (item.sourceKind === 'standalone') {
      const pm = privateMeetingById.get(String(item.meetingId));
      isScopeAdmin = Boolean(
        pm && (pm.hostUid === actorUid || pm.treasurerUid === actorUid)
      );
    }

    if (!isUploader && !isScopeAdmin) return false;

    if (item.sourceType === 'meeting' && item.sourceKind === 'healing78') {
      const mtg = healingMeetingById.get(String(item.meetingId));
      if (mtg?.status === 'settled' && !isScopeAdmin) return false;
      return Boolean(onUpdateHealingMeeting);
    }
    if (item.sourceType === 'meeting') {
      return Boolean(onUpdatePrivateMeeting);
    }
    if (item.sourceType === 'post') {
      if (item.replyId) return false;
      const post = postById.get(String(item.postId));
      if (!post) return false;
      const hasText = Boolean(String(post.content || '').trim());
      const imgCount = Array.isArray(post.images) ? post.images.length : 0;
      const hasReplies = Array.isArray(post.replies) && post.replies.length > 0;
      return !hasText && imgCount <= 1 && !hasReplies;
    }
    return item.sourceType === 'direct';
  };

  const handleDeleteLightboxItem = async (item) => {
    if (!item || !canDeleteLightboxItem(item) || lightboxBusy) return;
    setLightboxBusy(true);
    setLightboxError('');
    try {
      const idx = lightboxItems.findIndex((i) => i.uid === item.uid);
      const nextUid =
        lightboxItems[idx + 1]?.uid || lightboxItems[idx - 1]?.uid || null;

      if (item.sourceType === 'direct') {
        await deleteDirectAlbumItem(item.sourceId);
        if (onDirectMediaMutate) onDirectMediaMutate();
      } else if (item.sourceType === 'post') {
        await deletePost(item.postId);
      } else if (item.sourceType === 'meeting') {
        const isHealing = item.sourceKind === 'healing78';
        const meeting = isHealing
          ? healingMeetingById.get(String(item.meetingId))
          : privateMeetingById.get(String(item.meetingId));
        const updater = isHealing
          ? onUpdateHealingMeeting
          : onUpdatePrivateMeeting;
        if (!meeting || !updater) return;
        const currentAlbum = Array.isArray(meeting.album) ? meeting.album : [];
        const nextAlbum = currentAlbum.filter((media, mIdx) => {
          const id = String(media?.id || `${meeting.id}_media_${mIdx}`);
          return id !== String(item.mediaId);
        });
        await updater(meeting.id, { album: nextAlbum });
      }

      if (nextUid) {
        setLightboxState((prev) =>
          prev
            ? {
                listUids: prev.listUids.filter((u) => u !== item.uid),
                currentUid: nextUid
              }
            : null
        );
      } else {
        setLightboxState(null);
      }
    } catch (err) {
      console.error('Album delete failed:', err);
      setLightboxError(err?.message || '삭제에 실패했습니다.');
    } finally {
      setLightboxBusy(false);
    }
  };

  const openLightboxForList = (items, targetItem) => {
    setLightboxError('');
    setLightboxState({
      listUids: items.map((i) => i.uid),
      currentUid: targetItem.uid
    });
  };

  const renderPhotoGrid = (gridItems, fullListForLightbox, emptyMessage) => {
    if (gridItems.length === 0) {
      return (
        <div className="album-empty-box">
          <strong>{emptyMessage}</strong>
        </div>
      );
    }

    return (
      <div
        className="album-grid-gallery"
        style={{
          display: 'grid',
          gridTemplateColumns: isDesktop
            ? 'repeat(4, minmax(0, 1fr))'
            : 'repeat(3, minmax(0, 1fr))',
          gap: '6px'
        }}
      >
        {gridItems.map((item) => {
          const isVideo = item.mediaType === 'video';
          const likesCount = Array.isArray(item.likes) ? item.likes.length : 0;
          return (
            <div
              key={item.uid}
              className="album-item-card"
              role="button"
              tabIndex={0}
              onClick={() => openLightboxForList(fullListForLightbox, item)}
              onKeyDown={(e) =>
                e.key === 'Enter' &&
                openLightboxForList(fullListForLightbox, item)
              }
            >
              <img
                src={item.thumbUrl || item.url}
                alt={item.caption || item.meetingTitle || '사진'}
                className="album-item-thumb"
                loading="lazy"
              />
              {isVideo && (
                <span className="album-video-pill">
                  ▶ {item.durationSec ? `${item.durationSec}s` : '영상'}
                </span>
              )}
              <div className="album-item-overlay">
                <span
                  className="album-item-uploader"
                  style={{ color: '#ffffff' }}
                >
                  {item.uploaderName}
                </span>
                {likesCount > 0 && <span>♥ {likesCount}</span>}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="list-container" style={{ paddingBottom: '90px' }}>
      <section className="list-section">
        <div className="section-title-row">
          <h2>앨범</h2>
          {Boolean(actorUid) && uploadTargetSpaces.length > 0 && (
            <button
              type="button"
              className={`btn btn-sm ${
                showUploadPanel ? 'btn-outline' : 'btn-primary'
              }`}
              onClick={() => {
                setShowUploadPanel((prev) => !prev);
                setUploadError('');
              }}
            >
              {showUploadPanel ? '닫기' : '+ 사진 올리기'}
            </button>
          )}
        </div>

        {/* Inline Direct Upload Panel */}
        {showUploadPanel && uploadTargetSpaces.length > 0 && (
          <div
            style={{
              marginTop: '10px',
              marginBottom: '10px',
              padding: '12px',
              borderRadius: 'var(--radius-base, 6px)',
              border: '1px solid var(--color-border, #cbd5e1)',
              background: 'var(--color-subtle-bg, #f8fafc)',
              display: 'flex',
              flexDirection: 'column',
              gap: '8px'
            }}
          >
            {!lockedSpaceId && uploadTargetSpaces.length > 1 && (
              <select
                aria-label="업로드 공간 선택"
                value={selectedUploadSpaceId}
                onChange={(e) => setSelectedUploadSpaceId(e.target.value)}
                style={{
                  height: '36px',
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-base, 6px)',
                  border: '1px solid var(--color-border, #cbd5e1)',
                  background: 'var(--color-surface, #ffffff)',
                  color: 'var(--color-text, #0f172a)',
                  fontSize: '0.8125rem',
                  fontWeight: 600
                }}
              >
                {uploadTargetSpaces.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.label}
                  </option>
                ))}
              </select>
            )}

            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <input
                type="text"
                maxLength={200}
                placeholder="사진 설명 (선택)"
                aria-label="사진 설명"
                value={uploadCaption}
                onChange={(e) => setUploadCaption(e.target.value)}
                style={{
                  flex: 1,
                  minWidth: '160px',
                  height: '36px',
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-base, 6px)',
                  border: '1px solid var(--color-border, #cbd5e1)',
                  background: 'var(--color-surface, #ffffff)',
                  color: 'var(--color-text, #0f172a)',
                  fontSize: '0.8125rem'
                }}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                style={{ display: 'none' }}
                onChange={handleDirectUpload}
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={uploadingMedia}
                onClick={() => fileInputRef.current?.click()}
                style={{ height: '36px', whiteSpace: 'nowrap' }}
              >
                {uploadingMedia ? uploadStatus || '올리는 중...' : '사진 선택'}
              </button>
            </div>

            {uploadError && (
              <div className="warning-banner" role="alert" style={{ marginTop: 0 }}>
                {uploadError}
              </div>
            )}
          </div>
        )}

        {/* Sub-tabs: [전체 사진 | 모임별 | 내 사진] */}
        <div className="subtab-bar">
          <button
            type="button"
            className={`subtab-btn ${activeSubTab === 'all' ? 'active' : ''}`}
            onClick={() => setActiveSubTab('all')}
          >
            전체 사진 ({allUnifiedItems.length})
          </button>
          <button
            type="button"
            className={`subtab-btn ${activeSubTab === 'meetings' ? 'active' : ''}`}
            onClick={() => setActiveSubTab('meetings')}
          >
            모임별 ({meetingGroups.length})
          </button>
          <button
            type="button"
            className={`subtab-btn ${activeSubTab === 'mine' ? 'active' : ''}`}
            onClick={() => setActiveSubTab('mine')}
          >
            내 사진 ({myItems.length})
          </button>
        </div>

        {/* Space Filter Chips when !lockedSpaceId && isHealing78Member */}
        {!lockedSpaceId && isHealing78Member && (
          <div className="subtab-bar" style={{ marginTop: '8px' }}>
            <button
              type="button"
              className={`subtab-btn ${spaceFilter === 'ALL' ? 'active' : ''}`}
              onClick={() => setSpaceFilter('ALL')}
            >
              전체
            </button>
            <button
              type="button"
              className={`subtab-btn ${
                spaceFilter === HEALING78_SPACE_ID ? 'active' : ''
              }`}
              onClick={() => setSpaceFilter(HEALING78_SPACE_ID)}
            >
              힐링78
            </button>
            <button
              type="button"
              className={`subtab-btn ${spaceFilter === 'MINE' ? 'active' : ''}`}
              onClick={() => setSpaceFilter('MINE')}
            >
              내 모임
            </button>
          </div>
        )}
      </section>

      {/* Main Content Section */}
      <section className="list-section">
        {activeSubTab === 'all' &&
          renderPhotoGrid(displayedList, allUnifiedItems, '등록된 사진이 없습니다.')}

        {activeSubTab === 'mine' &&
          renderPhotoGrid(displayedList, myItems, '내 사진이 없습니다.')}

        {activeSubTab === 'meetings' &&
          (selectedMeetingGroup ? (
            <div className="stack-gap">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  flexWrap: 'wrap'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => setSelectedMeetingGroup(null)}
                  >
                    ← 모임별
                  </button>
                  <strong
                    style={{
                      fontSize: '0.9062rem',
                      color: 'var(--color-text, #0f172a)'
                    }}
                  >
                    {selectedMeetingGroup.title}
                  </strong>
                </div>
                {onOpenMeetingAlbum && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => onOpenMeetingAlbum(selectedMeetingGroup)}
                  >
                    원본 보기
                  </button>
                )}
              </div>

              {renderPhotoGrid(
                displayedList,
                selectedMeetingItems,
                '등록된 사진이 없습니다.'
              )}
            </div>
          ) : displayedList.length === 0 ? (
            <div className="album-empty-box">
              <strong>모임 앨범이 없습니다.</strong>
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: isDesktop
                  ? 'repeat(2, minmax(0, 1fr))'
                  : 'minmax(0, 1fr)',
                gap: '10px'
              }}
            >
              {displayedList.map((group) => (
                <div
                  key={`${group.scopeKind}:${group.id}`}
                  className="album-meeting-card"
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (group.isLocked) {
                      if (onOpenMeetingAlbum) onOpenMeetingAlbum(group);
                    } else {
                      setSelectedMeetingGroup(group);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    if (group.isLocked) {
                      if (onOpenMeetingAlbum) onOpenMeetingAlbum(group);
                    } else {
                      setSelectedMeetingGroup(group);
                    }
                  }}
                  style={{
                    background: 'var(--color-surface, #ffffff)',
                    border: '1px solid var(--color-border, #cbd5e1)',
                    borderRadius: 'var(--radius-base, 6px)',
                    padding: '12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px',
                    cursor: 'pointer'
                  }}
                >
                  {group.isLocked ? (
                    <div
                      style={{
                        position: 'relative',
                        height: '96px',
                        borderRadius: 'var(--radius-base, 6px)',
                        overflow: 'hidden',
                        background: '#334155',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#ffffff',
                        fontSize: '0.8438rem',
                        fontWeight: 700,
                        textAlign: 'center',
                        padding: '0 12px'
                      }}
                    >
                      🔒 비공개 앨범 — 랜덤박스 해제
                    </div>
                  ) : (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                        gap: '4px',
                        height: '82px'
                      }}
                    >
                      {group.previewThumbs.slice(0, 4).map((thumb, idx) => (
                        <div
                          key={`${group.id}_t_${idx}`}
                          style={{
                            borderRadius: 'var(--radius-base, 6px)',
                            overflow: 'hidden',
                            background: 'var(--color-subtle-bg, #f8fafc)'
                          }}
                        >
                          <img
                            src={thumb}
                            alt=""
                            loading="lazy"
                            style={{
                              width: '100%',
                              height: '100%',
                              objectFit: 'cover',
                              display: 'block'
                            }}
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px'
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: '0.875rem',
                          fontWeight: 700,
                          color: 'var(--color-text, #0f172a)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                      >
                        {group.title}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          marginTop: '3px',
                          flexWrap: 'wrap'
                        }}
                      >
                        {group.dateOnly && (
                          <span className="sub-meta">{group.dateOnly}</span>
                        )}
                        {!lockedSpaceId && group.spaceName && (
                          <span
                            style={{
                              fontSize: '0.6875rem',
                              fontWeight: 600,
                              padding: '1px 6px',
                              borderRadius: 'var(--radius-pill, 6px)',
                              background: 'var(--color-subtle-bg, #f8fafc)',
                              border: '1px solid var(--color-border, #cbd5e1)',
                              color: 'var(--color-text-muted, #64748b)'
                            }}
                          >
                            {group.spaceName}
                          </span>
                        )}
                      </div>
                    </div>

                    <span
                      style={{
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        padding: '3px 8px',
                        borderRadius: 'var(--radius-pill, 6px)',
                        background: 'var(--color-primary-light, #f1f5f9)',
                        border: '1px solid var(--color-primary-border, #cbd5e1)',
                        color: 'var(--color-primary, #1e293b)',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {group.mediaCount}장
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ))}

        {displayLimit < activeList.length && (
          <div ref={sentinelRef} className="infinite-scroll-sentinel">
            불러오는 중... ({displayedList.length}/{activeList.length})
          </div>
        )}
      </section>

      {/* Fullscreen Lightbox */}
      {activeLightboxItem && (
        <div
          className="lightbox-overlay"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxState(null)}
        >
          <div
            className="lightbox-top-bar"
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span
                style={{
                  background: 'var(--color-surface, #ffffff)',
                  color: 'var(--color-text, #0f172a)',
                  padding: '3px 9px',
                  borderRadius: 'var(--radius-base, 6px)',
                  fontSize: '0.8125rem',
                  fontWeight: 700
                }}
              >
                {activeLightboxItem.uploaderName || '회원'}
              </span>
              {activeLightboxItem.createdAt && (
                <span style={{ fontSize: '0.75rem', opacity: 0.85 }}>
                  {formatCompactDateTime(activeLightboxItem.createdAt)}
                </span>
              )}
              {lightboxItems.length > 1 && (
                <span style={{ fontSize: '0.75rem', opacity: 0.85 }}>
                  ({currentLightboxIndex + 1}/{lightboxItems.length})
                </span>
              )}
            </div>
            <button
              type="button"
              className="lightbox-close-btn"
              onClick={() => setLightboxState(null)}
              aria-label="닫기"
            >
              ×
            </button>
          </div>

          <div
            className="lightbox-main-view"
            style={{ position: 'relative' }}
            onClick={(e) => e.stopPropagation()}
          >
            {lightboxItems.length > 1 && (
              <button
                type="button"
                aria-label="이전 미디어"
                onClick={() => {
                  const prevIdx =
                    (currentLightboxIndex - 1 + lightboxItems.length) %
                    lightboxItems.length;
                  setLightboxState((prev) =>
                    prev
                      ? { ...prev, currentUid: lightboxItems[prevIdx].uid }
                      : null
                  );
                }}
                style={{
                  position: 'absolute',
                  left: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: '38px',
                  height: '38px',
                  borderRadius: 'var(--radius-base, 6px)',
                  border: '1px solid rgba(255, 255, 255, 0.35)',
                  background: 'rgba(15, 23, 42, 0.65)',
                  color: '#ffffff',
                  fontSize: '1.25rem',
                  cursor: 'pointer'
                }}
              >
                ‹
              </button>
            )}

            {activeLightboxItem.mediaType === 'video' ? (
              <video
                src={activeLightboxItem.url}
                controls
                autoPlay
                className="lightbox-video"
              />
            ) : (
              <img
                src={getOptimizedLightboxUrl(activeLightboxItem)}
                alt={activeLightboxItem.caption || '앨범 사진'}
                className="lightbox-img"
                onError={(e) => {
                  if (
                    activeLightboxItem.thumbUrl &&
                    e.currentTarget.src !== activeLightboxItem.thumbUrl
                  ) {
                    e.currentTarget.src = activeLightboxItem.thumbUrl;
                  }
                }}
              />
            )}

            {lightboxItems.length > 1 && (
              <button
                type="button"
                aria-label="다음 미디어"
                onClick={() => {
                  const nextIdx =
                    (currentLightboxIndex + 1) % lightboxItems.length;
                  setLightboxState((prev) =>
                    prev
                      ? { ...prev, currentUid: lightboxItems[nextIdx].uid }
                      : null
                  );
                }}
                style={{
                  position: 'absolute',
                  right: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: '38px',
                  height: '38px',
                  borderRadius: 'var(--radius-base, 6px)',
                  border: '1px solid rgba(255, 255, 255, 0.35)',
                  background: 'rgba(15, 23, 42, 0.65)',
                  color: '#ffffff',
                  fontSize: '1.25rem',
                  cursor: 'pointer'
                }}
              >
                ›
              </button>
            )}
          </div>

          <div
            className="lightbox-bottom-bar"
            style={{ flexWrap: 'wrap', gap: '8px' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
                minWidth: 0
              }}
            >
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={!actorUid || lightboxBusy}
                style={{
                  color: '#ffffff',
                  background: 'transparent',
                  borderColor: 'rgba(255, 255, 255, 0.45)'
                }}
                onClick={() => handleToggleLightboxLike(activeLightboxItem)}
              >
                {(activeLightboxItem.likes || []).includes(actorUid)
                  ? '♥'
                  : '♡'}{' '}
                {activeLightboxItem.likes?.length || 0}
              </button>
              {activeLightboxItem.caption && (
                <span style={{ wordBreak: 'break-word' }}>
                  {activeLightboxItem.caption}
                </span>
              )}
              {lightboxError && (
                <span role="alert" style={{ fontSize: '0.75rem', color: '#fde68a' }}>
                  {lightboxError}
                </span>
              )}
            </div>

            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginLeft: 'auto' }}>
              {activeLightboxItem.sourceType === 'meeting' &&
                onOpenMeetingAlbum && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{
                      color: '#ffffff',
                      background: 'transparent',
                      borderColor: 'rgba(255, 255, 255, 0.45)'
                    }}
                    onClick={() => {
                      const target = activeLightboxItem;
                      setLightboxState(null);
                      onOpenMeetingAlbum(target);
                    }}
                  >
                    원본 보기
                  </button>
                )}

              {activeLightboxItem.sourceType === 'post' && onOpenPost && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{
                    color: '#ffffff',
                    background: 'transparent',
                    borderColor: 'rgba(255, 255, 255, 0.45)'
                  }}
                  onClick={() => {
                    const target = activeLightboxItem;
                    setLightboxState(null);
                    onOpenPost(target);
                  }}
                >
                  원본 보기
                </button>
              )}

              {(activeLightboxItem.driveDownloadUrl ||
                activeLightboxItem.url ||
                activeLightboxItem.dataUrl) && (
                <a
                  href={
                    activeLightboxItem.driveDownloadUrl ||
                    activeLightboxItem.url ||
                    activeLightboxItem.dataUrl
                  }
                  download={`album_${activeLightboxItem.mediaId || 'media'}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-outline btn-sm"
                  style={{
                    color: '#ffffff',
                    background: 'transparent',
                    borderColor: 'rgba(255, 255, 255, 0.45)',
                    textDecoration: 'none'
                  }}
                >
                  다운로드
                </a>
              )}

              {canDeleteLightboxItem(activeLightboxItem) && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={lightboxBusy}
                  style={{
                    color: '#ffffff',
                    background: isArmed(`delete-album:${activeLightboxItem.uid}`)
                      ? 'rgba(255, 255, 255, 0.2)'
                      : 'transparent',
                    borderColor: 'rgba(255, 255, 255, 0.65)',
                    fontWeight: isArmed(`delete-album:${activeLightboxItem.uid}`)
                      ? 800
                      : 600
                  }}
                  onClick={() =>
                    runArmed(`delete-album:${activeLightboxItem.uid}`, () =>
                      handleDeleteLightboxItem(activeLightboxItem)
                    )
                  }
                >
                  {isArmed(`delete-album:${activeLightboxItem.uid}`)
                    ? '삭제 확인'
                    : '삭제'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
