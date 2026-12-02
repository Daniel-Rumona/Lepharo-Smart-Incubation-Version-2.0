// PDF and PowerPoint versions of the M&E programme report, built on the
// Lepharo report templates. They take the same MonthlyReportData as the Word
// export (exportMonthlyDepartmentReportDocx) and leave out sections that have
// no data instead of printing placeholders.

import dayjs from 'dayjs'
import { createLepharoPdf } from '@/lib/reportTemplates/lepharoPdf'
import { createLepharoDeck } from '@/lib/reportTemplates/lepharoPptx'
import type { DeckKpi, LepharoDeck } from '@/lib/reportTemplates/lepharoPptx'
import type { LepharoPdfReport, PdfKpi } from '@/lib/reportTemplates/lepharoPdf'
import { movCentreNote, movEmptyNote, type MovCounts, type MovTrackerData } from '@/utils/movEngagementTracker'
import { renderMovTrackerCharts } from '@/utils/movTrackerCharts'
import type {
    InterventionRow,
    KPIStatus,
    MonthlyReportData
} from '@/utils/monthlyReportDocx'
import { storiesSummaryLine, storyTableRow } from '@/utils/monthlyReportDocx'

const REPORT_TYPE = 'Monitoring & Evaluation'
const TITLE = 'Programme Report'

const num = (n: number) => n.toLocaleString('en-ZA')
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

const val = (v: unknown) =>
    typeof v === 'number' ? num(v) : v == null || v === '' ? '—' : String(v)

// Chart titles and captions come numbered for the Word layout ("3.3.1 ...").
const unnumbered = (s?: string) => (s || '').replace(/^\s*\d+(\.\d+)*\.?\s+/, '')

const statusText = (s?: KPIStatus) =>
    s === 'green' ? 'On track' : s === 'amber' ? 'Watch' : s === 'red' ? 'Behind' : '—'

const fmtDate = (d?: string) => {
    if (!d) return '—'
    const parsed = dayjs(d)
    return parsed.isValid() ? parsed.format('DD MMM YYYY') : d
}

const subtitleOf = (data: MonthlyReportData) =>
    [data.meta.name, data.meta.scopeLabel].filter(Boolean).join(' · ') || data.meta.departmentName

// Figures shared by the cover numbers in both formats.
const headline = (data: MonthlyReportData) => {
    const delivered = (data.interventionsByDepartment || []).reduce((s, r) => s + r.count, 0)
    const b = data.beneficiaryStats
    const mov = data.movStats
    const tiles: PdfKpi[] = []
    const deptCount = data.interventionsByDepartment?.length || 0
    if (deptCount)
        tiles.push({
            label: 'Interventions',
            value: num(delivered),
            note: `Across ${deptCount} department${deptCount === 1 ? '' : 's'}`
        })
    else if (b?.totalAssigned != null)
        tiles.push({ label: 'Interventions', value: num(b.totalAssigned), note: 'Assigned in the period' })
    const tracked = b?.totalAssigned || delivered
    if (b?.servicedThisMonth != null)
        tiles.push({
            label: 'Serviced',
            value: num(b.servicedThisMonth),
            note: tracked ? `${pct(b.servicedThisMonth, tracked)}% of interventions` : undefined
        })
    if (b?.notServiced != null)
        tiles.push({
            label: 'Not serviced',
            value: num(b.notServiced),
            note: tracked ? `${pct(b.notServiced, tracked)}% awaiting evidence` : undefined
        })
    const t = data.movTracker
    if (t)
        tiles.push({
            label: 'MOVs approved',
            value: `${pct(t.totals.approved, t.totals.received)}%`,
            note: `${num(t.totals.approved)} of ${num(t.totals.received)} MOVs`
        })
    else if (mov)
        tiles.push({
            label: 'MOVs validated',
            value: `${pct(mov.itemsValidated, mov.items)}%`,
            note: `${num(mov.itemsValidated)} of ${num(mov.items)} MOVs`
        })
    return { tiles, delivered }
}

// The MOV tracker counts each MOV by its own validation; the older pack-level
// movStats would give a second, different MOV figure, so it gives way.
const withOneMovFigure = (data: MonthlyReportData): MonthlyReportData =>
    data.movTracker ? { ...data, movStats: undefined } : data

