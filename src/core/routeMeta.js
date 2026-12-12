import { formatMemberNickname } from './communityRules.js';

export const SITE_ORIGIN = 'https://healing78.web.app';
export const HERO_IMAGE_PATH = '/healing78-logo.jpg';
export const HERO_IMAGE_URL = `${SITE_ORIGIN}${HERO_IMAGE_PATH}`;
export const NEUTRAL_ICON_PATH = '/icon.svg';
export const NEUTRAL_ICON_URL = `${SITE_ORIGIN}${NEUTRAL_ICON_PATH}`;

export const VALID_TABS = [
  'home',
  'my',
  'space',
  'private',
  'meetings',
  'albums',
  'games',
  'friends',
  'ranking',
  'members',
  'reports',
  'nickname',
  'profile',
  'admin',
  'master',
  'login'
];

export const PAGE_LABELS = {
  home: '홈 · 전체 공지',
  my: '내 모임',
  space: '모임 공간',
  private: '프라이빗 모임',
  meetings: '일정',
  albums: '앨범',
  games: '게임',
  friends: '친구 · 회원 목록',
  ranking: '랭킹 · 벙점수 순위',
  members: '프로필 · 회원 정보',
  reports: '모임·개인 리포트',
  nickname: '신입 규격 닉네임 생성',
  profile: '내 정보 · 프로필 관리',
  admin: '운영진 관리 센터',
  master: '마스터 관리 센터',
  login: '로그인 · 신입 등록'
};

const SPACE_SUB_TABS = ['meetings', 'albums', 'games', 'friends', 'settings'];

const SPACE_SUB_TAB_LABELS = {
  join: '초대',
  meetings: '일정',
  albums: '앨범',
  games: '게임',
  friends: '멤버',
  settings: '설정'
};

function createParsedRoute(overrides = {}) {
  return {
    tab: 'home',
    meetingId: null,
    subView: null,
    memberUid: null,
    memberQuery: '',
    friendsFilter: 'ALL',
    debugMode: null,
    spaceId: null,
    spaceSubTab: null,
    inviteToken: null,
    roomId: null,
    rankingSubTab: null,
    ...overrides
  };
}

/**
 * Truncate string cleanly to around maxLen characters (default 20)
 */
