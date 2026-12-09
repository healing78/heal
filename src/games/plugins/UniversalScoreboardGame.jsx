import React, { useEffect, useMemo, useState } from 'react';
import { getTeamColorConfig } from '../../core/gameRules';
import { useArmedAction } from '../../utils/useArmedAction';
import { getGamePlugin } from '../gameRegistry';

function NumericScoreInput({ value, disabled, onCommit }) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const commit = () => {
    const parsed = Math.round(Number(draft));
    const safeVal = Number.isFinite(parsed) ? parsed : 0;
    setDraft(String(safeVal));
    if (safeVal !== value) {
      onCommit(safeVal);
    }
  };

  return (
    <input
      type="number"
      value={draft}
      disabled={disabled}
      aria-label="직접 점수 입력"
      onFocus={() => setFocused(true)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      style={{
        width: '68px',
        height: '32px',
        padding: '4px 6px',
        textAlign: 'center',
        fontWeight: 700,
        fontSize: '0.88rem',
        border: '1px solid var(--color-border, #cbd5e1)',
        borderRadius: 'var(--radius-base, 6px)',
        background: 'var(--color-surface, #ffffff)',
        color: 'var(--color-text, #0f172a)'
      }}
    />
  );
}

export default function UniversalScoreboardGame({
  room,
  canonicalUid = '',
  isHost = false,
  onUpdateStateField,
  onUpdateRoom,
  onFinishGame
}) {
  const gs = room?.gameState || {};
  const mode = room?.mode === 'team' ? 'team' : 'solo';
  const teams = useMemo(
    () => (Array.isArray(room?.teams) ? room.teams : []),
    [room?.teams]
  );
  const playersMap = useMemo(
    () => (room?.players && typeof room.players === 'object' ? room.players : {}),
    [room?.players]
  );
  const playersList = useMemo(() => Object.values(playersMap), [playersMap]);

  const roundIds = useMemo(() => {
    if (Array.isArray(gs.roundIds) && gs.roundIds.length > 0) return gs.roundIds;
    const keys = gs.scores && typeof gs.scores === 'object' ? Object.keys(gs.scores) : [];
    return keys.length > 0 ? keys : ['r1'];
  }, [gs.roundIds, gs.scores]);

  const roundLabels = useMemo(
    () => (gs.roundLabels && typeof gs.roundLabels === 'object' ? gs.roundLabels : {}),
    [gs.roundLabels]
  );

  const [activeRoundId, setActiveRoundId] = useState(
    () => gs.currentRoundId || roundIds[0] || 'r1'
  );
  const [sportDraft, setSportDraft] = useState(
    () => gs.sportName || room?.title || '만능 점수판'
  );
  const [editingSport, setEditingSport] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestTeamId, setGuestTeamId] = useState(() => teams[0]?.id || 'team_1');
  const [showGuestForm, setShowGuestForm] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { isArmed, runArmed } = useArmedAction();

  useEffect(() => {
    if (!roundIds.includes(activeRoundId)) {
      setActiveRoundId(roundIds[roundIds.length - 1] || 'r1');
    }
  }, [roundIds, activeRoundId]);

  useEffect(() => {
    if (!editingSport) {
      setSportDraft(gs.sportName || room?.title || '만능 점수판');
    }
  }, [gs.sportName, room?.title, editingSport]);

  useEffect(() => {
    if (teams.length > 0 && !teams.some((t) => t.id === guestTeamId)) {
      setGuestTeamId(teams[0].id);
    }
  }, [teams, guestTeamId]);

  const scoresMap = gs.scores && typeof gs.scores === 'object' ? gs.scores : {};
  const activeRoundScores = scoresMap[activeRoundId] || {};

  const handleSaveSportName = async (e) => {
    e.preventDefault();
    if (!isHost || !onUpdateStateField) return;
    const clean = String(sportDraft || '').trim().slice(0, 40) || '만능 점수판';
    setErrorMsg('');
    try {
      await onUpdateStateField(room.id, 'gameState.sportName', clean);
      setEditingSport(false);
    } catch (err) {
      setErrorMsg(err?.message || '종목명 저장에 실패했습니다.');
    }
  };

  const handleSetScore = async (targetId, nextValue) => {
    if (!isHost || !onUpdateStateField) return;
    setErrorMsg('');
    const safeVal = Math.round(Number(nextValue) || 0);
    try {
      await onUpdateStateField(
        room.id,
        `gameState.scores.${activeRoundId}.${targetId}`,
        safeVal
      );
    } catch (err) {
      setErrorMsg(err?.message || '점수 저장에 실패했습니다.');
    }
  };

  const handleAddRound = async () => {
    if (!isHost || !onUpdateRoom) return;
    setErrorMsg('');
    const maxNum = roundIds.reduce((max, id) => {
      const n = Number(String(id).replace(/\D/g, ''));
      return Number.isFinite(n) && n > max ? n : max;
    }, roundIds.length);
    const nextNum = maxNum + 1;
    const nextId = `r${nextNum}`;
    const nextRoundIds = [...roundIds, nextId];
    const nextRoundLabels = { ...roundLabels, [nextId]: `${nextNum}R` };
    const nextScores = { ...scoresMap, [nextId]: {} };

    try {
      await onUpdateRoom(room.id, {
        gameState: {
          ...gs,
          roundIds: nextRoundIds,
          roundLabels: nextRoundLabels,
          currentRoundId: nextId,
          scores: nextScores
        }
      });
      setActiveRoundId(nextId);
    } catch (err) {
      setErrorMsg(err?.message || '라운드 추가에 실패했습니다.');
    }
  };

  const handleRemoveRound = async (targetRoundId) => {
    if (!isHost || !onUpdateRoom || roundIds.length <= 1) return;
    setErrorMsg('');
    const nextRoundIds = roundIds.filter((id) => id !== targetRoundId);
    const nextLabels = { ...roundLabels };
    delete nextLabels[targetRoundId];
    const nextScores = { ...scoresMap };
    delete nextScores[targetRoundId];
    const nextCurrent =
      activeRoundId === targetRoundId
        ? nextRoundIds[nextRoundIds.length - 1]
        : activeRoundId;

    try {
      await onUpdateRoom(room.id, {
        gameState: {
          ...gs,
          roundIds: nextRoundIds,
          roundLabels: nextLabels,
          currentRoundId: nextCurrent,
          scores: nextScores
        }
      });
      setActiveRoundId(nextCurrent);
    } catch (err) {
      setErrorMsg(err?.message || '라운드 삭제에 실패했습니다.');
    }
  };

  const handleAddGuest = async (e) => {
    e.preventDefault();
    if (!isHost || !onUpdateRoom) return;
    const cleanName = String(guestName || '').trim().slice(0, 20);
    if (!cleanName) return;

    setErrorMsg('');
    const guestUid = `guest_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const assignedTeamId =
      mode === 'team' ? guestTeamId || teams[0]?.id || 'team_1' : teams[0]?.id || 'team_1';

    const nextPlayers = {
      ...playersMap,
      [guestUid]: {
        uid: guestUid,
        displayName: cleanName,
        teamId: assignedTeamId,
        isGuest: true,
        joinedAt: new Date().toISOString()
      }
    };
    const nextPlayerUids = Array.from(
      new Set([...(Array.isArray(room?.playerUids) ? room.playerUids : Object.keys(playersMap)), guestUid])
    );

    try {
      await onUpdateRoom(room.id, {
        players: nextPlayers,
        playerUids: nextPlayerUids
      });
      setGuestName('');
      setShowGuestForm(false);
    } catch (err) {
      setErrorMsg(err?.message || '게스트 추가에 실패했습니다.');
    }
  };

  const leaderboard = useMemo(() => {
    const sumForTarget = (targetId) =>
      roundIds.reduce((sum, rId) => {
        const val = Number(scoresMap?.[rId]?.[targetId]);
        return sum + (Number.isFinite(val) ? val : 0);
      }, 0);

    if (mode === 'team' && teams.length > 0) {
      return teams
        .map((team) => {
          const teamMembers = playersList.filter((p) => p.teamId === team.id);
          const directTotal = sumForTarget(team.id);
          const memberTotal = teamMembers.reduce(
            (acc, m) => acc + sumForTarget(m.uid),
            0
          );
          return {
            id: team.id,
            label: team.name,
            colorKey: team.colorKey,
            members: teamMembers,
            roundScore: Number(activeRoundScores[team.id]) || 0,
            totalScore: directTotal + memberTotal
          };
        })
        .sort((a, b) => b.totalScore - a.totalScore);
    }

    return playersList
      .map((p) => ({
        id: p.uid,
        label: p.displayName || '플레이어',
        isGuest: Boolean(p.isGuest),
        isMe: p.uid === canonicalUid,
        roundScore: Number(activeRoundScores[p.uid]) || 0,
        totalScore: sumForTarget(p.uid)
      }))
      .sort((a, b) => b.totalScore - a.totalScore);
  }, [mode, teams, playersList, roundIds, scoresMap, activeRoundScores, canonicalUid]);

  const handleFinish = async () => {
    if (!isHost || !onFinishGame || submitting) return;
    const plugin = getGamePlugin('universal-scoreboard');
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

  return (
    <div className="list-container">
      <section className="list-section">
        <div className="section-title-row">
          {editingSport && isHost ? (
            <form
              onSubmit={handleSaveSportName}
              style={{ display: 'flex', gap: '6px', flex: 1, flexWrap: 'wrap' }}
            >
              <input
                type="text"
                maxLength={40}
                value={sportDraft}
                onChange={(e) => setSportDraft(e.target.value)}
                placeholder="종목/게임명"
                style={{
                  flex: 1,
                  minWidth: '140px',
                  height: '36px',
                  padding: '6px 10px',
                  borderRadius: 'var(--radius-base, 6px)',
                  border: '1px solid var(--color-border, #cbd5e1)',
                  fontSize: '0.9rem',
                  color: 'var(--color-text, #0f172a)'
                }}
              />
              <button type="submit" className="btn btn-sm btn-primary">
                저장
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => setEditingSport(false)}
              >
                취소
              </button>
            </form>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h2>{gs.sportName || room?.title || '만능 점수판'}</h2>
              {isHost && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={() => setEditingSport(true)}
                >
                  종목 변경
                </button>
              )}
            </div>
          )}

          {isHost && (
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => setShowGuestForm((prev) => !prev)}
            >
              + 게스트 추가
            </button>
          )}
        </div>

        {isHost && showGuestForm && (
          <form
            onSubmit={handleAddGuest}
            style={{
              display: 'flex',
              gap: '6px',
              flexWrap: 'wrap',
              marginBottom: '10px',
              padding: '10px',
              background: 'var(--color-subtle-bg, #f8fafc)',
              border: '1px solid var(--color-divider, #e2e8f0)',
              borderRadius: 'var(--radius-base, 6px)'
            }}
          >
            <input
              type="text"
              maxLength={20}
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="게스트 이름 (1~20자)"
              style={{
                flex: 1,
                minWidth: '140px',
                height: '36px',
                padding: '6px 10px',
                borderRadius: 'var(--radius-base, 6px)',
                border: '1px solid var(--color-border, #cbd5e1)',
                fontSize: '0.86rem',
                color: 'var(--color-text, #0f172a)'
              }}
            />
            {mode === 'team' && teams.length > 0 && (
              <select
                value={guestTeamId}
                onChange={(e) => setGuestTeamId(e.target.value)}
                style={{
                  height: '36px',
                  padding: '6px 8px',
                  borderRadius: 'var(--radius-base, 6px)',
                  border: '1px solid var(--color-border, #cbd5e1)',
                  fontSize: '0.84rem',
                  color: 'var(--color-text, #0f172a)',
                  background: 'var(--color-surface, #ffffff)'
                }}
              >
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
            <button type="submit" className="btn btn-sm btn-primary">
              추가
            </button>
          </form>
        )}

        <div className="subtab-bar" style={{ alignItems: 'center' }}>
          {roundIds.map((rId, idx) => {
            const label = roundLabels[rId] || `${idx + 1}R`;
            const isActive = rId === activeRoundId;
            return (
              <button
                key={rId}
                type="button"
                className={`subtab-btn ${isActive ? 'active' : ''}`}
                onClick={() => setActiveRoundId(rId)}
              >
                {label}
              </button>
            );
          })}
          {isHost && (
            <button
              type="button"
              className="subtab-btn"
              onClick={handleAddRound}
            >
              + 라운드
            </button>
          )}
          {isHost && roundIds.length > 1 && (
            <button
              type="button"
              className="subtab-btn"
              onClick={() =>
                runArmed(`remove-round:${activeRoundId}`, () =>
                  handleRemoveRound(activeRoundId)
                )
              }
            >
              {isArmed(`remove-round:${activeRoundId}`) ? '삭제 확인' : '라운드 삭제'}
            </button>
          )}
        </div>

        {errorMsg && <div className="warning-banner">{errorMsg}</div>}
      </section>

      <section className="list-section">
        <div className="section-title-row">
          <h3>
            {roundLabels[activeRoundId] || activeRoundId} 점수 입력
          </h3>
          <span className="sub-meta">
            {mode === 'team' ? `${teams.length}팀` : `${playersList.length}명`}
          </span>
        </div>

        <div className="divider-list">
          {mode === 'team'
            ? teams.map((team) => {
                const colorCfg = getTeamColorConfig(team.colorKey);
                const teamMembers = playersList.filter((p) => p.teamId === team.id);
                const currentScore = Number(activeRoundScores[team.id]) || 0;

                return (
                  <div
                    key={team.id}
                    className="list-item-row"
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px'
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        flexWrap: 'wrap'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            padding: '3px 9px',
                            borderRadius: 'var(--radius-pill, 6px)',
                            background: colorCfg.bg,
                            border: `1px solid ${colorCfg.border}`,
                            color: colorCfg.text,
                            fontSize: '0.82rem',
                            fontWeight: 800
                          }}
                        >
                          {team.name}
                        </span>
                        <span className="sub-meta" style={{ color: 'var(--color-text, #0f172a)' }}>
                          {teamMembers.map((m) => m.displayName).join(', ') || '인원 없음'}
                        </span>
                      </div>
                      <strong
                        style={{
                          fontSize: '1.05rem',
                          color: 'var(--color-primary, #1e293b)'
                        }}
                      >
                        {currentScore}점
                      </strong>
                    </div>

                    {isHost && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        {[-1, 1, 5, 10].map((delta) => (
                          <button
                            key={delta}
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={() => handleSetScore(team.id, currentScore + delta)}
                          >
                            {delta > 0 ? `+${delta}` : delta}
                          </button>
                        ))}
                        <NumericScoreInput
                          value={currentScore}
                          disabled={!isHost}
                          onCommit={(val) => handleSetScore(team.id, val)}
                        />
                      </div>
                    )}
                  </div>
                );
              })
            : playersList.map((player) => {
                const currentScore = Number(activeRoundScores[player.uid]) || 0;
                const isMe = player.uid === canonicalUid;

                return (
                  <div
                    key={player.uid}
                    className={`list-item-row ${isMe ? 'highlight-section' : ''}`}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '8px',
                      paddingLeft: isMe ? '10px' : undefined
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
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                        <strong
                          style={{
                            color: 'var(--color-text, #0f172a)',
                            fontSize: '0.94rem',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {player.displayName || '플레이어'}
                        </strong>
                        {player.isGuest && (
                          <span className="status-pill settled">게스트</span>
                        )}
                      </div>
                      <strong
                        style={{
                          fontSize: '1.05rem',
                          color: 'var(--color-primary, #1e293b)',
                          flexShrink: 0
                        }}
                      >
                        {currentScore}점
                      </strong>
                    </div>

                    {isHost && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        {[-1, 1, 5, 10].map((delta) => (
                          <button
                            key={delta}
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={() => handleSetScore(player.uid, currentScore + delta)}
                          >
                            {delta > 0 ? `+${delta}` : delta}
                          </button>
                        ))}
                        <NumericScoreInput
                          value={currentScore}
                          disabled={!isHost}
                          onCommit={(val) => handleSetScore(player.uid, val)}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
        </div>
      </section>

      <section className="list-section">
        <div className="section-title-row">
          <h3>실시간 합계 순위</h3>
          <span className="sub-meta">총 {roundIds.length}라운드</span>
        </div>

        <div className="divider-list">
          {leaderboard.map((row, idx) => {
            const rankClass =
              idx === 0
                ? 'rank-badge rank-1'
                : idx === 1
                  ? 'rank-badge rank-2'
                  : idx === 2
                    ? 'rank-badge rank-3'
                    : 'rank-badge rank-normal';
            const teamCfg = row.colorKey ? getTeamColorConfig(row.colorKey) : null;

            return (
              <div
                key={row.id}
                className={`ranking-row ${row.isMe ? 'highlight-me' : ''}`}
              >
                <div className="rank-left">
                  <span className={rankClass}>{idx + 1}위</span>
                  <div className="rank-info">
                    <div className="rank-name-line">
                      {teamCfg ? (
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: 'var(--radius-pill, 6px)',
                            background: teamCfg.bg,
                            border: `1px solid ${teamCfg.border}`,
                            color: teamCfg.text,
                            fontSize: '0.8rem',
                            fontWeight: 800
                          }}
                        >
                          {row.label}
                        </span>
                      ) : (
                        <strong style={{ color: 'var(--color-text, #0f172a)' }}>
                          {row.label}
                        </strong>
                      )}
                      {row.isGuest && (
                        <span className="status-pill settled">게스트</span>
                      )}
                    </div>
                    {teamCfg && row.members?.length > 0 && (
                      <div
                        className="sub-meta"
                        style={{ color: 'var(--color-text, #0f172a)' }}
                      >
                        {row.members.map((m) => m.displayName).join(', ')}
                      </div>
                    )}
                  </div>
                </div>
                <div className="rank-right">
                  <span className="score-highlight">{row.totalScore}점</span>
                </div>
              </div>
            );
          })}
        </div>

        {isHost && (
          <div style={{ marginTop: '14px' }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%' }}
              disabled={submitting}
              onClick={handleFinish}
            >
              {submitting ? '결과 확정 중...' : '게임 종료 · 결과 확정'}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