const signOffEntries =(data: MonthlyReportData) => {
    const s = data.signOff || {}
    return [
        { label: 'Declared by', name: s.declarerName, role: s.declarerRole || `HOD — ${data.meta.departmentName}`, date: s.declarerDate },
        { label: 'Reviewed by', name: s.reviewerName, role: s.reviewerRole || 'Programme Manager / ROM', date: s.reviewerDate },
        { label: 'Approved by', name: s.approverName, role: s.approverRole || 'Director / CEO', date: s.approverDate }
    ]
}

const trackerRow = (r: InterventionRow) => [
    r.smmeName || '',
    r.stage || '—',
    r.intervention,
    r.movAttached ? 'Yes' : 'No',
    fmtDate(r.date)
]

/** --------------------------------------------------------------
 * PDF
 * ------------------------------------------------------------- */
export type MeProgrammeExportOptions = {
    /** Row-per-SME lists (tracker, engagements without MOV). Off unless asked for. */
    includeSmeLists?: boolean
}

export async function exportMeProgrammeReportPdf(
    input: MonthlyReportData,
    filenameBase: string,
    opts: MeProgrammeExportOptions = {}
) {
    const data = withOneMovFigure(input)
    const m = data.meta
    const r = await createLepharoPdf({
        title: TITLE,
        subtitle: subtitleOf(data),
        reportType: REPORT_TYPE,
        period: m.periodLabel,
        preparedBy: m.preparedBy,
        preparedFor: m.departmentName,
        classification: 'Confidential',
        funders: data.funders
    })
    r.cover()

    let section = 0
    const h = (title: string) => r.heading(`${++section}. ${title}`)
    const { tiles } = headline(data)

    h('Executive summary')
    r.paragraph(data.executiveSummary)
    if (tiles.length) r.kpis(tiles)

    if (data.introduction) {
        h('Introduction')
        r.paragraph(data.introduction)
    }

    if (data.kpis?.length) {
        h('KPIs and performance')
        r.table({
            head: ['KPI', 'Annual target', 'Period target', 'Achieved', 'YTD', 'Status'],
            body: data.kpis.map(k => [
                k.kpi,
                val(k.annualTarget),
                val(k.monthlyTarget),
                val(k.achieved),
                val(k.ytdTotal),
                statusText(k.status)
            ])
        })
        data.kpis
            .filter(k => k.narrative?.trim())
            .forEach(k => {
                r.subheading(k.kpi)
                r.paragraph(k.narrative!)
            })
    }

    if (data.charts?.length) {
        h('Performance visualisations')
        data.charts.forEach((c, i) => {
            const title = unnumbered(c.title)
            try {
                r.image(c.pngDataUrl, { title, caption: `Figure ${i + 1}. ${unnumbered(c.caption) || title}` })
            } catch {
                r.subheading(title)
                r.paragraph('Chart unavailable.', { muted: true })
            }
        })
    }

    if (data.progressNarratives?.length) {
        h('Progress to date')
        data.progressNarratives.forEach(p => {
            r.subheading(p.title)
            r.paragraph(p.body)
        })
    }

    const b = data.beneficiaryStats
    if (b || data.movStats) {
        h('Beneficiary and evidence statistics')
        if (b) {
            r.subheading('Beneficiary coverage')
            r.kpis([
                ...(b.smesReached != null
                    ? [
                        { label: 'SMEs reached', value: num(b.smesReached), note: 'In the period' },
                        {
                            label: 'SMEs serviced',
                            value: num(b.smesServiced || 0),
                            note: b.smesReached ? `${pct(b.smesServiced || 0, b.smesReached)}% have evidence` : undefined
                        }
                    ]
                    : []),
                {
                    label: 'Interventions serviced',
                    value: val(b.servicedThisMonth),
                    note: b.totalAssigned ? `of ${num(b.totalAssigned)} in the period` : undefined
                },
                { label: 'Not serviced', value: val(b.notServiced), note: 'Interventions awaiting evidence' }
            ])
            if (b.notServicedReasons?.length)
                r.table({
                    caption: 'Reasons interventions were not serviced',
                    head: ['Reason', 'Count', 'Notes'],
                    body: b.notServicedReasons.map(x => [x.reason, val(x.count), x.notes || '—']),
                    options: { columnStyles: { 1: { halign: 'right', cellWidth: 22 } } }
                })
            b.distributions?.forEach(d =>
                r.table({
                    caption: d.label,
                    head: ['Category', 'Value'],
                    body: d.rows.map(x => [x.name, num(x.value)]),
                    options: { columnStyles: { 1: { halign: 'right', cellWidth: 30 } } }
                })
            )
        }
        if (data.movStats) {
            const s = data.movStats
            r.subheading('MOV submission and validation')
            r.kpis([
                { label: 'MOV packs submitted', value: num(s.submitted) },
                { label: 'Packs validated', value: num(s.validated), note: `${pct(s.validated, s.submitted)}% of packs` },
                { label: 'MOVs submitted', value: num(s.items) },
                { label: 'MOVs validated', value: num(s.itemsValidated), note: `${pct(s.itemsValidated, s.items)}% of MOVs` }
            ])
        }
    }

    // Row-per-SME lists run to many pages, so they are opt-in and go after the
    // sign-off when asked for.
    const appendices = (opts.includeSmeLists
        ? [
            { title: 'intervention tracker', rows: data.interventionsThisMonth || [] },
            { title: 'list of engagements without MOV', rows: data.engagementsWithoutMOV || [] }
        ]
        : [])
        .filter(a => a.rows.length)
        .map((a, i) => ({ ...a, letter: String.fromCharCode(65 + i) }))

    const byDept = data.interventionsByDepartment || []
    const hasDelivery =
        byDept.length ||
        data.programsBreakdown?.length ||
        data.servicesCatalogue?.length ||
        appendices.length
    if (hasDelivery) {
        h('Services and interventions delivered')
        if (byDept.length) {
            const total = byDept.reduce((s, x) => s + x.count, 0)
            r.table({
                caption: 'Delivery by department',
                head: ['Department', 'Interventions', 'Share'],
                body: [
                    ...byDept.map(x => [x.department, num(x.count), `${pct(x.count, total)}%`]),
                    ['Total', num(total), '100%']
                ],
                options: {
                    columnStyles: { 1: { halign: 'right', cellWidth: 32 }, 2: { halign: 'right', cellWidth: 24 } },
                    didParseCell: cell => {
                        if (cell.section === 'body' && cell.row.index === byDept.length) cell.cell.styles.fontStyle = 'bold'
                    }
                }
            })
        }
        if (data.programsBreakdown?.length)
            r.table({
                caption: 'Delivery by programme',
                head: ['Programme', 'Interventions'],
                body: data.programsBreakdown.map(p => [p.programName, num(p.count)]),
                options: { columnStyles: { 1: { halign: 'right', cellWidth: 32 } } }
            })
        if (data.servicesCatalogue?.length)
            r.table({
                caption: 'Service catalogue',
                head: ['Service / intervention', 'Description'],
                body: data.servicesCatalogue.map(s => [s.name, s.description])
            })
        const refs = appendices.map(a => `${a.title} (${num(a.rows.length)} rows) is in Appendix ${a.letter}`)
        if (refs.length) r.paragraph(`The full ${refs.join('; the ')}.`, { muted: true })
    }

    if (data.movTracker) await pdfMovTracker(r, h, data.movTracker)

    if (data.systemUsage) {
        h(`${data.systemUsage.systemName} usage`)
        if (data.systemUsage.narrative) r.paragraph(data.systemUsage.narrative)
        if (data.systemUsage.metrics?.length)
            r.kpis(data.systemUsage.metrics.map(x => ({ label: x.label, value: x.value })))
    }

    if (data.successStories?.length) {
        h('Success stories and events')
        r.paragraph(storiesSummaryLine(data.successStories))
        r.table({
            head: ['Date', 'Type', 'Department', 'Story / event', 'Key result'],
            body: data.successStories.map(storyTableRow)
        })
    }

    if (data.challengesAndRisks?.length) {
        h('Challenges and risks')
        r.table({
            head: ['Issue', 'Impact', 'Root cause', 'Mitigation', 'Owner'],
            body: data.challengesAndRisks.map(x => [x.issue, x.impact, x.rootCause || '—', x.mitigation, x.owner || '—'])
        })
    }

    if (data.correctiveActionsNextMonth?.length) {
        h('Corrective actions and next steps')
        r.table({
            head: ['Action', 'Responsible', 'Deadline'],
            body: data.correctiveActionsNextMonth.map(a => [a.action, a.responsible, a.deadline])
        })
    }

    h('Conclusion')
    r.callout(
        data.conclusion ||
            'Overall performance for the reporting period is noted above. The department will focus on the corrective actions outlined to improve delivery.',
        { title: 'Conclusion', tone: 'info' }
    )

    // Keep the declaration and signature lines on one page.
    r.ensureSpace(85)
    h('Sign-off')
    const declarer = data.signOff?.declarerName
    r.paragraph(
        `${declarer ? `I, ${declarer}, acknowledge` : 'I hereby acknowledge'} that the information provided herein is a true reflection of the performance for the period indicated.`
    )
    r.signOff(signOffEntries(data))

    appendices.forEach(a => {
        r.pageBreak()
        r.heading(`Appendix ${a.letter}. ${a.title.charAt(0).toUpperCase()}${a.title.slice(1)}`)
        r.table({
            head: ['SMME', 'Stage', 'Intervention', 'MOV', 'Date'],
            body: a.rows.map(trackerRow),
            options: {
                styles: { fontSize: 8 },
                columnStyles: {
                    0: { cellWidth: 40 },
                    1: { cellWidth: 26 },
                    3: { halign: 'center', cellWidth: 14 },
                    4: { cellWidth: 24 }
                }
            }
        })
    })

    r.save(filenameBase)
}

