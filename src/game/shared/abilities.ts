export const PLAYER_ABILITY_LOADOUT_STORAGE_KEY = 'iranrunner-player-ability-loadout';
export const PLAYER_ABILITY_LOADOUT_UPDATED_EVENT = 'iranrunner-player-ability-loadout-updated';
export const PLAYER_UI_PREFERENCES_STORAGE_KEY = 'iranrunner-player-ui-preferences';
export const PLAYER_UI_PREFERENCES_UPDATED_EVENT = 'iranrunner-player-ui-preferences-updated';

export type AbilityId =
  | 'guardian_shell'
  | 'ember_shot'
  | 'frost_bolt'
  | 'time_bubble'
  | 'overcharge_nova';

export type AbilityBarPosition = 'top' | 'bottom';
export type AbilityKeybind =
  | 'Digit1'
  | 'Digit2'
  | 'Digit3'
  | 'Digit4'
  | 'Digit5'
  | 'Digit6';

export type AbilitySlot = {
  slotIndex: number;
  abilityId: AbilityId | null;
  keybind: AbilityKeybind;
  isEnabled: boolean;
};

export type PlayerAbilityLoadout = {
  unlockedAbilities: AbilityId[];
  equippedAbilities: AbilitySlot[];
};

export type PlayerUiPreferences = {
  abilityBarPosition: AbilityBarPosition;
  visibleSlotCount: number;
  compactMode: boolean;
};

export type AbilityRuntimeState = {
  cooldownRemaining: number;
  cooldownSeconds: number;
  unlocked: boolean;
  equipped: boolean;
  rank: number;
  activeSecondsRemaining: number;
};

export type AbilityDefinition = {
  id: AbilityId;
  name: string;
  description: string;
  cooldownSeconds: number;
  iconPath: string;
  keyArtPath?: string;
};

const DEFAULT_VISIBLE_SLOT_COUNT = 4;
export const MIN_VISIBLE_ABILITY_SLOTS = 3;
export const MAX_VISIBLE_ABILITY_SLOTS = 6;
export const DEFAULT_ABILITY_KEYBINDS: AbilityKeybind[] = [
  'Digit1',
  'Digit2',
  'Digit3',
  'Digit4',
  'Digit5',
  'Digit6',
] as const;

export const ABILITY_DEFINITIONS: Record<AbilityId, AbilityDefinition> = {
  guardian_shell: {
    id: 'guardian_shell',
    name: 'Guardian Shell',
    description: 'Deploy a temporary shield bubble that absorbs incoming damage.',
    cooldownSeconds: 16,
    iconPath: '/abilities/icons/guardian_shell.png',
    keyArtPath: '/abilities/guardian_shell/shield-pulse.png',
  },
  ember_shot: {
    id: 'ember_shot',
    name: 'Ember Shot',
    description: 'Temporarily imbue fired projectiles with burning damage.',
    cooldownSeconds: 14,
    iconPath: '/abilities/icons/ember_shot.png',
    keyArtPath: '/abilities/ember_shot/ember-projectile.png',
  },
  frost_bolt: {
    id: 'frost_bolt',
    name: 'Frost Bolt',
    description: 'Temporarily imbue fired projectiles with a chilling slow.',
    cooldownSeconds: 14,
    iconPath: '/abilities/icons/frost_bolt.png',
    keyArtPath: '/abilities/frost_bolt/frost-bolt.png',
  },
  time_bubble: {
    id: 'time_bubble',
    name: 'Time Bubble',
    description: 'Wrap yourself in a slowing field that drags nearby enemies down.',
    cooldownSeconds: 22,
    iconPath: '/abilities/icons/time_bubble.png',
    keyArtPath: '/abilities/time_bubble/time-bubble.png',
  },
  overcharge_nova: {
    id: 'overcharge_nova',
    name: 'Overcharge Nova',
    description: 'Release a radial pulse that damages enemies and disrupts rockets.',
    cooldownSeconds: 24,
    iconPath: '/abilities/icons/overcharge_nova.png',
    keyArtPath: '/abilities/overcharge_nova/overcharge-nova.png',
  },
};

export const DEFAULT_PLAYER_UI_PREFERENCES: PlayerUiPreferences = {
  abilityBarPosition: 'bottom',
  visibleSlotCount: DEFAULT_VISIBLE_SLOT_COUNT,
  compactMode: false,
};

export const DEFAULT_PLAYER_ABILITY_LOADOUT: PlayerAbilityLoadout = {
  unlockedAbilities: [],
  equippedAbilities: DEFAULT_ABILITY_KEYBINDS.map((keybind, slotIndex) => ({
    slotIndex,
    abilityId: null,
    keybind,
    isEnabled: slotIndex < DEFAULT_VISIBLE_SLOT_COUNT,
  })),
};

function getStorage() {
  return typeof window !== 'undefined' ? window.localStorage : null;
}

function sanitizeAbilityId(value: unknown): AbilityId | null {
  return typeof value === 'string' && value in ABILITY_DEFINITIONS
    ? value as AbilityId
    : null;
}

function sanitizeKeybind(value: unknown, fallback: AbilityKeybind): AbilityKeybind {
  return typeof value === 'string' && DEFAULT_ABILITY_KEYBINDS.includes(value as AbilityKeybind)
    ? value as AbilityKeybind
    : fallback;
}

