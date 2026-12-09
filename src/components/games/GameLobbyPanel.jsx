import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  aggregateGameRankings,
  getTeamColorConfig
} from '../../core/gameRules';
import { GAME_LIST, getGamePlugin } from '../../games/gameRegistry';
import { useArmedAction } from '../../utils/useArmedAction';

const PAGE_CHUNK_SIZE = 25;

function formatMatchDate(raw) {
  if (!raw) return '';
  const str = String(raw);
  return str.slice(0, 10);
}

function getRankBadgeClass(idx) {
  if (idx === 0) return 'rank-badge rank-1';
  if (idx === 1) return 'rank-badge rank-2';
  if (idx === 2) return 'rank-badge rank-3';
  return 'rank-badge rank-normal';
}

export default function GameLobbyPanel({
  spaceId = 'healing78',
  meetingId = null,
  canonicalUid = '',
  currentDisplayName = '플레이어',
  rooms = [],
  matches = [],
  onOpenRoom,
  onCreateRoom,
  onDeleteRoom
}) {
  const [showCreator, setShowCreator] = useState(false);
  const [selectedGameId, setSelectedGameId] = useState(
    () => GAME_LIST[0]?.id || 'universal-scoreboard'
  );
  const [roomTitle, setRoomTitle] = useState('');
  const [roomMode, setRoomMode] = useState('solo');
  const [teamCount, setTeamCount] = useState(2);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');

  const [viewTab, setViewTab] = useState('ranking'); // 'ranking' | 'recent' | 'mine'
  const [gameFilter, setGameFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [periodFilter, setPeriodFilter] = useState('ALL');
  const [displayLimit, setDisplayLimit] = useState(PAGE_CHUNK_SIZE);

  const sentinelRef = useRef(null);
  const { isArmed, runArmed } = useArmedAction();

  const selectedPlugin = useMemo(
    () => getGamePlugin(selectedGameId) || GAME_LIST[0] || null,
    [selectedGameId]
  );

  useEffect(() => {
    setDisplayLimit(PAGE_CHUNK_SIZE);
  }, [viewTab, gameFilter, modeFilter, periodFilter]);

  const activeRooms = useMemo(() => {
    return (Array.isArray(rooms) ? rooms : []).filter(
      (r) => r && r.status !== 'finished'
    );
  }, [rooms]);

  const { playerRankings, filteredMatches } = useMemo(() => {
    return aggregateGameRankings(matches, {
      gameId: gameFilter,
      mode: modeFilter,
      period: periodFilter
    });
  }, [matches, gameFilter, modeFilter, periodFilter]);

  const myMatches = useMemo(() => {
    if (!canonicalUid) return [];
    return filteredMatches.filter(
      (m) =>
        (Array.isArray(m.playerUids) && m.playerUids.includes(canonicalUid)) ||
        Boolean(m.playersSnapshot?.[canonicalUid]) ||
        Boolean(m.playerScores?.[canonicalUid])
    );
  }, [filteredMatches, canonicalUid]);

  const mySummary = useMemo(() => {
    const myRankEntry = playerRankings.find((r) => r.uid === canonicalUid);
    if (myRankEntry) {
      return {
        plays: myRankEntry.plays,
        wins: myRankEntry.wins,
        winRate: myRankEntry.winRate,
        totalPoints: myRankEntry.totalPoints
      };
    }
    return {
      plays: myMatches.length,
      wins: 0,
      winRate: 0,
      totalPoints: 0
    };
  }, [playerRankings, canonicalUid, myMatches.length]);

  const activeListLength =
    viewTab === 'ranking'
      ? playerRankings.length
      : viewTab === 'recent'
        ? filteredMatches.length
        : myMatches.length;

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setDisplayLimit((prev) =>
            prev < activeListLength ? prev + PAGE_CHUNK_SIZE : prev
          );
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeListLength, viewTab, gameFilter, modeFilter, periodFilter]);

  const displayedRankings = useMemo(
    () => playerRankings.slice(0, displayLimit),
    [playerRankings, displayLimit]
  );
  const displayedRecent = useMemo(
    () => filteredMatches.slice(0, displayLimit),
    [filteredMatches, displayLimit]
  );
  const displayedMine = useMemo(
    () => myMatches.slice(0, displayLimit),
    [myMatches, displayLimit]
  );

  const handleSelectCreatorGame = (id) => {
    setSelectedGameId(id);
    const plugin = getGamePlugin(id);
    if (plugin && !plugin.supportedModes?.includes(roomMode)) {
      setRoomMode(plugin.supportedModes?.[0] || 'solo');
    }
    if (plugin?.defaultTeamCount) {
      setTeamCount(plugin.defaultTeamCount);
    }
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    if (!onCreateRoom || creating) return;
    if (!canonicalUid) {
      setFormError('로그인 후 게임방을 개설할 수 있습니다.');
      return;
    }

    setCreating(true);
    setFormError('');
    const pluginName = selectedPlugin?.name || '게임';
    const resolvedTitle =
      String(roomTitle || '').trim().slice(0, 100) ||
      `${currentDisplayName}의 ${pluginName}`;

    try {
      const created = await onCreateRoom({
        gameId: selectedGameId,
        spaceId,
        meetingId,
        title: resolvedTitle,
        mode: roomMode,
        teamCount: roomMode === 'team' ? teamCount : 2
      });
      setRoomTitle('');
      setShowCreator(false);
      if (created?.id && onOpenRoom) {
        onOpenRoom(created.id);
      }
    } catch (err) {
      setFormError(err?.message || '게임방 생성에 실패했습니다.');
    } finally {
      setCreating(false);
    }
  };

  const renderMatchRow = (match) => {
    const plugin = getGamePlugin(match.gameId);
    const gameLabel = plugin?.name || match.gameId || '게임';
    const isTeam = match.mode === 'team';
    const playersObj =
      match.playersSnapshot && typeof match.playersSnapshot === 'object'
        ? match.playersSnapshot
        : {};
    const teamsList = Array.isArray(match.teamsSnapshot)
      ? match.teamsSnapshot
      : [];
    const teamsMap = new Map(teamsList.map((t) => [t.id, t]));
    const winnerIds = Array.isArray(match.winnerIds) ? match.winnerIds : [];
    const playerEntries = Object.values(playersObj);
    const myScoreObj = canonicalUid ? match.playerScores?.[canonicalUid] : null;

    return (
      <div
        key={match.id}
        className="list-item-row"
        onClick={() => {
          if (match.roomId && onOpenRoom) {
            onOpenRoom(match.roomId);
          }
        }}
        style={{
          cursor: match.roomId && onOpenRoom ? 'pointer' : 'default',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px'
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
          <div className="badge-group">
            <span className="type-pill official">{gameLabel}</span>
            <span className="type-pill casual">
              {isTeam ? '팀전' : '개인전'}
            </span>
            {myScoreObj && (
              <span className="status-pill open">
                {myScoreObj.won ? '승리' : '참가'} +{myScoreObj.pointsAwarded ?? 1}점
              </span>
            )}
          </div>
          <span className="sub-meta">{formatMatchDate(match.playedAt || match.finishedAt)}</span>
        </div>

        <div
          style={{
            fontSize: '0.9rem',
            fontWeight: 700,
            color: 'var(--color-text, #0f172a)'
          }}
        >
          {match.summaryText || `${gameLabel} 경기 결과`}
        </div>

        {playerEntries.length > 0 && (
          <div className="chip-list">
            {playerEntries.map((p) => {
              const pWon = isTeam
                ? winnerIds.includes(p.teamId)
                : winnerIds.includes(p.uid);
              const team = isTeam ? teamsMap.get(p.teamId) : null;
              const teamCfg = team ? getTeamColorConfig(team.colorKey) : null;

              return (
                <span
                  key={p.uid}
                  className="member-chip"
                  style={{
                    borderColor: teamCfg ? teamCfg.border : 'var(--color-border, #cbd5e1)',
                    background: teamCfg ? teamCfg.bg : 'var(--color-surface, #ffffff)',
                    fontWeight: pWon ? 800 : 600,
                    color: 'var(--color-text, #0f172a)'
                  }}
                >
                  {pWon ? '👑 ' : ''}
                  {p.displayName || '플레이어'}
                </span>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="list-container">
      {/* Active Rooms & Room Creator */}
      <section className="list-section">
        <div className="section-title-row">
          <h2>게임방 ({activeRooms.length})</h2>
          {onCreateRoom && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setShowCreator((prev) => !prev)}
            >
              {showCreator ? '닫기' : '+ 새 게임방'}
            </button>
          )}
        </div>

        {showCreator && (
          <form
            onSubmit={handleCreateSubmit}
            className="stack-gap"
            style={{
              padding: '12px',
              marginBottom: '12px',
              background: 'var(--color-subtle-bg, #f8fafc)',
              border: '1px solid var(--color-divider, #e2e8f0)',
              borderRadius: 'var(--radius-base, 6px)'
            }}
          >
            <div className="subtab-bar" style={{ marginTop: 0 }}>
              {GAME_LIST.map((game) => (
                <button
                  key={game.id}
                  type="button"
                  className={`subtab-btn ${selectedGameId === game.id ? 'active' : ''}`}
                  onClick={() => handleSelectCreatorGame(game.id)}
                >
                  {game.name}
                </button>
              ))}
            </div>

            <div className="form-field">
              <label>방 제목</label>
              <input
                type="text"
                maxLength={100}
                value={roomTitle}
                onChange={(e) => setRoomTitle(e.target.value)}
                placeholder={`${currentDisplayName}의 ${selectedPlugin?.name || '게임'}`}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`subtab-btn ${roomMode === 'solo' ? 'active' : ''}`}
                onClick={() => setRoomMode('solo')}
              >
                개인전
              </button>
              {selectedPlugin?.supportedModes?.includes('team') && (
                <button
                  type="button"
                  className={`subtab-btn ${roomMode === 'team' ? 'active' : ''}`}
                  onClick={() => setRoomMode('team')}
                >
                  팀전
                </button>
              )}

              {roomMode === 'team' && (
                <select
                  aria-label="팀 수 선택"
                  value={teamCount}
                  onChange={(e) => setTeamCount(Number(e.target.value))}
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
              )}
            </div>

            {formError && <div className="warning-banner">{formError}</div>}

            <div className="btn-row">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => setShowCreator(false)}
              >
                취소
              </button>
              <button
                type="submit"
                className="btn btn-sm btn-primary"
                disabled={creating}
              >
                {creating ? '생성 중...' : '방 만들기'}
              </button>
            </div>
          </form>
        )}

        {activeRooms.length === 0 ? (
          <p className="muted-text">열려 있는 게임방이 없습니다.</p>
        ) : (
          <div className="divider-list">
            {activeRooms.map((room) => {
              const plugin = getGamePlugin(room.gameId);
              const playerCount =
                room.players && typeof room.players === 'object'
                  ? Object.keys(room.players).length
                  : Array.isArray(room.playerUids)
                    ? room.playerUids.length
                    : 0;
              const isRoomHost = Boolean(canonicalUid && room.hostUid === canonicalUid);

              return (
                <div
                  key={room.id}
                  className="list-item-row"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    flexWrap: 'wrap'
                  }}
                >
                  <div
                    style={{ flex: 1, minWidth: '180px', cursor: onOpenRoom ? 'pointer' : 'default' }}
                    onClick={() => onOpenRoom?.(room.id)}
                  >
                    <div className="badge-group" style={{ marginBottom: '4px' }}>
                      <span className="type-pill official">
                        {plugin?.name || room.gameId}
                      </span>
                      <span
                        className={`status-pill ${
                          room.status === 'playing' ? 'open' : 'settled'
                        }`}
                      >
                        {room.status === 'playing' ? '진행 중' : '대기 중'}
                      </span>
                      <span className="type-pill casual">
                        {room.mode === 'team' ? `${room.teamCount || 2}팀전` : '개인전'}
                      </span>
                    </div>
                    <strong style={{ color: 'var(--color-text, #0f172a)', fontSize: '0.95rem' }}>
                      {room.title || plugin?.name || '게임방'}
                    </strong>
                    <div className="sub-meta">{playerCount}명 참여</div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {isRoomHost && onDeleteRoom && (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() =>
                          runArmed(`delete-room:${room.id}`, () => onDeleteRoom(room.id))
                        }
                      >
                        {isArmed(`delete-room:${room.id}`) ? '삭제 확인' : '삭제'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => onOpenRoom?.(room.id)}
                    >
                      참여
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Filters & Rankings / History */}
      <section className="list-section">
        <div className="ranking-segmented-bar" style={{ marginTop: 0 }}>
          <button
            type="button"
            className={`ranking-seg-btn ${viewTab === 'ranking' ? 'active' : ''}`}
            onClick={() => setViewTab('ranking')}
          >
            랭킹 ({playerRankings.length})
          </button>
          <button
            type="button"
            className={`ranking-seg-btn ${viewTab === 'recent' ? 'active' : ''}`}
            onClick={() => setViewTab('recent')}
          >
            최근 전적 ({filteredMatches.length})
          </button>
          <button
            type="button"
            className={`ranking-seg-btn ${viewTab === 'mine' ? 'active' : ''}`}
            onClick={() => setViewTab('mine')}
          >
            내 전적 ({myMatches.length})
          </button>
        </div>

        {/* Game Filter Chips */}
        <div className="subtab-bar">
          <button
            type="button"
            className={`subtab-btn ${gameFilter === 'ALL' ? 'active' : ''}`}
            onClick={() => setGameFilter('ALL')}
          >
            전체
          </button>
          {GAME_LIST.map((game) => (
            <button
              key={game.id}
              type="button"
              className={`subtab-btn ${gameFilter === game.id ? 'active' : ''}`}
              onClick={() => setGameFilter(game.id)}
            >
              {game.name}
            </button>
          ))}
        </div>

        {/* Mode & Period Filters */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            flexWrap: 'wrap',
            marginTop: '10px',
            marginBottom: '10px'
          }}
        >
          <div className="period-filter-bar" style={{ marginBottom: 0 }}>
            {[
              { key: 'ALL', label: '전체' },
              { key: 'solo', label: '개인전' },
              { key: 'team', label: '팀전' }
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                className={`period-filter-btn ${modeFilter === item.key ? 'active' : ''}`}
                style={{ borderRadius: 'var(--radius-pill, 6px)' }}
                onClick={() => setModeFilter(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="period-filter-bar" style={{ marginBottom: 0 }}>
            {[
              { key: 'ALL', label: '전체' },
              { key: 'monthly', label: '최근 30일' },
              { key: 'weekly', label: '최근 7일' }
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                className={`period-filter-btn ${periodFilter === item.key ? 'active' : ''}`}
                style={{ borderRadius: 'var(--radius-pill, 6px)' }}
                onClick={() => setPeriodFilter(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {viewTab === 'mine' && (
          <div className="stats-grid" style={{ marginBottom: '12px' }}>
            <div className="stat-box">
              <span className="stat-label">총 승점</span>
              <span className="stat-value">{mySummary.totalPoints}점</span>
            </div>
            <div className="stat-box">
              <span className="stat-label">승리 / 참여</span>
              <span className="stat-value">
                {mySummary.wins} / {mySummary.plays}
              </span>
            </div>
            <div className="stat-box">
              <span className="stat-label">승률</span>
              <span className="stat-value">{mySummary.winRate}%</span>
            </div>
          </div>
        )}

        {viewTab === 'ranking' && (
          playerRankings.length === 0 ? (
            <p className="muted-text">집계된 게임 기록이 없습니다.</p>
          ) : (
            <div className="divider-list">
              {displayedRankings.map((row, idx) => {
                const isMe = Boolean(canonicalUid && row.uid === canonicalUid);
                return (
                  <div
                    key={row.uid}
                    className={`ranking-row ${isMe ? 'highlight-me' : ''}`}
                    style={{ cursor: 'default' }}
                  >
                    <div className="rank-left">
                      <span className={getRankBadgeClass(idx)}>{idx + 1}위</span>
                      <div className="rank-info">
                        <div className="rank-name-line">
                          <strong style={{ color: 'var(--color-text, #0f172a)' }}>
                            {row.displayName || '플레이어'}
                          </strong>
                        </div>
                        <div className="sub-meta">
                          {row.plays}전 {row.wins}승 {row.losses}패 · 승률 {row.winRate}%
                        </div>
                      </div>
                    </div>
                    <div className="rank-right">
                      <span className="score-highlight">{row.totalPoints}점</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}

        {viewTab === 'recent' && (
          filteredMatches.length === 0 ? (
            <p className="muted-text">최근 게임 전적이 없습니다.</p>
          ) : (
            <div className="divider-list">
              {displayedRecent.map((m) => renderMatchRow(m))}
            </div>
          )
        )}

        {viewTab === 'mine' && (
          myMatches.length === 0 ? (
            <p className="muted-text">참여한 게임 전적이 없습니다.</p>
          ) : (
            <div className="divider-list">
              {displayedMine.map((m) => renderMatchRow(m))}
            </div>
          )
        )}

        {displayLimit < activeListLength && (
          <div ref={sentinelRef} className="infinite-scroll-sentinel">
            더 불러오는 중...
          </div>
        )}
      </section>
    </div>
  );
}
