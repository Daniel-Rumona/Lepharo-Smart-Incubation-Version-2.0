import { db } from "./firebase";

/**
 * Server copy of src/components/agreements/witness/witnessConfig.ts: which
 * agreements carry witness lines and where a witness's details live.
 */
export type WitnessSlot = "incubatee" | "incubator";

const BUILT_IN_WITNESS_SLOTS: Record<string, WitnessSlot[]> = {
  "pre-incubation-contract": ["incubatee"],
  moa: ["incubatee", "incubator"],
};

const BUILT_IN_TITLES: Record<string, string> = {
  "pre-incubation-contract": "Pre-Incubation, Confidentiality & Non-Circumvention Agreement",
  moa: "Memorandum of Agreement",
};

export const isSlot = (value: unknown): value is WitnessSlot => value === "incubatee" || value === "incubator";

export const normalizeAgreementId = (value: unknown) =>
  String(value ?? "").trim().toLowerCase()
    .replace(/[_\s]+/g, "-").replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");

export type WitnessedAgreement = { agreementId: string; title: string; slots: WitnessSlot[] };

/** The agreement's witness lines: its template's setting, else the built-in default. */
export async function witnessedAgreement(agreementIdRaw: unknown): Promise<WitnessedAgreement | null> {
  const agreementId = normalizeAgreementId(agreementIdRaw);
  if (!agreementId) return null;
  let template: any = (await db.collection("agreementTemplates").doc(agreementId).get()).data();
  if (!template) {
    const byField = await db.collection("agreementTemplates").where("agreementId", "==", agreementId).limit(1).get();
    template = byField.empty ? null : byField.docs[0].data();
  }
  const slots = Array.isArray(template?.witnesses)
    ? template.witnesses.filter(isSlot)
    : BUILT_IN_WITNESS_SLOTS[agreementId] || [];
  if (!slots.length) return null;
  return { agreementId, title: String(template?.title || BUILT_IN_TITLES[agreementId] || "Agreement"), slots };
}

export const witnessFieldNames = (slot: WitnessSlot) => {
  const prefix = slot === "incubator" ? "romWitness" : "witness";
  return {
    name: `${prefix}Name`,
    signatureURL: `${prefix}SignatureURL`,
    signedAt: `${prefix}SignedAt`,
    status: `${prefix}Status`,
    method: `${prefix}Method`,
    requestedAt: `${prefix}RequestedAt`,
    uid: `${prefix}Uid`,
    email: `${prefix}Email`,
  };
};

export function partyHasSigned(meta: any, slot: WitnessSlot): boolean {
  if (!meta) return false;
  if (slot === "incubator") {
    return Boolean(meta.romSigned || meta.romSignatureURL || meta.romSignatureUrl || meta.romSignedAt);
  }
  return Boolean(
    meta.participantSigned || meta.participantSignatureURL || meta.participantSignedAt ||
    (meta.signed && (meta.signatureURL || meta.userSignatureURL || meta.signerName))
  );
}

/** The signed party's name, for messages to the witness. */
export function signerNameFor(meta: any, app: any, slot: WitnessSlot): string {
  if (slot === "incubator") return String(meta?.romName || meta?.romSignedBy || meta?.romSignerName || "").trim();
  return String(meta?.signerName || app?.directorName || app?.participantName || app?.contactPerson || "").trim();
}

export function signerSignatureFor(meta: any, slot: WitnessSlot): string | null {
  const url = slot === "incubator"
    ? meta?.romSignatureURL || meta?.romSignatureUrl
    : meta?.participantSignatureURL || meta?.signatureURL || meta?.userSignatureURL;
  return url ? String(url) : null;
}

export function signedAtFor(meta: any, slot: WitnessSlot): string | null {
  const raw = slot === "incubator" ? meta?.romSignedAt : meta?.participantSignedAt || meta?.acceptedAt || meta?.signedAt;
  const date = raw?.toDate?.() ?? (raw ? new Date(raw) : null);
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}
