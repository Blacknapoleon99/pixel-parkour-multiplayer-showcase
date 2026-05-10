import type { LevelAuthoring, LevelTheme } from './levelAuthoring';

export type SessionMode = 'single' | 'online';
export type SessionTransport = 'local' | 'socket';

export type SessionInfo = {
  roomCode: string;
  mode: SessionMode;
  transport: SessionTransport;
  isHost?: boolean;
  displayName?: string;
  authUserId?: string;
  authEmail?: string;
  authToken?: string;
  joinTicket?: string;
  playerId?: string;
  soloRunToken?: string;
  soloRunTokenExpiresAtMs?: number;
  allowLeaderboardSubmission?: boolean;
  levelId?: string;
  levelLabel?: string;
  theme?: LevelTheme;
  operationTitle?: string;
  playLevelIntroOnStart?: boolean;
  levelAuthoring: LevelAuthoring;
};

export function isLocalSession(session: SessionInfo) {
  return session.transport === 'local';
}

export function isSocketSession(session: SessionInfo) {
  return session.transport === 'socket';
}
