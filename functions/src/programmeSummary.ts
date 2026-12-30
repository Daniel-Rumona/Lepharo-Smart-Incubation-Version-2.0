import * as logger from "firebase-functions/logger";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { admin, db } from "./firebase";
import { TWIN_STAFF_ROLES } from "./twin/rules";
import {
  ALL_PROGRAMMES_SUMMARY_ID,
  buildProgrammeSummaries,
  PROGRAMME_SUMMARIES_COLLECTION,
  type ProgrammeSummary,
} from "./twin/programmeSummary";

// Programme summaries (see ./twin/programmeSummary for what each record holds):
//
//   programmeSummaries/{programId}   one programme
//   programmeSummaries/all           every programme together
//
// Rebuilt every hour from 06:00 to 18:00 (after the 05:30 digital twin run, whose
// saved records give the SME figures), and on demand by staff. Every programme is
// rebuilt from one read of each source, so a run costs about the same as one
// dashboard opening every collection -- once, instead of on every page load.
// Only this code writes; firestore.rules lets staff (and funders, for their own
// programmes) read and no browser write.
//
// Reading one from another function: readProgrammeSummary(programId).

const STAFF_ROLES = new Set(TWIN_STAFF_ROLES);
const BATCH_WRITE_SIZE = 400;
/** A manual refresh within this long of the last one returns the saved records instead. */
const MANUAL_REFRESH_COOLDOWN_MS = 2 * 60 * 1000;

const clean = (value: unknown) => String(value ?? "").trim();

const docsOf = (snapshot: FirebaseFirestore.QuerySnapshot) =>
  snapshot.docs.map((item) => ({ id: item.id, ...(item.data() as Record<string, any>) }));

// Same test as the digital twin (./digitalTwin.ts).
const isAcceptedApplication = (application: Record<string, any>) =>
  clean(application.applicationStatus || application.decision?.status).toLowerCase() === "accepted";

/** Firestore rejects undefined; summaries are plain JSON, so round-trip them. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const heartbeatRef = () => db.collection("systemHeartbeats").doc("programmeSummaryRefresh");

async function rebuildProgrammeSummaries(trigger: "schedule" | "manual") {
  const now = new Date();
  const [programs, departments, applications, assignments, packs, twins] = await Promise.all([
    db.collection("programs").get(),
    db.collection("departments").get(),
    db.collection("applications").get(),
    db.collection("assignedInterventions").get(),
    db.collection("consolidatedMOVs").get(),
    db.collection("digitalTwins").get(),
  ]);

  const summaries = buildProgrammeSummaries({
    now,
    programs: docsOf(programs),
    departments: docsOf(departments),
    applications: docsOf(applications).filter(isAcceptedApplication),
    assignments: docsOf(assignments),
    packs: docsOf(packs),
    twins: docsOf(twins),
  });

  for (let offset = 0; offset < summaries.length; offset += BATCH_WRITE_SIZE) {
    const batch = db.batch();
    summaries.slice(offset, offset + BATCH_WRITE_SIZE).forEach((summary) => {
      batch.set(db.collection(PROGRAMME_SUMMARIES_COLLECTION).doc(summary.programId), {
        ...plain(summary),
        savedAt: admin.firestore.FieldValue.serverTimestamp(),
        trigger,
      });
    });
    await batch.commit();
  }

  const result = { programmes: summaries.length, calculatedAt: now.toISOString(), trigger };
  await heartbeatRef().set(
    { lastRunAt: admin.firestore.FieldValue.serverTimestamp(), lastStatus: "ok", lastError: null, ...result },
    { merge: true }
  );
  return result;
}

export const programmeSummaryRefresh = onSchedule(
  {
    region: "us-central1",
    // Hourly through the working day; the first run follows digitalTwinNightly (05:30).
    schedule: "0 6-18 * * *",
    timeZone: "Africa/Johannesburg",
    timeoutSeconds: 300,
    memory: "1GiB",
    maxInstances: 1,
  },
  async () => {
    try {
      const result = await rebuildProgrammeSummaries("schedule");
      logger.info("programmeSummaryRefresh.complete", result);
    } catch (error: any) {
      const message = String(error?.message || error);
      logger.error("programmeSummaryRefresh.failed", { error: message });
      await heartbeatRef().set(
        { lastRunAt: admin.firestore.FieldValue.serverTimestamp(), lastStatus: "failed", lastError: message },
        { merge: true }
      );
    }
  }
);

/** "Refresh now" for staff: rebuilds every summary (rate-limited) and answers when it is done. */
export const refreshProgrammeSummaries = onCall(
  { region: "us-central1", timeoutSeconds: 300, memory: "1GiB" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Sign in to refresh the summaries.");
    const caller = (await db.collection("users").doc(request.auth.uid).get()).data() || {};
    const role = clean(caller.role).toLowerCase().replace(/\s+/g, "_");
    if (!STAFF_ROLES.has(role)) throw new HttpsError("permission-denied", "Programme summaries are refreshed by staff.");

    const last = (await heartbeatRef().get()).data() || {};
    const lastAt = Date.parse(clean(last.calculatedAt));
    if (last.lastStatus === "ok" && Number.isFinite(lastAt) && Date.now() - lastAt < MANUAL_REFRESH_COOLDOWN_MS) {
      return { refreshed: false, calculatedAt: last.calculatedAt };
    }
    const result = await rebuildProgrammeSummaries("manual");
    return { refreshed: true, calculatedAt: result.calculatedAt };
  }
);

/**
 * The saved summary for one programme, or for every programme with no id (or "all").
 * For other Cloud Functions (WhatsApp summaries, reports): one read, no counting.
 */
export async function readProgrammeSummary(programId?: string | null): Promise<ProgrammeSummary | null> {
  const id = clean(programId) || ALL_PROGRAMMES_SUMMARY_ID;
  const snapshot = await db.collection(PROGRAMME_SUMMARIES_COLLECTION).doc(id).get();
  return snapshot.exists ? (snapshot.data() as ProgrammeSummary) : null;
}
