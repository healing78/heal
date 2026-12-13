import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import { INITIAL_MEMBERS } from '../core/initialData';
import {
  generateInviteToken,
  generatePrivateMeetingId,
  generateSpaceId,
  normalizeSpaceJoinPolicy,
  normalizeSpaceVisibility
} from '../core/spaceRules';
import { db, isFirebaseConfigured } from './firebase';

const STORAGE_KEYS = {
  globalUser: 'heal_v2_global_user',
  mySpaces: 'heal_v2_my_spaces',
  publicSpaces: 'heal_v2_public_spaces',
  privateMeetings: 'heal_v2_private_meetings',
  legacyMembers: 'heal_community_v2_members'
};

export const MAX_DOCUMENT_PAYLOAD_BYTES = 850 * 1024;

const userListeners = new Set();
const spaceListeners = new Set();
const privateMeetingListeners = new Set();

export const readLocalJson = (key, fallback) => {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

export const writeLocalJson = (key, value) => {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn(`LocalStorage write failed (${key}):`, err?.name || err?.message || err);
    return false;
  }
};

export const chunkArray = (items = [], chunkSize = 10) => {
  const list = Array.isArray(items) ? items : [];
  const size = Math.max(1, Number(chunkSize) || 10);
  const chunks = [];
  for (let i = 0; i < list.length; i += size) {
    chunks.push(list.slice(i, i + size));
  }
  return chunks;
};

export const estimateUtf8Bytes = (value) => {
  const json = JSON.stringify(value);
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(json).length;
  }
  return encodeURIComponent(json).replace(/%[A-F\d]{2}/g, 'U').length;
};

export const assertPayloadWithinLimit = (
  payload,
  maxBytes = MAX_DOCUMENT_PAYLOAD_BYTES,
  errorMessage = '첨부 이미지 및 문서 크기가 850KB 한도를 초과했습니다. 사진 수를 줄이거나 용량을 축소해 주세요.'
) => {
  const byteSize = estimateUtf8Bytes(payload);
  if (byteSize > maxBytes) {
    throw new Error(errorMessage);
  }
  return byteSize;
};

/**
 * Shared subscription helper for single-field `where(field, 'in', chunk)` queries
 * chunked by 10 with JS sorting and LocalStorage dual-mode fallback.
 */
export const subscribeChunkedInQuery = ({
  collectionName,
  field = 'spaceId',
  values = [],
  storageKey,
  sortFn,
  localListeners,
  cb
}) => {
  const uniqueValues = Array.from(
    new Set((values || []).filter(Boolean).map(String))
  );
  if (uniqueValues.length === 0) {
    cb([]);
    return () => {};
  }

  const valueSet = new Set(uniqueValues);

  const readMatchedFromLocal = () => {
    const all = readLocalJson(storageKey, []);
    const matched = (Array.isArray(all) ? all : []).filter(
      (item) => item && valueSet.has(String(item[field]))
    );
    return sortFn ? [...matched].sort(sortFn) : matched;
  };

  const syncMatchedToLocal = (loadedIdsSet, mergedSorted) => {
    const existing = readLocalJson(storageKey, []);
    const retained = (Array.isArray(existing) ? existing : []).filter(
      (item) => item && !loadedIdsSet.has(String(item[field]))
    );
    writeLocalJson(storageKey, [...mergedSorted, ...retained]);
  };

  const emitLocal = () => {
    cb(readMatchedFromLocal());
  };

  localListeners.add(emitLocal);
  emitLocal();

  if (!isFirebaseConfigured || !db) {
    return () => {
      localListeners.delete(emitLocal);
    };
  }

  const chunks = chunkArray(uniqueValues, 10);
  const chunkDocsMap = new Map();

  const emitMerged = () => {
    const mergedMap = new Map();
    const loadedIdsSet = new Set();
    for (const [cIdx, docs] of chunkDocsMap.entries()) {
      chunks[cIdx].forEach((val) => loadedIdsSet.add(String(val)));
      for (const item of docs) {
        mergedMap.set(String(item.id), item);
      }
    }
    const merged = Array.from(mergedMap.values());
    const sorted = sortFn ? merged.sort(sortFn) : merged;
    syncMatchedToLocal(loadedIdsSet, sorted);
    cb(sorted);
  };

  const unsubs = chunks.map((chunk, idx) => {
    const q = query(collection(db, collectionName), where(field, 'in', chunk));
    return onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs.map((d) => {
          const data = d.data();
          return { ...data, id: data.id || d.id };
        });
        chunkDocsMap.set(idx, docs);
        emitMerged();
      },
      (err) => {
        console.warn(
          `Firestore chunked snapshot fallback (${collectionName}):`,
          err?.code || err?.message
        );
        emitLocal();
      }
    );
  });

  return () => {
    localListeners.delete(emitLocal);
    unsubs.forEach((unsub) => {
      try {
        unsub();
      } catch {
        // ignore unsubscribe error
      }
    });
  };
};

const notifySet = (listenersSet) => {
  for (const listener of listenersSet) {
    try {
      listener();
    } catch (err) {
      console.warn('Local listener error:', err);
    }
  }
};

const readLocalGlobalUserMap = () => {
  const raw = readLocalJson(STORAGE_KEYS.globalUser, {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  if (typeof raw.uid === 'string' && raw.uid) {
    return { [raw.uid]: raw };
  }
  return raw;
};

const getLocalGlobalUser = (uid) => {
  if (!uid) return null;
  const map = readLocalGlobalUserMap();
  return map[uid] || null;
};

const setLocalGlobalUser = (uid, userObj) => {
  if (!uid) return;
  const map = readLocalGlobalUserMap();
  const nextMap = { ...map };
  if (userObj) {
    nextMap[uid] = userObj;
  } else {
    delete nextMap[uid];
  }
  writeLocalJson(STORAGE_KEYS.globalUser, nextMap);
};

const readLocalSpaces = () => {
  const list = readLocalJson(STORAGE_KEYS.mySpaces, []);
  return Array.isArray(list) ? list : [];
};

const readLocalPublicSpaces = () => {
  const list = readLocalJson(STORAGE_KEYS.publicSpaces, []);
  return Array.isArray(list) ? list : [];
};

const syncPublicCacheEntry = (spaceObj) => {
  const list = readLocalPublicSpaces().filter(
    (s) => s && String(s.id) !== String(spaceObj.id)
  );
  const next = spaceObj.visibility === 'public' ? [spaceObj, ...list] : list;
  writeLocalJson(STORAGE_KEYS.publicSpaces, next);
};

const upsertLocalSpace = (spaceObj) => {
  const list = readLocalSpaces();
  const exists = list.some((s) => s && String(s.id) === String(spaceObj.id));
  const next = exists
    ? list.map((s) => (String(s.id) === String(spaceObj.id) ? spaceObj : s))
    : [spaceObj, ...list];
  writeLocalJson(STORAGE_KEYS.mySpaces, next);
  syncPublicCacheEntry(spaceObj);
  return next;
};

const removeLocalSpace = (spaceId) => {
  const next = readLocalSpaces().filter(
    (s) => s && String(s.id) !== String(spaceId)
  );
  writeLocalJson(STORAGE_KEYS.mySpaces, next);
  const nextPub = readLocalPublicSpaces().filter(
    (s) => s && String(s.id) !== String(spaceId)
  );
  writeLocalJson(STORAGE_KEYS.publicSpaces, nextPub);
  return next;
};

const readLocalPrivateMeetings = () => {
  const list = readLocalJson(STORAGE_KEYS.privateMeetings, []);
  return Array.isArray(list) ? list : [];
};

const upsertLocalPrivateMeeting = (meetingObj) => {
  const list = readLocalPrivateMeetings();
  const exists = list.some((m) => m && String(m.id) === String(meetingObj.id));
  const next = exists
    ? list.map((m) => (String(m.id) === String(meetingObj.id) ? meetingObj : m))
    : [meetingObj, ...list];
  writeLocalJson(STORAGE_KEYS.privateMeetings, next);
  return next;
};

const removeLocalPrivateMeeting = (meetingId) => {
  const next = readLocalPrivateMeetings().filter(
    (m) => m && String(m.id) !== String(meetingId)
  );
  writeLocalJson(STORAGE_KEYS.privateMeetings, next);
  return next;
};

const sortSpacesDesc = (a, b) =>
  String(b?.updatedAt || b?.createdAt || '').localeCompare(
    String(a?.updatedAt || a?.createdAt || '')
  );

const sortPrivateMeetingsDesc = (a, b) => {
  const da = String(a?.dateOnly || a?.date || '');
  const dbStr = String(b?.dateOnly || b?.date || '');
  if (da !== dbStr) return dbStr.localeCompare(da);
  return String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''));
};

