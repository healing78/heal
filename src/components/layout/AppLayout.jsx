import React, { useEffect, useRef, useState } from 'react';
import { getPlatformInfo, MOBILE_BREAKPOINT } from '../../core/platform';
import {
  formatMemberNickname,
  isAdminUser,
  isSuperAdmin,
  ROLE_META
} from '../../core/communityRules';
import { HERO_IMAGE_PATH } from '../../core/routeMeta';
import { canManageSpace } from '../../core/spaceRules';
import {
  DEFAULT_LARGE_SCALE,
  LARGE_SCALE_OPTIONS,
  THEME_OPTIONS
} from '../../core/theme';
import { isFirebaseConfigured } from '../../services/firebase';

const HEALING78_BASE_NAV_ITEMS = [
  { id: 'home', label: '홈', icon: '🏠' },
  { id: 'meetings', label: '일정', icon: '📅' },
  { id: 'albums', label: '앨범', icon: '🖼️' },
  { id: 'friends', label: '친구', icon: '👥' },
  { id: 'ranking', label: '랭킹', icon: '🏆' },
  { id: 'profile', label: '내 정보', icon: '👤' }
];

const SPACE_NAV_ITEMS = [
  { id: 'home', label: '홈', icon: '🏠' },
  { id: 'meetings', label: '일정', icon: '📅' },
  { id: 'albums', label: '앨범', icon: '🖼️' },
  { id: 'games', label: '게임', icon: '🎮' },
  { id: 'friends', label: '친구', icon: '👥' },
  { id: 'settings', label: '설정', icon: '⚙️' }
];

const HUB_NAV_ITEMS = [
  { id: 'home', label: '홈', icon: '🏠' },
  { id: 'my', label: '일정', icon: '📅' },
  { id: 'albums', label: '앨범', icon: '🖼️' },
  { id: 'profile', label: '내 정보', icon: '👤' }
];

