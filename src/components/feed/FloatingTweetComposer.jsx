import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { HEALING78_SPACE_ID } from '../../core/spaceRules';
import TweetComposer from './TweetComposer';

export default function FloatingTweetComposer({
  canonicalUid = '',
  authorName = '',
  targetSpaces = [],
  defaultSpaceId = HEALING78_SPACE_ID,
  lockSpaceId = null,
  attachableMeetings = [],
  communityConfig = {},
  mentionCandidatesBySpace = {},
  defaultMentionCandidates = [],
  placeholder = '메세지를 남겨보세요 (#해시태그 · @멘션)',
  onCreatePost,
  closeNonce = 0,
  modalTitle = '메세지 작성'
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [focusTrigger, setFocusTrigger] = useState(0);

  useEffect(() => {
    if (closeNonce > 0) {
      setIsOpen(false);
    }
  }, [closeNonce]);

  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !isBusy) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isBusy]);

  if (
    !canonicalUid ||
    !onCreatePost ||
    !Array.isArray(targetSpaces) ||
    targetSpaces.length === 0
  ) {
    return null;
  }

  const handleOpen = () => {
    setIsOpen(true);
    setFocusTrigger((prev) => prev + 1);
  };

  const handleClose = () => {
    if (isBusy) return;
    setIsOpen(false);
  };

  const content = (
    <>
      {!isOpen && (
        <button
          type="button"
          className="tweet-compose-fab"
          onClick={handleOpen}
          aria-label={hasDraft ? '작성 중인 메세지 이어쓰기' : '새 메세지 작성'}
          title={hasDraft ? '작성 중인 메세지 이어쓰기' : '새 메세지 작성'}
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M12 5v14" />
            <path d="M5 12h14" />
          </svg>
          {hasDraft && (
            <span
              className="tweet-compose-fab-draft-dot"
              aria-hidden="true"
            />
          )}
        </button>
      )}

      {(isOpen || hasDraft) && (
        <div
          className={`tweet-composer-modal-backdrop${isOpen ? '' : ' is-hidden'}`}
          role="dialog"
          aria-modal="true"
          aria-label={modalTitle}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !isBusy) {
              setIsOpen(false);
            }
          }}
        >
          <div className="tweet-composer-modal-card">
            <div className="tweet-composer-modal-header">
              <h3 className="tweet-composer-modal-title">{modalTitle}</h3>
              <button
                type="button"
                className="tweet-composer-modal-close"
                aria-label="닫기"
                disabled={isBusy}
                onClick={handleClose}
              >
                ✕
              </button>
            </div>
            <TweetComposer
              isModal={true}
              isOpen={isOpen}
              collapsible={false}
              focusTrigger={focusTrigger}
              canonicalUid={canonicalUid}
              authorName={authorName}
              targetSpaces={targetSpaces}
              defaultSpaceId={defaultSpaceId}
              lockSpaceId={lockSpaceId}
              attachableMeetings={attachableMeetings}
              communityConfig={communityConfig}
              mentionCandidatesBySpace={mentionCandidatesBySpace}
              defaultMentionCandidates={defaultMentionCandidates}
              placeholder={placeholder}
              onDraftChange={setHasDraft}
              onSubmittingChange={setIsBusy}
              onCancel={handleClose}
              onSubmitted={() => {
                setHasDraft(false);
                setIsOpen(false);
              }}
              onCreatePost={onCreatePost}
            />
          </div>
        </div>
      )}
    </>
  );

  if (typeof document === 'undefined') {
    return content;
  }

  return createPortal(content, document.body);
}
