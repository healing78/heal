/**
 * Pure Business Rules for Shared Mini-Game Lobby, Team Assignment, and Ranking SSOT.
 * Game scores are 100% isolated from Healing78 official bung scores.
 */

const WEEKLY_MS = 7 * 24 * 60 * 60 * 1000;
const MONTHLY_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * 6 non-red team badge palette colors (Korean cultural no-red-name compliance).
 */
export const TEAM_COLOR_PALETTE = [
  { key: 'blue', label: '블루', bg: '#eff6ff', border: '#bfdbfe', text: '#1d4ed8' },
  { key: 'emerald', label: '에메랄드', bg: '#ecfdf5', border: '#a7f3d0', text: '#047857' },
  { key: 'violet', label: '바이올렛', bg: '#f5f3ff', border: '#ddd6fe', text: '#6d28d9' },
  { key: 'amber', label: '앰버', bg: '#fffbeb', border: '#fde68a', text: '#b45309' },
  { key: 'slate', label: '슬레이트', bg: '#f1f5f9', border: '#cbd5e1', text: '#334155' },
  { key: 'teal', label: '틸', bg: '#f0fdfa', border: '#99f6e4', text: '#0f766e' }
];

const TEAM_NAMES = ['A팀', 'B팀', 'C팀', 'D팀', 'E팀', 'F팀'];

/**
 * Looks up palette styling for a team colorKey, defaulting to blue.
 */
export function getTeamColorConfig(colorKey) {
  return TEAM_COLOR_PALETTE.find((item) => item.key === colorKey) || TEAM_COLOR_PALETTE[0];
}

/**
 * Creates 2..6 default teams with A팀..F팀 names and non-red palette keys.
 */
export function createDefaultTeams(teamCount = 2) {
  const clampedCount = Math.min(6, Math.max(2, Math.floor(Number(teamCount) || 2)));
  return Array.from({ length: clampedCount }, (_, idx) => ({
    id: `team_${idx + 1}`,
    name: TEAM_NAMES[idx],
    colorKey: TEAM_COLOR_PALETTE[idx].key
  }));
}

/**
 * Assigns players evenly across teams via Fisher-Yates shuffle + round-robin.
 */
export function assignTeamsRandomly(playerUids = [], teams = []) {
  if (!Array.isArray(teams) || teams.length === 0) return {};

  const uniqueUids = Array.from(new Set((playerUids || []).filter(Boolean)));
  const shuffled = [...uniqueUids];

  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }

  const assignments = {};
  shuffled.forEach((uid, idx) => {
    const team = teams[idx % teams.length];
    if (team?.id) {
      assignments[uid] = team.id;
    }
  });
  return assignments;
}

/**
 * Computes standard ranking points for a single player in a completed match.
 * - Team mode: +3 win + 1 participation = 4 (win), 1 (loss/draw)
 * - Solo mode: +1 participation + rank bonus (1st +3 = 4, 2nd +2 = 3, 3rd +1 = 2, else 1)
 */
export function computeStandardGamePoints({ mode = 'solo', rank = 1, won = false } = {}) {
  if (mode === 'team') {
    return won ? 4 : 1;
  }
  const numericRank = Math.floor(Number(rank) || 0);
  if (numericRank === 1) return 4;
  if (numericRank === 2) return 3;
  if (numericRank === 3) return 2;
  return 1;
}

function getMatchTimestamp(match) {
  const raw = match?.playedAt || match?.finishedAt || match?.createdAt;
  if (!raw) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const parsed = Date.parse(String(raw).trim().replace(' ', 'T'));
  return Number.isNaN(parsed) ? null : parsed;
}

function extractMatchEntries(match) {
  if (Array.isArray(match.participants)) {
    return match.participants
      .filter((p) => p && p.uid)
      .map((p) => ({
        uid: p.uid,
        displayName: p.displayName || p.realName || p.nickname || '플레이어',
        teamId: p.teamId || '',
        isGuest: Boolean(p.isGuest),
        rank: p.rank,
        pointsAwarded: p.pointsAwarded,
        won: p.won
      }));
  }

  const snapshotMap =
    match.playersSnapshot && typeof match.playersSnapshot === 'object' ? match.playersSnapshot : {};
  const scoreMap =
    match.playerScores && typeof match.playerScores === 'object' ? match.playerScores : {};

  const uidSet = new Set([
    ...(Array.isArray(match.playerUids) ? match.playerUids : []),
    ...Object.keys(snapshotMap),
    ...Object.keys(scoreMap)
  ]);

  return Array.from(uidSet)
    .filter(Boolean)
    .map((uid) => {
      const snap = snapshotMap[uid] || {};
      const rawScore = scoreMap[uid];
      const isScoreObj = rawScore && typeof rawScore === 'object';
      return {
        uid,
        displayName: snap.displayName || snap.realName || snap.nickname || '플레이어',
        teamId: snap.teamId || '',
        isGuest: Boolean(snap.isGuest),
        rank: isScoreObj ? rawScore.rank : undefined,
        pointsAwarded:
          typeof rawScore === 'number'
            ? rawScore
            : isScoreObj
              ? rawScore.pointsAwarded ?? rawScore.points ?? rawScore.score
              : undefined,
        won: isScoreObj ? rawScore.won : undefined
      };
    });
}

