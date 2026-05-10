import type { AbilityId } from './abilities';
import { sanitizePlayerProgression, type PlayerProgression } from './playerProgression';

export const PLAYER_TALENTS_STORAGE_KEY = 'iranrunner-player-talents';
export const PLAYER_TALENTS_UPDATED_EVENT = 'iranrunner-player-talents-updated';
export const TRUMP_COIN_TALENT_RESET_COST = 25;

export type TalentId =
  | 'vital_core_i'
  | 'vital_core_ii'
  | 'runners_instinct'
  | 'air_step'
  | 'spring_heels'
  | 'rapid_trigger_i'
  | 'rapid_trigger_ii'
  | 'sharpsight'
  | 'ammo_surge'
  | 'crit_focus'
  | 'vampiric_rounds'
  | 'berserk_loop'
  | 'guardian_shell'
  | 'ember_shot'
  | 'frost_bolt'
  | 'chain_spark'
  | 'time_bubble'
  | 'phoenix_pact'
  | 'overcharge_nova'
  | 'kinetic_slip';

export type TalentCategory = 'survival' | 'mobility' | 'offense' | 'ability';
export type TalentRanks = Partial<Record<TalentId, number>>;

export type TalentDefinition = {
  id: TalentId;
  name: string;
  description: string;
  iconUrl: string;
  category: TalentCategory;
  tier: 1 | 2 | 3;
  maxRank: number;
  cost: number;
  requires?: TalentId[];
  grantsAbilityId?: AbilityId;
};

export type DerivedTalentStats = {
  maxHealthBonus: number;
  moveSpeedMultiplier: number;
  extraJumps: number;
  jumpForceMultiplier: number;
  talentFireRateMultiplier: number;
  projectileSpeedMultiplier: number;
  critChance: number;
  cooldownRecoveryMultiplier: number;
  lifestealOnHit: number;
  berserkFireRateMultiplier: number;
  berserkThreshold: number;
  dashCooldownMultiplier: number;
  dashStrikeMultiplier: number;
  unlockedAbilities: AbilityId[];
  hasChainSpark: boolean;
  phoenixPactReady: boolean;
};

