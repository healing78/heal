import {
  deleteDoc,
  doc,
  runTransaction,
  setDoc,
  updateDoc
} from 'firebase/firestore';
import {
  canRepostAcrossSpaces,
  extractHashtags,
  generateSecureToken,
  HEALING78_SPACE_ID
} from '../core/spaceRules';
import { buildBirthdayPostId } from '../core/birthdayRules';
import { db, isFirebaseConfigured } from './firebase';
import {
  assertPayloadWithinLimit,
  MAX_DOCUMENT_PAYLOAD_BYTES,
  readLocalJson,
  subscribeChunkedInQuery,
  writeLocalJson
} from './spaceService';

const POSTS_STORAGE_KEY = 'heal_v2_posts';
const MAX_POST_CONTENT_LENGTH = 500;
const MAX_POST_IMAGES = 4;

const postListeners = new Set();

const notifyPostListeners = () => {
  for (const listener of postListeners) {
    try {
      listener();
    } catch (err) {
      console.warn('Feed listener error:', err);
    }
  }
};

const readLocalPosts = () => {
  const list = readLocalJson(POSTS_STORAGE_KEY, []);
  return Array.isArray(list) ? list : [];
};

const upsertLocalPost = (postObj) => {
  const list = readLocalPosts();
  const exists = list.some((p) => p && String(p.id) === String(postObj.id));
  const next = exists
    ? list.map((p) => (String(p.id) === String(postObj.id) ? postObj : p))
    : [postObj, ...list];
  writeLocalJson(POSTS_STORAGE_KEY, next);
  return next;
};

const removeLocalPost = (postId) => {
  const next = readLocalPosts().filter(
    (p) => p && String(p.id) !== String(postId)
  );
  writeLocalJson(POSTS_STORAGE_KEY, next);
  return next;
};

const sortPosts = (a, b) => {
  const pinDiff = (b?.isPinned ? 1 : 0) - (a?.isPinned ? 1 : 0);
  if (pinDiff !== 0) return pinDiff;
  return String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''));
};

const mutatePostTx = async (postId, mutator) => {
  if (!postId) return null;
  const targetId = String(postId);
  let updatedPost = null;

  if (isFirebaseConfigured && db) {
    const postRef = doc(db, 'posts', targetId);
    updatedPost = await runTransaction(db, async (tx) => {
      const snap = await tx.get(postRef);
      if (!snap.exists()) {
        throw new Error('게시글을 찾을 수 없습니다.');
      }
      const current = { ...snap.data(), id: snap.data().id || snap.id };
      const { post: nextPost, patch } = mutator(current);
      tx.update(postRef, patch);
      return nextPost;
    });
  } else {
    const existing = readLocalPosts().find((p) => p && String(p.id) === targetId);
    if (!existing) {
      throw new Error('게시글을 찾을 수 없습니다.');
    }
    updatedPost = mutator(existing).post;
  }

  upsertLocalPost(updatedPost);
  notifyPostListeners();
  return updatedPost;
};

/**
 * Subscribes to posts across the given `spaceIds` (chunked by 10, JS sorted by isPinned desc, createdAt desc).
 */
export const subscribePostsForSpaces = (spaceIds = [], cb) => {
  return subscribeChunkedInQuery({
    collectionName: 'posts',
    field: 'spaceId',
    values: spaceIds,
    storageKey: POSTS_STORAGE_KEY,
    sortFn: sortPosts,
    localListeners: postListeners,
    cb
  });
};

/**
 * Creates a community feed post with hashtag extraction, same-space repost guard, and 850KB payload guard.
 */
