import React from 'react'
import { Button, Modal, Timeline, Typography, theme } from 'antd'
import { BellOutlined, CalendarOutlined, CheckCircleOutlined, EditOutlined, ExclamationCircleOutlined, FlagOutlined, SyncOutlined, TeamOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { useIsMobile } from '@/hooks/useIsMobile'
import './challenge-summary.css'

dayjs.extend(relativeTime)
const { Text } = Typography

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
    /** Each action shows only when passed: the page decides who may do what. */
    onCheckIn?: () => void
    onFollowUp?: () => void
    onUpdate?: () => void
}

const toDate = (value: any): Date | null => {
    const date = value?.toDate?.() ? value.toDate() : value?.seconds ? new Date(value.seconds * 1000) : value
    return date && dayjs(date).isValid() ? new Date(date) : null
}
const fmt = (value: any, withTime = true) => {
    const date = toDate(value)
    return date ? dayjs(date).format(withTime ? 'D MMM YYYY, HH:mm' : 'D MMM YYYY') : '—'
}

const OUTCOME: Record<CheckIn['outcome'], { label: string; tone: string; icon: React.ReactNode }> = {
    mitigated: { label: 'Mitigated', tone: 'success', icon: <CheckCircleOutlined /> },
    in_progress: { label: 'Partly mitigated', tone: 'info', icon: <SyncOutlined /> },
    not_mitigated: { label: 'Not yet mitigated', tone: 'warning', icon: <ExclamationCircleOutlined /> }
}

const STATUS_TONE: Record<string, string> = { open: 'warning', 'in progress': 'info', resolved: 'success', closed: 'neutral' }
const statusTone = (status?: string) => STATUS_TONE[String(status || 'Open').toLowerCase()] || 'warning'

const checkInDetail = (entry: CheckIn) =>
    entry.outcome === 'mitigated'
        ? entry.resolutionNote || ''
        : [
            entry.reasonCategory ? `${entry.reasonCategory}${entry.reason ? `: ${entry.reason}` : ''}` : entry.reason,
            entry.newDueDate ? `New target date ${fmt(entry.newDueDate, false)}` : '',
            entry.supportNeeded ? `Support needed: ${entry.supportNeeded}` : ''
        ].filter(Boolean).join(' · ')

/**
 * An open challenge at a glance: status and due date first, then what it is,
 * the mitigation steps, the latest check-in and the history, with the
 * viewer's actions in the footer. Mitigated challenges get the story view.
 */
