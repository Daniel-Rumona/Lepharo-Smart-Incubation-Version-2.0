/**
 * Pure rules for users/{uid}.lastSeenAt, the server-kept "last time this login
 * used the app" that the SME Risk Register reads instead of every userSessions
 * document (src/routes/operations/reports/monitoring/SMERiskRegister).
 *
 * The register shows, per SME, the latest of its sessions' lastSeenAt (falling
 * back to startedAt), with sessions matched on uid (or userId), both trimmed.
 * These helpers copy those reads exactly (riskEngine.ts: firstNonEmpty, toDate,
 * normalizeText, getSystemAccessInfo) so the stored value equals what the page
 * worked out from the sessions. scripts/backfill-last-login.cjs keeps its own
 * copy of the same rules; change both together.
 */

export const HOUR_MS = 60 * 60 * 1000;

/** riskEngine.normalizeText */
export function normalizeText(value: unknown): string {
  return String(value ?? "").trim();
}

/** riskEngine.firstNonEmpty */
export function firstNonEmpty(...values: unknown[]): unknown {
  for (const value of values) {
    if (value === 0) return value;
    if (value === false) return value;
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return undefined;
}

/** riskEngine.toDate (Firestore Timestamps have toDate()). */
export function toDate(value: any): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value?.toDate === "function") return value.toDate();
  if (typeof value === "string" || typeof value === "number") {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "object" && typeof value.seconds === "number") {
    return new Date(value.seconds * 1000);
  }
  return null;
}

/** The login a session belongs to, as the register matches it: uid, else userId, trimmed. */
export function sessionUid(session: Record<string, any> | undefined | null): string {
  return normalizeText(firstNonEmpty(session?.uid, session?.userId));
}

/** A session's activity time, as the register reads it: lastSeenAt, else startedAt. */
export function sessionSeenAt(session: Record<string, any> | undefined | null): Date | null {
  if (!session) return null;
  return toDate(firstNonEmpty(session.lastSeenAt, session.startedAt));
}

const hourOf = (date: Date) => Math.floor(date.getTime() / HOUR_MS);

/**
 * Whether a session write needs to move users/{uid}.lastSeenAt forward.
 *
 * It only ever moves forward, and only when the activity reaches a later
 * clock hour (UTC) than the stored value. Pings arrive up to once a minute per
 * open tab; writing each one would rewrite the users doc (and wake its
 * triggers and listeners) every minute. Within one UTC hour the stored value
 * can trail the real last activity by under an hour, but it stays in the same
 * hour, so the register's date (DD MMM YYYY in any whole-hour time zone,
 * South Africa included) is the same.
 */
export function shouldAdvance(stored: Date | null, next: Date | null): boolean {
  if (!next) return false;
  if (!stored) return true;
  return hourOf(next) > hourOf(stored);
}

/**
 * Whether a session update can be skipped without reading users/{uid}: the
 * write did not move the session's activity into a later hour than it already
 * had, so the write that set the earlier value already brought the users doc
 * to that hour.
 */
export function sessionChangeIsWithinSameHour(
  before: Record<string, any> | undefined | null,
  after: Record<string, any> | undefined | null
): boolean {
  if (!before || !after) return false;
  if (sessionUid(before) !== sessionUid(after)) return false;
  const was = sessionSeenAt(before);
  const now = sessionSeenAt(after);
  if (!was || !now) return false;
  return hourOf(now) <= hourOf(was);
}

/**
 * The latest activity per login over a set of sessions, the value the
 * register derived for an SME linked to that login (the backfill uses it).
 */
export function latestSeenByUid(sessions: Array<Record<string, any>>): Map<string, Date> {
  const latest = new Map<string, Date>();
  sessions.forEach((session) => {
    const uid = sessionUid(session);
    const seen = sessionSeenAt(session);
    if (!uid || !seen) return;
    const current = latest.get(uid);
    if (!current || seen.getTime() > current.getTime()) latest.set(uid, seen);
  });
  return latest;
}
