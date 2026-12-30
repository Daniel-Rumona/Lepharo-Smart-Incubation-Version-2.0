import { Modal, Table, Typography } from 'antd'
import { RISK_SCORE_WEIGHTS as W } from '../../../../../../../functions/src/smeRiskLogic'
import { RISK_LEVEL_COLORS } from '../riskEngine'
import type { RiskLevel } from '../types'

const { Paragraph, Text, Title } = Typography

/*
 * "How the score works": plain-language guide to the register's risk score.
 * Every figure is read from the shared weights, so the guide can't drift from
 * the scoring itself (functions/src/smeRiskLogic.ts).
 */

const LEVELS: Array<{ level: RiskLevel; range: string; meaning: string }> = [
    { level: 'Critical', range: '75–100', meaning: 'Needs action now.' },
    { level: 'High', range: '50–74', meaning: 'Follow up soon, before it becomes critical.' },
    { level: 'Medium', range: '25–49', meaning: 'Keep an eye on it.' },
    { level: 'Low', range: '0–24', meaning: 'On track.' }
]

const STARTING_POINTS: Array<{ key: string; situation: string; points: number }> = [
    { key: 'never', situation: `Never received an expected service (after the first ${W.newSmeGraceDays} days)`, points: W.neverReceivedService },
    { key: 'six', situation: 'No service in 6+ months', points: W.inactive6Months },
    { key: 'unknown', situation: 'Last service date unknown', points: W.unknownLastService },
    { key: 'three', situation: 'No service in 3+ months', points: W.inactive3Months },
    { key: 'one', situation: 'No service in 1+ month', points: W.inactive1Month },
    { key: 'recent', situation: 'Recently serviced', points: W.recentlyServiced },
    {
        key: 'new',
        situation: `New SME (first ${W.newSmeGraceDays} days), or still waiting on staff to assign support`,
        points: W.newSmeNotYetServiced
    }
]

const ADDED_POINTS: Array<{ key: string; reason: string; each: number; max: number }> = [
    { key: 'unresponsive', reason: 'Intervention waiting on the SME to accept or confirm', each: W.unresponsivePerItem, max: W.unresponsiveCap },
    { key: 'missed', reason: 'Missed appointment (last 90 days)', each: W.missedAppointmentPerItem, max: W.missedAppointmentCap },
    { key: 'dept', reason: 'Department plan the SME hasn’t confirmed', each: W.missingDeptPerItem, max: W.missingDeptCap },
    { key: 'expired', reason: 'Expired compliance document', each: W.expiredDocPerItem, max: W.expiredDocCap },
    { key: 'missingDoc', reason: 'Missing compliance document', each: W.missingDocPerItem, max: W.missingDocCap },
    { key: 'rejectedDoc', reason: 'Rejected compliance document', each: W.rejectedDocPerItem, max: W.rejectedDocCap },
    { key: 'queriedDoc', reason: 'Queried compliance document', each: W.queriedDocPerItem, max: W.queriedDocCap },
    { key: 'overdue', reason: 'Intervention past its due date', each: W.overdueInterventionPerItem, max: W.overdueInterventionCap },
    { key: 'followUp', reason: 'Overdue outcome check-back', each: W.overdueFollowUpPerItem, max: W.overdueFollowUpCap },
    { key: 'feedback', reason: 'Low feedback rating on recent support', each: W.poorFeedbackPerItem, max: W.poorFeedbackCap },
    { key: 'declinedAppt', reason: 'Declined appointment (last 90 days)', each: W.declinedAppointmentPerItem, max: W.declinedAppointmentCap },
    { key: 'query', reason: 'Open query or dispute', each: W.openQueryPerItem, max: W.openQueryCap }
]

const ONE_OFF_POINTS: Array<{ key: string; reason: string; points: number }> = [
    { key: 'revenueSevere', reason: `Revenue down ${W.revenueSevereDropThreshold}% or more on the previous quarter`, points: W.revenueSevereDropPenalty },
    { key: 'revenue', reason: `Revenue down ${W.revenueDropThreshold}% or more on the previous quarter`, points: W.revenueDropPenalty },
    { key: 'declines', reason: `${W.repeatDeclineThreshold} or more declined interventions`, points: W.repeatDeclinePenalty },
    { key: 'bounced', reason: 'Emails to the SME are bouncing', points: W.emailBouncedPenalty }
]

export default function RiskScoreGuide({ open, onClose }: { open: boolean; onClose: () => void }) {
    return (
        <Modal open={open} onCancel={onClose} footer={null} title='How the risk score works' width='min(720px, 96vw)'>
            <Paragraph>
                Every SME gets a risk score from 0 to 100. It starts from how recently the SME was last serviced,
                then adds points for each problem found. Each SME’s own reasons are listed when you open them in
                the register.
            </Paragraph>

            <Title level={5}>What the levels mean</Title>
            <Table
                size='small'
                pagination={false}
                rowKey='level'
                dataSource={LEVELS}
                columns={[
                    {
                        title: 'Level',
                        dataIndex: 'level',
                        render: (level: RiskLevel) => (
                            <Text strong style={{ color: RISK_LEVEL_COLORS[level], whiteSpace: 'nowrap' }}>
                                {level}
                            </Text>
                        )
                    },
                    { title: 'Score', dataIndex: 'range', render: (range: string) => <span style={{ whiteSpace: 'nowrap' }}>{range}</span> },
                    { title: 'What to do', dataIndex: 'meaning' }
                ]}
                style={{ marginBottom: 20 }}
            />

            <Title level={5}>Starting score: when the SME was last serviced</Title>
            <Paragraph type='secondary' style={{ marginBottom: 8 }}>
                A month here is a 30-day service cycle, or the SME’s own service schedule if it has one.
            </Paragraph>
            <Table
                size='small'
                pagination={false}
                rowKey='key'
                dataSource={STARTING_POINTS}
                columns={[
                    { title: 'Situation', dataIndex: 'situation' },
                    { title: 'Starts at', dataIndex: 'points', align: 'right', width: 90 }
                ]}
                style={{ marginBottom: 20 }}
            />

            <Title level={5}>Points added for problems</Title>
            <Table
                size='small'
                pagination={false}
                rowKey='key'
                dataSource={ADDED_POINTS}
                columns={[
                    { title: 'Problem', dataIndex: 'reason' },
                    { title: 'Each', dataIndex: 'each', align: 'right', width: 70, render: (v: number) => `+${v}` },
                    { title: 'Up to', dataIndex: 'max', align: 'right', width: 70, render: (v: number) => `+${v}` }
                ]}
                style={{ marginBottom: 12 }}
            />
            <Table
                size='small'
                pagination={false}
                rowKey='key'
                dataSource={ONE_OFF_POINTS}
                columns={[
                    { title: 'One-off', dataIndex: 'reason' },
                    { title: 'Adds', dataIndex: 'points', align: 'right', width: 70, render: (v: number) => `+${v}` }
                ]}
                style={{ marginBottom: 20 }}
            />

            <Title level={5}>Good to know</Title>
            <ul style={{ paddingInlineStart: 20, margin: 0 }}>
                <li>
                    An SME that has never received an expected service, or none in 6+ months, is Critical on that
                    alone. If many SMEs show as Critical, check that their services are being recorded.
                </li>
                <li>
                    If {W.unresponsiveThresholdCount} or more interventions are waiting on the SME’s response, the
                    score goes up to at least {W.unresponsiveThresholdFloor}.
                </li>
                <li>The score never goes above 100.</li>
            </ul>
        </Modal>
    )
}
