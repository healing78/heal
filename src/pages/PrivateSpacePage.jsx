import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import {
  cleanScheduleLocation,
  detectRegionFromText
} from '../core/communityRules';
import {
  buildScheduleRowStats,
  compareMeetingsLatestFirst,
  formatScheduleDetailText,
  getTodayDateString,
  isActiveOpenLounge,
  isPastMeeting
} from '../core/routeMeta';
import {
  buildMeetingScope,
  buildScopedMembersList,
  canManageSpace,
  getSpaceJoinRequestsList,
  isSpaceOwner,
  normalizeSpaceJoinPolicy,
  normalizeSpaceVisibility,
  SPACE_CATEGORIES
} from '../core/spaceRules';
import { buildUnifiedMessageStream } from '../core/messageStreamAggregator';
import { buildMentionCandidates } from '../core/mentionRules';
import { logActivityEvent } from '../services/activityService';
import {
  approveSpaceJoinRequest,
  deleteSpace,
  leaveSpace,
  regenerateSpaceInviteToken,
  rejectSpaceJoinRequest,
  removeSpaceMember,
  transferSpaceOwnership,
  updateSpace,
  updateSpaceMemberProfile,
  updateSpaceMemberRole
} from '../services/spaceService';
import FloatingTweetComposer from '../components/feed/FloatingTweetComposer';
import TweetFeed from '../components/feed/TweetFeed';
import GameLobbyPanel from '../components/games/GameLobbyPanel';
import ErrorBoundary from '../components/ErrorBoundary';
import AlbumsPage from './AlbumsPage';
import { useArmedAction } from '../utils/useArmedAction';

const MeetingDetailPage = lazyWithRetry(() => import('./MeetingDetailPage'));

const PAGE_CHUNK_SIZE = 25;
const WEEKDAY_SHORT_KO = ['일', '월', '화', '수', '목', '금', '토'];
const WEEKDAY_FULL_KO = [
  '일요일',
  '월요일',
  '화요일',
  '수요일',
  '목요일',
  '금요일',
  '토요일'
];
const SAFE_AVATAR_BG = [
  '#dbeafe',
  '#dcfce7',
  '#fef3c7',
  '#ede9fe',
  '#e0f2fe',
  '#f1f5f9'
];

function getAvatarBg(uid) {
  const str = String(uid || '');
  let sum = 0;
  for (let i = 0; i < str.length; i += 1) {
    sum += str.charCodeAt(i);
  }
  return SAFE_AVATAR_BG[sum % SAFE_AVATAR_BG.length];
}

function formatKoreanFullDate(dateStr) {
  const clean = String(dateStr || getTodayDateString()).slice(0, 10);
  const parts = clean.split('-');
  const year = Number(parts[0]) || 2026;
  const month = Number(parts[1]) || 1;
  const day = Number(parts[2]) || 1;
  const dateObj = new Date(year, month - 1, day);
  const weekdayFull = WEEKDAY_FULL_KO[dateObj.getDay()] || '';
  return `${year}. ${month}. ${day} ${weekdayFull}`;
}

