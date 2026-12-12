import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  applyMentionCandidate,
  filterMentionCandidates,
  findActiveMentionQuery
} from '../../core/mentionRules';

export default function MentionTextInput({
  multiline = false,
  value = '',
  onChange,
  candidates = [],
  popupPlacement = 'below',
  inputRef = null,
  placeholder = '',
  ariaLabel = '',
  className = '',
  style = undefined,
  wrapperClassName = '',
  wrapperStyle = undefined,
  disabled = false,
  maxLength = undefined,
  rows = 3,
  autoComplete = 'off',
  onFocus = undefined,
  onKeyDown = undefined,
  onMentionPicked = null
}) {
  const internalRef = useRef(null);
  const [caretPos, setCaretPos] = useState(() => String(value || '').length);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedKey, setDismissedKey] = useState('');

  const setRefs = (el) => {
    internalRef.current = el;
    if (typeof inputRef === 'function') {
      inputRef(el);
    } else if (inputRef && typeof inputRef === 'object') {
      inputRef.current = el;
    }
  };

  const strValue = String(value || '');

  const activeQuery = useMemo(
    () => (disabled ? null : findActiveMentionQuery(strValue, caretPos)),
    [disabled, strValue, caretPos]
  );

  const suggestions = useMemo(
    () =>
      activeQuery
        ? filterMentionCandidates(candidates, activeQuery.query, 8)
        : [],
    [activeQuery, candidates]
  );

  const currentQueryKey = activeQuery
    ? `${activeQuery.start}:${activeQuery.query}`
    : '';
  const isPopupOpen = Boolean(
    activeQuery &&
      suggestions.length > 0 &&
      !disabled &&
      dismissedKey !== currentQueryKey
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [activeQuery?.start, activeQuery?.query]);

  const syncCaretFromTarget = (el) => {
    if (!el) return;
    const pos =
      typeof el.selectionStart === 'number'
        ? el.selectionStart
        : String(el.value || '').length;
    setCaretPos(pos);
  };

  const handlePick = (candidate) => {
    if (!activeQuery || !candidate) return;
    const applied = applyMentionCandidate(strValue, activeQuery, candidate);
    const nextText =
      typeof maxLength === 'number' && applied.nextText.length > maxLength
        ? applied.nextText.slice(0, maxLength)
        : applied.nextText;
    const nextCaret = Math.min(applied.nextCaret, nextText.length);

    setDismissedKey('');
    setCaretPos(nextCaret);
    onChange?.(nextText);
    onMentionPicked?.(candidate);

    requestAnimationFrame(() => {
      const el = internalRef.current;
      if (!el) return;
      if (document.activeElement !== el) {
        el.focus();
      }
      if (typeof el.setSelectionRange === 'function') {
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const handleInputChange = (e) => {
    const nextVal = e.target.value;
    const pos =
      typeof e.target.selectionStart === 'number'
        ? e.target.selectionStart
        : nextVal.length;
    setDismissedKey('');
    setCaretPos(pos);
    onChange?.(nextVal);
  };

  const handleInputKeyDown = (e) => {
    if (isPopupOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex(
          (prev) => (prev - 1 + suggestions.length) % suggestions.length
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const safeIdx = Math.max(0, Math.min(activeIndex, suggestions.length - 1));
        handlePick(suggestions[safeIdx]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDismissedKey(currentQueryKey);
        return;
      }
    }
    onKeyDown?.(e);
  };

  const sharedInputProps = {
    ref: setRefs,
    value: strValue,
    disabled,
    maxLength,
    placeholder,
    'aria-label': ariaLabel || placeholder || undefined,
    className: className || undefined,
    style,
    autoComplete,
    onChange: handleInputChange,
    onClick: (e) => syncCaretFromTarget(e.currentTarget),
    onKeyUp: (e) => {
      if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
        syncCaretFromTarget(e.currentTarget);
      }
    },
    onSelect: (e) => syncCaretFromTarget(e.currentTarget),
    onKeyDown: handleInputKeyDown,
    onFocus: (e) => {
      syncCaretFromTarget(e.currentTarget);
      onFocus?.(e);
    }
  };

  const placementClass = popupPlacement === 'above' ? 'is-above' : 'is-below';

  return (
    <div
      className={['mention-input-wrap', wrapperClassName]
        .filter(Boolean)
        .join(' ')}
      style={wrapperStyle}
    >
      {multiline ? (
        <textarea rows={rows} {...sharedInputProps} />
      ) : (
        <input type="text" {...sharedInputProps} />
      )}

      {isPopupOpen && (
        <div
          role="listbox"
          aria-label="멘션 추천 목록"
          className={`mention-suggest-popup ${placementClass}`}
        >
          {suggestions.map((cand, idx) => {
            const isSelected = idx === activeIndex;
            const isGroup = cand.kind === 'group';
            return (
              <button
                key={cand.key}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`mention-suggest-item ${isSelected ? 'active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handlePick(cand)}
              >
                <span className="mention-suggest-main">
                  <strong style={{ color: 'var(--color-text, #0f172a)' }}>
                    @{cand.label}
                  </strong>
                  {isGroup && (
                    <span className="mention-suggest-group-pill">그룹</span>
                  )}
                </span>
                {cand.subLabel && (
                  <span className="mention-suggest-sub">{cand.subLabel}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
