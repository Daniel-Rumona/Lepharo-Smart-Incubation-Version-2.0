import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import { db } from "./firebase";
import { CALLABLE_CORS } from "./config";
import { notifyInApp } from "./inAppNotifications";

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
    });
    await notifyInApp({
      type: "compliance-access-request-owner",
      message: `${departmentName} asked to view ${title} files in ${programName}, which your department manages. The project admin decides.`,
      recipientIds: owners.filter((id) => !admins.includes(id)),
      link: "/compliance",
      requestId: ref.id,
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
    });
    if (approve && decided.ownerDepartmentId) {
      await notifyInApp({
        type: "compliance-access-decision-owner",
        message: `${decided.departmentName} can now view ${decided.documentTitle} files in ${decided.programName}.`,
        recipientIds: await staffInDepartment(decided.ownerDepartmentId),
        link: "/compliance",
        requestId,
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
