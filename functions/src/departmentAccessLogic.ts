/**
 * Who may work in which departments, and who may change that.
 *
 * A staff member has one current department (users.departmentId), which the
 * rest of the app and the security rules read as before. On top of it,
 * users.departmentIds lists every department they may switch into, and
 * users.departmentGrants records who gave each extra one. Only the server
 * writes these fields (departmentAccess.ts); this file is the pure rules.
 *
 *  - Admins (system admin, super admin) may give any staff member any
 *    departments.
 *  - An HOD may give or take away only departments they hold themselves, and
 *    only for coordinators, employees and receptionists who already work in
 *    one of the HOD's departments.
 *  - Nobody can take away the department a person is currently working in:
 *    that is their Department field in the user editor.
 */

export const clean = (value: unknown) => String(value ?? "").trim();
export const roleKey = (role: unknown) => clean(role).toLowerCase().replace(/[\s_-]+/g, "");

const ADMIN_ROLES = new Set(["systemadmin", "superadmin", "admin"]);
const HOD_ROLES = new Set(["operations", "headofdepartment", "hod"]);
/** Roles below HOD that an HOD may pass their departments on to. */
const HOD_GRANTABLE_ROLES = new Set(["coordinator", "employee", "receptionist"]);
const NON_STAFF_ROLES = new Set([
  "incubatee", "sme", "applicant", "participant", "funder", "government",
  "investor", "guest", "learner", "trainingsme",
]);

export type UserLike = {
  role?: unknown;
  departmentId?: unknown;
  departmentIds?: unknown;
  participantId?: unknown;
};

export const isAdminRole = (role: unknown) => ADMIN_ROLES.has(roleKey(role));
export const isHodRole = (role: unknown) => HOD_ROLES.has(roleKey(role));
export const isStaffUser = (user: UserLike) =>
  !clean(user.participantId) && !!roleKey(user.role) && !NON_STAFF_ROLES.has(roleKey(user.role));

const uniq = (ids: string[]) => Array.from(new Set(ids.map(clean).filter(Boolean)));

/** Every department the person may work in: their list plus the one they are in now. */
export function allowedDepartmentIds(user: UserLike): string[] {
  const list = Array.isArray(user.departmentIds) ? (user.departmentIds as unknown[]).map(clean) : [];
  return uniq([clean(user.departmentId), ...list]);
}

export type AccessChange = {
  /** The person's full list after the change, current department included. */
  departmentIds: string[];
  added: string[];
  removed: string[];
};

export type AccessDecision = { ok: true; change: AccessChange } | { ok: false; reason: string };

/**
 * May `caller` set `target`'s departments to `requested`? Returns the change
 * to write, or the reason it is refused. `knownDepartmentIds` guards against
 * made-up ids.
 */
export function decideDepartmentAccess(args: {
  caller: UserLike & { uid: string };
  target: UserLike & { uid: string };
  requested: unknown;
  knownDepartmentIds: Set<string>;
}): AccessDecision {
  const { caller, target, knownDepartmentIds } = args;
  if (!Array.isArray(args.requested)) return { ok: false, reason: "Choose the departments to give." };
  if (!isStaffUser(target)) return { ok: false, reason: "Only staff can be given departments." };

  const current = clean(target.departmentId);
  if (!current) return { ok: false, reason: "Give this person a main department first." };

  const requested = uniq(args.requested.map(clean));
  const unknown = requested.filter((id) => !knownDepartmentIds.has(id));
  if (unknown.length) return { ok: false, reason: "One of those departments no longer exists." };

  const before = allowedDepartmentIds(target);
  // The department they are working in now always stays.
  const after = uniq([current, ...requested]);
  const added = after.filter((id) => !before.includes(id));
  const removed = before.filter((id) => !after.includes(id));
  const change: AccessChange = { departmentIds: after, added, removed };

  if (!added.length && !removed.length) return { ok: true, change };

  if (isAdminRole(caller.role)) return { ok: true, change };

  if (!isHodRole(caller.role)) {
    return { ok: false, reason: "Only an admin or a head of department can change this." };
  }
  if (caller.uid === target.uid) {
    return { ok: false, reason: "Ask an admin to change your own departments." };
  }
  if (!HOD_GRANTABLE_ROLES.has(roleKey(target.role))) {
    return { ok: false, reason: "Heads of department can only give departments to coordinators, employees and receptionists." };
  }

  const held = allowedDepartmentIds(caller);
  if (!before.some((id) => held.includes(id))) {
    return { ok: false, reason: "This person doesn't work in any of your departments." };
  }
  const outside = [...added, ...removed].filter((id) => !held.includes(id));
  if (outside.length) {
    return { ok: false, reason: "You can only give or take away departments you hold yourself." };
  }
  return { ok: true, change };
}

/** May this person switch into `departmentId`? */
export function canSwitchTo(user: UserLike, departmentId: unknown): boolean {
  const id = clean(departmentId);
  return !!id && isStaffUser(user) && allowedDepartmentIds(user).includes(id);
}