/** --------------------------------------------------------------
 * PowerPoint
 * ------------------------------------------------------------- */
const TRACKER_SLIDE_ROWS = 12

export async function exportMeProgrammeReportPptx(
    data: MonthlyReportData,
    filenameBase: string,
    opts: MeProgrammeExportOptions = {}
) {
    data = withOneMovFigure(data)
    const m = data.meta
    const d = await createLepharoDeck({
        title: TITLE,
        subtitle: subtitleOf(data),
        reportType: REPORT_TYPE,
        period: m.periodLabel,
        presenter: m.preparedBy,
        classification: 'Confidential',
        funders: data.funders
    })
    d.titleSlide()

    const { tiles, delivered } = headline(data)
    if (tiles.length)
        d.kpiSlide('The period at a glance', tiles as DeckKpi[], {
            kicker: 'Summary',
            commentary: data.executiveSummary
        })
    else d.bulletSlide('Executive summary', [data.executiveSummary], { kicker: 'Summary' })

    let part = 0
    const section = (title: string, blurb?: string) =>
        d.sectionSlide(String(++part).padStart(2, '0'), title, blurb)

    const byDept = [...(data.interventionsByDepartment || [])].sort((a, b) => b.count - a.count)
    if (byDept.length || data.programsBreakdown?.length || data.charts?.length) {
        section('Delivery', 'Interventions delivered in the period and how the work was spread.')
        if (byDept.length) {
            const top = byDept[0]
            d.chartSlide(
                'Interventions by department',
                {
                    type: byDept.length > 6 ? 'bar' : 'column',
                    labels: byDept.map(x => x.department),
                    series: [{ name: 'Interventions', values: byDept.map(x => x.count) }]
                },
                {
                    kicker: 'Delivery',
                    notes: [
                        `${num(delivered)} interventions delivered across ${byDept.length} department${byDept.length === 1 ? '' : 's'}.`,
                        `${top.department} delivered the most (${num(top.count)}, ${pct(top.count, delivered)}%).`
                    ]
                }
            )
        }
        if (data.programsBreakdown && data.programsBreakdown.length > 1)
            d.chartSlide('Interventions by programme', {
                type: 'doughnut',
                labels: data.programsBreakdown.map(p => p.programName),
                series: [{ name: 'Interventions', values: data.programsBreakdown.map(p => p.count) }]
            })
        data.charts?.forEach(c =>
            d.imageSlide(unnumbered(c.title), c.pngDataUrl, {
                kicker: 'Performance',
                caption: unnumbered(c.caption) || undefined,
                aspect: (c.width ?? 620) / (c.height ?? 320)
            })
        )
    }

    const b = data.beneficiaryStats
    if (b || data.movStats) {
        section('Coverage and evidence', 'Which SMEs were serviced and how much of the work is backed by validated evidence.')
        if (b?.servicedThisMonth != null && b?.notServiced != null && b.servicedThisMonth + b.notServiced > 0)
            d.chartSlide(
                'Beneficiary coverage',
                {
                    type: 'doughnut',
                    labels: ['Serviced', 'Not serviced'],
                    series: [{ name: 'Interventions', values: [b.servicedThisMonth, b.notServiced] }]
                },
                {
                    kicker: 'Coverage',
                    notes: [
                        ...(b.smesReached != null
                            ? [`${num(b.smesServiced || 0)} of ${num(b.smesReached)} SMEs reached have evidence.`]
                            : []),
                        `${num(b.servicedThisMonth)} interventions serviced, ${num(b.notServiced)} not serviced.`,
                        ...(b.notServicedReasons || [])
                            .slice(0, 3)
                            .map(x => `${x.reason}: ${val(x.count)}`)
                    ]
                }
            )
        if (data.movStats) {
            const s = data.movStats
            d.kpiSlide(
                'MOV submission and validation',
                [
                    { label: 'MOV packs submitted', value: num(s.submitted) },
                    { label: 'Packs validated', value: `${pct(s.validated, s.submitted)}%`, note: `${num(s.validated)} of ${num(s.submitted)} packs` },
                    { label: 'MOVs submitted', value: num(s.items) },
                    { label: 'MOVs validated', value: `${pct(s.itemsValidated, s.items)}%`, note: `${num(s.itemsValidated)} of ${num(s.items)} MOVs` }
                ],
                { kicker: 'Evidence' }
            )
        }
        if (opts.includeSmeLists && data.engagementsWithoutMOV?.length) {
            const rows = data.engagementsWithoutMOV.slice(0, TRACKER_SLIDE_ROWS)
            const more = data.engagementsWithoutMOV.length - rows.length
            d.tableSlide(
                more > 0 ? `Engagements without MOV (first ${rows.length} of ${num(data.engagementsWithoutMOV.length)})` : 'Engagements without MOV',
                ['SMME', 'Stage', 'Intervention', 'Date'],
                rows.map(x => [x.smmeName || '', x.stage || '—', x.intervention, fmtDate(x.date)]),
                { kicker: 'Follow-up', colW: [3.2, 2.2, 4.9, 1.83] }
            )
        }
    }

    if (data.movTracker) deckMovTracker(d, section, data.movTracker)

    if (data.kpis?.length)
        d.tableSlide(
            'KPI performance',
            ['KPI', 'Target', 'Achieved', 'YTD', 'Status'],
            data.kpis.map(k => [k.kpi, val(k.monthlyTarget ?? k.annualTarget), val(k.achieved), val(k.ytdTotal), statusText(k.status)]),
            { kicker: 'Performance' }
        )

    // One table for the period's stories and events; long lists continue on extra slides.
    if (data.successStories?.length) {
        const perSlide = 8
        for (let i = 0; i < data.successStories.length; i += perSlide) {
            d.tableSlide(
                i === 0 ? 'Success stories and events' : 'Success stories and events (continued)',
                ['Date', 'Type', 'Department', 'Story / event', 'Key result'],
                data.successStories.slice(i, i + perSlide).map(storyTableRow),
                { kicker: 'Highlights', colW: [1.4, 1.2, 2, 3.4, 4.13] }
            )
        }
    }

    if (data.challengesAndRisks?.length || data.correctiveActionsNextMonth?.length) {
        section('Risks and next steps')
        if (data.challengesAndRisks?.length)
            d.tableSlide(
                'Challenges and risks',
                ['Issue', 'Impact', 'Mitigation', 'Owner'],
                data.challengesAndRisks.map(x => [x.issue, x.impact, x.mitigation, x.owner || '—']),
                { kicker: 'Risks' }
            )
        if (data.correctiveActionsNextMonth?.length)
            d.tableSlide(
                'Corrective actions',
                ['Action', 'Responsible', 'Deadline'],
                data.correctiveActionsNextMonth.map(a => [a.action, a.responsible, a.deadline]),
                { kicker: 'Next steps', colW: [7.5, 2.8, 1.83] }
            )
    }

    if (data.conclusion)
        d.bulletSlide('Conclusion', [data.conclusion], { kicker: 'Wrap-up' })

    d.closingSlide()
    await d.save(filenameBase)
}

