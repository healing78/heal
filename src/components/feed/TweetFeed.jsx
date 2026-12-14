import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  canRepostAcrossSpaces,
  extractHashtags,
  HEALING78_SPACE_ID
} from '../../core/spaceRules';
import { extractMentionsFromText } from '../../core/mentionRules';
import { ACTIVITY_CATEGORIES } from '../../core/messageStreamAggregator';
import {
  buildDriveFolderPath,
  getGoogleDriveBridgeUrl,
  uploadMediaToGoogleDrive
} from '../../services/googleDriveBridge';
import {
  estimateUtf8Bytes,
  MAX_DOCUMENT_PAYLOAD_BYTES
} from '../../services/spaceService';
import { compressImage } from '../../utils/mediaCompressor';
import { useArmedAction } from '../../utils/useArmedAction';
import MentionText from './MentionText';
import MentionTextInput from './MentionTextInput';

const PAGE_CHUNK = 20;
const MAX_REPLY_LENGTH = 500;
const POST_KIND_META = {
  birthday: { label: '생일', roseEmoji: '🎂 ' },
  golden_bell: { label: '골든벨', roseEmoji: '🔔 ' },
  member_approved: { label: '가입', roseEmoji: '👋 ' },
  notice_created: { label: '공지', roseEmoji: '📢 ' },
  meeting_settled: { label: '정산', roseEmoji: '🧾 ' },
  member_role_changed: { label: '역할', roseEmoji: '⭐ ' }
};
const SAFE_AVATAR_BG = [
  '#e2e8f0',
  '#dbeafe',
  '#dcfce7',
  '#fef3c7',
  '#ede9fe',
  '#e0f2fe'
];

function getAvatarBg(uid) {
  const str = String(uid || '');
  let sum = 0;
  for (let i = 0; i < str.length; i += 1) {
    sum += str.charCodeAt(i);
  }
  return SAFE_AVATAR_BG[sum % SAFE_AVATAR_BG.length];
}

function formatCompactTimestamp(isoStr) {
  if (!isoStr) return '';
  const ts = Date.parse(String(isoStr));
  if (Number.isNaN(ts)) return String(isoStr).slice(0, 16);

  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return '방금';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}분 전`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}시간 전`;

  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${mm}.${dd} ${hh}:${min}`;
}

function getMediaDisplayUrl(img, preferThumb = false) {
  if (!img) return '';
  if (typeof img === 'string') return img;
  if (preferThumb && img.thumbUrl) return img.thumbUrl;
  if (img.driveFileId) {
    return `https://drive.google.com/thumbnail?id=${img.driveFileId}&sz=w1600`;
  }
  return img.url || img.dataUrl || img.driveViewUrl || img.thumbUrl || '';
}

function normalizeImageList(rawImages) {
  if (!Array.isArray(rawImages)) return [];
  return rawImages
    .map((img, idx) => {
      const thumb = getMediaDisplayUrl(img, true);
      const full = getMediaDisplayUrl(img, false);
      if (!full && !thumb) return null;
      return {
        id: (typeof img === 'object' && img?.id) || `img_${idx}`,
        thumbUrl: thumb || full,
        url: full || thumb
      };
    })
    .filter(Boolean);
}

