import { Server, Socket } from 'socket.io';
import { GameRoom } from './GameRoom';
import type { SessionMode } from '../shared/session';
import type { LevelAuthoring, LevelTheme } from '../shared/levelAuthoring';
import { listEditorLevels } from './levelAuthoringStore';

type SessionEntry = {
  mode: SessionMode;
  room: GameRoom;
  createdAt: number;
  lastActiveAt: number;
  emptySince: number | null;
};

export type SessionSummary = {
  roomCode: string;
  mode: SessionMode;
  playerCount: number;
  capacity: number;
  levelId: string;
  levelLabel: string;
  theme: LevelTheme;
  operationTitle: string;
  levelAuthoring: LevelAuthoring;
};

export type SessionRuntimeStats = {
  totalSessions: number;
  occupiedSessions: number;
  activePlayers: number;
  draining: boolean;
  rooms: Array<{
    roomCode: string;
    mode: SessionMode;
    playerCount: number;
    capacity: number;
    levelId: string;
    levelLabel: string;
    theme: LevelTheme;
    operationTitle: string;
    ageMs: number;
    lastBroadcastAgeMs: number | null;
    lastInputAgeByPlayerMs: Record<string, number | null>;
    authLookupLatencyByPlayerMs: Record<string, number | null>;
    reconnectCount: number;
    draining: boolean;
    drainReason: string | null;
  }>;
};

const ONLINE_ROOM_CODE_LENGTH = 5;
const SOLO_ROOM_CODE_PATTERN = /^SOLO-[A-Z0-9]{6}$/;
const ONLINE_ROOM_CODE_PATTERN = /^[A-Z0-9]{5}$/;
const EMPTY_SESSION_TTL_MS = 2 * 60 * 1000;

export class GameSessionManager {
  private readonly io: Server;
  private readonly sessions = new Map<string, SessionEntry>();
  private drainState: { active: boolean; reason: string | null } = { active: false, reason: null };

  constructor(io: Server) {
    this.io = io;
  }

  public createSession(mode: SessionMode, levelId: string = '1') {
    if (this.drainState.active) {
      return null;
    }

    const roomCode = this.generateRoomCode(mode);
    const room = new GameRoom(this.io, roomCode, mode, levelId);
    const now = Date.now();
    room.start();
    this.sessions.set(roomCode, {
      mode,
      room,
      createdAt: now,
      lastActiveAt: now,
      emptySince: now,
    });
    return this.getSessionSummary(roomCode);
  }

  public getSessionSummary(roomCode: string): SessionSummary | null {
    const normalizedCode = this.normalizeRoomCode(roomCode);
    const session = this.sessions.get(normalizedCode);
    if (!session) {
      return null;
    }

    session.lastActiveAt = Date.now();
    if (session.room.getPlayerCount() > 0) {
      session.emptySince = null;
    }

    return {
      roomCode: normalizedCode,
      mode: session.mode,
      playerCount: session.room.getPlayerCount(),
      capacity: session.room.getCapacity(),
      levelId: session.room.getLevelId(),
      levelLabel: session.room.getLevelLabel(),
      theme: session.room.getCurrentTheme(),
      operationTitle: session.room.getCurrentOperationTitle(),
      levelAuthoring: session.room.getLevelAuthoringSnapshot(),
    };
  }

  public async attachSocket(socket: Socket, roomCode: string) {
    if (this.drainState.active) {
      return 'A server update is draining active rooms right now. Please try again shortly.';
    }

    const normalizedCode = this.normalizeRoomCode(roomCode);
    if (!this.isValidRoomCode(normalizedCode)) {
      return 'That room code is not valid.';
    }

    const session = this.sessions.get(normalizedCode);
    if (!session) {
      return 'That room code does not exist.';
    }

    session.lastActiveAt = Date.now();
    session.emptySince = null;

    return session.room.addPlayer(socket);
  }

  public hasLevel(levelId: string) {
    return listEditorLevels().some((entry) => entry.id === levelId);
  }

  public pruneEmptySessions() {
    const now = Date.now();
    for (const [roomCode, session] of this.sessions.entries()) {
      if (session.room.getPlayerCount() > 0) {
        session.emptySince = null;
        continue;
      }

      session.emptySince ??= now;
    }
  }

  public pruneExpiredSessions() {
    const now = Date.now();
    this.pruneEmptySessions();

    for (const [roomCode, session] of this.sessions.entries()) {
      if (session.room.getPlayerCount() > 0 || session.emptySince === null) {
        continue;
      }

      if (now - session.emptySince < EMPTY_SESSION_TTL_MS) {
        continue;
      }

      session.room.stop();
      this.sessions.delete(roomCode);
    }
  }

  public getRuntimeStats(): SessionRuntimeStats {
    let occupiedSessions = 0;
    let activePlayers = 0;
    const now = Date.now();
    const rooms = [];

    for (const [roomCode, session] of this.sessions.entries()) {
      const playerCount = session.room.getPlayerCount();
      activePlayers += playerCount;
      if (playerCount > 0) {
        occupiedSessions += 1;
      }

      const diagnostics = session.room.getRuntimeDiagnostics(now);
      rooms.push({
        roomCode,
        mode: session.mode,
        playerCount,
        capacity: session.room.getCapacity(),
        levelId: diagnostics.levelId,
        levelLabel: diagnostics.levelLabel,
        theme: diagnostics.theme,
        operationTitle: diagnostics.operationTitle,
        ageMs: diagnostics.ageMs,
        lastBroadcastAgeMs: diagnostics.lastBroadcastAgeMs,
        lastInputAgeByPlayerMs: diagnostics.lastInputAgeByPlayerMs,
        authLookupLatencyByPlayerMs: diagnostics.authLookupLatencyByPlayerMs,
        reconnectCount: diagnostics.reconnectCount,
        draining: diagnostics.draining,
        drainReason: diagnostics.drainReason,
      });
    }

    return {
      totalSessions: this.sessions.size,
      occupiedSessions,
      activePlayers,
      draining: this.drainState.active,
      rooms,
    };
  }

  public beginDrain(reason: string = 'deploy') {
    this.drainState = { active: true, reason };
    for (const session of this.sessions.values()) {
      session.room.beginDrain(reason);
    }
  }

  public isDraining() {
    return this.drainState.active;
  }

  public hasActivePlayers() {
    return Array.from(this.sessions.values()).some((session) => session.room.getPlayerCount() > 0);
  }

  private generateRoomCode(mode: SessionMode) {
    if (mode === 'single') {
      let roomCode = '';
      do {
        roomCode = `SOLO-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      } while (this.sessions.has(roomCode));
      return roomCode;
    }

    let roomCode = '';
    do {
      roomCode = Math.random().toString(36).slice(2, 2 + ONLINE_ROOM_CODE_LENGTH).toUpperCase();
    } while (this.sessions.has(roomCode));
    return roomCode;
  }

  private normalizeRoomCode(roomCode: string) {
    return roomCode.trim().toUpperCase();
  }

  private isValidRoomCode(roomCode: string) {
    return SOLO_ROOM_CODE_PATTERN.test(roomCode) || ONLINE_ROOM_CODE_PATTERN.test(roomCode);
  }
}
