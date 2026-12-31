import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';
import { db } from './firebase';
import { CALLABLE_CORS } from './config';
import { notifyInApp, uidForParticipant } from './inAppNotifications';
import { departmentIdsForRole, departmentLineage, loadDepartmentRoles } from './departmentRoles';
import { ENGAGEMENT_SETTINGS_DOC, SERVICE_FREEZES, refreshApplication } from './smeIncubationStatus';
import { freezeSummary, isActiveFreeze, normalizeEngagementSettings } from './smeEngagementLogic';

/**
 * Department freezes on an SME's access to services.
 *
 * Any department freezes the SME's access to its own services, with a reason.
 * ROM is told and can lift it at once, without approving it first; the
 * department that froze it (or an admin) can lift it too. ROM and admins can
 * also freeze all services. Freezes are never deleted: lifting one records who,
 * when and why, so smeServiceFreezes is the audit trail.
 *
 * The active freezes are summarised on the application (serviceFreeze,
 * departmentEngagement) by refreshApplication, which also moves the SME to
 * Potential Exit once enough expected departments froze it, and on the SME's
 * users records (servicesFrozenDepartmentIds, servicesFrozenAll), which the
 * web app and Firestore rules read to block those services.
 */

export const FREEZE_CATEGORIES = ['non_response', 'non_cooperation', 'compliance', 'conduct', 'other'] as const;

const ADMIN_ROLES = new Set(['system_admin', 'superadmin', 'admin']);
const NON_STAFF_ROLES = new Set(['incubatee', 'sme', 'applicant', 'participant', 'funder', 'government', 'investor', 'guest', 'learner', 'training_sme']);
const INACTIVE = new Set(['inactive', 'disabled', 'deleted']);

const clean = (value: unknown) => String(value ?? '').trim();
const lower = (value: unknown) => clean(value).toLowerCase();
export const accepted = (row: any) =>
  lower(row.applicationStatus || row.status || row.decision?.status || (row.acceptedAt ? 'accepted' : '')) === 'accepted';

export type Caller = { uid: string; profile: any; name: string; departmentId: string; isAdmin: boolean; isRom: boolean };

export async function staffCaller(request: CallableRequest<any>): Promise<Caller> {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Please sign in again.');
  const profile = (await db.collection('users').doc(request.auth.uid).get()).data() || {};
  const role = lower(profile.role);
  if (clean(profile.participantId) || NON_STAFF_ROLES.has(role) || INACTIVE.has(lower(profile.status)) || !role) {
    throw new HttpsError('permission-denied', 'Only staff can do this.');
  }
  const departmentId = clean(profile.departmentId);
  const romIds = await departmentIdsForRole('rom');
  return {
    uid: request.auth.uid,
    profile,
    name: clean(profile.name || profile.displayName || profile.email) || 'A staff member',
    departmentId,
    isAdmin: ADMIN_ROLES.has(role),
    isRom: !!departmentId && romIds.includes(departmentId),
  };
}

export const activeStaffIn = async (departmentIds: string[], exclude: string[] = []) => {
  const ids = Array.from(new Set(departmentIds.filter(Boolean))).slice(0, 30);
  if (!ids.length) return [];
  const snap = await db.collection('users').where('departmentId', 'in', ids).get();
  return snap.docs.filter(d => !exclude.includes(d.id) && !INACTIVE.has(lower(d.data().status))).map(d => d.id);
};

/** Copies the SME's active freezes (all programmes) onto its logins for the app and rules. */
export async function mirrorFreezesToUsers(participantId: string) {
  if (!participantId) return;
  const [freezes, users] = await Promise.all([
    db.collection(SERVICE_FREEZES).where('participantId', '==', participantId).get(),
    db.collection('users').where('participantId', '==', participantId).get(),
  ]);
  const summary = freezeSummary(freezes.docs.map(d => d.data()).filter(isActiveFreeze));
  const batch = db.batch();
  users.docs.forEach(user => batch.update(user.ref, {
    servicesFrozenDepartmentIds: summary.departmentIds,
    servicesFrozenAll: summary.allServices,
  }));
  if (users.size) await batch.commit();
}

export const companyOf = (app: any) => clean(app.companyName || app.businessName || app.company || app.name) || 'the SME';

