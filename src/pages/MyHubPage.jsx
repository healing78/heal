import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  cleanScheduleLocation,
  detectRegionFromText
} from '../core/communityRules';
import {
  buildScheduleRowStats,
  compareMeetingsLatestFirst,
  getTodayDateString,
  isActiveOpenLounge,
  isPastMeeting
} from '../core/routeMeta';
import { canManageSpace } from '../core/spaceRules';

const PAGE_CHUNK_SIZE = 25;
const WEEKDAY_SHORT_KO = ['일', '월', '화', '수', '목', '금', '토'];

function buildHubScheduleMeta(mtg) {
  const rawDate =
    mtg.dateOnly || String(mtg.date || '').slice(0, 10) || getTodayDateString();
  const parts = rawDate.split('-');
  const year = Number(parts[0]) || 2026;
  const month = Number(parts[1]) || 1;
  const day = Number(parts[2]) || 1;
  const weekday = WEEKDAY_SHORT_KO[new Date(year, month - 1, day).getDay()] || '';

  const timeRangeText = mtg.allDay
    ? '하루 종일'
    : `${mtg.startTime || String(mtg.date || '').slice(11, 16) || '19:00'}${
        mtg.endTime ? ` - ${mtg.endTime}` : ''
      }`;
  const r1Place = (mtg.rounds && mtg.rounds[0]?.placeName) || '';
  const locationText =
    cleanScheduleLocation(mtg.location, r1Place) ||
    cleanScheduleLocation(mtg.placeDetail, r1Place) ||
    (mtg.placeDetail || mtg.location || r1Place || '').trim();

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

export default function MyHubPage({
  globalUser,
  isHealing78Member = false,
  mySpaces = [],
  myPrivateMeetings = [],
  onOpenPrivateMeeting,
  onCreateStandaloneMeeting
}) {
  const [subTab, setSubTab] = useState('open'); // 'open' | 'past'
  const [scopeFilter, setScopeFilter] = useState(() =>
    isHealing78Member ? 'standalone' : 'ALL'
  ); // 'ALL' | 'space' | 'standalone'
  const [showAllLounges, setShowAllLounges] = useState(false);
  const [showCreator, setShowCreator] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [creatorError, setCreatorError] = useState('');
  const [inlineToast, setInlineToast] = useState('');
  const [displayLimit, setDisplayLimit] = useState(PAGE_CHUNK_SIZE);
  const sentinelRef = useRef(null);

  const [meetingForm, setMeetingForm] = useState(() => ({
    title: '',
    dateOnly: getTodayDateString(),
    startTime: '19:00',
    placeDetail: ''
  }));

  const actorUid = String(globalUser?.uid || '');
  const todayStr = getTodayDateString();

  const spaceById = useMemo(() => {
    const map = new Map();
    (mySpaces || []).forEach((sp) => {
      if (sp?.id) map.set(String(sp.id), sp);
    });
    return map;
  }, [mySpaces]);

  const normalizedEntries = useMemo(() => {
    const entries = [];
    for (const mtg of myPrivateMeetings || []) {
      if (!mtg?.id) continue;
      const isSpaceMtg =
        mtg.scopeType === 'space' ||
        (mtg.scopeType !== 'standalone' && Boolean(mtg.spaceId));
      const space = isSpaceMtg ? spaceById.get(String(mtg.spaceId)) || null : null;
      const sourceTag = isSpaceMtg ? space?.name || '모임' : '번개';
      const stats = buildScheduleRowStats(mtg, actorUid, todayStr);
      const isPast = isPastMeeting(mtg, todayStr);
      const isSpaceAdmin = Boolean(space && canManageSpace(actorUid, space));
      const canAccessLounge =
        isActiveOpenLounge(mtg, todayStr, { requireApprovedOrDue: false }) &&
        (stats.isAttendee || isSpaceAdmin || !isSpaceMtg);

      entries.push({
        key: String(mtg.id),
        meeting: mtg,
        isSpaceMtg,
        spaceId: mtg.spaceId || null,
        sourceTag,
        isPast,
        canAccessLounge,
        ...stats
      });
    }
    return entries;
  }, [myPrivateMeetings, spaceById, actorUid, todayStr]);

  const hasSpaceMeetings = useMemo(
    () => normalizedEntries.some((e) => e.isSpaceMtg),
    [normalizedEntries]
  );
  const hasStandaloneMeetings = useMemo(
    () => normalizedEntries.some((e) => !e.isSpaceMtg),
    [normalizedEntries]
  );
  const hasMixed = hasSpaceMeetings && hasStandaloneMeetings;
  const effectiveScopeFilter = hasMixed ? scopeFilter : 'ALL';

  const scopedEntries = useMemo(() => {
    return normalizedEntries.filter((entry) => {
      if (effectiveScopeFilter === 'space') return entry.isSpaceMtg;
      if (effectiveScopeFilter === 'standalone') return !entry.isSpaceMtg;
      return true;
    });
  }, [normalizedEntries, effectiveScopeFilter]);

  const openLounges = useMemo(() => {
    return scopedEntries
      .filter((e) => e.canAccessLounge)
      .sort((a, b) => compareMeetingsLatestFirst(a.meeting, b.meeting));
  }, [scopedEntries]);

  const displayedLounges = showAllLounges ? openLounges : openLounges.slice(0, 5);
  const openCount = useMemo(
    () => scopedEntries.filter((e) => !e.isPast).length,
    [scopedEntries]
  );
  const pastCount = useMemo(
    () => scopedEntries.filter((e) => e.isPast).length,
    [scopedEntries]
  );

  const sortedScheduleEntries = useMemo(() => {
    const isPastTab = subTab === 'past';
    return scopedEntries
      .filter((e) => (isPastTab ? e.isPast : !e.isPast))
      .sort((a, b) => {
        const da = String(a.meeting.date || a.meeting.dateOnly || '');
        const db = String(b.meeting.date || b.meeting.dateOnly || '');
        return isPastTab ? db.localeCompare(da) : da.localeCompare(db);
      });
  }, [scopedEntries, subTab]);

  useEffect(() => {
    setDisplayLimit(PAGE_CHUNK_SIZE);
  }, [subTab, effectiveScopeFilter]);

  const displayedEntries = useMemo(
    () => sortedScheduleEntries.slice(0, displayLimit),
    [sortedScheduleEntries, displayLimit]
  );

  const hasMore = displayedEntries.length < sortedScheduleEntries.length;

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setDisplayLimit((prev) =>
            prev < sortedScheduleEntries.length ? prev + PAGE_CHUNK_SIZE : prev
          );
        }
      },
      { rootMargin: '250px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [sortedScheduleEntries.length, subTab, effectiveScopeFilter]);

  const monthGroups = useMemo(() => {
    const groups = [];
    for (const entry of displayedEntries) {
      const meta = buildHubScheduleMeta(entry.meeting);
      let group = groups.find((g) => g.monthKey === meta.monthKey);
      if (!group) {
        group = {
          monthKey: meta.monthKey,
          monthLabel: meta.monthLabel,
          items: []
        };
        groups.push(group);
      }
      group.items.push({ entry, mtg: entry.meeting, meta });
    }
    return groups;
  }, [displayedEntries]);

  const showToast = (msg) => {
    setInlineToast(msg);
    setTimeout(() => setInlineToast(''), 2200);
  };

  const handleCreateMeetingSubmit = async (e) => {
    e.preventDefault();
    const cleanTitle = meetingForm.title.trim();
    if (!cleanTitle) {
      setCreatorError('번개 제목을 입력해 주세요.');
      return;
    }

    const placeInput = meetingForm.placeDetail.trim();
    const detected =
      detectRegionFromText(placeInput).recognized
        ? detectRegionFromText(placeInput)
        : detectRegionFromText(cleanTitle);
    const resolvedRegion = detected.recognized ? detected.group.name : '';

    setCreatorError('');
    setSubmitting(true);
    try {
      await onCreateStandaloneMeeting?.({
        title: cleanTitle,
        dateOnly: meetingForm.dateOnly || getTodayDateString(),
        startTime: meetingForm.startTime || '19:00',
        placeDetail: placeInput,
        location: placeInput,
        region: resolvedRegion
      });
      setMeetingForm({
        title: '',
        dateOnly: getTodayDateString(),
        startTime: '19:00',
        placeDetail: ''
      });
      setShowCreator(false);
      setSubTab('open');
      showToast('일회성 번개가 생성되었습니다.');
    } catch (err) {
      setCreatorError(err?.message || '번개 생성에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenEntry = (entry, subView = null) => {
    onOpenPrivateMeeting?.(entry.meeting.id, subView, entry.spaceId || null);
  };

  return (
    <div className="list-container" style={{ paddingBottom: '90px' }}>
      <section className="list-section">
        <div className="section-title-row">
          <h2>일정 목록</h2>
          {onCreateStandaloneMeeting && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                setCreatorError('');
                setShowCreator((prev) => !prev);
              }}
            >
              {showCreator ? '닫기' : '+ 번개 등록'}
            </button>
          )}
        </div>

        {hasMixed && (
          <div className="home-feed-filter-bar" style={{ marginBottom: '10px' }}>
            {[
              { key: 'ALL', label: '전체' },
              { key: 'space', label: '내 모임' },
              { key: 'standalone', label: '번개' }
            ].map((chip) => (
              <button
                key={chip.key}
                type="button"
                className={`home-feed-filter-chip ${
                  effectiveScopeFilter === chip.key ? 'active' : ''
                }`}
                onClick={() => setScopeFilter(chip.key)}
              >
                {chip.label}
              </button>
            ))}
          </div>
        )}

        <div className="meetings-subtab-bar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'open'}
            className={`meetings-subtab-btn ${subTab === 'open' ? 'active' : ''}`}
            onClick={() => setSubTab('open')}
          >
            지금·예정 ({openCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'past'}
            className={`meetings-subtab-btn ${subTab === 'past' ? 'active' : ''}`}
            onClick={() => setSubTab('past')}
          >
            지나간 일정 ({pastCount})
          </button>
        </div>

        {inlineToast && (
          <div className="success-banner" role="status" style={{ marginTop: '10px' }}>
            {inlineToast}
          </div>
        )}
      </section>

      {showCreator && (
        <section className="list-section highlight-section">
          <form onSubmit={handleCreateMeetingSubmit} className="stack-gap">
            <h3>새 일회성 번개</h3>
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="hub-mtg-title">제목 *</label>
                <input
                  id="hub-mtg-title"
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
                  <label htmlFor="hub-mtg-date">날짜</label>
                  <input
                    id="hub-mtg-date"
                    type="date"
                    value={meetingForm.dateOnly}
                    onChange={(e) =>
                      setMeetingForm({ ...meetingForm, dateOnly: e.target.value })
                    }
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="hub-mtg-time">시간</label>
                  <input
                    id="hub-mtg-time"
                    type="time"
                    value={meetingForm.startTime}
                    onChange={(e) =>
                      setMeetingForm({ ...meetingForm, startTime: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="hub-mtg-place">장소</label>
                <input
                  id="hub-mtg-place"
                  type="text"
                  maxLength={100}
                  placeholder="장소 (선택)"
                  value={meetingForm.placeDetail}
                  onChange={(e) =>
                    setMeetingForm({ ...meetingForm, placeDetail: e.target.value })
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
                disabled={submitting}
                onClick={() => setShowCreator(false)}
              >
                취소
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={submitting || !meetingForm.title.trim()}
              >
                {submitting ? '생성 중...' : '만들기'}
              </button>
            </div>
          </form>
        </section>
      )}

      {subTab === 'open' && openLounges.length > 0 && (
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
            {displayedLounges.map((entry) => {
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
                  key={`lounge:${entry.key}`}
                  role="button"
                  tabIndex={0}
                  className="live-lounge-row"
                  onClick={() => handleOpenEntry(entry, 'lounge')}
                  onKeyDown={(e) => e.key === 'Enter' && handleOpenEntry(entry, 'lounge')}
                >
                  <div className="live-lounge-top">
                    <div className="community-row-top">
                      <strong className="live-lounge-title">{mtg.title}</strong>
                      {hasMixed && effectiveScopeFilter === 'ALL' && (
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
                    <div className="live-lounge-meta">{infoParts.join(' · ')}</div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="list-section schedule-list-section">
        {subTab === 'open' && (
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

                    return (
                      <article
                        key={entry.key}
                        role="button"
                        tabIndex={0}
                        className={`schedule-row ${
                          isSameDateAsNext ? 'same-date-next' : ''
                        }`}
                        onClick={() => handleOpenEntry(entry, null)}
                        onKeyDown={(e) =>
                          e.key === 'Enter' && handleOpenEntry(entry, null)
                        }
                      >
                        <div className="schedule-date-col">
                          {!isSameDateAsPrev && (
                            <>
                              <span className="schedule-weekday">
                                {meta.weekday}
                              </span>
                              <span className="schedule-day-num">{meta.day}</span>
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
                            {mtg.title}
                          </h3>
                          <div className="schedule-time">
                            {meta.timeRangeText}
                            {meta.locationText ? ` · ${meta.locationText}` : ''}
                          </div>
                          <div className="schedule-meta-badges">
                            {hasMixed && effectiveScopeFilter === 'ALL' && (
                              <span className="community-tag">{entry.sourceTag}</span>
                            )}
                            <span className="sub-meta">{entry.attendeeCount}명</span>
                            {!entry.isPast && entry.isAttendee && (
                              <span className="schedule-applied-tag">신청됨</span>
                            )}
                            {entry.ddayLabel && (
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

        <div
          ref={sentinelRef}
          className={hasMore ? 'infinite-scroll-sentinel' : undefined}
          aria-hidden={!hasMore}
          style={hasMore ? undefined : { height: '1px' }}
        >
          {hasMore ? '더 불러오는 중...' : null}
        </div>
      </section>
    </div>
  );
}
