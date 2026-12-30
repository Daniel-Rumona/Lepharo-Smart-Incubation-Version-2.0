import React, { useMemo, useState } from 'react'
import {
    Empty,
    Pagination,
    Skeleton,
    Space,
    Tag,
    Tooltip,
    Typography,
    theme
} from 'antd'
import {
    CalendarOutlined,
    CheckCircleOutlined,
    ClockCircleOutlined,
    ExclamationCircleOutlined
} from '@ant-design/icons'
import dayjs, { Dayjs } from 'dayjs'
import { MotionCard } from '@/components/dashboards/metrics/Header'
import { movsLabel, packMovCount, packsWithMovs } from '@/services/movCounting'

const { Text } = Typography
const { useToken } = theme

type SubmissionRecord = {
    month?: string
    departmentId?: string
    interventions?: Array<{
        departmentId?: string
    }>
    [key: string]: any
}

type DepartmentMonthlyUploadStatusCardProps = {
    departments: Array<{ id: string; name?: string }>
    submissions: SubmissionRecord[]
    loading?: boolean
    title?: React.ReactNode
    /** Reporting window supplied by the dashboard topbar. */
    dateRange?: [Dayjs, Dayjs] | null
    /**
     * Assigned-intervention records used to tell whether a department had any
     * work in a month. When supplied, months without activity are shown as
     * "no activity" instead of overdue/pending. When omitted, every month is
     * treated as requiring an upload.
     */
    activity?: any[]
}

type MonthState = {
    key: string
    label: string
    state: 'uploaded' | 'overdue' | 'pending' | 'upcoming' | 'none'
    days?: number
    /** MOVs in the submitted pack. */
    movs?: number
}

type DepartmentStatus = {
    departmentId: string
    department: string
    months: MonthState[]
    uploaded: number
    /** MOVs across the department's submitted packs in the window. */
    movs: number
    overdue: number
    pending: number
    upcoming: number
    /** Months that actually need an upload (excludes no-activity months). */
    required: number
    /** All months shown in the window. */
    total: number
    maxOverdueDays: number
}

const normalizeMonth = (value?: string) => {
    const raw = String(value || '').trim()
    if (!raw) return ''

    const yyyyMm = raw.match(/^(\d{4})-(\d{2})/)
    if (yyyyMm) return `${yyyyMm[1]}-${yyyyMm[2]}`

    const parsed = dayjs(raw)
    return parsed.isValid() ? parsed.format('YYYY-MM') : ''
}

const getSubmissionDepartments = (record: SubmissionRecord) => {
    const ids = [
        record.departmentId,
        ...(Array.isArray(record.interventions)
            ? record.interventions.map(intervention => intervention?.departmentId)
            : [])
    ]
        .map(value => String(value || '').trim())
        .filter(Boolean)

    return Array.from(new Set(ids))
}

const ACTIVITY_DATE_FIELDS = [
    'createdAt',
    'updatedAt',
    'assignedAt',
    'startDate',
    'dueDate',
    'interventionDate',
    'completedAt',
    'assigneeCompletedAt',
    'date'
]

const toActivityMonth = (value: any) => {
    if (!value) return ''
    const parsed = value?.toDate
        ? dayjs(value.toDate())
        : value?.seconds
            ? dayjs(value.seconds * 1000)
            : dayjs(value)
    return parsed.isValid() ? parsed.format('YYYY-MM') : ''
}

const getMonthsInRange = (start: Dayjs, end: Dayjs) => {
    const months: Dayjs[] = []
    let cursor = start.startOf('month')
    const last = end.startOf('month')

    while (cursor.valueOf() <= last.valueOf()) {
        months.push(cursor)
        cursor = cursor.add(1, 'month')
    }

    return months
}

const DepartmentMonthlyUploadStatusCard: React.FC<
    DepartmentMonthlyUploadStatusCardProps
