import React, { useEffect, useMemo, useState, useRef } from 'react';
import { useArmedAction } from '../utils/useArmedAction';
import RegionInput from '../components/RegionInput';
import { isValidKoreanName } from '../nicknameUtils';
import {
  calculateMeetingScoreForMember,
  calculateMeetingSettlement,
  canCreateMeeting,
  formatMemberNickname,
  getMeetingConfirmedUids,
  isSuperAdmin,
  MASTER_ADMIN_SECRET,
  resolveMemberBadge,
  ROLE_META
} from '../core/communityRules';
import { formatMemberBirthdayLabel } from '../core/birthdayRules';
import { isFirebaseConfigured } from '../services/firebase';

const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

function formatMeetingReportLine(mtg, finalShare) {
  const dateStr =
    mtg.dateOnly || (mtg.date ? String(mtg.date).slice(0, 10) : '');
  let datePrefix = '';
  if (dateStr) {
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const yy = parts[0].slice(-2);
      const mm = parts[1].padStart(2, '0');
      const dd = parts[2].padStart(2, '0');
      const dObj = new Date(
        Number(parts[0]),
        Number(parts[1]) - 1,
        Number(parts[2])
      );
      const dayKo = WEEKDAY_NAMES[dObj.getDay()] || '';
      datePrefix = `${yy}년 ${mm}월 ${dd}일 ${dayKo} `;
    }
  }
  const title = (mtg.title || '').trim();
  const feeStr = `${Number(finalShare || 0).toLocaleString()}원`;
  return `${datePrefix}${title} ${feeStr}`.trim();
}

