import React, { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Button, Col, Grid, Modal, Row, Segmented, Skeleton, Space, Statistic, Steps, Tag, Typography } from "antd";
import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "@/firebase";
import { summariseDelivery, type DeliverySummary } from "@/services/interventionDeliverySummary";
import { ArrowLeftOutlined, DeleteOutlined, EditOutlined } from "@ant-design/icons";
import { Popconfirm } from "antd";
import { MotionCard } from "@/components/dashboards/metrics/Header";
import { OUTCOME_TYPE_LABELS, type OutcomeDef } from "@/services/evidenceModel";
import { InterventionImpactSection } from "@/components/interventions/ImpactSummary";
import { readSchedule, schedulePreset } from "@/lib/recurrence";

const { Text, Title } = Typography;

export type DetailRecord = {
    id: string;
    interventionTitle: string;
    departmentId?: string | null;
    compulsory?: boolean;
    scheduleMode?: string | null;
    recurring?: boolean;
    frequency?: string | null;
    recurrencePreset?: string | null;
    recurrenceFrequency?: string | null;
    recurrence?: { every?: number; unit?: string; strict?: boolean } | null;
    assignmentMode?: string | null;
    recurrenceStrict?: boolean | null;
    recurrenceEnd?: { mode?: string; cycles?: number | null; endDate?: any } | null;
    hasSubInterventions?: boolean;
    subInterventions?: Array<{ subId: string; title: string; defaultPlannedSessions?: number; active?: boolean; archivedAt?: any }>;
    subInterventionRotationMode?: "rotate" | "repeat";
    defaultPlannedSessions?: number;
    definitionVersion?: number;
    outcomeDef?: OutcomeDef | null;
};

type Props = {
    record: DetailRecord | null;
    departmentLabel?: string;
    onClose: () => void;
    onEdit: (record: DetailRecord) => void;
};

const SECTIONS = [
    { key: "overview", label: "Overview" },
    { key: "outcome", label: "Outcome" },
    { key: "checkback", label: "Check-back" },
    { key: "schedule", label: "Schedule" },
    { key: "structure", label: "Structure" },
    { key: "delivery", label: "Delivery" },
    { key: "impact", label: "Impact" },
] as const;
type SectionKey = (typeof SECTIONS)[number]["key"];

const FREQUENCY_LABELS: Record<string, string> = {
    "as-needed": "As needed",
    weekly: "Weekly",
    "bi-weekly": "Every two weeks",
    monthly: "Once a month",
};

const END_LABELS: Record<string, string> = {
    "fixed-cycles": "After a set number of cycles",
    "end-date": "On a specific date",
    "until-closed": "Until the HOD closes it",
    "programme-end": "Until the programme ends",
};

const toDate = (value: any): Date | null => {
    if (!value) return null;
    if (typeof value?.toDate === "function") return value.toDate();
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
};

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
    <div style={{ marginBottom: 14 }}>
        <Text type="secondary" style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 0.4, display: "block" }}>
            {label}
        </Text>
        <div>{children}</div>
    </div>
);

// Read only when the Delivery section is opened, then reused for a few minutes.
const DELIVERY_TTL_MS = 5 * 60 * 1000;
const deliveryCache = new Map<string, { at: number; value: DeliverySummary }>();

