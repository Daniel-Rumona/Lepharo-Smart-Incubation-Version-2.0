/**
 * SME exit cases (smeExit.ts) without Firestore, so they can be unit tested.
 *
 * Two QMS forms:
 *  - LEP QMS 112 F "SMME Exit Questionnaire": a voluntary exit. The SME answers
 *    it in the app (a survey built from the QMS template) or returns the signed
 *    form, which staff upload; ROM then signs off for the incubator.
 *  - LEP QMS 160 F "Non-responsive Incubation SMMEs Exit Questionnaire": an
 *    automatic exit declared by staff. The Centre Co-ordinator ticks the
 *    grounds and attaches proof; the R&O (ROM) representative counter-signs.
 *    An optional final notice to the SME opens a response window first.
 */

export const EXIT_TYPES = ['voluntary', 'non_responsive'] as const;
export type ExitType = typeof EXIT_TYPES[number];

export const EXIT_GROUNDS = [
  { value: 'non_cooperation', label: 'Refusal to participate / Non-cooperation / Non-responsive' },
  { value: 'death_of_director', label: 'Death of the Director' },
] as const;
export type ExitGrounds = typeof EXIT_GROUNDS[number]['value'];

export const EXIT_STATUSES = ['awaiting_response', 'response_received', 'awaiting_rom', 'exited', 'cancelled'] as const;
export type ExitStatus = typeof EXIT_STATUSES[number];
export const OPEN_EXIT_STATUSES: ExitStatus[] = ['awaiting_response', 'response_received', 'awaiting_rom'];

export const EXIT_STATUS_LABELS: Record<ExitStatus, string> = {
  awaiting_response: 'Waiting for the SME',
  response_received: 'Response received',
  awaiting_rom: 'Waiting for ROM sign-off',
  exited: 'Exited',
  cancelled: 'Cancelled',
};

export const QMS_112F = { code: 'LEP QMS 112 F', title: 'SMME Exit Questionnaire', revision: 'Revision 0', effective: '01 February 2021' };
export const QMS_160F = { code: 'LEP QMS 160 F', title: 'Non-responsive Incubation SMMEs Exit Questionnaire' };
export const EXIT_TEMPLATE_ID = 'qms-112f-smme-exit';
export const DEFAULT_NOTICE_DAYS = 14;

const clean = (value: unknown) => String(value ?? '').trim();

/** The 112 F questions, as survey builder fields (src/components/surveys). */
export const QMS_112F_FIELDS = [
  { id: 'h_details', type: 'heading', label: 'SMME details' },
  { id: 'incubation_code', type: 'text', label: 'SMME incubation code' },
  { id: 'company_name', type: 'text', label: 'Company name', required: true },
  { id: 'representative', type: 'text', label: 'Representative', required: true },
  { id: 'incubation_start', type: 'text', label: 'Incubation start date' },
  { id: 'incubation_end', type: 'text', label: 'Incubation end date' },
  { id: 'h_questions', type: 'heading', label: 'Questions' },
  { id: 'q1_reasons', type: 'textarea', label: '1. Reason(s) for leaving incubation?', required: true },
  { id: 'q2_most_satisfying', type: 'textarea', label: '2. Most satisfying interventions with the incubation?', required: true },
  { id: 'q3_least_satisfying', type: 'textarea', label: '3. Least satisfying interventions with the incubation?', required: true },
  { id: 'q4_recommend', type: 'radio', label: '4. Would you recommend the programme to other SMMEs?', required: true, options: ['Yes', 'No'] },
  { id: 'q5_comments', type: 'textarea', label: '5. Comments' },
  { id: 'h_signoff', type: 'heading', label: 'SMME sign-off', description: 'Typing your name and the date signs this questionnaire. The incubator signs it in the system afterwards.' },
  { id: 'smme_signatory', type: 'text', label: 'SMME name & surname', required: true },
  { id: 'smme_signed_on', type: 'date', label: 'Date', required: true },
  { id: 'signed_copy', type: 'file', label: 'Signed copy of the form (optional)' },
];

export const isOpenExit = (status: unknown) => (OPEN_EXIT_STATUSES as string[]).includes(clean(status));

const dateLabel = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : '');

/** The 112 F details the SME should not have to type: kept as a draft they can correct. */
export function questionnaireDraft(input: { smmeNo?: string; companyName?: string; representative?: string; startedAt?: Date | null; endsAt?: Date }) {
  return {
    incubation_code: clean(input.smmeNo),
    company_name: clean(input.companyName),
    representative: clean(input.representative),
    incubation_start: dateLabel(input.startedAt ?? null),
    incubation_end: dateLabel(input.endsAt ?? new Date()),
  };
}

export type ExitCaseLike = {
  type?: string;
  status?: string;
  responseReceivedAt?: unknown;
  uploads?: Array<{ kind?: string }>;
  signatures?: { coordinator?: { uid?: string } | null; rom?: { uid?: string } | null };
  finalNotice?: { deadline?: unknown } | null;
};

const timeOf = (value: any): number | null => {
  if (!value) return null;
  const time = typeof value?.toMillis === 'function' ? value.toMillis() : value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
};

/**
 * Why a signature can't be added yet, or null when it can. `role` is the
 * signatory: the Centre Co-ordinator (160 F only) or the ROM representative.
 */
export function signatureBlocker(exitCase: ExitCaseLike, role: 'coordinator' | 'rom', signerUid: string, now = Date.now()): string | null {
  if (!isOpenExit(exitCase.status)) return 'This exit case is closed.';
  const uploads = exitCase.uploads || [];
  if (exitCase.type === 'voluntary') {
    if (role !== 'rom') return 'The voluntary exit questionnaire is signed off by ROM.';
    if (!exitCase.responseReceivedAt && !uploads.some(u => u.kind === 'signed_form')) {
      return 'Wait for the SME to answer the questionnaire, or upload the signed form.';
    }
    return null;
  }
  if (role === 'coordinator') {
    if (exitCase.signatures?.coordinator) return 'The Centre Co-ordinator has already signed.';
    if (!uploads.some(u => u.kind === 'proof')) return 'Attach proof of the death, non-compliance or non-response first.';
    return null;
  }
  if (!exitCase.signatures?.coordinator) return 'The Centre Co-ordinator signs the declaration first.';
  if (exitCase.signatures.coordinator.uid === signerUid) return 'The R&O representative must be a different person from the Centre Co-ordinator.';
  const deadline = timeOf(exitCase.finalNotice?.deadline);
  if (deadline !== null && deadline > now) {
    return `The SME has until ${new Date(deadline).toISOString().slice(0, 10)} to respond to the final notice.`;
  }
  return null;
}

/** The status after a signature: ROM's completes the exit. */
export const statusAfterSignature = (role: 'coordinator' | 'rom'): ExitStatus => (role === 'rom' ? 'exited' : 'awaiting_rom');

export const exitReasonText = (type: string, grounds?: string | null) =>
  type === 'voluntary'
    ? 'Voluntary exit (LEP QMS 112 F)'
    : `Automatic exit: ${EXIT_GROUNDS.find(g => g.value === grounds)?.label || 'non-response'} (LEP QMS 160 F)`;
