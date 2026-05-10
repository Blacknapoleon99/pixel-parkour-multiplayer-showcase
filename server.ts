import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { createServer } from 'http';
import { Server, type Socket } from 'socket.io';
import path from 'path';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import dotenv from 'dotenv';
import { createClient, type User } from '@supabase/supabase-js';
import Stripe from 'stripe';
import compression from 'compression';
import helmet from 'helmet';
import { GameSessionManager } from './src/game/server/GameSessionManager';
import { canAccessCampaignLevel, sanitizeCampaignProgress, withCompletedLevel, withUnlockedLevel } from './src/game/shared/progression';
import type { SessionMode } from './src/game/shared/session';
import type { JoinTicketPayload } from './src/game/shared/joinTicket';
import { createEditorLevel, getEditorLevelAuthoring, getEditorLevelAuthoringPath, getLevel1Authoring, getLevel1AuthoringPath, listEditorLevels, saveEditorLevelAuthoring, saveLevel1Authoring } from './src/game/server/levelAuthoringStore';
import { cloneLevelAuthoring, type LevelAuthoring } from './src/game/shared/levelAuthoring';
import { getEditorLibraryResponse, saveCustomPrefab } from './src/game/server/editorLibraryStore';
import type { EditorPrefab, EditorUploadedAsset } from './src/editor/editorTypes';
import { getEditorUploadsDirectory, saveUploadedAsset } from './src/game/server/editorAssetStore';
import { signSoloRunToken, verifySoloRunToken } from './src/game/shared/soloRunToken';
import {
  canAccessGameplay,
  DEFAULT_SUPPORT_EMAIL,
  DONATION_MAX_USD,
  DONATION_MIN_USD,
  normalizeDonationAmount,
  ONE_TIME_ACCESS_PRICE_USD,
} from './src/game/shared/billing';
import { PlayerProgressionRepository } from './src/game/server/playerProgressionRepository';
import { isDebugAdminEmail } from './src/game/shared/debug';
import { syncUnlockedAbilities, type PlayerAbilityLoadout, type PlayerUiPreferences } from './src/game/shared/abilities';
import { resetTalents, TRUMP_COIN_TALENT_RESET_COST, type TalentRanks } from './src/game/shared/talents';
import {
  DEFAULT_PLAYER_PROGRESSION,
  PROGRESSION_CONFIG,
  TRUMP_COIN_TEST_PICKUP_AMOUNT,
  gainXp,
  sanitizePlayerProgression,
  type PlayerProgression,
} from './src/game/shared/playerProgression';
import { getLevelEnemyPlacements, LEVEL_1_MAP_INDEX } from './src/game/shared/map';

dotenv.config({ path: path.join(process.cwd(), '.env') });
dotenv.config({ path: path.join(process.cwd(), '.env.local') });

const DEFAULT_ALLOWED_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];
const SESSION_CREATE_WINDOW_MS = 60_000;
const SESSION_CREATE_LIMIT = 10;
const SESSION_LOOKUP_WINDOW_MS = 60_000;
const SESSION_LOOKUP_LIMIT = 45;
const SOCKET_CONNECT_WINDOW_MS = 60_000;
const SOCKET_CONNECT_LIMIT = 60;
const SESSION_CLEANUP_INTERVAL_MS = 30_000;
const JOIN_TICKET_TTL_MS = 60_000;
const SOLO_RUN_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const DRAIN_SHUTDOWN_GRACE_MS = 20_000;
const SOCKET_IO_MAX_HTTP_BUFFER_BYTES = 100_000;
const SERVER_KEEP_ALIVE_TIMEOUT_MS = 65_000;
const SERVER_HEADERS_TIMEOUT_MS = 66_000;
const SERVER_REQUEST_TIMEOUT_MS = 15_000;
const LIVE_LEADERBOARD_FETCH_LIMIT = 200;
const TEXT_ASSET_PATH_PATTERN = /\.(?:html|css|js|mjs|cjs|json|svg|txt|xml|map)$/i;
const MEDIA_ASSET_PATH_PATTERN = /\.(?:avif|gif|ico|jpe?g|js|json|mjs|mp3|mp4|ogg|png|svg|wav|webm|webp|woff2?)$/i;
const JOIN_TICKET_SECRET = process.env.JOIN_TICKET_SECRET || randomBytes(32).toString('hex');
const SOLO_RUN_SECRET = process.env.SOLO_RUN_SECRET || JOIN_TICKET_SECRET;
const consumedSoloRunIds = new Map<string, number>();

type AccessProfileRow = {
  id: string;
  email: string;
  display_name: string;
  access_tier: 'pending' | 'assistance' | 'paid' | 'supporter';
  billing_status: 'pending' | 'waived' | 'active';
  needs_financial_assistance: boolean;
  support_email: string | null;
  stripe_customer_id: string | null;
  donation_total_cents: number | null;
};

type LeaderboardEntryRow = {
  id: string;
  user_id: string;
  display_name: string;
  level_id: string;
  level_label: string;
  time_seconds: number;
  completed_at: string;
};

type ResolvedAuthenticatedAccessProfile = {
  user: User;
  profile: AccessProfileRow;
  emailConfirmed: boolean;
};

type SoloBootstrapResponse = {
  runToken: string;
  runTokenExpiresAtMs: number;
  allowLeaderboardSubmission: false;
  userId: string;
  email: string;
  displayName: string;
  accessTier: AccessProfileRow['access_tier'];
  billingStatus: AccessProfileRow['billing_status'];
  levelId: string;
  levelLabel: string;
  theme: LevelTheme;
  operationTitle: string;
  levelAuthoring: LevelAuthoring;
  campaignProgress: ReturnType<typeof sanitizeCampaignProgress>;
  progression: PlayerProgression;
  talentRanks: TalentRanks;
  abilityLoadout: PlayerAbilityLoadout;
  uiPreferences: PlayerUiPreferences;
};

type SoloCompleteRequestBody = {
  runToken?: string;
  levelId?: string;
  result?: 'cleared' | 'failed';
  elapsedSeconds?: number;
  progression?: PlayerProgression;
  uiPreferences?: PlayerUiPreferences;
  abilityLoadout?: PlayerAbilityLoadout;
};

const SOLO_CLEAR_XP_HEADROOM = 2000;
const SOLO_CLEAR_TRUMP_COIN_HEADROOM = 4;
const SOLO_CLEAR_TRUMP_COIN_VALIDATION_RATE = 0.05;

