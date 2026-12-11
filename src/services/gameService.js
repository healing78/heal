import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where
} from 'firebase/firestore';
import { createDefaultTeams } from '../core/gameRules';
import { generateInviteToken, generateSecureToken } from '../core/spaceRules';
import { db, isFirebaseConfigured } from './firebase';
import { readLocalJson, writeLocalJson } from './spaceService';

const STORAGE_KEYS = {
  gameRooms: 'heal_v2_game_rooms',
  gameMatches: 'heal_v2_game_matches'
};

const roomListeners = new Set();
const matchListeners = new Set();

const notifySet = (listenersSet) => {
  for (const listener of listenersSet) {
    try {
      listener();
    } catch (err) {
      console.warn('Game listener error:', err);
    }
  }
};

const readLocalList = (key) => {
  const list = readLocalJson(key, []);
  return Array.isArray(list) ? list : [];
};

const upsertLocalItem = (key, item) => {
  const list = readLocalList(key);
  const exists = list.some((entry) => entry && String(entry.id) === String(item.id));
  const next = exists
    ? list.map((entry) => (String(entry.id) === String(item.id) ? item : entry))
    : [item, ...list];
  writeLocalJson(key, next);
  return next;
};

const removeLocalItem = (key, id) => {
  const next = readLocalList(key).filter(
    (entry) => entry && String(entry.id) !== String(id)
  );
  writeLocalJson(key, next);
  return next;
};

const sortRoomsDesc = (a, b) =>
  String(b?.updatedAt || b?.createdAt || '').localeCompare(
    String(a?.updatedAt || a?.createdAt || '')
  );

const sortMatchesDesc = (a, b) =>
  String(b?.playedAt || b?.finishedAt || '').localeCompare(
    String(a?.playedAt || a?.finishedAt || '')
  );

/**
 * Immutable deep-set helper on dot-separated path segments so concurrent
 * or rapid updates in LocalStorage mode never clobber sibling keys.
 */
const setByDotPathImmutable = (obj, segments, value) => {
  if (!segments.length) return value;
  const [head, ...rest] = segments;
  const base =
    obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
  return {
    ...base,
    [head]:
      rest.length === 0
        ? value
        : setByDotPathImmutable(base[head], rest, value)
  };
};

/**
 * Shared single-field Firestore + LocalStorage list subscription helper for game collections.
 */
const subscribeSingleFieldGameList = ({
  collectionName,
  storageKey,
  field,
  operator,
  value,
  localPredicate,
  sortFn,
  localListeners,
  cb
}) => {
  if (!value) {
    cb([]);
    return () => {};
  }

  const emitLocal = () => {
    const matched = readLocalList(storageKey).filter(localPredicate);
    cb(sortFn ? [...matched].sort(sortFn) : matched);
  };

  localListeners.add(emitLocal);
  emitLocal();

  if (!isFirebaseConfigured || !db) {
    return () => {
      localListeners.delete(emitLocal);
    };
  }

  const q = query(collection(db, collectionName), where(field, operator, value));
  const unsub = onSnapshot(
    q,
    (snap) => {
      const serverDocs = snap.docs.map((d) => {
        const data = d.data();
        return { ...data, id: data.id || d.id };
      });
      const sorted = sortFn ? serverDocs.sort(sortFn) : serverDocs;

      const serverIds = new Set(sorted.map((d) => String(d.id)));
      const retained = readLocalList(storageKey).filter(
        (d) => d && !serverIds.has(String(d.id)) && !localPredicate(d)
      );
      writeLocalJson(storageKey, [...sorted, ...retained]);
      cb(sorted);
    },
    (err) => {
      console.warn(
        `Firestore snapshot fallback (${collectionName}):`,
        err?.code || err?.message
      );
      emitLocal();
    }
  );

  return () => {
    localListeners.delete(emitLocal);
    unsub();
  };
};

/**
 * Subscribes to game rooms belonging to a space (`spaceId == spaceId`).
 */
export const subscribeGameRoomsForSpace = (spaceId, cb) => {
  const targetSpaceId = spaceId ? String(spaceId) : '';
  return subscribeSingleFieldGameList({
    collectionName: 'gameRooms',
    storageKey: STORAGE_KEYS.gameRooms,
    field: 'spaceId',
    operator: '==',
    value: targetSpaceId,
    localPredicate: (r) => r && String(r.spaceId) === targetSpaceId,
    sortFn: sortRoomsDesc,
    localListeners: roomListeners,
    cb
  });
};

