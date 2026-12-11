import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import ErrorBoundary from '../ErrorBoundary';
import {
  assignTeamsRandomly,
  createDefaultTeams,
  getTeamColorConfig
} from '../../core/gameRules';
import { getGamePlugin } from '../../games/gameRegistry';
import { useArmedAction } from '../../utils/useArmedAction';

function TeamNameInput({ team, disabled, onCommit }) {
  const [draft, setDraft] = useState(team.name || '');
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(team.name || '');
    }
  }, [team.name, focused]);

  const commit = () => {
    const clean = String(draft || '').trim().slice(0, 20) || team.name;
    setDraft(clean);
    if (clean !== team.name) {
      onCommit(clean);
    }
  };

  return (
    <input
      type="text"
      maxLength={20}
      disabled={disabled}
      value={draft}
      aria-label={`${team.name} 이름`}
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
        width: '100px',
        height: '28px',
        padding: '2px 8px',
        fontSize: '0.82rem',
        fontWeight: 700,
        border: '1px solid var(--color-border, #cbd5e1)',
        borderRadius: 'var(--radius-base, 6px)',
        background: 'var(--color-surface, #ffffff)',
        color: 'var(--color-text, #0f172a)'
      }}
    />
  );
}

function formatResultScore(gameId, score) {
  if (gameId === 'reaction-duel') {
    const n = Number(score);
    if (!Number.isFinite(n) || n >= 9999) return '실격/미입력';
    return `${n}ms`;
  }
  if (gameId === 'liar-game') {
    return Number(score) > 0 ? '승리' : '패배';
  }
  return `${Number(score) || 0}점`;
}

