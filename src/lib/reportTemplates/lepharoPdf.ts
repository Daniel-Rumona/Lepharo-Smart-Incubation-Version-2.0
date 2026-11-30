// Lepharo-branded PDF report template (jsPDF + autotable).
//
//   const report = await createLepharoPdf({ title: "Quarterly M&E Report", period: "Q2 FY2026/27" });
//   report.cover();
//   report.heading("1. Executive summary");
//   report.paragraph("...");
//   report.kpis([{ label: "SMEs supported", value: "128" }]);
//   report.table({ head: ["SME", "Stage"], body: [["Acme", "Growth"]] });
//   report.save("me-report.pdf");
//
// Every page after the cover gets the logo header and a numbered footer when
// the document is saved, so callers only add content.

import { jsPDF } from "jspdf";
import autoTable, { type UserOptions } from "jspdf-autotable";
import {
  LEPHARO_COLORS as C,
  LEPHARO_LOGO_RATIO,
  LEPHARO_ORG,
  layoutFunders,
  loadLepharoLogos,
  rgb,
  type LepharoLogos,
  type ReportFunder,
} from "./lepharoBrand";

export type LepharoPdfOptions = {
  title: string;
  subtitle?: string;
  /** Small caps label above the title on the cover, e.g. "Monitoring & Evaluation". */
  reportType?: string;
  period?: string;
  preparedBy?: string;
  preparedFor?: string;
  /** Defaults to today. */
  date?: string;
  orientation?: "portrait" | "landscape";
  /** Footer note, e.g. "Confidential". */
  classification?: string;
  /** Pass logos when not running in a browser; otherwise they load from /public. */
  logos?: LepharoLogos;
  /** Funders shown in the footer (their logos, or names when there is no logo). */
  funders?: ReportFunder[];
};

export type PdfKpi = { label: string; value: string | number; note?: string };
export type PdfTone = "info" | "good" | "warn" | "risk";

const TONE: Record<PdfTone, string> = {
  info: C.navy,
  good: C.good,
  warn: C.warn,
  risk: C.accent,
};

const MARGIN = 18;
const HEADER_BOTTOM = 24;
const CONTENT_TOP = 32;
const FOOTER_SPACE = 20;

export class LepharoPdfReport {
  readonly pdf: jsPDF;
  private y = CONTENT_TOP;
  private hasCover = false;
  private readonly opts: LepharoPdfOptions;
  private readonly logos: LepharoLogos;

  constructor(opts: LepharoPdfOptions, logos: LepharoLogos) {
    this.opts = opts;
    this.logos = logos;
    this.pdf = new jsPDF({
      orientation: opts.orientation || "portrait",
      unit: "mm",
      format: "a4",
    });
  }

  get pageWidth() {
    return this.pdf.internal.pageSize.getWidth();
  }
  get pageHeight() {
    return this.pdf.internal.pageSize.getHeight();
  }
  get contentWidth() {
    return this.pageWidth - MARGIN * 2;
  }
  private get bottomLimit() {
    return this.pageHeight - FOOTER_SPACE;
  }

  private fill(c: string) {
    this.pdf.setFillColor(...rgb(c));
  }
  private stroke(c: string) {
    this.pdf.setDrawColor(...rgb(c));
  }
  private text(c: string) {
    this.pdf.setTextColor(...rgb(c));
  }
  private font(size: number, style: "normal" | "bold" | "italic" = "normal") {
    this.pdf.setFont("helvetica", style);
    this.pdf.setFontSize(size);
  }

  private logo(kind: "colour" | "white", x: number, y: number, height: number) {
    const data = this.logos[kind];
    const width = height * LEPHARO_LOGO_RATIO;
    if (data) {
      try {
        this.pdf.addImage(data, "PNG", x, y, width, height);
        return;
      } catch {
        /* fall through to text */
      }
    }
    this.font(height * 2.2, "bold");
    this.text(kind === "white" ? C.paper : C.maroon);
    this.pdf.text(LEPHARO_ORG.name, x, y + height * 0.8);
  }