> = ({
    departments,
    submissions,
    loading = false,
    title = (
        <Space size={8}>
            <CalendarOutlined />
            <span>Monthly MOV packs submitted</span>
        </Space>
    ),
    dateRange,
    activity
}) => {
        const { token } = useToken()

        const [page, setPage] = useState(1)
        const PAGE_SIZE = 4

        // An all-time topbar selection intentionally has a bounded monthly
        // presentation: showing every historical month would turn this compact
        // status card into a register. Every explicit topbar range is honoured,
        // including a range that crosses two months.
        const range = useMemo<[Dayjs, Dayjs]>(() => {
            if (dateRange?.[0] && dateRange?.[1]) {
                return [dateRange[0].startOf('month'), dateRange[1].endOf('month')]
            }

            const now = dayjs()
            return [now.startOf('month'), now.endOf('month')]
        }, [dateRange])

        const months = useMemo(
            () => getMonthsInRange(range[0], range[1]),
            [range]
        )

        const uploadedKeys = useMemo(() => {
            const keys = new Set<string>()

            submissions.forEach(submission => {
                const month = normalizeMonth(submission.month)
                if (!month) return

                getSubmissionDepartments(submission).forEach(departmentId => {
                    keys.add(`${departmentId}::${month}`)
                })
            })

            return keys
        }, [submissions])

        // MOVs in each department's pack for a month: the pack is counted as a
        // pack, the MOVs inside as MOVs (src/services/movCounting.ts).
        const movsByKey = useMemo(() => {
            const counts = new Map<string, number>()

            submissions.forEach(submission => {
                const month = normalizeMonth(submission.month)
                const departmentId =
                    String(submission.departmentId || '').trim() ||
                    getSubmissionDepartments(submission)[0]
                if (!month || !departmentId) return
                const key = `${departmentId}::${month}`
                counts.set(key, (counts.get(key) || 0) + packMovCount(submission))
            })

            return counts
        }, [submissions])

        // `${department}::${YYYY-MM}` for every month a department had work.
        const activityKeys = useMemo(() => {
            if (!activity) return null

            const keys = new Set<string>()

            activity.forEach(row => {
                const departmentId = String(row?.departmentId || '').trim()
                if (!departmentId) return

                ACTIVITY_DATE_FIELDS.map(field => toActivityMonth(row?.[field]))
                    .filter(Boolean)
                    .forEach(month => keys.add(`${departmentId}::${month}`))
            })

            return keys
        }, [activity])

        const departmentStatuses = useMemo<DepartmentStatus[]>(() => {
            const now = dayjs().startOf('day')

            const byId = new Map(
                departments
                    .map(item => [String(item?.id || '').trim(), String(item?.name || '').trim()] as const)
                    .filter(([id]) => !!id)
            )

            return [...byId.entries()]
                .map(([departmentId, name]) => {
                    const department = name || 'Department'

                    const monthStates: MonthState[] = months.map(month => {
                        const key = month.format('YYYY-MM')
                        const label = month.format('MMM YYYY')
                        const uploaded = uploadedKeys.has(
                            `${departmentId}::${key}`
                        )

                        if (uploaded) {
                            return {
                                key,
                                label,
                                state: 'uploaded' as const,
                                movs: movsByKey.get(`${departmentId}::${key}`) || 0
                            }
                        }

                        if (
                            activityKeys &&
                            !activityKeys.has(`${departmentId}::${key}`)
                        ) {
                            return {
                                key,
                                label,
                                state: 'none' as const
                            }
                        }

                        const monthStart = month.startOf('month')
                        const deadline = month.endOf('month').startOf('day')

                        if (monthStart.isAfter(now, 'month')) {
                            return {
                                key,
                                label,
                                state: 'upcoming' as const
                            }
                        }

                        if (monthStart.isSame(now, 'month')) {
                            const daysRemaining = Math.max(
                                0,
                                deadline.diff(now, 'day')
                            )

                            return {
                                key,
                                label,
                                state: 'pending' as const,
                                days: daysRemaining
                            }
                        }

                        const overdueDays = Math.max(
                            1,
                            now.diff(deadline, 'day')
                        )

                        return {
                            key,
                            label,
                            state: 'overdue' as const,
                            days: overdueDays
                        }
                    })

                    const uploaded = monthStates.filter(
                        month => month.state === 'uploaded'
                    ).length
                    const overdueMonths = monthStates.filter(
                        month => month.state === 'overdue'
                    )
                    const pending = monthStates.filter(
                        month => month.state === 'pending'
                    ).length
                    const upcoming = monthStates.filter(
                        month => month.state === 'upcoming'
                    ).length

                    return {
                        departmentId,
                        department,
                        months: monthStates,
                        uploaded,
                        movs: monthStates.reduce((sum, month) => sum + (month.movs || 0), 0),
                        overdue: overdueMonths.length,
                        pending,
                        upcoming,
                        required: monthStates.filter(
                            month => month.state !== 'none'
                        ).length,
                        total: monthStates.length,
                        maxOverdueDays: overdueMonths.reduce(
                            (max, month) => Math.max(max, month.days || 0),
                            0
                        )
                    }
                })
                .sort((a, b) => {
                    if (a.overdue !== b.overdue) return b.overdue - a.overdue
                    if (a.uploaded !== b.uploaded) return a.uploaded - b.uploaded
                    return a.department.localeCompare(
                        b.department,
                        undefined,
                        { sensitivity: 'base' }
                    )
                })
        }, [departments, months, uploadedKeys, movsByKey, activityKeys])

        const pagedDepartmentStatuses = useMemo(() => {
            const start = (page - 1) * PAGE_SIZE
            return departmentStatuses.slice(start, start + PAGE_SIZE)
        }, [departmentStatuses, page])

        React.useEffect(() => {
            const maxPage = Math.max(
                1,
                Math.ceil(departmentStatuses.length / PAGE_SIZE)
            )

            if (page > maxPage) {
                setPage(maxPage)
            }
        }, [departmentStatuses.length, page])

        React.useEffect(() => {
            setPage(1)
        }, [range[0].valueOf(), range[1].valueOf()])

        const periodLabel =
            months.length === 1
                ? months[0].format('MMM YYYY')
                : `${months[0]?.format('MMM YYYY')} – ${months[months.length - 1]?.format('MMM YYYY')}`

        const periodPacks = departmentStatuses.reduce((sum, status) => sum + status.uploaded, 0)
        const periodMovs = departmentStatuses.reduce((sum, status) => sum + status.movs, 0)

        const monthVisual = (month: MonthState) => {
            if (month.state === 'uploaded') {
                return {
                    background: '#52c41a',
                    label: 'Submitted',
                    detail: `Pack submitted • ${movsLabel(month.movs || 0)}`
                }
            }

            if (month.state === 'overdue') {
                return {
                    background: '#ff4d4f',
                    label: 'Overdue',
                    detail: `Pack not submitted • Overdue by ${month.days} day${month.days === 1 ? '' : 's'}`
                }
            }

            if (month.state === 'pending') {
                const detail =
                    month.days === 0
                        ? 'Pack not submitted • Due today'
                        : `Pack not submitted • ${month.days} day${month.days === 1 ? '' : 's'} remaining`

                return {
                    background: '#faad14',
                    label: 'Pending',
                    detail
                }
            }

            if (month.state === 'none') {
                return {
                    background: token.colorFillTertiary,
                    label: 'No activity',
                    detail: 'Nothing to submit • no work recorded'
                }
            }

            return {
                background: token.colorFillSecondary,
                label: 'Upcoming',
                detail: 'Upcoming month'
            }
        }

        const renderSummary = (status: DepartmentStatus) => {
            if (status.total > 1 && status.required === 0) {
                return (
                    <Text
                        type='secondary'
                        style={{ display: 'block', textAlign: 'right', fontSize: 12 }}
                    >
                        No activity
                    </Text>
                )
            }

            if (status.total === 1) {
                const month = status.months[0]

                if (month.state === 'none') {
                    return (
                        <div style={{ textAlign: 'right' }}>
                            <Tag style={{ marginInlineEnd: 0, borderRadius: 999 }}>
                                Nothing to submit
                            </Tag>
                        </div>
                    )
                }

                if (month.state === 'uploaded') {
                    return (
                        <div style={{ textAlign: 'right' }}>
                            <Tag
                                color='success'
                                icon={<CheckCircleOutlined />}
                                style={{ marginInlineEnd: 0, borderRadius: 999 }}
                            >
                                Submitted
                            </Tag>
                            <Text
                                type='secondary'
                                style={{
                                    display: 'block',
                                    marginTop: 3,
                                    fontSize: 11
                                }}
                            >
                                {movsLabel(month.movs || 0)} in the pack
                            </Text>
                        </div>
                    )
                }

                if (month.state === 'overdue') {
                    return (
                        <div style={{ textAlign: 'right' }}>
                            <Tag
                                color='error'
                                icon={<ExclamationCircleOutlined />}
                                style={{ marginInlineEnd: 0, borderRadius: 999 }}
                            >
                                Not submitted
                            </Tag>
                            <Text
                                type='danger'
                                style={{
                                    display: 'block',
                                    marginTop: 3,
                                    fontSize: 11
                                }}
                            >
                                Overdue by {month.days} day
                                {month.days === 1 ? '' : 's'}
                            </Text>
                        </div>
                    )
                }

                if (month.state === 'pending') {
                    return (
                        <div style={{ textAlign: 'right' }}>
                            <Tag
                                color='warning'
                                icon={<ClockCircleOutlined />}
                                style={{ marginInlineEnd: 0, borderRadius: 999 }}
                            >
                                Not submitted
                            </Tag>
                            <Text
                                type='secondary'
                                style={{
                                    display: 'block',
                                    marginTop: 3,
                                    fontSize: 11
                                }}
                            >
                                {month.days === 0
                                    ? 'Due today'
                                    : `${month.days} day${month.days === 1 ? '' : 's'} remaining`}
                            </Text>
                        </div>
                    )
                }

                return (
                    <Tag
                        style={{
                            marginInlineEnd: 0,
                            borderRadius: 999
                        }}
                    >
                        Upcoming
                    </Tag>
                )
            }

            return (
                <div style={{ textAlign: 'right' }}>
                    <Text
                        strong
                        style={{
                            display: 'block',
                            fontSize: 13
                        }}
                    >
                        {status.uploaded}/{status.required} packs
                    </Text>
                    {status.movs > 0 && (
                        <Text type='secondary' style={{ display: 'block', fontSize: 11 }}>
                            {movsLabel(status.movs)}
                        </Text>
                    )}

                    {status.overdue > 0 ? (
                        <Text
                            type='danger'
                            style={{
                                display: 'block',
                                marginTop: 2,
                                fontSize: 11
                            }}
                        >
                            {status.overdue} overdue
                            {status.overdue === 1 && status.maxOverdueDays
                                ? ` • ${status.maxOverdueDays} days`
                                : ''}
                        </Text>
                    ) : status.pending > 0 ? (
                        <Text
                            style={{
                                display: 'block',
                                marginTop: 2,
                                fontSize: 11,
                                color: '#d48806'
                            }}
                        >
                            {status.pending} pending
                        </Text>
                    ) : status.upcoming > 0 ? (
                        <Text
                            type='secondary'
                            style={{
                                display: 'block',
                                marginTop: 2,
                                fontSize: 11
                            }}
                        >
                            {status.upcoming} upcoming
                        </Text>
                    ) : (
                        <Text
                            style={{
                                display: 'block',
                                marginTop: 2,
                                fontSize: 11,
                                color: '#389e0d'
                            }}
                        >
                            Complete
                        </Text>
                    )}
                </div>
            )
        }

        return (
            <MotionCard
                title={title}
                extra={
                    <Text type='secondary'>
                        {periodLabel}
                        {!loading && periodPacks > 0 ? ` · ${packsWithMovs(periodPacks, periodMovs)}` : ''}
                    </Text>
                }
            >
                {loading ? (
                    <div
                        style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8
                        }}
                    >
                        {Array.from({ length: 4 }).map((_, index) => (
                            <div
                                key={index}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 12,
                                    padding: '10px 12px',
                                    border: `1px solid ${token.colorBorderSecondary}`,
                                    borderRadius: 12
                                }}
                            >
                                <div style={{ flex: '1 1 38%', minWidth: 0 }}>
                                    <Skeleton.Input
                                        active
                                        size='small'
                                        style={{
                                            width: index % 2 === 0 ? 190 : 145,
                                            maxWidth: '100%'
                                        }}
                                    />
                                </div>

                                <Skeleton.Input
                                    active
                                    size='small'
                                    style={{
                                        flex: '1 1 42%',
                                        width: '100%',
                                        height: 12,
                                        borderRadius: 999
                                    }}
                                />

                                <Skeleton.Input
                                    active
                                    size='small'
                                    style={{
                                        width: 100
                                    }}
                                />
                            </div>
                        ))}
                    </div>
                ) : departmentStatuses.length === 0 ? (
                    <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description='No departments found.'
                    />
                ) : (
                    <div
                        style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8
                        }}
                    >
                        {pagedDepartmentStatuses.map(status => (
                            <div
                                key={status.departmentId}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 12,
                                    width: '100%',
                                    boxSizing: 'border-box',
                                    padding: '10px 12px',
                                    borderRadius: 12,
                                    border: `1px solid ${status.overdue > 0
                                        ? token.colorErrorBorder
                                        : token.colorBorderSecondary
                                        }`,
                                    background:
                                        status.overdue > 0
                                            ? token.colorErrorBg
                                            : token.colorBgContainer
                                }}
                            >
                                <div
                                    style={{
                                        flex: '1 1 auto',
                                        minWidth: 0
                                    }}
                                >
                                    <Text
                                        strong
                                        ellipsis={{
                                            tooltip: status.department
                                        }}
                                        style={{
                                            display: 'block',
                                            fontSize: 13
                                        }}
                                    >
                                        {status.department}
                                    </Text>
                                </div>

                                {status.total > 1 && (
                                    <div
                                        style={{
                                            display: 'flex',
                                            flex: '0 0 150px',
                                            width: 150,
                                            maxWidth: 150,
                                            height: 10,
                                            gap: 3
                                        }}
                                    >
                                        {status.months.map(month => {
                                            const visual = monthVisual(month)

                                            return (
                                                <Tooltip
                                                    key={month.key}
                                                    title={`${month.label}: ${visual.detail}`}
                                                >
                                                    <div
                                                        style={{
                                                            flex: 1,
                                                            minWidth: 6,
                                                            height: '100%',
                                                            borderRadius: 999,
                                                            background: visual.background,
                                                            border:
                                                                month.state === 'upcoming' ||
                                                                    month.state === 'none'
                                                                    ? `1px solid ${token.colorBorderSecondary}`
                                                                    : 'none'
                                                        }}
                                                    />
                                                </Tooltip>
                                            )
                                        })}
                                    </div>
                                )}

                                <div
                                    style={{
                                        flex: '0 0 128px',
                                        minWidth: 128
                                    }}
                                >
                                    {renderSummary(status)}
                                </div>
                            </div>
                        ))}

                        {departmentStatuses.length > PAGE_SIZE && (
                            <div
                                style={{
                                    display: 'flex',
                                    justifyContent: 'center',
                                    marginTop: 14
                                }}
                            >
                                <Pagination
                                    current={page}
                                    pageSize={PAGE_SIZE}
                                    total={departmentStatuses.length}
                                    showSizeChanger={false}
                                    hideOnSinglePage
                                    onChange={setPage}
                                />
                            </div>
                        )}
                    </div>
                )}
            </MotionCard>
        )
    }

export default DepartmentMonthlyUploadStatusCard
