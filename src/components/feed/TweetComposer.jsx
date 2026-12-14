import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  extractHashtags,
  HEALING78_SPACE_ID
} from '../../core/spaceRules';
import { extractMentionsFromText } from '../../core/mentionRules';
import MentionTextInput from './MentionTextInput';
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

const MAX_CONTENT_LENGTH = 500;
const MAX_IMAGES = 4;

function normalizeAttachableMeeting(meeting) {
  if (!meeting || !meeting.id) return null;
  const scopeKind =
    meeting.scopeKind ||
    (meeting.scopeType === 'space'
      ? 'space'
      : meeting.scopeType === 'standalone'
        ? 'standalone'
        : 'healing78');
  const spaceId =
    meeting.spaceId !== undefined
      ? meeting.spaceId
      : scopeKind === 'healing78'
        ? HEALING78_SPACE_ID
        : null;
  const dateOnly =
    meeting.dateOnly || String(meeting.date || '').slice(0, 10) || '';
  const encodedId = encodeURIComponent(String(meeting.id));
  const fallbackPath =
    scopeKind === 'space' && spaceId
      ? `/s/${encodeURIComponent(String(spaceId))}/meetings/${encodedId}`
      : scopeKind === 'standalone'
        ? `/p/${encodedId}`
        : `/meetings/${encodedId}`;

  return {
    id: String(meeting.id),
    title: String(meeting.title || '').trim() || '모임',
    dateOnly,
    scopeKind,
    spaceId,
    baseSharePath: meeting.baseSharePath || fallbackPath
  };
}

