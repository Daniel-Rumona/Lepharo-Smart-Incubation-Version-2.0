import { scheduledJob } from "./cronHeartbeat";
import { onRequest } from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { suppressRecordNotifications } from "./syntheticData";
import { buildAcceptanceEmail, buildRejectionEmail } from "./emailHelpers";
import { admin, db, getTransporter, getConsultantMapByIds, REMINDER_STATUSES, fmtDate, TaskDoc } from "./emailShared";
import { notifyInApp, uidForParticipant } from "./inAppNotifications";
import { uidsForEmails } from "./movRecipients";
import { NOTIFICATION_REGISTRY } from "./notificationEmailRegistry";

type InAppRequest = { type?: unknown; message?: unknown; link?: unknown; programId?: unknown };

/**
 * Optional in-app copy for a relayed email: the caller already chose these
 * recipients for the email, so this only mirrors it into the bell for those
 * of them who have an account. Registry types are refused -- they would make
 * onNotificationCreatedEmail send a second email (or mint action links).
 */
async function mirrorRelayedEmailInApp(request: InAppRequest | undefined, emails: string[], subject: string, senderUid: string) {
  if (!request || typeof request !== "object") return;
  const type = String(request.type || "").trim();
  if (!/^[a-z0-9_-]{1,60}$/i.test(type) || NOTIFICATION_REGISTRY[type]) return;
  const message = String(request.message || subject).trim().slice(0, 300);
  const link = typeof request.link === "string" && request.link.startsWith("/") && !request.link.startsWith("//") ? request.link.slice(0, 300) : null;
  // The caller's programme, if it names one (never 'All programmes').
  const programId = typeof request.programId === "string" && request.programId.trim() && request.programId !== "all" ? request.programId.trim().slice(0, 128) : null;
  await notifyInApp({ type, message, link, recipientIds: await uidsForEmails(emails), sentBy: senderUid, programId });
}

function buildAssignmentEmailHTML(opts: {
  task: TaskDoc;
  taskId: string;
  toName?: string | null;
  programName?: string | null;
  departmentName?: string | null;
}) {
  const due = opts.task.dueAt?.toDate?.() ? fmtDate(opts.task.dueAt.toDate()) : "—";
  const start = opts.task.startAt?.toDate?.() ? fmtDate(opts.task.startAt.toDate()) : "—";
  return `
<div style="font-family: Inter, Helvetica, Arial, sans-serif; line-height:1.55">
<p>Hi ${opts.toName || "there"},</p>
<p>You’ve been <b>assigned</b> a task:</p>
<p><b>${opts.task.title}</b></p>
<p style="margin:8px 0">${(opts.task.description || "").replace(/\n/g, "<br/>")}</p>
<table style="font-size:14px">
<tr><td><b>Program:</b></td><td style="padding-left:8px">${opts.programName || opts.task.programId}</td></tr>
<tr><td><b>Department:</b></td><td style="padding-left:8px">${opts.departmentName || opts.task.departmentId}</td></tr>
<tr><td><b>Start:</b></td><td style="padding-left:8px">${start}</td></tr>
<tr><td><b>Due:</b></td><td style="padding-left:8px">${due}</td></tr>
<tr><td><b>Priority:</b></td><td style="padding-left:8px">${opts.task.priority.toUpperCase()}</td></tr>
</table>
<p style="margin-top:16px">Please log in to update status or add notes.</p>
</div>`;
}

function buildReminderEmailHTML(opts: {
  task: TaskDoc;
  type: "dueSoon" | "overdue";
  toName?: string | null;
  programName?: string | null;
  departmentName?: string | null;
}) {
  const due = opts.task.dueAt?.toDate?.() ? fmtDate(opts.task.dueAt.toDate()) : "—";
  const severity = opts.type === "overdue" ? "OVERDUE" : "DUE SOON";
  const bannerColor = opts.type === "overdue" ? "#ff4d4f" : "#faad14";
  const bannerText = opts.type === "overdue" ? "Overdue" : "Due within 24 hours";
  return `
<div style="font-family: Inter, Helvetica, Arial, sans-serif; line-height:1.55">
<div style="padding:8px 12px; background:${bannerColor}; color:#fff; display:inline-block; border-radius:6px; font-weight:600">${bannerText}</div>
<p style="margin-top:16px">Hi ${opts.toName || "there"},</p>
<p>The following task is <b>${severity}</b>:</p>
<p><b>${opts.task.title}</b></p>
<p style="margin:8px 0">${(opts.task.description || "").replace(/\n/g, "<br/>")}</p>
<table style="font-size:14px">
<tr><td><b>Program:</b></td><td style="padding-left:8px">${opts.programName || opts.task.programId}</td></tr>
<tr><td><b>Department:</b></td><td style="padding-left:8px">${opts.departmentName || opts.task.departmentId}</td></tr>
<tr><td><b>Due:</b></td><td style="padding-left:8px">${due}</td></tr>
<tr><td><b>Status:</b></td><td style="padding-left:8px">${opts.task.status.toUpperCase()}</td></tr>
<tr><td><b>Priority:</b></td><td style="padding-left:8px">${opts.task.priority.toUpperCase()}</td></tr>
</table>
<p style="margin-top:16px">Please log in and update/complete the task.</p>
</div>`;
}