export const TALENT_DEFINITIONS: TalentDefinition[] = [
  { id: 'vital_core_i', name: 'Vital Core I', description: '+15 max health.', iconUrl: '/talents/vital-core-i.svg', category: 'survival', tier: 1, maxRank: 1, cost: 1 },
  { id: 'runners_instinct', name: "Runner's Instinct", description: '+10% move speed.', iconUrl: '/talents/runners-instinct.svg', category: 'mobility', tier: 1, maxRank: 1, cost: 1 },
  { id: 'air_step', name: 'Air Step', description: '+1 extra jump.', iconUrl: '/talents/air-step.svg', category: 'mobility', tier: 1, maxRank: 1, cost: 1 },
  { id: 'rapid_trigger_i', name: 'Rapid Trigger I', description: '+10% fire rate.', iconUrl: '/talents/rapid-trigger-i.svg', category: 'offense', tier: 1, maxRank: 1, cost: 1 },
  { id: 'sharpsight', name: 'Sharpsight', description: '+20% projectile speed.', iconUrl: '/talents/sharpsight.svg', category: 'offense', tier: 1, maxRank: 1, cost: 1 },
  { id: 'guardian_shell', name: 'Guardian Shell', description: 'Unlock a temporary shield ability.', iconUrl: '/talents/guardian-shell.svg', category: 'ability', tier: 1, maxRank: 3, cost: 1, grantsAbilityId: 'guardian_shell' },
  { id: 'vital_core_ii', name: 'Vital Core II', description: '+20 max health.', iconUrl: '/talents/vital-core-ii.svg', category: 'survival', tier: 2, maxRank: 1, cost: 1, requires: ['vital_core_i'] },
  { id: 'spring_heels', name: 'Spring Heels', description: '+15% jump height.', iconUrl: '/talents/spring-heels.svg', category: 'mobility', tier: 2, maxRank: 1, cost: 1, requires: ['air_step'] },
  { id: 'rapid_trigger_ii', name: 'Rapid Trigger II', description: '+15% fire rate.', iconUrl: '/talents/rapid-trigger-ii.svg', category: 'offense', tier: 2, maxRank: 1, cost: 1, requires: ['rapid_trigger_i'] },
  { id: 'ammo_surge', name: 'Ammo Surge', description: '+20% cooldown recovery.', iconUrl: '/talents/ammo-surge.svg', category: 'offense', tier: 2, maxRank: 1, cost: 1, requires: ['rapid_trigger_i'] },
  { id: 'crit_focus', name: 'Crit Focus', description: '+10% crit chance.', iconUrl: '/talents/crit-focus.svg', category: 'offense', tier: 2, maxRank: 1, cost: 1, requires: ['sharpsight'] },
  { id: 'ember_shot', name: 'Ember Shot', description: 'Unlock a burning shot imbue.', iconUrl: '/talents/ember-shot.svg', category: 'ability', tier: 2, maxRank: 3, cost: 1, requires: ['rapid_trigger_i'], grantsAbilityId: 'ember_shot' },
  { id: 'frost_bolt', name: 'Frost Bolt', description: 'Unlock a slowing shot imbue.', iconUrl: '/talents/frost-bolt.svg', category: 'ability', tier: 2, maxRank: 3, cost: 1, requires: ['sharpsight'], grantsAbilityId: 'frost_bolt' },
  { id: 'vampiric_rounds', name: 'Vampiric Rounds', description: 'Heal slightly on hit and more on kill.', iconUrl: '/talents/vampiric-rounds.svg', category: 'survival', tier: 3, maxRank: 1, cost: 1, requires: ['crit_focus'] },
  { id: 'berserk_loop', name: 'Berserk Loop', description: 'Gain bonus fire rate below 35% health.', iconUrl: '/talents/berserk-loop.svg', category: 'offense', tier: 3, maxRank: 1, cost: 1, requires: ['vital_core_ii'] },
  { id: 'chain_spark', name: 'Chain Spark', description: 'Chance to arc damage to a nearby enemy.', iconUrl: '/talents/chain-spark.svg', category: 'ability', tier: 3, maxRank: 1, cost: 1, requires: ['ember_shot'] },
  { id: 'time_bubble', name: 'Time Bubble', description: 'Unlock a mobile area slow field.', iconUrl: '/talents/time-bubble.svg', category: 'ability', tier: 3, maxRank: 3, cost: 1, requires: ['guardian_shell', 'frost_bolt'], grantsAbilityId: 'time_bubble' },
  { id: 'phoenix_pact', name: 'Phoenix Pact', description: 'One emergency revive with recharge.', iconUrl: '/talents/phoenix-pact.svg', category: 'survival', tier: 3, maxRank: 2, cost: 1, requires: ['guardian_shell', 'vital_core_ii'] },
  { id: 'overcharge_nova', name: 'Overcharge Nova', description: 'Unlock a radial pulse attack.', iconUrl: '/talents/overcharge-nova.svg', category: 'ability', tier: 3, maxRank: 3, cost: 1, requires: ['chain_spark', 'time_bubble'], grantsAbilityId: 'overcharge_nova' },
  { id: 'kinetic_slip', name: 'Kinetic Slip', description: 'Improves the existing dash cooldown and strike output.', iconUrl: '/talents/kinetic-slip.svg', category: 'mobility', tier: 3, maxRank: 1, cost: 1, requires: ['runners_instinct'] },
] as const;

export const TALENT_DEFINITIONS_BY_ID: Record<TalentId, TalentDefinition> = TALENT_DEFINITIONS.reduce((acc, definition) => {
  acc[definition.id] = definition;
  return acc;
}, {} as Record<TalentId, TalentDefinition>);

function getStorage() {
  return typeof window !== 'undefined' ? window.localStorage : null;
}

