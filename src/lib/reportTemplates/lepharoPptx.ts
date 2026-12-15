// Lepharo-branded PowerPoint deck template (pptxgenjs, 16:9).
//
//   const deck = await createLepharoDeck({ title: "Quarterly M&E Review", period: "Q2 FY2026/27" });
//   deck.titleSlide();
//   deck.sectionSlide("01", "Programme reach");
//   deck.kpiSlide("Headline numbers", [{ label: "SMEs supported", value: "128" }]);
//   deck.chartSlide("Sessions by month", { type: "bar", labels: [...], series: [{ name: "Sessions", values: [...] }] });
//   deck.closingSlide();
//   await deck.save("me-review.pptx");
//
// Charts are native PowerPoint charts, so they stay editable after download.
// `deck.pptx` and `deck.contentSlide()` give access to raw pptxgenjs for
// anything the helpers don't cover.

import PptxGenJS from "pptxgenjs";
import {
  seriesColors,
  LEPHARO_COLORS as C,
  LEPHARO_LOGO_RATIO,
  LEPHARO_ORG,
  layoutFunders,
  loadLepharoLogos,
  type LepharoLogos,
  type ReportFunder,
} from "./lepharoBrand";

export type LepharoDeckOptions = {
  title: string;
  subtitle?: string;
  reportType?: string;
  period?: string;
  presenter?: string;
  date?: string;
  classification?: string;
  logos?: LepharoLogos;
  /** Funders shown in the footer (their logos, or names when there is no logo). */
  funders?: ReportFunder[];
};

export type DeckKpi = { label: string; value: string | number; note?: string };

export type DeckChart = {
  type: "bar" | "column" | "line" | "pie" | "doughnut" | "stacked";
  labels: string[];
  series: { name: string; values: number[] }[];
  /** Show data labels on the chart (default true). */
  showValues?: boolean;
  valueFormat?: string;
  /** Pie/doughnut: label slices with their values instead of percentages. */
  roundShowsValues?: boolean;
  /** Hex colours (no #), one per series (or slice); overrides the status/brand colours. */
  colors?: string[];
};

const FONT = "Arial";
const W = 13.333;
const H = 7.5;
const MX = 0.6;

const MASTER = {
  content: "LEPHARO_CONTENT",
  dark: "LEPHARO_DARK",
  plain: "LEPHARO_PLAIN",
};

// pptxgenjs wants "image/png;base64,..." without the "data:" prefix.
const imgData = (dataUrl: string) => dataUrl.replace(/^data:/, "");

export class LepharoDeck {
  readonly pptx: PptxGenJS;
  private readonly opts: LepharoDeckOptions;
  private readonly logos: LepharoLogos;

  constructor(opts: LepharoDeckOptions, logos: LepharoLogos) {
    this.opts = opts;
    this.logos = logos;
    this.pptx = new PptxGenJS();
    this.pptx.layout = "LAYOUT_WIDE";
    this.pptx.author = opts.presenter || LEPHARO_ORG.name;
    this.pptx.company = LEPHARO_ORG.name;
    this.pptx.title = opts.title;
    this.pptx.theme = { headFontFace: FONT, bodyFontFace: FONT };
    this.defineMasters();
  }

  private logoObj(kind: "colour" | "white", x: number, y: number, h: number) {
    const data = this.logos[kind];
    return data
      ? { image: { data: imgData(data), x, y, w: h * LEPHARO_LOGO_RATIO, h } }
      : {
          text: {
            text: LEPHARO_ORG.name,
            options: {
              x,
              y,
              w: h * LEPHARO_LOGO_RATIO,
              h,
              fontFace: FONT,
              fontSize: h * 40,
              bold: true,
              color: kind === "white" ? C.paper : C.maroon,
            },
          },
        };
  }

