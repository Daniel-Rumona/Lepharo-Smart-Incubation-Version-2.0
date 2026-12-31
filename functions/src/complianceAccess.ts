import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import { admin, db } from "./firebase";
import { CALLABLE_CORS } from "./config";
import { notifyInApp } from "./inAppNotifications";
import { scheduledJob } from "./cronHeartbeat";

/**
 * Who may do what with a programme's compliance documents.
 *
 * Each programme document has one owning department (programRequirements
 * row ownerDepartmentId, set on the Programs page) and optional viewer
 * departments (viewerDepartmentIds). The owner verifies; viewers open the
 * file; other departments see the status only. This file handles the rest:
 *
 *  - access requests: a department asks to view a document's files. The
 *    project admin decides; the owning department is told. Approval adds the
 *    department to the document's viewers for the whole programme.
 *  - flags: any department raises a concern about one SME's document with
 *    the department that owns it, without changing its status.
 *  - the access log: every time staff open or download a compliance file.
 *
 * All writes go through here so the records can't be edited after the fact.
 */

const REQUESTS = "complianceAccessRequests";
const FLAGS = "complianceFlags";
const ACCESS_LOG = "complianceAccessLog";

const NON_STAFF_ROLES = new Set(["incubatee", "sme", "applicant", "participant", "funder", "government", "investor", "guest", "learner"]);
const PROGRAM_ADMIN_ROLES = new Set(["projectadmin", "operations", "systemadmin", "superadmin"]);
const INACTIVE = new Set(["inactive", "disabled", "deleted"]);

const clean = (value: unknown) => String(value ?? "").trim();
const lower = (value: unknown) => clean(value).toLowerCase();
const roleKey = (role: unknown) => lower(role).replace(/[\s_-]+/g, "");

/** Same as normalizeComplianceId in src/services/complianceResolver.ts. */
const normalizeId = (value: unknown) =>
  lower(value)
    .replace(/[_\s]+/g, "-")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

/** complianceRequirementKey for an upload row, as the app computes it. */
const uploadKeyOf = (row: any) =>
  `upload:${normalizeId(row?.presetId || row?.key || row?.preset || row?.id || row?.title)}`;

const isAgreementRow = (row: any) =>
  lower(row?.kind || row?.type) === "agreement" || Boolean(row?.agreementId);

type Caller = { uid: string; profile: any; name: string };

async function staffCaller(request: CallableRequest<any>): Promise<Caller> {
  if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in again.");
  const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  if (clean(profile.participantId) || NON_STAFF_ROLES.has(roleKey(profile.role)) || INACTIVE.has(lower(profile.status))) {
    throw new HttpsError("permission-denied", "Only staff can do this.");
  }
  return {
    uid: request.auth.uid,
    profile,
    name: clean(profile.name || profile.displayName || profile.email) || "A staff member",
  };
}

const isProgramAdmin = (profile: any) => PROGRAM_ADMIN_ROLES.has(roleKey(profile?.role));

type Department = { id: string; name: string; parentId: string };

async function loadDepartments(): Promise<Map<string, Department>> {
  const snap = await db.collection("departments").get();
  return new Map(
    snap.docs.map((d) => {
      const data = d.data() as any;
      return [d.id, { id: d.id, name: clean(data.name) || d.id, parentId: clean(data.parentDepartmentId || data.parentDeptId) }];
    })
  );
}

/** The department followed by its parents: a sub-department shares its parent's documents. */
const lineageOf = (departmentId: string, departments: Map<string, Department>) => {
  const lineage: string[] = [];
  let current = clean(departmentId);
  while (current && !lineage.includes(current)) {
    lineage.push(current);
    current = departments.get(current)?.parentId || "";
  }
  return lineage;
};

async function monitoringDepartmentId(): Promise<string> {
  const roles = (await db.collection("systemSettings").doc("departmentRoles").get()).data() || {};
  return clean((roles as any).monitoring);
}

type ProgramDocument = {
  program: any;
  rows: any[];
  index: number;
  row: any;
  ownerDepartmentId: string;
};

/**
 * The programme's requirement row for a document key, with its owner: the one
 * assigned on the programme, else the single department whose old department
 * setup tracked it (see resolveRequirementOwners in the app).
 */
async function programDocument(programId: string, requirementKey: string): Promise<ProgramDocument> {
  if (!programId || !requirementKey) throw new HttpsError("invalid-argument", "Missing programme or document.");
  const programSnap = await db.collection("programs").doc(programId).get();
  if (!programSnap.exists) throw new HttpsError("not-found", "Programme not found.");
  const program = programSnap.data() || {};
  const rows: any[] = Array.isArray(program.programRequirements) ? program.programRequirements : [];
  const index = rows.findIndex((row) => !isAgreementRow(row) && uploadKeyOf(row) === requirementKey);
  if (index < 0) {
    throw new HttpsError(
      "failed-precondition",
      "This document isn't on the programme's own list yet. Open the programme on the Programs page and save its required documents first."
    );
  }
  const row = rows[index];

  let ownerDepartmentId = clean(row.ownerDepartmentId);
  if (!ownerDepartmentId && !Object.prototype.hasOwnProperty.call(row, "ownerDepartmentId")) {
    const setups = await db.collection("programs").doc(programId).collection("deptRequirements").get();
    const users = setups.docs
      .filter((d) => {
        const docs = (d.data() as any)?.requiredDocuments;
        return Array.isArray(docs) && docs.some((item: any) => !isAgreementRow(item) && uploadKeyOf(item) === requirementKey);
      })
      .map((d) => d.id);
    if (users.length === 1) ownerDepartmentId = users[0];
  }

  return { program, rows, index, row, ownerDepartmentId };
}

