import * as logger from "firebase-functions/logger";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { admin, db } from "./firebase";
import { sessionChangeIsWithinSameHour, sessionSeenAt, sessionUid, shouldAdvance, toDate } from "./lastSeenLogic";

/**
 * Keeps users/{uid}.lastSeenAt at the latest activity of that login's sessions
 * (to the hour, see lastSeenLogic.shouldAdvance), so the SME Risk Register no
 * longer reads every userSessions document to find it.
 *
 * Written, not just created: a session's lastSeenAt keeps moving with each
 * ping (src/utils/sessionTracking.ts), and the register has always shown that
 * last activity, not the sign-in time. Only an existing users doc is updated;
 * a session for a login without one changes nothing. Older sessions are
 * folded in once by scripts/backfill-last-login.cjs.
 */
export const onUserSessionLastSeen = onDocumentWritten(
  { region: "us-central1", document: "userSessions/{sessionId}" },
  async (event) => {
    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const after = event.data?.after?.exists ? event.data.after.data() : null;
    if (!after) return;

    const uid = sessionUid(after);
    const seenAt = sessionSeenAt(after);
    if (!uid || !seenAt) return;
    // Firestore document ids cannot contain "/".
    if (uid.includes("/")) return;
    if (sessionChangeIsWithinSameHour(before, after)) return;

    const userRef = db.collection("users").doc(uid);
    try {
      await db.runTransaction(async (transaction) => {
        const snap = await transaction.get(userRef);
        if (!snap.exists) return;
        if (!shouldAdvance(toDate(snap.get("lastSeenAt")), seenAt)) return;
        transaction.update(userRef, { lastSeenAt: admin.firestore.Timestamp.fromDate(seenAt) });
      });
    } catch (error) {
      logger.warn("onUserSessionLastSeen.failed", { uid, sessionId: event.params.sessionId, error: String(error) });
    }
  }
);