  /** The funders' logos (or names), centred in the footer, with no label. */
  private funderObjects(dark: boolean) {
    const funders = this.opts.funders || [];
    if (!funders.length) return [];
    const nameSize = (h: number) => h * 27;
    const layout = layoutFunders(funders, {
      height: 0.3,
      maxWidth: 4.6,
      gap: 0.2,
      // Arial bold averages ~0.6 em per character.
      textWidth: (name, h) => (name.length * 0.6 * nameSize(h)) / 72,
    });
    const cy = H - 0.275;
    let x = W / 2 - layout.width / 2;
    const objects: any[] = [];
    const tallest = Math.max(...layout.items.map((i) => i.h));
    if (dark) {
      // Logos are drawn for white backgrounds, so they get a white plate on maroon.
      objects.push({
        rect: {
          x: x - 0.1,
          y: cy - tallest / 2 - 0.04,
          w: layout.width + 0.2,
          h: tallest + 0.08,
          fill: { color: C.paper },
          line: { color: C.paper, width: 0 },
          rectRadius: 0.05,
        },
      });
    }
    layout.items.forEach((item) => {
      const logo = item.funder.logo;
      if (logo) {
        objects.push({ image: { data: imgData(logo.dataUrl), x, y: cy - item.h / 2, w: item.w, h: item.h } });
      } else {
        objects.push({
          text: {
            text: item.funder.name,
            options: {
              x,
              y: cy - item.h / 2,
              w: item.w + 0.1,
              h: item.h,
              margin: 0,
              valign: "middle",
              fontFace: FONT,
              fontSize: nameSize(item.h),
              bold: true,
              color: C.slate,
            },
          },
        });
      }
      x += item.w + layout.gap;
    });
    return objects;
  }

  private footerObjects(dark: boolean) {
    const tone = dark ? "E9B5B6" : C.muted;
    const hasFunders = !!this.opts.funders?.length;
    // With funders in the centre, the period joins the left-hand note.
    const left = [LEPHARO_ORG.name, this.opts.classification, hasFunders ? this.opts.period : ""]
      .filter(Boolean)
      .join("  ·  ");
    if (hasFunders)
      return [
        {
          rect: {
            x: MX,
            y: H - 0.5,
            w: W - MX * 2,
            h: 0.01,
            fill: { color: dark ? "9C3A3C" : C.line },
            line: { color: dark ? "9C3A3C" : C.line, width: 0 },
          },
        },
        {
          text: {
            text: left,
            options: { x: MX, y: H - 0.45, w: 4.2, h: 0.35, fontFace: FONT, fontSize: 9, color: tone },
          },
        },
        ...this.funderObjects(dark),
      ];
    return [
      {
        rect: {
          x: MX,
          y: H - 0.5,
          w: W - MX * 2,
          h: 0.01,
          fill: { color: dark ? "9C3A3C" : C.line },
          line: { color: dark ? "9C3A3C" : C.line, width: 0 },
        },
      },
      {
        text: {
          text: left,
          options: { x: MX, y: H - 0.45, w: 5, h: 0.35, fontFace: FONT, fontSize: 9, color: tone },
        },
      },
      {
        text: {
          text: this.opts.period || "",
          options: {
            x: W / 2 - 2.5,
            y: H - 0.45,
            w: 5,
            h: 0.35,
            align: "center",
            fontFace: FONT,
            fontSize: 9,
            color: tone,
          },
        },
      },
    ];
  }

  private defineMasters() {
    const slideNumber = (dark: boolean) => ({
      x: W - MX - 0.6,
      y: H - 0.45,
      w: 0.6,
      h: 0.35,
      align: "right" as const,
      fontFace: FONT,
      fontSize: 9,
      bold: true,
      color: dark ? C.paper : C.maroon,
    });

    this.pptx.defineSlideMaster({
      title: MASTER.content,
      background: { color: C.paper },
      objects: [
        { rect: { x: 0, y: 0, w: 0.14, h: H, fill: { color: C.maroon }, line: { color: C.maroon, width: 0 } } },
        { rect: { x: 0.14, y: 0, w: 0.04, h: H, fill: { color: C.accent }, line: { color: C.accent, width: 0 } } },
        this.logoObj("colour", W - MX - 1.7, 0.38, 0.425),
        ...this.footerObjects(false),
      ] as any,
      slideNumber: slideNumber(false),
    });

    this.pptx.defineSlideMaster({
      title: MASTER.dark,
      background: { color: C.maroon },
      objects: [
        {
          rect: { x: W - 4.2, y: 0, w: 4.2, h: H, fill: { color: C.maroonDeep }, line: { color: C.maroonDeep, width: 0 } },
        },
        { rect: { x: 0, y: H - 0.08, w: W, h: 0.08, fill: { color: C.accent }, line: { color: C.accent, width: 0 } } },
        ...this.footerObjects(true),
      ] as any,
      slideNumber: slideNumber(true),
    });

    this.pptx.defineSlideMaster({
      title: MASTER.plain,
      background: { color: C.paper },
      objects: [],
    });
  }