/** --------------------------------------------------------------
 * MOV engagement tracker (shared by the PDF and the deck)
 * ------------------------------------------------------------- */
const ISSUE_SLIDE_ROWS = 8

const accuracy = (c?: MovCounts) => (c && c.received ? `${pct(c.approved, c.received)}%` : '—')

const change = (now: number, before: number) => {
    if (!before) return now ? 'New' : '—'
    const diff = Math.round(((now - before) / before) * 100)
    return `${diff > 0 ? '+' : ''}${diff}%`
}

const issueStatus = (x: MovTrackerData['issues'][number]) =>
    x.ongoing && x.resolved ? `${x.resolved} resolved, ${x.ongoing} ongoing` : x.ongoing ? 'Ongoing' : 'Resolved'

const trackerTiles = (t: MovTrackerData): PdfKpi[] => {
    const tiles: PdfKpi[] = [
        { label: 'MOVs received', value: num(t.totals.received), note: 'Submitted to M&E' },
        { label: 'MOVs approved', value: num(t.totals.approved), note: 'Evidence validated by M&E' },
        { label: 'Accuracy', value: accuracy(t.totals), note: 'Approved of received' }
    ]
    const c = t.comparison
    if (c?.hasData)
        tiles.push({
            label: `vs ${c.mode === 'lastYear' ? 'last year' : 'previous period'}`,
            value: change(t.totals.approved, c.totals.approved),
            note: `${num(c.totals.approved)} approved in ${c.label}`
        })
    return tiles
}