export const sendEmail = onRequest({ region: "us-central1", invoker: "public" }, async (req, res): Promise<void> => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") { res.status(204).send(""); return; }
  if (req.method !== "POST") { res.status(405).json({ ok: false, error: "method_not_allowed" }); return; }

  const auth = req.headers.authorization || "";
  const idToken = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!idToken) { res.status(401).json({ ok: false, error: "missing_id_token" }); return; }
  let uid = "";
  try {
    uid = (await admin.auth().verifyIdToken(idToken)).uid;
  } catch {
    res.status(401).json({ ok: false, error: "invalid_id_token" });
    return;
  }

  const emailRx = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const transporter = getTransporter();
  // Every email sent through this endpoint shows the support team as the sender.
  const fromAddress = process.env.SMTP_FROM || process.env.SMTP_USER!;
  const from = `"Lepharo Smart Incubation Support" <${(fromAddress.match(/<([^>]+)>/)?.[1] || fromAddress).trim()}>`;

  type Personalized = { to: string; subject: string; html?: string; text?: string };
  const body = (req.body || {}) as
    | { to?: string | string[]; subject?: string; text?: string; html?: string; inApp?: InAppRequest }
    | { messages?: Personalized[] };

  try {
    if ("messages" in body && Array.isArray(body.messages)) {
      const list = body.messages;
      if (!list.length) { res.status(400).json({ ok: false, error: "messages_required" }); return; }
      if (list.length > 200) { res.status(400).json({ ok: false, error: "too_many_recipients_max_200" }); return; }
      let sent = 0;
      for (const m of list) {
        if (!m?.to || !emailRx.test(m.to)) { res.status(400).json({ ok: false, error: "invalid_to_in_messages" }); return; }
        if (!m?.subject || typeof m.subject !== "string" || m.subject.length > 200) {
          res.status(400).json({ ok: false, error: "invalid_subject_in_messages" }); return;
        }
        await transporter.sendMail({ from, to: m.to, subject: m.subject, html: m.html, text: m.text });
        sent++;
      }
      logger.info("email_sent_personalized", { uid, sent });
      res.status(200).json({ ok: true, mode: "personalized", sent }); return;
    }

    const { to, subject, text, html, inApp } = body as { to?: string | string[]; subject?: string; text?: string; html?: string; inApp?: InAppRequest };
    if (!subject || typeof subject !== "string" || subject.length > 200) {
      res.status(400).json({ ok: false, error: "invalid_subject" }); return;
    }
    if ((!text && !html) || (text && typeof text !== "string") || (html && typeof html !== "string")) {
      res.status(400).json({ ok: false, error: "invalid_body" }); return;
    }

    if (typeof to === "string") {
      if (!to || !emailRx.test(to)) { res.status(400).json({ ok: false, error: "invalid_to" }); return; }
      const info = await transporter.sendMail({ from, to, subject, text, html });
      logger.info("email_sent_single", { uid, to, subject, messageId: info.messageId });
      await mirrorRelayedEmailInApp(inApp, [to], subject, uid);
      res.status(200).json({ ok: true, mode: "single", messageId: info.messageId }); return;
    }

    if (Array.isArray(to)) {
      const bccList = to.filter(e => emailRx.test(e));
      if (!bccList.length) { res.status(400).json({ ok: false, error: "invalid_to_list" }); return; }
      if (bccList.length > 500) { res.status(400).json({ ok: false, error: "too_many_recipients_max_500" }); return; }
      const info = await transporter.sendMail({
        from,
        to: from,
        bcc: bccList,
        subject,
        text,
        html,
      });
      logger.info("email_sent_bcc", { uid, count: bccList.length, subject, messageId: info.messageId });
      await mirrorRelayedEmailInApp(inApp, bccList, subject, uid);
      res.status(200).json({ ok: true, mode: "bcc", sent: bccList.length, messageId: info.messageId }); return;
    }

    res.status(400).json({ ok: false, error: "missing_to_or_messages" }); return;
  } catch (e: any) {
    logger.error("email_send_failed", { uid, err: String(e) });
    res.status(502).json({ ok: false, error: "send_failed" }); return;
  }
});