const checkIsHealing78MemberLocal = (uid) => {
  const stored = readLocalJson(STORAGE_KEYS.legacyMembers, null);
  const membersList = Array.isArray(stored) && stored.length > 0 ? stored : INITIAL_MEMBERS;
  return membersList.some(
    (m) =>
      m &&
      (m.uid === uid || (Array.isArray(m.subUids) && m.subUids.includes(uid)))
  );
};

/**
 * Checks whether a UID belongs to a Healing78 member via single getDoc (or subUids limit 1 query).
 * Never downloads the full members or meetings collection.
 */
export const checkIsHealing78Member = async (uid) => {
  if (!uid) return false;

  if (isFirebaseConfigured && db) {
    try {
      const directSnap = await getDoc(doc(db, 'members', String(uid)));
      if (directSnap.exists()) {
        return true;
      }
      const subQ = query(
        collection(db, 'members'),
        where('subUids', 'array-contains', String(uid)),
        limit(1)
      );
      const subSnap = await getDocs(subQ);
      return !subSnap.empty;
    } catch (err) {
      console.warn('Firestore checkIsHealing78Member fallback:', err?.code || err?.message);
      return checkIsHealing78MemberLocal(uid);
    }
  }

  return checkIsHealing78MemberLocal(uid);
};

/**
 * Subscribes to global user document (`users/{uid}`) with LocalStorage fallback.
 */
export const subscribeGlobalUser = (uid, cb) => {
  if (!uid) {
    cb(null);
    return () => {};
  }

  const emitLocal = () => {
    cb(getLocalGlobalUser(uid));
  };

  userListeners.add(emitLocal);
  emitLocal();

  if (!isFirebaseConfigured || !db) {
    return () => {
      userListeners.delete(emitLocal);
    };
  }

  const unsub = onSnapshot(
    doc(db, 'users', String(uid)),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        const userObj = { ...data, uid: data.uid || snap.id };
        setLocalGlobalUser(uid, userObj);
        cb(userObj);
      } else {
        cb(null);
      }
    },
    (err) => {
      console.warn('Firestore subscribeGlobalUser fallback:', err?.code || err?.message);
      emitLocal();
    }
  );

  return () => {
    userListeners.delete(emitLocal);
    unsub();
  };
};

/**
 * Creates or updates a global user profile (`users/{uid}`).
 */
export const upsertGlobalUser = async (uid, patch = {}) => {
  if (!uid) throw new Error('사용자 UID가 필요합니다.');
  const now = new Date().toISOString();
  const localExisting = getLocalGlobalUser(uid);

  let serverExisting = null;
  if (isFirebaseConfigured && db && !localExisting) {
    try {
      const snap = await getDoc(doc(db, 'users', String(uid)));
      if (snap.exists()) {
        serverExisting = snap.data();
      }
    } catch {
      // ignore pre-read failure
    }
  }

  const base = localExisting || serverExisting || {};
  const rawDisplayName =
    patch.displayName !== undefined ? patch.displayName : base.displayName;
  const resolvedDisplayName =
    String(rawDisplayName || '').trim().slice(0, 30) || '사용자';

  const nextUser = {
    uid: String(uid),
    photoUrl: '',
    joinedSpaceIds: [],
    isHealing78Member: false,
    ...base,
    ...patch,
    displayName: resolvedDisplayName,
    createdAt: base.createdAt || patch.createdAt || now,
    lastLoginAt: patch.lastLoginAt || base.lastLoginAt || now,
    updatedAt: now
  };

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'users', String(uid)), nextUser, { merge: true });
    } catch (err) {
      console.warn('Firestore write failed (upsertGlobalUser):', err?.code || err?.message);
      throw new Error('사용자 정보 저장에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  setLocalGlobalUser(uid, nextUser);
  notifySet(userListeners);
  return nextUser;
};

/**
 * Subscribes to all private spaces where `uid` is a member (`memberUids array-contains uid`).
 */
export const subscribeMySpaces = (uid, cb) => {
  if (!uid) {
    cb([]);
    return () => {};
  }

  const getLocalMine = () =>
    readLocalSpaces()
      .filter(
        (s) =>
          s &&
          (s.ownerUid === uid ||
            (Array.isArray(s.memberUids) && s.memberUids.includes(uid)))
      )
      .sort(sortSpacesDesc);

  const emitLocal = () => {
    cb(getLocalMine());
  };

  spaceListeners.add(emitLocal);
  emitLocal();

  if (!isFirebaseConfigured || !db) {
    return () => {
      spaceListeners.delete(emitLocal);
    };
  }

  const q = query(
    collection(db, 'spaces'),
    where('memberUids', 'array-contains', String(uid))
  );

  const unsub = onSnapshot(
    q,
    (snap) => {
      const serverSpaces = snap.docs
        .map((d) => {
          const data = d.data();
          return { ...data, id: data.id || d.id };
        })
        .sort(sortSpacesDesc);

      const serverIds = new Set(serverSpaces.map((s) => String(s.id)));
      const retainedOther = readLocalSpaces().filter(
        (s) =>
          s &&
          !serverIds.has(String(s.id)) &&
          s.ownerUid !== uid &&
          !(Array.isArray(s.memberUids) && s.memberUids.includes(uid))
      );
      writeLocalJson(STORAGE_KEYS.mySpaces, [...serverSpaces, ...retainedOther]);
      cb(serverSpaces);
    },
    (err) => {
      console.warn('Firestore subscribeMySpaces fallback:', err?.code || err?.message);
      emitLocal();
    }
  );

  return () => {
    spaceListeners.delete(emitLocal);
    unsub();
  };
};

/**
 * Subscribes to discoverable public spaces (`spaces` where `visibility === 'public'`).
 */
export const subscribePublicSpaces = (cb) => {
  const getLocalPublic = () => {
    const mergedMap = new Map();
    for (const s of [...readLocalPublicSpaces(), ...readLocalSpaces()]) {
      if (!s?.id || s.visibility !== 'public') continue;
      mergedMap.set(String(s.id), s);
    }
    return Array.from(mergedMap.values()).sort(sortSpacesDesc);
  };

  const emitLocal = () => {
    cb(getLocalPublic());
  };

  spaceListeners.add(emitLocal);
  emitLocal();

  if (!isFirebaseConfigured || !db) {
    return () => {
      spaceListeners.delete(emitLocal);
    };
  }

  const q = query(
    collection(db, 'spaces'),
    where('visibility', '==', 'public')
  );

  const unsub = onSnapshot(
    q,
    (snap) => {
      const serverSpaces = snap.docs
        .map((d) => {
          const data = d.data();
          return { ...data, id: data.id || d.id };
        })
        .sort(sortSpacesDesc);
      writeLocalJson(STORAGE_KEYS.publicSpaces, serverSpaces);
      cb(serverSpaces);
    },
    (err) => {
      console.warn('Firestore subscribePublicSpaces fallback:', err?.code || err?.message);
      emitLocal();
    }
  );

  return () => {
    spaceListeners.delete(emitLocal);
    unsub();
  };
};

/**
 * Subscribes to ALL spaces (used exclusively by Healing78 Leader / Master operators).
 */
export const subscribeAllSpaces = (cb) => {
  const emitLocal = () => {
    const localSpaces = readLocalJson(STORAGE_KEYS.spaces, []);
    cb(Array.isArray(localSpaces) ? [...localSpaces].sort(sortSpacesDesc) : []);
  };
  spaceListeners.add(emitLocal);
  emitLocal();

  if (!isFirebaseConfigured || !db) {
    return () => {
      spaceListeners.delete(emitLocal);
    };
  }

  const q = query(collection(db, 'spaces'));
  const unsub = onSnapshot(
    q,
    (snap) => {
      const serverSpaces = snap.docs
        .map((d) => {
          const data = d.data();
          return { ...data, id: data.id || d.id };
        })
        .sort(sortSpacesDesc);
      cb(serverSpaces);
    },
    (err) => {
      console.warn('Firestore subscribeAllSpaces fallback:', err?.code || err?.message);
      emitLocal();
    }
  );

  return () => {
    spaceListeners.delete(emitLocal);
    unsub();
  };
};

/**
 * Subscribes to a single space document by ID.
 */
export const subscribeSingleSpace = (spaceId, cb) => {
  if (!spaceId) {
    cb(null);
    return () => {};
  }
  const targetId = String(spaceId);

  const emitLocal = (force = false) => {
    const found = readLocalSpaces().find((s) => s && String(s.id) === targetId) || null;
    if (found || force || !isFirebaseConfigured || !db) {
      cb(found);
    }
  };

  const handleLocalChange = () => emitLocal(false);
  spaceListeners.add(handleLocalChange);
  emitLocal(false);

  if (!isFirebaseConfigured || !db) {
    return () => {
      spaceListeners.delete(handleLocalChange);
    };
  }

  const unsub = onSnapshot(
    doc(db, 'spaces', targetId),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        const spaceObj = { ...data, id: data.id || snap.id };
        upsertLocalSpace(spaceObj);
        cb(spaceObj);
      } else {
        removeLocalSpace(targetId);
        cb(null);
      }
    },
    (err) => {
      console.warn('Firestore subscribeSingleSpace fallback:', err?.code || err?.message);
      emitLocal(true);
    }
  );

  return () => {
    spaceListeners.delete(handleLocalChange);
    unsub();
  };
};