  private addTitle(slide: PptxGenJS.Slide, title: string, kicker?: string) {
    if (kicker)
      slide.addText(kicker.toUpperCase(), {
        x: MX,
        y: 0.32,
        w: 9,
        h: 0.3,
        fontFace: FONT,
        fontSize: 10,
        bold: true,
        color: C.red,
        charSpacing: 2,
      });
    slide.addText(title, {
      x: MX,
      y: kicker ? 0.58 : 0.4,
      w: W - MX * 2 - 2.2,
      h: 0.65,
      fontFace: FONT,
      fontSize: 26,
      bold: true,
      color: C.ink,
      valign: "middle",
      fit: "shrink",
    });
    slide.addShape(this.pptx.ShapeType.rect, {
      x: MX,
      y: kicker ? 1.3 : 1.12,
      w: 0.7,
      h: 0.06,
      fill: { color: C.accent },
      line: { color: C.accent, width: 0 },
    });
  }

  /** Top of the content area for helpers that place their own shapes. */
  readonly bodyTop = 1.6;
  readonly bodyHeight = H - 1.6 - 0.75;
  readonly bodyWidth = W - MX * 2;
  readonly marginX = MX;

  /** Blank branded slide with a title, for custom layouts. */
  contentSlide(title: string, kicker?: string) {
    const slide = this.pptx.addSlide({ masterName: MASTER.content });
    this.addTitle(slide, title, kicker);
    return slide;
  }

  titleSlide() {
    const o = this.opts;
    const slide = this.pptx.addSlide({ masterName: MASTER.plain });
    // Maroon panel left, white right with logo
    slide.addShape(this.pptx.ShapeType.rect, {
      x: 0, y: 0, w: 8.4, h: H, fill: { color: C.maroon }, line: { color: C.maroon, width: 0 },
    });
    slide.addShape(this.pptx.ShapeType.rtTriangle, {
      x: 5.4, y: 3.2, w: 3.0, h: H - 3.2, flipH: true,
      fill: { color: C.maroonDeep }, line: { color: C.maroonDeep, width: 0 },
    });
    slide.addShape(this.pptx.ShapeType.rect, {
      x: 8.4, y: 0, w: 0.08, h: H, fill: { color: C.accent }, line: { color: C.accent, width: 0 },
    });
    const logo = this.logos.colour;
    if (logo) slide.addImage({ data: imgData(logo), x: 9.15, y: 3.15, w: 3.4, h: 0.85 });
    else
      slide.addText(LEPHARO_ORG.name, {
        x: 9.15, y: 3.1, w: 3.4, h: 0.9, fontFace: FONT, fontSize: 36, bold: true, color: C.maroon,
      });
    slide.addText(LEPHARO_ORG.tagline, {
      x: 9.15, y: 4.05, w: 3.6, h: 0.3, fontFace: FONT, fontSize: 10, italic: true, color: C.slate,
    });

    if (o.reportType)
      slide.addText(o.reportType.toUpperCase(), {
        x: 0.75, y: 1.55, w: 7.2, h: 0.35, fontFace: FONT, fontSize: 12, bold: true,
        color: "F2B8B9", charSpacing: 3,
      });
    slide.addText(o.title, {
      x: 0.75, y: 1.95, w: 7.2, h: 1.9, fontFace: FONT, fontSize: 38, bold: true,
      color: C.paper, valign: "top", fit: "shrink",
    });
    slide.addShape(this.pptx.ShapeType.rect, {
      x: 0.75, y: 3.95, w: 0.9, h: 0.07, fill: { color: C.accent }, line: { color: C.accent, width: 0 },
    });
    if (o.subtitle)
      slide.addText(o.subtitle, {
        x: 0.75, y: 4.15, w: 6.8, h: 0.9, fontFace: FONT, fontSize: 15, color: "F5DADA", valign: "top",
      });
    const meta = [o.period, o.presenter, o.date || formatDate(new Date())].filter(Boolean).join("   |   ");
    slide.addText(meta, {
      x: 0.75, y: H - 1.0, w: 7.2, h: 0.4, fontFace: FONT, fontSize: 11, color: C.paper,
    });
    return slide;
  }

