import React, { useEffect, useMemo, useRef, useState } from 'react';
import { formatMemberNickname, isAdminUser } from '../core/communityRules';
import { getTodayDateString } from '../core/routeMeta';
import {
  canManageSpace,
  canViewHealing78Meeting,
  getSpaceCategoryLabel,
  getSpaceJoinRequestsList,
  hasPendingSpaceJoinRequest,
  HEALING78_SPACE_ID,
  isSpaceMember,
  SPACE_CATEGORIES
} from '../core/spaceRules';
import {
  buildActivityLogItems,
  buildUnifiedMessageStream
} from '../core/messageStreamAggregator';
import { buildMentionCandidates } from '../core/mentionRules';
import FloatingTweetComposer from '../components/feed/FloatingTweetComposer';
import TweetFeed from '../components/feed/TweetFeed';
import { useArmedAction } from '../utils/useArmedAction';

const DISCOVER_PAGE_CHUNK = 20;

export default function HomePage({
  currentUser,
  members = [],
  meetings = [],
  communityConfig = {},
  onAdminUpdateConfig,
  onToggleApplyMeeting,
  onNavigateTab,
  onOpenMeetingDetail,
  onShareMeeting,
  isHealing78Member = false,
  globalUser = null,
  canonicalUid = '',
  mySpaces = [],
  lockedSpace = null,
  publicSpaces = [],
  myPrivateMeetings = [],
  posts = [],
  directAlbums = [],
  gameRooms = [],
  gameMatches = [],
  activityEvents = [],
  loginLogs = [],
  mentionItems = [],
  unreadMentionCount = 0,
  lastMentionSeenAt = '',
  openMentionsNonce = 0,
  onMarkMentionsSeen = null,
  onSelectMentionMember = null,
  onOpenActivityTarget = null,
  expandNoticeNonce = 0,
  focusPostIntent = null,
  discoverableCommunity = null,
  onOpenSpace,
  onOpenPrivateMeeting,
  onCreateSpace,
  onCreateStandaloneMeeting,
  onJoinPublicSpace = null,
  onRequestJoinSpace = null,
  onCancelJoinRequest = null,
  onShareUrl = null,
  onCreatePost,
  onDeletePost,
  onDeleteActivityEvent = null,
  onTogglePostLike,
  onTogglePostPin,
  onAddPostReply,
  onDeletePostReply,
  onToggleReplyLike,
  onNavigateMyHub
}) {
  const { isArmed, runArmed } = useArmedAction();

  // Home 2-tab view ('messages' | 'meetings'), filter & inline creator states
  const [homeTab, setHomeTab] = useState('messages');
  const [feedFilter, setFeedFilter] = useState('ALL');
  const [showCreatorPanel, setShowCreatorPanel] = useState(false);
  const [creatorTab, setCreatorTab] = useState('meeting'); // 'meeting' | 'space'
  const [creatorSubmitting, setCreatorSubmitting] = useState(false);
  const [creatorError, setCreatorError] = useState('');
  const [inlineToast, setInlineToast] = useState('');
  const [meetingForm, setMeetingForm] = useState(() => ({
    title: '',
    dateOnly: getTodayDateString(),
    startTime: '19:00',
    placeDetail: ''
  }));
  const [spaceForm, setSpaceForm] = useState({
    name: '',
    description: '',
    category: 'social',
    visibility: 'private',
    joinPolicy: 'open'
  });

  // Community Hub discovery states
  const [discoverSearch, setDiscoverSearch] = useState('');
  const [discoverCategory, setDiscoverCategory] = useState('ALL');
  const [discoverLimit, setDiscoverLimit] = useState(DISCOVER_PAGE_CHUNK);
  const [copiedSpaceId, setCopiedSpaceId] = useState('');
  const [busyDiscoveryId, setBusyDiscoveryId] = useState('');
  const discoverSentinelRef = useRef(null);

  // Notice bar accordion & leader editing states (1-line compact bar by default)
  const isLeader = currentUser?.role === 'Leader';
  const noticeList =
    communityConfig?.notices && communityConfig.notices.length > 0
      ? communityConfig.notices
      : [
          {
            id: 'n-default',
            title:
              communityConfig?.noticeTitle || 'Healing78 커뮤니티 공지 및 운영 규칙',
            body: communityConfig?.noticeBody || '',
            date: '2026-11-01'
          }
        ];

  const [showAllNotices, setShowAllNotices] = useState(false);
  const [expandedNoticeId, setExpandedNoticeId] = useState(null);
  const [editingNoticeId, setEditingNoticeId] = useState(null);
  const [noticeForm, setNoticeForm] = useState({ title: '', body: '' });
  const lastHandledNoticeNonceRef = useRef(expandNoticeNonce);

  useEffect(() => {
    setFeedFilter('ALL');
  }, [isHealing78Member]);

  useEffect(() => {
    if (
      expandNoticeNonce > 0 &&
      expandNoticeNonce !== lastHandledNoticeNonceRef.current
    ) {
      lastHandledNoticeNonceRef.current = expandNoticeNonce;
      setHomeTab('messages');
      setShowAllNotices(true);
      if (noticeList[0]?.id) {
        setExpandedNoticeId(noticeList[0].id);
      }
    }
  }, [expandNoticeNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (focusPostIntent?.postId) {
      setHomeTab('messages');
      setFeedFilter('ALL');
    }
  }, [focusPostIntent?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (openMentionsNonce > 0) {
      setHomeTab('messages');
      setFeedFilter('ALL');
      setShowCreatorPanel(false);
    }
  }, [openMentionsNonce]);

  const isLockedSpaceMode = Boolean(lockedSpace?.id);
  const lockedSpaceId = isLockedSpaceMode ? String(lockedSpace.id) : '';

  const validFilters = isHealing78Member
    ? ['ALL', 'healing78', 'mine']
    : ['ALL', 'space', 'standalone'];
  const activeFilter = validFilters.includes(feedFilter) ? feedFilter : 'ALL';

  const actorUid = canonicalUid || currentUser?.uid || globalUser?.uid || '';

  const userUids = useMemo(() => {
    const set = new Set();
    if (actorUid) set.add(actorUid);
    if (currentUser?.uid) set.add(currentUser.uid);
    if (globalUser?.uid) set.add(globalUser.uid);
    if (Array.isArray(currentUser?.subUids)) {
      currentUser.subUids.forEach((uid) => {
        if (uid) set.add(uid);
      });
    }
    return set;
  }, [actorUid, currentUser, globalUser]);

  const adminUser =
    isHealing78Member && isAdminUser(currentUser, communityConfig);

  const spaceById = useMemo(() => {
    const map = new Map();
    (mySpaces || []).forEach((sp) => {
      if (sp?.id) map.set(sp.id, sp);
    });
    return map;
  }, [mySpaces]);

  const spaceNamesMap = useMemo(() => {
    const map = {};
    if (isHealing78Member) {
      map[HEALING78_SPACE_ID] = '힐링78';
    }
    (mySpaces || []).forEach((sp) => {
      if (sp?.id) map[sp.id] = sp.name || '공간';
    });
    return map;
  }, [isHealing78Member, mySpaces]);

  const visibleHealingMeetings = useMemo(() => {
    if (!isHealing78Member) return [];
    return (meetings || []).filter((m) =>
      canViewHealing78Meeting(m, currentUser, communityConfig)
    );
  }, [isHealing78Member, meetings, currentUser, communityConfig]);

  const discoverableSpaces = useMemo(() => {
    const q = String(discoverSearch || '').trim().toLowerCase();
    return (publicSpaces || []).filter((sp) => {
      if (!sp?.id || sp.visibility !== 'public') return false;
      if (actorUid && isSpaceMember(actorUid, sp)) return false;
      if (discoverCategory !== 'ALL' && (sp.category || 'social') !== discoverCategory) {
        return false;
      }
      if (!q) return true;
      const catLabel = getSpaceCategoryLabel(sp.category).toLowerCase();
      return (
        String(sp.name || '').toLowerCase().includes(q) ||
        String(sp.description || '').toLowerCase().includes(q) ||
        catLabel.includes(q)
      );
    });
  }, [publicSpaces, actorUid, discoverCategory, discoverSearch]);

  const showDiscoverableCommunity = useMemo(() => {
    if (isHealing78Member || !discoverableCommunity) return false;
    if (
      discoverCategory !== 'ALL' &&
      (discoverableCommunity.category || 'social') !== discoverCategory
    ) {
      return false;
    }
    const q = String(discoverSearch || '').trim().toLowerCase();
    if (!q) return true;
    const catLabel = getSpaceCategoryLabel(discoverableCommunity.category).toLowerCase();
    return (
      String(discoverableCommunity.name || '').toLowerCase().includes(q) ||
      String(discoverableCommunity.description || '').toLowerCase().includes(q) ||
      catLabel.includes(q)
    );
  }, [isHealing78Member, discoverableCommunity, discoverCategory, discoverSearch]);

  useEffect(() => {
    setDiscoverLimit(DISCOVER_PAGE_CHUNK);
  }, [discoverSearch, discoverCategory, homeTab]);

  const displayedDiscoverableSpaces = useMemo(
    () => discoverableSpaces.slice(0, discoverLimit),
    [discoverableSpaces, discoverLimit]
  );

  useEffect(() => {
    if (homeTab !== 'meetings') return undefined;
    const el = discoverSentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setDiscoverLimit((prev) =>
            prev < discoverableSpaces.length ? prev + DISCOVER_PAGE_CHUNK : prev
          );
        }
      },
      { rootMargin: '250px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [homeTab, discoverableSpaces.length, discoverCategory, discoverSearch]);

  // Community Twitter Timeline props & filtered posts
  const targetSpaces = useMemo(() => {
    if (isLockedSpaceMode) {
      if (
        lockedSpace?.settings?.allowMemberPost !== false ||
        canManageSpace(actorUid, lockedSpace)
      ) {
        return [{ id: lockedSpaceId, label: lockedSpace.name || '모임' }];
      }
      return [];
    }
    const list = [];
    if (isHealing78Member) {
      list.push({ id: HEALING78_SPACE_ID, label: '힐링78' });
    }
    (mySpaces || []).forEach((sp) => {
      if (
        sp?.id &&
        (sp.settings?.allowMemberPost !== false || canManageSpace(actorUid, sp))
      ) {
        list.push({ id: sp.id, label: sp.name || '공간' });
      }
    });
    return list;
  }, [isLockedSpaceMode, lockedSpace, lockedSpaceId, isHealing78Member, mySpaces, actorUid]);

  const attachableMeetings = useMemo(() => {
    const list = [];
    if (isHealing78Member) {
      const sortedHealing = [...visibleHealingMeetings].sort((a, b) =>
        String(b.dateOnly || b.date || '').localeCompare(
          String(a.dateOnly || a.date || '')
        )
      );
      sortedHealing.slice(0, 40).forEach((m) => {
        list.push({
          ...m,
          scopeKind: 'healing78',
          spaceId: HEALING78_SPACE_ID
        });
      });
    }
    (myPrivateMeetings || []).forEach((m) => {
      if (m && (m.scopeType === 'space' || m.spaceId)) {
        list.push({
          ...m,
          scopeKind: 'space',
          spaceId: m.spaceId
        });
      }
    });
    return list;
  }, [isHealing78Member, visibleHealingMeetings, myPrivateMeetings]);

  const adminSpaceIds = useMemo(() => {
    if (isLockedSpaceMode) {
      return canManageSpace(actorUid, lockedSpace) ? [lockedSpaceId] : [];
    }
    const ids = [];
    if (adminUser) {
      ids.push(HEALING78_SPACE_ID);
    }
    (mySpaces || []).forEach((sp) => {
      if (sp?.id && canManageSpace(actorUid, sp)) {
        ids.push(sp.id);
      }
    });
    return ids;
  }, [isLockedSpaceMode, lockedSpace, lockedSpaceId, adminUser, mySpaces, actorUid]);

  const accessibleSpaceIdsSet = useMemo(() => {
    if (isLockedSpaceMode) {
      return new Set([lockedSpaceId]);
    }
    const set = new Set();
    if (isHealing78Member) set.add(HEALING78_SPACE_ID);
    (mySpaces || []).forEach((sp) => {
      if (sp?.id) set.add(sp.id);
    });
    return set;
  }, [isLockedSpaceMode, lockedSpaceId, isHealing78Member, mySpaces]);

  const filteredPosts = useMemo(() => {
    return (posts || []).filter((p) => {
      if (!p || !accessibleSpaceIdsSet.has(p.spaceId)) return false;
      if (isLockedSpaceMode) {
        return String(p.spaceId) === lockedSpaceId;
      }
      if (isHealing78Member) {
        if (activeFilter === 'healing78') {
          return p.spaceId === HEALING78_SPACE_ID;
        }
        if (activeFilter === 'mine') {
          return p.spaceId !== HEALING78_SPACE_ID;
        }
        return true;
      }
      if (activeFilter === 'standalone') {
        return false;
      }
      return true;
    });
  }, [posts, accessibleSpaceIdsSet, isLockedSpaceMode, lockedSpaceId, isHealing78Member, activeFilter]);

  const resolveAuthorNameForSpace = (spaceId) => {
    if (spaceId === HEALING78_SPACE_ID && isHealing78Member && currentUser) {
      return formatMemberNickname(currentUser) || currentUser.realName || '회원';
    }
    const sp = spaceById.get(spaceId);
    return (
      sp?.memberProfiles?.[actorUid]?.displayName ||
      globalUser?.displayName ||
      currentUser?.displayName ||
      currentUser?.realName ||
      '멤버'
    );
  };

  const defaultAuthorName =
    isHealing78Member && currentUser
      ? formatMemberNickname(currentUser)
      : globalUser?.displayName ||
        currentUser?.displayName ||
        currentUser?.realName ||
        '회원';

  const streamActivityItems = useMemo(
    () =>
      buildUnifiedMessageStream({
        isHealing78Member: isLockedSpaceMode ? false : isHealing78Member,
        currentUser: isLockedSpaceMode
          ? globalUser || currentUser
          : isHealing78Member
            ? currentUser
            : globalUser,
        canonicalUid: actorUid,
        members: isLockedSpaceMode ? [] : members,
        healingMeetings: isLockedSpaceMode ? [] : meetings,
        privateMeetings: myPrivateMeetings,
        spaces: isLockedSpaceMode ? [lockedSpace] : mySpaces,
        directAlbums,
        gameRooms,
        gameMatches,
        activityEvents,
        communityConfig: isLockedSpaceMode ? {} : communityConfig,
        filterSpaceId: isLockedSpaceMode ? lockedSpaceId : activeFilter
      }),
    [
      isLockedSpaceMode,
      lockedSpace,
      lockedSpaceId,
      isHealing78Member,
      currentUser,
      globalUser,
      actorUid,
      members,
      meetings,
      myPrivateMeetings,
      mySpaces,
      directAlbums,
      gameRooms,
      gameMatches,
      activityEvents,
      communityConfig,
      activeFilter
    ]
  );

  const activityLogItems = useMemo(
    () =>
      buildActivityLogItems({
        isHealing78Member: isLockedSpaceMode ? false : isHealing78Member,
        currentUser: isLockedSpaceMode
          ? globalUser || currentUser
          : isHealing78Member
            ? currentUser
            : globalUser,
        canonicalUid: actorUid,
        members: isLockedSpaceMode ? [] : members,
        loginLogs: isLockedSpaceMode ? [] : loginLogs,
        activityEvents: isLockedSpaceMode
          ? (activityEvents || []).filter(
              (ev) => ev && String(ev.spaceId) === lockedSpaceId
            )
          : activityEvents,
        communityConfig: isLockedSpaceMode ? {} : communityConfig
      }),
    [
      isLockedSpaceMode,
      lockedSpaceId,
      isHealing78Member,
      currentUser,
      globalUser,
      actorUid,
      members,
      loginLogs,
      activityEvents,
      communityConfig
    ]
  );

  const defaultComposerSpaceId = useMemo(() => {
    if (isLockedSpaceMode) {
      return lockedSpaceId;
    }
    if (isHealing78Member) {
      if (activeFilter === 'mine' && mySpaces.length > 0) {
        return mySpaces[0].id;
      }
      return HEALING78_SPACE_ID;
    }
    return mySpaces[0]?.id || '';
  }, [isLockedSpaceMode, lockedSpaceId, isHealing78Member, activeFilter, mySpaces]);

  const mentionCandidatesBySpace = useMemo(() => {
    const map = {};
    if (isHealing78Member) {
      map[HEALING78_SPACE_ID] = buildMentionCandidates({
        scopeKind: 'healing78',
        members,
        includeGroupAll: true,
        excludeUid: actorUid
      });
    }
    (mySpaces || []).forEach((sp) => {
      if (!sp?.id) return;
      map[String(sp.id)] = buildMentionCandidates({
        scopeKind: 'space',
        space: sp,
        includeGroupAll: true,
        excludeUid: actorUid
      });
    });
    return map;
  }, [isHealing78Member, members, mySpaces, actorUid]);

  const filteredMentionItems = useMemo(() => {
    return (mentionItems || []).filter((item) => {
      if (!item) return false;
      if (activeFilter === 'ALL') return true;
      if (activeFilter === 'healing78') {
        return item.spaceId === HEALING78_SPACE_ID;
      }
      if (activeFilter === 'mine') {
        return item.spaceId !== HEALING78_SPACE_ID;
      }
      if (activeFilter === 'space') {
        return (
          item.scopeKind === 'space' && item.spaceId !== HEALING78_SPACE_ID
        );
      }
      if (activeFilter === 'standalone') {
        return item.scopeKind === 'standalone';
      }
      return true;
    });
  }, [mentionItems, activeFilter]);

  const filteredUnreadMentionCount = useMemo(() => {
    if (activeFilter === 'ALL') return unreadMentionCount;
    const seenMs = lastMentionSeenAt
      ? Date.parse(String(lastMentionSeenAt)) || 0
      : 0;
    return filteredMentionItems.filter((it) => (it.sortMs || 0) > seenMs)
      .length;
  }, [
    activeFilter,
    unreadMentionCount,
    filteredMentionItems,
    lastMentionSeenAt
  ]);

  const handleCreatePostScoped = async (payload) => {
    if (!onCreatePost || !payload) return;
    const resolvedName = resolveAuthorNameForSpace(payload.spaceId);
    return onCreatePost({
      ...payload,
      authorName: resolvedName
    });
  };

  const handleAddReplyScoped = async (postId, replyPayload) => {
    if (!onAddPostReply || !replyPayload) return;
    const targetPost = (posts || []).find((p) => String(p.id) === String(postId));
    const resolvedName = targetPost?.spaceId
      ? resolveAuthorNameForSpace(targetPost.spaceId)
      : defaultAuthorName;
    return onAddPostReply(postId, {
      ...replyPayload,
      authorName: resolvedName
    });
  };

  const handleOpenAttachedMeeting = (attached) => {
    if (!attached?.id) return;
    if (attached.scopeKind === 'healing78') {
      if (onOpenMeetingDetail) {
        onOpenMeetingDetail(attached.id);
      } else {
        onNavigateTab?.('meetings', { id: attached.id });
      }
      return;
    }
    onOpenPrivateMeeting?.(attached.id, null, attached.spaceId || null);
  };

  const showToast = (msg) => {
    setInlineToast(msg);
    setTimeout(() => setInlineToast(''), 2200);
  };

  const handleToggleCreator = (preferredTab = null) => {
    if (!actorUid) {
      onNavigateTab?.('login');
      return;
    }
    setCreatorError('');
    if (preferredTab) {
      setCreatorTab(preferredTab);
      setShowCreatorPanel((prev) =>
        prev && creatorTab === preferredTab ? false : true
      );
      return;
    }
    if (!showCreatorPanel) {
      setCreatorTab(onCreateStandaloneMeeting ? 'meeting' : 'space');
      setShowCreatorPanel(true);
    } else {
      setShowCreatorPanel(false);
    }
  };

  const handleToggleNoticeBar = () => {
    setShowAllNotices((prev) => {
      const next = !prev;
      if (next && !expandedNoticeId && noticeList[0]?.id) {
        setExpandedNoticeId(noticeList[0].id);
      }
      return next;
    });
  };

  const handleCreateMeetingSubmit = async (e) => {
    e.preventDefault();
    const cleanTitle = meetingForm.title.trim();
    if (!cleanTitle) {
      setCreatorError('모임 제목을 입력해 주세요.');
      return;
    }
    if (!onCreateStandaloneMeeting) return;

    setCreatorError('');
    setCreatorSubmitting(true);
    try {
      await onCreateStandaloneMeeting({
        title: cleanTitle,
        dateOnly: meetingForm.dateOnly || getTodayDateString(),
        startTime: meetingForm.startTime || '19:00',
        placeDetail: meetingForm.placeDetail.trim(),
        location: meetingForm.placeDetail.trim()
      });
      setMeetingForm({
        title: '',
        dateOnly: getTodayDateString(),
        startTime: '19:00',
        placeDetail: ''
      });
      setShowCreatorPanel(false);
      showToast('일회성 번개가 생성되었습니다.');
    } catch (err) {
      setCreatorError(err?.message || '모임 생성에 실패했습니다.');
    } finally {
      setCreatorSubmitting(false);
    }
  };

  const cleanSpaceName = spaceForm.name.trim();
  const isSpaceNameValid =
    cleanSpaceName.length >= 1 && cleanSpaceName.length <= 30;

  const handleCreateSpaceSubmit = async (e) => {
    e.preventDefault();
    if (!isSpaceNameValid) {
      setCreatorError('모임 이름을 1~30자로 입력해 주세요.');
      return;
    }
    if (!onCreateSpace) return;

    setCreatorError('');
    setCreatorSubmitting(true);
    try {
      await onCreateSpace({
        name: cleanSpaceName,
        description: spaceForm.description.trim(),
        category: spaceForm.category || 'social',
        visibility: spaceForm.visibility || 'private',
        joinPolicy: spaceForm.joinPolicy || 'open'
      });
      setSpaceForm({
        name: '',
        description: '',
        category: 'social',
        visibility: 'private',
        joinPolicy: 'open'
      });
      setShowCreatorPanel(false);
      showToast('새 모임이 생성되었습니다.');
    } catch (err) {
      setCreatorError(err?.message || '모임 생성에 실패했습니다.');
    } finally {
      setCreatorSubmitting(false);
    }
  };

  const handleCopySpaceInvite = async (e, space) => {
    e.stopPropagation();
    if (!space?.id) return;
    const path = space.inviteToken
      ? `/s/${encodeURIComponent(space.id)}?invite=${encodeURIComponent(space.inviteToken)}`
      : `/s/${encodeURIComponent(space.id)}`;
    if (onShareUrl) {
      onShareUrl(path, space.name || '모임 초대');
      setCopiedSpaceId(space.id);
      setTimeout(() => setCopiedSpaceId(''), 2000);
      return;
    }
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(`${origin}${path}`);
        setCopiedSpaceId(space.id);
        setTimeout(() => setCopiedSpaceId(''), 2000);
      }
    } catch {
      // ignore clipboard failures
    }
  };

  const handleJoinPublic = async (space) => {
    if (!actorUid) {
      onNavigateTab?.('login');
      return;
    }
    if (!space?.id || !onJoinPublicSpace || busyDiscoveryId) return;
    setBusyDiscoveryId(space.id);
    try {
      await onJoinPublicSpace(space.id);
    } catch (err) {
      showToast(err?.message || '모임 가입에 실패했습니다.');
    } finally {
      setBusyDiscoveryId('');
    }
  };

  const handleRequestPublic = async (space) => {
    if (!actorUid) {
      onNavigateTab?.('login');
      return;
    }
    if (!space?.id || !onRequestJoinSpace || busyDiscoveryId) return;
    setBusyDiscoveryId(space.id);
    try {
      await onRequestJoinSpace(space.id, '');
      showToast('가입 신청을 보냈습니다.');
    } catch (err) {
      showToast(err?.message || '가입 신청에 실패했습니다.');
    } finally {
      setBusyDiscoveryId('');
    }
  };

  const handleCancelPendingJoin = async (spaceId) => {
    if (!actorUid || !onCancelJoinRequest || busyDiscoveryId) return;
    setBusyDiscoveryId(spaceId);
    try {
      await onCancelJoinRequest(spaceId);
      showToast('가입 신청을 취소했습니다.');
    } catch (err) {
      showToast(err?.message || '신청 취소에 실패했습니다.');
    } finally {
      setBusyDiscoveryId('');
    }
  };

  const handleStartCreateNotice = () => {
    setNoticeForm({ title: '', body: '' });
    setEditingNoticeId('new');
  };

  const handleStartEditNotice = (n) => {
    setNoticeForm({ title: n.title, body: n.body });
    setEditingNoticeId(n.id);
  };

  const handleSaveNotice = (e) => {
    e.preventDefault();
    if (!noticeForm.title.trim()) return;

    let nextNotices = [...noticeList];
    const today = new Date().toISOString().slice(0, 10);

    if (editingNoticeId === 'new') {
      const newId = `notice-${Date.now()}`;
      nextNotices = [
        {
          id: newId,
          title: noticeForm.title.trim(),
          body: noticeForm.body.trim(),
          date: today
        },
        ...nextNotices
      ];
      setExpandedNoticeId(newId);
    } else {
      nextNotices = nextNotices.map((n) =>
        n.id === editingNoticeId
          ? {
              ...n,
              title: noticeForm.title.trim(),
              body: noticeForm.body.trim(),
              date: today
            }
          : n
      );
    }

    if (onAdminUpdateConfig) {
      onAdminUpdateConfig({
        ...communityConfig,
        notices: nextNotices,
        noticeTitle: nextNotices[0]?.title || '',
        noticeBody: nextNotices[0]?.body || ''
      });
    }

    setEditingNoticeId(null);
    setNoticeForm({ title: '', body: '' });
  };

  const handleDeleteNotice = (idToDelete) => {
    const nextNotices = noticeList.filter((n) => n.id !== idToDelete);
    if (onAdminUpdateConfig) {
      onAdminUpdateConfig({
        ...communityConfig,
        notices: nextNotices,
        noticeTitle: nextNotices[0]?.title || '',
        noticeBody: nextNotices[0]?.body || ''
      });
    }
  };

  const showHealingSummary =
    isHealing78Member && !isLockedSpaceMode && activeFilter !== 'mine';

  const effectiveCreatorTab =
    creatorTab === 'space' && onCreateSpace
      ? 'space'
      : onCreateStandaloneMeeting
        ? 'meeting'
        : 'space';

  const filterChips = isHealing78Member
    ? [
        { key: 'ALL', label: '전체' },
        { key: 'healing78', label: '힐링78' },
        { key: 'mine', label: '내 모임' }
      ]
    : [
        { key: 'ALL', label: '전체' },
        { key: 'space', label: '공간' },
        { key: 'standalone', label: '번개' }
      ];

  const renderCreatorPanel = () => {
    if (!onCreateStandaloneMeeting && !onCreateSpace) return null;
    return (
      <div
        className="stack-gap highlight-section"
        style={{
          marginTop: '10px',
          padding: '12px',
          borderRadius: 'var(--radius-base, 6px)',
          border: '1px solid var(--color-border, #cbd5e1)'
        }}
      >
        {effectiveCreatorTab === 'meeting' && onCreateStandaloneMeeting && (
          <form onSubmit={handleCreateMeetingSubmit} className="stack-gap">
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="home-mtg-title">제목 *</label>
                <input
                  id="home-mtg-title"
                  type="text"
                  required
                  maxLength={100}
                  autoFocus
                  placeholder="번개 제목"
                  value={meetingForm.title}
                  onChange={(e) => {
                    setMeetingForm({ ...meetingForm, title: e.target.value });
                    setCreatorError('');
                  }}
                />
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: '8px'
                }}
              >
                <div className="form-field">
                  <label htmlFor="home-mtg-date">날짜</label>
                  <input
                    id="home-mtg-date"
                    type="date"
                    value={meetingForm.dateOnly}
                    onChange={(e) =>
                      setMeetingForm({ ...meetingForm, dateOnly: e.target.value })
                    }
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="home-mtg-time">시간</label>
                  <input
                    id="home-mtg-time"
                    type="time"
                    value={meetingForm.startTime}
                    onChange={(e) =>
                      setMeetingForm({ ...meetingForm, startTime: e.target.value })
                    }
                  />
                </div>
              </div>
              <div className="form-field">
                <label htmlFor="home-mtg-place">장소</label>
                <input
                  id="home-mtg-place"
                  type="text"
                  maxLength={100}
                  placeholder="장소 (선택)"
                  value={meetingForm.placeDetail}
                  onChange={(e) =>
                    setMeetingForm({
                      ...meetingForm,
                      placeDetail: e.target.value
                    })
                  }
                />
              </div>
            </div>
            {creatorError && (
              <div className="warning-banner" role="alert">
                {creatorError}
              </div>
            )}
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={creatorSubmitting}
                onClick={() => setShowCreatorPanel(false)}
              >
                취소
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={creatorSubmitting || !meetingForm.title.trim()}
              >
                {creatorSubmitting ? '생성 중...' : '만들기'}
              </button>
            </div>
          </form>
        )}

        {effectiveCreatorTab === 'space' && onCreateSpace && (
          <form onSubmit={handleCreateSpaceSubmit} className="stack-gap">
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="home-space-name">모임명 *</label>
                <input
                  id="home-space-name"
                  type="text"
                  required
                  maxLength={30}
                  autoFocus
                  placeholder="1~30자"
                  value={spaceForm.name}
                  onChange={(e) => {
                    setSpaceForm({ ...spaceForm, name: e.target.value });
                    setCreatorError('');
                  }}
                />
              </div>
              <div className="form-field">
                <label htmlFor="home-space-category">카테고리</label>
                <select
                  id="home-space-category"
                  value={spaceForm.category}
                  onChange={(e) =>
                    setSpaceForm({ ...spaceForm, category: e.target.value })
                  }
                >
                  {SPACE_CATEGORIES.map((cat) => (
                    <option key={cat.key} value={cat.key}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="home-space-desc">한 줄 소개</label>
              <input
                id="home-space-desc"
                type="text"
                maxLength={200}
                placeholder="모임 소개 (선택)"
                value={spaceForm.description}
                onChange={(e) =>
                  setSpaceForm({ ...spaceForm, description: e.target.value })
                }
              />
            </div>

            <div className="form-grid">
              <div className="form-field">
                <label>공개 범위</label>
                <div
                  className="ranking-segmented-bar"
                  role="group"
                  aria-label="공개 범위"
                >
                  <button
                    type="button"
                    className={`ranking-seg-btn ${
                      spaceForm.visibility === 'private' ? 'active' : ''
                    }`}
                    onClick={() =>
                      setSpaceForm({ ...spaceForm, visibility: 'private' })
                    }
                  >
                    비공개
                  </button>
                  <button
                    type="button"
                    className={`ranking-seg-btn ${
                      spaceForm.visibility === 'public' ? 'active' : ''
                    }`}
                    onClick={() =>
                      setSpaceForm({ ...spaceForm, visibility: 'public' })
                    }
                  >
                    공개
                  </button>
                </div>
              </div>

              <div className="form-field">
                <label>가입 방식</label>
                <div
                  className="ranking-segmented-bar"
                  role="group"
                  aria-label="가입 방식"
                >
                  <button
                    type="button"
                    className={`ranking-seg-btn ${
                      spaceForm.joinPolicy === 'open' ? 'active' : ''
                    }`}
                    onClick={() =>
                      setSpaceForm({ ...spaceForm, joinPolicy: 'open' })
                    }
                  >
                    바로 가입
                  </button>
                  <button
                    type="button"
                    className={`ranking-seg-btn ${
                      spaceForm.joinPolicy === 'approval' ? 'active' : ''
                    }`}
                    onClick={() =>
                      setSpaceForm({ ...spaceForm, joinPolicy: 'approval' })
                    }
                  >
                    방장 승인
                  </button>
                </div>
              </div>
            </div>

            {creatorError && (
              <div className="warning-banner" role="alert">
                {creatorError}
              </div>
            )}
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={creatorSubmitting}
                onClick={() => setShowCreatorPanel(false)}
              >
                취소
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={creatorSubmitting || !isSpaceNameValid}
              >
                {creatorSubmitting ? '생성 중...' : '만들기'}
              </button>
            </div>
          </form>
        )}
      </div>
    );
  };

  return (
    <div className="list-container home-page-container">
      {/* 1. Clean Home 2-Tab Bar ('메세지' | '모임') + Filter & Single Create Action */}
      <section className="list-section home-header-bar">
        <div
          className="ranking-segmented-bar home-segmented-bar"
          role="tablist"
          aria-label="홈 화면 전환"
        >
          <button
            type="button"
            role="tab"
            aria-selected={homeTab === 'messages'}
            className={`ranking-seg-btn ${
              homeTab === 'messages' ? 'active' : ''
            }`}
            onClick={() => {
              setHomeTab('messages');
              setShowCreatorPanel(false);
            }}
          >
            메세지
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={homeTab === 'meetings'}
            className={`ranking-seg-btn ${
              homeTab === 'meetings' ? 'active' : ''
            }`}
            onClick={() => {
              setHomeTab('meetings');
              setShowCreatorPanel(false);
            }}
          >
            모임
          </button>
        </div>

        {homeTab === 'messages' &&
          !isLockedSpaceMode &&
          (isHealing78Member
            ? mySpaces.length > 0
            : mySpaces.length > 0 || myPrivateMeetings.length > 0) && (
            <div className="home-scope-row">
              <div
                className="home-underline-tabs"
                role="tablist"
                aria-label="공간 필터"
              >
                {filterChips.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    role="tab"
                    aria-selected={activeFilter === chip.key}
                    className={`home-underline-tab ${
                      activeFilter === chip.key ? 'active' : ''
                    }`}
                    onClick={() => setFeedFilter(chip.key)}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>
          )}

        {inlineToast && (
          <div className="success-banner" role="status" style={{ marginTop: '4px' }}>
            {inlineToast}
          </div>
        )}

        {homeTab === 'messages' && showCreatorPanel && renderCreatorPanel()}
      </section>

      {/* TAB 1: 메세지 (1-line notice bar + timeline + floating composer) */}
      {homeTab === 'messages' && (
        <section className="list-section stack-gap home-messages-section">
          {showHealingSummary && noticeList.length > 0 && (
            <div className="home-notice-wrap">
              <div
                role="button"
                tabIndex={0}
                className="home-notice-bar"
                aria-expanded={showAllNotices}
                onClick={handleToggleNoticeBar}
                onKeyDown={(e) => e.key === 'Enter' && handleToggleNoticeBar()}
              >
                <span className="home-notice-badge">공지</span>
                <span className="home-notice-title">
                  {noticeList[0]?.title || '공지사항'}
                </span>
                {noticeList.length > 1 && (
                  <span className="sub-meta" style={{ flexShrink: 0 }}>
                    +{noticeList.length - 1}
                  </span>
                )}
                <span className="home-notice-chevron" aria-hidden="true">
                  {showAllNotices ? '▲' : '▼'}
                </span>
              </div>

              {showAllNotices && (
                <div className="home-notice-drawer">
                  {isLeader && editingNoticeId !== 'new' && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '6px' }}>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={handleStartCreateNotice}
                      >
                        + 공지 작성
                      </button>
                    </div>
                  )}

                  {isLeader && editingNoticeId && (
                    <form
                      onSubmit={handleSaveNotice}
                      className="stack-gap"
                      style={{
                        marginBottom: '12px',
                        padding: '12px',
                        background: 'var(--color-surface, #ffffff)',
                        borderRadius: 'var(--radius-base, 6px)',
                        border: '1px solid var(--color-border, #cbd5e1)'
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: '0.8125rem' }}>
                        {editingNoticeId === 'new' ? '새 공지사항 등록' : '공지사항 수정'}
                      </div>
                      <div className="form-field">
                        <input
                          type="text"
                          placeholder="공지 제목"
                          required
                          value={noticeForm.title}
                          onChange={(e) =>
                            setNoticeForm({ ...noticeForm, title: e.target.value })
                          }
                        />
                      </div>
                      <div className="form-field">
                        <textarea
                          rows={4}
                          placeholder="공지 내용..."
                          required
                          value={noticeForm.body}
                          onChange={(e) =>
                            setNoticeForm({ ...noticeForm, body: e.target.value })
                          }
                        />
                      </div>
                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => setEditingNoticeId(null)}
                        >
                          취소
                        </button>
                        <button type="submit" className="btn btn-primary btn-sm">
                          저장
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="divider-list">
                    {noticeList.map((n) => {
                      const isExpanded = expandedNoticeId === n.id;
                      return (
                        <div
                          key={n.id}
                          className="list-item-row"
                          style={{
                            flexDirection: 'column',
                            alignItems: 'stretch',
                            padding: '10px 0',
                            borderBottom: '1px solid var(--color-divider, #e2e8f0)'
                          }}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() =>
                              setExpandedNoticeId(isExpanded ? null : n.id)
                            }
                            onKeyDown={(e) =>
                              e.key === 'Enter' &&
                              setExpandedNoticeId(isExpanded ? null : n.id)
                            }
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '8px',
                              cursor: 'pointer',
                              userSelect: 'none'
                            }}
                          >
                            <strong
                              style={{
                                fontSize: '0.875rem',
                                color: 'var(--color-text, #0f172a)'
                              }}
                            >
                              {n.title}
                            </strong>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                flexShrink: 0
                              }}
                            >
                              {n.date && (
                                <span className="muted-text" style={{ fontSize: '0.6875rem' }}>
                                  {n.date}
                                </span>
                              )}
                              <span
                                style={{
                                  fontSize: '0.6875rem',
                                  color: 'var(--color-text-muted, #64748b)'
                                }}
                              >
                                {isExpanded ? '▲' : '▼'}
                              </span>
                            </div>
                          </div>

                          {isExpanded && (
                            <div
                              style={{
                                marginTop: '8px',
                                padding: '10px 12px',
                                background: 'var(--color-surface, #ffffff)',
                                borderRadius: 'var(--radius-base, 6px)',
                                border: '1px solid var(--color-divider, #e2e8f0)',
                                lineHeight: 1.6,
                                fontSize: '0.8438rem',
                                whiteSpace: 'pre-line',
                                color: 'var(--color-text, #0f172a)'
                              }}
                            >
                              <div>{n.body}</div>

                              {isLeader && (
                                <div
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'flex-end',
                                    gap: '6px',
                                    marginTop: '8px',
                                    borderTop:
                                      '1px dashed var(--color-divider, #e2e8f0)',
                                    paddingTop: '6px'
                                  }}
                                >
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    style={{ fontSize: '0.6875rem', padding: '2px 8px' }}
                                    onClick={() => handleStartEditNotice(n)}
                                  >
                                    수정
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-outline btn-sm"
                                    style={{
                                      fontSize: '0.6875rem',
                                      padding: '2px 8px',
                                      color: isArmed(`delete-notice:${n.id}`)
                                        ? 'var(--color-primary, #1e293b)'
                                        : 'var(--color-text, #0f172a)'
                                    }}
                                    onClick={() =>
                                      runArmed(`delete-notice:${n.id}`, () =>
                                        handleDeleteNotice(n.id)
                                      )
                                    }
                                  >
                                    {isArmed(`delete-notice:${n.id}`)
                                      ? '삭제 확인'
                                      : '삭제'}
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <TweetFeed
            posts={filteredPosts}
            activityItems={streamActivityItems}
            activityLogItems={activityLogItems}
            mentionItems={filteredMentionItems}
            unreadMentionCount={filteredUnreadMentionCount}
            lastMentionSeenAt={lastMentionSeenAt}
            mentionCandidatesBySpace={mentionCandidatesBySpace}
            defaultMentionCandidates={
              mentionCandidatesBySpace[defaultComposerSpaceId] || []
            }
            openMentionsNonce={openMentionsNonce}
            canonicalUid={actorUid}
            authorName={defaultAuthorName}
            userUids={userUids}
            adminSpaceIds={adminSpaceIds}
            spaceNamesMap={spaceNamesMap}
            communityConfig={communityConfig}
            focusPostIntent={focusPostIntent}
            showCategoryBar={true}
            showSpaceBadge={!isLockedSpaceMode && activeFilter === 'ALL'}
            onToggleLike={onTogglePostLike}
            onTogglePin={onTogglePostPin}
            onDeletePost={onDeletePost}
            onDeleteActivityEvent={onDeleteActivityEvent}
            onRepost={handleCreatePostScoped}
            onAddReply={handleAddReplyScoped}
            onDeleteReply={onDeletePostReply}
            onToggleReplyLike={onToggleReplyLike}
            onOpenMeeting={handleOpenAttachedMeeting}
            onOpenActivityTarget={onOpenActivityTarget}
            onMarkMentionsSeen={onMarkMentionsSeen}
            onSelectMentionMember={onSelectMentionMember}
            emptyText={
              !isHealing78Member && mySpaces.length === 0
                ? '참여 중인 공간이 없습니다.'
                : '메세지가 없습니다.'
            }
          />

          {actorUid && targetSpaces.length > 0 && onCreatePost && (
            <FloatingTweetComposer
              canonicalUid={actorUid}
              authorName={defaultAuthorName}
              targetSpaces={targetSpaces}
              defaultSpaceId={defaultComposerSpaceId}
              attachableMeetings={attachableMeetings}
              communityConfig={communityConfig}
              mentionCandidatesBySpace={mentionCandidatesBySpace}
              defaultMentionCandidates={
                mentionCandidatesBySpace[defaultComposerSpaceId] || []
              }
              placeholder="메세지를 남겨보세요 (#해시태그 · @멘션)"
              closeNonce={(openMentionsNonce || 0) + (focusPostIntent?.nonce || 0)}
              onCreatePost={handleCreatePostScoped}
            />
          )}
        </section>
      )}

      {/* TAB 2: 모임 (Community Hub: Intro + My Communities + Discover & Join) */}
      {homeTab === 'meetings' && (
        <>
          <section className="list-section home-community-intro">
            <p className="home-community-intro-text">
              관심사나 친구별로 우리만의 모임을 만들거나, 공개된 모임을 발견해 함께해 보세요.
            </p>
            {(onCreateSpace || onCreateStandaloneMeeting) && (
              <div className="home-community-actions">
                {onCreateSpace && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleToggleCreator('space')}
                  >
                    {showCreatorPanel && effectiveCreatorTab === 'space'
                      ? '닫기'
                      : '+ 새 모임 만들기'}
                  </button>
                )}
                {onCreateStandaloneMeeting && (
                  <button
                    type="button"
                    className={`btn btn-sm ${
                      showCreatorPanel && effectiveCreatorTab === 'meeting'
                        ? 'btn-primary'
                        : 'btn-outline'
                    }`}
                    onClick={() => handleToggleCreator('meeting')}
                  >
                    {showCreatorPanel && effectiveCreatorTab === 'meeting'
                      ? '닫기'
                      : '일회성 번개'}
                  </button>
                )}
              </div>
            )}
            {showCreatorPanel && renderCreatorPanel()}
          </section>

          <section className="list-section">
            <div className="section-title-row">
              <h2>
                내 모임 ({(isHealing78Member ? 1 : 0) + mySpaces.length})
              </h2>
              {!actorUid && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => onNavigateTab?.('login')}
                >
                  로그인
                </button>
              )}
            </div>

            {!isHealing78Member && mySpaces.length === 0 ? (
              <p className="muted-text">
                아직 참여 중인 모임이 없습니다. 아래에서 새 모임을 만들거나 가입해 보세요.
              </p>
            ) : (
              <div className="divider-list">
                {isHealing78Member && (
                  <div
                    role="button"
                    tabIndex={0}
                    className="list-item-row community-space-row"
                    onClick={() => setHomeTab('messages')}
                    onKeyDown={(e) => e.key === 'Enter' && setHomeTab('messages')}
                  >
                    <div className="community-row-main">
                      <div className="community-row-top">
                        <strong className="community-row-title">힐링78</strong>
                        <span className="community-tag">기본 커뮤니티</span>
                        <span className="sub-meta">{members.length}명</span>
                      </div>
                    </div>
                  </div>
                )}

                {mySpaces.map((sp) => {
                  const memberCount = Array.isArray(sp.memberUids)
                    ? sp.memberUids.length
                    : Math.max(1, Object.keys(sp.memberProfiles || {}).length);
                  const catLabel = getSpaceCategoryLabel(sp.category);
                  const visLabel = sp.visibility === 'public' ? '공개' : '비공개';
                  const isAdmin = canManageSpace(actorUid, sp);
                  const pendingCount = isAdmin
                    ? getSpaceJoinRequestsList(sp).length
                    : 0;

                  return (
                    <div
                      key={sp.id}
                      role="button"
                      tabIndex={0}
                      className="list-item-row community-space-row"
                      onClick={() => onOpenSpace?.(sp.id)}
                      onKeyDown={(e) => e.key === 'Enter' && onOpenSpace?.(sp.id)}
                    >
                      <div className="community-row-main">
                        <div className="community-row-top">
                          <strong className="community-row-title">
                            {sp.name || '모임'}
                          </strong>
                          {catLabel && (
                            <span className="community-tag">{catLabel}</span>
                          )}
                          <span className="community-tag">{visLabel}</span>
                          <span className="sub-meta">{memberCount}명</span>
                          {pendingCount > 0 && (
                            <span className="community-pending-tag">
                              요청 {pendingCount}
                            </span>
                          )}
                        </div>
                        {sp.description && (
                          <div className="community-row-desc">
                            {sp.description}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ flexShrink: 0 }}
                        onClick={(e) => handleCopySpaceInvite(e, sp)}
                      >
                        {copiedSpaceId === sp.id ? '복사됨' : '초대'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="list-section stack-gap">
            <div className="section-title-row">
              <h2>모임 발견</h2>
              <span className="sub-meta">
                {discoverableSpaces.length + (showDiscoverableCommunity ? 1 : 0)}개
              </span>
            </div>

            <input
              type="text"
              className="search-input"
              placeholder="모임 이름·소개 검색"
              aria-label="공개 모임 검색"
              value={discoverSearch}
              onChange={(e) => setDiscoverSearch(e.target.value)}
            />

            <div
              className="community-category-bar"
              role="tablist"
              aria-label="모임 카테고리 필터"
            >
              <button
                type="button"
                role="tab"
                aria-selected={discoverCategory === 'ALL'}
                className={`home-feed-filter-chip ${
                  discoverCategory === 'ALL' ? 'active' : ''
                }`}
                onClick={() => setDiscoverCategory('ALL')}
              >
                전체
              </button>
              {SPACE_CATEGORIES.map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  role="tab"
                  aria-selected={discoverCategory === cat.key}
                  className={`home-feed-filter-chip ${
                    discoverCategory === cat.key ? 'active' : ''
                  }`}
                  onClick={() => setDiscoverCategory(cat.key)}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {displayedDiscoverableSpaces.length === 0 && !showDiscoverableCommunity ? (
              <div style={{ padding: '12px 0' }}>
                <p className="muted-text" style={{ margin: 0 }}>
                  {discoverSearch.trim() || discoverCategory !== 'ALL'
                    ? '조건에 맞는 공개 모임이 없습니다.'
                    : '아직 공개된 모임이 없습니다.'}
                </p>
              </div>
            ) : (
              <div className="divider-list">
                {showDiscoverableCommunity && discoverableCommunity && (
                  <div className="list-item-row community-discover-row">
                    <div className="community-row-main">
                      <div className="community-row-top">
                        <strong className="community-row-title">
                          {discoverableCommunity.name}
                        </strong>
                        {getSpaceCategoryLabel(discoverableCommunity.category) && (
                          <span className="community-tag">
                            {getSpaceCategoryLabel(discoverableCommunity.category)}
                          </span>
                        )}
                        <span className="community-tag">
                          {discoverableCommunity.joinPolicy === 'open'
                            ? '바로 가입'
                            : '승인제'}
                        </span>
                      </div>
                      {discoverableCommunity.description && (
                        <div className="community-row-desc">
                          {discoverableCommunity.description}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ flexShrink: 0 }}
                      onClick={() => onNavigateTab?.('login')}
                    >
                      {discoverableCommunity.joinPolicy === 'open'
                        ? '가입하기'
                        : '가입 신청'}
                    </button>
                  </div>
                )}

                {displayedDiscoverableSpaces.map((sp) => {
                  const memberCount = Array.isArray(sp.memberUids)
                    ? sp.memberUids.length
                    : Math.max(1, Object.keys(sp.memberProfiles || {}).length);
                  const catLabel = getSpaceCategoryLabel(sp.category);
                  const isApproval = sp.joinPolicy === 'approval';
                  const isPending = actorUid
                    ? hasPendingSpaceJoinRequest(actorUid, sp)
                    : false;
                  const isBusy = busyDiscoveryId === sp.id;
                  const armKey = `cancel-join:${sp.id}`;

                  return (
                    <div key={sp.id} className="list-item-row community-discover-row">
                      <div className="community-row-main">
                        <div className="community-row-top">
                          <strong className="community-row-title">
                            {sp.name || '모임'}
                          </strong>
                          {catLabel && (
                            <span className="community-tag">{catLabel}</span>
                          )}
                          <span className="sub-meta">{memberCount}명</span>
                          {isApproval && (
                            <span className="community-tag">승인제</span>
                          )}
                        </div>
                        {sp.description && (
                          <div className="community-row-desc">
                            {sp.description}
                          </div>
                        )}
                      </div>

                      {!actorUid ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ flexShrink: 0 }}
                          onClick={() => onNavigateTab?.('login')}
                        >
                          가입하기
                        </button>
                      ) : isPending ? (
                        <button
                          type="button"
                          className={`btn btn-sm ${
                            isArmed(armKey) ? 'btn-primary' : 'btn-outline'
                          }`}
                          style={{ flexShrink: 0 }}
                          disabled={isBusy}
                          onClick={() =>
                            runArmed(armKey, () => handleCancelPendingJoin(sp.id))
                          }
                        >
                          {isArmed(armKey) ? '취소 확인' : '승인 대기'}
                        </button>
                      ) : isApproval ? (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ flexShrink: 0 }}
                          disabled={isBusy}
                          onClick={() => handleRequestPublic(sp)}
                        >
                          {isBusy ? '신청 중...' : '가입 신청'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ flexShrink: 0 }}
                          disabled={isBusy}
                          onClick={() => handleJoinPublic(sp)}
                        >
                          {isBusy ? '가입 중...' : '가입하기'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {displayedDiscoverableSpaces.length < discoverableSpaces.length && (
              <div ref={discoverSentinelRef} className="infinite-scroll-sentinel">
                공개 모임 더 불러오는 중...
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
