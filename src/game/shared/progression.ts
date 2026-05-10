export const CAMPAIGN_PROGRESS_STORAGE_KEY = 'iranrunner-campaign-progress';
export const CAMPAIGN_PROGRESS_UPDATED_EVENT = 'iranrunner-progress-updated';

export type CampaignProgress = {
  unlockedLevelIds: string[];
  completedLevelIds: string[];
};

const DEFAULT_CAMPAIGN_PROGRESS: CampaignProgress = {
  unlockedLevelIds: ['1'],
  completedLevelIds: [],
};

function normalizeLevelNumber(value: string) {
  const numericValue = Number(value);
  return Number.isInteger(numericValue) && numericValue > 0 ? numericValue : null;
}

function uniqueSortedLevelIds(ids: unknown, includeLevelOne: boolean) {
  if (!Array.isArray(ids)) {
    return includeLevelOne ? [...DEFAULT_CAMPAIGN_PROGRESS.unlockedLevelIds] : [];
  }

  const normalized = ids
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter(Boolean);

  if (includeLevelOne && !normalized.includes('1')) {
    normalized.push('1');
  }

  return Array.from(new Set(normalized)).sort((left, right) => Number(left) - Number(right));
}

export function sanitizeCampaignProgress(value: unknown): CampaignProgress {
  const candidate = (value && typeof value === 'object') ? value as Partial<CampaignProgress> : {};
  const requestedUnlockedLevelIds = uniqueSortedLevelIds(candidate.unlockedLevelIds, true);
  const requestedCompletedLevelIds = uniqueSortedLevelIds(candidate.completedLevelIds, false);
  const unlockedLevelNumbers = new Set<number>([1]);
  const completedLevelNumbers: number[] = [];

  for (const levelId of requestedCompletedLevelIds) {
    const levelNumber = normalizeLevelNumber(levelId);
    if (!levelNumber || !unlockedLevelNumbers.has(levelNumber)) {
      continue;
    }

    completedLevelNumbers.push(levelNumber);
    unlockedLevelNumbers.add(levelNumber + 1);
  }

  const highestAllowedUnlockedLevel = completedLevelNumbers.length > 0
    ? completedLevelNumbers[completedLevelNumbers.length - 1] + 1
    : 1;

  for (const levelId of requestedUnlockedLevelIds) {
    const levelNumber = normalizeLevelNumber(levelId);
    if (!levelNumber || levelNumber > highestAllowedUnlockedLevel) {
      continue;
    }

    unlockedLevelNumbers.add(levelNumber);
  }

  return {
    unlockedLevelIds: Array.from(unlockedLevelNumbers)
      .sort((left, right) => left - right)
      .map((levelNumber) => String(levelNumber)),
    completedLevelIds: completedLevelNumbers.map((levelNumber) => String(levelNumber)),
  };
}

export function readCampaignProgress(storage?: Pick<Storage, 'getItem'> | null): CampaignProgress {
  const safeStorage = storage
    ?? (typeof window !== 'undefined' ? window.localStorage : null);

  if (!safeStorage) {
    return { ...DEFAULT_CAMPAIGN_PROGRESS };
  }

  try {
    const rawValue = safeStorage.getItem(CAMPAIGN_PROGRESS_STORAGE_KEY);
    if (!rawValue) {
      return { ...DEFAULT_CAMPAIGN_PROGRESS };
    }

    return sanitizeCampaignProgress(JSON.parse(rawValue));
  } catch {
    return { ...DEFAULT_CAMPAIGN_PROGRESS };
  }
}

export function hasUnlockedLevel(progress: CampaignProgress, levelId: string) {
  return progress.unlockedLevelIds.includes(levelId);
}

export function hasCompletedLevel(progress: CampaignProgress, levelId: string) {
  return progress.completedLevelIds.includes(levelId);
}

export function canAccessCampaignLevel(progress: CampaignProgress, levelId: string) {
  const levelNumber = normalizeLevelNumber(levelId);
  if (!levelNumber) {
    return false;
  }

  if (levelNumber === 1) {
    return true;
  }

  for (let requiredLevel = 1; requiredLevel < levelNumber; requiredLevel += 1) {
    if (!hasCompletedLevel(progress, String(requiredLevel))) {
      return false;
    }
  }

  return true;
}

export function withUnlockedLevel(progress: CampaignProgress, levelId: string): CampaignProgress {
  return sanitizeCampaignProgress({
    ...progress,
    unlockedLevelIds: [...progress.unlockedLevelIds, levelId],
  });
}

export function withCompletedLevel(progress: CampaignProgress, levelId: string): CampaignProgress {
  return sanitizeCampaignProgress({
    ...progress,
    completedLevelIds: [...progress.completedLevelIds, levelId],
  });
}

export function persistCampaignProgress(progress: CampaignProgress, storage?: Pick<Storage, 'setItem'> | null) {
  const normalized = sanitizeCampaignProgress(progress);
  const safeStorage = storage
    ?? (typeof window !== 'undefined' ? window.localStorage : null);

  if (safeStorage) {
    safeStorage.setItem(CAMPAIGN_PROGRESS_STORAGE_KEY, JSON.stringify(normalized));
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CAMPAIGN_PROGRESS_UPDATED_EVENT, { detail: normalized }));
  }

  return normalized;
}

export function completeLevelAndUnlockNext(levelId: string, nextLevelId?: string) {
  const current = readCampaignProgress();
  let nextProgress = withCompletedLevel(current, levelId);
  if (nextLevelId) {
    nextProgress = withUnlockedLevel(nextProgress, nextLevelId);
  }
  return persistCampaignProgress(nextProgress);
}
