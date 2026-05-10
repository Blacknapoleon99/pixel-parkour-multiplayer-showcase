export type DebugOptions = {
  godMode: boolean;
  unlimitedJump: boolean;
};

export const DEFAULT_DEBUG_OPTIONS: Readonly<DebugOptions> = Object.freeze({
  godMode: false,
  unlimitedJump: false,
});

export const CONTROLS_BAR_COLLAPSED_STORAGE_KEY = 'iranrunner-controls-collapsed';
export const BOTTOM_COMBAT_UI_HIDDEN_STORAGE_KEY = 'iranrunner-bottom-combat-ui-hidden';
export const DEBUG_ADMIN_EMAILS = ['admin@example.com'] as const;

function normalizeDebugEmail(value?: string | null) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function normalizeDebugOptions(input?: Partial<DebugOptions> | null): DebugOptions {
  return {
    godMode: Boolean(input?.godMode),
    unlimitedJump: Boolean(input?.unlimitedJump),
  };
}

export function mergeDebugOptions(current: DebugOptions, next?: Partial<DebugOptions> | null): DebugOptions {
  return {
    godMode: next?.godMode === undefined ? current.godMode : Boolean(next.godMode),
    unlimitedJump: next?.unlimitedJump === undefined ? current.unlimitedJump : Boolean(next.unlimitedJump),
  };
}

export function isDebugAdminEmail(email?: string | null) {
  const normalizedEmail = normalizeDebugEmail(email);
  return Boolean(normalizedEmail) && DEBUG_ADMIN_EMAILS.includes(normalizedEmail as typeof DEBUG_ADMIN_EMAILS[number]);
}

function isLocalDebugEnvironment() {
  const browserLocation = (globalThis as typeof globalThis & { location?: Location }).location;
  if (browserLocation) {
    return browserLocation.hostname === 'localhost' || browserLocation.hostname === '127.0.0.1';
  }

  const runtime = globalThis as typeof globalThis & {
    process?: {
      env?: {
        NODE_ENV?: string;
      };
    };
  };

  return runtime.process?.env?.NODE_ENV !== 'production';
}

export function areDebugToolsEnabled() {
  return isLocalDebugEnvironment();
}

export function canAccessDebugTools(email?: string | null) {
  return isLocalDebugEnvironment() || isDebugAdminEmail(email);
}
