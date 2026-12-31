import * as logger from "firebase-functions/logger";
import { db } from "./emailShared";
import { uidsForEmails } from "./movRecipients";

/**
 * In-app companion for the email/WhatsApp senders. Every user-facing email
 * should also land in `notifications` so the NotificationBell (and push, via
 * onNotificationCreatedPush) see the same event.
 *
 * Always addressed by uid -- never by role -- so a personal notice (an SME's
 * compliance status, someone's leave decision) can't surface for everyone who
 * shares the recipient's role. Use types that are NOT in NOTIFICATION_REGISTRY:
 * these callers already send their own email, and a registered type would
 * make onNotificationCreatedEmail send it a second time.
 */
export type InAppNotification = {
  type: string;
  message: string;
  recipientIds: Array<string | null | undefined>;
  link?: string | null;
  [key: string]: unknown;
};

export async function notifyInApp(input: InAppNotification): Promise<void> {
  const recipientIds = Array.from(
    new Set(input.recipientIds.map((id) => String(id || "").trim()).filter(Boolean))
  );
  if (!recipientIds.length) return;

  const doc: Record<string, unknown> = Object.fromEntries(
    Object.entries({ ...input, recipientIds }).filter(([, v]) => v !== undefined && v !== null)
  );

  try {
    await db.collection("notifications").add({
      ...doc,
      createdAt: new Date(),
      readBy: {},
    });
  } catch (error) {
    // In-app is additive: a failure here must never fail the email path.
    logger.warn("in_app_notification.write_failed", { type: input.type, error: String(error) });
  }
}

/**
 * Login uid of an SME behind a participant record (docs/sme-identity-migration-plan.md):
 * users.participantId first (server-owned), then participants.uid/userId, and only
 * then the email against users.
 */
export async function uidForParticipant(
  participantId?: string | null,
  fallbackEmail?: string | null
): Promise<string | null> {
  const id = String(participantId || "").trim();
  let email = String(fallbackEmail || "").trim().toLowerCase();

  try {
    if (id) {
      const linked = await db.collection("users").where("participantId", "==", id).limit(1).get();
      if (!linked.empty) return linked.docs[0].id;

      const snap = await db.collection("participants").doc(id).get();
      const data = (snap.data() || {}) as any;
      const direct = String(data.uid || data.userId || "").trim();
      if (direct) return direct;
      if (!email) email = String(data.email || "").trim().toLowerCase();
    }
  } catch (error) {
    logger.warn("uidForParticipant.failed", { participantId: id, error: String(error) });
  }

  // email fallback until Phase 4 (docs/sme-identity-migration-plan.md)
  if (!email) return null;
  const [uid] = await uidsForEmails([email]);
  return uid || null;
}

/** Single-email convenience over uidsForEmails. */
export async function uidForEmail(email?: string | null): Promise<string | null> {
  const clean = String(email || "").trim().toLowerCase();
  if (!clean.includes("@")) return null;
  const [uid] = await uidsForEmails([clean]);
  return uid || null;
}

/**
 * The programme a notification belongs to, so the bell can show one programme
 * at a time (src/hooks/useNotificationCenter.ts). Pass whatever the caller
 * knows; the first that resolves wins:
 *   programId → the record's own applicationId → assignedInterventionId →
 *   the participant's only accepted application.
 * Returns null when nothing names a single programme (a staff-only notice, or
 * an SME accepted into several programmes): such notices show under every
 * programme, which is the right result for them.
 */
export async function programIdFor(refs: {
  programId?: unknown;
  applicationId?: unknown;
  assignedInterventionId?: unknown;
  participantId?: unknown;
}): Promise<string | null> {
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const direct = text(refs.programId);
  if (direct && direct !== "all") return direct;
  try {
    const applicationId = text(refs.applicationId);
    if (applicationId) {
      const app = await db.collection("applications").doc(applicationId).get();
      const id = text(app.get("programId"));
      if (id) return id;
    }
    const assignedId = text(refs.assignedInterventionId);
    if (assignedId) {
      const assigned = await db.collection("assignedInterventions").doc(assignedId).get();
      const id = text(assigned.get("programId"));
      if (id) return id;
    }
    const participantId = text(refs.participantId);
    if (participantId) {
      const apps = await db.collection("applications").where("participantId", "==", participantId).get();
      const programmes = new Set(
        apps.docs
          .filter((doc) => text(doc.get("applicationStatus")).toLowerCase() === "accepted")
          .map((doc) => text(doc.get("programId")))
          .filter(Boolean)
      );
      if (programmes.size === 1) return [...programmes][0];
    }
  } catch (error) {
    logger.warn("in_app_notification.program_lookup_failed", { error: String(error) });
  }
  return null;
}
