import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  runTransaction,
  setDoc,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import {
  calculateMeetingScoreForMember,
  canDeleteMember,
  cleanScheduleLocation,
  detectMeetingRegion,
  detectRegionFromText,
  generateMeetingId,
  getMeetingConfirmedUids,
  getMemberTotalScore,
  isMeetingEligibleForBungScore,
  reconcileMeetingMemberUids,
  REGION_GROUPS,
  resolveMemberBadge,
  resolveRegionGroup
} from '../core/communityRules';
import {
  generateInviteToken,
  isHealing78ScoredMeeting
} from '../core/spaceRules';
import {
  INITIAL_COMMUNITY_CONFIG,
  INITIAL_MEETINGS,
  INITIAL_MEMBERS,
  INITIAL_SCORE_LOGS
} from '../core/initialData';
import { db, isFirebaseConfigured } from './firebase';

const STORAGE_KEYS = {
  members: 'heal_community_v2_members',
  meetings: 'heal_community_v2_meetings',
  scoreLogs: 'heal_community_v2_score_logs',
  config: 'heal_community_v2_config',
  currentUserUid: 'heal_community_v2_current_uid',
  loginLogs: 'heal_community_v2_login_logs',
  deletedMeetingIds: 'heal_community_v2_deleted_meetings'
};

const localListeners = new Set();

const readLocalJson = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const writeLocalJson = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error('LocalStorage write failed:', err);
  }
};

const sanitizeBungText = (str) =>
  typeof str === 'string'
    ? str
        .replace(/\s*\(공식벙\)/g, '')
        .replace(/\s*\(벙\)/g, '')
        .replace(/벙 규칙/g, '모임 규칙')
    : str;

const sanitizeMeetingItem = (mtg) => {
  if (!mtg) return mtg;
  const r1Place = (mtg.rounds && mtg.rounds[0]?.placeName) || '';
  const cleanLoc = cleanScheduleLocation(mtg.location, r1Place);
  const cleanPlace = cleanScheduleLocation(mtg.placeDetail, r1Place);
  return {
    ...mtg,
    title: sanitizeBungText(mtg.title),
    location: cleanLoc || (mtg.location === r1Place ? '' : mtg.location) || '',
    placeDetail: cleanPlace || (mtg.placeDetail === r1Place ? '' : mtg.placeDetail) || ''
  };
};

const sanitizeMember = (m) => {
  if (!m) return m;
  // '잔치' 회원의 경우 원천 텍스트 데이터의 오타("잔치(0)")로 인해 attendanceCount: 0으로 파싱되었던 이력 자동 보정
  if (
    (m.uid === 'kakao:1121' || m.realName === '잔치') &&
    (m.attendanceCount === 0 || m.baseScore === 0)
  ) {
    return {
      ...m,
      attendanceCount: 1,
      baseScore: 1,
      expeditionScore: 1,
      totalScore: 2
    };
  }
  // '다온' 회원의 경우 이전 대화 로그 매핑 오차로 인한 프로필(전주 / 돌 / 여) 자동 보정
  if (
    (m.uid === 'kakao:1013' || m.realName === '다온') &&
    (m.city !== '전주' || m.maritalStatus !== 'divorced' || m.gender !== '여')
  ) {
    return {
      ...m,
      city: '전주',
      homeCity: '전주',
      maritalStatus: 'divorced',
      gender: '여'
    };
  }
  // '써니' 회원의 경우 원천 데이터 매핑 오차로 인한 프로필(목포 / 돌 / 남) 자동 보정
  if (
    (m.uid === 'kakao:1050' || m.realName === '써니') &&
    (m.city !== '목포' || m.maritalStatus !== 'divorced' || m.gender !== '남')
  ) {
    return {
      ...m,
      city: '목포',
      homeCity: '목포',
      maritalStatus: 'divorced',
      gender: '남'
    };
  }
  // '모찌' 회원의 경우 프로필(은평 / 돌 / 남) 자동 보정
  if (
    (m.uid === 'kakao:2000' || m.realName === '모찌') &&
    (m.city !== '은평' || m.maritalStatus !== 'divorced' || m.gender !== '남')
  ) {
    return {
      ...m,
      city: '은평',
      homeCity: '은평',
      maritalStatus: 'divorced',
      gender: '남'
    };
  }
  // 벙 참석 0회 회원의 role이 Member로 오분류되어 있는 경우 커뮤니티 규칙에 따라 Rookie(신입)로 자동 보정
  const isSpecial = [
    'Leader',
    'Deputy',
    'VIP',
    'OnLeave',
    'Withdrawn',
    'Wanderer',
    'Expelled'
  ].includes(m.role);
  const baseMember = (!isSpecial && (m.attendanceCount === 0 || !m.attendanceCount) && m.role === 'Member')
    ? { ...m, role: 'Rookie' }
    : m;

  // approvalStatus 보정: 명시적 상태가 없으면 기존 정회원은 approved, 연동 대기자는 pending
  const resolvedApproval = baseMember.approvalStatus || (
    baseMember.linkRequestStatus === 'pending' ? 'pending' : 'approved'
  );

  return {
    ...baseMember,
    approvalStatus: resolvedApproval
  };
};

const sanitizeConfig = (cfg) => {
  if (!cfg) return INITIAL_COMMUNITY_CONFIG;
  return {
    ...INITIAL_COMMUNITY_CONFIG,
    ...cfg,
    homeSummary: sanitizeBungText(
      cfg.homeSummary || INITIAL_COMMUNITY_CONFIG.homeSummary
    ),
    noticeTitle: sanitizeBungText(
      cfg.noticeTitle || INITIAL_COMMUNITY_CONFIG.noticeTitle
    ),
    noticeBody: sanitizeBungText(
      cfg.noticeBody || INITIAL_COMMUNITY_CONFIG.noticeBody
    ),
    regionAliases:
      cfg.regionAliases && typeof cfg.regionAliases === 'object' && !Array.isArray(cfg.regionAliases)
        ? cfg.regionAliases
        : {}
  };
};

const getDeletedMeetingIdSet = () => {
  const arr = readLocalJson(STORAGE_KEYS.deletedMeetingIds, []);
  return new Set(Array.isArray(arr) ? arr.map(String) : []);
};

const getLocalState = () => {
  const deletedSet = getDeletedMeetingIdSet();
  return {
    members: readLocalJson(STORAGE_KEYS.members, INITIAL_MEMBERS).map(
      sanitizeMember
    ),
    meetings: readLocalJson(STORAGE_KEYS.meetings, INITIAL_MEETINGS)
      .map(sanitizeMeetingItem)
      .filter((m) => m && !deletedSet.has(String(m.id))),
    scoreLogs: readLocalJson(STORAGE_KEYS.scoreLogs, INITIAL_SCORE_LOGS),
    communityConfig: sanitizeConfig(
      readLocalJson(STORAGE_KEYS.config, INITIAL_COMMUNITY_CONFIG)
    ),
    loginLogs: readLocalJson(STORAGE_KEYS.loginLogs, [])
  };
};

const notifyLocalListeners = () => {
  const snapshot = getLocalState();
  for (const listener of localListeners) {
    listener(snapshot);
  }
};

/**
 * Persists selected currentUserUid in localStorage for session continuity across page reloads.
 */
export const getSavedCurrentUserUid = () => {
  try {
    const val = localStorage.getItem(STORAGE_KEYS.currentUserUid);
    if (!val || val === '__NONE__') return null;
    return val;
  } catch {
    return null;
  }
};

export const saveCurrentUserUid = (uid) => {
  try {
    localStorage.setItem(STORAGE_KEYS.currentUserUid, uid || '__NONE__');
  } catch {
    // ignore storage errors
  }
};

/**
 * Deprecated: ensureFirestoreSeeded is disabled in production to protect live Firestore data.
 */
const ensureFirestoreSeeded = async () => {
  // no-op: live Firestore is the SSOT
};

/**
 * Subscribes to community data in real-time (Firestore onSnapshot or LocalStorage fallback).
 */
export const subscribeCommunityData = (onUpdate) => {
  // Always register localListener so that local state changes (create/update) immediately update React UI!
  localListeners.add(onUpdate);

  // Immediately notify listener with current local state
  onUpdate(getLocalState());

  if (!isFirebaseConfigured || !db) {
    // Ensure initial local state is saved once
    if (!localStorage.getItem(STORAGE_KEYS.members)) {
      writeLocalJson(STORAGE_KEYS.members, INITIAL_MEMBERS);
      writeLocalJson(STORAGE_KEYS.meetings, INITIAL_MEETINGS);
      writeLocalJson(STORAGE_KEYS.scoreLogs, INITIAL_SCORE_LOGS);
      writeLocalJson(STORAGE_KEYS.config, INITIAL_COMMUNITY_CONFIG);
      writeLocalJson(STORAGE_KEYS.loginLogs, []);
    }
    return () => {
      localListeners.delete(onUpdate);
    };
  }

  let currentData = getLocalState();

  // ensureFirestoreSeeded is completely disabled in production: live Firestore is the SSOT

  const handleSnapshotError = (err) => {
    console.warn('Firestore snapshot fallback to LocalStorage:', err.code);
    onUpdate(getLocalState());
  };

  const unsubMembers = onSnapshot(
    collection(db, 'members'),
    (snap) => {
      if (!snap.empty) {
        currentData = {
          ...currentData,
          members: snap.docs.map((d) => sanitizeMember(d.data()))
        };
        writeLocalJson(STORAGE_KEYS.members, currentData.members);
        onUpdate(currentData);
      }
    },
    handleSnapshotError
  );

  const unsubMeetings = onSnapshot(
    collection(db, 'meetings'),
    (snap) => {
      if (!snap.empty) {
        const deletedSet = getDeletedMeetingIdSet();
        currentData = {
          ...currentData,
          meetings: snap.docs
            .map((d) => {
              const raw = d.data();
              return sanitizeMeetingItem({
                ...raw,
                id: raw.id || d.id,
                _docId: d.id
              });
            })
            .filter((m) => m && !deletedSet.has(String(m.id)))
        };
        writeLocalJson(STORAGE_KEYS.meetings, currentData.meetings);
        onUpdate(currentData);
      }
    },
    handleSnapshotError
  );

  let isCancelled = false;

  getDocs(collection(db, 'scoreLogs'))
    .then((snap) => {
      if (isCancelled || snap.empty) return;
      currentData = {
        ...currentData,
        scoreLogs: snap.docs.map((d) => d.data())
      };
      writeLocalJson(STORAGE_KEYS.scoreLogs, currentData.scoreLogs);
      onUpdate(currentData);
    })
    .catch(handleSnapshotError);

  getDocs(collection(db, 'loginLogs'))
    .then((snap) => {
      if (isCancelled) return;
      currentData = {
        ...currentData,
        loginLogs: snap.docs.map((d) => {
          const item = d.data();
          return {
            ...item,
            uid: item.uid || d.id
          };
        })
      };
      writeLocalJson(STORAGE_KEYS.loginLogs, currentData.loginLogs);
      onUpdate(currentData);
    })
    .catch(handleSnapshotError);

  const unsubConfig = onSnapshot(
    doc(db, 'settings', 'community'),
    (snap) => {
      if (snap.exists()) {
        currentData = {
          ...currentData,
          communityConfig: sanitizeConfig(snap.data())
        };
        writeLocalJson(STORAGE_KEYS.config, currentData.communityConfig);
        onUpdate(currentData);
      }
    },
    handleSnapshotError
  );

  return () => {
    isCancelled = true;
    localListeners.delete(onUpdate);
    unsubMembers();
    unsubMeetings();
    unsubConfig();
  };
};

/**
 * Records or updates a Kakao login event (tracks date, uid, name, login count).
 * @param {string} uid - Kakao UID (e.g. 'kakao:12345678')
 * @param {string} [kakaoNickname] - Kakao profile nickname
 */
export const recordKakaoLogin = async (uid, kakaoNickname = '') => {
  if (!uid) return null;
  const nowIso = new Date().toISOString();
  const { loginLogs = [] } = getLocalState();

  const logsCopy = [...loginLogs];
  const existingIndex = logsCopy.findIndex((log) => log.uid === uid);
  let updatedLog;

  if (existingIndex >= 0) {
    const existing = logsCopy[existingIndex];
    updatedLog = {
      ...existing,
      uid,
      kakaoNickname: kakaoNickname || existing.kakaoNickname || '',
      lastLoginAt: nowIso,
      loginCount: (existing.loginCount || 1) + 1
    };
    logsCopy[existingIndex] = updatedLog;
  } else {
    updatedLog = {
      uid,
      kakaoNickname: kakaoNickname || '',
      firstLoginAt: nowIso,
      lastLoginAt: nowIso,
      loginCount: 1
    };
    logsCopy.unshift(updatedLog);
  }

  writeLocalJson(STORAGE_KEYS.loginLogs, logsCopy);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      const docId = uid.replace(/[/\\#?]/g, '_');
      await setDoc(doc(db, 'loginLogs', docId), updatedLog, { merge: true });
    } catch (err) {
      console.warn('Failed to record login log in Firestore:', err);
    }
  }

  return updatedLog;
};