export const freezeSmeServices = onCall({ region: 'us-central1', cors: CALLABLE_CORS }, async request => {
  const caller = await staffCaller(request);
  const applicationId = clean(request.data?.applicationId);
  const category = clean(request.data?.category);
  const reason = clean(request.data?.reason);
  const allServices = request.data?.allServices === true;
  if (!applicationId || applicationId.includes('/')) throw new HttpsError('invalid-argument', 'Missing SME.');
  if (!(FREEZE_CATEGORIES as readonly string[]).includes(category)) throw new HttpsError('invalid-argument', 'Choose why the services are frozen.');
  if (reason.length < 5 || reason.length > 1000) throw new HttpsError('invalid-argument', 'Describe the reason (5 to 1,000 characters).');
  if (allServices && !caller.isRom && !caller.isAdmin) {
    throw new HttpsError('permission-denied', 'Only ROM or an administrator can freeze all services.');
  }
  // Admins without a department may name one; everyone else freezes their own.
  const departmentId = allServices ? '' : (caller.isAdmin && clean(request.data?.departmentId)) || caller.departmentId;
  if (!allServices && !departmentId) throw new HttpsError('failed-precondition', 'You need a department to freeze its services.');

  const appSnap = await db.collection('applications').doc(applicationId).get();
  const app = appSnap.data();
  if (!app || !accepted(app)) throw new HttpsError('failed-precondition', 'Only accepted SMEs can have services frozen.');
  if (lower(app.incubationStatus) === 'exited') throw new HttpsError('failed-precondition', 'This SME has exited.');
  const participantId = clean(app.participantId);

  const { departments } = await loadDepartmentRoles();
  const departmentName = allServices ? 'All services' : clean(departments.find(d => d.id === departmentId)?.name) || 'A department';
  const scope = allServices ? 'all' : 'department';

  const ref = db.collection(SERVICE_FREEZES).doc();
  await db.runTransaction(async tx => {
    const existing = await tx.get(db.collection(SERVICE_FREEZES).where('applicationId', '==', applicationId));
    const clash = existing.docs.map(d => d.data()).find(f => isActiveFreeze(f) &&
      (allServices ? lower(f.scope) === 'all' : lower(f.scope) !== 'all' && clean(f.departmentId) === departmentId));
    if (clash) throw new HttpsError('already-exists', `${departmentName} has already frozen this SME.`);
    tx.set(ref, {
      applicationId,
      participantId: participantId || null,
      programId: clean(app.programId) || null,
      companyName: companyOf(app),
      scope,
      departmentId: departmentId || null,
      departmentName,
      category,
      reason,
      status: 'active',
      frozenBy: caller.uid,
      frozenByName: caller.name,
      frozenByDepartmentId: caller.departmentId || null,
      frozenAt: new Date(),
    });
  });

  await refreshApplication(applicationId).catch(error => logger.error('sme_freeze.refresh_failed', { applicationId, error: String(error) }));
  await mirrorFreezesToUsers(participantId).catch(error => logger.error('sme_freeze.mirror_failed', { participantId, error: String(error) }));

  const romIds = await departmentIdsForRole('rom');
  const company = companyOf(app);
  await notifyInApp({
    type: 'sme-service-freeze',
    message: allServices
      ? `${caller.name} froze all services for ${company}: "${reason}"`
      : `${departmentName} froze its services for ${company}: "${reason}". ROM can lift this from the SME's page.`,
    recipientIds: await activeStaffIn(romIds, [caller.uid]),
    link: `/participants?sme=${encodeURIComponent(participantId || applicationId)}`,
    freezeId: ref.id,
    programId: clean(app.programId) || null,
  });
  const smeUid = await uidForParticipant(participantId, clean(app.email));
  await notifyInApp({
    type: 'sme-service-freeze',
    message: allServices
      ? 'Your access to programme services is on hold. Please contact the programme team.'
      : `Your access to ${departmentName} services is on hold. Please contact the programme team.`,
    recipientIds: [smeUid],
    link: '/incubatee',
    programId: clean(app.programId) || null,
  });
  logger.info('sme_freeze.created', { freezeId: ref.id, applicationId, scope, departmentId });
  return { freezeId: ref.id };
});