export const createPost = async ({
  spaceId,
  authorUid,
  authorName,
  content = '',
  images = [],
  attachedMeeting = null,
  repostOfPost = null,
  isQuote = false,
  mentionUids = [],
  mentionGroups = []
}) => {
  if (!spaceId) throw new Error('게시할 공간 정보가 필요합니다.');
  if (!authorUid) throw new Error('로그인이 필요합니다.');

  const cleanContent = String(content || '').trim();
  if (cleanContent.length > MAX_POST_CONTENT_LENGTH) {
    throw new Error(`게시글은 최대 ${MAX_POST_CONTENT_LENGTH}자까지 작성할 수 있습니다.`);
  }

  const normalizedImages = Array.isArray(images) ? images.slice(0, MAX_POST_IMAGES) : [];
  if (!cleanContent && normalizedImages.length === 0 && !attachedMeeting && !repostOfPost) {
    throw new Error('내용, 사진 또는 첨부할 항목을 입력해 주세요.');
  }

  if (repostOfPost && !canRepostAcrossSpaces(repostOfPost, spaceId)) {
    throw new Error('다른 공간의 게시글은 리포스트할 수 없습니다.');
  }

  const now = new Date().toISOString();
  const postId = `post_${generateSecureToken('', 10)}`;
  const normalizedMentionUids = Array.isArray(mentionUids)
    ? Array.from(new Set(mentionUids.filter(Boolean).map(String)))
    : [];
  const normalizedMentionGroups = Array.isArray(mentionGroups)
    ? Array.from(new Set(mentionGroups.filter(Boolean).map(String)))
    : [];

  const post = {
    id: postId,
    spaceId: String(spaceId),
    authorUid: String(authorUid),
    authorName: String(authorName || '').trim() || '회원',
    content: cleanContent,
    hashtags: extractHashtags(cleanContent),
    mentionUids: normalizedMentionUids,
    mentionGroups: normalizedMentionGroups,
    images: normalizedImages,
    attachedMeeting: attachedMeeting || null,
    repostOf: repostOfPost
      ? {
          id: repostOfPost.id,
          authorUid: repostOfPost.authorUid,
          authorName: repostOfPost.authorName,
          content: repostOfPost.content || '',
          images: (repostOfPost.images || []).slice(0, 2),
          spaceId: repostOfPost.spaceId,
          isQuote: Boolean(isQuote),
          createdAt: repostOfPost.createdAt || ''
        }
      : null,
    isQuote: Boolean(isQuote),
    likes: [],
    replies: [],
    isPinned: false,
    createdAt: now,
    updatedAt: now
  };

  assertPayloadWithinLimit(
    post,
    MAX_DOCUMENT_PAYLOAD_BYTES,
    '게시글 및 사진 용량이 850KB를 초과했습니다. 사진 수를 줄이거나 용량을 축소해 주세요.'
  );

  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, 'posts', postId), post);
    } catch (err) {
      console.warn('Firestore write failed (createPost):', err?.code || err?.message);
      throw new Error('게시글 저장에 실패했습니다. 네트워크 상태를 확인 후 다시 시도해 주세요.');
    }
  }

  upsertLocalPost(post);
  notifyPostListeners();
  return post;
};

/**
 * Deletes a post (`posts/{postId}`).
 */
