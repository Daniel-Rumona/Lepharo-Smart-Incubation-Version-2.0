import React, { useEffect, useState } from 'react'
import { Alert, Button, Empty, Modal, Segmented, Tag } from 'antd'
import {
    ArrowLeftOutlined,
    ArrowRightOutlined,
    DownOutlined,
    CheckCircleFilled,
    CheckOutlined,
    CloseCircleFilled,
    FileDoneOutlined,
    HistoryOutlined,
    MailOutlined,
    RollbackOutlined,
    SendOutlined,
    SolutionOutlined
} from '@ant-design/icons'
import { motion, useReducedMotion } from 'framer-motion'
import { MotionCard } from '@/components/dashboards/metrics/Header'
import { EntityAvatar } from '@/components/workspace'
import { groupLabel, type GroupEligibility } from '@/services/groupLifecycleService'
import { complianceStatusLabel } from '@/services/complianceResolver'
import {
    MOVEMENT_META,
    complianceStatusColor,
    formatDateTime,
    groupColors,
    movementStateOf,
    type SmeGroupRow
} from './groupData'

type DetailTab = 'requirements' | 'interventions' | 'history'

type Props = {
    row: SmeGroupRow
    eligibility: GroupEligibility
    isROM: boolean
    isME: boolean
    busyKey: string | null
    onRequest: (row: SmeGroupRow) => Promise<void>
    onConfirm: (row: SmeGroupRow) => Promise<void>
    onReturn: (row: SmeGroupRow) => Promise<void>
    onRemind: (row: SmeGroupRow) => Promise<void>
    /** Phones: the detail fills a drawer and gets a back bar instead of a title. */
    onBack?: () => void
}

/** "in-progress" / "COMPLETED" → "In progress" / "Completed". */
const statusText = (v?: string) => {
    const t = String(v || '').replace(/[-_]+/g, ' ').trim()
    return t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : 'Not started'
}

const interventionColor = (v?: string) => {
    const s = String(v || '').toLowerCase()
    if (s.includes('complete') || s.includes('done')) return 'success'
    if (s.includes('progress') || s.includes('accepted')) return 'processing'
    if (s.includes('declin') || s.includes('reject') || s.includes('cancel')) return 'error'
    return 'default'
}

/**
 * The role's actions for one SME. ROM submits a ready SME to M&E (or reminds
 * one that still owes details); M&E confirms or returns a pending movement.
 */
const MovementActions: React.FC<Props> = ({
    row,
    eligibility,
    isROM,
    isME,
    busyKey,
    onRequest,
    onConfirm,
    onReturn,
    onRemind
}) => {
    const [modal, contextHolder] = Modal.useModal()
    const busy = !!busyKey
    const pending = row.pendingMovement
    const target = eligibility.target

    let actions: React.ReactNode = null
    if (isME && pending) {
        actions = (
            <>
                <Button
                    danger
                    icon={<RollbackOutlined />}
                    loading={busyKey === `return:${row.key}`}
                    disabled={busy}
                    onClick={() => modal.confirm({
                        title: 'Return this request to ROM?',
                        content: 'The SME stays in its current group and ROM can review and resubmit the movement.',
                        okText: 'Return to ROM',
                        okButtonProps: { danger: true },
                        onOk: () => onReturn(row)
                    })}
                >
                    Return
                </Button>
                <Button
                    type='primary'
                    icon={<CheckOutlined />}
                    loading={busyKey === `confirm:${row.key}`}
                    disabled={busy}
                    onClick={() => modal.confirm({
                        title: `Confirm movement to ${groupLabel(pending.to)}?`,
                        content: `ROM submitted this request on ${formatDateTime(pending.requestedAt)}. Confirmation changes the SME's group in both the application and participant record.`,
                        okText: 'Confirm movement',
                        onOk: () => onConfirm(row)
                    })}
                >
                    Confirm
                </Button>
            </>
        )
    } else if (isROM && !pending && target && eligibility.eligible) {
        actions = (
            <Button
                type='primary'
                icon={<SendOutlined />}
                loading={busyKey === `promote:${row.key}`}
                disabled={busy}
                onClick={() => modal.confirm({
                    title: `Submit ${row.name}'s movement to ${groupLabel(target)}?`,
                    content: 'ROM will submit this movement for M&E confirmation. The SME remains in the current group until M&E confirms it.',
                    okText: 'Submit to M&E',
                    onOk: () => onRequest(row)
                })}
            >
                Submit to M&E
            </Button>
        )
    } else if (isROM && !pending && target && eligibility.missing.length) {
        actions = (
            <Button
                icon={<MailOutlined />}
                loading={busyKey === `reminder:${row.key}`}
                disabled={busy || !row.email}
                title={row.email ? undefined : 'This SME has no email address'}
                onClick={() => onRemind(row)}
            >
                Remind SME
            </Button>
        )
    }

    return (
        <>
            {contextHolder}
            {actions && <div className='ws-detail-actions'>{actions}</div>}
        </>
    )
}

