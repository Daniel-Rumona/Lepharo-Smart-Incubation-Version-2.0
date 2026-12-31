import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import * as crypto from "crypto";
import { admin, db } from "./firebase";
import { CALLABLE_CORS, APP_BASE_URL } from "./config";
import { sendSystemEmail } from "./mail/mailer";
import { notifyInApp, programIdFor } from "./inAppNotifications";
import {
  type WitnessSlot,
  type WitnessedAgreement,
  isSlot,
  partyHasSigned,
  signedAtFor,
  signerNameFor,
  signerSignatureFor,
  witnessFieldNames,
  witnessedAgreement,
} from "./agreementWitnessConfig";

/**
 * Witnesses for signatures on agreements. Which agreements, and which of the
 * two signatures (the SME's "incubatee" line, Lepharo's "incubator" line), is
 * set in agreementWitnessConfig.ts: built-in defaults plus the "Witness lines"
 * setting on each agreement template.
 *
 * Three ways to witness, all ending in the same fields on the agreement:
 *  - in_person: the witness is with the signer and signs on their device.
 *  - staff:     a staff member at the SME's centre, asked in-app and by email.
 *  - link:      anyone else, sent a one-time link by email.
 *
 * Every write goes through here (not the client) so a witness record can't be
 * edited after the fact, and so someone without an account can still sign.
 */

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

const isStaffProfile = (profile: any) =>
  !clean(profile?.participantId) && !NON_STAFF_ROLES.has(roleKey(profile?.role)) && !INACTIVE.has(lower(profile?.status));

/** The agreement as the app reads it: the application's copy, overlaid by the agreements/ record. */
async function loadAgreement(applicationId: string, agreementId: string) {
  const appRef = db.collection("applications").doc(applicationId);
  const [appSnap, agreementSnap] = await Promise.all([appRef.get(), appRef.collection("agreements").doc(agreementId).get()]);
  const app = appSnap.data();
  if (!app) throw new HttpsError("not-found", "Application not found.");
  const meta = { ...(app.signedAgreements?.[agreementId] || {}), ...(agreementSnap.data() || {}) };
  return { appRef, app, meta };
}

/**
 * Who may name the witness for a line: the SME for its own signature, staff
 * for Lepharo's. Returns the loaded agreement.
 */