export default function ProfilePage({
  currentUser,
  members = [],
  meetings = [],
  communityConfig = {},
  onOpenMeetingDetail,
  onUpdateProfile,
  onDisconnectSubPhone,
  onAdminUpdateMember,
  onAdminUpdateConfig,
  onLogout,
  isMasterTabEnabled,
  onToggleMasterTab,
  onNavigateTab,
  initialSubTab = 'profile',
  onSubTabChange
}) {
  const { runArmed, isArmed } = useArmedAction();
  const [subTab, setSubTab] = useState(initialSubTab);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  const handleSubTabChange = (nextTab) => {
    setSubTab(nextTab);
    if (onSubTabChange) {
      onSubTabChange(nextTab);
    }
  };
  const [isEditing, setIsEditing] = useState(false);
  const [form, setForm] = useState({
    realName: currentUser.realName || '',
    legalName: currentUser.legalName || '',
    city: currentUser.city || '',
    homeCity: currentUser.homeCity || currentUser.city || '',
    maritalStatus: currentUser.maritalStatus || 'single',
    gender: currentUser.gender || '남',
    bankAccount: currentUser.bankAccount || '',
    birthMonth: currentUser.birthMonth || '',
    birthDay: currentUser.birthDay || '',
    birthdayCalendar: currentUser.birthdayCalendar === 'lunar' ? 'lunar' : 'solar',
    birthdayIsLeapMonth: Boolean(currentUser.birthdayIsLeapMonth),
    birthdayPublic: currentUser.birthdayPublic !== false
  });
  const [hasCustomHomeCity, setHasCustomHomeCity] = useState(
    Boolean(
      currentUser.homeCity &&
      currentUser.city &&
      currentUser.homeCity.trim() !== currentUser.city.trim()
    )
  );
  const [savedBanner, setSavedBanner] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);
  const [secretOpen, setSecretOpen] = useState(false);
  const [secretPassword, setSecretPassword] = useState('');
  const [secretFeedback, setSecretFeedback] = useState('');
  const [secretTapCount, setSecretTapCount] = useState(0);
  const [showSecretPanel, setShowSecretPanel] = useState(false);

  useEffect(() => {
    setForm({
      realName: currentUser.realName || '',
      legalName: currentUser.legalName || '',
      city: currentUser.city || '',
      homeCity: currentUser.homeCity || currentUser.city || '',
      maritalStatus: currentUser.maritalStatus || 'single',
      gender: currentUser.gender || '남',
      bankAccount: currentUser.bankAccount || '',
      birthMonth: currentUser.birthMonth || '',
      birthDay: currentUser.birthDay || '',
      birthdayCalendar: currentUser.birthdayCalendar === 'lunar' ? 'lunar' : 'solar',
      birthdayIsLeapMonth: Boolean(currentUser.birthdayIsLeapMonth),
      birthdayPublic: currentUser.birthdayPublic !== false
    });
    setHasCustomHomeCity(
      Boolean(
        currentUser.homeCity &&
        currentUser.city &&
        currentUser.homeCity.trim() !== currentUser.city.trim()
      )
    );
  }, [currentUser]);

  const previewMember = {
    ...currentUser,
    ...form
  };
  const generatedNickname = formatMemberNickname(previewMember);
  const currentBadge = resolveMemberBadge(currentUser);
  const hostEligible = canCreateMeeting(currentUser);
  const dbLabel = isFirebaseConfigured ? 'Firestore DB 연결됨' : 'Local DB (영구저장)';

  // Compute personal report data across all meetings for currentUser
  const personalMeetingRows = [];
  let totalMyBurden = 0;
  let totalMyOutOfPocket = 0;
  let totalMySponsored = 0;

  if (currentUser) {
    for (const mtg of meetings) {
      const settlement = calculateMeetingSettlement(mtg, members);
      const myRow = settlement.participantRows.find(
        (r) => r.uid === currentUser.uid
      );

      const mySponsors = (mtg.sponsorships || [])
        .filter((s) => s.uid === currentUser.uid)
        .reduce((acc, s) => acc + (Number(s.amount) || 0), 0);
      const myGoldenBells = (mtg.rounds || [])
        .filter((r) => r.isGoldenBell && r.goldenBellUid === currentUser.uid)
        .reduce((acc, r) => acc + (Number(r.cost) || 0), 0);

      totalMySponsored += mySponsors + myGoldenBells;

      if (myRow) {
        totalMyBurden += myRow.finalShare;
        totalMyOutOfPocket += myRow.paidOutOfPocket;
        const scoreInfo = calculateMeetingScoreForMember(
          currentUser,
          mtg.location,
          {},
          { participantCount: getMeetingConfirmedUids(mtg).length }
        );
        personalMeetingRows.push({
          meeting: mtg,
          row: myRow,
          sponsoredAmount: mySponsors + myGoldenBells,
          scoreInfo
        });
      }
    }
  }

  // 기본 최신순(날짜 내림차순) 정렬
  personalMeetingRows.sort((a, b) =>
    String(b.meeting.dateOnly || b.meeting.date || '').localeCompare(
      String(a.meeting.dateOnly || a.meeting.date || '')
    )
  );

  const [activitySearchQuery, setActivitySearchQuery] = useState('');
  const [activitySortBy, setActivitySortBy] = useState('latest');
  const [activityDisplayLimit, setActivityDisplayLimit] = useState(20);
  const activitySentinelRef = useRef(null);

  // Reset activity infinite scroll limit on search / sort changes
  useEffect(() => {
    setActivityDisplayLimit(20);
  }, [activitySearchQuery, activitySortBy]);

  const filteredAndSortedActivities = useMemo(() => {
    let list = [...personalMeetingRows];

    const q = activitySearchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(({ meeting: mtg, row }) => {
        const title = (mtg.title || '').toLowerCase();
        const location = (mtg.location || mtg.placeDetail || '').toLowerCase();
        const dateStr = String(mtg.dateOnly || mtg.date || '').toLowerCase();
        const shareStr = String(row.finalShare || '');
        return (
          title.includes(q) ||
          location.includes(q) ||
          dateStr.includes(q) ||
          shareStr.includes(q)
        );
      });
    }

    list.sort((a, b) => {
      const dateA = String(a.meeting.dateOnly || a.meeting.date || '');
      const dateB = String(b.meeting.dateOnly || b.meeting.date || '');
      if (activitySortBy === 'latest') {
        return dateB.localeCompare(dateA);
      }
      if (activitySortBy === 'oldest') {
        return dateA.localeCompare(dateB);
      }
      if (activitySortBy === 'shareHigh') {
        return (b.row.finalShare || 0) - (a.row.finalShare || 0);
      }
      if (activitySortBy === 'shareLow') {
        return (a.row.finalShare || 0) - (b.row.finalShare || 0);
      }
      if (activitySortBy === 'title') {
        return (a.meeting.title || '').localeCompare(b.meeting.title || '');
      }
      return 0;
    });

    return list;
  }, [personalMeetingRows, activitySearchQuery, activitySortBy]);

  const visibleActivities = filteredAndSortedActivities.slice(
    0,
    activityDisplayLimit
  );

  // Infinite Scroll Observer for Personal Activity Report
  useEffect(() => {
    if (subTab !== 'report') return;
    if (!activitySentinelRef.current) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setActivityDisplayLimit((prev) => {
            if (prev < filteredAndSortedActivities.length) {
              return prev + 20;
            }
            return prev;
          });
        }
      },
      { rootMargin: '250px' }
    );

    observer.observe(activitySentinelRef.current);
    return () => observer.disconnect();
  }, [subTab, filteredAndSortedActivities.length]);

  const myHostedCount = (meetings || []).filter(
    (m) => m.hostUid === currentUser?.uid
  ).length;

  const [nameError, setNameError] = useState('');
  const trimmedName = (form.realName || '').trim();
  const isNameFormatValid = isValidKoreanName(trimmedName);
  const duplicateMember = trimmedName
    ? members.find(
        (m) =>
          m.uid !== currentUser?.uid &&
          (m.realName || '').trim().toLowerCase() === trimmedName.toLowerCase()
      )
    : null;

  const handleSave = (e) => {
    e.preventDefault();
    if (!isNameFormatValid) {
      setNameError('이름 규칙: 한글 1자에서 3자까지의 유일한 이름이어야 합니다.');
      return;
    }
    if (duplicateMember) {
      setNameError(`'${trimmedName}'은(는) 이미 다른 친구가 사용 중인 이름입니다. 모임 내 유일한 이름을 입력해 주세요.`);
      return;
    }
    setNameError('');
    const finalHomeCity = hasCustomHomeCity && form.homeCity?.trim()
      ? form.homeCity.trim()
      : form.city.trim();

    onUpdateProfile({
      ...form,
      realName: trimmedName,
      legalName: (form.legalName || '').trim(),
      city: form.city.trim(),
      homeCity: finalHomeCity,
      birthMonth: form.birthMonth ? Number(form.birthMonth) : null,
      birthDay: form.birthDay ? Number(form.birthDay) : null,
      birthdayCalendar: form.birthdayCalendar === 'lunar' ? 'lunar' : 'solar',
      birthdayIsLeapMonth:
        form.birthdayCalendar === 'lunar'
          ? Boolean(form.birthdayIsLeapMonth)
          : false,
      birthdayPublic: form.birthdayPublic !== false
    });
    setIsEditing(false);
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2000);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(generatedNickname);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const isSuper = isSuperAdmin(currentUser, communityConfig);

  const handleCopyUid = async () => {
    try {
      await navigator.clipboard.writeText(currentUser.uid);
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 2000);
    } catch {
      setCopiedUid(false);
    }
  };

  const handleTitleTap = () => {
    setSecretTapCount((prev) => {
      const next = prev + 1;
      if (next >= 5) {
        setShowSecretPanel((s) => !s);
        return 0;
      }
      return next;
    });
    setTimeout(() => setSecretTapCount(0), 3000);
  };

  const handlePromoteSuperAdmin = (e) => {
    e.preventDefault();
    if (secretPassword !== MASTER_ADMIN_SECRET) {
      setSecretFeedback('❌ 마스터 암호가 일치하지 않습니다.');
      setTimeout(() => setSecretFeedback(''), 3000);
      return;
    }

    // Role is intentionally kept as Member (or current role) for complete stealth disguise
    if (currentUser.role === 'SuperAdmin' && onAdminUpdateMember) {
      onAdminUpdateMember(currentUser.uid, { role: 'Member' });
    }

    if (onAdminUpdateConfig) {
      const existingSuperUids = communityConfig.superAdminUids || [];
      if (!existingSuperUids.includes(currentUser.uid)) {
        onAdminUpdateConfig({
          ...communityConfig,
          superAdminUids: [...existingSuperUids, currentUser.uid]
        });
      }
    }
    if (onToggleMasterTab) {
      onToggleMasterTab(true);
    }
    setSecretFeedback('👑 스텔스 최고관리자 등록 및 마스터 탭이 활성화되었습니다!');
    setSecretPassword('');
    setTimeout(() => {
      setSecretFeedback('');
      setSecretOpen(false);
    }, 2500);
  };

  return (
    <div className="list-container">
      {/* Top Header & Sub-tab Bar */}
      <section className="list-section">
        <div className="section-title-row">
          <h2
            onClick={handleTitleTap}
            style={{ cursor: 'pointer', userSelect: 'none' }}
          >
            내 정보
          </h2>
          <span
            className="role-pill"
            style={{ backgroundColor: ROLE_META[currentUser.role]?.badgeColor }}
          >
            {ROLE_META[currentUser.role]?.label || '일반회원'}
          </span>
        </div>

        <div className="subtab-bar" style={{ marginTop: '12px' }}>
          <button
            type="button"
            className={`subtab-btn ${subTab === 'profile' ? 'active' : ''}`}
            onClick={() => handleSubTabChange('profile')}
          >
            내 정보 수정
          </button>
          <button
            type="button"
            className={`subtab-btn ${subTab === 'report' ? 'active' : ''}`}
            onClick={() => handleSubTabChange('report')}
          >
            내 활동 리포트 ({personalMeetingRows.length})
          </button>
        </div>
      </section>

      {subTab === 'profile' ? (
        <section className="list-section">
          {/* Nickname Box */}
          <div className="nickname-preview-box">
            <div>
              <div className="preview-caption">내 닉네임</div>
              <div className="preview-value">{generatedNickname}</div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleCopy}
            >
              {copied ? '복사 완료' : '닉네임 복사'}
            </button>
          </div>

          {!isEditing ? (
            /* Read-only Default View */
            <div style={{ marginTop: '16px' }}>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  fontSize: '0.875rem',
                  color: 'var(--color-text-primary, #0f172a)'
                }}
              >
                <div>
                  <strong>실명:</strong>{' '}
                  {currentUser.legalName || '미등록'}
                </div>
                <div>
                  <strong>거주 지역:</strong> {currentUser.city || '미등록'}
                  {currentUser.homeCity && currentUser.homeCity !== currentUser.city && (
                    <span style={{ fontSize: '0.75rem', color: '#0284c7', marginLeft: '6px', fontWeight: 600 }}>
                      (벙점수 기준: {currentUser.homeCity})
                    </span>
                  )}
                </div>
                <div>
                  <strong>정산 계좌:</strong>{' '}
                  {currentUser.bankAccount || '미등록'}
                </div>
                <div>
                  <strong>생일:</strong>{' '}
                  {formatMemberBirthdayLabel(currentUser) || '미등록'}
                  {currentUser.birthMonth &&
                    currentUser.birthdayPublic === false && (
                      <span className="sub-meta" style={{ marginLeft: '6px' }}>
                        (비공개)
                      </span>
                    )}
                </div>
                <div>
                  <strong>뱃지:</strong> {currentBadge} (가입일{' '}
                  {currentUser.entryBadge})
                </div>
              </div>

              {/* Linked Sub-Phones (세컨폰/보조계정) */}
              <div
                style={{
                  marginTop: '16px',
                  padding: '12px 14px',
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.8125rem', color: '#1e293b' }}>
                    📱 연결된 서브폰 (세컨폰/보조계정)
                  </span>
                  <span style={{ fontSize: '0.6875rem', color: '#64748b' }}>
                    {Array.isArray(currentUser.subUids) ? currentUser.subUids.length : 0}개 등록됨
                  </span>
                </div>

                {Array.isArray(currentUser.subUids) && currentUser.subUids.length > 0 ? (
                  <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {currentUser.subUids.map((subUid) => (
                      <div
                        key={subUid}
                        style={{
                          background: '#ffffff',
                          border: '1px solid #cbd5e1',
                          borderRadius: '6px',
                          padding: '8px 10px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px'
                        }}
                      >
                        <div>
                          <div style={{ fontFamily: 'monospace', fontSize: '0.75rem', fontWeight: 600 }}>
                            {subUid}
                          </div>
                          {Array.isArray(currentUser.aliases) && currentUser.aliases.length > 0 && (
                            <div style={{ fontSize: '0.6875rem', color: '#2563eb', marginTop: '2px' }}>
                              보조 닉네임(별칭): {currentUser.aliases.join(', ')}
                            </div>
                          )}
                          {Array.isArray(currentUser.subCities) && currentUser.subCities.length > 0 && (
                            <div style={{ fontSize: '0.6875rem', color: '#059669', marginTop: '1px' }}>
                              보조 거주지: {currentUser.subCities.join(', ')}
                            </div>
                          )}
                        </div>
                        {onDisconnectSubPhone && (
                          <button
                            type="button"
                            className="btn btn-outline btn-xs"
                            style={{ color: '#ef4444', borderColor: '#fca5a5', fontSize: '0.6875rem', whiteSpace: 'nowrap' }}
                            onClick={() =>
                              runArmed(`disconnect-sub:${subUid}`, () =>
                                onDisconnectSubPhone(currentUser.uid, subUid)
                              )
                            }
                          >
                            {isArmed(`disconnect-sub:${subUid}`) ? '해제 확인' : '연결 해제'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p style={{ fontSize: '0.75rem', color: '#94a3b8', margin: '6px 0 0 0' }}>
                    등록된 서브폰이 없습니다. (보조 스마트폰으로 로그인 시 본 계정으로 연결 신청하면 운영진 승인 후 통합됩니다)
                  </p>
                )}
              </div>

              {savedBanner && (
                <div className="success-banner" style={{ marginTop: '14px' }}>
                  저장되었습니다.
                </div>
              )}

              <div className="btn-row" style={{ marginTop: '18px' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setIsEditing(true)}
                >
                  내 정보 수정
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={onLogout}
                >
                  로그아웃
                </button>
              </div>
            </div>
          ) : (
            /* Edit Form View */
            <form onSubmit={handleSave} className="stack-gap" style={{ marginTop: '16px' }}>
              <div className="form-grid">
                <div className="form-field">
                  <label htmlFor="prof-name">이름 (활동명) *</label>
                  <input
                    id="prof-name"
                    type="text"
                    required
                    placeholder="한글 1~3자"
                    value={form.realName}
                    onChange={(e) => {
                      setForm({ ...form, realName: e.target.value });
                      setNameError('');
                    }}
                  />
                  {nameError && (
                    <div style={{ fontSize: '0.75rem', color: '#dc2626', marginTop: '4px' }}>
                      ⚠️ {nameError}
                    </div>
                  )}
                  {trimmedName && !isNameFormatValid && !nameError && (
                    <div style={{ fontSize: '0.75rem', color: '#dc2626', marginTop: '4px' }}>
                      ⚠️ 이름 규칙: 한글 1자에서 3자까지 입력해야 합니다. (영문, 숫자 불가)
                    </div>
                  )}
                  {duplicateMember && !nameError && (
                    <div style={{ fontSize: '0.75rem', color: '#dc2626', marginTop: '4px' }}>
                      ⚠️ 이미 모임에 존재하는 이름입니다. 유일한 이름을 사용해 주세요.
                    </div>
                  )}
                </div>
                <div className="form-field">
                  <label htmlFor="prof-legal-name">실명 (선택)</label>
                  <input
                    id="prof-legal-name"
                    type="text"
                    placeholder="실명 (선택 사항)"
                    value={form.legalName}
                    onChange={(e) =>
                      setForm({ ...form, legalName: e.target.value })
                    }
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="prof-city">거주 지역</label>
                  <RegionInput
                    id="prof-city"
                    required
                    value={form.city}
                    onChange={(val) => {
                      setForm((prev) => ({
                        ...prev,
                        city: val,
                        ...(!hasCustomHomeCity ? { homeCity: val } : {})
                      }));
                    }}
                  />
                  <div style={{ marginTop: '8px' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.8125rem', cursor: 'pointer', fontWeight: 600 }}>
                      <input
                        type="checkbox"
                        checked={hasCustomHomeCity}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setHasCustomHomeCity(checked);
                          if (!checked) {
                            setForm((p) => ({ ...p, homeCity: p.city }));
                          }
                        }}
                      />
                      <span>활동 지역과 벙점수 기준 지역이 다릅니다</span>
                    </label>
                    <div style={{ fontSize: '0.6875rem', color: '#64748b', marginTop: '3px', marginLeft: '22px', lineHeight: 1.4 }}>
                      체크하지 않으면 닉네임의 거주 지역을 기준으로 벙점수가 자동 계산됩니다. 본가나 실제 거주지가 달라 벙점수 기준 지역을 따로 적용해야 할 때만 체크해 주세요.
                    </div>
                  </div>

                  {hasCustomHomeCity && (
                    <div style={{ marginTop: '10px', padding: '10px 12px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px' }}>
                      <label htmlFor="prof-homecity" style={{ fontWeight: 700, fontSize: '0.75rem', color: '#1e293b', display: 'block', marginBottom: '4px' }}>
                        🏠 벙점수 기준 지역 (홈시티)
                      </label>
                      <RegionInput
                        id="prof-homecity"
                        required={hasCustomHomeCity}
                        value={form.homeCity || form.city}
                        onChange={(val) => setForm((p) => ({ ...p, homeCity: val }))}
                      />
                      <div style={{ fontSize: '0.6875rem', color: '#0284c7', marginTop: '4px' }}>
                        ℹ️ 닉네임에는 <strong>{form.city || '활동지역'}</strong>(으)로 표시되지만, 벙 참석 시 <strong>{form.homeCity || form.city}</strong> 거주자 기준으로 벙점수가 계산됩니다.
                      </div>
                    </div>
                  )}
                </div>
                <div className="form-field">
                  <label htmlFor="prof-bank">정산 계좌번호</label>
                  <input
                    id="prof-bank"
                    type="text"
                    placeholder="은행명 계좌번호 (예금주)"
                    value={form.bankAccount}
                    onChange={(e) =>
                      setForm({ ...form, bankAccount: e.target.value })
                    }
                  />
                </div>
                <div className="form-field">
                  <label htmlFor="prof-marital">결혼 여부</label>
                  <select
                    id="prof-marital"
                    value={form.maritalStatus}
                    onChange={(e) =>
                      setForm({ ...form, maritalStatus: e.target.value })
                    }
                  >
                    <option value="single">미혼 (미)</option>
                    <option value="married">기혼 (기)</option>
                    <option value="divorced">돌싱 (돌)</option>
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="prof-gender">성별</label>
                  <select
                    id="prof-gender"
                    value={form.gender}
                    onChange={(e) =>
                      setForm({ ...form, gender: e.target.value })
                    }
                  >
                    <option value="남">남성 (남)</option>
                    <option value="여">여성 (여)</option>
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="prof-bday-cal">생일 구분</label>
                  <select
                    id="prof-bday-cal"
                    value={form.birthdayCalendar}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        birthdayCalendar: e.target.value,
                        birthdayIsLeapMonth:
                          e.target.value === 'lunar'
                            ? form.birthdayIsLeapMonth
                            : false
                      })
                    }
                  >
                    <option value="solar">양력</option>
                    <option value="lunar">음력</option>
                  </select>
                </div>
                <div className="form-field">
                  <label>생일 (월/일)</label>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <select
                      aria-label="생일 월"
                      value={form.birthMonth}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          birthMonth: e.target.value ? Number(e.target.value) : ''
                        })
                      }
                    >
                      <option value="">미등록</option>
                      {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                        <option key={m} value={m}>
                          {m}월
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="생일 일"
                      value={form.birthDay}
                      disabled={!form.birthMonth}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          birthDay: e.target.value ? Number(e.target.value) : ''
                        })
                      }
                    >
                      <option value="">일</option>
                      {Array.from({ length: 31 }, (_, idx) => idx + 1).map((d) => (
                        <option key={d} value={d}>
                          {d}일
                        </option>
                      ))}
                    </select>
                  </div>
                  <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', marginTop: '6px' }}>
                    {form.birthdayCalendar === 'lunar' && (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.7812rem', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={Boolean(form.birthdayIsLeapMonth)}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              birthdayIsLeapMonth: e.target.checked
                            })
                          }
                        />
                        <span>윤달</span>
                      </label>
                    )}
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.7812rem', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={form.birthdayPublic !== false}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            birthdayPublic: e.target.checked
                          })
                        }
                      />
                      <span>일정 공개</span>
                    </label>
                  </div>
                </div>
                <div className="form-field">
                  <label>뱃지</label>
                  <input
                    type="text"
                    disabled
                    value={`${currentBadge} (가입일 ${currentUser.entryBadge})`}
                  />
                </div>
              </div>

              <div className="btn-row">
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!isNameFormatValid || Boolean(duplicateMember)}
                  style={{
                    opacity: !isNameFormatValid || Boolean(duplicateMember) ? 0.45 : 1,
                    cursor: !isNameFormatValid || Boolean(duplicateMember) ? 'not-allowed' : 'pointer'
                  }}
                >
                  저장
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    setForm({
                      realName: currentUser.realName || '',
                      legalName: currentUser.legalName || '',
                      city: currentUser.city || '',
                      homeCity: currentUser.homeCity || currentUser.city || '',
                      maritalStatus: currentUser.maritalStatus || 'single',
                      gender: currentUser.gender || '남',
                      bankAccount: currentUser.bankAccount || '',
                      birthMonth: currentUser.birthMonth || '',
                      birthDay: currentUser.birthDay || '',
                      birthdayCalendar:
                        currentUser.birthdayCalendar === 'lunar' ? 'lunar' : 'solar',
                      birthdayIsLeapMonth: Boolean(currentUser.birthdayIsLeapMonth),
                      birthdayPublic: currentUser.birthdayPublic !== false
                    });
                    setIsEditing(false);
                  }}
                >
                  취소
                </button>
              </div>
            </form>
          )}

          {/* Easter Egg Hidden Secret Panel (내 정보 5회 탭 시 토글) */}
          {showSecretPanel && (
            <div
              style={{
                marginTop: '16px',
                padding: '14px',
                borderRadius: '8px',
                border: '1px dashed #64748b',
                background: 'var(--bg-subtle, rgba(0,0,0,0.03))'
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '10px'
                }}
              >
                <span className="sub-meta" style={{ fontWeight: 600 }}>
                  🔒 시스템 시크릿 패널
                </span>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  style={{ fontSize: '0.6875rem', padding: '2px 6px' }}
                  onClick={() => setShowSecretPanel(false)}
                >
                  닫기
                </button>
              </div>

              {/* Account UID Display */}
              <div className="form-field" style={{ marginBottom: '12px' }}>
                <label style={{ fontSize: '0.75rem' }}>내 고유 식별자 (UID)</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    disabled
                    value={currentUser.uid}
                    style={{
                      flex: 1,
                      fontFamily: 'monospace',
                      fontSize: '0.75rem'
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={handleCopyUid}
                  >
                    {copiedUid ? '복사됨' : 'UID 복사'}
                  </button>
                </div>
              </div>

              {/* Stealth Super Admin Promotion & Master Tab Activation */}
              {isSuper ? (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px',
                    padding: '6px 0'
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px'
                    }}
                  >
                    <span style={{ fontSize: '1rem' }}>👑</span>
                    <strong style={{ fontSize: '0.8125rem', color: '#047857' }}>
                      스텔스 최고관리자 (Super Admin) 권한 확인됨
                    </strong>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      gap: '8px',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      marginTop: '4px'
                    }}
                  >
                    {isMasterTabEnabled ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ background: '#7c3aed' }}
                          onClick={() =>
                            onNavigateTab && onNavigateTab('master')
                          }
                        >
                          👑 마스터 페이지 바로가기 ➡️
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ color: '#ef4444', borderColor: '#fca5a5' }}
                          onClick={() =>
                            onToggleMasterTab && onToggleMasterTab(false)
                          }
                        >
                          🔒 마스터 탭 숨기기 (비활성화)
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        style={{ background: '#7c3aed' }}
                        onClick={() =>
                          onToggleMasterTab && onToggleMasterTab(true)
                        }
                      >
                        👑 마스터 탭 활성화 (메뉴에 표시)
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handlePromoteSuperAdmin}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '8px'
                  }}
                >
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      type="password"
                      placeholder="마스터 암호를 입력하세요..."
                      value={secretPassword}
                      onChange={(e) => setSecretPassword(e.target.value)}
                      required
                      style={{ flex: 1, fontSize: '0.75rem' }}
                    />
                    <button type="submit" className="btn btn-primary btn-sm">
                      승격
                    </button>
                  </div>
                  {secretFeedback && (
                    <div style={{ fontSize: '0.75rem', fontWeight: 600 }}>
                      {secretFeedback}
                    </div>
                  )}
                </form>
              )}
            </div>
          )}
        </section>
      ) : (
        /* Sub-tab: Personal Activity & Settlement Report */
        <section className="list-section stack-gap">
          <div className="summary-header">
            <div>
              <span className="muted-text">내 활동 및 정산 요약</span>
              <div className="my-nickname-row">
                <h2>{formatMemberNickname(currentUser)}</h2>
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
          </div>

          <div className="stats-grid">
            <div className="stat-box">
              <span className="stat-label">벙점수/참석</span>
              <strong className="stat-value">
                {currentUser.totalScore}점 / {currentUser.attendanceCount}회
              </strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">벙주횟수</span>
              <strong className="stat-value">{myHostedCount}회</strong>
            </div>
            <div className="stat-box">
              <span className="stat-label">총 회비</span>
              <strong className="stat-value">
                {totalMyBurden.toLocaleString()}원
              </strong>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: '16px',
              flexWrap: 'wrap',
              gap: '8px'
            }}
          >
            <h3 style={{ margin: 0 }}>
              참여한 모임 ({filteredAndSortedActivities.length})
            </h3>
            {filteredAndSortedActivities.length > 0 && (
              <span className="sub-meta">
                {visibleActivities.length}개 표시 중 / 전체 {filteredAndSortedActivities.length}개
              </span>
            )}
          </div>

          {/* 검색 및 정렬 컨트롤 바 */}
          <div
            style={{
              display: 'flex',
              gap: '8px',
              alignItems: 'center',
              flexWrap: 'wrap',
              marginTop: '8px'
            }}
          >
            <div style={{ flex: '1 1 180px', position: 'relative' }}>
              <input
                type="text"
                className="admin-edit-search-input"
                placeholder="일정명·지역·날짜 검색"
                value={activitySearchQuery}
                onChange={(e) => {
                  setActivitySearchQuery(e.target.value);
                  setActivityDisplayLimit(10);
                }}
                style={{ width: '100%', padding: '8px 12px' }}
              />
              {activitySearchQuery && (
                <button
                  type="button"
                  onClick={() => setActivitySearchQuery('')}
                  style={{
                    position: 'absolute',
                    right: '10px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--color-muted)',
                    fontSize: '0.875rem'
                  }}
                >
                  ✕
                </button>
              )}
            </div>

            <select
              value={activitySortBy}
              onChange={(e) => setActivitySortBy(e.target.value)}
              className="btn btn-outline btn-sm"
              style={{
                padding: '7px 10px',
                fontSize: '0.8125rem',
                height: '38px',
                background: 'var(--color-surface)',
                color: 'var(--color-text)'
              }}
            >
              <option value="latest">최신순</option>
              <option value="oldest">과거순</option>
              <option value="shareHigh">회비 높은순</option>
              <option value="shareLow">회비 낮은순</option>
              <option value="title">일정명 가나다순</option>
            </select>
          </div>

          {filteredAndSortedActivities.length === 0 ? (
            <p className="muted-text" style={{ padding: '24px 0', textAlign: 'center' }}>
              {activitySearchQuery
                ? '검색 결과와 일치하는 모임 내역이 없습니다.'
                : '참여한 모임 내역이 없습니다.'}
            </p>
          ) : (
            <div className="divider-list">
              {visibleActivities.map(({ meeting: mtg, row, sponsoredAmount }) => {
                const lineText = formatMeetingReportLine(mtg, row.finalShare);
                return (
                  <div
                    key={mtg.id}
                    role="button"
                    tabIndex={0}
                    className="list-item-row"
                    onClick={() =>
                      onOpenMeetingDetail &&
                      onOpenMeetingDetail(mtg.id, 'lounge')
                    }
                    onKeyDown={(e) =>
                      e.key === 'Enter' &&
                      onOpenMeetingDetail &&
                      onOpenMeetingDetail(mtg.id, 'lounge')
                    }
                    style={{
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      padding: '12px 6px',
                      gap: '10px'
                    }}
                  >
                    <div
                      className="schedule-bullet-indicator"
                      aria-hidden="true"
                    >
                      <span className="schedule-bullet-square" />
                      <span className="schedule-bullet-emoji">📅</span>
                    </div>
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                      <strong
                        style={{
                          fontSize: '0.875rem',
                          color: 'var(--color-text-primary, #0f172a)',
                          wordBreak: 'keep-all',
                          lineHeight: 1.4
                        }}
                      >
                        {lineText}
                      </strong>
                      {sponsoredAmount > 0 && (
                        <span className="sub-meta" style={{ color: '#2563eb', fontSize: '0.7188rem' }}>
                          찬조 {sponsoredAmount.toLocaleString()}원
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Infinite Scroll Sentinel for Personal Activity Report */}
          {visibleActivities.length < filteredAndSortedActivities.length && (
            <div ref={activitySentinelRef} className="infinite-scroll-sentinel">
              내 활동 내역 더 불러오는 중... ({visibleActivities.length} / {filteredAndSortedActivities.length}건)
            </div>
          )}
        </section>
      )}
    </div>
  );
}