const addSpaceIdToUserProfile = async (uid, spaceId, displayName, userSource = {}) => {
  const now = new Date().toISOString();
  const localUser = getLocalGlobalUser(uid);
  const nextJoined = Array.from(
    new Set([...(localUser?.joinedSpaceIds || []), spaceId])
  );
  const resolvedName =
    String(
      displayName ||
        localUser?.displayName ||
        userSource?.displayName ||
        userSource?.realName ||
        '사용자'
    )
      .trim()
      .slice(0, 30) || '사용자';

  if (isFirebaseConfigured && db) {
    try {
      const userRef = doc(db, 'users', String(uid));
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        const data = snap.data();
        await updateDoc(userRef, {
          joinedSpaceIds: arrayUnion(spaceId),
          displayName: data.displayName || resolvedName,
          updatedAt: now
        });
      } else {
        await setDoc(
          userRef,
          {
            uid: String(uid),
            displayName: resolvedName,
            photoUrl: userSource?.photoUrl || '',
            joinedSpaceIds: [spaceId],
            isHealing78Member: Boolean(userSource?.realName),
            lastLoginAt: now,
            createdAt: now,
            updatedAt: now
          },
          { merge: true }
        );
      }
    } catch (err) {
      console.warn('Firestore update users.joinedSpaceIds warning:', err?.code || err?.message);
    }
  }

  const nextLocalUser = {
    ...(localUser || {
      uid: String(uid),
      displayName: resolvedName,
      photoUrl: userSource?.photoUrl || '',
      isHealing78Member: Boolean(userSource?.realName),
      createdAt: now
    }),
    joinedSpaceIds: nextJoined,
    updatedAt: now
  };
  setLocalGlobalUser(uid, nextLocalUser);
  notifySet(userListeners);
};

const removeSpaceIdFromLocalUser = (uid, spaceId) => {
  if (!uid) return;
  const localUser = getLocalGlobalUser(uid);
  if (!localUser) return;
  const nextJoined = (localUser.joinedSpaceIds || []).filter((id) => id !== spaceId);
  setLocalGlobalUser(uid, {
    ...localUser,
    joinedSpaceIds: nextJoined,
    updatedAt: new Date().toISOString()
  });
  notifySet(userListeners);
};

/**
 * Creates a new private space and registers the owner in `spaces/{spaceId}` and `users/{uid}`.
 */