const matrixRows = (t: MovTrackerData) => {
    const body = t.departments.map(dep => [
        dep,
        ...t.regions.map(reg => num(t.matrix[dep]?.[reg]?.approved || 0)),
        num(t.byDepartment[dep]?.approved || 0)
    ])
    body.push(['Total', ...t.regions.map(reg => num(t.byRegion[reg]?.approved || 0)), num(t.totals.approved)])
    return body
}

const receivedApprovedRows = (t: MovTrackerData, keys: string[], src: Record<string, MovCounts>) => [
    ...keys.map(k => [k, num(src[k]?.received || 0), num(src[k]?.approved || 0), accuracy(src[k])]),
    ['Total', num(t.totals.received), num(t.totals.approved), accuracy(t.totals)]
]

const monthRows = (t: MovTrackerData) => {
    const rows = t.departments.map(dep => {
        const row = t.months.map(m => t.byMonth[dep]?.[m] || 0)
        return [dep, ...row.map(num), num(row.reduce((a, b) => a + b, 0))]
    })
    const colTotals = t.months.map(m => t.departments.reduce((s, dep) => s + (t.byMonth[dep]?.[m] || 0), 0))
    rows.push(['Total', ...colTotals.map(num), num(colTotals.reduce((a, b) => a + b, 0))])
    return rows
}