/**
 * Subscribes to game rooms the user participates in (`playerUids array-contains uid`).
 */
export const subscribeMyGameRooms = (uid, cb) => {
  const targetUid = uid ? String(uid) : '';
  return subscribeSingleFieldGameList({
    collectionName: 'gameRooms',
    storageKey: STORAGE_KEYS.gameRooms,
    field: 'playerUids',
    operator: 'array-contains',
    value: targetUid,
    localPredicate: (r) =>
      Boolean(
        r &&
          ((Array.isArray(r.playerUids) && r.playerUids.includes(targetUid)) ||
            Boolean(r.players?.[targetUid]))
      ),
    sortFn: sortRoomsDesc,
    localListeners: roomListeners,
    cb
  });
};

/**
 * Subscribes to a single game room (`gameRooms/{roomId}`).
 */
export const subscribeSingleGameRoom = (roomId, cb) => {
  if (!roomId) {
    cb(null);
    return () => {};
  }
  const targetId = String(roomId);

  const emitLocal = (force = false) => {
    const found =
      readLocalList(STORAGE_KEYS.gameRooms).find(
        (r) => r && String(r.id) === targetId
      ) || null;
    if (found || force || !isFirebaseConfigured || !db) {
      cb(found);
    }
  };

  const handleLocalChange = () => emitLocal(false);
  roomListeners.add(handleLocalChange);
  emitLocal(false);

  if (!isFirebaseConfigured || !db) {
    return () => {
      roomListeners.delete(handleLocalChange);
    };
  }

  const unsub = onSnapshot(
    doc(db, 'gameRooms', targetId),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        const room = { ...data, id: data.id || snap.id };
        upsertLocalItem(STORAGE_KEYS.gameRooms, room);
        cb(room);
      } else {
        removeLocalItem(STORAGE_KEYS.gameRooms, targetId);
        cb(null);
      }
    },
    (err) => {
      console.warn(
        'Firestore subscribeSingleGameRoom fallback:',
        err?.code || err?.message
      );
      emitLocal(true);
    }
  );

  return () => {
    roomListeners.delete(handleLocalChange);
    unsub();
  };
};

const pickBalancedTeamId = (playersMap = {}, teams = []) => {
  if (!Array.isArray(teams) || teams.length === 0) return 'team_1';
  const counts = {};
  teams.forEach((t) => {
    counts[t.id] = 0;
  });
  Object.values(playersMap || {}).forEach((p) => {
    if (p?.teamId && counts[p.teamId] !== undefined) {
      counts[p.teamId] += 1;
    }
  });
  return teams.reduce(
    (best, t) => (counts[t.id] < counts[best.id] ? t : best),
    teams[0]
  ).id;
};

/**
 * Creates a shared game room in `gameRooms/{roomId}`.
 */
