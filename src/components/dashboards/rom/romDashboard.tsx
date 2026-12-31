import { applicationProgramId, isCurrentIncubatee } from "@/lib/applicationPopulation";
import { isQuantilytixDomain } from "@/utils/quantilytixAccess";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Row,
  Col,
  Table,
  Tag,
  Space,
  Button,
  Typography,
  Empty,
  Modal,
  DatePicker,
  Select,
  Input,
  Progress,
  Segmented,
  theme,
} from "antd";
import {
  TeamOutlined,
  ScheduleOutlined,
  ExclamationCircleOutlined,
  ReloadOutlined,
  WarningOutlined,
  FileDoneOutlined,
  FundProjectionScreenOutlined,
  LoadingOutlined,
} from "@ant-design/icons";
import {
  collection,
  DocumentData,
  query,
  QueryConstraint,
  QueryDocumentSnapshot,
  where,
} from "firebase/firestore";
import { db } from "@/firebase";
import { CacheMissError, readDocs, type ReadSource } from "@/lib/cachedThenFresh";
import dayjs, { Dayjs } from "dayjs";
import { useNavigate } from "react-router-dom";
import { useFullIdentity } from "@/hooks/useFullIdentity";
import { useDepartmentRoles } from "@/services/departmentRoles";

import { MotionCard } from "../metrics/Header";
import { MetricTile } from "../metrics/MetricTile";
import { useActiveProgramId } from "@/lib/useActiveProgramId";
import { Helmet } from "react-helmet";
import UpcomingAppointmentsCard from "@/components/modals/UpcomingAppointmentsCard";
import { useSMERiskRegisterData } from "@/routes/operations/reports/monitoring/SMERiskRegister/useSMERiskRegisterData";
import { rollupReportAssignments } from "@/utils/reportGroupAssignments";
import { useColorMode } from "@/contexts/ThemeContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useDashboardDateRange } from "@/lib/useDashboardDateRange";
import { resolveMovPosition, type MovStage } from "@/services/movPipeline";
import {
  indexPacksByMov,
  monthInRange,
  movCountMonth,
  packsWithMovs,
} from "@/services/movCounting";

const { Text } = Typography;
const { RangePicker } = DatePicker;

// Every field applicationProgramId() reads a programme from, in its order.
const APPLICATION_PROGRAM_FIELDS = ["programId", "programID", "program.id", "program"];

/**
 * The application docs the dashboard counts for one programme, without reading
 * every programme's applications. Per field applicationProgramId() falls back
 * to, it fetches values that start with the id (the id itself, or the id with
 * trailing whitespace) and values that start with ASCII whitespace (leading
 * whitespace), so the trimmed match the caller applies afterwards sees the same
 * documents a full read would give it. With no programme, or if a narrowed read
 * is refused, it reads the whole collection as before.
 *
 * `source` picks the device cache or the server (src/lib/cachedThenFresh.ts).
 */
async function loadApplicationDocs(programId: string | undefined, source: ReadSource) {
  const applicationsRef = collection(db, "applications");
  const readAll = async () => (await readDocs(applicationsRef, source)).docs;
  if (!programId) return readAll();

  // [from, before): from <= value < before.
  const ranges: Array<[string, string]> = [
    [programId, `${programId}\uffff`],
    ["\t", "!"],
  ];
  try {
    const snaps = await Promise.all(
      APPLICATION_PROGRAM_FIELDS.flatMap((field) =>
        ranges.map(([from, before]) =>
          readDocs(
            query(applicationsRef, where(field, ">=", from), where(field, "<", before)),
            source
          )
        )
      )
    );
    const byId = new Map<string, QueryDocumentSnapshot<DocumentData>>();
    snaps.forEach((snap) => snap.docs.forEach((d) => byId.set(d.id, d)));
    return Array.from(byId.values());
  } catch (error) {
    // Say so: a refused narrowed read (rules or index) would otherwise only show
    // up as the dashboard being slow again. A cache miss is expected; not logged.
    if (source === "server") {
      console.warn("[ROM dashboard] Narrowed applications read failed; reading all applications instead.", error);
    }
    return readAll();
  }
}

/**
 * Field label for the follow-up filter bar.
 *
 * Typography.Text renders an inline <span>, and every control it labels here is
 * inline-flex or inline-block. Left inline, the label and its 100%-wide control
 * sat on the same line, so each field overflowed its column and the row ran off
 * the edge of the modal. Making the label a block is what keeps the fields
 * inside their columns.
 */
const FilterLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Text strong style={{ display: "block", marginBottom: 6 }}>
    {children}
  </Text>
);

/**
 * Quick ranges offered inside the RangePicker dropdown.
 *
 * Built lazily on each render rather than as a module constant: dayjs() would
 * otherwise be frozen at import time, so "Last 7 days" would drift as the tab
 * stayed open overnight.
 */
const rangePresets = (): { label: string; value: [Dayjs, Dayjs] }[] => [
  {
    label: "Last 7 days",
    value: [dayjs().subtract(6, "day").startOf("day"), dayjs().endOf("day")],
  },
  {
    label: "Last 14 days",
    value: [dayjs().subtract(13, "day").startOf("day"), dayjs().endOf("day")],
  },
  {
    label: "Last 30 days",
    value: [dayjs().subtract(29, "day").startOf("day"), dayjs().endOf("day")],
  },
  {
    label: "This month",
    value: [dayjs().startOf("month"), dayjs().endOf("month")],
  },
  {
    label: "Last month",
    value: [
      dayjs().subtract(1, "month").startOf("month"),
      dayjs().subtract(1, "month").endOf("month"),
    ],
  },
  // Derived by hand: dayjs' quarter helpers need the quarterOfYear plugin,
  // which this app never registers, and startOf('quarter') fails silently
  // without it rather than throwing.
  {
    label: "This quarter",
    value: [
      dayjs()
        .month(Math.floor(dayjs().month() / 3) * 3)
        .startOf("month"),
      dayjs()
        .month(Math.floor(dayjs().month() / 3) * 3 + 2)
        .endOf("month"),
    ],
  },
  {
    label: "Year to date",
    value: [dayjs().startOf("year"), dayjs().endOf("day")],
  },
];

type Acceptance = "pending" | "accepted" | "declined";
type Completion = "pending" | "done" | "confirmed" | "rejected";
type RomHealthView = "delivery" | "compliance" | "oversight";

type RomHealthSection = {
  key: RomHealthView;
  label: string;
  title: string;
  total: number;
  totalLabel: string;
  healthyLabel: string;
  items: Array<{
    label: string;
    value: number;
    color: string;
  }>;
};

type ProgressShape = {
  percentage?: number;
  hoursLogged?: number;
  sessionsLogged?: number;
  documentsUploaded?: any[];
  updates?: any[];
};