export default function AppLayout({
  activeTab,
  onChangeTab,
  currentUser,
  members = [],
  communityConfig = {},
  onSwitchUser,
  onResetDemoData,
  headerSummary,
  onShareCurrentRoute,
  shareToast,
  theme,
  onChangeTheme,
  largeScale = DEFAULT_LARGE_SCALE,
  onChangeLargeScale,
  isMasterTabEnabled = false,
  scopeContext = 'healing78',
  activeSpace = null,
  activeSpaceSubTab = 'home',
  isHealing78Member = false,
  mySpaces = [],
  otherManagedSpaces = [],
  standaloneMeetingCount = 0,
  onSelectSpaceContext,
  onOpenNewSpaceCreator,
  isApprovalBlocked,
  unreadMentionCount = 0,
  onOpenMentionsInbox = null,
  children
}) {
  const [platformInfo, setPlatformInfo] = useState(() => getPlatformInfo());
  const [openSwitcher, setOpenSwitcher] = useState(null); // null | 'pc' | 'mobile'
  const pcSwitcherRef = useRef(null);
  const mobileSwitcherRef = useRef(null);

  useEffect(() => {
    const mediaQuery = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    const handleResize = () => setPlatformInfo(getPlatformInfo());

    mediaQuery.addEventListener('change', handleResize);
    window.addEventListener('resize', handleResize);
    return () => {
      mediaQuery.removeEventListener('change', handleResize);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  useEffect(() => {
    if (!openSwitcher) return undefined;
    const handlePointerDown = (e) => {
      const target = e.target;
      const inPc = pcSwitcherRef.current && pcSwitcherRef.current.contains(target);
      const inMob =
        mobileSwitcherRef.current && mobileSwitcherRef.current.contains(target);
      if (!inPc && !inMob) {
        setOpenSwitcher(null);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setOpenSwitcher(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openSwitcher]);

  const isApprovalGateActive =
    typeof isApprovalBlocked === 'boolean'
      ? isApprovalBlocked
      : Boolean(
          scopeContext === 'healing78' &&
            currentUser &&
            (currentUser.approvalStatus === 'pending' ||
              currentUser.approvalStatus === 'rejected')
        );

  const canShowHealing78Brand =
    scopeContext === 'healing78' && Boolean(isHealing78Member);

  const showAdminMenu =
    canShowHealing78Brand &&
    currentUser &&
    !isApprovalGateActive &&
    isAdminUser(currentUser, communityConfig);
  const showMasterMenu =
    canShowHealing78Brand &&
    currentUser &&
    !isApprovalGateActive &&
    isSuperAdmin(currentUser, communityConfig) &&
    Boolean(isMasterTabEnabled);

  let navItems = [];
  if (!isApprovalGateActive) {
    if (scopeContext === 'space') {
      const isSpaceAdmin = canManageSpace(currentUser?.uid, activeSpace);
      navItems = SPACE_NAV_ITEMS.map((item) =>
        item.id === 'settings'
          ? { ...item, label: isSpaceAdmin ? '운영' : '설정' }
          : item
      );
    } else if (scopeContext === 'hub') {
      navItems = [...HUB_NAV_ITEMS];
    } else {
      navItems = [...HEALING78_BASE_NAV_ITEMS];
      if (showAdminMenu) {
        navItems.push({ id: 'admin', label: '운영', icon: '⚙️' });
      }
      if (showMasterMenu) {
        navItems.push({ id: 'master', label: '마스터', icon: '👑' });
      }
    }
  }

  let activeNavId = activeTab;
  if (scopeContext === 'space') {
    activeNavId = activeSpaceSubTab || 'home';
  } else if (scopeContext === 'hub') {
    if (activeTab === 'private' || activeTab === 'games') {
      activeNavId = 'my';
    }
  } else {
    if (activeTab === 'members') activeNavId = 'friends';
    else if (activeTab === 'reports' || activeTab === 'nickname') {
      activeNavId = 'profile';
    }
  }

  const envLabel = platformInfo.isNativeApp
    ? `${platformInfo.platform.toUpperCase()} APP`
    : platformInfo.isMobileViewport
      ? 'MOBILE WEB'
      : 'PC WEB';
  const dbLabel = isFirebaseConfigured ? 'DB 연결됨' : '로컬 데모';
  const isRoseTheme = theme === 'rose';
  const isExcelTheme = theme === 'excel';
  const isLargeTheme = theme === 'large';
  const mentionBadgeText =
    unreadMentionCount > 99 ? '99+' : String(unreadMentionCount);

  const contextClass =
    scopeContext === 'space'
      ? 'is-private-space'
      : scopeContext === 'hub'
        ? 'is-external-context'
        : '';
  const healingClass = isHealing78Member ? '' : 'is-non-healing78';
  const shellClassName = [
    'app-shell',
    `theme-${theme}`,
    contextClass,
    healingClass
  ]
    .filter(Boolean)
    .join(' ');

  const activeSpaceName = activeSpace?.name || '모임 공간';
  const activeSpaceCount =
    activeSpace?.memberCount ||
    (Array.isArray(activeSpace?.memberUids) ? activeSpace.memberUids.length : 0);

  const hubLabel = isHealing78Member ? '일회성 번개' : '내 모임';
  const showHubSwitcherItem =
    !isHealing78Member ||
    Number(standaloneMeetingCount) > 0 ||
    scopeContext === 'hub';
  const switcherOptionCount =
    (isHealing78Member ? 1 : 0) +
    (showHubSwitcherItem ? 1 : 0) +
    mySpaces.length +
    otherManagedSpaces.length;

  const switcherLabel =
    scopeContext === 'healing78' && isHealing78Member
      ? 'Healing78'
      : scopeContext === 'space'
        ? activeSpaceName
        : hubLabel;

  const showSpaceSwitcher =
    !isApprovalGateActive &&
    typeof onSelectSpaceContext === 'function' &&
    switcherOptionCount > 1;

  const handleSelectSwitcherItem = (target) => {
    setOpenSwitcher(null);
    if (onSelectSpaceContext) {
      onSelectSpaceContext(target);
    }
  };

  const handleBrandClick = () => {
    if (isApprovalGateActive) return;
    if (scopeContext === 'space') {
      onChangeTab('home');
      return;
    }
    onChangeTab('home');
  };

  const renderSpaceSwitcher = (variant) => {
    const isOpen = openSwitcher === variant;
    const containerRef = variant === 'pc' ? pcSwitcherRef : mobileSwitcherRef;

    return (
      <div
        className="space-switcher-wrap"
        ref={containerRef}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="space-switcher-btn"
          aria-expanded={isOpen}
          aria-haspopup="menu"
          onClick={() => setOpenSwitcher(isOpen ? null : variant)}
          title="공간 전환"
        >
          <span
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
          >
            {switcherLabel}
          </span>
          <span aria-hidden="true" style={{ fontSize: '0.7rem', flexShrink: 0 }}>
            ▾
          </span>
        </button>

        {isOpen && (
          <div className="space-switcher-menu" role="menu">
            {isHealing78Member && (
              <button
                type="button"
                role="menuitem"
                className={`space-switcher-item ${
                  scopeContext === 'healing78' ? 'active' : ''
                }`}
                onClick={() => handleSelectSwitcherItem({ kind: 'healing78' })}
              >
                <span>Healing78</span>
                {scopeContext === 'healing78' && <span>✓</span>}
              </button>
            )}

            {showHubSwitcherItem && (
              <button
                type="button"
                role="menuitem"
                className={`space-switcher-item ${
                  scopeContext === 'hub' ? 'active' : ''
                }`}
                onClick={() => handleSelectSwitcherItem({ kind: 'my' })}
              >
                <span>{hubLabel}</span>
                {scopeContext === 'hub' && <span>✓</span>}
              </button>
            )}

            {mySpaces.map((space) => {
              const isSelected =
                scopeContext === 'space' && activeSpace?.id === space.id;
              return (
                <button
                  key={space.id}
                  type="button"
                  role="menuitem"
                  className={`space-switcher-item ${isSelected ? 'active' : ''}`}
                  onClick={() =>
                    handleSelectSwitcherItem({ kind: 'space', spaceId: space.id })
                  }
                >
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {space.name || '모임 공간'}
                  </span>
                  {isSelected && <span>✓</span>}
                </button>
              );
            })}

            {otherManagedSpaces.length > 0 && (
              <>
                <div className="space-switcher-divider-label" role="separator">
                  관리 공간 ({otherManagedSpaces.length})
                </div>
                {otherManagedSpaces.map((space) => {
                  const isSelected =
                    scopeContext === 'space' && activeSpace?.id === space.id;
                  return (
                    <button
                      key={`managed:${space.id}`}
                      type="button"
                      role="menuitem"
                      className={`space-switcher-item is-managed ${
                        isSelected ? 'active' : ''
                      }`}
                      onClick={() =>
                        handleSelectSwitcherItem({ kind: 'space', spaceId: space.id })
                      }
                    >
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {space.name || '모임 공간'}
                      </span>
                      <span className="space-switcher-managed-tag">
                        {isSelected ? '✓' : '관리'}
                      </span>
                    </button>
                  );
                })}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderBrandBlock = () => {
    if (canShowHealing78Brand) {
      return (
        <>
          {isRoseTheme ? (
            <img src={HERO_IMAGE_PATH} alt="Healing78" className="brand-avatar" />
          ) : (
            <span className="brand-mono-badge">{isExcelTheme ? 'XLS' : 'H78'}</span>
          )}
          <div>
            <div className="brand-name-row">
              <span>Healing78</span>
              <span className="platform-badge">{envLabel}</span>
            </div>
            <div className="sub-meta">since 2024 · {dbLabel}</div>
          </div>
        </>
      );
    }

    if (scopeContext === 'space') {
      const spaceInitial = Array.from(activeSpaceName.trim())[0] || '모';
      return (
        <>
          <span className="brand-mono-badge">
            {isExcelTheme ? 'XLS' : spaceInitial}
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="brand-name-row">
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                {activeSpaceName}
              </span>
              <span className="platform-badge">{envLabel}</span>
            </div>
            <div className="sub-meta">
              {activeSpaceCount}명 · {dbLabel}
            </div>
          </div>
        </>
      );
    }

    return (
      <>
        <span className="brand-mono-badge">
          {isExcelTheme ? 'XLS' : isHealing78Member ? '번' : 'M'}
        </span>
        <div style={{ minWidth: 0 }}>
          <div className="brand-name-row">
            <span>{hubLabel}</span>
            <span className="platform-badge">{envLabel}</span>
          </div>
          <div className="sub-meta">
            {isHealing78Member
              ? `${standaloneMeetingCount}개 번개 · ${dbLabel}`
              : `${mySpaces.length}개 공간 · ${dbLabel}`}
          </div>
        </div>
      </>
    );
  };

  const rawSummary = String(headerSummary || '').trim();
  const isHomeMobileView =
    activeTab === 'home' || (scopeContext === 'space' && activeSpaceSubTab === 'home');
  let compactMobileTitle = rawSummary;
  if (showSpaceSwitcher) {
    if (isHomeMobileView) {
      compactMobileTitle = '홈';
    } else {
      const prefixes = [
        '힐링78 - ',
        'Healing78 - ',
        '일회성 번개 - ',
        '내 모임 - ',
        activeSpaceName ? `${activeSpaceName} - ` : ''
      ].filter(Boolean);
      for (const prefix of prefixes) {
        if (compactMobileTitle.startsWith(prefix)) {
          compactMobileTitle = compactMobileTitle.slice(prefix.length).trim();
          break;
        }
      }
      compactMobileTitle =
        compactMobileTitle.replace(/\s*·\s*전체 공지$/, '').trim() || rawSummary;
    }
  }

  return (
    <div
      className={shellClassName}
      data-context={scopeContext}
      data-healing78={String(Boolean(isHealing78Member))}
    >
      {/* PC Left Sidebar (Visible >= 768px) */}
      <aside className="pc-sidebar">
        <div className="pc-brand-box">
          <div
            className="brand-title"
            role="button"
            tabIndex={0}
            onClick={handleBrandClick}
            onKeyDown={(e) => e.key === 'Enter' && handleBrandClick()}
            style={{ cursor: isApprovalGateActive ? 'default' : 'pointer' }}
          >
            {renderBrandBlock()}
          </div>

          {showSpaceSwitcher && renderSpaceSwitcher('pc')}

          <div className="pc-summary-pill" title={headerSummary}>
            {isExcelTheme ? `fx  ${headerSummary}` : headerSummary}
          </div>

          {/* PC Theme Switcher */}
          <div className="theme-switcher-group" role="group" aria-label="화면 테마 선택">
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`theme-chip-btn ${theme === opt.id ? 'active' : ''}`}
                onClick={() => onChangeTheme(opt.id)}
              >
                {opt.shortLabel}
              </button>
            ))}
          </div>

          {isLargeTheme && onChangeLargeScale && (
            <div
              className="large-scale-bar"
              role="group"
              aria-label="큰글씨 크기 3단계 선택"
            >
              <span className="large-scale-label">글씨 크기</span>
              <div className="large-scale-btns">
                {LARGE_SCALE_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`large-scale-btn ${
                      Number(largeScale) === opt.id ? 'active' : ''
                    }`}
                    title={opt.label}
                    onClick={() => onChangeLargeScale(opt.id)}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
              </div>
            </div>
          )}

          {unreadMentionCount > 0 &&
            onOpenMentionsInbox &&
            !isApprovalGateActive && (
              <button
                type="button"
                className="pc-mention-shortcut-btn"
                onClick={onOpenMentionsInbox}
              >
                <span>@ 새 멘션</span>
                <span className="nav-mention-badge">{mentionBadgeText}</span>
              </button>
            )}
        </div>

        {!isApprovalGateActive && navItems.length > 0 && (
          <ul className="nav-list">
            {navItems.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`nav-btn ${activeNavId === item.id ? 'active' : ''}`}
                  onClick={() => onChangeTab(item.id)}
                >
                  {isRoseTheme && <span className="nav-icon">{item.icon}</span>}
                  <span>{item.label}</span>
                  {item.id === 'home' &&
                    unreadMentionCount > 0 &&
                    scopeContext !== 'space' && (
                      <span
                        className="nav-mention-badge"
                        title="읽지 않은 멘션"
                        onClick={(e) => {
                          if (onOpenMentionsInbox) {
                            e.stopPropagation();
                            onOpenMentionsInbox();
                          }
                        }}
                      >
                        @{mentionBadgeText}
                      </span>
                    )}
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Quick Account / Role Switcher on PC Sidebar */}
        <div className="sidebar-footer">
          <button
            type="button"
            className="btn btn-outline"
            style={{ width: '100%', marginBottom: '8px' }}
            onClick={onShareCurrentRoute}
          >
            {isRoseTheme ? '🔗 현재 페이지 링크 공유' : '현재 페이지 링크 공유'}
          </button>

          {canShowHealing78Brand && isMasterTabEnabled && onSwitchUser && (
            <>
              <label htmlFor="pc-user-switch" className="switcher-label">
                현재 로그인 계정 (마스터 권한 체험)
              </label>
              <select
                id="pc-user-switch"
                className="switcher-select"
                value={currentUser?.uid || '__LOGOUT__'}
                onChange={(e) => onSwitchUser(e.target.value)}
              >
                <option value="__LOGOUT__">비로그인 (게스트 열람 상태)</option>
                {members.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    [{ROLE_META[m.role]?.label}] {formatMemberNickname(m)} (참석{' '}
                    {m.attendanceCount}회)
                  </option>
                ))}
              </select>

              {!isFirebaseConfigured && (
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ marginTop: '6px', fontSize: '0.78rem', padding: '6px 10px' }}
                  onClick={onResetDemoData}
                >
                  데모 데이터 초기화
                </button>
              )}
            </>
          )}
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="main-container">
        {/* Mobile Top Header */}
        <header className="mobile-header">
          <div className="mobile-header-left">
            {showSpaceSwitcher && renderSpaceSwitcher('mobile')}

            <div
              role="button"
              tabIndex={0}
              onClick={handleBrandClick}
              onKeyDown={(e) => e.key === 'Enter' && handleBrandClick()}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                minWidth: 0,
                cursor: isApprovalGateActive ? 'default' : 'pointer'
              }}
            >
              {canShowHealing78Brand && isRoseTheme && !showSpaceSwitcher && (
                <img
                  src={HERO_IMAGE_PATH}
                  alt="Healing78 로고"
                  className="header-logo-thumb"
                />
              )}
              {isExcelTheme && !showSpaceSwitcher && (
                <span className="excel-fx-badge" aria-hidden="true">
                  fx
                </span>
              )}
              <h1 className="header-summary-title">{compactMobileTitle}</h1>
            </div>
          </div>

          <div className="mobile-header-actions">
            {unreadMentionCount > 0 &&
              onOpenMentionsInbox &&
              !isApprovalGateActive && (
                <button
                  type="button"
                  className="header-mention-btn"
                  onClick={onOpenMentionsInbox}
                  aria-label={`읽지 않은 멘션 ${unreadMentionCount}건`}
                >
                  @{mentionBadgeText}
                </button>
              )}

            {/* Compact 4-way Theme Switcher: [로즈 | 무채색 | 엑셀 | 큰글] */}
            <div
              className="mobile-theme-toggle"
              role="group"
              aria-label="테마 전환"
            >
              {THEME_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`mobile-theme-btn ${
                    theme === opt.id ? 'active' : ''
                  }`}
                  onClick={() => onChangeTheme(opt.id)}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>

            {!currentUser && activeTab !== 'login' && !isApprovalGateActive && (
              <button
                type="button"
                className="header-login-btn"
                onClick={() => onChangeTab('login')}
              >
                로그인
              </button>
            )}
            {activeTab !== 'admin' && activeTab !== 'master' && !isApprovalGateActive && (
              <button
                type="button"
                className="header-share-btn"
                onClick={onShareCurrentRoute}
                aria-label="현재 주소 및 요약 공유"
              >
                공유
              </button>
            )}
          </div>
        </header>

        {/* Optional Excel Column Header Bar */}
        {isExcelTheme && (
          <div className="excel-col-bar" aria-hidden="true">
            <span className="excel-row-num">1</span>
            <span>A (구분/항목)</span>
            <span>B (상세 데이터)</span>
            <span>C (상태/점수)</span>
          </div>
        )}

        {/* 3-Step Font Size Bar (Shown only in 'large' theme) */}
        {isLargeTheme && onChangeLargeScale && (
          <div
            className="mobile-large-scale-bar"
            role="group"
            aria-label="큰글씨 크기 3단계 선택"
          >
            <span className="large-scale-label">글씨 크기</span>
            <div className="large-scale-btns">
              {LARGE_SCALE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`large-scale-btn ${
                    Number(largeScale) === opt.id ? 'active' : ''
                  }`}
                  title={opt.label}
                  onClick={() => onChangeLargeScale(opt.id)}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>
        )}

        {shareToast && (
          <div className="share-toast" role="status">
            {shareToast}
          </div>
        )}

        <main className="content-body">{children}</main>

        {/* Mobile & Native App Bottom Tab Bar */}
        {!isApprovalGateActive && navItems.length > 0 && (
          <nav
            className={`mobile-tabbar ${navItems.length >= 6 ? 'is-dense' : ''}`}
            style={{
              gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))`
            }}
            aria-label="모바일 하단 메뉴"
          >
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`tab-btn ${activeNavId === item.id ? 'active' : ''}`}
                onClick={() => onChangeTab(item.id)}
              >
                {isRoseTheme && (
                  <span className="tab-icon" aria-hidden="true">
                    {item.icon}
                  </span>
                )}
                <span className="tab-label">{item.label}</span>
                {item.id === 'home' &&
                  unreadMentionCount > 0 &&
                  scopeContext !== 'space' && (
                    <span
                      className="tab-mention-badge"
                      aria-label={`읽지 않은 멘션 ${unreadMentionCount}건`}
                    >
                      {mentionBadgeText}
                    </span>
                  )}
              </button>
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}
