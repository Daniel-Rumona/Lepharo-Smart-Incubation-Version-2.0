import React from 'react'
import { Button, Checkbox, DatePicker, Segmented, Select, Switch, Tag, Tooltip } from 'antd'
import {
    AlertOutlined,
    EditOutlined,
    FireOutlined,
    MedicineBoxOutlined,
    PlusOutlined,
    SafetyCertificateOutlined
} from '@ant-design/icons'
import { motion, useReducedMotion } from 'framer-motion'
import dayjs, { Dayjs } from 'dayjs'
import { Timestamp } from 'firebase/firestore'
import { EntityAvatar } from '@/components/workspace'
import { MotionCard } from '@/components/dashboards/metrics/Header'
import { IconChip } from '@/components/dashboards/metrics/MetricTile'
import {
    INCIDENT_INDICATORS,
    RISK_SECTORS,
    STATUTORY_TRAININGS,
    countsOf,
    totalIncidents,
    type StatutoryTrainingKey
} from '@/lib/hseSafety'
import { STATUS_META, breakdownText, type DetailSection, type IncidentView, type Period } from './incidentWorkspace'
import './incidents.css'

const HISTORY_MONTHS = 12

type Props = {
    view: IncidentView
    period: Period
    section: DetailSection
    onSectionChange: (section: DetailSection) => void
    /** Opens the record form for this SME, on the given month. */
    onRecord: (month?: Dayjs) => void
    /** Merges a change into the SME's hseSmeSafety record. */
    onSaveSafety: (patch: Record<string, any>) => void
}

