import React, { useEffect, useMemo, useState } from "react";
import { Alert, Button, Card, Col, Dropdown, Empty, Progress, Row, Segmented, Space, Table, Tag, Typography, message, theme } from "antd";
import type { ColumnsType } from "antd/es/table";
import {
    AlertOutlined,
    AppstoreOutlined,
    BookOutlined,
    CheckCircleOutlined,
    DownloadOutlined,
    FilePdfOutlined,
    FilePptOutlined,
    FileWordOutlined,
    SafetyCertificateOutlined,
    ScheduleOutlined,
    TeamOutlined,
    TrophyOutlined,
} from "@ant-design/icons";
import Highcharts from "highcharts";
import HighchartsReact from "highcharts-react-official";
import dayjs, { type Dayjs } from "dayjs";
import { collection, getDocs, query, where } from "firebase/firestore";

import { db } from "@/firebase";
import { DashboardLoader } from "@/components/layout/DashboardLoader";
import { DashboardFilterBar } from "@/components/dashboards/metrics/Header";
import { MetricTile, type MetricTone } from "@/components/dashboards/metrics/MetricTile";
import MobileCardList, { type MobileCardContent } from "@/components/shared/MobileCardList";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useDashboardDateRange } from "@/lib/useDashboardDateRange";
import { useFullIdentity } from "@/hooks/useFullIdentity";
import { reportFileName } from "@/utils/reportFileName";
import type { DepartmentReportFormat } from "@/lib/departmentReports/exports";
import type { Training } from "@/components/trainings/trainingStorage";
import type { TrainingCertificate } from "@/components/trainings/certification";
import { planSessionLabel } from "@/components/trainings/trainingPlan";
import {
    buildTrainingView,
    pct,
    useTrainingProgram,
    type SmeRow,
    type TrainingView,
} from "@/components/dashboards/training/useTrainingProgram";
import { cardStyle, REPORT_COLORS, visibleDataLabels, withLabels } from "../universal/reportingUtils";
import "../universal/reporting-mobile.css";

const { Text } = Typography;

type ReportTab = "Overview" | "Attendance" | "Courses" | "Follow-ups";

type SessionStat = {
    key: string;
    title: string;
    date: Date | null;
    facilitator: string;
    invited: number;
    attended: number;
    rate: number | null;
};

const attendanceColor = (rate: number | null) =>
    rate === null ? "default" : rate >= 75 ? "green" : rate >= 50 ? "gold" : "red";

const rateTag = (rate: number | null) => (
    <Tag color={attendanceColor(rate)} style={{ marginInlineEnd: 0 }}>
        {rate === null ? "No sessions" : `${rate}%`}
    </Tag>
);

const sessionStats = (view: TrainingView): SessionStat[] =>
    view.held
        .map((s) => {
            const invited = s.invites.length;
            const attended = s.invites.filter((i) => i.attendance?.status === "attended").length;
            return {
                key: s.plan.id,
                title: planSessionLabel(s.plan),
                date: s.start,
                facilitator: s.plan.deliveredBy || s.plan.facilitatorName || "—",
                invited,
                attended,
                rate: invited ? pct(attended, invited) : null,
            };
        })
        .sort((a, b) => (a.date?.getTime() || 0) - (b.date?.getTime() || 0));

/**
 * The reports page when a training is the active programme. The programme
 * report counts interventions, which a training doesn't have, so it showed
 * zeros; this reports enrolment, delivery, attendance, course progress and
 * certificates for the training in the reporting period instead.
 */
