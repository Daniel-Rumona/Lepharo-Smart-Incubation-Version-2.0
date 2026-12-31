import React, { useEffect, useMemo, useRef, useState } from "react";
import {
    Button,
    Card,
    Col,
    Row,
    Segmented,
    Select,
    Space,
    Spin,
    message,
} from "antd";
import Highcharts from "highcharts";
import "highcharts/highcharts-more";
import dayjs, { type Dayjs } from "dayjs";
import isoWeek from "dayjs/plugin/isoWeek";
import {
    AppstoreOutlined,
    CloseOutlined,
    FieldTimeOutlined,
    RadarChartOutlined,
    RiseOutlined,
    StarOutlined,
    TeamOutlined,
    WarningOutlined,
} from "@ant-design/icons";
import {
    collection,
    getDocs,
    onSnapshot,
    query,
    where,
} from "firebase/firestore";

import { db } from "@/firebase";
import { useFullIdentity } from "@/hooks/useFullIdentity";
import { DashboardFilterBar } from "@/components/dashboards/metrics/Header";
import { MetricTile } from "@/components/dashboards/metrics/MetricTile";
import { useActiveProgramId } from "@/lib/useActiveProgramId";
import { useIsMobile } from "@/hooks/useIsMobile";
import DepartmentReportExport from "@/components/reports/DepartmentReportExport";
import PageSkeleton from "@/components/shared/PageSkeleton";
import { dedupeAssignments } from "@/utils/reportGroupAssignments";
import { useDashboardDateRange } from "@/lib/useDashboardDateRange";
import { ChartSpecRenderer } from "@/components/ai/ChartSpecRenderer";
import type { ChartSpec } from "@/services/aiAssistantService";
import ReachAnalytics from "@/components/reports/ReachAnalytics";
import { MilestoneJourneyButton } from "@/components/milestone-journey/MilestoneJourney";
import { filterReportRecords } from "@/utils/reportVisibility";
import { rollupReportAssignments } from "@/utils/reportGroupAssignments";

import BottlenecksReportView from "./components/BottlenecksReportView";
import FacilitatorsReportView from "./components/FacilitatorsReportView";
import OverviewReportView from "./components/OverviewReportView";
import "./reporting-mobile.css";
import type {
    AssignedIntervention,
    DepartmentScopeOption,
    ParticipantProfile,
    ReportingView,
} from "./reportingTypes";
import {
    average,
    cardStyle,
    inRangeInclusive,
    isOverdueAt,
    isReportCompleted,
    METRIC_TONES,
    reportLifecycleStatus,
    tsToDayjs,
    turnaroundDays,
} from "./reportingUtils";

dayjs.extend(isoWeek);



const VIEW_OPTIONS: Array<{ label: string; value: ReportingView; icon: React.ReactNode }> = [
    { label: "Overview", value: "Overview", icon: <AppstoreOutlined /> },
    { label: "Facilitators", value: "Facilitators", icon: <TeamOutlined /> },
    { label: "Reach", value: "Reach", icon: <RadarChartOutlined /> },
    { label: "Bottlenecks", value: "Bottlenecks", icon: <WarningOutlined /> },
];

