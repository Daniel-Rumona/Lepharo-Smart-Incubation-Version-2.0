import { useEffect, useMemo, useState } from 'react'
import '../riskRegister.css'
import {
    Button,
    Col,
    Progress,
    Row,
    Segmented,
    Space,
    Tag,
    Typography,
    theme
} from 'antd'
import {
    ApartmentOutlined,
    ArrowLeftOutlined,
    ClockCircleOutlined,
    DeploymentUnitOutlined,
    FileDoneOutlined,
    FileProtectOutlined,
    HistoryOutlined,
    MessageOutlined,
    SafetyCertificateOutlined
} from '@ant-design/icons'
import dayjs from 'dayjs'
import { useNavigate } from 'react-router-dom'

import type {
    BounceStatus,
    CommunicationAttempt,
    OperationalChallenge,
    ReminderEmailLog,
    SMERow
} from '../types'
import CompliancePanel from './CompliancePanel'
import DepartmentServiceCollapse from './DepartmentServiceCollapse'
import FlaggedReasonsPanel from './FlaggedReasonsPanel'
import { isOverdueForService } from '../riskEngine'
import { getRiskTag } from './riskPresentation'
import CommunicationPanel from './CommunicationPanel'
import { EntityAvatar } from '@/components/workspace'

const { Text } = Typography

type Section =
    | 'overview'
    | 'services'
    | 'compliance'
    | 'communication'

export type SMEDetailPanelProps = {
    row: SMERow | null
    /** Room kept clear at the header's right, e.g. for a modal's close button. */
    headerInsetRight?: number
    /** Shown between the header and the section tabs, e.g. the suggested next step. */
    nextStep?: React.ReactNode
    /** Phone layout: a back bar, the actions on their own row and tabs without icons. */
    onBack?: () => void
    isDepartmentScopedView: boolean
    resolvedProgramId?: string
    scopedDepartmentId?: string
    scopedDepartmentName?: string
    getSMEChallenges: (
        participantId: string
    ) => OperationalChallenge[]
    getCommunicationAttempts: (
        participantId: string
    ) => Array<CommunicationAttempt & { attemptedAt?: any }>
    getReminderEmails: (
        participantId: string
    ) => ReminderEmailLog[]
    getBounceStatus: (
        participantId: string
    ) => BounceStatus | undefined
}

function SummaryItem({
    icon,
    label,
    children
}: {
    icon: React.ReactNode
    label: string
    children: React.ReactNode
}) {
    const { token } = theme.useToken()

    return (
        <div
            style={{
                // Fill the column, so the four boxes in a row match the tallest.
                height: '100%',
                minHeight: 78,
                padding: 11,
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: 11,
                background: token.colorFillQuaternary
            }}
        >
            <Space size={6}>
                <span
                    style={{
                        color: token.colorPrimary,
                        display: 'inline-flex'
                    }}
                >
                    {icon}
                </span>
                <Text
                    type="secondary"
                    style={{ fontSize: 11 }}
                >
                    {label}
                </Text>
            </Space>

            <div style={{ marginTop: 7 }}>{children}</div>
        </div>
    )
}

