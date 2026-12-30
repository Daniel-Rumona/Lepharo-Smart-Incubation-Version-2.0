/**
 * Department engagement for one SME in one programme.
 *
 * Each programme lists the departments an SME is expected to work with
 * (systemSettings/smeEngagement, edited by ROM). For each expected department
 * the SME is one of:
 *  - frozen: the department froze the SME's access to its services
 *    (smeServiceFreezes, see smeServiceFreeze.ts);
 *  - engaged: participation recorded with that department recently;
 *  - neglected: the department has work for the SME but no participation for
 *    `neglectDays`, while the SME participates elsewhere in that time;
 *  - not started: the department has no work for the SME yet.
 *
 * When at least `freezeShare` of the expected departments have frozen the SME
 * (or any department froze all services) it is a Potential Exit. Neglected
 * departments raise a flag only.
 *
 * Pure so the web app (src/lib/smeEngagement.ts) and the functions agree.
 */
import { activityTime, latestSmeActivity } from './smeIncubationLogic';

export const DEFAULT_FREEZE_SHARE = 0.5;
export const DEFAULT_NEGLECT_DAYS = 60;
const DAY = 86_400_000;

const clean = (value: unknown) => String(value ?? '').trim();
const lower = (value: unknown) => clean(value).toLowerCase();
const ids = (value: unknown): string[] =>
  Array.from(new Set((Array.isArray(value) ? value : []).map(clean).filter(Boolean)));

export type EngagementSettings = {
  /** Expected departments for programmes without their own list. */
  defaultDepartmentIds: string[];
  /** Expected departments per programme id. */
  programs: Record<string, string[]>;
  /** Share of expected departments whose freezes make the SME a Potential Exit (0–1]. */
  freezeShare: number;
  /** Days without participation with a department that has work for the SME. */
  neglectDays: number;
};

export function normalizeEngagementSettings(data: any): EngagementSettings {
  const programs: Record<string, string[]> = {};
  for (const [programId, list] of Object.entries((data?.programs && typeof data.programs === 'object') ? data.programs : {})) {
    const id = clean(programId);
    if (id) programs[id] = ids(list);
  }
  const share = Number(data?.freezeShare);
  const days = Number(data?.neglectDays);
  return {
    defaultDepartmentIds: ids(data?.defaultDepartmentIds),
    programs,
    freezeShare: Number.isFinite(share) && share > 0 && share <= 1 ? share : DEFAULT_FREEZE_SHARE,
    neglectDays: Number.isFinite(days) && days >= 7 && days <= 365 ? Math.round(days) : DEFAULT_NEGLECT_DAYS,
  };
}

/** The programme's own list, or the default when it has none. */
export function expectedDepartmentsFor(settings: EngagementSettings, programId: unknown): string[] {
  const own = settings.programs[clean(programId)];
  return own && own.length ? own : settings.defaultDepartmentIds;
}

export type ActiveFreeze = { departmentId?: string | null; scope?: string | null; status?: string | null };

export const isActiveFreeze = (freeze: ActiveFreeze) => lower(freeze?.status || 'active') === 'active';
export const isAllServicesFreeze = (freeze: ActiveFreeze) => lower(freeze?.scope) === 'all';

/** Departments frozen and whether all services are, from the active freezes. */
export function freezeSummary(freezes: ActiveFreeze[]) {
  const active = freezes.filter(isActiveFreeze);
  return {
    allServices: active.some(isAllServicesFreeze),
    departmentIds: ids(active.filter(freeze => !isAllServicesFreeze(freeze)).map(freeze => freeze.departmentId)),
  };
}

export type DepartmentEngagement = {
  expectedDepartmentIds: string[];
  frozenDepartmentIds: string[];
  allServicesFrozen: boolean;
  engagedDepartmentIds: string[];
  neglectedDepartmentIds: string[];
  notStartedDepartmentIds: string[];
  /** Expected departments that froze the SME. */
  frozenExpectedCount: number;
  /** Frozen expected departments needed for Potential Exit (0 when none are expected). */
  freezeThreshold: number;
  /** At least the threshold froze the SME, or all services are frozen. */
  freezeExit: boolean;
  /** Active with some departments while neglecting another. */
  neglectFlag: boolean;
  flagged: boolean;
  flagReasons: string[];
};

const deptOf = (row: any) => clean(row?.departmentId);
const cancelled = (status: unknown) => ['cancelled', 'canceled'].includes(lower(status));

export function departmentEngagement(input: {
  expectedDepartmentIds: string[];
  assignments: any[];
  appointments: any[];
  freezes: ActiveFreeze[];
  now?: number;
  freezeShare?: number;
  neglectDays?: number;
  /** Display names for flag reasons; ids are used when missing. */
  departmentName?: (departmentId: string) => string;
}): DepartmentEngagement {
  const now = input.now ?? Date.now();
  const share = input.freezeShare ?? DEFAULT_FREEZE_SHARE;
  const window = (input.neglectDays ?? DEFAULT_NEGLECT_DAYS) * DAY;
  const name = (id: string) => clean(input.departmentName?.(id)) || id;
  const expected = ids(input.expectedDepartmentIds);
  const { allServices, departmentIds: frozen } = freezeSummary(input.freezes);

  const overall = latestSmeActivity(input.assignments, input.appointments, now);
  const activeOverall = overall !== null && now - overall < window;

  const engaged: string[] = [];
  const neglected: string[] = [];
  const notStarted: string[] = [];
  for (const departmentId of expected) {
    if (frozen.includes(departmentId)) continue;
    const assignments = input.assignments.filter(row => deptOf(row) === departmentId && !cancelled(row.assignmentStatus));
    const appointments = input.appointments.filter(row => deptOf(row) === departmentId && !cancelled(row.status));
    if (!assignments.length && !appointments.length) { notStarted.push(departmentId); continue; }
    const last = latestSmeActivity(assignments, appointments, now);
    if (last !== null && now - last < window) { engaged.push(departmentId); continue; }
    // Work given within the window has not been neglected yet. Rows without a
    // date are legacy work, old enough to count.
    const firstWork = [...assignments, ...appointments]
      .map(row => activityTime(row.createdAt ?? row.assignedAt ?? row.date))
      .reduce<number | null>((min, time) => (time === null ? 0 : min === null ? time : Math.min(min, time)), null);
    const waitingSince = last ?? firstWork ?? 0;
    if (activeOverall && now - waitingSince >= window) neglected.push(departmentId);
    else engaged.push(departmentId);
  }

  const frozenExpected = expected.filter(id => frozen.includes(id)).length;
  const threshold = expected.length ? Math.max(1, Math.ceil(expected.length * share)) : 0;
  const freezeExit = allServices || (threshold > 0 && frozenExpected >= threshold);
  const reasons: string[] = [];
  if (allServices) reasons.push('All services frozen');
  else if (freezeExit) reasons.push(`Frozen by ${frozenExpected} of ${expected.length} departments`);
  else if (frozen.length) reasons.push(`Frozen by ${frozen.map(name).join(', ')}`);
  if (neglected.length) reasons.push(`Neglecting ${neglected.map(name).join(', ')}`);

  return {
    expectedDepartmentIds: expected,
    frozenDepartmentIds: frozen,
    allServicesFrozen: allServices,
    engagedDepartmentIds: engaged,
    neglectedDepartmentIds: neglected,
    notStartedDepartmentIds: notStarted,
    frozenExpectedCount: frozenExpected,
    freezeThreshold: threshold,
    freezeExit,
    neglectFlag: neglected.length > 0,
    flagged: freezeExit || neglected.length > 0 || frozen.length > 0,
    flagReasons: reasons,
  };
}
