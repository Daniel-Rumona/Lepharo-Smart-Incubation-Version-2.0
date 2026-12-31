import { allocateCompulsoryPlans } from '@/services/compulsoryInterventionService';
import React, { useEffect, useMemo, useState } from "react";
import {
    DragDropContext,
    Droppable,
    Draggable,
    type DropResult,
} from "@hello-pangea/dnd";
import {
    Card,
    DatePicker,
    Form,
    Input,
    Button,
    Select,
    Table,
    Space,
    message,
    Tag,
    Modal,
    Switch,
    Popconfirm,
    Row,
    Col,
    Statistic,
    InputNumber,
    Divider,
    Typography,
    Drawer,
    Empty,
    Pagination,
} from "antd";
import dayjs from "dayjs";
import {
    collection,
    addDoc,
    getDocs,
    updateDoc,
    doc,
    query,
    where,
    deleteDoc,
    Timestamp,
    getDoc,
    writeBatch,
    deleteField,
} from "firebase/firestore";
import { db } from "@/firebase";
import { useFullIdentity } from "@/hooks/useFullIdentity";
import {
    buildOutcomeDef,
    OUTCOME_TYPES,
    OUTCOME_TYPE_LABELS,
    type OutcomeDef,
} from "@/services/evidenceModel";
import { InterventionWizard, wizardInitialFrom, type WizardValues } from "./InterventionWizard";
import { InterventionDetailPanel } from "./InterventionDetailModal";
import { DashboardFilterBar } from "@/components/dashboards/metrics/Header";
import { SortSelect, type SortOption } from "@/components/workspace";
import { useIsMobile } from "@/hooks/useIsMobile";
import "./interventions-setup.css";
import {
    DeleteOutlined,
    EditOutlined,
    PlusCircleOutlined,
    FileDoneOutlined,
    ReloadOutlined,
    HolderOutlined,
    UnorderedListOutlined,
    SearchOutlined,
    SortAscendingOutlined,
    WarningOutlined,
    ClockCircleOutlined,
    ApartmentOutlined,
} from "@ant-design/icons";
import { MotionCard } from "@/components/dashboards/metrics/Header";
import {
    MetricsGrid,
    type DashboardMetric,
} from "@/components/dashboards/metrics/MetricsGrid";
import { Helmet } from "react-helmet";
import { PageSkeleton } from '@/components/shared/PageSkeleton'
import {
    guideTarget,
    usePageGuides,
    type PageGuideRegistration,
} from "@/components/guide-me";
import {
    formatRecurrence as formatRecurrenceText,
    LEGACY_SCHEDULE_FIELDS,
    readSchedule,
    scheduleFields,
    schedulePreset,
    type RecurrenceUnit,
    type ScheduleMode,
    type SchedulePreset,
    type StoredRecurrence,
} from "@/lib/recurrence";

const { Option } = Select;
const { Text } = Typography;

type RecurrencePreset = SchedulePreset | "custom";
type SupportedFrequency = SchedulePreset;
type RecurrenceEndMode =
    | "fixed-cycles"
    | "end-date"
    | "until-closed"
    | "programme-end";

type SubInterventionTemplate = {
    subId: string;
    title: string;
    description?: string;
    active?: boolean;
    archivedAt?: any;
    defaultPlannedSessions?: number;
};

type InterventionDoc = {
    id: string;
    interventionTitle: string;
    departmentId?: string | null;
    compulsory?: boolean;
    scheduleMode?: ScheduleMode;
    recurrence?: { every: number; unit: RecurrenceUnit; strict?: boolean } | null;

    // Older schedule fields, read only (through readSchedule) until migrated.
    recurring?: boolean;
    recurrencePreset?: RecurrencePreset | null;
    recurrenceFrequency?: "monthly" | "weekly" | "bi-weekly" | "other" | null;
    frequency?: "as-needed" | "weekly" | "bi-weekly" | "monthly" | null;
    recurrenceStrict?: boolean | null;
    recurrenceEnd?: {
        mode: RecurrenceEndMode;
        cycles?: number | null;
        endDate?: any;
    } | null;

    hasSubInterventions?: boolean;
    subInterventions?: SubInterventionTemplate[];
    definitionVersion?: number;
    defaultPlannedSessions?: number;
    /** Whether each new cycle rotates through sub-interventions or repeats the same scope every time. Only meaningful when hasSubInterventions is true. */
    subInterventionRotationMode?: "rotate" | "repeat";

    assignmentMode?: InterventionAssignmentMode;

    /** Optional. Absent on legacy interventions, which keep working unchanged. */
    outcomeDef?: OutcomeDef | null;

    createdAt?: any;
    updatedAt?: any;
};

type InterventionAssignmentMode = "once-off" | "ad-hoc" | "recurring";

/** The preset shown for a definition; 'custom' when it states no schedule or one the screens don't offer. */
type SetupSort = "title" | "setup" | "updated" | "department";
const SETUP_SORTS: SortOption<SetupSort>[] = [
    { value: "title", label: "Title A–Z", icon: <SortAscendingOutlined /> },
    { value: "setup", label: "Needs set-up first", icon: <WarningOutlined /> },
    { value: "updated", label: "Recently updated", icon: <ClockCircleOutlined /> },
    { value: "department", label: "Department A–Z", icon: <ApartmentOutlined /> },
];
const FREQUENCY_TEXT: Record<string, string> = {
    "as-needed": "As needed",
    weekly: "Weekly",
    "bi-weekly": "Every two weeks",
    monthly: "Once a month",
};

const displayPreset = (record: InterventionDoc): RecurrencePreset => {
    const schedule = readSchedule(record);
    return schedule.source === "default" ? "custom" : schedulePreset(schedule) || "custom";
};

