import crypto from 'crypto';

export interface StoredCvSession {
  id: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  cvText: string;
  jobDescription: string;
  injectionWarnings: string[];
  reviewSummaryJson: string;
  tokensUsed: number;
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_RETENTION_MINUTES = 30;
const parsedMinutes = Number(process.env.CV_RETENTION_MINUTES);
export const RETENTION_MINUTES =
  Number.isFinite(parsedMinutes) && parsedMinutes > 0 && parsedMinutes <= 180
    ? parsedMinutes
    : DEFAULT_RETENTION_MINUTES;
export const RETENTION_MS = RETENTION_MINUTES * 60 * 1000;

/**
 * In-memory store only: CVs are never written to disk or persisted in a database.
 * Each session expires automatically after RETENTION_MINUTES and can be deleted
 * immediately when the user starts over or closes the tab.
 */
const sessions = new Map<string, StoredCvSession>();

export function createCvSession(input: {
  fileName: string;
  fileSize: number;
  pageCount: number;
  cvText: string;
  jobDescription?: string;
  injectionWarnings?: string[];
  ttlMs?: number;
}): StoredCvSession {
  sweepExpiredSessions();
  const now = Date.now();
  const ttl = input.ttlMs ?? RETENTION_MS;
  const session: StoredCvSession = {
    id: crypto.randomUUID(),
    fileName: input.fileName,
    fileSize: input.fileSize,
    pageCount: input.pageCount,
    cvText: input.cvText,
    jobDescription: input.jobDescription ?? '',
    injectionWarnings: input.injectionWarnings ?? [],
    reviewSummaryJson: '',
    tokensUsed: 0,
    createdAt: now,
    expiresAt: now + ttl,
  };
  sessions.set(session.id, session);
  return session;
}

export function getCvSession(id: string): StoredCvSession | null {
  const session = sessions.get(id);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(id);
    return null;
  }
  return session;
}

export function updateCvSession(
  id: string,
  patch: Partial<Pick<StoredCvSession, 'jobDescription' | 'reviewSummaryJson' | 'tokensUsed'>>
): StoredCvSession | null {
  const session = getCvSession(id);
  if (!session) return null;
  if (patch.jobDescription !== undefined) session.jobDescription = patch.jobDescription;
  if (patch.reviewSummaryJson !== undefined) session.reviewSummaryJson = patch.reviewSummaryJson;
  if (patch.tokensUsed !== undefined) session.tokensUsed = patch.tokensUsed;
  return session;
}

export function addSessionTokens(id: string, delta: number): number {
  const session = getCvSession(id);
  if (!session) return 0;
  session.tokensUsed = Math.max(0, session.tokensUsed + Math.max(0, Math.round(delta)));
  return session.tokensUsed;
}

export function deleteCvSession(id: string): boolean {
  return sessions.delete(id);
}

export function sweepExpiredSessions(now = Date.now()): number {
  let removed = 0;
  for (const [id, session] of sessions.entries()) {
    if (now > session.expiresAt) {
      sessions.delete(id);
      removed += 1;
    }
  }
  return removed;
}

// Background sweep every 60s; unref() so it never keeps Node test/exit processes alive.
const sweepTimer = setInterval(() => {
  sweepExpiredSessions();
}, 60_000);
sweepTimer.unref?.();