// Bold "Total" row; the label column's header stays left like its cells
// (columnStyles only reach the body).
const boldLastRow = (rows: number) => ({
    didParseCell: (cell: any) => {
        if (cell.section === 'head' && cell.column.index === 0) cell.cell.styles.halign = 'left'
        if (cell.section === 'body' && cell.row.index === rows - 1) cell.cell.styles.fontStyle = 'bold'
    }
})

async function pdfMovTracker(r: LepharoPdfReport, h: (title: string) => void, t: MovTrackerData) {
    const regionWord = t.regionLabel.toLowerCase()
    r.pageBreak()
    h('MOV engagement tracker')
    r.paragraph(
        `MOVs submitted to M&E for ${t.periodLabel}, one per SME per department per month. ` +
            `Approved means M&E has validated the evidence. ` +
            movCentreNote(t)
    )
    const empty = movEmptyNote(t)
    if (empty) {
        r.callout(empty)
        return
    }
    r.kpis(trackerTiles(t))

    // Department x region, as in the monthly engagement tracker.
    const many = t.regions.length > 5
    const matrix = matrixRows(t)
    r.table({
        caption: `Approved MOVs by department and ${regionWord}`,
        head: ['Department', ...t.regions, 'Total'],
        body: matrix,
        options: {
            styles: { fontSize: many ? 7.5 : 8.5, halign: 'center' },
            columnStyles: { 0: { halign: 'left', cellWidth: many ? 42 : 52 } },
            ...boldLastRow(matrix.length)
        }
    })

    let charts: Awaited<ReturnType<typeof renderMovTrackerCharts>> | null = null
    try {
        charts = await renderMovTrackerCharts(t)
    } catch {
        charts = null
    }
    if (charts) {
        r.image(charts.byDepartment.png, { title: 'MOVs per department', maxHeight: 95 })
        if (t.regions.length > 1) r.image(charts.byRegion.png, { title: `MOVs by ${regionWord}`, maxHeight: 85 })
    }

    const c = t.comparison
    if (c) {
        const title = `${t.periodLabel} vs ${c.label}`
        if (!c.hasData) {
            r.subheading(title)
            r.paragraph(`No MOVs were recorded for ${c.label}, so there is nothing to compare against yet.`, { muted: true })
        } else {
            // The heading travels with its chart onto a new page if needed.
            if (charts?.comparison) r.image(charts.comparison.png, { title, maxHeight: 90 })
            else r.subheading(title)
            const rows = [
                ...t.departments.map(dep => [
                    dep,
                    num(c.byDepartment[dep]?.approved || 0),
                    num(t.byDepartment[dep]?.approved || 0),
                    change(t.byDepartment[dep]?.approved || 0, c.byDepartment[dep]?.approved || 0)
                ]),
                ['Total', num(c.totals.approved), num(t.totals.approved), change(t.totals.approved, c.totals.approved)]
            ]
            r.table({
                head: ['Department', c.label, t.periodLabel, 'Change'],
                body: rows,
                options: { styles: { halign: 'right' }, columnStyles: { 0: { halign: 'left' } }, ...boldLastRow(rows.length) }
            })
        }
    }

    // Received vs approved, by department and by region.
    const rvOptions = (rows: number) => ({
        styles: { halign: 'right' as const },
        columnStyles: { 0: { halign: 'left' as const } },
        ...boldLastRow(rows)
    })
    const byDept = receivedApprovedRows(t, t.departments, t.byDepartment)
    r.table({ caption: 'Received vs approved by department', head: ['Department', 'Received', 'Approved', 'Accuracy'], body: byDept, options: rvOptions(byDept.length) })
    const byRegion = receivedApprovedRows(t, t.regions, t.byRegion)
    r.table({ caption: `Received vs approved by ${regionWord}`, head: [t.regionLabel, 'Received', 'Approved', 'Accuracy'], body: byRegion, options: rvOptions(byRegion.length) })

    if (t.months.length > 1) {
        const rows = monthRows(t)
        r.table({
            caption: 'Approved MOVs per department by month',
            head: ['Department', ...t.months.map(m => dayjs(`${m}-01`).format('MMM YYYY')), 'Total'],
            body: rows,
            options: { styles: { halign: 'center' }, columnStyles: { 0: { halign: 'left' } }, ...boldLastRow(rows.length) }
        })
    }

    r.subheading(`MOV issues – ${t.periodLabel}`)
    if (!t.issues.length) {
        r.paragraph('No queries were raised on the MOVs for this period.', { muted: true })
        return
    }
    r.paragraph('Queries raised on the period’s MOVs, grouped by wording. Departments get feedback and can resolve each one.', { muted: true })
    r.table({
        head: [t.regionLabel, 'Issues', 'Type of issue', 'Status'],
        body: t.issues.map((x, i) => [
            i > 0 && t.issues[i - 1].region === x.region ? '' : x.region,
            num(x.count),
            x.issue,
            issueStatus(x)
        ]),
        options: {
            styles: { fontSize: 8.5 },
            columnStyles: { 0: { cellWidth: 30, fontStyle: 'bold' }, 1: { cellWidth: 16, halign: 'center' }, 3: { cellWidth: 34 } },
            didParseCell: (cell: any) => {
                if (cell.section !== 'body' || cell.column.index !== 3) return
                const v = String(cell.cell.raw)
                cell.cell.styles.textColor = v === 'Resolved' ? [46, 125, 79] : v === 'Ongoing' ? [201, 138, 18] : [84, 89, 95]
            }
        }
    })
}