const isMonthlyCalendar = (
    rec: { every: number; unit: RecurrenceUnit } | null | undefined
) => !!rec && rec.unit === "month" && rec.every === 1;

const strictLabelFor = (
    rec: { every: number; unit: RecurrenceUnit } | null | undefined
) => {
    if (isMonthlyCalendar(rec)) return "Required Every Month";
    return "Required Every Cycle";
};

const strictExtraFor = (
    rec: { every: number; unit: RecurrenceUnit } | null | undefined
) => {
    if (isMonthlyCalendar(rec)) {
        return "On: expected monthly (Jan, Feb, Mar...). Off: optional monthly; can run in Jan and again in Apr without any day-count rule.";
    }
    return "On: expected on each cycle. Off: optional; can be skipped and assigned only when needed.";
};

const makeSubId = () =>
    `sub_${Date.now()}_${Math.random().toString(16).slice(2)}`;

const normalizeSubList = (subs: any[]): SubInterventionTemplate[] => {
    const safe = (subs || [])
        .filter((s) => s && String(s.title || "").trim())
        .map((s) => ({
            subId: String(s.subId || makeSubId()),
            title: String(s.title || "").trim(),
            description: String(s.description || "").trim() || "",
            active: s.active !== false && !s.archivedAt,
            archivedAt: s.archivedAt || null,
            defaultPlannedSessions: Math.max(
                1,
                Number(s.defaultPlannedSessions) || 1
            ),
        }));

    // Preserve the order the department entered/arranged them in - this is
    // the delivery order used for sub-intervention rotation, not alphabetical.
    return safe;
};

const activeSubList = (subs: any[]) =>
    normalizeSubList(subs).filter(
        (sub) => sub.active !== false && !sub.archivedAt
    );

const mergeSubInterventionsForSave = (
    previous: any[],
    submitted: SubInterventionTemplate[]
) => {
    const now = Timestamp.now();
    const previousSubs = normalizeSubList(previous);
    const submittedById = new Map(submitted.map((sub) => [sub.subId, sub]));

    const active = submitted.map((sub) => ({
        ...sub,
        active: true,
        archivedAt: null,
    }));

    const archived = previousSubs
        .filter((sub) => !submittedById.has(sub.subId))
        .map((sub) => ({
            ...sub,
            active: false,
            archivedAt: sub.archivedAt || now,
        }));

    return [...active, ...archived];
};

