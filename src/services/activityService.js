import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  setDoc,
  where
} from 'firebase/firestore';
import { generateSecureToken } from '../core/spaceRules';
import { db, isFirebaseConfigured } from './firebase';
import {
  assertPayloadWithinLimit,
  MAX_DOCUMENT_PAYLOAD_BYTES,
  readLocalJson,
  subscribeChunkedInQuery,
  writeLocalJson
} from './spaceService';

const ACTIVITY_STORAGE_KEY = 'heal_v2_activity_events';
const MAX_LOCAL_EVENTS = 400;

const activityListeners = new Set();

const notifyActivityListeners = () => {
  for (const listener of activityListeners) {
    try {
      listener();
    } catch (err) {
      console.warn('Activity listener error:', err);
    }
  }
};

const readLocalEvents = () => {
  const list = readLocalJson(ACTIVITY_STORAGE_KEY, []);
  return Array.isArray(list) ? list : [];
};

const upsertLocalEvent = (eventItem) => {
  const list = readLocalEvents().filter(
    (item) => item && String(item.id) !== String(eventItem.id)
  );
  const next = [eventItem, ...list].slice(0, MAX_LOCAL_EVENTS);
  writeLocalJson(ACTIVITY_STORAGE_KEY, next);
  return next;
};

const sortEventsDesc = (a, b) =>
  String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''));

/**
 * Merges and deduplicates space-scoped and standalone (`allowedUids`) activity events.
 */
export const subscribeActivityEventsForSpaces = (
  spaceIds = [],
  uid = '',
  cb
) => {
  const cleanSpaces = Array.from(
    new Set((spaceIds || []).filter(Boolean).map(String))
  );
  const cleanUid = String(uid || '').trim();

  if (cleanSpaces.length === 0 && !cleanUid) {
    cb([]);
    return () => {};
  }

  let spaceItems = [];
  let standaloneItems = [];

  const emitCombined = () => {
    const map = new Map();
    for (const item of [...spaceItems, ...standaloneItems]) {
      if (!item?.id) continue;
      map.set(String(item.id), item);
    }
    const merged = Array.from(map.values()).sort(sortEventsDesc);
    cb(merged);
  };

  const unsubSpaces =
    cleanSpaces.length > 0
      ? subscribeChunkedInQuery({
          collectionName: 'activityEvents',
          field: 'spaceId',
          values: cleanSpaces,
          storageKey: ACTIVITY_STORAGE_KEY,
          sortFn: sortEventsDesc,
          localListeners: activityListeners,
          cb: (items) => {
            spaceItems = items;
            emitCombined();
          }
        })
      : () => {};

  let unsubStandalone = () => {};
  let localStandaloneListener = null;

  if (cleanUid) {
    const emitLocalStandalone = () => {
      standaloneItems = readLocalEvents()
        .filter(
          (item) =>
            item &&
            String(item.spaceId) === 'standalone' &&
            Array.isArray(item.allowedUids) &&
            item.allowedUids.includes(cleanUid)
        )
        .sort(sortEventsDesc);
      emitCombined();
    };

    localStandaloneListener = emitLocalStandalone;
    activityListeners.add(emitLocalStandalone);
    emitLocalStandalone();

    if (isFirebaseConfigured && db) {
      const q = query(
        collection(db, 'activityEvents'),
        where('allowedUids', 'array-contains', cleanUid)
      );
      unsubStandalone = onSnapshot(
        q,
        (snap) => {
          standaloneItems = snap.docs
            .map((d) => {
              const data = d.data();
              return { ...data, id: data.id || d.id };
            })
            .sort(sortEventsDesc);
          emitCombined();
        },
        (err) => {
          console.warn(
            'Firestore standalone activity fallback:',
            err?.code || err?.message
          );
        }
      );
    }
  }

  return () => {
    unsubSpaces();
    unsubStandalone();
    if (localStandaloneListener) {
      activityListeners.delete(localStandaloneListener);
    }
  };
};

/**
 * Records a lightweight metadata activity event without ever throwing to callers.
 */
export const logActivityEvent = async ({
  spaceId,
  visibility = 'public',
  allowedUids = [],
  eventType,
  category = 'news',
  actorUid,
  actorName = '회원',
  title = '',
  summary = '',
  target = null
}) => {
  if (!spaceId || !eventType || !actorUid) return null;

  try {
    const now = new Date().toISOString();
    const eventId = `evt_${generateSecureToken('', 10)}`;
    const normalizedAllowed = Array.isArray(allowedUids)
      ? Array.from(new Set(allowedUids.filter(Boolean).map(String)))
      : [];

    const payload = {
      id: eventId,
      spaceId: String(spaceId),
      visibility: String(visibility || 'public'),
      allowedUids: normalizedAllowed,
      eventType: String(eventType),
      category: String(category || 'news'),
      actorUid: String(actorUid),
      actorName: String(actorName || '').trim() || '회원',
      title: String(title || '').trim().slice(0, 120),
      summary: String(summary || '').trim().slice(0, 280),
      target: target && typeof target === 'object' ? target : null,
      createdAt: now
    };

    assertPayloadWithinLimit(
      payload,
      MAX_DOCUMENT_PAYLOAD_BYTES,
      '활동 이벤트 용량이 제한을 초과했습니다.'
    );

    if (isFirebaseConfigured && db) {
      await setDoc(doc(db, 'activityEvents', eventId), payload);
    }

    upsertLocalEvent(payload);
    notifyActivityListeners();
    return payload;
  } catch (err) {
    console.warn('Activity event log skipped:', err?.code || err?.message);
    return null;
  }
};

/**
 * Deletes an activity event (`activityEvents/{eventId}`).
 */
export const deleteActivityEvent = async (eventId) => {
  if (!eventId) return;
  const targetId = String(eventId);

  if (isFirebaseConfigured && db) {
    try {
      await deleteDoc(doc(db, 'activityEvents', targetId));
    } catch (err) {
      console.warn(
        'Firestore delete failed (deleteActivityEvent):',
        err?.code || err?.message
      );
      throw new Error('활동 기록 삭제에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  const next = readLocalEvents().filter(
    (item) => item && String(item.id) !== targetId
  );
  writeLocalJson(ACTIVITY_STORAGE_KEY, next);
  notifyActivityListeners();
};
