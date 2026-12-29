import { onCall, HttpsError } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import { admin, db } from "./firebase";
import { CALLABLE_CORS } from "./config";
import { notifyInApp } from "./inAppNotifications";
import {
  canSwitchTo,
  clean,
  decideDepartmentAccess,
  isStaffUser,
} from "./departmentAccessLogic";

/**
 * Working in more than one department (rules in departmentAccessLogic.ts).
 *
 *  - setUserDepartmentAccess: an admin, or an HOD within their own
 *    departments, sets which departments a staff member may switch into.
 *  - switchDepartment: a staff member moves their current department to
 *    another one on their list. The app and the security rules keep reading
 *    users.departmentId, so permissions are exactly as strict as before.
 *
 * Every grant, removal and switch is written to departmentAccessLog.
 */

const LOG = "departmentAccessLog";
const INACTIVE = new Set(["inactive", "disabled", "deleted"]);
const nameOf = (profile: any, fallback: string) =>
  clean(profile?.name || profile?.displayName || profile?.email) || fallback;

async function activeCaller(uid: string | undefined) {
  if (!uid) throw new HttpsError("unauthenticated", "Please sign in again.");
  const profile = (await db.collection("users").doc(uid).get()).data() || {};
  if (INACTIVE.has(clean(profile.status).toLowerCase())) {
    throw new HttpsError("permission-denied", "This account is inactive.");
  }
  return { uid, profile };
}

async function departmentNames(): Promise<Map<string, string>> {
  const snap = await db.collection("departments").get();
  return new Map(snap.docs.map((d) => [d.id, clean((d.data() as any).name) || d.id]));
}

export const setUserDepartmentAccess = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    const caller = await activeCaller(request.auth?.uid);
    const userId = clean(request.data?.userId);
    if (!userId) throw new HttpsError("invalid-argument", "Choose a person.");

    const targetRef = db.collection("users").doc(userId);
    const [targetSnap, names] = await Promise.all([targetRef.get(), departmentNames()]);
    if (!targetSnap.exists) throw new HttpsError("not-found", "That person no longer exists.");
    const target = targetSnap.data() || {};

    const decision = decideDepartmentAccess({
      caller: { uid: caller.uid, ...caller.profile },
      target: { uid: userId, ...target },
      requested: request.data?.departmentIds,
      knownDepartmentIds: new Set(names.keys()),
    });
    if ("reason" in decision) throw new HttpsError("permission-denied", decision.reason);

    const { departmentIds, added, removed } = decision.change;
    if (!added.length && !removed.length) return { departmentIds, added, removed };

    const callerName = nameOf(caller.profile, "A colleague");
    const now = admin.firestore.FieldValue.serverTimestamp();
    const update: Record<string, unknown> = { departmentIds, updatedAt: now };
    for (const id of added) {
      update[`departmentGrants.${id}`] = {
        grantedBy: caller.uid,
        grantedByName: callerName,
        grantedByRole: clean(caller.profile.role),
        grantedAt: now,
      };
    }
    for (const id of removed) update[`departmentGrants.${id}`] = admin.firestore.FieldValue.delete();

    const batch = db.batch();
    batch.update(targetRef, update);
    for (const [type, ids] of [["grant", added], ["revoke", removed]] as const) {
      for (const departmentId of ids) {
        batch.set(db.collection(LOG).doc(), {
          type,
          userId,
          userName: nameOf(target, userId),
          departmentId,
          departmentName: names.get(departmentId) || departmentId,
          byUid: caller.uid,
          byName: callerName,
          byRole: clean(caller.profile.role),
          at: now,
        });
      }
    }
    await batch.commit();

    const list = (ids: string[]) => ids.map((id) => names.get(id) || id).join(", ");
    const message = [
      added.length ? `${callerName} gave you access to ${list(added)}.` : "",
      removed.length ? `${callerName} removed your access to ${list(removed)}.` : "",
      added.length ? "Switch departments from your account menu." : "",
    ].filter(Boolean).join(" ");
    await notifyInApp({ type: "department_access_changed", message, recipientIds: [userId] });

    logger.info("department access changed", { userId, by: caller.uid, added, removed });
    return { departmentIds, added, removed };
  }
);

export const switchDepartment = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    const caller = await activeCaller(request.auth?.uid);
    const departmentId = clean(request.data?.departmentId);
    if (!isStaffUser(caller.profile)) throw new HttpsError("permission-denied", "Only staff can switch departments.");
    if (!canSwitchTo(caller.profile, departmentId)) {
      throw new HttpsError("permission-denied", "You don't have access to that department.");
    }

    const fromId = clean(caller.profile.departmentId);
    const deptSnap = await db.collection("departments").doc(departmentId).get();
    if (!deptSnap.exists) throw new HttpsError("not-found", "That department no longer exists.");
    const departmentName = clean((deptSnap.data() as any)?.name) || departmentId;
    if (fromId === departmentId) return { departmentId, departmentName };

    const now = admin.firestore.FieldValue.serverTimestamp();
    const batch = db.batch();
    batch.update(db.collection("users").doc(caller.uid), {
      departmentId,
      department: departmentName,
      departmentName,
      departmentSwitchedAt: now,
    });
    batch.set(db.collection(LOG).doc(), {
      type: "switch",
      userId: caller.uid,
      userName: nameOf(caller.profile, caller.uid),
      fromDepartmentId: fromId || null,
      departmentId,
      departmentName,
      byUid: caller.uid,
      byName: nameOf(caller.profile, caller.uid),
      byRole: clean(caller.profile.role),
      at: now,
    });
    await batch.commit();
    return { departmentId, departmentName };
  }
);
