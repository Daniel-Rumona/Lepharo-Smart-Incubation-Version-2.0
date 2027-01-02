import {
    ApartmentOutlined,
    ClockCircleOutlined,
    DashboardOutlined,
    RiseOutlined
} from '@ant-design/icons'

import { MetricsGrid, type DashboardMetric } from '@/components/dashboards/metrics/MetricsGrid'

export type RegisterMetrics = {
    total: number
    withStaffDelays: number
    notServiced: number
    critical: number
    high: number
    rising: number
    /** Mean risk score of the SMEs in view, 0–100. */
    averageScore: number
    /** Departments that have delivered at least once, as a share of those expected. */
    coveragePercent: number
    /** Median days since each SME's last service; null when none has been serviced. */
    medianDaysSinceService: number | null
}

/** What a focus chip narrows the register to. */
export type MetricFocus = 'staff_delays' | 'not_serviced' | 'critical' | 'rising'

const percentOf = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0)

/**
 * The register's KPIs: how risky, how well served and how fast it is moving.
 * The counts that narrow the list are the focus chips under the search.
 */
export default function RegisterMetricsRow({ metrics }: { metrics: RegisterMetrics }) {
    const risingPercent = percentOf(metrics.rising, metrics.total)
    const scoreTone =
        metrics.averageScore >= 70 ? 'danger' : metrics.averageScore >= 45 ? 'warning' : 'success'

    const cards: DashboardMetric[] = [
        {
            key: 'average-risk',
            title: 'Average risk score',
            mobileTitle: 'Avg risk',
            value: `${metrics.averageScore}/100`,
            subtitle: `${metrics.critical} Critical · ${metrics.high} High`,
            important: true,
            icon: <DashboardOutlined />,
            tone: scoreTone,
            info: 'The mean risk score of the SMEs in view. 70 or more is Critical territory.'
        },
        {
            key: 'coverage',
            title: 'Service coverage',
            mobileTitle: 'Coverage',
            value: `${metrics.coveragePercent}%`,
            subtitle: `${metrics.notServiced} SME${metrics.notServiced === 1 ? '' : 's'} not serviced yet`,
            important: true,
            icon: <ApartmentOutlined />,
            tone: metrics.coveragePercent >= 75 ? 'success' : metrics.coveragePercent >= 40 ? 'warning' : 'danger',
            info: 'Of the departments each SME’s Developmental Plan expects, the share that has delivered at least one service.'
        },
        {
            key: 'days-since-service',
            title: 'Days since last service',
            mobileTitle: 'Since service',
            value: metrics.medianDaysSinceService === null ? '—' : `${metrics.medianDaysSinceService} days`,
            subtitle: 'Median across SMEs',
            icon: <ClockCircleOutlined />,
            tone: 'info',
            info: 'Half the SMEs in view were last serviced longer ago than this.'
        },
        {
            key: 'rising',
            title: 'Risk rising',
            value: `${risingPercent}%`,
            subtitle: `${metrics.rising} SME${metrics.rising === 1 ? '' : 's'} up in the last 7 days`,
            icon: <RiseOutlined />,
            tone: risingPercent >= 20 ? 'danger' : 'warning',
            info: 'SMEs whose score rose 5 or more points, or moved up a risk level, in the last 7 days.'
        }
    ]

    return <MetricsGrid metrics={cards} />
}