function getMaxSoloClearXpGain(levelId: string) {
  try {
    const levelAuthoring = levelId === '1' ? getLevel1Authoring() : getEditorLevelAuthoring(levelId);
    const authoredEnemies = getLevelEnemyPlacements(LEVEL_1_MAP_INDEX, undefined, levelAuthoring).length;
    return authoredEnemies * PROGRESSION_CONFIG.enemyKillXp
      + PROGRESSION_CONFIG.bossKillXp
      + PROGRESSION_CONFIG.levelClearXp
      + SOLO_CLEAR_XP_HEADROOM;
  } catch {
    return PROGRESSION_CONFIG.bossKillXp + PROGRESSION_CONFIG.levelClearXp + SOLO_CLEAR_XP_HEADROOM;
  }
}

function getMaxSoloClearTrumpCoinGain(levelId: string) {
  try {
    const levelAuthoring = levelId === '1' ? getLevel1Authoring() : getEditorLevelAuthoring(levelId);
    const authoredEnemies = getLevelEnemyPlacements(LEVEL_1_MAP_INDEX, undefined, levelAuthoring).length;
    const destructibleHazards = levelAuthoring.movingHazards.filter((hazard) => hazard.kind === 'iceTrap').length;
    const guaranteedPickupAllowance = levelId === '1' ? TRUMP_COIN_TEST_PICKUP_AMOUNT : 0;
    return Math.max(
      1,
      Math.ceil((authoredEnemies + destructibleHazards) * SOLO_CLEAR_TRUMP_COIN_VALIDATION_RATE)
        + SOLO_CLEAR_TRUMP_COIN_HEADROOM
        + guaranteedPickupAllowance,
    );
  } catch {
    return SOLO_CLEAR_TRUMP_COIN_HEADROOM + 1 + (levelId === '1' ? TRUMP_COIN_TEST_PICKUP_AMOUNT : 0);
  }
}

function isLoopbackAddress(value: string | undefined) {
  if (!value) {
    return false;
  }

  const normalized = value.replace('::ffff:', '').trim();
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === 'localhost';
}

function getTrustProxySetting(): boolean | number | string {
  const rawValue = String(process.env.TRUST_PROXY || '').trim().toLowerCase();
  if (!rawValue) {
    return process.env.NODE_ENV === 'production' ? 1 : false;
  }

  if (rawValue === 'false') {
    return false;
  }

  if (rawValue === 'true') {
    return 1;
  }

  const numericValue = Number(rawValue);
  if (Number.isInteger(numericValue) && numericValue >= 0) {
    return numericValue;
  }

  return rawValue;
}