async function staffInDepartment(departmentId: string, excludeUid?: string): Promise<string[]> {
  if (!departmentId) return [];
  const snap = await db.collection("users").where("departmentId", "==", departmentId).get();
  return snap.docs
    .filter((d) => d.id !== excludeUid && !INACTIVE.has(lower((d.data() as any).status)))
    .map((d) => d.id);
}

/** Project admins for a programme: those at its branch, else all of them. */
async function projectAdminsFor(program: any): Promise<string[]> {
  const snap = await db.collection("users").where("role", "in", ["projectadmin", "projectAdmin", "Project Admin", "project admin"]).get();
  const active = snap.docs.filter((d) => !INACTIVE.has(lower((d.data() as any).status)));
  const branch = clean(program?.normalizedAssignedBranchId || program?.branchId || program?.assignedBranch?.id || program?.assignedBranchId);
  const atBranch = branch
    ? active.filter((d) => {
      const u = d.data() as any;
      return [u.assignedBranch, u.branchId, u.assignedBranchId].map(clean).includes(branch);
    })
    : [];
  return (atBranch.length ? atBranch : active).map((d) => d.id);
}

const programNameOf = (program: any) => clean(program?.name || program?.title) || "the programme";
const titleOf = (row: any) => clean(row?.title || row?.name) || "a document";

type Access = "manage" | "view" | "status";

async function accessOf(caller: Caller, doc: ProgramDocument, departments: Map<string, Department>): Promise<Access> {
  const lineage = lineageOf(clean(caller.profile.departmentId), departments);
  const monitoring = await monitoringDepartmentId();
  if (monitoring && lineage.includes(monitoring)) return "manage";
  if (doc.ownerDepartmentId && lineage.includes(doc.ownerDepartmentId)) return "manage";
  const viewers: string[] = Array.isArray(doc.row.viewerDepartmentIds) ? doc.row.viewerDepartmentIds.map(clean) : [];
  if (viewers.some((id) => lineage.includes(id))) return "view";
  return "status";
}

// ── Access requests ──────────────────────────────────────────────────────────

export const requestComplianceDocumentAccess = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    const caller = await staffCaller(request);
    const programId = clean(request.data?.programId);
    const requirementKey = clean(request.data?.requirementKey);
    const reason = clean(request.data?.reason).slice(0, 1000);
    const departmentId = clean(caller.profile.departmentId);
    if (!departmentId) throw new HttpsError("failed-precondition", "Your profile has no department.");
    if (reason.length < 5) throw new HttpsError("invalid-argument", "Say briefly why your department needs to see it.");

    const [doc, departments] = await Promise.all([programDocument(programId, requirementKey), loadDepartments()]);
    if ((await accessOf(caller, doc, departments)) !== "status") {
      throw new HttpsError("already-exists", "Your department can already open this document.");
    }

    const pending = await db.collection(REQUESTS)
      .where("programId", "==", programId)
      .where("requirementKey", "==", requirementKey)
      .where("departmentId", "==", departmentId)
      .where("status", "==", "pending")
      .limit(1)
      .get();
    if (!pending.empty) return { requestId: pending.docs[0].id, alreadyPending: true };

    const departmentName = departments.get(departmentId)?.name || clean(caller.profile.department) || "A department";
    const ownerName = doc.ownerDepartmentId ? departments.get(doc.ownerDepartmentId)?.name || "" : "";
    const title = titleOf(doc.row);
    const programName = programNameOf(doc.program);

    const ref = await db.collection(REQUESTS).add({
      programId,
      programName,
      requirementKey,
      documentTitle: title,
      departmentId,
      departmentName,
      ownerDepartmentId: doc.ownerDepartmentId || null,
      ownerDepartmentName: ownerName || null,
      reason,
      status: "pending",
      requestedBy: caller.uid,
      requestedByName: caller.name,
      createdAt: new Date(),
    });

    const [admins, owners] = await Promise.all([
      projectAdminsFor(doc.program),
      staffInDepartment(doc.ownerDepartmentId, caller.uid),
    ]);
    await notifyInApp({
      type: "compliance-access-request",
      message: `${departmentName} asked to view ${title} files in ${programName}: "${reason}"`,
      recipientIds: admins,
      link: "/programs?access=requests",
      requestId: ref.id,
      programId,
    });
    await notifyInApp({
      type: "compliance-access-request-owner",
      message: `${departmentName} asked to view ${title} files in ${programName}, which your department manages. The project admin decides.`,
      recipientIds: owners.filter((id) => !admins.includes(id)),
      link: "/compliance",
      requestId: ref.id,
      programId,
    });

    logger.info("compliance_access.requested", { requestId: ref.id, programId, requirementKey, departmentId });
    return { requestId: ref.id, alreadyPending: false };
  }
);

