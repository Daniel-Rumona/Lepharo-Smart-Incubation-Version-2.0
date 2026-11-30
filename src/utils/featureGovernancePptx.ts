import PptxGenJS from "pptxgenjs";
import { saveAs } from "file-saver";
import dayjs from "dayjs";
import {
  FeatureGovernanceRecord,
  GovernanceChallenge,
  GovernanceMeeting,
  GovernanceMeetingSchedule,
} from "@/types/featureGovernance";
import {
  LEPHARO_COLORS,
  LEPHARO_LOGO_RATIO,
  LEPHARO_ORG,
  loadLepharoLogos,
} from "@/lib/reportTemplates/lepharoBrand";
import { reportPeriodName } from "@/utils/reportFileName";

const statusLabel: Record<string, string> = {
  submitted: "Under review",
  planned: "Planned",
  "in-progress": "In progress",
  blocked: "At risk",
  "awaiting-meeting": "Completed - meeting pending",
  released: "Completed",
};
const roleLabel: Record<string, string> = {
  system_admin: "System Administrators",
  director: "CEO",
  operations: "Heads Of Departments",
  projectmanager: "Employee",
  projectadmin: "Center Coordinators",
  receptionist: "Receptionists",
  consultant: "Employee",
  auxiliary: "Employee",
  employee: "Employee",
  incubatee: "SMEs",
  funder: "Funders",
  government: "Government Stakeholders",
  headofdepartment: "Heads Of Departments",
};

// Lepharo brand, matching the report templates in src/lib/reportTemplates.
// Meaning by colour: maroon = meetings / neutral emphasis, good = completed,
// warn = in progress / pipeline, alert = at risk / challenges / not held.
const colors = {
  ink: LEPHARO_COLORS.ink,
  muted: LEPHARO_COLORS.slate,
  line: LEPHARO_COLORS.line,
  soft: LEPHARO_COLORS.soft,
  maroon: LEPHARO_COLORS.maroon,
  maroonDeep: LEPHARO_COLORS.maroonDeep,
  red: LEPHARO_COLORS.red,
  accent: LEPHARO_COLORS.accent,
  good: LEPHARO_COLORS.good,
  warn: LEPHARO_COLORS.warn,
  alert: LEPHARO_COLORS.accent,
  white: LEPHARO_COLORS.paper,
};
const FONT = "Arial";
const W = 13.333;
const H = 7.5;
const MX = 0.6;
// pptxgenjs wants "image/png;base64,..." without the "data:" prefix.
const imgData = (dataUrl: string) => dataUrl.replace(/^data:/, "");

// Section names are kept upper-case as keys; slides show them in sentence case.
const sectionTitle: Record<string, string> = {
  "EXECUTIVE SUMMARY": "Executive summary",
  "MEETING REGISTER": "Meeting register",
  "COMPLETED DELIVERY": "Completed delivery",
  "PIPELINE REGISTER": "Pipeline register",
  "CHALLENGE REGISTER": "Challenge register",
  "NEXT STEPS": "Next steps",
};

export type FeatureGovernanceReportRange = {
  label: string;
  startDate?: string;
  endDate?: string;
};

type TableCell = string | { text: string; options?: Record<string, unknown> };

const inRange = (
  value: string | undefined | null,
  range?: FeatureGovernanceReportRange
) => {
  if (!range?.startDate && !range?.endDate) return true;
  if (!value) return false;
  const date = dayjs(value);
  if (!date.isValid()) return false;
  const start = range.startDate ? dayjs(range.startDate).startOf("day") : null;
  const end = range.endDate ? dayjs(range.endDate).endOf("day") : null;
  return (!start || !date.isBefore(start)) && (!end || !date.isAfter(end));
};

const firstAvailableDate = (record: FeatureGovernanceRecord) => {
  if (record.status === "released" && record.completedAt)
    return record.completedAt;
  if (record.dueDate) return record.dueDate;
  const updated = record.updatedAt?.toDate?.();
  const created = record.createdAt?.toDate?.();
  return updated
    ? dayjs(updated).format("YYYY-MM-DD")
    : created
    ? dayjs(created).format("YYYY-MM-DD")
    : undefined;
};

// Directly reported challenges have no meeting or due date, so fall back to
// when they were raised or resolved so they still land in the right period.
export const meetingInPeriod = (
  meeting: GovernanceMeeting,
  isInRange: (value?: string | null) => boolean
) => {
  const dated = meeting.meetingDate || meeting.dueDate;
  if (dated) return isInRange(dated);
  const created =
    meeting.createdAt?.toDate?.() || meeting.updatedAt?.toDate?.();
  return !!created && isInRange(dayjs(created).format("YYYY-MM-DD"));
};

// A challenge belongs to a period when its meeting does, or when it was
// resolved inside the period (older challenges closed out this week).
export const challengeInPeriod = (
  meeting: GovernanceMeeting,
  challenge: GovernanceChallenge,
  isInRange: (value?: string | null) => boolean
) =>
  meetingInPeriod(meeting, isInRange) ||
  (!!challenge.resolvedAt && isInRange(challenge.resolvedAt));

const clean = (value: unknown, fallback = "Not recorded") =>
  String(value || "")
    .replace(/\s+/g, " ")
    .trim() || fallback;

const trim = (value: unknown, max = 95, fallback = "Not recorded") => {
  const text = clean(value, fallback);
  if (text.length <= max) return text;
  const shortened = text.slice(0, max);
  const lastSpace = shortened.lastIndexOf(" ");
  return lastSpace > max * 0.72 ? shortened.slice(0, lastSpace) : shortened;
};

const normalizeRole = (role: string) =>
  roleLabel[
    String(role || "")
      .toLowerCase()
      .replace(/[\s_-]/g, "")
  ] || role;

const normalizeChallenges = (
  value: GovernanceMeeting["challenges"]
): GovernanceChallenge[] => {
  if (Array.isArray(value))
    return value
      .filter((item) => item?.text?.trim())
      .map((item, index) => ({
        id: item.id || `legacy-${index}`,
        text: item.text.trim(),
        status: item.status === "resolved" ? "resolved" : "open",
        resolvedAt: item.resolvedAt,
        resolvedBy: item.resolvedBy,
        resolution: item.resolution,
      }));
  return String(value || "")
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((text, index) => ({
      id: `legacy-${index}`,
      text,
      status: "open" as const,
    }));
};

