import React from 'react'
import { Button, Divider, Empty, Modal, Space, Tag, Timeline, Typography } from 'antd'
import { BellOutlined, CalendarOutlined, CheckCircleOutlined, ExclamationCircleOutlined, FlagOutlined, SyncOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'

const { Text, Title, Paragraph } = Typography

type CheckIn = {
    answeredAt?: any
    answeredByName?: string | null
    outcome: 'mitigated' | 'in_progress' | 'not_mitigated'
    resolutionNote?: string | null
    reasonCategory?: string | null
    reason?: string | null
    supportNeeded?: string | null
    newDueDate?: any
}

type FollowUp = { at?: any; byName?: string | null; note?: string | null }

export type ChallengeSummary = {
    title: string
    details?: string
    challengeType?: string
    status?: string
    departmentName?: string
    createdAt?: any
    createdByName?: string
    dueDate?: any
    smeNames?: string[]
    mitigationSteps?: string[]
    checkIns?: CheckIn[]
    followUps?: FollowUp[]
}

type Props = {
    challenge: ChallengeSummary | null
    onClose: () => void
    /** Shown in the footer when the viewer owns the challenge and it is still open. */
    onCheckIn?: () => void
}

const toDate = (value: any): Date | null => {
    const date = value?.toDate?.() ? value.toDate() : value?.seconds ? new Date(value.seconds * 1000) : value
    return date && dayjs(date).isValid() ? new Date(date) : null
}
const fmt = (value: any, withTime = true) => {
    const date = toDate(value)
    return date ? dayjs(date).format(withTime ? 'D MMM YYYY, HH:mm' : 'D MMM YYYY') : '—'
}

const OUTCOME: Record<CheckIn['outcome'], { label: string; color: string; icon: React.ReactNode }> = {
    mitigated: { label: 'Mitigated', color: 'green', icon: <CheckCircleOutlined /> },
    in_progress: { label: 'Partly mitigated', color: 'blue', icon: <SyncOutlined /> },
    not_mitigated: { label: 'Not yet mitigated', color: 'gold', icon: <ExclamationCircleOutlined /> }
}

const statusColor = (status?: string) => {
    const value = String(status || 'Open').toLowerCase()
    if (value === 'resolved' || value === 'closed') return 'green'
    return value === 'in progress' ? 'blue' : 'gold'
}

const checkInDetail = (entry: CheckIn) =>
    entry.outcome === 'mitigated'
        ? entry.resolutionNote || ''
        : [
            entry.reasonCategory ? `${entry.reasonCategory}${entry.reason ? `: ${entry.reason}` : ''}` : entry.reason,
            entry.newDueDate ? `New target date ${fmt(entry.newDueDate, false)}` : '',
            entry.supportNeeded ? `Support needed: ${entry.supportNeeded}` : ''
        ].filter(Boolean).join(' · ')

/**
 * A plain record of an open challenge: when it was logged, the mitigation
 * steps, and the latest outcome with when it was recorded. Mitigated
 * challenges get the story view instead.
 */
const ChallengeSummaryModal: React.FC<Props> = ({ challenge, onClose, onCheckIn }) => {
    const checkIns = [...(challenge?.checkIns || [])].sort((a, b) => (toDate(a.answeredAt)?.getTime() || 0) - (toDate(b.answeredAt)?.getTime() || 0))
    const latest = checkIns[checkIns.length - 1]
    const due = toDate(challenge?.dueDate)
    const overdue = !!due && dayjs(due).isBefore(dayjs(), 'day')

    const events = challenge ? [
        { at: toDate(challenge.createdAt), color: 'gray', dot: <FlagOutlined />, title: 'Challenge logged', detail: challenge.createdByName ? `By ${challenge.createdByName}` : '' },
        ...(challenge.followUps || []).map(entry => ({
            at: toDate(entry.at),
            color: 'orange',
            dot: <BellOutlined />,
            title: 'M&E followed up',
            detail: [entry.byName, entry.note].filter(Boolean).join(' · ')
        })),
        ...checkIns.map(entry => ({
            at: toDate(entry.answeredAt),
            color: OUTCOME[entry.outcome]?.color || 'blue',
            dot: OUTCOME[entry.outcome]?.icon,
            title: `Check-in: ${OUTCOME[entry.outcome]?.label || entry.outcome}`,
            detail: [entry.answeredByName, checkInDetail(entry)].filter(Boolean).join(' · ')
        }))
    ].sort((a, b) => (a.at?.getTime() || 0) - (b.at?.getTime() || 0)) : []

    return (
        <Modal
            open={!!challenge}
            onCancel={onClose}
            title='Challenge'
            width={680}
            destroyOnClose
            footer={
                <Space>
                    <Button onClick={onClose}>Close</Button>
                    {onCheckIn && <Button type='primary' icon={<CheckCircleOutlined />} onClick={onCheckIn}>Check in</Button>}
                </Space>
            }
        >
            {challenge && (
                <>
                    <Space wrap size={6}>
                        <Tag color={statusColor(challenge.status)}>{challenge.status || 'Open'}</Tag>
                        {challenge.challengeType === 'Unresponsive SMEs' && <Tag color='volcano'>Unresponsive SMEs</Tag>}
                        {challenge.departmentName && <Tag>{challenge.departmentName}</Tag>}
                        {due && (
                            <Tag color={overdue ? 'red' : 'default'} icon={<CalendarOutlined />}>
                                {overdue ? 'Overdue since' : 'Due'} {fmt(due, false)}
                            </Tag>
                        )}
                    </Space>
                    <Title level={4} style={{ margin: '10px 0 2px' }}>{challenge.title}</Title>
                    <Text type='secondary'>
                        Logged {fmt(challenge.createdAt)}{challenge.createdByName ? ` by ${challenge.createdByName}` : ''}
                    </Text>
                    {challenge.details && <Paragraph style={{ marginTop: 10, whiteSpace: 'pre-wrap' }}>{challenge.details}</Paragraph>}
                    {!!challenge.smeNames?.length && <Text type='secondary'>SMEs: {challenge.smeNames.join(', ')}</Text>}

                    <Divider orientation='left' plain style={{ margin: '16px 0 8px' }}>Mitigation steps</Divider>
                    {challenge.mitigationSteps?.length ? (
                        <ol style={{ margin: 0, paddingLeft: 20 }}>
                            {challenge.mitigationSteps.map((step, index) => <li key={index}>{step}</li>)}
                        </ol>
                    ) : (
                        <Text type='secondary'>No mitigation steps captured.</Text>
                    )}

                    <Divider orientation='left' plain style={{ margin: '16px 0 8px' }}>Outcome</Divider>
                    {latest ? (
                        <Space direction='vertical' size={4} style={{ width: '100%' }}>
                            <Space wrap size={8}>
                                <Tag color={OUTCOME[latest.outcome]?.color} icon={OUTCOME[latest.outcome]?.icon}>
                                    {OUTCOME[latest.outcome]?.label || latest.outcome}
                                </Tag>
                                <Text type='secondary'>
                                    Recorded {fmt(latest.answeredAt)}{latest.answeredByName ? ` by ${latest.answeredByName}` : ''}
                                </Text>
                            </Space>
                            {checkInDetail(latest) && <Text>{checkInDetail(latest)}</Text>}
                        </Space>
                    ) : (
                        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description='No outcome recorded yet' style={{ margin: '4px 0' }} />
                    )}

                    {events.length > 1 && (
                        <>
                            <Divider orientation='left' plain style={{ margin: '16px 0 12px' }}>History</Divider>
                            <Timeline
                                items={events.map(event => ({
                                    color: event.color,
                                    dot: event.dot,
                                    children: (
                                        <>
                                            <Text strong>{event.title}</Text>{' '}
                                            <Text type='secondary' style={{ fontSize: 12 }}>{event.at ? fmt(event.at) : ''}</Text>
                                            {event.detail && <div><Text type='secondary'>{event.detail}</Text></div>}
                                        </>
                                    )
                                }))}
                            />
                        </>
                    )}
                </>
            )}
        </Modal>
    )
}

export default ChallengeSummaryModal