export const decideComplianceDocumentAccess = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    const caller = await staffCaller(request);
    if (!isProgramAdmin(caller.profile)) {
      throw new HttpsError("permission-denied", "Only the project admin can decide access requests.");
    }
    const requestId = clean(request.data?.requestId);
    const approve = request.data?.approve === true;
    const note = clean(request.data?.note).slice(0, 1000);
    if (!requestId) throw new HttpsError("invalid-argument", "Missing request.");

    const requestRef = db.collection(REQUESTS).doc(requestId);
    const decided = await db.runTransaction(async (tx) => {
      const requestSnap = await tx.get(requestRef);
      if (!requestSnap.exists) throw new HttpsError("not-found", "Request not found.");
      const accessRequest = requestSnap.data() as any;
      if (accessRequest.status !== "pending") throw new HttpsError("failed-precondition", "This request was already decided.");

      if (approve) {
        const programRef = db.collection("programs").doc(accessRequest.programId);
        const programSnap = await tx.get(programRef);
        const rows: any[] = Array.isArray(programSnap.data()?.programRequirements)
          ? [...programSnap.data()!.programRequirements]
          : [];
        const index = rows.findIndex((row) => !isAgreementRow(row) && uploadKeyOf(row) === accessRequest.requirementKey);
        if (index < 0) {
          throw new HttpsError("failed-precondition", "The document is no longer on the programme's list.");
        }
        const viewers = new Set<string>((rows[index].viewerDepartmentIds || []).map(clean).filter(Boolean));
        viewers.add(accessRequest.departmentId);
        rows[index] = { ...rows[index], viewerDepartmentIds: Array.from(viewers) };
        tx.update(programRef, { programRequirements: rows, updatedAt: new Date() });
      }

      tx.update(requestRef, {
        status: approve ? "approved" : "declined",
        decisionNote: note || null,
        decidedBy: caller.uid,
        decidedByName: caller.name,
        decidedAt: new Date(),
      });
      return accessRequest;
    });

    const verdict = approve ? "approved" : "declined";
    await notifyInApp({
      type: "compliance-access-decision",
      message: `Your request to view ${decided.documentTitle} files in ${decided.programName} was ${verdict}${note ? `: "${note}"` : "."}`,
      recipientIds: [decided.requestedBy],
      link: "/compliance",
      requestId,
      programId: clean(decided.programId) || null,
    });
    if (approve && decided.ownerDepartmentId) {
      await notifyInApp({
        type: "compliance-access-decision-owner",
        message: `${decided.departmentName} can now view ${decided.documentTitle} files in ${decided.programName}.`,
        recipientIds: await staffInDepartment(decided.ownerDepartmentId),
        link: "/compliance",
        requestId,
        programId: clean(decided.programId) || null,
      });
    }

    logger.info("compliance_access.decided", { requestId, approve });
    return { ok: true };
  }
);

// ── Flags ────────────────────────────────────────────────────────────────────

export const flagComplianceDocument = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    const caller = await staffCaller(request);
    const programId = clean(request.data?.programId);
    const requirementKey = clean(request.data?.requirementKey);
    const participantId = clean(request.data?.participantId);
    const participantName = clean(request.data?.participantName).slice(0, 200);
    const note = clean(request.data?.note).slice(0, 2000);
    if (!participantId) throw new HttpsError("invalid-argument", "Missing SME.");
    if (note.length < 5) throw new HttpsError("invalid-argument", "Describe the concern.");

    const [doc, departments] = await Promise.all([programDocument(programId, requirementKey), loadDepartments()]);
    if ((await accessOf(caller, doc, departments)) === "manage") {
      throw new HttpsError("failed-precondition", "Your department manages this document: review it directly.");
    }

    const departmentId = clean(caller.profile.departmentId);
    const departmentName = departments.get(departmentId)?.name || clean(caller.profile.department) || "A department";
    // No owner yet: M&E handles the document, so the flag goes there.
    const handlerId = doc.ownerDepartmentId || (await monitoringDepartmentId());
    const title = titleOf(doc.row);
    const programName = programNameOf(doc.program);

    const ref = await db.collection(FLAGS).add({
      programId,
      programName,
      participantId,
      participantName: participantName || null,
      requirementKey,
      documentTitle: title,
      ownerDepartmentId: handlerId || null,
      ownerDepartmentName: handlerId ? departments.get(handlerId)?.name || null : null,
      departmentId: departmentId || null,
      departmentName,
      note,
      status: "open",
      raisedBy: caller.uid,
      raisedByName: caller.name,
      createdAt: new Date(),
    });

    await notifyInApp({
      type: "compliance-flag",
      message: `${departmentName} flagged ${participantName || "an SME"}'s ${title} (${programName}): "${note}"`,
      recipientIds: await staffInDepartment(handlerId, caller.uid),
      link: "/compliance",
      flagId: ref.id,
      programId,
    });

    logger.info("compliance_flag.raised", { flagId: ref.id, programId, requirementKey, participantId });
    return { flagId: ref.id };
  }
);

