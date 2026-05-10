import { createClient } from '@supabase/supabase-js';
import {
  DEFAULT_PLAYER_ABILITY_LOADOUT,
  DEFAULT_PLAYER_UI_PREFERENCES,
  persistPlayerAbilityLoadout,
  persistPlayerUiPreferences,
  sanitizeAbilityLoadout,
  sanitizeUiPreferences,
  syncUnlockedAbilities,
  type PlayerAbilityLoadout,
  type PlayerUiPreferences,
} from '../shared/abilities';
import {
  DEFAULT_PLAYER_PROGRESSION,
  persistPlayerProgression,
  sanitizePlayerProgression,
  type PlayerProgression,
} from '../shared/playerProgression';
import {
  deriveTalentStats,
  persistTalentRanks,
  sanitizeTalentRanks,
  type TalentRanks,
} from '../shared/talents';
import {
  persistCampaignProgress,
  sanitizeCampaignProgress,
  type CampaignProgress,
} from '../shared/progression';

type ProgressionRow = {
  user_id: string;
  level: number;
  current_xp: number;
  total_xp: number;
  unspent_talent_points: number;
  trump_coin_count: number;
};

type TalentRow = {
  talent_id: string;
  rank: number;
};

type AbilityLoadoutRow = {
  slot_index: number;
  ability_id: string | null;
  keybind: string;
  is_enabled: boolean;
};

type UiPreferencesRow = {
  ability_bar_position: string;
  visible_slot_count: number;
  compact_mode: boolean;
};

type CampaignProgressRow = {
  unlocked_level_ids: string[];
  completed_level_ids: string[];
};

export type PersistedPlayerState = {
  progression: PlayerProgression;
  talentRanks: TalentRanks;
  abilityLoadout: PlayerAbilityLoadout;
  uiPreferences: PlayerUiPreferences;
  campaignProgress: CampaignProgress;
};

const DEFAULT_PERSISTED_PLAYER_STATE: PersistedPlayerState = {
  progression: { ...DEFAULT_PLAYER_PROGRESSION },
  talentRanks: {},
  abilityLoadout: { ...DEFAULT_PLAYER_ABILITY_LOADOUT },
  uiPreferences: { ...DEFAULT_PLAYER_UI_PREFERENCES },
  campaignProgress: {
    unlockedLevelIds: ['1'],
    completedLevelIds: [],
  },
};

