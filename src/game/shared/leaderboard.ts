export const LEADERBOARD_STORAGE_KEY = 'iranrunner-local-leaderboard';
export const LEADERBOARD_UPDATED_EVENT = 'iranrunner-leaderboard-updated';

export type LeaderboardEntry = {
  id: string;
  playerId?: string;
  playerName: string;
  levelId: string;
  levelLabel: string;
  timeSeconds: number;
  completedAt: string;
};

export type LeaderboardSnapshot = {
  latestRuns: LeaderboardEntry[];
  fastestClears: LeaderboardEntry[];
};

type StoredLeaderboardState = {
  history: LeaderboardEntry[];
};

const MAX_LATEST_RUNS = 25;
const MAX_FASTEST_CLEARS = 50;
const MAX_LEADERBOARD_HISTORY = 400;

function normalizePlayerKey(value: string) {
  return value.trim().toLowerCase().slice(0, 48);
}

function sanitizeEntry(value: unknown): LeaderboardEntry | null {
  const candidate = value && typeof value === 'object' ? value as Partial<LeaderboardEntry> : null;
  if (!candidate) {
    return null;
  }

  if (
    typeof candidate.id !== 'string' ||
    typeof candidate.playerName !== 'string' ||
    typeof candidate.levelId !== 'string' ||
    typeof candidate.levelLabel !== 'string' ||
    typeof candidate.completedAt !== 'string' ||
    !Number.isFinite(candidate.timeSeconds)
  ) {
    return null;
  }

  return {
    id: candidate.id,
    playerId: typeof candidate.playerId === 'string' && candidate.playerId.trim()
      ? candidate.playerId.trim()
      : undefined,
    playerName: candidate.playerName.trim().slice(0, 18) || 'IranRunner',
    levelId: candidate.levelId,
    levelLabel: candidate.levelLabel,
    timeSeconds: Math.max(0, Number(candidate.timeSeconds)),
    completedAt: candidate.completedAt,
  };
}

function sanitizeHistory(value: unknown): LeaderboardEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map(sanitizeEntry)
    .filter((entry): entry is LeaderboardEntry => Boolean(entry))
    .slice(0, MAX_LEADERBOARD_HISTORY);
}

function sanitizeStoredLeaderboardState(value: unknown): StoredLeaderboardState {
  if (Array.isArray(value)) {
    return { history: sanitizeHistory(value) };
  }

  const candidate = value && typeof value === 'object' ? value as Partial<StoredLeaderboardState> : null;
  return {
    history: sanitizeHistory(candidate?.history),
  };
}

function getPlayerKey(entry: LeaderboardEntry) {
  return entry.playerId?.trim() || normalizePlayerKey(entry.playerName);
}

function buildUniqueEntries(
  entries: LeaderboardEntry[],
  maxEntries: number,
  comparator: (left: LeaderboardEntry, right: LeaderboardEntry) => number,
) {
  const seenPlayers = new Set<string>();
  const unique: LeaderboardEntry[] = [];
  for (const entry of [...entries].sort(comparator)) {
    const playerKey = getPlayerKey(entry);
    if (!playerKey || seenPlayers.has(playerKey)) {
      continue;
    }
    seenPlayers.add(playerKey);
    unique.push(entry);
    if (unique.length >= maxEntries) {
      break;
    }
  }
  return unique;
}

function buildSnapshotFromHistory(history: LeaderboardEntry[]): LeaderboardSnapshot {
  const latestRuns = buildUniqueEntries(
    history,
    MAX_LATEST_RUNS,
    (left, right) => {
      const completedDiff = Date.parse(right.completedAt) - Date.parse(left.completedAt);
      if (completedDiff !== 0) {
        return completedDiff;
      }
      return right.id.localeCompare(left.id);
    },
  );
  const fastestClears = buildUniqueEntries(
    history,
    MAX_FASTEST_CLEARS,
    (left, right) => {
      const timeDiff = left.timeSeconds - right.timeSeconds;
      if (timeDiff !== 0) {
        return timeDiff;
      }
      const completedDiff = Date.parse(left.completedAt) - Date.parse(right.completedAt);
      if (completedDiff !== 0) {
        return completedDiff;
      }
      return left.id.localeCompare(right.id);
    },
  );

  return {
    latestRuns,
    fastestClears,
  };
}

function readStoredLeaderboardState(storage?: Pick<Storage, 'getItem'> | null) {
  const safeStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!safeStorage) {
    return { history: [] } as StoredLeaderboardState;
  }

  try {
    const rawValue = safeStorage.getItem(LEADERBOARD_STORAGE_KEY);
    if (!rawValue) {
      return { history: [] } as StoredLeaderboardState;
    }

    return sanitizeStoredLeaderboardState(JSON.parse(rawValue));
  } catch {
    return { history: [] } as StoredLeaderboardState;
  }
}

export function readLeaderboard(storage?: Pick<Storage, 'getItem'> | null) {
  return buildSnapshotFromHistory(readStoredLeaderboardState(storage).history);
}

export function persistLeaderboard(entries: LeaderboardEntry[], storage?: Pick<Storage, 'setItem'> | null) {
  const normalizedState = sanitizeStoredLeaderboardState({ history: entries });
  const snapshot = buildSnapshotFromHistory(normalizedState.history);
  const safeStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);

  if (safeStorage) {
    safeStorage.setItem(LEADERBOARD_STORAGE_KEY, JSON.stringify(normalizedState));
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LEADERBOARD_UPDATED_EVENT, { detail: snapshot }));
  }

  return snapshot;
}

export function recordLeaderboardClear(input: {
  playerId?: string;
  playerName: string;
  levelId: string;
  levelLabel: string;
  timeSeconds: number;
}) {
  const current = readStoredLeaderboardState().history;
  const nextEntry: LeaderboardEntry = {
    id: `${input.levelId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    playerId: typeof input.playerId === 'string' && input.playerId.trim() ? input.playerId.trim() : undefined,
    playerName: input.playerName.trim().slice(0, 18) || 'IranRunner',
    levelId: input.levelId,
    levelLabel: input.levelLabel,
    timeSeconds: Math.max(0, Number(input.timeSeconds)),
    completedAt: new Date().toISOString(),
  };

  const nextEntries = [nextEntry, ...current].slice(0, MAX_LEADERBOARD_HISTORY);

  return persistLeaderboard(nextEntries);
}