export const resolveComplianceFlag = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    const caller = await staffCaller(request);
    const flagId = clean(request.data?.flagId);
    const resolution = clean(request.data?.resolution).slice(0, 2000);
    if (!flagId) throw new HttpsError("invalid-argument", "Missing flag.");

    const flagRef = db.collection(FLAGS).doc(flagId);
    const flagSnap = await flagRef.get();
    if (!flagSnap.exists) throw new HttpsError("not-found", "Flag not found.");
    const flag = flagSnap.data() as any;
    if (flag.status !== "open") throw new HttpsError("failed-precondition", "This flag is already closed.");

    const departments = await loadDepartments();
    const lineage = lineageOf(clean(caller.profile.departmentId), departments);
    const monitoring = await monitoringDepartmentId();
    const allowed = isProgramAdmin(caller.profile) ||
      (flag.ownerDepartmentId && lineage.includes(flag.ownerDepartmentId)) ||
      (monitoring && lineage.includes(monitoring)) ||
      flag.raisedBy === caller.uid;
    if (!allowed) throw new HttpsError("permission-denied", "Only the department that manages this document can close the flag.");

    await flagRef.update({
      status: "resolved",
      resolution: resolution || null,
      resolvedBy: caller.uid,
      resolvedByName: caller.name,
      resolvedAt: new Date(),
    });

    if (flag.raisedBy !== caller.uid) {
      await notifyInApp({
        type: "compliance-flag-resolved",
        message: `Your flag on ${flag.participantName || "an SME"}'s ${flag.documentTitle} was closed${resolution ? `: "${resolution}"` : "."}`,
        recipientIds: [flag.raisedBy],
        link: "/compliance",
        flagId,
        programId: clean(flag.programId) || null,
      });
    }
    return { ok: true };
  }
);

// ── Access log ───────────────────────────────────────────────────────────────

export const logComplianceDocumentAccess = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    const caller = await staffCaller(request);
    const action = request.data?.action === "download" ? "download" : "view";
    const departmentId = clean(caller.profile.departmentId);
    let departmentName = clean(caller.profile.department);
    if (departmentId && !departmentName) {
      departmentName = clean((await db.collection("departments").doc(departmentId).get()).data()?.name);
    }

    await db.collection(ACCESS_LOG).add({
      programId: clean(request.data?.programId) || null,
      participantId: clean(request.data?.participantId) || null,
      participantName: clean(request.data?.participantName).slice(0, 200) || null,
      requirementKey: clean(request.data?.requirementKey) || null,
      documentTitle: clean(request.data?.documentTitle).slice(0, 200) || null,
      action,
      uid: caller.uid,
      userName: caller.name,
      role: clean(caller.profile.role) || null,
      departmentId: departmentId || null,
      departmentName: departmentName || null,
      at: new Date(),
    });
    return { ok: true };
  }
);

// ── Department documents ─────────────────────────────────────────────────────
//
// A department may add a document of its own to a programme's list. It is an
// ordinary programRequirements row (so the SME, reports and expiry reminders
// all pick it up), owned by that department and marked with addedBy* so the
// SME sees "Required by …" and the project admin can review or remove it on
// the Programs page.

/** complianceTitleKey in the app: loose title comparison. */
const titleKeyOf = (value: unknown) =>
  lower(value)
    .replace(/\(signed\)/g, "")
    .replace(/\b(docs|documents)\b/g, "document")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * The programme's requirement rows, as the app resolves them: its own list,
 * else its older requiredDocs, else the shared default. Adding a document to
 * a programme without its own list first copies that list in, so the
 * programme keeps everything it had.
 */
async function requirementRowsFor(programId: string, program: any): Promise<any[]> {
  if (Array.isArray(program?.programRequirements) && program.programRequirements.length) {
    return program.programRequirements;
  }
  const legacy = await db.collection("programs").doc(programId).collection("requiredDocs").get();
  if (!legacy.empty) {
    return legacy.docs.map((d) => {
      const row = d.data() as any;
      const isAgreement = row.type === "agreement";
      return {
        id: d.id,
        key: d.id,
        title: row.title || d.id,
        isOnboarding: true,
        kind: isAgreement ? "agreement" : "upload",
        ...(isAgreement ? { agreementId: row.agreementId || d.id } : {}),
        hasExpiry: Boolean(row.expiryRule),
        expiryMonths: row.expiryRule?.months ?? null,
        requiredAtApplication: Boolean(row.mandatory),
      };
    });
  }
  const defaults = (await db.collection("systemSettings").doc("defaultProgramRequirements").get()).data()?.requirements;
  return Array.isArray(defaults) ? defaults : [];
}

type DocumentInput = { title: string; description: string; hasExpiry: boolean; expiryMonths: number | null };

