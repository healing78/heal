import React, { useEffect, useRef, useState } from 'react';
import { logActivityEvent } from '../services/activityService';
import { joinSpaceByInvite } from '../services/spaceService';
import QuickAuthOnboardingPage from './QuickAuthOnboardingPage';

export default function SpaceInviteJoinPage({
  spaceId,
  inviteToken,
  space = null,
  loadingSpace = false,
  authUid = null,
  globalUser = null,
  onJoinedSpace,
  onAuthComplete,
  onNavigateMyHub
}) {
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const autoRedirectedRef = useRef(false);

  const resolvedSpaceId = space?.id || spaceId;

  const isInvalidInvite =
    !space ||
    space.inviteEnabled === false ||
    !inviteToken ||
    space.inviteToken !== inviteToken;

  const isAlreadyMember = Boolean(
    !loadingSpace &&
      !isInvalidInvite &&
      authUid &&
      (space.ownerUid === authUid ||
        (Array.isArray(space.memberUids) && space.memberUids.includes(authUid)))
  );

  useEffect(() => {
    if (
      isAlreadyMember &&
      resolvedSpaceId &&
      onJoinedSpace &&
      !autoRedirectedRef.current
    ) {
      autoRedirectedRef.current = true;
      onJoinedSpace(resolvedSpaceId);
    }
  }, [isAlreadyMember, resolvedSpaceId, onJoinedSpace]);

  if (loadingSpace) {
    return (
      <div className="list-container">
        <section
          className="list-section"
          style={{ textAlign: 'center', padding: '32px 16px' }}
        >
          <p className="muted-text">공간 정보를 불러오는 중...</p>
        </section>
      </div>
    );
  }

  if (isInvalidInvite) {
    return (
      <div className="list-container">
        <section
          className="list-section stack-gap"
          style={{ textAlign: 'center', padding: '28px 16px' }}
        >
          <h2>유효하지 않은 초대입니다</h2>
          <p className="muted-text">
            {space?.inviteEnabled === false
              ? '초대 링크가 비활성화되었습니다.'
              : '만료되었거나 잘못된 초대 링크입니다.'}
          </p>
          {onNavigateMyHub && (
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={onNavigateMyHub}
              >
                내 모임으로
              </button>
            </div>
          )}
        </section>
      </div>
    );
  }

  const memberCount = Array.isArray(space.memberUids)
    ? space.memberUids.length
    : Object.keys(space.memberProfiles || {}).length;

  if (isAlreadyMember) {
    return (
      <div className="list-container">
        <section className="list-section stack-gap">
          <div>
            <h2>{space.name}</h2>
            <div className="muted-text" style={{ marginTop: '4px' }}>
              {memberCount}명 참여 중
            </div>
          </div>
          {space.description && (
            <div className="muted-text">{space.description}</div>
          )}
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onJoinedSpace?.(resolvedSpaceId)}
            >
              공간 이동
            </button>
          </div>
        </section>
      </div>
    );
  }

  const handleJoinAfterAuth = async (savedUser) => {
    setJoinError('');
    setJoining(true);
    try {
      if (onAuthComplete) {
        await onAuthComplete(savedUser);
      }
      await joinSpaceByInvite(resolvedSpaceId, inviteToken, savedUser);
      logActivityEvent({
        spaceId: resolvedSpaceId,
        visibility: 'space',
        eventType: 'space_member_joined',
        category: 'games',
        actorUid: savedUser?.uid || authUid || '',
        actorName: savedUser?.displayName || '멤버',
        title: space?.name || '모임 공간',
        summary: `${savedUser?.displayName || '새 멤버'}님이 공간에 참여했습니다.`,
        target: {
          kind: 'space',
          scopeKind: 'space',
          spaceId: resolvedSpaceId
        }
      });
      if (onJoinedSpace) {
        onJoinedSpace(resolvedSpaceId);
      }
    } catch (err) {
      setJoinError(err?.message || '공간 참여에 실패했습니다.');
    } finally {
      setJoining(false);
    }
  };

  if (!authUid || !globalUser) {
    return (
      <div className="list-container">
        {joinError && (
          <section className="list-section">
            <div className="warning-banner" role="alert">
              {joinError}
            </div>
          </section>
        )}
        <QuickAuthOnboardingPage
          inviteInfo={{
            kind: 'space',
            id: resolvedSpaceId,
            token: inviteToken,
            title: space.name,
            subtitle: `${memberCount}명 참여 중`
          }}
          pendingKakaoUser={authUid ? { uid: authUid, nickname: '' } : null}
          onComplete={handleJoinAfterAuth}
          onCancel={onNavigateMyHub || undefined}
        />
      </div>
    );
  }

  const handleJoinSpace = async () => {
    setJoinError('');
    setJoining(true);
    try {
      await joinSpaceByInvite(resolvedSpaceId, inviteToken, globalUser);
      logActivityEvent({
        spaceId: resolvedSpaceId,
        visibility: 'space',
        eventType: 'space_member_joined',
        category: 'games',
        actorUid: globalUser?.uid || authUid || '',
        actorName: globalUser?.displayName || '멤버',
        title: space?.name || '모임 공간',
        summary: `${globalUser?.displayName || '새 멤버'}님이 공간에 참여했습니다.`,
        target: {
          kind: 'space',
          scopeKind: 'space',
          spaceId: resolvedSpaceId
        }
      });
      if (onJoinedSpace) {
        onJoinedSpace(resolvedSpaceId);
      }
    } catch (err) {
      setJoinError(err?.message || '공간 참여에 실패했습니다.');
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="list-container">
      <section className="list-section stack-gap">
        <div>
          <h2>{space.name}</h2>
          <div className="muted-text" style={{ marginTop: '4px' }}>
            {memberCount}명 참여 중
          </div>
        </div>

        {space.description && (
          <div className="muted-text">{space.description}</div>
        )}

        <div
          className="list-item-row"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px'
          }}
        >
          <span className="sub-meta">참여 닉네임</span>
          <strong style={{ color: 'var(--color-text, #0f172a)' }}>
            {globalUser.displayName || '사용자'}
          </strong>
        </div>

        {joinError && (
          <div className="warning-banner" role="alert">
            {joinError}
          </div>
        )}

        <div className="btn-row">
          {onNavigateMyHub && (
            <button
              type="button"
              className="btn btn-outline"
              disabled={joining}
              onClick={onNavigateMyHub}
            >
              내 모임으로
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={joining}
            onClick={handleJoinSpace}
          >
            {joining ? '참여 중...' : '공간 참여하기'}
          </button>
        </div>
      </section>
    </div>
  );
}