export const createGameRoom = async ({
  gameId,
  spaceId = 'healing78',
  meetingId = null,
  title,
  hostUser,
  mode = 'solo',
  teamCount = 2,
  initialPlayers = []
}) => {
  if (!gameId) throw new Error('게임 종류를 선택해 주세요.');
  const hostUid = hostUser?.uid;
  if (!hostUid) throw new Error('로그인이 필요합니다.');

  const now = new Date().toISOString();
  const roomId = `gm_${generateSecureToken('', 10)}`;
  const inviteToken = generateInviteToken('ginv');
  const resolvedMode = mode === 'team' ? 'team' : 'solo';
  const teams = createDefaultTeams(teamCount);

  const players = {};
  const candidates = [];
  if (hostUser?.uid) {
    candidates.push({
      uid: String(hostUser.uid),
      displayName:
        hostUser.displayName || hostUser.realName || hostUser.nickname || '방장',
      teamId: hostUser.teamId || '',
      isGuest: false
    });
  }
  if (Array.isArray(initialPlayers)) {
    initialPlayers.forEach((p) => {
      if (!p?.uid) return;
      candidates.push(p);
    });
  }

  candidates.forEach((p, idx) => {
    const cleanUid = String(p.uid);
    const existing = players[cleanUid];
    const displayName =
      String(p.displayName || p.realName || p.nickname || existing?.displayName || '플레이어')
        .trim()
        .slice(0, 20) || '플레이어';
    const fallbackTeamId = teams[idx % Math.max(1, teams.length)]?.id || 'team_1';
    players[cleanUid] = {
      uid: cleanUid,
      displayName,
      teamId: p.teamId || existing?.teamId || fallbackTeamId,
      isGuest: existing ? existing.isGuest : Boolean(p.isGuest),
      joinedAt: existing?.joinedAt || p.joinedAt || now
    };
  });

  const playerUids = Object.keys(players);
  const cleanTitle =
    String(title || '').trim().slice(0, 100) || '게임방';

  const room = {
    id: roomId,
    gameId: String(gameId),
    spaceId: String(spaceId || 'healing78'),
    meetingId: meetingId ? String(meetingId) : null,
    title: cleanTitle,
    hostUid: String(hostUid),
    mode: resolvedMode,
    teamCount: teams.length,
    teams,
    players,
    playerUids,
    inviteToken,
    status: 'lobby',
    gameState: {},
    result: null,
    createdAt: now,
    updatedAt: now
  };

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'gameRooms', roomId), room);
    } catch (err) {
      console.warn('Firestore write failed (createGameRoom):', err?.code || err?.message);
      throw new Error('게임방 생성에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  upsertLocalItem(STORAGE_KEYS.gameRooms, room);
  notifySet(roomListeners);
  return room;
};

/**
 * Joins an existing game room (`runTransaction`), verifying invite token if not already in room and token is provided.
 */
export const joinGameRoom = async (roomId, tokenOrNull, userProfile) => {
  const uid = userProfile?.uid;
  if (!roomId || !uid) {
    throw new Error('게임방 또는 로그인 정보가 올바르지 않습니다.');
  }
  const targetId = String(roomId);
  const cleanUid = String(uid);
  const cleanToken = tokenOrNull ? String(tokenOrNull).trim() : '';
  const now = new Date().toISOString();

  const applyJoin = (data) => {
    if (!data) throw new Error('게임방을 찾을 수 없습니다.');
    const currentPlayers = data.players && typeof data.players === 'object' ? data.players : {};
    const currentUids = Array.isArray(data.playerUids) ? data.playerUids : [];
    const alreadyInRoom =
      Boolean(currentPlayers[cleanUid]) || currentUids.includes(cleanUid);

    if (!alreadyInRoom && cleanToken && data.inviteToken && cleanToken !== data.inviteToken) {
      throw new Error('유효하지 않거나 만료된 게임방 초대 링크입니다.');
    }

    if (alreadyInRoom || data.status === 'finished') {
      return { changed: false, room: { ...data, id: data.id || targetId } };
    }

    const displayName =
      String(
        userProfile.displayName || userProfile.realName || userProfile.nickname || '플레이어'
      )
        .trim()
        .slice(0, 20) || '플레이어';

    const assignedTeamId =
      userProfile.teamId || pickBalancedTeamId(currentPlayers, data.teams || []);

    const nextPlayers = {
      ...currentPlayers,
      [cleanUid]: {
        uid: cleanUid,
        displayName,
        teamId: assignedTeamId,
        isGuest: Boolean(userProfile.isGuest),
        joinedAt: now
      }
    };
    const nextPlayerUids = Array.from(new Set([...currentUids, cleanUid]));

    const patch = {
      players: nextPlayers,
      playerUids: nextPlayerUids,
      updatedAt: now
    };
    return {
      changed: true,
      patch,
      room: { ...data, id: data.id || targetId, ...patch }
    };
  };

  let updatedRoom = null;

  if (isFirebaseConfigured && db) {
    const roomRef = doc(db, 'gameRooms', targetId);
    updatedRoom = await runTransaction(db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) {
        throw new Error('게임방을 찾을 수 없습니다.');
      }
      const res = applyJoin({ ...snap.data(), id: snap.id });
      if (res.changed) {
        tx.update(roomRef, res.patch);
      }
      return res.room;
    });
  } else {
    const existing = readLocalList(STORAGE_KEYS.gameRooms).find(
      (r) => r && String(r.id) === targetId
    );
    updatedRoom = applyJoin(existing).room;
  }

  upsertLocalItem(STORAGE_KEYS.gameRooms, updatedRoom);
  notifySet(roomListeners);
  return updatedRoom;
};

/**
 * Leaves a game room atomically (`runTransaction`).
 */