export default function TweetFeed({
  posts = [],
  activityItems = [],
  activityLogItems = [],
  mentionItems = [],
  unreadMentionCount = 0,
  lastMentionSeenAt = '',
  mentionCandidatesBySpace = {},
  defaultMentionCandidates = [],
  openMentionsNonce = 0,
  canonicalUid = '',
  authorName = '',
  userUids = null,
  adminSpaceIds = [],
  spaceNamesMap = {},
  communityConfig = {},
  onToggleLike,
  onTogglePin,
  onDeletePost,
  onDeleteActivityEvent = null,
  onRepost,
  onAddReply,
  onDeleteReply,
  onToggleReplyLike,
  onOpenMeeting,
  onOpenActivityTarget,
  onMarkMentionsSeen = null,
  onSelectMentionMember = null,
  focusPostIntent = null,
  showCategoryBar = false,
  showSpaceBadge = true,
  emptyText = '게시글이 없습니다.'
}) {
  const [activeCategory, setActiveCategory] = useState('all');
  const [sortBy, setSortBy] = useState('latest'); // 'latest' | 'popular'
  const [searchQuery, setSearchQuery] = useState('');
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [openMenuPostId, setOpenMenuPostId] = useState(null);
  const [activeHashtag, setActiveHashtag] = useState('');
  const [displayLimit, setDisplayLimit] = useState(PAGE_CHUNK);
  const [focusedPostId, setFocusedPostId] = useState('');
  const [seenCutoffMs, setSeenCutoffMs] = useState(() =>
    lastMentionSeenAt ? Date.parse(String(lastMentionSeenAt)) || 0 : 0
  );
  const sentinelRef = useRef(null);
  const focusTimersRef = useRef({ scroll: null, clear: null });
  const quotePickedMentionsRef = useRef([]);
  const replyPickedMentionsRef = useRef({});

  const resolveCandidatesForSpace = (spaceId) =>
    mentionCandidatesBySpace[String(spaceId || '')] ||
    defaultMentionCandidates ||
    [];

  const [expandedReplyIds, setExpandedReplyIds] = useState(() => new Set());
  const [repostingPostId, setRepostingPostId] = useState(null);
  const [quoteContent, setQuoteContent] = useState('');
  const [repostError, setRepostError] = useState('');
  const [isReposting, setIsReposting] = useState(false);

  const [replyDrafts, setReplyDrafts] = useState({});
  const [replySubmittingId, setReplySubmittingId] = useState(null);
  const [replyErrorMap, setReplyErrorMap] = useState({});

  const [lightboxState, setLightboxState] = useState(null); // { images: [{ url, thumbUrl }], index: number }

  const { isArmed, runArmed } = useArmedAction();

  const adminSpaceSet = useMemo(
    () => new Set((adminSpaceIds || []).filter(Boolean).map(String)),
    [adminSpaceIds]
  );

  const spaceSignature = useMemo(() => {
    const ids = new Set();
    for (const p of posts || []) {
      if (p?.spaceId) ids.add(String(p.spaceId));
    }
    for (const a of activityItems || []) {
      if (a?.spaceId) ids.add(String(a.spaceId));
    }
    return Array.from(ids).sort().join(',');
  }, [posts, activityItems]);

  useEffect(() => {
    setDisplayLimit(PAGE_CHUNK);
  }, [activeCategory, sortBy, searchQuery, activeHashtag, spaceSignature]);

  const filteredAndSortedItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const tagFilter = activeHashtag.trim().toLowerCase();

    if (activeCategory === 'activity' && !tagFilter) {
      return (activityLogItems || [])
        .filter((item) => {
          if (!item) return false;
          if (!q) return true;
          const haystacks = [
            item.content,
            item.actorName,
            item.contextTitle,
            item.badgeLabel,
            item.spaceName
          ]
            .filter(Boolean)
            .map((s) => String(s).toLowerCase());
          return haystacks.some((h) => h.includes(q));
        })
        .sort((a, b) => (b?.sortMs || 0) - (a?.sortMs || 0));
    }

    if (activeCategory === 'mentions' && !tagFilter) {
      return (mentionItems || [])
        .filter((item) => {
          if (!item) return false;
          if (!q) return true;
          const haystacks = [
            item.content,
            item.actorName,
            item.contextTitle,
            item.badgeLabel,
            item.spaceName
          ]
            .filter(Boolean)
            .map((s) => String(s).toLowerCase());
          return haystacks.some((h) => h.includes(q));
        })
        .sort(
          (a, b) =>
            (b?.sortMs || 0) - (a?.sortMs || 0) ||
            String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''))
        );
    }

    const postEntries = (posts || [])
      .filter(Boolean)
      .map((post) => ({
        ...post,
        streamKind: 'post',
        category: 'posts'
      }));

    const activityEntries = (activityItems || [])
      .filter(Boolean)
      .map((item) => ({
        ...item,
        streamKind: 'activity'
      }));

    const combined = [...postEntries, ...activityEntries];

    const filtered = combined.filter((item) => {
      if (tagFilter) {
        if (item.streamKind !== 'post') return false;
        const postTags =
          Array.isArray(item.hashtags) && item.hashtags.length > 0
            ? item.hashtags
            : extractHashtags(item.content || '');
        const hasTag = postTags.some(
          (t) => String(t || '').toLowerCase() === tagFilter
        );
        if (!hasTag) return false;
      } else if (activeCategory !== 'all' && item.category !== activeCategory) {
        return false;
      }

      if (q) {
        const haystacks =
          item.streamKind === 'post'
            ? [
                item.content,
                item.authorName,
                item.attachedMeeting?.title,
                item.repostOf?.content,
                item.repostOf?.authorName,
                ...(Array.isArray(item.hashtags) ? item.hashtags : [])
              ]
            : [
                item.content,
                item.actorName,
                item.contextTitle,
                item.badgeLabel,
                item.spaceName
              ];
        const cleanHay = haystacks.filter(Boolean).map((s) => String(s).toLowerCase());
        if (!cleanHay.some((h) => h.includes(q))) return false;
      }
      return true;
    });

    const allowPinnedBoost =
      !tagFilter && (activeCategory === 'all' || activeCategory === 'posts');

    return [...filtered].sort((a, b) => {
      if (allowPinnedBoost) {
        const pinA = a.streamKind === 'post' && a.isPinned ? 1 : 0;
        const pinB = b.streamKind === 'post' && b.isPinned ? 1 : 0;
        if (pinB !== pinA) return pinB - pinA;
      }

      if (sortBy === 'popular') {
        const popA =
          a.streamKind === 'post'
            ? (a.likes?.length || 0) * 2 + (a.replies?.length || 0)
            : -1;
        const popB =
          b.streamKind === 'post'
            ? (b.likes?.length || 0) * 2 + (b.replies?.length || 0)
            : -1;
        if (popB !== popA) return popB - popA;
      }

      return String(b?.createdAt || '').localeCompare(String(a?.createdAt || ''));
    });
  }, [
    posts,
    activityItems,
    activityLogItems,
    mentionItems,
    activeCategory,
    sortBy,
    searchQuery,
    activeHashtag
  ]);

  const displayedItems = useMemo(
    () => filteredAndSortedItems.slice(0, displayLimit),
    [filteredAndSortedItems, displayLimit]
  );

  const focusLocalPost = (targetId) => {
    if (!targetId) return;
    const strId = String(targetId);

    if (focusTimersRef.current.scroll) {
      clearTimeout(focusTimersRef.current.scroll);
    }
    if (focusTimersRef.current.clear) {
      clearTimeout(focusTimersRef.current.clear);
    }

    setActiveCategory('all');
    setSearchQuery('');
    setActiveHashtag('');
    setExpandedReplyIds((prev) => {
      const next = new Set(prev);
      next.add(strId);
      return next;
    });

    const rawIndex = (posts || []).findIndex(
      (p) => p && String(p.id) === strId
    );
    const targetIdx = Math.max(rawIndex, 0);
    setDisplayLimit((prev) => Math.max(prev, targetIdx + PAGE_CHUNK));
    setFocusedPostId(strId);

    focusTimersRef.current.scroll = setTimeout(() => {
      if (typeof document !== 'undefined') {
        const escaped =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(strId)
            : strId.replace(/"/g, '\\"');
        const el = document.querySelector(`[data-post-id="${escaped}"]`);
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }, 160);

    focusTimersRef.current.clear = setTimeout(() => {
      setFocusedPostId((prev) => (prev === strId ? '' : prev));
    }, 2500);
  };

  useEffect(() => {
    const targetId = focusPostIntent?.postId;
    if (!targetId) return undefined;
    focusLocalPost(targetId);
    return undefined;
  }, [focusPostIntent?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!openMentionsNonce) return;
    const prevSeenMs = lastMentionSeenAt
      ? Date.parse(String(lastMentionSeenAt)) || 0
      : 0;
    setSeenCutoffMs(prevSeenMs);
    setActiveCategory('mentions');
    setSearchQuery('');
    setActiveHashtag('');
    onMarkMentionsSeen?.();
  }, [openMentionsNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      if (focusTimersRef.current.scroll) {
        clearTimeout(focusTimersRef.current.scroll);
      }
      if (focusTimersRef.current.clear) {
        clearTimeout(focusTimersRef.current.clear);
      }
    };
  }, []);

  useEffect(() => {
    if (!sentinelRef.current) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setDisplayLimit((prev) =>
            prev < filteredAndSortedItems.length ? prev + PAGE_CHUNK : prev
          );
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [filteredAndSortedItems.length]);

  useEffect(() => {
    if (!openMenuPostId) return undefined;
    const handlePointerDown = (e) => {
      if (!e.target?.closest?.('.tweet-overflow-wrap')) {
        setOpenMenuPostId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [openMenuPostId]);

  useEffect(() => {
    if (!lightboxState) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setLightboxState(null);
      } else if (e.key === 'ArrowLeft') {
        setLightboxState((prev) =>
          prev && prev.images.length > 1
            ? {
                ...prev,
                index: (prev.index - 1 + prev.images.length) % prev.images.length
              }
            : prev
        );
      } else if (e.key === 'ArrowRight') {
        setLightboxState((prev) =>
          prev && prev.images.length > 1
            ? { ...prev, index: (prev.index + 1) % prev.images.length }
            : prev
        );
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxState]);

  const toggleExpandReplies = (postId) => {
    setExpandedReplyIds((prev) => {
      const next = new Set(prev);
      if (next.has(postId)) next.delete(postId);
      else next.add(postId);
      return next;
    });
  };

  const updateReplyDraft = (postId, patch) => {
    setReplyDrafts((prev) => ({
      ...prev,
      [postId]: {
        text: '',
        imageUrl: '',
        thumbUrl: '',
        mimeType: 'image/jpeg',
        replyToReplyId: null,
        replyToUid: '',
        replyToAuthorName: '',
        ...(prev[postId] || {}),
        ...patch
      }
    }));
  };

  const handleSelectReplyImage = async (postId, file) => {
    if (!file) return;
    setReplyErrorMap((prev) => ({ ...prev, [postId]: '' }));
    try {
      const compressed = await compressImage(file, 960, 0.72);
      updateReplyDraft(postId, {
        imageUrl: compressed.dataUrl,
        thumbUrl: compressed.thumbUrl,
        mimeType: compressed.mimeType || 'image/jpeg'
      });
    } catch (err) {
      console.error('Reply image compression failed:', err);
      setReplyErrorMap((prev) => ({
        ...prev,
        [postId]: '이미지 처리 중 오류가 발생했습니다.'
      }));
    }
  };

  const handleSubmitReply = async (e, post) => {
    e.preventDefault();
    if (!onAddReply || !canonicalUid || replySubmittingId === post.id) return;

    const draft = replyDrafts[post.id] || {};
    const cleanText = String(draft.text || '').trim();
    if (!cleanText && !draft.imageUrl) {
      setReplyErrorMap((prev) => ({
        ...prev,
        [post.id]: '답글 내용 또는 사진을 입력해 주세요.'
      }));
      return;
    }
    if (cleanText.length > MAX_REPLY_LENGTH) {
      setReplyErrorMap((prev) => ({
        ...prev,
        [post.id]: `답글은 최대 ${MAX_REPLY_LENGTH}자까지 작성할 수 있습니다.`
      }));
      return;
    }

    setReplySubmittingId(post.id);
    setReplyErrorMap((prev) => ({ ...prev, [post.id]: '' }));

    try {
      let finalImageUrl = draft.imageUrl || '';
      const finalThumbUrl = draft.thumbUrl || finalImageUrl;

      const bridgeUrl = getGoogleDriveBridgeUrl(communityConfig);
      if (bridgeUrl && finalImageUrl.startsWith('data:')) {
        const replyFolderPath = buildDriveFolderPath({
          scopeKind: post.spaceId === HEALING78_SPACE_ID ? 'healing78' : 'space',
          spaceId: post.spaceId,
          spaceName: spaceNamesMap?.[post.spaceId] || '',
          area: 'feed-replies'
        });
        const driveRes = await uploadMediaToGoogleDrive({
          bridgeUrl,
          meetingId: 'community-feed-reply',
          meetingTitle: '커뮤니티 답글',
          uploaderName: authorName || '회원',
          mimeType: draft.mimeType || 'image/jpeg',
          base64Data: finalImageUrl,
          folderPath: replyFolderPath
        });
        if (driveRes?.ok && (driveRes.fileId || driveRes.viewUrl)) {
          const fileId = driveRes.fileId || '';
          const driveViewUrl = fileId
            ? `https://drive.google.com/thumbnail?id=${fileId}&sz=w1600`
            : driveRes.viewUrl || '';
          if (driveViewUrl) {
            finalImageUrl = driveViewUrl;
          }
        }
      }

      const spaceCands = resolveCandidatesForSpace(post.spaceId);
      const { mentionUids, mentionGroups } = extractMentionsFromText(
        cleanText,
        spaceCands,
        replyPickedMentionsRef.current[post.id] || []
      );

      const simulatedReply = {
        id: 'rep_00000000',
        authorUid: String(canonicalUid),
        authorName: String(authorName || '').trim() || '회원',
        content: cleanText,
        mentionUids,
        mentionGroups,
        imageUrl: finalImageUrl,
        thumbUrl: finalThumbUrl,
        replyToReplyId: draft.replyToReplyId || null,
        replyToUid: draft.replyToUid || '',
        replyToAuthorName: draft.replyToAuthorName || '',
        likes: [],
        createdAt: new Date().toISOString()
      };
      const simulatedPost = {
        ...post,
        replies: [...(Array.isArray(post.replies) ? post.replies : []), simulatedReply],
        updatedAt: simulatedReply.createdAt
      };
      if (estimateUtf8Bytes(simulatedPost) > MAX_DOCUMENT_PAYLOAD_BYTES) {
        setReplyErrorMap((prev) => ({
          ...prev,
          [post.id]:
            '답글 이미지 포함 게시글 용량이 850KB를 초과했습니다. 더 작은 이미지를 사용해 주세요.'
        }));
        return;
      }

      await onAddReply(post.id, {
        authorUid: String(canonicalUid),
        authorName: String(authorName || '').trim() || '회원',
        content: cleanText,
        mentionUids,
        mentionGroups,
        imageUrl: finalImageUrl,
        thumbUrl: finalThumbUrl,
        replyToReplyId: draft.replyToReplyId || null,
        replyToUid: draft.replyToUid || '',
        replyToAuthorName: draft.replyToAuthorName || ''
      });

      delete replyPickedMentionsRef.current[post.id];
      setReplyDrafts((prev) => {
        const next = { ...prev };
        delete next[post.id];
        return next;
      });
    } catch (err) {
      console.error('Failed to add reply:', err);
      setReplyErrorMap((prev) => ({
        ...prev,
        [post.id]: err?.message || '답글 등록에 실패했습니다.'
      }));
    } finally {
      setReplySubmittingId(null);
    }
  };

  const handleSubmitRepost = async (e, sourcePost) => {
    e.preventDefault();
    if (!onRepost || !canonicalUid || isReposting) return;
    if (!canRepostAcrossSpaces(sourcePost, sourcePost.spaceId)) return;

    const cleanQuote = quoteContent.trim();
    if (cleanQuote.length > MAX_REPLY_LENGTH) {
      setRepostError(`최대 ${MAX_REPLY_LENGTH}자까지 작성할 수 있습니다.`);
      return;
    }

    setIsReposting(true);
    setRepostError('');

    try {
      const spaceCands = resolveCandidatesForSpace(sourcePost.spaceId);
      const { mentionUids, mentionGroups } = extractMentionsFromText(
        cleanQuote,
        spaceCands,
        quotePickedMentionsRef.current
      );

      const candidateRepost = {
        id: 'post_0000000000',
        spaceId: sourcePost.spaceId,
        authorUid: String(canonicalUid),
        authorName: String(authorName || '').trim() || '회원',
        content: cleanQuote,
        hashtags: extractHashtags(cleanQuote),
        mentionUids,
        mentionGroups,
        images: [],
        attachedMeeting: null,
        repostOf: {
          id: sourcePost.id,
          authorUid: sourcePost.authorUid,
          authorName: sourcePost.authorName,
          content: sourcePost.content || '',
          images: (sourcePost.images || []).slice(0, 2),
          spaceId: sourcePost.spaceId,
          isQuote: Boolean(cleanQuote),
          createdAt: sourcePost.createdAt || ''
        },
        isQuote: Boolean(cleanQuote),
        likes: [],
        replies: [],
        isPinned: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      if (estimateUtf8Bytes(candidateRepost) > MAX_DOCUMENT_PAYLOAD_BYTES) {
        setRepostError('게시글 용량이 850KB를 초과했습니다.');
        return;
      }

      await onRepost({
        spaceId: sourcePost.spaceId,
        authorUid: String(canonicalUid),
        authorName: String(authorName || '').trim() || '회원',
        content: cleanQuote,
        mentionUids,
        mentionGroups,
        repostOfPost: sourcePost,
        isQuote: Boolean(cleanQuote)
      });

      quotePickedMentionsRef.current = [];
      setRepostingPostId(null);
      setQuoteContent('');
      setRepostError('');
    } catch (err) {
      console.error('Repost failed:', err);
      setRepostError(err?.message || '리포스트에 실패했습니다.');
    } finally {
      setIsReposting(false);
    }
  };

  const isSearchBarVisible =
    showSearchBar || Boolean(searchQuery.trim()) || sortBy !== 'latest';

  return (
    <div className="tweet-feed" style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
      {(showCategoryBar || activityItems.length > 0 || mentionItems.length > 0) && (
        <div className="message-category-row">
          <div className="home-underline-tabs message-category-underline" role="tablist" aria-label="메세지 분류">
            {ACTIVITY_CATEGORIES.map((cat) => (
              <button
                key={cat.key}
                type="button"
                role="tab"
                aria-selected={activeCategory === cat.key}
                className={`home-underline-tab ${
                  activeCategory === cat.key ? 'active' : ''
                }`}
                onClick={() => {
                  if (cat.key === 'mentions') {
                    const prevSeenMs = lastMentionSeenAt
                      ? Date.parse(String(lastMentionSeenAt)) || 0
                      : 0;
                    setSeenCutoffMs(prevSeenMs);
                    onMarkMentionsSeen?.();
                  }
                  setActiveCategory(cat.key);
                }}
              >
                <span>{cat.label}</span>
                {cat.key === 'mentions' && unreadMentionCount > 0 && (
                  <span className="mention-cat-badge">
                    {unreadMentionCount > 99 ? '99+' : unreadMentionCount}
                  </span>
                )}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`feed-search-toggle-btn ${isSearchBarVisible ? 'active' : ''}`}
            aria-expanded={isSearchBarVisible}
            aria-label="검색 및 정렬"
            onClick={() => {
              if (isSearchBarVisible && !searchQuery.trim() && sortBy === 'latest') {
                setShowSearchBar(false);
              } else {
                setShowSearchBar((prev) => !prev);
              }
            }}
          >
            검색
          </button>
        </div>
      )}

      {/* Collapsible Controls: Sort chips + Search */}
      {isSearchBarVisible && (
        <div className="feed-search-panel">
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className={`subtab-btn ${sortBy === 'latest' ? 'active' : ''}`}
              onClick={() => setSortBy('latest')}
            >
              최신순
            </button>
            <button
              type="button"
              className={`subtab-btn ${sortBy === 'popular' ? 'active' : ''}`}
              onClick={() => setSortBy('popular')}
            >
              인기순
            </button>
          </div>

          <div
            style={{
              position: 'relative',
              flex: 1,
              minWidth: '140px'
            }}
          >
            <input
              type="text"
              placeholder="검색"
              aria-label="피드 검색"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: '100%',
                height: '34px',
                padding: '5px 28px 5px 10px',
                borderRadius: 'var(--radius-base, 6px)',
                border: '1px solid var(--color-border, #cbd5e1)',
                background: 'var(--color-surface, #ffffff)',
                color: 'var(--color-text, #0f172a)',
                fontSize: '0.8125rem',
                outline: 'none'
              }}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => setSearchQuery('')}
                style={{
                  position: 'absolute',
                  right: '6px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--color-text-muted, #64748b)',
                  cursor: 'pointer',
                  fontSize: '0.875rem',
                  padding: '2px 4px'
                }}
              >
                ✕
              </button>
            )}
          </div>
        </div>
      )}

      {/* Active Hashtag Filter Banner */}
      {activeHashtag && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <button
            type="button"
            onClick={() => setActiveHashtag('')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: 'var(--radius-pill, 6px)',
              border: '1px solid var(--color-primary-border, #cbd5e1)',
              background: 'var(--color-primary-light, #f1f5f9)',
              color: 'var(--color-primary, #1e293b)',
              fontSize: '0.7812rem',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            <span>#{activeHashtag}</span>
            <span>✕</span>
          </button>
        </div>
      )}

      {/* Feed List */}
      {displayedItems.length === 0 ? (
        <div
          style={{
            padding: '28px 16px',
            textAlign: 'center',
            color: 'var(--color-text-muted, #64748b)',
            fontSize: '0.8438rem',
            border: '1px dashed var(--color-border, #cbd5e1)',
            borderRadius: 'var(--radius-base, 6px)',
            background: 'var(--color-subtle-bg, #f8fafc)'
          }}
        >
          {activeCategory === 'mentions'
            ? searchQuery.trim()
              ? '검색 결과가 없습니다.'
              : '나를 멘션한 내용이 없습니다.'
            : activeCategory === 'activity'
              ? searchQuery.trim()
                ? '검색 결과가 없습니다.'
                : '활동 기록이 없습니다.'
              : emptyText}
        </div>
      ) : (
        <div className="tweet-feed-list">
          {displayedItems.map((entry) => {
            if (entry.streamKind === 'mention') {
              const timeLabel = formatCompactTimestamp(entry.createdAt);
              const isUnread = Boolean((entry.sortMs || 0) > seenCutoffMs);
              const cardCandidates = resolveCandidatesForSpace(entry.spaceId);
              const canOpenSource = Boolean(
                entry.target &&
                  (onOpenActivityTarget ||
                    (entry.target.kind === 'post' && entry.target.postId))
              );

              return (
                <article
                  key={entry.id}
                  className={`tweet-card activity-card mention-inbox-card ${
                    isUnread ? 'is-unread' : ''
                  }`}
                >
                  <div className="activity-card-header">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        flexWrap: 'wrap',
                        minWidth: 0
                      }}
                    >
                      {isUnread && (
                        <span className="mention-unread-dot" aria-label="새 멘션" />
                      )}
                      <span className="activity-badge">{entry.badgeLabel}</span>
                      <strong
                        className="tweet-author-name"
                        style={{ color: 'var(--color-text, #0f172a)' }}
                      >
                        {entry.actorName || '회원'}
                      </strong>
                      {entry.contextTitle && (
                        <span className="activity-context-tag">
                          {entry.contextTitle}
                        </span>
                      )}
                    </div>
                    {timeLabel && (
                      <span className="sub-meta" style={{ flexShrink: 0 }}>
                        {timeLabel}
                      </span>
                    )}
                  </div>

                  {entry.content && (
                    <div
                      className="tweet-body"
                      style={{ color: 'var(--color-text, #0f172a)' }}
                    >
                      <MentionText
                        text={entry.content}
                        candidates={cardCandidates}
                        userUids={userUids}
                        onSelectMentionMember={onSelectMentionMember}
                      />
                    </div>
                  )}

                  <div className="activity-card-footer">
                    {showSpaceBadge && entry.spaceName && (
                      <span className="sub-meta" style={{ fontSize: '0.72rem' }}>
                        {entry.spaceName}
                      </span>
                    )}
                    {canOpenSource && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm activity-source-btn"
                        style={{ marginLeft: 'auto' }}
                        onClick={() => {
                          if (
                            entry.target?.kind === 'post' &&
                            entry.target?.postId &&
                            (posts || []).some(
                              (p) => p && String(p.id) === String(entry.target.postId)
                            )
                          ) {
                            focusLocalPost(entry.target.postId);
                            return;
                          }
                          onOpenActivityTarget?.(entry.target);
                        }}
                      >
                        원본 보기
                      </button>
                    )}
                  </div>
                </article>
              );
            }

            if (entry.streamKind === 'activity') {
              const images = normalizeImageList(entry.images || []);
              const timeLabel = formatCompactTimestamp(entry.createdAt);
              const activityCandidates = resolveCandidatesForSpace(entry.spaceId);

              if (entry.displayStyle === 'compact') {
                const canDeleteEvent = Boolean(
                  entry.eventDocId &&
                    onDeleteActivityEvent &&
                    ((canonicalUid && entry.actorUid === canonicalUid) ||
                      adminSpaceSet.has(String(entry.spaceId)) ||
                      (entry.spaceId === 'standalone' &&
                        canonicalUid &&
                        entry.actorUid === canonicalUid))
                );
                const eventMenuKey = `ev:${entry.id}`;
                const eventArmKey = `delete-ev:${entry.eventDocId}`;
                const isClickable = Boolean(
                  !entry.isDeletedMeeting && onOpenActivityTarget && entry.target
                );

                return (
                  <div
                    key={entry.id}
                    role={isClickable ? 'button' : undefined}
                    tabIndex={isClickable ? 0 : undefined}
                    className={`activity-compact-row ${
                      entry.isDeletedMeeting ? 'is-deleted-meeting' : ''
                    }`}
                    onClick={() =>
                      isClickable && onOpenActivityTarget(entry.target)
                    }
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && isClickable) {
                        e.preventDefault();
                        onOpenActivityTarget(entry.target);
                      }
                    }}
                  >
                    <div className="activity-compact-main">
                      <div className="activity-compact-head">
                        <span className="activity-badge">{entry.badgeLabel}</span>
                        {entry.actorName && (
                          <strong
                            className="tweet-author-name"
                            style={{ color: 'var(--color-text, #0f172a)' }}
                          >
                            {entry.actorName}
                          </strong>
                        )}
                        {entry.contextTitle && entry.contextTitle !== entry.actorName && (
                          <span className="activity-context-tag">{entry.contextTitle}</span>
                        )}
                      </div>
                      {entry.content && (
                        <div className="activity-compact-text">{entry.content}</div>
                      )}
                    </div>
                    <div className="activity-compact-side">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        {timeLabel && <span className="sub-meta">{timeLabel}</span>}
                        {canDeleteEvent && (
                          <div
                            className="tweet-overflow-wrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="tweet-overflow-btn"
                              aria-label="활동 기록 메뉴"
                              aria-expanded={openMenuPostId === eventMenuKey}
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenMenuPostId((prev) =>
                                  prev === eventMenuKey ? null : eventMenuKey
                                );
                              }}
                            >
                              ⋯
                            </button>
                            {openMenuPostId === eventMenuKey && (
                              <div className="tweet-overflow-menu" role="menu">
                                <button
                                  type="button"
                                  role="menuitem"
                                  className={`tweet-overflow-item ${
                                    isArmed(eventArmKey) ? 'is-armed' : ''
                                  }`}
                                  onClick={() => {
                                    runArmed(eventArmKey, () => {
                                      setOpenMenuPostId(null);
                                      onDeleteActivityEvent(entry.eventDocId);
                                    });
                                  }}
                                >
                                  {isArmed(eventArmKey) ? '삭제 확인' : '삭제'}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      {isClickable && (
                        <span className="activity-source-label">원본</span>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <article key={entry.id} className="tweet-card activity-card">
                  <div className="activity-card-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', minWidth: 0 }}>
                      <span className="activity-badge">{entry.badgeLabel}</span>
                      <strong
                        className="tweet-author-name"
                        style={{ color: 'var(--color-text, #0f172a)' }}
                      >
                        {entry.actorName || '회원'}
                      </strong>
                      {entry.contextTitle && (
                        <span className="activity-context-tag">{entry.contextTitle}</span>
                      )}
                    </div>
                    {timeLabel && (
                      <span className="sub-meta" style={{ flexShrink: 0 }}>
                        {timeLabel}
                      </span>
                    )}
                  </div>

                  {entry.content && (
                    <div className="tweet-body" style={{ color: 'var(--color-text, #0f172a)' }}>
                      <MentionText
                        text={entry.content}
                        candidates={activityCandidates}
                        userUids={userUids}
                        onSelectMentionMember={onSelectMentionMember}
                      />
                    </div>
                  )}

                  {entry.extraLabel && (
                    <div className="sub-meta" style={{ fontSize: '0.75rem' }}>
                      {entry.extraLabel}
                    </div>
                  )}

                  {images.length > 0 && (
                    <div
                      className={`tweet-img-grid cols-${Math.min(4, images.length)}`}
                      style={{
                        display: 'grid',
                        gridTemplateColumns:
                          images.length === 1 ? '1fr' : 'repeat(2, minmax(0, 1fr))',
                        gap: '6px'
                      }}
                    >
                      {images.map((img, idx) => (
                        <button
                          key={img.id || idx}
                          type="button"
                          onClick={() => setLightboxState({ images, index: idx })}
                          style={{
                            border: '1px solid var(--color-divider, #e2e8f0)',
                            borderRadius: 'var(--radius-base, 6px)',
                            padding: 0,
                            overflow: 'hidden',
                            background: 'var(--color-subtle-bg, #f8fafc)',
                            cursor: 'pointer',
                            aspectRatio: images.length === 1 ? '16 / 10' : '1 / 1',
                            maxHeight: images.length === 1 ? '320px' : '220px'
                          }}
                        >
                          <img
                            src={img.thumbUrl}
                            alt="활동 사진"
                            style={{
                              width: '100%',
                              height: '100%',
                              objectFit: 'cover',
                              display: 'block'
                            }}
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="activity-card-footer">
                    {showSpaceBadge && entry.spaceName && (
                      <span className="sub-meta" style={{ fontSize: '0.72rem' }}>
                        {entry.spaceName}
                      </span>
                    )}
                    {onOpenActivityTarget && entry.target && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm activity-source-btn"
                        style={{ marginLeft: 'auto' }}
                        onClick={() => onOpenActivityTarget(entry.target)}
                      >
                        원본 보기
                      </button>
                    )}
                  </div>
                </article>
              );
            }

            const post = entry;
            const isAdmin = adminSpaceSet.has(String(post.spaceId));
            const isOwner = Boolean(canonicalUid && post.authorUid === canonicalUid);
            const likes = Array.isArray(post.likes) ? post.likes : [];
            const isLiked = Boolean(canonicalUid && likes.includes(canonicalUid));
            const replies = Array.isArray(post.replies) ? post.replies : [];
            const isRepliesOpen = expandedReplyIds.has(post.id);
            const postImages = normalizeImageList(
              Array.isArray(post.images) ? post.images : post.media
            ).slice(0, 4);
            const spaceLabel = post.spaceId ? spaceNamesMap[post.spaceId] : '';
            const canRepost =
              Boolean(canonicalUid) &&
              Boolean(onRepost) &&
              canRepostAcrossSpaces(post, post.spaceId);
            const replyDraft = replyDrafts[post.id] || {};
            const replyError = replyErrorMap[post.id] || '';
            const quoteImages = post.repostOf
              ? normalizeImageList(post.repostOf.images).slice(0, 2)
              : [];

            return (
              <article
                key={post.id}
                data-post-id={post.id}
                className={`tweet-card tweet-post-card ${
                  focusedPostId === post.id ? 'is-focused-post' : ''
                }`}
              >
                {/* Post Header */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px'
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      minWidth: 0
                    }}
                  >
                    <div
                      className="feed-avatar-circle sm"
                      style={{
                        width: '32px',
                        height: '32px',
                        borderRadius: '50%',
                        backgroundColor: getAvatarBg(post.authorUid),
                        color: 'var(--color-text, #0f172a)',
                        fontSize: '0.8125rem',
                        fontWeight: 800,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}
                    >
                      {(post.authorName || '회').slice(0, 1)}
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        flexWrap: 'wrap',
                        minWidth: 0
                      }}
                    >
                      <strong
                        style={{
                          fontSize: '0.875rem',
                          fontWeight: 700,
                          color: 'var(--color-text, #0f172a)'
                        }}
                      >
                        {post.authorName || '회원'}
                      </strong>
                      {post.postKind && POST_KIND_META[post.postKind] && (
                        <span className="community-tag">
                          <span className="rose-only" aria-hidden="true">
                            {POST_KIND_META[post.postKind].roseEmoji}
                          </span>
                          {POST_KIND_META[post.postKind].label}
                        </span>
                      )}
                      {showSpaceBadge && spaceLabel && (
                        <span className="tweet-space-tag">
                          {spaceLabel}
                        </span>
                      )}
                      <span className="sub-meta">
                        {formatCompactTimestamp(post.createdAt)}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                    {post.isPinned && (
                      <span className="tweet-pin-tag">고정</span>
                    )}
                    {((isAdmin && onTogglePin) ||
                      ((isOwner || isAdmin) && onDeletePost)) && (
                      <div className="tweet-overflow-wrap">
                        <button
                          type="button"
                          className="tweet-overflow-btn"
                          aria-label="게시글 메뉴"
                          aria-expanded={openMenuPostId === post.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenuPostId((prev) =>
                              prev === post.id ? null : post.id
                            );
                          }}
                        >
                          ⋯
                        </button>
                        {openMenuPostId === post.id && (
                          <div className="tweet-overflow-menu" role="menu">
                            {isAdmin && onTogglePin && (
                              <button
                                type="button"
                                role="menuitem"
                                className="tweet-overflow-item"
                                onClick={() => {
                                  setOpenMenuPostId(null);
                                  onTogglePin(post.id, !post.isPinned);
                                }}
                              >
                                {post.isPinned ? '고정 해제' : '고정'}
                              </button>
                            )}
                            {(isOwner || isAdmin) && onDeletePost && (
                              <button
                                type="button"
                                role="menuitem"
                                className={`tweet-overflow-item ${
                                  isArmed(`delete-post:${post.id}`)
                                    ? 'is-armed'
                                    : ''
                                }`}
                                onClick={() => {
                                  const armed = isArmed(`delete-post:${post.id}`);
                                  runArmed(`delete-post:${post.id}`, () => {
                                    setOpenMenuPostId(null);
                                    onDeletePost(post.id);
                                  });
                                  if (!armed) return;
                                }}
                              >
                                {isArmed(`delete-post:${post.id}`)
                                  ? '삭제 확인'
                                  : '삭제'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Post Body Content */}
                {post.content && (
                    <div
                      style={{
                        fontSize: '0.875rem',
                        lineHeight: 1.55,
                        color: 'var(--color-text, #0f172a)',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word'
                      }}
                    >
                      <MentionText
                        text={post.content}
                        candidates={resolveCandidatesForSpace(post.spaceId)}
                        userUids={userUids}
                        onSelectHashtag={(tag) =>
                          setActiveHashtag((prev) => (prev === tag ? '' : tag))
                        }
                        onSelectMentionMember={onSelectMentionMember}
                      />
                    </div>
                )}

                {/* Nested Quote / Repost Card */}
                {post.repostOf && (
                  <div
                    className="tweet-quote-card"
                    style={{
                      border: '1px solid var(--color-border, #cbd5e1)',
                      borderRadius: 'var(--radius-base, 6px)',
                      background: 'var(--color-subtle-bg, #f8fafc)',
                      padding: '10px 12px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '6px'
                    }}
                  >
                    {!post.repostOf.authorName && !post.repostOf.content ? (
                      <span className="muted-text">[삭제된 게시글입니다]</span>
                    ) : (
                      <>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}
                        >
                          <strong
                            style={{
                              fontSize: '0.8125rem',
                              fontWeight: 700,
                              color: 'var(--color-text, #0f172a)'
                            }}
                          >
                            {post.repostOf.authorName || '회원'}
                          </strong>
                          {post.repostOf.createdAt && (
                            <span className="sub-meta">
                              {formatCompactTimestamp(post.repostOf.createdAt)}
                            </span>
                          )}
                        </div>
                        {post.repostOf.content && (
                          <div
                            style={{
                              fontSize: '0.8125rem',
                              lineHeight: 1.45,
                              color: 'var(--color-text, #0f172a)',
                              whiteSpace: 'pre-wrap',
                              wordBreak: 'break-word'
                            }}
                          >
                            <MentionText
                              text={post.repostOf.content}
                              candidates={resolveCandidatesForSpace(
                                post.repostOf.spaceId || post.spaceId
                              )}
                              userUids={userUids}
                              onSelectHashtag={(tag) =>
                                setActiveHashtag((prev) => (prev === tag ? '' : tag))
                              }
                              onSelectMentionMember={onSelectMentionMember}
                            />
                          </div>
                        )}
                        {quoteImages.length > 0 && (
                          <div
                            style={{
                              display: 'grid',
                              gridTemplateColumns:
                                quoteImages.length === 1
                                  ? 'minmax(0, 1fr)'
                                  : 'repeat(2, minmax(0, 1fr))',
                              gap: '6px'
                            }}
                          >
                            {quoteImages.map((img, idx) => (
                              <button
                                key={img.id}
                                type="button"
                                onClick={() =>
                                  setLightboxState({
                                    images: quoteImages,
                                    index: idx
                                  })
                                }
                                style={{
                                  border: '1px solid var(--color-divider, #e2e8f0)',
                                  borderRadius: 'var(--radius-base, 6px)',
                                  overflow: 'hidden',
                                  padding: 0,
                                  background: 'transparent',
                                  cursor: 'pointer',
                                  aspectRatio: '16 / 10'
                                }}
                              >
                                <img
                                  src={img.thumbUrl || img.url}
                                  alt="인용 이미지"
                                  loading="lazy"
                                  style={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'cover',
                                    display: 'block'
                                  }}
                                />
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Attached Meeting Card */}
                {post.attachedMeeting && (
                  <div
                    role="button"
                    tabIndex={0}
                    className="tweet-meeting-card"
                    onClick={() =>
                      onOpenMeeting && onOpenMeeting(post.attachedMeeting)
                    }
                    onKeyDown={(e) =>
                      e.key === 'Enter' &&
                      onOpenMeeting &&
                      onOpenMeeting(post.attachedMeeting)
                    }
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      padding: '9px 11px',
                      borderRadius: 'var(--radius-base, 6px)',
                      border: '1px solid var(--color-border, #cbd5e1)',
                      background: 'var(--color-subtle-bg, #f8fafc)',
                      cursor: onOpenMeeting ? 'pointer' : 'default'
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '7px',
                        minWidth: 0
                      }}
                    >
                      <span style={{ fontSize: '0.875rem' }}>📅</span>
                      <strong
                        style={{
                          fontSize: '0.8438rem',
                          color: 'var(--color-text, #0f172a)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                      >
                        {post.attachedMeeting.title || '모임'}
                      </strong>
                    </div>
                    {post.attachedMeeting.dateOnly && (
                      <span className="sub-meta" style={{ whiteSpace: 'nowrap' }}>
                        {post.attachedMeeting.dateOnly}
                      </span>
                    )}
                  </div>
                )}

                {/* Post Images Grid (1~4 images) */}
                {postImages.length > 0 && (
                  <div
                    className={`tweet-img-grid count-${postImages.length}`}
                    style={{
                      display: 'grid',
                      gridTemplateColumns:
                        postImages.length === 1
                          ? 'minmax(0, 1fr)'
                          : 'repeat(2, minmax(0, 1fr))',
                      gap: '6px'
                    }}
                  >
                    {postImages.map((img, idx) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() =>
                          setLightboxState({
                            images: postImages,
                            index: idx
                          })
                        }
                        style={{
                          border: '1px solid var(--color-divider, #e2e8f0)',
                          borderRadius: 'var(--radius-base, 6px)',
                          overflow: 'hidden',
                          padding: 0,
                          background: 'var(--color-subtle-bg, #f8fafc)',
                          cursor: 'pointer',
                          aspectRatio:
                            postImages.length === 1
                              ? '16 / 10'
                              : postImages.length === 3 && idx === 0
                                ? '16 / 9'
                                : '1 / 1',
                          gridColumn:
                            postImages.length === 3 && idx === 0
                              ? '1 / -1'
                              : undefined
                        }}
                      >
                        <img
                          src={img.thumbUrl || img.url}
                          alt="게시글 첨부 사진"
                          loading="lazy"
                          style={{
                            width: '100%',
                            height: '100%',
                            objectFit: 'cover',
                            display: 'block'
                          }}
                        />
                      </button>
                    ))}
                  </div>
                )}

                {/* Actions Row (Minimal Borderless Thread Style) */}
                <div className="tweet-actions-row">
                  <button
                    type="button"
                    className={`tweet-action-btn ${isRepliesOpen ? 'active' : ''}`}
                    onClick={() => toggleExpandReplies(post.id)}
                    aria-expanded={isRepliesOpen}
                  >
                    <span>💬</span>
                    <span>{replies.length}</span>
                  </button>

                  {canRepost && (
                    <button
                      type="button"
                      className={`tweet-action-btn ${repostingPostId === post.id ? 'active' : ''}`}
                      onClick={() => {
                        setRepostingPostId((prev) =>
                          prev === post.id ? null : post.id
                        );
                        setQuoteContent('');
                        setRepostError('');
                      }}
                      aria-label="리포스트"
                    >
                      <span>🔁</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className={`tweet-action-btn ${isLiked ? 'is-liked' : ''}`}
                    disabled={!canonicalUid || !onToggleLike}
                    onClick={() => onToggleLike && onToggleLike(post.id, post)}
                  >
                    <span>{isLiked ? '♥' : '♡'}</span>
                    <span>{likes.length}</span>
                  </button>
                </div>

                {/* Inline Same-Space Repost / Quote Drawer */}
                {repostingPostId === post.id && (
                  <form
                    onSubmit={(e) => handleSubmitRepost(e, post)}
                    style={{
                      background: 'var(--color-subtle-bg, #f8fafc)',
                      border: '1px solid var(--color-border, #cbd5e1)',
                      borderRadius: 'var(--radius-base, 6px)',
                      padding: '10px',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px'
                    }}
                  >
                    <MentionTextInput
                      multiline={true}
                      rows={2}
                      popupPlacement="below"
                      maxLength={MAX_REPLY_LENGTH}
                      placeholder="인용 코멘트 (#해시태그 · @멘션)"
                      ariaLabel="인용 코멘트"
                      value={quoteContent}
                      candidates={resolveCandidatesForSpace(post.spaceId)}
                      onMentionPicked={(cand) => {
                        quotePickedMentionsRef.current = [
                          ...quotePickedMentionsRef.current,
                          cand
                        ];
                      }}
                      onChange={(nextVal) => setQuoteContent(nextVal)}
                      style={{
                        width: '100%',
                        padding: '8px',
                        borderRadius: 'var(--radius-base, 6px)',
                        border: '1px solid var(--color-border, #cbd5e1)',
                        background: 'var(--color-surface, #ffffff)',
                        color: 'var(--color-text, #0f172a)',
                        fontSize: '0.8125rem',
                        fontFamily: 'inherit',
                        resize: 'vertical'
                      }}
                    />
                    {repostError && (
                      <div className="warning-banner" role="alert" style={{ marginTop: 0 }}>
                        {repostError}
                      </div>
                    )}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'flex-end',
                        gap: '6px'
                      }}
                    >
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          setRepostingPostId(null);
                          setQuoteContent('');
                          setRepostError('');
                        }}
                      >
                        취소
                      </button>
                      <button
                        type="submit"
                        className="btn btn-primary btn-sm"
                        disabled={isReposting}
                      >
                        {isReposting
                          ? '게시 중...'
                          : quoteContent.trim()
                            ? '인용 리포스트'
                            : '리포스트'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Expandable Reply Thread */}
                {isRepliesOpen && (
                  <div className="tweet-thread">
                    {replies.length === 0 ? (
                      <div className="sub-meta">답글이 없습니다.</div>
                    ) : (
                      <div
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px'
                        }}
                      >
                        {replies.map((rep) => {
                          const repLikes = Array.isArray(rep.likes) ? rep.likes : [];
                          const repLiked = Boolean(
                            canonicalUid && repLikes.includes(canonicalUid)
                          );
                          const canDeleteRep =
                            Boolean(onDeleteReply) &&
                            Boolean(
                              canonicalUid &&
                                (rep.authorUid === canonicalUid || isAdmin)
                            );
                          const repImgUrl = rep.thumbUrl || rep.imageUrl || '';
                          const repFullUrl = rep.imageUrl || rep.thumbUrl || '';
                          const deleteKey = `delete-reply:${post.id}:${rep.id}`;

                          return (
                            <div
                              key={rep.id}
                              style={{
                                paddingBottom: '8px',
                                borderBottom: '1px solid var(--color-divider, #e2e8f0)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '4px'
                              }}
                            >
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '8px'
                                }}
                              >
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    flexWrap: 'wrap'
                                  }}
                                >
                                  <strong
                                    style={{
                                      fontSize: '0.8125rem',
                                      fontWeight: 700,
                                      color: 'var(--color-text, #0f172a)'
                                    }}
                                  >
                                    {rep.authorName || '회원'}
                                  </strong>
                                  <span className="sub-meta">
                                    {formatCompactTimestamp(rep.createdAt)}
                                  </span>
                                </div>

                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px'
                                  }}
                                >
                                  {onToggleReplyLike && canonicalUid && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onToggleReplyLike(post.id, rep.id)
                                      }
                                      style={{
                                        border: 'none',
                                        background: 'transparent',
                                        fontSize: '0.75rem',
                                        fontWeight: 600,
                                        color: repLiked
                                          ? 'var(--color-primary, #1e293b)'
                                          : 'var(--color-text-muted, #64748b)',
                                        cursor: 'pointer'
                                      }}
                                    >
                                      {repLiked ? '♥' : '♡'} {repLikes.length}
                                    </button>
                                  )}
                                  {canonicalUid && onAddReply && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateReplyDraft(post.id, {
                                          replyToReplyId: rep.id,
                                          replyToUid: rep.authorUid || '',
                                          replyToAuthorName: rep.authorName || '회원'
                                        })
                                      }
                                      style={{
                                        border: 'none',
                                        background: 'transparent',
                                        fontSize: '0.75rem',
                                        fontWeight: 600,
                                        color: 'var(--color-text-muted, #64748b)',
                                        cursor: 'pointer'
                                      }}
                                    >
                                      답글
                                    </button>
                                  )}
                                  {canDeleteRep && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        runArmed(deleteKey, () =>
                                          onDeleteReply(post.id, rep.id)
                                        )
                                      }
                                      style={{
                                        border: 'none',
                                        background: 'transparent',
                                        fontSize: '0.75rem',
                                        fontWeight: isArmed(deleteKey) ? 800 : 600,
                                        color: 'var(--color-text-muted, #64748b)',
                                        cursor: 'pointer'
                                      }}
                                    >
                                      {isArmed(deleteKey) ? '삭제 확인' : '삭제'}
                                    </button>
                                  )}
                                </div>
                              </div>

                              {(rep.replyToAuthorName || rep.content) && (
                                <div
                                  style={{
                                    fontSize: '0.8438rem',
                                    lineHeight: 1.45,
                                    color: 'var(--color-text, #0f172a)',
                                    whiteSpace: 'pre-wrap',
                                    wordBreak: 'break-word'
                                  }}
                                >
                                  {rep.replyToAuthorName && (
                                    <span
                                      className={`mention-token ${
                                        rep.replyToUid &&
                                        userUids instanceof Set &&
                                        userUids.has(String(rep.replyToUid))
                                          ? 'is-mention-me'
                                          : ''
                                      }`}
                                      style={{
                                        fontWeight: 700,
                                        color: 'var(--color-text, #0f172a)',
                                        marginRight: '5px'
                                      }}
                                    >
                                      @{rep.replyToAuthorName}
                                    </span>
                                  )}
                                  <MentionText
                                    text={rep.content}
                                    candidates={resolveCandidatesForSpace(post.spaceId)}
                                    userUids={userUids}
                                    onSelectHashtag={(tag) =>
                                      setActiveHashtag((prev) =>
                                        prev === tag ? '' : tag
                                      )
                                    }
                                    onSelectMentionMember={onSelectMentionMember}
                                  />
                                </div>
                              )}

                              {repImgUrl && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLightboxState({
                                      images: [
                                        {
                                          id: `${rep.id}_img`,
                                          url: repFullUrl,
                                          thumbUrl: repImgUrl
                                        }
                                      ],
                                      index: 0
                                    })
                                  }
                                  style={{
                                    alignSelf: 'flex-start',
                                    padding: 0,
                                    border: '1px solid var(--color-divider, #e2e8f0)',
                                    borderRadius: 'var(--radius-base, 6px)',
                                    overflow: 'hidden',
                                    background: 'transparent',
                                    cursor: 'pointer',
                                    maxWidth: '180px'
                                  }}
                                >
                                  <img
                                    src={repImgUrl}
                                    alt="답글 첨부 사진"
                                    loading="lazy"
                                    style={{
                                      width: '100%',
                                      maxHeight: '140px',
                                      objectFit: 'cover',
                                      display: 'block'
                                    }}
                                  />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Inline Reply Form */}
                    {canonicalUid && onAddReply && (
                      <form
                        onSubmit={(e) => handleSubmitReply(e, post)}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px'
                        }}
                      >
                        {replyDraft.replyToAuthorName && (
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              alignSelf: 'flex-start',
                              padding: '2px 8px',
                              borderRadius: 'var(--radius-pill, 6px)',
                              background: 'var(--color-surface, #ffffff)',
                              border: '1px solid var(--color-border, #cbd5e1)',
                              fontSize: '0.75rem',
                              color: 'var(--color-text, #0f172a)',
                              fontWeight: 600
                            }}
                          >
                            <span>@{replyDraft.replyToAuthorName}</span>
                            <button
                              type="button"
                              aria-label="답글 대상 취소"
                              onClick={() =>
                                updateReplyDraft(post.id, {
                                  replyToReplyId: null,
                                  replyToUid: '',
                                  replyToAuthorName: ''
                                })
                              }
                              style={{
                                border: 'none',
                                background: 'transparent',
                                cursor: 'pointer',
                                color: 'var(--color-text-muted, #64748b)',
                                fontSize: '0.75rem'
                              }}
                            >
                              ✕
                            </button>
                          </div>
                        )}

                        {replyDraft.imageUrl && (
                          <div
                            style={{
                              position: 'relative',
                              alignSelf: 'flex-start',
                              width: '72px',
                              height: '72px',
                              borderRadius: 'var(--radius-base, 6px)',
                              overflow: 'hidden',
                              border: '1px solid var(--color-border, #cbd5e1)'
                            }}
                          >
                            <img
                              src={replyDraft.thumbUrl || replyDraft.imageUrl}
                              alt="답글 사진 미리보기"
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'cover',
                                display: 'block'
                              }}
                            />
                            <button
                              type="button"
                              aria-label="답글 사진 제거"
                              onClick={() =>
                                updateReplyDraft(post.id, {
                                  imageUrl: '',
                                  thumbUrl: ''
                                })
                              }
                              style={{
                                position: 'absolute',
                                top: '2px',
                                right: '2px',
                                width: '20px',
                                height: '20px',
                                borderRadius: 'var(--radius-pill, 6px)',
                                border: 'none',
                                background: 'rgba(15, 23, 42, 0.72)',
                                color: '#ffffff',
                                fontSize: '0.6875rem',
                                cursor: 'pointer'
                              }}
                            >
                              ✕
                            </button>
                          </div>
                        )}

                        {replyError && (
                          <div
                            className="warning-banner"
                            role="alert"
                            style={{ marginTop: 0 }}
                          >
                            {replyError}
                          </div>
                        )}

                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px'
                          }}
                        >
                          <label
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              height: '34px',
                              padding: '0 9px',
                              borderRadius: 'var(--radius-base, 6px)',
                              border: '1px solid var(--color-border, #cbd5e1)',
                              background: 'var(--color-surface, #ffffff)',
                              cursor: 'pointer',
                              fontSize: '0.8125rem',
                              flexShrink: 0
                            }}
                            title="사진 첨부"
                          >
                            📷
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: 'none' }}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (file) handleSelectReplyImage(post.id, file);
                              }}
                            />
                          </label>

                          <MentionTextInput
                            multiline={false}
                            popupPlacement="above"
                            maxLength={MAX_REPLY_LENGTH}
                            placeholder="답글 입력 (@멘션)"
                            ariaLabel="답글 입력"
                            value={replyDraft.text || ''}
                            candidates={resolveCandidatesForSpace(post.spaceId)}
                            onMentionPicked={(cand) => {
                              const prevList =
                                replyPickedMentionsRef.current[post.id] || [];
                              replyPickedMentionsRef.current[post.id] = [
                                ...prevList,
                                cand
                              ];
                            }}
                            onChange={(nextVal) =>
                              updateReplyDraft(post.id, { text: nextVal })
                            }
                            wrapperStyle={{ flex: 1, minWidth: 0 }}
                            style={{
                              width: '100%',
                              height: '34px',
                              padding: '6px 10px',
                              borderRadius: 'var(--radius-base, 6px)',
                              border: '1px solid var(--color-border, #cbd5e1)',
                              background: 'var(--color-surface, #ffffff)',
                              color: 'var(--color-text, #0f172a)',
                              fontSize: '0.8125rem',
                              outline: 'none'
                            }}
                          />

                          <button
                            type="submit"
                            className="btn btn-primary btn-sm"
                            disabled={
                              replySubmittingId === post.id ||
                              (!String(replyDraft.text || '').trim() &&
                                !replyDraft.imageUrl)
                            }
                            style={{ height: '34px', whiteSpace: 'nowrap' }}
                          >
                            {replySubmittingId === post.id ? '저장...' : '등록'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {displayLimit < filteredAndSortedItems.length && (
            <div ref={sentinelRef} className="infinite-scroll-sentinel">
              불러오는 중... ({displayedItems.length}/{filteredAndSortedItems.length})
            </div>
          )}
        </div>
      )}

      {/* Inline Image Lightbox */}
      {lightboxState && lightboxState.images.length > 0 && (
        <div
          className="lightbox-overlay"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxState(null)}
        >
          <div
            className="lightbox-top-bar"
            onClick={(e) => e.stopPropagation()}
          >
            <span style={{ fontSize: '0.8125rem', fontWeight: 600 }}>
              {lightboxState.index + 1} / {lightboxState.images.length}
            </span>
            <button
              type="button"
              className="lightbox-close-btn"
              onClick={() => setLightboxState(null)}
              aria-label="닫기"
            >
              ×
            </button>
          </div>

          <div
            className="lightbox-main-view"
            style={{ position: 'relative' }}
            onClick={(e) => e.stopPropagation()}
          >
            {lightboxState.images.length > 1 && (
              <button
                type="button"
                aria-label="이전 사진"
                onClick={() =>
                  setLightboxState((prev) => ({
                    ...prev,
                    index:
                      (prev.index - 1 + prev.images.length) % prev.images.length
                  }))
                }
                style={{
                  position: 'absolute',
                  left: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: '38px',
                  height: '38px',
                  borderRadius: 'var(--radius-base, 6px)',
                  border: '1px solid rgba(255, 255, 255, 0.35)',
                  background: 'rgba(15, 23, 42, 0.65)',
                  color: '#ffffff',
                  fontSize: '1.25rem',
                  cursor: 'pointer'
                }}
              >
                ‹
              </button>
            )}

            <img
              src={lightboxState.images[lightboxState.index]?.url}
              alt="확대 사진"
              className="lightbox-img"
              onError={(e) => {
                const thumb =
                  lightboxState.images[lightboxState.index]?.thumbUrl;
                if (thumb && e.currentTarget.src !== thumb) {
                  e.currentTarget.src = thumb;
                }
              }}
            />

            {lightboxState.images.length > 1 && (
              <button
                type="button"
                aria-label="다음 사진"
                onClick={() =>
                  setLightboxState((prev) => ({
                    ...prev,
                    index: (prev.index + 1) % prev.images.length
                  }))
                }
                style={{
                  position: 'absolute',
                  right: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: '38px',
                  height: '38px',
                  borderRadius: 'var(--radius-base, 6px)',
                  border: '1px solid rgba(255, 255, 255, 0.35)',
                  background: 'rgba(15, 23, 42, 0.65)',
                  color: '#ffffff',
                  fontSize: '1.25rem',
                  cursor: 'pointer'
                }}
              >
                ›
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