function isGuestParticipant(entry) {
  return (
    entry.isGuest === true ||
    String(entry.uid).startsWith('guest:') ||
    String(entry.uid).startsWith('guest_')
  );
}

/**
 * Filters gameMatches by gameId, mode, and period, and aggregates player rankings.
 */
export function aggregateGameRankings(
  matches = [],
  { gameId = 'ALL', mode = 'ALL', period = 'ALL' } = {}
) {
  const safeMatches = Array.isArray(matches) ? matches : [];
  const nowMs = Date.now();

  const filteredMatches = safeMatches
    .filter((match) => {
      if (!match) return false;
      if (gameId && gameId !== 'ALL' && match.gameId !== gameId) return false;
      if (mode && mode !== 'ALL' && match.mode !== mode) return false;

      if (period === 'weekly' || period === 'monthly') {
        const ts = getMatchTimestamp(match);
        if (ts === null) return false;
        const windowMs = period === 'weekly' ? WEEKLY_MS : MONTHLY_MS;
        if (ts < nowMs - windowMs) return false;
      }
      return true;
    })
    .sort((a, b) => (getMatchTimestamp(b) || 0) - (getMatchTimestamp(a) || 0));

  const playerStats = new Map();

  for (const match of filteredMatches) {
    const winnerIds = Array.isArray(match.winnerIds) ? match.winnerIds : [];
    const isTeamMode = match.mode === 'team';
    const isExplicitDraw =
      match.winnerType === 'draw' ||
      match.isDraw === true ||
      (winnerIds.length === 0 && !match.winningTeamId);

    const entries = extractMatchEntries(match);

    for (const entry of entries) {
      if (isGuestParticipant(entry)) continue;

      let didWin = false;
      if (!isExplicitDraw) {
        if (isTeamMode) {
          didWin =
            (Boolean(entry.teamId) &&
              (winnerIds.includes(entry.teamId) || match.winningTeamId === entry.teamId)) ||
            (match.winnerType === 'player' && winnerIds.includes(entry.uid)) ||
            entry.won === true;
        } else {
          didWin =
            winnerIds.includes(entry.uid) || entry.won === true || entry.rank === 1;
        }
      }

      const isDraw = !didWin && isExplicitDraw;
      const numericPoints =
        typeof entry.pointsAwarded === 'number' && Number.isFinite(entry.pointsAwarded)
          ? entry.pointsAwarded
          : computeStandardGamePoints({
              mode: match.mode || 'solo',
              rank: entry.rank ?? (didWin ? 1 : 4),
              won: didWin
            });

      const current = playerStats.get(entry.uid) || {
        uid: entry.uid,
        displayName: entry.displayName,
        totalPoints: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        plays: 0,
        winRate: 0,
        soloWins: 0,
        teamWins: 0
      };

      if (entry.displayName && entry.displayName !== '플레이어') {
        current.displayName = entry.displayName;
      }

      current.totalPoints += numericPoints;
      current.plays += 1;
      if (didWin) {
        current.wins += 1;
        if (isTeamMode) {
          current.teamWins += 1;
        } else {
          current.soloWins += 1;
        }
      } else if (isDraw) {
        current.draws += 1;
      } else {
        current.losses += 1;
      }

      playerStats.set(entry.uid, current);
    }
  }

  const playerRankings = Array.from(playerStats.values())
    .map((stat) => ({
      ...stat,
      winRate: stat.plays > 0 ? Math.round((stat.wins / stat.plays) * 100) : 0
    }))
    .sort((a, b) => {
      if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.winRate !== a.winRate) return b.winRate - a.winRate;
      if (b.plays !== a.plays) return b.plays - a.plays;
      return String(a.displayName).localeCompare(String(b.displayName), 'ko');
    });

  return {
    playerRankings,
    filteredMatches,
    totalMatches: filteredMatches.length
  };
}