  /** Moves to a new page when fewer than `needed` mm remain. */
  ensureSpace(needed: number) {
    if (this.y + needed > this.bottomLimit) this.pageBreak();
  }

  pageBreak() {
    this.pdf.addPage();
    this.y = CONTENT_TOP;
  }

  /** Vertical gap in mm. */
  space(mm = 4) {
    this.y += mm;
  }

  /** Branded cover page. Call first. */
  cover() {
    const { pdf, pageWidth: w, pageHeight: h } = this;
    const o = this.opts;
    this.hasCover = true;

    // Left brand stripe
    this.fill(C.maroon);
    pdf.rect(0, 0, 7, h, "F");
    this.fill(C.accent);
    pdf.rect(7, 0, 1.6, h, "F");

    this.logo("colour", MARGIN + 4, 22, 16);

    const bandTop = h * 0.74;
    const titleTop = h * 0.36;

    if (o.reportType) {
      this.font(10, "bold");
      this.text(C.red);
      pdf.text(o.reportType.toUpperCase(), MARGIN + 4, titleTop, {
        charSpace: 0.6,
      });
    }

    this.font(30, "bold");
    this.text(C.ink);
    const titleLines = pdf.splitTextToSize(o.title, w - MARGIN * 2 - 10);
    pdf.text(titleLines, MARGIN + 4, titleTop + 13, { lineHeightFactor: 1.15 });
    let ty = titleTop + 13 + titleLines.length * 12;

    this.fill(C.accent);
    pdf.rect(MARGIN + 4, ty - 4, 28, 1.6, "F");
    ty += 6;

    if (o.subtitle) {
      this.font(13);
      this.text(C.slate);
      const sub = pdf.splitTextToSize(o.subtitle, w - MARGIN * 2 - 10);
      pdf.text(sub, MARGIN + 4, ty, { lineHeightFactor: 1.35 });
    }

    // Bottom band with report metadata
    this.fill(C.maroon);
    pdf.rect(8.6, bandTop, w - 8.6, h - bandTop, "F");
    this.fill(C.maroonDeep);
    pdf.triangle(w, bandTop, w, h, w - 70, h, "F");

    const meta: [string, string][] = [];
    if (o.period) meta.push(["Reporting period", o.period]);
    if (o.preparedFor) meta.push(["Prepared for", o.preparedFor]);
    if (o.preparedBy) meta.push(["Prepared by", o.preparedBy]);
    meta.push(["Date", o.date || formatDate(new Date())]);

    const colW = (w - MARGIN * 2 - 10) / Math.min(meta.length, 2);
    meta.forEach(([label, value], i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = MARGIN + 4 + col * colW;
      const y = bandTop + 16 + row * 17;
      this.font(8, "bold");
      this.text("F2B8B9");
      pdf.text(label.toUpperCase(), x, y, { charSpace: 0.4 });
      this.font(12);
      this.text(C.paper);
      pdf.text(pdf.splitTextToSize(value, colW - 6)[0], x, y + 6);
    });

    this.font(8.5);
    this.text("F2B8B9");
    pdf.text(`${LEPHARO_ORG.tagline}  ·  ${LEPHARO_ORG.website}`, MARGIN + 4, h - 12);

    this.pageBreak();
  }

  /** Numbered section heading, e.g. "2. Programme reach". */
  heading(title: string) {
    // Keep the heading with at least a few lines of what follows it.
    this.ensureSpace(48);
    if (this.y > CONTENT_TOP) this.y += 4;
    this.font(16, "bold");
    this.text(C.maroon);
    this.pdf.text(title, MARGIN, this.y + 5);
    this.fill(C.accent);
    this.pdf.rect(MARGIN, this.y + 8.5, 16, 1.1, "F");
    this.y += 15;
  }

  subheading(title: string) {
    this.ensureSpace(32);
    this.font(11.5, "bold");
    this.text(C.ink);
    this.pdf.text(title, MARGIN, this.y + 4);
    this.y += 9;
  }

