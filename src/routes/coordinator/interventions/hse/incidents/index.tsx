import React, { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Col, Drawer, Empty, Input, Popover, Row, Segmented, Select, Tooltip, message } from 'antd'
import {
    AlertOutlined,
    BarChartOutlined,
    CheckCircleOutlined,
    DownloadOutlined,
    ExclamationCircleOutlined,
    FilterOutlined,
    MedicineBoxOutlined,
    PlusOutlined,
    SearchOutlined,
    WarningOutlined
} from '@ant-design/icons'
import { Helmet } from 'react-helmet'
import { motion, useReducedMotion } from 'framer-motion'
import { collection, doc, onSnapshot, query, serverTimestamp, setDoc, where } from 'firebase/firestore'
import * as XLSX from 'xlsx'
import type { Dayjs } from 'dayjs'

import { db } from '@/firebase'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { useIsMobile } from '@/hooks/useIsMobile'
import { useActiveProgramId } from '@/lib/useActiveProgramId'
import { useDashboardDateRange } from '@/lib/useDashboardDateRange'
import { DashboardFilterBar, MotionCard } from '@/components/dashboards/metrics/Header'
import { MetricTile } from '@/components/dashboards/metrics/MetricTile'
import { ChoiceFilter, FilterPanel } from '@/components/workspace'
import { usePageGuides } from '@/components/guide-me'
import {
    EMPTY_INCIDENTS,
    INCIDENT_INDICATORS,
    RISK_SECTORS,
    STATUTORY_TRAININGS,
    addIncidents,
    countsOf,
    type IncidentCounts,
    type IncidentReport,
    type SmeSafetyRecord
} from '@/lib/hseSafety'
import {
    SEGMENT_OPTIONS,
    STATUS_META,
    buildSmes,
    buildView,
    defaultReportMonth,
    inSegment,
    normalizeKey,
    periodFromRange,
    sortViews,
    type DetailSection,
    type IncidentSme,
    type IncidentSort,
    type IncidentView,
    type StatusSegment
} from './incidentWorkspace'
import { IncidentList } from './IncidentList'
import { IncidentDetail } from './IncidentDetail'
import { RecordIncidentModal } from './RecordIncidentModal'
import { IncidentOverview } from './IncidentOverview'
import { INCIDENT_GUIDES } from './incidentGuides'
import './incidents.css'

/**
 * HSE Incidents (route /metrics/incidents). The SME list beside one SME's
 * detail: monthly incident statistics, the baseline risk assessment and OHS
 * statutory training. The overview holds the programme-wide charts.
 */