function readHeaderValue(value: string | string[] | undefined) {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

function extractForwardedIp(value: string | undefined) {
  if (!value) {
    return undefined;
  }

  const candidate = value
    .split(',')
    .map((entry) => entry.trim())
    .find(Boolean);

  if (!candidate) {
    return undefined;
  }

  return candidate.replace(/^\[|\]$/g, '');
}

function getClientIp(req: Request) {
  const cfConnectingIp = readHeaderValue(req.headers['cf-connecting-ip']);
  const forwardedFor = readHeaderValue(req.headers['x-forwarded-for']);
  return extractForwardedIp(cfConnectingIp)
    || extractForwardedIp(forwardedFor)
    || (typeof req.ip === 'string' && req.ip.trim())
    || req.socket.remoteAddress
    || 'unknown';
}

function getSocketClientIp(socket: Socket) {
  const cfConnectingIp = readHeaderValue(socket.handshake.headers['cf-connecting-ip']);
  const forwardedFor = readHeaderValue(socket.handshake.headers['x-forwarded-for']);
  return extractForwardedIp(cfConnectingIp)
    || extractForwardedIp(forwardedFor)
    || socket.handshake.address
    || socket.conn.remoteAddress
    || 'unknown';
}

function canUseLocalEditor(req: Request) {
  const host = String(req.headers.host || '').split(':')[0];
  return isLoopbackAddress(host) || isLoopbackAddress(getClientIp(req));
}

function shouldCompressResponse(req: Request, res: Response) {
  if (!compression.filter(req, res)) {
    return false;
  }

  return req.path === '/'
    || req.path.startsWith('/api/')
    || TEXT_ASSET_PATH_PATTERN.test(req.path);
}

function setStaticAssetCacheHeaders(res: Response, filePath: string, distPath: string) {
  const normalizedPath = filePath.replace(/\\/g, '/');
  const normalizedDistPath = distPath.replace(/\\/g, '/');

  if (normalizedPath.endsWith('/index.html')) {
    res.setHeader('Cache-Control', 'no-cache');
    return;
  }

  if (normalizedPath.startsWith(`${normalizedDistPath}/assets/`)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return;
  }

  if (MEDIA_ASSET_PATH_PATTERN.test(normalizedPath)) {
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    return;
  }

  res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
}

function encodeBase64Url(value: string) {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function decodeBase64Url(value: string) {
  return Buffer.from(value, 'base64url').toString('utf8');
}

function signJoinTicketPayload(payload: JoinTicketPayload) {
  const encodedPayload = encodeBase64Url(JSON.stringify(payload));
  const signature = createHmac('sha256', JOIN_TICKET_SECRET).update(encodedPayload).digest('base64url');
  return `${encodedPayload}.${signature}`;
}

function verifyJoinTicket(ticket: string | undefined, expectedRoomCode: string) {
  if (!ticket) {
    return null;
  }

  const [encodedPayload, signature] = ticket.split('.');
  if (!encodedPayload || !signature) {
    return null;
  }

  const expectedSignature = createHmac('sha256', JOIN_TICKET_SECRET).update(encodedPayload).digest('base64url');
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);
  if (
    signatureBuffer.length !== expectedBuffer.length
    || !timingSafeEqual(signatureBuffer, expectedBuffer)
  ) {
    return null;
  }

  try {
    const payload = JSON.parse(decodeBase64Url(encodedPayload)) as JoinTicketPayload;
    if (payload.roomCode !== expectedRoomCode) {
      return null;
    }
    if (payload.expiresAtMs < Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function issueJoinTicket(roomCode: string, authUserId?: string, displayName?: string) {
  const now = Date.now();
  return signJoinTicketPayload({
    roomCode,
    authUserId,
    displayName,
    issuedAtMs: now,
    expiresAtMs: now + JOIN_TICKET_TTL_MS,
  });
}

function issueSoloRunToken(input: {
  userId: string;
  levelId: string;
}) {
  const now = Date.now();
  return {
    runToken: signSoloRunToken({
      runId: randomBytes(16).toString('hex'),
      userId: input.userId,
      levelId: input.levelId,
      issuedAtMs: now,
      expiresAtMs: now + SOLO_RUN_TOKEN_TTL_MS,
    }, SOLO_RUN_SECRET),
    runTokenExpiresAtMs: now + SOLO_RUN_TOKEN_TTL_MS,
  };
}

function pruneConsumedSoloRunIds() {
  const now = Date.now();
  for (const [runId, expiresAtMs] of consumedSoloRunIds.entries()) {
    if (expiresAtMs > now) {
      continue;
    }

    consumedSoloRunIds.delete(runId);
  }
}

function claimSoloRunToken(runId: string, expiresAtMs: number) {
  pruneConsumedSoloRunIds();
  if (consumedSoloRunIds.has(runId)) {
    return false;
  }

  consumedSoloRunIds.set(runId, expiresAtMs);
  return true;
}

async function canUseEditor(req: Request) {
  if (process.env.NODE_ENV !== 'production') {
    return canUseLocalEditor(req);
  }

  const account = await resolveAuthenticatedAccessProfile(req.headers.authorization);
  const email = account?.user.email ?? account?.profile.email ?? null;
  return Boolean(account?.emailConfirmed) && isDebugAdminEmail(email);
}

async function getEditorStatus(req: Request) {
  const allowed = await canUseEditor(req);
  return {
    allowed,
    sourcePath: allowed ? getLevel1AuthoringPath() : undefined,
    message: allowed
      ? 'Editor saves write directly to the live level files on this host.'
      : 'Editor access is restricted to administrator accounts.',
  };
}

async function requireEditorAccess(req: Request, res: Response) {
  const status = await getEditorStatus(req);
  if (!status.allowed) {
    res.status(403).json({ message: status.message });
    return null;
  }

  return status;
}

function canUseLocalRuntime(req: Request) {
  const host = String(req.headers.host || '').split(':')[0];
  return isLoopbackAddress(host) || isLoopbackAddress(getClientIp(req));
}

function canUseLocalBypassFromAddress(value: string | undefined) {
  return process.env.NODE_ENV !== 'production' && isLoopbackAddress(value);
}

function getSupportEmail() {
  return String(process.env.SUPPORT_EMAIL || DEFAULT_SUPPORT_EMAIL).trim() || DEFAULT_SUPPORT_EMAIL;
}

function isAuthenticatedUserEmailConfirmed(user: User) {
  return Boolean(user.email_confirmed_at || user.confirmed_at);
}

function isLiveAccessModeEnabled() {
  return process.env.BACKEND_MODE === 'live'
    && Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function getServerSupabaseAdminClient() {
  if (!isLiveAccessModeEnabled()) {
    return null;
  }

  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

function getStripeClient() {
  if (!process.env.STRIPE_SECRET_KEY) {
    return null;
  }

  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

async function readLiveLeaderboardSnapshot() {
  const supabase = getServerSupabaseAdminClient();
  if (!supabase) {
    return { history: [] };
  }

  const [latestResult, fastestResult] = await Promise.all([
    supabase
      .from('leaderboard_entries')
      .select('id,user_id,display_name,level_id,level_label,time_seconds,completed_at')
      .order('completed_at', { ascending: false })
      .limit(LIVE_LEADERBOARD_FETCH_LIMIT)
      .returns<LeaderboardEntryRow[]>(),
    supabase
      .from('leaderboard_entries')
      .select('id,user_id,display_name,level_id,level_label,time_seconds,completed_at')
      .order('time_seconds', { ascending: true })
      .order('completed_at', { ascending: true })
      .limit(LIVE_LEADERBOARD_FETCH_LIMIT)
      .returns<LeaderboardEntryRow[]>(),
  ]);

  if (latestResult.error) {
    throw latestResult.error;
  }

  if (fastestResult.error) {
    throw fastestResult.error;
  }

  const history = Array.from(
    new Map(
      [...(latestResult.data ?? []), ...(fastestResult.data ?? [])]
        .map((entry) => [
          entry.id,
          {
            id: entry.id,
            playerId: entry.user_id,
            playerName: entry.display_name,
            levelId: entry.level_id,
            levelLabel: entry.level_label,
            timeSeconds: Number(entry.time_seconds),
            completedAt: entry.completed_at,
          },
        ] as const),
    ).values(),
  );

  return { history };
}

async function resolveAuthenticatedAccessProfile(authHeader: string | undefined): Promise<ResolvedAuthenticatedAccessProfile | null> {
  const token = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length).trim()
    : '';
  if (!token) {
    return null;
  }

  const supabase = getServerSupabaseAdminClient();
  if (!supabase) {
    return null;
  }

  const userResult = await supabase.auth.getUser(token);
  const user = userResult.data.user;
  if (userResult.error || !user) {
    return null;
  }

  const profileResult = await supabase
    .from('profiles')
    .select('id,email,display_name,access_tier,billing_status,needs_financial_assistance,support_email,stripe_customer_id,donation_total_cents')
    .eq('id', user.id)
    .single<AccessProfileRow>();

  if (profileResult.error || !profileResult.data) {
    return null;
  }

  return {
    user,
    profile: profileResult.data,
    emailConfirmed: isAuthenticatedUserEmailConfirmed(user),
  };
}

function hasGameplayAccess(profile: AccessProfileRow) {
  return canAccessGameplay({
    accessTier: profile.access_tier,
    billingStatus: profile.billing_status,
  });
}

function parseAllowedOrigins() {
  const configured = String(process.env.ALLOWED_ORIGIN || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const appUrl = String(process.env.APP_URL || '').trim();
  return Array.from(new Set([
    ...configured,
    ...(appUrl ? [appUrl] : []),
    ...(process.env.NODE_ENV === 'production' ? [] : DEFAULT_ALLOWED_ORIGINS),
  ]));
}

function isAllowedOrigin(origin: string | undefined, allowedOrigins: Set<string>) {
  return !origin || allowedOrigins.has(origin);
}

function consumeRateLimit(
  buckets: Map<string, number[]>,
  key: string,
  limit: number,
  windowMs: number,
) {
  const now = Date.now();
  const recent = (buckets.get(key) ?? []).filter((timestamp) => now - timestamp < windowMs);
  if (recent.length >= limit) {
    buckets.set(key, recent);
    return false;
  }

  recent.push(now);
  buckets.set(key, recent);
  return true;
}

function validateProductionConfiguration() {
  const issues: string[] = [];
  const warnings: string[] = [];
  if (process.env.NODE_ENV !== 'production') {
    return { warnings };
  }

  if (!String(process.env.APP_URL || '').trim()) {
    issues.push('APP_URL');
  }

  if (!String(process.env.ALLOWED_ORIGIN || '').trim() && !String(process.env.APP_URL || '').trim()) {
    issues.push('ALLOWED_ORIGIN');
  }

  if (process.env.BACKEND_MODE === 'live') {
    if (!String(process.env.SUPABASE_URL || '').trim()) {
      issues.push('SUPABASE_URL');
    }
    if (!String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()) {
      issues.push('SUPABASE_SERVICE_ROLE_KEY');
    }
  }

  if (String(process.env.STRIPE_SECRET_KEY || '').trim() && !String(process.env.STRIPE_WEBHOOK_SECRET || '').trim()) {
    warnings.push('STRIPE_WEBHOOK_SECRET is missing, so successful checkouts will not be finalized by webhooks.');
  }

  if (issues.length > 0) {
    throw new Error(`Missing required production environment variables: ${issues.join(', ')}`);
  }

  return { warnings };
}

async function startServer() {
  const { warnings } = validateProductionConfiguration();
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', getTrustProxySetting());
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
    hsts: process.env.NODE_ENV === 'production',
  }));
  app.use(compression({
    threshold: 1024,
    filter: shouldCompressResponse,
  }));
  const server = createServer(app);
  server.keepAliveTimeout = SERVER_KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = SERVER_HEADERS_TIMEOUT_MS;
  server.requestTimeout = SERVER_REQUEST_TIMEOUT_MS;
  server.on('clientError', (_error, socket) => {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });
  const allowedOrigins = parseAllowedOrigins();
  const allowedOriginSet = new Set(allowedOrigins);
  const sessionCreateBuckets = new Map<string, number[]>();
  const sessionLookupBuckets = new Map<string, number[]>();
  const soloBootstrapBuckets = new Map<string, number[]>();
  const soloCompleteBuckets = new Map<string, number[]>();
  const socketConnectBuckets = new Map<string, number[]>();
  const io = new Server(server, {
    cors: {
      origin: allowedOrigins,
      credentials: true,
    },
    transports: ['websocket'],
    allowUpgrades: false,
    serveClient: false,
    perMessageDeflate: false,
    httpCompression: false,
    maxHttpBufferSize: SOCKET_IO_MAX_HTTP_BUFFER_BYTES,
    allowRequest: (req, callback) => {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      callback(null, isAllowedOrigin(origin, allowedOriginSet));
    },
  });
  const PORT = Number(process.env.PORT || 3000);
  const HOST = process.env.HOST || '0.0.0.0';
  const sessionManager = new GameSessionManager(io);
  const progressionRepository = new PlayerProgressionRepository();
  for (const warning of warnings) {
    console.warn(`[startup] ${warning}`);
  }
  if (process.env.NODE_ENV === 'production') {
    console.warn('[startup] Multiplayer rooms are stored in memory. Keep the Render service at a single instance until shared room storage is added.');
  }
  const sessionCleanupInterval = setInterval(() => {
    sessionManager.pruneExpiredSessions();
  }, SESSION_CLEANUP_INTERVAL_MS);
  if (typeof sessionCleanupInterval.unref === 'function') {
    sessionCleanupInterval.unref();
  }

  app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    const stripe = getStripeClient();
    const supabase = getServerSupabaseAdminClient();
    const webhookSecret = String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
    if (!stripe || !supabase || !webhookSecret) {
      res.status(503).json({ message: 'Stripe webhook is not configured.' });
      return;
    }

    const signature = req.headers['stripe-signature'];
    if (typeof signature !== 'string') {
      res.status(400).json({ message: 'Missing Stripe signature.' });
      return;
    }

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.body, signature, webhookSecret);
    } catch (error) {
      res.status(400).json({ message: error instanceof Error ? error.message : 'Invalid webhook signature.' });
      return;
    }

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId = session.metadata?.user_id || session.client_reference_id;
      const kind = session.metadata?.kind === 'donation' ? 'donation' : 'one_time_access';
      const supportEmail = getSupportEmail();

      if (userId) {
        const profileResult = await supabase
          .from('profiles')
          .select('donation_total_cents')
          .eq('id', userId)
          .single<{ donation_total_cents: number | null }>();

        const nextDonationTotal = (profileResult.data?.donation_total_cents ?? 0) + (kind === 'donation' ? (session.amount_total ?? 0) : 0);

        await supabase.from('profiles').update({
          access_tier: kind === 'donation' ? 'supporter' : 'paid',
          billing_status: 'active',
          stripe_customer_id: typeof session.customer === 'string' ? session.customer : null,
          last_checkout_session_id: session.id,
          last_payment_completed_at: new Date().toISOString(),
          donation_total_cents: nextDonationTotal,
          support_email: supportEmail,
        }).eq('id', userId);

        await supabase.from('billing_events').upsert({
          stripe_event_id: event.id,
          user_id: userId,
          checkout_session_id: session.id,
          billing_kind: kind,
          amount_cents: session.amount_total ?? 0,
          currency: session.currency ?? 'usd',
        }, {
          onConflict: 'stripe_event_id',
        });
      }
    }

    res.json({ received: true });
  });

  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && isAllowedOrigin(origin, allowedOriginSet)) {
      res.header('Access-Control-Allow-Origin', origin);
      res.header('Vary', 'Origin');
      res.header('Access-Control-Allow-Credentials', 'true');
      res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    }

    if (req.method === 'OPTIONS') {
      if (origin && !isAllowedOrigin(origin, allowedOriginSet)) {
        res.sendStatus(403);
        return;
      }
      res.sendStatus(204);
      return;
    }

    next();
  });

  app.use('/api/editor/assets/upload', express.json({ limit: '25mb' }));
  app.use(express.json({ limit: '1mb' }));

  // API routes
  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/admin/runtime', (req, res) => {
    if (!canUseLocalRuntime(req)) {
      res.status(403).json({ message: 'Runtime access is restricted to localhost.' });
      return;
    }

    res.json({
      status: 'ok',
      sessions: sessionManager.getRuntimeStats(),
    });
  });

  app.get('/api/billing/config', (_req, res) => {
    res.json({
      supportEmail: getSupportEmail(),
      checkoutEnabled: Boolean(process.env.STRIPE_SECRET_KEY),
      oneTimeAccessPriceUsd: ONE_TIME_ACCESS_PRICE_USD,
      donationMinUsd: DONATION_MIN_USD,
      donationMaxUsd: DONATION_MAX_USD,
    });
  });

  app.get('/api/leaderboard', async (_req, res) => {
    try {
      res.json(await readLiveLeaderboardSnapshot());
    } catch (error) {
      console.error('Unable to load leaderboard snapshot:', error);
      res.status(500).json({ message: 'Unable to load leaderboard right now.' });
    }
  });

  app.get('/api/levels/1/authoring', (req, res) => {
    res.json({
      levelAuthoring: getLevel1Authoring(),
      sourcePath: getLevel1AuthoringPath(),
    });
  });

  app.get('/api/editor/status', async (req, res) => {
    res.json(await getEditorStatus(req));
  });

  app.get('/api/editor/library', async (req, res) => {
    if (!await requireEditorAccess(req, res)) {
      return;
    }

    res.json(getEditorLibraryResponse());
  });

  app.get('/api/editor/levels', async (req, res) => {
    if (!await requireEditorAccess(req, res)) {
      return;
    }

    res.json({
      levels: listEditorLevels(),
    });
  });

  app.get('/api/editor/levels/:levelId', async (req, res) => {
    if (!await requireEditorAccess(req, res)) {
      return;
    }

    try {
      const levelId = req.params.levelId;
      const levels = listEditorLevels();
      const summary = levels.find((entry) => entry.id === levelId);
      if (!summary) {
        res.status(404).json({ message: `Level ${levelId} not found.` });
        return;
      }

      res.json({
        levelId,
        levelLabel: summary.label,
        levelAuthoring: getEditorLevelAuthoring(levelId),
        sourcePath: getEditorLevelAuthoringPath(levelId),
      });
    } catch (error) {
      res.status(400).json({
        message: error instanceof Error ? error.message : 'Unable to load level authoring.',
      });
    }
  });

  app.post('/api/editor/levels', async (req, res) => {
    if (!await requireEditorAccess(req, res)) {
      return;
    }

    try {
      const label = String(req.body?.label ?? '').trim();
      if (!label) {
        res.status(400).json({ message: 'A level label is required.' });
        return;
      }

      const width = Number(req.body?.width ?? 240);
      const height = Number(req.body?.height ?? 24);
      const copyFromLevelId = typeof req.body?.copyFromLevelId === 'string' ? req.body.copyFromLevelId : undefined;
      const created = createEditorLevel({
        label,
        width,
        height,
        copyFromLevelId,
      });

      res.status(201).json({
        level: created.summary,
        levelAuthoring: created.authoring,
      });
    } catch (error) {
      res.status(400).json({
        message: error instanceof Error ? error.message : 'Unable to create level authoring.',
      });
    }
  });

  app.post('/api/editor/levels/:levelId', async (req, res) => {
    if (!await requireEditorAccess(req, res)) {
      return;
    }

    try {
      const nextLevel = req.body?.levelAuthoring as LevelAuthoring | undefined;
      if (!nextLevel) {
        res.status(400).json({ message: 'Missing levelAuthoring payload.' });
        return;
      }

      const saved = req.params.levelId === '1'
        ? saveLevel1Authoring(nextLevel)
        : saveEditorLevelAuthoring(req.params.levelId, nextLevel);
      res.json(saved);
    } catch (error) {
      res.status(400).json({
        message: error instanceof Error ? error.message : 'Unable to save level authoring.',
      });
    }
  });

  app.post('/api/editor/prefabs', async (req, res) => {
    if (!await requireEditorAccess(req, res)) {
      return;
    }

    try {
      const prefab = req.body?.prefab as Pick<EditorPrefab, 'label' | 'description' | 'color' | 'parts'> | undefined;
      if (!prefab?.label?.trim()) {
        res.status(400).json({ message: 'Prefab label is required.' });
        return;
      }

      if (!Array.isArray(prefab.parts) || prefab.parts.length === 0) {
        res.status(400).json({ message: 'Prefab parts are required.' });
        return;
      }

      const saved = saveCustomPrefab(prefab);
      res.status(201).json({
        prefab: saved,
        library: getEditorLibraryResponse(),
      });
    } catch (error) {
      res.status(400).json({
        message: error instanceof Error ? error.message : 'Unable to save prefab.',
      });
    }
  });

  app.use('/api/editor/uploads', async (req, res, next) => {
    if (!await requireEditorAccess(req, res)) {
      return;
    }
    next();
  }, express.static(getEditorUploadsDirectory()));

  app.post('/api/editor/assets/upload', async (req, res) => {
    if (!await requireEditorAccess(req, res)) {
      return;
    }

    try {
      const label = String(req.body?.label ?? '').trim();
      const category = String(req.body?.category ?? '').trim() as EditorUploadedAsset['category'];
      const fileName = String(req.body?.fileName ?? '').trim();
      const dataUrl = String(req.body?.dataUrl ?? '');

      if (!label || !fileName || !dataUrl || !category) {
        res.status(400).json({ message: 'Missing upload fields.' });
        return;
      }

      const asset = saveUploadedAsset({
        label,
        category,
        fileName,
        dataUrl,
      });

      res.status(201).json({
        asset,
        library: getEditorLibraryResponse(),
      });
    } catch (error) {
      res.status(400).json({
        message: error instanceof Error ? error.message : 'Unable to upload editor asset.',
      });
    }
  });

  app.post('/api/billing/checkout', async (req, res) => {
    const account = await resolveAuthenticatedAccessProfile(req.headers.authorization);
    if (!account) {
      res.status(401).json({ message: 'Sign in before starting checkout.' });
      return;
    }
    if (!account.emailConfirmed) {
      res.status(403).json({ message: 'Confirm your email before starting checkout.' });
      return;
    }

    const stripe = getStripeClient();
    const supabase = getServerSupabaseAdminClient();
    if (!stripe || !supabase) {
      res.status(503).json({ message: 'Billing is not configured on this environment yet.' });
      return;
    }

    const kind = req.body?.kind === 'donation' ? 'donation' : 'one_time_access';
    if (kind === 'one_time_access' && hasGameplayAccess(account.profile)) {
      res.status(409).json({ message: 'This account already has gameplay access.' });
      return;
    }

    const donationAmountUsd = normalizeDonationAmount(req.body?.donationAmountUsd);
    const amountCents = kind === 'donation'
      ? donationAmountUsd * 100
      : Math.round(ONE_TIME_ACCESS_PRICE_USD * 100);
    const appUrl = String(process.env.APP_URL || 'http://localhost:3000').trim() || 'http://localhost:3000';
    const supportEmail = getSupportEmail();

    let stripeCustomerId = account.profile.stripe_customer_id;
    if (!stripeCustomerId) {
      const customer = await stripe.customers.create({
        email: account.user.email || account.profile.email,
        name: account.profile.display_name,
        metadata: {
          user_id: account.user.id,
        },
      });
      stripeCustomerId = customer.id;

      await supabase.from('profiles').update({
        stripe_customer_id: stripeCustomerId,
        support_email: supportEmail,
      }).eq('id', account.user.id);
    }

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer: stripeCustomerId,
      client_reference_id: account.user.id,
      success_url: `${appUrl}/?billing=success`,
      cancel_url: `${appUrl}/?billing=cancel`,
      submit_type: kind === 'donation' ? 'donate' : 'pay',
      metadata: {
        user_id: account.user.id,
        kind,
      },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: amountCents,
            product_data: {
              name: kind === 'donation' ? 'IranRunner Support Donation' : 'IranRunner Account Access',
              description:
                kind === 'donation'
                  ? `Support the project with a donation starting at $${DONATION_MIN_USD}.`
                  : `One-time account access unlock for IranRunner.`,
            },
          },
        },
      ],
      allow_promotion_codes: kind === 'one_time_access',
    });

    await supabase.from('profiles').update({
      last_checkout_session_id: session.id,
      support_email: supportEmail,
    }).eq('id', account.user.id);

    res.json({ url: session.url });
  });

  app.post('/api/session', async (req, res) => {
    if (sessionManager.isDraining()) {
      res.status(503).json({ message: 'A deployment drain is in progress. Please try again shortly.' });
      return;
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && !isAllowedOrigin(origin, allowedOriginSet)) {
      res.status(403).json({ message: 'Origin is not allowed.' });
      return;
    }

    const clientIp = getClientIp(req);
    if (!consumeRateLimit(sessionCreateBuckets, clientIp, SESSION_CREATE_LIMIT, SESSION_CREATE_WINDOW_MS)) {
      res.status(429).json({ message: 'Too many session requests. Wait a moment and try again.' });
      return;
    }

    const mode = req.body?.mode === 'online' ? 'online' : 'single';
    const levelId = typeof req.body?.levelId === 'string' ? req.body.levelId : '1';
    const isEditorPlaytest = req.body?.editorPlaytest === true && await canUseEditor(req);
    let authoritativeCampaignProgress = sanitizeCampaignProgress(req.body?.campaignProgress);
    let accountUserId: string | undefined;
    let accountDisplayName: string | undefined;
    if (isLiveAccessModeEnabled() && !isEditorPlaytest) {
      const account = await resolveAuthenticatedAccessProfile(req.headers.authorization);
      if (!account) {
        res.status(401).json({ message: 'Sign in before starting a session.' });
        return;
      }
      if (!account.emailConfirmed) {
        res.status(403).json({ message: 'Confirm your email before starting a session.' });
        return;
      }
      if (!hasGameplayAccess(account.profile)) {
        res.status(403).json({ message: 'This account does not have gameplay access yet.' });
        return;
      }
      authoritativeCampaignProgress = (await progressionRepository.loadPlayerState(account.user.id)).campaignProgress;
      accountUserId = account.user.id;
      accountDisplayName = account.profile.display_name;
    }
    const levelExists = listEditorLevels().some((entry) => entry.id === levelId);

    if (!levelExists) {
      res.status(404).json({ message: `Level ${levelId} does not exist.` });
      return;
    }

    if (!isEditorPlaytest && !canAccessCampaignLevel(authoritativeCampaignProgress, levelId)) {
      res.status(403).json({ message: `Level ${levelId} is locked until you clear the previous operation.` });
      return;
    }

    const session = sessionManager.createSession(mode as SessionMode, levelId);
    if (!session) {
      res.status(503).json({ message: 'A deployment drain is in progress. Please try again shortly.' });
      return;
    }

    const joinTicket = issueJoinTicket(
      session.roomCode,
      accountUserId,
      accountDisplayName ?? (typeof req.body?.displayName === 'string' ? req.body.displayName : undefined),
    );
    res.status(201).json({
      ...session,
      joinTicket,
    });
  });

  app.post('/api/solo/bootstrap', async (req, res) => {
    if (sessionManager.isDraining()) {
      res.status(503).json({ message: 'A deployment drain is in progress. Please try again shortly.' });
      return;
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && !isAllowedOrigin(origin, allowedOriginSet)) {
      res.status(403).json({ message: 'Origin is not allowed.' });
      return;
    }

    const clientIp = getClientIp(req);
    if (!consumeRateLimit(soloBootstrapBuckets, clientIp, SESSION_CREATE_LIMIT, SESSION_CREATE_WINDOW_MS)) {
      res.status(429).json({ message: 'Too many solo bootstrap requests. Wait a moment and try again.' });
      return;
    }

    if (!isLiveAccessModeEnabled()) {
      res.status(503).json({ message: 'Solo bootstrap is only available when the live backend is configured.' });
      return;
    }

    const levelId = typeof req.body?.levelId === 'string' ? req.body.levelId.trim() : '1';
    const levelExists = listEditorLevels().some((entry) => entry.id === levelId);
    if (!levelExists) {
      res.status(404).json({ message: `Level ${levelId} does not exist.` });
      return;
    }

    const account = await resolveAuthenticatedAccessProfile(req.headers.authorization);
    if (!account) {
      res.status(401).json({ message: 'Sign in before starting a solo run.' });
      return;
    }
    if (!account.emailConfirmed) {
      res.status(403).json({ message: 'Confirm your email before starting a solo run.' });
      return;
    }
    if (!hasGameplayAccess(account.profile)) {
      res.status(403).json({ message: 'This account does not have gameplay access yet.' });
      return;
    }

    const persistedState = await progressionRepository.loadPlayerState(account.user.id);
    if (!canAccessCampaignLevel(persistedState.campaignProgress, levelId)) {
      res.status(403).json({ message: `Level ${levelId} is locked until you clear the previous operation.` });
      return;
    }

    const levelSummary = listEditorLevels().find((entry) => entry.id === levelId)!;
    const { runToken, runTokenExpiresAtMs } = issueSoloRunToken({
      userId: account.user.id,
      levelId,
    });

    const response: SoloBootstrapResponse = {
      runToken,
      runTokenExpiresAtMs,
      allowLeaderboardSubmission: false,
      userId: account.user.id,
      email: account.user.email ?? account.profile.email,
      displayName: account.profile.display_name,
      accessTier: account.profile.access_tier,
      billingStatus: account.profile.billing_status,
      levelId,
      levelLabel: levelSummary.label,
      theme: levelSummary.theme,
      operationTitle: levelSummary.operationTitle,
      levelAuthoring: cloneLevelAuthoring(getEditorLevelAuthoring(levelId)),
      campaignProgress: persistedState.campaignProgress,
      progression: persistedState.progression,
      talentRanks: persistedState.talentRanks,
      abilityLoadout: persistedState.abilityLoadout,
      uiPreferences: persistedState.uiPreferences,
    };

    res.status(201).json(response);
  });

  app.post('/api/solo/complete', async (req, res) => {
    if (sessionManager.isDraining()) {
      res.status(503).json({ message: 'A deployment drain is in progress. Please try again shortly.' });
      return;
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && !isAllowedOrigin(origin, allowedOriginSet)) {
      res.status(403).json({ message: 'Origin is not allowed.' });
      return;
    }

    const clientIp = getClientIp(req);
    if (!consumeRateLimit(soloCompleteBuckets, clientIp, SESSION_CREATE_LIMIT, SESSION_CREATE_WINDOW_MS)) {
      res.status(429).json({ message: 'Too many solo completion requests. Wait a moment and try again.' });
      return;
    }

    if (!isLiveAccessModeEnabled()) {
      res.status(503).json({ message: 'Solo completion is only available when the live backend is configured.' });
      return;
    }

    const body = req.body as SoloCompleteRequestBody;
    const levelId = typeof body.levelId === 'string' ? body.levelId.trim() : '';
    const result = body.result;
    const elapsedSeconds = Number(body.elapsedSeconds);
    if (!levelId) {
      res.status(400).json({ message: 'Missing solo levelId.' });
      return;
    }
    if (result !== 'cleared' && result !== 'failed') {
      res.status(400).json({ message: 'Invalid solo result.' });
      return;
    }

    const account = await resolveAuthenticatedAccessProfile(req.headers.authorization);
    if (!account) {
      res.status(401).json({ message: 'Sign in before finishing a solo run.' });
      return;
    }
    if (!account.emailConfirmed) {
      res.status(403).json({ message: 'Confirm your email before finishing a solo run.' });
      return;
    }
    if (!hasGameplayAccess(account.profile)) {
      res.status(403).json({ message: 'This account does not have gameplay access yet.' });
      return;
    }

    const token = verifySoloRunToken(body.runToken, SOLO_RUN_SECRET);
    if (!token) {
      res.status(403).json({ message: 'That solo run token is invalid or expired.' });
      return;
    }

    if (token.userId !== account.user.id) {
      res.status(403).json({ message: 'That solo run token does not match the signed-in account.' });
      return;
    }

    if (token.levelId !== levelId) {
      res.status(403).json({ message: 'That solo run token does not match the requested level.' });
      return;
    }

    if (token.expiresAtMs < Date.now()) {
      res.status(403).json({ message: 'That solo run token has expired.' });
      return;
    }

    const levelExists = listEditorLevels().some((entry) => entry.id === levelId);
    if (!levelExists) {
      res.status(404).json({ message: `Level ${levelId} does not exist.` });
      return;
    }

    const persistedState = await progressionRepository.loadPlayerState(account.user.id);
    if (!canAccessCampaignLevel(persistedState.campaignProgress, levelId)) {
      res.status(403).json({ message: `Level ${levelId} is locked until you clear the previous operation.` });
      return;
    }

    if (!claimSoloRunToken(token.runId, token.expiresAtMs)) {
      res.status(409).json({ message: 'That solo run has already been completed.' });
      return;
    }

    const nextLevelId = (() => {
      const levelNumber = Number(levelId);
      if (!Number.isInteger(levelNumber)) {
        return undefined;
      }

      const candidate = String(levelNumber + 1);
      return listEditorLevels().some((entry) => entry.id === candidate) ? candidate : undefined;
    })();

    let nextCampaignProgress = persistedState.campaignProgress;
    let nextProgression = persistedState.progression;
    const nextUiPreferences = body.uiPreferences ?? persistedState.uiPreferences;
    const nextAbilityLoadout = body.abilityLoadout ?? persistedState.abilityLoadout;
    if (result === 'cleared') {
      const submittedProgression = sanitizePlayerProgression(body.progression ?? DEFAULT_PLAYER_PROGRESSION);
      const gainedXp = submittedProgression.totalXpEarned - persistedState.progression.totalXpEarned;
      const gainedTrumpCoins = submittedProgression.trumpCoins - persistedState.progression.trumpCoins;
      const maxAllowedXp = getMaxSoloClearXpGain(levelId);
      const maxAllowedTrumpCoins = getMaxSoloClearTrumpCoinGain(levelId);
      const expectedProgression = gainXp(persistedState.progression, gainedXp).progression;
      const progressionLooksValid =
        gainedXp >= 0 &&
        gainedXp <= maxAllowedXp &&
        gainedTrumpCoins >= 0 &&
        gainedTrumpCoins <= maxAllowedTrumpCoins &&
        submittedProgression.level === expectedProgression.level &&
        submittedProgression.currentXp === expectedProgression.currentXp &&
        submittedProgression.totalXpEarned === expectedProgression.totalXpEarned &&
        submittedProgression.unspentTalentPoints === expectedProgression.unspentTalentPoints &&
        submittedProgression.xpToNextLevel === expectedProgression.xpToNextLevel;

      if (progressionLooksValid) {
        nextProgression = submittedProgression;
        await progressionRepository.saveProgression(account.user.id, nextProgression);
      }

      nextCampaignProgress = nextLevelId
        ? withUnlockedLevel(withCompletedLevel(nextCampaignProgress, levelId), nextLevelId)
        : withCompletedLevel(nextCampaignProgress, levelId);
      await progressionRepository.saveCampaignProgress(account.user.id, nextCampaignProgress);
    }

    if (body.uiPreferences) {
      await progressionRepository.saveUiPreferences(account.user.id, nextUiPreferences);
    }

    if (body.abilityLoadout) {
      await progressionRepository.saveAbilityLoadout(account.user.id, nextAbilityLoadout, persistedState.talentRanks);
    }

    res.json({
      ok: true,
      allowLeaderboardSubmission: false,
      levelId,
      result,
      elapsedSeconds: Number.isFinite(elapsedSeconds) ? Math.max(0, elapsedSeconds) : null,
      progression: nextProgression,
      talentRanks: persistedState.talentRanks,
      abilityLoadout: nextAbilityLoadout,
      uiPreferences: nextUiPreferences,
      campaignProgress: result === 'cleared' ? nextCampaignProgress : persistedState.campaignProgress,
    });
  });

  app.post('/api/talents/reset', async (req, res) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && !isAllowedOrigin(origin, allowedOriginSet)) {
      res.status(403).json({ message: 'Origin is not allowed.' });
      return;
    }

    const account = await resolveAuthenticatedAccessProfile(req.headers.authorization);
    if (!account || !account.emailConfirmed) {
      res.status(401).json({ message: 'Confirm your email and sign in before resetting talents.' });
      return;
    }

    const progressionRepository = new PlayerProgressionRepository();
    const persistedState = await progressionRepository.loadPlayerState(account.user.id);
    const resetResult = resetTalents(persistedState.talentRanks, persistedState.progression);
    if (!resetResult.ok) {
      res.status(400).json({
        message: resetResult.reason,
        ok: false,
        progression: resetResult.progression,
        talentRanks: resetResult.talentRanks,
      });
      return;
    }

    const nextAbilityLoadout = syncUnlockedAbilities(persistedState.abilityLoadout, []);
    await progressionRepository.savePlayerState(account.user.id, {
      ...persistedState,
      progression: resetResult.progression,
      talentRanks: resetResult.talentRanks,
      abilityLoadout: nextAbilityLoadout,
    });

    res.json({
      ok: true,
      trumpCoinCost: TRUMP_COIN_TALENT_RESET_COST,
      progression: resetResult.progression,
      talentRanks: resetResult.talentRanks,
      abilityLoadout: nextAbilityLoadout,
    });
  });

  app.get('/api/session/:roomCode', async (req, res) => {
    if (sessionManager.isDraining()) {
      res.status(503).json({ message: 'A deployment drain is in progress. Please try again shortly.' });
      return;
    }

    const clientIp = getClientIp(req);
    if (!consumeRateLimit(sessionLookupBuckets, clientIp, SESSION_LOOKUP_LIMIT, SESSION_LOOKUP_WINDOW_MS)) {
      res.status(429).json({ message: 'Too many room lookups. Wait a moment and try again.' });
      return;
    }

    let liveCampaignProgress = sanitizeCampaignProgress(undefined);
    let accountUserId: string | undefined;
    let accountDisplayName: string | undefined;
    const editorAccessAllowed = await canUseEditor(req);
    if (isLiveAccessModeEnabled() && !editorAccessAllowed) {
      const account = await resolveAuthenticatedAccessProfile(req.headers.authorization);
      if (!account) {
        res.status(401).json({ message: 'Sign in before joining a session.' });
        return;
      }
      if (!account.emailConfirmed) {
        res.status(403).json({ message: 'Confirm your email before joining a session.' });
        return;
      }
      if (!hasGameplayAccess(account.profile)) {
        res.status(403).json({ message: 'This account does not have gameplay access yet.' });
        return;
      }

      liveCampaignProgress = (await progressionRepository.loadPlayerState(account.user.id)).campaignProgress;
      accountUserId = account.user.id;
      accountDisplayName = account.profile.display_name;
    }

    const session = sessionManager.getSessionSummary(req.params.roomCode);
    if (!session) {
      res.status(404).json({ message: 'Room not found.' });
      return;
    }

    if (isLiveAccessModeEnabled() && !editorAccessAllowed && !canAccessCampaignLevel(liveCampaignProgress, session.levelId)) {
      res.status(403).json({ message: `Level ${session.levelId} is locked until you clear the previous operation.` });
      return;
    }

    res.json({
      ...session,
      joinTicket: issueJoinTicket(session.roomCode, accountUserId, accountDisplayName),
    });
  });

  // Socket.IO logic
  io.on('connection', async (socket) => {
    console.log('Client connected:', socket.id);
    if (sessionManager.isDraining()) {
      socket.emit('roomError', 'A deployment drain is in progress. Please reconnect in a moment.');
      socket.disconnect(true);
      return;
    }

    const clientIp = getSocketClientIp(socket);
    if (!consumeRateLimit(socketConnectBuckets, clientIp, SOCKET_CONNECT_LIMIT, SOCKET_CONNECT_WINDOW_MS)) {
      socket.emit('roomError', 'Too many connection attempts. Wait a moment and try again.');
      socket.disconnect(true);
      return;
    }

    const rawRoomCode = typeof socket.handshake.auth?.roomCode === 'string' ? socket.handshake.auth.roomCode : '';
    const roomCode = rawRoomCode.trim().toUpperCase();

    if (!roomCode) {
      socket.emit('roomError', 'Missing room code.');
      socket.disconnect(true);
      return;
    }

    const ticketPayload = verifyJoinTicket(
      typeof socket.handshake.auth?.joinTicket === 'string' ? socket.handshake.auth.joinTicket : undefined,
      roomCode,
    );
    if (typeof socket.handshake.auth?.joinTicket === 'string' && !ticketPayload) {
      socket.emit('roomError', 'That room join token is invalid or expired. Refresh and try again.');
      socket.disconnect(true);
      return;
    }

    if (isLiveAccessModeEnabled() && !canUseLocalBypassFromAddress(clientIp)) {
      const authLookupStartedAt = Date.now();
      const account = await resolveAuthenticatedAccessProfile(
        typeof socket.handshake.auth?.authToken === 'string'
          ? `Bearer ${socket.handshake.auth.authToken}`
          : undefined,
      );
      if (!account) {
        socket.emit('roomError', 'Sign in before joining a room.');
        socket.disconnect(true);
        return;
      }
      if (!account.emailConfirmed) {
        socket.emit('roomError', 'Confirm your email before joining a room.');
        socket.disconnect(true);
        return;
      }
      if (!hasGameplayAccess(account.profile)) {
        socket.emit('roomError', 'This account does not have gameplay access yet.');
        socket.disconnect(true);
        return;
      }

      if (ticketPayload?.authUserId && ticketPayload.authUserId !== account.user.id) {
        socket.emit('roomError', 'That room join token does not match the signed-in account.');
        socket.disconnect(true);
        return;
      }

      socket.handshake.auth.displayName = account.profile.display_name;
      socket.data.authUserId = account.user.id;
      socket.data.authEmail = account.user.email ?? account.profile.email;
      socket.data.authLookupLatencyMs = Date.now() - authLookupStartedAt;

      const sessionSummary = sessionManager.getSessionSummary(roomCode);
      if (sessionSummary) {
        const playerState = await progressionRepository.loadPlayerState(account.user.id);
        if (!canAccessCampaignLevel(playerState.campaignProgress, sessionSummary.levelId)) {
          socket.emit('roomError', `Level ${sessionSummary.levelId} is locked until you clear the previous operation.`);
          socket.disconnect(true);
          return;
        }
      }
    } else if (ticketPayload?.displayName) {
      socket.handshake.auth.displayName = ticketPayload.displayName;
    }

    const addPlayerError = await sessionManager.attachSocket(socket, roomCode);
    if (addPlayerError) {
      socket.emit('roomError', addPlayerError);
      socket.disconnect(true);
      return;
    }

    socket.on('disconnect', () => {
      sessionManager.pruneEmptySessions();
    });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ message: 'Not found.' });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use('/assets', express.static(path.join(distPath, 'assets'), {
      immutable: true,
      maxAge: '1y',
      setHeaders: (res, filePath) => setStaticAssetCacheHeaders(res, filePath, distPath),
    }));
    app.use(express.static(distPath, {
      index: false,
      setHeaders: (res, filePath) => setStaticAssetCacheHeaders(res, filePath, distPath),
    }));
    app.get('*', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    console.error('Unhandled request error:', error);
    res.status(500).json({ message: 'Internal server error.' });
  });

  let shutdownStarted = false;
  const beginDrainAndShutdown = (reason: string) => {
    if (shutdownStarted) {
      return;
    }

    shutdownStarted = true;
    sessionManager.beginDrain(reason);
    const forceShutdownTimeout = setTimeout(() => {
      server.close(() => process.exit(0));
      process.exit(0);
    }, DRAIN_SHUTDOWN_GRACE_MS);
    if (typeof forceShutdownTimeout.unref === 'function') {
      forceShutdownTimeout.unref();
    }

    const waitForDrain = () => {
      if (!sessionManager.hasActivePlayers()) {
        clearTimeout(forceShutdownTimeout);
        server.close(() => process.exit(0));
        return;
      }

      setTimeout(waitForDrain, 1000);
    };

    waitForDrain();
  };

  process.on('SIGINT', () => beginDrainAndShutdown('sigint'));
  process.on('SIGTERM', () => beginDrainAndShutdown('sigterm'));
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection:', reason);
  });
  process.on('uncaughtException', (error) => {
    console.error('Uncaught exception:', error);
  });

  server.on('error', (error) => {
    console.error('HTTP server error:', error);
  });

  server.listen(PORT, HOST, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