export default function GameRoomPage({
  room,
  canonicalUid = '',
  currentDisplayName = '플레이어',
  inviteToken = '',
  spaceName = '',
  onJoinRoom,
  onLeaveRoom,
  onUpdateRoom,
  onUpdateStateField,
  onFinishGame,
  onDeleteRoom,
  onShareResultToMeeting,
  onBack
}) {
  const [guestName, setGuestName] = useState('');
  const [showGuestForm, setShowGuestForm] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [sharedToMeeting, setSharedToMeeting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [joining, setJoining] = useState(false);
  const [finishing, setFinishing] = useState(false);

  const autoJoinedRoomIdRef = useRef('');
  const { isArmed, runArmed } = useArmedAction();

  const plugin = useMemo(
    () => (room?.gameId ? getGamePlugin(room.gameId) : null),
    [room?.gameId]
  );

  const playersMap = useMemo(
    () => (room?.players && typeof room.players === 'object' ? room.players : {}),
    [room?.players]
  );
  const playersList = useMemo(() => Object.values(playersMap), [playersMap]);
  const teams = useMemo(() => {
    if (Array.isArray(room?.teams) && room.teams.length > 0) return room.teams;
    return createDefaultTeams(room?.teamCount || plugin?.defaultTeamCount || 2);
  }, [room?.teams, room?.teamCount, plugin?.defaultTeamCount]);
  const teamsMap = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams]);

  const isHost = Boolean(canonicalUid && room?.hostUid === canonicalUid);
  const isParticipant = Boolean(canonicalUid && playersMap[canonicalUid]);
  const mode = room?.mode === 'team' ? 'team' : 'solo';
  const result = room?.result || null;

  const sortedResultTeams = useMemo(() => {
    if (!result?.teamScores || mode !== 'team') return [];
    return teams
      .map((t) => ({
        ...t,
        ...(result.teamScores[t.id] || { score: 0, rank: 99, won: false }),
        members: playersList.filter((p) => p.teamId === t.id)
      }))
      .sort((a, b) => (a.rank || 99) - (b.rank || 99));
  }, [result, mode, teams, playersList]);

  const sortedResultPlayers = useMemo(() => {
    if (!result?.playerScores) return [];
    return playersList
      .map((p) => ({
        ...p,
        ...(result.playerScores[p.uid] || {
          score: 0,
          rank: 99,
          pointsAwarded: 1,
          won: false
        })
      }))
      .sort((a, b) => (a.rank || 99) - (b.rank || 99));
  }, [result, playersList]);

  useEffect(() => {
    setSharedToMeeting(false);
    setFinishing(false);
  }, [room?.id, room?.status]);

  useEffect(() => {
    if (
      !room?.id ||
      room.status !== 'lobby' ||
      !canonicalUid ||
      isParticipant ||
      !inviteToken ||
      !onJoinRoom ||
      autoJoinedRoomIdRef.current === room.id
    ) {
      return;
    }
    if (room.inviteToken && inviteToken !== room.inviteToken) return;

    autoJoinedRoomIdRef.current = room.id;
    onJoinRoom(room.id, inviteToken, {
      uid: canonicalUid,
      displayName: currentDisplayName
    }).catch((err) => {
      setErrorMsg(err?.message || '게임방 참여에 실패했습니다.');
    });
  }, [
    room?.id,
    room?.status,
    room?.inviteToken,
    canonicalUid,
    isParticipant,
    inviteToken,
    onJoinRoom,
    currentDisplayName
  ]);

  if (!room) {
    return (
      <div className="list-container">
        <section className="list-section">
          <div className="section-title-row">
            <h2>게임방</h2>
          </div>
          <p className="muted-text" style={{ marginBottom: '12px' }}>
            게임방을 찾을 수 없습니다.
          </p>
          {onBack && (
            <button type="button" className="btn btn-outline" onClick={onBack}>
              뒤로
            </button>
          )}
        </section>
      </div>
    );
  }

  const minPlayers = plugin?.minPlayers ?? 1;
  const maxPlayers = plugin?.maxPlayers ?? 30;
  const canStartCount =
    playersList.length >= minPlayers && playersList.length <= maxPlayers;
  const supportsTeam = Boolean(plugin?.supportedModes?.includes('team'));

  const handleCopyInvite = async () => {
    if (typeof window === 'undefined') return;
    const base = `${window.location.origin}/games/${encodeURIComponent(room.id)}`;
    const url = room.inviteToken
      ? `${base}?invite=${encodeURIComponent(room.inviteToken)}`
      : base;

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = url;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      setErrorMsg('초대 링크 복사에 실패했습니다.');
    }
  };

  const handleManualJoin = async () => {
    if (!onJoinRoom || !canonicalUid || joining) return;
    setJoining(true);
    setErrorMsg('');
    try {
      await onJoinRoom(room.id, inviteToken || room.inviteToken || null, {
        uid: canonicalUid,
        displayName: currentDisplayName
      });
    } catch (err) {
      setErrorMsg(err?.message || '게임 참여에 실패했습니다.');
    } finally {
      setJoining(false);
    }
  };

  const handleLeave = async () => {
    if (!onLeaveRoom || !canonicalUid) {
      onBack?.();
      return;
    }
    setErrorMsg('');
    try {
      await onLeaveRoom(room.id, canonicalUid);
      onBack?.();
    } catch (err) {
      setErrorMsg(err?.message || '방 나가기에 실패했습니다.');
    }
  };

  const handleDelete = async () => {
    if (!onDeleteRoom) return;
    setErrorMsg('');
    try {
      await onDeleteRoom(room.id);
      onBack?.();
    } catch (err) {
      setErrorMsg(err?.message || '방 삭제에 실패했습니다.');
    }
  };

  const handleToggleMode = async (nextMode) => {
    if (!isHost || !onUpdateRoom || nextMode === mode) return;
    if (nextMode === 'team' && !supportsTeam) return;
    setErrorMsg('');

    const nextTeams =
      Array.isArray(room.teams) && room.teams.length >= 2
        ? room.teams
        : createDefaultTeams(room.teamCount || plugin?.defaultTeamCount || 2);

    const nextPlayers = { ...playersMap };
    if (nextMode === 'team') {
      const validIds = new Set(nextTeams.map((t) => t.id));
      playersList.forEach((p, idx) => {
        if (!p.teamId || !validIds.has(p.teamId)) {
          nextPlayers[p.uid] = {
            ...p,
            teamId: nextTeams[idx % nextTeams.length].id
          };
        }
      });
    }

    try {
      await onUpdateRoom(room.id, {
        mode: nextMode,
        teamCount: nextTeams.length,
        teams: nextTeams,
        players: nextPlayers
      });
    } catch (err) {
      setErrorMsg(err?.message || '대전 모드 변경에 실패했습니다.');
    }
  };

  const handleChangeTeamCount = async (count) => {
    if (!isHost || !onUpdateRoom) return;
    setErrorMsg('');
    const defaults = createDefaultTeams(count);
    const nextTeams = defaults.map((def, idx) => ({
      ...def,
      name: teams[idx]?.name || def.name
    }));
    const validIds = new Set(nextTeams.map((t) => t.id));
    const nextPlayers = { ...playersMap };
    playersList.forEach((p, idx) => {
      if (!p.teamId || !validIds.has(p.teamId)) {
        nextPlayers[p.uid] = {
          ...p,
          teamId: nextTeams[idx % nextTeams.length].id
        };
      }
    });

    try {
      await onUpdateRoom(room.id, {
        teamCount: nextTeams.length,
        teams: nextTeams,
        players: nextPlayers
      });
    } catch (err) {
      setErrorMsg(err?.message || '팀 수 변경에 실패했습니다.');
    }
  };

  const handleRandomTeams = async () => {
    if (!isHost || !onUpdateRoom || playersList.length === 0) return;
    setErrorMsg('');
    const uids = playersList.map((p) => p.uid);
    const assigned = assignTeamsRandomly(uids, teams);
    const nextPlayers = {};
    playersList.forEach((p) => {
      nextPlayers[p.uid] = {
        ...p,
        teamId: assigned[p.uid] || teams[0]?.id || 'team_1'
      };
    });

    try {
      await onUpdateRoom(room.id, { players: nextPlayers });
    } catch (err) {
      setErrorMsg(err?.message || '랜덤 팀 배정에 실패했습니다.');
    }
  };

  const handleCyclePlayerTeam = async (player) => {
    if (!onUpdateRoom || mode !== 'team' || teams.length < 2) return;
    if (!isHost && player.uid !== canonicalUid) return;
    setErrorMsg('');
    const curIdx = teams.findIndex((t) => t.id === player.teamId);
    const nextTeam = teams[(curIdx + 1) % teams.length];
    if (!nextTeam) return;

    const nextPlayers = {
      ...playersMap,
      [player.uid]: {
        ...player,
        teamId: nextTeam.id
      }
    };
    try {
      await onUpdateRoom(room.id, { players: nextPlayers });
    } catch (err) {
      setErrorMsg(err?.message || '팀 이동에 실패했습니다.');
    }
  };

  const handleRenameTeam = async (teamId, nextName) => {
    if (!isHost || !onUpdateRoom) return;
    setErrorMsg('');
    const nextTeams = teams.map((t) =>
      t.id === teamId ? { ...t, name: nextName } : t
    );
    try {
      await onUpdateRoom(room.id, { teams: nextTeams });
    } catch (err) {
      setErrorMsg(err?.message || '팀 이름 변경에 실패했습니다.');
    }
  };

  const handleAddGuest = async (e) => {
    e.preventDefault();
    if (!isHost || !onUpdateRoom) return;
    const cleanName = String(guestName || '').trim().slice(0, 20);
    if (!cleanName) return;

    setErrorMsg('');
    const guestUid = `guest_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const counts = {};
    teams.forEach((t) => {
      counts[t.id] = 0;
    });
    playersList.forEach((p) => {
      if (p.teamId && counts[p.teamId] !== undefined) {
        counts[p.teamId] += 1;
      }
    });
    const bestTeam =
      teams.reduce(
        (best, t) => (counts[t.id] < counts[best.id] ? t : best),
        teams[0]
      )?.id || 'team_1';

    const nextPlayers = {
      ...playersMap,
      [guestUid]: {
        uid: guestUid,
        displayName: cleanName,
        teamId: bestTeam,
        isGuest: true,
        joinedAt: new Date().toISOString()
      }
    };
    const nextUids = Array.from(
      new Set([...(Array.isArray(room.playerUids) ? room.playerUids : Object.keys(playersMap)), guestUid])
    );

    try {
      await onUpdateRoom(room.id, {
        players: nextPlayers,
        playerUids: nextUids
      });
      setGuestName('');
      setShowGuestForm(false);
    } catch (err) {
      setErrorMsg(err?.message || '게스트 추가에 실패했습니다.');
    }
  };

  const handleRemovePlayer = async (targetUid) => {
    if (!isHost || !onUpdateRoom || targetUid === room.hostUid) return;
    setErrorMsg('');
    const nextPlayers = { ...playersMap };
    delete nextPlayers[targetUid];
    const nextUids = (Array.isArray(room.playerUids) ? room.playerUids : Object.keys(playersMap))
      .filter((id) => id !== targetUid);

    try {
      await onUpdateRoom(room.id, {
        players: nextPlayers,
        playerUids: nextUids
      });
    } catch (err) {
      setErrorMsg(err?.message || '플레이어 제외에 실패했습니다.');
    }
  };

  const handleStartGame = async () => {
    if (!isHost || !onUpdateRoom || !plugin || !canStartCount) return;
    setErrorMsg('');
    const initialState = plugin.createInitialState({
      settings: room.settings || {},
      players: playersMap,
      teams,
      mode
    });
    try {
      await onUpdateRoom(room.id, {
        status: 'playing',
        teams,
        gameState: initialState,
        startedAt: new Date().toISOString()
      });
    } catch (err) {
      setErrorMsg(err?.message || '게임 시작에 실패했습니다.');
    }
  };

  const handleFinishGame = async (computedResult) => {
    if (!onFinishGame || finishing) return;
    setFinishing(true);
    setErrorMsg('');
    try {
      await onFinishGame(computedResult, room);
    } catch (err) {
      setErrorMsg(err?.message || '결과 기록에 실패했습니다.');
      setFinishing(false);
    }
  };

  const handleShareToMeeting = async () => {
    if (!room.meetingId || !onShareResultToMeeting) return;
    setErrorMsg('');
    try {
      await onShareResultToMeeting(room, room.result);
      setSharedToMeeting(true);
    } catch (err) {
      setErrorMsg(err?.message || '벙대기실 공유에 실패했습니다.');
    }
  };

  const handleReplay = async () => {
    if (!isHost || !onUpdateRoom) return;
    setErrorMsg('');
    try {
      await onUpdateRoom(room.id, {
        status: 'lobby',
        gameState: {},
        result: null,
        finishedAt: null
      });
    } catch (err) {
      setErrorMsg(err?.message || '로비 복귀에 실패했습니다.');
    }
  };

  const PluginComponent = plugin?.Component || null;
  const statusLabel =
    room.status === 'playing'
      ? '진행 중'
      : room.status === 'finished'
        ? '종료'
        : '대기 중';

  return (
    <div className="list-container">
      {/* Top Room Header */}
      <section className="list-section">
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ flex: 1, minWidth: '180px' }}>
            <div className="badge-group" style={{ marginBottom: '6px' }}>
              <span className="type-pill official">
                {plugin?.name || room.gameId}
              </span>
              <span
                className={`status-pill ${
                  room.status === 'playing' ? 'open' : 'settled'
                }`}
              >
                {statusLabel}
              </span>
              {spaceName && <span className="location-pill">{spaceName}</span>}
            </div>
            <h2>{room.title || plugin?.name || '게임방'}</h2>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            {onBack && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={onBack}
              >
                뒤로
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={handleCopyInvite}
            >
              {copiedInvite ? '복사됨' : '초대 링크 복사'}
            </button>
            {isParticipant && onLeaveRoom && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  if (room.status === 'playing') {
                    runArmed('leave-room', handleLeave);
                  } else {
                    handleLeave();
                  }
                }}
              >
                {isArmed('leave-room') ? '나가기 확인' : '나가기'}
              </button>
            )}
            {isHost && onDeleteRoom && (
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => runArmed('delete-room', handleDelete)}
              >
                {isArmed('delete-room') ? '삭제 확인' : '방 삭제'}
              </button>
            )}
          </div>
        </div>

        {errorMsg && <div className="warning-banner">{errorMsg}</div>}
      </section>

      {/* Lobby View */}
      {room.status === 'lobby' && (
        <>
          {canonicalUid && !isParticipant && onJoinRoom && (
            <section className="list-section">
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%' }}
                disabled={joining}
                onClick={handleManualJoin}
              >
                {joining ? '참여 중...' : '게임 참여하기'}
              </button>
            </section>
          )}

          <section className="list-section">
            <div className="section-title-row">
              <h3>
                참가자 ({playersList.length}명)
              </h3>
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
                  marginBottom: '12px',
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
                  placeholder="현장 게스트 이름 (1~20자)"
                  style={{
                    flex: 1,
                    minWidth: '150px',
                    height: '36px',
                    padding: '6px 10px',
                    borderRadius: 'var(--radius-base, 6px)',
                    border: '1px solid var(--color-border, #cbd5e1)',
                    fontSize: '0.86rem',
                    color: 'var(--color-text, #0f172a)'
                  }}
                />
                <button type="submit" className="btn btn-sm btn-primary">
                  추가
                </button>
              </form>
            )}

            {isHost && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  flexWrap: 'wrap',
                  marginBottom: '12px'
                }}
              >
                <button
                  type="button"
                  className={`subtab-btn ${mode === 'solo' ? 'active' : ''}`}
                  onClick={() => handleToggleMode('solo')}
                >
                  개인전
                </button>
                {supportsTeam && (
                  <button
                    type="button"
                    className={`subtab-btn ${mode === 'team' ? 'active' : ''}`}
                    onClick={() => handleToggleMode('team')}
                  >
                    팀전
                  </button>
                )}

                {mode === 'team' && (
                  <>
                    <select
                      aria-label="팀 수"
                      value={teams.length}
                      onChange={(e) => handleChangeTeamCount(Number(e.target.value))}
                      style={{
                        height: '32px',
                        padding: '4px 8px',
                        borderRadius: 'var(--radius-base, 6px)',
                        border: '1px solid var(--color-border, #cbd5e1)',
                        background: 'var(--color-surface, #ffffff)',
                        color: 'var(--color-text, #0f172a)',
                        fontSize: '0.82rem',
                        fontWeight: 600
                      }}
                    >
                      {[2, 3, 4, 5, 6].map((cnt) => (
                        <option key={cnt} value={cnt}>
                          {cnt}팀
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={handleRandomTeams}
                    >
                      랜덤 팀 배정
                    </button>
                  </>
                )}
              </div>
            )}

            {mode === 'team' ? (
              <div className="stack-gap">
                {teams.map((team) => {
                  const colorCfg = getTeamColorConfig(team.colorKey);
                  const teamPlayers = playersList.filter((p) => p.teamId === team.id);

                  return (
                    <div
                      key={team.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-base, 6px)',
                        border: `1px solid ${colorCfg.border}`,
                        background: colorCfg.bg
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          marginBottom: '8px',
                          flexWrap: 'wrap'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span
                            style={{
                              padding: '2px 8px',
                              borderRadius: 'var(--radius-pill, 6px)',
                              background: '#ffffff',
                              border: `1px solid ${colorCfg.border}`,
                              color: colorCfg.text,
                              fontSize: '0.78rem',
                              fontWeight: 800
                            }}
                          >
                            {team.name}
                          </span>
                          {isHost && (
                            <TeamNameInput
                              team={team}
                              disabled={!isHost}
                              onCommit={(val) => handleRenameTeam(team.id, val)}
                            />
                          )}
                        </div>
                        <span className="sub-meta">{teamPlayers.length}명</span>
                      </div>

                      <div className="chip-list">
                        {teamPlayers.length === 0 ? (
                          <span className="sub-meta">배정된 인원 없음</span>
                        ) : (
                          teamPlayers.map((p) => {
                            const canMove = isHost || p.uid === canonicalUid;
                            return (
                              <div
                                key={p.uid}
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px'
                                }}
                              >
                                <button
                                  type="button"
                                  className="member-chip"
                                  disabled={!canMove}
                                  onClick={() => handleCyclePlayerTeam(p)}
                                  style={{
                                    cursor: canMove ? 'pointer' : 'default',
                                    color: 'var(--color-text, #0f172a)',
                                    fontWeight: p.uid === canonicalUid ? 800 : 600
                                  }}
                                >
                                  {p.displayName || '플레이어'}
                                  {p.uid === room.hostUid ? ' (방장)' : ''}
                                  {p.isGuest ? ' (게스트)' : ''}
                                </button>
                                {isHost && p.uid !== room.hostUid && (
                                  <button
                                    type="button"
                                    className="btn-copy-mini"
                                    onClick={() =>
                                      runArmed(`kick:${p.uid}`, () =>
                                        handleRemovePlayer(p.uid)
                                      )
                                    }
                                  >
                                    {isArmed(`kick:${p.uid}`) ? '확인' : '✕'}
                                  </button>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="chip-list">
                {playersList.map((p) => (
                  <div
                    key={p.uid}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    <span
                      className="member-chip"
                      style={{
                        color: 'var(--color-text, #0f172a)',
                        fontWeight: p.uid === canonicalUid ? 800 : 600
                      }}
                    >
                      {p.displayName || '플레이어'}
                      {p.uid === room.hostUid ? ' (방장)' : ''}
                      {p.isGuest ? ' (게스트)' : ''}
                    </span>
                    {isHost && p.uid !== room.hostUid && (
                      <button
                        type="button"
                        className="btn-copy-mini"
                        onClick={() =>
                          runArmed(`kick:${p.uid}`, () => handleRemovePlayer(p.uid))
                        }
                      >
                        {isArmed(`kick:${p.uid}`) ? '확인' : '✕'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {isHost && (
              <div style={{ marginTop: '14px' }}>
                {!canStartCount && (
                  <div className="sub-meta" style={{ marginBottom: '6px' }}>
                    시작 인원: {minPlayers}~{maxPlayers}명
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: '100%' }}
                  disabled={!canStartCount || !plugin}
                  onClick={handleStartGame}
                >
                  게임 시작
                </button>
              </div>
            )}
          </section>
        </>
      )}

      {/* Playing View */}
      {room.status === 'playing' && PluginComponent && (
        <ErrorBoundary onReset={onBack}>
          <Suspense
            fallback={
              <section className="list-section">
                <p className="muted-text">게임 불러오는 중...</p>
              </section>
            }
          >
            <PluginComponent
              room={room}
              canonicalUid={canonicalUid}
              isHost={isHost}
              onUpdateStateField={onUpdateStateField}
              onUpdateRoom={onUpdateRoom}
              onFinishGame={handleFinishGame}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Finished View */}
      {room.status === 'finished' && (
        <>
          <section className="list-section highlight-section">
            <div className="section-title-row">
              <h3>최종 결과</h3>
              <span className="status-pill open">
                {result?.winnerType === 'draw' ? '무승부' : '경기 종료'}
              </span>
            </div>
            <div
              style={{
                fontSize: '1.05rem',
                fontWeight: 800,
                color: 'var(--color-text, #0f172a)'
              }}
            >
              {result?.summaryText || `${plugin?.name || '게임'} 종료`}
            </div>
          </section>

          {mode === 'team' && sortedResultTeams.length > 0 && (
            <section className="list-section">
              <div className="section-title-row">
                <h3>팀 순위</h3>
              </div>
              <div className="divider-list">
                {sortedResultTeams.map((t) => {
                  const cfg = getTeamColorConfig(t.colorKey);
                  return (
                    <div key={t.id} className="ranking-row" style={{ cursor: 'default' }}>
                      <div className="rank-left">
                        <span
                          className={`rank-badge ${
                            t.rank <= 3 ? `rank-${t.rank}` : 'rank-normal'
                          }`}
                        >
                          {t.rank}위
                        </span>
                        <div className="rank-info">
                          <div className="rank-name-line">
                            <span
                              style={{
                                padding: '2px 8px',
                                borderRadius: 'var(--radius-pill, 6px)',
                                background: cfg.bg,
                                border: `1px solid ${cfg.border}`,
                                color: cfg.text,
                                fontSize: '0.8rem',
                                fontWeight: 800
                              }}
                            >
                              {t.name}
                            </span>
                            {t.won && <span className="status-pill open">우승</span>}
                          </div>
                          <div
                            className="sub-meta"
                            style={{ color: 'var(--color-text, #0f172a)' }}
                          >
                            {t.members.map((m) => m.displayName).join(', ')}
                          </div>
                        </div>
                      </div>
                      <div className="rank-right">
                        <span className="score-highlight">
                          {formatResultScore(room.gameId, t.score)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          <section className="list-section">
            <div className="section-title-row">
              <h3>플레이어 기록</h3>
            </div>
            <div className="divider-list">
              {sortedResultPlayers.map((p) => {
                const team = mode === 'team' ? teamsMap.get(p.teamId) : null;
                const cfg = team ? getTeamColorConfig(team.colorKey) : null;
                const isMe = p.uid === canonicalUid;

                return (
                  <div
                    key={p.uid}
                    className={`ranking-row ${isMe ? 'highlight-me' : ''}`}
                    style={{ cursor: 'default' }}
                  >
                    <div className="rank-left">
                      <span
                        className={`rank-badge ${
                          p.rank <= 3 ? `rank-${p.rank}` : 'rank-normal'
                        }`}
                      >
                        {p.rank}위
                      </span>
                      <div className="rank-info">
                        <div className="rank-name-line">
                          <strong style={{ color: 'var(--color-text, #0f172a)' }}>
                            {p.displayName || '플레이어'}
                          </strong>
                          {cfg && (
                            <span
                              style={{
                                padding: '1px 6px',
                                borderRadius: 'var(--radius-pill, 6px)',
                                background: cfg.bg,
                                border: `1px solid ${cfg.border}`,
                                color: cfg.text,
                                fontSize: '0.72rem',
                                fontWeight: 700
                              }}
                            >
                              {team.name}
                            </span>
                          )}
                          {p.won && <span className="status-pill open">승리</span>}
                        </div>
                        <div className="sub-meta">
                          {formatResultScore(room.gameId, p.score)}
                        </div>
                      </div>
                    </div>
                    <div className="rank-right">
                      <span className="score-highlight">
                        +{p.pointsAwarded ?? 1}점
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="stack-gap" style={{ marginTop: '14px' }}>
              {room.meetingId && onShareResultToMeeting && (
                <button
                  type="button"
                  className="btn btn-outline"
                  disabled={sharedToMeeting}
                  onClick={handleShareToMeeting}
                >
                  {sharedToMeeting ? '벙대기실에 결과 공유 완료' : '벙대기실에 결과 공유'}
                </button>
              )}

              {isHost && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleReplay}
                >
                  다시 하기
                </button>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