  paragraph(body: string, opts: { muted?: boolean; size?: number } = {}) {
    const size = opts.size || 10;
    this.font(size);
    this.text(opts.muted ? C.muted : C.slate);
    const lineH = size * 0.352 * 1.5;
    const lines: string[] = this.pdf.splitTextToSize(body, this.contentWidth);
    lines.forEach((line) => {
      this.ensureSpace(lineH);
      this.pdf.text(line, MARGIN, this.y + lineH * 0.7);
      this.y += lineH;
    });
    this.y += 3;
  }

  bullets(items: string[]) {
    const lineH = 5.3;
    this.font(10);
    items.forEach((item) => {
      const lines: string[] = this.pdf.splitTextToSize(item, this.contentWidth - 7);
      this.ensureSpace(lineH * Math.min(lines.length, 2));
      this.fill(C.accent);
      this.pdf.circle(MARGIN + 1.6, this.y + 2.4, 0.9, "F");
      this.text(C.slate);
      lines.forEach((line) => {
        this.ensureSpace(lineH);
        this.pdf.text(line, MARGIN + 6, this.y + 3.7);
        this.y += lineH;
      });
      this.y += 0.8;
    });
    this.y += 2.5;
  }

  /** Row(s) of headline figures, up to 4 per row. */
  kpis(items: PdfKpi[], perRow = Math.min(items.length, 4)) {
    const gap = 4;
    const tileW = (this.contentWidth - gap * (perRow - 1)) / perRow;
    // Labels wrap onto a second line rather than being cut off.
    this.font(8, "bold");
    const labels = items.map(
      (k) => (this.pdf.splitTextToSize(k.label.toUpperCase(), tileW - 9) as string[]).slice(0, 2)
    );
    for (let i = 0; i < items.length; i += perRow) {
      const row = items.slice(i, i + perRow);
      const extra = labels.slice(i, i + perRow).some((l) => l.length > 1) ? 3.6 : 0;
      const tileH = (row.some((k) => k.note) ? 27 : 22) + extra;
      this.ensureSpace(tileH + 4);
      row.forEach((k, j) => {
        const x = MARGIN + j * (tileW + gap);
        this.fill(C.soft);
        this.pdf.roundedRect(x, this.y, tileW, tileH, 1.5, 1.5, "F");
        this.fill(C.red);
        this.pdf.rect(x, this.y, 1.4, tileH, "F");
        this.font(8, "bold");
        this.text(C.muted);
        labels[i + j].forEach((line, n) =>
          this.pdf.text(line, x + 5, this.y + 6.5 + n * 3.6, { charSpace: 0.2 })
        );
        this.font(19, "bold");
        this.text(C.maroon);
        this.pdf.text(String(k.value), x + 5, this.y + 16 + extra);
        if (k.note) {
          this.font(7.5);
          this.text(C.slate);
          this.pdf.text(this.pdf.splitTextToSize(k.note, tileW - 8)[0], x + 5, this.y + 22.5 + extra);
        }
      });
      this.y += tileH + 4;
    }
    this.y += 2;
  }

  /** Branded data table. Extra jspdf-autotable options pass straight through. */
  table(opts: {
    head: string[];
    body: (string | number)[][];
    caption?: string;
    options?: Partial<UserOptions>;
  }) {
    this.ensureSpace(24);
    if (opts.caption) this.caption(opts.caption);
    autoTable(this.pdf, {
      head: [opts.head],
      body: opts.body.map((r) => r.map((c) => String(c ?? ""))),
      startY: this.y,
      margin: { left: MARGIN, right: MARGIN, top: CONTENT_TOP, bottom: FOOTER_SPACE },
      theme: "grid",
      styles: {
        font: "helvetica",
        fontSize: 9,
        textColor: rgb(C.slate),
        lineColor: rgb(C.line),
        lineWidth: 0.2,
        cellPadding: { top: 2.6, bottom: 2.6, left: 3, right: 3 },
      },
      headStyles: {
        fillColor: rgb(C.maroon),
        textColor: rgb(C.paper),
        fontStyle: "bold",
        lineColor: rgb(C.maroon),
      },
      alternateRowStyles: { fillColor: rgb(C.soft) },
      ...opts.options,
    });
    this.y = (this.pdf as any).lastAutoTable.finalY + 7;
  }