export const liftSmeServiceFreeze = onCall({ region: 'us-central1', cors: CALLABLE_CORS }, async request => {
  const caller = await staffCaller(request);
  const freezeId = clean(request.data?.freezeId);
  const reason = clean(request.data?.reason);
  if (!freezeId || freezeId.includes('/')) throw new HttpsError('invalid-argument', 'Missing freeze.');
  if (reason.length < 3 || reason.length > 1000) throw new HttpsError('invalid-argument', 'Say why the freeze is lifted (3 to 1,000 characters).');

  const ref = db.collection(SERVICE_FREEZES).doc(freezeId);
  const { departments } = await loadDepartmentRoles();
  const freeze = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const data = snap.data();
    if (!data) throw new HttpsError('not-found', 'Freeze not found.');
    if (!isActiveFreeze(data)) throw new HttpsError('failed-precondition', 'This freeze has already been lifted.');
    const ownDepartment = lower(data.scope) !== 'all' && !!caller.departmentId &&
      departmentLineage(caller.departmentId, departments).includes(clean(data.departmentId));
    if (!(caller.isRom || caller.isAdmin || ownDepartment)) {
      throw new HttpsError('permission-denied', 'Only ROM, the department that froze it or an administrator can lift this freeze.');
    }
    tx.update(ref, { status: 'lifted', liftedBy: caller.uid, liftedByName: caller.name, liftedAt: new Date(), liftReason: reason });
    return data;
  });

  await refreshApplication(clean(freeze.applicationId)).catch(error => logger.error('sme_freeze.refresh_failed', { freezeId, error: String(error) }));
  await mirrorFreezesToUsers(clean(freeze.participantId)).catch(error => logger.error('sme_freeze.mirror_failed', { freezeId, error: String(error) }));

  // Tell the department that froze it (and its freezer) when someone else lifted it.
  const told = await activeStaffIn([clean(freeze.departmentId), clean(freeze.frozenByDepartmentId)], [caller.uid]);
  await notifyInApp({
    type: 'sme-service-freeze-lifted',
    message: `${caller.name} lifted the ${freeze.departmentName} freeze on ${freeze.companyName}: "${reason}"`,
    recipientIds: Array.from(new Set([...told, freeze.frozenBy !== caller.uid ? freeze.frozenBy : null])),
    link: `/participants?sme=${encodeURIComponent(clean(freeze.participantId) || clean(freeze.applicationId))}`,
    freezeId,
    programId: clean(freeze.programId) || null,
  });
  const smeUid = await uidForParticipant(clean(freeze.participantId));
  await notifyInApp({
    type: 'sme-service-freeze-lifted',
    message: lower(freeze.scope) === 'all'
      ? 'Your access to programme services has been restored.'
      : `Your access to ${freeze.departmentName} services has been restored.`,
    recipientIds: [smeUid],
    link: '/incubatee',
    programId: clean(freeze.programId) || null,
  });
  logger.info('sme_freeze.lifted', { freezeId });
  return { ok: true };
});

/**
 * Which departments an SME should work with (per programme, or the default),
 * the share of them whose freezes make it a Potential Exit, and how long a
 * department may go without participation before it counts as neglected.
 */
export const saveSmeEngagementSettings = onCall({ region: 'us-central1', cors: CALLABLE_CORS, timeoutSeconds: 300 }, async request => {
  const caller = await staffCaller(request);
  if (!caller.isRom && !caller.isAdmin) throw new HttpsError('permission-denied', 'Only ROM or an administrator can change these settings.');
  const programId = clean(request.data?.programId);
  if (programId.includes('/')) throw new HttpsError('invalid-argument', 'Invalid programme.');
  const { departments } = await loadDepartmentRoles();
  const known = new Set(departments.map(d => d.id));
  const requestedIds: unknown[] = Array.isArray(request.data?.departmentIds) ? request.data.departmentIds : [];
  const departmentIds = Array.from(new Set(requestedIds.map(clean))).filter(id => known.has(id));

  const ref = db.collection('systemSettings').doc(ENGAGEMENT_SETTINGS_DOC);
  const current = normalizeEngagementSettings((await ref.get()).data());
  const next = normalizeEngagementSettings({
    ...current,
    freezeShare: request.data?.freezeShare ?? current.freezeShare,
    neglectDays: request.data?.neglectDays ?? current.neglectDays,
    defaultDepartmentIds: programId ? current.defaultDepartmentIds : departmentIds,
    programs: programId ? { ...current.programs, [programId]: departmentIds } : current.programs,
  });
  await ref.set({ ...next, updatedAt: new Date(), updatedBy: caller.uid, updatedByName: caller.name });

  // Re-check the programme's SMEs now; everyone else is picked up by the daily check.
  let refreshed = 0;
  if (programId) {
    const apps = await db.collection('applications').where('programId', '==', programId).get();
    const eligible = apps.docs.filter(app => accepted(app.data()));
    for (let i = 0; i < eligible.length; i += 10) {
      await Promise.all(eligible.slice(i, i + 10).map(app => refreshApplication(app.id).catch(() => null)));
      refreshed += eligible.slice(i, i + 10).length;
    }
  }
  return { settings: next, refreshed };
});
