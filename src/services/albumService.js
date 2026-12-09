import {
  deleteDoc,
  doc,
  runTransaction,
  setDoc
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

const DIRECT_ALBUMS_STORAGE_KEY = 'heal_v2_direct_albums';

const albumListeners = new Set();

const notifyAlbumListeners = () => {
  for (const listener of albumListeners) {
    try {
      listener();
    } catch (err) {
      console.warn('Album listener error:', err);
    }
  }
};

const readLocalAlbums = () => {
  const list = readLocalJson(DIRECT_ALBUMS_STORAGE_KEY, []);
  return Array.isArray(list) ? list : [];
};

const upsertLocalAlbum = (item) => {
  const list = readLocalAlbums();
  const exists = list.some((a) => a && String(a.id) === String(item.id));
  const next = exists
    ? list.map((a) => (String(a.id) === String(item.id) ? item : a))
    : [item, ...list];
  writeLocalJson(DIRECT_ALBUMS_STORAGE_KEY, next);
  return next;
};

const removeLocalAlbum = (mediaId) => {
  const next = readLocalAlbums().filter(
    (a) => a && String(a.id) !== String(mediaId)
  );
  writeLocalJson(DIRECT_ALBUMS_STORAGE_KEY, next);
  return next;
};

const sortAlbumsDesc = (a, b) =>
  String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''));

/**
 * Subscribes to direct album uploads (`communityAlbums`) for the given `spaceIds` (chunked by 10).
 */
export const subscribeDirectAlbumsForSpaces = (spaceIds = [], cb) => {
  return subscribeChunkedInQuery({
    collectionName: 'communityAlbums',
    field: 'spaceId',
    values: spaceIds,
    storageKey: DIRECT_ALBUMS_STORAGE_KEY,
    sortFn: sortAlbumsDesc,
    localListeners: albumListeners,
    cb
  });
};

/**
 * Creates a direct album item in `communityAlbums/{mediaId}` with 850KB payload guard.
 */
export const createDirectAlbumItem = async ({
  spaceId,
  uploaderUid,
  uploaderName,
  mediaType = 'image',
  url,
  thumbUrl = '',
  driveFileId = '',
  driveDownloadUrl = '',
  durationSec = 0,
  caption = ''
}) => {
  if (!spaceId) throw new Error('공간 정보가 필요합니다.');
  if (!uploaderUid) throw new Error('로그인이 필요합니다.');
  if (!url && !driveDownloadUrl && !thumbUrl) {
    throw new Error('업로드할 이미지 또는 동영상 URL이 필요합니다.');
  }

  const now = new Date().toISOString();
  const mediaId = `alb_${generateSecureToken('', 10)}`;

  const item = {
    id: mediaId,
    spaceId: String(spaceId),
    uploaderUid: String(uploaderUid),
    uploaderName: String(uploaderName || '').trim() || '회원',
    mediaType: mediaType === 'video' ? 'video' : 'image',
    url: String(url || ''),
    thumbUrl: String(thumbUrl || ''),
    driveFileId: String(driveFileId || ''),
    driveDownloadUrl: String(driveDownloadUrl || ''),
    durationSec: Number(durationSec) || 0,
    caption: String(caption || '').trim().slice(0, 200),
    likes: [],
    createdAt: now
  };

  assertPayloadWithinLimit(
    item,
    MAX_DOCUMENT_PAYLOAD_BYTES,
    '미디어 용량이 850KB를 초과했습니다. 더 작은 파일로 다시 시도해 주세요.'
  );

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'communityAlbums', mediaId), item);
    } catch (err) {
      console.warn('Firestore write failed (createDirectAlbumItem):', err?.code || err?.message);
      throw new Error('앨범 저장에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  upsertLocalAlbum(item);
  notifyAlbumListeners();
  return item;
};

/**
 * Deletes a direct album item (`communityAlbums/{mediaId}`).
 */
export const deleteDirectAlbumItem = async (mediaId) => {
  if (!mediaId) return;
  const targetId = String(mediaId);

  if (isFirebaseConfigured && db) {
    try {
      await deleteDoc(doc(db, 'communityAlbums', targetId));
    } catch (err) {
      console.warn('Firestore delete failed (deleteDirectAlbumItem):', err?.code || err?.message);
      throw new Error('앨범 항목 삭제에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  removeLocalAlbum(targetId);
  notifyAlbumListeners();
};

/**
 * Toggles a user's like on a direct album item (`communityAlbums/{mediaId}`).
 */
export const toggleDirectAlbumLike = async (mediaId, uid) => {
  if (!mediaId || !uid) return null;
  const targetId = String(mediaId);
  const cleanUid = String(uid);
  let updatedItem = null;

  if (isFirebaseConfigured && db) {
    const itemRef = doc(db, 'communityAlbums', targetId);
    updatedItem = await runTransaction(db, async (tx) => {
      const snap = await tx.get(itemRef);
      if (!snap.exists()) {
        throw new Error('앨범 항목을 찾을 수 없습니다.');
      }
      const data = { ...snap.data(), id: snap.data().id || snap.id };
      const likes = Array.isArray(data.likes) ? data.likes : [];
      const exists = likes.includes(cleanUid);
      const nextLikes = exists
        ? likes.filter((id) => id !== cleanUid)
        : [...likes, cleanUid];
      tx.update(itemRef, { likes: nextLikes });
      return { ...data, likes: nextLikes };
    });
  } else {
    const existing = readLocalAlbums().find((a) => a && String(a.id) === targetId);
    if (!existing) {
      throw new Error('앨범 항목을 찾을 수 없습니다.');
    }
    const likes = Array.isArray(existing.likes) ? existing.likes : [];
    const exists = likes.includes(cleanUid);
    const nextLikes = exists
      ? likes.filter((id) => id !== cleanUid)
      : [...likes, cleanUid];
    updatedItem = { ...existing, likes: nextLikes };
  }

  upsertLocalAlbum(updatedItem);
  notifyAlbumListeners();
  return updatedItem;
};
