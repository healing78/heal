import React, { useMemo, useState, useEffect, useRef } from 'react';
import { useArmedAction } from '../utils/useArmedAction';
import {
  formatMemberNickname,
  ROLE_META
} from '../core/communityRules';
import { formatScheduleDetailText } from '../core/routeMeta';
import {
  canViewHealing78Meeting,
  SPACE_CATEGORIES
} from '../core/spaceRules';
import { parseBirthdayListText } from '../core/birthdayRules';

const AVATAR_BG_PALETTE = [
  '#f59e0b',
  '#3b82f6',
  '#10b981',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#0284c7'
];

function getAvatarBg(uid) {
  const str = String(uid || '');
  let sum = 0;
  for (let i = 0; i < str.length; i += 1) {
    sum += str.charCodeAt(i);
  }
  return AVATAR_BG_PALETTE[sum % AVATAR_BG_PALETTE.length];
}

function formatLogDate(isoStr) {
  if (!isoStr) return '-';
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return isoStr;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  } catch {
    return isoStr;
  }
}

export default function AdminPage({
  currentUser,
  members = [],
  meetings = [],
  communityConfig = {},
  loginLogs = [],
  onOpenMeetingDetail,
  onUpdateMeeting,
  onDeleteMeeting,
  onAdminSaveMeeting,
  onAdminUpdateMember,
  onAdminAdjustEventScore,
  onAdminUpdateConfig,
  onApproveAccountLink,
  onApproveSubPhone,
  onRejectAccountLink,
  onAdminApproveNewMember,
  onAdminRejectNewMember,
  onRecalculateSingleMemberScore,
  onBulkUpdateBirthdays = null
}) {
  const [subTab, setSubTab] = useState('login'); // 'login' | 'meetings' | 'requests' | 'scores' | 'config'
  const [expandedMeetingId, setExpandedMeetingId] = useState(null);
  const [newcomerFilter, setNewcomerFilter] = useState('ALL'); // 'ALL' | 'UNREGISTERED' | 'REGISTERED'
  const [newcomerSearch, setNewcomerSearch] = useState('');
  const [copiedUid, setCopiedUid] = useState('');
  const [adminMeetingsLimit, setAdminMeetingsLimit] = useState(25);
  const adminMeetingSentinelRef = useRef(null);

  const visibleMeetings = useMemo(
    () =>
      (meetings || []).filter((m) =>
        canViewHealing78Meeting(m, currentUser, communityConfig)
      ),
    [meetings, currentUser, communityConfig]
  );

  const sortedAdminMeetings = useMemo(() => {
    return [...visibleMeetings].sort((a, b) =>
      String(b.date || b.id).localeCompare(String(a.date || a.id))
    );
  }, [visibleMeetings]);

  const displayedAdminMeetings = useMemo(() => {
    return sortedAdminMeetings.slice(0, adminMeetingsLimit);
  }, [sortedAdminMeetings, adminMeetingsLimit]);

  useEffect(() => {
    setAdminMeetingsLimit(25);
  }, [subTab]);

  useEffect(() => {
    if (subTab !== 'meetings') return;
    if (!adminMeetingSentinelRef.current) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setAdminMeetingsLimit((prev) => {
            if (prev < sortedAdminMeetings.length) {
              return prev + 25;
            }
            return prev;
          });
        }
      },
      { rootMargin: '250px' }
    );

    observer.observe(adminMeetingSentinelRef.current);
    return () => observer.disconnect();
  }, [subTab, sortedAdminMeetings.length]);

  const handleCopyUid = (uid) => {
    try {
      navigator.clipboard.writeText(uid);
      setCopiedUid(uid);
      setTimeout(() => setCopiedUid(''), 2000);
    } catch {
      // ignore
    }
  };

  const membersMap = useMemo(
    () => new Map(members.map((m) => [m.uid, m])),
    [members]
  );

  // Combined login logs list
  const processedLoginLogs = useMemo(() => {
    // Sort by lastLoginAt descending
    const list = [...loginLogs].sort((a, b) => {
      const timeA = a.lastLoginAt || a.firstLoginAt || '';
      const timeB = b.lastLoginAt || b.firstLoginAt || '';
      return timeB.localeCompare(timeA);
    });

    return list.map((log) => {
      const member = membersMap.get(log.uid);
      const isRegistered = Boolean(member);
      return {
        ...log,
        isRegistered,
        member,
        displayName: isRegistered
          ? member.realName || formatMemberNickname(member)
          : null
      };
    });
  }, [loginLogs, membersMap]);

  const filteredLoginLogs = useMemo(() => {
    let list = processedLoginLogs;
    if (newcomerFilter === 'UNREGISTERED') {
      list = list.filter((item) => !item.isRegistered);
    } else if (newcomerFilter === 'REGISTERED') {
      list = list.filter((item) => item.isRegistered);
    }

    const q = newcomerSearch.trim().toLowerCase();
    if (q) {
      list = list.filter((item) => {
        const uidMatch = (item.uid || '').toLowerCase().includes(q);
        const nameMatch = item.displayName
          ? item.displayName.toLowerCase().includes(q)
          : false;
        return uidMatch || nameMatch;
      });
    }

    return list;
  }, [processedLoginLogs, newcomerFilter, newcomerSearch]);

  const unregisteredCount = processedLoginLogs.filter(
    (l) => !l.isRegistered
  ).length;
  const registeredCount = processedLoginLogs.filter(
    (l) => l.isRegistered
  ).length;

  // Pure new member signup approval requests
  const pendingNewSignups = members.filter(
    (m) =>
      m.approvalStatus === 'pending' &&
      !m.linkRequestStatus &&
      !m.linkRequestRealName
  );

  // Account link / recovery requests
  const pendingLinkRequests = members.filter(
    (m) =>
      Boolean(
        m.linkRequestStatus === 'pending' ||
          (m.linkRequestRealName && m.linkRequestStatus !== 'rejected')
      )
  );

  // Lounge early access requests
  const pendingLoungeRequests = visibleMeetings.filter(
    (m) => m.requestAttendance !== false && m.loungeStatus === 'requested'
  );
  const approvedLoungeMeetings = visibleMeetings.filter(
    (m) => m.requestAttendance !== false && m.loungeStatus === 'approved'
  );

  const totalRequestsCount =
    pendingLoungeRequests.length +
    pendingLinkRequests.length +
    pendingNewSignups.length;

  const handleApproveLoungeRequest = async (meetingId) => {
    if (!onUpdateMeeting) return;
    try {
      await onUpdateMeeting(meetingId, {
        loungeStatus: 'approved',
        loungeApprovedByUid: currentUser?.uid || '',
        loungeApprovedAt: new Date().toISOString()
      });
    } catch (err) {
      console.error('Failed to approve request:', err);
    }
  };

  // Inline two-tap confirm for destructive actions (no native dialogs)
  const { isArmed, runArmed } = useArmedAction();

  const handleRejectLoungeRequest = async (meetingId) => {
    if (!onUpdateMeeting) return;
    try {
      await onUpdateMeeting(meetingId, {
        loungeStatus: null,
        loungeRequest: null
      });
    } catch (err) {
      console.error('Failed to reject request:', err);
    }
  };

  const handleCancelLoungeApproval = async (meetingId) => {
    if (!onUpdateMeeting) return;
    try {
      await onUpdateMeeting(meetingId, {
        loungeStatus: null
      });
    } catch (err) {
      console.error('Failed to cancel approval:', err);
    }
  };

  // Manual event score form state
  const [scoreForm, setScoreForm] = useState({
    targetUid: members[0]?.uid || '',
    delta: 2,
    reason: '월간 이벤트 우수 참여 보너스'
  });
  const [scoreNotice, setScoreNotice] = useState('');

  // Single member score recalculate state
  const [singleRecalcUid, setSingleRecalcUid] = useState(members[0]?.uid || '');
  const [isSingleRecalculating, setIsSingleRecalculating] = useState(false);
  const [singleRecalcNotice, setSingleRecalcNotice] = useState('');

  const handleSingleRecalculate = async () => {
    if (!onRecalculateSingleMemberScore || !singleRecalcUid) return;
    setIsSingleRecalculating(true);
    try {
      const res = await onRecalculateSingleMemberScore(singleRecalcUid);
      const memName =
        res.member.realName || res.member.nickname || singleRecalcUid;
      setSingleRecalcNotice(
        `✅ [${memName}] 점수 최신화 완료: 총 ${res.attendedCount}개 모임 역추적 → 출석 ${res.oldAtt}→${res.newAtt}회, 벙점수 ${res.oldTotal}→${res.newTotal}점 (${res.diffTotal >= 0 ? '+' : ''}${res.diffTotal}점)`
      );
      setTimeout(() => setSingleRecalcNotice(''), 6000);
    } catch (err) {
      console.error(err);
      setSingleRecalcNotice(`❌ 재계산 실패: ${err.message || err}`);
    } finally {
      setIsSingleRecalculating(false);
    }
  };

  // Community notice/rules config form state
  const [configForm, setConfigForm] = useState({
    noticeTitle: communityConfig.noticeTitle || '',
    noticeBody: communityConfig.noticeBody || '',
    newcomerNoticeBody:
      communityConfig.newcomerNoticeBody ||
      'Healing78 오픈채팅방 입장 후 24시간 이내에 아래 자동 생성기로 규격 닉네임을 만들어 카톡방 프로필을 변경해 주세요.',
    discoverable: Boolean(communityConfig.discoverable),
    joinPolicy: communityConfig.joinPolicy === 'open' ? 'open' : 'approval',
    category: communityConfig.category || 'social',
    publicDescription: communityConfig.publicDescription || ''
  });
  const [configNotice, setConfigNotice] = useState('');

  useEffect(() => {
    setConfigForm({
      noticeTitle: communityConfig.noticeTitle || '',
      noticeBody: communityConfig.noticeBody || '',
      newcomerNoticeBody:
        communityConfig.newcomerNoticeBody ||
        'Healing78 오픈채팅방 입장 후 24시간 이내에 아래 자동 생성기로 규격 닉네임을 만들어 카톡방 프로필을 변경해 주세요.',
      discoverable: Boolean(communityConfig.discoverable),
      joinPolicy: communityConfig.joinPolicy === 'open' ? 'open' : 'approval',
      category: communityConfig.category || 'social',
      publicDescription: communityConfig.publicDescription || ''
    });
  }, [
    communityConfig.noticeTitle,
    communityConfig.noticeBody,
    communityConfig.newcomerNoticeBody,
    communityConfig.discoverable,
    communityConfig.joinPolicy,
    communityConfig.category,
    communityConfig.publicDescription
  ]);

  const handleAdjustScoreSubmit = (e) => {
    e.preventDefault();
    const numericDelta = Number(scoreForm.delta);
    if (!scoreForm.targetUid || Number.isNaN(numericDelta) || numericDelta === 0) {
      return;
    }
    onAdminAdjustEventScore(
      scoreForm.targetUid,
      numericDelta,
      scoreForm.reason.trim() || '운영진 수동 점수 조정'
    );
    setScoreNotice('점수 반영 및 로그 기록이 완료되었습니다.');
    setTimeout(() => setScoreNotice(''), 2500);
  };

  const handleConfigSubmit = (e) => {
    e.preventDefault();
    onAdminUpdateConfig({
      ...communityConfig,
      ...configForm
    });
    setConfigNotice('공지사항 및 시스템 연동 설정이 저장되었습니다.');
    setTimeout(() => setConfigNotice(''), 2500);
  };

  // Bulk birthday list importer state
  const [birthdayBulkText, setBirthdayBulkText] = useState('');
  const [birthdayPreview, setBirthdayPreview] = useState(null);
  const [birthdayNotice, setBirthdayNotice] = useState('');
  const [birthdayBusy, setBirthdayBusy] = useState(false);

  const handlePreviewBirthdays = () => {
    const parsed = parseBirthdayListText(birthdayBulkText, members);
    setBirthdayPreview(parsed);
    setBirthdayNotice('');
  };

  const handleApplyBirthdays = async () => {
    if (!onBulkUpdateBirthdays) return;
    const parsed = birthdayPreview || parseBirthdayListText(birthdayBulkText, members);
    if (!birthdayPreview) setBirthdayPreview(parsed);
    if (parsed.matched.length === 0) return;

    setBirthdayBusy(true);
    try {
      const res = await onBulkUpdateBirthdays(parsed.matched);
      setBirthdayNotice(
        `${res?.updatedCount ?? parsed.matched.length}명 생일 반영 완료`
      );
      setTimeout(() => setBirthdayNotice(''), 4000);
    } catch (err) {
      console.error('Failed to bulk update birthdays:', err);
      setBirthdayNotice(`생일 반영 실패: ${err?.message || '오류'}`);
    } finally {
      setBirthdayBusy(false);
    }
  };

  return (
    <div className="list-container">
      <section className="list-section">
        <div className="section-title-row">
          <h2>운영 관리</h2>
          <span className="platform-badge">Admin</span>
        </div>

        <div className="subtab-bar">
          <button
            type="button"
            className={`subtab-btn ${subTab === 'login' ? 'active' : ''}`}
            onClick={() => setSubTab('login')}
          >
            로그인 ({loginLogs.length})
            {unregisteredCount > 0 && (
              <span
                style={{
                  marginLeft: '5px',
                  background: '#f59e0b',
                  color: '#fff',
                  borderRadius: '10px',
                  padding: '1px 6px',
                  fontSize: '0.6875rem',
                  fontWeight: 700
                }}
                title={`가입 대기(미등록) ${unregisteredCount}명`}
              >
                {unregisteredCount}
              </span>
            )}
          </button>
          <button
            type="button"
            className={`subtab-btn ${subTab === 'meetings' ? 'active' : ''}`}
            onClick={() => setSubTab('meetings')}
          >
            모임 관리 ({visibleMeetings.length})
          </button>
          <button
            type="button"
            className={`subtab-btn ${subTab === 'requests' ? 'active' : ''}`}
            onClick={() => setSubTab('requests')}
          >
            요청
            {totalRequestsCount > 0 && (
              <span className="lounge-waiting-badge" style={{ marginLeft: '6px' }}>
                {totalRequestsCount}
              </span>
            )}
          </button>
          <button
            type="button"
            className={`subtab-btn ${subTab === 'scores' ? 'active' : ''}`}
            onClick={() => setSubTab('scores')}
          >
            수동 점수 가감
          </button>
          <button
            type="button"
            className={`subtab-btn ${subTab === 'config' ? 'active' : ''}`}
            onClick={() => setSubTab('config')}
          >
            시스템 설정
          </button>
        </div>
      </section>

      {/* Sub-tab: Login & Kakao Access Logs */}
      {(subTab === 'login' || subTab === 'newcomers') && (
        <section className="list-section">
          {/* Header Summary Card */}
          <div
            style={{
              background: 'var(--color-bg-secondary, #f8fafc)',
              border: '1px solid var(--color-border, #e2e8f0)',
              borderRadius: '8px',
              padding: '12px 14px',
              marginBottom: '14px'
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '8px'
              }}
            >
              <strong
                style={{
                  fontSize: '0.875rem',
                  color: 'var(--color-text-primary, #0f172a)'
                }}
              >
                🔑 카카오 로그인 접속 기록
              </strong>
              <span className="count-badge">총 {processedLoginLogs.length}건</span>
            </div>
            <p
              style={{
                fontSize: '0.75rem',
                color: 'var(--color-text-secondary, #64748b)',
                margin: 0,
                lineHeight: 1.5
              }}
            >
              카카오 인증으로 로그인한 모든 사용자의 최근 접속일시, UID, 회원명 및 접속 횟수를 실시간으로 확인합니다.
              <br />
              <strong style={{ color: '#d97706' }}>※ 가입 미완료 회원:</strong> 로그인만 진행하고 신입 프로필 등록을 마치지 않은 사용자는 <u>이름이 제외</u>되어 표시됩니다.
            </p>

            <div
              style={{
                display: 'flex',
                gap: '8px',
                marginTop: '10px',
                flexWrap: 'wrap'
              }}
            >
              <div
                style={{
                  background: '#ffffff',
                  border: '1px solid var(--color-border, #e2e8f0)',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  fontSize: '0.75rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <span style={{ color: '#10b981', fontWeight: 700 }}>● 가입 완료:</span>
                <strong>{registeredCount}명</strong>
              </div>
              <div
                style={{
                  background: '#ffffff',
                  border: '1px solid var(--color-border, #e2e8f0)',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  fontSize: '0.75rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <span style={{ color: '#f59e0b', fontWeight: 700 }}>● 가입 대기 (미등록):</span>
                <strong>{unregisteredCount}명</strong>
              </div>
            </div>
          </div>

          {/* Filter Bar & Search */}
          <div
            style={{
              display: 'flex',
              gap: '8px',
              alignItems: 'center',
              marginBottom: '12px',
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', gap: '4px' }}>
              <button
                type="button"
                className={`btn btn-sm ${newcomerFilter === 'ALL' ? 'btn-primary' : 'btn-outline'}`}
                style={{ fontSize: '0.75rem', padding: '4px 10px', borderRadius: '16px' }}
                onClick={() => setNewcomerFilter('ALL')}
              >
                전체 ({processedLoginLogs.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${newcomerFilter === 'UNREGISTERED' ? 'btn-primary' : 'btn-outline'}`}
                style={{ fontSize: '0.75rem', padding: '4px 10px', borderRadius: '16px' }}
                onClick={() => setNewcomerFilter('UNREGISTERED')}
              >
                미가입 ({unregisteredCount})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${newcomerFilter === 'REGISTERED' ? 'btn-primary' : 'btn-outline'}`}
                style={{ fontSize: '0.75rem', padding: '4px 10px', borderRadius: '16px' }}
                onClick={() => setNewcomerFilter('REGISTERED')}
              >
                가입완료 ({registeredCount})
              </button>
            </div>

            <div style={{ flex: 1, minWidth: '160px', position: 'relative' }}>
              <input
                type="text"
                placeholder="UID 또는 회원 이름 검색..."
                value={newcomerSearch}
                onChange={(e) => setNewcomerSearch(e.target.value)}
                style={{
                  width: '100%',
                  padding: '7px 10px',
                  fontSize: '0.8125rem',
                  borderRadius: '6px',
                  border: '1px solid var(--color-border, #cbd5e1)',
                  boxSizing: 'border-box'
                }}
              />
              {newcomerSearch && (
                <button
                  type="button"
                  onClick={() => setNewcomerSearch('')}
                  style={{
                    position: 'absolute',
                    right: '8px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    fontSize: '0.75rem',
                    color: '#94a3b8',
                    cursor: 'pointer'
                  }}
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Login Logs List */}
          {filteredLoginLogs.length === 0 ? (
            <div
              style={{
                padding: '40px 10px',
                textAlign: 'center',
                color: '#94a3b8',
                background: 'var(--color-bg-primary, #ffffff)',
                borderRadius: '8px',
                border: '1px dashed var(--color-border, #cbd5e1)'
              }}
            >
              {processedLoginLogs.length === 0
                ? '아직 기록된 카카오 로그인 이력이 없습니다. 사용자가 로그인하면 실시간으로 자동 집계됩니다.'
                : '검색 및 필터 조건과 일치하는 기록이 없습니다.'}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {filteredLoginLogs.map((log) => {
                const member = log.member;
                const isRegistered = log.isRegistered;
                const roleMeta = member ? ROLE_META[member.role] || ROLE_META.Member : null;
                const isCopied = copiedUid === log.uid;

                return (
                  <div
                    key={log.uid}
                    style={{
                      background: 'var(--color-bg-primary, #ffffff)',
                      border: '1px solid var(--color-border, #e2e8f0)',
                      borderRadius: '8px',
                      padding: '12px 14px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px'
                    }}
                  >
                    {/* Top Row: Registration Status, Role badge, Login Count */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        flexWrap: 'wrap'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {isRegistered ? (
                          <span
                            style={{
                              background: '#ecfdf5',
                              color: '#059669',
                              border: '1px solid #a7f3d0',
                              fontSize: '0.6875rem',
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: '4px'
                            }}
                          >
                            ✓ 가입 완료
                          </span>
                        ) : (
                          <span
                            style={{
                              background: '#fffbeb',
                              color: '#d97706',
                              border: '1px solid #fde68a',
                              fontSize: '0.6875rem',
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: '4px'
                            }}
                          >
                            ⏳ 가입 대기 (미등록)
                          </span>
                        )}

                        {roleMeta && (
                          <span
                            style={{
                              fontSize: '0.6875rem',
                              fontWeight: 600,
                              background: roleMeta.badgeColor,
                              color: '#ffffff',
                              padding: '2px 6px',
                              borderRadius: '4px'
                            }}
                          >
                            {roleMeta.label}
                          </span>
                        )}
                      </div>

                      <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#3b82f6' }}>
                        접속 <strong>{log.loginCount || 1}</strong>회
                      </div>
                    </div>

                    {/* Middle Row: Name (or Hidden if unregistered) & Dates */}
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        flexWrap: 'wrap'
                      }}
                    >
                      <div
                        style={{
                          fontSize: '0.875rem',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px'
                        }}
                      >
                        <span style={{ color: '#64748b', fontSize: '0.8125rem' }}>이름:</span>
                        {isRegistered ? (
                          <strong style={{ color: 'var(--color-text-primary, #0f172a)' }}>
                            {log.displayName}
                            {member?.city ? ` (${member.city})` : ''}
                          </strong>
                        ) : (
                          <span
                            style={{
                              color: '#94a3b8',
                              fontStyle: 'italic',
                              fontSize: '0.8125rem'
                            }}
                          >
                            (미가입 회원 - 이름 제외)
                          </span>
                        )}
                      </div>

                      <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                        <span>최근 접속: </span>
                        <strong style={{ color: '#334155' }}>
                          {formatLogDate(log.lastLoginAt || log.firstLoginAt)}
                        </strong>
                      </div>
                    </div>

                    {/* Bottom Row: UID & Copy Button */}
                    <div
                      style={{
                        background: 'var(--color-bg-secondary, #f8fafc)',
                        border: '1px solid var(--color-border, #e2e8f0)',
                        borderRadius: '6px',
                        padding: '6px 10px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        fontSize: '0.75rem'
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          overflow: 'hidden'
                        }}
                      >
                        <span style={{ color: '#64748b', flexShrink: 0 }}>UID:</span>
                        <code
                          style={{
                            fontFamily: 'monospace',
                            color: '#0f172a',
                            fontWeight: 600,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {log.uid}
                        </code>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleCopyUid(log.uid)}
                        className="btn btn-outline btn-sm"
                        style={{
                          fontSize: '0.6875rem',
                          padding: '2px 8px',
                          flexShrink: 0,
                          background: isCopied ? '#10b981' : '#ffffff',
                          color: isCopied ? '#ffffff' : 'inherit',
                          borderColor: isCopied ? '#10b981' : 'var(--color-border, #cbd5e1)'
                        }}
                      >
                        {isCopied ? '복사됨 ✓' : 'UID 복사'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Sub-tab: Meeting Management (확장형 모임 관리) */}
      {subTab === 'meetings' && (
        <section className="list-section">
          <div className="section-title-row" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <h3>모임 관리</h3>
              <p className="sub-meta">최신순 전체 모임 목록 · 카드 클릭 시 모임 상세로 이동합니다.</p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span className="platform-badge">{visibleMeetings.length}건</span>
            </div>
          </div>

          {visibleMeetings.length === 0 ? (
            <p className="muted-text">등록된 모임이 없습니다.</p>
          ) : (
            <div className="divider-list">
              {displayedAdminMeetings.map((m) => {
                  const applicants = m.applicants || [];
                  const validApplicants = applicants.filter((uid) =>
                    members.some((mem) => mem.uid === uid)
                  );
                  const orphanCount = applicants.length - validApplicants.length;
                  const isExpanded = expandedMeetingId === m.id;
                  const treasurerUid = m.treasurerUid || m.hostUid;

                  return (
                    <div
                      key={m.id}
                      className="list-item-row admin-meeting-card"
                      onClick={() => onOpenMeetingDetail && onOpenMeetingDetail(m.id)}
                      style={{
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'stretch',
                        gap: '8px'
                      }}
                    >
                      {/* Compact Primary Row: 일시 · 제목 · 00명 참석 */}
                      <div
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
                            gap: '8px',
                            flex: 1,
                            minWidth: '200px'
                          }}
                        >
                          <span className="muted-text" style={{ fontSize: '0.8125rem', whiteSpace: 'nowrap' }}>
                            {m.date ? String(m.date).slice(5, 16) : '일시 미정'}
                          </span>
                          <strong style={{ fontSize: '0.9375rem' }}>{m.title}</strong>
                          <span
                            className={`status-pill ${
                              m.status === 'settled' ? 'settled' : 'open'
                            }`}
                            style={{ fontSize: '0.6875rem', padding: '2px 6px' }}
                          >
                            {m.status === 'settled' ? '정산완료' : '진행중'}
                          </span>
                        </div>

                        {/* Interactive Attendees Trigger & Extension Slot */}
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px'
                          }}
                        >
                          <button
                            type="button"
                            className={`btn btn-sm ${isExpanded ? 'btn-primary' : 'btn-outline'}`}
                            style={{
                              padding: '3px 9px',
                              fontSize: '0.75rem',
                              borderRadius: '14px',
                              whiteSpace: 'nowrap'
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedMeetingId(isExpanded ? null : m.id);
                            }}
                            title="참석자 명단 펼치기/접기"
                          >
                            👥 {validApplicants.length}명 참석 {orphanCount > 0 ? `(⚠️${orphanCount}) ` : ''}{isExpanded ? '▲' : '▼'}
                          </button>

                          {/* Future Extension Action Slot */}
                          <div
                            className="admin-meeting-actions-slot"
                            onClick={(e) => e.stopPropagation()}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                          >
                            <span
                              className="sub-meta"
                              style={{ fontSize: '0.75rem', cursor: 'pointer' }}
                              onClick={() => onOpenMeetingDetail && onOpenMeetingDetail(m.id)}
                            >
                              상세 →
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Inline Accordion: Attendees List */}
                      {isExpanded && (
                        <div
                          className="admin-attendee-accordion"
                          onClick={(e) => e.stopPropagation()}
                          style={{
                            marginTop: '6px',
                            padding: '10px 12px',
                            background: 'var(--bg-subtle, rgba(0,0,0,0.03))',
                            borderRadius: '8px',
                            border: '1px solid var(--border-color, #e5e7eb)'
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              marginBottom: '8px'
                            }}
                          >
                            <span className="sub-meta" style={{ fontWeight: 600 }}>
                              참석 신청자 명단 ({validApplicants.length}명)
                              {orphanCount > 0 && (
                                <span style={{ color: '#ef4444', marginLeft: '6px', fontSize: '0.6875rem' }}>
                                  (미확인 계정 {orphanCount}건 감지됨)
                                </span>
                              )}
                            </span>
                            <span className="muted-text" style={{ fontSize: '0.6875rem' }}>
                              장소: {m.location}
                            </span>
                          </div>

                          {validApplicants.length === 0 ? (
                            <p className="muted-text" style={{ margin: 0, fontSize: '0.75rem' }}>
                              참석 신청자가 없습니다.
                            </p>
                          ) : (
                            <div className="detail-attendee-grid" style={{ marginTop: 0 }}>
                              {validApplicants.map((uid) => {
                                const mem = members.find((memObj) => memObj.uid === uid);
                                if (!mem) return null;
                                const isHost = uid === m.hostUid;
                                const isTreasurer = uid === treasurerUid;
                                return (
                                  <div key={uid} className="detail-attendee-item">
                                    <span
                                      className="feed-avatar-circle sm"
                                      style={{ backgroundColor: getAvatarBg(uid) }}
                                    >
                                      {mem.realName ? mem.realName.slice(0, 1) : '?'}
                                    </span>
                                    <span className="detail-attendee-nick">
                                      {formatMemberNickname(mem)}
                                    </span>
                                    {isHost && (
                                      <span className="platform-badge" style={{ fontSize: '0.625rem' }}>
                                        벙주
                                      </span>
                                    )}
                                    {!isHost && isTreasurer && (
                                      <span className="location-pill" style={{ fontSize: '0.625rem' }}>
                                        총무
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </section>
      )}

      {/* Sub-tab: Requests Management (신규 가입 승인, 계정 연동 승인 및 벙대기실 조기 오픈) */}
      {subTab === 'requests' && (
        <>
          {/* Section 0: Pure New Member Signup Approval Requests */}
          <section className="list-section" style={{ marginBottom: '16px' }}>
            <div className="section-title-row">
              <h3 style={{ margin: 0 }}>
                신규 회원 가입 승인 요청 ({pendingNewSignups.length})
              </h3>
            </div>
            <p className="sub-meta" style={{ marginTop: '4px', marginBottom: '10px' }}>
              카카오로 신규 가입하여 운영진의 승인을 기다리는 회원입니다. 승인 시 정회원(신입) 자격으로 전체 모임 및 기능에 접근할 수 있게 됩니다.
            </p>

            {pendingNewSignups.length === 0 ? (
              <p className="muted-text" style={{ padding: '12px 0' }}>
                현재 대기 중인 신규 가입 요청이 없습니다.
              </p>
            ) : (
              <div className="divider-list" style={{ marginTop: '10px' }}>
                {pendingNewSignups.map((applicant) => {
                  return (
                    <div
                      key={applicant.uid}
                      style={{
                        padding: '12px',
                        background: '#ffffff',
                        border: '1px solid #cbd5e1',
                        borderRadius: '8px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        marginBottom: '8px'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <div>
                          <span style={{ fontSize: '0.875rem', fontWeight: 700 }}>
                            신규 신청자: {formatMemberNickname(applicant)}
                          </span>
                          <span style={{ fontSize: '0.6875rem', color: '#64748b', marginLeft: '6px' }}>
                            ({applicant.uid})
                          </span>
                          {(applicant.isSimulation || (applicant.uid && applicant.uid.startsWith('kakao:sim-'))) && (
                            <span
                              className="platform-badge"
                              style={{ background: '#10b981', color: '#fff', fontSize: '0.625rem', marginLeft: '6px' }}
                            >
                              🧪 시뮬레이션
                            </span>
                          )}
                        </div>
                        <span
                          className="lounge-waiting-badge"
                          style={{
                            background: '#fef3c7',
                            color: '#92400e'
                          }}
                        >
                          가입 승인 대기
                        </span>
                      </div>

                      <div
                        style={{
                          background: '#f8fafc',
                          border: '1px solid #e2e8f0',
                          borderRadius: '6px',
                          padding: '8px 10px',
                          fontSize: '0.75rem',
                          lineHeight: 1.6
                        }}
                      >
                        <div>
                          <strong>활동 닉네임:</strong> {applicant.realName} {applicant.legalName ? `(실명: ${applicant.legalName})` : ''} · <strong>지역:</strong> {applicant.city} ({applicant.homeCity})
                        </div>
                        <div>
                          <strong>성별 / 혼인구분:</strong> {applicant.gender === '여' ? '여성' : '남성'} · {applicant.maritalStatus === 'single' ? '미혼' : applicant.maritalStatus === 'married' ? '기혼' : '돌싱'} · <strong>신청일:</strong> {applicant.joinedAt || '오늘'}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                        {onAdminApproveNewMember && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() =>
                              runArmed(`approve-new:${applicant.uid}`, () =>
                                onAdminApproveNewMember(applicant.uid)
                              )
                            }
                          >
                            {isArmed(`approve-new:${applicant.uid}`)
                              ? '확인: 즉시 정회원 가입 승인'
                              : '✅ 승인 (정회원 활성화)'}
                          </button>
                        )}
                        {onAdminRejectNewMember && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ color: '#ef4444', borderColor: '#fca5a5' }}
                            onClick={() =>
                              runArmed(`reject-new:${applicant.uid}`, () =>
                                onAdminRejectNewMember(applicant.uid)
                              )
                            }
                          >
                            {isArmed(`reject-new:${applicant.uid}`) ? '반려 확인' : '❌ 반려'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section 1: Account Link / Historical Data Transfer Requests */}
          <section className="list-section" style={{ marginBottom: '16px' }}>
            <div className="section-title-row">
              <h3 style={{ margin: 0 }}>
                회원 계정 연동 및 이전 이력 복구 승인 요청 ({pendingLinkRequests.length})
              </h3>
            </div>
            <p className="sub-meta" style={{ marginTop: '4px', marginBottom: '10px' }}>
              카카오로 가입한 회원이 이전 벙기록/탈퇴자/방랑자 계정으로 연동을 신청한 목록입니다. 단톡방 본인 확인 후 승인 시 이전 최초 가입일, 누적 벙점수, 주최/참석 이력이 새 카카오 계정으로 안전하게 합쳐집니다.
            </p>

            {pendingLinkRequests.length === 0 ? (
              <p className="muted-text" style={{ padding: '12px 0' }}>
                현재 대기 중인 계정 연동 요청이 없습니다.
              </p>
            ) : (
              <div className="divider-list" style={{ marginTop: '10px' }}>
                {pendingLinkRequests.map((applicant) => {
                  const target = members.find(
                    (x) =>
                      x.uid === applicant.linkRequestSourceUid ||
                      (applicant.linkRequestRealName &&
                        x.realName.toLowerCase() === applicant.linkRequestRealName.toLowerCase())
                  );

                  const isSubPhone = applicant.linkRequestType === 'subPhone';

                  return (
                    <div
                      key={applicant.uid}
                      style={{
                        padding: '12px',
                        background: '#ffffff',
                        border: '1px solid #cbd5e1',
                        borderRadius: '8px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        marginBottom: '8px'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <div>
                          <span style={{ fontSize: '0.875rem', fontWeight: 700 }}>
                            신청자: {formatMemberNickname(applicant)}
                          </span>
                          <span style={{ fontSize: '0.6875rem', color: '#64748b', marginLeft: '6px' }}>
                            ({applicant.uid})
                          </span>
                          {(applicant.isSimulation || (applicant.uid && applicant.uid.startsWith('kakao:sim-'))) && (
                            <span
                              className="platform-badge"
                              style={{ background: '#10b981', color: '#fff', fontSize: '0.625rem', marginLeft: '6px' }}
                            >
                              🧪 시뮬레이션
                            </span>
                          )}
                        </div>
                        <span
                          className="lounge-waiting-badge"
                          style={{
                            background: isSubPhone ? '#dbeafe' : '#fef3c7',
                            color: isSubPhone ? '#1e40af' : '#92400e'
                          }}
                        >
                          {isSubPhone ? '📱 서브폰 연동 요청' : '승인 대기 (이력 승계)'}
                        </span>
                      </div>

                      {target ? (
                        <div
                          style={{
                            background: '#f8fafc',
                            border: '1px solid #e2e8f0',
                            borderRadius: '6px',
                            padding: '8px 10px',
                            fontSize: '0.75rem',
                            lineHeight: 1.6
                          }}
                        >
                          <div>
                            <strong>{isSubPhone ? '연계 대상 본계정:' : '연계 대상 원본:'}</strong>{' '}
                            <span style={{ fontWeight: 700, color: '#0f172a' }}>
                              [{ROLE_META[target.role]?.label}] {formatMemberNickname(target)}
                            </span>{' '}
                            (UID: {target.uid})
                          </div>

                          {isSubPhone ? (
                            <>
                              <div>
                                <strong>등록될 서브폰 Kakao UID:</strong>{' '}
                                <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>{applicant.uid}</span>
                              </div>
                              {applicant.linkRequestSubName ? (
                                <div>
                                  <strong>보조 닉네임 (별칭):</strong>{' '}
                                  <span style={{ fontWeight: 700, color: '#2563eb' }}>{applicant.linkRequestSubName}</span>
                                  <span style={{ fontSize: '0.6875rem', color: '#64748b', marginLeft: '6px' }}>
                                    (벙 기록 파서 및 출석부에서 본계정으로 자동 통합)
                                  </span>
                                </div>
                              ) : null}
                              {applicant.city && applicant.city !== target.city ? (
                                <div>
                                  <strong>서브 거주지:</strong> {applicant.city}
                                  <span style={{ fontSize: '0.6875rem', color: '#64748b', marginLeft: '6px' }}>
                                    (본계정 기본 거주지: {target.city})
                                  </span>
                                </div>
                              ) : null}
                            </>
                          ) : (
                            <>
                              <div>
                                <strong>승계될 이력:</strong> 누적 점수{' '}
                                <span style={{ fontWeight: 700, color: '#e11d48' }}>
                                  {target.totalScore}점
                                </span>{' '}
                                (참석 {target.attendanceCount}회, 주최 {target.hostCount}회)
                              </div>
                              <div>
                                <strong>최초 가입일:</strong> {target.joinedAt || '기록 없음'} (뱃지 {target.entryBadge}) · 거주지 {target.city}
                              </div>
                              {target.role === 'Withdrawn' || target.role === 'Wanderer' ? (
                                <div style={{ color: '#b45309', fontWeight: 600 }}>
                                  ⚠️ 현재 상태가 [{ROLE_META[target.role]?.label}]입니다. 승인 시 활동 등급({target.totalScore >= 100 ? 'VIP' : '일반회원'})으로 즉시 복원됩니다.
                                </div>
                              ) : null}
                            </>
                          )}
                        </div>
                      ) : (
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
                          신청 닉네임: <strong>{applicant.linkRequestRealName || '미지정'}</strong> (일치하는 원본을 찾을 수 없습니다)
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
                        {target && isSubPhone && onApproveSubPhone ? (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            style={{ background: '#2563eb', borderColor: '#1d4ed8' }}
                            onClick={() =>
                              runArmed(`approve-subphone:${applicant.uid}`, () =>
                                onApproveSubPhone(applicant.uid, target.uid, applicant.linkRequestSubName)
                              )
                            }
                          >
                            {isArmed(`approve-subphone:${applicant.uid}`)
                              ? '확인: 본계정에 서브폰 즉시 등록'
                              : '📱 승인 (본계정에 서브폰 등록)'}
                          </button>
                        ) : target && onApproveAccountLink ? (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() =>
                              runArmed(`approve-link:${applicant.uid}`, () =>
                                onApproveAccountLink(applicant.uid, target.uid)
                              )
                            }
                          >
                            {isArmed(`approve-link:${applicant.uid}`)
                              ? '확인: 모든 이력 승계 및 합치기'
                              : '✅ 승인 (계정 연동 & 이력 승계)'}
                          </button>
                        ) : null}
                        {onRejectAccountLink && (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            style={{ color: '#ef4444', borderColor: '#fca5a5' }}
                            onClick={() =>
                              runArmed(`reject-link:${applicant.uid}`, () =>
                                onRejectAccountLink(applicant.uid)
                              )
                            }
                          >
                            {isArmed(`reject-link:${applicant.uid}`) ? '반려 확인' : '❌ 반려'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section 2: Early Lounge Access Requests */}
          <section className="list-section">
            <div className="section-title-row">
              <h3 style={{ margin: 0 }}>
                벙대기실 조기 오픈 대기 요청 ({pendingLoungeRequests.length})
              </h3>
            </div>

          {pendingLoungeRequests.length === 0 ? (
            <p className="muted-text" style={{ padding: '16px 0' }}>
              현재 대기 중인 벙대기실 조기 오픈 요청이 없습니다.
            </p>
          ) : (
            <div className="divider-list" style={{ marginTop: '12px' }}>
              {pendingLoungeRequests.map((m) => {
                const scheduleText = formatScheduleDetailText(m);
                const req = m.loungeRequest || {};
                const requestedTime = req.requestedAt
                  ? new Date(req.requestedAt).toLocaleString('ko-KR', {
                      month: 'long',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit'
                    })
                  : '일시 미상';

                return (
                  <div key={m.id} className="admin-request-card">
                    <div className="admin-request-header">
                      <div>
                        <span className="platform-badge" style={{ marginRight: '6px' }}>#{m.id}</span>
                        <strong style={{ fontSize: '0.9375rem' }}>{m.title}</strong>
                      </div>
                      <span className="lounge-waiting-badge">승인 대기 중</span>
                    </div>

                    <div className="admin-request-body">
                      <div><strong>일정:</strong> {scheduleText}</div>
                      <div style={{ marginTop: '4px' }}>
                        <strong>요청자:</strong> {req.requestedByName || '참석자'}{' '}
                        <span className="sub-meta">({requestedTime})</span>
                      </div>
                    </div>

                    <div className="admin-request-actions" style={{ marginTop: '8px' }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => handleApproveLoungeRequest(m.id)}
                      >
                        승인 (조기 오픈)
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${
                          isArmed(`reject:${m.id}`) ? 'btn-primary' : 'btn-outline'
                        }`}
                        onClick={() =>
                          runArmed(`reject:${m.id}`, () =>
                            handleRejectLoungeRequest(m.id)
                          )
                        }
                      >
                        {isArmed(`reject:${m.id}`) ? '반려 확인' : '반려'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => onOpenMeetingDetail && onOpenMeetingDetail(m.id)}
                      >
                        모임 상세
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Infinite Scroll Sentinel for Admin Meetings */}
          {displayedAdminMeetings.length < sortedAdminMeetings.length && (
            <div ref={adminMeetingSentinelRef} className="infinite-scroll-sentinel">
              모임 목록 더 불러오는 중... ({displayedAdminMeetings.length} / {sortedAdminMeetings.length}개)
            </div>
          )}

          {/* Approved Open Meetings */}
          {approvedLoungeMeetings.length > 0 && (
            <div style={{ marginTop: '30px' }}>
              <div className="section-title-row">
                <h3 style={{ margin: 0, fontSize: '0.9375rem' }}>
                  사전 승인 완료된 벙대기실 ({approvedLoungeMeetings.length})
                </h3>
              </div>
              <div className="divider-list" style={{ marginTop: '10px' }}>
                {approvedLoungeMeetings.map((m) => (
                  <div
                    key={m.id}
                    className="admin-request-card"
                    style={{ background: 'var(--color-subtle-bg, #f8fafc)' }}
                  >
                    <div className="admin-request-header">
                      <div>
                        <span className="platform-badge" style={{ marginRight: '6px' }}>#{m.id}</span>
                        <strong>{m.title}</strong>
                      </div>
                      <span className="lounge-attend-badge">조기 오픈 중</span>
                    </div>
                    <div className="admin-request-body">
                      <div><strong>일정:</strong> {formatScheduleDetailText(m)}</div>
                      {m.loungeApprovedAt && (
                        <div className="sub-meta" style={{ marginTop: '4px' }}>
                          승인 일시: {new Date(m.loungeApprovedAt).toLocaleString('ko-KR')}
                        </div>
                      )}
                    </div>
                    <div className="admin-request-actions" style={{ marginTop: '8px' }}>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => onOpenMeetingDetail && onOpenMeetingDetail(m.id, 'lounge')}
                      >
                        벙대기실 열람
                      </button>
                      <button
                        type="button"
                        className={`btn btn-sm ${
                          isArmed(`unapprove:${m.id}`) ? 'btn-primary' : 'btn-outline'
                        }`}
                        onClick={() =>
                          runArmed(`unapprove:${m.id}`, () =>
                            handleCancelLoungeApproval(m.id)
                          )
                        }
                      >
                        {isArmed(`unapprove:${m.id}`) ? '취소 확인' : '승인 취소'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </>
    )}
      {subTab === 'scores' && (
        <section className="list-section">
          <h3 style={{ marginBottom: '12px' }}>수동 점수 가감</h3>

          <form onSubmit={handleAdjustScoreSubmit} className="stack-gap">
            <div className="form-grid">
              <div className="form-field">
                <label htmlFor="score-target">대상 회원 선택</label>
                <select
                  id="score-target"
                  value={scoreForm.targetUid}
                  onChange={(e) =>
                    setScoreForm({ ...scoreForm, targetUid: e.target.value })
                  }
                >
                  {members.map((m) => (
                    <option key={m.uid} value={m.uid}>
                      {formatMemberNickname(m)} (현재 {m.totalScore}점)
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label htmlFor="score-delta">가감 점수 (예: +2 또는 -1)</label>
                <input
                  id="score-delta"
                  type="number"
                  required
                  value={scoreForm.delta}
                  onChange={(e) =>
                    setScoreForm({ ...scoreForm, delta: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor="score-reason">지급 / 차감 사유</label>
              <input
                id="score-reason"
                type="text"
                required
                placeholder="예: 11월 우수 모임장 이벤트 보너스"
                value={scoreForm.reason}
                onChange={(e) =>
                  setScoreForm({ ...scoreForm, reason: e.target.value })
                }
              />
            </div>

            {scoreNotice && <div className="success-banner">✅ {scoreNotice}</div>}

            <div className="btn-row">
              <button type="submit" className="btn btn-primary">
                점수 즉시 반영
              </button>
            </div>
          </form>

          {/* Section: 1인 단독 벙점수 원천 재계산 */}
          <div
            style={{
              marginTop: '20px',
              paddingTop: '16px',
              borderTop: '1px solid #e2e8f0'
            }}
          >
            <h4 style={{ margin: '0 0 6px 0', fontSize: '0.875rem', color: '#0f172a' }}>
              🔄 회원 1인 벙점수 원천 재계산 (개별 복원)
            </h4>
            <p className="sub-meta" style={{ marginBottom: '12px', lineHeight: 1.5 }}>
              특정 회원이 참석한 모든 마감 벙 기록을 역추적하여 출석 횟수와 벙점수(기본 + 권역별 원정)를 멱등하게 재계산하여 Firestore에 즉시 동기화합니다.
            </p>
            <div className="form-field" style={{ marginBottom: '10px' }}>
              <label htmlFor="recalc-target">재계산 대상 회원 선택</label>
              <select
                id="recalc-target"
                value={singleRecalcUid}
                onChange={(e) => setSingleRecalcUid(e.target.value)}
              >
                {members.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {formatMemberNickname(m)} [{ROLE_META[m.role]?.label || m.role || '회원'}] (현재 {m.totalScore}점 / {m.attendanceCount || 0}회)
                  </option>
                ))}
              </select>
            </div>
            {singleRecalcNotice && (
              <div
                style={{
                  padding: '8px 12px',
                  background: '#dcfce7',
                  color: '#166534',
                  border: '1px solid #bbf7d0',
                  borderRadius: '6px',
                  fontSize: '0.75rem',
                  marginBottom: '10px',
                  fontWeight: 600
                }}
              >
                {singleRecalcNotice}
              </div>
            )}
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                style={{ background: '#ffffff', color: '#0284c7', borderColor: '#38bdf8', fontWeight: 600 }}
                disabled={isSingleRecalculating || !singleRecalcUid}
                onClick={handleSingleRecalculate}
              >
                {isSingleRecalculating ? '점수 역추적 재계산 중...' : '⚡ 이 회원의 모임기록 기반 점수 최신화'}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Sub-tab 3: Notice & Community Rules Settings */}
      {subTab === 'config' && (
        <section className="list-section">
          <h3 style={{ marginBottom: '12px' }}>
            공지 및 시스템 연동 설정
          </h3>
          <form onSubmit={handleConfigSubmit} className="stack-gap">
            <div className="form-field">
              <label htmlFor="cfg-title">홈 공지 배너 제목</label>
              <input
                id="cfg-title"
                type="text"
                required
                value={configForm.noticeTitle}
                onChange={(e) =>
                  setConfigForm({ ...configForm, noticeTitle: e.target.value })
                }
              />
            </div>

            <div className="form-field">
              <label htmlFor="cfg-body">홈 공지 및 규칙 본문</label>
              <textarea
                id="cfg-body"
                rows={4}
                required
                value={configForm.noticeBody}
                onChange={(e) =>
                  setConfigForm({ ...configForm, noticeBody: e.target.value })
                }
              />
            </div>

            <div className="form-field">
              <label htmlFor="cfg-newcomer-body">
                신입 닉네임 페이지(/nickname) 안내 공지 본문
              </label>
              <textarea
                id="cfg-newcomer-body"
                rows={3}
                required
                value={configForm.newcomerNoticeBody}
                onChange={(e) =>
                  setConfigForm({
                    ...configForm,
                    newcomerNoticeBody: e.target.value
                  })
                }
              />
            </div>

            <div
              className="stack-gap"
              style={{
                paddingTop: '12px',
                borderTop: '1px solid var(--color-divider, #e2e8f0)'
              }}
            >
              <h4 style={{ margin: 0, fontSize: '0.95rem' }}>
                모임 발견 및 가입 설정
              </h4>

              <div className="divider-list">
                <div
                  className="list-item-row"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between'
                  }}
                >
                  <span>홈 모임 발견에 공개</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={configForm.discoverable}
                    aria-label="홈 모임 발견에 공개"
                    className={`calendar-switch ${
                      configForm.discoverable ? 'is-on' : ''
                    }`}
                    onClick={() =>
                      setConfigForm((prev) => ({
                        ...prev,
                        discoverable: !prev.discoverable
                      }))
                    }
                  >
                    <span className="calendar-switch-thumb">
                      <span className="calendar-switch-dash" />
                    </span>
                  </button>
                </div>
              </div>

              <div className="form-grid">
                <div className="form-field">
                  <label htmlFor="cfg-category">카테고리</label>
                  <select
                    id="cfg-category"
                    value={configForm.category}
                    onChange={(e) =>
                      setConfigForm({ ...configForm, category: e.target.value })
                    }
                  >
                    {SPACE_CATEGORIES.map((cat) => (
                      <option key={cat.key} value={cat.key}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="form-field">
                  <label>가입 방식</label>
                  <div className="ranking-segmented-bar" role="group" aria-label="가입 방식">
                    <button
                      type="button"
                      className={`ranking-seg-btn ${
                        configForm.joinPolicy === 'approval' ? 'active' : ''
                      }`}
                      onClick={() =>
                        setConfigForm({ ...configForm, joinPolicy: 'approval' })
                      }
                    >
                      운영진 승인 후 가입
                    </button>
                    <button
                      type="button"
                      className={`ranking-seg-btn ${
                        configForm.joinPolicy === 'open' ? 'active' : ''
                      }`}
                      onClick={() =>
                        setConfigForm({ ...configForm, joinPolicy: 'open' })
                      }
                    >
                      바로 가입
                    </button>
                  </div>
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="cfg-public-desc">공개 소개 문구</label>
                <input
                  id="cfg-public-desc"
                  type="text"
                  maxLength={200}
                  placeholder="모임 발견 목록에 표시될 한 줄 소개"
                  value={configForm.publicDescription}
                  onChange={(e) =>
                    setConfigForm({
                      ...configForm,
                      publicDescription: e.target.value
                    })
                  }
                />
              </div>
            </div>

            {configNotice && <div className="success-banner">✅ {configNotice}</div>}

            <div className="btn-row">
              <button type="submit" className="btn btn-primary">
                공지 설정 저장
              </button>
            </div>
          </form>

          <div
            className="stack-gap"
            style={{
              marginTop: '20px',
              paddingTop: '16px',
              borderTop: '1px solid var(--color-divider, #e2e8f0)'
            }}
          >
            <h4 style={{ margin: 0, fontSize: '0.95rem' }}>생일 일괄 등록</h4>
            <div className="form-field">
              <label htmlFor="cfg-birthday-bulk">생일 목록</label>
              <textarea
                id="cfg-birthday-bulk"
                rows={6}
                placeholder={'슈맨 음력 0622\n다온 1029'}
                value={birthdayBulkText}
                onChange={(e) => {
                  setBirthdayBulkText(e.target.value);
                  setBirthdayPreview(null);
                  setBirthdayNotice('');
                }}
              />
            </div>

            <div className="btn-row">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={birthdayBusy || !birthdayBulkText.trim()}
                onClick={handlePreviewBirthdays}
              >
                검증 미리보기
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={
                  birthdayBusy ||
                  !onBulkUpdateBirthdays ||
                  !(birthdayPreview?.matched?.length > 0 || birthdayBulkText.trim())
                }
                onClick={() =>
                  runArmed('bulk-birthday-apply', handleApplyBirthdays)
                }
              >
                {birthdayBusy
                  ? '반영 중...'
                  : isArmed('bulk-birthday-apply')
                    ? '반영 확인'
                    : '일괄 반영'}
              </button>
            </div>

            {birthdayPreview && (
              <div
                className="stack-gap"
                style={{
                  padding: '10px 12px',
                  background: 'var(--color-subtle-bg, #f8fafc)',
                  border: '1px solid var(--color-border, #cbd5e1)',
                  borderRadius: 'var(--radius-base, 6px)',
                  fontSize: '0.7812rem'
                }}
              >
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', fontWeight: 700 }}>
                  <span>매칭 {birthdayPreview.matched.length}명</span>
                  <span>
                    비활동 {birthdayPreview.matched.filter((m) => m.isInactive).length}명
                  </span>
                  <span>미매칭 {birthdayPreview.unmatched.length}건</span>
                  <span>중복 {birthdayPreview.duplicates.length}건</span>
                  <span>오류 {birthdayPreview.invalidLines.length}건</span>
                </div>
                {birthdayPreview.unmatched.length > 0 && (
                  <div className="sub-meta">
                    미매칭: {birthdayPreview.unmatched.map((u) => u.rawLine).join(', ')}
                  </div>
                )}
                {birthdayPreview.duplicates.length > 0 && (
                  <div className="sub-meta">
                    중복: {birthdayPreview.duplicates.map((d) => d.rawLine).join(', ')}
                  </div>
                )}
                {birthdayPreview.invalidLines.length > 0 && (
                  <div className="sub-meta">
                    오류: {birthdayPreview.invalidLines.map((x) => `${x.rawLine}(${x.reason})`).join(', ')}
                  </div>
                )}
              </div>
            )}

            {birthdayNotice && (
              <div className="success-banner" role="status">
                {birthdayNotice}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