export function toShortSummary(text, maxLen = 20) {
  const clean = String(text || '').trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

/**
 * Format "2026-11-08 18:00" -> "1108" (4-digit MMDD format)
 */
export function formatCompactDate(dateStr) {
  if (!dateStr) return '';
  const match = String(dateStr).match(/(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[2]}${match[3]}`;
  }
  const digits = String(dateStr).replace(/\D/g, '');
  if (digits.length >= 8) {
    return digits.slice(4, 8);
  }
  return String(dateStr).slice(0, 4);
}

/**
 * Parse current browser URL into route state including space/private/game/invite context.
 */
export function parseCurrentRoute() {
  if (typeof window === 'undefined') {
    return createParsedRoute();
  }

  const rawSegments = window.location.pathname
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);

  const segments = rawSegments.map((seg) => {
    try {
      return decodeURIComponent(seg);
    } catch {
      return seg;
    }
  });

  const firstSeg = (segments[0] || '').toLowerCase();
  const secondSeg = segments[1] || null;
  const thirdSeg = (segments[2] || '').toLowerCase();

  const params = new URLSearchParams(window.location.search);
  const queryMeetingId = params.get('id') || null;
  const queryMemberUid = params.get('uid') || null;
  const querySubView =
    params.get('view') || (params.get('lounge') === 'true' ? 'lounge' : null);
  const memberQuery = params.get('q') || '';
  const friendsFilter =
    params.get('filter') ||
    (firstSeg !== 'ranking' ? params.get('sub') : null) ||
    'ALL';
  const inviteToken = params.get('invite') || null;
  const rankingSubTab = params.get('sub') || null;
  const debugMode =
    params.get('debug') === 'onboarding' ||
    params.get('mode') === 'onboarding' ||
    params.get('onboarding') === 'true'
      ? 'onboarding'
      : null;
  const subView =
    thirdSeg === 'lounge' || querySubView === 'lounge' ? 'lounge' : null;

  const baseParams = {
    memberQuery,
    friendsFilter,
    debugMode,
    inviteToken,
    rankingSubTab
  };

  if (!firstSeg || firstSeg === 'home') {
    return createParsedRoute({
      ...baseParams,
      tab: 'home',
      meetingId: queryMeetingId,
      subView
    });
  }

  if (firstSeg === 'my') {
    return createParsedRoute({
      ...baseParams,
      tab: 'my'
    });
  }

  if (firstSeg === 'albums') {
    return createParsedRoute({
      ...baseParams,
      tab: 'albums'
    });
  }

  if (firstSeg === 'games') {
    return createParsedRoute({
      ...baseParams,
      tab: 'games',
      roomId: secondSeg || params.get('roomId') || null
    });
  }

  if (firstSeg === 'p') {
    return createParsedRoute({
      ...baseParams,
      tab: 'private',
      meetingId: secondSeg || queryMeetingId,
      subView
    });
  }

  if (firstSeg === 's') {
    const spaceId = secondSeg || params.get('spaceId') || null;
    if (thirdSeg === 'join') {
      return createParsedRoute({
        ...baseParams,
        tab: 'space',
        spaceId,
        spaceSubTab: 'join'
      });
    }
    if (thirdSeg === 'meetings') {
      const spaceMeetingId = segments[3] || queryMeetingId || null;
      const fourthSeg = (segments[4] || '').toLowerCase();
      const spaceSubView =
        fourthSeg === 'lounge' || querySubView === 'lounge' ? 'lounge' : null;
      return createParsedRoute({
        ...baseParams,
        tab: 'space',
        spaceId,
        spaceSubTab: 'meetings',
        meetingId: spaceMeetingId,
        subView: spaceSubView
      });
    }
    if (SPACE_SUB_TABS.includes(thirdSeg)) {
      return createParsedRoute({
        ...baseParams,
        tab: 'space',
        spaceId,
        spaceSubTab: thirdSeg
      });
    }
    return createParsedRoute({
      ...baseParams,
      tab: 'space',
      spaceId,
      spaceSubTab: 'home'
    });
  }

  if (firstSeg === 'meetings') {
    return createParsedRoute({
      ...baseParams,
      tab: 'meetings',
      meetingId: secondSeg || queryMeetingId,
      subView
    });
  }

  if (firstSeg === 'members') {
    let resolvedMemberUid = secondSeg || queryMemberUid || null;
    if (resolvedMemberUid) {
      try {
        resolvedMemberUid = decodeURIComponent(resolvedMemberUid);
      } catch {
        // ignore
      }
    }
    return createParsedRoute({
      ...baseParams,
      tab: 'members',
      memberUid: resolvedMemberUid,
      meetingId: queryMeetingId,
      subView
    });
  }

  // Also support direct '/26110701' (8-digit YYMMDDXX) URLs if shared directly
  if (/^\d{8}$/.test(firstSeg)) {
    return createParsedRoute({
      ...baseParams,
      tab: 'meetings',
      meetingId: firstSeg,
      subView: (secondSeg || '').toLowerCase() === 'lounge' ? 'lounge' : subView
    });
  }

  if (firstSeg === 'space') {
    return createParsedRoute({
      ...baseParams,
      tab: 'space',
      spaceId: secondSeg || params.get('spaceId') || null,
      spaceSubTab: 'home'
    });
  }

  if (VALID_TABS.includes(firstSeg)) {
    return createParsedRoute({
      ...baseParams,
      tab: firstSeg,
      meetingId: queryMeetingId,
      subView
    });
  }

  return createParsedRoute(baseParams);
}

/**
 * Push browser history URL for a given tab and optional query/path params
 */
export function pushRouteUrl(tab, params = {}, replace = false) {
  if (typeof window === 'undefined') return;
  const cleanTab = VALID_TABS.includes(tab) ? tab : 'home';

  let path = cleanTab === 'home' ? '/' : `/${cleanTab}`;
  const searchParams = new URLSearchParams();

  if (cleanTab === 'meetings') {
    if (params.id) {
      const rawId = encodeURIComponent(String(params.id).trim());
      path =
        params.subView === 'lounge'
          ? `/meetings/${rawId}/lounge`
          : `/meetings/${rawId}`;
    } else {
      path = '/meetings';
    }
    if (params.invite && String(params.invite).trim() !== '') {
      searchParams.set('invite', String(params.invite).trim());
    }
  } else if (cleanTab === 'private') {
    if (params.id) {
      const rawId = encodeURIComponent(String(params.id).trim());
      path =
        params.subView === 'lounge'
          ? `/p/${rawId}/lounge`
          : `/p/${rawId}`;
    } else {
      path = '/p';
    }
    if (params.invite && String(params.invite).trim() !== '') {
      searchParams.set('invite', String(params.invite).trim());
    }
  } else if (cleanTab === 'space') {
    const rawSpaceId = params.spaceId
      ? encodeURIComponent(String(params.spaceId).trim())
      : '';
    if (!rawSpaceId) {
      path = '/s';
    } else {
      const subTab = params.spaceSubTab || 'home';
      if (subTab === 'join') {
        path = `/s/${rawSpaceId}/join`;
        if (params.invite && String(params.invite).trim() !== '') {
          searchParams.set('invite', String(params.invite).trim());
        }
      } else if (subTab === 'meetings' && params.id) {
        const rawMtgId = encodeURIComponent(String(params.id).trim());
        path =
          params.subView === 'lounge'
            ? `/s/${rawSpaceId}/meetings/${rawMtgId}/lounge`
            : `/s/${rawSpaceId}/meetings/${rawMtgId}`;
        if (params.invite && String(params.invite).trim() !== '') {
          searchParams.set('invite', String(params.invite).trim());
        }
      } else if (SPACE_SUB_TABS.includes(subTab)) {
        path = `/s/${rawSpaceId}/${subTab}`;
      } else {
        path = `/s/${rawSpaceId}`;
        if (params.invite && String(params.invite).trim() !== '') {
          searchParams.set('invite', String(params.invite).trim());
        }
      }
    }
  } else if (cleanTab === 'games') {
    if (params.roomId) {
      path = `/games/${encodeURIComponent(String(params.roomId).trim())}`;
    } else {
      path = '/games';
    }
    if (params.invite && String(params.invite).trim() !== '') {
      searchParams.set('invite', String(params.invite).trim());
    }
  } else if (cleanTab === 'my') {
    path = '/my';
  } else if (cleanTab === 'albums') {
    path = '/albums';
  } else if (cleanTab === 'ranking') {
    path = '/ranking';
    if (params.sub && String(params.sub).trim() !== '') {
      searchParams.set('sub', String(params.sub).trim());
    }
  } else if (cleanTab === 'members' && params.uid) {
    path = `/members/${encodeURIComponent(String(params.uid).trim())}`;
    if (params.filter && params.filter !== 'ALL') {
      searchParams.set('filter', params.filter);
    }
  } else if (cleanTab === 'friends') {
    path = '/friends';
    if (params.filter && params.filter !== 'ALL') {
      searchParams.set('filter', params.filter);
    }
  } else {
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        searchParams.set(key, String(val).trim());
      }
    });
  }

  const queryString = searchParams.toString();
  const nextUrl = queryString ? `${path}?${queryString}` : path;

  if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
    if (replace) {
      window.history.replaceState({ tab: cleanTab, ...params }, '', nextUrl);
    } else {
      window.history.pushState({ tab: cleanTab, ...params }, '', nextUrl);
    }
  }
}

export function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isPastMeeting(mtg, todayStr = getTodayDateString()) {
  const targetDate =
    mtg.endDateOnly || mtg.dateOnly || String(mtg.date || '').slice(0, 10);
  if (!targetDate) return false;
  if (targetDate < todayStr) return true;
  if (mtg.status === 'settled') return true;
  return false;
}

/**
 * Check if the meeting's 벙대기실 (lounge) is open.
 * Conditions:
 * 1. Must be a bung meeting (requestAttendance !== false)
 * 2. Either explicitly approved early (loungeStatus === 'approved')
 * 3. OR the meeting date has arrived (meetingDate <= todayStr)
 */
export function isMeetingLoungeOpen(meeting, todayStr = getTodayDateString()) {
  if (!meeting) return false;
  if (meeting.requestAttendance === false) return false;
  if (meeting.loungeStatus === 'approved') return true;
  const meetingDate =
    meeting.dateOnly || (meeting.date ? String(meeting.date).slice(0, 10) : '');
  if (meetingDate && meetingDate <= todayStr) return true;
  return false;
}

/**
 * Check if a meeting should appear in the active "열린 대기실" list.
 */
export function isActiveOpenLounge(
  meeting,
  todayStr = getTodayDateString(),
  { requireApprovedOrDue = true } = {}
) {
  if (!meeting) return false;
  if (meeting.requestAttendance === false) return false;
  if (meeting.status === 'settled') return false;
  if (isPastMeeting(meeting, todayStr)) return false;
  if (requireApprovedOrDue) {
    return isMeetingLoungeOpen(meeting, todayStr);
  }
  return true;
}

/**
 * Comparator sorting meetings with the latest scheduled date/time first.
 */
export function compareMeetingsLatestFirst(a, b) {
  const ma = a?.meeting || a || {};
  const mb = b?.meeting || b || {};
  const dateA = String(ma.dateOnly || ma.date || '').slice(0, 10);
  const dateB = String(mb.dateOnly || mb.date || '').slice(0, 10);
  const dateCmp = dateB.localeCompare(dateA);
  if (dateCmp !== 0) return dateCmp;

  const timeA = String(
    ma.startTime || (ma.date ? String(ma.date).slice(11, 16) : '')
  );
  const timeB = String(
    mb.startTime || (mb.date ? String(mb.date).slice(11, 16) : '')
  );
  const timeCmp = timeB.localeCompare(timeA);
  if (timeCmp !== 0) return timeCmp;

  const tailA = String(ma.createdAt || ma.id || '');
  const tailB = String(mb.createdAt || mb.id || '');
  return tailB.localeCompare(tailA);
}

const WEEKDAY_SHORT_KO = ['일', '월', '화', '수', '목', '금', '토'];

/**
 * Format meeting to "MM월 DD일 aaa 00시 00분 일정제목"
 * e.g. "11월 05일 목 19시 00분 수원벙"
 */
export function formatScheduleDetailText(m) {
  if (!m) return '';
  const dateStr =
    m.dateOnly || (m.date ? String(m.date).slice(0, 10) : '2026-11-05');
  const parts = dateStr.split('-');
  const year = Number(parts[0]) || 2026;
  const month = Number(parts[1]) || 11;
  const day = Number(parts[2]) || 1;
  const dateObj = new Date(year, month - 1, day);
  const weekday = WEEKDAY_SHORT_KO[dateObj.getDay()] || '';

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');

  let timeStr = '00시 00분';
  const rawTime =
    m.startTime ||
    (m.date && String(m.date).length >= 16 ? String(m.date).slice(11, 16) : '');
  if (rawTime) {
    const timeParts = rawTime.split(':');
    const hh = String(Number(timeParts[0]) || 0).padStart(2, '0');
    const min = String(Number(timeParts[1]) || 0).padStart(2, '0');
    timeStr = `${hh}시 ${min}분`;
  }

  const title = (m.title || '').trim();
  return `${mm}월 ${dd}일 ${weekday} ${timeStr} ${title}`;
}

/**
 * Build page header title, document.title, and share content for current state
 */
export function buildRouteMeta({
  tab,
  meetingId,
  memberUid,
  subView,
  spaceId = null,
  spaceSubTab = 'home',
  roomId = null,
  rankingSubTab = null,
  meetings = [],
  members = [],
  communityConfig = {},
  currentUser = null,
  activeSpace = null,
  activePrivateMeeting = null,
  activeGameRoom = null,
  isHealing78Member = true
}) {
  const buildNeutralMeta = ({
    headerSummary,
    pageTitle = headerSummary,
    shareText = headerSummary,
    description = '',
    sharePath = '/'
  }) => ({
    headerSummary,
    pageTitle,
    shareText,
    description,
    sharePath,
    isNeutral: true
  });

  // Neutral Route: My Hub (/my)
  if (tab === 'my') {
    if (isHealing78Member) {
      return buildNeutralMeta({
        headerSummary: '일회성 번개 - 일정',
        pageTitle: '일회성 번개',
        shareText: '일회성 번개',
        description: '일회성 번개 일정 관리',
        sharePath: '/my'
      });
    }
    return buildNeutralMeta({
      headerSummary: '내 모임',
      pageTitle: '내 모임',
      shareText: '내 모임 허브',
      description: '프라이빗 공간 및 일회성 모임 관리',
      sharePath: '/my'
    });
  }

  // Neutral Route: Private Space (/s/:spaceId/...)
  if (tab === 'space') {
    const resolvedSpaceId =
      activeSpace?.id || spaceId || activePrivateMeeting?.spaceId || '';
    const encodedSpaceId = resolvedSpaceId
      ? encodeURIComponent(String(resolvedSpaceId).trim())
      : '';
    const spaceName = (activeSpace?.name || '').trim();
    const displaySpaceName = spaceName || '모임 공간';

    if (activePrivateMeeting) {
      const resolvedMtgId = activePrivateMeeting.id || meetingId || '';
      const encodedMtgId = resolvedMtgId
        ? encodeURIComponent(String(resolvedMtgId).trim())
        : '';
      const isBung = activePrivateMeeting.requestAttendance !== false;
      const isLounge = isBung && subView === 'lounge';
      const mtgTitle = (activePrivateMeeting.title || '일정').trim();
      const sharePath =
        encodedSpaceId && encodedMtgId
          ? `/s/${encodedSpaceId}/meetings/${encodedMtgId}${isLounge ? '/lounge' : ''}`
          : encodedSpaceId
            ? `/s/${encodedSpaceId}/meetings`
            : '/my';
      const summary = `${displaySpaceName} - 일정`;

      return buildNeutralMeta({
        headerSummary: summary,
        pageTitle: summary,
        shareText: `${spaceName} ${mtgTitle}`.trim(),
        description: isLounge ? `${mtgTitle} 모임 대기실` : `${mtgTitle} 일정 상세`,
        sharePath
      });
    }

    const subTab = spaceSubTab || 'home';
    const subLabel = SPACE_SUB_TAB_LABELS[subTab] || '';
    const summary = subLabel ? `${displaySpaceName} - ${subLabel}` : displaySpaceName;
    let sharePath = encodedSpaceId ? `/s/${encodedSpaceId}` : '/my';
    if (encodedSpaceId && subTab === 'join') {
      const inviteQuery =
        activeSpace?.inviteEnabled !== false && activeSpace?.inviteToken
          ? `?invite=${encodeURIComponent(activeSpace.inviteToken)}`
          : '';
      sharePath = `/s/${encodedSpaceId}/join${inviteQuery}`;
    } else if (encodedSpaceId && SPACE_SUB_TABS.includes(subTab)) {
      sharePath = `/s/${encodedSpaceId}/${subTab}`;
    }

    const descriptionMap = {
      join: `${displaySpaceName} 초대 링크로 참여하기`,
      meetings: `${displaySpaceName} 모임 일정`,
      albums: `${displaySpaceName} 모임 앨범`,
      games: `${displaySpaceName} 게임 로비 및 순위`,
      friends: `${displaySpaceName} 참여 멤버 목록`,
      settings: `${displaySpaceName} 공간 설정`
    };

    return buildNeutralMeta({
      headerSummary: summary,
      pageTitle: summary,
      shareText: subLabel ? `${displaySpaceName} ${subLabel}`.trim() : displaySpaceName,
      description:
        descriptionMap[subTab] ||
        (activeSpace?.description || '').trim() ||
        `${displaySpaceName} 프라이빗 모임 공간`,
      sharePath
    });
  }

  // Neutral Route: Standalone Private Meeting (/p/:meetingId(/lounge))
  if (tab === 'private') {
    const mtgTitle = (activePrivateMeeting?.title || '모임').trim();
    const resolvedMeetingId = activePrivateMeeting?.id || meetingId || '';
    const encodedId = resolvedMeetingId
      ? encodeURIComponent(String(resolvedMeetingId).trim())
      : '';
    const isBung = activePrivateMeeting?.requestAttendance !== false;
    const isLounge = isBung && subView === 'lounge';
    const time =
      activePrivateMeeting?.startTime ||
      (activePrivateMeeting?.date ? String(activePrivateMeeting.date).slice(11, 16) : '');
    const basePath = encodedId
      ? `/p/${encodedId}${isLounge ? '/lounge' : ''}`
      : '/my';
    const inviteQuery =
      activePrivateMeeting?.inviteEnabled !== false && activePrivateMeeting?.inviteToken
        ? `?invite=${encodeURIComponent(activePrivateMeeting.inviteToken)}`
        : '';

    return buildNeutralMeta({
      headerSummary: mtgTitle,
      pageTitle: mtgTitle,
      shareText: `${mtgTitle}${time ? ` ${time}` : ''}`.trim(),
      description: isLounge ? `${mtgTitle} 모임 대기실` : `${mtgTitle} 모임 초대 및 일정`,
      sharePath: `${basePath}${inviteQuery}`
    });
  }

  // Neutral Route: Shared Game Room (/games/:roomId)
  if (tab === 'games') {
    const roomTitle = (activeGameRoom?.title || '').trim();
    const resolvedRoomId = activeGameRoom?.id || roomId || '';
    const encodedRoomId = resolvedRoomId
      ? encodeURIComponent(String(resolvedRoomId).trim())
      : '';
    const inviteQuery = activeGameRoom?.inviteToken
      ? `?invite=${encodeURIComponent(activeGameRoom.inviteToken)}`
      : '';
    const sharePath = encodedRoomId ? `/games/${encodedRoomId}${inviteQuery}` : '/games';

    return buildNeutralMeta({
      headerSummary: roomTitle || '게임',
      pageTitle: roomTitle || '게임',
      shareText: roomTitle || '게임방',
      description: roomTitle
        ? `${roomTitle} 실시간 모임 게임`
        : '친구들과 함께 즐기는 실시간 모임 게임',
      sharePath
    });
  }

  // Context-Aware Route: Albums (/albums)
  if (tab === 'albums') {
    if (!isHealing78Member) {
      return buildNeutralMeta({
        headerSummary: '앨범',
        pageTitle: '앨범',
        shareText: '모임 앨범',
        description: '모임 사진과 추억을 한곳에서 확인하세요.',
        sharePath: '/albums'
      });
    }
    return {
      headerSummary: '힐링78 - 앨범',
      pageTitle: '힐링78 - 앨범',
      shareText: '힐링78 앨범',
      description: '모임 사진과 추억을 한곳에서 확인하세요.',
      sharePath: '/albums',
      isNeutral: false
    };
  }

  // External / Non-Healing78 User Protection on shared tabs
  if (!isHealing78Member) {
    if (tab === 'profile') {
      const displayName =
        (currentUser?.displayName || currentUser?.realName || '').trim();
      return buildNeutralMeta({
        headerSummary: '프로필',
        pageTitle: '프로필',
        shareText: displayName || '프로필',
        description: '내 프로필 관리',
        sharePath: '/profile'
      });
    }
    if (tab === 'login') {
      return buildNeutralMeta({
        headerSummary: '로그인',
        pageTitle: '로그인',
        shareText: '로그인',
        description: '카카오 계정으로 간편하게 로그인하세요.',
        sharePath: '/login'
      });
    }
    if (tab === 'ranking') {
      return buildNeutralMeta({
        headerSummary: '게임 랭킹',
        pageTitle: '게임 랭킹',
        shareText: '게임 랭킹',
        description: '게임 활동 랭킹 및 전적 순위',
        sharePath: '/ranking?sub=games'
      });
    }
    if (!tab || tab === 'home') {
      return buildNeutralMeta({
        headerSummary: '내 모임',
        pageTitle: '내 모임',
        shareText: '내 모임',
        description: '프라이빗 모임 및 일정',
        sharePath: '/'
      });
    }
  }

  // Exclude secret meetings from public Healing78 upcoming schedule summaries
  const upcomingMeetings = [...meetings]
    .filter((m) => !isPastMeeting(m) && m?.visibility !== 'secret')
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const scheduleLines = upcomingMeetings.map((m) => formatScheduleDetailText(m));
  const scheduleShareLines = scheduleLines.length > 0 ? scheduleLines.join('\n') : '';
  const homeAndMeetingsShareText = scheduleShareLines ? `힐링78\n${scheduleShareLines}` : '힐링78';

  const selectedMeeting = meetingId
    ? meetings.find((m) => String(m.id) === String(meetingId))
    : null;

  // 1. Meetings (/meetings, /meetings/26110701, /meetings/26110701/lounge)
  if (tab === 'meetings') {
    if (selectedMeeting) {
      const isBung = selectedMeeting.requestAttendance !== false;
      const isLounge = isBung && subView === 'lounge';
      const time = selectedMeeting.startTime || (selectedMeeting.date ? selectedMeeting.date.slice(11, 16) : '');
      const basePath =
        isLounge
          ? `/meetings/${encodeURIComponent(selectedMeeting.id)}/lounge`
          : `/meetings/${encodeURIComponent(selectedMeeting.id)}`;
      const sharePath =
        selectedMeeting.visibility === 'secret' && selectedMeeting.inviteToken
          ? `${basePath}?invite=${encodeURIComponent(selectedMeeting.inviteToken)}`
          : basePath;

      if (!isHealing78Member) {
        return buildNeutralMeta({
          headerSummary: selectedMeeting.title || '일정',
          pageTitle: selectedMeeting.title || '일정',
          shareText: `${selectedMeeting.title || '일정'}${time ? ` ${time}` : ''}`.trim(),
          description: isLounge
            ? `${selectedMeeting.title} 모임 대기실`
            : `${selectedMeeting.title} 일정 상세`,
          sharePath
        });
      }

      let meetingShareText = '';
      if (isLounge) {
        // 벙대기실: 대기실 미입장 참석자 명단 리스트업 ("힐링78\n카일 수원 기 남\n루크 인천 기 남\nURL")
        const allMeetingAttendeeUids = Array.from(
          new Set(
            [
              selectedMeeting.hostUid,
              selectedMeeting.treasurerUid,
              ...(selectedMeeting.confirmedParticipants || []),
              ...(selectedMeeting.applicants || []),
              ...(selectedMeeting.rounds?.flatMap((r) => r.participants || []) || [])
            ].filter(Boolean)
          )
        );
        const loungeVisitorUids = selectedMeeting.loungeVisitors || [];
        const notEnteredAttendeeUids = allMeetingAttendeeUids.filter(
          (uid) => !loungeVisitorUids.includes(uid)
        );

        const notEnteredNicknames = notEnteredAttendeeUids
          .map((uid) => {
            const m = members.find((mem) => mem.uid === uid);
            return m ? formatMemberNickname(m) : uid;
          })
          .filter(Boolean);

        const lines = ['힐링78'];
        if (notEnteredNicknames.length > 0) {
          lines.push(...notEnteredNicknames);
        } else {
          lines.push('참석자 전원 대기실 입장 완료! 🎉');
        }
        meetingShareText = lines.join('\n');
      } else {
        meetingShareText = `힐링78 ${selectedMeeting.title}${time ? ` ${time}` : ''}`.trim();
      }

      return {
        headerSummary: '힐링78 - 일정',
        pageTitle: '힐링78 - 일정',
        shareText: meetingShareText,
        description: isLounge
          ? `${selectedMeeting.title} 벙대기실 미입장 명단`
          : `${selectedMeeting.title} 일정 상세`,
        sharePath,
        isNeutral: false
      };
    }

    if (!isHealing78Member) {
      return buildNeutralMeta({
        headerSummary: '일정',
        pageTitle: '일정',
        shareText: '일정',
        description: '모임 일정',
        sharePath: '/meetings'
      });
    }

    return {
      headerSummary: '힐링78 - 일정',
      pageTitle: '힐링78 - 일정',
      shareText: homeAndMeetingsShareText,
      description: `진행 예정 일정:\n${scheduleShareLines}`,
      sharePath: '/meetings',
      isNeutral: false
    };
  }

  // 2. Reports (/reports)
  if (tab === 'reports') {
    return {
      headerSummary: '힐링78 - 리포트',
      pageTitle: '힐링78 - 리포트',
      shareText: '힐링78 리포트',
      description: '모임별·개인별 정산 리포트',
      sharePath: '/reports',
      isNeutral: false
    };
  }

  // 3. Friends (/friends)
  if (tab === 'friends') {
    return {
      headerSummary: '힐링78 - 친구',
      pageTitle: '힐링78 - 친구',
      shareText: '힐링78 친구 목록',
      description: '회원 목록 및 등급별 조회',
      sharePath: '/friends',
      isNeutral: false
    };
  }

  // Member Detail (/members/:uid)
  if (tab === 'members') {
    const targetMember = members.find((m) => m.uid === memberUid);
    const targetNick = targetMember ? formatMemberNickname(targetMember) : '회원 프로필';
    return {
      headerSummary: `힐링78 - ${targetNick}`,
      pageTitle: `힐링78 - ${targetNick}`,
      shareText: `힐링78 회원 ${targetNick}`,
      description: `${targetNick} 회원의 활동 벙점수 및 프로필`,
      sharePath: memberUid ? `/members/${encodeURIComponent(memberUid)}` : '/friends',
      isNeutral: false
    };
  }

  // 4. Ranking (/ranking)
  if (tab === 'ranking') {
    const isGamesRanking = rankingSubTab === 'games';
    return {
      headerSummary: isGamesRanking ? '힐링78 - 게임 랭킹' : '힐링78 - 랭킹',
      pageTitle: isGamesRanking ? '힐링78 - 게임 랭킹' : '힐링78 - 랭킹',
      shareText: isGamesRanking ? '힐링78 게임 랭킹' : '힐링78 활동 랭킹',
      description: isGamesRanking
        ? 'Healing78 게임 활동 랭킹 및 전적 순위'
        : 'Healing78 활동 랭킹 및 벙참석 순위',
      sharePath: isGamesRanking ? '/ranking?sub=games' : '/ranking',
      isNeutral: false
    };
  }

  // 4. Nickname (/nickname)
  if (tab === 'nickname') {
    return {
      headerSummary: '힐링78 - 신입닉네임',
      pageTitle: '힐링78 - 신입닉네임',
      shareText: '힐링78 신입 닉네임 만들기',
      description: '오픈채팅방 규격 닉네임 자동 생성기',
      sharePath: '/nickname',
      isNeutral: false
    };
  }

  // 5. Profile (/profile)
  if (tab === 'profile') {
    const realName = currentUser?.realName || (currentUser ? formatMemberNickname(currentUser) : '');
    const profileShareText = `힐링78 ${realName}`.trim();
    return {
      headerSummary: '힐링78 - 내 정보',
      pageTitle: '힐링78 - 내 정보',
      shareText: profileShareText,
      description: '내 프로필 및 활동 리포트',
      sharePath: '/profile',
      isNeutral: false
    };
  }

  // 6. Admin (/admin)
  if (tab === 'admin') {
    return {
      headerSummary: '힐링78 - 운영 관리',
      pageTitle: '힐링78 - 운영 관리',
      shareText: '힐링78 운영 관리',
      description: '운영진 관리 센터',
      sharePath: '/admin',
      isNeutral: false
    };
  }

  // 7. Master (/master)
  if (tab === 'master') {
    return {
      headerSummary: '힐링78 - 마스터',
      pageTitle: '힐링78 - 마스터',
      shareText: '힐링78 마스터',
      description: '마스터 관리 센터',
      sharePath: '/master',
      isNeutral: false
    };
  }

  // 8. Login (/login)
  if (tab === 'login') {
    return {
      headerSummary: '힐링78 - 로그인',
      pageTitle: '힐링78 - 로그인',
      shareText: '힐링78 로그인',
      description: '카카오 계정 로그인 및 신입 회원 등록',
      sharePath: '/login',
      isNeutral: false
    };
  }

  // Default: Home ('home')
  return {
    headerSummary: '힐링78 - 홈',
    pageTitle: '힐링78 - 홈',
    shareText: homeAndMeetingsShareText,
    description: `진행 예정 일정:\n${scheduleShareLines}`,
    sharePath: '/',
    isNeutral: false
  };
}

/**
 * Sync browser document.title and Open Graph meta tags
 */
export function syncDocumentMeta(meta) {
  if (typeof document === 'undefined' || !meta) return;

  document.title = meta.pageTitle;

  const setMetaContent = (selector, attr, value) => {
    const el = document.querySelector(selector);
    if (!el) return;
    el.setAttribute(attr, value);
  };

  const isNeutralContext =
    Boolean(meta.isNeutral) ||
    (!String(meta.headerSummary || '').includes('힐링78') &&
      !String(meta.pageTitle || '').includes('힐링78'));

  setMetaContent('meta[property="og:title"]', 'content', meta.pageTitle);
  setMetaContent('meta[property="og:description"]', 'content', meta.description);
  setMetaContent('meta[name="description"]', 'content', meta.description);
  setMetaContent(
    'meta[property="og:image"]',
    'content',
    meta.ogImage || (isNeutralContext ? NEUTRAL_ICON_URL : HERO_IMAGE_URL)
  );
  setMetaContent(
    'meta[property="og:site_name"]',
    'content',
    meta.siteName || (isNeutralContext ? 'Heal' : 'Healing78')
  );
}

/**
 * Share formatted text + URL for KakaoTalk / Mobile Share / Clipboard
 */
export async function shareRouteInfo({
  shareText: customShareText,
  headerSummary,
  sharePath,
  isNeutral = false
}) {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : SITE_ORIGIN;
  const fullUrl = `${origin}${sharePath || '/'}`;
  const trimmedCustom = String(customShareText || '').trim();
  const trimmedSummary = String(headerSummary || '').trim();
  const isNeutralRoute =
    Boolean(isNeutral) ||
    /^\/(my|s|p|games)(\/|$|\?)/.test(String(sharePath || ''));

  let baseText = trimmedCustom;
  if (!baseText) {
    if (isNeutralRoute || trimmedSummary.startsWith('힐링78')) {
      baseText = trimmedSummary || '모임';
    } else {
      baseText = trimmedSummary ? `힐링78 - ${trimmedSummary}` : '힐링78';
    }
  }
  const shareText = `${baseText}\n${fullUrl}`;

  let copied = false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(shareText);
      copied = true;
    } catch {
      copied = false;
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: baseText.split('\n')[0],
        text: baseText,
        url: fullUrl
      });
      return { shared: true, copied, shareText, fullUrl };
    } catch {
      // User cancelled native share sheet or unsupported
    }
  }

  return { shared: false, copied, shareText, fullUrl };
}

const SHORT_WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function computeDdayLabel(dateStr, todayStr = '') {
  const targetClean = String(dateStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetClean)) return '';
  let refClean = String(todayStr || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(refClean)) {
    const now = new Date();
    refClean = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  const [ty, tm, td] = targetClean.split('-').map(Number);
  const [ry, rm, rd] = refClean.split('-').map(Number);
  const diffDays = Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(ry, rm - 1, rd)) / 86400000
  );
  if (diffDays === 0) return 'D-Day';
  if (diffDays > 0 && diffDays <= 30) return `D-${diffDays}`;
  return '';
}

export function formatConciseScheduleDate(mtg) {
  if (!mtg) return '';
  const rawDate = mtg.dateOnly || String(mtg.date || '').slice(0, 10) || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return rawDate;
  const [y, m, d] = rawDate.split('-').map(Number);
  const weekday = SHORT_WEEKDAYS_KO[new Date(y, m - 1, d).getDay()] || '';
  const base = `${m}.${d}(${weekday})`;
  if (mtg.allDay) return `${base} 종일`;
  const timeStr = mtg.startTime || String(mtg.date || '').slice(11, 16) || '';
  return timeStr ? `${base} ${timeStr}` : base;
}

export function buildScheduleRowStats(mtg, uidInput = '', todayStr = '') {
  if (!mtg) {
    return {
      attendeeCount: 0,
      chatCount: 0,
      photoCount: 0,
      isAttendee: false,
      ddayLabel: '',
      conciseDate: ''
    };
  }
  const uidSet = new Set(
    uidInput instanceof Set
      ? Array.from(uidInput).map(String)
      : Array.isArray(uidInput)
        ? uidInput.filter(Boolean).map(String)
        : uidInput
          ? [String(uidInput)]
          : []
  );
  const applicants = Array.isArray(mtg.applicants) ? mtg.applicants : [];
  const confirmed = Array.isArray(mtg.confirmedParticipants)
    ? mtg.confirmedParticipants
    : [];
  const attendeeCount = new Set([...applicants, ...confirmed].map(String)).size;
  const isAttendee =
    uidSet.size > 0 &&
    (Boolean(mtg.hostUid && uidSet.has(String(mtg.hostUid))) ||
      Boolean(mtg.treasurerUid && uidSet.has(String(mtg.treasurerUid))) ||
      applicants.some((u) => uidSet.has(String(u))) ||
      confirmed.some((u) => uidSet.has(String(u))));

  return {
    attendeeCount,
    chatCount: Array.isArray(mtg.chatMessages) ? mtg.chatMessages.length : 0,
    photoCount: Array.isArray(mtg.album) ? mtg.album.length : 0,
    isAttendee,
    ddayLabel:
      mtg.status === 'settled'
        ? ''
        : computeDdayLabel(mtg.dateOnly || mtg.date, todayStr),
    conciseDate: formatConciseScheduleDate(mtg)
  };
}