function deckMovTracker(d: LepharoDeck, section: (title: string, blurb?: string) => unknown, t: MovTrackerData) {
    const regionWord = t.regionLabel.toLowerCase()
    section('MOV engagement tracker', `MOVs received and approved for ${t.periodLabel}, by department and ${regionWord}.`)
    const empty = movEmptyNote(t)
    if (empty) {
        d.bulletSlide('MOVs at a glance', [empty], { kicker: 'MOV tracker' })
        return
    }
    d.kpiSlide('MOVs at a glance', trackerTiles(t) as DeckKpi[], { kicker: 'MOV tracker' })

    const deptW = 3.4
    const otherW = (d.bodyWidth - deptW) / (t.regions.length + 1)
    d.tableSlide(`Approved MOVs by department and ${regionWord}`, ['Department', ...t.regions, 'Total'], matrixRows(t), {
        kicker: 'MOV tracker',
        colW: [deptW, ...Array(t.regions.length + 1).fill(otherW)]
    })

    d.chartSlide(
        'MOVs per department',
        { type: 'bar', labels: t.departments, series: [{ name: 'Approved MOVs', values: t.departments.map(x => t.byDepartment[x]?.approved || 0) }] },
        { kicker: 'MOV tracker' }
    )
    if (t.regions.length > 1)
        d.chartSlide(
            `MOVs by ${regionWord}`,
            { type: 'bar', labels: t.regions, series: [{ name: 'Approved MOVs', values: t.regions.map(x => t.byRegion[x]?.approved || 0) }] },
            { kicker: 'MOV tracker' }
        )

    const c = t.comparison
    if (c?.hasData)
        d.chartSlide(
            `${t.periodLabel} vs ${c.label}`,
            {
                type: 'column',
                labels: t.departments,
                series: [
                    { name: c.label, values: t.departments.map(x => c.byDepartment[x]?.approved || 0) },
                    { name: t.periodLabel, values: t.departments.map(x => t.byDepartment[x]?.approved || 0) }
                ]
            },
            {
                kicker: 'Comparison',
                notes: [
                    `${c.label}: ${num(c.totals.approved)} approved`,
                    `${t.periodLabel}: ${num(t.totals.approved)} approved`,
                    `Change: ${change(t.totals.approved, c.totals.approved)}`
                ]
            }
        )

    d.tableSlide('Received vs approved by department', ['Department', 'Received', 'Approved', 'Accuracy'], receivedApprovedRows(t, t.departments, t.byDepartment), {
        kicker: 'MOV tracker',
        colW: [6.13, 2, 2, 2]
    })
    if (t.regions.length > 1)
        d.tableSlide(`Received vs approved by ${regionWord}`, [t.regionLabel, 'Received', 'Approved', 'Accuracy'], receivedApprovedRows(t, t.regions, t.byRegion), {
            kicker: 'MOV tracker',
            colW: [6.13, 2, 2, 2]
        })

    // One slide per department with MOVs: received vs approved by region.
    if (t.regions.length > 1)
        t.departments
            .filter(dep => (t.byDepartment[dep]?.received || 0) > 0)
            .forEach(dep => {
                const regs = t.regions.filter(reg => (t.matrix[dep]?.[reg]?.received || 0) > 0)
                const b = t.byDepartment[dep]
                d.chartSlide(
                    `${dep} – ${t.periodLabel}`,
                    {
                        type: 'column',
                        labels: regs,
                        series: [
                            { name: 'Received', values: regs.map(reg => t.matrix[dep]?.[reg]?.received || 0) },
                            { name: 'Approved', values: regs.map(reg => t.matrix[dep]?.[reg]?.approved || 0) }
                        ]
                    },
                    { kicker: 'Departmental tracker', notes: [`Total received: ${num(b.received)}`, `Total approved: ${num(b.approved)}`, `Accuracy: ${accuracy(b)}`] }
                )
            })

    if (t.months.length > 1)
        d.tableSlide('Approved MOVs per department by month', ['Department', ...t.months.map(m => dayjs(`${m}-01`).format('MMM')), 'Total'], monthRows(t), {
            kicker: 'MOV tracker'
        })

    // Query messages are long, so the slide keeps to the most frequent; the
    // PDF carries the full list.
    if (t.issues.length) {
        const top = [...t.issues].sort((a, b) => b.count - a.count).slice(0, ISSUE_SLIDE_ROWS)
        const more = t.issues.length - top.length
        d.tableSlide(
            more > 0 ? `Top MOV issues – ${t.periodLabel} (${top.length} of ${t.issues.length}, full list in the PDF)` : `MOV issues – ${t.periodLabel}`,
            [t.regionLabel, 'Issues', 'Type of issue', 'Status'],
            top.map(x => [x.region, num(x.count), x.issue.length > 110 ? `${x.issue.slice(0, 107)}…` : x.issue, issueStatus(x)]),
            { kicker: 'MOV tracker', colW: [2.2, 1.1, 6.6, 2.23] }
        )
    }
}