export default function TrainingReport({ training }: { training: Training }) {
    const { token } = theme.useToken();
    const isMobile = useIsMobile();
    const { data, loading, error, reload } = useTrainingProgram(training);
    const { user } = useFullIdentity();
    const [exporting, setExporting] = useState<DepartmentReportFormat | null>(null);
    const [tab, setTab] = useState<ReportTab>("Overview");

    const { range: dashboardRange } = useDashboardDateRange();
    const range = useMemo<[Dayjs, Dayjs]>(
        () => dashboardRange ?? [dayjs(training.durationStart || "2000-01-01").startOf("day"), dayjs().endOf("day")],
        [dashboardRange, training.durationStart]
    );

    // Certificates are Training Academy records; a department that can see the
    // training but not them just gets no certificate tile.
    const [certificates, setCertificates] = useState<TrainingCertificate[] | null>(null);
    useEffect(() => {
        let cancelled = false;
        getDocs(query(collection(db, "trainingCertificates"), where("trainingId", "==", training.id)))
            .then((snap) => {
                if (!cancelled)
                    setCertificates(snap.docs.map((d) => ({ ...(d.data() as Omit<TrainingCertificate, "id">), id: d.id })));
            })
            .catch(() => !cancelled && setCertificates(null));
        return () => {
            cancelled = true;
        };
    }, [training.id]);

    const view = useMemo(
        () => (data ? buildTrainingView(data, training, [range[0].toDate(), range[1].toDate()]) : null),
        [data, training, range]
    );
    const sessions = useMemo(() => (view ? sessionStats(view) : []), [view]);

    // PDF, PowerPoint or Word, from the same figures as this page.
    const exportReport = async (format: DepartmentReportFormat) => {
        if (!data) return;
        setExporting(format);
        const hide = message.loading("Building the training report…", 0);
        try {
            const [{ buildTrainingReport }, { exportDepartmentReport }] = await Promise.all([
                import("@/lib/departmentReports/buildTrainingReport"),
                import("@/lib/departmentReports/exports"),
            ]);
            const report = buildTrainingReport({
                training,
                data,
                certificates,
                range,
                preparedBy: (user as any)?.name || (user as any)?.email || "—",
                departmentName: (user as any)?.departmentName || undefined,
            });
            // e.g. "AI Skills Training Report - November 2026"
            await exportDepartmentReport(report, format, reportFileName({ programme: training.name, report: "Training Report", start: range[0], end: range[1] }));
            message.success("Training report exported.");
        } catch (err) {
            console.error(err);
            message.error("Could not export the training report.");
        } finally {
            hide();
            setExporting(null);
        }
    };

    if (loading) return <DashboardLoader label="Preparing the training report" />;
    if (error || !view)
        return (
            <Alert
                type="error"
                showIcon
                style={{ margin: 24 }}
                message={error || "Could not load this training."}
                description="Training enrolments are visible to Training Academy staff and programme staff. If you should see this training, ask an administrator to check your access."
                action={<Button onClick={reload}>Retry</Button>}
            />
        );

    const hasCourses = view.courses.length > 0;
    const unscheduled = view.live.filter((s) => !s.booked).length;
    const scheduled = view.live.length - unscheduled;
    const issued = certificates?.filter((c) => c.status === "issued" && c.issuedAt && !dayjs(c.issuedAt).isBefore(range[0]) && !dayjs(c.issuedAt).isAfter(range[1]));
    const awaitingSignature = certificates?.filter((c) => c.status === "pending_signature").length || 0;

    const metrics: Array<{ title: string; mobileTitle: string; value: React.ReactNode; icon: React.ReactNode; tone: MetricTone }> = [
        { title: "Enrolled SMEs", mobileTitle: "Enrolled", value: view.enrolled.length, icon: <TeamOutlined />, tone: "accent" },
        {
            title: "Attendance",
            mobileTitle: "Attendance",
            value: view.attendanceRate === null ? "—" : `${view.attendanceRate}%`,
            icon: <CheckCircleOutlined />,
            tone: "success",
        },
        {
            title: "Sessions Held",
            mobileTitle: "Sessions held",
            value: `${view.held.length} / ${scheduled}`,
            icon: <ScheduleOutlined />,
            tone: "info",
        },
    ];
    if (hasCourses)
        metrics.push(
            {
                title: "Course Completion",
                mobileTitle: "Courses",
                value: view.courseAverage === null ? "—" : `${view.courseAverage}%`,
                icon: <BookOutlined />,
                tone: "warning",
            },
            {
                title: "Assessment Average",
                mobileTitle: "Assessments",
                value: view.averageScore === null ? "—" : `${view.averageScore}%`,
                icon: <TrophyOutlined />,
                tone: "neutral",
            }
        );
    if (issued)
        metrics.push({
            title: "Certificates Issued",
            mobileTitle: "Certificates",
            value: issued.length,
            icon: <SafetyCertificateOutlined />,
            tone: "success",
        });

    const tabs: Array<{ label: string; value: ReportTab; icon: React.ReactNode }> = [
        { label: "Overview", value: "Overview", icon: <AppstoreOutlined /> },
        { label: "Attendance", value: "Attendance", icon: <CheckCircleOutlined /> },
        ...(hasCourses ? [{ label: "Courses", value: "Courses" as ReportTab, icon: <BookOutlined /> }] : []),
        { label: "Follow-ups", value: "Follow-ups", icon: <AlertOutlined /> },
    ];
    const activeTab: ReportTab = tabs.some((t) => t.value === tab) ? tab : "Overview";

    const chartBase: Highcharts.Options = {
        chart: { backgroundColor: "transparent", height: isMobile ? 300 : 360, ...(isMobile ? { spacing: [8, 4, 8, 4] } : {}) },
        title: { text: undefined },
        credits: { enabled: false },
        tooltip: { shared: true },
    };

    // A training can run dozens of sessions. A handful are shown one bar each;
    // beyond that they are added up by week (periods up to about six weeks) or
    // by month (longer periods, e.g. year to date), so the chart fits instead
    // of scrolling. Only a very long run of months still scrolls sideways.
    const crowded = sessions.length > (isMobile ? 4 : 8);
    const grouping: "session" | "week" | "month" = !crowded
        ? "session"
        : range[1].diff(range[0], "day") <= 45
          ? "week"
          : "month";
    const buckets = (() => {
        const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
        if (grouping === "session")
            return sessions.map((s) => ({
                label: s.date ? dayjs(s.date).format("DD MMM") : s.title,
                heading: escape(s.title),
                detail: `${s.date ? dayjs(s.date).format("ddd DD MMM YYYY") : ""}${s.facilitator !== "—" ? ` · ${escape(s.facilitator)}` : ""}`,
                invited: s.invited,
                attended: s.attended,
                rate: s.rate ?? 0,
            }));
        const unit = grouping === "week" ? "week" : "month";
        // Weeks start on Monday.
        const startOf = (d: Date) =>
            unit === "week" ? dayjs(d).startOf("day").subtract((dayjs(d).day() + 6) % 7, "day") : dayjs(d).startOf("month");
        const dated = sessions.filter((s) => s.date);
        if (!dated.length) return [];
        // Every week or month from the first session to the last, so a gap in
        // delivery shows as a gap rather than disappearing.
        const first = startOf(dated[0].date!);
        const last = startOf(dated[dated.length - 1].date!);
        const rows: Array<{ label: string; heading: string; detail: string; invited: number; attended: number; rate: number; count: number; start: Dayjs }> = [];
        for (let cursor = first; !cursor.isAfter(last); cursor = cursor.add(1, unit)) {
            rows.push({
                start: cursor,
                label: unit === "week" ? cursor.format("DD MMM") : cursor.format(range[0].year() === range[1].year() ? "MMM" : "MMM YY"),
                heading: unit === "week" ? `Week of ${cursor.format("DD MMM YYYY")}` : cursor.format("MMMM YYYY"),
                detail: "",
                invited: 0,
                attended: 0,
                rate: 0,
                count: 0,
            });
        }
        dated.forEach((s) => {
            const start = startOf(s.date!);
            const row = rows.find((r) => r.start.isSame(start, "day"));
            if (!row) return;
            row.invited += s.invited;
            row.attended += s.attended;
            row.count += 1;
        });
        return rows.map((r) => ({
            ...r,
            rate: r.invited ? pct(r.attended, r.invited) : 0,
            detail: r.count ? `${r.count} session${r.count === 1 ? "" : "s"} held` : "No sessions held",
        }));
    })();
    const showNumbers = buckets.length <= (isMobile ? 4 : grouping === "session" ? 8 : 12);
    // A year of months fits even on a phone; only longer runs scroll.
    const scrolls = buckets.length > (isMobile ? 12 : 24);
    const labelled = <T extends Highcharts.SeriesOptionsType>(series: T, format?: string): T =>
        ({ ...series, dataLabels: showNumbers ? visibleDataLabels(format) : { enabled: false } }) as T;
    const attendanceChart: Highcharts.Options = {
        ...chartBase,
        chart: {
            ...chartBase.chart,
            // The fixed axis is painted over the scrolling plot, so it needs a
            // solid background or bars scrolled past show through it.
            ...(scrolls
                ? {
                      backgroundColor: token.colorBgContainer,
                      scrollablePlotArea: { minWidth: buckets.length * (isMobile ? 44 : 40) + 120, scrollPositionX: 1, opacity: 1 },
                  }
                : {}),
        },
        xAxis: {
            categories: buckets.map((b) => b.label),
            labels: {
                rotation: buckets.length > (isMobile ? 4 : 12) ? -45 : 0,
                style: { textOverflow: "ellipsis", width: isMobile ? 70 : 120 },
            },
        },
        yAxis: [
            { min: 0, allowDecimals: false, title: { text: isMobile ? undefined : "People" } },
            { min: 0, max: 100, tickPositions: isMobile ? [0, 50, 100] : [0, 25, 50, 75, 100], opposite: true, labels: { format: "{value}%" }, title: { text: isMobile ? undefined : "Attendance" } },
        ],
        tooltip: {
            shared: true,
            useHTML: true,
            formatter: function () {
                const ctx = this as unknown as { points?: Array<{ point: { index: number } }>; point?: { index: number } };
                const index = ctx.points?.[0]?.point.index ?? ctx.point?.index ?? 0;
                const b = buckets[index];
                if (!b) return false;
                return `<div style="max-width:260px;white-space:normal"><b>${b.heading}</b><br/>`
                    + `<span style="opacity:.7">${b.detail}</span><br/>`
                    + `Invited: <b>${b.invited}</b> · Attended: <b>${b.attended}</b><br/>Attendance: <b>${b.rate}%</b></div>`;
            },
        },
        plotOptions: {
            column: { borderWidth: 0, pointPadding: 0.05, groupPadding: buckets.length > 12 ? 0.12 : 0.2 },
            spline: { marker: { radius: buckets.length > 12 ? 3 : 4 } },
        },
        series: [
            labelled({ type: "column", name: "Invited", data: buckets.map((b) => b.invited), color: REPORT_COLORS.assigned }),
            labelled({ type: "column", name: "Attended", data: buckets.map((b) => b.attended), color: REPORT_COLORS.completed }),
            labelled({ type: "spline", name: "Attendance", data: buckets.map((b) => b.rate), color: REPORT_COLORS.pending, yAxis: 1 }, "{y}%"),
        ],
    };

    const courseChart: Highcharts.Options = {
        ...chartBase,
        chart: { ...chartBase.chart, type: "bar", height: isMobile ? Math.max(220, view.courses.length * 56 + 90) : 360 },
        xAxis: { categories: view.courses.map((c) => c.title), ...(isMobile ? { labels: { style: { width: 110, textOverflow: "ellipsis" } } } : {}) },
        yAxis: { min: 0, max: 100, title: { text: isMobile ? undefined : "Average completion %" } },
        plotOptions: { bar: { dataLabels: visibleDataLabels("{y}%") } },
        series: [withLabels({ type: "bar", name: "Average completion", data: view.courses.map((c) => c.average), color: REPORT_COLORS.completed })],
    };

    const bar = (label: string, count: number, total: number, color: string) => (
        <div key={label} style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Text style={{ width: isMobile ? 104 : 120, flexShrink: 0, fontSize: 13 }}>{label}</Text>
            <Progress percent={pct(count, total)} showInfo={false} strokeColor={color} trailColor={token.colorFillSecondary} size="small" style={{ flex: 1, margin: 0 }} />
            <Text strong style={{ width: 34, textAlign: "right", flexShrink: 0, fontSize: 13 }}>
                {count}
            </Text>
        </div>
    );

    const periodLabel = `${range[0].format("DD MMM")} – ${range[1].format("DD MMM YYYY")}`;
    const smeAttendanceRate = (r: SmeRow) => (r.held ? pct(r.attended, r.held) : null);

    const smeColumns: ColumnsType<SmeRow> = [
        {
            title: "SME",
            key: "sme",
            render: (_, r) => (
                <div>
                    <Text strong>{r.sme.name}</Text>
                    {r.sme.companyName && r.sme.companyName !== r.sme.name ? (
                        <div>
                            <Text type="secondary" style={{ fontSize: 12 }}>
                                {r.sme.companyName}
                            </Text>
                        </div>
                    ) : null}
                </div>
            ),
            sorter: (a, b) => a.sme.name.localeCompare(b.sme.name),
        },
        { title: "Sessions", key: "sessions", align: "right", render: (_, r) => `${r.attended} / ${r.held}` },
        { title: "People", key: "people", align: "right", render: (_, r) => `${r.peopleAttended} / ${r.peopleInvited}` },
        {
            title: "Attendance",
            key: "rate",
            align: "right",
            render: (_, r) => rateTag(smeAttendanceRate(r)),
            sorter: (a, b) => (smeAttendanceRate(a) ?? -1) - (smeAttendanceRate(b) ?? -1),
        },
    ];

    const sessionColumns: ColumnsType<SessionStat> = [
        { title: "Session", dataIndex: "title" },
        { title: "Date", key: "date", render: (_, s) => (s.date ? dayjs(s.date).format("DD MMM YYYY") : "—") },
        { title: "Facilitator", dataIndex: "facilitator" },
        { title: "Invited", dataIndex: "invited", align: "right" },
        { title: "Attended", dataIndex: "attended", align: "right" },
        { title: "Rate", key: "rate", align: "right", render: (_, s) => rateTag(s.rate) },
    ];

    const courseColumns: ColumnsType<SmeRow> = [
        smeColumns[0],
        {
            title: "Course completion",
            key: "course",
            render: (_, r) =>
                r.coursePercent === null ? <Text type="secondary">No login</Text> : <Progress percent={r.coursePercent} size="small" style={{ margin: 0, minWidth: 120 }} />,
            sorter: (a, b) => (a.coursePercent ?? -1) - (b.coursePercent ?? -1),
        },
        {
            title: "Assessment average",
            key: "score",
            align: "right",
            render: (_, r) => (r.averageScore === null ? "—" : `${r.averageScore}%`),
            sorter: (a, b) => (a.averageScore ?? -1) - (b.averageScore ?? -1),
        },
    ];

    const rowsCard = <T extends object>(
        title: string,
        rows: T[],
        getKey: (row: T) => string,
        columns: ColumnsType<T>,
        renderCard: (row: T) => MobileCardContent,
        emptyText: string
    ) => (
        <Card style={cardStyle} title={title}>
            {isMobile ? (
                <MobileCardList data={rows} getKey={getKey} pageSize={6} emptyText={emptyText} renderCard={renderCard} />
            ) : (
                <Table<T>
                    rowKey={getKey}
                    size="small"
                    dataSource={rows}
                    columns={columns}
                    pagination={{ pageSize: 8, hideOnSinglePage: true }}
                    locale={{ emptyText }}
                />
            )}
        </Card>
    );

    const smeCard = (r: SmeRow) => ({
        title: r.sme.name,
        subtitle: r.sme.companyName && r.sme.companyName !== r.sme.name ? r.sme.companyName : r.sme.email,
        badge: rateTag(smeAttendanceRate(r)),
        fields: [
            { label: "Sessions attended", value: `${r.attended} / ${r.held}` },
            { label: "People attended", value: `${r.peopleAttended} / ${r.peopleInvited}` },
            ...(hasCourses
                ? [
                      { label: "Course completion", value: r.coursePercent === null ? "No login" : `${r.coursePercent}%` },
                      { label: "Assessment average", value: r.averageScore === null ? "—" : `${r.averageScore}%` },
                  ]
                : []),
        ],
    });

    return (
        <div className={isMobile ? "reporting-dashboard reporting-dashboard-mobile" : "reporting-dashboard"} style={{ padding: isMobile ? "8px 12px" : "10px 24px" }}>
            <Row gutter={isMobile ? [10, 10] : [16, 16]} style={{ marginBottom: 16, marginTop: isMobile ? 8 : 16 }}>
                {/* Phones: two tiles (the app-wide rule), enrolled and attendance. */}
                {metrics.slice(0, isMobile ? 2 : undefined).map((m, index, all) => (
                    <Col key={m.title} {...(isMobile ? { span: index === all.length - 1 && all.length % 2 ? 24 : 12 } : { flex: "1 1 190px" })}>
                        <MetricTile title={m.title} mobileTitle={m.mobileTitle} compact={isMobile} value={m.value} icon={m.icon} tone={m.tone} />
                    </Col>
                ))}
            </Row>

            <DashboardFilterBar marginBottom={16}>
                <Row gutter={[12, 12]} align="middle" style={{ width: "100%", margin: 0 }}>
                    <Col {...(isMobile ? { span: 24 } : { flex: "2 1 460px" })} style={{ minWidth: 0 }}>
                        <Segmented
                            block
                            className="reporting-view-segmented"
                            value={activeTab}
                            onChange={(value) => setTab(value as ReportTab)}
                            options={tabs.map((t) => ({
                                value: t.value,
                                label: isMobile ? (
                                    <span className="reporting-view-option">
                                        {t.icon}
                                        <span>{t.label}</span>
                                    </span>
                                ) : (
                                    t.label
                                ),
                                icon: isMobile ? undefined : t.icon,
                            }))}
                        />
                    </Col>
                    <Col {...(isMobile ? { span: 24 } : { flex: "0 0 auto" })}>
                        <Dropdown
                            trigger={["click"]}
                            disabled={!!exporting}
                            menu={{
                                onClick: ({ key }) => exportReport(key as DepartmentReportFormat),
                                items: [
                                    { key: "pdf", icon: <FilePdfOutlined />, label: "PDF" },
                                    { key: "pptx", icon: <FilePptOutlined />, label: "PowerPoint" },
                                    { key: "docx", icon: <FileWordOutlined />, label: "Word" },
                                ],
                            }}
                        >
                            <Button icon={<DownloadOutlined />} block={isMobile} loading={!!exporting}>
                                Export report
                            </Button>
                        </Dropdown>
                    </Col>
                </Row>
            </DashboardFilterBar>

            {activeTab === "Overview" && (
                <Row gutter={[16, 16]}>
                    <Col xs={24} xl={14}>
                        <Card style={cardStyle} title={`Attendance by ${grouping}`} extra={isMobile ? undefined : <Text type="secondary" style={{ fontSize: 12 }}>{periodLabel}</Text>}>
                            {sessions.length ? (
                                <>
                                <HighchartsReact highcharts={Highcharts} options={attendanceChart} />
                                {grouping !== "session" || scrolls ? (
                                    <Text type="secondary" style={{ display: "block", fontSize: 12 }}>
                                        {grouping !== "session" ? `${sessions.length} sessions added up by ${grouping}. ` : ""}
                                        {scrolls ? "Scroll the chart sideways for earlier ones. " : ""}
                                        {isMobile ? "Tap" : "Hover over"} a bar for the figures; the Attendance tab lists every session.
                                    </Text>
                                ) : null}
                                </>
                            ) : (
                                <Empty description={view.upcoming.length ? "No sessions held in this period yet" : "No sessions in this period"} />
                            )}
                        </Card>
                    </Col>
                    <Col xs={24} xl={10}>
                        <Space direction="vertical" size={16} style={{ width: "100%" }}>
                            <Card style={cardStyle} title="Delivery against plan">
                                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                                    {bar("Held", view.held.length, view.live.length, REPORT_COLORS.completed)}
                                    {bar("Upcoming", view.upcoming.length, view.live.length, REPORT_COLORS.assigned)}
                                    {bar("Not held yet", Math.max(scheduled - view.held.length - view.upcoming.length, 0), view.live.length, REPORT_COLORS.overdue)}
                                    {bar("Not scheduled", unscheduled, view.live.length, REPORT_COLORS.pending)}
                                </div>
                                <Text type="secondary" style={{ display: "block", marginTop: 12, fontSize: 12 }}>
                                    {view.plan.length} session{view.plan.length === 1 ? "" : "s"} planned for this training · {dayjs(training.durationStart).format("DD MMM YYYY")} – {dayjs(training.durationEnd).format("DD MMM YYYY")}
                                </Text>
                            </Card>
                            <Card style={cardStyle} title="Enrolment">
                                <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                                    {bar("Enrolled", view.enrolled.length, view.enrolled.length + view.discontinued, REPORT_COLORS.completed)}
                                    {bar("Portal login", view.withLogin.length, view.enrolled.length, REPORT_COLORS.assigned)}
                                    {bar("Discontinued", view.discontinued, view.enrolled.length + view.discontinued, REPORT_COLORS.overdue)}
                                    {issued ? bar("Certified", issued.length, view.enrolled.length, REPORT_COLORS.pending) : null}
                                </div>
                                {awaitingSignature ? (
                                    <Text type="secondary" style={{ display: "block", marginTop: 12, fontSize: 12 }}>
                                        {awaitingSignature} certificate{awaitingSignature === 1 ? "" : "s"} awaiting signature
                                    </Text>
                                ) : null}
                            </Card>
                        </Space>
                    </Col>
                </Row>
            )}

            {activeTab === "Attendance" && (
                <Row gutter={[16, 16]}>
                    <Col xs={24} xl={12}>
                        {rowsCard("Attendance by SME", view.rows, (r) => r.sme.id, smeColumns, smeCard, "No enrolled SMEs")}
                    </Col>
                    <Col xs={24} xl={12}>
                        {rowsCard(
                            "Sessions held",
                            sessions,
                            (s) => s.key,
                            sessionColumns,
                            (s) => ({
                                title: s.title,
                                subtitle: [s.date ? dayjs(s.date).format("DD MMM YYYY") : null, s.facilitator !== "—" ? s.facilitator : null].filter(Boolean).join(" · "),
                                badge: rateTag(s.rate),
                                fields: [
                                    { label: "Invited", value: s.invited },
                                    { label: "Attended", value: s.attended },
                                ],
                            }),
                            "No sessions held in this period"
                        )}
                    </Col>
                </Row>
            )}

            {activeTab === "Courses" && hasCourses && (
                <Row gutter={[16, 16]}>
                    <Col xs={24} xl={12}>
                        <Card style={cardStyle} title="Average completion by course">
                            <HighchartsReact highcharts={Highcharts} options={courseChart} />
                            <Text type="secondary" style={{ display: "block", fontSize: 12 }}>
                                {view.passRate === null ? "No assessments taken yet." : `${view.passRate}% of assessment attempts passed.`}
                            </Text>
                        </Card>
                    </Col>
                    <Col xs={24} xl={12}>
                        {rowsCard("Course progress by SME", view.rows, (r) => r.sme.id, courseColumns, (r) => ({
                            title: r.sme.name,
                            subtitle: r.sme.companyName && r.sme.companyName !== r.sme.name ? r.sme.companyName : undefined,
                            badge: <Tag style={{ marginInlineEnd: 0 }}>{r.coursePercent === null ? "No login" : `${r.coursePercent}%`}</Tag>,
                            fields: [
                                { label: "Course completion", value: r.coursePercent === null ? "No login" : `${r.coursePercent}%` },
                                { label: "Assessment average", value: r.averageScore === null ? "—" : `${r.averageScore}%` },
                            ],
                        }), "No enrolled SMEs")}
                    </Col>
                </Row>
            )}

            {activeTab === "Follow-ups" &&
                rowsCard(
                    `SMEs needing follow-up (${view.attention.length})`,
                    view.attention,
                    (r) => r.sme.id,
                    [
                        smeColumns[0],
                        {
                            title: "Why",
                            key: "flags",
                            render: (_, r) => (
                                <Space size={[4, 4]} wrap>
                                    {r.flags.map((f) => (
                                        <Tag key={f} color="orange">
                                            {f}
                                        </Tag>
                                    ))}
                                </Space>
                            ),
                        },
                        smeColumns[3],
                    ],
                    (r) => ({
                        title: r.sme.name,
                        subtitle: r.sme.companyName && r.sme.companyName !== r.sme.name ? r.sme.companyName : r.sme.email,
                        badge: rateTag(smeAttendanceRate(r)),
                        note: (
                            <Space size={[4, 4]} wrap>
                                {r.flags.map((f) => (
                                    <Tag key={f} color="orange">
                                        {f}
                                    </Tag>
                                ))}
                            </Space>
                        ),
                    }),
                    "No SMEs need follow-up"
                )}
        </div>
    );
}