function formatKoreanAmPm(timeStr) {
  if (!timeStr) return '';
  const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return timeStr;
  const hour24 = Number(match[1]);
  const minute = match[2];
  const period = hour24 < 12 ? '오전' : '오후';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${period} ${hour12}:${minute}`;
}

function addHoursToTime(timeStr, hoursToAdd = 1) {
  const match = String(timeStr || '12:00').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '13:00';
  const nextHour = Math.min(23, Number(match[1]) + hoursToAdd);
  return `${String(nextHour).padStart(2, '0')}:${match[2]}`;
}

function buildScheduleMeta(mtg) {
  const rawDate =
    mtg.dateOnly || String(mtg.date || '').slice(0, 10) || getTodayDateString();
  const parts = rawDate.split('-');
  const year = Number(parts[0]) || 2026;
  const month = Number(parts[1]) || 1;
  const day = Number(parts[2]) || 1;

  const dateObj = new Date(year, month - 1, day);
  const weekday = WEEKDAY_SHORT_KO[dateObj.getDay()] || '';

  let timeRangeText = '하루 종일';
  if (!mtg.allDay) {
    const startTime =
      mtg.startTime || String(mtg.date || '').slice(11, 16) || '19:00';
    const endTime = mtg.endTime || addHoursToTime(startTime, 4);
    timeRangeText = `${formatKoreanAmPm(startTime)} - ${formatKoreanAmPm(endTime)}`;
  }

  const r1Place = (mtg.rounds && mtg.rounds[0]?.placeName) || '';
  let locationText = cleanScheduleLocation(mtg.location, r1Place);
  if (!locationText && mtg.placeDetail) {
    locationText = cleanScheduleLocation(mtg.placeDetail, r1Place);
  }
  if (!locationText) {
    locationText = (mtg.location || mtg.placeDetail || r1Place || '').trim();
  }

  return {
    monthKey: `${year}-${String(month).padStart(2, '0')}`,
    monthLabel: `${year}년 ${month}월`,
    dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    weekday,
    day,
    timeRangeText,
    locationText
  };
}

const openPicker = (e) => {
  if (typeof e.target.showPicker === 'function') {
    try {
      e.target.showPicker();
    } catch {
      // Fallback to default browser behavior
    }
  }
};

export default function PrivateSpacePage({
  space,
  spaceSubTab = 'home',
  onChangeSpaceSubTab,
  canonicalUid = '',
  globalUser = null,
  isHealingLeaderOrMaster = false,
  spaceMeetings = [],
  spacePosts = [],
  spaceDirectAlbums = [],
  spaceGameRooms = [],
  spaceGameMatches = [],
  selectedMeetingId = null,
  selectedMeetingSubView = null,
  onSelectMeetingId,
  onSelectMeetingSubView,
  onShareMeeting,
  onOpenPost,
  onCreatePost,
  onDeletePost,
  onTogglePostLike,
  onTogglePostPin,
  onAddPostReply,
  onDeletePostReply,
  onToggleReplyLike,
  onCreatePrivateMeeting,
  onUpdatePrivateMeeting,
  onDeletePrivateMeeting,
  onTogglePrivateApplicant,
  onRecordPrivateLoungeVisitor,
  onSettlePrivateMeeting,
  onReopenPrivateMeeting,
  onRegeneratePrivateInviteToken,
  onCreateGameRoom,
  onOpenGameRoom,
  onDeleteGameRoom,
  onOpenMeetingGameRoom,
  onShareUrl,
  onNavigateMyHub,
  spaceActivityEvents = [],
  spaceMentionItems = [],
  spaceUnreadMentionCount = 0,
  lastMentionSeenAt = '',
  openMentionsNonce = 0,
  onMarkMentionsSeen = null,
  focusPostIntent = null,
  onOpenActivityTarget = null,
  meetingNavIntent = null
}) {
  // All hooks must stay unconditional at top of component before early returns
  const { isArmed, runArmed } = useArmedAction();

  const [inlineToast, setInlineToast] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyAction, setBusyAction] = useState('');

  // Meetings tab & schedule creation form state
  const [meetingSubTab, setMeetingSubTab] = useState('open'); // 'open' | 'past' | 'mine'
  const [showAllSpaceLounges, setShowAllSpaceLounges] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newSchedule, setNewSchedule] = useState(() => {
    const today = getTodayDateString();
    return {
      title: '',
      dateOnly: today,
      endDateOnly: today,
      startTime: '19:00',
      endTime: '22:00',
      allDay: false,
      placeDetail: '',
      advanceDeposit: '',
      requestAttendance: true
    };
  });
  const [meetingDisplayLimit, setMeetingDisplayLimit] = useState(PAGE_CHUNK_SIZE);
  const meetingSentinelRef = useRef(null);

  // Friends tab search & infinite scroll state
  const [friendSearchQuery, setFriendSearchQuery] = useState('');
  const [friendDisplayLimit, setFriendDisplayLimit] = useState(PAGE_CHUNK_SIZE);
  const friendSentinelRef = useRef(null);

  // Settings tab form states
  const [myProfileForm, setMyProfileForm] = useState({
    displayName: '',
    bankAccount: ''
  });
  const [spaceEditForm, setSpaceEditForm] = useState({
    name: '',
    description: '',
    category: 'social',
    visibility: 'private',
    joinPolicy: 'open',
    allowMemberPost: true,
    allowMemberMeeting: true
  });
  const [transferTargetUid, setTransferTargetUid] = useState('');

  const actorUid = canonicalUid || globalUser?.uid || '';
  const isOwner = useMemo(() => isSpaceOwner(actorUid, space), [actorUid, space]);
  const isSpaceAdmin = useMemo(
    () => canManageSpace(actorUid, space, isHealingLeaderOrMaster),
    [actorUid, space, isHealingLeaderOrMaster]
  );

  const mySpaceProfile = useMemo(() => {
    if (!space || !actorUid) return null;
    return space.memberProfiles?.[actorUid] || null;
  }, [space, actorUid]);

  const authorDisplayName =
    mySpaceProfile?.displayName ||
    globalUser?.displayName ||
    globalUser?.realName ||
    '멤버';

  const scopedCurrentUser = useMemo(() => {
    if (!actorUid) return null;
    return {
      uid: actorUid,
      realName: authorDisplayName,
      displayName: authorDisplayName,
      bankAccount:
        mySpaceProfile?.bankAccount || globalUser?.bankAccount || '',
      role: isSpaceAdmin ? 'Deputy' : 'Member'
    };
  }, [
    actorUid,
    authorDisplayName,
    mySpaceProfile?.bankAccount,
    globalUser?.bankAccount,
    isSpaceAdmin
  ]);

  const spaceUserUids = useMemo(
    () => new Set([actorUid].filter(Boolean)),
    [actorUid]
  );

  const spaceMentionCandidates = useMemo(
    () =>
      space
        ? buildMentionCandidates({
            scopeKind: 'space',
            space,
            includeGroupAll: true,
            excludeUid: actorUid
          })
        : [],
    [space, actorUid]
  );

  useEffect(() => {
    setMyProfileForm({
      displayName:
        mySpaceProfile?.displayName || globalUser?.displayName || '',
      bankAccount:
        mySpaceProfile?.bankAccount || globalUser?.bankAccount || ''
    });
  }, [
    space?.id,
    mySpaceProfile?.displayName,
    mySpaceProfile?.bankAccount,
    globalUser?.displayName,
    globalUser?.bankAccount
  ]);

  useEffect(() => {
    setSpaceEditForm({
      name: space?.name || '',
      description: space?.description || '',
      category: space?.category || 'social',
      visibility: normalizeSpaceVisibility(space?.visibility),
      joinPolicy: normalizeSpaceJoinPolicy(space?.joinPolicy),
      allowMemberPost: space?.settings?.allowMemberPost !== false,
      allowMemberMeeting: space?.settings?.allowMemberMeeting !== false
    });
  }, [
    space?.id,
    space?.name,
    space?.description,
    space?.category,
    space?.visibility,
    space?.joinPolicy,
    space?.settings?.allowMemberPost,
    space?.settings?.allowMemberMeeting
  ]);

  const orderedMembers = useMemo(() => {
    if (!space) return [];
    const profiles =
      space.memberProfiles && typeof space.memberProfiles === 'object'
        ? space.memberProfiles
        : {};
    const uidSet = new Set([
      ...(space.ownerUid ? [space.ownerUid] : []),
      ...(Array.isArray(space.adminUids) ? space.adminUids : []),
      ...(Array.isArray(space.memberUids) ? space.memberUids : []),
      ...Object.keys(profiles)
    ]);

    const list = Array.from(uidSet)
      .filter(Boolean)
      .map((uid) => {
        const prof = profiles[uid] || {};
        const role =
          uid === space.ownerUid
            ? 'owner'
            : (Array.isArray(space.adminUids) && space.adminUids.includes(uid)) ||
                prof.role === 'admin'
              ? 'admin'
              : 'member';
        return {
          uid,
          displayName: prof.displayName || prof.realName || '멤버',
          role,
          bankAccount: prof.bankAccount || '',
          joinedAt: prof.joinedAt || ''
        };
      });

    const roleOrder = { owner: 0, admin: 1, member: 2 };
    return list.sort((a, b) => {
      const rDiff = (roleOrder[a.role] ?? 2) - (roleOrder[b.role] ?? 2);
      if (rDiff !== 0) return rDiff;
      return String(a.displayName).localeCompare(String(b.displayName), 'ko');
    });
  }, [space]);

  const otherMembers = useMemo(
    () => orderedMembers.filter((m) => m.uid !== space?.ownerUid),
    [orderedMembers, space?.ownerUid]
  );

  useEffect(() => {
    if (otherMembers.length === 0) {
      setTransferTargetUid('');
      return;
    }
    if (!otherMembers.some((m) => m.uid === transferTargetUid)) {
      setTransferTargetUid(otherMembers[0].uid);
    }
  }, [otherMembers, transferTargetUid]);

  const filteredMembers = useMemo(() => {
    const q = friendSearchQuery.trim().toLowerCase();
    if (!q) return orderedMembers;
    return orderedMembers.filter((m) =>
      String(m.displayName || '').toLowerCase().includes(q)
    );
  }, [orderedMembers, friendSearchQuery]);

  const displayedMembers = useMemo(
    () => filteredMembers.slice(0, friendDisplayLimit),
    [filteredMembers, friendDisplayLimit]
  );

  useEffect(() => {
    setMeetingDisplayLimit(PAGE_CHUNK_SIZE);
  }, [meetingSubTab, spaceSubTab, space?.id]);

  useEffect(() => {
    setFriendDisplayLimit(PAGE_CHUNK_SIZE);
  }, [friendSearchQuery, spaceSubTab, space?.id]);

  const todayStr = getTodayDateString();

  const openLoungeMeetings = useMemo(() => {
    return (spaceMeetings || [])
      .filter((m) => m && m.requestAttendance !== false)
      .sort((a, b) => {
        const da = String(a.dateOnly || a.date || '');
        const db = String(b.dateOnly || b.date || '');
        const dateCmp = db.localeCompare(da);
        if (dateCmp !== 0) return dateCmp;
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });
  }, [spaceMeetings]);

  const activeSpaceOpenLounges = useMemo(() => {
    return (spaceMeetings || [])
      .filter((m) => {
        if (!isActiveOpenLounge(m, todayStr, { requireApprovedOrDue: false })) {
          return false;
        }
        const stats = buildScheduleRowStats(m, actorUid, todayStr);
        return stats.isAttendee || isSpaceAdmin;
      })
      .map((m) => ({
        meeting: m,
        ...buildScheduleRowStats(m, actorUid, todayStr)
      }))
      .sort((a, b) => compareMeetingsLatestFirst(a.meeting, b.meeting));
  }, [spaceMeetings, actorUid, todayStr, isSpaceAdmin]);

  const upcomingMeetings = useMemo(() => {
    return (spaceMeetings || [])
      .filter((m) => m && !isPastMeeting(m, todayStr))
      .sort((a, b) =>
        String(a.dateOnly || a.date || '').localeCompare(
          String(b.dateOnly || b.date || '')
        )
      );
  }, [spaceMeetings, todayStr]);

  const openCount = upcomingMeetings.length;
  const pastCount = useMemo(
    () =>
      (spaceMeetings || []).filter((m) => m && isPastMeeting(m, todayStr)).length,
    [spaceMeetings, todayStr]
  );

  const filteredMeetings = useMemo(() => {
    return (spaceMeetings || []).filter((m) => {
      if (!m) return false;
      const isPast = isPastMeeting(m, todayStr);
      if (meetingSubTab === 'open') return !isPast;
      if (meetingSubTab === 'past') return isPast;
      if (meetingSubTab === 'mine') {
        if (!actorUid) return false;
        return (
          m.hostUid === actorUid ||
          m.treasurerUid === actorUid ||
          (Array.isArray(m.applicants) && m.applicants.includes(actorUid)) ||
          (Array.isArray(m.confirmedParticipants) &&
            m.confirmedParticipants.includes(actorUid))
        );
      }
      return true;
    });
  }, [spaceMeetings, meetingSubTab, todayStr, actorUid]);

  const sortedMeetings = useMemo(() => {
    const isPastTab = meetingSubTab === 'past';
    return [...filteredMeetings].sort((a, b) => {
      const da = String(a.date || a.dateOnly || '');
      const db = String(b.date || b.dateOnly || '');
      return isPastTab ? db.localeCompare(da) : da.localeCompare(db);
    });
  }, [filteredMeetings, meetingSubTab]);

  const displayedMeetings = useMemo(
    () => sortedMeetings.slice(0, meetingDisplayLimit),
    [sortedMeetings, meetingDisplayLimit]
  );

  const monthGroups = useMemo(() => {
    const groups = [];
    for (const mtg of displayedMeetings) {
      const meta = buildScheduleMeta(mtg);
      let group = groups.find((g) => g.monthKey === meta.monthKey);
      if (!group) {
        group = {
          monthKey: meta.monthKey,
          monthLabel: meta.monthLabel,
          items: []
        };
        groups.push(group);
      }
      group.items.push({ mtg, meta });
    }
    return groups;
  }, [displayedMeetings]);

  const activeMeeting = useMemo(() => {
    if (!selectedMeetingId) return null;
    return (
      (spaceMeetings || []).find(
        (m) => m && String(m.id) === String(selectedMeetingId)
      ) || null
    );
  }, [spaceMeetings, selectedMeetingId]);

  const activeMeetingScope = useMemo(() => {
    if (!activeMeeting || !space) return null;
    return buildMeetingScope({
      meeting: activeMeeting,
      kind: 'space',
      space,
      currentUid: actorUid
    });
  }, [activeMeeting, space, actorUid]);

  const scopedMembers = useMemo(() => {
    if (!activeMeeting || !space) return [];
    return buildScopedMembersList(activeMeeting, space, globalUser);
  }, [activeMeeting, space, globalUser]);

  const activeMeetingGameRooms = useMemo(() => {
    if (!activeMeeting) return [];
    return (spaceGameRooms || []).filter(
      (r) =>
        r &&
        String(r.meetingId) === String(activeMeeting.id) &&
        r.status !== 'finished'
    );
  }, [spaceGameRooms, activeMeeting]);

  const attachableMeetings = useMemo(() => {
    if (!space?.id) return [];
    return (spaceMeetings || []).map((m) => ({
      ...m,
      scopeKind: 'space',
      spaceId: space.id
    }));
  }, [spaceMeetings, space?.id]);

  const spaceActivityItems = useMemo(() => {
    if (!space?.id) return [];
    return buildUnifiedMessageStream({
      currentUser: scopedCurrentUser,
      canonicalUid: actorUid,
      members: scopedMembers,
      privateMeetings: spaceMeetings,
      spaces: [space],
      directAlbums: spaceDirectAlbums,
      gameRooms: spaceGameRooms,
      gameMatches: spaceGameMatches,
      activityEvents: spaceActivityEvents,
      filterSpaceId: space.id
    });
  }, [
    space,
    scopedCurrentUser,
    actorUid,
    scopedMembers,
    spaceMeetings,
    spaceDirectAlbums,
    spaceGameRooms,
    spaceGameMatches,
    spaceActivityEvents
  ]);

  // Infinite Scroll Observer: Space Meetings
  useEffect(() => {
    if (spaceSubTab !== 'meetings' || activeMeeting) return undefined;
    const el = meetingSentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setMeetingDisplayLimit((prev) =>
            prev < sortedMeetings.length ? prev + PAGE_CHUNK_SIZE : prev
          );
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [spaceSubTab, activeMeeting, sortedMeetings.length, meetingSubTab]);

  // Infinite Scroll Observer: Space Friends
  useEffect(() => {
    if (spaceSubTab !== 'friends') return undefined;
    const el = friendSentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setFriendDisplayLimit((prev) =>
            prev < filteredMembers.length ? prev + PAGE_CHUNK_SIZE : prev
          );
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [spaceSubTab, filteredMembers.length, friendSearchQuery]);

  // Early return: space not found or inaccessible
  if (!space) {
    return (
      <div className="list-container">
        <section className="list-section stack-gap" style={{ textAlign: 'center', padding: '28px 16px' }}>
          <p className="muted-text">공간 정보를 찾을 수 없습니다.</p>
          {onNavigateMyHub && (
            <div>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={onNavigateMyHub}
              >
                내 모임으로
              </button>
            </div>
          )}
        </section>
      </div>
    );
  }

  const showToast = (msg) => {
    setInlineToast(msg);
    setActionError('');
    setTimeout(() => setInlineToast(''), 2200);
  };

  const spaceInvitePath =
    space.inviteToken && space.inviteEnabled !== false
      ? `/s/${encodeURIComponent(space.id)}/join?invite=${encodeURIComponent(
          space.inviteToken
        )}`
      : `/s/${encodeURIComponent(space.id)}`;

  const handleCopyInviteLink = async () => {
    if (space.inviteEnabled === false) {
      setActionError('현재 초대 링크가 잠겨 있습니다.');
      return;
    }
    if (onShareUrl) {
      onShareUrl(spaceInvitePath, space.name);
      showToast('초대 링크가 복사되었습니다.');
      return;
    }
    const origin =
      typeof window !== 'undefined' ? window.location.origin : '';
    const fullUrl = `${origin}${spaceInvitePath}`;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
        showToast('초대 링크가 복사되었습니다.');
      }
    } catch {
      setActionError('링크 복사에 실패했습니다.');
    }
  };

  const canCreateSpaceMeeting =
    Boolean(actorUid) &&
    (space.settings?.allowMemberMeeting !== false || isSpaceAdmin);
  const canPostInSpace =
    Boolean(actorUid) &&
    (space.settings?.allowMemberPost !== false || isSpaceAdmin);

  const handleOpenMeetingFromSpace = (meetingId, subView = null) => {
    if (spaceSubTab !== 'meetings') {
      onChangeSpaceSubTab?.('meetings');
    }
    onSelectMeetingId?.(meetingId, subView);
  };

  const handleStartDateChange = (nextDate) => {
    setNewSchedule((prev) => ({
      ...prev,
      dateOnly: nextDate,
      endDateOnly: prev.endDateOnly < nextDate ? nextDate : prev.endDateOnly
    }));
  };

  const handleStartTimeChange = (nextStart) => {
    setNewSchedule((prev) => ({
      ...prev,
      startTime: nextStart,
      endTime: addHoursToTime(nextStart, 1)
    }));
  };

  const handleSubmitNewSchedule = async (e) => {
    e.preventDefault();
    if (!newSchedule.title.trim() || !onCreatePrivateMeeting) return;

    const placeInput = newSchedule.placeDetail.trim();
    const titleInput = newSchedule.title.trim();
    const detectedFromPlace = detectRegionFromText(placeInput);
    const detectedFromTitle = detectRegionFromText(titleInput);
    const detected = detectedFromPlace.recognized
      ? detectedFromPlace
      : detectedFromTitle;
    const resolvedRegion = detected.recognized ? detected.group.name : '';

    setBusyAction('create-meeting');
    setActionError('');
    try {
      await onCreatePrivateMeeting({
        spaceId: space.id,
        title: titleInput,
        dateOnly: newSchedule.dateOnly,
        endDateOnly: newSchedule.endDateOnly || newSchedule.dateOnly,
        startTime: newSchedule.allDay ? '00:00' : newSchedule.startTime,
        endTime: newSchedule.allDay ? '23:59' : newSchedule.endTime,
        allDay: newSchedule.allDay,
        location: placeInput,
        placeDetail: placeInput,
        region: resolvedRegion,
        advanceDeposit: Number(newSchedule.advanceDeposit) || 0,
        requestAttendance: newSchedule.requestAttendance,
        treasurerUid: actorUid,
        rounds: placeInput
          ? [{ id: 'r-1', placeName: placeInput, mapUrl: '' }]
          : []
      });

      const resetDate = getTodayDateString();
      setNewSchedule({
        title: '',
        dateOnly: resetDate,
        endDateOnly: resetDate,
        startTime: '19:00',
        endTime: '22:00',
        allDay: false,
        placeDetail: '',
        advanceDeposit: '',
        requestAttendance: true
      });
      setMeetingSubTab('open');
      setShowCreateForm(false);
      showToast('일정이 등록되었습니다.');
    } catch (err) {
      setActionError(err?.message || '일정 등록에 실패했습니다.');
    } finally {
      setBusyAction('');
    }
  };

  const renderCalendarCreateForm = () => (
    <section className="list-section calendar-create-section">
      <form onSubmit={handleSubmitNewSchedule}>
        <div className="calendar-create-card">
          <div className="calendar-title-row">
            <input
              type="text"
              className="calendar-title-input"
              placeholder="일정 제목"
              aria-label="일정 제목"
              required
              autoFocus
              value={newSchedule.title}
              onChange={(e) =>
                setNewSchedule({ ...newSchedule, title: e.target.value })
              }
            />
          </div>

          <div className="calendar-field-row">
            <div className="calendar-icon-col" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                className="calendar-line-icon"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="9" />
                <polyline points="12 7 12 12 15.5 12" />
              </svg>
            </div>
            <div className="calendar-body-col has-divider">
              <div className="calendar-datetime-inline">
                <label className="calendar-picker-label">
                  <span>{formatKoreanFullDate(newSchedule.dateOnly)}</span>
                  <input
                    type="date"
                    className="calendar-hidden-picker"
                    value={newSchedule.dateOnly}
                    onClick={openPicker}
                    onChange={(e) => handleStartDateChange(e.target.value)}
                  />
                </label>

                {!newSchedule.allDay && (
                  <label className="calendar-picker-label">
                    <span>{formatKoreanAmPm(newSchedule.startTime)}</span>
                    <input
                      type="time"
                      className="calendar-hidden-picker"
                      value={newSchedule.startTime}
                      onClick={openPicker}
                      onChange={(e) => handleStartTimeChange(e.target.value)}
                    />
                  </label>
                )}
              </div>
            </div>
          </div>

          <div className="calendar-field-row">
            <div className="calendar-icon-col" aria-hidden="true" />
            <div className="calendar-body-col has-divider">
              <div className="calendar-datetime-inline">
                <label className="calendar-picker-label">
                  <span>{formatKoreanFullDate(newSchedule.endDateOnly)}</span>
                  <input
                    type="date"
                    className="calendar-hidden-picker"
                    min={newSchedule.dateOnly}
                    value={newSchedule.endDateOnly}
                    onClick={openPicker}
                    onChange={(e) =>
                      setNewSchedule({
                        ...newSchedule,
                        endDateOnly: e.target.value
                      })
                    }
                  />
                </label>

                {!newSchedule.allDay && (
                  <label className="calendar-picker-label">
                    <span>{formatKoreanAmPm(newSchedule.endTime)}</span>
                    <input
                      type="time"
                      className="calendar-hidden-picker"
                      value={newSchedule.endTime}
                      onClick={openPicker}
                      onChange={(e) =>
                        setNewSchedule({
                          ...newSchedule,
                          endTime: e.target.value
                        })
                      }
                    />
                  </label>
                )}
              </div>
            </div>
          </div>

          <div className="calendar-field-row">
            <div className="calendar-icon-col" aria-hidden="true" />
            <div className="calendar-body-col has-divider calendar-toggle-row">
              <span className="calendar-row-text">하루 종일</span>
              <button
                type="button"
                role="switch"
                aria-checked={newSchedule.allDay}
                aria-label="하루 종일"
                className={`calendar-switch ${
                  newSchedule.allDay ? 'is-on' : ''
                }`}
                onClick={() =>
                  setNewSchedule((prev) => ({ ...prev, allDay: !prev.allDay }))
                }
              >
                <span className="calendar-switch-thumb">
                  <span className="calendar-switch-dash" />
                </span>
              </button>
            </div>
          </div>

          <div className="calendar-field-row">
            <div className="calendar-icon-col" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                className="calendar-line-icon"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10z" />
                <circle cx="12" cy="11" r="2.2" />
              </svg>
            </div>
            <div className="calendar-body-col has-divider">
              <input
                type="text"
                className="calendar-plain-input"
                placeholder="위치 입력(선택)"
                aria-label="위치 입력(선택)"
                value={newSchedule.placeDetail}
                onChange={(e) =>
                  setNewSchedule({
                    ...newSchedule,
                    placeDetail: e.target.value
                  })
                }
              />
            </div>
          </div>

          <div className="calendar-field-row">
            <div className="calendar-icon-col" aria-hidden="true">
              <span style={{ fontSize: '0.9375rem' }}>💰</span>
            </div>
            <div className="calendar-body-col has-divider">
              <input
                type="number"
                min="0"
                step="1000"
                className="calendar-plain-input"
                placeholder="선입금 금액(원, 선택)"
                aria-label="선입금 금액"
                value={newSchedule.advanceDeposit || ''}
                onChange={(e) =>
                  setNewSchedule({
                    ...newSchedule,
                    advanceDeposit: e.target.value
                  })
                }
              />
            </div>
          </div>

          <div className="calendar-field-row">
            <div className="calendar-icon-col" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                className="calendar-line-icon"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
            <div className="calendar-body-col calendar-toggle-row">
              <span className="calendar-row-text">참석 여부 응답 요청</span>
              <button
                type="button"
                role="switch"
                aria-checked={newSchedule.requestAttendance}
                aria-label="참석 여부 응답 요청"
                className={`calendar-switch ${
                  newSchedule.requestAttendance ? 'is-on' : ''
                }`}
                onClick={() =>
                  setNewSchedule((prev) => ({
                    ...prev,
                    requestAttendance: !prev.requestAttendance
                  }))
                }
              >
                <span className="calendar-switch-thumb">
                  <span className="calendar-switch-dash" />
                </span>
              </button>
            </div>
          </div>
        </div>

        <div className="btn-row" style={{ marginTop: '12px' }}>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => setShowCreateForm(false)}
          >
            취소
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={
              busyAction === 'create-meeting' || !newSchedule.title.trim()
            }
          >
            {busyAction === 'create-meeting' ? '등록 중...' : '일정 등록'}
          </button>
        </div>
      </form>
    </section>
  );

  // Meeting Detail View when selected inside space meetings sub-tab
  if (spaceSubTab === 'meetings' && activeMeeting && activeMeetingScope) {
    return (
      <ErrorBoundary onReset={() => onSelectMeetingId?.(null, null)}>
        <Suspense
          fallback={
            <div
              style={{
                padding: '40px 16px',
                textAlign: 'center',
                color: 'var(--color-text-muted, #64748b)',
                fontSize: '0.875rem'
              }}
            >
              모임 상세 화면을 불러오는 중...
            </div>
          }
        >
          <MeetingDetailPage
            meeting={activeMeeting}
            allMeetings={spaceMeetings}
            currentUser={scopedCurrentUser}
            members={scopedMembers}
            communityConfig={{}}
            meetingScope={activeMeetingScope}
            initialSubView={selectedMeetingSubView}
            onUpdateSubView={onSelectMeetingSubView}
            onBackToList={() => onSelectMeetingId?.(null, null)}
            onShareMeeting={onShareMeeting}
            onToggleApplyMeeting={onTogglePrivateApplicant}
            onUpdateMeeting={onUpdatePrivateMeeting}
            onRecordLoungeVisitor={onRecordPrivateLoungeVisitor}
            onDeleteMeeting={async (id) => {
              await onDeletePrivateMeeting?.(id);
              onSelectMeetingId?.(null, null);
            }}
            onUpdateMemberProfile={(patch) =>
              actorUid
                ? updateSpaceMemberProfile(space.id, actorUid, patch)
                : Promise.resolve()
            }
            onSettleMeeting={onSettlePrivateMeeting}
            onReopenMeeting={onReopenPrivateMeeting}
            onRegenerateInviteToken={onRegeneratePrivateInviteToken}
            onOpenMeetingGameRoom={onOpenMeetingGameRoom}
            activeMeetingGameRooms={activeMeetingGameRooms}
            initialLoungeTab={meetingNavIntent?.loungeTab || null}
            initialFocusSection={meetingNavIntent?.focusSection || null}
            navIntentNonce={meetingNavIntent?.nonce || 0}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // Sub-tab: 'albums'
  if (spaceSubTab === 'albums') {
    return (
      <AlbumsPage
        lockedSpaceId={space.id}
        isHealing78Member={false}
        currentUser={scopedCurrentUser}
        canonicalUid={actorUid}
        healingMeetings={[]}
        privateMeetings={spaceMeetings}
        spaces={[space]}
        posts={spacePosts}
        directAlbums={spaceDirectAlbums}
        onOpenMeetingAlbum={(item) => {
          if (item?.meetingId) {
            handleOpenMeetingFromSpace(item.meetingId, 'lounge');
          }
        }}
        onOpenPost={(item) => {
          if (onOpenPost) {
            onOpenPost(item);
          } else {
            onChangeSpaceSubTab?.('home');
          }
        }}
        onUpdatePrivateMeeting={onUpdatePrivateMeeting}
      />
    );
  }

  // Sub-tab: 'games'
  if (spaceSubTab === 'games') {
    return (
      <GameLobbyPanel
        spaceId={space.id}
        canonicalUid={actorUid}
        currentDisplayName={authorDisplayName}
        rooms={spaceGameRooms}
        matches={spaceGameMatches}
        onOpenRoom={onOpenGameRoom}
        onCreateRoom={onCreateGameRoom}
        onDeleteRoom={onDeleteGameRoom}
      />
    );
  }

  // Sub-tab: 'meetings'
  if (spaceSubTab === 'meetings') {
    return (
      <div className="list-container" style={{ paddingBottom: '90px' }}>
        <section className="list-section">
          <div className="section-title-row">
            <h2>일정 목록</h2>
            {canCreateSpaceMeeting && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowCreateForm((prev) => !prev)}
              >
                {showCreateForm ? '닫기' : '+ 일정 등록'}
              </button>
            )}
          </div>

          <div className="meetings-subtab-bar">
            <button
              type="button"
              className={`meetings-subtab-btn ${
                meetingSubTab === 'open' ? 'active' : ''
              }`}
              onClick={() => setMeetingSubTab('open')}
            >
              지금·예정 ({openCount})
            </button>
            <button
              type="button"
              className={`meetings-subtab-btn ${
                meetingSubTab === 'past' ? 'active' : ''
              }`}
              onClick={() => setMeetingSubTab('past')}
            >
              지나간 일정 ({pastCount})
            </button>
            {actorUid && (
              <button
                type="button"
                className={`meetings-subtab-btn ${
                  meetingSubTab === 'mine' ? 'active' : ''
                }`}
                onClick={() => setMeetingSubTab('mine')}
              >
                내 일정
              </button>
            )}
          </div>

          {inlineToast && (
            <div className="success-banner" role="status" style={{ marginTop: '10px' }}>
              {inlineToast}
            </div>
          )}
          {actionError && (
            <div className="warning-banner" role="alert" style={{ marginTop: '10px' }}>
              {actionError}
            </div>
          )}
        </section>

        {showCreateForm && canCreateSpaceMeeting && renderCalendarCreateForm()}

        {meetingSubTab === 'open' && activeSpaceOpenLounges.length > 0 && (
          <section className="list-section stack-gap">
            <div className="section-title-row">
              <h2>열린 대기실 ({activeSpaceOpenLounges.length})</h2>
              {activeSpaceOpenLounges.length > 5 && (
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => setShowAllSpaceLounges((prev) => !prev)}
                >
                  {showAllSpaceLounges ? '접기' : '더 보기'}
                </button>
              )}
            </div>
            <div className="live-lounge-list">
              {(showAllSpaceLounges
                ? activeSpaceOpenLounges
                : activeSpaceOpenLounges.slice(0, 5)
              ).map((entry) => {
                const mtg = entry.meeting;
                const placeText =
                  cleanScheduleLocation(mtg.location) ||
                  cleanScheduleLocation(mtg.placeDetail) ||
                  (mtg.placeDetail || mtg.location || '').trim();
                const infoParts = [
                  entry.conciseDate,
                  placeText,
                  entry.chatCount > 0 ? `대화 ${entry.chatCount}` : '',
                  entry.photoCount > 0 ? `사진 ${entry.photoCount}` : ''
                ].filter(Boolean);

                return (
                  <div
                    key={`space-lounge:${mtg.id}`}
                    role="button"
                    tabIndex={0}
                    className="live-lounge-row"
                    onClick={() => onSelectMeetingId?.(mtg.id, 'lounge')}
                    onKeyDown={(e) =>
                      e.key === 'Enter' && onSelectMeetingId?.(mtg.id, 'lounge')
                    }
                  >
                    <div className="live-lounge-top">
                      <strong className="live-lounge-title">{mtg.title}</strong>
                      <span className="lounge-attend-badge">
                        {entry.isAttendee
                          ? `참석 중 · ${entry.attendeeCount}명`
                          : `대기실 · ${entry.attendeeCount}명`}
                      </span>
                    </div>
                    {infoParts.length > 0 && (
                      <div className="live-lounge-meta">{infoParts.join(' · ')}</div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section className="list-section schedule-list-section">
          {meetingSubTab === 'open' && (
            <div className="section-title-row" style={{ marginBottom: '8px' }}>
              <h2>진행 예정 벙 ({openCount})</h2>
            </div>
          )}
          {monthGroups.length === 0 ? (
            <p className="muted-text">해당 탭에 표시할 일정이 없습니다.</p>
          ) : (
            <div className="schedule-month-list">
              {monthGroups.map((group) => (
                <div key={group.monthKey} className="schedule-month-group">
                  <div className="schedule-month-header">{group.monthLabel}</div>
                  <div className="schedule-items-wrap">
                    {group.items.map(({ mtg, meta }, idx) => {
                      const prevMeta = group.items[idx - 1]?.meta;
                      const nextMeta = group.items[idx + 1]?.meta;
                      const isSameDateAsPrev =
                        prevMeta && prevMeta.dateKey === meta.dateKey;
                      const isSameDateAsNext =
                        nextMeta && nextMeta.dateKey === meta.dateKey;
                      const isPast = isPastMeeting(mtg, todayStr);
                      const stats = buildScheduleRowStats(mtg, actorUid, todayStr);

                      return (
                        <article
                          key={mtg.id}
                          role="button"
                          tabIndex={0}
                          className={`schedule-row ${
                            isSameDateAsNext ? 'same-date-next' : ''
                          }`}
                          onClick={() => onSelectMeetingId?.(mtg.id, null)}
                          onKeyDown={(e) =>
                            e.key === 'Enter' && onSelectMeetingId?.(mtg.id, null)
                          }
                        >
                          <div className="schedule-date-col">
                            {!isSameDateAsPrev && (
                              <>
                                <span className="schedule-weekday">
                                  {meta.weekday}
                                </span>
                                <span className="schedule-day-num">
                                  {meta.day}
                                </span>
                              </>
                            )}
                          </div>

                          <div className="schedule-bar-col" aria-hidden="true">
                            <span className="schedule-bar" />
                          </div>

                          <div className="schedule-info-col">
                            <h3
                              className={`schedule-title ${
                                isPast ? 'is-settled' : ''
                              }`}
                            >
                              {Number(mtg.advanceDeposit) > 0 && (
                                <span
                                  className="status-pill open"
                                  style={{
                                    marginRight: '6px',
                                    fontSize: '0.6875rem',
                                    padding: '2px 6px',
                                    fontWeight: 700
                                  }}
                                >
                                  선입금 {Number(mtg.advanceDeposit).toLocaleString()}원
                                </span>
                              )}
                              {mtg.title}
                            </h3>
                            <div className="schedule-time">
                              {meta.timeRangeText}
                              {meta.locationText ? ` · ${meta.locationText}` : ''}
                            </div>
                            <div className="schedule-meta-badges">
                              <span className="sub-meta">{stats.attendeeCount}명</span>
                              {!isPast && stats.isAttendee && (
                                <span className="schedule-applied-tag">신청됨</span>
                              )}
                              {!isPast && stats.ddayLabel && (
                                <span className="schedule-dday-tag">
                                  {stats.ddayLabel}
                                </span>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {displayedMeetings.length < sortedMeetings.length && (
            <div ref={meetingSentinelRef} className="infinite-scroll-sentinel">
              더 불러오는 중... ({displayedMeetings.length} /{' '}
              {sortedMeetings.length}개)
            </div>
          )}
        </section>
      </div>
    );
  }

  // Sub-tab: 'friends'
  if (spaceSubTab === 'friends') {
    const handleToggleInviteLock = async () => {
      setBusyAction('invite-lock');
      setActionError('');
      try {
        await updateSpace(space.id, {
          inviteEnabled: space.inviteEnabled === false
        });
        showToast(
          space.inviteEnabled === false
            ? '초대 링크를 허용했습니다.'
            : '초대 링크를 잠갔습니다.'
        );
      } catch (err) {
        setActionError(err?.message || '초대 설정 변경에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    const handleRegenInvite = async () => {
      setBusyAction('regen-invite');
      setActionError('');
      try {
        await regenerateSpaceInviteToken(space.id);
        showToast('초대 링크가 재발급되었습니다.');
      } catch (err) {
        setActionError(err?.message || '초대 링크 재발급에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    const handleToggleRole = async (member) => {
      const nextRole = member.role === 'admin' ? 'member' : 'admin';
      setBusyAction(`role:${member.uid}`);
      setActionError('');
      try {
        await updateSpaceMemberRole(space.id, member.uid, nextRole);
        showToast(
          nextRole === 'admin'
            ? '관리자로 지정되었습니다.'
            : '관리자 권한이 해제되었습니다.'
        );
      } catch (err) {
        setActionError(err?.message || '역할 변경에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    const handleRemoveMember = async (member) => {
      setBusyAction(`remove:${member.uid}`);
      setActionError('');
      try {
        await removeSpaceMember(space.id, member.uid);
        showToast('멤버를 내보냈습니다.');
      } catch (err) {
        setActionError(err?.message || '멤버 내보내기에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    return (
      <div className="list-container" style={{ paddingBottom: '90px' }}>
        <section className="list-section stack-gap">
          <div className="section-title-row" style={{ marginBottom: 0 }}>
            <h2>멤버 ({orderedMembers.length})</h2>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={handleCopyInviteLink}
            >
              초대 링크 복사
            </button>
          </div>

          <div className="filter-bar" style={{ marginTop: 0 }}>
            <input
              type="text"
              placeholder="멤버 이름 검색"
              aria-label="멤버 이름 검색"
              value={friendSearchQuery}
              onChange={(e) => setFriendSearchQuery(e.target.value)}
            />
            {friendSearchQuery && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setFriendSearchQuery('')}
              >
                지우기
              </button>
            )}
          </div>

          {isSpaceAdmin && (
            <div
              className="highlight-section"
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-base, 6px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                flexWrap: 'wrap'
              }}
            >
              <span className="sub-meta">
                초대 상태:{' '}
                <strong style={{ color: 'var(--color-text, #0f172a)' }}>
                  {space.inviteEnabled === false ? '잠김' : '허용'}
                </strong>
              </span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={busyAction === 'invite-lock'}
                  onClick={handleToggleInviteLock}
                >
                  {space.inviteEnabled === false ? '초대 허용' : '초대 잠금'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={busyAction === 'regen-invite'}
                  onClick={() => runArmed('regen-invite', handleRegenInvite)}
                >
                  {isArmed('regen-invite') ? '재발급 확인' : '초대 링크 재발급'}
                </button>
              </div>
            </div>
          )}

          {inlineToast && (
            <div className="success-banner" role="status">
              {inlineToast}
            </div>
          )}
          {actionError && (
            <div className="warning-banner" role="alert">
              {actionError}
            </div>
          )}
        </section>

        <section className="list-section">
          {displayedMembers.length === 0 ? (
            <p className="muted-text" style={{ textAlign: 'center', padding: '20px 0' }}>
              조건에 맞는 멤버가 없습니다.
            </p>
          ) : (
            <div className="divider-list">
              {displayedMembers.map((member) => {
                const isMemberOwner = member.uid === space.ownerUid;
                const isMemberAdmin = member.role === 'admin';
                const removeKey = `remove-member:${member.uid}`;

                return (
                  <div
                    key={member.uid}
                    className="list-item-row"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      flexWrap: 'wrap'
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        minWidth: 0
                      }}
                    >
                      <div
                        style={{
                          width: '34px',
                          height: '34px',
                          borderRadius: '50%',
                          backgroundColor: getAvatarBg(member.uid),
                          color: 'var(--color-text, #0f172a)',
                          fontSize: '0.8125rem',
                          fontWeight: 800,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0
                        }}
                      >
                        {(member.displayName || '멤').slice(0, 1)}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          flexWrap: 'wrap'
                        }}
                      >
                        <strong style={{ color: 'var(--color-text, #0f172a)' }}>
                          {member.displayName}
                        </strong>
                        {isMemberOwner && (
                          <span className="type-pill official">방장</span>
                        )}
                        {!isMemberOwner && isMemberAdmin && (
                          <span className="status-pill open">관리자</span>
                        )}
                      </div>
                    </div>

                    {isSpaceAdmin && !isMemberOwner && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          flexWrap: 'wrap'
                        }}
                      >
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={busyAction === `role:${member.uid}`}
                          onClick={() => handleToggleRole(member)}
                        >
                          {isMemberAdmin ? '관리자 해제' : '관리자 지정'}
                        </button>
                        {member.uid !== actorUid && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={busyAction === `remove:${member.uid}`}
                            onClick={() =>
                              runArmed(removeKey, () => handleRemoveMember(member))
                            }
                          >
                            {isArmed(removeKey) ? '내보내기 확인' : '내보내기'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {displayedMembers.length < filteredMembers.length && (
            <div ref={friendSentinelRef} className="infinite-scroll-sentinel">
              더 불러오는 중... ({displayedMembers.length} /{' '}
              {filteredMembers.length}명)
            </div>
          )}
        </section>
      </div>
    );
  }

  // Sub-tab: 'settings'
  if (spaceSubTab === 'settings') {
    const cleanMyName = myProfileForm.displayName.trim();
    const isMyNameValid = cleanMyName.length >= 1 && cleanMyName.length <= 20;
    const cleanSpaceName = spaceEditForm.name.trim();
    const isSpaceNameValid =
      cleanSpaceName.length >= 1 && cleanSpaceName.length <= 40;

    const handleSaveMyProfile = async (e) => {
      e.preventDefault();
      if (!actorUid || !isMyNameValid) return;
      setBusyAction('save-my-profile');
      setActionError('');
      try {
        const prevName = String(mySpaceProfile?.displayName || authorDisplayName || '').trim();
        await updateSpaceMemberProfile(space.id, actorUid, {
          displayName: cleanMyName,
          bankAccount: myProfileForm.bankAccount.trim()
        });
        if (cleanMyName !== prevName) {
          logActivityEvent({
            spaceId: space.id,
            visibility: 'space',
            eventType: 'profile_updated',
            category: 'games',
            actorUid,
            actorName: cleanMyName,
            title: space.name || '모임 공간',
            summary: `${prevName || '멤버'} → ${cleanMyName} (닉네임 변경)`,
            target: {
              kind: 'member',
              scopeKind: 'space',
              spaceId: space.id,
              memberUid: actorUid
            }
          });
        }
        showToast('내 공간 프로필이 저장되었습니다.');
      } catch (err) {
        setActionError(err?.message || '프로필 저장에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    const handleLeaveSpace = async () => {
      if (!actorUid || isOwner) return;
      setBusyAction('leave-space');
      setActionError('');
      try {
        await leaveSpace(space.id, actorUid);
        onNavigateMyHub?.();
      } catch (err) {
        setActionError(err?.message || '공간 나가기에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    const joinRequests = isSpaceAdmin ? getSpaceJoinRequestsList(space) : [];

    const handleApproveJoinReq = async (req) => {
      if (!isSpaceAdmin || !req?.uid || busyAction) return;
      setBusyAction(`approve-join:${req.uid}`);
      setActionError('');
      try {
        await approveSpaceJoinRequest(space.id, req.uid);
        logActivityEvent({
          spaceId: space.id,
          visibility: 'public',
          eventType: 'space_member_joined',
          category: 'games',
          actorUid: req.uid,
          actorName: req.displayName || '멤버',
          title: space.name || '모임',
          summary: `${req.displayName || '멤버'}님이 ${space.name || '모임'}에 합류했습니다.`,
          target: {
            kind: 'space',
            scopeKind: 'space',
            spaceId: space.id,
            spaceSubTab: 'friends'
          }
        });
        showToast(`${req.displayName || '회원'}님의 가입을 승인했습니다.`);
      } catch (err) {
        setActionError(err?.message || '가입 승인에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    const handleRejectJoinReq = async (req) => {
      if (!isSpaceAdmin || !req?.uid || busyAction) return;
      setBusyAction(`reject-join:${req.uid}`);
      setActionError('');
      try {
        await rejectSpaceJoinRequest(space.id, req.uid);
        showToast('가입 신청을 반려했습니다.');
      } catch (err) {
        setActionError(err?.message || '가입 반려에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    const handleSaveSpaceInfo = async (e) => {
      e.preventDefault();
      if (!isSpaceAdmin || !isSpaceNameValid) return;
      setBusyAction('save-space');
      setActionError('');
      try {
        await updateSpace(space.id, {
          name: cleanSpaceName,
          description: spaceEditForm.description.trim(),
          category: spaceEditForm.category || 'social',
          visibility: normalizeSpaceVisibility(spaceEditForm.visibility),
          joinPolicy: normalizeSpaceJoinPolicy(spaceEditForm.joinPolicy),
          settings: {
            ...(space.settings || {}),
            allowMemberPost: spaceEditForm.allowMemberPost,
            allowMemberMeeting: spaceEditForm.allowMemberMeeting
          }
        });
        showToast('모임 운영 설정이 저장되었습니다.');
      } catch (err) {
        setActionError(err?.message || '모임 설정 저장에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    const handleTransferOwnership = async () => {
      if (!isOwner || !transferTargetUid) return;
      setBusyAction('transfer-owner');
      setActionError('');
      try {
        await transferSpaceOwnership(space.id, transferTargetUid);
        showToast('방장 권한을 위임했습니다.');
      } catch (err) {
        setActionError(err?.message || '소유권 위임에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    const handleDeleteSpace = async () => {
      if (!isOwner) return;
      setBusyAction('delete-space');
      setActionError('');
      try {
        await deleteSpace(space.id);
        onNavigateMyHub?.();
      } catch (err) {
        setActionError(err?.message || '공간 삭제에 실패했습니다.');
      } finally {
        setBusyAction('');
      }
    };

    return (
      <div className="list-container" style={{ paddingBottom: '90px' }}>
        {inlineToast && (
          <section className="list-section" style={{ paddingBottom: '10px' }}>
            <div className="success-banner" role="status">
              {inlineToast}
            </div>
          </section>
        )}
        {actionError && (
          <section className="list-section" style={{ paddingBottom: '10px' }}>
            <div className="warning-banner" role="alert">
              {actionError}
            </div>
          </section>
        )}

        {/* Member Profile Section */}
        {actorUid && (
          <section className="list-section stack-gap">
            <h2>내 공간 프로필</h2>
            <form onSubmit={handleSaveMyProfile} className="stack-gap">
              <div className="form-grid">
                <div className="form-field">
                  <label htmlFor="space-my-name">닉네임 *</label>
                  <input
                    id="space-my-name"
                    type="text"
                    required
                    maxLength={20}
                    placeholder="1~20자"
                    value={myProfileForm.displayName}
                    onChange={(e) =>
                      setMyProfileForm({
                        ...myProfileForm,
                        displayName: e.target.value
                      })
                    }
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="space-my-bank">정산 계좌</label>
                  <input
                    id="space-my-bank"
                    type="text"
                    maxLength={80}
                    placeholder="은행 계좌번호 (예금주)"
                    value={myProfileForm.bankAccount}
                    onChange={(e) =>
                      setMyProfileForm({
                        ...myProfileForm,
                        bankAccount: e.target.value
                      })
                    }
                  />
                </div>
              </div>
              <div className="btn-row">
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={
                    busyAction === 'save-my-profile' || !isMyNameValid
                  }
                >
                  {busyAction === 'save-my-profile' ? '저장 중...' : '저장'}
                </button>
              </div>
            </form>

            <div
              style={{
                paddingTop: '10px',
                borderTop: '1px solid var(--color-divider, #e2e8f0)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                flexWrap: 'wrap'
              }}
            >
              {isOwner ? (
                <span className="sub-meta">
                  방장은 위임 또는 삭제 후 나갈 수 있습니다.
                </span>
              ) : (
                <span className="sub-meta">공간 탈퇴</span>
              )}
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={isOwner || busyAction === 'leave-space'}
                onClick={() => runArmed('leave-space', handleLeaveSpace)}
              >
                {isArmed('leave-space') ? '나가기 확인' : '공간 나가기'}
              </button>
            </div>
          </section>
        )}

        {/* Owner / Admin Space Management Section */}
        {isSpaceAdmin && (
          <>
            {joinRequests.length > 0 && (
              <section className="list-section stack-gap">
                <div className="section-title-row">
                  <h2>가입 요청 ({joinRequests.length})</h2>
                </div>
                <div className="divider-list">
                  {joinRequests.map((req) => {
                    const rejectKey = `reject-join:${req.uid}`;
                    return (
                      <div key={req.uid} className="list-item-row space-join-request-row">
                        <div className="community-row-main">
                          <div className="community-row-top">
                            <strong className="community-row-title">
                              {req.displayName}
                            </strong>
                            {req.requestedAt && (
                              <span className="sub-meta">
                                {String(req.requestedAt).slice(0, 10)}
                              </span>
                            )}
                          </div>
                          {req.message && (
                            <div className="community-row-desc">{req.message}</div>
                          )}
                        </div>
                        <div className="btn-row" style={{ flexShrink: 0 }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={Boolean(busyAction)}
                            onClick={() => handleApproveJoinReq(req)}
                          >
                            승인
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={Boolean(busyAction)}
                            onClick={() =>
                              runArmed(rejectKey, () => handleRejectJoinReq(req))
                            }
                          >
                            {isArmed(rejectKey) ? '반려 확인' : '반려'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <section className="list-section stack-gap">
              <h2>모임 운영 설정</h2>
              <form onSubmit={handleSaveSpaceInfo} className="stack-gap">
                <div className="form-grid">
                  <div className="form-field">
                    <label htmlFor="space-edit-name">모임명 *</label>
                    <input
                      id="space-edit-name"
                      type="text"
                      required
                      maxLength={40}
                      value={spaceEditForm.name}
                      onChange={(e) =>
                        setSpaceEditForm({
                          ...spaceEditForm,
                          name: e.target.value
                        })
                      }
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor="space-edit-category">카테고리</label>
                    <select
                      id="space-edit-category"
                      value={spaceEditForm.category}
                      onChange={(e) =>
                        setSpaceEditForm({
                          ...spaceEditForm,
                          category: e.target.value
                        })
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
                  <label htmlFor="space-edit-desc">한 줄 소개</label>
                  <input
                    id="space-edit-desc"
                    type="text"
                    maxLength={200}
                    placeholder="모임 소개"
                    value={spaceEditForm.description}
                    onChange={(e) =>
                      setSpaceEditForm({
                        ...spaceEditForm,
                        description: e.target.value
                      })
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
                          spaceEditForm.visibility === 'private' ? 'active' : ''
                        }`}
                        onClick={() =>
                          setSpaceEditForm({
                            ...spaceEditForm,
                            visibility: 'private'
                          })
                        }
                      >
                        비공개
                      </button>
                      <button
                        type="button"
                        className={`ranking-seg-btn ${
                          spaceEditForm.visibility === 'public' ? 'active' : ''
                        }`}
                        onClick={() =>
                          setSpaceEditForm({
                            ...spaceEditForm,
                            visibility: 'public'
                          })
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
                          spaceEditForm.joinPolicy === 'open' ? 'active' : ''
                        }`}
                        onClick={() =>
                          setSpaceEditForm({
                            ...spaceEditForm,
                            joinPolicy: 'open'
                          })
                        }
                      >
                        바로 가입
                      </button>
                      <button
                        type="button"
                        className={`ranking-seg-btn ${
                          spaceEditForm.joinPolicy === 'approval' ? 'active' : ''
                        }`}
                        onClick={() =>
                          setSpaceEditForm({
                            ...spaceEditForm,
                            joinPolicy: 'approval'
                          })
                        }
                      >
                        방장 승인
                      </button>
                    </div>
                  </div>
                </div>

                <div className="divider-list">
                  <div
                    className="list-item-row"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <span>멤버 글 작성</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={spaceEditForm.allowMemberPost}
                      aria-label="멤버 글 작성"
                      className={`calendar-switch ${
                        spaceEditForm.allowMemberPost ? 'is-on' : ''
                      }`}
                      onClick={() =>
                        setSpaceEditForm((prev) => ({
                          ...prev,
                          allowMemberPost: !prev.allowMemberPost
                        }))
                      }
                    >
                      <span className="calendar-switch-thumb">
                        <span className="calendar-switch-dash" />
                      </span>
                    </button>
                  </div>
                  <div
                    className="list-item-row"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <span>멤버 일정 등록</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={spaceEditForm.allowMemberMeeting}
                      aria-label="멤버 일정 등록"
                      className={`calendar-switch ${
                        spaceEditForm.allowMemberMeeting ? 'is-on' : ''
                      }`}
                      onClick={() =>
                        setSpaceEditForm((prev) => ({
                          ...prev,
                          allowMemberMeeting: !prev.allowMemberMeeting
                        }))
                      }
                    >
                      <span className="calendar-switch-thumb">
                        <span className="calendar-switch-dash" />
                      </span>
                    </button>
                  </div>
                </div>

                <div className="btn-row">
                  <button
                    type="submit"
                    className="btn btn-primary btn-sm"
                    disabled={
                      busyAction === 'save-space' || !isSpaceNameValid
                    }
                  >
                    {busyAction === 'save-space' ? '저장 중...' : '설정 저장'}
                  </button>
                </div>
              </form>

            {isOwner && (
              <div
                className="stack-gap"
                style={{
                  paddingTop: '12px',
                  borderTop: '1px solid var(--color-divider, #e2e8f0)'
                }}
              >
                <h3>방장 위임</h3>
                {otherMembers.length === 0 ? (
                  <p className="muted-text">위임할 다른 멤버가 없습니다.</p>
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      gap: '8px',
                      alignItems: 'center',
                      flexWrap: 'wrap'
                    }}
                  >
                    <select
                      aria-label="방장 위임 대상"
                      value={transferTargetUid}
                      onChange={(e) => setTransferTargetUid(e.target.value)}
                      style={{
                        flex: 1,
                        minWidth: '160px',
                        height: '36px',
                        padding: '6px 10px',
                        borderRadius: 'var(--radius-base, 6px)',
                        border: '1px solid var(--color-border, #cbd5e1)',
                        background: 'var(--color-surface, #ffffff)',
                        color: 'var(--color-text, #0f172a)'
                      }}
                    >
                      {otherMembers.map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {m.displayName}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={
                        !transferTargetUid || busyAction === 'transfer-owner'
                      }
                      onClick={() =>
                        runArmed('transfer-owner', handleTransferOwnership)
                      }
                    >
                      {isArmed('transfer-owner') ? '위임 확인' : '방장 위임'}
                    </button>
                  </div>
                )}

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'flex-end',
                    paddingTop: '8px'
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={busyAction === 'delete-space'}
                    onClick={() => runArmed('delete-space', handleDeleteSpace)}
                  >
                    {isArmed('delete-space') ? '삭제 확인' : '공간 삭제'}
                  </button>
                </div>
              </div>
            )}
          </section>
          </>
        )}
      </div>
    );
  }

  // Sub-tab: 'home' (Default Dedicated Space Home)
  const displayedLounges = openLoungeMeetings.slice(0, 5);
  const previewMembers = orderedMembers.slice(0, 8);

  return (
    <div className="list-container" style={{ paddingBottom: '90px' }}>
      {/* Space Header Card */}
      <section className="list-section space-home-hero">
        <div className="summary-header" style={{ marginBottom: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <h2 style={{ color: 'var(--color-text, #0f172a)' }}>{space.name}</h2>
            <span className="status-pill open">{orderedMembers.length}명</span>
          </div>
          <div className="space-home-actions">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={handleCopyInviteLink}
            >
              초대 링크 복사
            </button>
            {canCreateSpaceMeeting && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setShowCreateForm((prev) => !prev)}
              >
                {showCreateForm ? '닫기' : '+ 일정 등록'}
              </button>
            )}
          </div>
        </div>

        {space.description && (
          <p className="muted-text" style={{ marginTop: '4px' }}>
            {space.description}
          </p>
        )}

        {inlineToast && (
          <div className="success-banner" role="status" style={{ marginTop: '10px' }}>
            {inlineToast}
          </div>
        )}
        {actionError && (
          <div className="warning-banner" role="alert" style={{ marginTop: '10px' }}>
            {actionError}
          </div>
        )}
      </section>

      {showCreateForm && canCreateSpaceMeeting && renderCalendarCreateForm()}

      {/* Space Open Lounges (top 5) */}
      {openLoungeMeetings.length > 0 && (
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
              <h2>모임 대기실 ({openLoungeMeetings.length})</h2>
              <span className="sub-meta">최신 {displayedLounges.length}개</span>
            </div>
            <button
              type="button"
              className="btn-link"
              onClick={() => onChangeSpaceSubTab?.('meetings')}
            >
              전체보기
            </button>
          </div>

          <div className="divider-list lounge-divider-list">
            {displayedLounges.map((m) => {
              const formattedLine = formatScheduleDetailText(m);
              const applicants = m.applicants || [];
              const confirmed = m.confirmedParticipants || [];
              const isAttendee =
                Boolean(actorUid) &&
                (applicants.includes(actorUid) ||
                  confirmed.includes(actorUid) ||
                  m.hostUid === actorUid ||
                  m.treasurerUid === actorUid);

              return (
                <div
                  key={m.id}
                  role="button"
                  tabIndex={0}
                  className="list-item-row open-lounge-item-row"
                  onClick={() => handleOpenMeetingFromSpace(m.id, 'lounge')}
                  onKeyDown={(e) =>
                    e.key === 'Enter' &&
                    handleOpenMeetingFromSpace(m.id, 'lounge')
                  }
                >
                  <div className="schedule-bullet-indicator" aria-hidden="true">
                    <span className="schedule-bullet-square" />
                    <span className="schedule-bullet-emoji">📅</span>
                  </div>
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
                        style={{ fontSize: '0.6875rem', padding: '2px 6px' }}
                      >
                        마감
                      </span>
                    )}
                    {m.status !== 'settled' && isAttendee && (
                      <span className="lounge-attend-badge">참석 중</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Space Upcoming Schedules */}
      <section className="list-section schedule-list-section">
        <div className="section-title-row">
          <h2>진행 예정 일정 ({upcomingMeetings.length})</h2>
          <button
            type="button"
            className="btn-link"
            onClick={() => onChangeSpaceSubTab?.('meetings')}
          >
            전체보기
          </button>
        </div>

        {upcomingMeetings.length === 0 ? (
          <p className="muted-text">현재 예정된 일정이 없습니다.</p>
        ) : (
          <div className="divider-list">
            {upcomingMeetings.map((m) => (
              <div
                key={m.id}
                role="button"
                tabIndex={0}
                className="list-item-row"
                onClick={() => handleOpenMeetingFromSpace(m.id, null)}
                onKeyDown={(e) =>
                  e.key === 'Enter' && handleOpenMeetingFromSpace(m.id, null)
                }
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
                <strong
                  style={{
                    fontSize: '0.875rem',
                    color: 'var(--color-text, #0f172a)',
                    wordBreak: 'keep-all',
                    lineHeight: 1.4,
                    flex: 1
                  }}
                >
                  {formatScheduleDetailText(m)}
                </strong>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Space Twitter Feed */}
      <section className="list-section stack-gap">
        <h2 style={{ margin: 0 }}>메세지</h2>
        <TweetFeed
          posts={spacePosts}
          activityItems={spaceActivityItems}
          mentionItems={spaceMentionItems}
          unreadMentionCount={spaceUnreadMentionCount}
          lastMentionSeenAt={lastMentionSeenAt}
          mentionCandidatesBySpace={{ [space.id]: spaceMentionCandidates }}
          defaultMentionCandidates={spaceMentionCandidates}
          openMentionsNonce={openMentionsNonce}
          canonicalUid={actorUid}
          authorName={authorDisplayName}
          userUids={spaceUserUids}
          adminSpaceIds={isSpaceAdmin ? [space.id] : []}
          spaceNamesMap={{ [space.id]: space.name }}
          focusPostIntent={focusPostIntent}
          showCategoryBar={true}
          onToggleLike={onTogglePostLike}
          onTogglePin={onTogglePostPin}
          onDeletePost={onDeletePost}
          onRepost={onCreatePost}
          onAddReply={onAddPostReply}
          onDeleteReply={onDeletePostReply}
          onToggleReplyLike={onToggleReplyLike}
          onMarkMentionsSeen={onMarkMentionsSeen}
          onOpenActivityTarget={onOpenActivityTarget}
          onOpenMeeting={(attached) => {
            if (attached?.id) {
              handleOpenMeetingFromSpace(attached.id, null);
            }
          }}
        />
      </section>

      {/* Space Member Preview */}
      <section className="list-section stack-gap">
        <div className="section-title-row" style={{ marginBottom: 0 }}>
          <h2>멤버 ({orderedMembers.length})</h2>
          <button
            type="button"
            className="btn-link"
            onClick={() => onChangeSpaceSubTab?.('friends')}
          >
            전체 친구
          </button>
        </div>

        <div className="space-member-preview-grid">
          {previewMembers.map((member) => (
            <span
              key={member.uid}
              className="member-chip"
              style={{ color: 'var(--color-text, #0f172a)' }}
            >
              {member.displayName}
              {member.role === 'owner'
                ? ' · 방장'
                : member.role === 'admin'
                  ? ' · 관리자'
                  : ''}
            </span>
          ))}
        </div>
      </section>

      {canPostInSpace && onCreatePost && (
        <FloatingTweetComposer
          key={space.id}
          canonicalUid={actorUid}
          authorName={authorDisplayName}
          targetSpaces={[{ id: space.id, label: space.name }]}
          defaultSpaceId={space.id}
          lockSpaceId={space.id}
          attachableMeetings={attachableMeetings}
          mentionCandidatesBySpace={{ [space.id]: spaceMentionCandidates }}
          defaultMentionCandidates={spaceMentionCandidates}
          placeholder="메세지를 남겨보세요 (#해시태그 · @멘션)"
          closeNonce={(openMentionsNonce || 0) + (focusPostIntent?.nonce || 0)}
          onCreatePost={onCreatePost}
        />
      )}
    </div>
  );
}