const VISIT_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour

/**
 * Records a returning site visit by merging into the user's single `loginLogs/{uid}` document
 * with a 1-hour sessionStorage cooldown to avoid bloating Firestore writes/docs.
 */
export const recordSiteVisit = async (uid, displayName = '', platform = '') => {
  if (!uid) return null;
  const cleanUid = String(uid).trim();
  const storageKey = `heal_last_visit_${cleanUid}`;
  const nowMs = Date.now();

  if (typeof sessionStorage !== 'undefined') {
    try {
      const prevMs = Number(sessionStorage.getItem(storageKey) || 0);
      if (prevMs && nowMs - prevMs < VISIT_COOLDOWN_MS) {
        return null;
      }
      sessionStorage.setItem(storageKey, String(nowMs));
    } catch {
      // ignore storage errors
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  const { loginLogs = [] } = getLocalState();
  const logsCopy = [...loginLogs];
  const existingIndex = logsCopy.findIndex((log) => log.uid === cleanUid);
  let updatedLog;

  if (existingIndex >= 0) {
    const existing = logsCopy[existingIndex];
    updatedLog = {
      ...existing,
      uid: cleanUid,
      realName: displayName || existing.realName || '',
      platform: platform || existing.platform || '',
      lastVisitedAt: nowIso,
      visitCount: (Number(existing.visitCount) || 0) + 1
    };
    logsCopy[existingIndex] = updatedLog;
  } else {
    updatedLog = {
      uid: cleanUid,
      realName: displayName || '',
      platform: platform || '',
      firstLoginAt: nowIso,
      lastLoginAt: nowIso,
      lastVisitedAt: nowIso,
      loginCount: 0,
      visitCount: 1
    };
    logsCopy.unshift(updatedLog);
  }

  writeLocalJson(STORAGE_KEYS.loginLogs, logsCopy);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      const docId = cleanUid.replace(/[/\\#?]/g, '_');
      await setDoc(doc(db, 'loginLogs', docId), updatedLog, { merge: true });
    } catch (err) {
      console.warn('Failed to record site visit in Firestore:', err);
    }
  }

  return updatedLog;
};

/**
 * Registers a new member from Onboarding and returns the created member object.
 * @param {Object} form - Onboarding form values
 * @param {string} [customUid] - Optional pre-verified Kakao UID (e.g. 'kakao:12345678')
 */
export const registerOnboardingMember = async (form, customUid) => {
  const now = new Date();
  const year = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const newUid = customUid || `kakao:${Date.now()}`;

  const { members } = getLocalState();
  const linkReqName = form.linkRequestRealName?.trim() || '';
  const linkSourceUid = form.linkSourceUid || '';
  const isRequestingLink = Boolean(linkSourceUid || linkReqName);

  const newMember = {
    uid: newUid,
    realName: form.realName.trim(),
    legalName: (form.legalName || '').trim(),
    city: form.city.trim(),
    homeCity: (form.homeCity || form.city).trim(),
    maritalStatus: form.maritalStatus,
    gender: form.gender,
    role: 'Rookie',
    approvalStatus: 'pending',
    entryBadge: `${mm}${dd}`,
    joinedAt: `${year}-${mm}-${dd}`,
    customBadge: '',
    bankAccount: (form.bankAccount || '').trim(),
    isSimulation: Boolean(form.isSimulation),
    attendanceCount: 0,
    baseScore: 0,
    expeditionScore: 0,
    eventScore: 0,
    totalScore: 0,
    monthlyScore: 0,
    linkRequestRealName: linkReqName,
    linkRequestSourceUid: linkSourceUid,
    linkRequestType: form.linkRequestType || (linkSourceUid ? 'historical' : ''),
    linkRequestSubName: (form.linkRequestSubName || '').trim(),
    linkRequestStatus: isRequestingLink ? 'pending' : '',
    subUids: [],
    aliases: [],
    subCities: [],
    unlockedAlbums: []
  };

  writeLocalJson(STORAGE_KEYS.members, [...members, newMember]);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'members', newUid), newMember);
    } catch (err) {
      console.warn('Firestore write fallback (registerOnboardingMember):', err.code);
    }
  }

  return newMember;
};

/**
 * Creates a new approved member directly by an administrator (offline / pre-login friend registration).
 */
