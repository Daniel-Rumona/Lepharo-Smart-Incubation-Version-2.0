// Lepharo brand tokens shared by the PDF and PowerPoint report templates.
// Colours come from lepharo.co.za (Elementor global colours + theme skin colour).

export const LEPHARO_COLORS = {
  maroon: "7C1518", // primary brand colour (site --e-global-color-primary)
  maroonDeep: "5A0F11", // darker maroon for bands and gradients
  red: "D01E1B", // site skin colour, the "Lepharo red"
  accent: "DE2126", // bright accent red (buttons, highlights)
  navy: "1C244B", // secondary dark used for contrast blocks
  ink: "1F2128", // body headings
  slate: "54595F", // secondary text (site --e-global-color-secondary)
  muted: "7A7A7A", // captions (site --e-global-color-text)
  line: "EAEAEA", // rules and table borders
  soft: "FBF6F6", // warm tinted panel background
  paper: "FFFFFF",
  // Status colours tuned to sit next to the reds without clashing.
  good: "2E7D4F",
  warn: "C98A12",
} as const;

export type LepharoColor = keyof typeof LEPHARO_COLORS;

// Series order for charts: brand reds first, then navy and neutrals so
// adjacent series stay distinguishable.
export const LEPHARO_CHART_SERIES = [
  LEPHARO_COLORS.maroon,
  LEPHARO_COLORS.accent,
  LEPHARO_COLORS.navy,
  "E8888A",
  LEPHARO_COLORS.slate,
  "B9A3A4",
];

// Status colours for charts: completed work is green, work under way amber,
// work handed out blue. Red is kept for real problems (overdue, not sent,
// rejected) so it reads as a warning rather than as the brand colour.
export const STATUS_COLORS = {
  done: "2E9E5B",
  active: "E0A100",
  assigned: "2F6FB0",
  problem: "D64545",
  neutral: "B9B9B9",
} as const;

/** The status colour for a series or slice name, or null when it isn't a status. */
export const statusColor = (name: string): string | null => {
  const n = String(name || "").toLowerCase();
  // Checked before the "done" words, which they contain ("not serviced", "not sent").
  // Not serviced is work still waiting on evidence: amber, not a problem colour.
  if (/not serviced|awaiting evidence/.test(n)) return STATUS_COLORS.active;
  // Whole words, so "attended" doesn't match "ended".
  if (/overdue|not sent|\bdeclined\b|\brejected\b|\blost\b|\bmissing\b|\babsent\b|no-show|\bended\b/.test(n)) return STATUS_COLORS.problem;
  if (/complet|approved|sent|attended|serviced|paid|validated|achieved|zero-incident|delivered/.test(n)) return STATUS_COLORS.done;
  if (/progress|open|outstanding|pending|awaiting|on track|partial|captured/.test(n)) return STATUS_COLORS.active;
  if (/assigned|recorded|invited|received|planned|required|enrolled|started/.test(n)) return STATUS_COLORS.assigned;
  return null;
};

/** Colours for a chart's series (or slices): status colours where the name is a status, brand colours otherwise. */
export const seriesColors = (names: string[]): string[] => {
  let next = 0;
  return names.map((name) => statusColor(name) || LEPHARO_CHART_SERIES[next++ % LEPHARO_CHART_SERIES.length]);
};

export const hex = (c: string) => `#${c}`;

export const rgb = (c: string): [number, number, number] => [
  parseInt(c.slice(0, 2), 16),
  parseInt(c.slice(2, 4), 16),
  parseInt(c.slice(4, 6), 16),
];

export const LEPHARO_ORG = {
  name: "Lepharo",
  tagline: "The Foundation Stone of Knowledge",
  website: "www.lepharo.co.za",
};

// Logos live in /public. Colour logo for light backgrounds, white for dark.
export const LEPHARO_LOGO_PATHS = {
  colour: "/assets/images/lepharo.png",
  white: "/assets/images/lepharo-white.png",
};

// Both logo files are 300x75 (4:1).
export const LEPHARO_LOGO_RATIO = 4;

export type LepharoLogos = { colour?: string | null; white?: string | null };

/**
 * A programme funder shown in report footers: its logo (a trimmed PNG data URL
 * with pixel size, for the aspect ratio), or just its name when it has none.
 */
export type ReportFunder = {
  name: string;
  logo?: { dataUrl: string; width: number; height: number } | null;
};

/**
 * Lays funders out in a row: each logo `height` tall (narrowed for very wide
 * logos), names as text. Everything scales down together to fit `maxWidth`.
 * `textWidth` measures a name at `height`; returns sizes in the caller's unit.
 */
export const layoutFunders = (
  funders: ReportFunder[],
  opts: { height: number; maxWidth: number; gap: number; textWidth: (name: string, height: number) => number },
) => {
  const natural = funders.map((f) => {
    if (f.logo) {
      const ratio = Math.min(f.logo.width / Math.max(1, f.logo.height), 4.5);
      // Balance by area: square marks a little taller, long wordmarks shorter.
      const h = opts.height * Math.min(1.3, Math.max(0.7, 1.4 / Math.sqrt(ratio)));
      return { funder: f, w: h * ratio, h };
    }
    return { funder: f, w: opts.textWidth(f.name, opts.height), h: opts.height };
  });
  const total = natural.reduce((s, x) => s + x.w, 0) + opts.gap * Math.max(0, natural.length - 1);
  const scale = total > opts.maxWidth ? opts.maxWidth / total : 1;
  const items = natural.map((x) => ({ ...x, w: x.w * scale, h: x.h * scale }));
  return { items, width: total * scale, gap: opts.gap * scale, scale };
};

const loadAsDataUrl = (src: string): Promise<string | null> =>
  new Promise((resolve) => {
    if (typeof Image === "undefined") return resolve(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext("2d")?.drawImage(img, 0, 0);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });

let logoCache: Promise<LepharoLogos> | null = null;

/** Loads both logos as PNG data URLs (browser only, cached). */
export const loadLepharoLogos = (): Promise<LepharoLogos> => {
  if (!logoCache) {
    logoCache = Promise.all([
      loadAsDataUrl(LEPHARO_LOGO_PATHS.colour),
      loadAsDataUrl(LEPHARO_LOGO_PATHS.white),
    ]).then(([colour, white]) => ({ colour, white }));
  }
  return logoCache;
};
