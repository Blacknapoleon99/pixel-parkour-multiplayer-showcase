export const PLAYER_PROGRESSION_STORAGE_KEY = 'iranrunner-player-progression';
export const PLAYER_PROGRESSION_UPDATED_EVENT = 'iranrunner-player-progression-updated';

export const PROGRESSION_CONFIG = {
  baseXpToNextLevel: 120,
  xpStepPerLevel: 40,
  maxLevel: 50,
  enemyKillXp: 18,
  bossKillXp: 160,
  levelClearXp: 120,
} as const;

export const TRUMP_COIN_DROP_CHANCE = 0.0035;
export const TRUMP_COIN_TEST_PICKUP_AMOUNT = 25;

export type PlayerProgression = {
  level: number;
  currentXp: number;
  totalXpEarned: number;
  xpToNextLevel: number;
  unspentTalentPoints: number;
  trumpCoins: number;
};

export type GainXpResult = {
  progression: PlayerProgression;
  levelsGained: number;
};

export const DEFAULT_PLAYER_PROGRESSION: PlayerProgression = {
  level: 1,
  currentXp: 0,
  totalXpEarned: 0,
  xpToNextLevel: PROGRESSION_CONFIG.baseXpToNextLevel,
  unspentTalentPoints: 0,
  trumpCoins: 0,
};

function getStorage() {
  return typeof window !== 'undefined' ? window.localStorage : null;
}

export function getXpToNextLevel(level: number) {
  const safeLevel = Math.max(1, Math.floor(level));
  return PROGRESSION_CONFIG.baseXpToNextLevel + (safeLevel - 1) * PROGRESSION_CONFIG.xpStepPerLevel;
}

export function sanitizePlayerProgression(value: unknown): PlayerProgression {
  const candidate = value && typeof value === 'object' ? value as Partial<PlayerProgression> : {};
  const level = Math.max(1, Math.min(PROGRESSION_CONFIG.maxLevel, Math.floor(candidate.level ?? DEFAULT_PLAYER_PROGRESSION.level)));
  const totalXpEarned = Math.max(0, Math.floor(candidate.totalXpEarned ?? DEFAULT_PLAYER_PROGRESSION.totalXpEarned));
  const unspentTalentPoints = Math.max(0, Math.floor(candidate.unspentTalentPoints ?? DEFAULT_PLAYER_PROGRESSION.unspentTalentPoints));
  const trumpCoins = Math.max(0, Math.floor(candidate.trumpCoins ?? DEFAULT_PLAYER_PROGRESSION.trumpCoins));
  const xpToNextLevel = getXpToNextLevel(level);
  const currentXp = Math.max(0, Math.min(xpToNextLevel, Math.floor(candidate.currentXp ?? DEFAULT_PLAYER_PROGRESSION.currentXp)));

  return {
    level,
    currentXp,
    totalXpEarned,
    xpToNextLevel,
    unspentTalentPoints,
    trumpCoins,
  };
}

export function readPlayerProgression(storage?: Pick<Storage, 'getItem'> | null) {
  const safeStorage = storage ?? getStorage();
  if (!safeStorage) {
    return { ...DEFAULT_PLAYER_PROGRESSION };
  }

  try {
    const rawValue = safeStorage.getItem(PLAYER_PROGRESSION_STORAGE_KEY);
    if (!rawValue) {
      return { ...DEFAULT_PLAYER_PROGRESSION };
    }

    return sanitizePlayerProgression(JSON.parse(rawValue));
  } catch {
    return { ...DEFAULT_PLAYER_PROGRESSION };
  }
}

export function persistPlayerProgression(
  progression: PlayerProgression,
  storage?: Pick<Storage, 'setItem'> | null,
) {
  const normalized = sanitizePlayerProgression(progression);
  const safeStorage = storage ?? getStorage();

  if (safeStorage) {
    safeStorage.setItem(PLAYER_PROGRESSION_STORAGE_KEY, JSON.stringify(normalized));
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PLAYER_PROGRESSION_UPDATED_EVENT, { detail: normalized }));
  }

  return normalized;
}

export function canLevelUp(progression: PlayerProgression) {
  return progression.level < PROGRESSION_CONFIG.maxLevel && progression.currentXp >= progression.xpToNextLevel;
}

export function levelUp(progression: PlayerProgression): PlayerProgression {
  const current = sanitizePlayerProgression(progression);
  if (!canLevelUp(current)) {
    return current;
  }

  const nextLevel = Math.min(PROGRESSION_CONFIG.maxLevel, current.level + 1);
  return sanitizePlayerProgression({
    level: nextLevel,
    currentXp: Math.max(0, current.currentXp - current.xpToNextLevel),
    totalXpEarned: current.totalXpEarned,
    xpToNextLevel: getXpToNextLevel(nextLevel),
    unspentTalentPoints: current.unspentTalentPoints + 1,
    trumpCoins: current.trumpCoins,
  });
}

export function gainXp(progression: PlayerProgression, amount: number): GainXpResult {
  const safeAmount = Math.max(0, Math.floor(amount));
  let nextProgression = sanitizePlayerProgression({
    ...progression,
    currentXp: progression.currentXp + safeAmount,
    totalXpEarned: progression.totalXpEarned + safeAmount,
  });
  let levelsGained = 0;

  while (canLevelUp(nextProgression)) {
    nextProgression = levelUp(nextProgression);
    levelsGained += 1;
  }

  return {
    progression: nextProgression,
    levelsGained,
  };
}

export function getXpProgressPercent(progression: PlayerProgression) {
  const normalized = sanitizePlayerProgression(progression);
  return Math.max(0, Math.min(100, (normalized.currentXp / Math.max(1, normalized.xpToNextLevel)) * 100));
}

export function awardTrumpCoins(progression: PlayerProgression, amount: number) {
  const safeAmount = Math.max(0, Math.floor(amount));
  return sanitizePlayerProgression({
    ...progression,
    trumpCoins: progression.trumpCoins + safeAmount,
  });
}