export const leaveGameRoom = async (roomId, uid) => {
  if (!roomId || !uid) return null;
  const targetId = String(roomId);
  const cleanUid = String(uid);
  const now = new Date().toISOString();

  const applyLeave = (data) => {
    const nextPlayers = { ...(data.players || {}) };
    delete nextPlayers[cleanUid];
    const nextPlayerUids = (data.playerUids || []).filter((id) => id !== cleanUid);
    const patch = {
      players: nextPlayers,
      playerUids: nextPlayerUids,
      updatedAt: now
    };
    return { patch, room: { ...data, id: data.id || targetId, ...patch } };
  };

  let updatedRoom = null;

  if (isFirebaseConfigured && db) {
    const roomRef = doc(db, 'gameRooms', targetId);
    updatedRoom = await runTransaction(db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) return null;
      const res = applyLeave({ ...snap.data(), id: snap.id });
      tx.update(roomRef, res.patch);
      return res.room;
    });
    if (!updatedRoom) return null;
  } else {
    const existing = readLocalList(STORAGE_KEYS.gameRooms).find(
      (r) => r && String(r.id) === targetId
    );
    if (!existing) return null;
    updatedRoom = applyLeave(existing).room;
  }

  upsertLocalItem(STORAGE_KEYS.gameRooms, updatedRoom);
  notifySet(roomListeners);
  return updatedRoom;
};

/**
 * Updates top-level fields on a game room (`gameRooms/{roomId}`).
 */
export const updateGameRoom = async (roomId, patch = {}) => {
  if (!roomId) return null;
  const targetId = String(roomId);
  const nextPatch = {
    ...patch,
    updatedAt: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'gameRooms', targetId), nextPatch);
    } catch (err) {
      console.warn('Firestore write failed (updateGameRoom):', err?.code || err?.message);
      throw new Error('게임방 업데이트에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  const existing = readLocalList(STORAGE_KEYS.gameRooms).find(
    (r) => r && String(r.id) === targetId
  );
  const updated = existing
    ? { ...existing, ...nextPatch }
    : { id: targetId, ...nextPatch };
  upsertLocalItem(STORAGE_KEYS.gameRooms, updated);
  notifySet(roomListeners);
  return updated;
};

/**
 * Deletes a game room (`gameRooms/{roomId}`).
 */