export const onApplicationDecisionEmail = onDocumentWritten(
  { region: "us-central1", document: "applications/{appId}" },
  async (event) => {
    try {
      const before = event.data?.before?.data() as any | undefined;
      const after = event.data?.after?.data() as any | undefined;
      if (!after) return;
      const prev = String(before?.applicationStatus || "").toLowerCase();
      const next = String(after?.applicationStatus || "").toLowerCase();
      if (suppressRecordNotifications(after, event.params.appId)) return;
      if (prev === next) return;
      if (next !== "accepted" && next !== "rejected") return;
      // An SME added manually or imported carries the staff member's choice; absent
      // (every other acceptance, old version included) means send as always.
      if (next === "accepted" && after.sendAcceptanceEmail === false) return;

      const already = after?.notifications?.statusEmail?.[next]?.sentAt ?? null;
      if (already) return;

      const to = after?.applicantEmail || after?.email || after?._contact?.email || null;
      if (!to) return;
      const name = after?.beneficiaryName || after?.applicantName || after?.businessName || "Applicant";
      const programName = after?.programName || after?.program?.name || null;
      const transporter = getTransporter();
      const from = process.env.SMTP_FROM || process.env.SMTP_USER!;

      if (next === "accepted") {
        const email = buildAcceptanceEmail({ name, programName, loginUrl: process.env.APP_LOGIN_URL || "https://lepharosmartinc.co.za/login" });
        // Decisions reach real applicants during the pilot too (pilotGuard.ts).
        await transporter.sendMail({ from, to, subject: email.subject, html: email.html, text: email.text, pilotExempt: true } as any);
      } else {
        const { subject, html, text } = buildRejectionEmail({ name, programName });
        await transporter.sendMail({ from, to, subject, html, text, pilotExempt: true } as any);
      }

      await notifyInApp({
        type: next === "accepted" ? "application_accepted" : "application_rejected",
        message: next === "accepted"
          ? `Your application${programName ? ` to ${programName}` : ""} has been accepted.`
          : `Your application${programName ? ` to ${programName}` : ""} was not successful this time.`,
        recipientIds: [await uidForParticipant(after?.participantId, to)],
        applicationId: event.params.appId,
        participantId: after?.participantId,
        programId: after?.programId,
      });

      await event.data!.after!.ref.set(
        {
          notifications: {
            statusEmail: {
              [next]: {
                sentAt: admin.firestore.FieldValue.serverTimestamp(),
                to,
              },
            },
          },
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    } catch (e) {
      logger.error("onApplicationDecisionEmail.failed", { err: String(e) });
    }
  }
);

export const onTaskWriteSendEmails = onDocumentWritten(
  { region: "us-central1", document: "tasks/{taskId}" },
  async (event) => {
    try {
      const before = event.data?.before?.data() as TaskDoc | undefined;
      const after = event.data?.after?.data() as TaskDoc | undefined;
      if (!after) return;
      const taskId = String(event.params.taskId);
      const transporter = getTransporter();
      const from = process.env.SMTP_FROM || process.env.SMTP_USER!;

      const prevIds = new Set((before?.assignees || []).map(a => a.userId));
      const nextIds = new Set((after.assignees || []).map(a => a.userId));
      const added = [...nextIds].filter(id => !prevIds.has(id));
      if (added.length) {
        const consultantMap = await getConsultantMapByIds(added);
        const [progSnap, deptSnap] = await Promise.all([
          db.collection("programs").doc(after.programId).get().catch(() => null),
          db.collection("departments").doc(after.departmentId).get().catch(() => null),
        ]);
        const programName = progSnap?.exists ? (progSnap.data() as any)?.name : null;
        const departmentName = deptSnap?.exists ? (deptSnap.data() as any)?.name : null;
        let sent = 0;
        for (const id of added) {
          const c = consultantMap.get(id);
          if (!c?.email) continue;
          const subject = `New Task Assigned: ${after.title}`;
          const html = buildAssignmentEmailHTML({ task: after, taskId, toName: c?.name || null, programName, departmentName });
          const text = `You’ve been assigned a task: ${after.title}\nDue: ${after.dueAt?.toDate?.()?.toISOString() || "—"}`;
          await transporter.sendMail({ from, to: c.email, subject, html, text });
          sent++;
        }
        if (sent) logger.info("onTaskWriteSendEmails.assignment_sent", { taskId, sent });
        await notifyInApp({
          type: "task_assigned",
          message: `You've been assigned a task: ${after.title}`,
          recipientIds: added,
          taskId,
          programId: after.programId,
        });
      }

      const becameDone = before?.status !== "done" && after.status === "done";
      if (becameDone && after.createdBy) {
        await notifyInApp({
          type: "task_completed",
          message: `The task "${after.title}" has been marked done.`,
          recipientIds: [after.createdBy],
          taskId,
          programId: after.programId,
        });
        const creatorSnap = await db.collection("users").doc(after.createdBy).get().catch(() => null);
        const creatorEmail = creatorSnap?.data()?.email;
        const creatorName = creatorSnap?.data()?.name || null;
        if (creatorEmail) {
          await transporter.sendMail({
            from,
            to: creatorEmail,
            subject: `Task Completed: ${after.title}`,
            html: `
<div style="font-family:Inter,Arial">
<p>Hi ${creatorName || "there"},</p>
<p>The task <b>${after.title}</b> has been marked <b>Done</b>.</p>
<table style="font-size:14px">
<tr><td><b>Program:</b></td><td style="padding-left:8px">${after.programId || "—"}</td></tr>
<tr><td><b>Department:</b></td><td style="padding-left:8px">${after.departmentId || "—"}</td></tr>
<tr><td><b>Completed at:</b></td><td style="padding-left:8px">${fmtDate(new Date())}</td></tr>
</table>
</div>
`,
            text: `Task completed: ${after.title}`,
          });
          logger.info("onTaskWriteSendEmails.completed_notice_sent", { taskId, to: creatorEmail });
        }
      }
    } catch (e) {
      logger.error("onTaskWriteSendEmails.failed", { err: String(e) });
    }
  }
);

export const taskDeadlineNotifier = scheduledJob("taskDeadlineNotifier",
  {
    region: "us-central1",
    schedule: "0 9,13,17 * * *",
    timeZone: "Africa/Johannesburg",
  },
  async () => {
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const transporter = getTransporter();
    const from = process.env.SMTP_FROM || process.env.SMTP_USER!;
    const q = db.collection("tasks")
      .where("status", "in", REMINDER_STATUSES)
      .where("dueAt", "<", admin.firestore.Timestamp.fromDate(now));

    const snap = await q.limit(1000).get();
    if (snap.empty) return;

    for (const d of snap.docs) {
      const task = d.data() as TaskDoc;
      const taskId = d.id;
      const flags = task.reminderFlags || {};
      if (flags.overdueLastSentDay === todayStr) continue;
      const assigneeIds = (task.assignees || []).map(a => a.userId);
      if (!assigneeIds.length) continue;
      const consultantMap = await getConsultantMapByIds(assigneeIds);
      const [progSnap, deptSnap] = await Promise.all([
        db.collection("programs").doc(task.programId).get().catch(() => null),
        db.collection("departments").doc(task.departmentId).get().catch(() => null),
      ]);
      const programName = progSnap?.exists ? (progSnap.data() as any)?.name : null;
      const departmentName = deptSnap?.exists ? (deptSnap.data() as any)?.name : null;
      let sentAny = false;
      for (const id of assigneeIds) {
        const c = consultantMap.get(id);
        if (!c?.email) continue;
        const subject = `Overdue Task: ${task.title}`;
        const html = buildReminderEmailHTML({ task, type: "overdue", toName: c?.name || null, programName, departmentName });
        const text = `The task "${task.title}" is OVERDUE. Due: ${task.dueAt?.toDate?.()?.toISOString() || "—"}`;
        await transporter.sendMail({ from, to: c.email, subject, html, text });
        sentAny = true;
      }
      if (sentAny) {
        await notifyInApp({
          type: "task_overdue",
          message: `The task "${task.title}" is overdue.`,
          recipientIds: assigneeIds,
          taskId,
          programId: task.programId,
        });
        await d.ref.set({
          reminderFlags: {
            ...(task.reminderFlags || {}),
            overdueLastSentDay: todayStr,
            lastReminderAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        logger.info("taskDeadlineNotifier.overdue_sent", { taskId });
      }
    }
  }
);