const roleList = (roles: string[] = [], allDepartments = false) => {
  const labels = Array.from(
    new Set(roles.map(normalizeRole).filter(Boolean))
  ).filter((label) => !(allDepartments && label === "Heads Of Departments"));
  return labels.length ? labels.join(", ") : "Not specified";
};

const programScope = (record: FeatureGovernanceRecord) => {
  if (!record.programSpecific) return "System-wide";
  if (record.appliesToAllPrograms) return "Program-specific | All programs";
  return "Program-specific | Selected program";
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const scheduleWeekday = (schedule: GovernanceMeetingSchedule) =>
  typeof schedule.weekday === "number" ? schedule.weekday : dayjs(schedule.startDate).day();

/** "Monday meeting" for weekly/biweekly schedules, else the schedule title. */
const scheduleName = (schedule: GovernanceMeetingSchedule) =>
  schedule.frequency === "monthly"
    ? clean(schedule.title)
    : `${WEEKDAYS[scheduleWeekday(schedule)]} meeting`;

const frequencyLabel = (schedule: GovernanceMeetingSchedule) => {
  const at = schedule.time ? ` at ${schedule.time}` : "";
  if (schedule.frequency === "monthly")
    return `Monthly on day ${schedule.dayOfMonth || dayjs(schedule.startDate).date()}${at}`;
  const day = `${WEEKDAYS[scheduleWeekday(schedule)]}s`;
  return `${schedule.frequency === "biweekly" ? "Every second week on " : "Weekly on "}${day}${at}`;
};

/** Occurrence dates (YYYY-MM-DD) of a schedule between `from` and `to`, inclusive. */
const scheduleDates = (schedule: GovernanceMeetingSchedule, from: string, to: string) => {
  const out: string[] = [];
  const start = dayjs(from);
  const end = dayjs(to);
  if (schedule.frequency === "monthly") {
    const dom = schedule.dayOfMonth || dayjs(schedule.startDate).date();
    for (let m = start.startOf("month"); !m.isAfter(end, "month"); m = m.add(1, "month")) {
      const date = m.date(Math.min(dom, m.daysInMonth()));
      if (!date.isBefore(start, "day") && !date.isAfter(end, "day")) out.push(date.format("YYYY-MM-DD"));
    }
    return out;
  }
  const step = schedule.frequency === "biweekly" ? 14 : 7;
  let date = start.add((scheduleWeekday(schedule) - start.day() + 7) % 7, "day");
  if (step === 14) {
    // Keep the fortnightly rhythm anchored on the schedule's own start week.
    const anchor = dayjs(schedule.startDate);
    const anchorDay = anchor.add((scheduleWeekday(schedule) - anchor.day() + 7) % 7, "day");
    if (Math.abs(date.diff(anchorDay, "week")) % 2 === 1) date = date.add(7, "day");
  }
  for (; !date.isAfter(end, "day"); date = date.add(step, "day")) out.push(date.format("YYYY-MM-DD"));
  return out;
};

const chunk = <T>(items: T[], size: number) => {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size)
    result.push(items.slice(index, index + size));
  return result.length ? result : [[]];
};

const cell = (
  text: string,
  options: Record<string, unknown> = {}
): TableCell => ({ text, options });

const headerCell = (text: string): TableCell =>
  cell(text, {
    bold: true,
    color: colors.white,
    fill: { color: colors.maroon },
    margin: 0.07,
    valign: "mid",
  });

const bodyCell = (
  text: string,
  options: Record<string, unknown> = {}
): TableCell =>
  cell(text, {
    color: colors.ink,
    margin: 0.07,
    valign: "top",
    breakLine: false,
    ...options,
  });

// Summary tile icons: path data from Ant Design's filled icons (MIT), viewBox
// "64 64 896 896": check-circle, hourglass, schedule, close-circle, warning.
type MetricIcon = "completed" | "pipeline" | "meetings" | "notHeld" | "challenges";
const METRIC_ICON_PATHS: Record<MetricIcon, string> = {
  completed:
    "M512 64C264.6 64 64 264.6 64 512s200.6 448 448 448 448-200.6 448-448S759.4 64 512 64zm193.5 301.7l-210.6 292a31.8 31.8 0 01-51.7 0L318.5 484.9c-3.8-5.3 0-12.7 6.5-12.7h46.9c10.2 0 19.9 4.9 25.9 13.3l71.2 98.8 157.2-218c6-8.3 15.6-13.3 25.9-13.3H699c6.5 0 10.3 7.4 6.5 12.7z",
  pipeline:
    "M742 318V184h86c4.4 0 8-3.6 8-8v-56c0-4.4-3.6-8-8-8H196c-4.4 0-8 3.6-8 8v56c0 4.4 3.6 8 8 8h86v134c0 81.5 42.4 153.2 106.4 194-64 40.8-106.4 112.5-106.4 194v134h-86c-4.4 0-8 3.6-8 8v56c0 4.4 3.6 8 8 8h632c4.4 0 8-3.6 8-8v-56c0-4.4-3.6-8-8-8h-86V706c0-81.5-42.4-153.2-106.4-194 64-40.8 106.4-112.5 106.4-194z",
  meetings:
    "M928 224H768v-56c0-4.4-3.6-8-8-8h-56c-4.4 0-8 3.6-8 8v56H548v-56c0-4.4-3.6-8-8-8h-56c-4.4 0-8 3.6-8 8v56H328v-56c0-4.4-3.6-8-8-8h-56c-4.4 0-8 3.6-8 8v56H96c-17.7 0-32 14.3-32 32v576c0 17.7 14.3 32 32 32h832c17.7 0 32-14.3 32-32V256c0-17.7-14.3-32-32-32zM424 688c0 4.4-3.6 8-8 8H232c-4.4 0-8-3.6-8-8v-48c0-4.4 3.6-8 8-8h184c4.4 0 8 3.6 8 8v48zm0-136c0 4.4-3.6 8-8 8H232c-4.4 0-8-3.6-8-8v-48c0-4.4 3.6-8 8-8h184c4.4 0 8 3.6 8 8v48zm374.5-91.3l-165 228.7a15.9 15.9 0 01-25.8 0L493.5 531.2c-3.8-5.3 0-12.7 6.5-12.7h54.9c5.1 0 9.9 2.5 12.9 6.6l52.8 73.1 103.7-143.7c3-4.2 7.8-6.6 12.9-6.6H792c6.5.1 10.3 7.5 6.5 12.8z",
  notHeld:
    "M512 64c247.4 0 448 200.6 448 448S759.4 960 512 960 64 759.4 64 512 264.6 64 512 64zm127.98 274.82h-.04l-.08.06L512 466.75 384.14 338.88c-.04-.05-.06-.06-.08-.06a.12.12 0 00-.07 0c-.03 0-.05.01-.09.05l-45.02 45.02a.2.2 0 00-.05.09.12.12 0 000 .07v.02a.27.27 0 00.06.06L466.75 512 338.88 639.86c-.05.04-.06.06-.06.08a.12.12 0 000 .07c0 .03.01.05.05.09l45.02 45.02a.2.2 0 00.09.05.12.12 0 00.07 0c.02 0 .04-.01.08-.05L512 557.25l127.86 127.87c.04.04.06.05.08.05a.12.12 0 00.07 0c.03 0 .05-.01.09-.05l45.02-45.02a.2.2 0 00.05-.09.12.12 0 000-.07v-.02a.27.27 0 00-.05-.06L557.25 512l127.87-127.86c.04-.04.05-.06.05-.08a.12.12 0 000-.07c0-.03-.01-.05-.05-.09l-45.02-45.02a.2.2 0 00-.09-.05.12.12 0 00-.07 0z",
  challenges:
    "M955.7 856l-416-720c-6.2-10.7-16.9-16-27.7-16s-21.6 5.3-27.7 16l-416 720C56 877.4 71.4 904 96 904h832c24.6 0 40-26.6 27.7-48zM480 416c0-4.4 3.6-8 8-8h48c4.4 0 8 3.6 8 8v184c0 4.4-3.6 8-8 8h-48c-4.4 0-8-3.6-8-8V416zm32 352a48.01 48.01 0 010-96 48.01 48.01 0 010 96z",
};