export const createSpace = async (
  ownerUser,
  {
    name,
    description = '',
    settings = {},
    visibility = 'private',
    joinPolicy = 'open',
    category = 'social'
  }
) => {
  const uid = ownerUser?.uid;
  if (!uid) throw new Error('로그인이 필요합니다.');
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('공간 이름을 입력해 주세요.');

  const now = new Date().toISOString();
  const spaceId = generateSpaceId();
  const displayName =
    String(
      ownerUser.displayName || ownerUser.realName || ownerUser.nickname || '방장'
    )
      .trim()
      .slice(0, 20) || '방장';

  const spaceObj = {
    id: spaceId,
    name: cleanName.slice(0, 40),
    description: String(description || '').trim().slice(0, 200),
    category: String(category || 'social').trim().slice(0, 30) || 'social',
    visibility: normalizeSpaceVisibility(visibility),
    joinPolicy: normalizeSpaceJoinPolicy(joinPolicy),
    joinRequests: {},
    inviteToken: generateInviteToken('inv'),
    inviteEnabled: true,
    ownerUid: String(uid),
    adminUids: [String(uid)],
    memberUids: [String(uid)],
    memberProfiles: {
      [String(uid)]: {
        uid: String(uid),
        displayName,
        role: 'owner',
        bankAccount: String(ownerUser.bankAccount || '').trim(),
        joinedAt: now,
        invitedByUid: ''
      }
    },
    settings: {
      allowMemberPost: settings?.allowMemberPost !== false,
      allowMemberMeeting: settings?.allowMemberMeeting !== false,
      scoreEnabled: false
    },
    createdAt: now,
    updatedAt: now
  };

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'spaces', spaceId), spaceObj);
    } catch (err) {
      console.warn('Firestore write failed (createSpace):', err?.code || err?.message);
      throw new Error('공간 생성에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  upsertLocalSpace(spaceObj);
  notifySet(spaceListeners);
  await addSpaceIdToUserProfile(String(uid), spaceId, displayName, ownerUser);
  return spaceObj;
};

/**
 * Updates metadata or settings of a private space.
 */
export const updateSpace = async (spaceId, patch = {}) => {
  if (!spaceId) return null;
  const targetId = String(spaceId);
  const nextPatch = {
    ...patch,
    ...(patch.name !== undefined
      ? { name: String(patch.name || '').trim().slice(0, 40) }
      : {}),
    ...(patch.description !== undefined
      ? { description: String(patch.description || '').trim().slice(0, 200) }
      : {}),
    ...(patch.visibility !== undefined
      ? { visibility: normalizeSpaceVisibility(patch.visibility) }
      : {}),
    ...(patch.joinPolicy !== undefined
      ? { joinPolicy: normalizeSpaceJoinPolicy(patch.joinPolicy) }
      : {}),
    ...(patch.category !== undefined
      ? { category: String(patch.category || 'social').trim().slice(0, 30) || 'social' }
      : {}),
    updatedAt: new Date().toISOString()
  };

  if (nextPatch.name !== undefined && !nextPatch.name) {
    throw new Error('공간 이름을 입력해 주세요.');
  }

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'spaces', targetId), nextPatch);
    } catch (err) {
      console.warn('Firestore write failed (updateSpace):', err?.code || err?.message);
      throw new Error('공간 정보 저장에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  const existing = readLocalSpaces().find((s) => s && String(s.id) === targetId);
  const updated = existing ? { ...existing, ...nextPatch } : { id: targetId, ...nextPatch };
  upsertLocalSpace(updated);
  notifySet(spaceListeners);
  return updated;
};

/**
 * Deletes a private space and batch-deletes all privateMeetings belonging to that spaceId.
 */
export const deleteSpace = async (spaceId) => {
  if (!spaceId) return;
  const targetId = String(spaceId);

  if (isFirebaseConfigured && db) {
    try {
      const meetingsQuery = query(
        collection(db, 'privateMeetings'),
        where('spaceId', '==', targetId)
      );
      const snap = await getDocs(meetingsQuery);
      const deleteRefs = snap.docs.map((d) => d.ref);
      deleteRefs.push(doc(db, 'spaces', targetId));

      const CHUNK_SIZE = 400;
      for (let i = 0; i < deleteRefs.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        const chunk = deleteRefs.slice(i, i + CHUNK_SIZE);
        chunk.forEach((ref) => batch.delete(ref));
        await batch.commit();
      }
    } catch (err) {
      console.warn('Firestore deleteSpace failed:', err?.code || err?.message);
      throw new Error('공간 삭제에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  const existingSpace = readLocalSpaces().find((s) => s && String(s.id) === targetId);
  removeLocalSpace(targetId);

  const remainingMeetings = readLocalPrivateMeetings().filter(
    (m) => m && String(m.spaceId) !== targetId
  );
  writeLocalJson(STORAGE_KEYS.privateMeetings, remainingMeetings);

  const localUsersMap = readLocalGlobalUserMap();
  let userChanged = false;
  for (const [uid, userObj] of Object.entries(localUsersMap)) {
    if (
      userObj &&
      Array.isArray(userObj.joinedSpaceIds) &&
      userObj.joinedSpaceIds.includes(targetId)
    ) {
      localUsersMap[uid] = {
        ...userObj,
        joinedSpaceIds: userObj.joinedSpaceIds.filter((id) => id !== targetId),
        updatedAt: new Date().toISOString()
      };
      userChanged = true;
    }
  }
  if (userChanged) {
    writeLocalJson(STORAGE_KEYS.globalUser, localUsersMap);
    notifySet(userListeners);
  } else if (existingSpace?.ownerUid) {
    removeSpaceIdFromLocalUser(existingSpace.ownerUid, targetId);
  }

  notifySet(spaceListeners);
  notifySet(privateMeetingListeners);
};

/**
 * Joins a private space using an invite token (`runTransaction`).
 */
export const joinSpaceByInvite = async (spaceId, token, userProfile) => {
  const uid = userProfile?.uid;
  if (!spaceId || !uid) {
    throw new Error('공간 또는 로그인 정보가 올바르지 않습니다.');
  }

  const targetId = String(spaceId);
  const cleanToken = String(token || '').trim();
  const displayName =
    String(
      userProfile.displayName || userProfile.realName || userProfile.nickname || '멤버'
    )
      .trim()
      .slice(0, 20) || '멤버';
  const now = new Date().toISOString();

  const applyJoinTransform = (spaceData) => {
    if (!spaceData) throw new Error('존재하지 않는 공간입니다.');
    if (spaceData.inviteEnabled === false) {
      throw new Error('현재 초대 링크가 비활성화되어 있습니다.');
    }
    if (!cleanToken || spaceData.inviteToken !== cleanToken) {
      throw new Error('유효하지 않거나 만료된 초대 링크입니다.');
    }

    const currentMemberUids = Array.isArray(spaceData.memberUids)
      ? spaceData.memberUids
      : [];
    const currentProfiles = spaceData.memberProfiles || {};
    const alreadyMember =
      currentMemberUids.includes(uid) && Boolean(currentProfiles[uid]);

    if (alreadyMember) {
      return { changed: false, space: { ...spaceData, id: spaceData.id || targetId } };
    }

    const nextMemberUids = Array.from(new Set([...currentMemberUids, uid]));
    const nextProfiles = {
      ...currentProfiles,
      [uid]: {
        uid,
        displayName,
        role: currentProfiles[uid]?.role || 'member',
        bankAccount: String(
          userProfile.bankAccount || currentProfiles[uid]?.bankAccount || ''
        ).trim(),
        joinedAt: currentProfiles[uid]?.joinedAt || now,
        invitedByUid: userProfile.invitedByUid || currentProfiles[uid]?.invitedByUid || ''
      }
    };

    const updatedSpace = {
      ...spaceData,
      id: spaceData.id || targetId,
      memberUids: nextMemberUids,
      memberProfiles: nextProfiles,
      updatedAt: now
    };
    return { changed: true, space: updatedSpace };
  };

  let joinedSpace = null;

  if (isFirebaseConfigured && db) {
    const spaceRef = doc(db, 'spaces', targetId);
    joinedSpace = await runTransaction(db, async (tx) => {
      const snap = await tx.get(spaceRef);
      if (!snap.exists()) {
        throw new Error('존재하지 않는 공간입니다.');
      }
      const res = applyJoinTransform({ ...snap.data(), id: snap.id });
      if (res.changed) {
        tx.update(spaceRef, {
          memberUids: res.space.memberUids,
          memberProfiles: res.space.memberProfiles,
          updatedAt: res.space.updatedAt
        });
      }
      return res.space;
    });
  } else {
    const localSpace = readLocalSpaces().find((s) => s && String(s.id) === targetId);
    const res = applyJoinTransform(localSpace);
    joinedSpace = res.space;
  }

  upsertLocalSpace(joinedSpace);
  notifySet(spaceListeners);
  await addSpaceIdToUserProfile(String(uid), targetId, displayName, userProfile);
  return joinedSpace;
};

const mutateSpaceMembershipTx = async (spaceId, mutator) => {
  const targetId = String(spaceId);
  let nextSpace = null;

  if (isFirebaseConfigured && db) {
    const spaceRef = doc(db, 'spaces', targetId);
    nextSpace = await runTransaction(db, async (tx) => {
      const snap = await tx.get(spaceRef);
      if (!snap.exists()) {
        throw new Error('존재하지 않는 공간입니다.');
      }
      const { space: updated, patch } = mutator({ ...snap.data(), id: snap.id });
      tx.update(spaceRef, patch);
      return updated;
    });
  } else {
    const existing = readLocalSpaces().find((s) => s && String(s.id) === targetId);
    if (!existing) {
      throw new Error('존재하지 않는 공간입니다.');
    }
    const { space: updated } = mutator(existing);
    nextSpace = updated;
  }

  upsertLocalSpace(nextSpace);
  notifySet(spaceListeners);
  return nextSpace;
};

/**
 * Directly joins a discoverable public space whose joinPolicy is `'open'`.
 */
export const joinPublicSpace = async (spaceId, userProfile) => {
  const uid = userProfile?.uid;
  if (!spaceId || !uid) {
    throw new Error('모임 또는 로그인 정보가 올바르지 않습니다.');
  }
  const targetId = String(spaceId);
  const cleanUid = String(uid);
  const displayName =
    String(
      userProfile.displayName || userProfile.realName || userProfile.nickname || '멤버'
    )
      .trim()
      .slice(0, 20) || '멤버';
  const now = new Date().toISOString();

  const applyPublicJoin = (spaceData) => {
    if (!spaceData) throw new Error('존재하지 않는 모임입니다.');
    if (spaceData.visibility !== 'public') {
      throw new Error('공개 모임이 아닙니다. 초대 링크로 참여해 주세요.');
    }
    if (spaceData.joinPolicy === 'approval') {
      throw new Error('방장 승인이 필요한 모임입니다. 가입 신청을 이용해 주세요.');
    }

    const currentMemberUids = Array.isArray(spaceData.memberUids)
      ? spaceData.memberUids
      : [];
    const currentProfiles = spaceData.memberProfiles || {};
    const alreadyMember =
      currentMemberUids.includes(cleanUid) && Boolean(currentProfiles[cleanUid]);

    if (alreadyMember) {
      return {
        joinedNow: false,
        space: { ...spaceData, id: spaceData.id || targetId }
      };
    }

    const nextRequests = {
      ...(spaceData.joinRequests && typeof spaceData.joinRequests === 'object'
        ? spaceData.joinRequests
        : {})
    };
    delete nextRequests[cleanUid];

    const nextMemberUids = Array.from(new Set([...currentMemberUids, cleanUid]));
    const nextProfiles = {
      ...currentProfiles,
      [cleanUid]: {
        uid: cleanUid,
        displayName,
        role: currentProfiles[cleanUid]?.role || 'member',
        bankAccount: String(
          userProfile.bankAccount || currentProfiles[cleanUid]?.bankAccount || ''
        ).trim(),
        joinedAt: currentProfiles[cleanUid]?.joinedAt || now,
        invitedByUid: ''
      }
    };

    return {
      joinedNow: true,
      space: {
        ...spaceData,
        id: spaceData.id || targetId,
        memberUids: nextMemberUids,
        memberProfiles: nextProfiles,
        joinRequests: nextRequests,
        updatedAt: now
      }
    };
  };

  let joinedSpace = null;
  let joinedNow = false;

  if (isFirebaseConfigured && db) {
    const spaceRef = doc(db, 'spaces', targetId);
    const txRes = await runTransaction(db, async (tx) => {
      const snap = await tx.get(spaceRef);
      if (!snap.exists()) {
        throw new Error('존재하지 않는 모임입니다.');
      }
      const res = applyPublicJoin({ ...snap.data(), id: snap.id });
      if (res.joinedNow) {
        tx.update(spaceRef, {
          memberUids: res.space.memberUids,
          memberProfiles: res.space.memberProfiles,
          joinRequests: res.space.joinRequests,
          updatedAt: res.space.updatedAt
        });
      }
      return res;
    });
    joinedSpace = txRes.space;
    joinedNow = txRes.joinedNow;
  } else {
    const localSpace = [...readLocalPublicSpaces(), ...readLocalSpaces()].find(
      (s) => s && String(s.id) === targetId
    );
    const res = applyPublicJoin(localSpace);
    joinedSpace = res.space;
    joinedNow = res.joinedNow;
  }

  upsertLocalSpace(joinedSpace);
  notifySet(spaceListeners);
  await addSpaceIdToUserProfile(cleanUid, targetId, displayName, userProfile);
  return { space: joinedSpace, joinedNow };
};

/**
 * Submits a join request for an approval-required public space.
 */
export const requestJoinPublicSpace = async (
  spaceId,
  userProfile,
  message = ''
) => {
  const uid = userProfile?.uid;
  if (!spaceId || !uid) {
    throw new Error('모임 또는 로그인 정보가 올바르지 않습니다.');
  }
  const targetId = String(spaceId);
  const cleanUid = String(uid);
  const displayName =
    String(
      userProfile.displayName || userProfile.realName || userProfile.nickname || '회원'
    )
      .trim()
      .slice(0, 20) || '회원';
  const cleanMsg = String(message || '').trim().slice(0, 120);
  const now = new Date().toISOString();

  let status = 'requested';
  const updatedSpace = await mutateSpaceMembershipTx(targetId, (space) => {
    if (space.visibility !== 'public') {
      throw new Error('공개 모임이 아닙니다.');
    }
    const isAlready =
      space.ownerUid === cleanUid ||
      (Array.isArray(space.memberUids) && space.memberUids.includes(cleanUid));
    if (isAlready) {
      status = 'member';
      return { space, patch: {} };
    }
    const nextRequests = {
      ...(space.joinRequests && typeof space.joinRequests === 'object'
        ? space.joinRequests
        : {}),
      [cleanUid]: {
        uid: cleanUid,
        displayName,
        message: cleanMsg,
        requestedAt: now
      }
    };
    const patch = {
      joinRequests: nextRequests,
      updatedAt: now
    };
    return {
      space: { ...space, ...patch },
      patch
    };
  });

  return { space: updatedSpace, status };
};

/**
 * Cancels a user's pending join request on a public space.
 */
export const cancelSpaceJoinRequest = async (spaceId, uid) => {
  if (!spaceId || !uid) return null;
  const cleanUid = String(uid);
  const now = new Date().toISOString();
  return mutateSpaceMembershipTx(spaceId, (space) => {
    const nextRequests = {
      ...(space.joinRequests && typeof space.joinRequests === 'object'
        ? space.joinRequests
        : {})
    };
    delete nextRequests[cleanUid];
    const patch = {
      joinRequests: nextRequests,
      updatedAt: now
    };
    return {
      space: { ...space, ...patch },
      patch
    };
  });
};

/**
 * Approves a pending join request (`Owner` / `Admin` only in UI).
 */
export const approveSpaceJoinRequest = async (spaceId, targetUid) => {
  if (!spaceId || !targetUid) return null;
  const targetId = String(spaceId);
  const cleanTarget = String(targetUid);
  const now = new Date().toISOString();
  let approvedUser = null;

  const updatedSpace = await mutateSpaceMembershipTx(targetId, (space) => {
    const existingRequests =
      space.joinRequests && typeof space.joinRequests === 'object'
        ? space.joinRequests
        : {};
    const req = existingRequests[cleanTarget] || {
      uid: cleanTarget,
      displayName: '멤버',
      message: '',
      requestedAt: now
    };
    approvedUser = req;
    const nextRequests = { ...existingRequests };
    delete nextRequests[cleanTarget];

    const currentMemberUids = Array.isArray(space.memberUids)
      ? space.memberUids
      : [];
    const nextMemberUids = Array.from(new Set([...currentMemberUids, cleanTarget]));
    const currentProfiles = space.memberProfiles || {};
    const nextProfiles = {
      ...currentProfiles,
      [cleanTarget]: {
        uid: cleanTarget,
        displayName: req.displayName || currentProfiles[cleanTarget]?.displayName || '멤버',
        role: currentProfiles[cleanTarget]?.role || 'member',
        bankAccount: currentProfiles[cleanTarget]?.bankAccount || '',
        joinedAt: currentProfiles[cleanTarget]?.joinedAt || now,
        invitedByUid: ''
      }
    };

    const patch = {
      memberUids: nextMemberUids,
      memberProfiles: nextProfiles,
      joinRequests: nextRequests,
      updatedAt: now
    };
    return {
      space: { ...space, ...patch },
      patch
    };
  });

  await addSpaceIdToUserProfile(
    cleanTarget,
    targetId,
    approvedUser?.displayName || '멤버',
    {}
  );
  return { space: updatedSpace, approvedUser };
};

/**
 * Rejects a pending join request by removing it from `joinRequests`.
 */
export const rejectSpaceJoinRequest = async (spaceId, targetUid) => {
  if (!spaceId || !targetUid) return null;
  return cancelSpaceJoinRequest(spaceId, targetUid);
};

const removeSpaceIdFromUserProfile = async (uid, spaceId) => {
  if (!uid || !spaceId) return;
  const cleanUid = String(uid);
  const targetSpaceId = String(spaceId);
  const now = new Date().toISOString();

  if (isFirebaseConfigured && db) {
    try {
      const userRef = doc(db, 'users', cleanUid);
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        await updateDoc(userRef, {
          joinedSpaceIds: arrayRemove(targetSpaceId),
          updatedAt: now
        });
      }
    } catch {
      // ignore optional user doc cleanup
    }
  }

  const localUser = getLocalGlobalUser(cleanUid);
  if (!localUser) return;
  const nextJoined = (localUser.joinedSpaceIds || []).filter((id) => id !== targetSpaceId);
  setLocalGlobalUser(cleanUid, {
    ...localUser,
    joinedSpaceIds: nextJoined,
    updatedAt: now
  });
  notifySet(userListeners);
};

const removeMemberFromSpaceInternal = async (spaceId, targetUid, ownerBlockMessage) => {
  if (!spaceId || !targetUid) return null;
  const targetSpaceId = String(spaceId);
  const cleanTargetUid = String(targetUid);
  const now = new Date().toISOString();

  const updatedSpace = await mutateSpaceMembershipTx(targetSpaceId, (space) => {
    if (space.ownerUid === cleanTargetUid) {
      throw new Error(ownerBlockMessage);
    }
    const nextMemberUids = (space.memberUids || []).filter((id) => id !== cleanTargetUid);
    const nextAdminUids = (space.adminUids || []).filter((id) => id !== cleanTargetUid);
    const nextProfiles = { ...(space.memberProfiles || {}) };
    delete nextProfiles[cleanTargetUid];
    const patch = {
      memberUids: nextMemberUids,
      adminUids: nextAdminUids,
      memberProfiles: nextProfiles,
      updatedAt: now
    };
    return { space: { ...space, ...patch }, patch };
  });

  await removeSpaceIdFromUserProfile(cleanTargetUid, targetSpaceId);
  return updatedSpace;
};

/**
 * Leaves a private space (blocked for owner).
 */
export const leaveSpace = async (spaceId, uid) => {
  return removeMemberFromSpaceInternal(
    spaceId,
    uid,
    '공간 소유자는 먼저 소유권을 위임하거나 공간을 삭제해야 합니다.'
  );
};

/**
 * Removes a member from a space (blocked for owner).
 */
export const removeSpaceMember = async (spaceId, targetUid) => {
  return removeMemberFromSpaceInternal(
    spaceId,
    targetUid,
    '공간 소유자는 내보낼 수 없습니다.'
  );
};

/**
 * Updates a space member's role (`'admin' | 'member'`).
 */
export const updateSpaceMemberRole = async (spaceId, targetUid, nextRole) => {
  if (!spaceId || !targetUid) return null;
  if (nextRole !== 'admin' && nextRole !== 'member') {
    throw new Error('올바르지 않은 역할입니다.');
  }
  const now = new Date().toISOString();

  return mutateSpaceMembershipTx(spaceId, (space) => {
    if (space.ownerUid === targetUid) {
      throw new Error('공간 소유자의 역할은 소유권 위임으로만 변경할 수 있습니다.');
    }
    const currentAdmins = Array.isArray(space.adminUids) ? space.adminUids : [];
    const nextAdminUids =
      nextRole === 'admin'
        ? Array.from(new Set([...currentAdmins, targetUid]))
        : currentAdmins.filter((id) => id !== targetUid);

    const existingProfile = space.memberProfiles?.[targetUid] || {
      uid: targetUid,
      displayName: '멤버',
      joinedAt: now
    };
    const nextProfiles = {
      ...(space.memberProfiles || {}),
      [targetUid]: {
        ...existingProfile,
        role: nextRole
      }
    };
    const patch = {
      adminUids: nextAdminUids,
      memberProfiles: nextProfiles,
      updatedAt: now
    };
    return { space: { ...space, ...patch }, patch };
  });
};

/**
 * Updates a member's profile within a space (displayName, bankAccount, etc.).
 */
export const updateSpaceMemberProfile = async (spaceId, uid, patch = {}) => {
  if (!spaceId || !uid) return null;
  const now = new Date().toISOString();

  return mutateSpaceMembershipTx(spaceId, (space) => {
    const existingProfile = space.memberProfiles?.[uid] || {
      uid,
      displayName: '멤버',
      role: space.ownerUid === uid ? 'owner' : 'member',
      joinedAt: now
    };
    const nextDisplayName =
      patch.displayName !== undefined
        ? String(patch.displayName || '').trim().slice(0, 20) || existingProfile.displayName
        : existingProfile.displayName;
    const nextProfiles = {
      ...(space.memberProfiles || {}),
      [uid]: {
        ...existingProfile,
        ...patch,
        uid,
        role: existingProfile.role,
        displayName: nextDisplayName
      }
    };
    const spacePatch = {
      memberProfiles: nextProfiles,
      updatedAt: now
    };
    return { space: { ...space, ...spacePatch }, patch: spacePatch };
  });
};

/**
 * Transfers space ownership to another current member.
 */
export const transferSpaceOwnership = async (spaceId, newOwnerUid) => {
  if (!spaceId || !newOwnerUid) return null;
  const now = new Date().toISOString();

  return mutateSpaceMembershipTx(spaceId, (space) => {
    const membersSet = new Set(space.memberUids || []);
    if (!membersSet.has(newOwnerUid) && !space.memberProfiles?.[newOwnerUid]) {
      throw new Error('현재 공간 멤버에게만 소유권을 위임할 수 있습니다.');
    }
    const oldOwnerUid = space.ownerUid;
    if (oldOwnerUid === newOwnerUid) {
      return { space, patch: { updatedAt: now } };
    }

    const nextMemberUids = Array.from(new Set([...(space.memberUids || []), newOwnerUid]));
    const nextAdminUids = Array.from(
      new Set([...(space.adminUids || []), oldOwnerUid, newOwnerUid].filter(Boolean))
    );
    const nextProfiles = { ...(space.memberProfiles || {}) };
    if (oldOwnerUid && nextProfiles[oldOwnerUid]) {
      nextProfiles[oldOwnerUid] = { ...nextProfiles[oldOwnerUid], role: 'admin' };
    }
    nextProfiles[newOwnerUid] = {
      ...(nextProfiles[newOwnerUid] || {
        uid: newOwnerUid,
        displayName: '방장',
        joinedAt: now
      }),
      role: 'owner'
    };

    const patch = {
      ownerUid: newOwnerUid,
      adminUids: nextAdminUids,
      memberUids: nextMemberUids,
      memberProfiles: nextProfiles,
      updatedAt: now
    };
    return { space: { ...space, ...patch }, patch };
  });
};

/**
 * Regenerates the invite token for a private space.
 */
export const regenerateSpaceInviteToken = async (spaceId) => {
  if (!spaceId) return '';
  const newToken = generateInviteToken('inv');
  await updateSpace(spaceId, {
    inviteToken: newToken,
    inviteEnabled: true
  });
  return newToken;
};

/**
 * Subscribes to private meetings belonging to a single space.
 */
export const subscribeSpaceMeetings = (spaceId, cb) => {
  if (!spaceId) {
    cb([]);
    return () => {};
  }
  return subscribeChunkedInQuery({
    collectionName: 'privateMeetings',
    field: 'spaceId',
    values: [String(spaceId)],
    storageKey: STORAGE_KEYS.privateMeetings,
    sortFn: sortPrivateMeetingsDesc,
    localListeners: privateMeetingListeners,
    cb
  });
};

/**
 * Subscribes to standalone meetings accessible to `uid` (`allowedUids array-contains uid`).
 */
export const subscribeMyStandaloneMeetings = (uid, cb) => {
  if (!uid) {
    cb([]);
    return () => {};
  }
  const targetUid = String(uid);

  const isStandaloneForUser = (m) =>
    Boolean(
      m &&
        (m.scopeType === 'standalone' || !m.spaceId) &&
        (m.hostUid === targetUid ||
          m.treasurerUid === targetUid ||
          (Array.isArray(m.allowedUids) && m.allowedUids.includes(targetUid)) ||
          (Array.isArray(m.applicants) && m.applicants.includes(targetUid)) ||
          (Array.isArray(m.confirmedParticipants) &&
            m.confirmedParticipants.includes(targetUid)))
    );

  const emitLocal = () => {
    const mine = readLocalPrivateMeetings()
      .filter(isStandaloneForUser)
      .sort(sortPrivateMeetingsDesc);
    cb(mine);
  };

  privateMeetingListeners.add(emitLocal);
  emitLocal();

  if (!isFirebaseConfigured || !db) {
    return () => {
      privateMeetingListeners.delete(emitLocal);
    };
  }

  const q = query(
    collection(db, 'privateMeetings'),
    where('allowedUids', 'array-contains', targetUid)
  );

  const unsub = onSnapshot(
    q,
    (snap) => {
      const serverStandalone = snap.docs
        .map((d) => {
          const data = d.data();
          return { ...data, id: data.id || d.id };
        })
        .filter((m) => m.scopeType === 'standalone' || !m.spaceId)
        .sort(sortPrivateMeetingsDesc);

      const serverIds = new Set(serverStandalone.map((m) => String(m.id)));
      const retained = readLocalPrivateMeetings().filter(
        (m) => m && !serverIds.has(String(m.id)) && !isStandaloneForUser(m)
      );
      writeLocalJson(STORAGE_KEYS.privateMeetings, [...serverStandalone, ...retained]);
      cb(serverStandalone);
    },
    (err) => {
      console.warn(
        'Firestore subscribeMyStandaloneMeetings fallback:',
        err?.code || err?.message
      );
      emitLocal();
    }
  );

  return () => {
    privateMeetingListeners.delete(emitLocal);
    unsub();
  };
};

/**
 * Subscribes to private meetings across multiple spaces (chunked by 10).
 */
export const subscribeSpacesMeetingsBatch = (spaceIds, cb) => {
  return subscribeChunkedInQuery({
    collectionName: 'privateMeetings',
    field: 'spaceId',
    values: spaceIds,
    storageKey: STORAGE_KEYS.privateMeetings,
    sortFn: sortPrivateMeetingsDesc,
    localListeners: privateMeetingListeners,
    cb
  });
};

/**
 * Subscribes to a single private meeting document (`privateMeetings/{meetingId}`).
 */
export const subscribeSinglePrivateMeeting = (meetingId, cb) => {
  if (!meetingId) {
    cb(null);
    return () => {};
  }
  const targetId = String(meetingId);

  const emitLocal = (force = false) => {
    const found =
      readLocalPrivateMeetings().find((m) => m && String(m.id) === targetId) || null;
    if (found || force || !isFirebaseConfigured || !db) {
      cb(found);
    }
  };

  const handleLocalChange = () => emitLocal(false);
  privateMeetingListeners.add(handleLocalChange);
  emitLocal(false);

  if (!isFirebaseConfigured || !db) {
    return () => {
      privateMeetingListeners.delete(handleLocalChange);
    };
  }

  const unsub = onSnapshot(
    doc(db, 'privateMeetings', targetId),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        const mtg = { ...data, id: data.id || snap.id };
        upsertLocalPrivateMeeting(mtg);
        cb(mtg);
      } else {
        removeLocalPrivateMeeting(targetId);
        cb(null);
      }
    },
    (err) => {
      console.warn(
        'Firestore subscribeSinglePrivateMeeting fallback:',
        err?.code || err?.message
      );
      emitLocal(true);
    }
  );

  return () => {
    privateMeetingListeners.delete(handleLocalChange);
    unsub();
  };
};

/**
 * Creates a space-scoped or standalone private meeting in `privateMeetings/{pmId}`.
 */
export const createPrivateMeeting = async (hostUser, input = {}) => {
  const hostUid = hostUser?.uid;
  if (!hostUid) throw new Error('로그인이 필요합니다.');
  const cleanTitle = String(input.title || '').trim();
  if (!cleanTitle) throw new Error('모임 제목을 입력해 주세요.');

  const now = new Date().toISOString();
  const dateOnly = input.dateOnly || now.slice(0, 10);
  const endDateOnly = input.endDateOnly || dateOnly;
  const allDay = Boolean(input.allDay);
  const startTime = allDay ? '00:00' : input.startTime || '19:00';
  const endTime = allDay ? '23:59' : input.endTime || '23:00';
  const pmId = generatePrivateMeetingId(dateOnly);
  const rawPlace = String(input.placeDetail ?? input.location ?? '').trim();

  const hostDisplayName =
    String(
      hostUser.displayName || hostUser.realName || hostUser.nickname || '모임장'
    )
      .trim()
      .slice(0, 20) || '모임장';

  const rounds =
    Array.isArray(input.rounds) && input.rounds.length > 0
      ? input.rounds.map((r, idx) => ({
          id: r.id || `r-${idx + 1}`,
          label: r.label || `${idx + 1}차`,
          placeName: String(r.placeName || rawPlace).trim(),
          mapUrl: String(r.mapUrl || '').trim(),
          participants: Array.isArray(r.participants)
            ? r.participants
            : idx === 0
              ? [hostUid]
              : [],
          payerUid: r.payerUid || input.treasurerUid || hostUid,
          cost: Number(r.cost) || 0,
          receiptUrl: r.receiptUrl || '',
          isGoldenBell: Boolean(r.isGoldenBell),
          goldenBellUid: r.goldenBellUid || '',
          status: r.status || 'open'
        }))
      : [
          {
            id: 'r-1',
            label: '1차',
            placeName: rawPlace,
            mapUrl: '',
            participants: [hostUid],
            payerUid: input.treasurerUid || hostUid,
            cost: 0,
            receiptUrl: '',
            isGoldenBell: false,
            goldenBellUid: '',
            status: 'open'
          }
        ];

  const created = {
    id: pmId,
    scopeType: input.spaceId ? 'space' : 'standalone',
    spaceId: input.spaceId ? String(input.spaceId) : null,
    title: cleanTitle.slice(0, 100),
    dateOnly,
    endDateOnly,
    startTime,
    endTime,
    allDay,
    date: `${dateOnly} ${startTime}`,
    location: String(input.location || rawPlace).trim(),
    placeDetail: rawPlace,
    region: String(input.region || '').trim(),
    description: String(input.description || '').trim(),
    hostUid: String(hostUid),
    treasurerUid: String(input.treasurerUid || hostUid),
    inviteToken: generateInviteToken('inv'),
    inviteEnabled: true,
    loungeStatus: 'approved',
    allowedUids: Array.from(
      new Set([String(hostUid), ...(input.allowedUids || [])].filter(Boolean))
    ),
    participantProfiles: {
      ...(input.participantProfiles || {}),
      [String(hostUid)]: {
        uid: String(hostUid),
        displayName: hostDisplayName,
        bankAccount: String(hostUser.bankAccount || '').trim(),
        joinedAt: now
      }
    },
    status: 'open',
    applicants: [String(hostUid)],
    confirmedParticipants: [],
    guests: Array.isArray(input.guests) ? input.guests : [],
    roundingRule: input.roundingRule || 'floor100',
    rounds,
    sponsorships: [],
    manualAmounts: {},
    paymentStatuses: {},
    depositStatuses: {},
    deposits: {},
    advanceDeposit: Number(input.advanceDeposit) || 0,
    safeReturns: {},
    settlementNotes: {},
    loungeVisitors: [],
    chatMessages: [],
    likes: [],
    comments: [],
    album: [],
    createdAt: now,
    updatedAt: now
  };

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'privateMeetings', pmId), created);
    } catch (err) {
      console.warn('Firestore write failed (createPrivateMeeting):', err?.code || err?.message);
      throw new Error('모임 생성에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  upsertLocalPrivateMeeting(created);
  notifySet(privateMeetingListeners);
  return created;
};

/**
 * Updates fields on a private meeting (`privateMeetings/{meetingId}`).
 */
export const updatePrivateMeeting = async (meetingId, patch = {}) => {
  if (!meetingId) return null;
  const targetId = String(meetingId);
  const nextPatch = {
    ...patch,
    ...(patch.title !== undefined
      ? { title: String(patch.title || '').trim().slice(0, 100) }
      : {}),
    updatedAt: new Date().toISOString()
  };

  if (nextPatch.title !== undefined && !nextPatch.title) {
    throw new Error('모임 제목을 입력해 주세요.');
  }

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'privateMeetings', targetId), nextPatch);
    } catch (err) {
      console.warn('Firestore write failed (updatePrivateMeeting):', err?.code || err?.message);
      throw new Error('모임 정보 저장에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  const existing = readLocalPrivateMeetings().find((m) => m && String(m.id) === targetId);
  const updated = existing ? { ...existing, ...nextPatch } : { id: targetId, ...nextPatch };
  upsertLocalPrivateMeeting(updated);
  notifySet(privateMeetingListeners);
  return updated;
};

/**
 * Deletes a private meeting (`privateMeetings/{meetingId}`).
 */
export const deletePrivateMeeting = async (meetingId) => {
  if (!meetingId) return;
  const targetId = String(meetingId);

  if (isFirebaseConfigured && db) {
    try {
      await deleteDoc(doc(db, 'privateMeetings', targetId));
    } catch (err) {
      console.warn('Firestore delete failed (deletePrivateMeeting):', err?.code || err?.message);
      throw new Error('모임 삭제에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  removeLocalPrivateMeeting(targetId);
  notifySet(privateMeetingListeners);
};

const buildPrivateApplicantPatch = (meetingData, uid, userProfile = null) => {
  const applicants = Array.isArray(meetingData?.applicants)
    ? meetingData.applicants
    : [];
  const exists = applicants.includes(uid);
  const nextApplicants = exists
    ? applicants.filter((id) => id !== uid)
    : [...applicants, uid];

  const currentRounds = Array.isArray(meetingData?.rounds) ? meetingData.rounds : [];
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

  const patch = {
    applicants: nextApplicants,
    rounds: nextRounds,
    updatedAt: new Date().toISOString()
  };

  if (!exists) {
    const currentAllowed = Array.isArray(meetingData?.allowedUids)
      ? meetingData.allowedUids
      : [];
    if (!currentAllowed.includes(uid)) {
      patch.allowedUids = [...currentAllowed, uid];
    }
    if (userProfile || !meetingData?.participantProfiles?.[uid]) {
      const displayName =
        String(
          userProfile?.displayName ||
            userProfile?.realName ||
            userProfile?.nickname ||
            meetingData?.participantProfiles?.[uid]?.displayName ||
            '참석자'
        )
          .trim()
          .slice(0, 20) || '참석자';
      patch.participantProfiles = {
        ...(meetingData?.participantProfiles || {}),
        [uid]: {
          uid,
          displayName,
          bankAccount: String(
            userProfile?.bankAccount ??
              meetingData?.participantProfiles?.[uid]?.bankAccount ??
              ''
          ).trim(),
          joinedAt:
            meetingData?.participantProfiles?.[uid]?.joinedAt ||
            new Date().toISOString()
        }
      };
    }
  }

  return patch;
};

/**
 * Toggles attendance application on a private meeting atomically via `runTransaction`.
 */
export const togglePrivateMeetingApplicant = async (
  meetingId,
  uid,
  userProfile = null
) => {
  if (!meetingId || !uid) return null;
  const targetId = String(meetingId);
  const cleanUid = String(uid);
  let appliedMeeting = null;

  if (isFirebaseConfigured && db) {
    const meetingRef = doc(db, 'privateMeetings', targetId);
    appliedMeeting = await runTransaction(db, async (tx) => {
      const snap = await tx.get(meetingRef);
      if (!snap.exists()) {
        throw new Error('모임을 찾을 수 없습니다.');
      }
      const data = snap.data();
      if (data.status !== 'open') {
        return null;
      }
      const nextPatch = buildPrivateApplicantPatch(data, cleanUid, userProfile);
      tx.update(meetingRef, nextPatch);
      return { ...data, id: data.id || snap.id, ...nextPatch };
    });
    if (!appliedMeeting) return null;
  } else {
    const localTarget = readLocalPrivateMeetings().find(
      (m) => m && String(m.id) === targetId
    );
    if (!localTarget || localTarget.status !== 'open') return null;
    const nextPatch = buildPrivateApplicantPatch(localTarget, cleanUid, userProfile);
    appliedMeeting = { ...localTarget, ...nextPatch };
  }

  upsertLocalPrivateMeeting(appliedMeeting);
  notifySet(privateMeetingListeners);
  return appliedMeeting;
};

/**
 * Grants access to a standalone/private meeting via invite token (`runTransaction`).
 */
export const joinStandaloneMeetingByInvite = async (
  meetingId,
  token,
  userProfile
) => {
  const uid = userProfile?.uid;
  if (!meetingId || !uid) {
    throw new Error('모임 또는 로그인 정보가 올바르지 않습니다.');
  }

  const targetId = String(meetingId);
  const cleanToken = String(token || '').trim();
  const displayName =
    String(
      userProfile.displayName || userProfile.realName || userProfile.nickname || '참석자'
    )
      .trim()
      .slice(0, 20) || '참석자';
  const now = new Date().toISOString();

  const applyInvite = (data) => {
    if (!data) throw new Error('존재하지 않는 모임입니다.');
    if (data.inviteEnabled === false) {
      throw new Error('현재 초대 링크가 비활성화되어 있습니다.');
    }
    if (!cleanToken || data.inviteToken !== cleanToken) {
      throw new Error('유효하지 않거나 만료된 초대 링크입니다.');
    }
    const nextAllowed = Array.from(
      new Set([...(Array.isArray(data.allowedUids) ? data.allowedUids : []), uid])
    );
    const nextProfiles = {
      ...(data.participantProfiles || {}),
      [uid]: {
        uid,
        displayName,
        bankAccount: String(
          userProfile.bankAccount || data.participantProfiles?.[uid]?.bankAccount || ''
        ).trim(),
        joinedAt: data.participantProfiles?.[uid]?.joinedAt || now
      }
    };
    const patch = {
      allowedUids: nextAllowed,
      participantProfiles: nextProfiles,
      updatedAt: now
    };
    return {
      meeting: { ...data, id: data.id || targetId, ...patch },
      patch
    };
  };

  let joinedMeeting = null;

  if (isFirebaseConfigured && db) {
    const meetingRef = doc(db, 'privateMeetings', targetId);
    joinedMeeting = await runTransaction(db, async (tx) => {
      const snap = await tx.get(meetingRef);
      if (!snap.exists()) {
        throw new Error('존재하지 않는 모임입니다.');
      }
      const { meeting, patch } = applyInvite({ ...snap.data(), id: snap.id });
      tx.update(meetingRef, patch);
      return meeting;
    });
  } else {
    const localTarget = readLocalPrivateMeetings().find(
      (m) => m && String(m.id) === targetId
    );
    joinedMeeting = applyInvite(localTarget).meeting;
  }

  upsertLocalPrivateMeeting(joinedMeeting);
  notifySet(privateMeetingListeners);
  return joinedMeeting;
};

/**
 * Atomically records a user's visit to a private meeting lounge via `arrayUnion`.
 */
export const recordPrivateLoungeVisitor = async (meetingId, uid) => {
  if (!meetingId || !uid) return;
  const targetId = String(meetingId);
  const cleanUid = String(uid);

  const list = readLocalPrivateMeetings();
  let changed = false;
  const next = list.map((m) => {
    if (!m || String(m.id) !== targetId) return m;
    const visitors = Array.isArray(m.loungeVisitors) ? m.loungeVisitors : [];
    if (visitors.includes(cleanUid)) return m;
    changed = true;
    return { ...m, loungeVisitors: [...visitors, cleanUid] };
  });

  if (changed) {
    writeLocalJson(STORAGE_KEYS.privateMeetings, next);
    notifySet(privateMeetingListeners);
  }

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'privateMeetings', targetId), {
        loungeVisitors: arrayUnion(cleanUid)
      });
    } catch (err) {
      console.warn(
        'Firestore write fallback (recordPrivateLoungeVisitor):',
        err?.code || err?.message
      );
    }
  }
};

