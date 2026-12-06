import { timingSafeEqual } from 'node:crypto';

export function journeyReviewer(request: Request, workspaceId: string, env = process.env): string | undefined {
  const mode = env.MEDOL_JOURNEY_REVIEW_MODE ?? 'local';
  if (mode === 'local') return 'Local workspace';
  if (mode !== 'proxy') return undefined;

  const sharedSecret = env.MEDOL_JOURNEY_PROXY_SECRET;
  const supplied = request.headers.get('x-medol-review-proxy-secret');
  if (!sharedSecret || Buffer.byteLength(sharedSecret) < 32 || !supplied
      || Buffer.byteLength(supplied) !== Buffer.byteLength(sharedSecret)
      || !timingSafeEqual(Buffer.from(supplied), Buffer.from(sharedSecret))) return undefined;
  const subject = request.headers.get('x-medol-review-subject')?.trim();
  if (!subject || subject.length > 160) return undefined;
  try {
    const rules: unknown = JSON.parse(env.MEDOL_JOURNEY_REVIEWERS ?? '{}');
    if (!rules || typeof rules !== 'object' || !Object.hasOwn(rules, workspaceId)) return undefined;
    const allowed = (rules as Record<string, unknown>)[workspaceId];
    return Array.isArray(allowed) && allowed.includes(subject) ? subject : undefined;
  } catch {
    return undefined;
  }
}