export function sanitizeUiPreferences(value: unknown): PlayerUiPreferences {
  const candidate = value && typeof value === 'object' ? value as Partial<PlayerUiPreferences> : {};
  return {
    abilityBarPosition: candidate.abilityBarPosition === 'top' ? 'top' : 'bottom',
    visibleSlotCount: Math.max(
      MIN_VISIBLE_ABILITY_SLOTS,
      Math.min(MAX_VISIBLE_ABILITY_SLOTS, Math.floor(candidate.visibleSlotCount ?? DEFAULT_VISIBLE_SLOT_COUNT)),
    ),
    compactMode: candidate.compactMode === true,
  };
}

export function sanitizeAbilityLoadout(value: unknown): PlayerAbilityLoadout {
  const candidate = value && typeof value === 'object' ? value as Partial<PlayerAbilityLoadout> : {};
  const unlockedSet = new Set(
    Array.isArray(candidate.unlockedAbilities)
      ? candidate.unlockedAbilities.map(sanitizeAbilityId).filter((ability): ability is AbilityId => Boolean(ability))
      : [],
  );

  const equippedAbilities = DEFAULT_ABILITY_KEYBINDS.map((defaultKeybind, slotIndex) => {
    const slotCandidate = Array.isArray(candidate.equippedAbilities)
      ? candidate.equippedAbilities.find((slot) => slot && typeof slot === 'object' && (slot as Partial<AbilitySlot>).slotIndex === slotIndex)
      : null;
    const rawAbilityId = slotCandidate && typeof slotCandidate === 'object'
      ? sanitizeAbilityId((slotCandidate as Partial<AbilitySlot>).abilityId)
      : null;
    const abilityId = rawAbilityId && unlockedSet.has(rawAbilityId) ? rawAbilityId : null;

    return {
      slotIndex,
      abilityId,
      keybind: sanitizeKeybind(slotCandidate && typeof slotCandidate === 'object' ? (slotCandidate as Partial<AbilitySlot>).keybind : null, defaultKeybind),
      isEnabled: slotCandidate && typeof slotCandidate === 'object'
        ? (slotCandidate as Partial<AbilitySlot>).isEnabled !== false
        : slotIndex < DEFAULT_VISIBLE_SLOT_COUNT,
    };
  });

  return {
    unlockedAbilities: Array.from(unlockedSet),
    equippedAbilities,
  };
}

export function syncUnlockedAbilities(
  loadout: PlayerAbilityLoadout,
  unlockedAbilities: AbilityId[],
) {
  return sanitizeAbilityLoadout({
    ...loadout,
    unlockedAbilities,
    equippedAbilities: loadout.equippedAbilities.map((slot) => ({
      ...slot,
      abilityId: slot.abilityId && unlockedAbilities.includes(slot.abilityId) ? slot.abilityId : null,
    })),
  });
}

export function readPlayerAbilityLoadout(storage?: Pick<Storage, 'getItem'> | null) {
  const safeStorage = storage ?? getStorage();
  if (!safeStorage) {
    return { ...DEFAULT_PLAYER_ABILITY_LOADOUT };
  }

  try {
    const rawValue = safeStorage.getItem(PLAYER_ABILITY_LOADOUT_STORAGE_KEY);
    if (!rawValue) {
      return { ...DEFAULT_PLAYER_ABILITY_LOADOUT };
    }

    return sanitizeAbilityLoadout(JSON.parse(rawValue));
  } catch {
    return { ...DEFAULT_PLAYER_ABILITY_LOADOUT };
  }
}

export function persistPlayerAbilityLoadout(
  loadout: PlayerAbilityLoadout,
  storage?: Pick<Storage, 'setItem'> | null,
) {
  const normalized = sanitizeAbilityLoadout(loadout);
  const safeStorage = storage ?? getStorage();

  if (safeStorage) {
    safeStorage.setItem(PLAYER_ABILITY_LOADOUT_STORAGE_KEY, JSON.stringify(normalized));
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PLAYER_ABILITY_LOADOUT_UPDATED_EVENT, { detail: normalized }));
  }

  return normalized;
}

export function readPlayerUiPreferences(storage?: Pick<Storage, 'getItem'> | null) {
  const safeStorage = storage ?? getStorage();
  if (!safeStorage) {
    return { ...DEFAULT_PLAYER_UI_PREFERENCES };
  }

  try {
    const rawValue = safeStorage.getItem(PLAYER_UI_PREFERENCES_STORAGE_KEY);
    if (!rawValue) {
      return { ...DEFAULT_PLAYER_UI_PREFERENCES };
    }

    return sanitizeUiPreferences(JSON.parse(rawValue));
  } catch {
    return { ...DEFAULT_PLAYER_UI_PREFERENCES };
  }
}

export function persistPlayerUiPreferences(
  preferences: PlayerUiPreferences,
  storage?: Pick<Storage, 'setItem'> | null,
) {
  const normalized = sanitizeUiPreferences(preferences);
  const safeStorage = storage ?? getStorage();

  if (safeStorage) {
    safeStorage.setItem(PLAYER_UI_PREFERENCES_STORAGE_KEY, JSON.stringify(normalized));
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PLAYER_UI_PREFERENCES_UPDATED_EVENT, { detail: normalized }));
  }

  return normalized;
}
