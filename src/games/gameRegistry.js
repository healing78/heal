import { computeStandardGamePoints } from '../core/gameRules.js';
import { lazyWithRetry } from '../utils/lazyWithRetry.js';

function normalizePlayers(players) {
  if (Array.isArray(players)) {
    return players.filter((p) => p && p.uid);
  }
  if (players && typeof players === 'object') {
    return Object.values(players).filter((p) => p && p.uid);
  }
  return [];
}

function normalizeTeams(teams) {
  return Array.isArray(teams) ? teams.filter((t) => t && t.id) : [];
}

function assignCompetitionRanks(sortedItems, getKey) {
  let prevKey = null;
  let currentRank = 1;
  return sortedItems.map((item, idx) => {
    const key = getKey(item);
    if (idx === 0) {
      prevKey = key;
      currentRank = 1;
    } else if (key !== prevKey) {
      currentRank = idx + 1;
      prevKey = key;
    }
    return { ...item, rank: currentRank };
  });
}

function normalizeWord(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

const UniversalScoreboardComponent = lazyWithRetry(() =>
  import('./plugins/UniversalScoreboardGame.jsx')
);
const ReactionDuelComponent = lazyWithRetry(() =>
  import('./plugins/ReactionDuelGame.jsx')
);
const LiarGameComponent = lazyWithRetry(() =>
  import('./plugins/LiarGame.jsx')
);

function computeScoreboardResults(room = {}) {
  const gs = room.gameState || {};
  const mode = room.mode === 'team' ? 'team' : 'solo';
  const players = normalizePlayers(room.players);
  const teams = normalizeTeams(room.teams);
  const sportName = String(gs.sportName || room.title || '만능 점수판').trim() || '만능 점수판';

  const rawScores = gs.scores && typeof gs.scores === 'object' ? gs.scores : {};
  const roundIds =
    Array.isArray(gs.roundIds) && gs.roundIds.length > 0
      ? gs.roundIds
      : Object.keys(rawScores).length > 0
        ? Object.keys(rawScores)
        : ['r1'];

  const sumTargetScore = (targetId) =>
    roundIds.reduce((sum, rId) => {
      const val = Number(rawScores?.[rId]?.[targetId]);
      return sum + (Number.isFinite(val) ? val : 0);
    }, 0);

  if (mode === 'team' && teams.length > 0) {
    const teamRaw = teams.map((team) => {
      const directScore = sumTargetScore(team.id);
      const memberScoreSum = players
        .filter((p) => p.teamId === team.id)
        .reduce((acc, p) => acc + sumTargetScore(p.uid), 0);
      return {
        ...team,
        score: directScore + memberScoreSum
      };
    });

    const sortedTeams = [...teamRaw].sort((a, b) => b.score - a.score);
    const rankedTeams = assignCompetitionRanks(sortedTeams, (t) => String(t.score));
    const topScore = rankedTeams[0]?.score ?? 0;
    const topTeams = rankedTeams.filter((t) => t.score === topScore);
    const isDraw = rankedTeams.length > 1 && topTeams.length > 1;
    const winnerIds = isDraw ? [] : topTeams.map((t) => t.id);

    const teamScores = {};
    rankedTeams.forEach((t) => {
      teamScores[t.id] = {
        score: t.score,
        rank: t.rank,
        won: !isDraw && winnerIds.includes(t.id)
      };
    });

    const playerScores = {};
    players.forEach((p) => {
      const tInfo = teamScores[p.teamId] || { score: 0, rank: rankedTeams.length, won: false };
      playerScores[p.uid] = {
        score: tInfo.score,
        rank: tInfo.rank,
        won: tInfo.won,
        pointsAwarded: computeStandardGamePoints({
          mode: 'team',
          rank: tInfo.rank,
          won: tInfo.won
        })
      };
    });

    const summaryText = isDraw
      ? `🏆 ${sportName} 무승부 (${topScore}점)`
      : `🏆 ${sportName} 우승: ${topTeams[0]?.name || '승리팀'} (${topScore}점)`;

    return {
      winnerType: isDraw ? 'draw' : 'team',
      winnerIds,
      playerScores,
      teamScores,
      summaryText
    };
  }

  const playerRaw = players.map((p) => ({
    ...p,
    score: sumTargetScore(p.uid)
  }));
  const sortedPlayers = [...playerRaw].sort((a, b) => b.score - a.score);
  const rankedPlayers = assignCompetitionRanks(sortedPlayers, (p) => String(p.score));

  const topScore = rankedPlayers[0]?.score ?? 0;
  const allEqual =
    rankedPlayers.length > 1 &&
    rankedPlayers.every((p) => p.score === topScore);
  const winnerIds = allEqual
    ? []
    : rankedPlayers.filter((p) => p.rank === 1).map((p) => p.uid);

  const playerScores = {};
  rankedPlayers.forEach((p) => {
    const won = !allEqual && p.rank === 1;
    playerScores[p.uid] = {
      score: p.score,
      rank: p.rank,
      won,
      pointsAwarded: allEqual
        ? 1
        : computeStandardGamePoints({ mode: 'solo', rank: p.rank, won })
    };
  });

  const winnerNames = rankedPlayers
    .filter((p) => winnerIds.includes(p.uid))
    .map((p) => p.displayName || '플레이어');

  const summaryText = allEqual
    ? `🏆 ${sportName} 무승부 (${topScore}점)`
    : winnerNames.length > 0
      ? `🏆 ${sportName} 1위: ${winnerNames.join(', ')} (${topScore}점)`
      : `🏆 ${sportName} 경기 종료`;

  return {
    winnerType: allEqual ? 'draw' : 'solo',
    winnerIds,
    playerScores,
    teamScores: {},
    summaryText
  };
}

function computeReactionDuelResults(room = {}) {
  const gs = room.gameState || {};
  const mode = room.mode === 'team' ? 'team' : 'solo';
  const players = normalizePlayers(room.players);
  const teams = normalizeTeams(room.teams);
  const totalRounds = Math.min(5, Math.max(1, Number(gs.totalRounds) || 3));
  const roundsObj = gs.rounds && typeof gs.rounds === 'object' ? gs.rounds : {};

  const playedKeys = [];
  for (let i = 0; i < totalRounds; i += 1) {
    const key = String(i);
    const taps = roundsObj[key]?.taps;
    if (taps && typeof taps === 'object' && Object.keys(taps).length > 0) {
      playedKeys.push(key);
    }
  }

  const playerMetrics = players.map((p) => {
    if (playedKeys.length === 0) {
      return {
        ...p,
        avgMs: 9999,
        bestMs: 9999,
        falseStarts: 0
      };
    }

    let totalMs = 0;
    let falseStarts = 0;
    const validMsList = [];

    playedKeys.forEach((key) => {
      const tap = roundsObj[key]?.taps?.[p.uid];
      if (tap && !tap.falseStart) {
        const ms = Math.max(1, Math.round(Number(tap.ms ?? tap.elapsedMs) || 1));
        totalMs += ms;
        validMsList.push(ms);
      } else {
        totalMs += 9999;
        if (tap?.falseStart) {
          falseStarts += 1;
        }
      }
    });

    return {
      ...p,
      avgMs: Math.round(totalMs / playedKeys.length),
      bestMs: validMsList.length > 0 ? Math.min(...validMsList) : 9999,
      falseStarts
    };
  });

  if (mode === 'team' && teams.length > 0) {
    const teamRaw = teams.map((team) => {
      const members = playerMetrics.filter((p) => p.teamId === team.id);
      if (members.length === 0) {
        return { ...team, avgMs: 9999, bestMs: 9999 };
      }
      const avgMs = Math.round(
        members.reduce((sum, m) => sum + m.avgMs, 0) / members.length
      );
      const bestMs = Math.min(...members.map((m) => m.bestMs));
      return { ...team, avgMs, bestMs };
    });

    const sortedTeams = [...teamRaw].sort((a, b) => {
      if (a.avgMs !== b.avgMs) return a.avgMs - b.avgMs;
      return a.bestMs - b.bestMs;
    });
    const rankedTeams = assignCompetitionRanks(
      sortedTeams,
      (t) => `${t.avgMs}_${t.bestMs}`
    );

    const topRankTeams = rankedTeams.filter((t) => t.rank === 1);
    const isDraw =
      playedKeys.length === 0 || (rankedTeams.length > 1 && topRankTeams.length > 1);
    const winnerIds = isDraw ? [] : [topRankTeams[0].id];

    const teamScores = {};
    rankedTeams.forEach((t) => {
      teamScores[t.id] = {
        score: t.avgMs,
        rank: t.rank,
        won: !isDraw && winnerIds.includes(t.id)
      };
    });

    const playerScores = {};
    playerMetrics.forEach((p) => {
      const tInfo = teamScores[p.teamId] || {
        score: p.avgMs,
        rank: rankedTeams.length,
        won: false
      };
      playerScores[p.uid] = {
        score: p.avgMs,
        bestMs: p.bestMs,
        falseStarts: p.falseStarts,
        rank: tInfo.rank,
        won: tInfo.won,
        pointsAwarded: computeStandardGamePoints({
          mode: 'team',
          rank: tInfo.rank,
          won: tInfo.won
        })
      };
    });

    const summaryText = isDraw
      ? '⚡ 순발력 반응 대결 무승부'
      : `⚡ 순발력 반응 대결 우승: ${topRankTeams[0]?.name || '승리팀'} (평균 ${topRankTeams[0]?.avgMs ?? 9999}ms)`;

    return {
      winnerType: isDraw ? 'draw' : 'team',
      winnerIds,
      playerScores,
      teamScores,
      summaryText
    };
  }

  const sortedPlayers = [...playerMetrics].sort((a, b) => {
    if (a.avgMs !== b.avgMs) return a.avgMs - b.avgMs;
    if (a.falseStarts !== b.falseStarts) return a.falseStarts - b.falseStarts;
    return a.bestMs - b.bestMs;
  });
  const rankedPlayers = assignCompetitionRanks(
    sortedPlayers,
    (p) => `${p.avgMs}_${p.falseStarts}_${p.bestMs}`
  );

  const topKey = rankedPlayers[0]
    ? `${rankedPlayers[0].avgMs}_${rankedPlayers[0].falseStarts}_${rankedPlayers[0].bestMs}`
    : '';
  const allEqual =
    playedKeys.length === 0 ||
    (rankedPlayers.length > 1 &&
      rankedPlayers.every(
        (p) => `${p.avgMs}_${p.falseStarts}_${p.bestMs}` === topKey
      ));
  const winnerIds = allEqual
    ? []
    : rankedPlayers.filter((p) => p.rank === 1).map((p) => p.uid);

  const playerScores = {};
  rankedPlayers.forEach((p) => {
    const won = !allEqual && p.rank === 1;
    playerScores[p.uid] = {
      score: p.avgMs,
      bestMs: p.bestMs,
      falseStarts: p.falseStarts,
      rank: p.rank,
      won,
      pointsAwarded: allEqual
        ? 1
        : computeStandardGamePoints({ mode: 'solo', rank: p.rank, won })
    };
  });

  const winnerNames = rankedPlayers
    .filter((p) => winnerIds.includes(p.uid))
    .map((p) => p.displayName || '플레이어');
  const bestAvg = rankedPlayers[0]?.avgMs ?? 9999;

  const summaryText = allEqual
    ? '⚡ 순발력 반응 대결 무승부'
    : `⚡ 순발력 반응 대결 1위: ${winnerNames.join(', ')} (${bestAvg < 9999 ? `평균 ${bestAvg}ms` : '기록 없음'})`;

  return {
    winnerType: allEqual ? 'draw' : 'solo',
    winnerIds,
    playerScores,
    teamScores: {},
    summaryText
  };
}

function computeLiarGameResults(room = {}) {
  const gs = room.gameState || {};
  const mode = room.mode === 'team' ? 'team' : 'solo';
  const players = normalizePlayers(room.players);
  const teams = normalizeTeams(room.teams);
  const liarUid = String(gs.liarUid || '');
  const votes = gs.votes && typeof gs.votes === 'object' ? gs.votes : {};

  if (!liarUid || players.length === 0) {
    const emptyScores = {};
    players.forEach((p) => {
      emptyScores[p.uid] = {
        score: 0,
        rank: 1,
        won: false,
        pointsAwarded: 1
      };
    });
    return {
      winnerType: 'draw',
      winnerIds: [],
      playerScores: emptyScores,
      teamScores: {},
      summaryText: '🕵️ 라이어 게임 무승부'
    };
  }

  let caughtLiar = gs.caughtLiar;
  if (typeof caughtLiar !== 'boolean') {
    const tally = {};
    Object.values(votes).forEach((targetUid) => {
      if (!targetUid) return;
      tally[targetUid] = (tally[targetUid] || 0) + 1;
    });
    const entries = Object.entries(tally).sort((a, b) => b[1] - a[1]);
    const topCount = entries[0]?.[1] || 0;
    const topTargets = entries.filter(([, count]) => count === topCount).map(([uid]) => uid);
    caughtLiar = topCount > 0 && topTargets.length === 1 && topTargets[0] === liarUid;
  }

  const guessMatched =
    typeof gs.liarGuessCorrect === 'boolean'
      ? gs.liarGuessCorrect
      : Boolean(gs.word && gs.liarGuess && normalizeWord(gs.liarGuess) === normalizeWord(gs.word));

  let liarWon;
  if (gs.outcome === 'citizens_win') {
    liarWon = false;
  } else if (gs.outcome === 'liar_win') {
    liarWon = true;
  } else {
    liarWon = !caughtLiar || guessMatched;
  }

  const liarPlayer = players.find((p) => p.uid === liarUid);
  const liarName = liarPlayer?.displayName || '라이어';
  const wordLabel = gs.word ? ` · 제시어 '${gs.word}'` : '';

  if (mode === 'team' && teams.length > 0) {
    const liarTeamId = gs.liarTeamId || liarPlayer?.teamId || '';
    let winningTeamIds = [];

    if (liarWon) {
      if (liarTeamId) winningTeamIds = [liarTeamId];
    } else {
      const otherTeams = teams.filter((t) => t.id !== liarTeamId);
      if (otherTeams.length === 1) {
        winningTeamIds = [otherTeams[0].id];
      } else if (otherTeams.length > 1) {
        const teamAccuracy = otherTeams.map((team) => {
          const correctVotes = players
            .filter((p) => p.teamId === team.id && votes[p.uid] === liarUid)
            .length;
          return { id: team.id, correctVotes };
        });
        const maxCorrect = Math.max(...teamAccuracy.map((item) => item.correctVotes));
        const topOther = teamAccuracy.filter((item) => item.correctVotes === maxCorrect);
        if (topOther.length === 1) {
          winningTeamIds = [topOther[0].id];
        }
      }
    }

    const isDraw = winningTeamIds.length === 0;
    const teamScores = {};
    teams.forEach((team) => {
      const won = !isDraw && winningTeamIds.includes(team.id);
      teamScores[team.id] = {
        score: won ? 1 : 0,
        rank: won ? 1 : 2,
        won
      };
    });

    const playerScores = {};
    players.forEach((p) => {
      const won = !isDraw && winningTeamIds.includes(p.teamId);
      const rank = won ? 1 : 2;
      playerScores[p.uid] = {
        score: won ? 1 : 0,
        rank,
        won,
        pointsAwarded: computeStandardGamePoints({
          mode: 'team',
          rank,
          won
        })
      };
    });

    const winningTeamNames = teams
      .filter((t) => winningTeamIds.includes(t.id))
      .map((t) => t.name);

    const summaryText = isDraw
      ? `🕵️ 라이어 게임 무승부 (라이어: ${liarName}${wordLabel})`
      : liarWon
        ? `🕵️ 라이어(${liarName}) 팀 승리! (${winningTeamNames.join(', ')}${wordLabel})`
        : `🕵️ 시민 팀(${winningTeamNames.join(', ')}) 승리! (라이어: ${liarName}${wordLabel})`;

    return {
      winnerType: isDraw ? 'draw' : 'team',
      winnerIds: winningTeamIds,
      playerScores,
      teamScores,
      summaryText
    };
  }

  const winnerIds = liarWon
    ? [liarUid]
    : players.filter((p) => p.uid !== liarUid).map((p) => p.uid);

  const playerScores = {};
  players.forEach((p) => {
    const won = winnerIds.includes(p.uid);
    const rank = won ? 1 : winnerIds.length + 1;
    playerScores[p.uid] = {
      score: won ? 1 : 0,
      rank,
      won,
      pointsAwarded: computeStandardGamePoints({
        mode: 'solo',
        rank: won ? 1 : 4,
        won
      })
    };
  });

  const summaryText = liarWon
    ? `🕵️ 라이어(${liarName}) 승리!${wordLabel}`
    : `🕵️ 시민 전원 승리! (라이어: ${liarName} 검거${wordLabel})`;

  return {
    winnerType: 'solo',
    winnerIds,
    playerScores,
    teamScores: {},
    summaryText
  };
}

export const GAME_REGISTRY = {
  'universal-scoreboard': {
    id: 'universal-scoreboard',
    name: '만능 점수판',
    category: 'scoreboard',
    supportedModes: ['solo', 'team'],
    minPlayers: 1,
    maxPlayers: 30,
    defaultTeamCount: 2,
    supportsOfflineHostOnly: true,
    createInitialState: (roomConfig = {}) => ({
      sportName:
        String(roomConfig?.settings?.sportName || roomConfig?.title || '만능 점수판').trim() ||
        '만능 점수판',
      currentRoundId: 'r1',
      roundIds: ['r1'],
      roundLabels: { r1: '1R' },
      scores: { r1: {} }
    }),
    computeResults: computeScoreboardResults,
    Component: UniversalScoreboardComponent
  },
  'reaction-duel': {
    id: 'reaction-duel',
    name: '순발력 반응 대결',
    category: 'realtime',
    supportedModes: ['solo', 'team'],
    minPlayers: 2,
    maxPlayers: 20,
    defaultTeamCount: 2,
    supportsOfflineHostOnly: false,
    createInitialState: (roomConfig = {}) => {
      const totalRounds = Math.min(
        5,
        Math.max(1, Number(roomConfig?.settings?.totalRounds) || 3)
      );
      const rounds = {};
      for (let i = 0; i < totalRounds; i += 1) {
        rounds[String(i)] = { taps: {} };
      }
      return {
        totalRounds,
        roundIndex: 0,
        roundPhase: 'idle',
        goAtTimestamp: null,
        roundStartedAt: null,
        rounds
      };
    },
    computeResults: computeReactionDuelResults,
    Component: ReactionDuelComponent
  },
  'liar-game': {
    id: 'liar-game',
    name: '라이어 게임',
    category: 'party',
    supportedModes: ['solo', 'team'],
    minPlayers: 3,
    maxPlayers: 16,
    defaultTeamCount: 2,
    supportsOfflineHostOnly: true,
    createInitialState: (roomConfig = {}) => ({
      phase: 'setup',
      category: String(roomConfig?.settings?.category || '음식'),
      customTopic: '',
      word: '',
      liarUid: '',
      liarTeamId: '',
      votes: {},
      caughtLiar: null,
      liarGuess: '',
      liarGuessCorrect: null,
      outcome: null
    }),
    computeResults: computeLiarGameResults,
    Component: LiarGameComponent
  }
};

export const GAME_LIST = Object.values(GAME_REGISTRY);

export function getGamePlugin(gameId) {
  return GAME_REGISTRY[gameId] || null;
}