const RequirementsTab: React.FC<{ eligibility: GroupEligibility }> = ({ eligibility }) => {
    if (eligibility.requirements?.length) {
        // Outstanding first: that's what ROM chases.
        const items = [...eligibility.requirements].sort((a, b) => Number(a.met) - Number(b.met))
        return (
            <ul className='gpx-items'>
                {items.map(item => (
                    <li key={item.id} className={`gpx-item${item.met ? ' is-met' : ''}`}>
                        {item.met
                            ? <CheckCircleFilled className='gpx-item-icon is-met' />
                            : <CloseCircleFilled className='gpx-item-icon' />}
                        <div className='gpx-item-main'>
                            <div className='gpx-item-title'>{item.title}</div>
                            {item.reason && <div className='gpx-item-sub'>{item.reason}</div>}
                        </div>
                        <Tag color={complianceStatusColor(item.status)} bordered={false}>
                            {complianceStatusLabel(item.status)}
                        </Tag>
                    </li>
                ))}
            </ul>
        )
    }
    if (!eligibility.met.length && !eligibility.missing.length) {
        return <Empty description='Nothing is required for this group' />
    }
    return (
        <ul className='gpx-items'>
            {eligibility.missing.map(item => (
                <li key={`missing-${item}`} className='gpx-item'>
                    <CloseCircleFilled className='gpx-item-icon' />
                    <div className='gpx-item-main'>
                        <div className='gpx-item-title'>{item}</div>
                    </div>
                </li>
            ))}
            {eligibility.met.map(item => (
                <li key={`met-${item}`} className='gpx-item is-met'>
                    <CheckCircleFilled className='gpx-item-icon is-met' />
                    <div className='gpx-item-main'>
                        <div className='gpx-item-title'>{item}</div>
                    </div>
                </li>
            ))}
        </ul>
    )
}

const isDone = (status?: string) => /complete|done|closed/i.test(String(status || ''))

/**
 * One row per intervention, not per assignment: a recurring or multi-step
 * intervention delivered many times showed as many identical rows, which read
 * as duplicates. The row shows how often it was delivered and how many are
 * done; tapping it lists each session (its step or cycle, who ran it, when).
 */