export function sanitizeTalentRanks(value: unknown): TalentRanks {
  const candidate = value && typeof value === 'object' ? value as Partial<Record<TalentId, unknown>> : {};
  const normalized: TalentRanks = {};

  for (const definition of TALENT_DEFINITIONS) {
    const rank = Math.max(0, Math.min(definition.maxRank, Math.floor(Number(candidate[definition.id] ?? 0))));
    if (rank > 0) {
      normalized[definition.id] = rank;
    }
  }

  return normalized;
}

export function readTalentRanks(storage?: Pick<Storage, 'getItem'> | null) {
  const safeStorage = storage ?? getStorage();
  if (!safeStorage) {
    return {} as TalentRanks;
  }

  try {
    const rawValue = safeStorage.getItem(PLAYER_TALENTS_STORAGE_KEY);
    if (!rawValue) {
      return {} as TalentRanks;
    }

    return sanitizeTalentRanks(JSON.parse(rawValue));
  } catch {
    return {} as TalentRanks;
  }
}

export function persistTalentRanks(
  talentRanks: TalentRanks,
  storage?: Pick<Storage, 'setItem'> | null,
) {
  const normalized = sanitizeTalentRanks(talentRanks);
  const safeStorage = storage ?? getStorage();

  if (safeStorage) {
    safeStorage.setItem(PLAYER_TALENTS_STORAGE_KEY, JSON.stringify(normalized));
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PLAYER_TALENTS_UPDATED_EVENT, { detail: normalized }));
  }

  return normalized;
}

export function getTalentRank(talentRanks: TalentRanks, talentId: TalentId) {
  return Math.max(0, talentRanks[talentId] ?? 0);
}

export function canPurchaseTalent(
  talentRanks: TalentRanks,
  progression: PlayerProgression,
  talentId: TalentId,
) {
  const definition = TALENT_DEFINITIONS_BY_ID[talentId];
  if (!definition) {
    return { ok: false, reason: 'Unknown talent.' };
  }

  const currentRank = getTalentRank(talentRanks, talentId);
  if (currentRank >= definition.maxRank) {
    return { ok: false, reason: 'Max rank reached.' };
  }

  if (progression.unspentTalentPoints < definition.cost) {
    return { ok: false, reason: 'Not enough talent points.' };
  }

  if (definition.requires?.some((requiredTalentId) => getTalentRank(talentRanks, requiredTalentId) <= 0)) {
    return { ok: false, reason: 'Missing prerequisite.' };
  }

  return { ok: true as const };
}

export function purchaseTalent(
  talentRanks: TalentRanks,
  progression: PlayerProgression,
  talentId: TalentId,
) {
  const validation = canPurchaseTalent(talentRanks, progression, talentId);
  if (!validation.ok) {
    return {
      ok: false as const,
      reason: validation.reason,
      progression: sanitizePlayerProgression(progression),
      talentRanks: sanitizeTalentRanks(talentRanks),
    };
  }

  const nextTalentRanks = sanitizeTalentRanks({
    ...talentRanks,
    [talentId]: getTalentRank(talentRanks, talentId) + 1,
  });
  const nextProgression = sanitizePlayerProgression({
    ...progression,
    unspentTalentPoints: progression.unspentTalentPoints - TALENT_DEFINITIONS_BY_ID[talentId].cost,
  });

  return {
    ok: true as const,
    progression: nextProgression,
    talentRanks: nextTalentRanks,
  };
}

export function getSpentTalentPoints(talentRanks: TalentRanks) {
  return Object.entries(sanitizeTalentRanks(talentRanks)).reduce((total, [talentId, rank]) => {
    const definition = TALENT_DEFINITIONS_BY_ID[talentId as TalentId];
    if (!definition) {
      return total;
    }

    return total + definition.cost * rank;
  }, 0);
}

