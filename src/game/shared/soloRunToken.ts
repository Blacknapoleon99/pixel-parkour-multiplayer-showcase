import { createHmac, timingSafeEqual } from 'node:crypto';

export type SoloRunTokenPayload = {
  runId: string;
  userId: string;
  levelId: string;
  issuedAtMs: number;
  expiresAtMs: number;
};

function encodeBase64Url(value: string) {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function decodeBase64Url(value: string) {
  return Buffer.from(value, 'base64url').toString('utf8');
}

export function signSoloRunToken(
  payload: SoloRunTokenPayload,
  secret: string,
) {
  const encodedPayload = encodeBase64Url(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(encodedPayload).digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySoloRunToken(
  token: string | undefined,
  secret: string,
) {
  if (!token) {
    return null;
  }

  const [encodedPayload, signature] = token.split('.');
  if (!encodedPayload || !signature) {
    return null;
  }

  const expectedSignature = createHmac('sha256', secret).update(encodedPayload).digest('base64url');
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);
  if (signatureBuffer.length !== expectedBuffer.length || !timingSafeEqual(signatureBuffer, expectedBuffer)) {
    return null;
  }

  try {
    const parsed = JSON.parse(decodeBase64Url(encodedPayload)) as Partial<SoloRunTokenPayload>;
    if (
      typeof parsed.runId !== 'string'
      || typeof parsed.userId !== 'string'
      || typeof parsed.levelId !== 'string'
      || !Number.isFinite(parsed.issuedAtMs)
      || !Number.isFinite(parsed.expiresAtMs)
    ) {
      return null;
    }

    return {
      runId: parsed.runId,
      userId: parsed.userId,
      levelId: parsed.levelId,
      issuedAtMs: Math.round(parsed.issuedAtMs),
      expiresAtMs: Math.round(parsed.expiresAtMs),
    } satisfies SoloRunTokenPayload;
  } catch {
    return null;
  }
}