type WorkflowState = {
  bucket: string;
  waitingOn: string;
  description: string;
  tagColor: string;
  chartColor: string;
  rank: number;
};

interface AppDoc {
  id: string;
  participantId?: string;
  beneficiaryName?: string;
  email?: string;
  stage?: string;
  applicationStatus?: string;
  complianceScore?: number;
  gapGroup?: "A" | "B" | "C";
  graduationStatus?: string;
}

interface ConsolidatedMovDoc {
  id: string;
  month?: string;
  status?: string;
  totalItems?: number;
  movIds?: string[];
  interventions?: any[];
  approvals?: Array<{ step?: string }>;
}

type AssignedInterventionRow = {
  id: string;

  beneficiaryName?: string;
  participantName?: string;
  businessName?: string;
  companyName?: string;
  smmeName?: string;
  participantId?: string;

  consultantName?: string;
  assigneeName?: string;
  consultantEmail?: string;
  assigneeEmail?: string;

  interventionTitle?: string;
  title?: string;
  subInterventionTitle?: string;
  subInterventionName?: string;
  subIntervention?: string;

  status?: string;
  assignmentStatus?: string;
  assigneeAcceptanceStatus?: string;
  participantAcceptanceStatus?: string;
  completionStatus?: string;

  assigneeCompletionStatus?: string;
  participantCompletionStatus?: string;
  beneficiaryCompletionStatus?: string;

  progress?: number | ProgressShape;
  computedProgress?: number;

  dueDate?: any;
  assignedAt?: any;
  createdAt?: any;
  updatedAt?: any;
  startDate?: any;
  completedAt?: any;

  declineReason?: string;
  rejection?: {
    reason?: string;
  };
  holdUpReason?: string;
  holdupReason?: string;
  delayReason?: string;
  blockerReason?: string;
  blockedReason?: string;

  departmentName?: string;
  departmentId?: string;
  programId?: string;

  groupId?: string;
  groupKey?: string;
  groupAssignmentId?: string;

  snapshot?: {
    beneficiaryName?: string;
    assigneeName?: string;
    interventionTitle?: string;
    departmentName?: string;
    selectedSubIntervention?: {
      subId?: string;
      title?: string;
    } | null;
  };
}

interface InterventionHoldUp {
  key: string;
  departmentId: string;
  department: string;
  intervention: string;
  sme: string;
  facilitator: string;
  waitingOn: string;
  reason: string;
  detail?: string;
  progress: number;
  assignedDate: number | null;
  dueDate: number | null;
  overdue: boolean;
  state: WorkflowState;
}

const norm = (value: any) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