export default function TweetComposer({
  canonicalUid = '',
  authorName = '',
  targetSpaces = [],
  defaultSpaceId = HEALING78_SPACE_ID,
  lockSpaceId = null,
  attachableMeetings = [],
  communityConfig = {},
  mentionCandidatesBySpace = {},
  defaultMentionCandidates = [],
  collapsible = false,
  isModal = false,
  isOpen = true,
  focusTrigger = 0,
  onDraftChange = null,
  onSubmittingChange = null,
  onCancel = null,
  onSubmitted = null,
  placeholder = '소식을 남겨보세요 (#해시태그 · @멘션)',
  onCreatePost
}) {
  const resolveInitialSpaceId = () => {
    if (lockSpaceId) return String(lockSpaceId);
    if (
      defaultSpaceId &&
      targetSpaces.some((s) => s && String(s.id) === String(defaultSpaceId))
    ) {
      return String(defaultSpaceId);
    }
    if (targetSpaces.length > 0 && targetSpaces[0]?.id) {
      return String(targetSpaces[0].id);
    }
    return String(defaultSpaceId || HEALING78_SPACE_ID);
  };

  const [selectedSpaceId, setSelectedSpaceId] = useState(resolveInitialSpaceId);
  const [isExpanded, setIsExpanded] = useState(() => !collapsible);
  const [content, setContent] = useState('');
  const [images, setImages] = useState([]);
  const [showMeetingPicker, setShowMeetingPicker] = useState(false);
  const [selectedMeetingId, setSelectedMeetingId] = useState('');
  const [isCompressing, setIsCompressing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const fileInputRef = useRef(null);
  const textareaRef = useRef(null);
  const pickedMentionsRef = useRef([]);

  const activeSpaceId = lockSpaceId ? String(lockSpaceId) : selectedSpaceId;
  const activeMentionCandidates = useMemo(
    () => mentionCandidatesBySpace[activeSpaceId] || defaultMentionCandidates || [],
    [mentionCandidatesBySpace, activeSpaceId, defaultMentionCandidates]
  );

  useEffect(() => {
    if (lockSpaceId) {
      setSelectedSpaceId(String(lockSpaceId));
      return;
    }
    if (targetSpaces.length > 0) {
      const stillValid = targetSpaces.some(
        (s) => s && String(s.id) === String(selectedSpaceId)
      );
      if (!stillValid) {
        const preferred =
          targetSpaces.find(
            (s) => s && String(s.id) === String(defaultSpaceId)
          ) || targetSpaces[0];
        if (preferred?.id) {
          setSelectedSpaceId(String(preferred.id));
        }
      }
    }
  }, [lockSpaceId, targetSpaces, defaultSpaceId, selectedSpaceId]);

  useEffect(() => {
    setSelectedMeetingId('');
    pickedMentionsRef.current = [];
  }, [activeSpaceId]);

  useEffect(() => {
    onDraftChange?.(
      Boolean(content.trim() || images.length > 0 || selectedMeetingId)
    );
  }, [content, images.length, selectedMeetingId, onDraftChange]);

  useEffect(() => {
    onSubmittingChange?.(Boolean(isSubmitting || isCompressing));
  }, [isSubmitting, isCompressing, onSubmittingChange]);

  useEffect(() => {
    if (!isOpen || lockSpaceId) return;
    if (content.trim() || images.length > 0 || selectedMeetingId) return;
    if (
      defaultSpaceId &&
      targetSpaces.some((s) => s && String(s.id) === String(defaultSpaceId))
    ) {
      setSelectedSpaceId(String(defaultSpaceId));
    } else if (targetSpaces.length > 0 && targetSpaces[0]?.id) {
      setSelectedSpaceId(String(targetSpaces[0].id));
    }
  }, [
    isOpen,
    lockSpaceId,
    defaultSpaceId,
    targetSpaces,
    content,
    images.length,
    selectedMeetingId
  ]);

  useEffect(() => {
    if (!focusTrigger || focusTrigger <= 0) return undefined;
    const timerId = setTimeout(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = String(el.value || '').length;
      if (typeof el.setSelectionRange === 'function') {
        el.setSelectionRange(len, len);
      }
    }, 40);
    return () => clearTimeout(timerId);
  }, [focusTrigger]);

  const hashtags = useMemo(() => extractHashtags(content), [content]);

  const normalizedMeetings = useMemo(() => {
    return (attachableMeetings || [])
      .map(normalizeAttachableMeeting)
      .filter((m) => {
        if (!m) return false;
        if (!activeSpaceId) return true;
        return m.spaceId === activeSpaceId;
      });
  }, [attachableMeetings, activeSpaceId]);

  const attachedMeeting = useMemo(() => {
    if (!selectedMeetingId) return null;
    return (
      normalizedMeetings.find((m) => m.id === String(selectedMeetingId)) || null
    );
  }, [normalizedMeetings, selectedMeetingId]);

  const handleSelectImages = async (e) => {
    const picked = Array.from(e.target.files || []);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (!picked.length) return;
    if (collapsible) setIsExpanded(true);

    const remaining = MAX_IMAGES - images.length;
    if (remaining <= 0) {
      setErrorMsg(`사진은 최대 ${MAX_IMAGES}장까지 첨부할 수 있습니다.`);
      return;
    }

    const filesToProcess = picked.slice(0, remaining);
    if (picked.length > remaining) {
      setErrorMsg(`최대 ${MAX_IMAGES}장까지만 선택되어 ${remaining}장만 추가됩니다.`);
    } else {
      setErrorMsg('');
    }

    setIsCompressing(true);
    try {
      const compressedList = [];
      for (let i = 0; i < filesToProcess.length; i += 1) {
        const file = filesToProcess[i];
        const compressed = await compressImage(file, 960, 0.72);
        compressedList.push({
          id: `img_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
          url: compressed.dataUrl,
          thumbUrl: compressed.thumbUrl,
          mimeType: compressed.mimeType || 'image/jpeg',
          driveFileId: '',
          driveDownloadUrl: ''
        });
      }
      setImages((prev) => [...prev, ...compressedList].slice(0, MAX_IMAGES));
    } catch (err) {
      console.error('Image compression failed:', err);
      setErrorMsg('이미지 처리 중 오류가 발생했습니다.');
    } finally {
      setIsCompressing(false);
    }
  };

  const handleRemoveImage = (imageId) => {
    setImages((prev) => prev.filter((img) => img.id !== imageId));
    setErrorMsg('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canonicalUid || !onCreatePost || isSubmitting || isCompressing) return;

    const cleanContent = content.trim();
    if (!cleanContent && images.length === 0 && !attachedMeeting) {
      setErrorMsg('내용, 사진 또는 모임을 입력해 주세요.');
      return;
    }
    if (cleanContent.length > MAX_CONTENT_LENGTH) {
      setErrorMsg(`최대 ${MAX_CONTENT_LENGTH}자까지 작성할 수 있습니다.`);
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const bridgeUrl = getGoogleDriveBridgeUrl(communityConfig);
      const canUseDrive = Boolean(bridgeUrl);
      const targetSpaceMeta = (targetSpaces || []).find(
        (s) => s && String(s.id) === String(activeSpaceId)
      );
      const feedFolderPath = buildDriveFolderPath({
        scopeKind: activeSpaceId === HEALING78_SPACE_ID ? 'healing78' : 'space',
        spaceId: activeSpaceId,
        spaceName: targetSpaceMeta?.label || '',
        area: 'feed'
      });

      const finalImages = [];
      for (const img of images) {
        let nextUrl = img.url;
        let driveFileId = img.driveFileId || '';
        let driveDownloadUrl = img.driveDownloadUrl || '';

        if (canUseDrive && !driveFileId && nextUrl.startsWith('data:')) {
          const driveRes = await uploadMediaToGoogleDrive({
            bridgeUrl,
            meetingId: 'community-feed',
            meetingTitle: '커뮤니티 피드',
            uploaderName: authorName || '회원',
            mimeType: img.mimeType || 'image/jpeg',
            base64Data: nextUrl,
            folderPath: feedFolderPath
          });
          if (driveRes?.ok && (driveRes.fileId || driveRes.viewUrl)) {
            driveFileId = driveRes.fileId || '';
            const driveViewUrl = driveFileId
              ? `https://drive.google.com/thumbnail?id=${driveFileId}&sz=w1600`
              : driveRes.viewUrl || '';
            if (driveViewUrl) {
              nextUrl = driveViewUrl;
            }
            driveDownloadUrl =
              driveRes.downloadUrl ||
              (driveFileId
                ? `https://drive.google.com/uc?export=download&id=${driveFileId}`
                : '');
          }
        }

        finalImages.push({
          id: img.id,
          url: nextUrl,
          thumbUrl: img.thumbUrl || nextUrl,
          driveFileId,
          driveDownloadUrl
        });
      }

      const nowIso = new Date().toISOString();
      const { mentionUids, mentionGroups } = extractMentionsFromText(
        cleanContent,
        activeMentionCandidates,
        pickedMentionsRef.current
      );
      const candidateDoc = {
        id: 'post_0000000000',
        spaceId: String(activeSpaceId),
        authorUid: String(canonicalUid),
        authorName: String(authorName || '').trim() || '회원',
        content: cleanContent,
        hashtags: extractHashtags(cleanContent),
        mentionUids,
        mentionGroups,
        images: finalImages,
        attachedMeeting: attachedMeeting || null,
        repostOf: null,
        isQuote: false,
        likes: [],
        replies: [],
        isPinned: false,
        createdAt: nowIso,
        updatedAt: nowIso
      };

      if (estimateUtf8Bytes(candidateDoc) > MAX_DOCUMENT_PAYLOAD_BYTES) {
        setErrorMsg(
          '게시글 및 사진 용량이 850KB를 초과했습니다. 사진 수를 줄여 주세요.'
        );
        return;
      }

      await onCreatePost({
        spaceId: String(activeSpaceId),
        authorUid: String(canonicalUid),
        authorName: String(authorName || '').trim() || '회원',
        content: cleanContent,
        mentionUids,
        mentionGroups,
        images: finalImages,
        attachedMeeting: attachedMeeting || null
      });

      setContent('');
      setImages([]);
      setSelectedMeetingId('');
      setShowMeetingPicker(false);
      setErrorMsg('');
      pickedMentionsRef.current = [];
      if (collapsible) {
        setIsExpanded(false);
      }
      onSubmitted?.();
    } catch (err) {
      console.error('Failed to create post:', err);
      setErrorMsg(err?.message || '게시글 저장에 실패했습니다.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const canSubmit =
    Boolean(canonicalUid) &&
    !isSubmitting &&
    !isCompressing &&
    (Boolean(content.trim()) || images.length > 0 || Boolean(attachedMeeting));

  const sharedFileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept="image/*"
      multiple
      style={{ display: 'none' }}
      onChange={handleSelectImages}
    />
  );

  if (collapsible && !isExpanded) {
    return (
      <div className="tweet-composer-collapsed">
        {sharedFileInput}
        <button
          type="button"
          className="tweet-composer-trigger"
          onClick={() => {
            setIsExpanded(true);
            setTimeout(() => textareaRef.current?.focus(), 0);
          }}
        >
          메세지 남기기
        </button>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          style={{ flexShrink: 0 }}
          onClick={() => fileInputRef.current?.click()}
        >
          사진
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={`tweet-composer${isModal ? ' is-modal' : ''}`}
      style={
        isModal
          ? {
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }
          : {
              background: 'var(--color-surface, #ffffff)',
              border: '1px solid var(--color-border, #cbd5e1)',
              borderRadius: 'var(--radius-base, 6px)',
              padding: '12px',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px'
            }
      }
    >
      {sharedFileInput}
      {!lockSpaceId && targetSpaces.length > 1 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px'
          }}
        >
          <label
            htmlFor="tweet-composer-space"
            style={{
              fontSize: '0.75rem',
              fontWeight: 600,
              color: 'var(--color-text-muted, #64748b)',
              whiteSpace: 'nowrap'
            }}
          >
            공간
          </label>
          <select
            id="tweet-composer-space"
            aria-label="게시 공간"
            value={activeSpaceId}
            onChange={(e) => setSelectedSpaceId(e.target.value)}
            style={{
              flex: 1,
              height: '34px',
              padding: '4px 8px',
              borderRadius: 'var(--radius-base, 6px)',
              border: '1px solid var(--color-border, #cbd5e1)',
              background: 'var(--color-bg, #ffffff)',
              color: 'var(--color-text, #0f172a)',
              fontSize: '0.8125rem',
              fontWeight: 600
            }}
          >
            {targetSpaces.map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <MentionTextInput
        multiline={true}
        rows={isModal ? 4 : 3}
        popupPlacement="below"
        inputRef={textareaRef}
        maxLength={MAX_CONTENT_LENGTH}
        placeholder={placeholder}
        ariaLabel="메세지 내용"
        value={content}
        candidates={activeMentionCandidates}
        onMentionPicked={(cand) => {
          pickedMentionsRef.current = [...pickedMentionsRef.current, cand];
        }}
        onChange={(nextVal) => {
          setContent(nextVal);
          if (errorMsg) setErrorMsg('');
        }}
        style={{
          width: '100%',
          resize: 'vertical',
          minHeight: isModal ? '96px' : '72px',
          padding: '10px',
          borderRadius: 'var(--radius-base, 6px)',
          border: '1px solid var(--color-divider, #e2e8f0)',
          background: 'var(--color-subtle-bg, #f8fafc)',
          color: 'var(--color-text, #0f172a)',
          fontSize: '0.875rem',
          lineHeight: 1.5,
          fontFamily: 'inherit',
          outline: 'none'
        }}
      />

      {hashtags.length > 0 && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: '6px'
          }}
        >
          {hashtags.map((tag) => (
            <span
              key={tag}
              className="hashtag-token"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '2px 8px',
                borderRadius: 'var(--radius-pill, 6px)',
                background: 'var(--color-primary-light, #f1f5f9)',
                border: '1px solid var(--color-primary-border, #cbd5e1)',
                color: 'var(--color-primary, #1e293b)',
                fontSize: '0.75rem',
                fontWeight: 600
              }}
            >
              #{tag}
            </span>
          ))}
        </div>
      )}

      {images.length > 0 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            gap: '6px'
          }}
        >
          {images.map((img) => (
            <div
              key={img.id}
              style={{
                position: 'relative',
                aspectRatio: '1 / 1',
                borderRadius: 'var(--radius-base, 6px)',
                overflow: 'hidden',
                border: '1px solid var(--color-divider, #e2e8f0)',
                background: 'var(--color-subtle-bg, #f8fafc)'
              }}
            >
              <img
                src={img.thumbUrl || img.url}
                alt="첨부 미리보기"
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  display: 'block'
                }}
              />
              <button
                type="button"
                aria-label="사진 제거"
                onClick={() => handleRemoveImage(img.id)}
                style={{
                  position: 'absolute',
                  top: '4px',
                  right: '4px',
                  width: '22px',
                  height: '22px',
                  borderRadius: 'var(--radius-pill, 6px)',
                  border: 'none',
                  background: 'rgba(15, 23, 42, 0.72)',
                  color: '#ffffff',
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {showMeetingPicker && normalizedMeetings.length > 0 && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px'
          }}
        >
          <select
            aria-label="첨부할 모임 선택"
            value={selectedMeetingId}
            onChange={(e) => {
              setSelectedMeetingId(e.target.value);
              if (e.target.value) setShowMeetingPicker(false);
            }}
            style={{
              flex: 1,
              height: '36px',
              padding: '6px 10px',
              borderRadius: 'var(--radius-base, 6px)',
              border: '1px solid var(--color-border, #cbd5e1)',
              background: 'var(--color-bg, #ffffff)',
              color: 'var(--color-text, #0f172a)',
              fontSize: '0.8125rem'
            }}
          >
            <option value="">모임 선택</option>
            {normalizedMeetings.map((mtg) => (
              <option key={mtg.id} value={mtg.id}>
                {mtg.dateOnly ? `[${mtg.dateOnly}] ` : ''}
                {mtg.title}
              </option>
            ))}
          </select>
        </div>
      )}

      {attachedMeeting && (
        <div
          className="tweet-meeting-card"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            padding: '8px 10px',
            borderRadius: 'var(--radius-base, 6px)',
            background: 'var(--color-subtle-bg, #f8fafc)',
            border: '1px solid var(--color-border, #cbd5e1)'
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              minWidth: 0
            }}
          >
            <span style={{ fontSize: '0.875rem' }}>📅</span>
            <strong
              style={{
                fontSize: '0.8125rem',
                color: 'var(--color-text, #0f172a)',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis'
              }}
            >
              {attachedMeeting.title}
            </strong>
            {attachedMeeting.dateOnly && (
              <span className="sub-meta" style={{ whiteSpace: 'nowrap' }}>
                {attachedMeeting.dateOnly}
              </span>
            )}
          </div>
          <button
            type="button"
            aria-label="모임 첨부 해제"
            onClick={() => setSelectedMeetingId('')}
            style={{
              border: 'none',
              background: 'transparent',
              color: 'var(--color-text-muted, #64748b)',
              cursor: 'pointer',
              fontSize: '0.8125rem',
              padding: '2px 4px'
            }}
          >
            ✕
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="warning-banner" role="alert" style={{ marginTop: 0 }}>
          {errorMsg}
        </div>
      )}

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={images.length >= MAX_IMAGES || isCompressing || isSubmitting}
            onClick={() => fileInputRef.current?.click()}
          >
            {isCompressing ? '처리 중...' : `📷 사진 (${images.length}/${MAX_IMAGES})`}
          </button>

          {normalizedMeetings.length > 0 && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={isSubmitting}
              onClick={() => setShowMeetingPicker((prev) => !prev)}
            >
              📅 모임
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginLeft: 'auto' }}>
          <span
            style={{
              fontSize: '0.75rem',
              fontWeight: 600,
              color:
                content.length > 450
                  ? 'var(--color-primary, #1e293b)'
                  : 'var(--color-text-muted, #64748b)'
            }}
          >
            {content.length}/{MAX_CONTENT_LENGTH}
          </span>
          {collapsible ? (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={isSubmitting}
              onClick={() => setIsExpanded(false)}
            >
              접기
            </button>
          ) : (
            typeof onCancel === 'function' && (
              <button
                type="button"
                className="btn btn-outline btn-sm"
                disabled={isSubmitting || isCompressing}
                onClick={onCancel}
              >
                닫기
              </button>
            )
          )}
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={!canSubmit}
          >
            {isSubmitting ? '게시 중...' : '게시'}
          </button>
        </div>
      </div>
    </form>
  );
}
