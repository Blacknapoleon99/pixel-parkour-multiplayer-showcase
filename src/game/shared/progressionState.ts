import type {
  AbilityId,
  AbilityRuntimeState,
  PlayerAbilityLoadout,
  PlayerUiPreferences,
} from './abilities';
import type { CampaignProgress } from './progression';
import type { PlayerProgression } from './playerProgression';
import type { TalentRanks } from './talents';

export type PlayerAbilityRuntimeState = Partial<Record<AbilityId, AbilityRuntimeState>>;

export type PlayerProgressionState = {
  progression: PlayerProgression;
  talentRanks: TalentRanks;
  abilityLoadout: PlayerAbilityLoadout;
  uiPreferences: PlayerUiPreferences;
  abilityRuntime: PlayerAbilityRuntimeState;
  campaignProgress: CampaignProgress;
};