  /** Divider between parts of the deck. */
  sectionSlide(number: string, title: string, blurb?: string) {
    const slide = this.pptx.addSlide({ masterName: MASTER.dark });
    slide.addText(number, {
      x: MX + 0.15, y: 1.6, w: 3, h: 1.3, fontFace: FONT, fontSize: 80, bold: true, color: C.accent,
    });
    slide.addText(title, {
      x: MX + 0.15, y: 3.0, w: 8, h: 1.0, fontFace: FONT, fontSize: 36, bold: true, color: C.paper, fit: "shrink",
    });
    if (blurb)
      slide.addText(blurb, {
        x: MX + 0.15, y: 4.05, w: 7.5, h: 1.0, fontFace: FONT, fontSize: 15, color: "F2C9CA", valign: "top",
      });
    const white = this.logos.white;
    if (white) slide.addImage({ data: imgData(white), x: W - 3.55, y: 0.55, w: 2.8, h: 0.7 });
    return slide;
  }

  /** Bulleted points, optionally with a highlighted takeaway box on the right. */
  bulletSlide(title: string, points: string[], opts: { kicker?: string; takeaway?: string } = {}) {
    const slide = this.contentSlide(title, opts.kicker);
    const width = opts.takeaway ? 7.6 : this.bodyWidth;
    slide.addText(
      points.map((p) => ({
        text: p,
        options: { bullet: { code: "25A0" }, paraSpaceAfter: 10, breakLine: true },
      })),
      {
        x: MX, y: this.bodyTop, w: width, h: this.bodyHeight, fontFace: FONT, fontSize: 17,
        color: C.slate, valign: "top", lineSpacingMultiple: 1.1, fit: "shrink",
      }
    );
    if (opts.takeaway) {
      const x = MX + 8.0;
      slide.addShape(this.pptx.ShapeType.rect, {
        x, y: this.bodyTop, w: this.bodyWidth - 8.0, h: 3.2,
        fill: { color: C.soft }, line: { color: C.soft, width: 0 },
      });
      slide.addShape(this.pptx.ShapeType.rect, {
        x, y: this.bodyTop, w: 0.07, h: 3.2, fill: { color: C.red }, line: { color: C.red, width: 0 },
      });
      slide.addText("KEY TAKEAWAY", {
        x: x + 0.3, y: this.bodyTop + 0.25, w: 3.8, h: 0.3, fontFace: FONT, fontSize: 10,
        bold: true, color: C.red, charSpacing: 2,
      });
      slide.addText(opts.takeaway, {
        x: x + 0.3, y: this.bodyTop + 0.6, w: this.bodyWidth - 8.6, h: 2.4, fontFace: FONT,
        fontSize: 16, bold: true, color: C.maroon, valign: "top", fit: "shrink",
      });
    }
    return slide;
  }

  /** Up to 4 headline figures per row (max 8). */
  kpiSlide(title: string, kpis: DeckKpi[], opts: { kicker?: string; commentary?: string } = {}) {
    const slide = this.contentSlide(title, opts.kicker);
    const perRow = Math.min(kpis.length, 4);
    const rows = Math.ceil(Math.min(kpis.length, 8) / perRow);
    const gap = 0.3;
    const tileW = (this.bodyWidth - gap * (perRow - 1)) / perRow;
    const tileH = rows > 1 ? 1.85 : 2.3;
    kpis.slice(0, 8).forEach((k, i) => {
      const col = i % perRow;
      const row = Math.floor(i / perRow);
      const x = MX + col * (tileW + gap);
      const y = this.bodyTop + 0.1 + row * (tileH + gap);
      slide.addShape(this.pptx.ShapeType.rect, {
        x, y, w: tileW, h: tileH, fill: { color: C.soft }, line: { color: C.soft, width: 0 },
      });
      slide.addShape(this.pptx.ShapeType.rect, {
        x, y, w: tileW, h: 0.07, fill: { color: i === 0 ? C.accent : C.maroon }, line: { width: 0, color: C.maroon },
      });
      slide.addText(k.label.toUpperCase(), {
        x: x + 0.25, y: y + 0.25, w: tileW - 0.5, h: 0.35, fontFace: FONT, fontSize: 10,
        bold: true, color: C.muted, charSpacing: 1, fit: "shrink",
      });
      slide.addText(String(k.value), {
        x: x + 0.25, y: y + 0.6, w: tileW - 0.5, h: 0.85, fontFace: FONT, fontSize: 40,
        bold: true, color: C.maroon, fit: "shrink",
      });
      if (k.note)
        slide.addText(k.note, {
          x: x + 0.25, y: y + 1.42, w: tileW - 0.5, h: tileH - 1.55, fontFace: FONT, fontSize: 11,
          color: C.slate, valign: "top", fit: "shrink",
        });
    });
    if (opts.commentary) {
      const y = this.bodyTop + 0.1 + rows * (tileH + gap) + 0.1;
      slide.addText(opts.commentary, {
        x: MX, y, w: this.bodyWidth, h: Math.max(0.5, H - 0.75 - y), fontFace: FONT, fontSize: 14,
        color: C.slate, valign: "top", fit: "shrink",
      });
    }
    return slide;
  }