const DeliverySection: React.FC<{ interventionId: string }> = ({ interventionId }) => {
    const [summary, setSummary] = useState<DeliverySummary | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        const cached = deliveryCache.get(interventionId);
        if (cached && Date.now() - cached.at < DELIVERY_TTL_MS) {
            setSummary(cached.value);
            return;
        }
        setSummary(null);
        setFailed(false);
        const byIntervention = (name: string) =>
            getDocs(query(collection(db, name), where("interventionId", "==", interventionId)));
        Promise.all([
            byIntervention("assignedInterventions"),
            byIntervention("movDocuments").catch(() => null),
            byIntervention("outcomeFollowUps").catch(() => null),
        ])
            .then(([assignments, movs, followUps]) => {
                if (cancelled) return;
                const value = summariseDelivery(
                    assignments.docs.map((d) => d.data()),
                    movs?.docs.map((d) => d.data()) ?? [],
                    followUps?.docs.map((d) => d.data()) ?? []
                );
                deliveryCache.set(interventionId, { at: Date.now(), value });
                setSummary(value);
            })
            .catch((error) => {
                console.error("Could not load delivery figures", error);
                if (!cancelled) setFailed(true);
            });
        return () => { cancelled = true; };
    }, [interventionId]);

    if (failed) return <Text type="secondary">Delivery figures could not be loaded.</Text>;
    if (!summary) return <Skeleton active paragraph={{ rows: 4 }} />;

    const tile = (title: string, value: number, hint?: string) => (
        <Col xs={12} md={8} key={title}>
            <Statistic title={title} value={value} />
            {hint ? <Text type="secondary" style={{ fontSize: 11 }}>{hint}</Text> : null}
        </Col>
    );

    return (
        <Space direction="vertical" size={16} style={{ width: "100%" }}>
            <div>
                <Text type="secondary" style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 0.4 }}>Delivered</Text>
                <Row gutter={[12, 12]} style={{ marginTop: 6 }}>
                    {tile("Assigned", summary.assigned)}
                    {tile("In delivery", summary.inDelivery)}
                    {tile("Awaiting SME", summary.awaitingSme)}
                    {tile("Completed", summary.completed)}
                    {tile("Closed", summary.closed, "Support ended")}
                </Row>
            </div>
            <div>
                <Text type="secondary" style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 0.4 }}>Evidence</Text>
                <Row gutter={[12, 12]} style={{ marginTop: 6 }}>
                    {tile("MOV approved", summary.movApproved, "Proof of delivery")}
                    {tile("Deliverable received", summary.deliverableReceived, "A file was produced")}
                </Row>
            </div>
            <div>
                <Text type="secondary" style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 0.4 }}>Outcome</Text>
                <Row gutter={[12, 12]} style={{ marginTop: 6 }}>
                    {tile("Achieved", summary.outcomeAchieved)}
                    {tile("Partially", summary.outcomePartial)}
                    {tile("Not yet", summary.outcomeNotYet)}
                    {tile("Check-back due", summary.checkBackDue, "Waiting for an answer")}
                </Row>
            </div>
            <Text type="secondary" style={{ fontSize: 12 }}>
                Completed work is not counted as an achieved outcome. That needs a check-back.
            </Text>
        </Space>
    );
};

const NotSet: React.FC<{ text?: string }> = ({ text = "Not set" }) => <Text type="secondary">{text}</Text>;