const IncidentsPage: React.FC = () => {
    const { user } = useFullIdentity() as { user?: any }
    const { activeProgramId, isAllPrograms } = useActiveProgramId()
    const isMobile = useIsMobile()
    const reduceMotion = useReducedMotion()
    // The reporting period is the topbar's, like the other HSE pages.
    const { range } = useDashboardDateRange()
    usePageGuides(INCIDENT_GUIDES)

    const [loading, setLoading] = useState(true)
    const [smes, setSmes] = useState<IncidentSme[]>([])
    const [reports, setReports] = useState<IncidentReport[]>([])
    const [safety, setSafety] = useState<Map<string, SmeSafetyRecord>>(new Map())

    const [search, setSearch] = useState('')
    const [segment, setSegment] = useState<StatusSegment>('all')
    const [sector, setSector] = useState('all')
    const [riskFilter, setRiskFilter] = useState('all')
    const [trainingFilter, setTrainingFilter] = useState('all')
    const [sort, setSort] = useState<IncidentSort>('incidents')

    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [section, setSection] = useState<DetailSection>('incidents')
    const [drawerOpen, setDrawerOpen] = useState(false)
    const [overviewOpen, setOverviewOpen] = useState(false)
    const [recordFor, setRecordFor] = useState<{ applicationId?: string; month: Dayjs } | null>(null)

    /* ---------- data ---------- */

    useEffect(() => {
        setLoading(true)
        const appConstraints: any[] = [where('applicationStatus', 'in', ['Accepted', 'accepted'])]
        const programConstraints: any[] = []
        if (!isAllPrograms && activeProgramId) {
            appConstraints.push(where('programId', '==', activeProgramId))
            programConstraints.push(where('programId', '==', activeProgramId))
        }

        const pending = new Set(['participants', 'applications', 'reports', 'safety'])
        const done = (key: string) => {
            pending.delete(key)
            if (!pending.size) setLoading(false)
        }
        let appDocs: any[] = []
        let participantIndex = new Map<string, any>()
        const rebuild = () => setSmes(buildSmes(appDocs, participantIndex))
        const onError = (key: string, what: string) => (error: unknown) => {
            console.error(`Failed to load ${what}:`, error)
            message.error(`Failed to load ${what}.`)
            done(key)
        }

        const unsubs = [
            onSnapshot(
                query(collection(db, 'participants')),
                snap => {
                    const index = new Map<string, any>()
                    snap.docs.forEach(d => {
                        const row = { id: d.id, ...(d.data() as any) }
                        ;[row.id, row.participantId, row.applicationId].forEach(k => {
                            const key = normalizeKey(k)
                            if (key && !index.has(key)) index.set(key, row)
                        })
                    })
                    participantIndex = index
                    rebuild()
                    done('participants')
                },
                onError('participants', 'SME profiles')
            ),
            onSnapshot(
                query(collection(db, 'applications'), ...appConstraints),
                snap => {
                    appDocs = snap.docs
                    rebuild()
                    done('applications')
                },
                onError('applications', 'SMEs')
            ),
            onSnapshot(
                query(collection(db, 'hseIncidentReports'), ...programConstraints),
                snap => {
                    setReports(snap.docs.map(d => ({ ...(d.data() as any), ...countsOf(d.data()), id: d.id }) as IncidentReport))
                    done('reports')
                },
                onError('reports', 'incident reports')
            ),
            onSnapshot(
                query(collection(db, 'hseSmeSafety'), ...programConstraints),
                snap => {
                    setSafety(new Map(snap.docs.map(d => [d.id, { id: d.id, ...(d.data() as any) } as SmeSafetyRecord])))
                    done('safety')
                },
                onError('safety', 'risk assessment and training records')
            )
        ]
        return () => unsubs.forEach(u => u())
    }, [activeProgramId, isAllPrograms])

    /* ---------- derived ---------- */

    const earliestMonth = useMemo(() => reports.reduce<string | undefined>((min, r) => (r.month && (!min || r.month < min) ? r.month : min), undefined), [reports])
    const period = useMemo(() => periodFromRange(range, earliestMonth), [range, earliestMonth])

    const reportsByApp = useMemo(() => {
        const map = new Map<string, Map<string, IncidentReport>>()
        reports.forEach(r => {
            if (!r.applicationId || !r.month) return
            if (!map.has(r.applicationId)) map.set(r.applicationId, new Map())
            map.get(r.applicationId)!.set(r.month, r)
        })
        return map
    }, [reports])

    const views = useMemo(
        () => smes.map(sme => buildView(sme, period, reportsByApp.get(sme.id), safety.get(sme.id))),
        [smes, period, reportsByApp, safety]
    )

    // Everything but the status strip, so the strip's counts match what it would show.
    const base = useMemo(() => {
        const q = search.trim().toLowerCase()
        return views.filter(v => {
            if (q && ![v.sme.smmeName, v.sme.sector, v.riskSector].some(s => s.toLowerCase().includes(q))) return false
            if (sector !== 'all' && v.riskSector !== sector) return false
            if (riskFilter !== 'all' && (riskFilter === 'Done') !== Boolean(v.record?.riskAssessmentDone)) return false
            if (trainingFilter !== 'all' && (trainingFilter === 'Complete') !== (v.trainingsDone === STATUTORY_TRAININGS.length)) return false
            return true
        })
    }, [views, search, sector, riskFilter, trainingFilter])

    const segmentCounts = useMemo(() => {
        const c: Record<StatusSegment, number> = { all: base.length, incidents: 0, zero: 0, missing: 0 }
        base.forEach(v => (['incidents', 'zero', 'missing'] as StatusSegment[]).forEach(s => inSegment(v, s) && (c[s] += 1)))
        return c
    }, [base])

    const rows = useMemo(() => sortViews(base.filter(v => inSegment(v, segment)), sort), [base, segment, sort])

    const totals = useMemo(() => base.reduce<IncidentCounts>((acc, v) => addIncidents(acc, v.counts), { ...EMPTY_INCIDENTS }), [base])

    // Keep a selection: the first SME whenever the current one leaves the list.
    useEffect(() => {
        if (!rows.length) setSelectedId(null)
        else if (!selectedId || !rows.some(r => r.sme.id === selectedId)) setSelectedId(rows[0].sme.id)
    }, [rows]) // eslint-disable-line react-hooks/exhaustive-deps

    const selected = rows.find(r => r.sme.id === selectedId) || null

    /* ---------- writes ---------- */

    const saveSafety = async (view: IncidentView, patch: Record<string, any>) => {
        try {
            await setDoc(
                doc(db, 'hseSmeSafety', view.sme.id),
                {
                    applicationId: view.sme.id,
                    participantId: view.sme.participantId || null,
                    programId: view.sme.programId || activeProgramId || null,
                    smmeName: view.sme.smmeName,
                    ...patch,
                    updatedAt: serverTimestamp(),
                    updatedBy: user?.uid || null
                },
                { merge: true }
            )
        } catch (error) {
            console.error('Failed to save safety record:', error)
            message.error('Could not save. Please try again.')
        }
    }

    const exportExcel = () => {
        const wb = XLSX.utils.book_new()
        XLSX.utils.book_append_sheet(
            wb,
            XLSX.utils.json_to_sheet(
                rows.map(v => ({
                    SME: v.sme.smmeName,
                    Sector: v.riskSector,
                    'Months reported': `${v.reported} / ${v.expected}`,
                    ...Object.fromEntries(INCIDENT_INDICATORS.map(i => [i.label, v.counts[i.key]])),
                    'Total incidents': v.total,
                    Status: STATUS_META[v.status].label,
                    'Baseline risk assessment': v.record?.riskAssessmentDone ? 'Done' : 'Not done',
                    ...Object.fromEntries(STATUTORY_TRAININGS.map(t => [t.label, v.record?.trainings?.[t.key] ? 'Done' : 'Not done']))
                }))
            ),
            `Incidents ${period.label}`.slice(0, 31)
        )
        XLSX.writeFile(wb, `HSE incidents ${period.label}.xlsx`)
    }

    /* ---------- toolbar ---------- */

    const rise = (delay: number) =>
        reduceMotion ? {} : { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.3, ease: 'easeOut' as const, delay } }

    const activeFilters = [sector !== 'all', riskFilter !== 'all', trainingFilter !== 'all'].filter(Boolean).length

    const filterPanel = (
        <FilterPanel
            canReset={activeFilters > 0}
            onReset={() => {
                setSector('all')
                setRiskFilter('all')
                setTrainingFilter('all')
            }}
        >
            <ChoiceFilter id='inc-sector' label='Sector' allLabel='All sectors' value={sector} values={[...RISK_SECTORS]} onChange={setSector} />
            <ChoiceFilter id='inc-risk' label='Baseline risk assessment' allLabel='Any' value={riskFilter} values={['Done', 'Not done']} onChange={setRiskFilter} />
            <ChoiceFilter id='inc-training' label='Statutory training' allLabel='Any' value={trainingFilter} values={['Complete', 'Outstanding']} onChange={setTrainingFilter} />
        </FilterPanel>
    )

    const segmentOptions = SEGMENT_OPTIONS.map(s => ({
        value: s.value,
        label: (
            <span className='inc-seg'>
                {s.label}
                {!loading && <span className={`inc-seg-count qtx-tone-${s.tone}`}>{segmentCounts[s.value]}</span>}
            </span>
        )
    }))

    const tiles = [
        { key: 'total', tone: 'accent' as const, icon: <AlertOutlined />, title: 'Incidents', value: INCIDENT_INDICATORS.reduce((n, i) => n + totals[i.key], 0), subtitle: `In ${period.label}`, segment: 'incidents' as StatusSegment },
        { key: 'serious', tone: 'danger' as const, icon: <WarningOutlined />, title: 'Lost time & fatalities', mobileTitle: 'LTI & fatal', value: totals.lti + totals.fatalities, subtitle: `${totals.fatalities} fatal · ${totals.lti} LTI` },
        { key: 'treatment', tone: 'warning' as const, icon: <MedicineBoxOutlined />, title: 'Treatment cases', mobileTitle: 'Treatment', value: totals.mtc + totals.fac, subtitle: `${totals.mtc} MTC · ${totals.fac} first aid` },
        { key: 'near', tone: 'info' as const, icon: <ExclamationCircleOutlined />, title: 'Near misses', value: totals.nearMisses, subtitle: `${totals.propertyDamage} property damage` },
        { key: 'zero', tone: 'success' as const, icon: <CheckCircleOutlined />, title: 'Zero incidents', value: segmentCounts.zero, subtitle: `Of ${base.length} SMEs`, segment: 'zero' as StatusSegment },
        { key: 'missing', tone: 'neutral' as const, icon: <ExclamationCircleOutlined />, title: 'Not reported', value: segmentCounts.missing, subtitle: period.months.length > 1 ? 'Missing a month or more' : `For ${period.label}`, segment: 'missing' as StatusSegment }
    ]

    const detail = selected && (
        <IncidentDetail
            view={selected}
            period={period}
            section={section}
            onSectionChange={setSection}
            onRecord={month => setRecordFor({ applicationId: selected.sme.id, month: month || defaultReportMonth(period) })}
            onSaveSafety={patch => saveSafety(selected, patch)}
        />
    )

    return (
        <div className='ws-page'>
            <Helmet>
                <title>Incidents | Smart Incubation</title>
            </Helmet>

            <motion.div {...rise(0)}>
                <Row data-guide='incident-metrics' gutter={[12, 12]} style={{ marginBottom: 12 }}>
                    {(isMobile ? tiles.filter(tile => tile.key === 'total' || tile.key === 'serious') : tiles).map(tile => (
                        <Col key={tile.key} xs={12} md={8} lg={{ flex: '1 1 0' }} style={{ minWidth: 0 }}>
                            <MetricTile
                                icon={tile.icon}
                                tone={tile.tone}
                                title={tile.title}
                                mobileTitle={tile.mobileTitle}
                                value={tile.value}
                                subtitle={isMobile ? undefined : tile.subtitle}
                                loading={loading}
                                compact={isMobile}
                                clickable={Boolean(tile.segment)}
                                onClick={tile.segment ? () => setSegment(tile.segment!) : undefined}
                                wrapperStyle={{ height: '100%' }}
                            />
                        </Col>
                    ))}
                </Row>
            </motion.div>

            <motion.div {...rise(0.05)}>
                <DashboardFilterBar>
                    <div className='ws-toolbar inc-toolbar' data-guide='incident-filter-bar'>
                        <Input
                            className='ws-toolbar-search'
                            allowClear
                            prefix={<SearchOutlined />}
                            placeholder='Search SME or sector'
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            aria-label='Search SMEs'
                        />
                        {/* Four segments don't fit a phone, so there it's a dropdown. */}
                        {isMobile ? (
                            <Select
                                className='inc-toolbar-select'
                                value={segment}
                                onChange={setSegment}
                                options={SEGMENT_OPTIONS.map(s => ({ value: s.value, label: s.value === 'all' ? 'All SMEs' : s.label }))}
                                aria-label='Show SMEs'
                            />
                        ) : (
                            <Segmented className='ws-toolbar-status' block value={segment} onChange={v => setSegment(v as StatusSegment)} options={segmentOptions} aria-label='Filter by status' />
                        )}
                        <Popover content={filterPanel} trigger='click' placement='bottomLeft' title='Filters'>
                            <Badge className='ws-toolbar-button' count={activeFilters} size='small' offset={[-6, 4]}>
                                <Button block icon={<FilterOutlined />}>Filters</Button>
                            </Badge>
                        </Popover>
                        <Tooltip title='Overview'>
                            <Button data-guide='incident-overview-action' className='ws-toolbar-button inc-icon-button' icon={<BarChartOutlined />} onClick={() => setOverviewOpen(true)} disabled={!base.length} aria-label='Overview' />
                        </Tooltip>
                        <Tooltip title='Export to Excel'>
                            <Button data-guide='incident-export-action' className='ws-toolbar-button inc-icon-button' icon={<DownloadOutlined />} onClick={exportExcel} disabled={!rows.length} aria-label='Export to Excel' />
                        </Tooltip>
                        <Button
                            data-guide='record-incident-action'
                            className='ws-toolbar-button'
                            type='primary'
                            icon={<PlusOutlined />}
                            disabled={!smes.length}
                            onClick={() => setRecordFor({ month: defaultReportMonth(period) })}
                        >
                            Record incidents
                        </Button>
                    </div>
                </DashboardFilterBar>
            </motion.div>

            <div className='ws-layout'>
                <IncidentList
                    views={rows}
                    loading={loading}
                    selectedId={selectedId}
                    onSelect={v => {
                        setSelectedId(v.sme.id)
                        if (isMobile) setDrawerOpen(true)
                    }}
                    sort={sort}
                    onSortChange={setSort}
                    resetKey={`${search}|${segment}|${sector}|${riskFilter}|${trainingFilter}|${period.label}`}
                    emptyText={
                        !smes.length
                            ? isAllPrograms ? 'No onboarded SMEs across the available programmes' : 'No onboarded SMEs in this programme'
                            : 'No SMEs match these filters'
                    }
                />

                {!isMobile && (
                    <div className='ws-detail-sticky'>
                        {detail || (
                            <MotionCard loading={loading} skeleton='text' skeletonRows={8}>
                                <Empty className='ws-detail-empty' description={smes.length ? 'Select an SME to see its incidents' : 'No SMEs to report on yet'} />
                            </MotionCard>
                        )}
                    </div>
                )}
            </div>

            {isMobile && (
                <Drawer
                    className='ws-drawer ws-sheet'
                    open={drawerOpen && !!selected}
                    onClose={() => setDrawerOpen(false)}
                    placement='bottom'
                    height='92vh'
                    title={selected?.sme.smmeName || 'SME'}
                >
                    {detail}
                </Drawer>
            )}

            <RecordIncidentModal
                open={!!recordFor}
                onClose={() => setRecordFor(null)}
                smes={smes}
                reportsByApp={reportsByApp}
                initial={recordFor || { month: defaultReportMonth(period) }}
                activeProgramId={activeProgramId}
                uid={user?.uid}
            />

            <IncidentOverview open={overviewOpen} onClose={() => setOverviewOpen(false)} views={base} period={period} />
        </div>
    )
}

export default IncidentsPage