const ReportingDashboard: React.FC = () => {
    const isMobile = useIsMobile();
    const {
        user,
        loading: identityLoading,
    } = useFullIdentity();

    const {
        activeProgramId,
        isAllPrograms,
    } = useActiveProgramId();

    const [rows, setRows] = useState<
        AssignedIntervention[]
    >([]);

    const [participants, setParticipants] =
        useState<
            Record<string, ParticipantProfile>
        >({});

    const [loading, setLoading] =
        useState(true);

    // The reporting period comes from the period control in the top bar, shared
    // with the other dashboards. "All time" has no bounds, so it becomes
    // everything up to today (as on the M&E reports page).
    const { range: dashboardRange } = useDashboardDateRange();
    const dateRange = useMemo<[Dayjs, Dayjs]>(
        () => dashboardRange ?? [dayjs("2000-01-01").startOf("day"), dayjs().endOf("day")],
        [dashboardRange]
    );

    // Skeletons for a moment after the period changes, so the new figures
    // arrive as a reload rather than numbers silently swapping.
    const [rangeChanging, setRangeChanging] = useState(false);
    const firstRange = useRef(true);
    useEffect(() => {
        if (firstRange.current) {
            firstRange.current = false;
            return;
        }
        setRangeChanging(true);
        const timer = window.setTimeout(() => setRangeChanging(false), 350);
        return () => window.clearTimeout(timer);
    }, [dateRange]);

    const [view, setView] =
        useState<ReportingView>("Overview");

    const [aiChart, setAiChart] =
        useState<ChartSpec | null>(null);

    const [aiLoading, setAiLoading] =
        useState(false);

    const [
        participantsLoading,
        setParticipantsLoading,
    ] = useState(true);

    const [
        childDepartments,
        setChildDepartments,
    ] = useState<DepartmentScopeOption[]>(
        []
    );

    const [
        departmentScope,
        setDepartmentScope,
    ] = useState<string>("all");

    useEffect(() => {
        let cancelled = false;

        const loadChildren = async () => {
            if (!user?.departmentId) {
                if (!cancelled) {
                    setChildDepartments([]);
                }

                return;
            }

            try {
                const snap =
                    await getDocs(
                        query(
                            collection(
                                db,
                                "departments"
                            )
                        )
                    );

                if (cancelled) return;

                setChildDepartments(
                    snap.docs
                        .map(
                            (
                                department
                            ) => ({
                                id: department.id,
                                name: String(
                                    (
                                        department.data() as any
                                    )
                                        .name ||
                                    (
                                        department.data() as any
                                    )
                                        .departmentName ||
                                    (
                                        department.data() as any
                                    ).title ||
                                    department.id
                                ).trim(),
                                parentDepartmentId:
                                    String(
                                        (
                                            department.data() as any
                                        )
                                            .parentDepartmentId ||
                                        (
                                            department.data() as any
                                        )
                                            .parentDeptId ||
                                        ""
                                    ).trim(),
                            })
                        )
                        .filter(
                            (
                                department
                            ) =>
                                department.parentDepartmentId ===
                                user.departmentId
                        )
                        .map(
                            ({
                                id,
                                name,
                            }) => ({
                                id,
                                name,
                            })
                        )
                        .sort((a, b) =>
                            a.name.localeCompare(
                                b.name
                            )
                        )
                );
            } catch (error) {
                console.warn(
                    "[ReportingDashboard] failed to load child departments",
                    error
                );

                if (!cancelled) {
                    setChildDepartments(
                        []
                    );
                }
            }
        };

        void loadChildren();

        return () => {
            cancelled = true;
        };
    }, [user?.departmentId]);

    const accessibleDepartmentIds =
        useMemo(
            () => [
                ...(user?.departmentId
                    ? [
                        String(
                            user.departmentId
                        ),
                    ]
                    : []),
                ...childDepartments.map(
                    (department) =>
                        department.id
                ),
            ],
            [
                childDepartments,
                user?.departmentId,
            ]
        );

    useEffect(() => {
        if (identityLoading) return;

        if (!user?.departmentId) {
            setLoading(false);
            return;
        }

        const departmentBatches:
            string[][] = [];

        for (
            let index = 0;
            index <
            accessibleDepartmentIds.length;
            index += 10
        ) {
            departmentBatches.push(
                accessibleDepartmentIds.slice(
                    index,
                    index + 10
                )
            );
        }

        if (!departmentBatches.length) {
            setRows([]);
            setLoading(false);
            return;
        }

        setLoading(true);

        const rowsByBatch =
            new Map<
                number,
                AssignedIntervention[]
            >();

        const applyRows = () => {
            const list =
                // Duplicate copies (same SME, intervention and cycle) count once.
                dedupeAssignments(
                    filterReportRecords(
                        Array.from(
                            rowsByBatch.values()
                        ).flat(),
                        user?.email
                    )
                ) as AssignedIntervention[];

            const missingProgramId =
                list.filter(
                    (item) =>
                        !item.programId
                ).length;

            if (missingProgramId > 0) {
                console.warn(
                    `[ReportingDashboard] ${missingProgramId} docs missing programId. Those will NEVER match a program filter.`
                );
            }

            list.sort((a, b) => {
                const ta =
                    tsToDayjs(
                        a.completedAt ||
                        a.createdAt
                    )?.valueOf() ?? 0;

                const tb =
                    tsToDayjs(
                        b.completedAt ||
                        b.createdAt
                    )?.valueOf() ?? 0;

                return tb - ta;
            });

            setRows(list);
            setLoading(false);
        };

        const unsubs =
            departmentBatches.map(
                (
                    departmentIds,
                    batchIndex
                ) => {
                    const constraints: any[] =
                        [
                            where(
                                "departmentId",
                                "in",
                                departmentIds
                            ),
                        ];

                    if (
                        activeProgramId
                    ) {
                        constraints.push(
                            where(
                                "programId",
                                "==",
                                activeProgramId
                            )
                        );
                    }

                    return onSnapshot(
                        query(
                            collection(
                                db,
                                "assignedInterventions"
                            ),
                            ...constraints
                        ),
                        (snap) => {
                            rowsByBatch.set(
                                batchIndex,
                                snap.docs.map(
                                    (doc) => ({
                                        id: doc.id,
                                        ...(doc.data() as any),
                                    })
                                ) as AssignedIntervention[]
                            );

                            applyRows();
                        },
                        (error) => {
                            console.error(
                                "[ReportingDashboard] error loading interventions",
                                error
                            );

                            setLoading(
                                false
                            );
                        }
                    );
                }
            );

        return () =>
            unsubs.forEach((unsub) =>
                unsub()
            );
    }, [
        accessibleDepartmentIds,
        activeProgramId,
        identityLoading,
        user?.departmentId,
        user?.email,
    ]);

    useEffect(() => {
        if (identityLoading) return;

        setParticipantsLoading(true);

        const qParticipants =
            query(
                collection(
                    db,
                    "participants"
                )
            );

        const unsub =
            onSnapshot(
                qParticipants,
                (snap) => {
                    const next: Record<
                        string,
                        ParticipantProfile
                    > = {};

                    snap.docs.forEach(
                        (docSnap) => {
                            const data =
                                {
                                    id: docSnap.id,
                                    ...(docSnap.data() as any),
                                } as ParticipantProfile;

                            if (
                                filterReportRecords(
                                    [data],
                                    user?.email
                                ).length
                            ) {
                                next[
                                    docSnap.id
                                ] = data;
                            }
                        }
                    );

                    setParticipants(
                        next
                    );

                    setParticipantsLoading(
                        false
                    );
                },
                (error) => {
                    console.warn(
                        "[ReportingDashboard] error loading participants",
                        error
                    );

                    setParticipantsLoading(
                        false
                    );
                }
            );

        return () => unsub();
    }, [identityLoading, user?.email]);

    const scopedRows =
        useMemo(() => {
            const departmentId =
                departmentScope ===
                    "my"
                    ? user?.departmentId
                    : departmentScope;

            const sourceRows =
                departmentScope ===
                    "all"
                    ? rows
                    : rows.filter(
                        (row) =>
                            String(
                                row.departmentId ||
                                ""
                            ) ===
                            String(
                                departmentId ||
                                ""
                            )
                    );

            return rollupReportAssignments(
                sourceRows,
                reportLifecycleStatus
            ).map((rollup) => {
                const earliest = [
                    ...rollup.members,
                ].sort(
                    (a, b) =>
                        (tsToDayjs(
                            a.createdAt
                        )?.valueOf() ||
                            0) -
                        (tsToDayjs(
                            b.createdAt
                        )?.valueOf() ||
                            0)
                )[0];

                const latestCompleted =
                    [
                        ...rollup.members,
                    ].sort(
                        (a, b) =>
                            (tsToDayjs(
                                b.completedAt ||
                                b.updatedAt
                            )?.valueOf() ||
                                0) -
                            (tsToDayjs(
                                a.completedAt ||
                                a.updatedAt
                            )?.valueOf() ||
                                0)
                    )[0];

                return {
                    ...rollup.record,
                    id: rollup.key,
                    status:
                        rollup.status,
                    assignmentStatus:
                        rollup.status,
                    createdAt:
                        earliest?.createdAt ||
                        rollup.record
                            .createdAt,
                    completedAt:
                        rollup.status ===
                            "completed"
                            ? latestCompleted?.completedAt ||
                            latestCompleted?.updatedAt ||
                            rollup.record
                                .completedAt
                            : rollup.record
                                .completedAt,
                    reportGroupMembers:
                        rollup.members,
                } as AssignedIntervention;
            });
        }, [
            departmentScope,
            rows,
            user?.departmentId,
        ]);

    const journeyDepartmentIds =
        useMemo(() => {
            if (
                departmentScope ===
                "all"
            ) {
                return accessibleDepartmentIds;
            }

            return [
                String(
                    departmentScope ===
                        "my"
                        ? user?.departmentId ||
                        ""
                        : departmentScope
                ),
            ].filter(Boolean);
        }, [
            accessibleDepartmentIds,
            departmentScope,
            user?.departmentId,
        ]);

    const filteredRows =
        useMemo(() => {
            return scopedRows.filter(
                (row) => {
                    const groupMembers =
                        row.reportGroupMembers ||
                        [row];

                    return groupMembers.some(
                        (member) => {
                            const date =
                                tsToDayjs(
                                    member.completedAt
                                ) ||
                                tsToDayjs(
                                    member.createdAt
                                );

                            return (
                                !!date &&
                                inRangeInclusive(
                                    date,
                                    dateRange[0],
                                    dateRange[1]
                                )
                            );
                        }
                    );
                }
            );
        }, [scopedRows, dateRange]);

    // Intervention Health follows the reporting period like the rest of the
    // page: interventions assigned or completed in the period, and how many
    // of them are done.
    const neededTotal =
        filteredRows.length;

    const completedTotal =
        filteredRows.filter(
            isReportCompleted
        ).length;

    const remainingTotal = Math.max(
        neededTotal - completedTotal,
        0
    );

    const overdueTotal =
        scopedRows.filter((row) =>
            isOverdueAt(
                row,
                dateRange[1]
            )
        ).length;

    const completedInRange =
        filteredRows.filter(
            isReportCompleted
        );

    const uniqueSmesHelped =
        new Set(
            filteredRows
                .map(
                    (row) =>
                        row.participantId ||
                        row.beneficiaryName
                )
                .filter(Boolean)
        ).size;

    const avgTurnaround = average(
        completedInRange.map(
            (row) =>
                turnaroundDays(row) ??
                NaN
        )
    );

    const avgFeedback = average(
        filteredRows
            .map((row) =>
                Number(
                    row.feedback?.rating
                )
            )
            .filter(Number.isFinite)
    );

    const completionRate =
        filteredRows.length
            ? Math.round(
                (completedInRange.length /
                    filteredRows.length) *
                100
            )
            : 0;

    if (identityLoading) {
        return (
            <div style={{ padding: isMobile ? "8px 12px" : "10px 24px" }}>
                <PageSkeleton variant="analytics" tiles={5} />
            </div>
        );
    }

    // Data loading (first load or a programme change) or the period just changed:
    // keep the filters usable and show skeletons in place of the figures.
    const busy = loading || rangeChanging;

    return (
        <div
            className={isMobile ? "reporting-dashboard reporting-dashboard-mobile" : "reporting-dashboard"}
            style={{
                padding: isMobile ? "8px 12px" : "10px 24px",
            }}
        >


            <Row
                gutter={isMobile ? [10, 10] : [16, 16]}
                wrap
                style={{
                    marginBottom: 16,
                    marginTop: isMobile ? 8 : 16,
                    width: "100%",
                }}
            >
                {[
                    {
                        title: "SMEs Reached",
                        mobileTitle: "SMEs reached",
                        value:
                            uniqueSmesHelped,
                        icon: (
                            <TeamOutlined />
                        ),
                        tone: METRIC_TONES.reach,
                    },
                    {
                        title:
                            "Completion Rate",
                        mobileTitle: "Completion",
                        value: `${completionRate}%`,
                        icon: (
                            <RiseOutlined />
                        ),
                        tone: METRIC_TONES.completion,
                    },
                    {
                        title:
                            "Avg Turnaround",
                        mobileTitle: "Turnaround",
                        value:
                            avgTurnaround
                                ? `${avgTurnaround} days`
                                : "0 days",
                        icon: (
                            <FieldTimeOutlined />
                        ),
                        tone: METRIC_TONES.turnaround,
                    },
                    {
                        title:
                            "Avg Feedback",
                        mobileTitle: "Feedback",
                        value:
                            avgFeedback
                                ? `${avgFeedback}/5`
                                : "No ratings",
                        icon: (
                            <StarOutlined />
                        ),
                        tone: METRIC_TONES.feedback,
                    },
                    {
                        title:
                            "Overdue Carryover",
                        mobileTitle: "Overdue",
                        value:
                            overdueTotal,
                        icon: (
                            <WarningOutlined />
                        ),
                        tone: METRIC_TONES.overdue,
                    },
                    // Phones show two tiles (the app-wide rule): reach and completion.
                ].slice(0, isMobile ? 2 : undefined).map((metric, index, all) => (
                    <Col
                        {...(isMobile
                            ? { span: index === all.length - 1 && all.length % 2 ? 24 : 12 }
                            : { flex: "1 1 210px" })}
                        key={
                            metric.title
                        }
                    >
                        <MetricTile
                            loading={busy}
                            compact={isMobile}
                            mobileTitle={metric.mobileTitle}
                            title={
                                metric.title
                            }
                            value={
                                metric.value
                            }
                            icon={
                                metric.icon
                            }
                            tone={
                                metric.tone
                            }
                        />
                    </Col>
                ))}
            </Row>

            <DashboardFilterBar marginBottom={16}>
                <Row
                    gutter={[12, 12]}
                    align="middle"
                    style={{
                        width: "100%",
                        margin: 0,
                    }}
                >
                    {/* View */}
                    <Col
                        {...(isMobile ? { span: 24 } : { flex: "2 1 460px" })}
                        style={{
                            minWidth: 0,
                        }}
                    >
                        <Segmented
                            block
                            className="reporting-view-segmented"
                            value={view}
                            onChange={(value) =>
                                setView(value as ReportingView)
                            }
                            // Phones: icon over the word, so all four names
                            // fit instead of being cut to "Ove...".
                            options={VIEW_OPTIONS.map((option) => ({
                                value: option.value,
                                label: isMobile ? (
                                    <span className="reporting-view-option">
                                        {option.icon}
                                        <span>{option.label}</span>
                                    </span>
                                ) : (
                                    option.label
                                ),
                                icon: isMobile ? undefined : option.icon,
                            }))}
                            style={{
                                width: "100%",
                            }}
                        />
                    </Col>
                    {/* Department report */}
                    <Col {...(isMobile ? { span: 12 } : { flex: "0 0 auto" })}>
                        <DepartmentReportExport range={dateRange} block={isMobile} />
                    </Col>

                    {/* Department */}
                    {childDepartments.length > 0 && (
                        <Col
                            {...(isMobile
                                ? { span: 24, order: 3 }
                                : { flex: "1 1 180px" })}
                            style={{
                                minWidth: 0,
                            }}
                        >
                            <Select
                                value={departmentScope}
                                onChange={(value) =>
                                    setDepartmentScope(
                                        String(value)
                                    )
                                }
                                style={{
                                    width: "100%",
                                }}
                                options={[
                                    {
                                        label: "All",
                                        value: "all",
                                    },
                                    {
                                        label: String(
                                            user?.departmentName ||
                                            "My Department"
                                        ),
                                        value: "my",
                                    },
                                    ...childDepartments.map(
                                        (department) => ({
                                            label: department.name,
                                            value: department.id,
                                        })
                                    ),
                                ]}
                            />
                        </Col>
                    )}

                    {/* Milestone Journey */}
                    <Col
                        {...(isMobile ? { span: 12 } : { flex: "0 0 auto" })}
                        style={{
                            minWidth: 0,
                        }}
                    >
                        <div
                            className="reporting-filter-control"
                            style={{}}
                        >
                            <MilestoneJourneyButton
                                scope="operations"
                                dateRange={dateRange}
                                departmentId={journeyDepartmentIds[0]}
                                departmentIds={journeyDepartmentIds}
                                programId={
                                    isAllPrograms
                                        ? null
                                        : activeProgramId
                                }
                            />
                        </div>
                    </Col>

                </Row>
            </DashboardFilterBar>

            {(aiChart ||
                aiLoading) && (
                    <Row
                        gutter={16}
                        style={{
                            marginBottom: 16,
                        }}
                    >
                        <Col xs={24}>
                            <Card
                                style={
                                    cardStyle
                                }
                                title="Asked"
                                extra={
                                    <Button
                                        type="text"
                                        size="small"
                                        icon={
                                            <CloseOutlined />
                                        }
                                        onClick={() =>
                                            setAiChart(
                                                null
                                            )
                                        }
                                        aria-label="Dismiss AI chart"
                                    />
                                }
                            >
                                {aiLoading ? (
                                    <div
                                        style={{
                                            display:
                                                "flex",
                                            justifyContent:
                                                "center",
                                            padding: 40,
                                        }}
                                    >
                                        <Spin />
                                    </div>
                                ) : (
                                    aiChart && (
                                        <ChartSpecRenderer
                                            chart={
                                                aiChart
                                            }
                                            height={
                                                340
                                            }
                                        />
                                    )
                                )}
                            </Card>
                        </Col>
                    </Row>
                )}

            {busy && (
                <PageSkeleton
                    variant="analytics"
                    tiles={0}
                />
            )}

            {!busy && view ===
                "Overview" && (
                    <OverviewReportView
                        filteredRows={
                            filteredRows
                        }
                        scopedRows={
                            scopedRows
                        }
                        dateRange={
                            dateRange
                        }
                        neededTotal={
                            neededTotal
                        }
                        completedTotal={
                            completedTotal
                        }
                        remainingTotal={
                            remainingTotal
                        }
                    />
                )}

            {!busy && view ===
                "Facilitators" && (
                    <FacilitatorsReportView
                        filteredRows={
                            filteredRows
                        }
                        dateRange={
                            dateRange
                        }
                    />
                )}

            {!busy && view === "Reach" && (
                <ReachAnalytics
                    rows={
                        filteredRows
                    }
                    participants={
                        participants
                    }
                    loading={
                        loading ||
                        participantsLoading
                    }
                    departmentId={
                        user?.departmentId ||
                        ""
                    }
                    isMain={
                        childDepartments.length >
                        0
                    }
                    departmentOptions={[
                        ...(user?.departmentId
                            ? [
                                {
                                    value: String(
                                        user.departmentId
                                    ),
                                    label: String(
                                        user.departmentName ||
                                        "My Department"
                                    ),
                                },
                            ]
                            : []),
                        ...childDepartments.map(
                            (
                                department
                            ) => ({
                                value: department.id,
                                label: department.name,
                            })
                        ),
                    ]}
                />
            )}

            {!busy && view ===
                "Bottlenecks" && (
                    <BottlenecksReportView
                        filteredRows={
                            filteredRows
                        }
                        dateRange={
                            dateRange
                        }
                    />
                )}
        </div>
    );
};

export default ReportingDashboard;
