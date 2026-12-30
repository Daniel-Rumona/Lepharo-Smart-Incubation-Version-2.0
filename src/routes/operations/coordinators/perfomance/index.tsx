import React, { useEffect, useMemo, useState } from 'react'
import { Button, DatePicker, Empty, Grid, Input, Progress, Result, Skeleton, Table, Tag, Tooltip, theme } from 'antd'
import {
    ArrowLeftOutlined,
    CheckCircleOutlined,
    ClockCircleOutlined,
    FieldTimeOutlined,
    FlagOutlined,
    ProfileOutlined,
    ReloadOutlined,
    SearchOutlined,
    StarFilled,
    SyncOutlined,
    WarningOutlined
} from '@ant-design/icons'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore'
import { Helmet } from 'react-helmet'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import Highcharts from 'highcharts'
import HighchartsReact from 'highcharts-react-official'
import dayjs, { Dayjs } from 'dayjs'
import { db } from '@/firebase'
import { EntityAvatar } from '@/components/workspace'
import './performance.css'

/**
 * One coordinator's performance: completion at a glance, assignments by
 * status (tap a status to filter), assigned vs completed per month, and the
 * interventions themselves (a table on desktop, cards on phones).
 */

interface AssignedIntervention {
    id: string
    assigneeId: string
    assigneeName?: string
    beneficiaryName?: string
    interventionTitle?: string
    status?: string
    participantAcceptanceStatus?: string
    assigneeAcceptanceStatus?: string
    participantCompletionStatus?: string
    assigneeCompletionStatus?: string
    progress?: number
    timeSpent?: number
    dueDate?: any
    createdAt?: any
    updatedAt?: any
    feedback?: any
    flaggedForReview?: boolean
}

type Status = 'Completed' | 'In progress' | 'Overdue' | 'Not started'
const STATUSES: Status[] = ['Completed', 'In progress', 'Overdue', 'Not started']
const STATUS_TONE: Record<Status, string> = { Completed: 'success', 'In progress': 'info', Overdue: 'error', 'Not started': 'warning' }

const toDate = (value: any): Date | null => {
    const date = value?.toDate?.() ?? value
    return date && dayjs(date).isValid() ? dayjs(date).toDate() : null
}
const norm = (value?: string) => String(value || '').trim().toLowerCase().replace(/[\s_]/g, '-')
const isDone = (r: AssignedIntervention) =>
    [r.status, r.assigneeCompletionStatus, r.participantCompletionStatus].some(v => ['completed', 'done', 'complete'].includes(norm(v))) ||
    r.progress === 100

/** One status per assignment, so the tiles, the filter and the list agree. */
const statusOf = (r: AssignedIntervention): Status => {
    if (isDone(r)) return 'Completed'
    const due = toDate(r.dueDate)
    if (due && dayjs(due).isBefore(dayjs(), 'day')) return 'Overdue'
    const started = ['in-progress', 'inprogress', 'ongoing'].includes(norm(r.status || r.assigneeAcceptanceStatus || r.participantAcceptanceStatus)) ||
        ((r.progress || 0) > 0)
    return started ? 'In progress' : 'Not started'
}
const whenOf = (r: AssignedIntervention) => toDate(r.createdAt) ?? toDate(r.updatedAt) ?? toDate(r.dueDate)
const timeSpentLabel = (minutes?: number) =>
    typeof minutes === 'number' && minutes > 0 ? `${Math.floor(minutes / 60)}h ${Math.round(minutes % 60)}m` : null

type PeriodKey = 'all' | '30' | '90' | 'year' | 'custom'
const PERIODS: Array<{ key: PeriodKey; label: string }> = [
    { key: 'all', label: 'All time' },
    { key: '30', label: '30 days' },
    { key: '90', label: '90 days' },
    { key: 'year', label: 'This year' },
    { key: 'custom', label: 'Custom' }
]

/**
 * Bars are coloured by meaning, never the accent: with a red accent, progress
 * would read as a warning. The theme maps "info" to the accent in dark mode,
 * so progress uses its own blue, readable in both modes.
 */
const PROGRESS_BLUE = '#3b82f6'
const progressColour = (status: Status, token: { colorError: string; colorSuccess: string }) =>
    status === 'Overdue' ? token.colorError : status === 'Completed' ? token.colorSuccess : PROGRESS_BLUE