async function authorise(caller: Caller, applicationId: unknown, agreement: WitnessedAgreement, slot: WitnessSlot) {
  const id = clean(applicationId);
  if (!id) throw new HttpsError("invalid-argument", "Missing application.");
  if (!agreement.slots.includes(slot)) throw new HttpsError("invalid-argument", "This document has no such witness line.");
  const loaded = await loadAgreement(id, agreement.agreementId);
  if (slot === "incubatee") {
    const participantId = clean(caller.profile.participantId);
    if (!participantId || clean(loaded.app.participantId) !== participantId) {
      throw new HttpsError("permission-denied", "Only the SME can name the witness to its signature.");
    }
  } else if (!isStaffProfile(caller.profile)) {
    throw new HttpsError("permission-denied", "Only Lepharo staff can name the witness to Lepharo's signature.");
  }
  return loaded;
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

/** Active staff at a centre, never including the people in `exclude` (the signer). */
async function centreStaff(branchId: string, exclude: string[] = []): Promise<StaffOption[]> {
  const [byAssigned, byBranch] = await Promise.all([
    db.collection("users").where("assignedBranch", "==", branchId).get(),
    db.collection("users").where("branchId", "==", branchId).get(),
  ]);
  const skip = new Set(exclude.filter(Boolean));
  const seen = new Map<string, StaffOption>();
  for (const doc of [...byAssigned.docs, ...byBranch.docs]) {
    const u = doc.data() as any;
    if (skip.has(doc.id) || !isStaffProfile(u)) continue;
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

/** Write a witness line's fields in both places the app reads agreements from. */
async function writeWitnessFields(applicationId: string, agreementId: string, fields: Record<string, unknown>) {
  const appRef = db.collection("applications").doc(applicationId);
  const updates: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) updates[`signedAgreements.${agreementId}.${key}`] = value ?? null;
  const batch = db.batch();
  batch.update(appRef, updates);
  batch.set(
    appRef.collection("agreements").doc(agreementId),
    { ...fields, updatedAt: admin.firestore.FieldValue.serverTimestamp() },
    { merge: true }
  );
  await batch.commit();
}

type WitnessRecord = {
  name: string;
  signatureURL: string;
  method: "in_person" | "staff" | "link";
  uid?: string | null;
  email?: string | null;
};

function recordWitness(applicationId: string, agreementId: string, slot: WitnessSlot, witness: WitnessRecord) {
  const f = witnessFieldNames(slot);
  return writeWitnessFields(applicationId, agreementId, {
    [f.name]: witness.name,
    [f.signatureURL]: witness.signatureURL,
    [f.signedAt]: new Date().toISOString(),
    [f.status]: "signed",
    [f.method]: witness.method,
    [f.uid]: witness.uid ?? null,
    [f.email]: witness.email ?? null,
    // A stored PDF predates the witness; the app regenerates it on next open.
    signedFileStale: true,
  });
}

function markPending(applicationId: string, agreementId: string, slot: WitnessSlot, pending: Omit<WitnessRecord, "signatureURL">) {
  const f = witnessFieldNames(slot);
  return writeWitnessFields(applicationId, agreementId, {
    [f.name]: pending.name,
    [f.status]: "pending",
    [f.method]: pending.method,
    [f.requestedAt]: new Date().toISOString(),
    [f.uid]: pending.uid ?? null,
    [f.email]: pending.email ?? null,
  });
}

const partyLabel = (slot: WitnessSlot, companyName: string) =>
  slot === "incubator" ? "Lepharo Incubation Programme" : companyName || "the SME";

function witnessEmail(opts: { witnessName: string; signerName: string; party: string; title: string; link: string }) {
  const { witnessName, signerName, party, title, link } = opts;
  const who = signerName ? `${signerName} (for ${party})` : party;
  const subject = `Please witness a signature on the ${title}`;
  const html = `
    <p>Hi ${escapeHtml(witnessName)},</p>
    <p>${escapeHtml(who)} has signed the <em>${escapeHtml(title)}</em> and named you as their witness.</p>
    <p>Open the link below to review it and add your signature as witness. It takes about a minute.</p>
    <p><a href="${link}" style="display:inline-block;padding:10px 18px;background:#1677ff;color:#fff;border-radius:8px;text-decoration:none">Review and sign as witness</a></p>
    <p style="color:#666;font-size:13px">This link is for you only and expires in 14 days. If you weren't expecting it, you can ignore this email.</p>`;
  const text = `Hi ${witnessName},\n\n${who} has signed the ${title} and named you as their witness.\n\nReview and sign: ${link}\n\nThis link is for you only and expires in 14 days.`;
  return { subject, html, text };
}

async function agreementOrFail(agreementId: unknown) {
  const agreement = await witnessedAgreement(agreementId);
  if (!agreement) throw new HttpsError("invalid-argument", "This document has no witness lines.");
  return agreement;
}

function slotOrFail(value: unknown): WitnessSlot {
  const slot = value ?? "incubatee";
  if (!isSlot(slot)) throw new HttpsError("invalid-argument", "Unknown witness line.");
  return slot;
}

/* ------------------------------------------------------------------ */

/** Staff at the SME's centre who can be asked to witness. */
export const listAgreementWitnessStaff = onCall({ region: "us-central1", cors: CALLABLE_CORS }, async (request) => {
  const caller = await callerProfile(request);
  const agreement = await agreementOrFail(request.data?.agreementId);
  const slot = slotOrFail(request.data?.slot);
  const { app, meta } = await authorise(caller, request.data?.applicationId, agreement, slot);
  const centre = await centreOf(app);
  if (!centre.id) return { centreName: null, staff: [] };
  // Nobody witnesses their own signature.
  const signerUid = slot === "incubator" ? clean(meta.romSignedByUid || meta.romUid) : "";
  const staff = await centreStaff(centre.id, [caller.uid, signerUid]);
  return { centreName: centre.name, staff: staff.map(({ uid, name, role }) => ({ uid, name, role })) };
});

/** The signer names their witness: signs here now, or sends a request. */
export const requestAgreementWitness = onCall({ region: "us-central1", cors: CALLABLE_CORS, timeoutSeconds: 60 }, async (request) => {
  const caller = await callerProfile(request);
  const agreement = await agreementOrFail(request.data?.agreementId);
  const slot = slotOrFail(request.data?.slot);
  const { appRef, app, meta } = await authorise(caller, request.data?.applicationId, agreement, slot);
  const f = witnessFieldNames(slot);

  if (!partyHasSigned(meta, slot)) {
    throw new HttpsError("failed-precondition", "The signature must be on the document first; the witness signs after it.");
  }
  if (meta[f.signatureURL]) {
    throw new HttpsError("already-exists", "A witness has already signed this line.");
  }

  const mode = clean(request.data?.mode);
  const companyName = clean(app.beneficiaryName || app.companyName);
  const signerName = signerNameFor(meta, app, slot) || clean(caller.profile.name);

  if (mode === "in_person") {
    const witnessName = clean(request.data?.witnessName);
    if (witnessName.length < 3) throw new HttpsError("invalid-argument", "Enter the witness's full name.");
    const url = await saveSignature(request.data?.signatureDataUrl, appRef.id);
    await recordWitness(appRef.id, agreement.agreementId, slot, { name: witnessName, signatureURL: url, method: "in_person" });
    return { status: "signed", witnessName, witnessSignatureURL: url };
  }

  let witnessName = "";
  let email = "";
  let staffUid: string | null = null;

  if (mode === "staff") {
    const centre = await centreOf(app);
    const staff = centre.id ? await centreStaff(centre.id, [caller.uid]) : [];
    const chosen = staff.find((s) => s.uid === clean(request.data?.staffUid));
    if (!chosen) throw new HttpsError("permission-denied", "Choose a staff member from the SME's centre.");
    witnessName = chosen.name;
    email = chosen.email;
    staffUid = chosen.uid;
  } else if (mode === "link") {
    witnessName = clean(request.data?.witnessName);
    email = lower(request.data?.witnessEmail);
    if (witnessName.length < 3) throw new HttpsError("invalid-argument", "Enter the witness's full name.");
    if (!EMAIL_RX.test(email)) throw new HttpsError("invalid-argument", "Enter a valid email address for the witness.");
    if (email === lower(caller.profile.email)) {
      throw new HttpsError("invalid-argument", "The witness must be someone other than the person who signed.");
    }
  } else {
    throw new HttpsError("invalid-argument", "Choose how the witness will sign.");
  }

  // One open request per line: a new one replaces the old.
  const open = await db.collection(REQUESTS)
    .where("applicationId", "==", appRef.id)
    .where("agreementId", "==", agreement.agreementId)
    .where("status", "==", "pending")
    .get();
  const token = crypto.randomBytes(24).toString("base64url");
  const batch = db.batch();
  open.docs
    .filter((d) => (d.get("slot") || "incubatee") === slot)
    .forEach((d) => batch.update(d.ref, { status: "replaced", closedAt: new Date() }));
  batch.set(db.collection(REQUESTS).doc(token), {
    applicationId: appRef.id,
    agreementId: agreement.agreementId,
    slot,
    participantId: clean(app.participantId),
    method: mode,
    witnessName,
    witnessEmail: email || null,
    witnessUid: staffUid,
    requestedBy: caller.uid,
    companyName,
    signerName,
    status: "pending",
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + REQUEST_TTL_MS),
  });
  await batch.commit();
  await markPending(appRef.id, agreement.agreementId, slot, { name: witnessName, method: mode as "staff" | "link", uid: staffUid, email: email || null });

  const link = `${APP_BASE_URL}/witness?t=${token}`;
  let emailed = false;
  if (email) {
    try {
      await sendSystemEmail({
        to: email,
        ...witnessEmail({ witnessName, signerName, party: partyLabel(slot, companyName), title: agreement.title, link }),
      });
      emailed = true;
    } catch (error) {
      logger.warn("agreement_witness.email_failed", { applicationId: appRef.id, error: String(error) });
    }
  }
  if (staffUid) {
    await notifyInApp({
      type: "agreement_witness_request",
      message: `${signerName || partyLabel(slot, companyName)} asked you to witness their signature on the ${agreement.title}.`,
      recipientIds: [staffUid],
      link: `/witness?t=${token}`,
      programId: clean(app.programId) || null,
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
  return { ref: snap.ref, req, slot: (isSlot(req.slot) ? req.slot : "incubatee") as WitnessSlot };
}

function requestState(req: any): "pending" | "signed" | "expired" | "replaced" {
  if (req.status === "signed") return "signed";
  if (req.status === "replaced") return "replaced";
  const expires = req.expiresAt?.toDate?.() ?? new Date(req.expiresAt);
  return expires.getTime() < Date.now() ? "expired" : "pending";
}

/** Public: what the witness link is for. No sign-in needed. */
export const getAgreementWitnessRequest = onCall({ region: "us-central1", cors: CALLABLE_CORS }, async (request) => {
  const { req, slot } = await openRequest(request.data?.token);
  const { meta } = await loadAgreement(req.applicationId, req.agreementId);
  const agreement = await witnessedAgreement(req.agreementId);
  const isStaffSelf = Boolean(req.witnessUid && request.auth?.uid === req.witnessUid);
  let savedSignatureURL: string | null = null;
  if (isStaffSelf) {
    const profile = (await db.collection("users").doc(req.witnessUid).get()).data() as any;
    savedSignatureURL = clean(profile?.signatureURL || profile?.signatureUrl) || null;
  }
  return {
    state: requestState(req),
    method: req.method,
    slot,
    agreementTitle: agreement?.title || "Agreement",
    companyName: req.companyName,
    party: partyLabel(slot, req.companyName),
    signerName: req.signerName || null,
    signerSignedAt: signedAtFor(meta, slot),
    signerSignatureURL: signerSignatureFor(meta, slot),
    signedFileURL: meta.signedFileURL || null,
    witnessName: req.witnessName,
    requiresStaffSignIn: Boolean(req.witnessUid),
    isStaffSelf,
    savedSignatureURL,
  };
});

/** The witness signs, from the link. */
export const signAgreementAsWitness = onCall({ region: "us-central1", cors: CALLABLE_CORS, timeoutSeconds: 60 }, async (request) => {
  const { ref, req, slot } = await openRequest(request.data?.token);
  const state = requestState(req);
  if (state === "signed") throw new HttpsError("already-exists", "This signature has already been witnessed.");
  if (state !== "pending") throw new HttpsError("failed-precondition", "This witness link has expired. Ask for a new one.");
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

  await recordWitness(req.applicationId, req.agreementId, slot, {
    name: witnessName,
    signatureURL,
    method: req.method,
    uid: req.witnessUid || null,
    email: req.witnessEmail || null,
  });
  await ref.update({ status: "signed", signedAt: new Date(), signedFromIp: clean(request.rawRequest?.ip) || null });

  const agreement = await witnessedAgreement(req.agreementId);
  const programId = await programIdFor({ applicationId: req.applicationId, participantId: req.participantId });
  await notifyInApp({
    type: "agreement_witness_signed",
    message: `${witnessName} signed as witness on the ${agreement?.title || "agreement"}.`,
    recipientIds: [req.requestedBy],
    link: slot === "incubatee" ? "/incubatee/compliance" : null,
    programId,
  });
  return { status: "signed" };
});
