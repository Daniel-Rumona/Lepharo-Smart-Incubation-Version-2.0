import { PDFDocument, PDFFont, PDFPage, StandardFonts, degrees, rgb } from 'pdf-lib';
import { EXIT_GROUNDS, QMS_112F, QMS_160F } from './smeExitLogic';

/*
 * PDF copies of the two QMS exit forms, laid out like the paper forms, from an
 * exit case (smeExit.ts). No Firestore or Storage here, so smeExitPdf.test.cjs
 * can render them.
 *
 *  - LEP QMS 112 F: the SME's answers and sign-off, and the incubator's.
 *  - LEP QMS 160 F: the declaration, its grounds ticked, the attached proof,
 *    and the Centre Co-ordinator's and R&O representative's signatures.
 *
 * Signatures are electronic: the signatory's name, region and the time they
 * signed in the system. A form not yet fully signed carries a DRAFT mark.
 */

export type ElectronicSignature = { name?: string | null; region?: string | null; at?: string | null } | null | undefined;

export type QuestionnairePdfInput = {
  caseId: string;
  incubationCode?: string | null;
  companyName: string;
  representative?: string | null;
  incubationStart?: string | null;
  incubationEnd?: string | null;
  answers: Array<{ label: string; value: string }>;
  /** Set when the SME returned a signed paper form instead of answering in the app. */
  paperFormNames?: string[];
  smmeSignatory?: string | null;
  smmeSignedOn?: string | null;
  incubator: ElectronicSignature;
  generatedAt: Date;
};

export type DeclarationPdfInput = {
  caseId: string;
  companyName: string;
  directorName?: string | null;
  region?: string | null;
  incubationRef?: string | null;
  grounds?: string | null;
  proofNames: string[];
  finalNotice?: { sentAt?: string | null; deadline?: string | null } | null;
  coordinator: ElectronicSignature;
  rom: ElectronicSignature;
  generatedAt: Date;
};

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 50;
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.4, 0.42, 0.46);
const LINE = rgb(0.72, 0.74, 0.78);
const SHADE = rgb(0.94, 0.95, 0.97);

/** Standard fonts only encode WinAnsi: map typographic characters and drop the rest. */
export function pdfSafe(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[^\n\x20-\x7E\u00A1-\u00FF]/g, '');
}

const dateText = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return pdfSafe(value);
  return date.toLocaleDateString('en-ZA', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Africa/Johannesburg' });
};
const dateTimeText = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return pdfSafe(value);
  return `${dateText(value)}, ${date.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Johannesburg' })} SAST`;
};

