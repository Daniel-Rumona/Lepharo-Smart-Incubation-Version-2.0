import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import * as crypto from "crypto";
import { admin, db } from "./firebase";
import { CALLABLE_CORS, APP_BASE_URL } from "./config";
import { sendSystemEmail } from "./mail/mailer";
import { notifyInApp } from "./inAppNotifications";

/**
 * Witness for the SME's signature on an agreement (today: the Pre-Incubation
 * agreement). The template has one witness block, under the incubatee's
 * signature, so only the SME side is witnessed.
 *
 * Three ways to witness, all ending in the same fields on the agreement:
 *  - in_person: the witness is with the director and draws on their device.
 *  - staff:     a staff member at the SME's centre, asked in-app and by email.
 *  - link:      anyone else, sent a one-time link by email.
 *
 * Every write goes through here (not the client) so a witness record can't be
 * edited after the fact, and so someone without an account can still sign.
 */

const AGREEMENTS = new Set(["pre-incubation-contract"]);
const AGREEMENT_TITLES: Record<string, string> = {
  "pre-incubation-contract": "Pre-Incubation, Confidentiality & Non-Circumvention Agreement",
};
const REQUESTS = "agreementWitnessRequests";
const REQUEST_TTL_MS = 14 * 24 * 3600 * 1000;
const MAX_SIGNATURE_BYTES = 1.5 * 1024 * 1024;

// Roles that are never "staff at a centre".
const NON_STAFF_ROLES = new Set(["incubatee", "sme", "applicant", "funder", "government", "investor", "guest", "learner"]);
const INACTIVE = new Set(["inactive", "disabled", "deleted"]);

const clean = (value: unknown) => String(value ?? "").trim();
const lower = (value: unknown) => clean(value).toLowerCase();
const roleKey = (role: unknown) => lower(role).replace(/[\s_-]+/g, "");
const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

type Caller = { uid: string; profile: any };

async function callerProfile(request: CallableRequest<any>): Promise<Caller> {
  if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in again.");
  const profile = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
  return { uid: request.auth.uid, profile };
}

/** The application, checked to belong to the signed-in SME. */
async function ownedApplication(caller: Caller, applicationId: string) {
  const id = clean(applicationId);
  if (!id) throw new HttpsError("invalid-argument", "Missing application.");
  const snap = await db.collection("applications").doc(id).get();
  const app = snap.data();
  const participantId = clean(caller.profile.participantId);
  if (!app || !participantId || clean(app.participantId) !== participantId) {
    throw new HttpsError("permission-denied", "This agreement isn't yours to witness.");
  }
  return { ref: snap.ref, app };
}

function checkAgreement(agreementId: unknown): string {
  const id = clean(agreementId);
  if (!AGREEMENTS.has(id)) throw new HttpsError("invalid-argument", "Witnessing isn't set up for this document.");
  return id;
}

function smeHasSigned(app: any, agreementId: string) {
  const meta = app?.signedAgreements?.[agreementId] || {};
  return Boolean(meta.participantSigned || meta.participantSignatureURL || meta.participantSignedAt);
}

/** The SME's centre: its programme's branch, else the branch on the application/participant. */
async function centreOf(app: any): Promise<{ id: string | null; name: string | null }> {
  const programId = clean(app.programId);
  if (programId) {
    const program = (await db.collection("programs").doc(programId).get()).data() as any;
    if (program) {
      const assigned = program.assignedBranch;
      const id = clean(
        program.normalizedAssignedBranchId || program.branchId ||
        (typeof assigned === "string" ? assigned : assigned?.id) || program.assignedBranchId
      );
      if (id) return { id, name: clean(assigned?.name || program.branchName) || null };
    }
  }
  const direct = clean(app.branchId);
  if (direct) return { id: direct, name: clean(app.branchName) || null };
  const participantId = clean(app.participantId);
  if (participantId) {
    const participant = (await db.collection("participants").doc(participantId).get()).data() as any;
    const id = clean(participant?.branchId);
    if (id) return { id, name: clean(participant?.branchName) || null };
  }
  return { id: null, name: null };
}

type StaffOption = { uid: string; name: string; role: string; email: string };