/** One section of an intervention's definition; shared by the panel and the modal. */
const SectionContent: React.FC<{ record: DetailRecord; section: SectionKey; departmentLabel?: string; onEdit: (record: DetailRecord) => void }> = ({ record, section, departmentLabel, onEdit }) => {
    const def = record?.outcomeDef || null;
    const followUp = def?.followUp;
    const activeSubs = (record?.subInterventions || []).filter((s) => s.active !== false && !s.archivedAt);

    const renderSection = () => {
        switch (section) {
            case "overview":
                return (
                    <>
                        <Field label="Department">{departmentLabel || <NotSet />}</Field>
                        <Field label="Compulsory">
                            <Tag color={record.compulsory ? "red" : undefined} style={{ borderRadius: 999 }}>
                                {record.compulsory ? "Yes, for every accepted SME" : "No, assigned as needed"}
                            </Tag>
                        </Field>
                        <Field label="Definition version">v{record.definitionVersion || 1}</Field>
                    </>
                );
            case "outcome":
                return def && (def.deliverable?.name || def.intendedOutcome) ? (
                    <>
                        <Field label="Deliverable">
                            {def.deliverable?.name ? <Tag color="blue">{def.deliverable.name}</Tag> : <NotSet text="No deliverable" />}
                        </Field>
                        {def.deliverable?.description ? <Field label="Deliverable notes">{def.deliverable.description}</Field> : null}
                        <Field label="What should be different afterwards">
                            {def.intendedOutcome || <NotSet />}
                        </Field>
                        <Field label="Kind of change">
                            {def.outcomeType ? <Tag style={{ borderRadius: 999 }}>{OUTCOME_TYPE_LABELS[def.outcomeType]}</Tag> : <NotSet />}
                        </Field>
                        <Field label="Written by">{def.origin === "ai_suggested" ? "Chosen from an assistant suggestion" : "Written by your team"}</Field>
                    </>
                ) : (
                    <NotDefined onEdit={() => record && onEdit(record)} what="an outcome" />
                );
            case "checkback":
                return followUp?.required ? (
                    <>
                        <Field label="Check back">After {def?.followUpAfterDays || 60} days</Field>
                        <Field label="Who gives the update">
                            <Space size={6} wrap>
                                <Tag style={{ borderRadius: 999 }}>Facilitator</Tag>
                                {followUp.smeCheckIn ? <Tag style={{ borderRadius: 999 }}>The SME</Tag> : null}
                            </Space>
                        </Field>
                    </>
                ) : def?.intendedOutcome ? (
                    <Field label="Check back"><NotSet text="No check-back for this intervention" /></Field>
                ) : (
                    <NotDefined onEdit={() => record && onEdit(record)} what="a check-back" />
                );
            case "schedule": {
                const stored = readSchedule(record);
                // A recurring interval the screens don't offer (e.g. quarterly) shows as not set.
                const freq = schedulePreset(stored);
                const strict = stored.strict;
                const end = record.recurrenceEnd;
                const endDate = toDate(end?.endDate);
                return (
                    <>
                        <Field label="Frequency">{freq ? FREQUENCY_LABELS[freq] : <NotSet />}</Field>
                        {stored.scheduleMode === "recurring" ? (
                            <>
                                <Field label="Runs">
                                    {end?.mode ? END_LABELS[end.mode] || end.mode : END_LABELS["until-closed"]}
                                    {end?.mode === "fixed-cycles" && end.cycles ? ` (${end.cycles} cycles)` : ""}
                                    {end?.mode === "end-date" && endDate ? ` (${endDate.toLocaleDateString()})` : ""}
                                </Field>
                                <Field label="Expected every cycle">
                                    <Tag style={{ borderRadius: 999 }}>{strict === false ? "No, can be skipped" : "Yes"}</Tag>
                                </Field>
                            </>
                        ) : (
                            <Field label="More than once">
                                <Tag style={{ borderRadius: 999 }}>{stored.scheduleMode === "ad-hoc" ? "Yes, whenever needed" : "No, once only"}</Tag>
                            </Field>
                        )}
                        {!record.hasSubInterventions ? (
                            <Field label="Typical sessions">{record.defaultPlannedSessions || 1}</Field>
                        ) : null}
                    </>
                );
            }
            case "delivery":
                return <DeliverySection interventionId={record.id} />;
            case "impact":
                return <InterventionImpactSection interventionId={record.id} />;
            case "structure":
                return record.hasSubInterventions && activeSubs.length ? (
                    <>
                        <Field label="Steps, in delivery order">
                            <ol style={{ margin: 0, paddingLeft: 20 }}>
                                {activeSubs.map((sub) => (
                                    <li key={sub.subId} style={{ marginBottom: 4 }}>
                                        {sub.title}
                                        <Text type="secondary"> · {sub.defaultPlannedSessions || 1} session{(sub.defaultPlannedSessions || 1) === 1 ? "" : "s"}</Text>
                                    </li>
                                ))}
                            </ol>
                        </Field>
                        <Field label="Each new cycle">
                            {record.subInterventionRotationMode === "repeat" ? "Repeats the same step" : "Moves to the next step"}
                        </Field>
                    </>
                ) : (
                    <Field label="Structure">Single intervention, no breakdown</Field>
                );
        }
    };

    return <>{renderSection()}</>;
};

export const InterventionDetailModal: React.FC<Props> = ({ record, departmentLabel, onClose, onEdit }) => {
    const [section, setSection] = useState<SectionKey>("overview");
    const screens = Grid.useBreakpoint();
    const reduceMotion = useReducedMotion();
    const compact = !screens.md;

    // Every opening starts at the overview.
    useEffect(() => {
        if (record) setSection("overview");
    }, [record?.id]);

    const renderSection = () => (record ? <SectionContent record={record} section={section} departmentLabel={departmentLabel} onEdit={onEdit} /> : null);

    return (
        <Modal
            centered
            open={!!record}
            onCancel={onClose}
            width={820}
            destroyOnClose
            title={
                <Space direction="vertical" size={2}>
                    <Title level={5} style={{ margin: 0 }}>{record?.interventionTitle}</Title>
                    <Space size={6} wrap>
                        {record?.compulsory ? <Tag color="red" style={{ marginInlineEnd: 0 }}>Compulsory</Tag> : null}
                        <Tag color={record && readSchedule(record).scheduleMode === "recurring" ? "geekblue" : "blue"} style={{ marginInlineEnd: 0 }}>
                            {record && readSchedule(record).scheduleMode === "recurring" ? "Scheduled" : "As needed"}
                        </Tag>
                    </Space>
                </Space>
            }
            footer={[
                <Button key="close" shape="round" onClick={onClose}>Close</Button>,
                <Button key="edit" type="primary" shape="round" icon={<EditOutlined />} onClick={() => record && onEdit(record)}>
                    Edit
                </Button>,
            ]}
        >
            <Row gutter={[24, 16]} style={{ minHeight: compact ? undefined : 320 }}>
                <Col xs={24} md={7}>
                    {compact ? (
                        <div style={{ overflowX: "auto" }}>
                            <Segmented
                                value={section}
                                onChange={(value) => setSection(value as SectionKey)}
                                options={SECTIONS.map((s) => ({ value: s.key, label: s.label }))}
                            />
                        </div>
                    ) : (
                        <Steps
                            direction="vertical"
                            size="small"
                            current={SECTIONS.findIndex((s) => s.key === section)}
                            onChange={(index) => setSection(SECTIONS[index].key)}
                            items={SECTIONS.map((s) => ({
                                title: s.label,
                                // Sections are places to visit, not stages to finish: no ticks.
                                status: s.key === section ? "process" : "wait",
                            }))}
                        />
                    )}
                </Col>
                <Col xs={24} md={17}>
                    <AnimatePresence mode="wait" initial={false}>
                        <motion.div
                            key={section}
                            initial={{ opacity: 0, x: reduceMotion ? 0 : 12 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: reduceMotion ? 0 : -12 }}
                            transition={{ duration: reduceMotion ? 0 : 0.14 }}
                        >
                            {renderSection()}
                        </motion.div>
                    </AnimatePresence>
                </Col>
            </Row>
        </Modal>
    );
};

