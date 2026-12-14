import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import AppLayout from './components/layout/AppLayout';
import ErrorBoundary from './components/ErrorBoundary';
import { lazyWithRetry } from './utils/lazyWithRetry';
import {
  formatMemberNickname,
  isAdminRole,
  isAdminUser,
  isSuperAdmin,
  ROLE_META
} from './core/communityRules';
import { INITIAL_COMMUNITY_CONFIG } from './core/initialData';
import {
  buildRouteMeta,
  getTodayDateString,
  parseCurrentRoute,
  pushRouteUrl,
  shareRouteInfo,
  syncDocumentMeta
} from './core/routeMeta';
import { getTodayBirthdayEntries } from './core/birthdayRules';
import {
  buildMeetingScope,
  buildScopedMembersList,
  canAccessPrivateMeeting,
  formatScopedUserName,
  HEALING78_SPACE_ID,
  isHealing78SecretMeeting,
  isSpaceMember
} from './core/spaceRules';
import { buildUserMentionsInbox } from './core/mentionRules';
import { getPlatformInfo } from './core/platform';
import { getSavedLargeScale, getSavedTheme, saveAndApplyLargeScale, saveAndApplyTheme } from './core/theme';
import {
  adminAdjustEventScore,
  adminApproveNewMember,
  adminCreateMember,
  adminRejectNewMember,
  adminSaveFullMeeting,
  adminUpdateMember,
  approveAccountLinkRequest,
  approveSubPhoneRequest,
  batchSyncCommunityData,
  bulkUpdateMemberBirthdays,
  createMeeting,
  deleteMember,
  deleteMeeting,
  disconnectSubPhone,
  getSavedCurrentUserUid,
  joinSecretMeetingByInvite,
  reassignMemberUid,
  recalculateAndApplyAllBungScores,
  recalculateSingleMemberScore,
  recordKakaoLogin,
  recordSiteVisit,
  recordLoungeVisitor,
  regenerateSecretMeetingToken,
  registerOnboardingMember,
  rejectAccountLinkRequest,
  resetToInitialDemoData,
  resettleMeetingRegion,
  rollbackMeetingSettlement,
  saveCurrentUserUid,
  settleMeetingWithScores,
  subscribeCommunityData,
  toggleMeetingApplicant,
  updateCommunityConfig,
  updateMeetingDetails,
  updateMeetingRegionOnly,
  updateMemberProfile,
  validateAndAuditBungScores
} from './services/communityService';
import {
  cancelSpaceJoinRequest,
  checkIsHealing78Member,
  createPrivateMeeting,
  createSpace,
  deletePrivateMeeting,
  joinPublicSpace,
  joinSpaceByInvite,
  joinStandaloneMeetingByInvite,
  recordPrivateLoungeVisitor,
  regeneratePrivateMeetingInviteToken,
  reopenPrivateMeeting,
  requestJoinPublicSpace,
  settlePrivateMeeting,
  subscribeGlobalUser,
  subscribeMySpaces,
  subscribeAllSpaces,
  subscribeMyStandaloneMeetings,
  subscribePublicSpaces,
  subscribeSinglePrivateMeeting,
  subscribeSingleSpace,
  subscribeSpaceMeetings,
  subscribeSpacesMeetingsBatch,
  togglePrivateMeetingApplicant,
  updatePrivateMeeting,
  upsertGlobalUser
} from './services/spaceService';
import {
  addPostReply,
  createPost,
  deletePost,
  deletePostReply,
  ensureBirthdayPost,
  ensureEventPost,
  subscribePostsForSpaces,
  togglePostLike,
  togglePostPin,
  toggleReplyLike
} from './services/feedService';
import { subscribeDirectAlbumsForSpaces } from './services/albumService';
import {
  deleteActivityEvent,
  logActivityEvent,
  subscribeActivityEventsForSpaces
} from './services/activityService';
import {
  createGameRoom,
  deleteGameRoom,
  finishGameRoomAndRecordMatch,
  joinGameRoom,
  leaveGameRoom,
  subscribeGameMatchesForSpace,
  subscribeGameRoomsForSpace,
  subscribeMyGameMatches,
  subscribeMyGameRooms,
  subscribeSingleGameRoom,
  updateGameRoom,
  updateGameStateField
} from './services/gameService';
import { logoutFromKakao } from './services/kakaoAuthService';
import LoginOnboardingPage from './pages/LoginOnboardingPage';
import PendingApprovalPage from './pages/PendingApprovalPage';
import HomePage from './pages/HomePage';
import MeetingsPage from './pages/MeetingsPage';
import FriendsPage from './pages/FriendsPage';
import MemberProfilePage from './pages/MemberProfilePage';
import RankingPage from './pages/RankingPage';
import NicknamePage from './pages/NicknamePage';
import ProfilePage from './pages/ProfilePage';

const ReportsPage = lazyWithRetry(() => import('./pages/ReportsPage'));
const AdminPage = lazyWithRetry(() => import('./pages/AdminPage'));
const SuperAdminPage = lazyWithRetry(() => import('./pages/SuperAdminPage'));
const PrivateSpacePage = lazyWithRetry(() => import('./pages/PrivateSpacePage'));
const AlbumsPage = lazyWithRetry(() => import('./pages/AlbumsPage'));
const GameRoomPage = lazyWithRetry(() =>
  import('./components/games/GameRoomPage')
);
const MyHubPage = lazyWithRetry(() => import('./pages/MyHubPage'));
const QuickAuthOnboardingPage = lazyWithRetry(() =>
  import('./pages/QuickAuthOnboardingPage')
);
const SpaceInviteJoinPage = lazyWithRetry(() =>
  import('./pages/SpaceInviteJoinPage')
);
const PrivateProfilePage = lazyWithRetry(() =>
  import('./pages/PrivateProfilePage')
);
const MeetingDetailPage = lazyWithRetry(() =>
  import('./pages/MeetingDetailPage')
);

const PENDING_INVITE_STORAGE_KEY = 'heal_pending_invite';
const HEALING78_ROUTES = new Set([
  'meetings',
  'friends',
  'members',
  'ranking',
  'reports',
  'nickname',
  'admin',
  'master',
  'login'
]);

function readPendingInvite() {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function clearPendingInvite() {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
}

function dedupeById(lists = []) {
  const map = new Map();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item?.id) continue;
      const key = String(item.id);
      if (!map.has(key)) {
        map.set(key, item);
      }
    }
  }
  return Array.from(map.values());
}

