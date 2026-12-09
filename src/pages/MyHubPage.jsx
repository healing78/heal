import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getTodayDateString } from '../core/routeMeta';

const PAGE_CHUNK_SIZE = 25;

export default function MyHubPage({
  globalUser,
  mySpaces = [],
  myPrivateMeetings = [],
  onOpenSpace,
  onOpenPrivateMeeting,
  onCreateSpace,
  onCreateStandaloneMeeting,
  onShareUrl
}) {
  const [subTab, setSubTab] = useState('ALL'); // 'ALL' | 'spaces' | 'meetings'
  const [creatorMode, setCreatorMode] = useState(null); // null | 'meeting' | 'space'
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

  const [spaceForm, setSpaceForm] = useState({
    name: '',
    description: ''
  });

  const standaloneMeetings = useMemo(
    () =>
      (myPrivateMeetings || []).filter(
        (m) => m && m.scopeType !== 'space' && !m.spaceId
      ),
    [myPrivateMeetings]
  );

  const activeItems = useMemo(() => {
    const spaceEntries = (mySpaces || [])
      .filter(Boolean)
      .map((space) => ({
        itemType: 'space',
        key: `space:${space.id}`,
        data: space
      }));

    const meetingEntries = standaloneMeetings.map((mtg) => ({
      itemType: 'meeting',
      key: `meeting:${mtg.id}`,
      data: mtg
    }));

    if (subTab === 'spaces') return spaceEntries;
    if (subTab === 'meetings') return meetingEntries;
    return [...spaceEntries, ...meetingEntries];
  }, [mySpaces, standaloneMeetings, subTab]);

  useEffect(() => {
    setDisplayLimit(PAGE_CHUNK_SIZE);
  }, [subTab]);

  const displayedItems = useMemo(
    () => activeItems.slice(0, displayLimit),
    [activeItems, displayLimit]
  );

  const hasMore = displayedItems.length < activeItems.length;

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setDisplayLimit((prev) =>
            prev < activeItems.length ? prev + PAGE_CHUNK_SIZE : prev
          );
        }
      },
      { rootMargin: '250px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [activeItems.length, subTab]);

  const showToast = (msg) => {
    setInlineToast(msg);
    setTimeout(() => setInlineToast(''), 2200);
  };

  const handleToggleCreator = (mode) => {
    setCreatorError('');
    setCreatorMode((prev) => (prev === mode ? null : mode));
  };

  const handleShareItem = async (e, path, title) => {
    e.stopPropagation();
    if (onShareUrl) {
      onShareUrl(path, title);
      return;
    }
    const origin =
      typeof window !== 'undefined' ? window.location.origin : '';
    const fullUrl = `${origin}${path}`;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
        showToast('초대 링크가 복사되었습니다.');
      }
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCreateMeetingSubmit = async (e) => {
    e.preventDefault();
    const cleanTitle = meetingForm.title.trim();
    if (!cleanTitle) {
      setCreatorError('모임 제목을 입력해 주세요.');
      return;
    }

    setCreatorError('');
    setSubmitting(true);
    try {
      await onCreateStandaloneMeeting?.({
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
      setSubmitting(false);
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

    setCreatorError('');
    setSubmitting(true);
    try {
      await onCreateSpace?.({
        name: cleanSpaceName,
        description: spaceForm.description.trim()
      });
      setSpaceForm({ name: '', description: '' });
      setCreatorMode(null);
      showToast('새 공간이 생성되었습니다.');
    } catch (err) {
      setCreatorError(err?.message || '공간 생성에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCardKeyDown = (e, handler) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handler?.();
    }
  };

  return (
    <div className="list-container">
      {/* Header & Quick Create Actions */}
      <section className="list-section">
        <div className="section-title-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h2>내 모임</h2>
            {globalUser?.displayName && (
              <span
                className="sub-meta"
                style={{ color: 'var(--color-text, #0f172a)', fontWeight: 600 }}
              >
                {globalUser.displayName}
              </span>
            )}
          </div>
          <div className="btn-row">
            <button
              type="button"
              className={`btn btn-sm ${creatorMode === 'meeting' ? 'btn-outline' : 'btn-primary'}`}
              onClick={() => handleToggleCreator('meeting')}
            >
              {creatorMode === 'meeting' ? '닫기' : '+ 일회성 모임'}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${creatorMode === 'space' ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => handleToggleCreator('space')}
            >
              {creatorMode === 'space' ? '닫기' : '+ 새 공간'}
            </button>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="meetings-subtab-bar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'ALL'}
            className={`meetings-subtab-btn ${subTab === 'ALL' ? 'active' : ''}`}
            onClick={() => setSubTab('ALL')}
          >
            전체 ({mySpaces.length + standaloneMeetings.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'spaces'}
            className={`meetings-subtab-btn ${subTab === 'spaces' ? 'active' : ''}`}
            onClick={() => setSubTab('spaces')}
          >
            내 공간 ({mySpaces.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'meetings'}
            className={`meetings-subtab-btn ${subTab === 'meetings' ? 'active' : ''}`}
            onClick={() => setSubTab('meetings')}
          >
            일회성 모임 ({standaloneMeetings.length})
          </button>
        </div>

        {inlineToast && (
          <div className="success-banner" role="status" style={{ marginTop: '10px' }}>
            {inlineToast}
          </div>
        )}
      </section>

      {/* Inline Toggleable Creation Card: Standalone Meeting */}
      {creatorMode === 'meeting' && (
        <section className="list-section highlight-section">
          <form onSubmit={handleCreateMeetingSubmit} className="stack-gap">
            <h3>새 일회성 모임</h3>
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="hub-mtg-title">제목 *</label>
                <input
                  id="hub-mtg-title"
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
                onClick={() => handleToggleCreator(null)}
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

      {/* Inline Toggleable Creation Card: New Space */}
      {creatorMode === 'space' && (
        <section className="list-section highlight-section">
          <form onSubmit={handleCreateSpaceSubmit} className="stack-gap">
            <h3>새 공간 만들기</h3>
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="hub-space-name">공간명 *</label>
                <input
                  id="hub-space-name"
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
                <label htmlFor="hub-space-desc">설명</label>
                <input
                  id="hub-space-desc"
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
                disabled={submitting}
                onClick={() => handleToggleCreator(null)}
              >
                취소
              </button>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={submitting || !isSpaceNameValid}
              >
                {submitting ? '생성 중...' : '만들기'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Spaces & Standalone Meetings List */}
      <section className="list-section">
        {displayedItems.length === 0 ? (
          <div className="muted-text" style={{ textAlign: 'center', padding: '24px 0' }}>
            {subTab === 'spaces'
              ? '참여 중인 공간이 없습니다.'
              : subTab === 'meetings'
                ? '일회성 모임이 없습니다.'
                : '참여 중인 공간이나 모임이 없습니다.'}
          </div>
        ) : (
          <div className="divider-list">
            {displayedItems.map((entry) => {
              if (entry.itemType === 'space') {
                const space = entry.data;
                const memberCount = Array.isArray(space.memberUids)
                  ? space.memberUids.length
                  : Object.keys(space.memberProfiles || {}).length;
                const spaceInvitePath =
                  space.inviteToken && space.inviteEnabled !== false
                    ? `/s/${encodeURIComponent(space.id)}/join?invite=${encodeURIComponent(space.inviteToken)}`
                    : `/s/${encodeURIComponent(space.id)}`;

                return (
                  <div
                    key={entry.key}
                    className="list-item-row meeting-item"
                    role="button"
                    tabIndex={0}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onOpenSpace?.(space.id)}
                    onKeyDown={(e) =>
                      handleCardKeyDown(e, () => onOpenSpace?.(space.id))
                    }
                  >
                    <div className="meeting-top">
                      <div className="badge-group">
                        <span className="type-pill official">공간</span>
                        <strong
                          style={{
                            fontSize: '0.98rem',
                            color: 'var(--color-text, #0f172a)'
                          }}
                        >
                          {space.name}
                        </strong>
                      </div>
                      <div className="badge-group">
                        <span className="sub-meta">{memberCount}명</span>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={(e) =>
                            handleShareItem(e, spaceInvitePath, space.name)
                          }
                        >
                          공유
                        </button>
                      </div>
                    </div>
                    {space.description && (
                      <div className="muted-text">{space.description}</div>
                    )}
                  </div>
                );
              }

              const mtg = entry.data;
              const dateText = [
                mtg.dateOnly || String(mtg.date || '').slice(0, 10),
                mtg.allDay ? '종일' : mtg.startTime || ''
              ]
                .filter(Boolean)
                .join(' ');
              const locationText = (mtg.placeDetail || mtg.location || '').trim();
              const isSettled = mtg.status === 'settled';
              const participantCount = Array.isArray(mtg.applicants)
                ? mtg.applicants.length
                : 0;
              const meetingInvitePath =
                mtg.inviteToken && mtg.inviteEnabled !== false
                  ? `/p/${encodeURIComponent(mtg.id)}?invite=${encodeURIComponent(mtg.inviteToken)}`
                  : `/p/${encodeURIComponent(mtg.id)}`;

              return (
                <div
                  key={entry.key}
                  className="list-item-row meeting-item"
                  role="button"
                  tabIndex={0}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onOpenPrivateMeeting?.(mtg.id)}
                  onKeyDown={(e) =>
                    handleCardKeyDown(e, () => onOpenPrivateMeeting?.(mtg.id))
                  }
                >
                  <div className="meeting-top">
                    <div className="badge-group">
                      <span className="type-pill casual">일회성</span>
                      {dateText && (
                        <span className="concise-datetime">{dateText}</span>
                      )}
                      <span
                        className={`status-pill ${isSettled ? 'settled' : 'open'}`}
                      >
                        {isSettled ? '정산 완료' : '모집 중'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={(e) =>
                        handleShareItem(e, meetingInvitePath, mtg.title)
                      }
                    >
                      공유
                    </button>
                  </div>

                  <div
                    style={{
                      fontSize: '0.98rem',
                      fontWeight: 700,
                      color: 'var(--color-text, #0f172a)'
                    }}
                  >
                    {mtg.title}
                  </div>

                  <div className="meeting-footer">
                    <span className="sub-meta">
                      {locationText || '장소 미정'}
                    </span>
                    <span className="sub-meta">{participantCount}명</span>
                  </div>
                </div>
              );
            })}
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