  /** Native, editable PowerPoint chart in brand colours. */
  chartSlide(title: string, chart: DeckChart, opts: { kicker?: string; notes?: string[] } = {}) {
    const slide = this.contentSlide(title, opts.kicker);
    const width = opts.notes?.length ? 8.4 : this.bodyWidth;
    const pptxType =
      chart.type === "line"
        ? this.pptx.ChartType.line
        : chart.type === "pie"
        ? this.pptx.ChartType.pie
        : chart.type === "doughnut"
        ? this.pptx.ChartType.doughnut
        : this.pptx.ChartType.bar;
    const round = chart.type === "pie" || chart.type === "doughnut";
    // Status names (Completed, In progress, Assigned…) get status colours.
    const colors = chart.colors?.length
      ? chart.colors
      : round
      ? seriesColors(chart.labels)
      : seriesColors(chart.series.map((s) => s.name));
    slide.addChart(
      pptxType,
      chart.series.map((s) => ({ name: s.name, labels: chart.labels, values: s.values })),
      {
        x: MX, y: this.bodyTop, w: width, h: this.bodyHeight,
        barDir: chart.type === "bar" ? "bar" : "col",
        barGrouping: chart.type === "stacked" ? "stacked" : "clustered",
        barGapWidthPct: 60,
        chartColors: colors,
        holeSize: 58,
        lineSize: 3,
        lineDataSymbol: "circle",
        lineDataSymbolSize: 8,
        showLegend: round || chart.series.length > 1,
        legendPos: round ? "r" : "b",
        legendFontFace: FONT,
        legendFontSize: 11,
        legendColor: C.slate,
        showValue: chart.showValues !== false && (!round || !!chart.roundShowsValues),
        showPercent: round && !chart.roundShowsValues && chart.showValues !== false,
        dataLabelFontFace: FONT,
        dataLabelFontSize: 10,
        dataLabelColor: round ? C.paper : C.ink,
        dataLabelFormatCode: chart.valueFormat || (round && !chart.roundShowsValues ? "0%" : "#,##0"),
        dataLabelPosition: round ? "bestFit" : chart.type === "line" ? "t" : chart.type === "stacked" ? "ctr" : "outEnd",
        catAxisLabelFontFace: FONT,
        catAxisLabelFontSize: 11,
        catAxisLabelColor: C.slate,
        catAxisLineShow: true,
        catAxisLineColor: C.line,
        valAxisLabelFontFace: FONT,
        valAxisLabelFontSize: 10,
        valAxisLabelColor: C.muted,
        valAxisLineShow: false,
        valGridLine: { color: C.line, size: 0.75 },
        catGridLine: { style: "none" },
      } as any
    );
    if (opts.notes?.length) {
      const x = MX + 8.7;
      slide.addShape(this.pptx.ShapeType.rect, {
        x, y: this.bodyTop, w: this.bodyWidth - 8.7, h: this.bodyHeight,
        fill: { color: C.soft }, line: { color: C.soft, width: 0 },
      });
      slide.addText("WHAT THIS SHOWS", {
        x: x + 0.3, y: this.bodyTop + 0.25, w: 3.4, h: 0.3, fontFace: FONT, fontSize: 10,
        bold: true, color: C.red, charSpacing: 2,
      });
      slide.addText(
        opts.notes.map((n) => ({ text: n, options: { bullet: true, paraSpaceAfter: 8, breakLine: true } })),
        {
          x: x + 0.3, y: this.bodyTop + 0.65, w: this.bodyWidth - 9.3, h: this.bodyHeight - 0.9,
          fontFace: FONT, fontSize: 13, color: C.ink, valign: "top", fit: "shrink",
        }
      );
    }
    return slide;
  }

  /** Branded table. Long tables continue onto extra slides automatically. */
  tableSlide(title: string, head: string[], rows: (string | number)[][], opts: { kicker?: string; colW?: number[] } = {}) {
    const slide = this.contentSlide(title, opts.kicker);
    const header = head.map((h) => ({
      text: h,
      options: { bold: true, color: C.paper, fill: { color: C.maroon } },
    }));
    const body = rows.map((r, i) =>
      r.map((c) => ({
        text: String(c ?? ""),
        options: { color: C.slate, fill: { color: i % 2 ? C.soft : C.paper } },
      }))
    );
    slide.addTable([header, ...body] as any, {
      x: MX, y: this.bodyTop, w: this.bodyWidth, colW: opts.colW,
      fontFace: FONT, fontSize: 12, valign: "middle",
      border: { type: "solid", pt: 0.5, color: C.line },
      margin: 0.08,
      rowH: 0.42,
      autoPage: true,
      autoPageRepeatHeader: true,
      autoPageSlideStartY: this.bodyTop,
      masterName: MASTER.content,
    } as any);
    return slide;
  }