export const deleteGameRoom = async (roomId) => {
  if (!roomId) return;
  const targetId = String(roomId);

  if (isFirebaseConfigured && db) {
    try {
      await deleteDoc(doc(db, 'gameRooms', targetId));
    } catch (err) {
      console.warn('Firestore delete failed (deleteGameRoom):', err?.code || err?.message);
      throw new Error('게임방 삭제에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  removeLocalItem(STORAGE_KEYS.gameRooms, targetId);
  notifySet(roomListeners);
};

/**
 * Atomically updates a nested field on `gameRooms/{roomId}` using Firestore dot-notation
 * and immutable deep-set in LocalStorage so concurrent updates never clobber sibling keys.
 */
export const updateGameStateField = async (roomId, dotPath, value) => {
  if (!roomId || !dotPath) return null;
  const targetId = String(roomId);
  const cleanPath = String(dotPath).trim();
  const segments = cleanPath.split('.').filter(Boolean);
  if (segments.length === 0) return null;

  const now = new Date().toISOString();

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'gameRooms', targetId), {
        [cleanPath]: value,
        updatedAt: now
      });
    } catch (err) {
      console.warn('Firestore write failed (updateGameStateField):', err?.code || err?.message);
      throw new Error('게임 상태 저장에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  const list = readLocalList(STORAGE_KEYS.gameRooms);
  let updatedRoom = null;
  const nextList = list.map((r) => {
    if (!r || String(r.id) !== targetId) return r;
    const next = setByDotPathImmutable(r, segments, value);
    updatedRoom = { ...next, updatedAt: now };
    return updatedRoom;
  });

  if (updatedRoom) {
    writeLocalJson(STORAGE_KEYS.gameRooms, nextList);
    notifySet(roomListeners);
  }
  return updatedRoom;
};

/**
 * Finishes a game room and creates a single immutable match log in `gameMatches/{matchId}`.
 * Completely isolated from Healing78 `members` and `scoreLogs`.
 */
export const finishGameRoomAndRecordMatch = async (room, computedResult = {}) => {
  if (!room?.id) throw new Error('게임방 정보가 올바르지 않습니다.');
  const targetRoomId = String(room.id);
  const now = new Date().toISOString();
  const matchId = `mtc_${targetRoomId}_${Date.now()}`;

  const playerUids = Array.isArray(room.playerUids)
    ? room.playerUids
    : Object.keys(room.players || {});

  const matchRecord = {
    id: matchId,
    roomId: targetRoomId,
    gameId: String(room.gameId || ''),
    spaceId: String(room.spaceId || 'healing78'),
    meetingId: room.meetingId ? String(room.meetingId) : null,
    mode: room.mode === 'team' ? 'team' : 'solo',
    playerUids,
    playersSnapshot: room.players || {},
    teamsSnapshot: Array.isArray(room.teams) ? room.teams : [],
    winnerType: computedResult.winnerType || (room.mode === 'team' ? 'team' : 'solo'),
    winnerIds: Array.isArray(computedResult.winnerIds) ? computedResult.winnerIds : [],
    playerScores: computedResult.playerScores || {},
    teamScores: computedResult.teamScores || {},
    summaryText: String(computedResult.summaryText || ''),
    playedAt: now
  };

  let finishedRoom = {
    ...room,
    status: 'finished',
    result: computedResult,
    finishedAt: now,
    updatedAt: now
  };

  if (isFirebaseConfigured && db) {
    const roomRef = doc(db, 'gameRooms', targetRoomId);
    const matchRef = doc(db, 'gameMatches', matchId);

    const txResult = await runTransaction(db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (snap.exists() && snap.data()?.status === 'finished') {
        return {
          alreadyFinished: true,
          room: { ...snap.data(), id: snap.id },
          match: null
        };
      }
      const finishPatch = {
        status: 'finished',
        result: computedResult,
        finishedAt: now,
        updatedAt: now
      };
      if (snap.exists()) {
        tx.update(roomRef, finishPatch);
      } else {
        tx.set(roomRef, { ...room, ...finishPatch });
      }
      tx.set(matchRef, matchRecord);
      return {
        alreadyFinished: false,
        room: { ...(snap.exists() ? snap.data() : room), id: targetRoomId, ...finishPatch },
        match: matchRecord
      };
    });

    finishedRoom = txResult.room;
    upsertLocalItem(STORAGE_KEYS.gameRooms, finishedRoom);
    if (!txResult.alreadyFinished && txResult.match) {
      upsertLocalItem(STORAGE_KEYS.gameMatches, txResult.match);
      notifySet(matchListeners);
    }
    notifySet(roomListeners);
    return txResult;
  }

  const existingLocal = readLocalList(STORAGE_KEYS.gameRooms).find(
    (r) => r && String(r.id) === targetRoomId
  );
  if (existingLocal?.status === 'finished') {
    return { alreadyFinished: true, room: existingLocal, match: null };
  }

  upsertLocalItem(STORAGE_KEYS.gameRooms, finishedRoom);
  upsertLocalItem(STORAGE_KEYS.gameMatches, matchRecord);
  notifySet(roomListeners);
  notifySet(matchListeners);
  return { alreadyFinished: false, room: finishedRoom, match: matchRecord };
};

/**
 * Subscribes to immutable game match logs for a space (`spaceId == spaceId`).
 */
export const subscribeGameMatchesForSpace = (spaceId, cb) => {
  const targetSpaceId = spaceId ? String(spaceId) : '';
  return subscribeSingleFieldGameList({
    collectionName: 'gameMatches',
    storageKey: STORAGE_KEYS.gameMatches,
    field: 'spaceId',
    operator: '==',
    value: targetSpaceId,
    localPredicate: (m) => m && String(m.spaceId) === targetSpaceId,
    sortFn: sortMatchesDesc,
    localListeners: matchListeners,
    cb
  });
};

/**
 * Subscribes to immutable game match logs where the user participated (`playerUids array-contains uid`).
 */
export const subscribeMyGameMatches = (uid, cb) => {
  const targetUid = uid ? String(uid) : '';
  return subscribeSingleFieldGameList({
    collectionName: 'gameMatches',
    storageKey: STORAGE_KEYS.gameMatches,
    field: 'playerUids',
    operator: 'array-contains',
    value: targetUid,
    localPredicate: (m) =>
      Boolean(
        m &&
          ((Array.isArray(m.playerUids) && m.playerUids.includes(targetUid)) ||
            Boolean(m.playersSnapshot?.[targetUid]))
      ),
    sortFn: sortMatchesDesc,
    localListeners: matchListeners,
    cb
  });
};