  /** Highlighted note: findings, risks, recommendations. */
  callout(body: string, opts: { title?: string; tone?: PdfTone } = {}) {
    const color = TONE[opts.tone || "info"];
    this.font(9.5);
    const lines: string[] = this.pdf.splitTextToSize(body, this.contentWidth - 12);
    const h = lines.length * 4.9 + (opts.title ? 13 : 8);
    this.ensureSpace(h + 4);
    this.fill(C.soft);
    this.pdf.rect(MARGIN, this.y, this.contentWidth, h, "F");
    this.fill(color);
    this.pdf.rect(MARGIN, this.y, 1.5, h, "F");
    let ty = this.y + 6.5;
    if (opts.title) {
      this.font(10, "bold");
      this.text(color);
      this.pdf.text(opts.title, MARGIN + 6, ty);
      ty += 5.5;
    }
    this.font(9.5);
    this.text(C.ink);
    this.pdf.text(lines, MARGIN + 6, ty, { lineHeightFactor: 1.45 });
    this.y += h + 6;
  }

  /** Chart or photo as a PNG/JPEG data URL (e.g. from html-to-image). */
  image(
    dataUrl: string,
    opts: { height?: number; width?: number; caption?: string; title?: string; maxHeight?: number } = {}
  ) {
    const props = this.pdf.getImageProperties(dataUrl);
    const maxHeight = opts.maxHeight ?? 110;
    let width = opts.width || this.contentWidth;
    let height = opts.height || (width * props.height) / props.width;
    if (opts.height && !opts.width) width = (height * props.width) / props.height;
    if (width > this.contentWidth) {
      height = (height * this.contentWidth) / width;
      width = this.contentWidth;
    }
    if (height > maxHeight) {
      width = (width * maxHeight) / height;
      height = maxHeight;
    }
    // Title and image move to a new page together.
    this.ensureSpace(height + (opts.caption ? 8 : 4) + (opts.title ? 10 : 0));
    if (opts.title) this.subheading(opts.title);
    const x = MARGIN + (this.contentWidth - width) / 2;
    this.pdf.addImage(dataUrl, props.fileType || "PNG", x, this.y, width, height);
    this.y += height + 2;
    if (opts.caption) this.caption(opts.caption);
    this.y += 3;
  }

  caption(text: string) {
    this.font(8.5, "italic");
    this.text(C.muted);
    this.pdf.text(text, MARGIN, this.y + 3);
    this.y += 6;
  }

  /**
   * Signature lines, e.g. ["Prepared by", "Approved by"], or entries with the
   * signer's name, role and date filled in.
   */
  signOff(entries: Array<string | { label: string; name?: string; role?: string; date?: string }>) {
    const items = entries.map((e) => (typeof e === "string" ? { label: e } : e));
    const gap = 10;
    const w = (this.contentWidth - gap * (items.length - 1)) / items.length;
    this.ensureSpace(40);
    this.y += 14;
    items.forEach((item, i) => {
      const x = MARGIN + i * (w + gap);
      this.stroke(C.slate);
      this.pdf.setLineWidth(0.3);
      this.pdf.line(x, this.y, x + w, this.y);
      this.font(8.5, "bold");
      this.text(C.ink);
      this.pdf.text(item.label, x, this.y + 4.5);
      this.font(8);
      this.text(C.muted);
      const details = [item.name, item.role, item.date].filter(Boolean) as string[];
      const lines = details.length ? details : ["Name, signature & date"];
      lines.forEach((line, j) => {
        this.pdf.text(this.pdf.splitTextToSize(line, w)[0], x, this.y + 8.5 + j * 4);
      });
    });
    this.y += 22;
  }

