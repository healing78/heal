import React, { useEffect, useMemo, useState } from 'react';
import {
  canCreateMeeting,
  formatMemberNickname,
  isAdminRole,
  isAdminUser,
  ROLE_META
} from '../core/communityRules';
import {
  formatScheduleDetailText,
  getTodayDateString
} from '../core/routeMeta';
import {
  canManageSpace,
  canViewHealing78Meeting,
  HEALING78_SPACE_ID,
  isHealing78SecretMeeting
} from '../core/spaceRules';
import TweetComposer from '../components/feed/TweetComposer';
import TweetFeed from '../components/feed/TweetFeed';
import { isPastMeeting } from './MeetingsPage';
import { useArmedAction } from '../utils/useArmedAction';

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
  myPrivateMeetings = [],
  posts = [],
  onOpenSpace,
  onOpenPrivateMeeting,
  onCreateSpace,
  onCreateStandaloneMeeting,
  onCreatePost,
  onDeletePost,
  onTogglePostLike,
  onTogglePostPin,
  onAddPostReply,
  onDeletePostReply,
  onToggleReplyLike,
  onNavigateMyHub
}) {
  const [copied, setCopied] = useState(false);
  const { isArmed, runArmed } = useArmedAction();

  // Unified hub filter & inline quick-create states
  const [feedFilter, setFeedFilter] = useState('ALL');
  const [creatorMode, setCreatorMode] = useState(null); // null | 'meeting' | 'space'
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
    description: ''
  });

  // Notice accordion & leader editing states (collapsed by default so feed sits higher)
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

  const [expandedNoticeId, setExpandedNoticeId] = useState(null);
  const [editingNoticeId, setEditingNoticeId] = useState(null);
  const [noticeForm, setNoticeForm] = useState({ title: '', body: '' });

  useEffect(() => {
    setFeedFilter('ALL');
  }, [isHealing78Member]);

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

  const hasUserUid = (uid) => Boolean(uid && userUids.has(uid));

  const todayStr = getTodayDateString();
  const adminUser =
    isHealing78Member &&
    (isAdminRole(currentUser?.role) ||
      isAdminUser(currentUser, communityConfig));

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

  // Healing78 active members & rank stats (only evaluated for Healing78 members)
  const activeMembers = useMemo(() => {
    if (!isHealing78Member) return [];
    return (members || []).filter(
      (m) => !['OnLeave', 'Wanderer', 'Expelled', 'Withdrawn'].includes(m.role)
    );
  }, [isHealing78Member, members]);

  const sortedMembers = useMemo(
    () => [...activeMembers].sort((a, b) => b.totalScore - a.totalScore),
    [activeMembers]
  );

  const myRank =
    isHealing78Member && currentUser
      ? sortedMembers.findIndex((m) => m.uid === currentUser.uid) + 1 || '-'
      : '-';
  const top5Members = sortedMembers.slice(0, 5);

  const visibleHealingMeetings = useMemo(() => {
    if (!isHealing78Member) return [];
    return (meetings || []).filter((m) =>
      canViewHealing78Meeting(m, currentUser, communityConfig)
    );
  }, [isHealing78Member, meetings, currentUser, communityConfig]);

  // Unified Open Lounges (top 5)
  const unifiedOpenLounges = useMemo(() => {
    const entries = [];

    if (isHealing78Member && activeFilter !== 'mine') {
      visibleHealingMeetings.forEach((m) => {
        if (m.requestAttendance === false) return;
        const applicants = m.applicants || [];
        const confirmed = m.confirmedParticipants || [];
        const isAttendee =
          applicants.some((u) => userUids.has(u)) ||
          confirmed.some((u) => userUids.has(u)) ||
          hasUserUid(m.hostUid) ||
          hasUserUid(m.treasurerUid);

        if (!adminUser && !isAttendee) return;

        entries.push({
          key: `healing78:${m.id}`,
          sourceKind: 'healing78',
          sourceTag: isHealing78SecretMeeting(m) ? '비밀' : '힐링78',
          isAttendee,
          meeting: m
        });
      });
    }

    const includePrivate = isHealing78Member
      ? activeFilter !== 'healing78'
      : true;

    if (includePrivate) {
      (myPrivateMeetings || []).forEach((m) => {
        if (!m || m.requestAttendance === false) return;
        const isSpaceMtg = m.scopeType === 'space' || Boolean(m.spaceId);
        if (!isHealing78Member) {
          if (activeFilter === 'space' && !isSpaceMtg) return;
          if (activeFilter === 'standalone' && isSpaceMtg) return;
        }
        const applicants = m.applicants || [];
        const confirmed = m.confirmedParticipants || [];
        const isAttendee =
          applicants.some((u) => userUids.has(u)) ||
          confirmed.some((u) => userUids.has(u)) ||
          hasUserUid(m.hostUid) ||
          hasUserUid(m.treasurerUid);

        entries.push({
          key: `private:${m.id}`,
          sourceKind: isSpaceMtg ? 'space' : 'standalone',
          sourceTag: isSpaceMtg
            ? spaceNamesMap[m.spaceId] || '공간'
            : '번개',
          isAttendee,
          meeting: m
        });
      });
    }

    return entries.sort((a, b) => {
      const da = String(a.meeting.dateOnly || a.meeting.date || '');
      const db = String(b.meeting.dateOnly || b.meeting.date || '');
      const dateCmp = db.localeCompare(da);
      if (dateCmp !== 0) return dateCmp;
      return String(b.meeting.createdAt || '').localeCompare(
        String(a.meeting.createdAt || '')
      );
    });
  }, [
    isHealing78Member,
    activeFilter,
    visibleHealingMeetings,
    myPrivateMeetings,
    adminUser,
    userUids,
    spaceNamesMap
  ]);

  const displayedLoungeMeetings = unifiedOpenLounges.slice(0, 5);

  // Unified Upcoming Schedules (earliest first)
  const unifiedUpcoming = useMemo(() => {
    const entries = [];

    if (isHealing78Member && activeFilter !== 'mine') {
      visibleHealingMeetings.forEach((m) => {
        if (isPastMeeting(m, todayStr)) return;
        entries.push({
          key: `healing78:${m.id}`,
          sourceKind: 'healing78',
          sourceTag: isHealing78SecretMeeting(m) ? '비밀' : '힐링78',
          meeting: m
        });
      });
    }

    const includePrivate = isHealing78Member
      ? activeFilter !== 'healing78'
      : true;

    if (includePrivate) {
      (myPrivateMeetings || []).forEach((m) => {
        if (!m || isPastMeeting(m, todayStr)) return;
        const isSpaceMtg = m.scopeType === 'space' || Boolean(m.spaceId);
        if (!isHealing78Member) {
          if (activeFilter === 'space' && !isSpaceMtg) return;
          if (activeFilter === 'standalone' && isSpaceMtg) return;
        }
        entries.push({
          key: `private:${m.id}`,
          sourceKind: isSpaceMtg ? 'space' : 'standalone',
          sourceTag: isSpaceMtg
            ? spaceNamesMap[m.spaceId] || '공간'
            : '번개',
          meeting: m
        });
      });
    }

    return entries.sort((a, b) =>
      String(a.meeting.dateOnly || a.meeting.date || '').localeCompare(
        String(b.meeting.dateOnly || b.meeting.date || '')
      )
    );
  }, [
    isHealing78Member,
    activeFilter,
    visibleHealingMeetings,
    myPrivateMeetings,
    todayStr,
    spaceNamesMap
  ]);

  // Community Twitter Timeline props & filtered posts
  const targetSpaces = useMemo(() => {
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
  }, [isHealing78Member, mySpaces, actorUid]);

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
  }, [adminUser, mySpaces, actorUid]);

  const accessibleSpaceIdsSet = useMemo(() => {
    const set = new Set();
    if (isHealing78Member) set.add(HEALING78_SPACE_ID);
    (mySpaces || []).forEach((sp) => {
      if (sp?.id) set.add(sp.id);
    });
    return set;
  }, [isHealing78Member, mySpaces]);

  const filteredPosts = useMemo(() => {
    return (posts || []).filter((p) => {
      if (!p || !accessibleSpaceIdsSet.has(p.spaceId)) return false;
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
  }, [posts, accessibleSpaceIdsSet, isHealing78Member, activeFilter]);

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

  const defaultComposerSpaceId = useMemo(() => {
    if (isHealing78Member) {
      if (activeFilter === 'mine' && mySpaces.length > 0) {
        return mySpaces[0].id;
      }
      return HEALING78_SPACE_ID;
    }
    return mySpaces[0]?.id || '';
  }, [isHealing78Member, activeFilter, mySpaces]);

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

  const myNickname = currentUser ? formatMemberNickname(currentUser) : '';
  const hostEligible = currentUser ? canCreateMeeting(currentUser) : false;

  const showToast = (msg) => {
    setInlineToast(msg);
    setTimeout(() => setInlineToast(''), 2200);
  };

  const handleToggleCreator = (mode) => {
    if (!actorUid) {
      onNavigateTab?.('login');
      return;
    }
    setCreatorError('');
    setCreatorMode((prev) => (prev === mode ? null : mode));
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
      setCreatorMode(null);
      showToast('일회성 모임이 생성되었습니다.');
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
      setCreatorError('공간 이름을 1~30자로 입력해 주세요.');
      return;
    }
    if (!onCreateSpace) return;

    setCreatorError('');
    setCreatorSubmitting(true);
    try {
      await onCreateSpace({
        name: cleanSpaceName,
        description: spaceForm.description.trim()
      });
      setSpaceForm({ name: '', description: '' });
      setCreatorMode(null);
      showToast('새 공간이 생성되었습니다.');
    } catch (err) {
      setCreatorError(err?.message || '공간 생성에 실패했습니다.');
    } finally {
      setCreatorSubmitting(false);
    }
  };

  const handleCopyNickname = async () => {
    if (!myNickname) return;
    try {
      await navigator.clipboard.writeText(myNickname);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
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

  const showHealingSummary = isHealing78Member && activeFilter !== 'mine';
  const externalDisplayName =
    globalUser?.displayName ||
    currentUser?.displayName ||
    currentUser?.realName ||
    '내 프로필';
  const hasBankAccount = Boolean(
    (globalUser?.bankAccount || currentUser?.bankAccount || '').trim()
  );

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

  return (
    <div className="list-container">
      {/* 1. My Spaces Strip, Quick Create & Unified Feed Filter Chips */}
      <section className="list-section home-spaces-section">
        <div className="home-space-strip">
          {isHealing78Member && (
            <button
              type="button"
              className={`home-space-chip ${
                activeFilter === 'healing78' || activeFilter === 'ALL'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                setFeedFilter((prev) =>
                  prev === 'healing78' ? 'ALL' : 'healing78'
                )
              }
            >
              Healing78
            </button>
          )}
          {(mySpaces || []).map((space) => (
            <button
              key={space.id}
              type="button"
              className="home-space-chip"
              onClick={() => onOpenSpace?.(space.id)}
            >
              {space.name}
            </button>
          ))}
          <button
            type="button"
            className={`home-space-chip ${
              creatorMode === 'space' ? 'active' : ''
            }`}
            onClick={() => handleToggleCreator('space')}
          >
            + 새 공간
          </button>
        </div>

        <div className="home-quick-actions">
          {onCreateStandaloneMeeting && (
            <button
              type="button"
              className={`btn btn-sm ${
                creatorMode === 'meeting' ? 'btn-primary' : 'btn-outline'
              }`}
              onClick={() => handleToggleCreator('meeting')}
            >
              {creatorMode === 'meeting' ? '닫기' : '+ 일회성 모임'}
            </button>
          )}
          {onCreateSpace && (
            <button
              type="button"
              className={`btn btn-sm ${
                creatorMode === 'space' ? 'btn-primary' : 'btn-outline'
              }`}
              onClick={() => handleToggleCreator('space')}
            >
              {creatorMode === 'space' ? '닫기' : '+ 새 공간'}
            </button>
          )}
          {onNavigateMyHub && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={onNavigateMyHub}
            >
              내 모임
            </button>
          )}
        </div>

        {inlineToast && (
          <div className="success-banner" role="status" style={{ marginTop: '8px' }}>
            {inlineToast}
          </div>
        )}

        {creatorMode === 'meeting' && (
          <form
            onSubmit={handleCreateMeetingSubmit}
            className="stack-gap highlight-section"
            style={{
              marginTop: '10px',
              padding: '12px',
              borderRadius: 'var(--radius-base, 6px)'
            }}
          >
            <h3>새 일회성 모임</h3>
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="home-mtg-title">제목 *</label>
                <input
                  id="home-mtg-title"
                  type="text"
                  required
                  maxLength={100}
                  autoFocus
                  placeholder="모임 제목"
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
                onClick={() => setCreatorMode(null)}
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

        {creatorMode === 'space' && (
          <form
            onSubmit={handleCreateSpaceSubmit}
            className="stack-gap highlight-section"
            style={{
              marginTop: '10px',
              padding: '12px',
              borderRadius: 'var(--radius-base, 6px)'
            }}
          >
            <h3>새 공간 만들기</h3>
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="home-space-name">공간명 *</label>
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
                <label htmlFor="home-space-desc">설명</label>
                <input
                  id="home-space-desc"
                  type="text"
                  maxLength={200}
                  placeholder="설명 (선택)"
                  value={spaceForm.description}
                  onChange={(e) =>
                    setSpaceForm({ ...spaceForm, description: e.target.value })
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
                onClick={() => setCreatorMode(null)}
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

        <div className="home-feed-filter-bar">
          {filterChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              className={`home-feed-filter-chip ${
                activeFilter === chip.key ? 'active' : ''
              }`}
              onClick={() => setFeedFilter(chip.key)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </section>

      {/* 2. Unified Open Lounges (top 5) */}
      {unifiedOpenLounges.length > 0 && (
        <section className="list-section open-lounge-section">
          <div
            className="section-title-row"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
              <h2>
                {isHealing78Member && activeFilter !== 'mine'
                  ? '벙대기실'
                  : '모임 대기실'}{' '}
                ({unifiedOpenLounges.length})
              </h2>
              <span className="sub-meta">
                최신 {displayedLoungeMeetings.length}개
              </span>
            </div>
            {isHealing78Member && activeFilter !== 'mine' ? (
              <button
                type="button"
                className="btn-link"
                onClick={() =>
                  onNavigateTab && onNavigateTab('profile', { subTab: 'report' })
                }
              >
                전체보기
              </button>
            ) : (
              onNavigateMyHub && (
                <button
                  type="button"
                  className="btn-link"
                  onClick={onNavigateMyHub}
                >
                  전체보기
                </button>
              )
            )}
          </div>

          <div className="divider-list lounge-divider-list">
            {displayedLoungeMeetings.map((entry) => {
              const m = entry.meeting;
              const formattedLine = formatScheduleDetailText(m);
              const handleOpenLounge = () => {
                if (entry.sourceKind === 'healing78') {
                  if (onOpenMeetingDetail) {
                    onOpenMeetingDetail(m.id, 'lounge');
                  } else {
                    onNavigateTab?.('meetings', { id: m.id, subView: 'lounge' });
                  }
                } else {
                  onOpenPrivateMeeting?.(m.id, 'lounge', m.spaceId || null);
                }
              };

              return (
                <div
                  key={entry.key}
                  role="button"
                  tabIndex={0}
                  className="list-item-row open-lounge-item-row"
                  onClick={handleOpenLounge}
                  onKeyDown={(e) => e.key === 'Enter' && handleOpenLounge()}
                >
                  <div className="schedule-bullet-indicator" aria-hidden="true">
                    <span className="schedule-bullet-square" />
                    <span className="schedule-bullet-emoji">📅</span>
                  </div>
                  <span className="meeting-source-tag">{entry.sourceTag}</span>
                  <strong
                    className="open-lounge-item-title"
                    style={{ color: 'var(--color-text, #0f172a)' }}
                  >
                    {formattedLine}
                  </strong>
                  <div className="open-lounge-badge-group">
                    {m.status === 'settled' && (
                      <span
                        className="status-pill settled"
                        style={{ fontSize: '11px', padding: '2px 6px' }}
                      >
                        마감
                      </span>
                    )}
                    {m.status !== 'settled' && entry.isAttendee && (
                      <span className="lounge-attend-badge">참석 중</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. Unified Upcoming Schedules */}
      <section className="list-section schedule-list-section">
        <div className="section-title-row">
          <h2>진행 예정 일정 ({unifiedUpcoming.length})</h2>
          {isHealing78Member && activeFilter !== 'mine' ? (
            <button
              type="button"
              className="btn-link"
              onClick={() => onNavigateTab?.('meetings')}
            >
              전체보기
            </button>
          ) : (
            onNavigateMyHub && (
              <button
                type="button"
                className="btn-link"
                onClick={onNavigateMyHub}
              >
                전체보기
              </button>
            )
          )}
        </div>

        {unifiedUpcoming.length === 0 ? (
          <p className="muted-text">현재 예정된 일정이 없습니다.</p>
        ) : (
          <div className="divider-list">
            {unifiedUpcoming.map((entry) => {
              const m = entry.meeting;
              const formattedLine = formatScheduleDetailText(m);
              const handleOpenSchedule = () => {
                if (entry.sourceKind === 'healing78') {
                  if (onOpenMeetingDetail) {
                    onOpenMeetingDetail(m.id);
                  } else {
                    onNavigateTab?.('meetings', { id: m.id });
                  }
                } else {
                  onOpenPrivateMeeting?.(m.id, null, m.spaceId || null);
                }
              };

              return (
                <div
                  key={entry.key}
                  role="button"
                  tabIndex={0}
                  className="list-item-row"
                  onClick={handleOpenSchedule}
                  onKeyDown={(e) => e.key === 'Enter' && handleOpenSchedule()}
                  style={{
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    padding: '12px 6px',
                    gap: '10px'
                  }}
                >
                  <div className="schedule-bullet-indicator" aria-hidden="true">
                    <span className="schedule-bullet-square" />
                    <span className="schedule-bullet-emoji">📅</span>
                  </div>
                  <span className="meeting-source-tag">{entry.sourceTag}</span>
                  <strong
                    style={{
                      fontSize: '14px',
                      color: 'var(--color-text, #0f172a)',
                      wordBreak: 'keep-all',
                      lineHeight: 1.4,
                      flex: 1
                    }}
                  >
                    {formattedLine}
                  </strong>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Notice Accordion (Healing78 Members Only, Collapsed by Default) */}
      {showHealingSummary && (
        <section className="list-section notice-accordion-section">
          <div className="section-title-row" style={{ marginBottom: '10px' }}>
            <h3 style={{ margin: 0 }}>공지사항</h3>
            {isLeader && editingNoticeId !== 'new' && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={handleStartCreateNotice}
              >
                + 공지 작성
              </button>
            )}
          </div>

          {isLeader && editingNoticeId && (
            <form
              onSubmit={handleSaveNotice}
              className="stack-gap"
              style={{
                marginBottom: '16px',
                padding: '14px',
                background: 'var(--color-subtle-bg, #f8fafc)',
                borderRadius: 'var(--radius-base, 6px)',
                border: '1px solid var(--color-border, #cbd5e1)'
              }}
            >
              <div style={{ fontWeight: 600, fontSize: '14px' }}>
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
                    padding: '12px 0',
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
                      cursor: 'pointer',
                      userSelect: 'none'
                    }}
                  >
                    <strong
                      style={{
                        fontSize: '15px',
                        color: 'var(--color-text, #0f172a)'
                      }}
                    >
                      {n.title}
                    </strong>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px'
                      }}
                    >
                      {n.date && (
                        <span className="muted-text" style={{ fontSize: '12px' }}>
                          {n.date}
                        </span>
                      )}
                      <span
                        style={{
                          fontSize: '12px',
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
                        marginTop: '10px',
                        padding: '10px 12px',
                        background: 'var(--color-subtle-bg, #f8fafc)',
                        borderRadius: 'var(--radius-base, 6px)',
                        lineHeight: 1.6,
                        fontSize: '14px',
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
                            style={{ fontSize: '11px', padding: '2px 8px' }}
                            onClick={() => handleStartEditNotice(n)}
                          >
                            수정
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{
                              fontSize: '11px',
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
        </section>
      )}

      {/* 5. Community Twitter Timeline */}
      <section className="list-section stack-gap">
        <div className="section-title-row" style={{ marginBottom: 0 }}>
          <h2>커뮤니티 피드</h2>
          {!isHealing78Member && mySpaces.length === 0 && onCreateSpace && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => handleToggleCreator('space')}
            >
              + 새 공간
            </button>
          )}
        </div>

        {actorUid && targetSpaces.length > 0 && onCreatePost && (
          <TweetComposer
            canonicalUid={actorUid}
            authorName={defaultAuthorName}
            targetSpaces={targetSpaces}
            defaultSpaceId={defaultComposerSpaceId}
            attachableMeetings={attachableMeetings}
            communityConfig={communityConfig}
            onCreatePost={handleCreatePostScoped}
          />
        )}

        <TweetFeed
          posts={filteredPosts}
          canonicalUid={actorUid}
          authorName={defaultAuthorName}
          adminSpaceIds={adminSpaceIds}
          spaceNamesMap={spaceNamesMap}
          communityConfig={communityConfig}
          onToggleLike={onTogglePostLike}
          onTogglePin={onTogglePostPin}
          onDeletePost={onDeletePost}
          onRepost={handleCreatePostScoped}
          onAddReply={handleAddReplyScoped}
          onDeleteReply={onDeletePostReply}
          onToggleReplyLike={onToggleReplyLike}
          onOpenMeeting={handleOpenAttachedMeeting}
          emptyText={
            !isHealing78Member && mySpaces.length === 0
              ? '참여 중인 공간이 없습니다.'
              : '게시글이 없습니다.'
          }
        />
      </section>

      {/* 6. My Summary & TOP 5 Ranking */}
      {showHealingSummary ? (
        <>
          {currentUser ? (
            <section className="list-section">
              <div className="summary-header">
                <div>
                  <div className="my-nickname-row">
                    <h2 style={{ color: 'var(--color-text, #0f172a)' }}>
                      {myNickname}
                    </h2>
                    <span
                      className="role-pill"
                      style={{
                        backgroundColor: ROLE_META[currentUser.role]?.badgeColor
                      }}
                    >
                      {ROLE_META[currentUser.role]?.label}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={handleCopyNickname}
                >
                  {copied ? '복사 완료' : '닉네임 복사'}
                </button>
              </div>

              <div className="stats-grid">
                <div className="stat-box">
                  <span className="stat-label">누적 점수</span>
                  <strong className="stat-value">{currentUser.totalScore}점</strong>
                  <span className="stat-sub">
                    기본 {currentUser.baseScore}·원정{' '}
                    {currentUser.expeditionScore}
                  </span>
                </div>
                <div className="stat-box">
                  <span className="stat-label">전체 순위</span>
                  <strong className="stat-value">{myRank}위</strong>
                  <span className="stat-sub">총 {members.length}명</span>
                </div>
                <div className="stat-box">
                  <span className="stat-label">참석 횟수</span>
                  <strong className="stat-value">
                    {currentUser.attendanceCount}회
                  </strong>
                  <span className="stat-sub">
                    {hostEligible ? '개설 가능' : '개설 대기'}
                  </span>
                </div>
              </div>
            </section>
          ) : (
            <section className="list-section">
              <div className="login-sub-actions" style={{ marginTop: 0 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => onNavigateTab?.('login')}
                >
                  로그인 · 신입 등록
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ flex: 1 }}
                  onClick={() => onNavigateTab?.('nickname')}
                >
                  신입 닉네임 생성기
                </button>
              </div>
            </section>
          )}

          <section className="list-section">
            <div className="section-title-row">
              <h2>실시간 활동 랭킹 TOP 5</h2>
              <button
                type="button"
                className="btn-link"
                onClick={() => onNavigateTab?.('ranking')}
              >
                전체 랭킹
              </button>
            </div>

            <div className="divider-list">
              {top5Members.map((member, index) => (
                <div
                  key={member.uid}
                  className={`ranking-row ${
                    currentUser && member.uid === currentUser.uid
                      ? 'highlight-me'
                      : ''
                  }`}
                >
                  <div className="rank-left">
                    <span className="rank-num">{index + 1}위</span>
                    <strong style={{ color: 'var(--color-text, #0f172a)' }}>
                      {formatMemberNickname(member)}
                    </strong>
                    <span
                      className="role-pill"
                      style={{
                        backgroundColor: ROLE_META[member.role]?.badgeColor
                      }}
                    >
                      {ROLE_META[member.role]?.label}
                    </span>
                  </div>
                  <div className="rank-right">
                    <strong className="score-highlight">
                      {member.totalScore}점
                    </strong>
                    <span className="sub-meta"> ({member.attendanceCount}회)</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : (
        <section className="list-section">
          {actorUid ? (
            <>
              <div className="summary-header">
                <h2 style={{ color: 'var(--color-text, #0f172a)' }}>
                  {externalDisplayName}
                </h2>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={() => onNavigateTab?.('profile')}
                >
                  프로필 수정
                </button>
              </div>
              <div className="stats-grid">
                <div className="stat-box">
                  <span className="stat-label">참여 공간</span>
                  <strong className="stat-value">{mySpaces.length}개</strong>
                </div>
                <div className="stat-box">
                  <span className="stat-label">내 모임</span>
                  <strong className="stat-value">
                    {myPrivateMeetings.length}개
                  </strong>
                </div>
                <div className="stat-box">
                  <span className="stat-label">정산 계좌</span>
                  <strong className="stat-value">
                    {hasBankAccount ? '등록' : '미등록'}
                  </strong>
                </div>
              </div>
            </>
          ) : (
            <div className="login-sub-actions" style={{ marginTop: 0 }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                onClick={() => onNavigateTab?.('login')}
              >
                간편 로그인
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