export const adminCreateMember = async (form) => {
  const cleanName = String(form?.realName || '').trim();
  if (!cleanName) {
    throw new Error('활동명을 입력해 주세요.');
  }

  const { members } = getLocalState();
  const duplicate = members.find(
    (m) => (m.realName || '').trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (duplicate) {
    throw new Error(`이미 등록된 활동명입니다: ${duplicate.realName}`);
  }

  const now = new Date();
  const defaultJoinedAt = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const joinedAt = String(form?.joinedAt || '').trim() || defaultJoinedAt;
  const dateDigits = joinedAt.replace(/\D/g, '');
  const derivedBadge =
    dateDigits.length >= 8 ? dateDigits.slice(4, 8) : `${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const entryBadge = String(form?.entryBadge || '').trim() || derivedBadge;

  const newUid = `manual:${Date.now()}`;
  const cleanCity = String(form?.city || '').trim();
  const cleanHomeCity = String(form?.homeCity || cleanCity).trim();

  const newMember = {
    uid: newUid,
    realName: cleanName,
    legalName: String(form?.legalName || '').trim(),
    city: cleanCity,
    homeCity: cleanHomeCity,
    maritalStatus: form?.maritalStatus || 'single',
    gender: form?.gender || '여',
    role: form?.role || 'Rookie',
    approvalStatus: 'approved',
    entryBadge,
    joinedAt,
    customBadge: '',
    bankAccount: '',
    isSimulation: false,
    attendanceCount: 0,
    baseScore: 0,
    expeditionScore: 0,
    eventScore: 0,
    totalScore: 0,
    monthlyScore: 0,
    subUids: [],
    aliases: [],
    subCities: [],
    unlockedAlbums: []
  };

  writeLocalJson(STORAGE_KEYS.members, [...members, newMember]);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'members', newUid), newMember);
    } catch (err) {
      console.warn('Firestore write fallback (adminCreateMember):', err.code);
    }
  }

  return newMember;
};

/**
 * Updates a member's own profile fields.
 */
export const updateMemberProfile = async (uid, updatedFields) => {
  const { members } = getLocalState();
  const nextMembers = members.map((m) =>
    m.uid === uid ? { ...m, ...updatedFields } : m
  );
  writeLocalJson(STORAGE_KEYS.members, nextMembers);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'members', uid), updatedFields);
    } catch (err) {
      console.warn('Firestore write fallback (updateMemberProfile):', err.code);
    }
  }
};

/**
 * Toggles meeting attendance application for a member (and syncs 1차 round participation).
 */
const buildToggleApplicantPatch = (meetingData, uid) => {
  const applicants = Array.isArray(meetingData?.applicants)
    ? meetingData.applicants
    : [];
  const exists = applicants.includes(uid);
  const nextApplicants = exists
    ? applicants.filter((id) => id !== uid)
    : [...applicants, uid];

  // Also sync 1st round participants by default when applying/cancelling
  const currentRounds = Array.isArray(meetingData?.rounds)
    ? meetingData.rounds
    : [];
  const nextRounds = currentRounds.map((r, idx) => {
    const rParts = Array.isArray(r.participants) ? r.participants : [];
    if (exists) {
      return { ...r, participants: rParts.filter((id) => id !== uid) };
    }
    if (idx === 0 && !rParts.includes(uid)) {
      return { ...r, participants: [...rParts, uid] };
    }
    return r;
  });

  return {
    applicants: nextApplicants,
    rounds: nextRounds
  };
};

export const toggleMeetingApplicant = async (meetingId, uid) => {
  const { meetings, members } = getLocalState();
  const target = meetings.find((m) => String(m.id) === String(meetingId));
  if (!target || target.status !== 'open') return;

  const currentMember = members.find((m) => m.uid === uid);
  if (!currentMember || currentMember.approvalStatus === 'pending' || currentMember.approvalStatus === 'rejected') {
    console.warn(`Meeting application blocked for unapproved member: ${uid}`);
    return;
  }

  let appliedPatch = buildToggleApplicantPatch(target, uid);

  if (isFirebaseConfigured && db) {
    try {
      const meetingRef = doc(db, 'meetings', String(meetingId));
      const txPatch = await runTransaction(db, async (tx) => {
        const snap = await tx.get(meetingRef);
        if (!snap.exists()) return null;
        const serverData = snap.data();
        if (serverData?.status !== 'open') return null;
        const nextPatch = buildToggleApplicantPatch(serverData, uid);
        tx.update(meetingRef, nextPatch);
        return nextPatch;
      });
      if (!txPatch) return;
      appliedPatch = txPatch;
    } catch (err) {
      console.warn('Firestore transaction failed (toggleMeetingApplicant):', err.code || err.message);
      throw new Error('모임 신청 저장에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  const nextMeetings = meetings.map((m) =>
    String(m.id) === String(meetingId) ? { ...m, ...appliedPatch } : m
  );
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  notifyLocalListeners();
};

/**
 * Extracts a short city/region keyword from a free-form location string for 7-region expedition scoring.
 */
const extractRegionFromLocationInput = (rawInput, fallbackCity = '서울') => {
  const clean = String(rawInput || '').trim();
  if (!clean) return fallbackCity || '서울';

  for (const group of REGION_GROUPS) {
    const matched = group.keywords.find((kw) => clean.includes(kw));
    if (matched) return matched;
  }
  return clean.split(/\s+/)[0] || fallbackCity || '서울';
};

/**
 * Creates a new schedule/meeting with YYMMDD + 01 ID format and multi-round structure.
 */
export const createMeeting = async (hostUid, meetingInput) => {
  const { meetings, members } = getLocalState();
  const hostMember = members.find((m) => m.uid === hostUid);
  const dateOnly = meetingInput.dateOnly || '2026-11-04';
  const endDateOnly = meetingInput.endDateOnly || dateOnly;
  const allDay = Boolean(meetingInput.allDay);
  const requestAttendance =
    meetingInput.requestAttendance !== undefined
      ? Boolean(meetingInput.requestAttendance)
      : true;
  const startTime = allDay ? '00:00' : meetingInput.startTime || '12:00';
  const endTime = allDay ? '23:59' : meetingInput.endTime || '13:00';
  const combinedDate = `${dateOnly} ${startTime}`;
  const newId = generateMeetingId(dateOnly, meetings);

  const rawPlaceInput = (
    meetingInput.placeDetail ??
    meetingInput.location ??
    ''
  ).trim();
  const resolvedLocation = rawPlaceInput
    ? extractRegionFromLocationInput(rawPlaceInput, '')
    : '';

  const inputRounds = !requestAttendance
    ? []
    : Array.isArray(meetingInput.rounds) && meetingInput.rounds.length > 0
      ? meetingInput.rounds.map((r, idx) => ({
          id: r.id || `r-${idx + 1}`,
          label: `${idx + 1}차`,
          placeName: (r.placeName || rawPlaceInput).trim(),
          mapUrl: (r.mapUrl || '').trim(),
          participants: Array.isArray(r.participants)
            ? r.participants
            : idx === 0
              ? [hostUid]
              : [],
          payerUid: r.payerUid || meetingInput.treasurerUid || hostUid,
          cost: Number(r.cost) || 0,
          receiptUrl: r.receiptUrl || '',
          isGoldenBell: Boolean(r.isGoldenBell),
          goldenBellUid: r.goldenBellUid || ''
        }))
      : [
          {
            id: 'r-1',
            label: '1차',
            placeName: rawPlaceInput,
            mapUrl: '',
            participants: [hostUid],
            payerUid: meetingInput.treasurerUid || hostUid,
            cost: 0,
            receiptUrl: '',
            isGoldenBell: false,
            goldenBellUid: ''
          }
        ];

  const placeDetection = detectRegionFromText(rawPlaceInput);
  const titleDetection = detectRegionFromText(meetingInput.title);
  const round1Detection = detectRegionFromText(inputRounds[0]?.placeName);
  const bestDetection = placeDetection.recognized
    ? placeDetection
    : titleDetection.recognized
    ? titleDetection
    : round1Detection;
  const autoDetectedRegion = bestDetection.recognized ? bestDetection.group.name : '';
  const finalRegion = (meetingInput.region || autoDetectedRegion || resolvedLocation || '').trim();

  const isSecretMeeting = meetingInput.visibility === 'secret';

  const created = {
    id: newId,
    title: sanitizeBungText(meetingInput.title.trim()),
    dateOnly,
    endDateOnly,
    startTime,
    endTime,
    allDay,
    reminder: meetingInput.reminder || '15분 전',
    requestAttendance,
    date: combinedDate,
    location: resolvedLocation,
    placeDetail: rawPlaceInput,
    region: finalRegion,
    hostUid,
    treasurerUid: requestAttendance ? meetingInput.treasurerUid || hostUid : '',
    type: meetingInput.type || 'Casual',
    status: 'open',
    visibility: isSecretMeeting ? 'secret' : 'public',
    inviteToken: isSecretMeeting
      ? meetingInput.inviteToken || generateInviteToken('sec')
      : '',
    allowedUids: isSecretMeeting
      ? Array.from(
          new Set([hostUid, ...(meetingInput.allowedUids || [])].filter(Boolean))
        )
      : [],
    scoreEnabled: requestAttendance
      ? isSecretMeeting
        ? Boolean(meetingInput.scoreEnabled)
        : true
      : false,
    applicants: requestAttendance ? [hostUid] : [],
    confirmedParticipants: [],
    description: (meetingInput.description || '').trim(),
    roundingRule: 'floor100',
    rounds: inputRounds,
    sponsorships: [],
    manualAmounts: {},
    paymentStatuses: {},
    safeReturns: {},
    likes: [],
    comments: [],
    album: [],
    randomBoxConfig: meetingInput.randomBoxConfig || {
      enabled: true,
      requiredBoxes: 1,
      quizQuestion: meetingInput.quizQuestion || '',
      quizAnswer: meetingInput.quizAnswer || '',
      minMetCount: 3,
      minAttendanceCount: 10
    }
  };

  const deletedSetForCreate = getDeletedMeetingIdSet();
  if (deletedSetForCreate.has(String(created.id))) {
    deletedSetForCreate.delete(String(created.id));
    writeLocalJson(STORAGE_KEYS.deletedMeetingIds, Array.from(deletedSetForCreate));
  }

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'meetings', created.id), created);
    } catch (err) {
      console.warn('Firestore write failed (createMeeting):', err.code || err.message);
      throw new Error('모임 생성 저장에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  writeLocalJson(STORAGE_KEYS.meetings, [created, ...meetings]);
  notifyLocalListeners();
  return created;
};

/**
 * Updates any field of a meeting (info, rounds, sponsorships, manualAmounts, paymentStatuses, safeReturns).
 */
export const updateMeetingDetails = async (meetingId, patch) => {
  const { meetings } = getLocalState();
  const nextMeetings = meetings.map((m) =>
    String(m.id) === String(meetingId) ? { ...m, ...patch } : m
  );
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'meetings', String(meetingId)), patch);
    } catch (err) {
      console.warn('Firestore write fallback (updateMeetingDetails):', err.code);
    }
  }
};

/**
 * Joins a Healing78 secret meeting via invite token (adds uid to allowedUids).
 */
export const joinSecretMeetingByInvite = async (meetingId, uid, token) => {
  if (!meetingId || !uid) {
    throw new Error('모임 또는 사용자 정보가 올바르지 않습니다.');
  }
  const targetStr = String(meetingId);
  const cleanToken = String(token || '').trim();
  const { meetings } = getLocalState();

  if (isFirebaseConfigured && db) {
    const meetingRef = doc(db, 'meetings', targetStr);
    const serverMeeting = await runTransaction(db, async (tx) => {
      const snap = await tx.get(meetingRef);
      if (!snap.exists()) {
        throw new Error('모임을 찾을 수 없습니다.');
      }
      const data = snap.data();
      if (data.visibility !== 'secret') {
        return { ...data, id: data.id || snap.id };
      }
      if (!cleanToken || data.inviteToken !== cleanToken) {
        throw new Error('유효하지 않거나 만료된 초대 링크입니다.');
      }
      const nextAllowed = Array.from(
        new Set([...(Array.isArray(data.allowedUids) ? data.allowedUids : []), uid])
      );
      tx.update(meetingRef, { allowedUids: arrayUnion(uid) });
      return { ...data, id: data.id || snap.id, allowedUids: nextAllowed };
    });

    const nextMeetings = meetings.some((m) => String(m.id) === targetStr)
      ? meetings.map((m) =>
          String(m.id) === targetStr ? { ...m, ...serverMeeting } : m
        )
      : [serverMeeting, ...meetings];
    writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
    notifyLocalListeners();
    return serverMeeting;
  }

  const localTarget = meetings.find((m) => String(m.id) === targetStr);
  if (!localTarget) {
    throw new Error('모임을 찾을 수 없습니다.');
  }
  if (localTarget.visibility !== 'secret') {
    return localTarget;
  }
  if (!cleanToken || localTarget.inviteToken !== cleanToken) {
    throw new Error('유효하지 않거나 만료된 초대 링크입니다.');
  }
  const nextAllowed = Array.from(
    new Set([...(Array.isArray(localTarget.allowedUids) ? localTarget.allowedUids : []), uid])
  );
  const updated = { ...localTarget, allowedUids: nextAllowed };
  const nextMeetings = meetings.map((m) =>
    String(m.id) === targetStr ? updated : m
  );
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  notifyLocalListeners();
  return updated;
};

/**
 * Regenerates inviteToken for a Healing78 secret meeting.
 */
export const regenerateSecretMeetingToken = async (meetingId) => {
  if (!meetingId) return '';
  const targetStr = String(meetingId);
  const nextToken = generateInviteToken('sec');

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'meetings', targetStr), {
        inviteToken: nextToken
      });
    } catch (err) {
      console.warn('Firestore write failed (regenerateSecretMeetingToken):', err.code || err.message);
      throw new Error('초대 링크 재발급에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  const { meetings } = getLocalState();
  const nextMeetings = meetings.map((m) =>
    String(m.id) === targetStr ? { ...m, inviteToken: nextToken } : m
  );
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  notifyLocalListeners();
  return nextToken;
};

/**
 * Atomically records a member's visit to the meeting lounge using Firestore arrayUnion
 * so concurrent entries or stale local caches never overwrite other visitors.
 */
export const recordLoungeVisitor = async (meetingId, uid) => {
  if (!meetingId || !uid) return;
  const targetStr = String(meetingId);
  const { meetings } = getLocalState();
  let changed = false;
  const nextMeetings = meetings.map((m) => {
    if (String(m.id) !== targetStr) return m;
    const current = Array.isArray(m.loungeVisitors) ? m.loungeVisitors : [];
    if (current.includes(uid)) return m;
    changed = true;
    return {
      ...m,
      loungeVisitors: [...current, uid]
    };
  });

  if (changed) {
    writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
    notifyLocalListeners();
  }

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'meetings', targetStr), {
        loungeVisitors: arrayUnion(uid)
      });
    } catch (err) {
      console.warn('Firestore write fallback (recordLoungeVisitor):', err.code);
    }
  }
};

/**
 * Deletes a meeting from Firestore and local storage.
 */
export const deleteMeeting = async (meetingId) => {
  const targetStr = String(meetingId);
  const { meetings } = getLocalState();
  const targetObj = meetings.find((m) => String(m.id) === targetStr);
  const deletedSet = getDeletedMeetingIdSet();
  deletedSet.add(targetStr);
  writeLocalJson(STORAGE_KEYS.deletedMeetingIds, Array.from(deletedSet));

  const nextMeetings = meetings.filter(
    (m) => String(m.id) !== targetStr
  );
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await deleteDoc(doc(db, 'meetings', targetStr));
      if (targetObj?._docId && String(targetObj._docId) !== targetStr) {
        await deleteDoc(doc(db, 'meetings', String(targetObj._docId)));
      }
    } catch (err) {
      console.warn('Firestore write fallback (deleteMeeting):', err.code);
    }
  }
};

/**
 * Admin: Full creation or comprehensive edit of any meeting data.
 * Supports title, dates, times, location, placeDetail, hostUid, treasurerUid,
 * status, applicants, confirmedParticipants, rounds, and settlement.
 */
export const adminSaveFullMeeting = async (meetingInput) => {
  const { meetings } = getLocalState();
  const isEditing = Boolean(
    meetingInput.id && meetings.some((m) => String(m.id) === String(meetingInput.id))
  );
  const dateOnly = meetingInput.dateOnly || new Date().toISOString().slice(0, 10);
  const targetId = isEditing ? String(meetingInput.id) : generateMeetingId(dateOnly, meetings);

  const deletedSet = getDeletedMeetingIdSet();
  if (deletedSet.has(String(targetId))) {
    deletedSet.delete(String(targetId));
    writeLocalJson(STORAGE_KEYS.deletedMeetingIds, Array.from(deletedSet));
  }
  const existing = isEditing ? meetings.find((m) => String(m.id) === String(meetingInput.id)) : null;

  const resolvedRounds =
    Array.isArray(meetingInput.rounds) && meetingInput.rounds.length > 0
      ? meetingInput.rounds.map((r, idx) => ({
          id: r.id || `r-${idx + 1}`,
          label: r.label || `${idx + 1}차`,
          placeName: (r.placeName || '').trim(),
          mapUrl: (r.mapUrl || '').trim(),
          participants: Array.isArray(r.participants) ? r.participants : [],
          payerUid: r.payerUid || meetingInput.treasurerUid || meetingInput.hostUid || '',
          cost: Number(r.cost) || 0,
          receiptUrl: r.receiptUrl || '',
          isGoldenBell: Boolean(r.isGoldenBell),
          goldenBellUid: r.goldenBellUid || ''
        }))
      : existing?.rounds || [
          {
            id: 'r-1',
            label: '1차',
            placeName: (meetingInput.placeDetail || '').trim(),
            mapUrl: '',
            participants: meetingInput.applicants || [],
            payerUid: meetingInput.treasurerUid || meetingInput.hostUid || '',
            cost: 0,
            receiptUrl: '',
            isGoldenBell: false,
            goldenBellUid: ''
          }
        ];

  const sanitized = {
    ...(existing || {}),
    id: targetId,
    title: sanitizeBungText((meetingInput.title || '벙 모임').trim()),
    dateOnly,
    endDateOnly: meetingInput.endDateOnly || dateOnly,
    startTime: meetingInput.startTime || '19:00',
    endTime: meetingInput.endTime || '23:00',
    allDay: Boolean(meetingInput.allDay),
    date: `${dateOnly} ${meetingInput.allDay ? '00:00' : meetingInput.startTime || '19:00'}`,
    location: (meetingInput.location || '서울').trim(),
    placeDetail: (meetingInput.placeDetail || '').trim(),
    region: (meetingInput.region || existing?.region || '').trim(),
    hostUid: meetingInput.hostUid || existing?.hostUid || '',
    treasurerUid:
      meetingInput.treasurerUid !== undefined
        ? meetingInput.treasurerUid
        : existing?.treasurerUid || '',
    status: meetingInput.status || existing?.status || 'open',
    type: meetingInput.type || existing?.type || 'Casual',
    description: (
      meetingInput.description !== undefined
        ? meetingInput.description
        : existing?.description || ''
    ).trim(),
    applicants: Array.isArray(meetingInput.applicants)
      ? meetingInput.applicants
      : existing?.applicants || [],
    confirmedParticipants: Array.isArray(meetingInput.confirmedParticipants)
      ? meetingInput.confirmedParticipants
      : existing?.confirmedParticipants || (meetingInput.status === 'settled' ? meetingInput.applicants : []),
    rounds: resolvedRounds,
    settlement: meetingInput.settlement || existing?.settlement || null,
    likes: existing?.likes || [],
    comments: existing?.comments || [],
    album: existing?.album || [],
    loungeVisitors: Array.isArray(existing?.loungeVisitors)
      ? existing.loungeVisitors
      : []
  };

  const nextMeetings = isEditing
    ? meetings.map((m) => (String(m.id) === String(targetId) ? sanitized : m))
    : [sanitized, ...meetings];

  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'meetings', String(targetId)), sanitized, { merge: true });
    } catch (err) {
      console.warn('Firestore write fallback (adminSaveFullMeeting):', err.code);
    }
  }

  return sanitized;
};

/**
 * Settles an open meeting: updates meeting status to 'settled', awards points (+1 base, +2 expedition),
 * increments attendanceCount, and records score logs atomically.
 */
export const settleMeetingWithScores = async (
  meetingId,
  confirmedUids,
  currentMembers,
  currentMeetings,
  overrideLocation = ''
) => {
  const targetMeeting = currentMeetings.find((m) => m.id === meetingId);
  if (!targetMeeting || targetMeeting.status === 'settled') return;

  const regionAliases = getLocalState().communityConfig?.regionAliases || {};
  const detected = detectMeetingRegion(targetMeeting, regionAliases);
  const resolvedLocation =
    (overrideLocation || '').trim() ||
    detected.matchedKeyword ||
    (targetMeeting.location || '').trim() ||
    (targetMeeting.placeDetail || '').trim();

  const todayStr = new Date().toISOString().slice(0, 10);
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const returnTimeStr = `${hh}:${mm} 귀가완료`;

  const newLogs = [];

  // 1. 미입금자 일괄 완료 처리 (귀가완료 시간은 본인이 직접 입력한 기록만 보존)
  const nextSafeReturns = { ...(targetMeeting.safeReturns || {}) };
  const nextPaymentStatuses = { ...(targetMeeting.paymentStatuses || {}) };
  const nextDepositStatuses = { ...(targetMeeting.depositStatuses || {}) };

  confirmedUids.forEach((uid) => {
    nextPaymentStatuses[uid] = { paid: true, confirmed: true };
    nextDepositStatuses[uid] = { paid: true, confirmed: true };
  });

  const uniqueConfirmedUids = Array.from(new Set((confirmedUids || []).filter(Boolean)));
  const numRounds = Math.max(1, (targetMeeting.rounds || []).length);
  const endMetroStep = numRounds + 1;
  const endedRounds = (targetMeeting.rounds || []).map((r) => ({
    ...r,
    status: 'ended'
  }));

  // Secret meetings with scoreEnabled === false only settle finances/status without touching member scores or scoreLogs
  if (!isHealing78ScoredMeeting(targetMeeting)) {
    const meetingUpdatePatch = {
      status: 'settled',
      metroStep: endMetroStep,
      rounds: endedRounds,
      confirmedParticipants: confirmedUids,
      safeReturns: nextSafeReturns,
      paymentStatuses: nextPaymentStatuses,
      depositStatuses: nextDepositStatuses,
      ...(resolvedLocation ? { location: resolvedLocation } : {})
    };
    const nextMeetingsUnscored = currentMeetings.map((m) =>
      m.id === meetingId ? { ...m, ...meetingUpdatePatch } : m
    );

    if (isFirebaseConfigured && db) {
      try {
        await updateDoc(doc(db, 'meetings', meetingId), meetingUpdatePatch);
      } catch (err) {
        console.warn('Firestore write failed (settleMeetingWithScores-unscored):', err.code || err.message);
        throw new Error('정산 결과 저장에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
      }
    }

    writeLocalJson(STORAGE_KEYS.meetings, nextMeetingsUnscored);
    notifyLocalListeners();
    return;
  }

  const isScoreEligible = isMeetingEligibleForBungScore(uniqueConfirmedUids.length);

  const updatedMembers = currentMembers.map((member) => {
    if (!uniqueConfirmedUids.includes(member.uid)) return member;
    const calc = calculateMeetingScoreForMember(
      member,
      resolvedLocation,
      regionAliases,
      { participantCount: uniqueConfirmedUids.length }
    );

    if (isScoreEligible) {
      newLogs.push({
        id: `log-${Date.now()}-${member.uid}`,
        meetingId: meetingId,
        uid: member.uid,
        type: 'meeting',
        title: `${targetMeeting.title} 참석 확정${
          calc.isOverseas
            ? ' (해외 원정 +2점)'
            : calc.isExpedition
              ? ` (${calc.label})`
              : ''
        }`,
        baseDelta: calc.base,
        expeditionDelta: calc.expedition,
        eventDelta: 0,
        totalDelta: calc.total,
        date: todayStr
      });
    }

    const isSpecialRole = [
      'Leader',
      'Deputy',
      'VIP',
      'OnLeave',
      'Withdrawn',
      'Wanderer',
      'Expelled'
    ].includes(member.role);
    const isRookie =
      !isSpecialRole &&
      (member.role === 'Rookie' || (member.attendanceCount || 0) === 0);
    const nextRole = isRookie ? 'Member' : member.role;
    return {
      ...member,
      role: nextRole,
      attendanceCount: member.attendanceCount + 1,
      baseScore: member.baseScore + calc.base,
      expeditionScore: member.expeditionScore + calc.expedition,
      totalScore: member.totalScore + calc.total,
      monthlyScore: (member.monthlyScore || 0) + calc.total
    };
  });

  const memberScoreSnapshots = {};
  for (const uid of uniqueConfirmedUids) {
    const mem = currentMembers.find((m) => m.uid === uid);
    if (!mem) continue;
    const calc = calculateMeetingScoreForMember(
      mem,
      resolvedLocation,
      regionAliases,
      { participantCount: uniqueConfirmedUids.length }
    );
    const earned = isScoreEligible ? Number(calc.total ?? calc.score ?? 1) : 0;
    const beforeScore = getMemberTotalScore(mem);
    const afterScore = beforeScore + earned;
    const isSpecial = ['Leader', 'Deputy', 'VIP', 'OnLeave', 'Withdrawn', 'Wanderer', 'Expelled'].includes(mem.role);
    const isRookie = !isSpecial && (mem.role === 'Rookie' || (mem.attendanceCount || 0) === 0);
    memberScoreSnapshots[uid] = {
      beforeScore,
      afterScore,
      earned,
      isRookiePromotion: isRookie
    };
  }

  const rookiePromotedUids = confirmedUids.filter((uid) => {
    const mem = currentMembers.find((m) => m.uid === uid);
    if (!mem) return false;
    const isSpecial = [
      'Leader',
      'Deputy',
      'VIP',
      'OnLeave',
      'Withdrawn',
      'Wanderer',
      'Expelled'
    ].includes(mem.role);
    return !isSpecial && (mem.role === 'Rookie' || (mem.attendanceCount || 0) === 0);
  });

  const nextMeetings = currentMeetings.map((m) =>
    m.id === meetingId
      ? {
          ...m,
          status: 'settled',
          metroStep: endMetroStep,
          rounds: endedRounds,
          confirmedParticipants: confirmedUids,
          rookiePromotedUids,
          memberScoreSnapshots,
          safeReturns: nextSafeReturns,
          paymentStatuses: nextPaymentStatuses,
          depositStatuses: nextDepositStatuses,
          ...(resolvedLocation ? { location: resolvedLocation } : {})
        }
      : m
  );
  const { scoreLogs } = getLocalState();

  if (isFirebaseConfigured && db) {
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'meetings', meetingId), {
        status: 'settled',
        metroStep: endMetroStep,
        rounds: endedRounds,
        confirmedParticipants: confirmedUids,
        rookiePromotedUids,
        memberScoreSnapshots,
        safeReturns: nextSafeReturns,
        paymentStatuses: nextPaymentStatuses,
        depositStatuses: nextDepositStatuses,
        ...(resolvedLocation ? { location: resolvedLocation } : {})
      });

      for (const member of updatedMembers) {
        if (confirmedUids.includes(member.uid)) {
          batch.set(doc(db, 'members', member.uid), member);
        }
      }

      for (const log of newLogs) {
        batch.set(doc(db, 'scoreLogs', log.id), log);
      }

      await batch.commit();
    } catch (err) {
      console.warn('Firestore write failed (settleMeetingWithScores):', err.code || err.message);
      throw new Error('정산 결과 저장에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  writeLocalJson(STORAGE_KEYS.members, updatedMembers);
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  writeLocalJson(STORAGE_KEYS.scoreLogs, [...newLogs, ...scoreLogs]);
  notifyLocalListeners();
};

/**
 * Rollback settled meeting to open status (Admin: Re-open for edit)
 * Safely reverts points, attendanceCount, and removes meeting score logs.
 */
export const rollbackMeetingSettlement = async (
  meetingId,
  currentMembers,
  currentMeetings
) => {
  const targetMeeting = currentMeetings.find((m) => m.id === meetingId);
  if (!targetMeeting || targetMeeting.status !== 'settled') return;

  if (!isHealing78ScoredMeeting(targetMeeting)) {
    const nextMeetings = currentMeetings.map((m) =>
      m.id === meetingId ? { ...m, status: 'open' } : m
    );

    if (isFirebaseConfigured && db) {
      try {
        await updateDoc(doc(db, 'meetings', meetingId), {
          status: 'open'
        });
      } catch (err) {
        console.warn('Firestore write failed (rollbackMeetingSettlement-unscored):', err.code || err.message);
        throw new Error('정산 롤백 저장에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
      }
    }

    writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
    notifyLocalListeners();
    return;
  }

  const { scoreLogs } = getLocalState();
  const confirmedUids = targetMeeting.confirmedParticipants || [];

  // Find logs generated by this meeting settlement
  const meetingLogs = scoreLogs.filter(
    (l) => l.meetingId === meetingId || (l.type === 'meeting' && l.title && l.title.includes(targetMeeting.title))
  );

  // Map delta per member to revert
  const memberDeltas = {};
  meetingLogs.forEach((l) => {
    if (!memberDeltas[l.uid]) {
      memberDeltas[l.uid] = { base: 0, expedition: 0, total: 0 };
    }
    memberDeltas[l.uid].base += (l.baseDelta || 0);
    memberDeltas[l.uid].expedition += (l.expeditionDelta || 0);
    memberDeltas[l.uid].total += (l.totalDelta || 0);
  });

  const wasScoreEligible = isMeetingEligibleForBungScore(
    Array.from(new Set(confirmedUids.filter(Boolean))).length
  );

  const updatedMembers = currentMembers.map((member) => {
    if (!confirmedUids.includes(member.uid)) return member;
    const snapEarned = targetMeeting.memberScoreSnapshots?.[member.uid]?.earned;
    const defaultDelta =
      snapEarned === 0 || !wasScoreEligible
        ? { base: 0, expedition: 0, total: 0 }
        : { base: 1, expedition: 0, total: 1 };
    const delta = memberDeltas[member.uid] || defaultDelta;
    const nextAttCount = Math.max(0, member.attendanceCount - 1);
    // If attendee was promoted from Rookie and now has 0 attendance, revert to Rookie
    const nextRole = (nextAttCount === 0 && member.role === 'Member') ? 'Rookie' : member.role;

    return {
      ...member,
      role: nextRole,
      attendanceCount: nextAttCount,
      baseScore: Math.max(0, member.baseScore - delta.base),
      expeditionScore: Math.max(0, member.expeditionScore - delta.expedition),
      totalScore: Math.max(0, member.totalScore - delta.total),
      monthlyScore: Math.max(0, (member.monthlyScore || 0) - delta.total)
    };
  });

  const remainingLogs = scoreLogs.filter(
    (l) => !(l.meetingId === meetingId || (l.type === 'meeting' && l.title && l.title.includes(targetMeeting.title)))
  );

  const nextMeetings = currentMeetings.map((m) =>
    m.id === meetingId
      ? {
          ...m,
          status: 'open'
        }
      : m
  );

  if (isFirebaseConfigured && db) {
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'meetings', meetingId), {
        status: 'open'
      });

      for (const member of updatedMembers) {
        if (confirmedUids.includes(member.uid)) {
          batch.set(doc(db, 'members', member.uid), member);
        }
      }

      for (const log of meetingLogs) {
        batch.delete(doc(db, 'scoreLogs', log.id));
      }

      await batch.commit();
    } catch (err) {
      console.warn('Firestore write failed (rollbackMeetingSettlement):', err.code || err.message);
      throw new Error('정산 롤백 저장에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  writeLocalJson(STORAGE_KEYS.members, updatedMembers);
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  writeLocalJson(STORAGE_KEYS.scoreLogs, remainingLogs);
  notifyLocalListeners();
};

/**
 * Admin: updates member role or customBadge.
 */
export const adminUpdateMember = async (targetUid, patch) => {
  const { members } = getLocalState();
  const nextMembers = members.map((m) =>
    m.uid === targetUid ? { ...m, ...patch } : m
  );
  writeLocalJson(STORAGE_KEYS.members, nextMembers);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'members', targetUid), patch);
    } catch (err) {
      console.warn('Firestore write fallback (adminUpdateMember):', err.code);
    }
  }
};

/**
 * Admin: manually grants or deducts event score and logs the reason.
 */
export const adminAdjustEventScore = async (
  targetUid,
  delta,
  reason,
  currentMembers
) => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const logEntry = {
    id: `log-${Date.now()}`,
    uid: targetUid,
    type: 'event',
    title: `[운영진 이벤트] ${reason}`,
    baseDelta: 0,
    expeditionDelta: 0,
    eventDelta: delta,
    totalDelta: delta,
    date: todayStr
  };

  const targetMember = currentMembers.find((m) => m.uid === targetUid);
  if (!targetMember) return;

  const updatedMember = {
    ...targetMember,
    eventScore: targetMember.eventScore + delta,
    totalScore: targetMember.totalScore + delta,
    monthlyScore: (targetMember.monthlyScore || 0) + delta
  };

  const nextMembers = currentMembers.map((m) =>
    m.uid === targetUid ? updatedMember : m
  );
  const { scoreLogs } = getLocalState();

  writeLocalJson(STORAGE_KEYS.members, nextMembers);
  writeLocalJson(STORAGE_KEYS.scoreLogs, [logEntry, ...scoreLogs]);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'members', targetUid), updatedMember);
      batch.set(doc(db, 'scoreLogs', logEntry.id), logEntry);
      await batch.commit();
    } catch (err) {
      console.warn('Firestore write fallback (adminAdjustEventScore):', err.code);
    }
  }
};

/**
 * Permanently deletes a member (e.g. duplicate account removal).
 * When actorUid is provided, enforces Leader-or-above permission.
 * Also removes the deleted UID from open meetings' applicants and round participants.
 */
export const deleteMember = async (targetUid, actorUid = '') => {
  const { members, meetings, communityConfig } = getLocalState();
  const target = members.find((m) => m.uid === targetUid);
  if (!target) return;

  if (actorUid) {
    const actor = members.find((m) => m.uid === actorUid);
    if (!canDeleteMember(actor, target, communityConfig)) {
      throw new Error('방장 이상만 회원을 삭제할 수 있습니다.');
    }
  }

  const nextMembers = members.filter((m) => m.uid !== targetUid);
  writeLocalJson(STORAGE_KEYS.members, nextMembers);

  const changedMeetings = [];
  const nextMeetings = meetings.map((mtg) => {
    if (mtg.status !== 'open') return mtg;
    const hasApplicant = (mtg.applicants || []).includes(targetUid);
    const hasRoundPart =
      Array.isArray(mtg.rounds) &&
      mtg.rounds.some((r) => (r.participants || []).includes(targetUid));
    if (!hasApplicant && !hasRoundPart) return mtg;

    const updatedMtg = {
      ...mtg,
      applicants: (mtg.applicants || []).filter((uid) => uid !== targetUid),
      rounds: Array.isArray(mtg.rounds)
        ? mtg.rounds.map((r) => ({
            ...r,
            participants: (r.participants || []).filter((uid) => uid !== targetUid)
          }))
        : mtg.rounds
    };
    changedMeetings.push(updatedMtg);
    return updatedMtg;
  });

  if (changedMeetings.length > 0) {
    writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  }
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await deleteDoc(doc(db, 'members', targetUid));
      for (const mtg of changedMeetings) {
        await updateDoc(doc(db, 'meetings', String(mtg.id)), {
          applicants: mtg.applicants,
          rounds: mtg.rounds
        });
      }
    } catch (err) {
      console.warn('Firestore deleteMember error:', err);
    }
  }
};

/**
 * Reassigns an existing member's data to a new Kakao UID (account transfer / merge).
 */
export const reassignMemberUid = async (oldUid, newUid) => {
  if (!oldUid || !newUid) {
    throw new Error('원본 계정과 이전받을 새 계정을 모두 선택해 주세요.');
  }
  const cleanOldUid = String(oldUid).trim();
  const cleanNewUid = String(newUid).trim();
  if (cleanOldUid === cleanNewUid) {
    throw new Error('원본 계정과 이전받을 새 계정의 UID가 동일합니다.');
  }

  const { members, meetings, communityConfig, scoreLogs } = getLocalState();
  const target = members.find((m) => m.uid === cleanOldUid);
  if (!target) {
    throw new Error(`원본 회원 (${cleanOldUid}) 데이터를 찾을 수 없습니다.`);
  }
  const destination = members.find((m) => m.uid === cleanNewUid);

  const combinedTotalScore = (target.totalScore || 0) + (destination?.totalScore || 0);
  const combinedAttendance = (target.attendanceCount || 0) + (destination?.attendanceCount || 0);
  const combinedHostCount = (target.hostCount || 0) + (destination?.hostCount || 0);
  const combinedBaseScore = (target.baseScore || 0) + (destination?.baseScore || 0);
  const combinedExpeditionScore = (target.expeditionScore || 0) + (destination?.expeditionScore || 0);
  const combinedEventScore = (target.eventScore || 0) + (destination?.eventScore || 0);

  // Role resolution
  let resolvedRole = target.role;
  if (target.role === 'Leader' || destination?.role === 'Leader') {
    resolvedRole = 'Leader';
  } else if (target.role === 'Admin' || destination?.role === 'Admin') {
    resolvedRole = 'Admin';
  } else if (combinedTotalScore >= 100 || target.role === 'VIP' || destination?.role === 'VIP') {
    resolvedRole = 'VIP';
  } else if (target.role && !['Rookie', 'Withdrawn', 'Wanderer'].includes(target.role)) {
    resolvedRole = target.role;
  } else {
    resolvedRole = destination?.role || 'Member';
  }

  // Pick the earlier joined date
  let resolvedJoinedAt = target.joinedAt || destination?.joinedAt || '2024-01-26';
  if (target.joinedAt && destination?.joinedAt) {
    resolvedJoinedAt = target.joinedAt < destination.joinedAt ? target.joinedAt : destination.joinedAt;
  }

  const updatedTarget = {
    ...target,
    ...(destination || {}),
    uid: cleanNewUid,
    realName: target.realName || destination?.realName || '',
    role: resolvedRole,
    totalScore: combinedTotalScore,
    attendanceCount: combinedAttendance,
    hostCount: combinedHostCount,
    baseScore: combinedBaseScore,
    expeditionScore: combinedExpeditionScore,
    eventScore: combinedEventScore,
    joinedAt: resolvedJoinedAt,
    entryBadge: target.entryBadge || destination?.entryBadge || '',
    customBadge: destination?.customBadge || target.customBadge || '',
    homeCity: (destination?.homeCity && destination.homeCity !== '경기') ? destination.homeCity : (target.homeCity || destination?.homeCity || '수원'),
    city: (destination?.city && destination.city !== '경기') ? destination.city : (target.city || destination?.city || '수원'),
    gender: destination?.gender || target.gender || '남',
    maritalStatus: destination?.maritalStatus || target.maritalStatus || 'single',
    legalName: destination?.legalName || target.legalName || '',
    phone: destination?.phone || target.phone || '',
    bankAccount: destination?.bankAccount || target.bankAccount || '',
    photoURL: destination?.photoURL || target.photoURL || '',
    profileImageUrl: destination?.profileImageUrl || target.profileImageUrl || '',
    linkRequestRealName: '',
    linkRequestSourceUid: '',
    linkRequestStatus: '',
    approvalStatus: 'approved',
    subUids: Array.from(new Set([
      ...(target.subUids || []),
      ...(destination?.subUids || []),
      cleanOldUid
    ]))
  };

  const nextMembers = members
    .filter((m) => m.uid !== cleanOldUid && m.uid !== cleanNewUid)
    .concat(updatedTarget);

  const changedMeetings = [];
  const nextMeetings = meetings.map((mtg) => {
    let changed = false;
    let nextMtg = { ...mtg };
    if (nextMtg.hostUid === cleanOldUid) {
      nextMtg.hostUid = cleanNewUid;
      changed = true;
    }
    if (nextMtg.treasurerUid === cleanOldUid) {
      nextMtg.treasurerUid = cleanNewUid;
      changed = true;
    }
    if (Array.isArray(nextMtg.applicants) && nextMtg.applicants.includes(cleanOldUid)) {
      nextMtg.applicants = Array.from(new Set(nextMtg.applicants.map((u) => (u === cleanOldUid ? cleanNewUid : u))));
      changed = true;
    }
    if (Array.isArray(nextMtg.confirmedParticipants) && nextMtg.confirmedParticipants.includes(cleanOldUid)) {
      nextMtg.confirmedParticipants = Array.from(new Set(nextMtg.confirmedParticipants.map((u) =>
        u === cleanOldUid ? cleanNewUid : u
      )));
      changed = true;
    }
    if (Array.isArray(nextMtg.attendeeUids) && nextMtg.attendeeUids.includes(cleanOldUid)) {
      nextMtg.attendeeUids = Array.from(new Set(nextMtg.attendeeUids.map((u) => (u === cleanOldUid ? cleanNewUid : u))));
      changed = true;
    }
    if (Array.isArray(nextMtg.likes) && nextMtg.likes.includes(cleanOldUid)) {
      nextMtg.likes = Array.from(new Set(nextMtg.likes.map((u) => (u === cleanOldUid ? cleanNewUid : u))));
      changed = true;
    }
    if (Array.isArray(nextMtg.rounds)) {
      let roundsChanged = false;
      const nextRounds = nextMtg.rounds.map((r) => {
        let rChanged = false;
        let nextR = { ...r };
        if (Array.isArray(nextR.participants) && nextR.participants.includes(cleanOldUid)) {
          nextR.participants = Array.from(new Set(nextR.participants.map((u) => (u === cleanOldUid ? cleanNewUid : u))));
          rChanged = true;
        }
        if (nextR.payerUid === cleanOldUid) {
          nextR.payerUid = cleanNewUid;
          rChanged = true;
        }
        if (nextR.goldenBellUid === cleanOldUid) {
          nextR.goldenBellUid = cleanNewUid;
          rChanged = true;
        }
        if (rChanged) roundsChanged = true;
        return rChanged ? nextR : r;
      });
      if (roundsChanged) {
        nextMtg.rounds = nextRounds;
        changed = true;
      }
    }
    if (nextMtg.paymentStatuses && cleanOldUid in nextMtg.paymentStatuses) {
      const nextPaymentStatuses = { ...nextMtg.paymentStatuses };
      nextPaymentStatuses[cleanNewUid] = nextPaymentStatuses[cleanOldUid];
      delete nextPaymentStatuses[cleanOldUid];
      nextMtg.paymentStatuses = nextPaymentStatuses;
      changed = true;
    }
    if (nextMtg.memberScoreSnapshots && cleanOldUid in nextMtg.memberScoreSnapshots) {
      const nextSnapshots = { ...nextMtg.memberScoreSnapshots };
      nextSnapshots[cleanNewUid] = nextSnapshots[cleanOldUid];
      delete nextSnapshots[cleanOldUid];
      nextMtg.memberScoreSnapshots = nextSnapshots;
      changed = true;
    }
    if (changed) {
      changedMeetings.push(nextMtg);
    }
    return changed ? nextMtg : mtg;
  });

  // Also update any scoreLogs referencing the oldUid
  const changedLogs = [];
  const nextScoreLogs = (scoreLogs || []).map((log) => {
    if (log.memberUid === cleanOldUid) {
      const nextLog = { ...log, memberUid: cleanNewUid };
      changedLogs.push(nextLog);
      return nextLog;
    }
    return log;
  });

  // Preserve superAdmin whitelist if either account was super admin
  let nextSuperAdminUids = Array.isArray(communityConfig.superAdminUids) ? [...communityConfig.superAdminUids] : [];
  let configChanged = false;
  if (nextSuperAdminUids.includes(cleanOldUid) || nextSuperAdminUids.includes(cleanNewUid)) {
    const deduped = Array.from(new Set(
      nextSuperAdminUids.filter((u) => u !== cleanOldUid).concat(cleanNewUid)
    ));
    if (JSON.stringify(deduped) !== JSON.stringify(nextSuperAdminUids)) {
      nextSuperAdminUids = deduped;
      configChanged = true;
    }
  }

  writeLocalJson(STORAGE_KEYS.members, nextMembers);
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  if (changedLogs.length > 0) {
    writeLocalJson(STORAGE_KEYS.scoreLogs, nextScoreLogs);
  }
  if (configChanged) {
    writeLocalJson(STORAGE_KEYS.config, { ...communityConfig, superAdminUids: nextSuperAdminUids });
  }
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      // 1. Delete old member doc and save new member doc
      await deleteDoc(doc(db, 'members', cleanOldUid));
      await setDoc(doc(db, 'members', cleanNewUid), updatedTarget);

      // 2. Batch update changed meetings in chunks of 50
      const CHUNK_SIZE = 50;
      for (let i = 0; i < changedMeetings.length; i += CHUNK_SIZE) {
        const chunk = changedMeetings.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const mtg of chunk) {
          batch.set(doc(db, 'meetings', String(mtg.id)), mtg, { merge: true });
        }
        await batch.commit();
      }

      // 3. Batch update changed score logs in chunks of 50
      for (let i = 0; i < changedLogs.length; i += CHUNK_SIZE) {
        const chunk = changedLogs.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const log of chunk) {
          batch.set(doc(db, 'scoreLogs', String(log.id)), log, { merge: true });
        }
        await batch.commit();
      }

      // 4. Update super admin config if needed
      if (configChanged) {
        await setDoc(doc(db, 'settings', 'community'), { superAdminUids: nextSuperAdminUids }, { merge: true });
      }
    } catch (err) {
      console.error('Firestore reassignMemberUid error:', err);
      throw err;
    }
  }
};

/**
 * Admin: Approves an account link request, transferring historical data (score, joinedAt, role) to the new UID.
 */
export const approveAccountLinkRequest = async (applicantUid, sourceUid) => {
  const { members } = getLocalState();
  const source = members.find((m) => m.uid === sourceUid);
  const applicant = members.find((m) => m.uid === applicantUid);
  if (!source || !applicant) return;

  // Restore role if source was Withdrawn or Wanderer
  let nextRole = source.role;
  if (nextRole === 'Withdrawn' || nextRole === 'Wanderer' || nextRole === 'Expelled' || nextRole === 'Rookie') {
    nextRole = (source.totalScore >= 100) ? 'VIP' : 'Member';
  }

  // Reassign historical account to applicant's Kakao UID
  await reassignMemberUid(sourceUid, applicantUid);

  const finalProfile = {
    ...source,
    uid: applicantUid,
    role: nextRole,
    legalName: applicant.legalName || source.legalName || '',
    linkRequestRealName: '',
    linkRequestSourceUid: '',
    linkRequestStatus: ''
  };

  await updateMemberProfile(applicantUid, finalProfile);
};

/**
 * Admin: Approves a newly registered member (pure signup).
 */
export const adminApproveNewMember = async (uid) => {
  await updateMemberProfile(uid, {
    approvalStatus: 'approved'
  });
};

/**
 * Admin: Rejects a newly registered member.
 */
export const adminRejectNewMember = async (uid, reason = '') => {
  await updateMemberProfile(uid, {
    approvalStatus: 'rejected',
    rejectionReason: reason || '운영진 검토에 의해 가입이 반려되었습니다.'
  });
};

/**
 * Admin: Rejects an account link request.
 */
export const rejectAccountLinkRequest = async (applicantUid, reason = '') => {
  await updateMemberProfile(applicantUid, {
    linkRequestRealName: '',
    linkRequestSourceUid: '',
    linkRequestType: '',
    linkRequestSubName: '',
    linkRequestStatus: 'rejected',
    approvalStatus: 'rejected',
    rejectionReason: reason || '운영진 검토에 의해 계정 연동 신청이 반려되었습니다.'
  });
};

/**
 * Admin: Approves a sub-phone link request, adding applicant's Kakao UID to primary member's subUids
 * and optional alias to aliases.
 */
export const approveSubPhoneRequest = async (applicantUid, primaryUid, subName = '') => {
  const { members, meetings } = getLocalState();
  const primary = members.find((m) => m.uid === primaryUid);
  const applicant = members.find((m) => m.uid === applicantUid);
  if (!primary || !applicant) return;

  const nextSubUids = Array.from(new Set([...(primary.subUids || []), applicantUid]));
  const cleanSubName = (subName || applicant.linkRequestSubName || applicant.realName || '').trim();
  const nextAliases =
    cleanSubName && cleanSubName !== primary.realName
      ? Array.from(new Set([...(primary.aliases || []), cleanSubName]))
      : primary.aliases || [];

  const cleanSubCity = (applicant.city || '').trim();
  const nextSubCities =
    cleanSubCity && cleanSubCity !== primary.city
      ? Array.from(new Set([...(primary.subCities || []), cleanSubCity]))
      : primary.subCities || [];

  const updatedPrimary = {
    ...primary,
    subUids: nextSubUids,
    aliases: nextAliases,
    subCities: nextSubCities
  };

  // Remove the temporary applicant document from members list
  const nextMembers = members
    .filter((m) => m.uid !== applicantUid)
    .map((m) => (m.uid === primaryUid ? updatedPrimary : m));

  // Map applicantUid to primaryUid across meetings with deduplication
  const changedMeetings = [];
  const nextMeetings = (meetings || []).map((mtg) => {
    let changed = false;
    let nextMtg = { ...mtg };
    if (Array.isArray(nextMtg.applicants) && nextMtg.applicants.includes(applicantUid)) {
      nextMtg.applicants = Array.from(
        new Set(nextMtg.applicants.map((u) => (u === applicantUid ? primaryUid : u)))
      );
      changed = true;
    }
    if (
      Array.isArray(nextMtg.confirmedParticipants) &&
      nextMtg.confirmedParticipants.includes(applicantUid)
    ) {
      nextMtg.confirmedParticipants = Array.from(
        new Set(
          nextMtg.confirmedParticipants.map((u) => (u === applicantUid ? primaryUid : u))
        )
      );
      changed = true;
    }
    if (Array.isArray(nextMtg.rounds)) {
      let roundsChanged = false;
      const nextRounds = nextMtg.rounds.map((r) => {
        if (Array.isArray(r.participants) && r.participants.includes(applicantUid)) {
          roundsChanged = true;
          return {
            ...r,
            participants: Array.from(
              new Set(r.participants.map((u) => (u === applicantUid ? primaryUid : u)))
            )
          };
        }
        return r;
      });
      if (roundsChanged) {
        nextMtg.rounds = nextRounds;
        changed = true;
      }
    }
    if (changed) {
      changedMeetings.push(nextMtg);
    }
    return changed ? nextMtg : mtg;
  });

  writeLocalJson(STORAGE_KEYS.members, nextMembers);
  if (changedMeetings.length > 0) {
    writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  }
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await deleteDoc(doc(db, 'members', applicantUid));
      await updateDoc(doc(db, 'members', primaryUid), {
        subUids: nextSubUids,
        aliases: nextAliases,
        subCities: nextSubCities
      });
      for (const mtg of changedMeetings) {
        await setDoc(doc(db, 'meetings', String(mtg.id)), mtg, { merge: true });
      }
    } catch (err) {
      console.warn('Firestore write fallback (approveSubPhoneRequest):', err.code);
    }
  }
};

/**
 * Disconnects a sub-phone Kakao UID from a primary member.
 */
export const disconnectSubPhone = async (primaryUid, subUidToRemove) => {
  const { members } = getLocalState();
  const primary = members.find((m) => m.uid === primaryUid);
  if (!primary || !Array.isArray(primary.subUids)) return;

  const nextSubUids = primary.subUids.filter((u) => u !== subUidToRemove);
  const updatedPrimary = { ...primary, subUids: nextSubUids };
  const nextMembers = members.map((m) => (m.uid === primaryUid ? updatedPrimary : m));

  writeLocalJson(STORAGE_KEYS.members, nextMembers);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'members', primaryUid), { subUids: nextSubUids });
    } catch (err) {
      console.warn('Firestore write fallback (disconnectSubPhone):', err.code);
    }
  }
};

/**
 * Admin: Cleans up any test/simulation members (uid starting with 'kakao:sim-' or isSimulation=true)
 * and purges simulation UIDs from any member's subUids array.
 */
export const cleanupSimulationMembers = async () => {
  const { members, meetings } = getLocalState();
  const simUids = members
    .filter((m) => (m.uid && m.uid.startsWith('kakao:sim-')) || m.isSimulation)
    .map((m) => m.uid);
  const simUidSet = new Set(simUids);

  const nextMembers = members
    .filter((m) => !((m.uid && m.uid.startsWith('kakao:sim-')) || m.isSimulation))
    .map((m) => {
      if (Array.isArray(m.subUids) && m.subUids.some((u) => u.startsWith('kakao:sim-'))) {
        return {
          ...m,
          subUids: m.subUids.filter((u) => !u.startsWith('kakao:sim-'))
        };
      }
      return m;
    });

  // Also purge simulation UIDs from any meetings (applicants, confirmed, rounds)
  const changedMeetings = [];
  const nextMeetings = (meetings || []).map((mtg) => {
    if (!simUids.length) return mtg;
    let changed = false;
    let nextMtg = { ...mtg };
    if (Array.isArray(nextMtg.applicants) && nextMtg.applicants.some((u) => simUidSet.has(u))) {
      nextMtg.applicants = nextMtg.applicants.filter((u) => !simUidSet.has(u));
      changed = true;
    }
    if (
      Array.isArray(nextMtg.confirmedParticipants) &&
      nextMtg.confirmedParticipants.some((u) => simUidSet.has(u))
    ) {
      nextMtg.confirmedParticipants = nextMtg.confirmedParticipants.filter((u) => !simUidSet.has(u));
      changed = true;
    }
    if (Array.isArray(nextMtg.rounds)) {
      let roundsChanged = false;
      const nextRounds = nextMtg.rounds.map((r) => {
        if (Array.isArray(r.participants) && r.participants.some((u) => simUidSet.has(u))) {
          roundsChanged = true;
          return { ...r, participants: r.participants.filter((u) => !simUidSet.has(u)) };
        }
        return r;
      });
      if (roundsChanged) {
        nextMtg.rounds = nextRounds;
        changed = true;
      }
    }
    if (changed) {
      changedMeetings.push(nextMtg);
    }
    return changed ? nextMtg : mtg;
  });

  writeLocalJson(STORAGE_KEYS.members, nextMembers);
  if (changedMeetings.length > 0) {
    writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  }
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      for (const uid of simUids) {
        await deleteDoc(doc(db, 'members', uid));
      }
      for (const m of nextMembers) {
        if (Array.isArray(m.subUids) && m.subUids.some((u) => u.startsWith('kakao:sim-'))) {
          await updateDoc(doc(db, 'members', m.uid), {
            subUids: m.subUids.filter((u) => !u.startsWith('kakao:sim-'))
          });
        }
      }
      for (const mtg of changedMeetings) {
        await setDoc(doc(db, 'meetings', String(mtg.id)), mtg, { merge: true });
      }
    } catch (err) {
      console.warn('Firestore write fallback (cleanupSimulationMembers):', err.code);
    }
  }

  return simUids.length;
};

/**
 * Master/Admin: Cleans up any orphan UIDs in meeting applicants, confirmedParticipants,
 * and rounds[].participants that no longer exist in the members registry.
 */
export const cleanOrphanMeetingAttendees = async () => {
  const { members, meetings } = getLocalState();
  let totalOrphansRemoved = 0;
  let totalRestored = 0;
  const changedMeetings = [];

  const nextMeetings = (meetings || []).map((mtg) => {
    const { patch, changed, restoredCount, removedCount } =
      reconcileMeetingMemberUids(mtg, members);
    if (!changed) return mtg;

    totalRestored += restoredCount;
    totalOrphansRemoved += removedCount;
    const nextMtg = { ...mtg, ...patch };
    changedMeetings.push(nextMtg);
    return nextMtg;
  });

  if (changedMeetings.length > 0) {
    writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
    notifyLocalListeners();
    if (isFirebaseConfigured && db) {
      try {
        const CHUNK_SIZE = 50;
        for (let i = 0; i < changedMeetings.length; i += CHUNK_SIZE) {
          const chunk = changedMeetings.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const mtg of chunk) {
            batch.set(doc(db, 'meetings', String(mtg._docId || mtg.id)), mtg, { merge: true });
          }
          await batch.commit();
        }
      } catch (err) {
        console.warn('Firestore write fallback (cleanOrphanMeetingAttendees):', err.code);
      }
    }
  }

  return {
    totalOrphansRemoved,
    totalRestored,
    changedMeetingsCount: changedMeetings.length
  };
};

/**
 * Admin: updates community notice and rules config.
 */
export const updateCommunityConfig = async (patch) => {
  const { communityConfig } = getLocalState();
  const nextConfig = { ...communityConfig, ...patch };
  writeLocalJson(STORAGE_KEYS.config, nextConfig);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'settings', 'community'), nextConfig, { merge: true });
    } catch (err) {
      console.warn('Firestore write fallback (updateCommunityConfig):', err.code);
    }
  }
};

/**
 * Adds a media item (photo or video) to a meeting's album.
 */
export const addMeetingMediaItem = async (meetingId, mediaItem) => {
  const { meetings } = getLocalState();
  const target = meetings.find((m) => String(m.id) === String(meetingId));
  if (!target) return;

  const currentAlbum = Array.isArray(target.album) ? target.album : [];
  let nextAlbum = [mediaItem, ...currentAlbum.filter((item) => item.id !== mediaItem?.id)];

  if (isFirebaseConfigured && db) {
    try {
      const meetingRef = doc(db, 'meetings', String(meetingId));
      const txAlbum = await runTransaction(db, async (tx) => {
        const snap = await tx.get(meetingRef);
        if (!snap.exists()) return null;
        const serverAlbum = Array.isArray(snap.data()?.album) ? snap.data().album : [];
        const merged = [mediaItem, ...serverAlbum.filter((item) => item.id !== mediaItem?.id)];
        tx.update(meetingRef, { album: merged });
        return merged;
      });
      if (txAlbum) {
        nextAlbum = txAlbum;
      }
    } catch (err) {
      console.warn('Firestore transaction failed (addMeetingMediaItem):', err.code || err.message);
      throw new Error('앨범 사진 저장에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  const nextMeetings = meetings.map((m) =>
    String(m.id) === String(meetingId) ? { ...m, album: nextAlbum } : m
  );
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  notifyLocalListeners();
};

/**
 * Removes a media item from a meeting's album.
 */
export const deleteMeetingMediaItem = async (meetingId, mediaId) => {
  const { meetings } = getLocalState();
  const target = meetings.find((m) => String(m.id) === String(meetingId));
  if (!target) return;

  const currentAlbum = Array.isArray(target.album) ? target.album : [];
  let nextAlbum = currentAlbum.filter((item) => item.id !== mediaId);

  if (isFirebaseConfigured && db) {
    try {
      const meetingRef = doc(db, 'meetings', String(meetingId));
      const txAlbum = await runTransaction(db, async (tx) => {
        const snap = await tx.get(meetingRef);
        if (!snap.exists()) return null;
        const serverAlbum = Array.isArray(snap.data()?.album) ? snap.data().album : [];
        const filtered = serverAlbum.filter((item) => item.id !== mediaId);
        tx.update(meetingRef, { album: filtered });
        return filtered;
      });
      if (txAlbum) {
        nextAlbum = txAlbum;
      }
    } catch (err) {
      console.warn('Firestore transaction failed (deleteMeetingMediaItem):', err.code || err.message);
      throw new Error('앨범 사진 삭제에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  const nextMeetings = meetings.map((m) =>
    String(m.id) === String(meetingId) ? { ...m, album: nextAlbum } : m
  );
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  notifyLocalListeners();
};

/**
 * Unlocks a meeting's album for a user via Random Box.
 */
export const unlockMeetingAlbumForUser = async (userUid, meetingId) => {
  const { members } = getLocalState();
  const member = members.find((m) => m.uid === userUid);
  if (!member) return;

  const currentUnlocked = Array.isArray(member.unlockedAlbums)
    ? member.unlockedAlbums
    : [];
  if (currentUnlocked.includes(meetingId)) return;

  const nextUnlocked = [...currentUnlocked, meetingId];
  const nextMembers = members.map((m) =>
    m.uid === userUid ? { ...m, unlockedAlbums: nextUnlocked } : m
  );

  writeLocalJson(STORAGE_KEYS.members, nextMembers);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'members', userUid), {
        unlockedAlbums: nextUnlocked
      });
    } catch (err) {
      console.warn('Firestore write fallback (unlockMeetingAlbumForUser):', err.code);
    }
  }
};

/**
 * Batch synchronizes members, meetings, and configuration to both LocalStorage and Firestore.
 * Handles Firestore batch limits by chunking operations into sets of 350.
 */
export const batchSyncCommunityData = async (
  targetMembers = INITIAL_MEMBERS,
  targetMeetings = INITIAL_MEETINGS,
  targetConfig = INITIAL_COMMUNITY_CONFIG
) => {
  // 1. Write to LocalStorage immediately
  writeLocalJson(STORAGE_KEYS.members, targetMembers);
  writeLocalJson(STORAGE_KEYS.meetings, targetMeetings);
  writeLocalJson(STORAGE_KEYS.config, targetConfig);
  if (!getSavedCurrentUserUid()) {
    saveCurrentUserUid('kakao:1001');
  }
  notifyLocalListeners();

  // 2. Write to Firestore in safe chunks if configured
  if (isFirebaseConfigured && db) {
    try {
      const ops = [];
      for (const m of targetMembers) {
        ops.push({ col: 'members', id: m.uid, data: m });
      }
      for (const mtg of targetMeetings) {
        ops.push({ col: 'meetings', id: String(mtg.id), data: mtg });
      }
      ops.push({ col: 'settings', id: 'community', data: targetConfig });

      const CHUNK_SIZE = 350;
      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const chunk = ops.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const op of chunk) {
          batch.set(doc(db, op.col, op.id), op.data, { merge: true });
        }
        await batch.commit();
      }
    } catch (err) {
      console.warn('Firestore batchSyncCommunityData fallback/error:', err);
      throw err;
    }
  }
};

/**
 * Resets local storage and Firestore back to initial clean official bung records data.
 */
export const resetToInitialDemoData = async () => {
  await batchSyncCommunityData(INITIAL_MEMBERS, INITIAL_MEETINGS, INITIAL_COMMUNITY_CONFIG);
};

/**
 * 벙점수 무결성 검증 및 시뮬레이션 분석 (Dry-Run Audit)
 * 모든 마감된 모임(meetings) 원천 데이터를 기반으로 회원의 참석/원정/출석을 재계산하고,
 * 현재 회원 데이터와의 차이(Drift) 및 원천 데이터의 이상치(Anomaly)를 분석합니다.
 */
export const validateAndAuditBungScores = ({
  meetings = [],
  members = [],
  regionAliases: inputAliases
}) => {
  const regionAliases =
    inputAliases !== undefined
      ? inputAliases
      : getLocalState().communityConfig?.regionAliases || {};
  const settledMeetings = meetings.filter(
    (m) => m.status === 'settled' && isHealing78ScoredMeeting(m)
  );

  // 1. 원천 데이터 이상치(Anomaly) 검출
  const unrecognizedRegionMeetings = [];
  const emptyAttendeeMeetings = [];
  settledMeetings.forEach((mtg) => {
    const regionInfo = detectMeetingRegion(mtg, regionAliases);
    if (!regionInfo.recognized && !mtg.region) {
      unrecognizedRegionMeetings.push({
        id: mtg.id,
        title: mtg.title,
        date: mtg.date,
        location: mtg.location
      });
    }
    const attendees =
      mtg.confirmedParticipants && mtg.confirmedParticipants.length > 0
        ? mtg.confirmedParticipants
        : mtg.applicants || [];
    if (!attendees || attendees.length === 0) {
      emptyAttendeeMeetings.push({
        id: mtg.id,
        title: mtg.title,
        date: mtg.date
      });
    }
  });

  const missingHomeCityMembers = [];
  const unrecognizedCityMembers = [];
  const unrecognizedTermMap = {};

  members.forEach((m) => {
    if (!m || m.role === 'Withdrawn' || m.role === 'Expelled') return;
    const rawHome = (m.homeCity || '').trim();
    const rawCity = (m.city || '').trim();
    if (!rawHome && !rawCity) {
      missingHomeCityMembers.push({
        uid: m.uid,
        name: m.realName,
        nickname: m.nickname || '',
        role: m.role
      });
      return;
    }

    const primaryCity = rawHome || rawCity;
    const regInfo = resolveRegionGroup(primaryCity, regionAliases);
    if (!regInfo.recognized) {
      unrecognizedCityMembers.push({
        uid: m.uid,
        name: m.realName,
        nickname: m.nickname || '',
        role: m.role,
        city: rawCity,
        homeCity: rawHome,
        rawInput: primaryCity
      });
      if (!unrecognizedTermMap[primaryCity]) {
        unrecognizedTermMap[primaryCity] = { term: primaryCity, count: 0, members: [] };
      }
      unrecognizedTermMap[primaryCity].count += 1;
      unrecognizedTermMap[primaryCity].members.push({
        uid: m.uid,
        name: m.realName
      });
    }
  });

  const unrecognizedCityTerms = Object.values(unrecognizedTermMap).sort(
    (a, b) => b.count - a.count || a.term.localeCompare(b.term, 'ko')
  );

  // 2. 멱등 누적 재계산 시뮬레이션
  const statsMap = {};
  members.forEach((m) => {
    statsMap[m.uid] = {
      baseScore: 0,
      expeditionScore: 0,
      attendanceCount: 0,
      hostCount: 0,
      attendedMeetings: []
    };
  });

  settledMeetings.forEach((mtg) => {
    if (mtg.hostUid && statsMap[mtg.hostUid]) {
      statsMap[mtg.hostUid].hostCount += 1;
    }
    const uniqueUids = getMeetingConfirmedUids(mtg);
    const isScoreEligible = isMeetingEligibleForBungScore(uniqueUids.length);

    uniqueUids.forEach((uid) => {
      const m = members.find((mem) => mem.uid === uid);
      if (!m || !statsMap[uid]) return;
      statsMap[uid].attendanceCount += 1;
      if (!isScoreEligible) return;

      const regInfo = detectMeetingRegion(mtg, regionAliases);
      const resolvedLoc =
        mtg.region ||
        (regInfo.recognized
          ? regInfo.matchedKeyword || regInfo.group?.name
          : null) ||
        mtg.location ||
        '';
      const scoreCalc = calculateMeetingScoreForMember(m, resolvedLoc, regionAliases, {
        participantCount: uniqueUids.length
      });
      statsMap[uid].baseScore += scoreCalc.base ?? 1;
      statsMap[uid].expeditionScore += scoreCalc.expedition ?? 0;
      statsMap[uid].attendedMeetings.push({
        id: mtg.id,
        title: mtg.title,
        date: mtg.date,
        scoreEarned: scoreCalc.total ?? 1,
        isExpedition: scoreCalc.isExpedition
      });
    });
  });

  // 3. 현재 점수와의 불일치(Drift) 분석
  const drifts = [];
  members.forEach((m) => {
    const stats = statsMap[m.uid] || {
      baseScore: 0,
      expeditionScore: 0,
      attendanceCount: 0,
      hostCount: 0
    };
    const eventScore = Number(m.eventScore || 0);
    const calculatedTotal = stats.baseScore + stats.expeditionScore + eventScore;
    const currentTotal = getMemberTotalScore(m);
    const currentAtt = Number(m.attendanceCount || 0);
    const currentHost = Number(m.hostCount || 0);
    const currentBase = Number(m.baseScore || 0);
    const currentExp = Number(m.expeditionScore || 0);

    const hasScoreDiff = calculatedTotal !== currentTotal;
    const hasAttDiff = stats.attendanceCount !== currentAtt;
    const hasHostDiff = stats.hostCount !== currentHost;

    if (hasScoreDiff || hasAttDiff || hasHostDiff) {
      drifts.push({
        uid: m.uid,
        realName: m.realName,
        nickname: m.nickname,
        role: m.role,
        current: {
          total: currentTotal,
          base: currentBase,
          expedition: currentExp,
          attendance: currentAtt,
          host: currentHost,
          event: eventScore
        },
        calculated: {
          total: calculatedTotal,
          base: stats.baseScore,
          expedition: stats.expeditionScore,
          attendance: stats.attendanceCount,
          host: stats.hostCount,
          event: eventScore
        },
        diffTotal: calculatedTotal - currentTotal,
        diffAtt: stats.attendanceCount - currentAtt,
        diffHost: stats.hostCount - currentHost,
        attendedMeetingsCount: stats.attendedMeetings.length
      });
    }
  });

  return {
    anomalies: {
      unrecognizedRegionMeetings,
      emptyAttendeeMeetings,
      missingHomeCityMembers,
      unrecognizedCityMembers,
      unrecognizedCityTerms
    },
    drifts,
    totalSettledMeetings: settledMeetings.length,
    totalMembers: members.length,
    statsMap
  };
};

/**
 * 원천 모임 기록 기준 모든 회원의 벙점수 일괄 재계산 및 영구 동기화 실행
 */
export const recalculateAndApplyAllBungScores = async () => {
  const { meetings, members, communityConfig } = getLocalState();
  const auditResult = validateAndAuditBungScores({
    meetings,
    members,
    regionAliases: communityConfig?.regionAliases || {}
  });
  const { statsMap } = auditResult;

  const updatedMembers = members.map((m) => {
    const stats = statsMap[m.uid] || {
      baseScore: 0,
      expeditionScore: 0,
      attendanceCount: 0,
      hostCount: 0
    };
    const eventScore = Number(m.eventScore || 0);
    const newTotalScore = stats.baseScore + stats.expeditionScore + eventScore;

    const isSpecialRole = [
      'Leader',
      'Deputy',
      'VIP',
      'OnLeave',
      'Withdrawn',
      'Wanderer',
      'Expelled'
    ].includes(m.role);
    const nextRole =
      !isSpecialRole && stats.attendanceCount >= 1 && m.role === 'Rookie'
        ? 'Member'
        : m.role;

    const nextMember = {
      ...m,
      role: nextRole,
      baseScore: stats.baseScore,
      expeditionScore: stats.expeditionScore,
      attendanceCount: stats.attendanceCount,
      hostCount: stats.hostCount,
      totalScore: newTotalScore,
      customBadge: m.customBadge || ''
    };

    return nextMember;
  });

  // LocalStorage에 반영
  writeLocalJson(STORAGE_KEYS.members, updatedMembers);
  notifyLocalListeners();

  // Firestore 일괄 반영 (배치)
  if (isFirebaseConfigured && db) {
    try {
      const CHUNK_SIZE = 350;
      for (let i = 0; i < updatedMembers.length; i += CHUNK_SIZE) {
        const chunk = updatedMembers.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        chunk.forEach((mem) => {
          batch.set(doc(db, 'members', mem.uid), mem, { merge: true });
        });
        await batch.commit();
      }
    } catch (err) {
      console.warn(
        'Firestore write fallback (recalculateAndApplyAllBungScores):',
        err
      );
    }
  }

  return {
    updatedMembersCount: updatedMembers.length,
    driftsCount: auditResult.drifts.length,
    auditResult
  };
};

/**
 * 특정 회원 1인의 전체 벙기록 역추적 재계산
 */
export const recalculateSingleMemberScore = async (targetUid) => {
  const { meetings, members, communityConfig } = getLocalState();
  const regionAliases = communityConfig?.regionAliases || {};
  const targetMember = members.find((m) => m.uid === targetUid);
  if (!targetMember) throw new Error('회원을 찾을 수 없습니다.');

  const settledMeetings = meetings.filter(
    (m) => m.status === 'settled' && isHealing78ScoredMeeting(m)
  );
  let baseScore = 0;
  let expeditionScore = 0;
  let attendanceCount = 0;
  let hostCount = 0;
  const attendedMeetings = [];

  settledMeetings.forEach((mtg) => {
    if (mtg.hostUid === targetUid) {
      hostCount += 1;
    }
    const uniqueUids = getMeetingConfirmedUids(mtg);

    if (uniqueUids.includes(targetUid)) {
      attendanceCount += 1;
      if (!isMeetingEligibleForBungScore(uniqueUids.length)) return;

      const regInfo = detectMeetingRegion(mtg, regionAliases);
      const resolvedLoc =
        mtg.region ||
        (regInfo.recognized
          ? regInfo.matchedKeyword || regInfo.group?.name
          : null) ||
        mtg.location ||
        '';
      const calc = calculateMeetingScoreForMember(targetMember, resolvedLoc, regionAliases, {
        participantCount: uniqueUids.length
      });
      baseScore += calc.base ?? 1;
      expeditionScore += calc.expedition ?? 0;
      attendedMeetings.push({
        id: mtg.id,
        title: mtg.title,
        date: mtg.date,
        total: calc.total,
        isExpedition: calc.isExpedition
      });
    }
  });

  const eventScore = Number(targetMember.eventScore || 0);
  const newTotal = baseScore + expeditionScore + eventScore;
  const oldTotal = getMemberTotalScore(targetMember);
  const oldAtt = Number(targetMember.attendanceCount || 0);

  const isSpecialRole = [
    'Leader',
    'Deputy',
    'VIP',
    'OnLeave',
    'Withdrawn',
    'Wanderer',
    'Expelled'
  ].includes(targetMember.role);
  const nextRole =
    !isSpecialRole && attendanceCount >= 1 && targetMember.role === 'Rookie'
      ? 'Member'
      : targetMember.role;

  const updatedMember = {
    ...targetMember,
    role: nextRole,
    baseScore,
    expeditionScore,
    attendanceCount,
    hostCount,
    totalScore: newTotal
  };

  // LocalState 반영
  const nextMembers = members.map((m) =>
    m.uid === targetUid ? updatedMember : m
  );
  writeLocalJson(STORAGE_KEYS.members, nextMembers);
  notifyLocalListeners();

  // Firestore 반영
  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'members', targetUid), updatedMember, {
        merge: true
      });
    } catch (err) {
      console.warn(
        'Firestore write fallback (recalculateSingleMemberScore):',
        err
      );
    }
  }

  return {
    member: updatedMember,
    oldTotal,
    newTotal,
    diffTotal: newTotal - oldTotal,
    oldAtt,
    newAtt: attendanceCount,
    diffAtt: attendanceCount - oldAtt,
    attendedCount: attendedMeetings.length
  };
};

/**
 * 모임의 권역명만 단독 저장 (사후 전체 재계산 대비)
 */
export const updateMeetingRegionOnly = async (meetingId, newRegionName) => {
  const { meetings } = getLocalState();
  const targetMeeting = meetings.find(
    (m) => String(m.id) === String(meetingId)
  );
  if (!targetMeeting) throw new Error('모임을 찾을 수 없습니다.');

  const cleanRegion = String(newRegionName || '').trim();
  const updatedMeeting = {
    ...targetMeeting,
    region: cleanRegion
  };

  const nextMeetings = meetings.map((m) =>
    String(m.id) === String(meetingId) ? updatedMeeting : m
  );
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(
        doc(db, 'meetings', String(meetingId)),
        { region: cleanRegion },
        { merge: true }
      );
    } catch (err) {
      console.warn('Firestore write fallback (updateMeetingRegionOnly):', err);
    }
  }

  return updatedMeeting;
};

/**
 * 마감된 모임의 권역을 사후 변경하고 해당 모임의 스냅샷 및 참석자 점수 재정산
 */
export const resettleMeetingRegion = async (meetingId, newRegionName) => {
  const { meetings, members, communityConfig } = getLocalState();
  const regionAliases = communityConfig?.regionAliases || {};
  const targetMeeting = meetings.find(
    (m) => String(m.id) === String(meetingId)
  );
  if (!targetMeeting) throw new Error('모임을 찾을 수 없습니다.');

  const cleanRegion = String(newRegionName || '').trim();
  if (!cleanRegion) throw new Error('변경할 권역을 선택해 주세요.');

  if (!isHealing78ScoredMeeting(targetMeeting)) {
    const updatedMeeting = await updateMeetingRegionOnly(meetingId, cleanRegion);
    return {
      meeting: updatedMeeting,
      affectedCount: 0
    };
  }

  // 1. 참석자 목록 추출
  const uniqueUids = getMeetingConfirmedUids(targetMeeting);
  const isScoreEligible = isMeetingEligibleForBungScore(uniqueUids.length);

  // 2. 각 참석자의 기존 점수 vs 새 권역 기준 점수 재계산
  const oldSnapshots = targetMeeting.memberScoreSnapshots || {};
  const newSnapshots = { ...oldSnapshots };
  const memberDeltas = {}; // uid -> score delta

  uniqueUids.forEach((uid) => {
    const mem = members.find((m) => m.uid === uid);
    if (!mem) return;

    const newCalc = calculateMeetingScoreForMember(mem, cleanRegion, regionAliases, {
      participantCount: uniqueUids.length
    });
    const newEarned = isScoreEligible ? Number(newCalc.total ?? newCalc.score ?? 1) : 0;
    const oldEarned = Number(oldSnapshots[uid]?.earned ?? (isScoreEligible ? 1 : 0));
    const delta = newEarned - oldEarned;
    memberDeltas[uid] = {
      delta,
      newCalc,
      newEarned
    };

    const beforeScore =
      oldSnapshots[uid]?.beforeScore !== undefined
        ? oldSnapshots[uid].beforeScore
        : Math.max(0, getMemberTotalScore(mem) - oldEarned);

    newSnapshots[uid] = {
      ...(oldSnapshots[uid] || {}),
      beforeScore,
      afterScore: beforeScore + newEarned,
      earned: newEarned,
      isExpedition: newCalc.isExpedition,
      isOverseas: newCalc.isOverseas,
      label: newCalc.label
    };
  });

  // 3. 모임 객체 업데이트
  const updatedMeeting = {
    ...targetMeeting,
    region: cleanRegion,
    memberScoreSnapshots: newSnapshots
  };

  // 4. 회원 객체 업데이트
  const updatedMembers = members.map((mem) => {
    if (!memberDeltas[mem.uid]) return mem;
    const { delta, newCalc } = memberDeltas[mem.uid];
    if (delta === 0) return mem;

    const expeditionDiff = (newCalc.expedition || 0) - (oldSnapshots[mem.uid]?.isExpedition ? 1 : 0);
    const newExpedition = Math.max(0, (mem.expeditionScore || 0) + expeditionDiff);
    const newTotal = Math.max(0, (mem.totalScore || 0) + delta);
    return {
      ...mem,
      expeditionScore: newExpedition,
      totalScore: newTotal,
      monthlyScore: Math.max(0, (mem.monthlyScore || 0) + delta)
    };
  });

  // 5. 로컬스토리지 반영
  const nextMeetings = meetings.map((m) =>
    String(m.id) === String(meetingId) ? updatedMeeting : m
  );
  writeLocalJson(STORAGE_KEYS.meetings, nextMeetings);
  writeLocalJson(STORAGE_KEYS.members, updatedMembers);
  notifyLocalListeners();

  // 6. Firestore 반영
  if (isFirebaseConfigured && db) {
    try {
      const batch = writeBatch(db);
      batch.set(
        doc(db, 'meetings', String(meetingId)),
        {
          region: cleanRegion,
          memberScoreSnapshots: newSnapshots
        },
        { merge: true }
      );
      uniqueUids.forEach((uid) => {
        const updatedMem = updatedMembers.find((m) => m.uid === uid);
        if (updatedMem) {
          batch.set(doc(db, 'members', uid), updatedMem, { merge: true });
        }
      });
      await batch.commit();
    } catch (err) {
      console.warn('Firestore write fallback (resettleMeetingRegion):', err);
    }
  }

  return {
    meeting: updatedMeeting,
    affectedCount: uniqueUids.length
  };
};

/**
 * Batch updates ONLY birthday fields on existing members without touching scores or profiles.
 */
export const bulkUpdateMemberBirthdays = async (updates = []) => {
  const list = (updates || []).filter((u) => u && u.uid);
  if (list.length === 0) return { updatedCount: 0 };

  const updateMap = new Map();
  for (const item of list) {
    const m = Number(item.birthMonth);
    const d = Number(item.birthDay);
    const isClearing = !item.birthMonth || !item.birthDay;
    const cal = item.birthdayCalendar === 'lunar' ? 'lunar' : 'solar';
    const patch = isClearing
      ? {
          birthMonth: null,
          birthDay: null,
          birthdayCalendar: 'solar',
          birthdayIsLeapMonth: false
        }
      : {
          birthMonth: m,
          birthDay: d,
          birthdayCalendar: cal,
          birthdayIsLeapMonth:
            cal === 'lunar' ? Boolean(item.birthdayIsLeapMonth) : false,
          ...(item.birthdayPublic !== undefined
            ? { birthdayPublic: Boolean(item.birthdayPublic) }
            : {})
        };
    updateMap.set(String(item.uid), patch);
  }

  const { members } = getLocalState();
  const nextMembers = members.map((mem) => {
    const patch = updateMap.get(String(mem.uid));
    return patch ? { ...mem, ...patch } : mem;
  });
  writeLocalJson(STORAGE_KEYS.members, nextMembers);
  notifyLocalListeners();

  if (isFirebaseConfigured && db) {
    const entries = Array.from(updateMap.entries());
    for (let i = 0; i < entries.length; i += 400) {
      const chunk = entries.slice(i, i + 400);
      try {
        const batch = writeBatch(db);
        for (const [uid, patch] of chunk) {
          batch.update(doc(db, 'members', uid), patch);
        }
        await batch.commit();
      } catch (err) {
        console.warn(
          'Firestore write fallback (bulkUpdateMemberBirthdays):',
          err?.code || err?.message
        );
      }
    }
  }

  return { updatedCount: updateMap.size };
};