const InterventionsTab: React.FC<{ row: SmeGroupRow }> = ({ row }) => {
    const [open, setOpen] = useState<string | null>(null)
    useEffect(() => setOpen(null), [row.key])
    if (!row.interventions.length) return <Empty description='No interventions assigned yet' />

    const groups = new Map<string, { title: string; department: string; items: typeof row.interventions }>()
    row.interventions.forEach(item => {
        const title = item.title || 'Untitled intervention'
        const key = `${title.trim().toLowerCase()}|${item.departmentName || ''}`
        const group = groups.get(key) || { title, department: item.departmentName || '', items: [] }
        group.items.push(item)
        groups.set(key, group)
    })
    const list = Array.from(groups.entries())
        .map(([key, group]) => ({
            key,
            ...group,
            items: [...group.items].sort((x, y) => (y.when?.getTime() || 0) - (x.when?.getTime() || 0)),
            done: group.items.filter(item => isDone(item.status)).length
        }))
        .sort((x, y) => y.items.length - x.items.length || x.title.localeCompare(y.title))

    return (
        <ul className='gpx-items gpx-groups-list'>
            {list.map(group => {
                const count = group.items.length
                const expanded = open === group.key
                const facilitators = Array.from(new Set(group.items.map(item => item.facilitatorName).filter(Boolean))) as string[]
                const people = facilitators.length > 2 ? `${facilitators.slice(0, 2).join(', ')} +${facilitators.length - 2}` : facilitators.join(', ')
                const single = count === 1 ? group.items[0] : null
                return (
                    <li key={group.key} className={`gpx-group${expanded ? ' is-open' : ''}`}>
                        <button
                            type='button'
                            className='gpx-item gpx-group-head'
                            aria-expanded={count > 1 ? expanded : undefined}
                            onClick={() => count > 1 && setOpen(expanded ? null : group.key)}
                        >
                            <div className='gpx-item-main'>
                                <div className='gpx-item-title'>
                                    {group.title}
                                    {count > 1 && <span className='gpx-count'>×{count}</span>}
                                </div>
                                <div className='gpx-item-sub'>
                                    {[group.department, people].filter(Boolean).join(' · ') || 'Not yet assigned'}
                                </div>
                            </div>
                            {single ? (
                                <Tag color={interventionColor(single.status)} bordered={false}>{statusText(single.status)}</Tag>
                            ) : (
                                <span className='gpx-group-side'>
                                    <Tag color={group.done === count ? 'success' : group.done ? 'processing' : 'default'} bordered={false}>
                                        {group.done === count ? 'All completed' : `${group.done} of ${count} done`}
                                    </Tag>
                                    <DownOutlined className='gpx-group-caret' aria-hidden='true' />
                                </span>
                            )}
                        </button>
                        {expanded && (
                            <ol className='gpx-sessions'>
                                {group.items.map((item, index) => (
                                    <li key={item.id} className='gpx-session'>
                                        <div className='gpx-item-main'>
                                            <div className='gpx-session-title'>
                                                {item.subInterventionTitle || item.cycleLabel || `Session ${count - index}`}
                                            </div>
                                            <div className='gpx-item-sub'>
                                                {[
                                                    item.subInterventionTitle && item.cycleLabel,
                                                    item.facilitatorName,
                                                    item.when && item.when.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })
                                                ].filter(Boolean).join(' · ') || '—'}
                                            </div>
                                        </div>
                                        <Tag color={interventionColor(item.status)} bordered={false}>{statusText(item.status)}</Tag>
                                    </li>
                                ))}
                            </ol>
                        )}
                    </li>
                )
            })}
        </ul>
    )
}

const HistoryTab: React.FC<{ row: SmeGroupRow }> = ({ row }) => {
    if (!row.history.length) return <Empty description='No recorded group movements yet' />
    return (
        <ol className='gpx-timeline'>
            {[...row.history].reverse().map((entry, index) => (
                <li key={`${entry.date}-${index}`}>
                    <div className='gpx-item-title'>
                        {entry.from ? groupLabel(entry.from) : 'Joined'} <ArrowRightOutlined /> {groupLabel(entry.to)}
                    </div>
                    <div className='gpx-item-sub'>{formatDateTime(entry.date)} · {entry.by}</div>
                    {entry.reason && <p className='ws-prose'>{entry.reason}</p>}
                </li>
            ))}
        </ol>
    )
}