const RING_R = 52
const RING_C = 2 * Math.PI * RING_R

const CoordinatorPerformance: React.FC = () => {
    const navigate = useNavigate()
    const location = useLocation()
    const { id: coordinatorId } = useParams<{ id: string }>()
    const { token } = theme.useToken()
    const screens = Grid.useBreakpoint()
    const isMobile = !screens.md
    const reduceMotion = useReducedMotion()

    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [rows, setRows] = useState<AssignedIntervention[]>([])
    const [name, setName] = useState<string>(String((location.state as any)?.coordinatorName || ''))
    const [period, setPeriod] = useState<PeriodKey>('all')
    const [customRange, setCustomRange] = useState<[Dayjs, Dayjs] | null>(null)
    const [statusFilter, setStatusFilter] = useState<Status | null>(null)
    const [search, setSearch] = useState('')
    const [visibleCount, setVisibleCount] = useState(10)

    const fetchData = async () => {
        if (!coordinatorId) return
        setLoading(true)
        setError(null)
        try {
            const snap = await getDocs(query(collection(db, 'assignedInterventions'), where('assigneeId', '==', coordinatorId)))
            const data = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })) as AssignedIntervention[]
            setRows(data)
            if (!name) {
                const fromRow = data.find(r => r.assigneeName)?.assigneeName
                if (fromRow) setName(fromRow)
                else {
                    const record = await getDoc(doc(db, 'coordinators', coordinatorId))
                    setName(record.exists() ? String((record.data() as any).name || '') : '')
                }
            }
        } catch (e) {
            console.error(e)
            setError('The assignments could not be loaded.')
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        fetchData()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [coordinatorId])

    const range = useMemo<[Dayjs, Dayjs] | null>(() => {
        const today = dayjs()
        if (period === '30') return [today.subtract(30, 'day'), today]
        if (period === '90') return [today.subtract(90, 'day'), today]
        if (period === 'year') return [today.startOf('year'), today]
        if (period === 'custom') return customRange
        return null
    }, [period, customRange])

    const inPeriod = useMemo(() => {
        if (!range) return rows
        const start = range[0].startOf('day').valueOf()
        const end = range[1].endOf('day').valueOf()
        return rows.filter(r => {
            const when = whenOf(r)
            return when ? when.getTime() >= start && when.getTime() <= end : false
        })
    }, [rows, range])

    const counts = useMemo(() => {
        const out: Record<Status, number> = { Completed: 0, 'In progress': 0, Overdue: 0, 'Not started': 0 }
        inPeriod.forEach(r => { out[statusOf(r)] += 1 })
        return out
    }, [inPeriod])
    const total = inPeriod.length
    const completionRate = total ? Math.round((counts.Completed / total) * 100) : 0
    const avgProgress = total ? Math.round(inPeriod.reduce((sum, r) => sum + Math.max(0, Math.min(100, r.progress || 0)), 0) / total) : 0
    const ratings = inPeriod.map(r => r.feedback?.rating).filter((x: any): x is number => typeof x === 'number')
    const avgRating = ratings.length ? +(ratings.reduce((a, v) => a + v, 0) / ratings.length).toFixed(1) : null
    const totalMinutes = inPeriod.reduce((sum, r) => sum + (typeof r.timeSpent === 'number' ? r.timeSpent : 0), 0)

    const listRows = useMemo(() => {
        const q = search.trim().toLowerCase()
        return inPeriod
            .filter(r => !statusFilter || statusOf(r) === statusFilter)
            .filter(r => !q || [r.beneficiaryName, r.interventionTitle].some(v => String(v || '').toLowerCase().includes(q)))
            .sort((a, b) => {
                // Overdue first, then the soonest due.
                const order = (r: AssignedIntervention) => ['Overdue', 'In progress', 'Not started', 'Completed'].indexOf(statusOf(r))
                return order(a) - order(b) || (toDate(a.dueDate)?.getTime() ?? Infinity) - (toDate(b.dueDate)?.getTime() ?? Infinity)
            })
    }, [inPeriod, statusFilter, search])

    useEffect(() => setVisibleCount(10), [statusFilter, search, period, customRange])

    const monthly = useMemo(() => {
        const months = Array.from({ length: 6 }, (_, i) => dayjs().startOf('month').subtract(5 - i, 'month'))
        return {
            labels: months.map(m => m.format('MMM')),
            assigned: months.map(m => inPeriod.filter(r => { const w = whenOf(r); return w ? dayjs(w).isSame(m, 'month') : false }).length),
            completed: months.map(m => inPeriod.filter(r => {
                const w = toDate(r.updatedAt) ?? toDate(r.dueDate)
                return isDone(r) && (w ? dayjs(w).isSame(m, 'month') : false)
            }).length)
        }
    }, [inPeriod])

    const chartOptions: Highcharts.Options = useMemo(() => ({
        chart: { type: 'column', backgroundColor: 'transparent', height: isMobile ? 220 : 260, style: { fontFamily: token.fontFamily } },
        title: { text: undefined },
        credits: { enabled: false },
        exporting: { enabled: false },
        legend: { itemStyle: { color: token.colorTextSecondary, fontWeight: '500' }, itemHoverStyle: { color: token.colorText } },
        xAxis: { categories: monthly.labels, lineColor: token.colorBorderSecondary, labels: { style: { color: token.colorTextSecondary } } },
        yAxis: { title: { text: undefined }, gridLineColor: token.colorBorderSecondary, allowDecimals: false, labels: { style: { color: token.colorTextSecondary } } },
        tooltip: { shared: true },
        plotOptions: { column: { borderRadius: 4, borderWidth: 0, groupPadding: 0.18, pointPadding: 0.06, animation: reduceMotion ? false : { duration: 600 } } },
        series: [
            { type: 'column', name: 'Assigned', data: monthly.assigned, color: PROGRESS_BLUE },
            { type: 'column', name: 'Completed', data: monthly.completed, color: token.colorSuccess }
        ]
    }), [monthly, token, isMobile, reduceMotion])

    const rise = (delay: number) => reduceMotion ? {} : {
        initial: { opacity: 0, y: 12 },
        animate: { opacity: 1, y: 0 },
        transition: { duration: 0.35, ease: 'easeOut' as const, delay }
    }

    const statusIcon: Record<Status, React.ReactNode> = {
        Completed: <CheckCircleOutlined />,
        'In progress': <SyncOutlined />,
        Overdue: <WarningOutlined />,
        'Not started': <ClockCircleOutlined />
    }

    const dueLabel = (r: AssignedIntervention) => {
        const due = toDate(r.dueDate)
        if (!due) return null
        const status = statusOf(r)
        if (status === 'Overdue') return <span className='perf-due is-overdue'>Overdue · {dayjs(due).format('D MMM')}</span>
        return <span className='perf-due'>{status === 'Completed' ? 'Was due' : 'Due'} {dayjs(due).format('D MMM YYYY')}</span>
    }

    const columns = [
        {
            title: 'Intervention',
            key: 'intervention',
            render: (_: unknown, r: AssignedIntervention) => (
                <div className='perf-cell-title'>
                    <strong>{r.interventionTitle || 'Untitled intervention'}</strong>
                    <span>{r.beneficiaryName || '—'}</span>
                </div>
            )
        },
        {
            title: 'Status',
            key: 'status',
            width: 130,
            render: (_: unknown, r: AssignedIntervention) => {
                const s = statusOf(r)
                return <span className={`perf-pill tone-${STATUS_TONE[s]}`}>{statusIcon[s]} {s}</span>
            }
        },
        { title: 'Due', key: 'due', width: 170, render: (_: unknown, r: AssignedIntervention) => dueLabel(r) || '—' },
        {
            title: 'Progress',
            key: 'progress',
            width: 200,
            render: (_: unknown, r: AssignedIntervention) => (
                <Progress percent={Math.max(0, Math.min(100, r.progress || 0))} size='small' strokeColor={progressColour(statusOf(r), token)} />
            )
        },
        { title: 'Time spent', key: 'time', width: 110, render: (_: unknown, r: AssignedIntervention) => timeSpentLabel(r.timeSpent) || '—' },
        {
            title: '',
            key: 'flags',
            width: 90,
            render: (_: unknown, r: AssignedIntervention) => r.flaggedForReview ? <Tag color='red' icon={<FlagOutlined />}>Review</Tag> : null
        }
    ]

    const periodControl = (
        <div className='perf-periods' role='group' aria-label='Period'>
            {PERIODS.map(p => (
                <button
                    key={p.key}
                    type='button'
                    className={`perf-chip${period === p.key ? ' is-active' : ''}`}
                    aria-pressed={period === p.key}
                    onClick={() => setPeriod(p.key)}
                >
                    {p.label}
                </button>
            ))}
            {period === 'custom' && (
                <DatePicker.RangePicker
                    className='perf-range'
                    value={customRange as any}
                    inputReadOnly={isMobile}
                    allowClear={false}
                    onChange={value => value?.[0] && value?.[1] && setCustomRange([value[0], value[1]])}
                />
            )}
        </div>
    )

    return (
        <div className='perf-page' style={{ fontFamily: token.fontFamily, padding: isMobile ? '12px 12px 24px' : 24 }}>
            <Helmet><title>{name ? `${name} · Performance` : 'Coordinator performance'} | Smart Incubation</title></Helmet>

            <motion.header className='perf-head' {...rise(0)}>
                <Button className='perf-back' shape='circle' icon={<ArrowLeftOutlined />} aria-label='Back to coordinators'
                    onClick={() => navigate('/operations/coordinators')} />
                <EntityAvatar name={name || 'Coordinator'} size={isMobile ? 44 : 52} />
                <div className='perf-who'>
                    <h1>{name || 'Coordinator'}</h1>
                    <span>Coordinator performance{range ? ` · ${range[0].format('D MMM YYYY')} – ${range[1].format('D MMM YYYY')}` : ' · all time'}</span>
                </div>
                <Tooltip title='Refresh'>
                    <Button shape='circle' icon={<ReloadOutlined spin={loading} />} aria-label='Refresh' onClick={fetchData} />
                </Tooltip>
            </motion.header>

            <motion.div {...rise(0.05)}>{periodControl}</motion.div>

            {error ? (
                <Result status='warning' title={error} extra={<Button onClick={fetchData}>Try again</Button>} />
            ) : loading && !rows.length ? (
                <div className='perf-grid'>
                    <div className='perf-panel'><Skeleton active paragraph={{ rows: 5 }} /></div>
                    <div className='perf-panel'><Skeleton active paragraph={{ rows: 5 }} /></div>
                </div>
            ) : (
                <>
                    <div className='perf-grid'>
                        {/* Completion at a glance */}
                        <motion.section className='perf-panel perf-summary' {...rise(0.1)}>
                            <div className='perf-ring'>
                                <svg viewBox='0 0 120 120' role='img' aria-label={`${completionRate}% completed`}>
                                    <circle cx='60' cy='60' r={RING_R} className='perf-ring-track' />
                                    <motion.circle
                                        cx='60' cy='60' r={RING_R}
                                        className='perf-ring-bar'
                                        stroke={token.colorSuccess}
                                        strokeDasharray={RING_C}
                                        initial={reduceMotion ? false : { strokeDashoffset: RING_C }}
                                        animate={{ strokeDashoffset: RING_C * (1 - completionRate / 100) }}
                                        transition={reduceMotion ? { duration: 0 } : { duration: 1, ease: 'easeOut', delay: 0.2 }}
                                    />
                                </svg>
                                <div className='perf-ring-centre'>
                                    <strong>{completionRate}%</strong>
                                    <span>completed</span>
                                </div>
                            </div>
                            <div className='perf-summary-facts'>
                                <div>
                                    <span className='perf-label'>Average progress</span>
                                    <Progress percent={avgProgress} size='small' showInfo={false} strokeColor={PROGRESS_BLUE} />
                                    <strong>{avgProgress}%</strong>
                                </div>
                                <div>
                                    <span className='perf-label'>Average rating</span>
                                    {avgRating != null ? (
                                        <strong className='perf-rating'><StarFilled /> {avgRating} <small>/ 5 · {ratings.length} {ratings.length === 1 ? 'rating' : 'ratings'}</small></strong>
                                    ) : <span className='perf-muted'>No ratings yet</span>}
                                </div>
                                <div>
                                    <span className='perf-label'>Time logged</span>
                                    {totalMinutes > 0 ? <strong><FieldTimeOutlined /> {timeSpentLabel(totalMinutes)}</strong> : <span className='perf-muted'>None logged</span>}
                                </div>
                            </div>
                        </motion.section>

                        {/* Status tiles double as the list filter. */}
                        <motion.section className='perf-panel' {...rise(0.15)}>
                            <div className='perf-panel-head'>
                                <h2>Assignments</h2>
                                <span className='perf-muted'><ProfileOutlined /> {total} in this period</span>
                            </div>
                            <div className='perf-tiles'>
                                {STATUSES.map(s => {
                                    const share = total ? Math.round((counts[s] / total) * 100) : 0
                                    const active = statusFilter === s
                                    return (
                                        <button
                                            key={s}
                                            type='button'
                                            className={`perf-tile tone-${STATUS_TONE[s]}${active ? ' is-active' : ''}`}
                                            aria-pressed={active}
                                            onClick={() => setStatusFilter(active ? null : s)}
                                        >
                                            <span className='perf-tile-icon'>{statusIcon[s]}</span>
                                            <strong>{counts[s]}</strong>
                                            <span>{s}</span>
                                            <span className='perf-tile-bar' aria-hidden='true'>
                                                <motion.span
                                                    initial={reduceMotion ? false : { width: 0 }}
                                                    animate={{ width: `${share}%` }}
                                                    transition={{ duration: reduceMotion ? 0 : 0.7, ease: 'easeOut', delay: 0.25 }}
                                                />
                                            </span>
                                        </button>
                                    )
                                })}
                            </div>
                        </motion.section>
                    </div>

                    <motion.section className='perf-panel' {...rise(0.2)}>
                        <div className='perf-panel-head'>
                            <h2>Assigned vs completed</h2>
                            <span className='perf-muted'>Last 6 months</span>
                        </div>
                        {total ? <HighchartsReact highcharts={Highcharts} options={chartOptions} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description='Nothing assigned in this period' />}
                    </motion.section>

                    <motion.section className='perf-panel' {...rise(0.25)}>
                        <div className='perf-panel-head perf-list-head'>
                            <h2>
                                Interventions
                                {statusFilter && (
                                    <button type='button' className={`perf-pill tone-${STATUS_TONE[statusFilter]} perf-filter-pill`} onClick={() => setStatusFilter(null)}>
                                        {statusFilter} ✕
                                    </button>
                                )}
                            </h2>
                            <Input
                                allowClear
                                prefix={<SearchOutlined />}
                                placeholder='Search SME or intervention'
                                value={search}
                                onChange={e => setSearch(e.target.value)}
                                className='perf-search'
                            />
                        </div>

                        <AnimatePresence mode='wait' initial={false}>
                            <motion.div
                                key={`${statusFilter || 'all'}-${period}`}
                                initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={reduceMotion ? undefined : { opacity: 0, y: -6 }}
                                transition={{ duration: 0.2 }}
                            >
                                {!listRows.length ? (
                                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE}
                                        description={rows.length ? 'No interventions match' : 'No interventions assigned to this coordinator yet'} />
                                ) : isMobile ? (
                                    <div className='perf-cards'>
                                        {listRows.slice(0, visibleCount).map(r => {
                                            const s = statusOf(r)
                                            return (
                                                <article key={r.id} className='perf-card'>
                                                    <div className='perf-card-head'>
                                                        <div className='perf-cell-title'>
                                                            <strong>{r.interventionTitle || 'Untitled intervention'}</strong>
                                                            <span>{r.beneficiaryName || '—'}</span>
                                                        </div>
                                                        <span className={`perf-pill tone-${STATUS_TONE[s]}`}>{s}</span>
                                                    </div>
                                                    <Progress percent={Math.max(0, Math.min(100, r.progress || 0))} size='small'
                                                        strokeColor={progressColour(s, token)} />
                                                    <div className='perf-card-meta'>
                                                        {dueLabel(r)}
                                                        {timeSpentLabel(r.timeSpent) && <span><FieldTimeOutlined /> {timeSpentLabel(r.timeSpent)}</span>}
                                                        {r.flaggedForReview && <span className='perf-due is-overdue'><FlagOutlined /> Review</span>}
                                                    </div>
                                                </article>
                                            )
                                        })}
                                        {listRows.length > visibleCount && (
                                            <Button block onClick={() => setVisibleCount(c => c + 10)}>Show more ({listRows.length - visibleCount} left)</Button>
                                        )}
                                    </div>
                                ) : (
                                    <Table
                                        columns={columns as any}
                                        dataSource={listRows}
                                        rowKey='id'
                                        size='middle'
                                        pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
                                    />
                                )}
                            </motion.div>
                        </AnimatePresence>
                    </motion.section>
                </>
            )}
        </div>
    )
}

export default CoordinatorPerformance
