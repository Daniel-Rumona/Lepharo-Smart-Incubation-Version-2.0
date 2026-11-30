import React, { useMemo } from 'react'
import { Col, Modal, Row, Table, Typography, theme } from 'antd'
import Highcharts from 'highcharts'
import HighchartsReact from 'highcharts-react-official'
import dayjs from 'dayjs'
import { MotionCard } from '@/components/dashboards/metrics/Header'
import {
    EMPTY_INCIDENTS,
    INCIDENT_INDICATORS,
    RISK_SECTORS,
    STATUTORY_TRAININGS,
    addIncidents,
    type IncidentCounts,
    type IncidentIndicatorKey
} from '@/lib/hseSafety'
import type { IncidentView, Period } from './incidentWorkspace'

const { Text } = Typography

type Props = {
    open: boolean
    onClose: () => void
    /** The SMEs the toolbar filters leave, so the overview matches the list. */
    views: IncidentView[]
    period: Period
}

/** The programme picture behind the list: incidents over 12 months, risk assessments by sector, training done. */
export const IncidentOverview: React.FC<Props> = ({ open, onClose, views, period }) => {
    const { token } = theme.useToken()

    const colors: Record<IncidentIndicatorKey, string> = {
        fatalities: token.colorErrorText,
        lti: token.colorError,
        mtc: token.colorWarning,
        fac: token.colorInfo,
        nearMisses: token.colorPrimary,
        propertyDamage: token.colorTextTertiary
    }
    const axis = { color: token.colorTextSecondary }
    const base = (height: number): Highcharts.Options => ({
        chart: { backgroundColor: 'transparent', height, style: { fontFamily: 'inherit' } },
        title: { text: undefined },
        credits: { enabled: false },
        legend: { itemStyle: { color: token.colorTextSecondary, fontWeight: '500' }, itemHoverStyle: { color: token.colorText } },
        tooltip: { shared: true, backgroundColor: token.colorBgElevated, style: { color: token.colorText }, borderColor: token.colorBorder },
        yAxis: { title: { text: undefined }, allowDecimals: false, gridLineColor: token.colorBorderSecondary, labels: { style: axis } }
    })

    const trend = useMemo(() => {
        const last = period.end.isAfter(dayjs()) ? dayjs().startOf('month') : period.end.startOf('month')
        return Array.from({ length: 12 }, (_, i) => last.subtract(11 - i, 'month')).map(m => {
            const key = m.format('YYYY-MM')
            const counts = views.reduce<IncidentCounts>((acc, v) => {
                const r = v.reports.get(key)
                return r ? addIncidents(acc, r) : acc
            }, { ...EMPTY_INCIDENTS })
            return { label: m.format('MMM YY'), counts }
        })
    }, [views, period])

    const sectors = useMemo(
        () =>
            RISK_SECTORS.map(sector => {
                const inSector = views.filter(v => v.riskSector === sector)
                const done = inSector.filter(v => v.record?.riskAssessmentDone).length
                return { sector, done, notDone: inSector.length - done }
            }),
        [views]
    )

    const trainings = useMemo(
        () =>
            STATUTORY_TRAININGS.map(t => {
                const done = views.filter(v => v.record?.trainings?.[t.key]).length
                return { ...t, done, notDone: views.length - done }
            }),
        [views]
    )

    const trendOptions: Highcharts.Options = {
        ...base(280),
        xAxis: { categories: trend.map(t => t.label), lineColor: token.colorBorderSecondary, labels: { style: axis } },
        plotOptions: { column: { stacking: 'normal', borderWidth: 0, groupPadding: 0.18 } },
        series: INCIDENT_INDICATORS.map(i => ({ type: 'column' as const, name: i.short, data: trend.map(t => t.counts[i.key]), color: colors[i.key] }))
    }

    const sectorOptions: Highcharts.Options = {
        ...base(RISK_SECTORS.length * 24 + 60),
        xAxis: { categories: sectors.map(s => s.sector), lineColor: token.colorBorderSecondary, labels: { style: axis } },
        plotOptions: { bar: { stacking: 'normal', borderWidth: 0, groupPadding: 0.12 } },
        series: [
            { type: 'bar', name: 'Assessed', data: sectors.map(s => s.done), color: token.colorSuccess },
            { type: 'bar', name: 'Not assessed', data: sectors.map(s => s.notDone), color: token.colorBorder }
        ]
    }

    const subtitle = (text: string) => <Text type='secondary' style={{ fontSize: 12, fontWeight: 400 }}>{text}</Text>
    const assessed = sectors.reduce((n, s) => n + s.done, 0)

    return (
        <Modal centered title='HSE overview' open={open} onCancel={onClose} footer={null} width={1040} destroyOnClose>
            <Row gutter={[16, 16]}>
                <Col span={24} data-guide='incident-overview-trend'>
                    <MotionCard title={<div><Text strong>Incidents by month</Text><br />{subtitle(`${views.length} SMEs · 12 months to ${trend[trend.length - 1]?.label}`)}</div>}>
                        <HighchartsReact highcharts={Highcharts} options={trendOptions} />
                    </MotionCard>
                </Col>
                <Col xs={24} lg={13} data-guide='incident-overview-sectors'>
                    <MotionCard title={<div><Text strong>Baseline risk assessment by sector</Text><br />{subtitle(`${assessed} of ${views.length} SMEs assessed`)}</div>}>
                        <HighchartsReact highcharts={Highcharts} options={sectorOptions} />
                    </MotionCard>
                </Col>
                <Col xs={24} lg={11} data-guide='incident-overview-training'>
                    <MotionCard title={<div><Text strong>OHS statutory training</Text><br />{subtitle(`${views.length} SMEs`)}</div>}>
                        <Table
                            rowKey='key'
                            size='small'
                            pagination={false}
                            dataSource={trainings}
                            columns={[
                                { title: 'Type of training', dataIndex: 'label' },
                                { title: 'Done', dataIndex: 'done', align: 'center', width: 70, render: v => <Text strong style={{ color: token.colorSuccess }}>{v}</Text> },
                                { title: 'Not done', dataIndex: 'notDone', align: 'center', width: 84, render: v => <Text type={v ? 'danger' : 'secondary'}>{v}</Text> }
                            ]}
                        />
                    </MotionCard>
                </Col>
            </Row>
        </Modal>
    )
}
