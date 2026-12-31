import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import * as logger from 'firebase-functions/logger';
import { admin, db } from './firebase';
import { CALLABLE_CORS } from './config';
import { APP_BASE_URL } from './emailShared';
import { logBrevoSend, sendViaBrevo } from './brevoClient';
import { notifyInApp, uidForParticipant } from './inAppNotifications';
import { sendWhatsAppAlert } from './whatsappAlerts';
import { departmentIdsForRole } from './departmentRoles';
import { accepted, activeStaffIn, companyOf, staffCaller, type Caller } from './smeServiceFreeze';
import {
  DEFAULT_NOTICE_DAYS, EXIT_GROUNDS, EXIT_TEMPLATE_ID, EXIT_TYPES, QMS_112F, QMS_112F_FIELDS, QMS_160F,
  exitReasonText, isOpenExit, questionnaireDraft, signatureBlocker, statusAfterSignature,
} from './smeExitLogic';
import { buildExitQuestionnairePdf, buildNonResponsiveDeclarationPdf, exitPdfFileName } from './smeExitPdf';

/**
 * SME exit cases: smeExits/{caseId}, written only here. See smeExitLogic.ts
 * for the two QMS forms. A case ends in `exited` (the application's
 * incubationStatus becomes Exited, with the date, type and reason; nothing is
 * deleted) or `cancelled`. Every step is added to the case's history.
 *
 * The 112 F questionnaire is an ordinary survey (sentForms) made from the QMS
 * template, so the SME answers it on the usual survey page, even while its
 * services are frozen. onExitQuestionnaireAnswered moves the case on when it
 * is submitted.
 */