  /**
   * The funders' logos (or names), centred between `from` and `to` (the free
   * space in the footer), vertically on `cy`. No label: the logos stand alone.
   */
  private drawFunders(funders: ReportFunder[], from: number, to: number, cy: number) {
    const ptPerMm = 72 / 25.4;
    const nameSize = (hMm: number) => hMm * 1.1;
    const layout = layoutFunders(funders, {
      height: 6,
      maxWidth: to - from,
      gap: 3.5,
      textWidth: (name, hMm) => {
        this.font(nameSize(hMm), "bold");
        return this.pdf.getTextWidth(name);
      },
    });
    let x = (from + to) / 2 - layout.width / 2;
    layout.items.forEach((item) => {
      const logo = item.funder.logo;
      if (logo) {
        try {
          this.pdf.addImage(logo.dataUrl, "PNG", x, cy - item.h / 2, item.w, item.h);
        } catch {
          /* unreadable image: leave the gap */
        }
      } else {
        const size = nameSize(item.h);
        this.font(size, "bold");
        this.text(C.slate);
        this.pdf.text(item.funder.name, x, cy + size / ptPerMm / 3);
      }
      x += item.w + layout.gap;
    });
  }

  private decoratePages() {
    const total = this.pdf.getNumberOfPages();
    const first = this.hasCover ? 2 : 1;
    const w = this.pageWidth;
    const h = this.pageHeight;
    for (let p = first; p <= total; p++) {
      this.pdf.setPage(p);
      this.logo("colour", MARGIN, 10, 8.5);
      this.font(8.5, "bold");
      this.text(C.maroon);
      this.pdf.text(this.opts.title, w - MARGIN, 14, { align: "right" });
      if (this.opts.period) {
        this.font(8);
        this.text(C.muted);
        this.pdf.text(this.opts.period, w - MARGIN, 18.2, { align: "right" });
      }
      this.fill(C.red);
      this.pdf.rect(MARGIN, HEADER_BOTTOM - 1, 22, 0.9, "F");
      this.fill(C.line);
      this.pdf.rect(MARGIN + 22, HEADER_BOTTOM - 0.7, this.contentWidth - 22, 0.3, "F");

      this.fill(C.line);
      this.pdf.rect(MARGIN, h - 13, this.contentWidth, 0.3, "F");
      this.font(7.5);
      this.text(C.muted);
      const funders = this.opts.funders || [];
      if (funders.length) {
        // Funders take the centre; the website joins the left-hand note.
        const left = [LEPHARO_ORG.name, this.opts.classification, LEPHARO_ORG.website].filter(Boolean).join("  ·  ");
        this.pdf.text(left, MARGIN, h - 8.5);
        const leftEnd = MARGIN + this.pdf.getTextWidth(left) + 6;
        this.font(7.5, "bold");
        const pageStart = w - MARGIN - this.pdf.getTextWidth("Page 00 of 00") - 6;
        this.drawFunders(funders, leftEnd, pageStart, h - 8.9);
      } else {
        const left = [LEPHARO_ORG.name, this.opts.classification].filter(Boolean).join("  ·  ");
        this.pdf.text(left, MARGIN, h - 8.5);
        this.pdf.text(LEPHARO_ORG.website, w / 2, h - 8.5, { align: "center" });
      }
      this.font(7.5, "bold");
      this.text(C.maroon);
      const shown = this.hasCover ? p - 1 : p;
      const of = this.hasCover ? total - 1 : total;
      this.pdf.text(`Page ${shown} of ${of}`, w - MARGIN, h - 8.5, { align: "right" });
    }
  }

  private finalised = false;
  private finalise() {
    if (this.finalised) return;
    this.finalised = true;
    this.decoratePages();
  }

  save(filename: string) {
    this.finalise();
    this.pdf.save(filename.endsWith(".pdf") ? filename : `${filename}.pdf`);
  }

  blob(): Blob {
    this.finalise();
    return this.pdf.output("blob");
  }

  arrayBuffer(): ArrayBuffer {
    this.finalise();
    return this.pdf.output("arraybuffer");
  }
}

const formatDate = (d: Date) =>
  d.toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" });

export const createLepharoPdf = async (opts: LepharoPdfOptions) =>
  new LepharoPdfReport(opts, opts.logos || (await loadLepharoLogos()));
