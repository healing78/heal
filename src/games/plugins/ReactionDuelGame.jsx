import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getTeamColorConfig } from '../../core/gameRules';
import { getGamePlugin } from '../gameRegistry';

export default function ReactionDuelGame({
  room,
  canonicalUid = '',
  isHost = false,
  onUpdateStateField,
  onUpdateRoom,
  onFinishGame
}) {
  const gs = room?.gameState || {};
  const totalRounds = Math.min(5, Math.max(1, Number(gs.totalRounds) || 3));
  const roundIndex = Math.min(
    totalRounds - 1,
    Math.max(0, Number(gs.roundIndex) || 0)
  );
  const roundPhase = gs.roundPhase || 'idle';
  const goAtTimestamp =
    typeof gs.goAtTimestamp === 'number' ? gs.goAtTimestamp : null;
  const mode = room?.mode === 'team' ? 'team' : 'solo';

  const teams = useMemo(
    () => (Array.isArray(room?.teams) ? room.teams : []),
    [room?.teams]
  );
  const teamsMap = useMemo(
    () => new Map(teams.map((t) => [t.id, t])),
    [teams]
  );
  const playersList = useMemo(
    () =>
      room?.players && typeof room.players === 'object'
        ? Object.values(room.players)
        : [],
    [room?.players]
  );

  const roundsObj = gs.rounds && typeof gs.rounds === 'object' ? gs.rounds : {};
  const currentTaps = roundsObj[String(roundIndex)]?.taps || {};
  const myTap = canonicalUid ? currentTaps[canonicalUid] || null : null;
  const isParticipant = Boolean(canonicalUid && room?.players?.[canonicalUid]);

  const [localSignal, setLocalSignal] = useState('idle'); // 'idle' | 'waiting' | 'go'
  const [optimisticTap, setOptimisticTap] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const tappedRoundKeyRef = useRef('');

  useEffect(() => {
    setOptimisticTap(null);
    tappedRoundKeyRef.current = '';
  }, [roundIndex, goAtTimestamp, roundPhase]);

  useEffect(() => {
    if (roundPhase !== 'waiting' || !goAtTimestamp) {
      setLocalSignal('idle');
      return undefined;
    }

    const remaining = goAtTimestamp - Date.now();
    if (remaining <= 0) {
      setLocalSignal('go');
      return undefined;
    }

    setLocalSignal('waiting');
    const timer = setTimeout(() => {
      setLocalSignal('go');
    }, remaining);

    return () => clearTimeout(timer);
  }, [roundPhase, roundIndex, goAtTimestamp]);

  const effectiveMyTap = myTap || optimisticTap;

  const handleStartRound = async (targetIndex) => {
    if (!isHost || !onUpdateRoom) return;
    setErrorMsg('');
    const nextGoAt = Date.now() + 2000 + Math.floor(Math.random() * 2500);
    const nextRounds = { ...roundsObj };
    if (!nextRounds[String(targetIndex)]) {
      nextRounds[String(targetIndex)] = { taps: {} };
    }
    try {
      await onUpdateRoom(room.id, {
        gameState: {
          ...gs,
          totalRounds,
          roundIndex: targetIndex,
          roundPhase: 'waiting',
          goAtTimestamp: nextGoAt,
          roundStartedAt: Date.now(),
          rounds: nextRounds
        }
      });
    } catch (err) {
      setErrorMsg(err?.message || '라운드 시작에 실패했습니다.');
    }
  };

  const handleTapPad = async () => {
    if (
      !isParticipant ||
      roundPhase !== 'waiting' ||
      !goAtTimestamp ||
      effectiveMyTap ||
      !onUpdateStateField
    ) {
      return;
    }

    const roundTapKey = `${roundIndex}:${goAtTimestamp}`;
    if (tappedRoundKeyRef.current === roundTapKey) return;
    tappedRoundKeyRef.current = roundTapKey;

    const now = Date.now();
    const isFalseStart = now < goAtTimestamp;
    const payload = isFalseStart
      ? {
          ms: 9999,
          falseStart: true,
          tappedAt: new Date(now).toISOString()
        }
      : {
          ms: Math.max(1, now - goAtTimestamp),
          falseStart: false,
          tappedAt: new Date(now).toISOString()
        };

    setOptimisticTap(payload);
    setErrorMsg('');
    try {
      await onUpdateStateField(
        room.id,
        `gameState.rounds.${roundIndex}.taps.${canonicalUid}`,
        payload
      );
    } catch (err) {
      tappedRoundKeyRef.current = '';
      setOptimisticTap(null);
      setErrorMsg(err?.message || '반응 기록 저장에 실패했습니다.');
    }
  };

  const handleFinish = async () => {
    if (!isHost || !onFinishGame || submitting) return;
    const plugin = getGamePlugin('reaction-duel');
    if (!plugin) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const computed = plugin.computeResults(room);
      await onFinishGame(computed);
    } catch (err) {
      setErrorMsg(err?.message || '게임 종료 처리에 실패했습니다.');
      setSubmitting(false);
    }
  };

  const sortedRoundStatus = useMemo(() => {
    return [...playersList]
      .map((p) => {
        const tap = currentTaps[p.uid] || (p.uid === canonicalUid ? optimisticTap : null);
        return {
          ...p,
          tap,
          sortMs: tap ? (tap.falseStart ? 9999 : Number(tap.ms ?? tap.elapsedMs) || 9999) : 99999
        };
      })
      .sort((a, b) => a.sortMs - b.sortMs);
  }, [playersList, currentTaps, canonicalUid, optimisticTap]);

  const tappedCount = playersList.filter(
    (p) => Boolean(currentTaps[p.uid]) || (p.uid === canonicalUid && Boolean(optimisticTap))
  ).length;
  const allTapped = playersList.length > 0 && tappedCount >= playersList.length;
  const hasNextRound = roundIndex < totalRounds - 1;

  let padBg = 'var(--color-subtle-bg, #f8fafc)';
  let padBorder = 'var(--color-border, #cbd5e1)';
  let padColor = 'var(--color-text, #0f172a)';
  let padHeadline = '대기 중';
  let padSub = isHost ? '라운드를 시작해 주세요' : '방장의 시작 신호 대기';

  if (roundPhase === 'waiting') {
    if (effectiveMyTap) {
      padBg = effectiveMyTap.falseStart ? '#fffbeb' : 'var(--color-primary-light, #f1f5f9)';
      padBorder = effectiveMyTap.falseStart ? '#fde68a' : 'var(--color-primary-border, #cbd5e1)';
      padColor = effectiveMyTap.falseStart ? '#b45309' : 'var(--color-text, #0f172a)';
      padHeadline = effectiveMyTap.falseStart
        ? '부정 출발 (9999ms)'
        : `${effectiveMyTap.ms}ms`;
      padSub = effectiveMyTap.falseStart ? '다음 라운드 대기' : '기록 완료';
    } else if (localSignal === 'go') {
      padBg = '#059669';
      padBorder = '#047857';
      padColor = '#ffffff';
      padHeadline = '지금 탭!';
      padSub = '최대한 빠르게 누르세요';
    } else {
      padBg = '#fef3c7';
      padBorder = '#fcd34d';
      padColor = '#92400e';
      padHeadline = '준비...';
      padSub = '초록 신호 전 누르면 부정 출발';
    }
  }

  return (
    <div className="list-container">
      <section className="list-section">
        <div className="section-title-row">
          <h2>
            순발력 대결 · {roundIndex + 1} / {totalRounds}라운드
          </h2>
          <span className="status-pill open">
            {tappedCount} / {playersList.length}명 완료
          </span>
        </div>

        <button
          type="button"
          onPointerDown={handleTapPad}
          disabled={!isParticipant || roundPhase !== 'waiting' || Boolean(effectiveMyTap)}
          style={{
            width: '100%',
            minHeight: '180px',
            padding: '24px 16px',
            borderRadius: 'var(--radius-base, 6px)',
            border: `2px solid ${padBorder}`,
            background: padBg,
            color: padColor,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            cursor:
              isParticipant && roundPhase === 'waiting' && !effectiveMyTap
                ? 'pointer'
                : 'default',
            userSelect: 'none',
            touchAction: 'manipulation',
            transition: 'background-color 0.08s ease'
          }}
        >
          <span style={{ fontSize: '1.65rem', fontWeight: 900, letterSpacing: '-0.02em' }}>
            {padHeadline}
          </span>
          <span style={{ fontSize: '0.88rem', fontWeight: 600, opacity: 0.9 }}>
            {padSub}
          </span>
        </button>

        {errorMsg && <div className="warning-banner">{errorMsg}</div>}

        {isHost && (
          <div
            style={{
              display: 'flex',
              gap: '8px',
              flexWrap: 'wrap',
              marginTop: '12px'
            }}
          >
            {roundPhase === 'idle' && (
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                onClick={() => handleStartRound(roundIndex)}
              >
                {roundIndex + 1}라운드 시작
              </button>
            )}

            {roundPhase === 'waiting' && hasNextRound && (
              <button
                type="button"
                className={`btn ${allTapped ? 'btn-primary' : 'btn-outline'}`}
                style={{ flex: 1 }}
                onClick={() => handleStartRound(roundIndex + 1)}
              >
                다음 라운드 ({roundIndex + 2}/{totalRounds})
              </button>
            )}

            {roundPhase === 'waiting' && !hasNextRound && (
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                disabled={submitting}
                onClick={handleFinish}
              >
                {submitting ? '결과 집계 중...' : '게임 종료 · 결과 확정'}
              </button>
            )}

            {roundPhase === 'waiting' && hasNextRound && (
              <button
                type="button"
                className="btn btn-outline"
                disabled={submitting}
                onClick={handleFinish}
              >
                조기 종료
              </button>
            )}
          </div>
        )}
      </section>

      <section className="list-section">
        <div className="section-title-row">
          <h3>{roundIndex + 1}라운드 기록</h3>
          <span className="sub-meta">빠른 순</span>
        </div>

        <div className="divider-list">
          {sortedRoundStatus.map((p, idx) => {
            const team = mode === 'team' ? teamsMap.get(p.teamId) : null;
            const teamCfg = team ? getTeamColorConfig(team.colorKey) : null;
            const isMe = p.uid === canonicalUid;

            return (
              <div
                key={p.uid}
                className={`ranking-row ${isMe ? 'highlight-me' : ''}`}
              >
                <div className="rank-left">
                  <span
                    className={`rank-badge ${
                      p.tap && !p.tap.falseStart && idx < 3
                        ? `rank-${idx + 1}`
                        : 'rank-normal'
                    }`}
                  >
                    {p.tap ? `${idx + 1}위` : '-'}
                  </span>
                  <div className="rank-info">
                    <div className="rank-name-line">
                      <strong style={{ color: 'var(--color-text, #0f172a)' }}>
                        {p.displayName || '플레이어'}
                      </strong>
                      {teamCfg && (
                        <span
                          style={{
                            padding: '1px 6px',
                            borderRadius: 'var(--radius-pill, 6px)',
                            background: teamCfg.bg,
                            border: `1px solid ${teamCfg.border}`,
                            color: teamCfg.text,
                            fontSize: '0.72rem',
                            fontWeight: 700
                          }}
                        >
                          {team.name}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="rank-right">
                  {!p.tap ? (
                    <span className="sub-meta">대기</span>
                  ) : p.tap.falseStart ? (
                    <span className="sub-meta" style={{ color: '#b45309', fontWeight: 700 }}>
                      부정출발
                    </span>
                  ) : (
                    <span className="score-highlight">{p.tap.ms ?? p.tap.elapsedMs}ms</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