export const GroupDetail: React.FC<Props> = props => {
    const { row, eligibility } = props
    const [tab, setTab] = useState<DetailTab>('requirements')
    const reduceMotion = useReducedMotion()

    useEffect(() => setTab('requirements'), [row.key])

    const enter = (delay = 0) =>
        reduceMotion
            ? {}
            : {
                initial: { opacity: 0, y: 8 },
                animate: { opacity: 1, y: 0 },
                transition: { duration: 0.26, ease: 'easeOut' as const, delay }
            }

    const state = MOVEMENT_META[movementStateOf(row, eligibility)]
    const outstanding = eligibility.requirements
        ? eligibility.requirements.filter(item => !item.met).length
        : eligibility.missing.length
    const pending = row.pendingMovement
    const interventionCount = new Set(
        row.interventions.map(item => `${(item.title || '').trim().toLowerCase()}|${item.departmentName || ''}`)
    ).size

    return (
        <div className={props.onBack ? 'ws-detail ws-phone-detail' : 'ws-detail'}>
            <MotionCard>
                {props.onBack && (
                    <div className='ws-sheet-bar'>
                        <button type='button' className='ws-sheet-back' onClick={props.onBack} aria-label='Back to SMEs'>
                            <ArrowLeftOutlined />
                        </button>
                        <span className='ws-sheet-bar-title'>Group progress</span>
                    </div>
                )}
                <motion.header key={`head-${row.key}`} className='ws-detail-head' {...enter()}>
                    <EntityAvatar name={row.name} photo={row.photoUrl} size={52} />
                    <div className='ws-detail-identity'>
                        <h2 className='ws-detail-name'>{row.name}</h2>
                        <div className='ws-detail-sub'>
                            {[
                                row.email || 'No email address',
                                `Last reminder ${row.lastReminderAt ? formatDateTime(row.lastReminderAt) : 'never'}`
                            ].join(' · ')}
                        </div>
                        <div className='ws-detail-tags'>
                            <Tag color={groupColors[row.group]}>{groupLabel(row.group)}</Tag>
                            <Tag color={state.color}>{state.label}</Tag>
                            {row.stage && <Tag>{row.stage}</Tag>}
                        </div>
                    </div>
                    <MovementActions {...props} />
                </motion.header>

                <motion.div key={`progress-${row.key}`} className='gpx-progress' {...enter(0.06)}>
                    <div className='gpx-progress-head'>
                        <span className='gpx-progress-path'>
                            {groupLabel(row.group)}
                            {eligibility.target && <> <ArrowRightOutlined /> {groupLabel(eligibility.target)}</>}
                        </span>
                        <span className='gpx-progress-value'>{eligibility.progress}%</span>
                    </div>
                    <div className={`gpx-bar is-large${eligibility.eligible || !eligibility.target ? ' is-done' : ''}`}>
                        <span style={{ width: `${eligibility.progress}%` }} />
                    </div>
                    <div className='gpx-item-sub'>
                        {eligibility.target ? eligibility.summary : 'Incubation complete'}
                    </div>
                </motion.div>

                {pending && (
                    <Alert
                        style={{ margin: '12px 20px 0' }}
                        type='info'
                        showIcon
                        message={`Awaiting M&E confirmation to ${groupLabel(pending.to)}`}
                        description={`Submitted by ${pending.requestedBy} on ${formatDateTime(pending.requestedAt)}.`}
                    />
                )}

                <div className='ws-detail-tabs'>
                    <Segmented
                        block
                        value={tab}
                        onChange={v => setTab(v as DetailTab)}
                        options={[
                            {
                                value: 'requirements',
                                label: `Requirements${outstanding ? ` (${outstanding})` : ''}`,
                                icon: props.onBack ? undefined : <FileDoneOutlined />
                            },
                            {
                                value: 'interventions',
                                label: `Interventions${interventionCount ? ` (${interventionCount})` : ''}`,
                                icon: props.onBack ? undefined : <SolutionOutlined />
                            },
                            { value: 'history', label: 'History', icon: props.onBack ? undefined : <HistoryOutlined /> }
                        ]}
                    />
                    <div className='ws-detail-pane'>
                        <motion.div key={`${row.key}-${tab}`} className='ws-detail-body' {...enter(0.1)}>
                            {tab === 'requirements' && <RequirementsTab eligibility={eligibility} />}
                            {tab === 'interventions' && <InterventionsTab row={row} />}
                            {tab === 'history' && <HistoryTab row={row} />}
                        </motion.div>
                    </div>
                </div>
            </MotionCard>
        </div>
    )
}