export function resetTalents(
  talentRanks: TalentRanks,
  progression: PlayerProgression,
) {
  const normalizedTalentRanks = sanitizeTalentRanks(talentRanks);
  const normalizedProgression = sanitizePlayerProgression(progression);
  const spentTalentPoints = getSpentTalentPoints(normalizedTalentRanks);

  if (spentTalentPoints <= 0) {
    return {
      ok: false as const,
      reason: 'No purchased talents to reset.',
      progression: normalizedProgression,
      talentRanks: normalizedTalentRanks,
    };
  }

  if (normalizedProgression.trumpCoins < TRUMP_COIN_TALENT_RESET_COST) {
    return {
      ok: false as const,
      reason: `Need ${TRUMP_COIN_TALENT_RESET_COST} Trump Coin to reset talents.`,
      progression: normalizedProgression,
      talentRanks: normalizedTalentRanks,
    };
  }

  const nextProgression = sanitizePlayerProgression({
    ...normalizedProgression,
    unspentTalentPoints: normalizedProgression.unspentTalentPoints + spentTalentPoints,
    trumpCoins: normalizedProgression.trumpCoins - TRUMP_COIN_TALENT_RESET_COST,
  });

  return {
    ok: true as const,
    progression: nextProgression,
    talentRanks: {} as TalentRanks,
    refundedTalentPoints: spentTalentPoints,
  };
}

export function deriveTalentStats(talentRanks: TalentRanks): DerivedTalentStats {
  const vitalCoreI = getTalentRank(talentRanks, 'vital_core_i');
  const vitalCoreII = getTalentRank(talentRanks, 'vital_core_ii');
  const runner = getTalentRank(talentRanks, 'runners_instinct');
  const airStep = getTalentRank(talentRanks, 'air_step');
  const springHeels = getTalentRank(talentRanks, 'spring_heels');
  const rapidI = getTalentRank(talentRanks, 'rapid_trigger_i');
  const rapidII = getTalentRank(talentRanks, 'rapid_trigger_ii');
  const sharpsight = getTalentRank(talentRanks, 'sharpsight');
  const ammoSurge = getTalentRank(talentRanks, 'ammo_surge');
  const critFocus = getTalentRank(talentRanks, 'crit_focus');
  const guardianShell = getTalentRank(talentRanks, 'guardian_shell');
  const emberShot = getTalentRank(talentRanks, 'ember_shot');
  const frostBolt = getTalentRank(talentRanks, 'frost_bolt');
  const timeBubble = getTalentRank(talentRanks, 'time_bubble');
  const overchargeNova = getTalentRank(talentRanks, 'overcharge_nova');
  const kineticSlip = getTalentRank(talentRanks, 'kinetic_slip');

  const unlockedAbilities: AbilityId[] = [];
  for (const definition of TALENT_DEFINITIONS) {
    if (definition.grantsAbilityId && getTalentRank(talentRanks, definition.id) > 0) {
      unlockedAbilities.push(definition.grantsAbilityId);
    }
  }

  return {
    maxHealthBonus: vitalCoreI * 15 + vitalCoreII * 20,
    moveSpeedMultiplier: 1 + runner * 0.1,
    extraJumps: 1 + airStep,
    jumpForceMultiplier: 1 + springHeels * 0.15,
    talentFireRateMultiplier: 1 + rapidI * 0.1 + rapidII * 0.15,
    projectileSpeedMultiplier: 1 + sharpsight * 0.2,
    critChance: critFocus > 0 ? 0.1 : 0,
    cooldownRecoveryMultiplier: 1 + ammoSurge * 0.2,
    lifestealOnHit: getTalentRank(talentRanks, 'vampiric_rounds') > 0 ? 2 : 0,
    berserkFireRateMultiplier: getTalentRank(talentRanks, 'berserk_loop') > 0 ? 1.18 : 1,
    berserkThreshold: 0.35,
    dashCooldownMultiplier: kineticSlip > 0 ? 0.72 : 1,
    dashStrikeMultiplier: kineticSlip > 0 ? 1.5 : 1,
    unlockedAbilities,
    hasChainSpark: getTalentRank(talentRanks, 'chain_spark') > 0,
    phoenixPactReady: getTalentRank(talentRanks, 'phoenix_pact') > 0,
  };
}
