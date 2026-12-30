/**
 * Which SMEs a figure counts, now that SMEs can exit (smeExit.ts).
 *
 * An exited SME is never deleted: its application stays accepted, with
 * incubationStatus "Exited" and exitedAt. So:
 *  - current figures (active SMEs, today's dashboards, pickers, reminders and
 *    alerts) leave exited SMEs out: isCurrentSme;
 *  - period reports keep an SME that exited during or after the period, and
 *    leave out one that had already exited when it began: incubatingDuring;
 *  - "to date" / all-time history keeps everyone, and can show exits with
 *    exitedBetween.
 *
 * Applications carry the status. Participant records list the programmes the
 * SME exited (exitedProgramIds) for code that only has the participant.
 *
 * Pure, and re-exported by src/lib/applicationPopulation.ts.
 */
import { activityTime, normalizeSmeStatus } from './smeIncubationLogic';

type TimeLike = Date | number | string | { toMillis?: () => number; seconds?: number } | null | undefined;
const clean = (value: unknown) => String(value ?? '').trim();

export const isExitedApplication = (app: any): boolean => normalizeSmeStatus(app?.incubationStatus) === 'Exited';

/** When the SME exited; older imports without exitedAt use the status change date. */
export const exitedAtTime = (app: any): number | null =>
  isExitedApplication(app) ? activityTime(app?.exitedAt) ?? activityTime(app?.incubationStatusChangedAt) : null;

/** Still in the programme. Combine with the acceptance check the caller already makes. */
export const isCurrentSme = (app: any): boolean => !isExitedApplication(app);

/**
 * Part of a report for a period starting at `start`: not exited, or exited on
 * or after the start. With no start (an all-time report) everyone counts. An
 * exit with no date counts as before any period.
 */
export const incubatingDuring = (app: any, start?: TimeLike): boolean => {
  if (!isExitedApplication(app)) return true;
  const from = activityTime(start);
  if (from === null) return true;
  const exited = exitedAtTime(app);
  return exited !== null && exited >= from;
};

/** Exited within [start, end]; either bound may be open. */
export const exitedBetween = (app: any, start?: TimeLike, end?: TimeLike): boolean => {
  const exited = exitedAtTime(app);
  if (exited === null) return false;
  const from = activityTime(start);
  const to = activityTime(end);
  return (from === null || exited >= from) && (to === null || exited <= to);
};

/** For code holding only the participant: did it exit this programme (or any, with no programme)? */
export const participantExited = (participant: any, programId?: string | null): boolean => {
  const ids: string[] = Array.isArray(participant?.exitedProgramIds) ? participant.exitedProgramIds.map(clean) : [];
  const id = clean(programId);
  return id ? ids.includes(id) : ids.length > 0;
};
