import React, { useMemo, useState } from 'react';
import { getTeamColorConfig } from '../../core/gameRules';
import { getGamePlugin } from '../gameRegistry';

export const LIAR_WORD_BANK = {
  음식: [
    '김치찌개', '삼겹살', '떡볶이', '치킨', '피자',
    '초밥', '라면', '짜장면', '짬뽕', '불고기',
    '비빔밥', '냉면', '돈까스', '파스타', '햄버거',
    '족발', '보쌈', '곱창', '마라탕', '칼국수'
  ],
  장소: [
    '카페', '도서관', '영화관', '놀이공원', '해수욕장',
    '공항', '병원', '학교', '헬스장', '노래방',
    '백화점', '지하철역', '편의점', 'PC방', '캠핑장',
    '미술관', '동물원', '한강공원', '찜질방', '야구장'
  ],
  직업: [
    '의사', '변호사', '소방관', '경찰관', '요리사',
    '파일럿', '선생님', '가수', '배우', '유튜버',
    '개발자', '디자이너', '건축가', '기자', '약사',
    '승무원', '운동선수', '간호사', '마술사', '바리스타'
  ],
  동물: [
    '강아지', '고양이', '사자', '호랑이', '코끼리',
    '기린', '펭귄', '돌고래', '판다', '토끼',
    '여우', '늑대', '곰', '독수리', '부엉이',
    '거북이', '하마', '악어', '캥거루', '다람쥐'
  ],
  스포츠: [
    '축구', '야구', '농구', '배구', '테니스',
    '배드민턴', '탁구', '수영', '골프', '볼링',
    '마라톤', '태권도', '유도', '복싱', '스키',
    '스케이트', '양궁', '펜싱', '클라이밍', '자전거'
  ],
  영화: [
    '기생충', '타이타닉', '어벤져스', '인터스텔라', '겨울왕국',
    '아바타', '해리포터', '반지의제왕', '범죄도시', '극한직업',
    '부산행', '올드보이', '라라랜드', '인셉션', '조커',
    '스파이더맨', '토이스토리', '알라딘', '명량', '베테랑'
  ]
};

const CATEGORIES = Object.keys(LIAR_WORD_BANK);