export const deletePost = async (postId) => {
  if (!postId) return;
  const targetId = String(postId);

  if (isFirebaseConfigured && db) {
    try {
      await deleteDoc(doc(db, 'posts', targetId));
    } catch (err) {
      console.warn('Firestore delete failed (deletePost):', err?.code || err?.message);
      throw new Error('게시글 삭제에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  removeLocalPost(targetId);
  notifyPostListeners();
};

/**
 * Toggles a user's like on a post.
 */
export const togglePostLike = async (postId, uid) => {
  if (!postId || !uid) return null;
  const cleanUid = String(uid);
  const now = new Date().toISOString();

  return mutatePostTx(postId, (post) => {
    const likes = Array.isArray(post.likes) ? post.likes : [];
    const exists = likes.includes(cleanUid);
    const nextLikes = exists
      ? likes.filter((id) => id !== cleanUid)
      : [...likes, cleanUid];
    const patch = { likes: nextLikes, updatedAt: now };
    return { post: { ...post, ...patch }, patch };
  });
};

/**
 * Pins or unpins a post in the space timeline.
 */
export const togglePostPin = async (postId, isPinned) => {
  if (!postId) return null;
  const targetId = String(postId);
  const patch = {
    isPinned: Boolean(isPinned),
    updatedAt: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    try {
      await updateDoc(doc(db, 'posts', targetId), patch);
    } catch (err) {
      console.warn('Firestore write failed (togglePostPin):', err?.code || err?.message);
      throw new Error('게시글 고정 설정에 실패했습니다. 네트워크 상태를 확인해 주세요.');
    }
  }

  const existing = readLocalPosts().find((p) => p && String(p.id) === targetId);
  const updated = existing ? { ...existing, ...patch } : { id: targetId, ...patch };
  upsertLocalPost(updated);
  notifyPostListeners();
  return updated;
};

/**
 * Appends a reply (up to 500 chars and optional 1 image) to `posts/{postId}.replies`.
 */
export const addPostReply = async (
  postId,
  {
    authorUid,
    authorName,
    content,
    imageUrl = '',
    thumbUrl = '',
    replyToReplyId = null,
    replyToUid = '',
    replyToAuthorName = '',
    mentionUids = [],
    mentionGroups = []
  }
) => {
  if (!postId) throw new Error('대상 게시글 정보가 필요합니다.');
  if (!authorUid) throw new Error('로그인이 필요합니다.');

  const cleanContent = String(content || '').trim();
  if (cleanContent.length > MAX_POST_CONTENT_LENGTH) {
    throw new Error(`답글은 최대 ${MAX_POST_CONTENT_LENGTH}자까지 작성할 수 있습니다.`);
  }
  if (!cleanContent && !imageUrl) {
    throw new Error('답글 내용 또는 사진을 입력해 주세요.');
  }

  const now = new Date().toISOString();
  const normalizedMentionUids = Array.isArray(mentionUids)
    ? Array.from(new Set(mentionUids.filter(Boolean).map(String)))
    : [];
  const normalizedMentionGroups = Array.isArray(mentionGroups)
    ? Array.from(new Set(mentionGroups.filter(Boolean).map(String)))
    : [];

  const reply = {
    id: `rep_${generateSecureToken('', 8)}`,
    authorUid: String(authorUid),
    authorName: String(authorName || '').trim() || '회원',
    content: cleanContent,
    mentionUids: normalizedMentionUids,
    mentionGroups: normalizedMentionGroups,
    imageUrl: String(imageUrl || ''),
    thumbUrl: String(thumbUrl || ''),
    replyToReplyId: replyToReplyId ? String(replyToReplyId) : null,
    replyToUid: replyToUid ? String(replyToUid) : '',
    replyToAuthorName: String(replyToAuthorName || '').trim(),
    likes: [],
    createdAt: now
  };

  await mutatePostTx(postId, (post) => {
    const currentReplies = Array.isArray(post.replies) ? post.replies : [];
    const nextReplies = [...currentReplies, reply];
    const nextPost = { ...post, replies: nextReplies, updatedAt: now };
    assertPayloadWithinLimit(
      nextPost,
      MAX_DOCUMENT_PAYLOAD_BYTES,
      '답글 이미지 포함 게시글 용량이 850KB를 초과했습니다. 더 작은 이미지를 사용해 주세요.'
    );
    return {
      post: nextPost,
      patch: { replies: nextReplies, updatedAt: now }
    };
  });

  return reply;
};

/**
 * Deletes a reply from `posts/{postId}.replies`.
 */
export const deletePostReply = async (postId, replyId) => {
  if (!postId || !replyId) return null;
  const targetReplyId = String(replyId);
  const now = new Date().toISOString();

  return mutatePostTx(postId, (post) => {
    const currentReplies = Array.isArray(post.replies) ? post.replies : [];
    const nextReplies = currentReplies.filter(
      (r) => r && String(r.id) !== targetReplyId
    );
    const patch = { replies: nextReplies, updatedAt: now };
    return { post: { ...post, ...patch }, patch };
  });
};

/**
 * Toggles a user's like on a specific reply inside `posts/{postId}.replies`.
 */
export const toggleReplyLike = async (postId, replyId, uid) => {
  if (!postId || !replyId || !uid) return null;
  const targetReplyId = String(replyId);
  const cleanUid = String(uid);
  const now = new Date().toISOString();

  return mutatePostTx(postId, (post) => {
    const currentReplies = Array.isArray(post.replies) ? post.replies : [];
    const nextReplies = currentReplies.map((r) => {
      if (!r || String(r.id) !== targetReplyId) return r;
      const likes = Array.isArray(r.likes) ? r.likes : [];
      const exists = likes.includes(cleanUid);
      return {
        ...r,
        likes: exists ? likes.filter((id) => id !== cleanUid) : [...likes, cleanUid]
      };
    });
    const patch = { replies: nextReplies, updatedAt: now };
    return { post: { ...post, ...patch }, patch };
  });
};

/**
 * Ensures at most one system birthday celebration post exists per member per year.
 */
export const ensureBirthdayPost = async ({
  member,
  birthdayYear,
  solarDateOnly,
  lunarLabel = ''
}) => {
  if (!member?.uid || !birthdayYear) {
    throw new Error('생일 회원 정보가 필요합니다.');
  }

  const targetUid = String(member.uid);
  const yearNum = Number(birthdayYear);
  const postId = buildBirthdayPostId(yearNum, targetUid);
  const now = new Date().toISOString();
  const displayName = (member.realName || '회원').trim() || '회원';
  const lunarSuffix = lunarLabel ? ` (${lunarLabel})` : '';

  const post = {
    id: postId,
    spaceId: HEALING78_SPACE_ID,
    authorUid: 'system:birthday',
    authorName: 'Healing78',
    postKind: 'birthday',
    birthdayTargetUid: targetUid,
    birthdayYear: yearNum,
    birthdayDateOnly: String(solarDateOnly || ''),
    content: `${displayName}님의 생일을 축하합니다!${lunarSuffix} #생일축하`,
    hashtags: ['생일축하'],
    images: [],
    attachedMeeting: null,
    repostOf: null,
    isQuote: false,
    likes: [],
    replies: [],
    isPinned: false,
    createdAt: now,
    updatedAt: now
  };

  let resolvedPost = null;

  if (isFirebaseConfigured && db) {
    try {
      const postRef = doc(db, 'posts', postId);
      resolvedPost = await runTransaction(db, async (tx) => {
        const snap = await tx.get(postRef);
        if (snap.exists()) {
          const data = snap.data();
          return { ...data, id: data.id || snap.id };
        }
        tx.set(postRef, post);
        return post;
      });
    } catch (err) {
      console.warn(
        'Firestore tx fallback (ensureBirthdayPost):',
        err?.code || err?.message
      );
      throw new Error('생일 축하 게시글을 여는 데 실패했습니다.');
    }
  } else {
    const existing = readLocalPosts().find(
      (p) => p && String(p.id) === postId
    );
    resolvedPost = existing || post;
  }

  upsertLocalPost(resolvedPost);
  notifyPostListeners();
  return resolvedPost;
};

function buildEventPostId(eventKey) {
  const safe = String(eventKey || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96);
  return `post_ev_${safe}`;
}

/**
 * Ensures at most one system event post exists per deterministic eventKey.
 * Supported postKinds: 'golden_bell' | 'member_approved' | 'notice_created' | 'meeting_settled' | 'member_role_changed'
 */
export const ensureEventPost = async ({
  spaceId = HEALING78_SPACE_ID,
  eventKey,
  postKind,
  authorUid = 'system:event',
  authorName = 'Healing78',
  content,
  hashtags = [],
  attachedMeeting = null
}) => {
  const cleanKey = String(eventKey || '').trim();
  const cleanContent = String(content || '').trim();
  if (!spaceId || !cleanKey || !postKind || !cleanContent) return null;

  const postId = buildEventPostId(cleanKey);
  const now = new Date().toISOString();
  const mergedTags = Array.from(
    new Set([...(Array.isArray(hashtags) ? hashtags : []), ...extractHashtags(cleanContent)])
  ).filter(Boolean);

  const post = {
    id: postId,
    spaceId: String(spaceId),
    authorUid: String(authorUid || 'system:event'),
    authorName: String(authorName || 'Healing78').trim() || 'Healing78',
    postKind: String(postKind),
    eventKey: cleanKey,
    content: cleanContent,
    hashtags: mergedTags,
    images: [],
    attachedMeeting: attachedMeeting || null,
    repostOf: null,
    isQuote: false,
    likes: [],
    replies: [],
    isPinned: false,
    createdAt: now,
    updatedAt: now
  };

  let resolvedPost = null;

  if (isFirebaseConfigured && db) {
    try {
      const postRef = doc(db, 'posts', postId);
      resolvedPost = await runTransaction(db, async (tx) => {
        const snap = await tx.get(postRef);
        if (snap.exists()) {
          const data = snap.data();
          return { ...data, id: data.id || snap.id };
        }
        tx.set(postRef, post);
        return post;
      });
    } catch (err) {
      console.warn(
        'Firestore tx fallback (ensureEventPost):',
        err?.code || err?.message
      );
      return null;
    }
  } else {
    const existing = readLocalPosts().find(
      (p) => p && String(p.id) === postId
    );
    resolvedPost = existing || post;
  }

  upsertLocalPost(resolvedPost);
  notifyPostListeners();
  return resolvedPost;
};