export default function App() {
  // Healing78 core state stays empty until membership/Healing78 route requires it
  const [members, setMembers] = useState([]);
  const [meetings, setMeetings] = useState([]);
  const [scoreLogs, setScoreLogs] = useState([]);
  const [communityConfig, setCommunityConfig] = useState(
    INITIAL_COMMUNITY_CONFIG
  );
  const [loginLogs, setLoginLogs] = useState([]);

  const [currentUserUid, setCurrentUserUid] = useState(() =>
    getSavedCurrentUserUid()
  );
  const [impersonatedUid, setImpersonatedUid] = useState(null);
  const [healingMembershipStatus, setHealingMembershipStatus] =
    useState('unknown'); // 'unknown' | 'member' | 'non_member'

  // Multi-space, feed, albums, and mini-game state
  const [globalUser, setGlobalUser] = useState(null);
  const [globalUserLoaded, setGlobalUserLoaded] = useState(false);
  const [mySpaces, setMySpaces] = useState([]);
  const [allSpaces, setAllSpaces] = useState([]);
  const [publicSpaces, setPublicSpaces] = useState([]);
  const [myStandaloneMeetings, setMyStandaloneMeetings] = useState([]);
  const [spacesBatchMeetings, setSpacesBatchMeetings] = useState([]);
  const [activeSingleSpace, setActiveSingleSpace] = useState(null);
  const [loadingActiveSpace, setLoadingActiveSpace] = useState(() => {
    const r = parseCurrentRoute();
    return r.tab === 'space' && Boolean(r.spaceId);
  });
  const [activeSpaceMeetings, setActiveSpaceMeetings] = useState([]);
  const [activeSinglePrivateMeeting, setActiveSinglePrivateMeeting] =
    useState(null);
  const [loadingSinglePrivateMeeting, setLoadingSinglePrivateMeeting] =
    useState(() => {
      const r = parseCurrentRoute();
      return r.tab === 'private' && Boolean(r.meetingId);
    });
  const [posts, setPosts] = useState([]);
  const [postsLoaded, setPostsLoaded] = useState(false);
  const [homeFocusPostIntent, setHomeFocusPostIntent] = useState(null);
  const autoBirthdayTriedRef = useRef(new Set());
  const [directAlbums, setDirectAlbums] = useState([]);
  const [activityEvents, setActivityEvents] = useState([]);
  const [myGameRooms, setMyGameRooms] = useState([]);
  const [healingGameRooms, setHealingGameRooms] = useState([]);
  const [spaceGameRooms, setSpaceGameRooms] = useState([]);
  const [activeSingleGameRoom, setActiveSingleGameRoom] = useState(null);
  const [loadingSingleGameRoom, setLoadingSingleGameRoom] = useState(() => {
    const r = parseCurrentRoute();
    return r.tab === 'games' && Boolean(r.roomId);
  });
  const [communityDataLoaded, setCommunityDataLoaded] = useState(false);
  const [myGameMatches, setMyGameMatches] = useState([]);
  const [healingGameMatches, setHealingGameMatches] = useState([]);
  const [spaceGameMatches, setSpaceGameMatches] = useState([]);

  // Route states synced with parseCurrentRoute() and popstate
  const initialRoute = parseCurrentRoute();
  const [activeTab, setActiveTab] = useState(initialRoute.tab);
  const [selectedMeetingId, setSelectedMeetingId] = useState(
    initialRoute.meetingId
  );
  const [selectedMeetingSubView, setSelectedMeetingSubView] = useState(
    initialRoute.subView
  );
  const [selectedMemberUid, setSelectedMemberUid] = useState(
    initialRoute.memberUid || null
  );
  const [friendsFilter, setFriendsFilter] = useState(
    () => initialRoute.friendsFilter || 'ALL'
  );
  const [friendsSearchQuery, setFriendsSearchQuery] = useState('');
  const [memberUidList, setMemberUidList] = useState([]);
  const [selectedSpaceId, setSelectedSpaceId] = useState(
    initialRoute.spaceId || null
  );
  const [selectedSpaceSubTab, setSelectedSpaceSubTab] = useState(
    initialRoute.spaceSubTab || 'home'
  );
  const [activeInviteToken, setActiveInviteToken] = useState(
    initialRoute.inviteToken || ''
  );
  const [selectedRoomId, setSelectedRoomId] = useState(
    initialRoute.roomId || null
  );
  const [rankingSubTab, setRankingSubTab] = useState(
    initialRoute.rankingSubTab || 'total'
  );
  const [profileSubTab, setProfileSubTab] = useState('profile');

  // Shell UI states
  const [shareToast, setShareToast] = useState('');
  const [syncError, setSyncError] = useState('');
  const [meetingNavIntent, setMeetingNavIntent] = useState({
    loungeTab: null,
    focusSection: null,
    nonce: 0
  });
  const [homeNoticeExpandNonce, setHomeNoticeExpandNonce] = useState(0);
  const [theme, setTheme] = useState(() => getSavedTheme());
  const [largeScale, setLargeScale] = useState(() => getSavedLargeScale());
  const [isHubMode, setIsHubMode] = useState(() =>
    ['my', 'private', 'games'].includes(initialRoute.tab)
  );
  const [isOnboardingSimulation, setIsOnboardingSimulation] = useState(
    () => initialRoute.debugMode === 'onboarding'
  );
  const [isMasterTabEnabled, setIsMasterTabEnabled] = useState(() => {
    try {
      return localStorage.getItem('heal78_master_tab_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [showNewSpaceCreator, setShowNewSpaceCreator] = useState(false);
  const [newSpaceForm, setNewSpaceForm] = useState({ name: '', description: '' });
  const [newSpaceSubmitting, setNewSpaceSubmitting] = useState(false);
  const [newSpaceError, setNewSpaceError] = useState('');
  const [localLastMentionSeenAt, setLocalLastMentionSeenAt] = useState('');
  const [openMentionsNonce, setOpenMentionsNonce] = useState(0);

  const processedInviteRef = useRef('');

  const effectiveUid = impersonatedUid || currentUserUid;
  const isHealing78Route = HEALING78_ROUTES.has(activeTab);

  useEffect(() => {
    saveAndApplyTheme(theme, largeScale);
  }, [theme, largeScale]);

  // Fast single-doc Healing78 membership check whenever effectiveUid changes
  useEffect(() => {
    let cancelled = false;
    if (!effectiveUid) {
      setHealingMembershipStatus('non_member');
      return undefined;
    }
    setHealingMembershipStatus('unknown');
    checkIsHealing78Member(effectiveUid)
      .then((isMember) => {
        if (!cancelled) {
          setHealingMembershipStatus(isMember ? 'member' : 'non_member');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHealingMembershipStatus('non_member');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveUid]);

  // Lazy Healing78 subscription: only download members/meetings when warranted
  const shouldSubscribeHealing78 =
    isOnboardingSimulation ||
    healingMembershipStatus === 'member' ||
    isHealing78Route;

  useEffect(() => {
    if (!shouldSubscribeHealing78) {
      setMembers([]);
      setMeetings([]);
      setScoreLogs([]);
      setCommunityDataLoaded(false);
      return undefined;
    }
    setCommunityDataLoaded(false);
    const unsubscribe = subscribeCommunityData((snapshot) => {
      setMembers(snapshot.members);
      setMeetings(snapshot.meetings);
      setScoreLogs(snapshot.scoreLogs);
      setCommunityConfig(snapshot.communityConfig);
      if (snapshot.loginLogs) {
        setLoginLogs(snapshot.loginLogs);
      }
      setCommunityDataLoaded(true);
    });
    return () => unsubscribe();
  }, [shouldSubscribeHealing78]);

  const healingMember = useMemo(
    () =>
      members.find(
        (m) =>
          m.uid === effectiveUid ||
          (Array.isArray(m.subUids) && m.subUids.includes(effectiveUid))
      ) || null,
    [members, effectiveUid]
  );

  const isHealing78Member = Boolean(
    healingMember &&
      healingMember.approvalStatus !== 'pending' &&
      healingMember.approvalStatus !== 'rejected'
  );

  const isHealingLeaderOrMaster = Boolean(
    isHealing78Member &&
      healingMember &&
      (healingMember.role === 'Leader' ||
        isSuperAdmin(healingMember, communityConfig))
  );

  useEffect(() => {
    if (!isHealingLeaderOrMaster) {
      setAllSpaces([]);
      return undefined;
    }
    return subscribeAllSpaces(setAllSpaces);
  }, [isHealingLeaderOrMaster]);

  const otherManagedSpaces = useMemo(() => {
    if (!isHealingLeaderOrMaster) return [];
    const myIds = new Set((mySpaces || []).map((s) => String(s?.id || '')));
    return (allSpaces || []).filter((s) => s?.id && !myIds.has(String(s.id)));
  }, [isHealingLeaderOrMaster, allSpaces, mySpaces]);

  const canonicalUid = healingMember?.uid || effectiveUid || '';

  useEffect(() => {
    if (!canonicalUid) return;
    if (!isHealing78Member && !globalUser) return;
    const pInfo = getPlatformInfo();
    const platformLabel = pInfo.isNativeApp
      ? `${pInfo.platform.toUpperCase()} APP`
      : pInfo.isMobileViewport
        ? 'MOBILE'
        : 'PC';
    const shortName =
      String(healingMember?.realName || globalUser?.displayName || '').trim() || '';
    void recordSiteVisit(canonicalUid, shortName, platformLabel);
  }, [canonicalUid, isHealing78Member, healingMember?.realName, globalUser?.displayName]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!canonicalUid) {
      setLocalLastMentionSeenAt('');
      return;
    }
    try {
      setLocalLastMentionSeenAt(
        localStorage.getItem(`heal_last_mention_seen_${canonicalUid}`) || ''
      );
    } catch {
      setLocalLastMentionSeenAt('');
    }
  }, [canonicalUid]);

  const actorProfile = useMemo(() => {
    if (isHealing78Member && healingMember) {
      const shortName = String(healingMember.realName || '').trim();
      const fullNick = String(formatMemberNickname(healingMember) || '').trim();
      const rawGlobalName = String(globalUser?.displayName || '').trim();
      const isStoredFullNick =
        !rawGlobalName ||
        rawGlobalName === fullNick ||
        Boolean(shortName && rawGlobalName.startsWith(`${shortName} `));
      return {
        ...healingMember,
        displayName: isStoredFullNick ? shortName || '회원' : rawGlobalName,
        bankAccount:
          globalUser?.bankAccount || healingMember.bankAccount || ''
      };
    }
    if (globalUser && canonicalUid) {
      return {
        ...globalUser,
        uid: globalUser.uid || canonicalUid,
        displayName: globalUser.displayName || '사용자'
      };
    }
    return null;
  }, [isHealing78Member, healingMember, globalUser, canonicalUid]);

  // Subscribe to global user, my spaces, and standalone meetings
  useEffect(() => {
    if (!canonicalUid) {
      setGlobalUser(null);
      setGlobalUserLoaded(false);
      setMySpaces([]);
      setMyStandaloneMeetings([]);
      return undefined;
    }
    setGlobalUserLoaded(false);
    const unsubUser = subscribeGlobalUser(canonicalUid, (userDoc) => {
      setGlobalUser(userDoc);
      setGlobalUserLoaded(true);
    });
    const unsubSpaces = subscribeMySpaces(canonicalUid, setMySpaces);
    const unsubStandalone = subscribeMyStandaloneMeetings(
      canonicalUid,
      setMyStandaloneMeetings
    );
    return () => {
      unsubUser();
      unsubSpaces();
      unsubStandalone();
    };
  }, [canonicalUid]);

  const mySpaceIds = useMemo(
    () =>
      Array.from(
        new Set((mySpaces || []).map((s) => s?.id).filter(Boolean).map(String))
      ),
    [mySpaces]
  );
  const mySpaceIdsKey = mySpaceIds.join(',');

  useEffect(() => {
    return subscribePublicSpaces(setPublicSpaces);
  }, []);

  useEffect(() => {
    if (!canonicalUid || mySpaceIds.length === 0) {
      setSpacesBatchMeetings([]);
      return undefined;
    }
    return subscribeSpacesMeetingsBatch(mySpaceIds, setSpacesBatchMeetings);
  }, [canonicalUid, mySpaceIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Active space single-doc + meetings subscription
  useEffect(() => {
    if (activeTab !== 'space' || !selectedSpaceId) {
      setActiveSingleSpace(null);
      setActiveSpaceMeetings([]);
      setLoadingActiveSpace(false);
      return undefined;
    }
    setLoadingActiveSpace(true);
    const unsubSpace = subscribeSingleSpace(selectedSpaceId, (sp) => {
      setActiveSingleSpace(sp);
      setLoadingActiveSpace(false);
    });
    const unsubMeetings = subscribeSpaceMeetings(
      selectedSpaceId,
      setActiveSpaceMeetings
    );
    return () => {
      unsubSpace();
      unsubMeetings();
    };
  }, [activeTab, selectedSpaceId]);

  // Active standalone private meeting single-doc subscription
  useEffect(() => {
    if (activeTab !== 'private' || !selectedMeetingId) {
      setActiveSinglePrivateMeeting(null);
      setLoadingSinglePrivateMeeting(false);
      return undefined;
    }
    setLoadingSinglePrivateMeeting(true);
    return subscribeSinglePrivateMeeting(selectedMeetingId, (mtg) => {
      setActiveSinglePrivateMeeting(mtg);
      setLoadingSinglePrivateMeeting(false);
    });
  }, [activeTab, selectedMeetingId]);

  // Feed & Direct Album subscriptions across visible spaces
  const visibleSpaceIds = useMemo(() => {
    const ids = new Set();
    if (isHealing78Member) ids.add(HEALING78_SPACE_ID);
    mySpaceIds.forEach((id) => ids.add(id));
    otherManagedSpaces.forEach((sp) => {
      if (sp?.id) ids.add(String(sp.id));
    });
    if (activeTab === 'space' && selectedSpaceId) {
      ids.add(String(selectedSpaceId));
    }
    return Array.from(ids);
  }, [isHealing78Member, mySpaceIds, otherManagedSpaces, activeTab, selectedSpaceId]);
  const visibleSpaceIdsKey = visibleSpaceIds.join(',');

  useEffect(() => {
    if (visibleSpaceIds.length === 0) {
      setPosts([]);
      setPostsLoaded(false);
      setDirectAlbums([]);
      return undefined;
    }
    setPostsLoaded(false);
    const unsubPosts = subscribePostsForSpaces(visibleSpaceIds, (list) => {
      setPosts(list);
      setPostsLoaded(true);
    });
    const unsubAlbums = subscribeDirectAlbumsForSpaces(
      visibleSpaceIds,
      setDirectAlbums
    );
    return () => {
      unsubPosts();
      unsubAlbums();
    };
  }, [visibleSpaceIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Option B: Automatically ensure deterministic birthday posts on the birthday itself
  useEffect(() => {
    if (
      !isHealing78Member ||
      !healingMember?.uid ||
      !communityDataLoaded ||
      !postsLoaded ||
      members.length === 0
    ) {
      return;
    }
    const todayEntries = getTodayBirthdayEntries(members, getTodayDateString());
    if (todayEntries.length === 0) return;

    const existingIds = new Set((posts || []).map((p) => String(p?.id || '')));
    for (const entry of todayEntries) {
      if (
        existingIds.has(entry.postId) ||
        autoBirthdayTriedRef.current.has(entry.postId)
      ) {
        continue;
      }
      autoBirthdayTriedRef.current.add(entry.postId);
      ensureBirthdayPost({
        member: entry.member,
        birthdayYear: entry.birthdayYear,
        solarDateOnly: entry.solarDateOnly,
        lunarLabel: entry.lunarLabel
      }).catch((err) => {
        console.warn('Auto birthday post creation skipped:', err?.message || err);
      });
    }
  }, [isHealing78Member, healingMember?.uid, communityDataLoaded, postsLoaded, members, posts]);

  useEffect(() => {
    if (visibleSpaceIds.length === 0 && !canonicalUid) {
      setActivityEvents([]);
      return undefined;
    }
    return subscribeActivityEventsForSpaces(
      visibleSpaceIds,
      canonicalUid,
      setActivityEvents
    );
  }, [visibleSpaceIdsKey, canonicalUid]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mini-game subscriptions (my, healing78, active space, active room)
  useEffect(() => {
    if (!canonicalUid) {
      setMyGameRooms([]);
      setMyGameMatches([]);
      return undefined;
    }
    const unsubRooms = subscribeMyGameRooms(canonicalUid, setMyGameRooms);
    const unsubMatches = subscribeMyGameMatches(canonicalUid, setMyGameMatches);
    return () => {
      unsubRooms();
      unsubMatches();
    };
  }, [canonicalUid]);

  useEffect(() => {
    if (!isHealing78Member) {
      setHealingGameRooms([]);
      setHealingGameMatches([]);
      return undefined;
    }
    const unsubRooms = subscribeGameRoomsForSpace(
      HEALING78_SPACE_ID,
      setHealingGameRooms
    );
    const unsubMatches = subscribeGameMatchesForSpace(
      HEALING78_SPACE_ID,
      setHealingGameMatches
    );
    return () => {
      unsubRooms();
      unsubMatches();
    };
  }, [isHealing78Member]);

  useEffect(() => {
    if (activeTab !== 'space' || !selectedSpaceId) {
      setSpaceGameRooms([]);
      setSpaceGameMatches([]);
      return undefined;
    }
    const unsubRooms = subscribeGameRoomsForSpace(
      selectedSpaceId,
      setSpaceGameRooms
    );
    const unsubMatches = subscribeGameMatchesForSpace(
      selectedSpaceId,
      setSpaceGameMatches
    );
    return () => {
      unsubRooms();
      unsubMatches();
    };
  }, [activeTab, selectedSpaceId]);

  useEffect(() => {
    if (activeTab !== 'games' || !selectedRoomId) {
      setActiveSingleGameRoom(null);
      setLoadingSingleGameRoom(false);
      return undefined;
    }
    setLoadingSingleGameRoom(true);
    return subscribeSingleGameRoom(selectedRoomId, (room) => {
      setActiveSingleGameRoom(room);
      setLoadingSingleGameRoom(false);
    });
  }, [activeTab, selectedRoomId]);

  // Browser Back/Forward synchronization
  useEffect(() => {
    const handlePopState = (event) => {
      const route = parseCurrentRoute();
      setActiveTab(route.tab);
      setSelectedMeetingId(route.meetingId || null);
      setSelectedMeetingSubView(route.subView || null);
      setSelectedSpaceId(route.spaceId || null);
      setSelectedSpaceSubTab(route.spaceSubTab || 'home');
      setActiveInviteToken(route.inviteToken || '');
      setSelectedRoomId(route.roomId || null);
      setRankingSubTab(route.rankingSubTab || 'total');
      if (route.friendsFilter) {
        setFriendsFilter(route.friendsFilter);
      }
      const rawMemberUid = route.memberUid || event?.state?.uid || null;
      let cleanMemberUid = rawMemberUid;
      if (cleanMemberUid) {
        try {
          cleanMemberUid = decodeURIComponent(cleanMemberUid);
        } catch {
          // ignore
        }
      }
      setSelectedMemberUid(cleanMemberUid);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const allKnownSpaces = useMemo(() => {
    const map = new Map();
    (mySpaces || []).forEach((s) => {
      if (s?.id) map.set(String(s.id), s);
    });
    if (activeSingleSpace?.id) {
      map.set(String(activeSingleSpace.id), activeSingleSpace);
    }
    return Array.from(map.values());
  }, [mySpaces, activeSingleSpace]);

  const allPrivateMeetings = useMemo(
    () =>
      dedupeById([
        activeSpaceMeetings,
        spacesBatchMeetings,
        myStandaloneMeetings,
        activeSinglePrivateMeeting ? [activeSinglePrivateMeeting] : []
      ]),
    [
      activeSpaceMeetings,
      spacesBatchMeetings,
      myStandaloneMeetings,
      activeSinglePrivateMeeting
    ]
  );

  const allGameRooms = useMemo(
    () =>
      dedupeById([
        myGameRooms,
        healingGameRooms,
        spaceGameRooms,
        activeSingleGameRoom ? [activeSingleGameRoom] : []
      ]),
    [myGameRooms, healingGameRooms, spaceGameRooms, activeSingleGameRoom]
  );

  const allGameMatches = useMemo(
    () =>
      dedupeById([myGameMatches, healingGameMatches, spaceGameMatches]),
    [myGameMatches, healingGameMatches, spaceGameMatches]
  );

  const effectiveLastMentionSeenAt = useMemo(() => {
    const timestamps = [
      localLastMentionSeenAt,
      globalUser?.lastMentionSeenAt,
      healingMember?.lastMentionSeenAt
    ].filter(Boolean);
    if (timestamps.length === 0) return '';
    return timestamps.sort((a, b) => String(b).localeCompare(String(a)))[0];
  }, [
    localLastMentionSeenAt,
    globalUser?.lastMentionSeenAt,
    healingMember?.lastMentionSeenAt
  ]);

  const mentionsInbox = useMemo(
    () =>
      buildUserMentionsInbox({
        canonicalUid,
        currentUser: isHealing78Member ? healingMember : actorProfile,
        isHealing78Member,
        members: isHealing78Member ? members : [],
        spaces: mySpaces,
        posts,
        healingMeetings: isHealing78Member ? meetings : [],
        privateMeetings: allPrivateMeetings,
        communityConfig: isHealing78Member ? communityConfig : {},
        lastMentionSeenAt: effectiveLastMentionSeenAt
      }),
    [
      canonicalUid,
      isHealing78Member,
      healingMember,
      actorProfile,
      members,
      mySpaces,
      posts,
      meetings,
      allPrivateMeetings,
      communityConfig,
      effectiveLastMentionSeenAt
    ]
  );

  const handleMarkMentionsSeen = () => {
    if (!canonicalUid) return;
    const nowIso = new Date().toISOString();
    setLocalLastMentionSeenAt(nowIso);
    try {
      localStorage.setItem(`heal_last_mention_seen_${canonicalUid}`, nowIso);
    } catch {
      // ignore storage failure
    }
    if (isHealing78Member && healingMember?.uid) {
      updateMemberProfile(healingMember.uid, {
        lastMentionSeenAt: nowIso
      }).catch(() => {});
    }
    if (globalUser?.uid) {
      upsertGlobalUser(globalUser.uid, {
        lastMentionSeenAt: nowIso
      }).catch(() => {});
    }
  };

  const showSyncError = (
    err,
    fallbackMsg = '서버 저장에 실패했습니다. 잠시 후 다시 시도해 주세요.'
  ) => {
    const msg = err?.message || fallbackMsg;
    setSyncError(msg);
    setTimeout(() => setSyncError(''), 4500);
  };

  const navigateToTab = (nextTab, params = {}, options = {}) => {
    const meetingParam =
      nextTab === 'meetings' ||
      nextTab === 'private' ||
      (nextTab === 'space' && params.spaceSubTab === 'meetings')
        ? params.id ?? null
        : null;
    const subViewParam = meetingParam ? params.subView ?? null : null;
    const spaceParam =
      nextTab === 'space' ? params.spaceId ?? selectedSpaceId ?? null : null;
    const spaceSubParam =
      nextTab === 'space' ? params.spaceSubTab || 'home' : 'home';
    const roomParam = nextTab === 'games' ? params.roomId ?? null : null;
    const inviteParam =
      params.invite !== undefined ? params.invite || '' : '';
    const rankingSubParam =
      nextTab === 'ranking' ? params.sub ?? rankingSubTab ?? 'total' : rankingSubTab;

    let memberUidParam =
      nextTab === 'members'
        ? params.uid ?? selectedMemberUid ?? null
        : null;
    if (memberUidParam) {
      try {
        memberUidParam = decodeURIComponent(memberUidParam);
      } catch {
        // ignore
      }
    }
    const filterParam = params.filter ?? friendsFilter;

    if (nextTab === 'space' && spaceParam && String(spaceParam) !== String(selectedSpaceId || '')) {
      const cachedSpace = mySpaces.find((s) => s && String(s.id) === String(spaceParam)) || null;
      setActiveSingleSpace(cachedSpace);
      setLoadingActiveSpace(!cachedSpace);
    }
    if (nextTab === 'private' && meetingParam && String(meetingParam) !== String(selectedMeetingId || '')) {
      const cachedMtg =
        allPrivateMeetings.find((m) => m && String(m.id) === String(meetingParam)) ||
        null;
      setActiveSinglePrivateMeeting(cachedMtg);
      setLoadingSinglePrivateMeeting(!cachedMtg);
    }
    if (['my', 'private', 'games'].includes(nextTab)) {
      setIsHubMode(true);
    } else if (
      nextTab === 'space' ||
      [
        'meetings',
        'friends',
        'members',
        'ranking',
        'admin',
        'master',
        'nickname',
        'reports'
      ].includes(nextTab)
    ) {
      setIsHubMode(false);
    }
    setActiveTab(nextTab);
    setSelectedMeetingId(meetingParam);
    setSelectedMeetingSubView(subViewParam);
    setSelectedSpaceId(spaceParam);
    setSelectedSpaceSubTab(spaceSubParam);
    setActiveInviteToken(inviteParam);
    setSelectedRoomId(roomParam);
    if (nextTab === 'ranking') {
      setRankingSubTab(rankingSubParam);
    }
    if (nextTab === 'members') {
      setSelectedMemberUid(memberUidParam);
    }
    if (nextTab === 'friends' && params.filter) {
      setFriendsFilter(params.filter);
    }
    if (nextTab === 'profile' && params.subTab) {
      setProfileSubTab(params.subTab);
    }

    pushRouteUrl(
      nextTab,
      {
        ...(spaceParam ? { spaceId: spaceParam } : {}),
        ...(nextTab === 'space' ? { spaceSubTab: spaceSubParam } : {}),
        ...(meetingParam ? { id: meetingParam } : {}),
        ...(subViewParam ? { subView: subViewParam } : {}),
        ...(roomParam ? { roomId: roomParam } : {}),
        ...(inviteParam ? { invite: inviteParam } : {}),
        ...(memberUidParam ? { uid: memberUidParam } : {}),
        ...(nextTab === 'ranking' && rankingSubParam && rankingSubParam !== 'total'
          ? { sub: rankingSubParam }
          : {}),
        ...((nextTab === 'friends' || nextTab === 'members') &&
        filterParam &&
        filterParam !== 'ALL'
          ? { filter: filterParam }
          : {})
      },
      Boolean(options.replace)
    );
    if (typeof window !== 'undefined' && !options.noScroll) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Auto-join invite links when user is logged in and lands on an invite URL
  useEffect(() => {
    if (
      activeTab === 'meetings' &&
      selectedMeetingId &&
      activeInviteToken &&
      healingMember?.uid
    ) {
      const targetMeeting = meetings.find(
        (m) => String(m.id) === String(selectedMeetingId)
      );
      if (!targetMeeting) return;
      const alreadyAllowed =
        !isHealing78SecretMeeting(targetMeeting) ||
        targetMeeting.hostUid === healingMember.uid ||
        (Array.isArray(targetMeeting.allowedUids) &&
          targetMeeting.allowedUids.includes(healingMember.uid));
      if (alreadyAllowed) return;
      const key = `healing:${selectedMeetingId}:${healingMember.uid}:${activeInviteToken}`;
      if (processedInviteRef.current === key) return;
      processedInviteRef.current = key;
      joinSecretMeetingByInvite(
        selectedMeetingId,
        healingMember.uid,
        activeInviteToken
      )
        .then(() => {
          clearPendingInvite();
        })
        .catch((err) => {
          showSyncError(err, '비밀 모임 초대 처리에 실패했습니다.');
        });
    }
  }, [activeTab, selectedMeetingId, activeInviteToken, healingMember, meetings]);

  useEffect(() => {
    if (
      activeTab === 'private' &&
      selectedMeetingId &&
      activeInviteToken &&
      actorProfile?.uid &&
      activeSinglePrivateMeeting
    ) {
      const allowedUids = Array.isArray(activeSinglePrivateMeeting.allowedUids)
        ? activeSinglePrivateMeeting.allowedUids
        : [];
      const alreadySaved =
        activeSinglePrivateMeeting.hostUid === actorProfile.uid ||
        allowedUids.includes(actorProfile.uid);
      if (alreadySaved) {
        clearPendingInvite();
        return;
      }
      const key = `private:${selectedMeetingId}:${actorProfile.uid}:${activeInviteToken}`;
      if (processedInviteRef.current === key) return;
      processedInviteRef.current = key;
      joinStandaloneMeetingByInvite(
        selectedMeetingId,
        activeInviteToken,
        actorProfile
      )
        .then(() => {
          clearPendingInvite();
        })
        .catch((err) => {
          showSyncError(err, '모임 초대 처리에 실패했습니다.');
        });
    }
  }, [
    activeTab,
    selectedMeetingId,
    activeInviteToken,
    actorProfile,
    activeSinglePrivateMeeting
  ]);

  useEffect(() => {
    if (
      activeTab === 'games' &&
      selectedRoomId &&
      activeInviteToken &&
      actorProfile?.uid &&
      activeSingleGameRoom
    ) {
      const playerUids = Array.isArray(activeSingleGameRoom.playerUids)
        ? activeSingleGameRoom.playerUids
        : [];
      if (playerUids.includes(actorProfile.uid)) {
        clearPendingInvite();
        return;
      }
      const key = `game:${selectedRoomId}:${actorProfile.uid}:${activeInviteToken}`;
      if (processedInviteRef.current === key) return;
      processedInviteRef.current = key;
      joinGameRoom(selectedRoomId, activeInviteToken, actorProfile)
        .then(() => {
          clearPendingInvite();
        })
        .catch((err) => {
          showSyncError(err, '게임방 입장에 실패했습니다.');
        });
    }
  }, [
    activeTab,
    selectedRoomId,
    activeInviteToken,
    actorProfile,
    activeSingleGameRoom
  ]);

  // Restore stored pending invite if returning to home/login after OAuth redirect
  useEffect(() => {
    if ((activeTab !== 'home' && activeTab !== 'login') || !actorProfile?.uid) {
      return;
    }
    const pending = readPendingInvite();
    if (!pending?.kind || !pending?.id) return;
    const key = `restore:${pending.kind}:${pending.id}:${actorProfile.uid}:${pending.token || ''}`;
    if (processedInviteRef.current === key) return;
    processedInviteRef.current = key;
    clearPendingInvite();

    if (pending.kind === 'space') {
      joinSpaceByInvite(pending.id, pending.token || '', actorProfile)
        .then(() => {
          navigateToTab('space', { spaceId: pending.id, spaceSubTab: 'home' });
        })
        .catch((err) => showSyncError(err, '공간 초대 복원에 실패했습니다.'));
    } else if (pending.kind === 'private') {
      joinStandaloneMeetingByInvite(pending.id, pending.token || '', actorProfile)
        .then(() => {
          navigateToTab('private', { id: pending.id });
        })
        .catch((err) => showSyncError(err, '모임 초대 복원에 실패했습니다.'));
    } else if (pending.kind === 'game') {
      joinGameRoom(pending.id, pending.token || '', actorProfile)
        .then(() => {
          navigateToTab('games', { roomId: pending.id });
        })
        .catch((err) => showSyncError(err, '게임방 초대 복원에 실패했습니다.'));
    } else if (pending.kind === 'healing' && healingMember?.uid) {
      joinSecretMeetingByInvite(pending.id, healingMember.uid, pending.token || '')
        .then(() => {
          navigateToTab('meetings', { id: pending.id });
        })
        .catch((err) => showSyncError(err, '모임 초대 복원에 실패했습니다.'));
    }
  }, [activeTab, actorProfile, healingMember]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleToggleMasterTab = (enabled) => {
    setIsMasterTabEnabled(enabled);
    try {
      if (enabled) {
        localStorage.setItem('heal78_master_tab_enabled', 'true');
      } else {
        localStorage.removeItem('heal78_master_tab_enabled');
      }
    } catch {
      // ignore
    }
    if (!enabled && activeTab === 'master') {
      navigateToTab('profile');
    }
  };

  const handleChangeTheme = (nextTheme) => {
    const applied = saveAndApplyTheme(nextTheme, largeScale);
    setTheme(applied);
  };

  const handleChangeLargeScale = (nextScale) => {
    const applied = saveAndApplyLargeScale(nextScale);
    setLargeScale(applied);
  };

  const handleSelectMember = (
    uid,
    uidList = null,
    currentFilter = null,
    options = {}
  ) => {
    let cleanUid = uid;
    try {
      cleanUid = decodeURIComponent(String(uid).trim());
    } catch {
      cleanUid = String(uid).trim();
    }
    setSelectedMemberUid(cleanUid);
    if (uidList && Array.isArray(uidList)) {
      setMemberUidList(uidList);
    }
    const filterToUse = currentFilter || friendsFilter;
    if (filterToUse) {
      setFriendsFilter(filterToUse);
    }
    navigateToTab('members', { uid: cleanUid, filter: filterToUse }, options);
  };

  const handleSelectMeetingId = (meetingId, subView = null) => {
    setSelectedMeetingId(meetingId);
    setSelectedMeetingSubView(subView);
    pushRouteUrl('meetings', {
      ...(meetingId ? { id: meetingId } : {}),
      ...(subView ? { subView } : {})
    });
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleOpenMeetingDetail = (meetingId, subView = null) => {
    navigateToTab('meetings', { id: meetingId, subView });
  };

  const isPendingHealingApplicant = Boolean(
    healingMember &&
      (healingMember.approvalStatus === 'pending' ||
        healingMember.approvalStatus === 'rejected')
  );
  const isNeutralHubOrSpaceRoute =
    ['my', 'space', 'private', 'games'].includes(activeTab) ||
    (!isHealing78Member && (activeTab === 'albums' || activeTab === 'profile'));
  const isApprovalBlocked =
    isPendingHealingApplicant && !isNeutralHubOrSpaceRoute;

  const activePrivateMeetingForMeta = useMemo(() => {
    if (activeTab === 'private') return activeSinglePrivateMeeting;
    if (
      activeTab === 'space' &&
      selectedSpaceSubTab === 'meetings' &&
      selectedMeetingId
    ) {
      return (
        activeSpaceMeetings.find(
          (m) => m && String(m.id) === String(selectedMeetingId)
        ) || null
      );
    }
    return null;
  }, [
    activeTab,
    activeSinglePrivateMeeting,
    selectedSpaceSubTab,
    selectedMeetingId,
    activeSpaceMeetings
  ]);

  const activeSpaceForMeta = useMemo(() => {
    if (activeTab === 'space') {
      return (
        activeSingleSpace ||
        mySpaces.find((s) => s.id === selectedSpaceId) ||
        null
      );
    }
    if (activePrivateMeetingForMeta?.spaceId) {
      return (
        mySpaces.find((s) => s.id === activePrivateMeetingForMeta.spaceId) ||
        null
      );
    }
    return null;
  }, [activeTab, activeSingleSpace, mySpaces, selectedSpaceId, activePrivateMeetingForMeta]);

  const baseMeta = buildRouteMeta({
    tab: activeTab,
    meetingId: selectedMeetingId,
    subView: selectedMeetingSubView,
    memberUid: selectedMemberUid,
    spaceId: selectedSpaceId,
    spaceSubTab: selectedSpaceSubTab,
    roomId: selectedRoomId,
    rankingSubTab,
    meetings,
    members,
    communityConfig,
    currentUser: isHealing78Member ? healingMember : actorProfile,
    activeSpace: activeSpaceForMeta,
    activePrivateMeeting: activePrivateMeetingForMeta,
    activeGameRoom: activeSingleGameRoom,
    isHealing78Member
  });

  const currentMeta = isApprovalBlocked
    ? {
        ...baseMeta,
        title:
          healingMember?.approvalStatus === 'rejected'
            ? '힐링78 - 가입 반려'
            : '힐링78 - 가입 승인 대기',
        headerSummary:
          healingMember?.approvalStatus === 'rejected'
            ? '힐링78 - 가입 반려'
            : '힐링78 - 가입 승인 대기'
      }
    : baseMeta;

  useEffect(() => {
    syncDocumentMeta(currentMeta);
  }, [currentMeta]);

  const showShareFeedback = (msg) => {
    setShareToast(msg);
    setTimeout(() => setShareToast(''), 2500);
  };

  const handleShareCurrentRoute = async () => {
    const result = await shareRouteInfo(currentMeta);
    if (result.copied) {
      showShareFeedback('공유 문구 및 링크가 복사되었습니다.');
    }
  };

  const handleShareCustomUrl = async (arg1, arg2, arg3) => {
    const payload =
      typeof arg1 === 'string'
        ? {
            path: arg1,
            title: arg2 || currentMeta.title,
            text: arg3 || arg2 || currentMeta.shareText
          }
        : arg1 || {};
    const result = await shareRouteInfo({
      title: payload.title || currentMeta.title,
      shareText: payload.text || payload.title || currentMeta.shareText,
      sharePath: payload.path || '/'
    });
    if (result.copied) {
      showShareFeedback('공유 문구 및 링크가 복사되었습니다.');
    }
  };

  const handleShareSpecificMeeting = async (meeting, subView = null) => {
    if (!meeting) return;
    setActiveTab('meetings');
    setSelectedMeetingId(meeting.id);
    setSelectedMeetingSubView(subView);
    pushRouteUrl('meetings', {
      id: meeting.id,
      ...(subView ? { subView } : {})
    });

    const mtgMeta = buildRouteMeta({
      tab: 'meetings',
      meetingId: meeting.id,
      subView,
      meetings,
      members,
      communityConfig,
      currentUser: healingMember,
      isHealing78Member
    });
    syncDocumentMeta(mtgMeta);

    const result = await shareRouteInfo(mtgMeta);
    if (result.copied) {
      showShareFeedback('공유 문구 및 링크가 복사되었습니다.');
    }
  };

  const handleSharePrivateMeeting = async (meeting, subView = null) => {
    if (!meeting) return;
    const isSpaceMtg = Boolean(meeting.spaceId);
    const sp = isSpaceMtg
      ? allKnownSpaces.find((s) => s.id === meeting.spaceId) ||
        activeSingleSpace ||
        null
      : null;

    const mtgMeta = buildRouteMeta({
      tab: isSpaceMtg ? 'space' : 'private',
      spaceId: isSpaceMtg ? meeting.spaceId : null,
      spaceSubTab: isSpaceMtg ? 'meetings' : 'home',
      meetingId: meeting.id,
      subView,
      activeSpace: sp,
      activePrivateMeeting: meeting,
      currentUser: actorProfile,
      isHealing78Member
    });
    syncDocumentMeta(mtgMeta);

    const result = await shareRouteInfo(mtgMeta);
    if (result.copied) {
      showShareFeedback('공유 문구 및 링크가 복사되었습니다.');
    }
  };

  const handleOpenActivityTarget = (target) => {
    if (!target || typeof target !== 'object') return;
    const bumpMeetingIntent = (loungeTab = null, focusSection = null) => {
      setMeetingNavIntent((prev) => ({
        loungeTab,
        focusSection,
        nonce: (prev?.nonce || 0) + 1
      }));
    };

    if (target.kind === 'post' && target.postId) {
      setHomeFocusPostIntent({ postId: target.postId, nonce: Date.now() });
      if (
        activeTab === 'space' &&
        target.spaceId &&
        String(selectedSpaceId) === String(target.spaceId)
      ) {
        navigateToTab('space', {
          spaceId: target.spaceId,
          spaceSubTab: 'home'
        });
      } else {
        navigateToTab('home');
      }
      return;
    }

    if (target.kind === 'notice') {
      setHomeNoticeExpandNonce((n) => n + 1);
      navigateToTab('home');
      return;
    }

    if (target.kind === 'admin_requests') {
      navigateToTab('admin');
      return;
    }

    if (target.kind === 'space' && target.spaceId) {
      navigateToTab('space', {
        spaceId: target.spaceId,
        spaceSubTab: target.spaceSubTab || 'home'
      });
      return;
    }

    if (target.kind === 'album') {
      if (
        target.scopeKind === 'space' &&
        target.spaceId &&
        target.spaceId !== HEALING78_SPACE_ID
      ) {
        navigateToTab('space', {
          spaceId: target.spaceId,
          spaceSubTab: 'albums'
        });
      } else {
        navigateToTab('albums');
      }
      return;
    }

    if (target.kind === 'game') {
      if (target.roomId) {
        navigateToTab('games', { roomId: target.roomId });
      } else if (
        target.scopeKind === 'space' &&
        target.spaceId &&
        target.spaceId !== HEALING78_SPACE_ID
      ) {
        navigateToTab('space', {
          spaceId: target.spaceId,
          spaceSubTab: 'games'
        });
      } else {
        navigateToTab('ranking', { sub: 'games' });
      }
      return;
    }

    if (target.kind === 'member' && target.uid) {
      if (isHealing78Member) {
        navigateToTab('members', { uid: target.uid });
      }
      return;
    }

    if ((target.kind === 'meeting' || target.kind === 'lounge') && target.meetingId) {
      const isLounge = target.kind === 'lounge';
      const subView = isLounge ? 'lounge' : null;
      bumpMeetingIntent(
        isLounge ? target.loungeTab || 'chat' : null,
        !isLounge ? target.focusSection || null : null
      );

      if (
        target.scopeKind === 'healing78' ||
        target.spaceId === HEALING78_SPACE_ID
      ) {
        navigateToTab('meetings', {
          id: target.meetingId,
          ...(subView ? { subView } : {})
        });
      } else if (
        target.scopeKind === 'space' &&
        target.spaceId &&
        target.spaceId !== 'standalone'
      ) {
        navigateToTab('space', {
          spaceId: target.spaceId,
          spaceSubTab: 'meetings',
          id: target.meetingId,
          ...(subView ? { subView } : {})
        });
      } else {
        navigateToTab('private', {
          id: target.meetingId,
          ...(subView ? { subView } : {})
        });
      }
    }
  };

  const handleSwitchUser = (uid) => {
    if (uid === '__LOGOUT__') {
      logoutFromKakao();
      clearPendingInvite();
      setImpersonatedUid(null);
      setCurrentUserUid(null);
      saveCurrentUserUid(null);
      setGlobalUser(null);
      setMySpaces([]);
      setMyStandaloneMeetings([]);
      setSpacesBatchMeetings([]);
      setPosts([]);
      setDirectAlbums([]);
      setActivityEvents([]);
      setMyGameRooms([]);
      setHealingGameRooms([]);
      setSpaceGameRooms([]);
      setMyGameMatches([]);
      setHealingGameMatches([]);
      setSpaceGameMatches([]);
      return;
    }
    setCurrentUserUid(uid);
    saveCurrentUserUid(uid);
    const nextUser = members.find((m) => m.uid === uid);
    recordKakaoLogin(uid, nextUser?.realName || '');
    if (activeTab === 'admin' && (!nextUser || !isAdminRole(nextUser.role))) {
      navigateToTab('home');
    } else if (activeTab === 'login') {
      navigateToTab('home');
    }
  };

  const handleQuickAuthUser = async (savedUser) => {
    if (!savedUser?.uid) return;
    setCurrentUserUid(savedUser.uid);
    saveCurrentUserUid(savedUser.uid);
    setGlobalUser(savedUser);
    try {
      const isMember = await checkIsHealing78Member(savedUser.uid);
      setHealingMembershipStatus(isMember ? 'member' : 'non_member');
    } catch {
      // ignore check error
    }
  };

  const handleCompleteOnboarding = async (form, customUid) => {
    const newMember = await registerOnboardingMember(form, customUid);
    if (newMember?.uid) {
      recordKakaoLogin(newMember.uid, newMember.realName || '');
    }
    setCurrentUserUid(newMember.uid);
    saveCurrentUserUid(newMember.uid);
    if (activeTab === 'login') {
      navigateToTab('home');
    }
  };

  // Healing78 meeting & member handlers
  const handleAdminCreateMember = async (form) => {
    return await adminCreateMember(form);
  };

  const handleDeleteMember = async (targetUid) => {
    await deleteMember(targetUid, healingMember?.uid);
  };

  const handleReassignMemberUid = async (oldUid, newUid) => {
    await reassignMemberUid(oldUid, newUid);
  };

  const handleRecordLoungeVisitor = async (meetingId, uid) => {
    await recordLoungeVisitor(meetingId, uid);
  };

  const handleToggleApplyMeeting = async (meetingId) => {
    if (!healingMember) return;
    try {
      await toggleMeetingApplicant(meetingId, healingMember.uid);
    } catch (err) {
      showSyncError(err, '모임 신청 저장에 실패했습니다.');
    }
  };

  const resolveHealingActorName = (m) =>
    m ? formatMemberNickname(m) || m.realName || '회원' : '회원';

  const findNewlyFlaggedGoldenBellRounds = (prevRounds = [], nextRounds = []) => {
    const prevList = Array.isArray(prevRounds) ? prevRounds : [];
    const nextList = Array.isArray(nextRounds) ? nextRounds : [];
    const matched = [];
    nextList.forEach((round, idx) => {
      if (!round?.isGoldenBell) return;
      const prevMatch =
        (round.id
          ? prevList.find((p) => p?.id && String(p.id) === String(round.id))
          : null) || prevList[idx];
      if (!prevMatch?.isGoldenBell) {
        matched.push({ round, idx });
      }
    });
    return matched;
  };

  const buildHealingMeetingEventMeta = (mtg, extraUid = '') => {
    const isSecret = mtg?.visibility === 'secret';
    const allowedUids = isSecret
      ? Array.from(
          new Set(
            [
              extraUid,
              mtg?.hostUid,
              mtg?.treasurerUid,
              ...(Array.isArray(mtg?.allowedUids) ? mtg.allowedUids : []),
              ...(Array.isArray(mtg?.applicants) ? mtg.applicants : [])
            ].filter(Boolean)
          )
        )
      : [];
    return {
      spaceId: HEALING78_SPACE_ID,
      visibility: isSecret ? 'secret' : 'public',
      allowedUids
    };
  };

  const handleCreateMeeting = async (meetingInput) => {
    if (!healingMember) return null;
    try {
      const created = await createMeeting(healingMember.uid, meetingInput);
      if (created?.id) {
        const meta = buildHealingMeetingEventMeta(created, healingMember.uid);
        const whenPlace = [
          created.dateOnly || String(created.date || '').slice(0, 10),
          created.startTime || '',
          created.placeDetail || created.location || ''
        ]
          .filter(Boolean)
          .join(' · ');
        void logActivityEvent({
          ...meta,
          eventType: 'meeting_created',
          category: 'media',
          actorUid: healingMember.uid,
          actorName: resolveHealingActorName(healingMember),
          title: created.title || '새 모임',
          summary: whenPlace
            ? `${created.title || '새 모임'} (${whenPlace})`
            : `${created.title || '새 모임'} 일정을 등록했습니다.`,
          target: {
            kind: 'meeting',
            scopeKind: 'healing78',
            spaceId: HEALING78_SPACE_ID,
            meetingId: created.id
          }
        });
      }
      return created;
    } catch (err) {
      showSyncError(err, '모임 생성 저장에 실패했습니다.');
      return null;
    }
  };

  const handleSettleMeeting = async (
    meetingId,
    confirmedUids,
    overrideLocation = ''
  ) => {
    const prev = meetings.find((m) => String(m.id) === String(meetingId));
    try {
      await settleMeetingWithScores(
        meetingId,
        confirmedUids,
        members,
        meetings,
        overrideLocation
      );
      if (prev && healingMember) {
        const meta = buildHealingMeetingEventMeta(prev, healingMember.uid);
        const count = Array.isArray(confirmedUids) ? confirmedUids.length : 0;
        void logActivityEvent({
          ...meta,
          eventType: 'meeting_settled',
          category: 'media',
          actorUid: healingMember.uid,
          actorName: resolveHealingActorName(healingMember),
          title: prev.title || '모임',
          summary: `${prev.title || '모임'} 정산이 마감되었습니다 (${count}명 참석).`,
          target: {
            kind: 'lounge',
            scopeKind: 'healing78',
            spaceId: HEALING78_SPACE_ID,
            meetingId: prev.id,
            loungeTab: 'settlement'
          }
        });
        void ensureEventPost({
          spaceId: HEALING78_SPACE_ID,
          eventKey: `meeting_settled_${prev.id}`,
          postKind: 'meeting_settled',
          content: `${prev.title || '모임'} 정산이 마감되었습니다 (${count}명 참석). #정산마감`,
          hashtags: ['정산마감'],
          attachedMeeting: {
            id: prev.id,
            title: prev.title || '모임',
            dateOnly: prev.dateOnly || String(prev.date || '').slice(0, 10),
            scopeKind: 'healing78',
            spaceId: HEALING78_SPACE_ID
          }
        });
      }
    } catch (err) {
      showSyncError(err, '정산 결과 저장에 실패했습니다.');
    }
  };

  const handleRollbackMeeting = async (meetingId) => {
    try {
      await rollbackMeetingSettlement(meetingId, members, meetings);
    } catch (err) {
      showSyncError(err, '정산 롤백 저장에 실패했습니다.');
    }
  };

  const handleUpdateMeeting = async (meetingId, patch) => {
    const prev = meetings.find((m) => String(m.id) === String(meetingId));
    try {
      await updateMeetingDetails(meetingId, patch);
      if (prev && patch && healingMember) {
        const meta = buildHealingMeetingEventMeta(prev, healingMember.uid);
        if (patch.loungeStatus === 'approved' && prev.loungeStatus !== 'approved') {
          void logActivityEvent({
            ...meta,
            eventType: 'lounge_opened',
            category: 'media',
            actorUid: healingMember.uid,
            actorName: resolveHealingActorName(healingMember),
            title: prev.title || '모임',
            summary: `${prev.title || '모임'} 벙대기실이 열렸습니다.`,
            target: {
              kind: 'lounge',
              scopeKind: 'healing78',
              spaceId: HEALING78_SPACE_ID,
              meetingId: prev.id,
              loungeTab: 'chat'
            }
          });
        }
        if (Array.isArray(patch.rounds)) {
          const newBellRounds = findNewlyFlaggedGoldenBellRounds(
            prev.rounds,
            patch.rounds
          );
          newBellRounds.forEach(({ round, idx }) => {
            const donorMember = round.goldenBellUid
              ? members.find((m) => m.uid === round.goldenBellUid)
              : null;
            const donorUid =
              donorMember?.uid || round.goldenBellUid || healingMember.uid;
            const donorName = donorMember
              ? resolveHealingActorName(donorMember)
              : resolveHealingActorName(healingMember);
            const roundLabel = round.label || `${idx + 1}차`;
            void logActivityEvent({
              ...meta,
              eventType: 'golden_bell',
              category: 'media',
              actorUid: donorUid,
              actorName: donorName,
              title: prev.title || '모임',
              summary: `${donorName}님이 ${prev.title || '모임'} ${roundLabel} 골든벨을 울렸습니다!`,
              target: {
                kind: 'lounge',
                scopeKind: 'healing78',
                spaceId: HEALING78_SPACE_ID,
                meetingId: prev.id,
                loungeTab: 'settlement'
              }
            });
            void ensureEventPost({
              spaceId: HEALING78_SPACE_ID,
              eventKey: `golden_bell_${prev.id}_${round.id || idx}`,
              postKind: 'golden_bell',
              content: `${donorName}님이 ${prev.title || '모임'} ${roundLabel} 골든벨을 울렸습니다! #골든벨`,
              hashtags: ['골든벨'],
              attachedMeeting: {
                id: prev.id,
                title: prev.title || '모임',
                dateOnly: prev.dateOnly || String(prev.date || '').slice(0, 10),
                scopeKind: 'healing78',
                spaceId: HEALING78_SPACE_ID
              }
            });
          });
        }
      }
    } catch (err) {
      showSyncError(err, '모임 정보 저장에 실패했습니다.');
    }
  };

  const handleAdminSaveMeeting = async (meetingInput) => {
    try {
      return await adminSaveFullMeeting(meetingInput);
    } catch (err) {
      showSyncError(err, '모임 저장에 실패했습니다.');
      return null;
    }
  };

  const handleDeleteMeeting = async (meetingId) => {
    try {
      await deleteMeeting(meetingId);
      handleSelectMeetingId(null);
    } catch (err) {
      showSyncError(err, '모임 삭제에 실패했습니다.');
    }
  };

  const handleUpdateProfile = async (updatedFields) => {
    if (!healingMember) return;
    const prev = healingMember;
    await updateMemberProfile(healingMember.uid, updatedFields);
    if (!updatedFields || typeof updatedFields !== 'object') return;

    const beforeNick = formatMemberNickname(prev);
    const nextMember = { ...prev, ...updatedFields };
    const afterNick = formatMemberNickname(nextMember);
    if (
      beforeNick &&
      afterNick &&
      beforeNick !== afterNick &&
      (updatedFields.realName !== undefined ||
        updatedFields.city !== undefined ||
        updatedFields.homeCity !== undefined ||
        updatedFields.maritalStatus !== undefined ||
        updatedFields.gender !== undefined)
    ) {
      void logActivityEvent({
        spaceId: HEALING78_SPACE_ID,
        visibility: 'public',
        eventType: 'profile_updated',
        category: 'games',
        actorUid: prev.uid,
        actorName: afterNick,
        title: afterNick,
        summary: `${beforeNick} → ${afterNick} 님으로 프로필이 변경되었습니다.`,
        target: {
          kind: 'member',
          scopeKind: 'healing78',
          spaceId: HEALING78_SPACE_ID,
          uid: prev.uid
        }
      });
    }

    if (Array.isArray(updatedFields.unlockedAlbums)) {
      const prevUnlocked = new Set(
        Array.isArray(prev.unlockedAlbums) ? prev.unlockedAlbums.map(String) : []
      );
      const newlyUnlocked = updatedFields.unlockedAlbums
        .map(String)
        .filter((id) => !prevUnlocked.has(id));
      newlyUnlocked.forEach((mtgId) => {
        const unlockedMtg = meetings.find((m) => String(m.id) === mtgId);
        if (!unlockedMtg) return;
        const meta = buildHealingMeetingEventMeta(unlockedMtg, prev.uid);
        const actorName = afterNick || resolveHealingActorName(prev);
        void logActivityEvent({
          ...meta,
          eventType: 'album_unlocked',
          category: 'media',
          actorUid: prev.uid,
          actorName,
          title: unlockedMtg.title || '모임 앨범',
          summary: `${actorName}님이 ${unlockedMtg.title || '모임'} 랜덤박스를 해제했습니다.`,
          target: {
            kind: 'lounge',
            scopeKind: 'healing78',
            spaceId: HEALING78_SPACE_ID,
            meetingId: unlockedMtg.id,
            loungeTab: 'album'
          }
        });
      });
    }
  };

  const handleAdminUpdateMember = async (targetUid, patch) => {
    const prev = members.find((m) => m.uid === targetUid);
    await adminUpdateMember(targetUid, patch);
    if (!prev || !patch || prev.isSimulation) return;

    const nextMember = { ...prev, ...patch };
    const beforeNick = formatMemberNickname(prev);
    const afterNick = formatMemberNickname(nextMember);

    if (
      patch.role &&
      prev.role &&
      patch.role !== prev.role &&
      ['Leader', 'Deputy', 'Regular', 'Member'].includes(patch.role)
    ) {
      const prevLabel = ROLE_META?.[prev.role]?.label || prev.role;
      const nextLabel = ROLE_META?.[patch.role]?.label || patch.role;
      const actorName = afterNick || resolveHealingActorName(nextMember);
      void logActivityEvent({
        spaceId: HEALING78_SPACE_ID,
        visibility: 'public',
        eventType: 'member_role_changed',
        category: 'games',
        actorUid: targetUid,
        actorName,
        title: `${actorName} · ${nextLabel}`,
        summary: `${actorName}님이 ${prevLabel}에서 ${nextLabel}(으)로 변경되었습니다.`,
        target: {
          kind: 'member',
          scopeKind: 'healing78',
          spaceId: HEALING78_SPACE_ID,
          uid: targetUid
        }
      });
      void ensureEventPost({
        spaceId: HEALING78_SPACE_ID,
        eventKey: `member_role_${targetUid}_${patch.role}_${new Date().toISOString().slice(0, 10)}`,
        postKind: 'member_role_changed',
        content: `${actorName}님이 ${prevLabel}에서 ${nextLabel}(으)로 변경되었습니다. #역할변경`,
        hashtags: ['역할변경']
      });
    }

    if (
      beforeNick &&
      afterNick &&
      beforeNick !== afterNick &&
      (patch.realName !== undefined ||
        patch.city !== undefined ||
        patch.homeCity !== undefined ||
        patch.maritalStatus !== undefined ||
        patch.gender !== undefined)
    ) {
      void logActivityEvent({
        spaceId: HEALING78_SPACE_ID,
        visibility: 'public',
        eventType: 'profile_updated',
        category: 'games',
        actorUid: targetUid,
        actorName: afterNick,
        title: afterNick,
        summary: `${beforeNick} → ${afterNick} 님으로 프로필이 변경되었습니다.`,
        target: {
          kind: 'member',
          scopeKind: 'healing78',
          spaceId: HEALING78_SPACE_ID,
          uid: targetUid
        }
      });
    }
  };

  const handleAdminAdjustEventScore = async (targetUid, delta, reason) => {
    await adminAdjustEventScore(targetUid, delta, reason, members);
  };

  const handleAdminUpdateConfig = async (nextConfig) => {
    const prevNotices = Array.isArray(communityConfig?.notices)
      ? communityConfig.notices
      : [];
    const prevIds = new Set(prevNotices.map((n) => String(n?.id || '')));
    await updateCommunityConfig(nextConfig);
    if (!healingMember || !Array.isArray(nextConfig?.notices)) return;
    const added = nextConfig.notices.filter(
      (n) => n?.id && !prevIds.has(String(n.id))
    );
    if (added.length > 0) {
      const latest = added[0];
      void logActivityEvent({
        spaceId: HEALING78_SPACE_ID,
        visibility: 'public',
        eventType: 'notice_created',
        category: 'games',
        actorUid: healingMember.uid,
        actorName: resolveHealingActorName(healingMember),
        title: latest.title || '새 공지',
        summary: `[공지] ${latest.title || '새 공지가 등록되었습니다.'}`,
        target: {
          kind: 'notice',
          scopeKind: 'healing78',
          spaceId: HEALING78_SPACE_ID,
          noticeId: latest.id
        }
      });
      void ensureEventPost({
        spaceId: HEALING78_SPACE_ID,
        eventKey: `notice_${latest.id}`,
        postKind: 'notice_created',
        content: `[공지] ${latest.title || '새 공지'}${latest.body ? `\n${latest.body}` : ''} #공지`,
        hashtags: ['공지']
      });
    }
  };

  const handleApproveAccountLink = async (applicantUid, sourceUid) => {
    await approveAccountLinkRequest(applicantUid, sourceUid);
  };

  const handleApproveSubPhone = async (applicantUid, primaryUid, subName) => {
    await approveSubPhoneRequest(applicantUid, primaryUid, subName);
  };

  const handleDisconnectSubPhone = async (primaryUid, subUid) => {
    await disconnectSubPhone(primaryUid, subUid);
  };

  const handleRejectAccountLink = async (applicantUid, reason) => {
    await rejectAccountLinkRequest(applicantUid, reason);
  };

  const handleAdminApproveNewMember = async (targetUid) => {
    const target = members.find((m) => m.uid === targetUid);
    await adminApproveNewMember(targetUid);
    if (target && !target.isSimulation) {
      const targetName = resolveHealingActorName(target);
      void logActivityEvent({
        spaceId: HEALING78_SPACE_ID,
        visibility: 'public',
        eventType: 'member_approved',
        category: 'games',
        actorUid: targetUid,
        actorName: targetName,
        title: `${targetName} · 신규 가입`,
        summary: `${targetName}님이 힐링78 새 식구로 합류했습니다!`,
        target: {
          kind: 'member',
          scopeKind: 'healing78',
          spaceId: HEALING78_SPACE_ID,
          uid: targetUid
        }
      });
      void ensureEventPost({
        spaceId: HEALING78_SPACE_ID,
        eventKey: `member_approved_${targetUid}`,
        postKind: 'member_approved',
        content: `${targetName}님이 힐링78 새 식구로 합류했습니다! #신규가입`,
        hashtags: ['신규가입']
      });
    }
  };

  const handleAdminRejectNewMember = async (targetUid, reason) => {
    await adminRejectNewMember(targetUid, reason);
  };

  const handleResetDemoData = () => {
    resetToInitialDemoData();
    setCurrentUserUid('kakao:1001');
    navigateToTab('home');
  };

  // Multi-space & standalone private meeting handlers
  const buildPrivateMeetingEventMeta = (pm, extraUid = '') => {
    const isSpaceMtg = pm?.scopeType === 'space' || (pm?.scopeType !== 'standalone' && Boolean(pm?.spaceId));
    const scopeKind = isSpaceMtg ? 'space' : 'standalone';
    const spaceId = isSpaceMtg ? String(pm.spaceId) : 'standalone';
    const allowedUids = isSpaceMtg
      ? []
      : Array.from(
          new Set(
            [
              extraUid,
              pm?.hostUid,
              pm?.treasurerUid,
              ...(Array.isArray(pm?.allowedUids) ? pm.allowedUids : []),
              ...(Array.isArray(pm?.applicants) ? pm.applicants : [])
            ].filter(Boolean)
          )
        );
    return {
      isSpaceMtg,
      scopeKind,
      spaceId,
      visibility: isSpaceMtg ? 'public' : 'secret',
      allowedUids
    };
  };

  const handleOpenBirthdayPost = async (entry) => {
    if (!entry?.member?.uid || !entry?.birthdayYear) return;
    try {
      const post = await ensureBirthdayPost({
        member: entry.member,
        birthdayYear: entry.birthdayYear,
        solarDateOnly: entry.solarDateOnly,
        lunarLabel: entry.lunarLabel
      });
      if (post?.id) {
        setHomeFocusPostIntent({ postId: post.id, nonce: Date.now() });
        navigateToTab('home');
      }
    } catch (err) {
      showSyncError(err, '생일 축하 게시글을 여는 데 실패했습니다.');
    }
  };

  const handleCreateSpace = async ({
    name,
    description = '',
    settings = {},
    visibility = 'private',
    joinPolicy = 'open',
    category = 'social'
  }) => {
    if (!actorProfile?.uid) {
      navigateToTab('my');
      return null;
    }
    try {
      const created = await createSpace(actorProfile, {
        name,
        description,
        settings,
        visibility,
        joinPolicy,
        category
      });
      if (created?.id) {
        const actorName = actorProfile.displayName || actorProfile.realName || '방장';
        void logActivityEvent({
          spaceId: created.id,
          visibility: 'public',
          eventType: 'space_member_joined',
          category: 'games',
          actorUid: actorProfile.uid,
          actorName,
          title: created.name || '새 모임',
          summary: `${created.name || '새 모임'}이 개설되었습니다.`,
          target: {
            kind: 'space',
            scopeKind: 'space',
            spaceId: created.id,
            spaceSubTab: 'home'
          }
        });
      }
      return created;
    } catch (err) {
      showSyncError(err, '모임 생성에 실패했습니다.');
      throw err;
    }
  };

  const handleJoinPublicSpace = async (spaceId) => {
    if (!actorProfile?.uid) {
      navigateToTab('my');
      return null;
    }
    try {
      const result = await joinPublicSpace(spaceId, actorProfile);
      const joinedSpace = result?.space;
      if (result?.joinedNow && joinedSpace?.id) {
        const actorName = actorProfile.displayName || actorProfile.realName || '멤버';
        void logActivityEvent({
          spaceId: joinedSpace.id,
          visibility: 'public',
          eventType: 'space_member_joined',
          category: 'games',
          actorUid: actorProfile.uid,
          actorName,
          title: joinedSpace.name || '모임',
          summary: `${actorName}님이 ${joinedSpace.name || '모임'}에 합류했습니다.`,
          target: {
            kind: 'space',
            scopeKind: 'space',
            spaceId: joinedSpace.id,
            spaceSubTab: 'friends'
          }
        });
      }
      navigateToTab('space', { spaceId, spaceSubTab: 'home' });
      return result;
    } catch (err) {
      showSyncError(err, '모임 가입에 실패했습니다.');
      throw err;
    }
  };

  const handleRequestJoinSpace = async (spaceId, message = '') => {
    if (!actorProfile?.uid) {
      navigateToTab('my');
      return null;
    }
    try {
      const res = await requestJoinPublicSpace(spaceId, actorProfile, message);
      if (res?.status === 'member') {
        navigateToTab('space', { spaceId, spaceSubTab: 'home' });
      }
      return res;
    } catch (err) {
      showSyncError(err, '가입 신청에 실패했습니다.');
      throw err;
    }
  };

  const handleCancelJoinRequest = async (spaceId) => {
    if (!canonicalUid) return null;
    try {
      return await cancelSpaceJoinRequest(spaceId, canonicalUid);
    } catch (err) {
      showSyncError(err, '가입 신청 취소에 실패했습니다.');
      throw err;
    }
  };

  const handleCreateStandaloneMeeting = async (input) => {
    if (!actorProfile?.uid) {
      navigateToTab('my');
      return null;
    }
    try {
      const created = await createPrivateMeeting(actorProfile, {
        ...input,
        spaceId: null
      });
      if (created?.id) {
        const meta = buildPrivateMeetingEventMeta(created, actorProfile.uid);
        const actorName = actorProfile.displayName || actorProfile.realName || '모임장';
        const whenPlace = [
          created.dateOnly || String(created.date || '').slice(0, 10),
          created.startTime || '',
          created.placeDetail || created.location || ''
        ]
          .filter(Boolean)
          .join(' · ');
        void logActivityEvent({
          spaceId: 'standalone',
          visibility: 'secret',
          allowedUids: meta.allowedUids,
          eventType: 'meeting_created',
          category: 'media',
          actorUid: actorProfile.uid,
          actorName,
          title: created.title || '새 모임',
          summary: whenPlace
            ? `${created.title || '새 모임'} (${whenPlace})`
            : `${created.title || '새 모임'} 일정을 등록했습니다.`,
          target: {
            kind: 'meeting',
            scopeKind: 'standalone',
            spaceId: 'standalone',
            meetingId: created.id
          }
        });
      }
      return created;
    } catch (err) {
      showSyncError(err, '모임 생성에 실패했습니다.');
      throw err;
    }
  };

  const handleCreateSpaceMeeting = async (input) => {
    if (!actorProfile?.uid) {
      navigateToTab('my');
      return null;
    }
    try {
      const created = await createPrivateMeeting(actorProfile, input);
      const evSpaceId = created?.spaceId || input?.spaceId;
      if (created?.id && evSpaceId) {
        const actorName = actorProfile.displayName || actorProfile.realName || '모임장';
        const whenPlace = [
          created.dateOnly || String(created.date || '').slice(0, 10),
          created.startTime || '',
          created.placeDetail || created.location || ''
        ]
          .filter(Boolean)
          .join(' · ');
        void logActivityEvent({
          spaceId: String(evSpaceId),
          visibility: 'public',
          eventType: 'meeting_created',
          category: 'media',
          actorUid: actorProfile.uid,
          actorName,
          title: created.title || '새 모임',
          summary: whenPlace
            ? `${created.title || '새 모임'} (${whenPlace})`
            : `${created.title || '새 모임'} 일정을 등록했습니다.`,
          target: {
            kind: 'meeting',
            scopeKind: 'space',
            spaceId: String(evSpaceId),
            meetingId: created.id
          }
        });
      }
      return created;
    } catch (err) {
      showSyncError(err, '일정 등록에 실패했습니다.');
      throw err;
    }
  };

  const handleUpdatePrivateMeeting = async (meetingId, patch) => {
    const prev = allPrivateMeetings.find((m) => String(m.id) === String(meetingId));
    try {
      const updated = await updatePrivateMeeting(meetingId, patch);
      if (prev && Array.isArray(patch?.rounds) && actorProfile?.uid) {
        const meta = buildPrivateMeetingEventMeta(prev, actorProfile.uid);
        const newBellRounds = findNewlyFlaggedGoldenBellRounds(
          prev.rounds,
          patch.rounds
        );
        newBellRounds.forEach(({ round, idx }) => {
          const donorUid = round.goldenBellUid || actorProfile.uid;
          const donorName =
            prev.participantProfiles?.[donorUid]?.displayName ||
            actorProfile.displayName ||
            '참석자';
          const roundLabel = round.label || `${idx + 1}차`;
          void logActivityEvent({
            spaceId: meta.spaceId,
            visibility: meta.visibility,
            allowedUids: meta.allowedUids,
            eventType: 'golden_bell',
            category: 'media',
            actorUid: donorUid,
            actorName: donorName,
            title: prev.title || '모임',
            summary: `${donorName}님이 ${prev.title || '모임'} ${roundLabel} 골든벨을 울렸습니다!`,
            target: {
              kind: 'lounge',
              scopeKind: meta.scopeKind,
              spaceId: meta.spaceId,
              meetingId: prev.id,
              loungeTab: 'settlement'
            }
          });
        });
      }
      return updated;
    } catch (err) {
      showSyncError(err, '모임 정보 저장에 실패했습니다.');
      throw err;
    }
  };

  const handleDeletePrivateMeeting = async (meetingId) => {
    try {
      await deletePrivateMeeting(meetingId);
    } catch (err) {
      showSyncError(err, '모임 삭제에 실패했습니다.');
      throw err;
    }
  };

  const handleTogglePrivateApplicant = async (meetingId, uidParam) => {
    const targetUid = uidParam || canonicalUid;
    if (!targetUid) return null;
    try {
      return await togglePrivateMeetingApplicant(
        meetingId,
        targetUid,
        actorProfile
      );
    } catch (err) {
      showSyncError(err, '모임 참석 상태 변경에 실패했습니다.');
      return null;
    }
  };

  const handleRecordPrivateLoungeVisitor = async (meetingId, uidParam) => {
    await recordPrivateLoungeVisitor(meetingId, uidParam || canonicalUid);
  };

  const handleSettlePrivateMeeting = async (meetingId, confirmedUids) => {
    const prev = allPrivateMeetings.find((m) => String(m.id) === String(meetingId));
    try {
      const settled = await settlePrivateMeeting(meetingId, confirmedUids);
      if (prev && actorProfile?.uid) {
        const meta = buildPrivateMeetingEventMeta(prev, actorProfile.uid);
        const count = Array.isArray(confirmedUids) ? confirmedUids.length : 0;
        const actorName =
          prev.participantProfiles?.[actorProfile.uid]?.displayName ||
          actorProfile.displayName ||
          actorProfile.realName ||
          '모임장';
        void logActivityEvent({
          spaceId: meta.spaceId,
          visibility: meta.visibility,
          allowedUids: meta.allowedUids,
          eventType: 'meeting_settled',
          category: 'media',
          actorUid: actorProfile.uid,
          actorName,
          title: prev.title || '모임',
          summary: `${prev.title || '모임'} 정산이 마감되었습니다 (${count}명 참석).`,
          target: {
            kind: 'lounge',
            scopeKind: meta.scopeKind,
            spaceId: meta.spaceId,
            meetingId: prev.id,
            loungeTab: 'settlement'
          }
        });
      }
      return settled;
    } catch (err) {
      showSyncError(err, '모임 정산에 실패했습니다.');
      throw err;
    }
  };

  const handleReopenPrivateMeeting = async (meetingId) => {
    try {
      return await reopenPrivateMeeting(meetingId);
    } catch (err) {
      showSyncError(err, '모임 재오픈에 실패했습니다.');
      throw err;
    }
  };

  const handleRegeneratePrivateInviteToken = async (meetingId) => {
    try {
      return await regeneratePrivateMeetingInviteToken(meetingId);
    } catch (err) {
      showSyncError(err, '초대 링크 재발급에 실패했습니다.');
      throw err;
    }
  };

  const handleRegenerateSecretInviteToken = async (meetingId) => {
    try {
      return await regenerateSecretMeetingToken(meetingId);
    } catch (err) {
      showSyncError(err, '비밀 모임 초대 링크 재발급에 실패했습니다.');
      throw err;
    }
  };

  // Feed handlers
  const handleCreatePost = async (payload = {}) => {
    if (!canonicalUid) throw new Error('로그인이 필요합니다.');
    try {
      return await createPost({
        ...payload,
        authorUid: payload.authorUid || canonicalUid,
        authorName:
          payload.authorName || actorProfile?.displayName || '회원'
      });
    } catch (err) {
      showSyncError(err, '게시글 등록에 실패했습니다.');
      throw err;
    }
  };

  const handleDeletePost = async (postId) => {
    try {
      await deletePost(postId);
    } catch (err) {
      showSyncError(err, '게시글 삭제에 실패했습니다.');
    }
  };

  const handleDeleteActivityEvent = async (eventId) => {
    try {
      await deleteActivityEvent(eventId);
    } catch (err) {
      showSyncError(err, '활동 기록 삭제에 실패했습니다.');
    }
  };

  const handleTogglePostLike = async (postId) => {
    if (!canonicalUid) return;
    try {
      await togglePostLike(postId, canonicalUid);
    } catch (err) {
      showSyncError(err, '좋아요 반영에 실패했습니다.');
    }
  };

  const handleTogglePostPin = async (postId, isPinned) => {
    try {
      await togglePostPin(postId, isPinned);
    } catch (err) {
      showSyncError(err, '고정 설정에 실패했습니다.');
    }
  };

  const handleAddPostReply = async (postId, replyPayload = {}) => {
    if (!canonicalUid) throw new Error('로그인이 필요합니다.');
    try {
      return await addPostReply(postId, {
        ...replyPayload,
        authorUid: replyPayload.authorUid || canonicalUid,
        authorName:
          replyPayload.authorName || actorProfile?.displayName || '회원'
      });
    } catch (err) {
      showSyncError(err, '답글 등록에 실패했습니다.');
      throw err;
    }
  };

  const handleDeletePostReply = async (postId, replyId) => {
    try {
      await deletePostReply(postId, replyId);
    } catch (err) {
      showSyncError(err, '답글 삭제에 실패했습니다.');
    }
  };

  const handleToggleReplyLike = async (postId, replyId) => {
    if (!canonicalUid) return;
    try {
      await toggleReplyLike(postId, replyId, canonicalUid);
    } catch (err) {
      showSyncError(err, '좋아요 반영에 실패했습니다.');
    }
  };

  // Game handlers
  const handleCreateGameRoom = async ({
    gameId,
    spaceId,
    meetingId = null,
    title,
    mode = 'solo',
    teamCount = 2,
    initialPlayers = []
  }) => {
    if (!actorProfile?.uid) {
      navigateToTab('my');
      return null;
    }
    const targetSpaceId =
      spaceId ||
      (activeTab === 'space' && selectedSpaceId
        ? selectedSpaceId
        : isHealing78Member
          ? HEALING78_SPACE_ID
          : 'standalone');
    try {
      return await createGameRoom({
        gameId,
        spaceId: targetSpaceId,
        meetingId,
        title,
        hostUser: actorProfile,
        mode,
        teamCount,
        initialPlayers
      });
    } catch (err) {
      showSyncError(err, '게임방 생성에 실패했습니다.');
      throw err;
    }
  };

  const handleDeleteGameRoom = async (roomId) => {
    try {
      await deleteGameRoom(roomId);
      if (activeTab === 'games' && String(selectedRoomId) === String(roomId)) {
        const spId = activeSingleGameRoom?.spaceId;
        if (spId && spId !== HEALING78_SPACE_ID && mySpaceIds.includes(spId)) {
          navigateToTab('space', { spaceId: spId, spaceSubTab: 'games' });
        } else {
          navigateToTab('ranking', { sub: 'games' });
        }
      }
    } catch (err) {
      showSyncError(err, '게임방 삭제에 실패했습니다.');
    }
  };

  const handleOpenMeetingGameRoom = async (mtg, kindOrRoom = null) => {
    if (
      kindOrRoom &&
      typeof kindOrRoom === 'object' &&
      kindOrRoom.id
    ) {
      navigateToTab('games', { roomId: kindOrRoom.id });
      return kindOrRoom;
    }
    if (!mtg?.id || !actorProfile?.uid) return null;

    const kind =
      typeof kindOrRoom === 'string'
        ? kindOrRoom
        : mtg.scopeType === 'space'
          ? 'space'
          : mtg.scopeType === 'standalone'
            ? 'standalone'
            : 'healing78';

    const attendeeUids = new Set();
    if (mtg.hostUid) attendeeUids.add(String(mtg.hostUid));
    if (mtg.treasurerUid) attendeeUids.add(String(mtg.treasurerUid));
    (mtg.applicants || []).forEach((u) => u && attendeeUids.add(String(u)));
    (mtg.loungeVisitors || []).forEach((u) => u && attendeeUids.add(String(u)));
    (mtg.confirmedParticipants || []).forEach(
      (u) => u && attendeeUids.add(String(u))
    );
    (mtg.rounds || []).forEach((r) => {
      (r?.participants || []).forEach((u) => u && attendeeUids.add(String(u)));
    });

    const targetSpace =
      kind === 'space' && mtg.spaceId
        ? allKnownSpaces.find((s) => s.id === mtg.spaceId) ||
          activeSingleSpace ||
          null
        : null;
    const scopedPool =
      kind === 'healing78'
        ? members
        : buildScopedMembersList(mtg, targetSpace, actorProfile);

    const initialPlayers = Array.from(attendeeUids).map((uid) => {
      const profile =
        scopedPool.find(
          (m) =>
            m?.uid === uid || (Array.isArray(m?.subUids) && m.subUids.includes(uid))
        ) ||
        (uid === actorProfile.uid ? actorProfile : { uid });
      const formatted = formatScopedUserName(
        profile,
        kind === 'healing78' ? 'healing78' : 'space'
      );
      return {
        uid,
        displayName: formatted || '참석자',
        isGuest: false
      };
    });

    const targetSpaceId =
      kind === 'healing78'
        ? HEALING78_SPACE_ID
        : mtg.spaceId || 'standalone';

    try {
      const created = await createGameRoom({
        gameId: 'universal-scoreboard',
        spaceId: targetSpaceId,
        meetingId: mtg.id,
        title: `${mtg.title || '모임'} 게임방`,
        hostUser: actorProfile,
        mode: 'solo',
        initialPlayers
      });
      navigateToTab('games', { roomId: created.id });
      return created;
    } catch (err) {
      showSyncError(err, '모임 게임방 생성에 실패했습니다.');
      return null;
    }
  };

  const handleShareGameResultToMeeting = async (room, resultParam = null) => {
    const targetMeetingId = room?.meetingId;
    if (!targetMeetingId || !actorProfile?.uid) return;

    const summaryText =
      resultParam?.summaryText ||
      room?.result?.summaryText ||
      `${room?.title || '게임'} 결과가 기록되었습니다.`;

    const chatEntry = {
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      senderUid: actorProfile.uid,
      senderName: actorProfile.displayName || '플레이어',
      text: `[게임 결과] ${room?.title || '게임'}\n${summaryText}`,
      imageUrl: '',
      thumbUrl: '',
      createdAt: new Date().toISOString()
    };

    const healingTarget = meetings.find(
      (m) => String(m.id) === String(targetMeetingId)
    );
    if (healingTarget) {
      await updateMeetingDetails(targetMeetingId, {
        chatMessages: [...(healingTarget.chatMessages || []), chatEntry]
      });
      navigateToTab('meetings', { id: targetMeetingId, subView: 'lounge' });
      return;
    }

    const privateTarget = allPrivateMeetings.find(
      (m) => String(m.id) === String(targetMeetingId)
    );
    if (privateTarget) {
      await updatePrivateMeeting(targetMeetingId, {
        chatMessages: [...(privateTarget.chatMessages || []), chatEntry]
      });
      if (privateTarget.spaceId) {
        navigateToTab('space', {
          spaceId: privateTarget.spaceId,
          spaceSubTab: 'meetings',
          id: targetMeetingId,
          subView: 'lounge'
        });
      } else {
        navigateToTab('private', { id: targetMeetingId, subView: 'lounge' });
      }
    }
  };

  // Context switching helpers for AppLayout
  const scopeContext =
    activeTab === 'space'
      ? 'space'
      : !isHealing78Member ||
          isHubMode ||
          ['my', 'private', 'games'].includes(activeTab)
        ? 'hub'
        : 'healing78';

  const handleSelectSpaceContext = (target) => {
    if (!target?.kind) return;
    if (target.kind === 'healing78') {
      setIsHubMode(false);
      navigateToTab('home');
    } else if (target.kind === 'my') {
      setIsHubMode(true);
      navigateToTab('my');
    } else if (target.kind === 'space' && target.spaceId) {
      setIsHubMode(false);
      navigateToTab('space', { spaceId: target.spaceId, spaceSubTab: 'home' });
    }
  };

  const handleSpaceTabChange = (nextSubTab) => {
    if (nextSubTab === 'login') {
      navigateToTab('login');
      return;
    }
    navigateToTab('space', {
      spaceId: selectedSpaceId,
      spaceSubTab: nextSubTab
    });
  };

  const handleLayoutTabChange = (nextId) => {
    if (scopeContext === 'space') {
      handleSpaceTabChange(nextId);
      return;
    }
    navigateToTab(nextId);
  };

  const handleOpenMentionsInbox = () => {
    setOpenMentionsNonce((n) => n + 1);
    navigateToTab('home');
  };

  const handleSubmitNewSpaceModal = async (e) => {
    e.preventDefault();
    const cleanName = newSpaceForm.name.trim();
    if (!cleanName) {
      setNewSpaceError('공간 이름을 입력해 주세요.');
      return;
    }
    setNewSpaceSubmitting(true);
    setNewSpaceError('');
    try {
      const created = await handleCreateSpace({
        name: cleanName,
        description: newSpaceForm.description.trim()
      });
      if (created?.id) {
        setShowNewSpaceCreator(false);
        setNewSpaceForm({ name: '', description: '' });
        navigateToTab('space', { spaceId: created.id, spaceSubTab: 'home' });
      }
    } catch (err) {
      setNewSpaceError(err?.message || '공간 생성에 실패했습니다.');
    } finally {
      setNewSpaceSubmitting(false);
    }
  };

  const spaceScopedPosts = useMemo(() => {
    if (!selectedSpaceId) return [];
    return posts.filter((p) => p && String(p.spaceId) === String(selectedSpaceId));
  }, [posts, selectedSpaceId]);

  const spaceScopedDirectAlbums = useMemo(() => {
    if (!selectedSpaceId) return [];
    return directAlbums.filter(
      (a) => a && String(a.spaceId) === String(selectedSpaceId)
    );
  }, [directAlbums, selectedSpaceId]);

  const spaceScopedActivityEvents = useMemo(() => {
    if (!selectedSpaceId) return [];
    return activityEvents.filter(
      (ev) => ev && String(ev.spaceId) === String(selectedSpaceId)
    );
  }, [activityEvents, selectedSpaceId]);

  const renderBeforeLoginView = () => (
    <LoginOnboardingPage
      activeTab={activeTab}
      headerSummary={currentMeta.headerSummary}
      members={members}
      isSimulation={isOnboardingSimulation}
      onExitSimulation={() => setIsOnboardingSimulation(false)}
      onSelectExistingMember={(uid) => {
        setIsOnboardingSimulation(false);
        setCurrentUserUid(uid);
        saveCurrentUserUid(uid);
        const targetMember = members.find((m) => m.uid === uid);
        recordKakaoLogin(uid, targetMember?.realName || '');
        if (activeTab === 'login') {
          navigateToTab('home');
        }
      }}
      onCompleteOnboarding={async (form, customUid) => {
        setIsOnboardingSimulation(false);
        await handleCompleteOnboarding(form, customUid);
      }}
      onNavigateTab={navigateToTab}
    />
  );

  const isHydratingAuth = Boolean(
    effectiveUid &&
      !actorProfile &&
      !healingMember &&
      (healingMembershipStatus === 'unknown' ||
        (shouldSubscribeHealing78 && !communityDataLoaded) ||
        (canonicalUid && !globalUserLoaded))
  );

  const renderPageBody = () => {
    if (isOnboardingSimulation) {
      return renderBeforeLoginView();
    }

    if (isApprovalBlocked) {
      return (
        <PendingApprovalPage
          currentUser={healingMember}
          communityConfig={communityConfig}
          onLogout={() => handleSwitchUser('__LOGOUT__')}
          onNavigateMyHub={() => navigateToTab('my')}
        />
      );
    }

    if (activeTab === 'nickname') {
      return (
        <NicknamePage
          currentUser={healingMember}
          members={members}
          communityConfig={communityConfig}
          onAdminUpdateConfig={handleAdminUpdateConfig}
          onNavigateTab={navigateToTab}
          onSharePage={handleShareCurrentRoute}
        />
      );
    }

    if (isHydratingAuth) {
      return (
        <div className="list-container">
          <section
            className="list-section"
            style={{ textAlign: 'center', padding: '32px 16px' }}
          >
            <p className="muted-text">계정 정보를 불러오는 중...</p>
          </section>
        </div>
      );
    }

    if (activeTab === 'space') {
      if (selectedSpaceSubTab === 'join') {
        return (
          <SpaceInviteJoinPage
            spaceId={selectedSpaceId}
            inviteToken={activeInviteToken}
            space={activeSingleSpace}
            loadingSpace={loadingActiveSpace}
            authUid={canonicalUid}
            globalUser={actorProfile}
            onAuthComplete={handleQuickAuthUser}
            onJoinedSpace={(spId) => {
              clearPendingInvite();
              navigateToTab('space', {
                spaceId: spId || selectedSpaceId,
                spaceSubTab: 'home'
              });
            }}
            onNavigateMyHub={() => navigateToTab('my')}
          />
        );
      }

      const resolvedActiveSpace =
        activeSingleSpace && String(activeSingleSpace.id) === String(selectedSpaceId)
          ? activeSingleSpace
          : mySpaces.find((s) => s && String(s.id) === String(selectedSpaceId)) ||
            otherManagedSpaces.find(
              (s) => s && String(s.id) === String(selectedSpaceId)
            ) ||
            null;

      if (loadingActiveSpace && !resolvedActiveSpace) {
        return (
          <div className="list-container">
            <section
              className="list-section"
              style={{ textAlign: 'center', padding: '32px 16px' }}
            >
              <p className="muted-text">공간을 불러오는 중...</p>
            </section>
          </div>
        );
      }

      if (!canonicalUid || !actorProfile) {
        return (
          <QuickAuthOnboardingPage
            inviteInfo={
              selectedSpaceId
                ? {
                    kind: 'space',
                    id: selectedSpaceId,
                    token: activeInviteToken,
                    title: resolvedActiveSpace?.name || '모임 공간'
                  }
                : null
            }
            pendingKakaoUser={
              effectiveUid ? { uid: effectiveUid, nickname: '' } : null
            }
            onComplete={handleQuickAuthUser}
            onCancel={() => navigateToTab('home')}
          />
        );
      }

      const canEnterSpace =
        resolvedActiveSpace &&
        (isHealingLeaderOrMaster ||
          isSpaceMember(canonicalUid, resolvedActiveSpace));
      if (
        !canEnterSpace &&
        resolvedActiveSpace &&
        activeInviteToken &&
        resolvedActiveSpace.inviteToken === activeInviteToken
      ) {
        return (
          <SpaceInviteJoinPage
            spaceId={selectedSpaceId}
            inviteToken={activeInviteToken}
            space={resolvedActiveSpace}
            loadingSpace={loadingActiveSpace}
            authUid={canonicalUid}
            globalUser={actorProfile}
            onAuthComplete={handleQuickAuthUser}
            onJoinedSpace={(spId) => {
              clearPendingInvite();
              navigateToTab('space', {
                spaceId: spId || selectedSpaceId,
                spaceSubTab: 'home'
              });
            }}
            onNavigateMyHub={() => navigateToTab('my')}
          />
        );
      }

      if (!canEnterSpace) {
        return (
          <div className="list-container">
            <section
              className="list-section stack-gap"
              style={{ textAlign: 'center', padding: '28px 16px' }}
            >
              <h2>접근 권한이 없습니다</h2>
              <p className="muted-text">
                초대 링크를 통해 공간에 참여한 뒤 열람할 수 있습니다.
              </p>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => navigateToTab('my')}
                >
                  내 모임으로
                </button>
              </div>
            </section>
          </div>
        );
      }

      const spaceMentionItems = mentionsInbox.items.filter(
        (it) => it && String(it.spaceId) === String(selectedSpaceId)
      );
      const spaceSeenMs = effectiveLastMentionSeenAt
        ? Date.parse(String(effectiveLastMentionSeenAt)) || 0
        : 0;
      const spaceUnreadMentionCount = spaceMentionItems.filter(
        (it) => (it.sortMs || 0) > spaceSeenMs
      ).length;

      if (selectedSpaceSubTab === 'home') {
        return (
          <HomePage
            currentUser={actorProfile}
            members={[]}
            meetings={[]}
            communityConfig={
              communityConfig?.googleDriveBridgeUrl
                ? { googleDriveBridgeUrl: communityConfig.googleDriveBridgeUrl }
                : {}
            }
            isHealing78Member={false}
            globalUser={actorProfile}
            canonicalUid={canonicalUid}
            mySpaces={mySpaces}
            lockedSpace={resolvedActiveSpace}
            publicSpaces={publicSpaces}
            myPrivateMeetings={activeSpaceMeetings}
            posts={spaceScopedPosts}
            directAlbums={spaceScopedDirectAlbums}
            gameRooms={spaceGameRooms}
            gameMatches={spaceGameMatches}
            activityEvents={spaceScopedActivityEvents}
            loginLogs={[]}
            mentionItems={spaceMentionItems}
            unreadMentionCount={spaceUnreadMentionCount}
            lastMentionSeenAt={effectiveLastMentionSeenAt}
            openMentionsNonce={openMentionsNonce}
            onMarkMentionsSeen={handleMarkMentionsSeen}
            onOpenActivityTarget={handleOpenActivityTarget}
            focusPostIntent={homeFocusPostIntent}
            onNavigateTab={navigateToTab}
            onOpenSpace={(spaceId) =>
              navigateToTab('space', { spaceId, spaceSubTab: 'home' })
            }
            onOpenPrivateMeeting={(mtgId, subView) =>
              navigateToTab('space', {
                spaceId: resolvedActiveSpace.id,
                spaceSubTab: 'meetings',
                id: mtgId,
                ...(subView ? { subView } : {})
              })
            }
            onCreateSpace={handleCreateSpace}
            onCreateStandaloneMeeting={handleCreateStandaloneMeeting}
            onJoinPublicSpace={handleJoinPublicSpace}
            onRequestJoinSpace={handleRequestJoinSpace}
            onCancelJoinRequest={handleCancelJoinRequest}
            onShareUrl={handleShareCustomUrl}
            onCreatePost={handleCreatePost}
            onDeletePost={handleDeletePost}
            onDeleteActivityEvent={handleDeleteActivityEvent}
            onTogglePostLike={handleTogglePostLike}
            onTogglePostPin={handleTogglePostPin}
            onAddPostReply={handleAddPostReply}
            onDeletePostReply={handleDeletePostReply}
            onToggleReplyLike={handleToggleReplyLike}
            onNavigateMyHub={() => navigateToTab('my')}
          />
        );
      }

      return (
        <PrivateSpacePage
          space={activeSingleSpace}
          spaceSubTab={selectedSpaceSubTab}
          onChangeSpaceSubTab={handleSpaceTabChange}
          canonicalUid={canonicalUid}
          globalUser={actorProfile}
          isHealingLeaderOrMaster={isHealingLeaderOrMaster}
          spaceMeetings={activeSpaceMeetings}
          spacePosts={spaceScopedPosts}
          spaceDirectAlbums={spaceScopedDirectAlbums}
          spaceGameRooms={spaceGameRooms}
          spaceGameMatches={spaceGameMatches}
          spaceActivityEvents={spaceScopedActivityEvents}
          spaceMentionItems={spaceMentionItems}
          spaceUnreadMentionCount={spaceUnreadMentionCount}
          lastMentionSeenAt={effectiveLastMentionSeenAt}
          openMentionsNonce={openMentionsNonce}
          onMarkMentionsSeen={handleMarkMentionsSeen}
          focusPostIntent={homeFocusPostIntent}
          onOpenActivityTarget={handleOpenActivityTarget}
          meetingNavIntent={meetingNavIntent}
          selectedMeetingId={selectedMeetingId}
          selectedMeetingSubView={selectedMeetingSubView}
          onSelectMeetingId={(mtgId, subView) =>
            navigateToTab('space', {
              spaceId: selectedSpaceId,
              spaceSubTab: 'meetings',
              ...(mtgId ? { id: mtgId } : {}),
              ...(subView ? { subView } : {})
            })
          }
          onSelectMeetingSubView={(subView) =>
            navigateToTab('space', {
              spaceId: selectedSpaceId,
              spaceSubTab: 'meetings',
              ...(selectedMeetingId ? { id: selectedMeetingId } : {}),
              ...(subView ? { subView } : {})
            })
          }
          onShareMeeting={handleSharePrivateMeeting}
          onOpenPost={() => handleSpaceTabChange('home')}
          onCreatePost={handleCreatePost}
          onDeletePost={handleDeletePost}
          onDeleteActivityEvent={handleDeleteActivityEvent}
          onTogglePostLike={handleTogglePostLike}
          onTogglePostPin={handleTogglePostPin}
          onAddPostReply={handleAddPostReply}
          onDeletePostReply={handleDeletePostReply}
          onToggleReplyLike={handleToggleReplyLike}
          onCreatePrivateMeeting={handleCreateSpaceMeeting}
          onUpdatePrivateMeeting={handleUpdatePrivateMeeting}
          onDeletePrivateMeeting={handleDeletePrivateMeeting}
          onTogglePrivateApplicant={handleTogglePrivateApplicant}
          onRecordPrivateLoungeVisitor={handleRecordPrivateLoungeVisitor}
          onSettlePrivateMeeting={handleSettlePrivateMeeting}
          onReopenPrivateMeeting={handleReopenPrivateMeeting}
          onRegeneratePrivateInviteToken={handleRegeneratePrivateInviteToken}
          onCreateGameRoom={handleCreateGameRoom}
          onOpenGameRoom={(roomId) => navigateToTab('games', { roomId })}
          onDeleteGameRoom={handleDeleteGameRoom}
          onOpenMeetingGameRoom={handleOpenMeetingGameRoom}
          onShareUrl={handleShareCustomUrl}
          onNavigateMyHub={() => navigateToTab('my')}
        />
      );
    }

    if (activeTab === 'private') {
      if (!canonicalUid || (!isHealing78Member && !globalUser)) {
        return (
          <QuickAuthOnboardingPage
            inviteInfo={
              selectedMeetingId
                ? {
                    kind: 'private',
                    id: selectedMeetingId,
                    token: activeInviteToken,
                    title: activeSinglePrivateMeeting?.title || '모임 초대'
                  }
                : null
            }
            pendingKakaoUser={
              effectiveUid ? { uid: effectiveUid, nickname: '' } : null
            }
            onComplete={async (savedUser) => {
              await handleQuickAuthUser(savedUser);
              if (selectedMeetingId && activeInviteToken) {
                try {
                  await joinStandaloneMeetingByInvite(
                    selectedMeetingId,
                    activeInviteToken,
                    savedUser
                  );
                  clearPendingInvite();
                } catch (err) {
                  showSyncError(err, '모임 참여에 실패했습니다.');
                }
              }
            }}
            onCancel={() => navigateToTab('my')}
          />
        );
      }

      const resolvedPrivateMeeting =
        activeSinglePrivateMeeting &&
        String(activeSinglePrivateMeeting.id) === String(selectedMeetingId)
          ? activeSinglePrivateMeeting
          : allPrivateMeetings.find(
              (m) => m && String(m.id) === String(selectedMeetingId)
            ) || null;

      if (loadingSinglePrivateMeeting && !resolvedPrivateMeeting) {
        return (
          <div className="list-container">
            <section
              className="list-section"
              style={{ textAlign: 'center', padding: '32px 16px' }}
            >
              <p className="muted-text">모임 정보를 불러오는 중...</p>
            </section>
          </div>
        );
      }

      if (!resolvedPrivateMeeting) {
        return (
          <div className="list-container">
            <section
              className="list-section stack-gap"
              style={{ textAlign: 'center', padding: '28px 16px' }}
            >
              <p className="muted-text">모임 정보를 불러오거나 찾을 수 없습니다.</p>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => navigateToTab('my')}
                >
                  내 모임으로
                </button>
              </div>
            </section>
          </div>
        );
      }

      const activePrivateSpace = activeSinglePrivateMeeting.spaceId
        ? allKnownSpaces.find(
            (s) => s.id === activeSinglePrivateMeeting.spaceId
          ) || null
        : null;

      if (
        !canAccessPrivateMeeting(
          canonicalUid,
          activeSinglePrivateMeeting,
          activePrivateSpace,
          activeInviteToken,
          isHealingLeaderOrMaster
        )
      ) {
        return (
          <div className="list-container">
            <section
              className="list-section stack-gap"
              style={{ textAlign: 'center', padding: '28px 16px' }}
            >
              <h2>접근 권한이 없습니다</h2>
              <p className="muted-text">
                유효한 초대 링크로만 참여할 수 있는 비공개 모임입니다.
              </p>
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => navigateToTab('my')}
                >
                  내 모임으로
                </button>
              </div>
            </section>
          </div>
        );
      }

      const standaloneScope = buildMeetingScope({
        meeting: activeSinglePrivateMeeting,
        kind: activePrivateSpace ? 'space' : 'standalone',
        space: activePrivateSpace,
        currentUid: canonicalUid
      });
      const scopedMembers = buildScopedMembersList(
        activeSinglePrivateMeeting,
        activePrivateSpace,
        actorProfile
      );
      const standaloneUserRecord = scopedMembers.find(
        (m) => m.uid === canonicalUid
      ) || {
        uid: canonicalUid,
        realName: actorProfile?.displayName || '사용자',
        displayName: actorProfile?.displayName || '사용자',
        bankAccount: actorProfile?.bankAccount || '',
        role:
          activeSinglePrivateMeeting.hostUid === canonicalUid
            ? 'Leader'
            : 'Member'
      };
      const activePrivateGameRooms = allGameRooms.filter(
        (r) =>
          r &&
          String(r.meetingId) === String(activeSinglePrivateMeeting.id) &&
          r.status !== 'finished'
      );

      return (
        <MeetingDetailPage
          meeting={activeSinglePrivateMeeting}
          allMeetings={allPrivateMeetings}
          currentUser={standaloneUserRecord}
          members={scopedMembers}
          communityConfig={
            communityConfig?.googleDriveBridgeUrl
              ? { googleDriveBridgeUrl: communityConfig.googleDriveBridgeUrl }
              : {}
          }
          meetingScope={standaloneScope}
          initialSubView={selectedMeetingSubView}
          initialLoungeTab={meetingNavIntent.loungeTab}
          initialFocusSection={meetingNavIntent.focusSection}
          navIntentNonce={meetingNavIntent.nonce}
          onUpdateSubView={(subView) =>
            navigateToTab('private', {
              id: activeSinglePrivateMeeting.id,
              ...(subView ? { subView } : {})
            })
          }
          onBackToList={() => navigateToTab('my')}
          onShareMeeting={handleSharePrivateMeeting}
          onToggleApplyMeeting={handleTogglePrivateApplicant}
          onUpdateMeeting={handleUpdatePrivateMeeting}
          onRecordLoungeVisitor={handleRecordPrivateLoungeVisitor}
          onDeleteMeeting={async (id) => {
            await handleDeletePrivateMeeting(id);
            navigateToTab('my');
          }}
          onUpdateMemberProfile={async (patch) => {
            const nextProfiles = {
              ...(activeSinglePrivateMeeting.participantProfiles || {}),
              [canonicalUid]: {
                uid: canonicalUid,
                displayName:
                  patch?.displayName ||
                  standaloneUserRecord.displayName ||
                  actorProfile?.displayName ||
                  '참석자',
                bankAccount:
                  patch?.bankAccount !== undefined
                    ? patch.bankAccount
                    : standaloneUserRecord.bankAccount || '',
                joinedAt:
                  activeSinglePrivateMeeting.participantProfiles?.[canonicalUid]
                    ?.joinedAt || new Date().toISOString()
              }
            };
            await handleUpdatePrivateMeeting(activeSinglePrivateMeeting.id, {
              participantProfiles: nextProfiles
            });
          }}
          onSettleMeeting={handleSettlePrivateMeeting}
          onReopenMeeting={handleReopenPrivateMeeting}
          onRegenerateInviteToken={handleRegeneratePrivateInviteToken}
          onOpenMeetingGameRoom={handleOpenMeetingGameRoom}
          activeMeetingGameRooms={activePrivateGameRooms}
          onNavigateTab={navigateToTab}
        />
      );
    }

    if (activeTab === 'games') {
      if (!canonicalUid || (!isHealing78Member && !globalUser)) {
        return (
          <QuickAuthOnboardingPage
            inviteInfo={
              selectedRoomId
                ? {
                    kind: 'game',
                    id: selectedRoomId,
                    token: activeInviteToken,
                    title: activeSingleGameRoom?.title || '게임방 초대'
                  }
                : null
            }
            pendingKakaoUser={
              effectiveUid ? { uid: effectiveUid, nickname: '' } : null
            }
            onComplete={async (savedUser) => {
              await handleQuickAuthUser(savedUser);
              if (selectedRoomId) {
                try {
                  await joinGameRoom(
                    selectedRoomId,
                    activeInviteToken,
                    savedUser
                  );
                  clearPendingInvite();
                } catch (err) {
                  showSyncError(err, '게임방 입장에 실패했습니다.');
                }
              }
            }}
            onCancel={() => navigateToTab('my')}
          />
        );
      }

      if (selectedRoomId) {
        if (loadingSingleGameRoom && !activeSingleGameRoom) {
          return (
            <div className="list-container">
              <section
                className="list-section"
                style={{ textAlign: 'center', padding: '32px 16px' }}
              >
                <p className="muted-text">게임방을 불러오는 중...</p>
              </section>
            </div>
          );
        }

        const roomSpaceName =
          activeSingleGameRoom?.spaceId === HEALING78_SPACE_ID
            ? isHealing78Member
              ? '힐링78'
              : ''
            : allKnownSpaces.find((s) => s.id === activeSingleGameRoom?.spaceId)
                ?.name || '';

        return (
          <GameRoomPage
            room={activeSingleGameRoom}
            canonicalUid={canonicalUid}
            currentDisplayName={actorProfile?.displayName || '플레이어'}
            inviteToken={activeInviteToken}
            spaceName={roomSpaceName}
            onJoinRoom={(roomIdArg, tokenArg, userProfileArg) =>
              joinGameRoom(
                roomIdArg || activeSingleGameRoom?.id,
                tokenArg ?? activeInviteToken,
                userProfileArg || actorProfile
              )
            }
            onLeaveRoom={(roomIdArg, uidArg) =>
              leaveGameRoom(
                roomIdArg || activeSingleGameRoom?.id,
                uidArg || canonicalUid
              )
            }
            onUpdateRoom={(roomIdArg, patch) =>
              updateGameRoom(roomIdArg || activeSingleGameRoom?.id, patch)
            }
            onUpdateStateField={(roomIdArg, dotPath, value) =>
              updateGameStateField(
                roomIdArg || activeSingleGameRoom?.id,
                dotPath,
                value
              )
            }
            onFinishGame={(computedResult, roomObj) =>
              finishGameRoomAndRecordMatch(
                roomObj || activeSingleGameRoom,
                computedResult
              )
            }
            onDeleteRoom={(roomIdArg) =>
              handleDeleteGameRoom(roomIdArg || activeSingleGameRoom?.id)
            }
            onShareResultToMeeting={handleShareGameResultToMeeting}
            onBack={() => {
              const spId = activeSingleGameRoom?.spaceId;
              if (
                spId &&
                spId !== HEALING78_SPACE_ID &&
                mySpaceIds.includes(spId)
              ) {
                navigateToTab('space', { spaceId: spId, spaceSubTab: 'games' });
              } else {
                navigateToTab('ranking', { sub: 'games' });
              }
            }}
          />
        );
      }

      return (
        <RankingPage
          currentUser={isHealing78Member ? healingMember : actorProfile}
          members={isHealing78Member ? members : []}
          meetings={isHealing78Member ? meetings : []}
          scoreLogs={isHealing78Member ? scoreLogs : []}
          onSelectMember={handleSelectMember}
          onOpenMeetingDetail={handleOpenMeetingDetail}
          initialSubTab="games"
          onSubTabChange={(nextSub) => navigateToTab('ranking', { sub: nextSub })}
          canonicalUid={canonicalUid}
          gameRooms={allGameRooms}
          gameMatches={allGameMatches}
          onCreateGameRoom={handleCreateGameRoom}
          onOpenGameRoom={(roomId) => navigateToTab('games', { roomId })}
          onDeleteGameRoom={handleDeleteGameRoom}
        />
      );
    }

    if (activeTab === 'my') {
      if (!canonicalUid || (!isHealing78Member && !globalUser)) {
        return (
          <QuickAuthOnboardingPage
            pendingKakaoUser={
              effectiveUid ? { uid: effectiveUid, nickname: '' } : null
            }
            onComplete={handleQuickAuthUser}
            onCancel={() => navigateToTab('home')}
          />
        );
      }

      return (
        <MyHubPage
          globalUser={actorProfile}
          isHealing78Member={isHealing78Member}
          mySpaces={mySpaces}
          myPrivateMeetings={allPrivateMeetings}
          onOpenSpace={(spaceId) =>
            navigateToTab('space', { spaceId, spaceSubTab: 'home' })
          }
          onOpenPrivateMeeting={(mtgId, subView, spaceId) => {
            if (spaceId) {
              navigateToTab('space', {
                spaceId,
                spaceSubTab: 'meetings',
                id: mtgId,
                ...(subView ? { subView } : {})
              });
            } else {
              navigateToTab('private', {
                id: mtgId,
                ...(subView ? { subView } : {})
              });
            }
          }}
          onCreateSpace={handleCreateSpace}
          onCreateStandaloneMeeting={handleCreateStandaloneMeeting}
          onShareUrl={handleShareCustomUrl}
        />
      );
    }

    if (activeTab === 'albums') {
      if (!canonicalUid && !isHealing78Member) {
        return (
          <QuickAuthOnboardingPage
            pendingKakaoUser={
              effectiveUid ? { uid: effectiveUid, nickname: '' } : null
            }
            onComplete={handleQuickAuthUser}
            onCancel={() => navigateToTab('home')}
          />
        );
      }

      return (
        <AlbumsPage
          isHealing78Member={isHubMode ? false : isHealing78Member}
          currentUser={isHealing78Member && !isHubMode ? healingMember : actorProfile}
          canonicalUid={canonicalUid}
          healingMeetings={isHealing78Member && !isHubMode ? meetings : []}
          privateMeetings={allPrivateMeetings}
          spaces={allKnownSpaces}
          posts={posts}
          directAlbums={directAlbums}
          communityConfig={isHealing78Member ? communityConfig : {}}
          onOpenMeetingAlbum={(item) => {
            if (!item?.meetingId) return;
            if (
              item.sourceKind === 'healing78' ||
              item.spaceId === HEALING78_SPACE_ID
            ) {
              navigateToTab('meetings', {
                id: item.meetingId,
                subView: 'lounge'
              });
            } else if (item.spaceId) {
              navigateToTab('space', {
                spaceId: item.spaceId,
                spaceSubTab: 'meetings',
                id: item.meetingId,
                subView: 'lounge'
              });
            } else {
              navigateToTab('private', {
                id: item.meetingId,
                subView: 'lounge'
              });
            }
          }}
          onOpenPost={(item) => {
            if (item?.spaceId && item.spaceId !== HEALING78_SPACE_ID) {
              navigateToTab('space', {
                spaceId: item.spaceId,
                spaceSubTab: 'home'
              });
            } else {
              navigateToTab('home');
            }
          }}
          onUpdateHealingMeeting={
            isHealing78Member ? handleUpdateMeeting : undefined
          }
          onUpdatePrivateMeeting={handleUpdatePrivateMeeting}
        />
      );
    }

    if (activeTab === 'home') {
      if (!effectiveUid || (!isHealing78Member && !globalUser)) {
        return renderBeforeLoginView();
      }
      return (
        <HomePage
          currentUser={isHealing78Member ? healingMember : null}
          members={isHealing78Member ? members : []}
          meetings={isHealing78Member ? meetings : []}
          communityConfig={isHealing78Member ? communityConfig : {}}
          onAdminUpdateConfig={
            isHealing78Member ? handleAdminUpdateConfig : undefined
          }
          onToggleApplyMeeting={
            isHealing78Member ? handleToggleApplyMeeting : undefined
          }
          onNavigateTab={navigateToTab}
          onOpenMeetingDetail={handleOpenMeetingDetail}
          onShareMeeting={handleShareSpecificMeeting}
          isHealing78Member={isHubMode ? false : isHealing78Member}
          globalUser={actorProfile}
          canonicalUid={canonicalUid}
          mySpaces={mySpaces}
          publicSpaces={publicSpaces}
          discoverableCommunity={
            communityConfig?.discoverable
              ? {
                  name: 'Healing78',
                  description: communityConfig.publicDescription || '',
                  category: communityConfig.category || 'social',
                  joinPolicy: communityConfig.joinPolicy || 'approval'
                }
              : null
          }
          myPrivateMeetings={allPrivateMeetings}
          posts={posts}
          directAlbums={directAlbums}
          gameRooms={allGameRooms}
          gameMatches={allGameMatches}
          activityEvents={activityEvents}
          loginLogs={isHealing78Member && !isHubMode ? loginLogs : []}
          mentionItems={mentionsInbox.items}
          unreadMentionCount={mentionsInbox.unreadCount}
          lastMentionSeenAt={effectiveLastMentionSeenAt}
          openMentionsNonce={openMentionsNonce}
          onMarkMentionsSeen={handleMarkMentionsSeen}
          onSelectMentionMember={
            isHealing78Member ? (uid) => handleSelectMember(uid) : null
          }
          onOpenActivityTarget={handleOpenActivityTarget}
          expandNoticeNonce={homeNoticeExpandNonce}
          focusPostIntent={homeFocusPostIntent}
          onOpenSpace={(spaceId) =>
            navigateToTab('space', { spaceId, spaceSubTab: 'home' })
          }
          onOpenPrivateMeeting={(mtgId, subView, spaceId) => {
            if (spaceId) {
              navigateToTab('space', {
                spaceId,
                spaceSubTab: 'meetings',
                id: mtgId,
                ...(subView ? { subView } : {})
              });
            } else {
              navigateToTab('private', {
                id: mtgId,
                ...(subView ? { subView } : {})
              });
            }
          }}
          onCreateSpace={handleCreateSpace}
          onCreateStandaloneMeeting={handleCreateStandaloneMeeting}
          onJoinPublicSpace={handleJoinPublicSpace}
          onRequestJoinSpace={handleRequestJoinSpace}
          onCancelJoinRequest={handleCancelJoinRequest}
          onShareUrl={handleShareCustomUrl}
          onCreatePost={handleCreatePost}
          onDeletePost={handleDeletePost}
          onDeleteActivityEvent={handleDeleteActivityEvent}
          onTogglePostLike={handleTogglePostLike}
          onTogglePostPin={handleTogglePostPin}
          onAddPostReply={handleAddPostReply}
          onDeletePostReply={handleDeletePostReply}
          onToggleReplyLike={handleToggleReplyLike}
          onNavigateMyHub={() => navigateToTab('my')}
        />
      );
    }

    if (activeTab === 'profile' && !isHealing78Member) {
      if (!canonicalUid || !globalUser) {
        return (
          <QuickAuthOnboardingPage
            pendingKakaoUser={
              effectiveUid ? { uid: effectiveUid, nickname: '' } : null
            }
            onComplete={handleQuickAuthUser}
            onCancel={() => navigateToTab('home')}
          />
        );
      }

      return (
        <PrivateProfilePage
          globalUser={globalUser}
          canonicalUid={canonicalUid}
          isHealing78Member={isHealing78Member}
          mySpaces={mySpaces}
          myPrivateMeetings={allPrivateMeetings}
          onUpdateGlobalProfile={async (patch) => {
            const prevName = String(
              globalUser?.displayName || actorProfile?.displayName || ''
            ).trim();
            await upsertGlobalUser(canonicalUid, patch);
            const nextName =
              patch?.displayName !== undefined
                ? String(patch.displayName || '').trim()
                : '';
            if (nextName && prevName && nextName !== prevName) {
              (mySpaces || []).forEach((sp) => {
                if (!sp?.id) return;
                void logActivityEvent({
                  spaceId: String(sp.id),
                  visibility: 'public',
                  eventType: 'profile_updated',
                  category: 'games',
                  actorUid: canonicalUid,
                  actorName: nextName,
                  title: nextName,
                  summary: `${prevName} → ${nextName} 님으로 프로필이 변경되었습니다.`,
                  target: {
                    kind: 'space',
                    scopeKind: 'space',
                    spaceId: String(sp.id),
                    spaceSubTab: 'friends'
                  }
                });
              });
            }
          }}
          onSwitchToHealing78={() => navigateToTab('login')}
          onLogout={() => handleSwitchUser('__LOGOUT__')}
        />
      );
    }

    if (activeTab === 'ranking' && !isHealing78Member) {
      if (!canonicalUid || !actorProfile) {
        return (
          <QuickAuthOnboardingPage
            pendingKakaoUser={
              effectiveUid ? { uid: effectiveUid, nickname: '' } : null
            }
            onComplete={handleQuickAuthUser}
            onCancel={() => navigateToTab('home')}
          />
        );
      }

      return (
        <RankingPage
          currentUser={actorProfile}
          members={[]}
          meetings={[]}
          scoreLogs={[]}
          onSelectMember={handleSelectMember}
          onOpenMeetingDetail={handleOpenMeetingDetail}
          initialSubTab="games"
          onSubTabChange={(nextSub) => navigateToTab('ranking', { sub: nextSub })}
          canonicalUid={canonicalUid}
          gameRooms={allGameRooms}
          gameMatches={allGameMatches}
          onCreateGameRoom={handleCreateGameRoom}
          onOpenGameRoom={(roomId) => navigateToTab('games', { roomId })}
          onDeleteGameRoom={handleDeleteGameRoom}
        />
      );
    }

    if (!healingMember || activeTab === 'login') {
      return renderBeforeLoginView();
    }

    if (activeTab === 'meetings') {
      return (
        <MeetingsPage
          currentUser={healingMember}
          members={members}
          meetings={meetings}
          communityConfig={communityConfig}
          selectedMeetingId={selectedMeetingId}
          selectedMeetingSubView={selectedMeetingSubView}
          onSelectMeetingId={handleSelectMeetingId}
          onSelectMeetingSubView={(sub) =>
            handleSelectMeetingId(selectedMeetingId, sub)
          }
          onShareMeeting={handleShareSpecificMeeting}
          onToggleApplyMeeting={handleToggleApplyMeeting}
          onCreateMeeting={handleCreateMeeting}
          onUpdateMeeting={handleUpdateMeeting}
          onRecordLoungeVisitor={handleRecordLoungeVisitor}
          onAdminSaveMeeting={handleAdminSaveMeeting}
          onDeleteMeeting={handleDeleteMeeting}
          onSettleMeeting={handleSettleMeeting}
          onRollbackMeeting={handleRollbackMeeting}
          onResettleMeetingRegion={resettleMeetingRegion}
          onRegenerateInviteToken={handleRegenerateSecretInviteToken}
          onOpenMeetingGameRoom={handleOpenMeetingGameRoom}
          activeMeetingGameRooms={allGameRooms.filter(
            (r) =>
              r &&
              String(r.meetingId) === String(selectedMeetingId) &&
              r.status !== 'finished'
          )}
          meetingNavIntent={meetingNavIntent}
          onUpdateMemberProfile={handleUpdateProfile}
          onNavigateTab={navigateToTab}
          mySpaces={mySpaces}
          myPrivateMeetings={allPrivateMeetings}
          canonicalUid={canonicalUid}
          onOpenBirthdayPost={handleOpenBirthdayPost}
          onOpenPrivateMeeting={(mtgId, subView, spaceId) => {
            if (spaceId) {
              navigateToTab('space', {
                spaceId,
                spaceSubTab: 'meetings',
                id: mtgId,
                ...(subView ? { subView } : {})
              });
            } else {
              navigateToTab('private', {
                id: mtgId,
                ...(subView ? { subView } : {})
              });
            }
          }}
        />
      );
    }

    if (activeTab === 'friends') {
      return (
        <FriendsPage
          currentUser={healingMember}
          members={members}
          communityConfig={communityConfig}
          activeFilter={friendsFilter}
          onChangeFilter={(filter) => {
            setFriendsFilter(filter);
            pushRouteUrl('friends', filter !== 'ALL' ? { filter } : {});
          }}
          searchQuery={friendsSearchQuery}
          onChangeSearchQuery={setFriendsSearchQuery}
          onSelectMember={handleSelectMember}
          onAdminCreateMember={handleAdminCreateMember}
          onNavigateTab={navigateToTab}
        />
      );
    }

    if (activeTab === 'members') {
      const targetUid = selectedMemberUid || members[0]?.uid;
      return (
        <MemberProfilePage
          memberUid={targetUid}
          memberUidList={memberUidList}
          currentUser={healingMember}
          members={members}
          meetings={meetings}
          communityConfig={communityConfig}
          onSelectMember={handleSelectMember}
          onAdminUpdateMember={handleAdminUpdateMember}
          onDeleteMember={handleDeleteMember}
          onReassignMemberUid={handleReassignMemberUid}
          onBack={() => navigateToTab('friends', { filter: friendsFilter })}
          onNavigateTab={navigateToTab}
        />
      );
    }

    if (activeTab === 'reports') {
      if (isAdminRole(healingMember?.role)) {
        return (
          <AdminPage
            currentUser={healingMember}
            members={members}
            meetings={meetings}
            communityConfig={communityConfig}
            loginLogs={loginLogs}
            onOpenMeetingDetail={handleOpenMeetingDetail}
            onDeleteMeeting={handleDeleteMeeting}
            onAdminUpdateMember={handleAdminUpdateMember}
            onAdminAdjustEventScore={handleAdminAdjustEventScore}
            onAdminUpdateConfig={handleAdminUpdateConfig}
            onApproveAccountLink={handleApproveAccountLink}
            onApproveSubPhone={handleApproveSubPhone}
            onRejectAccountLink={handleRejectAccountLink}
            onRecalculateSingleMemberScore={recalculateSingleMemberScore}
          />
        );
      }
      return (
        <ProfilePage
          currentUser={healingMember}
          members={members}
          meetings={meetings}
          onOpenMeetingDetail={handleOpenMeetingDetail}
          onUpdateProfile={handleUpdateProfile}
          onLogout={() => handleSwitchUser('__LOGOUT__')}
        />
      );
    }

    if (activeTab === 'ranking') {
      return (
        <RankingPage
          currentUser={healingMember}
          members={members}
          meetings={meetings}
          scoreLogs={scoreLogs}
          communityConfig={communityConfig}
          onSelectMember={handleSelectMember}
          onOpenMeetingDetail={handleOpenMeetingDetail}
          initialSubTab={rankingSubTab}
          onSubTabChange={(nextSub) => navigateToTab('ranking', { sub: nextSub })}
          canonicalUid={canonicalUid}
          gameRooms={allGameRooms}
          gameMatches={allGameMatches}
          onCreateGameRoom={handleCreateGameRoom}
          onOpenGameRoom={(roomId) => navigateToTab('games', { roomId })}
          onDeleteGameRoom={handleDeleteGameRoom}
        />
      );
    }

    if (activeTab === 'profile') {
      return (
        <ProfilePage
          currentUser={healingMember}
          members={members}
          meetings={meetings}
          communityConfig={communityConfig}
          onOpenMeetingDetail={handleOpenMeetingDetail}
          onUpdateProfile={handleUpdateProfile}
          onDisconnectSubPhone={handleDisconnectSubPhone}
          onAdminUpdateMember={handleAdminUpdateMember}
          onAdminUpdateConfig={handleAdminUpdateConfig}
          onLogout={() => handleSwitchUser('__LOGOUT__')}
          isMasterTabEnabled={isMasterTabEnabled}
          onToggleMasterTab={handleToggleMasterTab}
          onNavigateTab={navigateToTab}
          initialSubTab={profileSubTab}
          onSubTabChange={setProfileSubTab}
        />
      );
    }

    if (activeTab === 'admin' && isAdminUser(healingMember, communityConfig)) {
      return (
        <AdminPage
          currentUser={healingMember}
          members={members}
          meetings={meetings}
          communityConfig={communityConfig}
          loginLogs={loginLogs}
          onOpenMeetingDetail={handleOpenMeetingDetail}
          onUpdateMeeting={handleUpdateMeeting}
          onAdminSaveMeeting={handleAdminSaveMeeting}
          onDeleteMeeting={handleDeleteMeeting}
          onAdminUpdateMember={handleAdminUpdateMember}
          onAdminAdjustEventScore={handleAdminAdjustEventScore}
          onAdminUpdateConfig={handleAdminUpdateConfig}
          onApproveAccountLink={handleApproveAccountLink}
          onApproveSubPhone={handleApproveSubPhone}
          onRejectAccountLink={handleRejectAccountLink}
          onAdminApproveNewMember={handleAdminApproveNewMember}
          onAdminRejectNewMember={handleAdminRejectNewMember}
          onRecalculateSingleMemberScore={recalculateSingleMemberScore}
          onBulkUpdateBirthdays={bulkUpdateMemberBirthdays}
        />
      );
    }

    if (activeTab === 'master' && isSuperAdmin(healingMember, communityConfig)) {
      return (
        <SuperAdminPage
          currentUser={healingMember}
          members={members}
          meetings={meetings}
          communityConfig={communityConfig}
          onAdminUpdateMember={handleAdminUpdateMember}
          onAdminUpdateConfig={handleAdminUpdateConfig}
          onDeleteMember={handleDeleteMember}
          onReassignMemberUid={handleReassignMemberUid}
          onToggleMasterTab={handleToggleMasterTab}
          onNavigateTab={navigateToTab}
          onSwitchUser={handleSwitchUser}
          onBatchSyncData={batchSyncCommunityData}
          onResetInitialData={handleResetDemoData}
          onStartOnboardingSimulation={() => setIsOnboardingSimulation(true)}
          onAuditBungScores={validateAndAuditBungScores}
          onRecalculateBungScores={recalculateAndApplyAllBungScores}
          onRecalculateSingleMemberScore={recalculateSingleMemberScore}
          onUpdateMeetingRegionOnly={updateMeetingRegionOnly}
          onResettleMeetingRegion={resettleMeetingRegion}
          onImpersonateUser={(uid) => {
            setImpersonatedUid(uid);
            navigateToTab('home');
          }}
        />
      );
    }

    return (
      <HomePage
        currentUser={healingMember}
        members={members}
        meetings={meetings}
        communityConfig={communityConfig}
        onAdminUpdateConfig={handleAdminUpdateConfig}
        onToggleApplyMeeting={handleToggleApplyMeeting}
        onNavigateTab={navigateToTab}
        onOpenMeetingDetail={handleOpenMeetingDetail}
        onShareMeeting={handleShareSpecificMeeting}
        isHealing78Member={isHealing78Member}
        globalUser={actorProfile}
        canonicalUid={canonicalUid}
        mySpaces={mySpaces}
        publicSpaces={publicSpaces}
        discoverableCommunity={null}
        myPrivateMeetings={allPrivateMeetings}
        posts={posts}
        directAlbums={directAlbums}
        gameRooms={allGameRooms}
        gameMatches={allGameMatches}
        activityEvents={activityEvents}
        loginLogs={isHealing78Member ? loginLogs : []}
        mentionItems={mentionsInbox.items}
        unreadMentionCount={mentionsInbox.unreadCount}
        lastMentionSeenAt={effectiveLastMentionSeenAt}
        openMentionsNonce={openMentionsNonce}
        onMarkMentionsSeen={handleMarkMentionsSeen}
        onSelectMentionMember={
          isHealing78Member ? (uid) => handleSelectMember(uid) : null
        }
        onOpenActivityTarget={handleOpenActivityTarget}
        expandNoticeNonce={homeNoticeExpandNonce}
        focusPostIntent={homeFocusPostIntent}
        onOpenSpace={(spaceId) =>
          navigateToTab('space', { spaceId, spaceSubTab: 'home' })
        }
        onOpenPrivateMeeting={(mtgId, subView, spaceId) => {
          if (spaceId) {
            navigateToTab('space', {
              spaceId,
              spaceSubTab: 'meetings',
              id: mtgId,
              ...(subView ? { subView } : {})
            });
          } else {
            navigateToTab('private', {
              id: mtgId,
              ...(subView ? { subView } : {})
            });
          }
        }}
        onCreateSpace={handleCreateSpace}
        onCreateStandaloneMeeting={handleCreateStandaloneMeeting}
        onJoinPublicSpace={handleJoinPublicSpace}
        onRequestJoinSpace={handleRequestJoinSpace}
        onCancelJoinRequest={handleCancelJoinRequest}
        onShareUrl={handleShareCustomUrl}
        onCreatePost={handleCreatePost}
        onDeletePost={handleDeletePost}
        onDeleteActivityEvent={handleDeleteActivityEvent}
        onTogglePostLike={handleTogglePostLike}
        onTogglePostPin={handleTogglePostPin}
        onAddPostReply={handleAddPostReply}
        onDeletePostReply={handleDeletePostReply}
        onToggleReplyLike={handleToggleReplyLike}
        onNavigateMyHub={() => navigateToTab('my')}
      />
    );
  };

  const layoutCurrentUser = isHealing78Member
    ? healingMember
    : healingMember || actorProfile;

  return (
    <>
      {syncError && (
        <div
          role="alert"
          style={{
            position: 'fixed',
            top: '16px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 9999,
            background: '#dc2626',
            color: '#ffffff',
            padding: '10px 18px',
            borderRadius: '10px',
            fontSize: '13px',
            fontWeight: 600,
            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.25)',
            maxWidth: '90vw',
            textAlign: 'center'
          }}
        >
          ⚠️ {syncError}
        </div>
      )}

      {impersonatedUid && (
        <aside
          role="status"
          aria-live="polite"
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 99999,
            background: 'linear-gradient(90deg, #4f46e5, #7c3aed)',
            color: '#ffffff',
            padding: '8px 16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            fontSize: '13px',
            boxShadow: '0 2px 10px rgba(0,0,0,0.15)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span>👁️</span>
            <span>
              현재{' '}
              <strong>
                {healingMember
                  ? formatMemberNickname(healingMember)
                  : effectiveUid}
              </strong>{' '}
              님의 시점으로 열람 중입니다.
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            style={{
              background: '#ffffff',
              color: '#4f46e5',
              fontWeight: 600,
              padding: '3px 10px',
              fontSize: '12px',
              border: 'none',
              borderRadius: '4px'
            }}
            onClick={() => setImpersonatedUid(null)}
          >
            어드민으로 복귀 ↩
          </button>
        </aside>
      )}

      {showNewSpaceCreator && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="새 공간 만들기"
          onClick={() => !newSpaceSubmitting && setShowNewSpaceCreator(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9990,
            background: 'rgba(15, 23, 42, 0.48)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmitNewSpaceModal}
            style={{
              width: '100%',
              maxWidth: '400px',
              background: 'var(--color-surface, #ffffff)',
              border: '1px solid var(--color-border, #cbd5e1)',
              borderRadius: 'var(--radius-base, 8px)',
              padding: '18px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px'
            }}
          >
            <h2 style={{ margin: 0, fontSize: '1.05rem' }}>새 공간 만들기</h2>
            <div className="form-field">
              <label htmlFor="shell-new-space-name">공간 이름 *</label>
              <input
                id="shell-new-space-name"
                type="text"
                required
                maxLength={40}
                autoFocus
                placeholder="공간 이름"
                value={newSpaceForm.name}
                onChange={(e) => {
                  setNewSpaceForm({ ...newSpaceForm, name: e.target.value });
                  setNewSpaceError('');
                }}
              />
            </div>
            <div className="form-field">
              <label htmlFor="shell-new-space-desc">소개</label>
              <input
                id="shell-new-space-desc"
                type="text"
                maxLength={200}
                placeholder="간단한 소개 (선택)"
                value={newSpaceForm.description}
                onChange={(e) =>
                  setNewSpaceForm({
                    ...newSpaceForm,
                    description: e.target.value
                  })
                }
              />
            </div>
            {newSpaceError && (
              <div className="warning-banner" role="alert">
                {newSpaceError}
              </div>
            )}
            <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-outline"
                disabled={newSpaceSubmitting}
                onClick={() => setShowNewSpaceCreator(false)}
              >
                취소
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={newSpaceSubmitting || !newSpaceForm.name.trim()}
              >
                {newSpaceSubmitting ? '생성 중...' : '공간 만들기'}
              </button>
            </div>
          </form>
        </div>
      )}

      <AppLayout
        activeTab={activeTab}
        onChangeTab={handleLayoutTabChange}
        currentUser={layoutCurrentUser}
        members={isHealing78Member ? members : []}
        communityConfig={isHealing78Member ? communityConfig : {}}
        onSwitchUser={handleSwitchUser}
        onResetDemoData={handleResetDemoData}
        headerSummary={currentMeta.headerSummary}
        onShareCurrentRoute={handleShareCurrentRoute}
        shareToast={shareToast}
        theme={theme}
        onChangeTheme={handleChangeTheme}
        largeScale={largeScale}
        onChangeLargeScale={handleChangeLargeScale}
        isMasterTabEnabled={
          scopeContext === 'healing78' && isHealing78Member && isMasterTabEnabled
        }
        scopeContext={scopeContext}
        activeSpace={activeSpaceForMeta}
        activeSpaceSubTab={selectedSpaceSubTab}
        isHealing78Member={isHealing78Member}
        mySpaces={mySpaces}
        otherManagedSpaces={isHealingLeaderOrMaster ? otherManagedSpaces : []}
        standaloneMeetingCount={myStandaloneMeetings.length}
        onSelectSpaceContext={handleSelectSpaceContext}
        onOpenNewSpaceCreator={() => {
          if (!actorProfile?.uid) {
            navigateToTab('my');
            return;
          }
          setNewSpaceForm({ name: '', description: '' });
          setNewSpaceError('');
          setShowNewSpaceCreator(true);
        }}
        isApprovalBlocked={isApprovalBlocked}
        unreadMentionCount={mentionsInbox.unreadCount}
        onOpenMentionsInbox={handleOpenMentionsInbox}
      >
        <ErrorBoundary
          onReset={() => {
            if (activeTab === 'meetings') {
              handleSelectMeetingId(null);
            } else if (activeTab === 'space' && selectedSpaceId) {
              navigateToTab('space', {
                spaceId: selectedSpaceId,
                spaceSubTab: 'home'
              });
            } else if (
              activeTab === 'private' ||
              activeTab === 'games' ||
              activeTab === 'my'
            ) {
              navigateToTab('my');
            } else {
              navigateToTab('home');
            }
          }}
        >
          <Suspense
            fallback={
              <div
                style={{
                  padding: '40px 16px',
                  textAlign: 'center',
                  color: 'var(--text-muted, #64748b)',
                  fontSize: '14px'
                }}
              >
                화면을 불러오는 중...
              </div>
            }
          >
            {renderPageBody()}
          </Suspense>
        </ErrorBoundary>
      </AppLayout>
    </>
  );
}