const documentInput = (data: any): DocumentInput => {
  const title = clean(data?.title).slice(0, 120);
  const description = clean(data?.description).slice(0, 500);
  const hasExpiry = data?.hasExpiry === true;
  const months = Math.round(Number(data?.expiryMonths));
  if (title.length < 3) throw new HttpsError("invalid-argument", "Give the document a name.");
  if (hasExpiry && !(months >= 1 && months <= 120)) {
    throw new HttpsError("invalid-argument", "Set how many months it stays valid (1 to 120).");
  }
  return { title, description, hasExpiry, expiryMonths: hasExpiry ? months : null };
};

/** A row that is already this document, by key or by title. */
const duplicateOf = (rows: any[], title: string, exceptIndex = -1) => {
  const key = `upload:${normalizeId(title)}`;
  const titleKey = titleKeyOf(title);
  return rows.find((row, index) =>
    index !== exceptIndex &&
    !isAgreementRow(row) &&
    (uploadKeyOf(row) === key || titleKeyOf(row.title || row.name) === titleKey)
  );
};

export const addDepartmentComplianceDocument = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    const caller = await staffCaller(request);
    const programId = clean(request.data?.programId);
    const input = documentInput(request.data);
    const departmentId = clean(caller.profile.departmentId);
    if (!programId) throw new HttpsError("invalid-argument", "Pick a programme first.");
    if (!departmentId) throw new HttpsError("failed-precondition", "Your profile has no department.");

    const departments = await loadDepartments();
    const departmentName = departments.get(departmentId)?.name || clean(caller.profile.department) || "A department";
    const programRef = db.collection("programs").doc(programId);

    const result = await db.runTransaction(async (tx) => {
      const programSnap = await tx.get(programRef);
      if (!programSnap.exists) throw new HttpsError("not-found", "Programme not found.");
      const program = programSnap.data() || {};
      const rows = [...(await requirementRowsFor(programId, program))];

      const existing = duplicateOf(rows, input.title);
      if (existing) {
        throw new HttpsError(
          "already-exists",
          `"${clean(existing.title) || input.title}" is already on this programme's list. Ask for access to it instead of adding it again.`
        );
      }

      const keys = new Set(rows.map((row) => normalizeId(row.key || row.presetId || row.id || row.title)));
      const base = normalizeId(input.title) || "document";
      let key = base;
      for (let n = 2; keys.has(key); n++) key = `${base}-${n}`;

      const row = {
        id: key,
        key,
        title: input.title,
        ...(input.description ? { description: input.description } : {}),
        isOnboarding: true,
        kind: "upload",
        hasExpiry: input.hasExpiry,
        expiryMonths: input.expiryMonths,
        requiredAtApplication: false,
        ownerDepartmentId: departmentId,
        addedByDepartmentId: departmentId,
        addedByDepartmentName: departmentName,
        addedBy: caller.uid,
        addedByName: caller.name,
        addedAt: new Date().toISOString(),
      };
      tx.update(programRef, { programRequirements: [...rows, row], updatedAt: new Date() });
      return { key: `upload:${key}`, program };
    });

    await notifyInApp({
      type: "compliance-department-document",
      message: `${departmentName} added "${input.title}" to ${programNameOf(result.program)}'s required documents. Every SME in the programme now needs it.`,
      recipientIds: await projectAdminsFor(result.program),
      link: "/programs",
      programId,
    });
    logger.info("compliance_department_document.added", { programId, departmentId, key: result.key });
    return { requirementKey: result.key };
  }
);

/** Edit or remove a document the caller's department added (or any, for the project admin). */
async function changeDepartmentDocument(
  request: CallableRequest<any>,
  change: (rows: any[], index: number) => any[]
) {
  const caller = await staffCaller(request);
  const programId = clean(request.data?.programId);
  const requirementKey = clean(request.data?.requirementKey);
  if (!programId || !requirementKey) throw new HttpsError("invalid-argument", "Missing programme or document.");

  const departments = await loadDepartments();
  const lineage = lineageOf(clean(caller.profile.departmentId), departments);
  const programRef = db.collection("programs").doc(programId);

  await db.runTransaction(async (tx) => {
    const programSnap = await tx.get(programRef);
    const rows: any[] = Array.isArray(programSnap.data()?.programRequirements)
      ? [...programSnap.data()!.programRequirements]
      : [];
    const index = rows.findIndex((row) => !isAgreementRow(row) && uploadKeyOf(row) === requirementKey);
    if (index < 0) throw new HttpsError("not-found", "The document is no longer on the programme's list.");
    const addedBy = clean(rows[index].addedByDepartmentId);
    if (!addedBy) {
      throw new HttpsError("permission-denied", "The project admin set this document up; change it on the Programs page.");
    }
    if (!lineage.includes(addedBy) && !isProgramAdmin(caller.profile)) {
      throw new HttpsError("permission-denied", "Only the department that added this document can change it.");
    }
    tx.update(programRef, { programRequirements: change(rows, index), updatedAt: new Date() });
  });
}

export const updateDepartmentComplianceDocument = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    const input = documentInput(request.data);
    await changeDepartmentDocument(request, (rows, index) => {
      const existing = duplicateOf(rows, input.title, index);
      if (existing) {
        throw new HttpsError("already-exists", `"${clean(existing.title)}" is already on this programme's list.`);
      }
      const next = [...rows];
      const { description: _old, ...rest } = next[index];
      next[index] = {
        ...rest,
        title: input.title,
        ...(input.description ? { description: input.description } : {}),
        hasExpiry: input.hasExpiry,
        expiryMonths: input.expiryMonths,
      };
      return next;
    });
    return { ok: true };
  }
);