const normalize = (s?: string) =>
    String(s ?? "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();

const makeInterventionKey = (title?: string, departmentId?: string) =>
    `${normalize(title)}__${String(departmentId || "").trim()}`;

const InterventionsManager: React.FC = () => {
    const { user } = useFullIdentity();
    const [form] = Form.useForm();

    const guideRegistration = useMemo<PageGuideRegistration>(
        () => ({
            pageId: "interventions-manager",
            pageTitle: "Interventions Manager",
            guides: [
                {
                    id: "interventions-manager-overview",
                    title: "Quick tour",
                    description:
                        "Understand the intervention repository, filters, schedules and definition controls available to your department.",
                    kind: "page",
                    order: 1,
                    steps: [
                        {
                            element: guideTarget("intervention-metrics"),
                            popover: {
                                title: "Intervention overview",
                                description:
                                    "These metrics show the number of intervention definitions in your department scope and how many are recurring.",
                                side: "bottom",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("intervention-filters"),
                            popover: {
                                title: "Find an intervention",
                                description:
                                    "Search by intervention or department, then narrow the list by flags and delivery frequency.",
                                side: "bottom",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("interventions-table"),
                            popover: {
                                title: "Intervention definitions",
                                description:
                                    "Review each intervention's ownership, schedule flags and management actions.",
                                side: "top",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("add-intervention-action"),
                            popover: {
                                title: "Add Intervention",
                                description:
                                    "Create a new intervention definition for your department.",
                                side: "bottom",
                                align: "end",
                            },
                        },
                    ],
                },
                {
                    id: "create-intervention",
                    title: "Create an intervention",
                    description:
                        "Define an intervention, its frequency, recurrence rules and milestone structure.",
                    kind: "task",
                    order: 2,
                    steps: [
                        {
                            element: guideTarget("add-intervention-action"),
                            advanceOnClick: true,
                            popover: {
                                title: "Add Intervention",
                                description:
                                    "Open the intervention editor to create a new definition.",
                                side: "bottom",
                                align: "end",
                                showButtons: ["close"],
                            },
                        },
                        {
                            element: ".guide-intervention-modal",
                            waitForElement: 5000,
                            popover: {
                                title: "Intervention editor",
                                description:
                                    "This form defines how the intervention behaves when it is later assigned to beneficiaries.",
                                side: "left",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("intervention-title-field"),
                            waitForElement: 5000,
                            popover: {
                                title: "Intervention title",
                                description:
                                    "Give the intervention a clear reusable name. Duplicate titles are blocked within the same department.",
                                side: "right",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("intervention-frequency-field"),
                            waitForElement: 5000,
                            popover: {
                                title: "Delivery frequency",
                                description:
                                    "Choose whether this intervention is available as needed, weekly, every two weeks or once a month.",
                                side: "right",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("intervention-compulsory-field"),
                            waitForElement: 5000,
                            popover: {
                                title: "Compulsory",
                                description:
                                    "Automatically add this intervention to accepted SMEs’ development plans. It can be assigned without DP sign-off.",
                                side: "right",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("intervention-cycle-requirement"),
                            waitForElement: 1500,
                            skipMissingElement: true,
                            popover: {
                                title: "Cycle requirement",
                                description:
                                    "For recurring support, choose whether it is required every cycle or may be skipped when it is not needed.",
                                side: "right",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("intervention-recurrence-end"),
                            waitForElement: 1500,
                            skipMissingElement: true,
                            popover: {
                                title: "When recurring support ends",
                                description:
                                    "Recurring support can stop after a number of cycles, on a date, when the HOD closes it, or when the programme ends.",
                                side: "right",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("intervention-milestone-toggle"),
                            waitForElement: 5000,
                            popover: {
                                title: "Milestone structure",
                                description:
                                    "Turn on sub-interventions when delivery should be split into ordered MOV milestones under one main intervention.",
                                side: "right",
                                align: "start",
                            },
                        },
                        {
                            element: ".guide-intervention-submit",
                            waitForElement: 5000,
                            popover: {
                                title: "Save the intervention",
                                description:
                                    "Save when the definition is complete. It will then be available in the assignment workflow.",
                                side: "top",
                                align: "center",
                            },
                        },
                    ],
                },
                {
                    id: "configure-sub-interventions",
                    title: "Configure sub-interventions",
                    description:
                        "Set up ordered MOV milestones within a main intervention.",
                    kind: "task",
                    order: 3,
                    steps: [
                        {
                            element: '[data-guide="edit-intervention-action"]',
                            waitForElement: 1500,
                            advanceOnClick: true,
                            skipMissingElement: true,
                            popover: {
                                title: "Open an intervention",
                                description:
                                    "Edit an existing intervention to configure or change its milestone structure.",
                                side: "left",
                                align: "center",
                                showButtons: ["close"],
                            },
                        },
                        {
                            element: ".guide-intervention-modal",
                            waitForElement: 5000,
                            popover: {
                                title: "Intervention editor",
                                description:
                                    "The milestone controls are in the lower part of the intervention definition.",
                                side: "left",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("intervention-milestone-toggle"),
                            waitForElement: 5000,
                            popover: {
                                title: "Enable sub-interventions",
                                description:
                                    "Turn this on when the main intervention contains multiple delivery milestones or MOV sub-steps.",
                                side: "right",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("intervention-rotation-mode"),
                            waitForElement: 1500,
                            skipMissingElement: true,
                            popover: {
                                title: "Cycle path",
                                description:
                                    "Choose whether each cycle advances to the next sub-step in order or reuses the same selected sub-step.",
                                side: "right",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("sub-intervention-list"),
                            waitForElement: 1500,
                            skipMissingElement: true,
                            popover: {
                                title: "Ordered milestones",
                                description:
                                    "Add the milestones in delivery order. Drag them to rearrange the sequence and set typical sessions for each one.",
                                side: "right",
                                align: "start",
                            },
                        },
                        {
                            element: guideTarget("add-sub-intervention-action"),
                            waitForElement: 1500,
                            skipMissingElement: true,
                            popover: {
                                title: "Add another milestone",
                                description:
                                    "Add as many sub-interventions as required. Removing an existing one archives it for future assignments without changing completed history.",
                                side: "top",
                                align: "center",
                            },
                        },
                        {
                            element: ".guide-intervention-submit",
                            waitForElement: 5000,
                            popover: {
                                title: "Save the structure",
                                description:
                                    "Save after the milestone order and typical session counts are correct.",
                                side: "top",
                                align: "center",
                            },
                        },
                    ],
                },
            ],
        }),
        []
    );

    usePageGuides(guideRegistration);

    const [interventions, setInterventions] = useState<InterventionDoc[]>([]);
    const [loading, setLoading] = useState(false);
    const [modalOpen, setModalOpen] = useState(false);
    const [editId, setEditId] = useState<string | null>(null);

    const [userDepartment, setUserDepartment] = useState<string>("");
    const [userDepartmentId, setUserDepartmentId] = useState<string>("");

    const [prevCompulsory, setPrevCompulsory] = useState(false);

    // Filters
    const [searchText, setSearchText] = useState("");
    const [flagFilter, setFlagFilter] = useState<string>("all");
    const [detailId, setDetailId] = useState<string | null>(null);
    const [sort, setSort] = useState<SetupSort>("title");
    const [page, setPage] = useState(1);
    const isPhone = useIsMobile();
    const [assignmentModeFilter, setAssignmentModeFilter] =
        useState<string>("all");

    // department scope
    const [effectiveDeptId, setEffectiveDeptId] = useState<string>(""); // used for create/edit defaults
    const [effectiveDeptName, setEffectiveDeptName] = useState<string>(""); // used for department display
    const [managedDeptIds, setManagedDeptIds] = useState<string[]>([]); // what user can SEE/MANAGE
    const [managedDeptNameMap, setManagedDeptNameMap] = useState<
        Record<string, string>
    >({}); // id -> name
    const [isParentDept, setIsParentDept] = useState(false);

    useEffect(() => {
        setUserDepartment(user?.departmentName || "");
    }, [user]);

    // Resolve user's department doc and compute managed dept IDs
    useEffect(() => {
        (async () => {
            // Prefer explicit departmentId if you store it on the user doc
            const maybeDeptId = String((user as any)?.departmentId || "").trim();

            try {
                let deptSnap = null as any;

                if (maybeDeptId) {
                    const s = await getDoc(doc(db, "departments", maybeDeptId));
                    if (s.exists()) deptSnap = s;
                }

                if (!deptSnap) {
                    setUserDepartmentId("");
                    setEffectiveDeptId("");
                    setEffectiveDeptName(userDepartment || "");
                    setManagedDeptIds([]);
                    setManagedDeptNameMap({});
                    setIsParentDept(false);
                    return;
                }

                const deptId = deptSnap.id;
                const dept = deptSnap.data() as any;
                const parentDepartmentId = dept.parentDepartmentId
                    ? String(dept.parentDepartmentId)
                    : null;

                // Load potential children
                const childrenSnap = await getDocs(
                    query(
                        collection(db, "departments"),
                        where("parentDepartmentId", "==", deptId)
                    )
                );
                const childIds = childrenSnap.docs.map((d) => d.id);
                const childNameMap: Record<string, string> = {};
                childrenSnap.docs.forEach((d) => {
                    const dd = d.data() as any;
                    childNameMap[d.id] = String(dd.name || dd.departmentName || d.id);
                });

                const myName = String(
                    dept.name || dept.departmentName || userDepartment || ""
                );
                const map: Record<string, string> = {
                    ...childNameMap,
                    [deptId]: myName,
                };

                // If I have a parentDepartmentId => I'm a subdept, manage ONLY myself
                if (parentDepartmentId) {
                    setIsParentDept(false);
                    setUserDepartmentId(deptId);
                    setEffectiveDeptId(deptId);
                    setEffectiveDeptName(myName);
                    setManagedDeptIds([deptId]);
                    setManagedDeptNameMap(map);
                    return;
                }

                // If I have children => I'm a parent dept HOD, manage me + children
                if (childIds.length > 0) {
                    setIsParentDept(true);
                    setUserDepartmentId(deptId);
                    setEffectiveDeptId(deptId); // default create under parent unless you pick otherwise
                    setEffectiveDeptName(myName);
                    setManagedDeptIds([deptId, ...childIds]);
                    setManagedDeptNameMap(map);
                    return;
                }

                // Parent without children => just manage itself
                setIsParentDept(false);
                setUserDepartmentId(deptId);
                setEffectiveDeptId(deptId);
                setEffectiveDeptName(myName);
                setManagedDeptIds([deptId]);
                setManagedDeptNameMap(map);
            } catch (e) {
                console.error(
                    "[InterventionsManager] error resolving department scope",
                    e
                );
                setUserDepartmentId("");
                setEffectiveDeptId("");
                setEffectiveDeptName(userDepartment || "");
                setManagedDeptIds([]);
                setManagedDeptNameMap({});
                setIsParentDept(false);
            }
        })();
        // Keyed on the values it reads, not the whole user object, which changes
        // identity on every profile refresh and would re-run these reads.
    }, [userDepartment, (user as any)?.departmentId]);

    const fetchInterventions = async () => {
        if (managedDeptIds.length === 0) {
            setInterventions([]);
            return;
        }

        setLoading(true);
        try {
            let list: InterventionDoc[] = [];

            // Primary: departmentId in managedDeptIds (use chunking because Firestore "in" max is 10)
            const chunk = <T,>(arr: T[], size: number) =>
                Array.from({ length: Math.ceil(arr.length / size) }, (_, i) =>
                    arr.slice(i * size, i * size + size)
                );

            const managedChunks = chunk(managedDeptIds, 10);
            const pulls: InterventionDoc[] = [];

            for (const ids of managedChunks) {
                const q1 = query(
                    collection(db, "interventions"),
                    where("departmentId", "in", ids)
                );
                const snap1 = await getDocs(q1);
                snap1.docs.forEach((d) =>
                    pulls.push({ id: d.id, ...(d.data() as any) })
                );
            }

            list = pulls;

            // stable sort
            list.sort((a, b) =>
                (a.interventionTitle || "").localeCompare(b.interventionTitle || "")
            );

            setInterventions(list);
        } catch (err) {
            console.error(err);
            message.error("Failed to load interventions");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchInterventions();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [managedDeptIds.join("|")]);

    const openModal = (record?: InterventionDoc) => {
        if (record) {
            const schedule = readSchedule(record);
            const recurrence = schedule.recurrence;
            const preset = displayPreset(record);
            const strict = schedule.strict ?? true;

            const hasSubs = !!record.hasSubInterventions;
            const subs = activeSubList(record.subInterventions || []);

            form.setFieldsValue({
                interventionTitle: record.interventionTitle,
                deliverableName: record.outcomeDef?.deliverable?.name || "",
                intendedOutcome: record.outcomeDef?.intendedOutcome || "",
                outcomeType: record.outcomeDef?.outcomeType,
                followUpAfterDays: record.outcomeDef?.followUpAfterDays,
                followUpRequired:
                    record.outcomeDef?.followUp?.required ??
                    !!record.outcomeDef?.intendedOutcome,
                smeCheckIn: !!record.outcomeDef?.followUp?.smeCheckIn,
                compulsory: !!record.compulsory,
                assignmentMode: preset === "as-needed" ? "ad-hoc" : "recurring",
                recurring: schedule.scheduleMode === "recurring",

                recurrencePreset: preset,
                recurrenceUnit: recurrence?.unit,
                recurrenceEvery: recurrence?.every,

                recurrenceStrict: strict,
                recurrenceEndMode: record.recurrenceEnd?.mode || "until-closed",
                recurrenceCycles: record.recurrenceEnd?.cycles || undefined,
                recurrenceEndDate: record.recurrenceEnd?.endDate
                    ? dayjs(
                        typeof record.recurrenceEnd.endDate?.toDate === "function"
                            ? record.recurrenceEnd.endDate.toDate()
                            : record.recurrenceEnd.endDate
                    )
                    : undefined,

                defaultPlannedSessions: Math.max(
                    1,
                    Number(record.defaultPlannedSessions) || 1
                ),
                subInterventionRotationMode:
                    record.subInterventionRotationMode === "repeat" ? "repeat" : "rotate",

                hasSubInterventions: hasSubs,
                subInterventions: subs.length
                    ? subs
                    : [
                        {
                            subId: makeSubId(),
                            title: "",
                            description: "",
                        },
                    ],
            });

            setEditId(record.id);
            setPrevCompulsory(!!record.compulsory);
        } else {
            form.resetFields();
            form.setFieldsValue({
                compulsory: false,
                assignmentMode: "ad-hoc",
                recurring: false,

                recurrencePreset: "as-needed",
                recurrenceUnit: undefined,
                recurrenceEvery: undefined,

                recurrenceStrict: true,
                recurrenceEndMode: "until-closed",
                recurrenceCycles: undefined,
                recurrenceEndDate: undefined,

                hasSubInterventions: false,
                subInterventions: [{ subId: makeSubId(), title: "", description: "" }],
            });

            setEditId(null);
            setPrevCompulsory(false);
        }

        setModalOpen(true);
    };

    const allocateCompulsoryToAccepted = async (
        interventionId: string,
        title: string
    ) => {
        const snapshot = await getDoc(doc(db, "interventions", interventionId));
        if (!snapshot.exists()) throw new Error("Intervention not found");
        await allocateCompulsoryPlans([{ ...snapshot.data(), id: interventionId }]);
        message.info("Compulsory intervention added to accepted SMEs' development plans. No DP sign-off is required to assign it.");
    };


    const onFinish = async (values: any) => {
        setLoading(true);
        try {
            const selectedFrequency = values.recurrencePreset as
                | SupportedFrequency
                | undefined;
            if (
                !selectedFrequency ||
                !["as-needed", "weekly", "bi-weekly", "monthly"].includes(
                    selectedFrequency
                )
            ) {
                message.error("Choose a frequency of intervention.");
                setLoading(false);
                return;
            }
            const recurring = selectedFrequency !== "as-needed";
            const schedule = scheduleFields(selectedFrequency, {
                strict: !!values.recurrenceStrict,
                nonRecurringMode:
                    values.nonRecurringMode === "once-off" ? "once-off" : "ad-hoc",
            });
            let recurrenceEnd: InterventionDoc["recurrenceEnd"] = null;

            if (recurring) {
                const recurrenceEndMode = values.recurrenceEndMode as RecurrenceEndMode;
                if (!recurrenceEndMode) {
                    message.error("Choose when recurring support should end.");
                    setLoading(false);
                    return;
                }
                if (recurrenceEndMode === "fixed-cycles") {
                    const cycles = Math.max(0, Number(values.recurrenceCycles) || 0);
                    if (!cycles) {
                        message.error(
                            "Enter how many cycles this recurring support should run."
                        );
                        setLoading(false);
                        return;
                    }
                    recurrenceEnd = { mode: recurrenceEndMode, cycles };
                } else if (recurrenceEndMode === "end-date") {
                    const endDate = values.recurrenceEndDate;
                    if (!endDate?.toDate) {
                        message.error("Select when this recurring support should end.");
                        setLoading(false);
                        return;
                    }
                    recurrenceEnd = {
                        mode: recurrenceEndMode,
                        endDate: Timestamp.fromDate(endDate.toDate()),
                    };
                } else {
                    recurrenceEnd = { mode: recurrenceEndMode };
                }
            }

            const hasSubInterventions = !!values.hasSubInterventions;
            const submittedSubInterventions = hasSubInterventions
                ? normalizeSubList(values.subInterventions || []).map((sub) => ({
                    ...sub,
                    active: true,
                    archivedAt: null,
                }))
                : [];

            if (hasSubInterventions && submittedSubInterventions.length === 0) {
                message.error(
                    "Add at least 1 sub-intervention item (or switch it off)."
                );
                setLoading(false);
                return;
            }

            // Keep an existing definition with its department; new ones belong
            // to the current HOD's department.
            const previousDefinition = editId
                ? interventions.find((item) => item.id === editId)
                : null;
            const owningDeptId =
                String(
                    previousDefinition?.departmentId || effectiveDeptId || ""
                ).trim() || null;

            if (!owningDeptId) {
                message.error("Department could not be resolved.");
                setLoading(false);
                return;
            }

            const nextTitle = String(values.interventionTitle || "").trim();
            const subInterventions = mergeSubInterventionsForSave(
                previousDefinition?.subInterventions || [],
                submittedSubInterventions
            );
            const definitionVersion = editId
                ? Math.max(1, Number(previousDefinition?.definitionVersion || 1)) + 1
                : 1;

            const duplicateSnap = await getDocs(
                query(
                    collection(db, "interventions"),
                    where("departmentId", "==", owningDeptId)
                )
            );

            const duplicate = duplicateSnap.docs.find((d) => {
                if (editId && d.id === editId) return false;

                const data = d.data() as any;

                return (
                    makeInterventionKey(data.interventionTitle, data.departmentId) ===
                    makeInterventionKey(nextTitle, owningDeptId)
                );
            });

            if (duplicate) {
                message.error(
                    "An intervention with this title already exists in this department."
                );
                setLoading(false);
                return;
            }

            // Classic form (edit) supplies only the two visible fields; keep the
            // rest of the stored definition. The wizard supplies everything.
            const previousOutcome = previousDefinition?.outcomeDef || null;
            const sameWording =
                !!previousOutcome &&
                String(values.deliverableName || "").trim() ===
                (previousOutcome.deliverable?.name || "") &&
                String(values.intendedOutcome || "").trim() ===
                (previousOutcome.intendedOutcome || "");
            const outcomeDef = buildOutcomeDef({
                deliverableName: values.deliverableName,
                deliverableDescription:
                    values.deliverableDescription ??
                    previousOutcome?.deliverable?.description,
                deliverableRequired: previousOutcome?.deliverable?.required,
                intendedOutcome: values.intendedOutcome,
                outcomeType: Object.hasOwn(values, "outcomeType")
                    ? values.outcomeType
                    : previousOutcome?.outcomeType,
                followUpAfterDays: Object.hasOwn(values, "followUpAfterDays")
                    ? values.followUpAfterDays
                    : previousOutcome?.followUpAfterDays,
                followUpRequired: Object.hasOwn(values, "followUpRequired")
                    ? values.followUpRequired
                    : previousOutcome?.followUp?.required,
                smeCheckIn: Object.hasOwn(values, "smeCheckIn")
                    ? values.smeCheckIn
                    : previousOutcome?.followUp?.smeCheckIn,
                fromSuggestion: !!values.outcomeFromSuggestion,
            });
            if (outcomeDef && sameWording && previousOutcome) {
                outcomeDef.origin = previousOutcome.origin;
            }

            const payload: Omit<InterventionDoc, "id"> = {
                interventionTitle: nextTitle,
                departmentId: owningDeptId,
                compulsory: !!values.compulsory,
                scheduleMode: schedule.scheduleMode,
                recurrence: schedule.recurrence as StoredRecurrence | null,
                recurrenceEnd,

                hasSubInterventions,
                subInterventions,
                definitionVersion,
                ...(hasSubInterventions
                    ? {
                        subInterventionRotationMode:
                            values.subInterventionRotationMode === "repeat"
                                ? "repeat"
                                : "rotate",
                    }
                    : {
                        defaultPlannedSessions: Math.max(
                            1,
                            Number(values.defaultPlannedSessions) || 1
                        ),
                    }),

                updatedAt: Timestamp.now(),
            };

            if (editId) {
                await updateDoc(doc(db, "interventions", editId), {
                    ...(payload as any),
                    // The schedule now lives in scheduleMode + recurrence only.
                    ...Object.fromEntries(
                        LEGACY_SCHEDULE_FIELDS.map((field) => [field, deleteField()])
                    ),
                    // Clearing both fields removes the definition; untouched
                    // legacy records never gain the key.
                    ...(outcomeDef
                        ? { outcomeDef }
                        : previousDefinition?.outcomeDef
                            ? { outcomeDef: deleteField() }
                            : {}),
                });
                message.success("Intervention updated!");

                if (!!values.compulsory) {
                    await allocateCompulsoryToAccepted(
                        editId,
                        values.interventionTitle
                    );
                }
            } else {
                const ref = await addDoc(collection(db, "interventions"), {
                    ...(payload as any),
                    ...(outcomeDef ? { outcomeDef } : {}),
                    createdAt: Timestamp.now(),
                });
                message.success("Intervention added!");

                if (!!values.compulsory) {
                    await allocateCompulsoryToAccepted(
                        ref.id,
                        values.interventionTitle
                    );
                }
            }

            setModalOpen(false);
            setEditId(null);
            setPrevCompulsory(!!values.compulsory);
            form.resetFields();
            fetchInterventions();
        } catch (err) {
            console.error(err);
            message.error("Failed to save intervention");
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async (record: InterventionDoc) => {
        setLoading(true);
        try {
            const linkedAssignments = await getDocs(
                query(
                    collection(db, "assignedInterventions"),
                    where("interventionId", "==", record.id)
                )
            );

            if (!linkedAssignments.empty) {
                message.error(
                    `This intervention cannot be deleted because ${linkedAssignments.size} assignment${linkedAssignments.size === 1 ? "" : "s"} still reference it. Edit the definition or resolve those assignments first.`
                );
                return;
            }

            await deleteDoc(doc(db, "interventions", record.id));

            message.success("Intervention deleted.");
            fetchInterventions();
        } catch (e) {
            console.error(e);
            message.error("Failed to delete intervention");
        } finally {
            setLoading(false);
        }
    };

    const filteredInterventions = useMemo(() => {
        const text = normalize(searchText);

        return interventions.filter((item) => {
            const title = normalize(item.interventionTitle);
            const deptName = normalize(
                managedDeptNameMap[String(item.departmentId || "")]
            );

            const matchesSearch =
                !text || title.includes(text) || deptName.includes(text);

            const matchesFlag =
                flagFilter === "all" ||
                (flagFilter === "compulsory" && !!item.compulsory) ||
                (flagFilter === "recurring" &&
                    readSchedule(item).scheduleMode === "recurring") ||
                (flagFilter === "subInterventions" && !!item.hasSubInterventions) ||
                (flagFilter === "noOutcome" && !item.outcomeDef?.intendedOutcome) ||
                (flagFilter === "checkBack" && !!item.outcomeDef?.followUp?.required);

            const frequency = displayPreset(item);

            const matchesAssignmentMode =
                assignmentModeFilter === "all" || frequency === assignmentModeFilter;

            return matchesSearch && matchesFlag && matchesAssignmentMode;
        });
    }, [
        interventions,
        searchText,
        flagFilter,
        assignmentModeFilter,
        managedDeptNameMap,
    ]);

    const totalInterventions = interventions.length;
    const recurringCount = useMemo(
        () =>
            interventions.filter(
                (i) => readSchedule(i).scheduleMode === "recurring"
            ).length,
        [interventions]
    );
    const outcomeDefinedCount = useMemo(
        () => interventions.filter((i) => !!i.outcomeDef?.intendedOutcome).length,
        [interventions]
    );
    const checkBackCount = useMemo(
        () => interventions.filter((i) => !!i.outcomeDef?.followUp?.required).length,
        [interventions]
    );
    // KPIs: how complete the department's intervention set-up is. The flag
    // counts live in the chips that filter the list.
    const deliverableCount = useMemo(
        () => interventions.filter((i) => !!i.outcomeDef?.deliverable?.name).length,
        [interventions]
    );
    const pctOf = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");
    const summaryMetrics: DashboardMetric[] = [
        { key: "outcome", title: "Outcome defined", mobileTitle: "Outcome set", value: pctOf(outcomeDefinedCount, totalInterventions), subtitle: `${outcomeDefinedCount} of ${totalInterventions} interventions`, icon: <FileDoneOutlined />, tone: "success", important: true },
        { key: "deliverable", title: "Deliverable set", mobileTitle: "Deliverable", value: pctOf(deliverableCount, totalInterventions), subtitle: "What the SME receives", icon: <FileDoneOutlined />, tone: "info", important: true },
        { key: "checkback", title: "Check-back planned", value: pctOf(checkBackCount, outcomeDefinedCount), subtitle: "Of those with an outcome", icon: <ReloadOutlined />, tone: "warning" },
        { key: "scheduled", title: "Scheduled", value: pctOf(recurringCount, totalInterventions), subtitle: "Run on a fixed rhythm", icon: <ReloadOutlined />, tone: "accent" },
    ];

    const flagCounts: Record<string, number> = {
        all: interventions.length,
        compulsory: interventions.filter((i) => !!i.compulsory).length,
        recurring: recurringCount,
        subInterventions: interventions.filter((i) => !!i.hasSubInterventions).length,
        noOutcome: totalInterventions - outcomeDefinedCount,
        checkBack: checkBackCount,
    };
    const FLAG_CHIPS: Array<{ key: string; label: string }> = [
        { key: "all", label: "All" },
        { key: "noOutcome", label: "No outcome" },
        { key: "compulsory", label: "Compulsory" },
        { key: "recurring", label: "Scheduled" },
        { key: "subInterventions", label: "Sub-steps" },
        { key: "checkBack", label: "Check-back" },
    ];

    const sortedInterventions = useMemo(() => {
        const title = (i: InterventionDoc) => String(i.interventionTitle || "");
        const dept = (i: InterventionDoc) => managedDeptNameMap[String(i.departmentId || "")] || "";
        const updated = (i: InterventionDoc) => dayjs((i as any).updatedAt?.toDate?.() || (i as any).createdAt?.toDate?.() || 0).valueOf();
        const missing = (i: InterventionDoc) => Number(!i.outcomeDef?.intendedOutcome) + Number(!i.outcomeDef?.deliverable?.name);
        const sorters: Record<SetupSort, (a: InterventionDoc, b: InterventionDoc) => number> = {
            title: (a, b) => title(a).localeCompare(title(b)),
            setup: (a, b) => missing(b) - missing(a) || title(a).localeCompare(title(b)),
            updated: (a, b) => updated(b) - updated(a),
            department: (a, b) => dept(a).localeCompare(dept(b)) || title(a).localeCompare(title(b)),
        };
        return [...filteredInterventions].sort(sorters[sort]);
    }, [filteredInterventions, sort, managedDeptNameMap]);

    useEffect(() => setPage(1), [searchText, flagFilter, assignmentModeFilter, sort]);

    // Wider screens keep one intervention open; the first in view by default.
    useEffect(() => {
        if (isPhone || loading) return;
        if (!detailId || !sortedInterventions.some((i) => i.id === detailId)) setDetailId(sortedInterventions[0]?.id || null);
    }, [sortedInterventions, detailId, isPhone, loading]);

    const detailRecord = (interventions.find((i) => i.id === detailId) as any) || null;
    const PAGE = 10;
    const pageItems = sortedInterventions.slice((page - 1) * PAGE, page * PAGE);
    return (
        <div className="ws-page">
            <Helmet>
                <title>Interventions Manager | Smart Incubation</title>
                <meta
                    name="description"
                    content="Manage departmental intervention definitions, schedules, compulsory allocation, and milestone sub-steps."
                />
            </Helmet>

            {loading ? (
                <div style={{ minHeight: "100vh" }}>
                    <PageSkeleton variant='list' />
                </div>
            ) : (
                <>
                    <div data-guide="intervention-metrics" style={{ marginBottom: 12 }}>
                        <MetricsGrid gutter={[12, 12]} metrics={summaryMetrics} />
                    </div>

                    <DashboardFilterBar>
                        <div className="ws-toolbar ivx-toolbar" data-guide="intervention-filters">
                            <Input
                                className="ws-toolbar-search"
                                allowClear
                                prefix={<SearchOutlined />}
                                placeholder="Search intervention or department"
                                value={searchText}
                                onChange={(e) => setSearchText(e.target.value)}
                                aria-label="Search interventions"
                            />
                            <Select
                                className="ivx-frequency"
                                value={assignmentModeFilter}
                                onChange={setAssignmentModeFilter}
                                aria-label="Frequency"
                                options={[
                                    { value: "all", label: "All frequencies" },
                                    { value: "as-needed", label: "As needed" },
                                    { value: "weekly", label: "Weekly" },
                                    { value: "bi-weekly", label: "Every two weeks" },
                                    { value: "monthly", label: "Once a month" },
                                ]}
                            />
                            <Button
                                data-guide="add-intervention-action"
                                className="ws-toolbar-button"
                                type="primary"
                                icon={<PlusCircleOutlined />}
                                onClick={() => openModal()}
                            >
                                {isPhone ? "Add" : "Add Intervention"}
                            </Button>
                        </div>
                    </DashboardFilterBar>

                    <div className="ivx-chips" role="group" aria-label="Filter interventions">
                        {FLAG_CHIPS.map((chip) => (
                            <button
                                key={chip.key}
                                type="button"
                                className={`ivx-chip${flagFilter === chip.key ? " is-active" : ""}`}
                                aria-pressed={flagFilter === chip.key}
                                onClick={() => setFlagFilter(chip.key)}
                            >
                                {chip.label}
                                <span className="ivx-chip-count">{flagCounts[chip.key]}</span>
                            </button>
                        ))}
                    </div>

                    <div className="ws-layout" data-guide="interventions-table">
                        {(() => {
                            const list = (
                                <>
                                    <SortSelect value={sort} options={SETUP_SORTS.filter((o) => isParentDept || o.value !== "department")} onChange={setSort} label="Sort interventions" />
                                    {sortedInterventions.length === 0 ? (
                                        <Empty className="ws-list-empty" description={interventions.length ? "No interventions match these filters" : "No interventions set up yet"} />
                                    ) : (
                                        <>
                                            <div className="ws-rows" role="listbox" aria-label="Interventions">
                                                {pageItems.map((item) => {
                                                    const recurring = readSchedule(item).scheduleMode === "recurring";
                                                    const deptLabel = isParentDept ? managedDeptNameMap[String(item.departmentId || "")] : "";
                                                    const freq = displayPreset(item);
                                                    const meta = [deptLabel, FREQUENCY_TEXT[freq] || (recurring ? "Scheduled" : "As needed")].filter(Boolean).join(" · ");
                                                    return (
                                                        <button
                                                            key={item.id}
                                                            type="button"
                                                            role="option"
                                                            aria-selected={item.id === detailId}
                                                            className={`ws-row ivx-row${!isPhone && item.id === detailId ? " is-selected" : ""}`}
                                                            onClick={() => setDetailId(item.id)}
                                                        >
                                                            <span className="ws-row-main">
                                                                <span className="ws-row-name">{item.interventionTitle}</span>
                                                                <span className="ws-row-meta">{meta}</span>
                                                            </span>
                                                            <span className="ivx-row-tags">
                                                                {item.compulsory && <Tag color="red">Compulsory</Tag>}
                                                                {!item.outcomeDef?.intendedOutcome && <Tag color="orange">No outcome</Tag>}
                                                                {item.hasSubInterventions && !isPhone && <Tag color="cyan">Sub-steps</Tag>}
                                                            </span>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                            {sortedInterventions.length > PAGE && (
                                                <div className="ws-pagination">
                                                    <Pagination size="small" simple={isPhone} current={page} pageSize={PAGE} total={sortedInterventions.length} onChange={setPage} showSizeChanger={false} />
                                                </div>
                                            )}
                                        </>
                                    )}
                                </>
                            );
                            return isPhone ? <div>{list}</div> : <MotionCard>{list}</MotionCard>;
                        })()}

                        {!isPhone && (
                            <div className="ws-detail-sticky">
                                {detailRecord ? (
                                    <InterventionDetailPanel
                                        record={detailRecord}
                                        departmentLabel={managedDeptNameMap[String(detailRecord.departmentId || "")]}
                                        onEdit={(record) => openModal(record as unknown as InterventionDoc)}
                                        onDelete={(record) => handleDelete(record as unknown as InterventionDoc)}
                                    />
                                ) : (
                                    <MotionCard>
                                        <Empty className="ws-detail-empty" description="Select an intervention to see its set-up" />
                                    </MotionCard>
                                )}
                            </div>
                        )}
                    </div>

                    {isPhone && (
                        <Drawer
                            className="ws-drawer"
                            open={!!detailRecord}
                            onClose={() => setDetailId(null)}
                            placement="right"
                            width="100%"
                            title={null}
                            closable={false}
                        >
                            {detailRecord && (
                                <InterventionDetailPanel
                                    record={detailRecord}
                                    departmentLabel={managedDeptNameMap[String(detailRecord.departmentId || "")]}
                                    onEdit={(record) => {
                                        setDetailId(null);
                                        openModal(record as unknown as InterventionDoc);
                                    }}
                                    onDelete={(record) => {
                                        setDetailId(null);
                                        handleDelete(record as unknown as InterventionDoc);
                                    }}
                                    onBack={() => setDetailId(null)}
                                />
                            )}
                        </Drawer>
                    )}

                    <Modal
                        className="guide-intervention-modal"
                        centered
                        title={editId ? "Edit Intervention" : "New Intervention"}
                        open={modalOpen}
                        onCancel={() => {
                            setModalOpen(false);
                            setEditId(null);
                            setPrevCompulsory(false);
                            form.resetFields();
                        }}
                        onOk={() => form.submit()}
                        footer={null}
                        okText={editId ? "Update" : "Add"}
                        okButtonProps={{ className: "guide-intervention-submit" }}
                        confirmLoading={loading}
                        destroyOnClose
                        width={780}
                    >
                        {/* One flow for both: adding walks through the steps; editing opens on the
                            review, where each section can be changed on its own. */}
                        <InterventionWizard
                            key={editId || "new"}
                            mode={editId ? "edit" : "create"}
                            initial={
                                editId
                                    ? wizardInitialFrom(interventions.find((item) => item.id === editId))
                                    : undefined
                            }
                            departmentId={effectiveDeptId}
                            departmentName={effectiveDeptName || userDepartment}
                            existingTitles={interventions
                                .filter((item) => item.departmentId === effectiveDeptId && item.id !== editId)
                                .map((item) => item.interventionTitle)}
                            saving={loading}
                            onSubmit={(values: WizardValues) => onFinish(values)}
                            onCancel={() => {
                                setModalOpen(false);
                                setEditId(null);
                                setPrevCompulsory(false);
                            }}
                        />
                    </Modal>
                </>
            )}
        </div>
    );
};

export default InterventionsManager;