const ChallengeSummaryModal: React.FC<Props> = ({ challenge, onClose, onCheckIn, onFollowUp, onUpdate }) => {
    const isMobile = useIsMobile()
    const { token } = theme.useToken()
    const checkIns = [...(challenge?.checkIns || [])].sort((a, b) => (toDate(a.answeredAt)?.getTime() || 0) - (toDate(b.answeredAt)?.getTime() || 0))
    const latest = checkIns[checkIns.length - 1]
    const due = toDate(challenge?.dueDate)
    const closed = ['resolved', 'closed'].includes(String(challenge?.status || '').toLowerCase())
    const overdue = !closed && !!due && dayjs(due).isBefore(dayjs(), 'day')
    const dueToday = !closed && !!due && dayjs(due).isSame(dayjs(), 'day')
    const nature = challenge?.challengeType && challenge.challengeType !== 'General' ? challenge.challengeType : ''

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
            color: entry.outcome === 'mitigated' ? 'green' : entry.outcome === 'in_progress' ? 'blue' : 'gold',
            dot: OUTCOME[entry.outcome]?.icon,
            title: `Check-in: ${OUTCOME[entry.outcome]?.label || entry.outcome}`,
            detail: [entry.answeredByName, checkInDetail(entry)].filter(Boolean).join(' · ')
        }))
    ].sort((a, b) => (a.at?.getTime() || 0) - (b.at?.getTime() || 0)) : []

    const actions = [
        onCheckIn && <Button key='check-in' type='primary' icon={<CheckCircleOutlined />} onClick={onCheckIn} block={isMobile}>Check in</Button>,
        onFollowUp && <Button key='follow-up' danger={overdue} icon={<BellOutlined />} onClick={onFollowUp} block={isMobile}>Follow up</Button>,
        onUpdate && <Button key='update' icon={<EditOutlined />} onClick={onUpdate} block={isMobile}>Update</Button>
    ].filter(Boolean)

    return (
        <Modal
            open={!!challenge}
            onCancel={onClose}
            title={null}
            width={640}
            destroyOnClose
            className='challenge-sheet'
            footer={actions.length ? <div className='challenge-sheet-actions'>{actions}</div> : null}
        >
            {challenge && (
                <div style={{ fontFamily: token.fontFamily }}>
                    <header className='challenge-sheet-head'>
                        <div className='challenge-sheet-kicker'>
                            <span className={`challenge-sheet-pill tone-${statusTone(challenge.status)}`}>{challenge.status || 'Open'}</span>
                            {challenge.departmentName && <span className='challenge-sheet-dept'>{challenge.departmentName}</span>}
                        </div>
                        <h2 className='challenge-sheet-title'>{challenge.title}</h2>
                        <div className='challenge-sheet-logged'>
                            Logged {fmt(challenge.createdAt)}{challenge.createdByName ? ` by ${challenge.createdByName}` : ''}
                        </div>
                    </header>

                    {due && (
                        <div className={`challenge-sheet-due${overdue ? ' is-overdue' : dueToday ? ' is-today' : ''}`}>
                            <CalendarOutlined />
                            <span>
                                {overdue
                                    ? <>Overdue by {dayjs(due).fromNow(true)} <span className='challenge-sheet-due-date'>· due {fmt(due, false)}</span></>
                                    : dueToday
                                        ? 'Due today'
                                        : <>Due {fmt(due, false)} <span className='challenge-sheet-due-date'>· {closed ? 'closed' : dayjs(due).fromNow()}</span></>}
                            </span>
                        </div>
                    )}

                    {challenge.details && <p className='challenge-sheet-details'>{challenge.details}</p>}

                    {(nature || challenge.smeNames?.length) ? (
                        <dl className='challenge-sheet-facts'>
                            {nature && <><dt>Nature</dt><dd>{nature}</dd></>}
                            {!!challenge.smeNames?.length && <><dt><TeamOutlined /> SMEs</dt><dd>{challenge.smeNames.join(', ')}</dd></>}
                        </dl>
                    ) : null}

                    <section className='challenge-sheet-section'>
                        <h3>Mitigation steps</h3>
                        {challenge.mitigationSteps?.length ? (
                            <ol className='challenge-sheet-steps'>
                                {challenge.mitigationSteps.map((step, index) => (
                                    <li key={index}><span className='challenge-sheet-step-no'>{index + 1}</span><span>{step}</span></li>
                                ))}
                            </ol>
                        ) : (
                            <Text type='secondary'>No mitigation steps captured.</Text>
                        )}
                    </section>

                    <section className='challenge-sheet-section'>
                        <h3>Outcome</h3>
                        {latest ? (
                            <div className='challenge-sheet-outcome'>
                                <span className={`challenge-sheet-pill tone-${OUTCOME[latest.outcome]?.tone || 'info'}`}>
                                    {OUTCOME[latest.outcome]?.icon} {OUTCOME[latest.outcome]?.label || latest.outcome}
                                </span>
                                <div className='challenge-sheet-muted'>
                                    Recorded {fmt(latest.answeredAt)}{latest.answeredByName ? ` by ${latest.answeredByName}` : ''}
                                </div>
                                {checkInDetail(latest) && <p className='challenge-sheet-outcome-note'>{checkInDetail(latest)}</p>}
                            </div>
                        ) : (
                            <div className='challenge-sheet-muted'>
                                No check-in yet. The department records the outcome when it checks in.
                            </div>
                        )}
                    </section>

                    {events.length > 1 && (
                        <section className='challenge-sheet-section'>
                            <h3>History</h3>
                            <Timeline
                                className='challenge-sheet-history'
                                items={events.map(event => ({
                                    color: event.color,
                                    dot: event.dot,
                                    children: (
                                        <>
                                            <Text strong>{event.title}</Text>
                                            <div className='challenge-sheet-muted'>{event.at ? fmt(event.at) : ''}{event.detail ? ` · ${event.detail}` : ''}</div>
                                        </>
                                    )
                                }))}
                            />
                        </section>
                    )}
                </div>
            )}
        </Modal>
    )
}

export default ChallengeSummaryModal