/** Words wrapped to a width, keeping the writer's line breaks. */
export function wrapText(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of pdfSafe(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
      if (line) lines.push(line);
      // A word longer than the line is broken by characters.
      let rest = word;
      while (font.widthOfTextAtSize(rest, size) > width && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

/** A page cursor that adds pages as content runs past the bottom margin. */
class Writer {
  page!: PDFPage;
  y = 0;
  pages = 0;
  constructor(
    private pdf: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    private header: { code: string; title: string; revision?: string; caseId: string; generatedAt: Date },
  ) { this.newPage(); }

  get width() { return A4[0] - MARGIN * 2; }

  newPage() {
    this.page = this.pdf.addPage(A4);
    this.pages++;
    const { page, font, bold } = this;
    const top = A4[1] - MARGIN;
    const boxHeight = 54;
    const codeWidth = 150;
    // Document control block, as on the QMS forms.
    page.drawRectangle({ x: MARGIN, y: top - boxHeight, width: this.width, height: boxHeight, borderColor: INK, borderWidth: 1 });
    page.drawLine({ start: { x: MARGIN + this.width - codeWidth, y: top }, end: { x: MARGIN + this.width - codeWidth, y: top - boxHeight }, color: INK, thickness: 1 });
    page.drawText('LEPHARO', { x: MARGIN + 10, y: top - 16, size: 9, font: bold, color: MUTED });
    // The title fits the left cell: smaller type first, then two lines.
    const title = pdfSafe(this.header.title).toUpperCase();
    const titleWidth = this.width - codeWidth - 20;
    const single = [13, 12, 11].find(size => bold.widthOfTextAtSize(title, size) <= titleWidth);
    if (single) page.drawText(title, { x: MARGIN + 10, y: top - 36, size: single, font: bold, color: INK });
    else wrapText(title, bold, 10.5, titleWidth).slice(0, 2).forEach((line, i) =>
      page.drawText(line, { x: MARGIN + 10, y: top - 30 - i * 13, size: 10.5, font: bold, color: INK }));
    page.drawText(this.header.code, { x: MARGIN + this.width - codeWidth + 10, y: top - 20, size: 10, font: bold, color: INK });
    for (const [i, line] of wrapText(this.header.revision || '', font, 7.5, codeWidth - 20).slice(0, 2).entries()) {
      page.drawText(line, { x: MARGIN + this.width - codeWidth + 10, y: top - 34 - i * 10, size: 7.5, font, color: MUTED });
    }
    // Footer: case and generation time, page number.
    const footer = `Exit case ${this.header.caseId} - generated ${dateTimeText(this.header.generatedAt.toISOString())}`;
    page.drawText(pdfSafe(footer), { x: MARGIN, y: MARGIN - 22, size: 7, font, color: MUTED });
    page.drawText(`Page ${this.pages}`, { x: MARGIN + this.width - 36, y: MARGIN - 22, size: 7, font, color: MUTED });
    this.y = top - boxHeight - 24;
  }

  ensure(height: number) { if (this.y - height < MARGIN) this.newPage(); }

  text(value: string, options: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; indent?: number; gap?: number } = {}) {
    const size = options.size ?? 10;
    const font = options.bold ? this.bold : this.font;
    const indent = options.indent ?? 0;
    for (const line of wrapText(value, font, size, this.width - indent)) {
      this.ensure(size + 4);
      this.page.drawText(line, { x: MARGIN + indent, y: this.y - size, size, font, color: options.color ?? INK });
      this.y -= size + 4;
    }
    this.y -= options.gap ?? 4;
  }

  section(title: string) {
    this.ensure(40);
    this.y -= 6;
    this.page.drawRectangle({ x: MARGIN, y: this.y - 18, width: this.width, height: 18, color: SHADE });
    this.page.drawText(pdfSafe(title), { x: MARGIN + 6, y: this.y - 13, size: 10, font: this.bold, color: INK });
    this.y -= 26;
  }

  /** A label beside its value, in a ruled row. */
  field(label: string, value: string) {
    const labelWidth = 150;
    const lines = wrapText(value || ' ', this.font, 10, this.width - labelWidth - 12);
    const height = Math.max(20, lines.length * 14 + 6);
    this.ensure(height);
    const top = this.y;
    this.page.drawRectangle({ x: MARGIN, y: top - height, width: this.width, height, borderColor: LINE, borderWidth: 0.6 });
    this.page.drawLine({ start: { x: MARGIN + labelWidth, y: top }, end: { x: MARGIN + labelWidth, y: top - height }, color: LINE, thickness: 0.6 });
    this.page.drawText(pdfSafe(label), { x: MARGIN + 6, y: top - 14, size: 9, font: this.bold, color: INK });
    lines.forEach((line, i) => this.page.drawText(line, { x: MARGIN + labelWidth + 6, y: top - 14 - i * 14, size: 10, font: this.font, color: INK }));
    this.y = top - height;
  }

  /** A question with its answer in a box below it. */
  answer(question: string, value: string) {
    // Keep a question with the start of its answer.
    this.ensure(wrapText(question, this.bold, 10, this.width).length * 14 + 40);
    this.text(question, { bold: true, size: 10, gap: 2 });
    const lines = wrapText(value || 'No answer', this.font, 10, this.width - 12);
    let index = 0;
    while (index < lines.length) {
      this.ensure(30);
      const fit = Math.max(1, Math.min(lines.length - index, Math.floor((this.y - MARGIN - 8) / 14)));
      const chunk = lines.slice(index, index + fit);
      const height = chunk.length * 14 + 8;
      this.page.drawRectangle({ x: MARGIN, y: this.y - height, width: this.width, height, borderColor: LINE, borderWidth: 0.6 });
      chunk.forEach((line, i) => this.page.drawText(line, { x: MARGIN + 6, y: this.y - 14 - i * 14, size: 10, font: this.font, color: value ? INK : MUTED }));
      this.y -= height;
      index += fit;
      if (index < lines.length) this.newPage();
    }
    this.y -= 10;
  }

  checkbox(label: string, checked: boolean) {
    this.ensure(18);
    const top = this.y;
    this.page.drawRectangle({ x: MARGIN + 4, y: top - 12, width: 10, height: 10, borderColor: INK, borderWidth: 0.8 });
    if (checked) this.page.drawText('X', { x: MARGIN + 6, y: top - 11, size: 9, font: this.bold, color: INK });
    this.y = top;
    this.text(label, { indent: 22, gap: 4 });
  }

  /** A signature block: role, name, region, and when it was signed in the system. */
  signature(role: string, signed: ElectronicSignature, extra?: string, typedOn?: string | null) {
    this.ensure(78);
    const top = this.y;
    const height = 70;
    this.page.drawRectangle({ x: MARGIN, y: top - height, width: this.width, height, borderColor: INK, borderWidth: 0.8 });
    this.page.drawText(pdfSafe(role), { x: MARGIN + 8, y: top - 15, size: 9, font: this.bold, color: INK });
    const rows: Array<[string, string]> = [
      ['Name & surname', pdfSafe(signed?.name || '')],
      ['Region', pdfSafe(signed?.region || '')],
      ['Date', signed?.at ? dateText(signed.at) : dateText(typedOn)],
      ['Signature', signed?.at ? `Signed electronically in Smart Incubation, ${dateTimeText(signed.at)}` : extra || 'Not signed'],
    ];
    rows.forEach(([label, value], i) => {
      const y = top - 30 - i * 11;
      this.page.drawText(label, { x: MARGIN + 8, y, size: 8, font: this.font, color: MUTED });
      this.page.drawText(value || '-', { x: MARGIN + 100, y, size: 8.5, font: label === 'Signature' && signed?.at ? this.bold : this.font, color: INK });
    });
    this.y = top - height - 10;
  }
}

/** Stamps a faint DRAFT mark across every page, over the content so nothing hides it. */
function stampDraft(pdf: PDFDocument, bold: PDFFont) {
  const mark = 'DRAFT - NOT YET SIGNED OFF';
  const size = 30;
  const length = bold.widthOfTextAtSize(mark, size);
  const angle = (35 * Math.PI) / 180;
  for (const page of pdf.getPages()) {
    page.drawText(mark, {
      x: A4[0] / 2 - (length / 2) * Math.cos(angle) + (size / 3) * Math.sin(angle),
      y: A4[1] / 2 - (length / 2) * Math.sin(angle) - (size / 3) * Math.cos(angle),
      size, font: bold, color: rgb(0.85, 0.2, 0.2), opacity: 0.15, rotate: degrees(35),
    });
  }
}

async function documentFor(title: string) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setProducer('Lepharo Smart Incubation');
  pdf.setCreator('Lepharo Smart Incubation');
  return { pdf, font: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
}

/** LEP QMS 112 F, SMME Exit Questionnaire. */
export async function buildExitQuestionnairePdf(input: QuestionnairePdfInput): Promise<Uint8Array> {
  const { pdf, font, bold } = await documentFor(`${QMS_112F.code} ${QMS_112F.title} - ${pdfSafe(input.companyName)}`);
  const w = new Writer(pdf, font, bold, {
    code: QMS_112F.code, title: QMS_112F.title, revision: `${QMS_112F.revision} - effective ${QMS_112F.effective}`,
    caseId: input.caseId, generatedAt: input.generatedAt,
  });

  w.field('SMME incubation code', input.incubationCode || '');
  w.field('Company name', input.companyName);
  w.field('Representative', input.representative || '');
  w.field('Incubation start date', dateText(input.incubationStart));
  w.field('Incubation end date', dateText(input.incubationEnd));
  w.y -= 8;

  w.section('Questions');
  if (input.answers.length) {
    for (const item of input.answers) w.answer(item.label, item.value);
  } else {
    w.text(input.paperFormNames?.length
      ? `The SMME returned the questionnaire as a signed paper form, kept with this exit case: ${input.paperFormNames.join(', ')}.`
      : 'The SMME has not answered the questionnaire yet.', { color: MUTED });
  }

  w.section('Sign-off');
  w.signature('SMME', input.smmeSignatory ? { name: input.smmeSignatory, at: null } : null,
    input.smmeSignatory
      ? `Typed by the SMME in Smart Incubation${input.smmeSignedOn ? ` on ${dateText(input.smmeSignedOn)}` : ''}`
      : input.paperFormNames?.length ? 'See the signed paper form' : 'Not signed', input.smmeSignedOn);
  w.signature('Incubator (ROM)', input.incubator);
  if (!input.incubator?.at) stampDraft(pdf, bold);
  return pdf.save();
}

/** LEP QMS 160 F, Non-responsive Incubation SMMEs Exit Questionnaire. */
export async function buildNonResponsiveDeclarationPdf(input: DeclarationPdfInput): Promise<Uint8Array> {
  const { pdf, font, bold } = await documentFor(`${QMS_160F.code} ${QMS_160F.title} - ${pdfSafe(input.companyName)}`);
  const w = new Writer(pdf, font, bold, {
    code: QMS_160F.code, title: QMS_160F.title, caseId: input.caseId, generatedAt: input.generatedAt,
  });

  w.text('This form serves to declare automatic exit of the below said SMME on the account of (tick the appropriate box):', { gap: 6 });
  for (const ground of EXIT_GROUNDS) w.checkbox(ground.label, input.grounds === ground.value);
  w.y -= 6;

  w.field('Company name', input.companyName);
  w.field('Name of director', input.directorName || '');
  w.field('Region of incubation', input.region || '');
  w.field('Incubation ref number', input.incubationRef || '');
  w.y -= 8;

  const proofKind = input.grounds === 'death_of_director' ? 'death' : 'non-compliance / non-response';
  w.section(`Attached is proof of the ${proofKind}`);
  if (input.proofNames.length) input.proofNames.forEach(name => w.text(`- ${name}`, { indent: 6, gap: 1 }));
  else w.text('No proof attached yet.', { color: MUTED });
  w.y -= 4;
  w.text('The files are kept with this exit case in Smart Incubation.', { size: 8, color: MUTED });
  if (input.finalNotice?.sentAt) {
    w.text(`A final notice was sent to the SMME on ${dateText(input.finalNotice.sentAt)}${input.finalNotice.deadline ? `, with a response deadline of ${dateText(input.finalNotice.deadline)}` : ''}.`, { size: 9 });
  }

  w.section('Signed by');
  w.signature('Centre Co-ordinator', input.coordinator);
  w.signature('R&O Representative', input.rom);
  if (!(input.coordinator?.at && input.rom?.at)) stampDraft(pdf, bold);
  return pdf.save();
}

/** A file name for the stored copy: the form code, company and date. */
export function exitPdfFileName(type: string, companyName: string, when: Date) {
  const code = type === 'voluntary' ? 'LEP-QMS-112F' : 'LEP-QMS-160F';
  const company = pdfSafe(companyName).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'SMME';
  const stamp = when.toISOString().replace(/[-:]/g, '').slice(0, 15);
  return `${code}-${company}-${stamp}.pdf`;
}