const toTitle = (s: string) =>
  String(s || "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();

const toMillis = (value: any): number | null => {
  if (!value) return null;
  if (typeof value?.toDate === "function") return value.toDate().getTime();
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.getTime();
  const seconds = value?.seconds ?? value?._seconds;
  if (typeof seconds === "number") return seconds * 1000;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

const asDay = (value: any) => {
  const ms = toMillis(value);
  if (!ms) return null;
  return dayjs(ms);
};

const formatDate = (value: any) => {
  const d = asDay(value);
  return d && d.isValid() ? d.format("DD MMM YYYY") : "—";
};

const clampPercent = (value: any) => {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
};

const getProgressPercent = (row: AssignedInterventionRow) => {
  const computed = Number(row.computedProgress);
  if (Number.isFinite(computed)) return clampPercent(computed);

  if (typeof row.progress === "number") return clampPercent(row.progress);

  const progressPercentage = Number(
    (row.progress as ProgressShape | undefined)?.percentage
  );
  if (Number.isFinite(progressPercentage))
    return clampPercent(progressPercentage);

  return 0;
};

const progressTagColor = (percent: number) => {
  if (percent >= 100) return "green";
  if (percent > 0) return "blue";
  return "default";
};

const getBeneficiaryName = (row: AssignedInterventionRow) =>
  row.beneficiaryName ||
  row.participantName ||
  row.businessName ||
  row.companyName ||
  row.smmeName ||
  row.snapshot?.beneficiaryName ||
  row.participantId ||
  "Unknown SME";

const getFacilitatorName = (row: AssignedInterventionRow) =>
  row.consultantName ||
  row.assigneeName ||
  row.snapshot?.assigneeName ||
  row.consultantEmail ||
  row.assigneeEmail ||
  "Unassigned facilitator";

const getDepartmentName = (
  row: AssignedInterventionRow,
  nameOf: (departmentId?: string | null, fallback?: string) => string
) =>
  nameOf(
    row.departmentId,
    row.departmentName || row.snapshot?.departmentName || "Unassigned"
  );

const getInterventionTitle = (row: AssignedInterventionRow) =>
  row.subInterventionTitle ||
  row.subInterventionName ||
  row.subIntervention ||
  row.snapshot?.selectedSubIntervention?.title ||
  row.interventionTitle ||
  row.title ||
  row.snapshot?.interventionTitle ||
  "Untitled intervention";

const getSmeAcceptance = (row: AssignedInterventionRow): Acceptance => {
  const value = norm(
    row.participantAcceptanceStatus || row.participantAcceptanceStatus
  );

  if (value === "accepted" || value === "confirmed") return "accepted";
  if (value === "declined" || value === "rejected") return "declined";

  return "pending";
};

const getFacilitatorAcceptance = (row: AssignedInterventionRow): Acceptance => {
  const value = norm(
    row.assigneeAcceptanceStatus || row.assigneeAcceptanceStatus
  );

  if (value === "accepted" || value === "confirmed") return "accepted";
  if (value === "declined" || value === "rejected") return "declined";

  return "pending";
};

const getFacilitatorCompletion = (row: AssignedInterventionRow): Completion => {
  const direct = norm(
    row.assigneeCompletionStatus || row.assigneeCompletionStatus
  );
  const completionStatus = norm(row.completionStatus);

  if (direct === "done" || direct === "completed" || direct === "confirmed")
    return "done";
  if (direct === "rejected") return "rejected";

  if (
    completionStatus === "submitted" ||
    completionStatus === "done" ||
    completionStatus === "completed" ||
    completionStatus === "confirmed"
  ) {
    return "done";
  }

  return "pending";
};

const getSmeCompletion = (row: AssignedInterventionRow): Completion => {
  const direct = norm(
    row.participantCompletionStatus || row.beneficiaryCompletionStatus
  );
  const completionStatus = norm(row.completionStatus);

  if (direct === "confirmed" || direct === "accepted") return "confirmed";
  if (direct === "done" || direct === "completed") return "done";
  if (direct === "rejected" || direct === "declined") return "rejected";

  if (completionStatus === "confirmed" || completionStatus === "completed")
    return "confirmed";
  if (completionStatus === "rejected") return "rejected";

  return "pending";
};

const isFullyCompleted = (row: AssignedInterventionRow) => {
  const facilitatorDone = getFacilitatorCompletion(row);
  const smeDone = getSmeCompletion(row);

  return (
    facilitatorDone === "done" &&
    (smeDone === "confirmed" || smeDone === "done")
  );
};

const isCompletedLegacy = (row: AssignedInterventionRow) => {
  const status = norm(row.assignmentStatus);
  const completionStatus = norm(row.completionStatus);
  const participantCompletionStatus = norm(
    row.participantCompletionStatus || row.beneficiaryCompletionStatus
  );

  return (
    status === "completed" ||
    completionStatus === "confirmed" ||
    completionStatus === "completed" ||
    participantCompletionStatus === "confirmed" ||
    participantCompletionStatus === "done" ||
    participantCompletionStatus === "completed"
  );
};

const isCancelled = (row: AssignedInterventionRow) => {
  const status = norm(row.assignmentStatus);
  return status === "cancelled" || status === "canceled";
};

const isOverdueRecord = (row: AssignedInterventionRow) => {
  if (isCancelled(row) || isFullyCompleted(row) || isCompletedLegacy(row))
    return false;

  const due = asDay(row.dueDate);
  if (!due || !due.isValid()) return false;

  return due.isBefore(dayjs(), "day");
};

const getWorkflowState = (row: AssignedInterventionRow): WorkflowState => {
  const rawStatus = norm(row.assignmentStatus);
  const facilitatorAcceptance = getFacilitatorAcceptance(row);
  const smeAcceptance = getSmeAcceptance(row);
  const facilitatorCompletion = getFacilitatorCompletion(row);
  const smeCompletion = getSmeCompletion(row);

  if (isCancelled(row)) {
    return {
      bucket: "Cancelled",
      waitingOn: "No Action",
      description: "This assigned intervention was cancelled.",
      tagColor: "volcano",
      chartColor: "#f5222d",
      rank: 90,
    };
  }

  if (isFullyCompleted(row) || isCompletedLegacy(row)) {
    return {
      bucket: "Completed",
      waitingOn: "No Action",
      description: "Facilitator delivery and SME confirmation are complete.",
      tagColor: "green",
      chartColor: "#52c41a",
      rank: 80,
    };
  }

  if (facilitatorAcceptance === "declined") {
    return {
      bucket: "Facilitator Declined",
      waitingOn: "Reassignment",
      description:
        "The facilitator declined this intervention. It needs reassignment or administrator action.",
      tagColor: "red",
      chartColor: "#ff4d4f",
      rank: 15,
    };
  }

  if (facilitatorCompletion === "rejected") {
    return {
      bucket: "Delivery Rejected",
      waitingOn: "Facilitator Correction",
      description:
        "The facilitator delivery update was rejected and needs correction.",
      tagColor: "red",
      chartColor: "#cf1322",
      rank: 55,
    };
  }

  if (smeCompletion === "rejected") {
    return {
      bucket: "SME Rejected Completion",
      waitingOn: "Facilitator Correction",
      description:
        "The SME rejected the completion confirmation. The facilitator must correct or update the delivery.",
      tagColor: "red",
      chartColor: "#d4380d",
      rank: 60,
    };
  }

  if (smeAcceptance === "declined") {
    return {
      bucket: "SME Declined",
      waitingOn: "SME Follow-up",
      description: "The SME declined the intervention.",
      tagColor: "red",
      chartColor: "#ff7875",
      rank: 25,
    };
  }

  if (smeAcceptance === "pending") {
    return {
      bucket: "Awaiting SME Acceptance",
      waitingOn: "SME Acceptance",
      description: "The SME has not accepted the intervention yet.",
      tagColor: "orange",
      chartColor: "#fa8c16",
      rank: 20,
    };
  }

  if (facilitatorCompletion === "pending") {
    return {
      bucket: "In Delivery",
      waitingOn: "Facilitator Delivery",
      description: "The facilitator must deliver or update progress.",
      tagColor: "geekblue",
      chartColor: "#2f54eb",
      rank: 40,
    };
  }

  if (facilitatorCompletion === "done" && smeCompletion === "pending") {
    return {
      bucket: "Awaiting SME Confirmation",
      waitingOn: "SME Completion Confirm",
      description:
        "The facilitator marked delivery as done. The SME must confirm completion.",
      tagColor: "purple",
      chartColor: "#722ed1",
      rank: 50,
    };
  }

  return {
    bucket: toTitle(rawStatus || "Active"),
    waitingOn: "Review",
    description:
      "This intervention has a status that does not match the standard workflow rules.",
    tagColor: "blue",
    chartColor: "#1677ff",
    rank: 70,
  };
};

const getKnownBlockerDetail = (row: AssignedInterventionRow) =>
  row.holdUpReason ||
  row.holdupReason ||
  row.delayReason ||
  row.blockerReason ||
  row.blockedReason ||
  (row as any).participantDeclineReason ||
  (row as any).participantCompletionRejectionReason ||
  row.declineReason ||
  row.rejection?.reason ||
  "";

const needsFollowUp = (row: AssignedInterventionRow) => {
  if (isOverdueRecord(row)) return true;

  return [
    "Reassignment",
    "Facilitator Correction",
    "SME Follow-up",
    "SME Acceptance",
    "SME Completion Confirm",
    "Review",
  ].includes(getWorkflowState(row).waitingOn);
};

const matchesDepartmentScope = (
  row: AssignedInterventionRow,
  scope?: { departmentId: string }
) => {
  if (!scope) return true;
  return String(row.departmentId || "").trim() === scope.departmentId;
};

const getAssignmentRollupStatus = (row: AssignedInterventionRow) => {
  if (isFullyCompleted(row) || isCompletedLegacy(row))
    return "completed" as const;
  if (isCancelled(row)) return "declined" as const;
  if (getProgressPercent(row) > 0) return "in-progress" as const;
  return "assigned" as const;
};

/**
 * The MOV workflow's stages, from HOD approval to M&E validation. Each MOV is
 * placed with the shared resolveMovPosition, so these match the MOV workspace
 * and the Intervention Tower. M&E validation also makes the invoice redeemable
 * in the same step, so the two are one stage here.
 */
const MOV_WORKFLOW_STAGES: Array<{
  name: string;
  color: string;
  stages: MovStage[];
}> = [
  { name: "HOD approved, not submitted to CC yet", color: "#f79009", stages: ["hod_approved"] },
  { name: "Awaiting CC validation", color: "#1677ff", stages: ["in_pack"] },
  { name: "CC validated, awaiting M&E validation", color: "#722ed1", stages: ["cc_confirmed"] },
  { name: "Validated by M&E", color: "#0e9384", stages: ["me_validated", "invoice_redeemable"] },
];

const ROMDashboard: React.FC = () => {
  const { isDark } = useColorMode();
  const { token } = theme.useToken();
  const isMobile = useIsMobile();
  const [applications, setApplications] = useState<AppDoc[]>([]);
  const [movPacks, setMovPacks] = useState<ConsolidatedMovDoc[]>([]);
  const [movDocs, setMovDocs] = useState<any[]>([]);
  // The top bar's reporting window: the MOV workflow follows it, like the rest of the page.
  const { range: dashboardRange, label: dashboardRangeLabel } = useDashboardDateRange();
  const [assignedInterventions, setAssignedInterventions] = useState<
    AssignedInterventionRow[]
  >([]);
  const [loading, setLoading] = useState(true);
  // True while saved (cached) figures are on screen and the server read is running.
  const [refreshing, setRefreshing] = useState(false);
  const [holdUpModalOpen, setHoldUpModalOpen] = useState(false);
  const [assignedDateRange, setAssignedDateRange] = useState<
    [Dayjs | null, Dayjs | null] | null
  >(null);
  const [dueDateRange, setDueDateRange] = useState<
    [Dayjs | null, Dayjs | null] | null
  >(null);
  const [holdUpDepartment, setHoldUpDepartment] = useState<string>("all");
  const [smeSearch, setSmeSearch] = useState("");
  const [romHealthView, setRomHealthView] = useState<RomHealthView>("delivery");

  const navigate = useNavigate();
  const { user } = useFullIdentity();
  const { nameOf } = useDepartmentRoles();
  const { activeProgramId, isAllPrograms } = useActiveProgramId();
  // This dashboard shows the register's rows, not its SME communication panels.
  const {
    loading: riskLoading,
    rows: riskRows,
    departments,
    isDepartmentScopedView,
    scopedDepartment,
  } = useSMERiskRegisterData(activeProgramId, { includeCommunications: false });
  const loadTokenRef = useRef(0);

  const resetDashboardData = () => {
    setApplications([]);
    setMovPacks([]);
    setMovDocs([]);
    setAssignedInterventions([]);
  };

  /**
   * One pass of the dashboard's load, from the device cache or the server
   * (src/lib/cachedThenFresh.ts). Same queries, same processing. Puts its data
   * on screen only if this load is still the current one and `beforeApply`
   * (called synchronously, right before) agrees. Throws when the read fails, or
   * when the cache has nothing usable. Read-only: no writes or notifications.
   */
  const fetchData = async (
    programId: string | undefined,
    loadToken: number,
    source: ReadSource,
    beforeApply: () => boolean
  ): Promise<void> => {
    const scopedQuery = (collectionName: string) => {
      const constraints: QueryConstraint[] = [];

      if (programId) {
        constraints.push(where("programId", "==", programId));
      }

      return query(collection(db, collectionName), ...constraints);
    };

    const [appDocs, movSnap, movDocSnap, interventionsSnap] = await Promise.all([
      loadApplicationDocs(programId, source),
      readDocs(scopedQuery("consolidatedMOVs"), source),
      // The individual MOVs: the workflow counts these, not the packs.
      readDocs(scopedQuery("movDocuments"), source),
      // Nothing cached for the programme's interventions: wait for the server.
      readDocs(scopedQuery("assignedInterventions"), source, { emptyIsMiss: true }),
    ]);

    // Same for applications: an empty cached answer is not an answer.
    if (source === "cache" && appDocs.length === 0) throw new CacheMissError("applications");
    if (loadTokenRef.current !== loadToken || !beforeApply()) return;

    {
      const apps = appDocs.map((d) => {
        const data = d.data() as any;
        return {
          id: d.id,
          ...data,
          gapGroup: (data.gapGroup || "N/A") as "A" | "B" | "C",
          complianceScore: data.complianceScore ?? null,
        };
      }) as AppDoc[];

      setApplications(apps.filter(app => !programId || applicationProgramId(app) === programId));
      setMovPacks(
        movSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ConsolidatedMovDoc, "id">),
        }))
      );
      setMovDocs(movDocSnap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
      setAssignedInterventions(
        interventionsSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AssignedInterventionRow, "id">),
        }))
      );
    }
  };

  useEffect(() => {
    // Show saved data first, then refresh. Both passes start together; the
    // cache pass renders only if it beats the server, which always replaces it.
    const loadToken = ++loadTokenRef.current;
    const isCurrent = () => loadTokenRef.current === loadToken;
    let serverSettled = false;
    let shownFromCache = false;

    setLoading(true);
    setRefreshing(false);
    resetDashboardData();

    // The flags below are set in the same tick the data is applied, so a cache
    // pass can never land on top of the server's answer.
    fetchData(activeProgramId, loadToken, "cache", () => {
      if (serverSettled) return false;
      shownFromCache = true;
      setLoading(false);
      setRefreshing(true);
      return true;
    }).catch(() => {
      // Nothing usable on the device: wait for the server, as before.
    });

    fetchData(activeProgramId, loadToken, "server", () => {
      serverSettled = true;
      return true;
    })
      .catch((error) => {
        serverSettled = true;
        if (!isCurrent()) return;
        console.error("Failed to load ROM dashboard data:", error);
        // Cached figures can be incomplete; with no server answer to confirm
        // them, fall back to what a failed load showed before: nothing.
        if (shownFromCache) resetDashboardData();
      })
      .finally(() => {
        if (isCurrent()) {
          setLoading(false);
          setRefreshing(false);
        }
      });
  }, [activeProgramId, isAllPrograms]);

  const acceptedApplications = useMemo(
    // Exited SMEs are kept but not counted (smePopulationLogic.ts).
    () => applications.filter(app =>
      isCurrentIncubatee(app) &&
      (!isQuantilytixDomain(app.email) || isQuantilytixDomain(user?.email))
    ),
    [applications, user?.email]
  );
  const totalParticipants = acceptedApplications.length;
  const groupCounts = useMemo(() => {
    const counts: Record<"A" | "B" | "C", number> = { A: 0, B: 0, C: 0 };
    acceptedApplications.forEach((app) => {
      if (app.gapGroup && counts[app.gapGroup] !== undefined) {
        counts[app.gapGroup] += 1;
      }
    });
    return counts;
  }, [acceptedApplications]);

  const groupTotal = groupCounts.A + groupCounts.B + groupCounts.C;
  const groupData = [
    { name: "Group A", y: groupCounts.A, color: "#ff4d4f" },
    { name: "Group B", y: groupCounts.B, color: "#faad14" },
    { name: "Group C", y: groupCounts.C, color: "#52c41a" },
  ].filter((point) => point.y > 0);

  // Individual MOVs in the top bar's window: each counts in its pack's month,
  // or its due month while not submitted to the CC yet (src/services/movCounting.ts).
  const movWorkflow = useMemo(() => {
    const packByMov = indexPacksByMov(movPacks);
    const counts = new Map<MovStage, number>();
    const packsInView = new Set<string>();
    let inPacks = 0;
    const seen = new Set<string>();

    const place = (mov: any) => {
      const id = String(mov?.id || "");
      if (!id || seen.has(id)) return;
      seen.add(id);
      const pack = packByMov.get(id);
      if (!monthInRange(movCountMonth(mov, pack), dashboardRange)) return;
      const position = resolveMovPosition(mov, pack);
      counts.set(position.stage, (counts.get(position.stage) || 0) + 1);
      if (pack && MOV_WORKFLOW_STAGES.some((s) => s.stages.includes(position.stage))) {
        packsInView.add(pack.id);
        inPacks += 1;
      }
    };

    movDocs.forEach(place);
    // A MOV whose record is gone still counts from its pack's snapshot.
    movPacks.forEach((pack) =>
      (pack.interventions || []).forEach((item: any) =>
        place({ ...item, status: item?.status || "approved" })
      )
    );

    const stages = MOV_WORKFLOW_STAGES.map((stage) => ({
      name: stage.name,
      color: stage.color,
      y: stage.stages.reduce((sum, key) => sum + (counts.get(key) || 0), 0),
    }));
    return {
      stages,
      total: stages.reduce((sum, point) => sum + point.y, 0),
      packs: packsInView.size,
      inPacks,
    };
  }, [movDocs, movPacks, dashboardRange]);

  const movStageData = movWorkflow.stages;
  const movTotal = movWorkflow.total;

  const myDepartmentScope = useMemo(() => {
    const departmentId = String(user?.departmentId || "").trim();
    return departmentId ? { departmentId } : undefined;
  }, [user?.departmentId]);

  const allActiveInterventionRows = useMemo(
    () =>
      assignedInterventions.filter(
        (row) =>
          !isCancelled(row) && !isFullyCompleted(row) && !isCompletedLegacy(row)
      ),
    [assignedInterventions]
  );

  const myActiveInterventionRows = useMemo(
    () =>
      myDepartmentScope
        ? allActiveInterventionRows.filter((row) =>
            matchesDepartmentScope(row, myDepartmentScope)
          )
        : [],
    [allActiveInterventionRows, myDepartmentScope]
  );

  const allActiveInterventionsCount = useMemo(
    () =>
      rollupReportAssignments(
        allActiveInterventionRows,
        getAssignmentRollupStatus
      ).length,
    [allActiveInterventionRows]
  );

  const myActiveInterventionsCount = useMemo(
    () =>
      rollupReportAssignments(
        myActiveInterventionRows,
        getAssignmentRollupStatus
      ).length,
    [myActiveInterventionRows]
  );

  const visibleAssignedInterventions = useMemo(
    () =>
      assignedInterventions.filter((row) =>
        matchesDepartmentScope(
          row,
          isDepartmentScopedView ? scopedDepartment : undefined
        )
      ),
    [assignedInterventions, isDepartmentScopedView, scopedDepartment]
  );

  const activeInterventionRows = useMemo(
    () =>
      visibleAssignedInterventions.filter(
        (row) =>
          !isCancelled(row) && !isFullyCompleted(row) && !isCompletedLegacy(row)
      ),
    [visibleAssignedInterventions]
  );

  const interventionHoldUps = useMemo<InterventionHoldUp[]>(() => {
    return visibleAssignedInterventions
      .filter(needsFollowUp)
      .map((row) => {
        const state = getWorkflowState(row);
        const dueDate = toMillis(row.dueDate);

        return {
          key: row.id,
          departmentId: String(row.departmentId || ""),
          department: getDepartmentName(row, nameOf),
          intervention: getInterventionTitle(row),
          sme: getBeneficiaryName(row),
          facilitator: getFacilitatorName(row),
          waitingOn: state.waitingOn,
          reason: state.description,
          detail: getKnownBlockerDetail(row),
          progress: getProgressPercent(row),
          assignedDate: toMillis(
            row.assignedAt || row.createdAt || row.startDate
          ),
          dueDate,
          overdue: isOverdueRecord(row),
          state,
        };
      })
      .sort((a, b) => {
        if (a.state.rank !== b.state.rank) return a.state.rank - b.state.rank;
        if (Number(b.overdue) !== Number(a.overdue))
          return Number(b.overdue) - Number(a.overdue);
        return (
          (a.dueDate || Number.MAX_SAFE_INTEGER) -
          (b.dueDate || Number.MAX_SAFE_INTEGER)
        );
      });
  }, [visibleAssignedInterventions, nameOf]);

  const needsFollowUpCount = useMemo(() => {
    const rowsById = new Map(
      activeInterventionRows.map((row) => [row.id, row])
    );
    const sourceRows = interventionHoldUps
      .map((item) => rowsById.get(item.key))
      .filter(Boolean) as AssignedInterventionRow[];

    return rollupReportAssignments(sourceRows, getAssignmentRollupStatus)
      .length;
  }, [activeInterventionRows, interventionHoldUps]);

  const criticalSmesCount = useMemo(
    () => riskRows.filter((row) => row.riskLevel === "Critical").length,
    [riskRows]
  );
  const deliveryHealth = useMemo(() => {
    const rollups = rollupReportAssignments(
      activeInterventionRows,
      getAssignmentRollupStatus
    );
    const today = dayjs().startOf("day");
    const dueSoonCutoff = today.add(7, "day").endOf("day");
    const overdue = rollups.filter((rollup) =>
      rollup.members.some(isOverdueRecord)
    ).length;
    const dueSoon = rollups.filter(
      (rollup) =>
        !rollup.members.some(isOverdueRecord) &&
        rollup.members.some((member) => {
          const dueDate = asDay(member.dueDate);
          return (
            !!dueDate &&
            !dueDate.isBefore(today, "day") &&
            !dueDate.isAfter(dueSoonCutoff, "day")
          );
        })
    ).length;

    return {
      total: rollups.length,
      onTrack: Math.max(rollups.length - overdue - dueSoon, 0),
      dueSoon,
      overdue,
    };
  }, [activeInterventionRows]);

  const complianceHealth = useMemo(() => {
    const complete = riskRows.filter(
      (row) =>
        row.docsTotal > 0 &&
        row.docsCompleted >= row.docsTotal &&
        row.docsPending === 0 &&
        row.docsQueried === 0 &&
        row.docsRejected === 0
    ).length;
    const actionRequired = riskRows.filter(
      (row) => row.docsMissing + row.docsExpired + row.docsQueried + row.docsRejected > 0
    ).length;

    return {
      total: riskRows.length,
      complete,
      pending: Math.max(riskRows.length - complete - actionRequired, 0),
      actionRequired,
    };
  }, [riskRows]);

  const smeOversightHealth = useMemo(
    () => ({
      total: riskRows.length,
      fullyCovered: riskRows.filter(
        (row) =>
          row.expectedDepartmentsCount > 0 && row.missingDepartmentsCount === 0
      ).length,
      serviceGaps: riskRows.filter((row) => row.missingDepartmentsCount > 0)
        .length,
      elevatedRisk: riskRows.filter(
        (row) => row.riskLevel === "High" || row.riskLevel === "Critical"
      ).length,
    }),
    [riskRows]
  );
  const romHealthSections = useMemo<RomHealthSection[]>(
    () => [
      {
        key: "delivery",
        label: "Delivery",
        title: "Intervention Delivery",
        total: deliveryHealth.total,
        totalLabel: "interventions",
        healthyLabel: "on track",
        items: [
          {
            label: "On track",
            value: deliveryHealth.onTrack,
            color: "#52c41a",
          },
          {
            label: "Due in 7 days",
            value: deliveryHealth.dueSoon,
            color: "#faad14",
          },
          { label: "Overdue", value: deliveryHealth.overdue, color: "#ff4d4f" },
        ],
      },
      {
        key: "compliance",
        label: "Compliance",
        title: "Documents & Compliance",
        total: complianceHealth.total,
        totalLabel: "SMEs",
        healthyLabel: "complete",
        items: [
          {
            label: "Complete",
            value: complianceHealth.complete,
            color: "#52c41a",
          },
          {
            label: "Pending / not assessed",
            value: complianceHealth.pending,
            color: "#1677ff",
          },
          {
            label: "Action required",
            value: complianceHealth.actionRequired,
            color: "#ff4d4f",
          },
        ],
      },
      {
        key: "oversight",
        label: "SME Oversight",
        title: "SME Oversight",
        total: smeOversightHealth.total,
        totalLabel: "SMEs",
        healthyLabel: "fully covered",
        items: [
          {
            label: "Fully covered",
            value: smeOversightHealth.fullyCovered,
            color: "#52c41a",
          },
          {
            label: "Service gaps",
            value: smeOversightHealth.serviceGaps,
            color: "#fa8c16",
          },
          {
            label: "High / critical risk",
            value: smeOversightHealth.elevatedRisk,
            color: "#cf1322",
          },
        ],
      },
    ],
    [deliveryHealth, complianceHealth, smeOversightHealth]
  );
  const selectedRomHealth =
    romHealthSections.find((section) => section.key === romHealthView) ||
    romHealthSections[0];
  const selectedRomHealthScore = selectedRomHealth.total
    ? Math.round(
        (selectedRomHealth.items[0].value / selectedRomHealth.total) * 100
      )
    : 0;
  const metricsLoading = loading || riskLoading;
  // Accepted SMEs and Active Interventions use none of the risk register's
  // data, so they need not wait for it once this page's own figures are in.
  const ownMetricsLoading = loading;
  const appointmentDepartmentScopeIds = useMemo(
    () =>
      departments
        .map((department) => String(department.id || "").trim())
        .filter(Boolean),
    [departments]
  );

  const departmentOptions = useMemo(
    () =>
      Array.from(
        new Map(
          interventionHoldUps.map((row) => [row.departmentId, row.department])
        )
      )
        .sort((a, b) => a[1].localeCompare(b[1]))
        .map(([departmentId, department]) => ({ label: department, value: departmentId })),
    [interventionHoldUps]
  );

  const filteredInterventionHoldUps = useMemo(() => {
    const search = norm(smeSearch);

    return interventionHoldUps.filter((row) => {
      const assigned = row.assignedDate ? dayjs(row.assignedDate) : null;
      const due = row.dueDate ? dayjs(row.dueDate) : null;
      const matchesAssignedRange =
        !assignedDateRange ||
        (!!assigned &&
          (!assignedDateRange[0] ||
            !assigned.isBefore(assignedDateRange[0], "day")) &&
          (!assignedDateRange[1] ||
            !assigned.isAfter(assignedDateRange[1], "day")));
      const matchesDueRange =
        !dueDateRange ||
        (!!due &&
          (!dueDateRange[0] || !due.isBefore(dueDateRange[0], "day")) &&
          (!dueDateRange[1] || !due.isAfter(dueDateRange[1], "day")));

      return (
        matchesAssignedRange &&
        matchesDueRange &&
        (holdUpDepartment === "all" || row.departmentId === holdUpDepartment) &&
        (!search || norm(row.sme).includes(search))
      );
    });
  }, [
    assignedDateRange,
    dueDateRange,
    holdUpDepartment,
    interventionHoldUps,
    smeSearch,
  ]);

  const clearHoldUpFilters = () => {
    setAssignedDateRange(null);
    setDueDateRange(null);
    setHoldUpDepartment("all");
    setSmeSearch("");
  };

  const holdUpColumns = [
    {
      title: "Intervention",
      dataIndex: "intervention",
      key: "intervention",
      render: (_: string, row: InterventionHoldUp) => (
        <Space direction="vertical" size={4}>
          <Text strong>{row.intervention}</Text>
          <Tag
            color="blue"
            style={{ width: "fit-content", marginInlineEnd: 0 }}
          >
            {row.department}
          </Tag>
        </Space>
      ),
    },
    {
      title: "SME & Facilitator",
      dataIndex: "sme",
      key: "smeFacilitator",
      width: 230,
      render: (_: string, row: InterventionHoldUp) => (
        <Space direction="vertical" size={2}>
          <Text strong>{row.sme}</Text>
          <Text type="secondary">{row.facilitator}</Text>
        </Space>
      ),
    },
    {
      title: "Assigned",
      dataIndex: "assignedDate",
      key: "assignedDate",
      width: 135,
      render: (value: number | null) => formatDate(value),
    },
    {
      title: "Reason",
      dataIndex: "reason",
      key: "reason",
      render: (_: string, row: InterventionHoldUp) => (
        <Space direction="vertical" size={2}>
          <Space>
            {row.overdue && (
              <ExclamationCircleOutlined style={{ color: "#cf1322" }} />
            )}
            <Text type={row.overdue ? "danger" : undefined}>{row.reason}</Text>
          </Space>
          {row.detail ? <Text type="secondary">Note: {row.detail}</Text> : null}
        </Space>
      ),
    },
    {
      title: "Progress",
      dataIndex: "progress",
      key: "progress",
      width: 100,
      render: (progress: number) => (
        <Tag
          color={progressTagColor(progress)}
          style={{ minWidth: 52, textAlign: "center" }}
        >
          {progress}%
        </Tag>
      ),
    },
    {
      title: "Due Date",
      dataIndex: "dueDate",
      key: "dueDate",
      width: 135,
      render: (_: number | null, row: InterventionHoldUp) => (
        <Space direction="vertical" size={2}>
          <Text style={{ color: row.overdue ? "#ff4d4f" : undefined }}>
            {formatDate(row.dueDate)}
          </Text>
          {row.overdue ? <Tag color="red">Overdue</Tag> : null}
        </Space>
      ),
    },
  ];

  return (
    <div style={{ padding: "5px 24px" }}>
      <Helmet>
        <title>ROM Dashboard | Smart Incubation</title>
      </Helmet>

      {/* Phones: two tiles (Needs Follow Up, Critical SMEs), compact, no
          subtitles, like every page. */}
      <Row gutter={isMobile ? [12, 12] : [16, 16]}>
        {!isMobile && (<>
        <Col xs={24} sm={12} md={6}>
          <MetricTile
            icon={<TeamOutlined style={{ fontSize: 18 }} />}
            tone='info'
            title="Current SMEs"
            value={totalParticipants}
            subtitle="Accepted, not exited · matches SME Overview"
            loading={ownMetricsLoading}
          />
        </Col>

        <Col xs={24} sm={12} md={6}>
          <MetricTile
            icon={
              <ScheduleOutlined style={{ fontSize: 18 }} />
            }
            tone='accent'
            title="Active Interventions"
            value={
              <Space size={6}>
                <span>{allActiveInterventionsCount}</span>
                <Text type="secondary">|</Text>
                <span>
                  {myDepartmentScope ? myActiveInterventionsCount : "—"}
                </span>
              </Space>
            }
            subtitle="All Departments | My Department"
            loading={ownMetricsLoading}
          />
        </Col>
        </>)}

        <Col xs={12} sm={12} md={6}>
          <MetricTile
            compact={isMobile}
            mobileTitle="Follow up"
            wrapperStyle={{ height: '100%' }}
            icon={
              <ExclamationCircleOutlined
                style={{ fontSize: 18 }}
              />
            }
            tone='warning'
            title="Needs Follow Up"
            value={needsFollowUpCount}
            subtitle={isMobile ? undefined : "Interventions overdue or waiting on someone"}
            info={
              <>
                Open interventions that are past their due date, or stuck
                waiting on someone: declined, rejected, or waiting on the SME
                to accept or confirm completion. Interventions being delivered
                on time aren't counted. Tap the tile to see each one and what
                it's waiting on.
              </>
            }
            onClick={() => setHoldUpModalOpen(true)}
            loading={metricsLoading}
          />
        </Col>

        <Col xs={12} sm={12} md={6}>
          <MetricTile
            compact={isMobile}
            mobileTitle="Critical SMEs"
            wrapperStyle={{ height: '100%' }}
            icon={
              <WarningOutlined style={{ fontSize: 18 }} />
            }
            tone='danger'
            title="Critical SMEs"
            value={criticalSmesCount}
            subtitle={isMobile ? undefined : "Risk score 75 or more out of 100"}
            info={
              <>
                Each SME gets a risk score from 0 to 100, based mainly on how
                recently they were serviced, plus points for missing or expired
                documents, missed sessions, interventions waiting on them,
                overdue work and similar problems. 75 or more is Critical. An
                SME that has never received an expected service, or none in
                6+ months, is Critical on that alone. Tap the tile to see these
                SMEs and why each was flagged.
              </>
            }
            onClick={() => navigate("/participants/risk?risk=Critical&list=all")}
            loading={metricsLoading}
          />
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={12}>
          <MotionCard
            title="Monitoring Operations"
            extra={
              refreshing ? (
                <Text type="secondary" style={{ fontSize: 12 }} role="status">
                  <LoadingOutlined style={{ marginRight: 6 }} />
                  Updating…
                </Text>
              ) : null
            }
          >
            <Row gutter={[32, 20]}>
              <Col xs={24} lg={12}>
                <Space direction="vertical" size={12} style={{ width: "100%" }}>
                  <div>
                    <Text strong>SME Group Distribution</Text>
                    <br />
                    <Text type="secondary">
                      {groupTotal} grouped participants
                    </Text>
                  </div>
                  {groupData.length === 0 ? (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="No grouped participants"
                    />
                  ) : (
                    groupData.map((item) => (
                      <div key={item.name}>
                        <Space
                          style={{
                            width: "100%",
                            justifyContent: "space-between",
                          }}
                        >
                          <Text>{item.name}</Text>
                          <Text strong>{item.y}</Text>
                        </Space>
                        <Progress
                          percent={
                            groupTotal
                              ? Math.round((item.y / groupTotal) * 100)
                              : 0
                          }
                          strokeColor={item.color}
                          size="small"
                        />
                      </div>
                    ))
                  )}
                </Space>
              </Col>
              <Col xs={24} lg={12}>
                <Space direction="vertical" size={12} style={{ width: "100%" }}>
                  <div>
                    <Text strong>MOV Workflow</Text>
                    <br />
                    <Text type="secondary">
                      <Text strong>
                        {movTotal} MOV{movTotal === 1 ? "" : "s"}
                      </Text>{" "}
                      · {dashboardRangeLabel} ·{" "}
                      {packsWithMovs(movWorkflow.packs, movWorkflow.inPacks)} submitted
                    </Text>
                  </div>
                  {movTotal === 0 ? (
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="No HOD-approved MOVs in this period"
                    />
                  ) : (
                    movStageData.map((item) => (
                      <div key={item.name}>
                        <Space
                          style={{
                            width: "100%",
                            justifyContent: "space-between",
                          }}
                        >
                          <Text>{item.name}</Text>
                          <Text strong>{item.y}</Text>
                        </Space>
                        <Progress
                          percent={
                            movTotal ? Math.round((item.y / movTotal) * 100) : 0
                          }
                          strokeColor={item.color}
                          size="small"
                        />
                      </div>
                    ))
                  )}
                </Space>
              </Col>
            </Row>
          </MotionCard>
        </Col>
        <Col xs={24} xl={12}>
          <MotionCard title="ROM Health">
            <Space direction="vertical" size={2} style={{ marginBottom: 14 }}>
              <Text type="secondary">
                Aggregate oversight only - open the registers for record-level
                detail.
              </Text>
            </Space>

            <Segmented
              block
              value={romHealthView}
              onChange={(value) => setRomHealthView(value as RomHealthView)}
              options={romHealthSections.map((section) => ({
                // "SME Oversight" doesn't fit a third of a phone screen.
                label:
                  isMobile && section.label === "SME Oversight"
                    ? "SMEs"
                    : section.label,
                value: section.key,
                // Phones drop the icons so the three labels fit unclipped.
                icon: isMobile ? undefined :
                  section.key === "delivery" ? (
                    <FundProjectionScreenOutlined />
                  ) : section.key === "compliance" ? (
                    <FileDoneOutlined />
                  ) : (
                    <TeamOutlined />
                  ),
              }))}
            />

            <div
              style={{
                marginTop: 14,
                padding: 16,
                // Theme colours, so dark mode gets a quiet inset panel and not
                // the light-mode tint recoloured into a bright navy block.
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: 12,
                background: token.colorFillQuaternary,
              }}
            >
              <Row gutter={[20, 16]} align="middle">
                <Col xs={24} sm={8} style={{ textAlign: "center" }}>
                  <Progress
                    type="dashboard"
                    percent={selectedRomHealthScore}
                    width={112}
                    strokeColor={selectedRomHealth.items[0].color}
                    trailColor={
                      isDark ? "rgba(255, 255, 255, 0.10)" : "#e9edf3"
                    }
                    format={(percent) => (
                      <Space direction="vertical" size={0}>
                        <Text strong style={{ fontSize: 22 }}>
                          {percent}%
                        </Text>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {selectedRomHealth.healthyLabel}
                        </Text>
                      </Space>
                    )}
                  />
                </Col>
                <Col xs={24} sm={16}>
                  <Space
                    style={{
                      width: "100%",
                      justifyContent: "space-between",
                      marginBottom: 10,
                    }}
                  >
                    <Text strong>{selectedRomHealth.title}</Text>
                    <Tag color="blue">
                      {selectedRomHealth.total} {selectedRomHealth.totalLabel}
                    </Tag>
                  </Space>
                  <Space
                    direction="vertical"
                    size={8}
                    style={{ width: "100%" }}
                  >
                    {selectedRomHealth.items.map((item) => (
                      <div key={item.label}>
                        <Space
                          style={{
                            width: "100%",
                            justifyContent: "space-between",
                          }}
                        >
                          <Text>{item.label}</Text>
                          <Text strong>{item.value}</Text>
                        </Space>
                        <Progress
                          percent={
                            selectedRomHealth.total
                              ? Math.round(
                                  (item.value / selectedRomHealth.total) * 100
                                )
                              : 0
                          }
                          strokeColor={item.color}
                          showInfo={false}
                          size="small"
                        />
                      </div>
                    ))}
                  </Space>
                </Col>
              </Row>
            </div>
          </MotionCard>
        </Col>
        <Col xs={24}>
          <UpcomingAppointmentsCard
            showAddEvent
            departmentId={
              isDepartmentScopedView ? scopedDepartment?.departmentId : null
            }
            departmentIds={
              isAllPrograms && !isDepartmentScopedView
                ? appointmentDepartmentScopeIds
                : undefined
            }
            programId={activeProgramId}
            daysAhead={7}
            limit={5}
            onViewCalendar={() => navigate("/calendar")}
          />
        </Col>
      </Row>

      <Modal
        title="Interventions Needing Follow Up"
        open={holdUpModalOpen}
        onCancel={() => setHoldUpModalOpen(false)}
        footer={null}
        width="min(1500px, 96vw)"
        destroyOnClose={false}
      >
        <MotionCard
          bordered={false}
          styles={{ body: { padding: 0 } }}
          filterBar={
            <Row gutter={[12, 12]} align="bottom">
              <Col xs={24} md={12} xl={6}>
                <FilterLabel>Assigned date</FilterLabel>
                <RangePicker
                  value={assignedDateRange}
                  onChange={(dates) => setAssignedDateRange(dates)}
                  style={{ width: "100%" }}
                  format="DD MMM YYYY"
                  presets={rangePresets()}
                  allowClear
                />
              </Col>
              <Col xs={24} md={12} xl={6}>
                <FilterLabel>Due date</FilterLabel>
                <RangePicker
                  value={dueDateRange}
                  onChange={(dates) => setDueDateRange(dates)}
                  style={{ width: "100%" }}
                  format="DD MMM YYYY"
                  presets={rangePresets()}
                  allowClear
                />
              </Col>
              <Col xs={24} md={12} xl={5}>
                <FilterLabel>Department</FilterLabel>
                <Select
                  value={holdUpDepartment}
                  onChange={setHoldUpDepartment}
                  options={[
                    { label: "All departments", value: "all" },
                    ...departmentOptions,
                  ]}
                  style={{ width: "100%" }}
                  showSearch
                  optionFilterProp="label"
                />
              </Col>
              <Col xs={24} md={12} xl={4}>
                <FilterLabel>SME</FilterLabel>
                <Input.Search
                  value={smeSearch}
                  onChange={(event) => setSmeSearch(event.target.value)}
                  placeholder="Search SME name"
                  allowClear
                  style={{ width: "100%" }}
                />
              </Col>
              <Col xs={24} md={12} xl={3}>
                <Button
                  icon={<ReloadOutlined />}
                  onClick={clearHoldUpFilters}
                  block
                >
                  Reset
                </Button>
              </Col>
            </Row>
          }
        >
          <Text
            type="secondary"
            style={{ display: "block", padding: "4px 2px 12px", fontSize: 13 }}
          >
            Open interventions that are overdue or waiting on someone. Each row
            shows who it's waiting on and why. The most pressing hold-ups come
            first (declined by the person assigned, then waiting on the SME),
            with overdue items first within each.
          </Text>
          <Table
            rowKey="key"
            dataSource={filteredInterventionHoldUps}
            columns={holdUpColumns as any}
            loading={loading}
            pagination={{
              pageSize: 10,
              showSizeChanger: false,
              position: ["bottomCenter"],
              showTotal: (total) =>
                `${total} follow-up item${total === 1 ? "" : "s"}`,
            }}
            rowClassName={(row: InterventionHoldUp) =>
              row.overdue ? "rom-overdue-row" : ""
            }
            scroll={{ x: 1100, y: "55vh" }}
          />
        </MotionCard>
      </Modal>

      {/*
                Overdue row highlight. Driven by custom properties rather than
                literals: this is a stylesheet rule with !important, so the global
                dark-mode remediation layer cannot reach it, and the original
                #fff1f0 stayed light while the table text went light with it —
                leaving overdue rows unreadable in dark mode.
            */}
      <style>{`
                :root {
                    --rom-overdue-bg: #fff1f0;
                    --rom-overdue-bg-hover: #ffccc7;
                }
                html[data-theme="dark"] {
                    --rom-overdue-bg: rgba(255, 77, 79, 0.16);
                    --rom-overdue-bg-hover: rgba(255, 77, 79, 0.28);
                }
                .rom-overdue-row > td {
                    background: var(--rom-overdue-bg) !important;
                }
                .rom-overdue-row:hover > td {
                    background: var(--rom-overdue-bg-hover) !important;
                }
            `}</style>
    </div>
  );
};

export default ROMDashboard;
