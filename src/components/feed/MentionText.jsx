import React, { useMemo } from 'react';
import { tokenizeTextWithMentionsAndHashtags } from '../../core/mentionRules';

export default function MentionText({
  text = '',
  candidates = [],
  explicitMentions = [],
  userUids = null,
  onSelectHashtag = null,
  onSelectMentionMember = null
}) {
  const tokens = useMemo(
    () =>
      tokenizeTextWithMentionsAndHashtags(
        text,
        candidates,
        explicitMentions
      ),
    [text, candidates, explicitMentions]
  );

  if (tokens.length === 0) return null;

  return tokens.map((tok, idx) => {
    if (tok.type === 'hashtag') {
      if (typeof onSelectHashtag === 'function') {
        return (
          <button
            key={`tag_${idx}`}
            type="button"
            className="hashtag-token"
            onClick={(e) => {
              e.stopPropagation();
              onSelectHashtag(tok.tag);
            }}
            style={{
              border: 'none',
              background: 'transparent',
              padding: 0,
              margin: 0,
              color: 'var(--color-primary, #1e293b)',
              fontWeight: 700,
              fontSize: 'inherit',
              fontFamily: 'inherit',
              cursor: 'pointer',
              textDecoration: 'underline',
              textUnderlineOffset: '2px'
            }}
          >
            {tok.value}
          </button>
        );
      }
      return (
        <span
          key={`tag_${idx}`}
          className="hashtag-token"
          style={{
            color: 'var(--color-primary, #1e293b)',
            fontWeight: 700
          }}
        >
          {tok.value}
        </span>
      );
    }

    if (tok.type === 'mention') {
      const isGroup = tok.kind === 'group';
      const isMe =
        isGroup ||
        (tok.uid && userUids instanceof Set && userUids.has(String(tok.uid)));
      const cls = [
        'mention-token',
        isGroup ? 'is-mention-group' : '',
        isMe ? 'is-mention-me' : ''
      ]
        .filter(Boolean)
        .join(' ');

      if (
        tok.kind === 'member' &&
        tok.uid &&
        typeof onSelectMentionMember === 'function'
      ) {
        return (
          <button
            key={`mnt_${idx}`}
            type="button"
            className={`${cls} is-clickable`}
            style={{ color: 'var(--color-text, #0f172a)' }}
            onClick={(e) => {
              e.stopPropagation();
              onSelectMentionMember(tok.uid);
            }}
          >
            {tok.value}
          </button>
        );
      }

      return (
        <span
          key={`mnt_${idx}`}
          className={cls}
          style={{ color: 'var(--color-text, #0f172a)' }}
        >
          {tok.value}
        </span>
      );
    }

    return <React.Fragment key={`txt_${idx}`}>{tok.value}</React.Fragment>;
  });
}