export const removeDepartmentComplianceDocument = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    await changeDepartmentDocument(request, (rows, index) => rows.filter((_, i) => i !== index));
    logger.info("compliance_department_document.removed", {
      programId: clean(request.data?.programId),
      requirementKey: clean(request.data?.requirementKey),
    });
    return { ok: true };
  }
);

// ── Opening files ────────────────────────────────────────────────────────────
//
// Compliance uploads are opened through here, never through a stored link:
// the caller's access is checked against the document's owner and viewers,
// the open is logged, and a link that expires in minutes is returned.

/** Where compliance uploads live. Nothing outside these is served here. */
const COMPLIANCE_PREFIXES = ["compliance/", "participant_documents/", "compliance-documents/"];
const LINK_TTL_MS = 10 * 60 * 1000;
const MAX_INLINE_BYTES = 12 * 1024 * 1024;

/** The bucket path a stored link or path points at, if it is in this bucket. */
export const storagePathOf = (value: unknown, bucketName: string): string | null => {
  const raw = clean(value);
  if (!raw) return null;
  try {
    if (raw.startsWith("gs://")) {
      const rest = raw.slice(5);
      const slash = rest.indexOf("/");
      return slash > 0 && rest.slice(0, slash) === bucketName ? rest.slice(slash + 1) : null;
    }
    if (/^https?:\/\//i.test(raw)) {
      const url = new URL(raw);
      const firebase = url.pathname.match(/^\/v0\/b\/([^/]+)\/o\/(.+)$/);
      if (firebase) return firebase[1] === bucketName ? decodeURIComponent(firebase[2]) : null;
      const gcs = url.pathname.match(/^\/([^/]+)\/(.+)$/);
      if (url.hostname === "storage.googleapis.com" && gcs) return gcs[1] === bucketName ? decodeURIComponent(gcs[2]) : null;
      return null;
    }
    return raw.replace(/^\/+/, "");
  } catch {
    return null;
  }
};

const FILE_FIELDS = ["url", "storagePath", "fileUrl", "fileURL", "downloadURL", "filePath", "path", "pdfPath", "pdfUrl"];

/** The application's compliance documents: the subcollection, then the embedded arrays. */
async function complianceDocumentsOf(applicationId: string, application: any): Promise<any[]> {
  const [sub, participant] = await Promise.all([
    db.collection("applications").doc(applicationId).collection("complianceDocuments").get(),
    clean(application.participantId)
      ? db.collection("participants").doc(clean(application.participantId)).get()
      : Promise.resolve(null),
  ]);
  const embedded = [
    ...(Array.isArray(participant?.data()?.complianceDocuments) ? participant!.data()!.complianceDocuments : []),
    ...(Array.isArray(application.complianceDocuments) ? application.complianceDocuments : []),
  ];
  return [...sub.docs.map((d) => d.data()), ...embedded];
}

/** The programme row a stored document belongs to: by key, then by title. */
const rowForDocument = (rows: any[], document: any) => {
  const keys = new Set(
    [document.slug, document.presetId, document.preset, document.templateId, document.type, document.documentName, document.title]
      .map((value) => `upload:${normalizeId(value)}`)
      .filter((key) => key !== "upload:")
  );
  const titles = new Set(
    [document.documentName, document.type, document.title, document.name].map(titleKeyOf).filter(Boolean)
  );
  return rows.find((row) => !isAgreementRow(row) && keys.has(uploadKeyOf(row))) ||
    rows.find((row) => !isAgreementRow(row) && titles.has(titleKeyOf(row.title || row.name)));
};