async function centreStaff(branchId: string): Promise<StaffOption[]> {
  const [byAssigned, byBranch] = await Promise.all([
    db.collection("users").where("assignedBranch", "==", branchId).get(),
    db.collection("users").where("branchId", "==", branchId).get(),
  ]);
  const seen = new Map<string, StaffOption>();
  for (const doc of [...byAssigned.docs, ...byBranch.docs]) {
    const u = doc.data() as any;
    if (NON_STAFF_ROLES.has(roleKey(u.role)) || INACTIVE.has(lower(u.status))) continue;
    if (clean(u.participantId)) continue; // an SME login, whatever its role says
    seen.set(doc.id, {
      uid: doc.id,
      name: clean(u.name || u.displayName || [u.firstName, u.lastName].filter(Boolean).join(" ")) || clean(u.email),
      role: clean(u.role),
      email: lower(u.email),
    });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Store a drawn signature (PNG data URL) and return its download URL. */
async function saveSignature(dataUrl: unknown, folder: string): Promise<string> {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(clean(dataUrl));
  if (!match) throw new HttpsError("invalid-argument", "The signature didn't come through. Please sign again.");
  const bytes = Buffer.from(match[1], "base64");
  if (!bytes.length || bytes.length > MAX_SIGNATURE_BYTES) {
    throw new HttpsError("invalid-argument", "The signature image is too large. Please sign again.");
  }
  const path = `signatures/witnesses/${folder}/${Date.now()}.png`;
  const token = crypto.randomUUID();
  const bucket = admin.storage().bucket();
  await bucket.file(path).save(bytes, {
    contentType: "image/png",
    metadata: { metadata: { firebaseStorageDownloadTokens: token } },
  });
  return `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

type WitnessRecord = {
  witnessName: string;
  witnessSignatureURL: string;
  witnessSignedAt: string;
  witnessMethod: "in_person" | "staff" | "link";
  witnessUid?: string | null;
  witnessEmail?: string | null;
};

/** Write the witness onto the agreement, in both places the app reads it from. */
async function recordWitness(applicationId: string, agreementId: string, witness: WitnessRecord) {
  const appRef = db.collection("applications").doc(applicationId);
  const fields: Record<string, unknown> = {
    ...witness,
    witnessStatus: "signed",
    // The stored PDF predates the witness; the app regenerates it on next open.
    signedFileStale: true,
  };
  const batch = db.batch();
  for (const [key, value] of Object.entries(fields)) {
    batch.update(appRef, { [`signedAgreements.${agreementId}.${key}`]: value ?? null });
  }
  batch.set(appRef.collection("agreements").doc(agreementId), { ...fields, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  await batch.commit();
}

async function markPending(applicationId: string, agreementId: string, pending: Record<string, unknown>) {
  const appRef = db.collection("applications").doc(applicationId);
  const fields: Record<string, unknown> = {
    witnessStatus: "pending",
    witnessName: pending.witnessName,
    witnessMethod: pending.witnessMethod,
    witnessRequestedAt: new Date().toISOString(),
    witnessUid: pending.witnessUid ?? null,
    witnessEmail: pending.witnessEmail ?? null,
  };
  const batch = db.batch();
  for (const [key, value] of Object.entries(fields)) {
    batch.update(appRef, { [`signedAgreements.${agreementId}.${key}`]: value ?? null });
  }
  batch.set(appRef.collection("agreements").doc(agreementId), { ...fields, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  await batch.commit();
}

function witnessEmail(opts: { witnessName: string; directorName: string; companyName: string; title: string; link: string }) {
  const { witnessName, directorName, companyName, title, link } = opts;
  const subject = `Please witness ${directorName || companyName}'s signature`;
  const html = `
    <p>Hi ${escapeHtml(witnessName)},</p>
    <p>${escapeHtml(directorName || "A director")} of <strong>${escapeHtml(companyName || "an SME")}</strong> has signed the
    <em>${escapeHtml(title)}</em> with Lepharo and named you as their witness.</p>
    <p>Open the link below to review the agreement and add your signature as witness. It takes about a minute.</p>
    <p><a href="${link}" style="display:inline-block;padding:10px 18px;background:#1677ff;color:#fff;border-radius:8px;text-decoration:none">Review and sign as witness</a></p>
    <p style="color:#666;font-size:13px">This link is for you only and expires in 14 days. If you weren't expecting it, you can ignore this email.</p>`;
  const text = `Hi ${witnessName},\n\n${directorName || "A director"} of ${companyName || "an SME"} has signed the ${title} and named you as their witness.\n\nReview and sign: ${link}\n\nThis link is for you only and expires in 14 days.`;
  return { subject, html, text };
}

/* ------------------------------------------------------------------ */

/** Staff at the SME's centre who can be asked to witness. */
export const listAgreementWitnessStaff = onCall({ region: "us-central1", cors: CALLABLE_CORS }, async (request) => {
  const caller = await callerProfile(request);
  const { app } = await ownedApplication(caller, request.data?.applicationId);
  const centre = await centreOf(app);
  if (!centre.id) return { centreName: null, staff: [] };
  const staff = await centreStaff(centre.id);
  return { centreName: centre.name, staff: staff.map(({ uid, name, role }) => ({ uid, name, role })) };
});

/** The SME names their witness: signs here now, or sends a request. */
export const requestAgreementWitness = onCall({ region: "us-central1", cors: CALLABLE_CORS, timeoutSeconds: 60 }, async (request) => {
  const caller = await callerProfile(request);
  const agreementId = checkAgreement(request.data?.agreementId);
  const { ref, app } = await ownedApplication(caller, request.data?.applicationId);
  if (!smeHasSigned(app, agreementId)) {
    throw new HttpsError("failed-precondition", "Sign the agreement first; your witness signs after you.");
  }
  if (lower(app.signedAgreements?.[agreementId]?.witnessStatus) === "signed") {
    throw new HttpsError("already-exists", "A witness has already signed this agreement.");
  }

  const mode = clean(request.data?.mode);
  const companyName = clean(app.beneficiaryName || app.companyName);
  const directorName = clean(app.directorName || app.contactPerson || caller.profile.name);
  const title = AGREEMENT_TITLES[agreementId];

  if (mode === "in_person") {
    const witnessName = clean(request.data?.witnessName);
    if (witnessName.length < 3) throw new HttpsError("invalid-argument", "Enter the witness's full name.");
    const url = await saveSignature(request.data?.signatureDataUrl, ref.id);
    await recordWitness(ref.id, agreementId, {
      witnessName,
      witnessSignatureURL: url,
      witnessSignedAt: new Date().toISOString(),
      witnessMethod: "in_person",
      witnessUid: null,
      witnessEmail: null,
    });
    return { status: "signed", witnessName, witnessSignatureURL: url };
  }

  let witnessName = "";
  let email = "";
  let staffUid: string | null = null;

  if (mode === "staff") {
    const centre = await centreOf(app);
    const staff = centre.id ? await centreStaff(centre.id) : [];
    const chosen = staff.find((s) => s.uid === clean(request.data?.staffUid));
    if (!chosen) throw new HttpsError("permission-denied", "Choose a staff member from your centre.");
    witnessName = chosen.name;
    email = chosen.email;
    staffUid = chosen.uid;
  } else if (mode === "link") {
    witnessName = clean(request.data?.witnessName);
    email = lower(request.data?.witnessEmail);
    if (witnessName.length < 3) throw new HttpsError("invalid-argument", "Enter the witness's full name.");
    if (!EMAIL_RX.test(email)) throw new HttpsError("invalid-argument", "Enter a valid email address for the witness.");
    if (email === lower(caller.profile.email)) {
      throw new HttpsError("invalid-argument", "Your witness must be someone other than you.");
    }
  } else {
    throw new HttpsError("invalid-argument", "Choose how your witness will sign.");
  }

  // Cancel any earlier open request for this agreement: one witness at a time.
  const open = await db.collection(REQUESTS)
    .where("applicationId", "==", ref.id)
    .where("agreementId", "==", agreementId)
    .where("status", "==", "pending")
    .get();
  const token = crypto.randomBytes(24).toString("base64url");
  const batch = db.batch();
  open.docs.forEach((d) => batch.update(d.ref, { status: "replaced", closedAt: new Date() }));
  batch.set(db.collection(REQUESTS).doc(token), {
    applicationId: ref.id,
    agreementId,
    participantId: clean(app.participantId),
    method: mode,
    witnessName,
    witnessEmail: email || null,
    witnessUid: staffUid,
    requestedBy: caller.uid,
    companyName,
    directorName,
    status: "pending",
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
  });
  await batch.commit();
  await markPending(ref.id, agreementId, { witnessName, witnessMethod: mode, witnessUid: staffUid, witnessEmail: email || null });

  const link = `${APP_BASE_URL}/witness?t=${token}`;
  let emailed = false;
  if (email) {
    try {
      await sendSystemEmail({ to: email, ...witnessEmail({ witnessName, directorName, companyName, title, link }) });
      emailed = true;
    } catch (error) {
      logger.warn("agreement_witness.email_failed", { applicationId: ref.id, error: String(error) });
    }
  }
  if (staffUid) {
    await notifyInApp({
      type: "agreement_witness_request",
      message: `${directorName || companyName} asked you to witness their signature on the ${title}.`,
      recipientIds: [staffUid],
      link: `/witness?t=${token}`,
    });
  }
  return { status: "pending", witnessName, emailed };
});

async function openRequest(token: unknown) {
  const id = clean(token);
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(id)) throw new HttpsError("not-found", "This witness link isn't valid.");
  const snap = await db.collection(REQUESTS).doc(id).get();
  const req = snap.data() as any;
  if (!req) throw new HttpsError("not-found", "This witness link isn't valid.");
  return { ref: snap.ref, req };
}

function requestState(req: any): "pending" | "signed" | "expired" | "replaced" {
  if (req.status === "signed") return "signed";
  if (req.status === "replaced") return "replaced";
  const expires = req.expiresAt?.toDate?.() ?? new Date(req.expiresAt);
  return expires.getTime() < Date.now() ? "expired" : "pending";
}

/** Public: what the witness link is for. No sign-in needed. */
export const getAgreementWitnessRequest = onCall({ region: "us-central1", cors: CALLABLE_CORS }, async (request) => {
  const { req } = await openRequest(request.data?.token);
  const app = (await db.collection("applications").doc(req.applicationId).get()).data() as any;
  const meta = app?.signedAgreements?.[req.agreementId] || {};
  const isStaffSelf = Boolean(req.witnessUid && request.auth?.uid === req.witnessUid);
  let savedSignatureURL: string | null = null;
  if (isStaffSelf) {
    const profile = (await db.collection("users").doc(req.witnessUid).get()).data() as any;
    savedSignatureURL = clean(profile?.signatureURL || profile?.signatureUrl) || null;
  }
  return {
    state: requestState(req),
    method: req.method,
    agreementTitle: AGREEMENT_TITLES[req.agreementId] || "Agreement",
    companyName: req.companyName,
    directorName: req.directorName,
    directorSignedAt: meta.participantSignedAt || null,
    directorSignatureURL: meta.participantSignatureURL || null,
    signedFileURL: meta.signedFileURL || null,
    witnessName: req.witnessName,
    requiresStaffSignIn: Boolean(req.witnessUid),
    isStaffSelf,
    savedSignatureURL,
  };
});

/** The witness signs, from the link. */
export const signAgreementAsWitness = onCall({ region: "us-central1", cors: CALLABLE_CORS, timeoutSeconds: 60 }, async (request) => {
  const { ref, req } = await openRequest(request.data?.token);
  const state = requestState(req);
  if (state === "signed") throw new HttpsError("already-exists", "This agreement has already been witnessed.");
  if (state !== "pending") throw new HttpsError("failed-precondition", "This witness link has expired. Ask the SME to send a new one.");
  if (request.data?.confirmed !== true) {
    throw new HttpsError("invalid-argument", "Confirm that you witnessed the signature.");
  }

  let witnessName = clean(req.witnessName);
  let signatureURL = "";
  if (req.witnessUid) {
    // A staff request can only be answered by that staff member, signed in.
    if (request.auth?.uid !== req.witnessUid) {
      throw new HttpsError("permission-denied", "Sign in with your staff account to witness this agreement.");
    }
    if (request.data?.useSavedSignature === true) {
      const profile = (await db.collection("users").doc(req.witnessUid).get()).data() as any;
      signatureURL = clean(profile?.signatureURL || profile?.signatureUrl);
      if (!signatureURL) throw new HttpsError("failed-precondition", "You have no saved signature. Draw one instead.");
    }
  } else {
    const typed = clean(request.data?.witnessName);
    if (typed.length >= 3) witnessName = typed; // they may correct the spelling of their own name
  }
  if (!signatureURL) signatureURL = await saveSignature(request.data?.signatureDataUrl, req.applicationId);

  const signedAt = new Date().toISOString();
  await recordWitness(req.applicationId, req.agreementId, {
    witnessName,
    witnessSignatureURL: signatureURL,
    witnessSignedAt: signedAt,
    witnessMethod: req.method,
    witnessUid: req.witnessUid || null,
    witnessEmail: req.witnessEmail || null,
  });
  await ref.update({ status: "signed", signedAt: new Date(), signedFromIp: clean(request.rawRequest?.ip) || null });

  await notifyInApp({
    type: "agreement_witness_signed",
    message: `${witnessName} signed as witness on your ${AGREEMENT_TITLES[req.agreementId] || "agreement"}.`,
    recipientIds: [req.requestedBy],
    link: "/incubatee/compliance",
  });
  return { status: "signed" };
});
