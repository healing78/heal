import React, { Suspense, useState, useMemo, useRef, useEffect } from 'react';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import {
  canCreateMeeting,
  REGION_GROUPS,
  isAdminUser,
  cleanScheduleLocation,
  detectRegionFromText
} from '../core/communityRules';
import {
  buildScheduleRowStats,
  compareMeetingsLatestFirst,
  getTodayDateString,
  isActiveOpenLounge
} from '../core/routeMeta';
import {
  buildUpcomingBirthdayEntries,
  filterBirthdaysWithinDays
} from '../core/birthdayRules';
import {
  canAccessPrivateMeeting,
  canManageSpace,
  canViewHealing78Meeting,
  isHealing78SecretMeeting
} from '../core/spaceRules';
import BungRecordsTab from '../components/BungRecordsTab';
import ErrorBoundary from '../components/ErrorBoundary';

const MeetingDetailPage = lazyWithRetry(() => import('./MeetingDetailPage'));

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


function formatKoreanFullDate(dateStr) {
  const clean = String(dateStr || '2026-11-04').slice(0, 10);
  const parts = clean.split('-');
  const year = Number(parts[0]) || 2026;
  const month = Number(parts[1]) || 11;
  const day = Number(parts[2]) || 4;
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
    mtg.dateOnly || String(mtg.date || '').slice(0, 10) || '2026-11-04';
  const parts = rawDate.split('-');
  const year = Number(parts[0]) || 2026;
  const month = Number(parts[1]) || 11;
  const day = Number(parts[2]) || 4;

  const dateObj = new Date(year, month - 1, day);
  const weekday = WEEKDAY_SHORT_KO[dateObj.getDay()] || '';

  let timeRangeText = '하루 종일';
  if (!mtg.allDay) {
    const startTime =
      mtg.startTime || String(mtg.date || '').slice(11, 16) || '19:00';
    const endTime = mtg.endTime || addHoursToTime(startTime, 4);
    timeRangeText = `${formatKoreanAmPm(startTime)} - ${formatKoreanAmPm(endTime)}`;
  }

  // Display strictly the clean schedule location input; exclude 1차/2차 round details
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

export function isPastMeeting(mtg, todayStr = getTodayDateString()) {
  const targetDate =
    mtg.endDateOnly || mtg.dateOnly || String(mtg.date || '').slice(0, 10);
  if (!targetDate) return false;
  if (targetDate < todayStr) return true;
  if (mtg.status === 'settled') return true;
  return false;
}

export default function MeetingsPage({
  currentUser,
  members,
  meetings,
  communityConfig,
  selectedMeetingId,
  selectedMeetingSubView,
  onSelectMeetingId,
  onSelectMeetingSubView,
  onShareMeeting,
  onToggleApplyMeeting,
  onCreateMeeting,
  onUpdateMeeting,
  onRecordLoungeVisitor,
  onAdminSaveMeeting,
  onDeleteMeeting,
  onUpdateMemberProfile,
  onSettleMeeting,
  onRollbackMeeting,
  onResettleMeetingRegion,
  onRegenerateInviteToken = null,
  onOpenMeetingGameRoom = null,
  activeMeetingGameRooms = [],
  meetingNavIntent = null,
  mySpaces = [],
  myPrivateMeetings = [],
  onOpenPrivateMeeting = null,
  onOpenBirthdayPost = null,
  canonicalUid = '',
  onNavigateTab
}) {
  const [subTab, setSubTab] = useState('open'); // 'open' | 'past' | 'mine' | 'records'
  const [scopeFilter, setScopeFilter] = useState('ALL'); // 'ALL' | 'healing78' | 'mine'
  const [showAllBirthdays, setShowAllBirthdays] = useState(false);
  const [showAllLounges, setShowAllLounges] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createWarning, setCreateWarning] = useState('');

  const adminUser = isAdminUser(currentUser, communityConfig);
  const activeSubTab = !adminUser && subTab === 'records' ? 'open' : subTab;
  const [displayLimit, setDisplayLimit] = useState(25);
  const sentinelRef = useRef(null);

  const defaultDate = getTodayDateString();

  const [newSchedule, setNewSchedule] = useState({
    title: '',
    dateOnly: defaultDate,
    endDateOnly: defaultDate,
    startTime: '12:00',
    endTime: '13:00',
    allDay: false,
    placeDetail: '',
    advanceDeposit: '',
    requestAttendance: true,
    isSecret: false,
    scoreEnabled: false
  });

  const hostEligible = currentUser ? canCreateMeeting(currentUser) : false;

  // If a specific schedule ID is selected (/meetings/26110701), resolve its data
  const activeMeeting = selectedMeetingId
    ? meetings.find((m) => String(m.id) === String(selectedMeetingId))
    : null;

  const handleOpenCreateModal = () => {
    if (!currentUser) {
      if (onNavigateTab) onNavigateTab('login');
      return;
    }
    if (!hostEligible) {
      setCreateWarning(
        `일정 등록은 최소 1회 이상 참석한 회원만 가능합니다. (현재 내 참석 횟수: ${currentUser.attendanceCount}회)`
      );
      setShowCreateForm(false);
      return;
    }
    setCreateWarning('');
    setShowCreateForm((prev) => !prev);
  };

  const handleStartDateChange = (nextDate) => {
    setNewSchedule((prev) => ({
      ...prev,
      dateOnly: nextDate,
      endDateOnly:
        prev.endDateOnly < nextDate ? nextDate : prev.endDateOnly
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
    if (!newSchedule.title.trim()) return;

    const placeInput = newSchedule.placeDetail.trim();
    const titleInput = newSchedule.title.trim();
    const detectedFromPlace = detectRegionFromText(placeInput);
    const detectedFromTitle = detectRegionFromText(titleInput);
    const detected = detectedFromPlace.recognized ? detectedFromPlace : detectedFromTitle;
    const resolvedRegion = detected.recognized ? detected.group.name : '';

    const isSecret = Boolean(newSchedule.isSecret);
    const created = await onCreateMeeting({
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
      visibility: isSecret ? 'secret' : 'public',
      scoreEnabled: isSecret ? Boolean(newSchedule.scoreEnabled) : true,
      treasurerUid: currentUser.uid,
      type: 'Casual',
      rounds: placeInput ? [{ id: 'r-1', placeName: placeInput, mapUrl: '' }] : []
    });

    const resetDate = getTodayDateString();
    setNewSchedule({
      title: '',
      dateOnly: resetDate,
      endDateOnly: resetDate,
      startTime: '12:00',
      endTime: '13:00',
      allDay: false,
      placeDetail: '',
      region: '',
      advanceDeposit: '',
      requestAttendance: true,
      isSecret: false,
      scoreEnabled: false
    });
    setSubTab('open');
    setShowCreateForm(false);
  };

  const todayStr = getTodayDateString();

  const actorUid = String(canonicalUid || currentUser?.uid || '');

  const userUids = useMemo(() => {
    const set = new Set();
    if (actorUid) set.add(actorUid);
    if (currentUser?.uid) set.add(String(currentUser.uid));
    if (Array.isArray(currentUser?.subUids)) {
      currentUser.subUids.forEach((u) => {
        if (u) set.add(String(u));
      });
    }
    return set;
  }, [actorUid, currentUser]);

  const spaceById = useMemo(() => {
    const map = new Map();
    (mySpaces || []).forEach((sp) => {
      if (sp?.id) map.set(String(sp.id), sp);
    });
    return map;
  }, [mySpaces]);

  const hasOtherSpaces = useMemo(
    () => (mySpaces || []).length > 0 || (myPrivateMeetings || []).length > 0,
    [mySpaces, myPrivateMeetings]
  );

  const effectiveScope = hasOtherSpaces ? scopeFilter : 'healing78';

  // Reset infinite scroll limit when switching tabs, scope, or birthday toggle
  useEffect(() => {
    setDisplayLimit(25);
  }, [activeSubTab, effectiveScope, showAllBirthdays]);

  const visibleMeetings = useMemo(() => {
    return (meetings || []).filter((m) =>
      canViewHealing78Meeting(m, currentUser, communityConfig)
    );
  }, [meetings, currentUser, communityConfig]);

  const accessiblePrivateMeetings = useMemo(() => {
    return (myPrivateMeetings || []).filter((pm) => {
      if (!pm?.id) return false;
      const isSpaceMtg =
        pm.scopeType === 'space' ||
        (pm.scopeType !== 'standalone' && Boolean(pm.spaceId));
      const space = isSpaceMtg ? spaceById.get(String(pm.spaceId)) || null : null;
      return canAccessPrivateMeeting(actorUid, pm, space);
    });
  }, [myPrivateMeetings, spaceById, actorUid]);

  const unifiedEntries = useMemo(() => {
    const entries = [];

    if (effectiveScope !== 'mine') {
      for (const m of visibleMeetings) {
        const stats = buildScheduleRowStats(m, userUids, todayStr);
        const isPast = isPastMeeting(m, todayStr);
        const canAccessLounge =
          isActiveOpenLounge(m, todayStr, { requireApprovedOrDue: true }) &&
          (stats.isAttendee || adminUser);
        entries.push({
          key: `healing78:${m.id}`,
          sourceKind: 'healing78',
          sourceTag: isHealing78SecretMeeting(m) ? '비밀' : '힐링78',
          spaceId: null,
          meeting: m,
          isPast,
          canAccessLounge,
          ...stats
        });
      }
    }

    if (effectiveScope !== 'healing78') {
      for (const pm of accessiblePrivateMeetings) {
        const isSpaceMtg =
          pm.scopeType === 'space' ||
          (pm.scopeType !== 'standalone' && Boolean(pm.spaceId));
        const space = isSpaceMtg
          ? spaceById.get(String(pm.spaceId)) || null
          : null;
        const sourceTag = isSpaceMtg ? space?.name || '모임' : '번개';
        const stats = buildScheduleRowStats(pm, userUids, todayStr);
        const isPast = isPastMeeting(pm, todayStr);
        const isSpaceAdmin = Boolean(space && canManageSpace(actorUid, space));
        const canAccessLounge =
          isActiveOpenLounge(pm, todayStr, { requireApprovedOrDue: false }) &&
          (stats.isAttendee || isSpaceAdmin || !isSpaceMtg);
        entries.push({
          key: `private:${pm.id}`,
          sourceKind: isSpaceMtg ? 'space' : 'standalone',
          sourceTag,
          spaceId: pm.spaceId || null,
          meeting: pm,
          isPast,
          canAccessLounge,
          ...stats
        });
      }
    }

    return entries;
  }, [
    effectiveScope,
    visibleMeetings,
    accessiblePrivateMeetings,
    spaceById,
    userUids,
    actorUid,
    adminUser,
    todayStr
  ]);

  const openLounges = useMemo(() => {
    return unifiedEntries
      .filter((e) => e.canAccessLounge)
      .sort((a, b) => compareMeetingsLatestFirst(a.meeting, b.meeting));
  }, [unifiedEntries]);

  const displayedOpenLounges = showAllLounges
    ? openLounges
    : openLounges.slice(0, 5);

  const openCount = useMemo(
    () => unifiedEntries.filter((e) => !e.isPast).length,
    [unifiedEntries]
  );

  const pastCount = useMemo(
    () => unifiedEntries.filter((e) => e.isPast).length,
    [unifiedEntries]
  );

  const upcomingBirthdayEntries = useMemo(() => {
    if (effectiveScope === 'mine') return [];
    return buildUpcomingBirthdayEntries(members, todayStr).map((b) => ({
      ...b,
      isBirthday: true,
      sortDate: b.solarDateOnly
    }));
  }, [effectiveScope, members, todayStr]);

  const nearBirthdayEntries = useMemo(
    () => filterBirthdaysWithinDays(upcomingBirthdayEntries, 7),
    [upcomingBirthdayEntries]
  );

  const activeBirthdayEntries = showAllBirthdays
    ? upcomingBirthdayEntries
    : nearBirthdayEntries;

  const filteredEntries = useMemo(() => {
    return unifiedEntries.filter((e) => {
      if (activeSubTab === 'open') return !e.isPast;
      if (activeSubTab === 'past' || activeSubTab === 'settled') return e.isPast;
      if (activeSubTab === 'mine') return e.isAttendee;
      return true;
    });
  }, [unifiedEntries, activeSubTab]);

  // Sort chronologically and group by Year-Month
  // For past meetings, sort in descending order (most recent first)
  const isPastTab = activeSubTab === 'past' || activeSubTab === 'settled';
  const sortedEntries = useMemo(() => {
    const meetingItems = filteredEntries.map((e) => ({
      ...e,
      isBirthday: false,
      sortDate: String(e.meeting.date || e.meeting.dateOnly || '')
    }));
    const combined =
      activeSubTab === 'open'
        ? [...meetingItems, ...activeBirthdayEntries]
        : meetingItems;

    return combined.sort((a, b) => {
      const da = String(a.sortDate || '');
      const db = String(b.sortDate || '');
      return isPastTab ? db.localeCompare(da) : da.localeCompare(db);
    });
  }, [
    filteredEntries,
    activeSubTab,
    activeBirthdayEntries,
    isPastTab
  ]);

  // Infinite Scroll slice
  const displayedEntries = useMemo(() => {
    return sortedEntries.slice(0, displayLimit);
  }, [sortedEntries, displayLimit]);

  // Infinite Scroll Observer
  useEffect(() => {
    if (!sentinelRef.current) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setDisplayLimit((prev) => {
            if (prev < sortedEntries.length) {
              return prev + 25;
            }
            return prev;
          });
        }
      },
      { rootMargin: '250px' }
    );

    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [sortedEntries.length, activeSubTab, effectiveScope, showAllBirthdays]);

  const monthGroups = useMemo(() => {
    const groups = [];
    for (const entry of displayedEntries) {
      const meta = entry.isBirthday
        ? buildScheduleMeta({
            dateOnly: entry.solarDateOnly,
            allDay: true,
            title: entry.realName
          })
        : buildScheduleMeta(entry.meeting);
      let group = groups.find((g) => g.monthKey === meta.monthKey);
      if (!group) {
        group = {
          monthKey: meta.monthKey,
          monthLabel: meta.monthLabel,
          items: []
        };
        groups.push(group);
      }
      group.items.push({ entry, mtg: entry.meeting || null, meta });
    }
    return groups;
  }, [displayedEntries]);

  const openPicker = (e) => {
    if (typeof e.target.showPicker === 'function') {
      try {
        e.target.showPicker();
      } catch {
        // Fallback to default browser behavior
      }
    }
  };

  // If a specific schedule ID is selected (/meetings/26110701), render its dedicated page
  // IMPORTANT: Placed after all Hook declarations to strictly uphold React Rules of Hooks (Error #300 prevention)
  if (activeMeeting) {
    return (
      <ErrorBoundary onReset={() => onSelectMeetingId(null)}>
        <Suspense
          fallback={
            <div
              style={{
                padding: '40px 16px',
                textAlign: 'center',
                color: 'var(--text-muted, #64748b)',
                fontSize: '0.875rem'
              }}
            >
              모임 상세 화면을 불러오는 중...
            </div>
          }
        >
          <MeetingDetailPage
          meeting={activeMeeting}
          allMeetings={meetings}
          currentUser={currentUser}
          members={members}
          communityConfig={communityConfig}
          initialSubView={selectedMeetingSubView}
          onUpdateSubView={onSelectMeetingSubView}
          onBackToList={() => onSelectMeetingId(null)}
          onShareMeeting={onShareMeeting}
          onToggleApplyMeeting={onToggleApplyMeeting}
          onUpdateMeeting={onUpdateMeeting}
          onRecordLoungeVisitor={onRecordLoungeVisitor}
          onAdminSaveMeeting={onAdminSaveMeeting}
          onDeleteMeeting={onDeleteMeeting}
          onUpdateMemberProfile={onUpdateMemberProfile}
          onSettleMeeting={onSettleMeeting}
          onRollbackMeeting={onRollbackMeeting}
          onResettleMeetingRegion={onResettleMeetingRegion}
          onRegenerateInviteToken={onRegenerateInviteToken}
          onOpenMeetingGameRoom={onOpenMeetingGameRoom}
          activeMeetingGameRooms={activeMeetingGameRooms}
          initialLoungeTab={meetingNavIntent?.loungeTab || null}
          initialFocusSection={meetingNavIntent?.focusSection || null}
          navIntentNonce={meetingNavIntent?.nonce || 0}
          onNavigateTab={onNavigateTab}
        />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <div className="list-container" style={{ paddingBottom: '90px' }}>
      {/* Page Header & Register Schedule Button */}
      <section className="list-section">
        <div className="section-title-row">
          <h2>일정 목록</h2>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={handleOpenCreateModal}
          >
            {showCreateForm ? '닫기' : '+ 일정 등록'}
          </button>
        </div>

        {createWarning && (
          <div className="warning-banner" role="alert">
            ⚠️ {createWarning}
          </div>
        )}

        {((hasOtherSpaces && activeSubTab !== 'records') ||
          (activeSubTab === 'open' &&
            effectiveScope !== 'mine' &&
            upcomingBirthdayEntries.length > 0)) && (
          <div
            className="home-feed-filter-bar"
            style={{ marginBottom: '10px' }}
            role="tablist"
            aria-label="일정 범위 및 생일 필터"
          >
            {hasOtherSpaces &&
              activeSubTab !== 'records' &&
              [
                { key: 'ALL', label: '전체' },
                { key: 'healing78', label: '힐링78' },
                { key: 'mine', label: '내 모임' }
              ].map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  role="tab"
                  aria-selected={effectiveScope === chip.key}
                  className={`home-feed-filter-chip ${
                    effectiveScope === chip.key ? 'active' : ''
                  }`}
                  onClick={() => setScopeFilter(chip.key)}
                >
                  {chip.label}
                </button>
              ))}
            {activeSubTab === 'open' &&
              effectiveScope !== 'mine' &&
              upcomingBirthdayEntries.length > 0 && (
                <button
                  type="button"
                  aria-pressed={showAllBirthdays}
                  className={`home-feed-filter-chip ${
                    showAllBirthdays ? 'active' : ''
                  }`}
                  style={hasOtherSpaces ? { marginLeft: 'auto' } : undefined}
                  onClick={() => setShowAllBirthdays((prev) => !prev)}
                >
                  <span className="rose-only" aria-hidden="true">
                    🎂{' '}
                  </span>
                  전체 생일 ({upcomingBirthdayEntries.length})
                </button>
              )}
          </div>
        )}

        {/* Sub-tabs */}
        <div className="meetings-subtab-bar">
          <button
            type="button"
            className={`meetings-subtab-btn ${activeSubTab === 'open' ? 'active' : ''}`}
            onClick={() => setSubTab('open')}
          >
            지금·예정 ({openCount})
          </button>
          <button
            type="button"
            className={`meetings-subtab-btn ${activeSubTab === 'past' || activeSubTab === 'settled' ? 'active' : ''}`}
            onClick={() => setSubTab('past')}
          >
            지나간 일정 ({pastCount})
          </button>
          {currentUser && (
            <button
              type="button"
              className={`meetings-subtab-btn ${activeSubTab === 'mine' ? 'active' : ''}`}
              onClick={() => setSubTab('mine')}
            >
              내 일정
            </button>
          )}
          {adminUser && (
            <button
              type="button"
              className={`meetings-subtab-btn ${activeSubTab === 'records' ? 'active' : ''}`}
              onClick={() => setSubTab('records')}
            >
              🔒 벙기록 ({visibleMeetings.length})
            </button>
          )}
        </div>
      </section>

      {/* Calendar-Style Schedule Registration Card */}
      {showCreateForm && (
        <section className="list-section calendar-create-section">
          <form onSubmit={handleSubmitNewSchedule}>
            <div className="calendar-create-card">
              {/* Row 1: Schedule Title */}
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

              {/* Row 2: Start Date & Time with Clock Icon */}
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
                          onChange={(e) =>
                            handleStartTimeChange(e.target.value)
                          }
                        />
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {/* Row 3: End Date & Time (Indented) */}
              <div className="calendar-field-row">
                <div className="calendar-icon-col" aria-hidden="true" />
                <div className="calendar-body-col has-divider">
                  <div className="calendar-datetime-inline">
                    <label className="calendar-picker-label">
                      <span>
                        {formatKoreanFullDate(newSchedule.endDateOnly)}
                      </span>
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

              {/* Row 4: All-Day Toggle (Indented) */}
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
                      setNewSchedule((prev) => ({
                        ...prev,
                        allDay: !prev.allDay
                      }))
                    }
                  >
                    <span className="calendar-switch-thumb">
                      <span className="calendar-switch-dash" />
                    </span>
                  </button>
                </div>
              </div>

              {/* Row 5: Location Input (Optional) */}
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
                    list="schedule-region-list"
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

              {/* Row 6: Advance Deposit Input (선입금 입력) */}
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

              {/* Row 7: Attendance Response Request Toggle */}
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
                <div className="calendar-body-col has-divider calendar-toggle-row">
                  <span className="calendar-row-text">
                    참석 여부 응답 요청
                  </span>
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

              {/* Row 8: Secret Meeting Toggle */}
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
                    <rect x="5" y="11" width="14" height="10" rx="2" />
                    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                  </svg>
                </div>
                <div
                  className={`calendar-body-col ${
                    newSchedule.isSecret ? 'has-divider ' : ''
                  }calendar-toggle-row`}
                >
                  <span className="calendar-row-text">비밀벙 (초대 전용)</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={newSchedule.isSecret}
                    aria-label="비밀벙 (초대 전용)"
                    className={`calendar-switch ${
                      newSchedule.isSecret ? 'is-on' : ''
                    }`}
                    onClick={() =>
                      setNewSchedule((prev) => {
                        const nextSecret = !prev.isSecret;
                        return {
                          ...prev,
                          isSecret: nextSecret,
                          scoreEnabled: nextSecret ? prev.scoreEnabled : false
                        };
                      })
                    }
                  >
                    <span className="calendar-switch-thumb">
                      <span className="calendar-switch-dash" />
                    </span>
                  </button>
                </div>
              </div>

              {/* Row 9: Score Enabled Toggle (Secret Meetings Only) */}
              {newSchedule.isSecret && (
                <div className="calendar-field-row">
                  <div className="calendar-icon-col" aria-hidden="true" />
                  <div className="calendar-body-col calendar-toggle-row">
                    <span className="calendar-row-text">벙점수 반영</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={newSchedule.scoreEnabled}
                      aria-label="벙점수 반영"
                      className={`calendar-switch ${
                        newSchedule.scoreEnabled ? 'is-on' : ''
                      }`}
                      onClick={() =>
                        setNewSchedule((prev) => ({
                          ...prev,
                          scoreEnabled: !prev.scoreEnabled
                        }))
                      }
                    >
                      <span className="calendar-switch-thumb">
                        <span className="calendar-switch-dash" />
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="btn-row" style={{ marginTop: '12px' }}>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setShowCreateForm(false)}
              >
                취소
              </button>
              <button type="submit" className="btn btn-primary">
                일정 등록
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Bung Records Sub-tab View (Admin Only) */}
      {adminUser && activeSubTab === 'records' ? (
        <BungRecordsTab
          meetings={visibleMeetings}
          members={members}
          currentUser={currentUser}
          communityConfig={communityConfig}
          onSelectMeetingId={onSelectMeetingId}
          onCreateMeeting={onCreateMeeting}
          onNavigateTab={onNavigateTab}
        />
      ) : (
        <>
          {activeSubTab === 'open' && openLounges.length > 0 && (
            <section className="list-section stack-gap">
              <div className="section-title-row">
                <h2>열린 대기실 ({openLounges.length})</h2>
                {openLounges.length > 5 && (
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => setShowAllLounges((prev) => !prev)}
                  >
                    {showAllLounges ? '접기' : '더 보기'}
                  </button>
                )}
              </div>

              <div className="live-lounge-list">
                {displayedOpenLounges.map((entry) => {
                  const mtg = entry.meeting;
                  const meta = buildScheduleMeta(mtg);
                  const openLounge = () => {
                    if (entry.sourceKind === 'healing78') {
                      onSelectMeetingId?.(mtg.id, 'lounge');
                    } else {
                      onOpenPrivateMeeting?.(mtg.id, 'lounge', entry.spaceId || null);
                    }
                  };
                  const infoParts = [
                    entry.conciseDate,
                    meta.locationText,
                    entry.chatCount > 0 ? `대화 ${entry.chatCount}` : '',
                    entry.photoCount > 0 ? `사진 ${entry.photoCount}` : ''
                  ].filter(Boolean);

                  return (
                    <div
                      key={`live:${entry.key}`}
                      role="button"
                      tabIndex={0}
                      className="live-lounge-row"
                      onClick={openLounge}
                      onKeyDown={(e) => e.key === 'Enter' && openLounge()}
                    >
                      <div className="live-lounge-top">
                        <div className="community-row-top">
                          <strong className="live-lounge-title">
                            {isHealing78SecretMeeting(mtg) ? '🔒 ' : ''}
                            {mtg.title}
                          </strong>
                          {hasOtherSpaces && effectiveScope === 'ALL' && (
                            <span className="community-tag">{entry.sourceTag}</span>
                          )}
                        </div>
                        <span className="lounge-attend-badge">
                          {entry.isAttendee
                            ? `참석 중 · ${entry.attendeeCount}명`
                            : `대기실 · ${entry.attendeeCount}명`}
                        </span>
                      </div>
                      {infoParts.length > 0 && (
                        <div className="live-lounge-meta">
                          {infoParts.join(' · ')}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Calendar Agenda Schedule List */}
          <section className="list-section schedule-list-section">
            {activeSubTab === 'open' && (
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
                      {group.items.map(({ entry, mtg, meta }, idx) => {
                        const prevMeta = group.items[idx - 1]?.meta;
                        const nextMeta = group.items[idx + 1]?.meta;
                        const isSameDateAsPrev =
                          prevMeta && prevMeta.dateKey === meta.dateKey;
                        const isSameDateAsNext =
                          nextMeta && nextMeta.dateKey === meta.dateKey;

                        if (entry.isBirthday) {
                          return (
                            <article
                              key={entry.key}
                              role="button"
                              tabIndex={0}
                              className={`schedule-row ${
                                isSameDateAsNext ? 'same-date-next' : ''
                              }`}
                              onClick={() => onOpenBirthdayPost?.(entry)}
                              onKeyDown={(e) =>
                                e.key === 'Enter' && onOpenBirthdayPost?.(entry)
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
                                <span className="schedule-bar is-birthday" />
                              </div>

                              <div className="schedule-info-col">
                                <h3 className="schedule-title">
                                  <span className="rose-only" aria-hidden="true">
                                    🎂{' '}
                                  </span>
                                  {entry.realName} 생일
                                </h3>
                                <div className="schedule-time">
                                  하루 종일
                                  {entry.lunarLabel ? ` · ${entry.lunarLabel}` : ''}
                                </div>
                                <div className="schedule-meta-badges">
                                  <span className="community-tag">생일</span>
                                  {entry.ddayLabel && (
                                    <span className="schedule-dday-tag">
                                      {entry.ddayLabel}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </article>
                          );
                        }

                        const isSimpleSchedule = mtg.requestAttendance === false;
                        const openDetail = () => {
                          if (entry.sourceKind === 'healing78') {
                            onSelectMeetingId?.(mtg.id, null);
                          } else {
                            onOpenPrivateMeeting?.(mtg.id, null, entry.spaceId || null);
                          }
                        };

                        return (
                          <article
                            key={entry.key}
                            role="button"
                            tabIndex={0}
                            className={`schedule-row ${
                              isSameDateAsNext ? 'same-date-next' : ''
                            }`}
                            onClick={openDetail}
                            onKeyDown={(e) => e.key === 'Enter' && openDetail()}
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
                                  entry.isPast ? 'is-settled' : ''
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
                                {isHealing78SecretMeeting(mtg) ? '🔒 ' : ''}
                                {mtg.title}
                              </h3>
                              <div className="schedule-time">
                                {meta.timeRangeText}
                                {meta.locationText ? ` · ${meta.locationText}` : ''}
                              </div>
                              <div className="schedule-meta-badges">
                                {(entry.sourceKind !== 'healing78' &&
                                  effectiveScope === 'ALL') ||
                                (hasOtherSpaces &&
                                  effectiveScope === 'ALL' &&
                                  entry.sourceKind === 'healing78') ? (
                                  <span className="community-tag">
                                    {entry.sourceTag}
                                  </span>
                                ) : null}
                                {isSimpleSchedule ? (
                                  <span className="community-tag">일정</span>
                                ) : (
                                  <span className="sub-meta">
                                    {entry.attendeeCount}명
                                  </span>
                                )}
                                {!isSimpleSchedule && !entry.isPast && entry.isAttendee && (
                                  <span className="schedule-applied-tag">
                                    신청됨
                                  </span>
                                )}
                                {!entry.isPast && entry.ddayLabel && (
                                  <span className="schedule-dday-tag">
                                    {entry.ddayLabel}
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

            {/* 무한 스크롤 감지 영역 (Sentinel) */}
            {displayedEntries.length < sortedEntries.length && (
              <div ref={sentinelRef} className="infinite-scroll-sentinel">
                더 불러오는 중... ({displayedEntries.length} / {sortedEntries.length}개)
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