const NotDefined: React.FC<{ what: string; onEdit: () => void }> = ({ what, onEdit }) => (
    <Space direction="vertical" size={8}>
        <Text type="secondary">This intervention has no {what} yet.</Text>
        <Button shape="round" icon={<EditOutlined />} onClick={onEdit}>Set it now</Button>
    </Space>
);

/**
 * The same definition as a workspace detail panel: beside the list on wider
 * screens, full screen with a back bar on phones (onBack).
 */
export const InterventionDetailPanel: React.FC<{
    record: DetailRecord;
    departmentLabel?: string;
    onEdit: (record: DetailRecord) => void;
    onDelete?: (record: DetailRecord) => void;
    onBack?: () => void;
}> = ({ record, departmentLabel, onEdit, onDelete, onBack }) => {
    const [section, setSection] = useState<SectionKey>("overview");
    const reduceMotion = useReducedMotion();
    useEffect(() => setSection("overview"), [record.id]);
    const recurring = readSchedule(record).scheduleMode === "recurring";
    const freq = schedulePreset(readSchedule(record));
    return (
        <div className={onBack ? "ws-detail ws-phone-detail" : "ws-detail"}>
            <MotionCard>
                {onBack && (
                    <div className="ws-sheet-bar">
                        <button type="button" className="ws-sheet-back" onClick={onBack} aria-label="Back to interventions">
                            <ArrowLeftOutlined />
                        </button>
                        <span className="ws-sheet-bar-title">Intervention</span>
                    </div>
                )}
                <header className="ws-detail-head">
                    <div className="ws-detail-identity">
                        <h2 className="ws-detail-name">{record.interventionTitle}</h2>
                        <div className="ws-detail-sub">
                            {[departmentLabel, freq ? FREQUENCY_LABELS[freq] : null, `v${record.definitionVersion || 1}`].filter(Boolean).join(" · ")}
                        </div>
                        <div className="ws-detail-tags">
                            {record.compulsory ? <Tag color="red">Compulsory</Tag> : null}
                            <Tag color={recurring ? "geekblue" : "blue"}>{recurring ? "Scheduled" : "As needed"}</Tag>
                            {record.hasSubInterventions ? <Tag color="cyan">Sub-steps</Tag> : null}
                            {!record.outcomeDef?.intendedOutcome ? <Tag color="orange">No outcome yet</Tag> : null}
                        </div>
                    </div>
                    <div className="ws-detail-actions">
                        <Button type="primary" icon={<EditOutlined />} onClick={() => onEdit(record)}>Edit</Button>
                        {onDelete ? (
                            <Popconfirm
                                title="Delete intervention?"
                                description="This permanently removes the intervention definition."
                                okText="Delete"
                                okType="danger"
                                onConfirm={() => onDelete(record)}
                            >
                                <Button danger icon={<DeleteOutlined />} aria-label="Delete intervention">Delete</Button>
                            </Popconfirm>
                        ) : null}
                    </div>
                </header>
                <div className="ws-detail-tabs">
                    <Segmented
                        block={!onBack}
                        value={section}
                        onChange={(value) => setSection(value as SectionKey)}
                        options={SECTIONS.map((s) => ({ value: s.key, label: s.label }))}
                    />
                    <div className="ws-detail-pane">
                        <motion.div
                            key={`${record.id}-${section}`}
                            className="ivx-section"
                            initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.2 }}
                        >
                            <SectionContent record={record} section={section} departmentLabel={departmentLabel} onEdit={onEdit} />
                        </motion.div>
                    </div>
                </div>
            </MotionCard>
        </div>
    );
};

export default InterventionDetailModal;