  /** Two columns of points, e.g. achievements vs challenges. */
  twoColumnSlide(
    title: string,
    left: { heading: string; points: string[] },
    right: { heading: string; points: string[] },
    opts: { kicker?: string } = {}
  ) {
    const slide = this.contentSlide(title, opts.kicker);
    const colW = (this.bodyWidth - 0.5) / 2;
    [left, right].forEach((col, i) => {
      const x = MX + i * (colW + 0.5);
      const accent = i === 0 ? C.maroon : C.navy;
      slide.addShape(this.pptx.ShapeType.rect, {
        x, y: this.bodyTop, w: colW, h: 0.55, fill: { color: accent }, line: { color: accent, width: 0 },
      });
      slide.addText(col.heading, {
        x: x + 0.2, y: this.bodyTop, w: colW - 0.4, h: 0.55, fontFace: FONT, fontSize: 15,
        bold: true, color: C.paper, valign: "middle",
      });
      slide.addShape(this.pptx.ShapeType.rect, {
        x, y: this.bodyTop + 0.55, w: colW, h: this.bodyHeight - 0.55,
        fill: { color: C.soft }, line: { color: C.soft, width: 0 },
      });
      slide.addText(
        col.points.map((p) => ({ text: p, options: { bullet: true, paraSpaceAfter: 8, breakLine: true } })),
        {
          x: x + 0.2, y: this.bodyTop + 0.75, w: colW - 0.4, h: this.bodyHeight - 0.95,
          fontFace: FONT, fontSize: 14, color: C.ink, valign: "top", fit: "shrink",
        }
      );
    });
    return slide;
  }

  /** Screenshot, chart image or photo (PNG/JPEG data URL). */
  imageSlide(title: string, dataUrl: string, opts: { kicker?: string; caption?: string; aspect?: number } = {}) {
    const slide = this.contentSlide(title, opts.kicker);
    const maxH = this.bodyHeight - (opts.caption ? 0.4 : 0);
    const aspect = opts.aspect || 16 / 9;
    let w = this.bodyWidth;
    let h = w / aspect;
    if (h > maxH) {
      h = maxH;
      w = h * aspect;
    }
    slide.addImage({ data: imgData(dataUrl), x: MX + (this.bodyWidth - w) / 2, y: this.bodyTop, w, h });
    if (opts.caption)
      slide.addText(opts.caption, {
        x: MX, y: this.bodyTop + h + 0.05, w: this.bodyWidth, h: 0.35, fontFace: FONT,
        fontSize: 11, italic: true, color: C.muted, align: "center",
      });
    return slide;
  }

  closingSlide(message = "Thank you", contact?: string) {
    const slide = this.pptx.addSlide({ masterName: MASTER.dark });
    const white = this.logos.white;
    if (white) slide.addImage({ data: imgData(white), x: MX + 0.15, y: 1.5, w: 3.6, h: 0.9 });
    slide.addText(message, {
      x: MX + 0.15, y: 2.9, w: 8, h: 1.1, fontFace: FONT, fontSize: 44, bold: true, color: C.paper,
    });
    slide.addText(contact || `${LEPHARO_ORG.tagline}\n${LEPHARO_ORG.website}`, {
      x: MX + 0.15, y: 4.1, w: 8, h: 1.0, fontFace: FONT, fontSize: 15, color: "F2C9CA", valign: "top",
    });
    return slide;
  }

  /** Downloads in the browser, writes a file in Node. */
  async save(filename: string) {
    const name = filename.endsWith(".pptx") ? filename : `${filename}.pptx`;
    await this.pptx.writeFile({ fileName: name });
  }

  async blob(): Promise<Blob> {
    return (await this.pptx.write({ outputType: "blob" })) as Blob;
  }
}

const formatDate = (d: Date) =>
  d.toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" });

export const createLepharoDeck = async (opts: LepharoDeckOptions) =>
  new LepharoDeck(opts, opts.logos || (await loadLepharoLogos()));