/** One SME: its incidents for the period and month by month, its risk assessment and its statutory training. */
export const IncidentDetail: React.FC<Props> = ({ view, period, section, onSectionChange, onRecord, onSaveSafety }) => {
    const reduceMotion = useReducedMotion()
    const enter = (delay = 0) =>
        reduceMotion ? {} : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.26, ease: 'easeOut' as const, delay } }

    const meta = STATUS_META[view.status]
    const record = view.record
    const assessedOn = record?.riskAssessmentDate?.toDate ? dayjs(record.riskAssessmentDate.toDate()) : null
    const lastMonth = period.end.isAfter(dayjs()) ? dayjs().startOf('month') : period.end.startOf('month')
    const history = Array.from({ length: HISTORY_MONTHS }, (_, i) => lastMonth.subtract(i, 'month'))

    const incidents = (
        <>
            <section>
                <h3 className='ws-section-title'>{period.label}</h3>
                <dl className='ws-facts inc-facts'>
                    {INCIDENT_INDICATORS.map(i => (
                        <div key={i.key}>
                            <dt>
                                <Tooltip title={i.measurement}>{i.label}</Tooltip>
                            </dt>
                            <dd className={view.counts[i.key] > 0 && (i.key === 'fatalities' || i.key === 'lti') ? 'qtx-tone-danger inc-danger' : undefined}>
                                {view.reported ? view.counts[i.key] : '—'}
                            </dd>
                        </div>
                    ))}
                </dl>
            </section>

            <section data-guide='incident-history'>
                <h3 className='ws-section-title'>Monthly reports · last {HISTORY_MONTHS} months</h3>
                <div className='inc-cards'>
                    {history.map(month => {
                        const report = view.reports.get(month.format('YYYY-MM'))
                        const counts = report ? countsOf(report) : null
                        const total = counts ? totalIncidents(counts) : 0
                        const tone = !counts ? 'neutral' : total === 0 ? 'success' : counts.fatalities || counts.lti ? 'danger' : 'warning'
                        return (
                            <article key={month.format('YYYY-MM')} className='inc-card'>
                                <IconChip size={36} radius={10} tone={tone} icon={total ? <AlertOutlined /> : <SafetyCertificateOutlined />} />
                                <div className='inc-card-main'>
                                    <div className='inc-card-head'>
                                        <span className='inc-card-title'>{month.format('MMMM YYYY')}</span>
                                        <Tag bordered={false} color={!counts ? 'default' : total === 0 ? 'green' : tone === 'danger' ? 'red' : 'orange'}>
                                            {!counts ? 'Not reported' : total === 0 ? 'Zero incidents' : `${total} incident${total === 1 ? '' : 's'}`}
                                        </Tag>
                                    </div>
                                    {counts && total > 0 && <div className='inc-card-facts'>{breakdownText(counts)}</div>}
                                    {report?.notes && <div className='inc-card-note'>{report.notes}</div>}
                                </div>
                                <div className='inc-card-actions'>
                                    <Button size='small' icon={counts ? <EditOutlined /> : <PlusOutlined />} onClick={() => onRecord(month)}>
                                        {counts ? 'Edit' : 'Record'}
                                    </Button>
                                </div>
                            </article>
                        )
                    })}
                </div>
            </section>
        </>
    )

    const risk = (
        <section data-guide='incident-risk-panel'>
            <h3 className='ws-section-title'>Baseline risk assessment</h3>
            <div className='inc-form'>
                <div>
                    <label className='ws-filter-label' htmlFor='inc-risk-sector'>Sector</label>
                    <Select
                        id='inc-risk-sector'
                        showSearch
                        style={{ width: '100%' }}
                        value={view.riskSector}
                        options={RISK_SECTORS.map(s => ({ value: s, label: `${s} Baseline Risk Assessment` }))}
                        onChange={value => onSaveSafety({ riskSector: value })}
                    />
                    <div className='inc-hint'>Profile sector: {view.sme.sector}</div>
                </div>
                <div className='inc-form-row'>
                    <Checkbox
                        checked={Boolean(record?.riskAssessmentDone)}
                        onChange={e =>
                            onSaveSafety({
                                riskAssessmentDone: e.target.checked,
                                riskAssessmentDate: e.target.checked ? Timestamp.fromDate((assessedOn || dayjs()).toDate()) : null
                            })
                        }
                    >
                        Assessment done
                    </Checkbox>
                    {record?.riskAssessmentDone && (
                        <DatePicker
                            format='D MMM YYYY'
                            allowClear={false}
                            value={assessedOn}
                            aria-label='Date assessed'
                            disabledDate={d => d.isAfter(dayjs().endOf('day'))}
                            onChange={value => value && onSaveSafety({ riskAssessmentDate: Timestamp.fromDate(value.toDate()) })}
                        />
                    )}
                </div>
            </div>
        </section>
    )

    const training = (
        <section data-guide='incident-training-panel'>
            <h3 className='ws-section-title'>
                OHS statutory training · {view.trainingsDone} of {STATUTORY_TRAININGS.length} done
            </h3>
            <div className='inc-cards'>
                {STATUTORY_TRAININGS.map(t => {
                    const done = Boolean(record?.trainings?.[t.key])
                    return (
                        <article key={t.key} className='inc-card'>
                            <IconChip size={36} radius={10} tone={done ? 'success' : 'neutral'} icon={<MedicineBoxOutlined />} />
                            <div className='inc-card-main'>
                                <div className='inc-card-head'>
                                    <span className='inc-card-title'>{t.label}</span>
                                </div>
                            </div>
                            <div className='inc-card-actions'>
                                <Switch
                                    checked={done}
                                    checkedChildren='Done'
                                    unCheckedChildren='Not done'
                                    aria-label={`${t.label} done`}
                                    onChange={checked => onSaveSafety({ trainings: { [t.key as StatutoryTrainingKey]: checked } })}
                                />
                            </div>
                        </article>
                    )
                })}
            </div>
        </section>
    )

    return (
        <div className='ws-detail' data-guide='incident-detail'>
            <MotionCard>
                <motion.header key={`head-${view.sme.id}`} className='ws-detail-head' {...enter()}>
                    <EntityAvatar name={view.sme.smmeName} size={52} sme={{ participantId: view.sme.participantId }} />
                    <div className='ws-detail-identity'>
                        <h2 className='ws-detail-name'>{view.sme.smmeName}</h2>
                        <div className='ws-detail-sub'>{view.riskSector}</div>
                        <div className='ws-detail-tags'>
                            <Tag color={meta.color}>{view.status === 'incidents' ? `${view.total} incident${view.total === 1 ? '' : 's'}` : meta.label}</Tag>
                            <Tag color={record?.riskAssessmentDone ? 'green' : 'default'}>
                                {record?.riskAssessmentDone ? 'Risk assessed' : 'No risk assessment'}
                            </Tag>
                            <Tag color={view.trainingsDone === STATUTORY_TRAININGS.length ? 'green' : 'default'}>
                                Training {view.trainingsDone}/{STATUTORY_TRAININGS.length}
                            </Tag>
                        </div>
                    </div>
                    <div className='ws-detail-actions'>
                        <Button type='primary' icon={<PlusOutlined />} onClick={() => onRecord()}>
                            Record month
                        </Button>
                    </div>
                </motion.header>

                <motion.div key={`summary-${view.sme.id}`} className='inc-summary' data-guide='incident-summary' {...enter(0.04)}>
                    <div className='inc-summary-figure'>{view.reported ? view.total : '—'}</div>
                    <div className='inc-summary-text'>
                        <div className='inc-summary-label'>Incidents in {period.label}</div>
                        <div className='inc-summary-sub'>
                            {view.reported} of {view.expected} month{view.expected === 1 ? '' : 's'} reported
                        </div>
                    </div>
                    {view.serious > 0 && <span className='inc-count qtx-tone-danger'>{view.serious} lost time or fatal</span>}
                </motion.div>

                <div className='ws-detail-tabs'>
                    <Segmented
                        block
                        value={section}
                        onChange={v => onSectionChange(v as DetailSection)}
                        options={[
                            { label: 'Incidents', value: 'incidents', icon: <AlertOutlined /> },
                            { label: <span data-guide='incident-risk-tab'>Risk assessment</span>, value: 'risk', icon: <FireOutlined /> },
                            { label: <span data-guide='incident-training-tab'>Training</span>, value: 'training', icon: <SafetyCertificateOutlined /> }
                        ]}
                    />
                    <div className='ws-detail-pane'>
                        <motion.div key={`${section}-${view.sme.id}`} className='ws-detail-body' {...enter(0.08)}>
                            {section === 'incidents' ? incidents : section === 'risk' ? risk : training}
                        </motion.div>
                    </div>
                </div>
            </MotionCard>
        </div>
    )
}