/** Mix a hex colour with white; `amount` is how much of the colour remains. */
const tint = (hex: string, amount: number) => {
  const mix = (i: number) =>
    Math.round(parseInt(hex.slice(i, i + 2), 16) * amount + 255 * (1 - amount))
      .toString(16)
      .padStart(2, "0");
  return `#${mix(0)}${mix(2)}${mix(4)}`;
};

export async function generateFeatureGovernancePptx(
  records: FeatureGovernanceRecord[],
  names: {
    departments: Record<string, string>;
    branches: Record<string, string>;
  },
  savedMeetings: GovernanceMeeting[] = [],
  range?: FeatureGovernanceReportRange,
  schedules: GovernanceMeetingSchedule[] = []
) {
  const allMeetings = [
    ...savedMeetings,
    ...records.flatMap((record) =>
      (record.meetings || []).map(
        (meeting) =>
          ({
            ...meeting,
            relatedFeatureIds: [record.id],
            createdFeatureIds: [],
            createdBy: record.createdBy,
            createdByName: record.createdByName,
          } as GovernanceMeeting)
      )
    ),
  ];

  const rangeLabel = range?.label || "All time";
  const reportRecords = records.filter((record) =>
    inRange(firstAvailableDate(record), range)
  );
  const reportMeetings = allMeetings.filter((meeting) =>
    meetingInPeriod(meeting, (value) => inRange(value, range))
  );
  const held = reportMeetings
    .filter((meeting) => meeting.status === "held")
    .sort((a, b) => (a.meetingDate || "").localeCompare(b.meetingDate || ""));
  const notHeld = reportMeetings
    .filter((meeting) => meeting.status === "not-held")
    .sort((a, b) => (a.meetingDate || "").localeCompare(b.meetingDate || ""));
  const completed = reportRecords.filter(
    (record) => record.status === "released"
  );
  const pipeline = records.filter((record) => record.status !== "released");
  const inReportRange = (value?: string | null) => inRange(value, range);
  const challengeRows = allMeetings.flatMap((meeting) =>
    normalizeChallenges(meeting.challenges)
      .filter((challenge) =>
        challengeInPeriod(meeting, challenge, inReportRange)
      )
      .map((challenge) => ({
        challenge: challenge.text,
        meeting: meeting.title,
        owner: meeting.withName,
        due: meeting.dueDate,
        resolved: challenge.status === "resolved",
        resolution: challenge.resolution,
        resolvedAt: challenge.resolvedAt,
      }))
  );

  const scope = (record: FeatureGovernanceRecord) => {
    const unique = (values: string[]) => Array.from(new Set(values)).join(", ");
    const departments = record.audience.allDepartments
      ? "All departments"
      : unique(
          record.audience.departmentIds.map((id) => names.departments[id] || id)
        );
    const centres = record.audience.allBranches
      ? "All centres"
      : unique(record.audience.branchIds.map((id) => names.branches[id] || id));
    return (
      [departments, centres].filter(Boolean).join(" | ") || "Organisation-wide"
    );
  };

  // Recurring meeting checklists: every occurrence since the meeting started,
  // up to the end of the report period (or today). A session counts as held when
  // its occurrence was marked held or any meeting was held that day: the Monday
  // meeting rotates across departments and is often logged as a one-off.
  const todayIso = dayjs().format("YYYY-MM-DD");
  const checklistEnd =
    range?.endDate && range.endDate < todayIso ? range.endDate : todayIso;
  const checklists = schedules
    .filter((schedule) => schedule.active && schedule.startDate)
    .map((schedule) => {
      const sameTitle = (meeting: GovernanceMeeting) =>
        clean(meeting.title, "").toLowerCase() ===
        clean(schedule.title, "").toLowerCase();
      // Start where the meeting was first held under this title, if earlier.
      const firstHeld = allMeetings
        .filter(
          (meeting) =>
            meeting.status === "held" && sameTitle(meeting) && meeting.meetingDate
        )
        .map((meeting) => meeting.meetingDate as string)
        .sort()[0];
      const from =
        firstHeld && firstHeld < schedule.startDate ? firstHeld : schedule.startDate;
      const rows = scheduleDates(schedule, from, checklistEnd).map((date) => {
        const occurrence = allMeetings.find(
          (meeting) =>
            meeting.scheduleId === schedule.id &&
            (meeting.occurrenceDate || meeting.meetingDate) === date
        );
        const sameDay = allMeetings.filter(
          (meeting) =>
            meeting.status === "held" &&
            meeting.scheduleId !== schedule.id &&
            meeting.source !== "direct-challenge" &&
            meeting.meetingDate === date
        );
        const sessions = [
          ...(occurrence?.status === "held" ? [occurrence] : []),
          ...sameDay,
        ];
        const raised = sessions.reduce(
          (sum, meeting) => ({
            challenges: sum.challenges + normalizeChallenges(meeting.challenges).length,
            features: sum.features + (meeting.createdFeatureIds?.length || 0),
          }),
          { challenges: 0, features: 0 }
        );
        return {
          date,
          status: sessions.length
            ? ("held" as const)
            : occurrence?.status === "not-held"
            ? ("not-held" as const)
            : ("not-recorded" as const),
          withName: Array.from(
            new Set(sessions.map((meeting) => clean(meeting.withName, "")).filter(Boolean))
          ).join(", "),
          discussed: sessions
            .map((meeting) => clean(meeting.discussion, ""))
            .filter(Boolean)
            .join(" "),
          reason: occurrence?.notHeldReason,
          raised,
        };
      });
      return { schedule, rows };
    })
    .filter((checklist) => checklist.rows.length);

  const logos = await loadLepharoLogos().catch(() => ({ colour: null, white: null }));
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = LEPHARO_ORG.name;
  pptx.company = LEPHARO_ORG.name;
  pptx.subject = "Feature Delivery Report";
  pptx.title = "Feature Delivery Report";
  pptx.theme = {
    headFontFace: FONT,
    bodyFontFace: FONT,
  };

  const bar = (
    slide: PptxGenJS.Slide,
    x: number,
    y: number,
    w: number,
    h: number,
    color: string
  ) =>
    slide.addShape(pptx.ShapeType.rect, {
      x,
      y,
      w,
      h,
      fill: { color },
      line: { color, width: 0 },
    });

  const addLogo = (
    slide: PptxGenJS.Slide,
    kind: "colour" | "white",
    x: number,
    y: number,
    h: number
  ) => {
    const data = logos[kind];
    if (data)
      slide.addImage({ data: imgData(data), x, y, w: h * LEPHARO_LOGO_RATIO, h });
    else
      slide.addText(LEPHARO_ORG.name, {
        x,
        y,
        w: h * LEPHARO_LOGO_RATIO,
        h,
        fontFace: FONT,
        fontSize: h * 40,
        bold: true,
        color: kind === "white" ? colors.white : colors.maroon,
        margin: 0,
      });
  };

  // Content slide: white page, maroon + red edge, logo top right, kicker,
  // title, subtitle and the short red rule used across the Lepharo templates.
  const addChrome = (
    slide: PptxGenJS.Slide,
    title: string,
    subtitle?: string
  ) => {
    slide.background = { color: colors.white };
    bar(slide, 0, 0, 0.14, H, colors.maroon);
    bar(slide, 0.14, 0, 0.04, H, colors.accent);
    addLogo(slide, "colour", W - MX - 1.7, 0.38, 0.425);
    slide.addText("FEATURE DELIVERY REPORT", {
      x: MX + 0.3,
      y: 0.3,
      w: 8,
      h: 0.25,
      fontFace: FONT,
      fontSize: 9.5,
      bold: true,
      color: colors.red,
      charSpacing: 2,
      margin: 0,
    });
    slide.addText(sectionTitle[title] || title, {
      x: MX + 0.3,
      y: 0.55,
      w: 9.2,
      h: 0.48,
      fontFace: FONT,
      fontSize: 24,
      bold: true,
      color: colors.ink,
      valign: "middle",
      margin: 0,
      fit: "shrink",
    } as any);
    if (subtitle)
      slide.addText(subtitle, {
        x: MX + 0.3,
        y: 1.03,
        w: 9.2,
        h: 0.22,
        fontFace: FONT,
        fontSize: 10,
        color: colors.muted,
        margin: 0,
      });
    bar(slide, MX + 0.3, 1.3, 0.7, 0.05, colors.accent);
  };

  let sectionCount = 0;
  const addSectionDivider = (title: string, subtitle: string) => {
    const slide = pptx.addSlide();
    slide.background = { color: colors.maroon };
    bar(slide, W - 4.2, 0, 4.2, H, colors.maroonDeep);
    bar(slide, 0, H - 0.08, W, 0.08, colors.accent);
    addLogo(slide, "white", W - 3.55, 0.55, 0.7);
    slide.addText(String(++sectionCount).padStart(2, "0"), {
      x: MX + 0.15,
      y: 1.6,
      w: 3,
      h: 1.3,
      fontFace: FONT,
      fontSize: 80,
      bold: true,
      color: colors.accent,
      margin: 0,
    });
    slide.addText(sectionTitle[title] || title, {
      x: MX + 0.15,
      y: 3.0,
      w: 8,
      h: 1.0,
      fontFace: FONT,
      fontSize: 36,
      bold: true,
      color: colors.white,
      margin: 0,
      fit: "shrink",
    } as any);
    slide.addText(subtitle, {
      x: MX + 0.15,
      y: 4.05,
      w: 7.5,
      h: 0.6,
      fontFace: FONT,
      fontSize: 15,
      color: "F2C9CA",
      valign: "top",
      margin: 0,
    });
    addFooter(slide, slideNumber++, true);
  };

  const addFooter = (slide: PptxGenJS.Slide, index: number, dark = false) => {
    const tone = dark ? "E9B5B6" : colors.muted;
    bar(slide, MX, H - 0.5, W - MX * 2, 0.01, dark ? "9C3A3C" : colors.line);
    slide.addText(`${LEPHARO_ORG.name}  ·  Feature delivery report`, {
      x: MX,
      y: H - 0.42,
      w: 5,
      h: 0.25,
      fontFace: FONT,
      fontSize: 8.5,
      color: tone,
      margin: 0,
    });
    slide.addText(rangeLabel, {
      x: W / 2 - 2.5,
      y: H - 0.42,
      w: 5,
      h: 0.25,
      fontFace: FONT,
      fontSize: 8.5,
      color: tone,
      align: "center",
      margin: 0,
    });
    slide.addText(String(index).padStart(2, "0"), {
      x: W - MX - 0.6,
      y: H - 0.42,
      w: 0.6,
      h: 0.25,
      fontFace: FONT,
      fontSize: 8.5,
      bold: true,
      color: dark ? colors.white : colors.maroon,
      align: "right",
      margin: 0,
    });
  };

  const addTable = (
    slide: PptxGenJS.Slide,
    rows: TableCell[][],
    y: number,
    colW: number[],
    rowH: number[]
  ) => {
    slide.addTable(
      rows as any,
      {
        x: 0.9,
        y,
        w: 11.45,
        colW,
        rowH,
        fontFace: FONT,
        fontSize: 10.2,
        color: colors.ink,
        border: { type: "solid", color: colors.line, pt: 0.65 },
        autoFit: false,
        valign: "top",
        margin: 0.06,
      } as any
    );
  };

  const addEmpty = (slide: PptxGenJS.Slide, message: string) => {
    slide.addShape(pptx.ShapeType.rect, {
      x: 0.82,
      y: 1.65,
      w: 11.65,
      h: 1.1,
      line: { color: colors.line, width: 0.8 },
      fill: { color: colors.soft },
    });
    slide.addText(message, {
      x: 1.05,
      y: 2.02,
      w: 11.1,
      h: 0.22,
      fontSize: 12,
      bold: true,
      color: colors.muted,
      align: "center",
      margin: 0,
    });
  };

  // Tile icons: Ant Design filled icons (the set the app uses), drawn in the
  // tile's colour on a light tint of it and embedded as PNG.
  const iconPng = (icon: MetricIcon, color: string) => {
    try {
      const size = 192;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      const r = 40;
      ctx.fillStyle = tint(color, 0.13);
      ctx.beginPath();
      ctx.moveTo(r, 0);
      ctx.arcTo(size, 0, size, size, r);
      ctx.arcTo(size, size, 0, size, r);
      ctx.arcTo(0, size, 0, 0, r);
      ctx.arcTo(0, 0, size, 0, r);
      ctx.closePath();
      ctx.fill();
      // Icon paths use viewBox 64 64 896 896; draw them at 56% of the badge.
      const scale = (size * 0.56) / 896;
      ctx.translate(size * 0.22 - 64 * scale, size * 0.22 - 64 * scale);
      ctx.scale(scale, scale);
      ctx.fillStyle = `#${color}`;
      ctx.fill(new Path2D(METRIC_ICON_PATHS[icon]), "evenodd");
      return canvas.toDataURL("image/png");
    } catch {
      return null;
    }
  };

  const addMetric = (
    slide: PptxGenJS.Slide,
    x: number,
    y: number,
    w: number,
    label: string,
    value: string,
    accent: string,
    icon: MetricIcon
  ) => {
    const h = 1.25;
    slide.addShape(pptx.ShapeType.rect, {
      x,
      y,
      w,
      h,
      line: { color: colors.line, width: 0.8 },
      fill: { color: colors.white },
    });
    bar(slide, x, y, w, 0.06, accent);
    const png = iconPng(icon, accent);
    if (png) slide.addImage({ data: imgData(png), x: x + 0.22, y: y + 0.3, w: 0.62, h: 0.62 });
    slide.addText(value, {
      x: x + 1.0,
      y: y + 0.22,
      w: w - 1.15,
      h: 0.55,
      fontFace: FONT,
      fontSize: 28,
      bold: true,
      color: colors.ink,
      margin: 0,
      valign: "middle",
    });
    slide.addText(label, {
      x: x + 1.0,
      y: y + 0.78,
      w: w - 1.15,
      h: 0.25,
      fontFace: FONT,
      fontSize: 10,
      color: colors.muted,
      margin: 0,
    });
  };

  let slideNumber = 1;
  // Cover: maroon panel left with the title, white panel right with the logo.
  const cover = pptx.addSlide();
  cover.background = { color: colors.white };
  bar(cover, 0, 0, 8.4, H, colors.maroon);
  cover.addShape(pptx.ShapeType.rtTriangle, {
    x: 5.4,
    y: 3.2,
    w: 3.0,
    h: H - 3.2,
    flipH: true,
    fill: { color: colors.maroonDeep },
    line: { color: colors.maroonDeep, width: 0 },
  } as any);
  bar(cover, 8.4, 0, 0.08, H, colors.accent);
  addLogo(cover, "colour", 9.15, 3.15, 0.85);
  cover.addText(LEPHARO_ORG.tagline, {
    x: 9.15,
    y: 4.05,
    w: 3.6,
    h: 0.3,
    fontFace: FONT,
    fontSize: 10,
    italic: true,
    color: colors.muted,
    margin: 0,
  });
  cover.addText("SYSTEM GOVERNANCE", {
    x: 0.75,
    y: 1.55,
    w: 7.2,
    h: 0.35,
    fontFace: FONT,
    fontSize: 12,
    bold: true,
    color: "F2B8B9",
    charSpacing: 3,
    margin: 0,
  });
  cover.addText("Feature Delivery Report", {
    x: 0.75,
    y: 1.95,
    w: 7.2,
    h: 1.8,
    fontFace: FONT,
    fontSize: 40,
    bold: true,
    color: colors.white,
    valign: "top",
    margin: 0,
  });
  bar(cover, 0.75, 3.95, 0.9, 0.07, colors.accent);
  cover.addText(
    "Features delivered, work in the pipeline, governance meetings and delivery challenges.",
    {
      x: 0.75,
      y: 4.15,
      w: 6.6,
      h: 0.9,
      fontFace: FONT,
      fontSize: 15,
      color: "F5DADA",
      valign: "top",
      margin: 0,
    }
  );
  cover.addText(`${rangeLabel}   |   Generated ${dayjs().format("DD MMM YYYY")}`, {
    x: 0.75,
    y: H - 1.0,
    w: 7.2,
    h: 0.4,
    fontFace: FONT,
    fontSize: 11,
    color: colors.white,
    margin: 0,
  });
  slideNumber++;

  // Executive summary: the period's counts as tiles, then a short read of them.
  const summary = pptx.addSlide();
  addChrome(
    summary,
    "EXECUTIVE SUMMARY",
    "Management view of the selected reporting period"
  );
  const tiles: Array<[string, number, string, MetricIcon]> = [
    ["Completed", completed.length, colors.good, "completed"],
    ["In pipeline", pipeline.length, colors.warn, "pipeline"],
    ["Meetings held", held.length, colors.maroon, "meetings"],
    ...(notHeld.length
      ? [["Meetings not held", notHeld.length, colors.muted, "notHeld"] as [string, number, string, MetricIcon]]
      : []),
    ["Challenges", challengeRows.length, colors.alert, "challenges"],
  ];
  const gap = 0.25;
  const tileW = (W - (MX + 0.3) * 2 - gap * (tiles.length - 1)) / tiles.length;
  tiles.forEach(([label, value, accent, icon], index) =>
    addMetric(summary, MX + 0.3 + index * (tileW + gap), 1.65, tileW, label, String(value), accent, icon)
  );

  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const today = dayjs().format("YYYY-MM-DD");
  const atRisk = pipeline.filter((record) => record.status === "blocked").length;
  const inProgress = pipeline.filter((record) => record.status === "in-progress").length;
  const overdue = pipeline.filter((record) => record.dueDate && record.dueDate < today).length;
  const openChallenges = challengeRows.filter((row) => !row.resolved).length;
  const read: Array<[string, string]> = [
    [
      "Delivery",
      completed.length
        ? `${plural(completed.length, "feature")} completed: ${completed
            .slice(0, 3)
            .map((record) => trim(record.title, 48))
            .join("; ")}${completed.length > 3 ? `; and ${completed.length - 3} more` : ""}.`
        : "No features were completed in this period.",
    ],
    [
      "Pipeline",
      pipeline.length
        ? `${plural(pipeline.length, "active item")}: ${inProgress} in progress${
            atRisk ? `, ${atRisk} at risk` : ""
          }${overdue ? `, ${overdue} past the projected finish date` : ""}.`
        : "No active items in the pipeline.",
    ],
    [
      "Governance",
      held.length || notHeld.length
        ? `${plural(held.length, "meeting")} held${
            notHeld.length ? `, ${notHeld.length} not held (reasons in the meeting register)` : ""
          }.`
        : "No governance meetings were recorded for this period.",
    ],
    ...checklists.map(({ schedule, rows }): [string, string] => {
      const done = rows.filter((row) => row.status === "held").length;
      const missing = rows.filter((row) => row.status === "not-recorded").length;
      return [
        scheduleName(schedule),
        `${done} of ${rows.length} held since ${dayjs(rows[0].date).format("D MMM YYYY")}${
          missing ? `; ${missing} with no outcome recorded` : ""
        }.`,
      ];
    }),
    [
      "Risks",
      challengeRows.length
        ? `${plural(challengeRows.length, "challenge")} recorded: ${openChallenges} open, ${
            challengeRows.length - openChallenges
          } resolved.`
        : "No delivery challenges were recorded.",
    ],
  ];
  summary.addText(
    read.flatMap(([lead, text], index) => [
      { text: `${lead}  `, options: { bold: true, color: colors.maroon } },
      { text, options: { color: colors.ink, breakLine: index < read.length - 1 } },
    ]) as any,
    {
      x: MX + 0.3,
      y: 3.2,
      w: W - (MX + 0.3) * 2,
      h: 3.1,
      fontFace: FONT,
      fontSize: 13,
      valign: "top",
      paraSpaceAfter: 10,
      margin: 0,
    } as any
  );
  addFooter(summary, slideNumber++);

  addSectionDivider(
    "MEETING REGISTER",
    "Completed governance engagements and recorded outcomes"
  );

  // Recurring meeting checklist, one row per occurrence.
  checklists.forEach(({ schedule, rows }) => {
    const done = rows.filter((row) => row.status === "held").length;
    const pages = chunk(rows, 12);
    pages.forEach((items, pageIndex) => {
      const slide = pptx.addSlide();
      addChrome(
        slide,
        `${scheduleName(schedule)} checklist`,
        `${clean(schedule.title)} · ${frequencyLabel(schedule)} · ${done} of ${rows.length} held${
          pages.length > 1 ? ` | Page ${pageIndex + 1}` : ""
        }`
      );
      addTable(
        slide,
        [
          [
            headerCell("Date"),
            headerCell("Status"),
            headerCell("Met with"),
            headerCell("Discussed"),
            headerCell("Raised"),
          ],
          ...items.map((row) => {
            const raised = [
              row.raised.features ? plural(row.raised.features, "feature") : "",
              row.raised.challenges ? plural(row.raised.challenges, "challenge") : "",
            ]
              .filter(Boolean)
              .join(", ");
            return [
              bodyCell(dayjs(row.date).format("ddd D MMM YYYY"), { bold: true }),
              bodyCell(
                row.status === "held"
                  ? "✓ Held"
                  : row.status === "not-held"
                  ? "✗ Not held"
                  : "Not recorded",
                {
                  bold: true,
                  color:
                    row.status === "held"
                      ? colors.good
                      : row.status === "not-held"
                      ? colors.alert
                      : colors.warn,
                }
              ),
              bodyCell(row.status === "held" ? trim(row.withName, 44, "—") : "—"),
              bodyCell(
                row.status === "held"
                  ? trim(row.discussed, 95, "No outcome recorded")
                  : row.status === "not-held"
                  ? trim(row.reason, 95, "No reason recorded")
                  : "No outcome captured for this session."
              ),
              bodyCell(raised || "—"),
            ];
          }),
        ],
        1.5,
        [1.75, 1.35, 2.3, 4.6, 1.65],
        [0.4, ...items.map(() => 0.41)]
      );
      addFooter(slide, slideNumber++);
    });
  });

  chunk(held, 4).forEach((items, pageIndex) => {
    const slide = pptx.addSlide();
    addChrome(
      slide,
      "MEETING REGISTER",
      `${held.length} completed meeting${held.length === 1 ? "" : "s"}${
        held.length > 4 ? ` | Page ${pageIndex + 1}` : ""
      }`
    );
    if (!items.length)
      addEmpty(slide, "No meetings held during this reporting period.");
    else
      addTable(
        slide,
        [
          [
            headerCell("Date"),
            headerCell("Meeting"),
            headerCell("With"),
            headerCell("Outcome"),
            headerCell("Follow-up"),
          ],
          ...items.map((meeting) => [
            bodyCell(
              meeting.meetingDate
                ? dayjs(meeting.meetingDate).format("DD MMM YYYY")
                : "No date",
              { bold: true }
            ),
            bodyCell(trim(meeting.title, 68)),
            bodyCell(trim(meeting.withName, 40)),
            bodyCell(trim(meeting.discussion, 145, "No outcome recorded")),
            bodyCell(
              meeting.dueDate
                ? dayjs(meeting.dueDate).format("DD MMM YYYY")
                : "Not set"
            ),
          ]),
        ],
        1.48,
        [1.25, 2.55, 1.65, 4.6, 1.6],
        [0.48, ...items.map(() => 1.08)]
      );
    addFooter(slide, slideNumber++);
  });

  chunk(notHeld, 4).forEach((items, pageIndex) => {
    if (!items.length) return;
    const slide = pptx.addSlide();
    addChrome(
      slide,
      "MEETING REGISTER",
      `${notHeld.length} meeting${notHeld.length === 1 ? "" : "s"} not held${
        notHeld.length > 4 ? ` | Page ${pageIndex + 1}` : ""
      }`
    );
    addTable(
      slide,
      [
        [
          headerCell("Date"),
          headerCell("Meeting"),
          headerCell("With"),
          headerCell("Reason recorded"),
        ],
        ...items.map((meeting) => [
          bodyCell(
            meeting.meetingDate
              ? dayjs(meeting.meetingDate).format("DD MMM YYYY")
              : "No date",
            { bold: true }
          ),
          bodyCell(trim(meeting.title, 68)),
          bodyCell(trim(meeting.withName, 40)),
          bodyCell(trim(meeting.notHeldReason, 180, "No reason recorded")),
        ]),
      ],
      1.48,
      [1.25, 2.75, 1.75, 5.9],
      [0.48, ...items.map(() => 1.08)]
    );
    addFooter(slide, slideNumber++);
  });

  addSectionDivider(
    "COMPLETED DELIVERY",
    "Delivered system and program-specific improvements"
  );
  chunk(completed, 3).forEach((items, pageIndex) => {
    const slide = pptx.addSlide();
    addChrome(
      slide,
      "COMPLETED DELIVERY",
      `${completed.length} completed feature${
        completed.length === 1 ? "" : "s"
      }${completed.length > 3 ? ` | Page ${pageIndex + 1}` : ""}`
    );
    if (!items.length)
      addEmpty(
        slide,
        "No completed features recorded during this reporting period."
      );
    else
      addTable(
        slide,
        [
          [
            headerCell("Feature"),
            headerCell("Purpose"),
            headerCell("Audience"),
            headerCell("Scope"),
            headerCell("Completed at"),
          ],
          ...items.map((record) => [
            bodyCell(trim(record.title, 64), { bold: true }),
            bodyCell(trim(record.description, 170)),
            bodyCell(
              trim(
                roleList(record.audience.roles, record.audience.allDepartments),
                74
              )
            ),
            bodyCell(`${trim(scope(record), 86)}\n${programScope(record)}`),
            bodyCell(
              record.completedAt || record.dueDate
                ? dayjs(record.completedAt || record.dueDate).format(
                    "DD MMM YYYY"
                  )
                : "Not recorded"
            ),
          ]),
        ],
        1.48,
        [2.2, 3.75, 2.0, 2.3, 1.4],
        [0.48, ...items.map(() => 1.38)]
      );
    addFooter(slide, slideNumber++);
  });

  addSectionDivider(
    "PIPELINE REGISTER",
    "Active items tracked through to completion"
  );
  chunk(pipeline, 3).forEach((items, pageIndex) => {
    const slide = pptx.addSlide();
    addChrome(
      slide,
      "PIPELINE REGISTER",
      `${pipeline.length} active feature${pipeline.length === 1 ? "" : "s"}${
        pipeline.length > 3 ? ` | Page ${pageIndex + 1}` : ""
      }`
    );
    if (!items.length)
      addEmpty(slide, "No features currently in the delivery pipeline.");
    else
      addTable(
        slide,
        [
          [
            headerCell("Feature"),
            headerCell("Status"),
            headerCell("Progress"),
            headerCell("Projected finish"),
            headerCell("Audience / Scope"),
          ],
          ...items.map((record) => [
            bodyCell(
              `${trim(record.title, 70)}\n${trim(record.description, 130)}`,
              { bold: false }
            ),
            bodyCell(statusLabel[record.status] || record.status, {
              bold: true,
              color: record.status === "blocked" ? colors.alert : colors.maroon,
            }),
            bodyCell(`${record.progress || 0}%`, {
              bold: true,
              align: "center",
            }),
            bodyCell(
              record.dueDate
                ? dayjs(record.dueDate).format("DD MMM YYYY")
                : "Not scheduled"
            ),
            bodyCell(
              `${trim(
                roleList(record.audience.roles, record.audience.allDepartments),
                64
              )}\n${trim(scope(record), 64)}\n${programScope(record)}`
            ),
          ]),
        ],
        1.48,
        [3.55, 1.35, 1.0, 1.35, 4.4],
        [0.48, ...items.map(() => 1.38)]
      );
    addFooter(slide, slideNumber++);
  });

  addSectionDivider(
    "CHALLENGE REGISTER",
    "Delivery risks and follow-up accountability"
  );
  chunk(challengeRows, 4).forEach((items, pageIndex) => {
    const slide = pptx.addSlide();
    addChrome(
      slide,
      "CHALLENGE REGISTER",
      `${challengeRows.length} recorded challenge${
        challengeRows.length === 1 ? "" : "s"
      }${challengeRows.length > 4 ? ` | Page ${pageIndex + 1}` : ""}`
    );
    if (!items.length)
      addEmpty(
        slide,
        "No delivery challenges recorded during this reporting period."
      );
    else
      addTable(
        slide,
        [
          [
            headerCell("Challenge"),
            headerCell("Raised in"),
            headerCell("Status"),
            headerCell("Resolution"),
          ],
          ...items.map((item) => [
            bodyCell(trim(item.challenge, 120), { bold: true }),
            bodyCell(
              `${trim(item.meeting, 60)}
${trim(item.owner, 36, "")}`.trim()
            ),
            bodyCell(
              item.resolved
                ? `Resolved${
                    item.resolvedAt
                      ? `
${dayjs(item.resolvedAt).format("DD MMM YYYY")}`
                      : ""
                  }`
                : "In progress",
              {
                bold: true,
                color: item.resolved ? colors.good : colors.warn,
              }
            ),
            bodyCell(
              item.resolved
                ? trim(item.resolution, 190, "No resolution note recorded")
                : "Not yet resolved"
            ),
          ]),
        ],
        1.48,
        [3.7, 2.3, 1.45, 4.2],
        [0.48, ...items.map(() => 1.08)]
      );
    addFooter(slide, slideNumber++);
  });

  // Closing: what management should act on next (the counts are on the summary).
  // Next steps: the specific open items that need action, taken from the data.
  // Left out when there is nothing to act on.
  const fmt = (value?: string | null) => (value ? dayjs(value).format("D MMM YYYY") : "");
  const actions: Array<{ action: string; item: string; when: string }> = [
    ...pipeline
      .filter((record) => record.status === "blocked")
      .map((record) => ({
        action: "Unblock",
        item: `${trim(record.title, 70)} (${record.progress || 0}% done)`,
        when: record.dueDate ? `Due ${fmt(record.dueDate)}` : "No finish date set",
      })),
    ...pipeline
      .filter((record) => record.status !== "blocked" && record.dueDate && record.dueDate < today)
      .sort((a, b) => (a.dueDate || "").localeCompare(b.dueDate || ""))
      .map((record) => ({
        action: (record.progress || 0) >= 100 ? "Mark as completed" : "Finish or set a new date",
        item: `${trim(record.title, 70)} (${record.progress || 0}% done)`,
        when: `${dayjs(today).diff(dayjs(record.dueDate), "day")} days past ${fmt(record.dueDate)}`,
      })),
    ...challengeRows
      .filter((row) => !row.resolved)
      .map((row) => ({
        action: "Resolve challenge",
        item: `${trim(row.challenge, 80)} (raised in ${trim(row.meeting, 40)}${
          row.owner ? ` with ${trim(row.owner, 30)}` : ""
        })`,
        when: row.due ? `Due ${fmt(row.due)}` : "No date set",
      })),
    ...held
      .filter((meeting) => meeting.dueDate && meeting.dueDate >= today)
      .map((meeting) => ({
        action: "Follow up",
        item: `${trim(meeting.title, 60)} with ${trim(meeting.withName, 40)}`,
        when: `By ${fmt(meeting.dueDate)}`,
      })),
    ...checklists.flatMap(({ schedule, rows }) => {
      const missing = rows.filter((row) => row.status === "not-recorded");
      return missing.length
        ? [
            {
              action: "Record outcomes",
              item: `${scheduleName(schedule)}: ${missing
                .map((row) => dayjs(row.date).format("D MMM"))
                .join(", ")}`,
              when: `${plural(missing.length, "session")} not recorded`,
            },
          ]
        : [];
    }),
  ];
  const actionPages = chunk(actions, 8);
  if (actions.length)
    actionPages.forEach((items, pageIndex) => {
      const slide = pptx.addSlide();
      addChrome(
        slide,
        "NEXT STEPS",
        `${plural(actions.length, "open item")} needing action${
          actionPages.length > 1 ? ` | Page ${pageIndex + 1}` : ""
        }`
      );
      addTable(
        slide,
        [
          [headerCell("Action"), headerCell("Item"), headerCell("Timing")],
          ...items.map((row) => [
            bodyCell(row.action, { bold: true, color: colors.maroon }),
            bodyCell(row.item),
            bodyCell(row.when),
          ]),
        ],
        1.5,
        [2.4, 6.45, 2.8],
        [0.4, ...items.map(() => 0.56)]
      );
      addFooter(slide, slideNumber++);
    });

  // Thank-you slide, matching the closing slide of the Lepharo deck template.
  const thanks = pptx.addSlide();
  thanks.background = { color: colors.maroon };
  bar(thanks, W - 4.2, 0, 4.2, H, colors.maroonDeep);
  bar(thanks, 0, H - 0.08, W, 0.08, colors.accent);
  addLogo(thanks, "white", MX + 0.15, 1.5, 0.9);
  thanks.addText("Thank you", {
    x: MX + 0.15,
    y: 2.9,
    w: 8,
    h: 1.1,
    fontFace: FONT,
    fontSize: 44,
    bold: true,
    color: colors.white,
    margin: 0,
  });
  bar(thanks, MX + 0.15, 4.1, 0.9, 0.07, colors.accent);
  thanks.addText(`${LEPHARO_ORG.tagline}\n${LEPHARO_ORG.website}`, {
    x: MX + 0.15,
    y: 4.35,
    w: 8,
    h: 0.8,
    fontFace: FONT,
    fontSize: 15,
    color: "F2C9CA",
    valign: "top",
    margin: 0,
  });
  addFooter(thanks, slideNumber++, true);

  const blob = (await pptx.write({ outputType: "blob" })) as Blob;
  // e.g. "Feature Delivery Report - November 2026", "... - 23-29 November 2026",
  // or "... - All time to 27 Nov 2026" when the report has no date range.
  const period =
    range?.startDate && range?.endDate
      ? reportPeriodName(range.startDate, range.endDate)
      : `All time to ${dayjs().format("D MMM YYYY")}`;
  saveAs(blob, `Feature Delivery Report - ${period}.pptx`);
}