function normalizeWord(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

export default function LiarGame({
  room,
  canonicalUid = '',
  isHost = false,
  onUpdateStateField,
  onUpdateRoom,
  onFinishGame
}) {
  const gs = room?.gameState || {};
  const phase = gs.phase || 'setup';
  const mode = room?.mode === 'team' ? 'team' : 'solo';

  const teams = useMemo(
    () => (Array.isArray(room?.teams) ? room.teams : []),
    [room?.teams]
  );
  const teamsMap = useMemo(
    () => new Map(teams.map((t) => [t.id, t])),
    [teams]
  );
  const playersMap = useMemo(
    () => (room?.players && typeof room.players === 'object' ? room.players : {}),
    [room?.players]
  );
  const playersList = useMemo(() => Object.values(playersMap), [playersMap]);

  const [selectedCategory, setSelectedCategory] = useState(
    () => gs.category || '음식'
  );
  const [customTopic, setCustomTopic] = useState('');
  const [customWord, setCustomWord] = useState('');
  const [isHoldingReveal, setIsHoldingReveal] = useState(false);
  const [passAndPlayEnabled, setPassAndPlayEnabled] = useState(false);
  const [inspectUid, setInspectUid] = useState('');
  const [voterUidDraft, setVoterUidDraft] = useState('');
  const [guessInput, setGuessInput] = useState('');
  const [voteTieInfo, setVoteTieInfo] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const hasOfflineGuests = useMemo(
    () => playersList.some((p) => p.isGuest),
    [playersList]
  );

  const activeInspectUid = useMemo(() => {
    if ((passAndPlayEnabled || hasOfflineGuests) && isHost && inspectUid && playersMap[inspectUid]) {
      return inspectUid;
    }
    if (canonicalUid && playersMap[canonicalUid]) return canonicalUid;
    return playersList[0]?.uid || '';
  }, [
    passAndPlayEnabled,
    hasOfflineGuests,
    isHost,
    inspectUid,
    playersMap,
    canonicalUid,
    playersList
  ]);

  const activeVoterUid = useMemo(() => {
    if ((passAndPlayEnabled || hasOfflineGuests) && isHost && voterUidDraft && playersMap[voterUidDraft]) {
      return voterUidDraft;
    }
    return canonicalUid;
  }, [passAndPlayEnabled, hasOfflineGuests, isHost, voterUidDraft, playersMap, canonicalUid]);

  const votes = gs.votes && typeof gs.votes === 'object' ? gs.votes : {};
  const liarPlayer = playersMap[gs.liarUid] || null;
  const isViewerLiar = Boolean(activeInspectUid && activeInspectUid === gs.liarUid);
  const myVoteTarget = activeVoterUid ? votes[activeVoterUid] || '' : '';

  const voteCounts = useMemo(() => {
    const counts = {};
    Object.values(votes).forEach((targetUid) => {
      if (!targetUid) return;
      counts[targetUid] = (counts[targetUid] || 0) + 1;
    });
    return counts;
  }, [votes]);

  const handleAssignRoles = async () => {
    if (!isHost || !onUpdateRoom || playersList.length === 0) return;
    setErrorMsg('');
    setVoteTieInfo(false);

    const isCustom = selectedCategory === 'custom';
    const resolvedCategory = isCustom
      ? String(customTopic || '').trim() || '직접 입력'
      : selectedCategory;

    let resolvedWord = String(customWord || '').trim();
    if (!resolvedWord) {
      if (isCustom) {
        setErrorMsg('직접 입력 모드에서는 제시어를 입력해 주세요.');
        return;
      }
      const bank = LIAR_WORD_BANK[selectedCategory] || LIAR_WORD_BANK.음식;
      resolvedWord = bank[Math.floor(Math.random() * bank.length)];
    }

    const randomIndex = Math.floor(Math.random() * playersList.length);
    const chosenLiar = playersList[randomIndex];

    try {
      await onUpdateRoom(room.id, {
        gameState: {
          phase: 'reveal',
          category: resolvedCategory,
          customTopic: isCustom ? resolvedCategory : '',
          word: resolvedWord,
          liarUid: chosenLiar.uid,
          liarTeamId: chosenLiar.teamId || '',
          votes: {},
          caughtLiar: null,
          liarGuess: '',
          liarGuessCorrect: null,
          outcome: null
        }
      });
      setIsHoldingReveal(false);
    } catch (err) {
      setErrorMsg(err?.message || '역할 배정에 실패했습니다.');
    }
  };

  const handleStartVoting = async () => {
    if (!isHost || !onUpdateRoom) return;
    setErrorMsg('');
    setVoteTieInfo(false);
    setIsHoldingReveal(false);
    try {
      await onUpdateRoom(room.id, {
        gameState: {
          ...gs,
          phase: 'voting',
          votes: {}
        }
      });
    } catch (err) {
      setErrorMsg(err?.message || '투표 시작에 실패했습니다.');
    }
  };

  const handleCastVote = async (targetUid) => {
    if (!activeVoterUid || !onUpdateStateField || phase !== 'voting') return;
    setErrorMsg('');
    setVoteTieInfo(false);
    try {
      await onUpdateStateField(
        room.id,
        `gameState.votes.${activeVoterUid}`,
        targetUid
      );
    } catch (err) {
      setErrorMsg(err?.message || '투표 저장에 실패했습니다.');
    }
  };

  const handleTallyVotes = async () => {
    if (!isHost || !onUpdateRoom) return;
    setErrorMsg('');
    const entries = Object.entries(voteCounts).sort((a, b) => b[1] - a[1]);
    const topCount = entries[0]?.[1] || 0;
    if (topCount === 0) {
      setErrorMsg('최소 1명 이상 투표해야 개표할 수 있습니다.');
      return;
    }

    const topTargets = entries
      .filter(([, count]) => count === topCount)
      .map(([uid]) => uid);

    if (topTargets.length > 1) {
      setVoteTieInfo(true);
      return;
    }

    const accusedUid = topTargets[0];
    const caught = accusedUid === gs.liarUid;

    try {
      if (caught) {
        await onUpdateRoom(room.id, {
          gameState: {
            ...gs,
            caughtLiar: true,
            phase: 'guess',
            liarGuess: '',
            liarGuessCorrect: null
          }
        });
      } else {
        await onUpdateRoom(room.id, {
          gameState: {
            ...gs,
            caughtLiar: false,
            outcome: 'liar_win',
            phase: 'result_preview'
          }
        });
      }
    } catch (err) {
      setErrorMsg(err?.message || '개표 처리에 실패했습니다.');
    }
  };

  const handleResetRevote = async () => {
    if (!isHost || !onUpdateRoom) return;
    setVoteTieInfo(false);
    setErrorMsg('');
    try {
      await onUpdateRoom(room.id, {
        gameState: {
          ...gs,
          votes: {}
        }
      });
    } catch (err) {
      setErrorMsg(err?.message || '재투표 초기화에 실패했습니다.');
    }
  };

  const handleTieLiarWin = async () => {
    if (!isHost || !onUpdateRoom) return;
    setVoteTieInfo(false);
    setErrorMsg('');
    try {
      await onUpdateRoom(room.id, {
        gameState: {
          ...gs,
          caughtLiar: false,
          outcome: 'liar_win',
          phase: 'result_preview'
        }
      });
    } catch (err) {
      setErrorMsg(err?.message || '판정 저장에 실패했습니다.');
    }
  };

  const handleSubmitGuess = async (e) => {
    e.preventDefault();
    if (!onUpdateRoom) return;
    const cleanGuess = String(guessInput || '').trim();
    if (!cleanGuess) return;

    setErrorMsg('');
    const matched = normalizeWord(cleanGuess) === normalizeWord(gs.word);

    try {
      await onUpdateRoom(room.id, {
        gameState: {
          ...gs,
          liarGuess: cleanGuess,
          liarGuessCorrect: matched,
          outcome: matched ? 'liar_win' : 'citizens_win',
          phase: 'result_preview'
        }
      });
    } catch (err) {
      setErrorMsg(err?.message || '추리 제출에 실패했습니다.');
    }
  };

  const handleOverrideOutcome = async (nextOutcome) => {
    if (!isHost || !onUpdateRoom) return;
    setErrorMsg('');
    try {
      await onUpdateRoom(room.id, {
        gameState: {
          ...gs,
          liarGuessCorrect: nextOutcome === 'liar_win',
          outcome: nextOutcome
        }
      });
    } catch (err) {
      setErrorMsg(err?.message || '판정 변경에 실패했습니다.');
    }
  };

  const handleFinish = async () => {
    if (!isHost || !onFinishGame || submitting) return;
    const plugin = getGamePlugin('liar-game');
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

  const renderPlayerTeamBadge = (player) => {
    if (mode !== 'team') return null;
    const team = teamsMap.get(player.teamId);
    if (!team) return null;
    const cfg = getTeamColorConfig(team.colorKey);
    return (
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
    );
  };

  const canActAsLiar =
    (canonicalUid && canonicalUid === gs.liarUid) || isHost;

  return (
    <div className="list-container">
      {phase === 'setup' && (
        <section className="list-section">
          <div className="section-title-row">
            <h2>라이어 게임 설정</h2>
            <span className="sub-meta">{playersList.length}명</span>
          </div>

          <div className="subtab-bar">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                disabled={!isHost}
                className={`subtab-btn ${selectedCategory === cat ? 'active' : ''}`}
                onClick={() => setSelectedCategory(cat)}
              >
                {cat}
              </button>
            ))}
            <button
              type="button"
              disabled={!isHost}
              className={`subtab-btn ${selectedCategory === 'custom' ? 'active' : ''}`}
              onClick={() => setSelectedCategory('custom')}
            >
              직접 입력
            </button>
          </div>

          {isHost ? (
            <div className="stack-gap" style={{ marginTop: '12px' }}>
              {selectedCategory === 'custom' && (
                <div className="form-field">
                  <label>주제</label>
                  <input
                    type="text"
                    maxLength={20}
                    value={customTopic}
                    onChange={(e) => setCustomTopic(e.target.value)}
                    placeholder="예: 우리 동네 맛집"
                  />
                </div>
              )}

              <div className="form-field">
                <label>제시어</label>
                <input
                  type="text"
                  maxLength={30}
                  value={customWord}
                  onChange={(e) => setCustomWord(e.target.value)}
                  placeholder={
                    selectedCategory === 'custom'
                      ? '제시어 입력'
                      : '비워두면 카테고리에서 자동 선택'
                  }
                />
              </div>

              {errorMsg && <div className="warning-banner">{errorMsg}</div>}

              <button
                type="button"
                className="btn btn-primary"
                onClick={handleAssignRoles}
              >
                역할 배정
              </button>
            </div>
          ) : (
            <p className="muted-text" style={{ marginTop: '12px' }}>
              방장이 제시어를 배정하고 있습니다.
            </p>
          )}
        </section>
      )}

      {phase === 'reveal' && (
        <section className="list-section">
          <div className="section-title-row">
            <h2>제시어 확인</h2>
            <span className="status-pill open">주제: {gs.category}</span>
          </div>

          {isHost && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                flexWrap: 'wrap',
                marginBottom: '10px'
              }}
            >
              <button
                type="button"
                className={`subtab-btn ${passAndPlayEnabled || hasOfflineGuests ? 'active' : ''}`}
                onClick={() => setPassAndPlayEnabled((prev) => !prev)}
              >
                한 기기 돌려보기
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() =>
                  onUpdateRoom?.(room.id, {
                    gameState: { ...gs, phase: 'setup' }
                  })
                }
              >
                주제 다시 고르기
              </button>
            </div>
          )}

          {isHost && (passAndPlayEnabled || hasOfflineGuests) && (
            <div className="chip-list" style={{ marginBottom: '10px' }}>
              {playersList.map((p) => {
                const isSelected = activeInspectUid === p.uid;
                return (
                  <button
                    key={p.uid}
                    type="button"
                    className="subtab-btn"
                    style={{
                      color: 'var(--color-text, #0f172a)',
                      background: isSelected
                        ? 'var(--color-subtle-bg, #f1f5f9)'
                        : 'var(--color-surface, #ffffff)',
                      border: isSelected
                        ? '2px solid var(--color-text, #0f172a)'
                        : '1px solid var(--color-border, #cbd5e1)',
                      fontWeight: isSelected ? 800 : 600
                    }}
                    onClick={() => {
                      setIsHoldingReveal(false);
                      setInspectUid(p.uid);
                    }}
                  >
                    {p.displayName}
                  </button>
                );
              })}
            </div>
          )}

          <div
            style={{
              padding: '18px 14px',
              marginBottom: '12px',
              borderRadius: 'var(--radius-base, 6px)',
              border: '1px solid var(--color-border, #cbd5e1)',
              background: 'var(--color-subtle-bg, #f8fafc)',
              textAlign: 'center',
              minHeight: '96px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px'
            }}
          >
            {isHoldingReveal ? (
              isViewerLiar ? (
                <>
                  <strong style={{ fontSize: '1.25rem', color: 'var(--color-text, #0f172a)' }}>
                    당신은 라이어입니다
                  </strong>
                  <span className="sub-meta">주제: {gs.category}</span>
                </>
              ) : (
                <>
                  <span className="status-pill open">시민</span>
                  <strong style={{ fontSize: '1.35rem', color: 'var(--color-text, #0f172a)' }}>
                    제시어: {gs.word}
                  </strong>
                </>
              )
            ) : (
              <span className="muted-text">버튼을 누르고 있는 동안만 표시됩니다</span>
            )}
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{
              width: '100%',
              minHeight: '52px',
              userSelect: 'none',
              WebkitUserSelect: 'none',
              touchAction: 'none'
            }}
            onPointerDown={() => setIsHoldingReveal(true)}
            onPointerUp={() => setIsHoldingReveal(false)}
            onPointerLeave={() => setIsHoldingReveal(false)}
            onPointerCancel={() => setIsHoldingReveal(false)}
            onBlur={() => setIsHoldingReveal(false)}
            onContextMenu={(e) => e.preventDefault()}
          >
            꾹 눌러 내 제시어 확인
          </button>

          {errorMsg && <div className="warning-banner">{errorMsg}</div>}

          {isHost && (
            <div style={{ marginTop: '12px' }}>
              <button
                type="button"
                className="btn btn-outline"
                style={{ width: '100%' }}
                onClick={handleStartVoting}
              >
                투표 시작
              </button>
            </div>
          )}
        </section>
      )}

      {phase === 'voting' && (
        <section className="list-section">
          <div className="section-title-row">
            <h2>라이어 투표</h2>
            <span className="status-pill open">
              {Object.keys(votes).length} / {playersList.length}명 완료
            </span>
          </div>

          {isHost && (passAndPlayEnabled || hasOfflineGuests) && (
            <div style={{ marginBottom: '10px' }}>
              <div className="sub-meta" style={{ marginBottom: '6px' }}>
                투표자 선택
              </div>
              <div className="chip-list">
                {playersList.map((p) => {
                  const isSelected = activeVoterUid === p.uid;
                  return (
                    <button
                      key={p.uid}
                      type="button"
                      className="subtab-btn"
                      style={{
                        color: 'var(--color-text, #0f172a)',
                        background: isSelected
                          ? 'var(--color-subtle-bg, #f1f5f9)'
                          : 'var(--color-surface, #ffffff)',
                        border: isSelected
                          ? '2px solid var(--color-text, #0f172a)'
                          : '1px solid var(--color-border, #cbd5e1)',
                        fontWeight: isSelected ? 800 : 600
                      }}
                      onClick={() => setVoterUidDraft(p.uid)}
                    >
                      {p.displayName} {votes[p.uid] ? '✓' : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="divider-list">
            {playersList.map((p) => {
              const selected = myVoteTarget === p.uid;
              const receivedCount = voteCounts[p.uid] || 0;
              return (
                <div
                  key={p.uid}
                  className={`ranking-row ${selected ? 'highlight-me' : ''}`}
                  onClick={() => handleCastVote(p.uid)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleCastVote(p.uid);
                    }
                  }}
                >
                  <div className="rank-left">
                    <div className="rank-info">
                      <div className="rank-name-line">
                        <strong style={{ color: 'var(--color-text, #0f172a)' }}>
                          {p.displayName || '플레이어'}
                        </strong>
                        {renderPlayerTeamBadge(p)}
                      </div>
                    </div>
                  </div>
                  <div className="rank-right" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="sub-meta">{receivedCount}표</span>
                    <span className={`status-pill ${selected ? 'open' : 'settled'}`}>
                      {selected ? '선택됨' : '지목'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {errorMsg && <div className="warning-banner">{errorMsg}</div>}

          {voteTieInfo && isHost && (
            <div
              className="warning-banner"
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}
            >
              <span>최다 득표 동점</span>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-outline"
                  onClick={handleResetRevote}
                >
                  재투표
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={handleTieLiarWin}
                >
                  라이어 승리 확정
                </button>
              </div>
            </div>
          )}

          {isHost && (
            <div style={{ marginTop: '12px' }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%' }}
                onClick={handleTallyVotes}
              >
                투표 마감 · 개표
              </button>
            </div>
          )}
        </section>
      )}

      {phase === 'guess' && (
        <section className="list-section">
          <div className="section-title-row">
            <h2>라이어 검거 · 최후 변론</h2>
            <span className="status-pill open">주제: {gs.category}</span>
          </div>

          <div
            style={{
              padding: '14px',
              borderRadius: 'var(--radius-base, 6px)',
              background: 'var(--color-subtle-bg, #f8fafc)',
              border: '1px solid var(--color-divider, #e2e8f0)',
              marginBottom: '12px'
            }}
          >
            <strong style={{ color: 'var(--color-text, #0f172a)' }}>
              라이어: {liarPlayer?.displayName || '라이어'}
            </strong>
          </div>

          {canActAsLiar ? (
            <form onSubmit={handleSubmitGuess} className="stack-gap">
              <div className="form-field">
                <label>라이어 제시어 맞히기</label>
                <input
                  type="text"
                  maxLength={30}
                  value={guessInput}
                  onChange={(e) => setGuessInput(e.target.value)}
                  placeholder="제시어 입력"
                />
              </div>
              {errorMsg && <div className="warning-banner">{errorMsg}</div>}
              <button type="submit" className="btn btn-primary">
                정답 제출
              </button>
            </form>
          ) : (
            <p className="muted-text">라이어가 마지막 제시어를 입력 중입니다.</p>
          )}
        </section>
      )}

      {phase === 'result_preview' && (
        <section className="list-section">
          <div className="section-title-row">
            <h2>판정 확인</h2>
            <span className="status-pill open">
              {gs.outcome === 'citizens_win' ? '시민 승리' : '라이어 승리'}
            </span>
          </div>

          <div
            className="stack-gap"
            style={{
              padding: '14px',
              borderRadius: 'var(--radius-base, 6px)',
              background: 'var(--color-subtle-bg, #f8fafc)',
              border: '1px solid var(--color-divider, #e2e8f0)'
            }}
          >
            <div style={{ color: 'var(--color-text, #0f172a)' }}>
              <strong>라이어:</strong> {liarPlayer?.displayName || '-'}
            </div>
            <div style={{ color: 'var(--color-text, #0f172a)' }}>
              <strong>제시어:</strong> {gs.word || '-'}
            </div>
            {gs.liarGuess && (
              <div style={{ color: 'var(--color-text, #0f172a)' }}>
                <strong>라이어 추리:</strong> {gs.liarGuess} (
                {gs.liarGuessCorrect ? '정답' : '오답'})
              </div>
            )}
          </div>

          {errorMsg && <div className="warning-banner">{errorMsg}</div>}

          {isHost && (
            <div className="stack-gap" style={{ marginTop: '12px' }}>
              {gs.caughtLiar && (
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${gs.outcome === 'citizens_win' ? 'btn-primary' : 'btn-outline'}`}
                    style={{ flex: 1 }}
                    onClick={() => handleOverrideOutcome('citizens_win')}
                  >
                    시민 승리
                  </button>
                  <button
                    type="button"
                    className={`btn btn-sm ${gs.outcome === 'liar_win' ? 'btn-primary' : 'btn-outline'}`}
                    style={{ flex: 1 }}
                    onClick={() => handleOverrideOutcome('liar_win')}
                  >
                    라이어 승리
                  </button>
                </div>
              )}

              <button
                type="button"
                className="btn btn-primary"
                disabled={submitting}
                onClick={handleFinish}
              >
                {submitting ? '결과 확정 중...' : '게임 종료 · 결과 확정'}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