/**
 * Settles a private meeting (finances & status only; never mutates Healing78 scores).
 */
export const settlePrivateMeeting = async (meetingId, confirmedUids = []) => {
  if (!meetingId) return null;
  const targetId = String(meetingId);
  const now = new Date().toISOString();
  const uniqueConfirmed = Array.from(new Set((confirmedUids || []).filter(Boolean)));

  const buildSettlePatch = (target) => {
    if (!target || target.status === 'settled') return null;
    const nextPaymentStatuses = { ...(target.paymentStatuses || {}) };
    const nextDepositStatuses = { ...(target.depositStatuses || {}) };
    uniqueConfirmed.forEach((uid) => {
      nextPaymentStatuses[uid] = { paid: true, confirmed: true };
      nextDepositStatuses[uid] = { paid: true, confirmed: true };
    });
    const endedRounds = (target.rounds || []).map((r) => ({
      ...r,
      status: 'ended'
    }));
    const endMetroStep = Math.max(1, endedRounds.length) + 1;
    return {
      status: 'settled',
      metroStep: endMetroStep,
      rounds: endedRounds,
      confirmedParticipants: uniqueConfirmed,
      paymentStatuses: nextPaymentStatuses,
      depositStatuses: nextDepositStatuses,
      updatedAt: now
    };
  };

  let settledMeeting = null;

  if (isFirebaseConfigured && db) {
    const meetingRef = doc(db, 'privateMeetings', targetId);
    settledMeeting = await runTransaction(db, async (tx) => {
      const snap = await tx.get(meetingRef);
      if (!snap.exists()) {
        throw new Error('모임을 찾을 수 없습니다.');
      }
      const data = snap.data();
      const patch = buildSettlePatch(data);
      if (!patch) return { ...data, id: data.id || snap.id };
      tx.update(meetingRef, patch);
      return { ...data, id: data.id || snap.id, ...patch };
    });
  } else {
    const localTarget = readLocalPrivateMeetings().find(
      (m) => m && String(m.id) === targetId
    );
    if (!localTarget) throw new Error('모임을 찾을 수 없습니다.');
    const patch = buildSettlePatch(localTarget);
    settledMeeting = patch ? { ...localTarget, ...patch } : localTarget;
  }

  upsertLocalPrivateMeeting(settledMeeting);
  notifySet(privateMeetingListeners);
  return settledMeeting;
};

/**
 * Re-opens a settled private meeting back to `'open'`.
 */
export const reopenPrivateMeeting = async (meetingId) => {
  if (!meetingId) return null;
  return updatePrivateMeeting(meetingId, { status: 'open' });
};

/**
 * Regenerates the invite token for a private meeting.
 */
export const regeneratePrivateMeetingInviteToken = async (meetingId) => {
  if (!meetingId) return '';
  const newToken = generateInviteToken('inv');
  await updatePrivateMeeting(meetingId, {
    inviteToken: newToken,
    inviteEnabled: true
  });
  return newToken;
};