function getAdminClient() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return null;
  }

  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export class PlayerProgressionRepository {
  public isConfigured() {
    return Boolean(getAdminClient());
  }

  public async loadPlayerState(userId?: string | null): Promise<PersistedPlayerState> {
    if (!userId) {
      return {
        progression: persistPlayerProgression(DEFAULT_PLAYER_PROGRESSION),
        talentRanks: persistTalentRanks({}),
        abilityLoadout: persistPlayerAbilityLoadout(DEFAULT_PLAYER_ABILITY_LOADOUT),
        uiPreferences: persistPlayerUiPreferences(DEFAULT_PLAYER_UI_PREFERENCES),
        campaignProgress: persistCampaignProgress(DEFAULT_PERSISTED_PLAYER_STATE.campaignProgress),
      };
    }

    const client = getAdminClient();
    if (!client) {
      return { ...DEFAULT_PERSISTED_PLAYER_STATE };
    }

    await client.from('player_progression').upsert({
      user_id: userId,
      level: DEFAULT_PLAYER_PROGRESSION.level,
      current_xp: DEFAULT_PLAYER_PROGRESSION.currentXp,
      total_xp: DEFAULT_PLAYER_PROGRESSION.totalXpEarned,
      unspent_talent_points: DEFAULT_PLAYER_PROGRESSION.unspentTalentPoints,
      trump_coin_count: DEFAULT_PLAYER_PROGRESSION.trumpCoins,
    }, { onConflict: 'user_id', ignoreDuplicates: true });

    await client.from('player_ui_preferences').upsert({
      user_id: userId,
      ability_bar_position: DEFAULT_PLAYER_UI_PREFERENCES.abilityBarPosition,
      visible_slot_count: DEFAULT_PLAYER_UI_PREFERENCES.visibleSlotCount,
      compact_mode: DEFAULT_PLAYER_UI_PREFERENCES.compactMode,
    }, { onConflict: 'user_id', ignoreDuplicates: true });

    await client.from('campaign_progress').upsert({
      user_id: userId,
      unlocked_level_ids: ['1'],
      completed_level_ids: [],
    }, { onConflict: 'user_id', ignoreDuplicates: true });

    const [progressionResult, talentsResult, loadoutResult, preferencesResult, campaignResult] = await Promise.all([
      client.from('player_progression').select('user_id,level,current_xp,total_xp,unspent_talent_points,trump_coin_count').eq('user_id', userId).single<ProgressionRow>(),
      client.from('player_talents').select('talent_id,rank').eq('user_id', userId).returns<TalentRow[]>(),
      client.from('player_ability_loadout').select('slot_index,ability_id,keybind,is_enabled').eq('user_id', userId).returns<AbilityLoadoutRow[]>(),
      client.from('player_ui_preferences').select('ability_bar_position,visible_slot_count,compact_mode').eq('user_id', userId).single<UiPreferencesRow>(),
      client.from('campaign_progress').select('unlocked_level_ids,completed_level_ids').eq('user_id', userId).single<CampaignProgressRow>(),
    ]);

    const progression = sanitizePlayerProgression({
      level: progressionResult.data?.level,
      currentXp: progressionResult.data?.current_xp,
      totalXpEarned: progressionResult.data?.total_xp,
      unspentTalentPoints: progressionResult.data?.unspent_talent_points,
      trumpCoins: progressionResult.data?.trump_coin_count,
    });
    const talentRanks = sanitizeTalentRanks(
      Object.fromEntries((talentsResult.data ?? []).map((row) => [row.talent_id, row.rank])),
    );
    const unlockedAbilities = deriveTalentStats(talentRanks).unlockedAbilities;
    const abilityLoadout = syncUnlockedAbilities(sanitizeAbilityLoadout({
      unlockedAbilities,
      equippedAbilities: (loadoutResult.data ?? []).map((row) => ({
        slotIndex: row.slot_index,
        abilityId: row.ability_id,
        keybind: row.keybind,
        isEnabled: row.is_enabled,
      })),
    }), unlockedAbilities);
    const uiPreferences = sanitizeUiPreferences({
      abilityBarPosition: preferencesResult.data?.ability_bar_position,
      visibleSlotCount: preferencesResult.data?.visible_slot_count,
      compactMode: preferencesResult.data?.compact_mode,
    });
    const campaignProgress = sanitizeCampaignProgress({
      unlockedLevelIds: campaignResult.data?.unlocked_level_ids,
      completedLevelIds: campaignResult.data?.completed_level_ids,
    });

    return {
      progression,
      talentRanks,
      abilityLoadout,
      uiPreferences,
      campaignProgress,
    };
  }

  public async savePlayerState(userId: string | null | undefined, state: PersistedPlayerState) {
    if (!userId) {
      return;
    }

    const client = getAdminClient();
    if (!client) {
      return;
    }

    const progression = sanitizePlayerProgression(state.progression);
    const talentRanks = sanitizeTalentRanks(state.talentRanks);
    const abilityLoadout = syncUnlockedAbilities(sanitizeAbilityLoadout(state.abilityLoadout), deriveTalentStats(talentRanks).unlockedAbilities);
    const uiPreferences = sanitizeUiPreferences(state.uiPreferences);

    await this.saveProgression(userId, progression);
    await this.saveUiPreferences(userId, uiPreferences);
    await this.saveCampaignProgress(userId, sanitizeCampaignProgress(state.campaignProgress));
    await this.saveTalentRanks(userId, talentRanks);
    await this.saveAbilityLoadout(userId, abilityLoadout, talentRanks);
  }

  public async saveProgression(userId: string | null | undefined, progression: PlayerProgression) {
    if (!userId) {
      return;
    }

    const client = getAdminClient();
    if (!client) {
      return;
    }

    const nextProgression = sanitizePlayerProgression(progression);
    await client.from('player_progression').upsert({
      user_id: userId,
      level: nextProgression.level,
      current_xp: nextProgression.currentXp,
      total_xp: nextProgression.totalXpEarned,
      unspent_talent_points: nextProgression.unspentTalentPoints,
      trump_coin_count: nextProgression.trumpCoins,
    }, { onConflict: 'user_id' });
  }

  public async saveTalentRanks(userId: string | null | undefined, talentRanks: TalentRanks) {
    if (!userId) {
      return;
    }

    const client = getAdminClient();
    if (!client) {
      return;
    }

    const nextTalentRanks = sanitizeTalentRanks(talentRanks);
    await client.from('player_talents').delete().eq('user_id', userId);
    const talentRows = Object.entries(nextTalentRanks).map(([talentId, rank]) => ({
      user_id: userId,
      talent_id: talentId,
      rank,
    }));
    if (talentRows.length > 0) {
      await client.from('player_talents').insert(talentRows);
    }
  }

  public async saveAbilityLoadout(
    userId: string | null | undefined,
    loadout: PlayerAbilityLoadout,
    talentRanks: TalentRanks = {},
  ) {
    if (!userId) {
      return;
    }

    const client = getAdminClient();
    if (!client) {
      return;
    }

    const unlockedAbilities = deriveTalentStats(sanitizeTalentRanks(talentRanks)).unlockedAbilities;
    const nextLoadout = syncUnlockedAbilities(sanitizeAbilityLoadout(loadout), unlockedAbilities);

    await client.from('player_ability_loadout').delete().eq('user_id', userId);
    const slotRows = nextLoadout.equippedAbilities.map((slot) => ({
      user_id: userId,
      slot_index: slot.slotIndex,
      ability_id: slot.abilityId,
      keybind: slot.keybind,
      is_enabled: slot.isEnabled,
    }));
    if (slotRows.length > 0) {
      await client.from('player_ability_loadout').insert(slotRows);
    }
  }

  public async saveUiPreferences(userId: string | null | undefined, uiPreferences: PlayerUiPreferences) {
    if (!userId) {
      return;
    }

    const client = getAdminClient();
    if (!client) {
      return;
    }

    const nextPreferences = sanitizeUiPreferences(uiPreferences);
    await client.from('player_ui_preferences').upsert({
      user_id: userId,
      ability_bar_position: nextPreferences.abilityBarPosition,
      visible_slot_count: nextPreferences.visibleSlotCount,
      compact_mode: nextPreferences.compactMode,
    }, { onConflict: 'user_id' });
  }

  public async saveCampaignProgress(userId: string | null | undefined, campaignProgress: CampaignProgress) {
    if (!userId) {
      return;
    }

    const client = getAdminClient();
    if (!client) {
      return;
    }

    const nextCampaignProgress = sanitizeCampaignProgress(campaignProgress);
    await client.from('campaign_progress').upsert({
      user_id: userId,
      unlocked_level_ids: nextCampaignProgress.unlockedLevelIds,
      completed_level_ids: nextCampaignProgress.completedLevelIds,
    }, { onConflict: 'user_id' });
  }
}