export const openComplianceFile = onCall(
  { region: "us-central1", cors: CALLABLE_CORS, memory: "512MiB" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in again.");
    const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
    const applicationId = clean(request.data?.applicationId);
    const fileRef = clean(request.data?.file);
    const action = request.data?.action === "download" ? "download" : "view";
    if (!applicationId || !fileRef) throw new HttpsError("invalid-argument", "Missing application or file.");

    const bucket = admin.storage().bucket();
    const path = storagePathOf(fileRef, bucket.name);
    const applicationSnap = await db.collection("applications").doc(applicationId).get();
    if (!applicationSnap.exists) throw new HttpsError("not-found", "Application not found.");
    const application = applicationSnap.data() || {};

    // The file must be one of this application's documents.
    const documents = await complianceDocumentsOf(applicationId, application);
    const document = documents.find((item) =>
      FILE_FIELDS.some((field) => {
        const value = clean(item?.[field]);
        if (!value) return false;
        return value === fileRef || (path !== null && storagePathOf(value, bucket.name) === path);
      })
    );
    if (!document) throw new HttpsError("not-found", "That file isn't one of this SME's compliance documents.");

    // Who may open it: the SME itself; the project admin and operations; M&E;
    // the department that manages the document and those that may view it.
    const isOwnSme = clean(profile.participantId) !== "" && clean(profile.participantId) === clean(application.participantId);
    const programId = clean(application.programId);
    const programSnap = programId ? await db.collection("programs").doc(programId).get() : null;
    const program = programSnap?.data() || {};
    let row: any = null;
    let allowed = isOwnSme || isProgramAdmin(profile);
    if (!allowed) {
      if (clean(profile.participantId) || NON_STAFF_ROLES.has(roleKey(profile.role)) || INACTIVE.has(lower(profile.status))) {
        throw new HttpsError("permission-denied", "You can't open this file.");
      }
      const departments = await loadDepartments();
      const lineage = lineageOf(clean(profile.departmentId), departments);
      const monitoring = await monitoringDepartmentId();
      row = programId ? rowForDocument(await requirementRowsFor(programId, program), document) : null;
      let owner = clean(row?.ownerDepartmentId);
      if (row && !owner && !Object.prototype.hasOwnProperty.call(row, "ownerDepartmentId") && programId) {
        const setups = await db.collection("programs").doc(programId).collection("deptRequirements").get();
        const key = uploadKeyOf(row);
        const users = setups.docs
          .filter((d) => ((d.data() as any)?.requiredDocuments || []).some((item: any) => !isAgreementRow(item) && uploadKeyOf(item) === key))
          .map((d) => d.id);
        if (users.length === 1) owner = users[0];
      }
      const viewers: string[] = Array.isArray(row?.viewerDepartmentIds) ? row.viewerDepartmentIds.map(clean) : [];
      allowed = Boolean(
        (monitoring && lineage.includes(monitoring)) ||
        (owner && lineage.includes(owner)) ||
        viewers.some((id) => lineage.includes(id))
      );
    }
    if (!allowed) {
      throw new HttpsError(
        "permission-denied",
        "Your department can see this document's status but not open it. Use Request access to ask the project admin."
      );
    }

    const title = clean(row?.title || document.documentName || document.type || document.title) || "Document";
    const participantName = clean(application.beneficiaryName || application.companyName || application.participantName);
    let departmentName = clean(profile.department);
    if (!departmentName && clean(profile.departmentId)) {
      departmentName = clean((await db.collection("departments").doc(clean(profile.departmentId)).get()).data()?.name);
    }
    await db.collection(ACCESS_LOG).add({
      programId: programId || null,
      applicationId,
      participantId: clean(application.participantId) || null,
      participantName: participantName || null,
      requirementKey: row ? uploadKeyOf(row) : null,
      documentTitle: title,
      action,
      uid: request.auth.uid,
      userName: clean(profile.name || profile.displayName || profile.email) || null,
      role: clean(profile.role) || null,
      departmentId: clean(profile.departmentId) || null,
      departmentName: departmentName || null,
      at: new Date(),
    });

    // A link outside this bucket (older records) can't be narrowed: hand it back.
    if (path === null) {
      if (/^https?:\/\//i.test(fileRef)) return { url: fileRef };
      throw new HttpsError("not-found", "That file could not be found.");
    }
    if (!COMPLIANCE_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      throw new HttpsError("permission-denied", "That file isn't a compliance upload.");
    }

    const file = bucket.file(path);
    const [exists] = await file.exists();
    if (!exists) throw new HttpsError("not-found", "The file is missing from storage.");
    const fileName = path.split("/").pop() || "document";

    try {
      const [url] = await file.getSignedUrl({
        version: "v4",
        action: "read",
        expires: Date.now() + LINK_TTL_MS,
        ...(action === "download"
          ? { responseDisposition: `attachment; filename="${fileName.replace(/["\\]/g, "")}"` }
          : {}),
      });
      return { url, expiresInSeconds: LINK_TTL_MS / 1000 };
    } catch (error) {
      // Signing needs the functions' service account to hold "Service Account
      // Token Creator" on itself. Without it, send the file itself.
      logger.warn("compliance_file.sign_failed", { error: String(error) });
      const [meta] = await file.getMetadata();
      if (Number(meta.size || 0) > MAX_INLINE_BYTES) {
        throw new HttpsError("unavailable", "The file is too large to open right now. Ask the system admin to enable signed links.");
      }
      const [bytes] = await file.download();
      return { data: bytes.toString("base64"), contentType: meta.contentType || "application/octet-stream", fileName };
    }
  }
);

/**
 * A link to a stored file that expires in an hour, for callers that already
 * checked access and hand the link on once (the WhatsApp staff assistant). If
 * signing isn't allowed, the stored link is used as before.
 */
export async function temporaryFileLink(stored: string, ttlMs = 60 * 60 * 1000): Promise<string> {
  const value = clean(stored);
  if (!value) return "";
  const bucket = admin.storage().bucket();
  const path = storagePathOf(value, bucket.name);
  if (!path) return value;
  try {
    const [url] = await bucket.file(path).getSignedUrl({ version: "v4", action: "read", expires: Date.now() + ttlMs });
    return url;
  } catch (error) {
    logger.warn("compliance_file.temporary_link_failed", { error: String(error) });
    return /^https?:\/\//i.test(value) ? value : "";
  }
}

// ── Revoking stored links ────────────────────────────────────────────────────
//
// Every compliance upload has a Firebase download token, and the link built
// from it opens the file for anyone who has it, whatever the rules say. Once
// every screen opens files through openComplianceFile, the system admin
// removes those tokens here (Storage page): the stored links stop working and
// the only way in is the checked, logged one. The hourly job keeps doing it
// for new uploads once switched on. Nothing runs until the admin starts it.

const LINKS_SETTINGS = db.collection("systemSettings").doc("complianceFileLinks");
const STORAGE_ADMIN_ROLES = new Set(["systemadmin", "superadmin"]);

async function assertSystemAdmin(request: CallableRequest<any>) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in again.");
  const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  if (!STORAGE_ADMIN_ROLES.has(roleKey(profile.role))) {
    throw new HttpsError("permission-denied", "Only a system admin can do this.");
  }
  return { uid: request.auth.uid, name: clean(profile.name || profile.email) || "System admin" };
}