const EXITS = 'smeExits';
const clean = (value: unknown) => String(value ?? '').trim();
const lower = (value: unknown) => clean(value).toLowerCase();
const esc = (value: unknown) => clean(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
const toDate = (value: any): Date | null => {
  if (!value) return null;
  const date = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
  return Number.isFinite(date?.getTime?.()) ? date : null;
};

const isCoordinator = (caller: Caller) => lower(caller.profile.role) === 'projectadmin';
const smeLink = (exitCase: any) => `/participants?sme=${encodeURIComponent(clean(exitCase.participantId) || clean(exitCase.applicationId))}`;
const historyEntry = (caller: Caller | null, action: string, note?: string) => ({
  at: new Date().toISOString(), by: caller?.uid || 'system', byName: caller?.name || 'System', action, ...(note ? { note } : {}),
});

/** A Centre Co-ordinator with a branch handles that branch's SMEs only. */
function coordinatorCovers(caller: Caller, app: any) {
  const branch = clean(caller.profile.assignedBranch?.id ?? caller.profile.assignedBranch ?? caller.profile.branchId);
  const appBranch = clean(app.branchId);
  return !branch || !appBranch || branch === appBranch;
}

async function loadCase(caseId: string) {
  if (!caseId || caseId.includes('/')) throw new HttpsError('invalid-argument', 'Missing exit case.');
  const ref = db.collection(EXITS).doc(caseId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Exit case not found.');
  return { ref, data: snap.data() as any };
}

async function romStaff(exclude: string[] = []) {
  return activeStaffIn(await departmentIdsForRole('rom'), exclude);
}

/** The QMS 112 F template, so it also shows among ROM's survey templates. */
async function ensureQuestionnaireTemplate(departmentId: string) {
  const ref = db.collection('formTemplates').doc(EXIT_TEMPLATE_ID);
  if ((await ref.get()).exists) return;
  await ref.set({
    title: `${QMS_112F.title} (${QMS_112F.code})`,
    description: `${QMS_112F.code} · ${QMS_112F.revision} · effective ${QMS_112F.effective}. Sent from the SME's Access tab when it exits voluntarily.`,
    fields: QMS_112F_FIELDS,
    department: departmentId || '',
    status: 'published',
    systemKey: 'qms_112f_exit',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

type Delivery = { email: string; whatsapp: string; inApp: string };

/** Email, WhatsApp (if the SME said yes to it) and in-app, each recorded. */
async function deliverToSme(exitCase: any, message: { subject: string; headline: string; paragraphs: string[]; link: string; button: string; whatsappDetails: string; dedupeKey: string; logType: string }): Promise<Delivery> {
  const result: Delivery = { email: 'skipped', whatsapp: 'skipped', inApp: 'skipped' };
  const url = `${APP_BASE_URL}${message.link}`;
  const name = clean(exitCase.representative) || 'there';
  const email = clean(exitCase.email).toLowerCase();
  if (email.includes('@')) {
    const html = `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7fb;padding:24px 0;">
        <tr><td align="center">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#fff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
            <tr><td style="padding:24px;background:#111827;color:#fff;font-family:Inter,Arial"><h2 style="margin:0">${esc(message.headline)}</h2></td></tr>
            <tr><td style="padding:24px;font-family:Inter,Arial;color:#111">
              <p>Dear ${esc(name)},</p>
              ${message.paragraphs.map(p => `<p>${esc(p)}</p>`).join('')}
              <p style="margin:24px 0"><a href="${esc(url)}" style="background:#111827;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block">${esc(message.button)}</a></p>
              <p>Warm regards,<br/><b>ROM Team</b><br/>Lepharo</p>
            </td></tr>
          </table>
        </td></tr>
      </table>`;
    const text = `Dear ${name},\n\n${message.paragraphs.join('\n\n')}\n\n${message.button}: ${url}\n\nWarm regards,\nROM Team\nLepharo\n`;
    try {
      const { messageId } = await sendViaBrevo({ to: email, subject: message.subject, html, text, tags: ['sme-exit'] });
      result.email = 'sent';
      await logBrevoSend({ type: message.logType, to: email, subject: message.subject, status: 'sent', messageId, participantId: exitCase.participantId, programId: exitCase.programId });
    } catch (error: any) {
      result.email = 'failed';
      logger.error('sme_exit.email_failed', { caseId: exitCase.id, error: String(error?.message || error) });
      await logBrevoSend({ type: message.logType, to: email, subject: message.subject, status: 'failed', error: String(error?.message || error), participantId: exitCase.participantId, programId: exitCase.programId });
    }
  }
  const uid = await uidForParticipant(exitCase.participantId, email);
  if (uid) {
    const sent = await sendWhatsAppAlert(uid, { name, headline: message.headline, details: message.whatsappDetails }, message.dedupeKey).catch(() => false);
    result.whatsapp = sent ? 'sent' : 'not sent (no WhatsApp consent or not delivered)';
    await notifyInApp({ type: 'sme-exit', message: message.whatsappDetails, recipientIds: [uid], link: message.link, exitCaseId: exitCase.id, programId: exitCase.programId || null });
    result.inApp = 'sent';
  }
  return result;
}

async function sendQuestionnaire(exitCase: any, caller: Caller) {
  return deliverToSme(exitCase, {
    subject: `${QMS_112F.title} – ${exitCase.companyName}`,
    headline: 'Your exit questionnaire',
    paragraphs: [
      `We understand that ${exitCase.companyName} is leaving the incubation programme. Please complete the SMME Exit Questionnaire (${QMS_112F.code}) so we can record your exit and learn from your experience.`,
      'You can answer it online, or print, sign and upload the form on the same page.',
    ],
    link: `/incubatee/surveys/respond/${exitCase.sentFormId}`,
    button: 'Complete the questionnaire',
    whatsappDetails: `Please complete your SMME exit questionnaire in the Lepharo app: ${APP_BASE_URL}/incubatee/surveys/respond/${exitCase.sentFormId}`,
    dedupeKey: `sme-exit-questionnaire:${exitCase.id}:${Date.now()}`,
    logType: 'SME_EXIT_QUESTIONNAIRE',
  }).then(delivery => ({ ...delivery, at: new Date().toISOString(), by: caller.uid, byName: caller.name, kind: 'questionnaire' }));
}

export const startSmeExit = onCall({ region: 'us-central1', cors: CALLABLE_CORS }, async request => {
  const caller = await staffCaller(request);
  const applicationId = clean(request.data?.applicationId);
  const type = clean(request.data?.type);
  const grounds = clean(request.data?.grounds);
  const note = clean(request.data?.note).slice(0, 1000);
  if (!applicationId || applicationId.includes('/')) throw new HttpsError('invalid-argument', 'Missing SME.');
  if (!(EXIT_TYPES as readonly string[]).includes(type)) throw new HttpsError('invalid-argument', 'Choose the kind of exit.');
  if (type === 'non_responsive' && !EXIT_GROUNDS.some(g => g.value === grounds)) throw new HttpsError('invalid-argument', 'Tick the grounds for the automatic exit.');

  const appSnap = await db.collection('applications').doc(applicationId).get();
  const app = appSnap.data();
  if (!app || !accepted(app)) throw new HttpsError('failed-precondition', 'Only accepted SMEs can exit.');
  if (lower(app.incubationStatus) === 'exited') throw new HttpsError('failed-precondition', 'This SME has already exited.');
  const allowed = caller.isRom || caller.isAdmin || (type === 'non_responsive' && isCoordinator(caller) && coordinatorCovers(caller, app));
  if (!allowed) {
    throw new HttpsError('permission-denied', type === 'voluntary'
      ? 'Only ROM or an administrator can start a voluntary exit.'
      : 'Only ROM, the Centre Co-ordinator or an administrator can start an automatic exit.');
  }
  const participantId = clean(app.participantId);
  if (type === 'voluntary' && !participantId) throw new HttpsError('failed-precondition', 'This SME has no linked profile to send the questionnaire to.');
  const participant = participantId ? (await db.collection('participants').doc(participantId).get()).data() || {} : {};

  const open = await db.collection(EXITS).where('applicationId', '==', applicationId).get();
  if (open.docs.some(d => isOpenExit(d.data().status))) throw new HttpsError('already-exists', 'This SME already has an open exit case.');

  const ref = db.collection(EXITS).doc();
  const companyName = companyOf(app);
  const representative = clean(app.beneficiaryName || app.participantName || participant.name || participant.ownerName || participant.fullName);
  const exitCase: Record<string, any> = {
    applicationId,
    participantId: participantId || null,
    programId: clean(app.programId) || null,
    companyName,
    representative: representative || null,
    email: clean(app.email || participant.email).toLowerCase() || null,
    smmeNo: clean(app.smmeNo) || null,
    branchId: clean(app.branchId) || null,
    region: clean(app.branchName || participant.branchName) || null,
    type,
    grounds: type === 'non_responsive' ? grounds : null,
    status: 'awaiting_response',
    note: note || null,
    uploads: [],
    sends: [],
    signatures: {},
    createdBy: caller.uid,
    createdByName: caller.name,
    createdAt: new Date(),
    history: [historyEntry(caller, type === 'voluntary' ? 'Started a voluntary exit (112 F)' : 'Started an automatic exit (160 F)', note)],
  };

  if (type === 'voluntary') {
    const romIds = await departmentIdsForRole('rom');
    const department = (caller.isRom && caller.departmentId) || romIds[0] || caller.departmentId || '';
    await ensureQuestionnaireTemplate(department);
    const startedAt = toDate(app.acceptedAt) || toDate(app.dateAccepted) || toDate(app.createdAt);
    const formRef = db.collection('sentForms').doc();
    const fields = QMS_112F_FIELDS;
    const questions = fields.map(field => ({ ...field, question: field.label, questionText: field.label, required: !!field.required, options: field.options || [] }));
    const batch = db.batch();
    batch.set(formRef, {
      title: `${QMS_112F.title} (${QMS_112F.code})`,
      description: `${companyName}: please complete this questionnaire about leaving the incubation programme.`,
      templateId: EXIT_TEMPLATE_ID,
      department,
      programId: exitCase.programId,
      participantIds: [participantId],
      sentBy: caller.uid,
      sentAt: admin.firestore.Timestamp.now(),
      dueDate: null,
      exitCaseId: ref.id,
    });
    batch.set(formRef.collection('responses').doc(participantId), {
      participantId,
      participantName: representative || companyName,
      companyName,
      email: exitCase.email || '',
      branchId: exitCase.branchId,
      branchName: exitCase.region,
      name: representative || companyName,
      completed: false,
      fields,
      questions,
      answers: {},
      answersDraft: questionnaireDraft({ smmeNo: exitCase.smmeNo, companyName, representative, startedAt }),
    });
    await batch.commit();
    exitCase.sentFormId = formRef.id;
  }

  await ref.set(exitCase);
  const created = { id: ref.id, ...exitCase };
  if (type === 'voluntary' && request.data?.send !== false) {
    const delivery = await sendQuestionnaire(created, caller);
    await ref.update({ sends: admin.firestore.FieldValue.arrayUnion(delivery) });
  }
  await notifyInApp({
    type: 'sme-exit',
    message: `${caller.name} started ${type === 'voluntary' ? 'a voluntary exit' : 'an automatic exit'} for ${companyName}.`,
    recipientIds: await romStaff([caller.uid]),
    link: smeLink(created),
    exitCaseId: ref.id,
    programId: exitCase.programId || null,
  });
  logger.info('sme_exit.started', { caseId: ref.id, applicationId, type });
  return { caseId: ref.id };
});

/** Re-send the 112 F questionnaire, or send the 160 F final notice. */
export const sendSmeExitMessage = onCall({ region: 'us-central1', cors: CALLABLE_CORS }, async request => {
  const caller = await staffCaller(request);
  const { ref, data } = await loadCase(clean(request.data?.caseId));
  const exitCase = { id: ref.id, ...data };
  if (!isOpenExit(data.status)) throw new HttpsError('failed-precondition', 'This exit case is closed.');
  if (!(caller.isRom || caller.isAdmin || (data.type === 'non_responsive' && isCoordinator(caller)))) {
    throw new HttpsError('permission-denied', 'Only ROM, the Centre Co-ordinator or an administrator can send this.');
  }
  if (data.type === 'voluntary') {
    const delivery = await sendQuestionnaire(exitCase, caller);
    await ref.update({ sends: admin.firestore.FieldValue.arrayUnion(delivery), history: admin.firestore.FieldValue.arrayUnion(historyEntry(caller, 'Sent the questionnaire again')) });
    return { delivery };
  }
  const days = Math.min(60, Math.max(3, Math.round(Number(request.data?.days) || DEFAULT_NOTICE_DAYS)));
  const deadline = new Date(Date.now() + days * 86_400_000);
  const deadlineLabel = deadline.toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Johannesburg' });
  const delivery = await deliverToSme(exitCase, {
    subject: `Final notice – ${data.companyName}`,
    headline: 'Final notice before exit',
    paragraphs: [
      `We have not been able to engage ${data.companyName} in the incubation programme. If we do not hear from you by ${deadlineLabel}, your business will be exited from the programme.`,
      'If you would like to continue, please contact the programme team before then.',
    ],
    link: '/incubatee/sme/submit-inquiry',
    button: 'Contact the programme team',
    whatsappDetails: `We have not been able to engage ${data.companyName}. Please contact the programme team by ${deadlineLabel}, or your business will be exited from the programme.`,
    dedupeKey: `sme-exit-notice:${ref.id}:${Date.now()}`,
    logType: 'SME_EXIT_FINAL_NOTICE',
  });
  await ref.update({
    finalNotice: { sentAt: new Date(), deadline, days, by: caller.uid, byName: caller.name, ...delivery },
    sends: admin.firestore.FieldValue.arrayUnion({ ...delivery, at: new Date().toISOString(), by: caller.uid, byName: caller.name, kind: 'final_notice' }),
    history: admin.firestore.FieldValue.arrayUnion(historyEntry(caller, `Sent a final notice (${days} days to respond)`)),
  });
  return { delivery, deadline: deadline.toISOString() };
});

/** Records a file already uploaded to smeExits/{caseId}/…: the signed 112 F, or 160 F proof. */
export const recordSmeExitUpload = onCall({ region: 'us-central1', cors: CALLABLE_CORS }, async request => {
  const caller = await staffCaller(request);
  const { ref, data } = await loadCase(clean(request.data?.caseId));
  const path = clean(request.data?.path);
  const name = clean(request.data?.name).slice(0, 200) || path.split('/').pop() || 'file';
  const kind = clean(request.data?.kind);
  if (!isOpenExit(data.status)) throw new HttpsError('failed-precondition', 'This exit case is closed.');
  if (!['signed_form', 'proof'].includes(kind)) throw new HttpsError('invalid-argument', 'Unknown kind of file.');
  if (!path.startsWith(`smeExits/${ref.id}/`) || path.includes('..')) throw new HttpsError('invalid-argument', 'Upload the file to this exit case first.');
  if (!(caller.isRom || caller.isAdmin || isCoordinator(caller))) throw new HttpsError('permission-denied', 'Only ROM, the Centre Co-ordinator or an administrator can attach files.');
  const [exists] = await admin.storage().bucket().file(path).exists();
  if (!exists) throw new HttpsError('not-found', 'The file was not found. Upload it again.');

  const upload = { path, name, kind, uploadedBy: caller.uid, uploadedByName: caller.name, at: new Date().toISOString() };
  const patch: Record<string, any> = {
    uploads: admin.firestore.FieldValue.arrayUnion(upload),
    history: admin.firestore.FieldValue.arrayUnion(historyEntry(caller, kind === 'proof' ? `Attached proof: ${name}` : `Uploaded the signed questionnaire: ${name}`)),
  };
  if (kind === 'signed_form' && data.type === 'voluntary' && data.status === 'awaiting_response') {
    patch.status = 'response_received';
    patch.responseReceivedAt = new Date();
    patch.responseSource = 'upload';
  }
  await ref.update(patch);
  return { ok: true };
});

/**
 * A signature on the case. ROM's signature completes the exit: the incubator
 * sign-off on 112 F, the R&O representative on 160 F. The Centre Co-ordinator
 * signs 160 F first, with the declaration details.
 */
/** An answer as text for the PDF: lists joined, dates as given. */
const answerText = (value: unknown): string =>
  Array.isArray(value) ? value.map(answerText).filter(Boolean).join(', ') : value === null || value === undefined ? '' : clean(value);

/**
 * The QMS form of a case as a PDF, from the case and (for 112 F) the SME's
 * answers. Signed-off (exited) copies are stored with the case; drafts are not.
 */
async function renderExitPdf(caseId: string): Promise<{ bytes: Uint8Array; final: boolean; exitCase: any }> {
  const snap = await db.collection(EXITS).doc(caseId).get();
  const exitCase = { id: caseId, ...(snap.data() as any) };
  const generatedAt = new Date();
  const final = exitCase.status === 'exited';
  const uploads: Array<{ name: string; kind: string }> = Array.isArray(exitCase.uploads) ? exitCase.uploads : [];
  if (exitCase.type === 'voluntary') {
    const response = exitCase.sentFormId && exitCase.participantId
      ? (await db.collection('sentForms').doc(exitCase.sentFormId).collection('responses').doc(exitCase.participantId).get()).data()
      : null;
    const submitted = response?.completed === true;
    const answers: Record<string, unknown> = submitted ? response?.answers || {} : {};
    const app = (await db.collection('applications').doc(clean(exitCase.applicationId)).get()).data() || {};
    const startedAt = toDate(app.acceptedAt) || toDate(app.dateAccepted) || toDate(app.createdAt);
    const bytes = await buildExitQuestionnairePdf({
      caseId,
      incubationCode: answerText(answers.incubation_code) || exitCase.smmeNo,
      companyName: answerText(answers.company_name) || exitCase.companyName,
      representative: answerText(answers.representative) || exitCase.representative,
      incubationStart: answerText(answers.incubation_start) || startedAt?.toISOString() || null,
      incubationEnd: toDate(exitCase.exitedAt)?.toISOString() || answerText(answers.incubation_end) || null,
      answers: submitted
        ? QMS_112F_FIELDS.filter(field => /^q\d/.test(field.id)).map(field => ({ label: field.label, value: answerText(answers[field.id]) }))
        : [],
      paperFormNames: uploads.filter(upload => upload.kind === 'signed_form').map(upload => upload.name),
      smmeSignatory: submitted ? answerText(answers.smme_signatory) || null : null,
      smmeSignedOn: submitted ? answerText(answers.smme_signed_on) || null : null,
      incubator: exitCase.signatures?.rom || null,
      generatedAt,
    });
    return { bytes, final, exitCase };
  }
  const declaration = exitCase.declaration || {};
  const bytes = await buildNonResponsiveDeclarationPdf({
    caseId,
    companyName: declaration.companyName || exitCase.companyName,
    directorName: declaration.directorName || null,
    region: declaration.region || exitCase.region,
    incubationRef: declaration.incubationRef || exitCase.smmeNo,
    grounds: declaration.grounds || exitCase.grounds,
    proofNames: uploads.filter(upload => upload.kind === 'proof').map(upload => upload.name),
    finalNotice: exitCase.finalNotice
      ? { sentAt: toDate(exitCase.finalNotice.sentAt)?.toISOString() || null, deadline: toDate(exitCase.finalNotice.deadline)?.toISOString() || null }
      : null,
    coordinator: exitCase.signatures?.coordinator || null,
    rom: exitCase.signatures?.rom || null,
    generatedAt,
  });
  return { bytes, final, exitCase };
}

/** Stores the signed-off copy at smeExits/{caseId}/… (never overwriting) and records it on the case. */
async function storeFinalExitPdf(caseId: string, caller: Caller | null) {
  const { bytes, final, exitCase } = await renderExitPdf(caseId);
  if (!final) return null;
  const name = exitPdfFileName(exitCase.type, exitCase.companyName, new Date());
  const path = `smeExits/${caseId}/${name}`;
  await admin.storage().bucket().file(path).save(Buffer.from(bytes), {
    contentType: 'application/pdf',
    resumable: false,
    metadata: { metadata: { uploadedBy: caller?.uid || 'system', exitCaseId: caseId } },
  });
  const formPdf = { path, name, generatedAt: new Date().toISOString() };
  await db.collection(EXITS).doc(caseId).update({
    formPdf,
    history: admin.firestore.FieldValue.arrayUnion(historyEntry(caller, `Filed the signed ${exitCase.type === 'voluntary' ? QMS_112F.code : QMS_160F.code} PDF`)),
  });
  return formPdf;
}

/**
 * The case's QMS form as a PDF: the filed copy once the SME has exited (filed
 * now if it is missing), otherwise a DRAFT generated on the spot and not stored.
 */
export const getSmeExitPdf = onCall({ region: 'us-central1', cors: CALLABLE_CORS, memory: '512MiB' }, async request => {
  const caller = await staffCaller(request);
  if (!(caller.isRom || caller.isAdmin || isCoordinator(caller))) {
    throw new HttpsError('permission-denied', 'Only ROM, the Centre Co-ordinator or an administrator can open the exit forms.');
  }
  const { data } = await loadCase(clean(request.data?.caseId));
  const caseId = clean(request.data?.caseId);
  if (data.status === 'exited') {
    if (data.formPdf?.path) return { path: data.formPdf.path, name: data.formPdf.name, final: true };
    const filed = await storeFinalExitPdf(caseId, caller);
    if (filed) return { path: filed.path, name: filed.name, final: true };
  }
  const { bytes, exitCase } = await renderExitPdf(caseId);
  return {
    final: false,
    name: exitPdfFileName(exitCase.type, exitCase.companyName, new Date()).replace(/\.pdf$/, '-DRAFT.pdf'),
    pdfBase64: Buffer.from(bytes).toString('base64'),
  };
});

export const signSmeExit = onCall({ region: 'us-central1', cors: CALLABLE_CORS }, async request => {
  const caller = await staffCaller(request);
  const caseId = clean(request.data?.caseId);
  const role = clean(request.data?.role) as 'coordinator' | 'rom';
  if (!['coordinator', 'rom'].includes(role)) throw new HttpsError('invalid-argument', 'Unknown signatory.');
  if (request.data?.confirm !== true) throw new HttpsError('invalid-argument', 'Confirm the declaration to sign it.');
  const region = clean(request.data?.region).slice(0, 120);
  const note = clean(request.data?.note).slice(0, 1000);
  const { ref, data: snapshot } = await loadCase(caseId);
  const appRef = db.collection('applications').doc(clean(snapshot.applicationId));
  const app = (await appRef.get()).data() || {};
  if (role === 'coordinator' && !(isCoordinator(caller) && coordinatorCovers(caller, app)) && !caller.isAdmin) {
    throw new HttpsError('permission-denied', 'Only the Centre Co-ordinator (or an administrator) signs here.');
  }
  if (role === 'rom' && !caller.isRom && !caller.isAdmin) throw new HttpsError('permission-denied', 'Only a ROM representative (or an administrator) signs here.');

  const declaration = role === 'coordinator' ? {
    companyName: clean(request.data?.declaration?.companyName).slice(0, 200) || snapshot.companyName,
    directorName: clean(request.data?.declaration?.directorName).slice(0, 200),
    region: clean(request.data?.declaration?.region).slice(0, 120) || snapshot.region || '',
    incubationRef: clean(request.data?.declaration?.incubationRef).slice(0, 80) || snapshot.smmeNo || '',
    grounds: EXIT_GROUNDS.some(g => g.value === clean(request.data?.declaration?.grounds)) ? clean(request.data?.declaration?.grounds) : snapshot.grounds,
  } : null;
  if (declaration && !declaration.directorName) throw new HttpsError('invalid-argument', 'Enter the name of the director.');

  const signature = { uid: caller.uid, name: caller.name, region: region || null, at: new Date().toISOString(), ...(note ? { note } : {}) };
  const done = await db.runTransaction(async tx => {
    const fresh = (await tx.get(ref)).data() as any;
    const blocker = signatureBlocker(fresh, role, caller.uid);
    if (blocker) throw new HttpsError('failed-precondition', blocker);
    const status = statusAfterSignature(role);
    const label = fresh.type === 'voluntary' ? 'Signed off for the incubator' : role === 'coordinator' ? 'Signed as Centre Co-ordinator' : 'Signed as R&O representative';
    const patch: Record<string, any> = {
      [`signatures.${role}`]: signature,
      status,
      history: admin.firestore.FieldValue.arrayUnion(historyEntry(caller, label, note)),
    };
    if (declaration) { patch.declaration = declaration; patch.grounds = declaration.grounds; }
    if (status === 'exited') {
      const appNow = (await tx.get(appRef)).data() || {};
      const now = new Date();
      const reason = exitReasonText(fresh.type, declaration?.grounds || fresh.grounds);
      patch.exitedAt = now;
      tx.update(appRef, {
        incubationStatus: 'Exited',
        incubationStatusChangedAt: now,
        incubationStatusReason: reason,
        incubationStatusSource: 'exit',
        exitQualified: false,
        exitedAt: now,
        exitType: fresh.type,
        exitGrounds: fresh.type === 'voluntary' ? null : declaration?.grounds || fresh.grounds || null,
        exitReason: reason,
        exitCaseId: ref.id,
        incubationStatusHistory: admin.firestore.FieldValue.arrayUnion({
          from: clean(appNow.incubationStatus) || 'Active', to: 'Exited', reason, at: now.toISOString(), by: caller.uid,
        }),
      });
    }
    tx.update(ref, patch);
    return { status, fresh };
  });

  const exitCase = { id: ref.id, ...done.fresh };
  if (done.status === 'exited') {
    if (exitCase.participantId) {
      // For code that only has the participant (smePopulationLogic.participantExited).
      await db.collection('participants').doc(exitCase.participantId).set({
        exitedProgramIds: admin.firestore.FieldValue.arrayUnion(clean(exitCase.programId) || 'unknown'),
        lastExitedAt: new Date(),
      }, { merge: true }).catch(error => logger.error('sme_exit.participant_mark_failed', { caseId: ref.id, error: String(error) }));
      const users = await db.collection('users').where('participantId', '==', exitCase.participantId).get();
      const batch = db.batch();
      users.docs.forEach(user => batch.update(user.ref, { incubationExited: true }));
      if (users.size) await batch.commit();
    }
    if (exitCase.sentFormId) await db.collection('sentForms').doc(exitCase.sentFormId).update({ dueDate: admin.firestore.Timestamp.now() }).catch(() => null);
    // File the signed form now; it can be filed later from getSmeExitPdf if this fails.
    await storeFinalExitPdf(ref.id, caller).catch(error => logger.error('sme_exit.pdf_failed', { caseId: ref.id, error: String(error) }));
    const smeUid = await uidForParticipant(exitCase.participantId, exitCase.email);
    await notifyInApp({
      type: 'sme-exit',
      message: `${exitCase.companyName} has exited the incubation programme. You can still view your documents and history.`,
      recipientIds: [smeUid],
      link: '/incubatee',
      programId: exitCase.programId || null,
    });
    await notifyInApp({
      type: 'sme-exit',
      message: `${exitCase.companyName} has exited the programme (${exitReasonText(exitCase.type, exitCase.grounds)}).`,
      recipientIds: await romStaff([caller.uid]),
      link: smeLink(exitCase),
      exitCaseId: ref.id,
      programId: exitCase.programId || null,
    });
  } else {
    await notifyInApp({
      type: 'sme-exit',
      message: `${caller.name} signed the ${QMS_160F.code} declaration for ${exitCase.companyName}. It needs the R&O representative's signature.`,
      recipientIds: await romStaff([caller.uid]),
      link: smeLink(exitCase),
      exitCaseId: ref.id,
      programId: exitCase.programId || null,
    });
  }
  logger.info('sme_exit.signed', { caseId: ref.id, role, status: done.status });
  return { status: done.status };
});

export const cancelSmeExit = onCall({ region: 'us-central1', cors: CALLABLE_CORS }, async request => {
  const caller = await staffCaller(request);
  const { ref, data } = await loadCase(clean(request.data?.caseId));
  const reason = clean(request.data?.reason);
  if (reason.length < 3 || reason.length > 1000) throw new HttpsError('invalid-argument', 'Say why the exit is cancelled.');
  if (!isOpenExit(data.status)) throw new HttpsError('failed-precondition', 'This exit case is already closed.');
  if (!(caller.isRom || caller.isAdmin || data.createdBy === caller.uid)) throw new HttpsError('permission-denied', 'Only ROM, an administrator or whoever started it can cancel this exit.');
  await ref.update({
    status: 'cancelled', cancelledAt: new Date(), cancelledBy: caller.uid, cancelledByName: caller.name, cancelReason: reason,
    history: admin.firestore.FieldValue.arrayUnion(historyEntry(caller, 'Cancelled the exit', reason)),
  });
  if (data.sentFormId) await db.collection('sentForms').doc(data.sentFormId).update({ dueDate: admin.firestore.Timestamp.now() }).catch(() => null);
  return { ok: true };
});

/** The SME submitted the 112 F questionnaire in the app. */
export const onExitQuestionnaireAnswered = onDocumentWritten(
  { region: 'us-central1', document: 'sentForms/{formId}/responses/{responseId}' },
  async event => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!after || after.completed !== true || before?.completed === true) return;
    const form = (await db.collection('sentForms').doc(event.params.formId).get()).data();
    const caseId = clean(form?.exitCaseId);
    if (!caseId) return;
    const ref = db.collection(EXITS).doc(caseId);
    const updated = await db.runTransaction(async tx => {
      const exitCase = (await tx.get(ref)).data();
      if (!exitCase || exitCase.status !== 'awaiting_response') return null;
      tx.update(ref, {
        status: 'response_received', responseReceivedAt: new Date(), responseSource: 'in_app',
        history: admin.firestore.FieldValue.arrayUnion(historyEntry(null, 'The SME submitted the questionnaire in the app')),
      });
      return exitCase;
    });
    if (!updated) return;
    await notifyInApp({
      type: 'sme-exit',
      message: `${updated.companyName} submitted the exit questionnaire. ROM can now sign it off.`,
      recipientIds: await romStaff(),
      link: smeLink({ ...updated, id: caseId }),
      exitCaseId: caseId,
      programId: updated.programId || null,
    });
  }
);