/** One SME's risk detail: header, section tabs and the chosen section. Used in the register's right panel and, on narrow screens, in a modal. */
export default function SMEDetailPanel({
    row,
    headerInsetRight = 0,
    nextStep,
    onBack,
    isDepartmentScopedView,
    resolvedProgramId,
    scopedDepartmentId,
    scopedDepartmentName,
    getSMEChallenges,
    getCommunicationAttempts,
    getReminderEmails,
    getBounceStatus
}: SMEDetailPanelProps) {
    const { token } = theme.useToken()
    const navigate = useNavigate()
    const [section, setSection] = useState<Section>('overview')

    useEffect(() => {
        setSection('overview')
    }, [row?.key])

    const communicationCount = useMemo(() => {
        if (!row) return 0

        return (
            getCommunicationAttempts(row.participantId).length +
            getReminderEmails(row.participantId).length
        )
    }, [
        row,
        getCommunicationAttempts,
        getReminderEmails
    ])

    if (!row) return null

    const coveragePercent = row.expectedDepartmentsCount
        ? Math.round(
            (row.servicedDepartmentsCount /
                row.expectedDepartmentsCount) *
            100
        )
        : 0

    const documentsCompleted = Number(row.docsCompleted || 0)
    const documentsTotal = Number(row.docsTotal || 0)
    const documentsMissing = Math.max(
        0,
        documentsTotal - documentsCompleted
    )

    const sections: Array<{
        key: Section
        label: string
        icon: React.ReactNode
    }> = [
            {
                key: 'overview',
                label: 'Overview',
                icon: <SafetyCertificateOutlined />
            },
            {
                key: 'services',
                label: onBack ? `Services ${row.expectedDepartmentsCount}` : `Services (${row.expectedDepartmentsCount})`,
                icon: <ApartmentOutlined />
            },
            {
                key: 'compliance',
                label: onBack
                    ? `Docs ${documentsCompleted}/${documentsTotal}`
                    : `Compliance (${documentsCompleted}/${documentsTotal})`,
                icon: <FileProtectOutlined />
            },
            {
                key: 'communication',
                label: onBack ? `Comms ${communicationCount}` : `Communication (${communicationCount})`,
                icon: <MessageOutlined />
            }
        ]

    const joined = row.dateJoined ? dayjs(row.dateJoined).format('D MMM YYYY') : null
    const lastAccess = row.hasAccessedSystem
        ? row.lastSystemAccessDate
            ? `last signed in ${dayjs(row.lastSystemAccessDate).format('D MMM YYYY')}`
            : 'has signed in'
        : 'never signed in'

    return (
        <div className={onBack ? 'rr-detail is-phone' : 'rr-detail'} style={{ minWidth: 0 }}>
            {onBack && (
                <div className="ws-sheet-bar">
                    <button type="button" className="ws-sheet-back" onClick={onBack} aria-label="Back to SMEs">
                        <ArrowLeftOutlined />
                    </button>
                    <span className="ws-sheet-bar-title">Risk detail</span>
                </div>
            )}

            <div className="rr-head" style={{ paddingRight: onBack ? 0 : headerInsetRight }}>
                <EntityAvatar name={row.smeName} photo={row.photoUrl} size={onBack ? 52 : 48} />

                <div className="rr-head-identity">
                    <Text strong className="rr-head-name">
                        {row.smeName}
                    </Text>
                    <Text type="secondary" className="rr-head-sub">
                        {[row.ownerName || 'Owner not recorded', joined && `joined ${joined}`].filter(Boolean).join(' · ')}
                    </Text>
                    <div className="rr-head-tags">
                        {getRiskTag(row.riskLevel, `${row.riskScore}/100`)}
                        <Tag bordered={false} style={{ marginInlineEnd: 0, borderRadius: 999 }}>
                            Group {row.currentGroup || '—'}
                        </Tag>
                        <Tag
                            bordered={false}
                            color={row.hasAccessedSystem ? 'blue' : 'default'}
                            style={{ marginInlineEnd: 0, borderRadius: 999 }}
                        >
                            {lastAccess.charAt(0).toUpperCase() + lastAccess.slice(1)}
                        </Tag>
                    </div>
                </div>

                {row.applicationId && (
                    <Button
                        className="rr-head-action"
                        icon={<DeploymentUnitOutlined />}
                        onClick={() => navigate(`/twin/${row.applicationId}`)}
                    >
                        Open digital twin
                    </Button>
                )}
            </div>

            {nextStep}

            <div className="rr-tabs">
                <Segmented<Section>
                    block={!onBack}
                    value={section}
                    onChange={setSection}
                    options={sections.map(item => ({
                        value: item.key,
                        label: item.label,
                        icon: onBack ? undefined : item.icon
                    }))}
                />
            </div>

            <div className="rr-pane" style={{ marginTop: 14, minHeight: onBack ? 0 : 340 }}>
                {section === 'overview' && (
                    <Space
                        direction="vertical"
                        size={14}
                        style={{ width: '100%' }}
                    >
                        <Row gutter={[10, 10]}>
                            <Col xs={12} lg={6}>
                                <SummaryItem
                                    icon={
                                        <ApartmentOutlined />
                                    }
                                    label={
                                        isDepartmentScopedView
                                            ? 'Service progress'
                                            : 'Coverage'
                                    }
                                >
                                    <Text
                                        strong
                                        style={{
                                            fontSize: 16
                                        }}
                                    >
                                        {
                                            row.servicedDepartmentsCount
                                        }
                                        /
                                        {
                                            row.expectedDepartmentsCount
                                        }
                                    </Text>

                                    <Progress
                                        percent={
                                            coveragePercent
                                        }
                                        showInfo={false}
                                        size="small"
                                        style={{
                                            marginTop: 6
                                        }}
                                    />
                                </SummaryItem>
                            </Col>

                            <Col xs={12} lg={6}>
                                <SummaryItem
                                    icon={
                                        <FileDoneOutlined />
                                    }
                                    label="Intervention touches"
                                >
                                    <Text
                                        strong
                                        style={{
                                            fontSize: 16
                                        }}
                                    >
                                        {row.totalTouches}
                                    </Text>
                                    <Text
                                        type="secondary"
                                        style={{
                                            display: 'block',
                                            fontSize: 11
                                        }}
                                    >
                                        {row.completedTouches}{' '}
                                        completed
                                    </Text>
                                </SummaryItem>
                            </Col>

                            <Col xs={12} lg={6}>
                                <SummaryItem
                                    icon={
                                        <ClockCircleOutlined />
                                    }
                                    label="Last service"
                                >
                                    {/* How long ago, red once overdue; the date and expected interval underneath. */}
                                    <Text
                                        strong
                                        type={isOverdueForService(row) ? 'danger' : undefined}
                                        style={{ fontSize: 16 }}
                                    >
                                        {row.lastInterventionDate
                                            ? `${row.daysSinceLastService} day${row.daysSinceLastService === 1 ? '' : 's'} ago`
                                            : 'Never'}
                                    </Text>
                                    <Text
                                        type="secondary"
                                        style={{ display: 'block', fontSize: 11 }}
                                    >
                                        {[
                                            row.lastInterventionDate
                                                ? dayjs(row.lastInterventionDate).format('D MMM YYYY')
                                                : 'No service yet',
                                            row.expectedServiceIntervalDays
                                                ? `due every ${row.expectedServiceIntervalDays} days`
                                                : null
                                        ]
                                            .filter(Boolean)
                                            .join(' · ')}
                                    </Text>
                                </SummaryItem>
                            </Col>
                            <Col xs={12} lg={6}>
                                <SummaryItem icon={<FileProtectOutlined />} label="Documents">
                                    <Text
                                        strong
                                        type={documentsMissing > 0 ? 'warning' : undefined}
                                        style={{ fontSize: 16 }}
                                    >
                                        {documentsCompleted}/{documentsTotal}
                                    </Text>
                                    <Text type="secondary" style={{ display: 'block', fontSize: 11 }}>
                                        {documentsMissing > 0 ? `${documentsMissing} outstanding` : 'All in order'}
                                    </Text>
                                </SummaryItem>
                            </Col>
                        </Row>

                        <FlaggedReasonsPanel
                            row={row}
                            isDepartmentScopedView={
                                isDepartmentScopedView
                            }
                            resolvedProgramId={
                                resolvedProgramId
                            }
                            scopedDepartmentId={
                                scopedDepartmentId
                            }
                            scopedDepartmentName={
                                scopedDepartmentName
                            }
                            bounceStatus={getBounceStatus(
                                row.participantId
                            )}
                        />
                    </Space>
                )}

                {section === 'services' && (
                    <DepartmentServiceCollapse
                        row={row}
                        isDepartmentScopedView={
                            isDepartmentScopedView
                        }
                    />
                )}

                {section === 'compliance' && (
                    <CompliancePanel row={row} />
                )}

                {section === 'communication' && (
                    <CommunicationPanel
                        row={row}
                        getSMEChallenges={getSMEChallenges}
                        getCommunicationAttempts={
                            getCommunicationAttempts
                        }
                        getReminderEmails={
                            getReminderEmails
                        }
                        getBounceStatus={getBounceStatus}
                    />
                )}

            </div>
        </div>
    )
}