type RevokeResult = { scanned: number; withLinks: number; revoked: number; failed: number; capped: boolean };
const REVOKE_SCAN_CAP = 20_000;

/** Removes the download tokens of compliance uploads created before `before`. */
async function revokeComplianceLinks(before: Date, dryRun: boolean): Promise<RevokeResult> {
  const bucket = admin.storage().bucket();
  const result: RevokeResult = { scanned: 0, withLinks: 0, revoked: 0, failed: 0, capped: false };
  for (const prefix of COMPLIANCE_PREFIXES) {
    let pageToken: string | undefined;
    do {
      const [files, next] = await bucket.getFiles({ prefix, autoPaginate: false, maxResults: 500, pageToken });
      for (const file of files) {
        result.scanned += 1;
        const meta: any = file.metadata || {};
        if (!clean(meta.metadata?.firebaseStorageDownloadTokens)) continue;
        if (new Date(meta.timeCreated || 0).getTime() >= before.getTime()) continue;
        result.withLinks += 1;
        if (dryRun) continue;
        try {
          await file.setMetadata({ metadata: { firebaseStorageDownloadTokens: null } });
          result.revoked += 1;
        } catch (error) {
          result.failed += 1;
          logger.warn("compliance_links.revoke_failed", { path: file.name, error: String(error) });
        }
      }
      pageToken = (next as any)?.pageToken;
      if (result.scanned >= REVOKE_SCAN_CAP) {
        result.capped = Boolean(pageToken);
        break;
      }
    } while (pageToken);
    if (result.capped) break;
  }
  return result;
}

/** Counts (dryRun) or revokes the stored links; optionally switches the hourly job on or off. */
export const revokeComplianceFileLinks = onCall(
  { region: "us-central1", cors: CALLABLE_CORS, timeoutSeconds: 540, memory: "512MiB" },
  async (request) => {
    const caller = await assertSystemAdmin(request);
    const dryRun = request.data?.dryRun !== false;
    const result = await revokeComplianceLinks(new Date(), dryRun);
    const autoRevoke = typeof request.data?.autoRevoke === "boolean" ? request.data.autoRevoke : undefined;
    await LINKS_SETTINGS.set({
      ...(dryRun ? { lastCheck: { ...result, at: new Date(), by: caller.name } } : { lastRun: { ...result, at: new Date(), by: caller.name } }),
      ...(autoRevoke !== undefined ? { autoRevoke, autoRevokeChangedBy: caller.name, autoRevokeChangedAt: new Date() } : {}),
    }, { merge: true });
    if (!dryRun) logger.info("compliance_links.revoked", { ...result, by: caller.uid });
    return { ...result, dryRun };
  }
);

export const complianceFileLinksStatus = onCall(
  { region: "us-central1", cors: CALLABLE_CORS },
  async (request) => {
    await assertSystemAdmin(request);
    const settings = (await LINKS_SETTINGS.get()).data() || {};
    const at = (value: any) => (value?.toDate ? value.toDate().toISOString() : value ? String(value) : null);
    return {
      autoRevoke: settings.autoRevoke === true,
      lastCheck: settings.lastCheck ? { ...settings.lastCheck, at: at(settings.lastCheck.at) } : null,
      lastRun: settings.lastRun ? { ...settings.lastRun, at: at(settings.lastRun.at) } : null,
    };
  }
);

/** Hourly, once switched on: removes links from uploads older than an hour. */
export const complianceFileLinksCron = scheduledJob("complianceFileLinksCron",
  {
    region: "us-central1",
    schedule: "17 * * * *",
    timeZone: "Africa/Johannesburg",
    timeoutSeconds: 540,
    memory: "512MiB",
    maxInstances: 1,
  },
  async () => {
    const settings = (await LINKS_SETTINGS.get()).data() || {};
    if (settings.autoRevoke !== true) return;
    const result = await revokeComplianceLinks(new Date(Date.now() - 60 * 60 * 1000), false);
    if (result.revoked || result.failed) {
      await LINKS_SETTINGS.set({ lastAuto: { ...result, at: new Date() } }, { merge: true });
      logger.info("compliance_links.auto_revoked", result);
    }
  }
);
