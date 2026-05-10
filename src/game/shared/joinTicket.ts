export type JoinTicketPayload = {
  roomCode: string;
  authUserId?: string;
  displayName?: string;
  issuedAtMs: number;
  expiresAtMs: number;
};
