// PDF and PowerPoint versions of the M&E programme report, built on the
// Lepharo report templates. They take the same MonthlyReportData as the Word
// export (exportMonthlyDepartmentReportDocx) and leave out sections that have
// no data instead of printing placeholders.

import dayjs from 'dayjs'
import { createLepharoPdf } from '@/lib/reportTemplates/lepharoPdf'
import { createLepharoDeck } from '@/lib/reportTemplates/lepharoPptx'
import { STATUS_COLORS } from '@/lib/reportTemplates/lepharoBrand'
import type { DeckKpi, LepharoDeck } from '@/lib/reportTemplates/lepharoPptx'
import type { LepharoPdfReport, PdfKpi } from '@/lib/reportTemplates/lepharoPdf'
import { movCentreNote, movEmptyNote, movGap, type MovCounts, type MovTrackerData } from '@/utils/movEngagementTracker'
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
    if (t) {
        // Evidence sent for review against the work recorded: the gap M&E needs to see.
        const gap = movGap(t, data.interventionsByDepartment, data.movsCapturedByDepartment)
        tiles.push({
            label: 'MOVs sent to M&E',
            value: num(t.totals.received),
            note: gap.totals.recorded
                ? `${gap.share}% of ${num(gap.totals.recorded)} recorded`
                : `${num(t.totals.approved)} approved`
        })
    }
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
            { title: 'intervention tracker', rows: data.interventionsThisMonth || [], stageLabel: 'Stage' },
            { title: 'list of engagements without MOV', rows: data.engagementsWithoutMOV || [], stageLabel: 'Status' }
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

    if (data.movTracker) await pdfMovTracker(r, h, data.movTracker, data.interventionsByDepartment, data.movsCapturedByDepartment)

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

    // No sign-off page in the PDF: it's generated, so nobody signs it. The Word
    // version keeps the sign-off table for a copy that does get signed.

    appendices.forEach(a => {
        r.pageBreak()
        r.heading(`Appendix ${a.letter}. ${a.title.charAt(0).toUpperCase()}${a.title.slice(1)}`)
        r.table({
            head: ['SMME', a.stageLabel, 'Intervention', 'MOV', 'Date'],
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
const ENGAGEMENT_SAMPLE_ROWS = 8

/**
 * A spread of rows from a long list, the same each time for the same list (so
 * re-exporting a report doesn't change it): an even stride from a start point
 * picked by the list's length, then sorted by SME.
 */
const sampleRows = <T extends { smmeName?: string }>(rows: T[], n: number): T[] => {
    if (rows.length <= n) return rows
    const stride = rows.length / n
    const offset = (rows.length * 7) % Math.max(1, Math.floor(stride))
    return Array.from({ length: n }, (_, i) => rows[Math.min(rows.length - 1, Math.floor(offset + i * stride))]).sort((a, b) =>
        String(a.smmeName || '').localeCompare(String(b.smmeName || ''))
    )
}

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
            // The full list runs to many slides: summarise it, then show a sample.
            const all = data.engagementsWithoutMOV
            const deptOf = (x: InterventionRow) => x.intervention.split(' — ')[0] || 'No department'
            const titleOf = (x: InterventionRow) => x.intervention.split(' — ').slice(1).join(' — ') || x.intervention
            const byDept = new Map<string, number>()
            const byStatus = new Map<string, number>()
            all.forEach(x => {
                byDept.set(deptOf(x), (byDept.get(deptOf(x)) || 0) + 1)
                const st = x.stage || 'Not recorded'
                byStatus.set(st, (byStatus.get(st) || 0) + 1)
            })
            const topDept = [...byDept.entries()].sort((a, b) => b[1] - a[1])[0]
            const topStatus = [...byStatus.entries()].sort((a, b) => b[1] - a[1])[0]
            d.kpiSlide(
                'Engagements without MOV',
                [
                    { label: 'Engagements', value: num(all.length), note: 'No MOV and not confirmed complete' },
                    { label: 'SMEs affected', value: num(new Set(all.map(x => x.smmeName)).size) },
                    { label: 'Departments', value: num(byDept.size), note: topDept ? `Most: ${topDept[0]} (${num(topDept[1])})` : undefined },
                    { label: 'Most common status', value: topStatus ? num(topStatus[1]) : '—', note: topStatus?.[0] }
                ],
                { kicker: 'Follow-up' }
            )
            const sample = sampleRows(all, ENGAGEMENT_SAMPLE_ROWS)
            d.tableSlide(
                all.length > sample.length ? `Engagements without MOV: a sample of ${sample.length} of ${num(all.length)}` : 'Engagements without MOV',
                ['SME', 'Department', 'Intervention', 'Status', 'Date'],
                sample.map(x => [x.smmeName || '', deptOf(x), titleOf(x), x.stage || '—', fmtDate(x.date)]),
                { kicker: 'Follow-up', colW: [2.6, 2.3, 3.3, 2.5, 1.43] }
            )
        }
    }

    if (data.movTracker) deckMovTracker(d, section, data.movTracker, data.interventionsByDepartment, data.movsCapturedByDepartment)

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

const trackerTiles = (t: MovTrackerData, gap: ReturnType<typeof movGap>): PdfKpi[] => {
    const tiles: PdfKpi[] = []
    if (gap.totals.recorded)
        tiles.push({ label: 'Interventions recorded', value: num(gap.totals.recorded), note: 'In the period' })
    // Captured: a MOV document on the intervention. Sent: in a pack to M&E.
    if (gap.totals.recorded)
        tiles.push({
            label: 'MOVs captured',
            value: num(gap.totals.captured),
            note: `${pct(gap.totals.captured, gap.totals.recorded)}% of interventions recorded`
        })
    tiles.push(
        {
            label: 'MOVs sent to M&E',
            value: num(t.totals.received),
            note: gap.totals.recorded ? `${gap.share}% of interventions recorded` : 'For review'
        },
        { label: 'MOVs approved', value: num(t.totals.approved), note: `${accuracy(t.totals)} of those sent` }
    )
    const c = t.comparison
    if (c?.hasData)
        tiles.push({
            label: `vs ${c.mode === 'lastYear' ? 'last year' : 'previous period'}`,
            value: change(t.totals.approved, c.totals.approved),
            note: `${num(c.totals.approved)} approved in ${c.label}`
        })
    return tiles
}

const GAP_HEAD = ['Department', 'Recorded', 'MOVs captured', 'Sent to M&E', 'Approved', 'Accuracy', 'Not sent']

/** The one MOV table: recorded, captured, sent and approved, by department. */
const gapRows = (gap: ReturnType<typeof movGap>) => [
    ...gap.rows.map(r => [
        r.department,
        num(r.recorded),
        num(r.captured),
        num(r.sent),
        num(r.approved),
        accuracy({ received: r.sent, approved: r.approved }),
        num(Math.max(0, r.recorded - r.sent))
    ]),
    [
        'Total',
        num(gap.totals.recorded),
        num(gap.totals.captured),
        num(gap.totals.sent),
        num(gap.totals.approved),
        accuracy({ received: gap.totals.sent, approved: gap.totals.approved }),
        num(Math.max(0, gap.totals.recorded - gap.totals.sent))
    ]
]

const matrixRows = (t: MovTrackerData) => {
    const body = t.departments.map(dep => [
        dep,
        ...t.regions.map(reg => num(t.matrix[dep]?.[reg]?.approved || 0)),
        num(t.byDepartment[dep]?.approved || 0)
    ])
    body.push(['Total', ...t.regions.map(reg => num(t.byRegion[reg]?.approved || 0)), num(t.totals.approved)])
    return body
}

const sentApprovedRows = (t: MovTrackerData, keys: string[], src: Record<string, MovCounts>) => [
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

/** Departments in the chart: the ones that recorded work or sent MOVs, most recorded first. */
const gapChart = (gap: ReturnType<typeof movGap>) => {
    const rows = [...gap.rows].sort((a, b) => b.recorded - a.recorded)
    return {
        labels: rows.map(r => r.department),
        series: [
            { name: 'Interventions recorded', values: rows.map(r => r.recorded) },
            { name: 'MOVs captured', values: rows.map(r => r.captured) },
            { name: 'MOVs sent to M&E', values: rows.map(r => r.sent) }
        ]
    }
}
const GAP_CHART_TITLE = 'Interventions recorded, MOVs captured and sent'

async function pdfMovTracker(
    r: LepharoPdfReport,
    h: (title: string) => void,
    t: MovTrackerData,
    recorded: MonthlyReportData['interventionsByDepartment'],
    captured: MonthlyReportData['movsCapturedByDepartment']
) {
    const regionWord = t.regionLabel.toLowerCase()
    const gap = movGap(t, recorded, captured)
    r.pageBreak()
    h('MOV engagement tracker')
    r.paragraph(
        `MOVs departments sent to M&E for review for ${t.periodLabel}, one per SME per department per month, set against the interventions they recorded. ` +
            `Approved means M&E has validated the evidence. ` +
            movCentreNote(t)
    )
    if (gap.statement) r.callout(gap.statement, { title: 'Evidence sent for review', tone: gap.share < 50 ? 'risk' : 'info' })
    const empty = movEmptyNote(t)
    if (empty && !gap.rows.length) {
        r.callout(empty)
        return
    }
    r.kpis(trackerTiles(t, gap))

    let charts: Awaited<ReturnType<typeof renderMovTrackerCharts>> | null = null
    try {
        charts = await renderMovTrackerCharts(t, gapChart(gap))
    } catch {
        charts = null
    }
    if (charts?.recordedVsSent) r.image(charts.recordedVsSent.png, { title: GAP_CHART_TITLE, maxHeight: 110 })

    const rows = gapRows(gap)
    r.table({
        caption: 'MOVs by department',
        head: GAP_HEAD,
        body: rows,
        options: {
            styles: { halign: 'right', fontSize: 8 },
            columnStyles: { 0: { halign: 'left', cellWidth: 50 } },
            ...boldLastRow(rows.length)
        }
    })

    // Centres only matter when there is more than one.
    if (t.regions.length > 1) {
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
        if (charts) r.image(charts.byRegion.png, { title: `Approved MOVs by ${regionWord}`, maxHeight: 85 })
        const byRegion = sentApprovedRows(t, t.regions, t.byRegion)
        r.table({
            caption: `MOVs sent vs approved by ${regionWord}`,
            head: [t.regionLabel, 'Sent', 'Approved', 'Accuracy'],
            body: byRegion,
            options: { styles: { halign: 'right' }, columnStyles: { 0: { halign: 'left' } }, ...boldLastRow(byRegion.length) }
        })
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
            const cmp = [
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
                body: cmp,
                options: { styles: { halign: 'right' }, columnStyles: { 0: { halign: 'left' } }, ...boldLastRow(cmp.length) }
            })
        }
    }

    if (t.months.length > 1) {
        const mrows = monthRows(t)
        r.table({
            caption: 'Approved MOVs per department by month',
            head: ['Department', ...t.months.map(m => dayjs(`${m}-01`).format('MMM YYYY')), 'Total'],
            body: mrows,
            options: { styles: { halign: 'center' }, columnStyles: { 0: { halign: 'left' } }, ...boldLastRow(mrows.length) }
        })
    }

    if (!t.issues.length) {
        r.subheading(`MOV issues – ${t.periodLabel}`)
        r.paragraph('No queries were raised on the MOVs for this period.', { muted: true })
        return
    }
    const top = [...t.issues].sort((a, b) => b.count - a.count).slice(0, ISSUE_SLIDE_ROWS)
    r.subheading(`Top MOV issues – ${t.periodLabel}`)
    r.paragraph('These are the top issues raised on the period’s MOVs.', { muted: true })
    r.table({
        head: [t.regionLabel, 'Issues', 'Type of issue', 'Status'],
        body: top.map(x => [x.region, num(x.count), x.issue, issueStatus(x)]),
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

function deckMovTracker(
    d: LepharoDeck,
    section: (title: string, blurb?: string) => unknown,
    t: MovTrackerData,
    recorded: MonthlyReportData['interventionsByDepartment'],
    captured: MonthlyReportData['movsCapturedByDepartment']
) {
    const regionWord = t.regionLabel.toLowerCase()
    const gap = movGap(t, recorded, captured)
    section('MOV engagement tracker', `Interventions recorded against the MOVs departments sent to M&E for review in ${t.periodLabel}.`)
    const empty = movEmptyNote(t)
    if (empty && !gap.rows.length) {
        d.bulletSlide('MOVs at a glance', [empty], { kicker: 'MOV tracker' })
        return
    }
    d.kpiSlide('MOVs at a glance', trackerTiles(t, gap) as DeckKpi[], { kicker: 'MOV tracker', commentary: gap.statement || undefined })

    if (gap.rows.length) {
        const chart = gapChart(gap)
        d.chartSlide(
            GAP_CHART_TITLE,
            { type: 'bar', labels: chart.labels, series: chart.series },
            {
                kicker: 'MOV tracker',
                notes: [
                    `${num(gap.totals.recorded)} interventions recorded; ${num(gap.totals.captured)} MOVs captured; ${num(gap.totals.sent)} sent to M&E (${gap.share}%).`,
                    ...gap.silent.slice(0, 3).map(r => `${r.department}: ${num(r.recorded)} recorded, none sent.`)
                ]
            }
        )
        d.tableSlide('MOVs by department', GAP_HEAD, gapRows(gap), {
            kicker: 'MOV tracker',
            colW: [3.83, 1.3, 1.5, 1.5, 1.3, 1.3, 1.4]
        })
    }

    // Centres only matter when there is more than one.
    if (t.regions.length > 1) {
        const deptW = 3.4
        const otherW = (d.bodyWidth - deptW) / (t.regions.length + 1)
        d.tableSlide(`Approved MOVs by department and ${regionWord}`, ['Department', ...t.regions, 'Total'], matrixRows(t), {
            kicker: 'MOV tracker',
            colW: [deptW, ...Array(t.regions.length + 1).fill(otherW)]
        })
        d.tableSlide(`MOVs sent vs approved by ${regionWord}`, [t.regionLabel, 'Sent', 'Approved', 'Accuracy'], sentApprovedRows(t, t.regions, t.byRegion), {
            kicker: 'MOV tracker',
            colW: [6.13, 2, 2, 2]
        })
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
                            { name: 'Sent', values: regs.map(reg => t.matrix[dep]?.[reg]?.received || 0) },
                            { name: 'Approved', values: regs.map(reg => t.matrix[dep]?.[reg]?.approved || 0) }
                        ]
                    },
                    { kicker: 'Departmental tracker', notes: [`Sent: ${num(b.received)}`, `Approved: ${num(b.approved)}`, `Accuracy: ${accuracy(b)}`] }
                )
            })
    }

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
                ],
                // Approved MOVs: the earlier period in grey, this one in green.
                colors: [STATUS_COLORS.neutral, STATUS_COLORS.done]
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

    if (t.months.length > 1)
        d.tableSlide('Approved MOVs per department by month', ['Department', ...t.months.map(m => dayjs(`${m}-01`).format('MMM')), 'Total'], monthRows(t), {
            kicker: 'MOV tracker'
        })

    if (t.issues.length) {
        const top = [...t.issues].sort((a, b) => b.count - a.count).slice(0, ISSUE_SLIDE_ROWS)
        d.tableSlide(
            `Top MOV issues – ${t.periodLabel}`,
            [t.regionLabel, 'Issues', 'Type of issue', 'Status'],
            top.map(x => [x.region, num(x.count), x.issue.length > 110 ? `${x.issue.slice(0, 107)}…` : x.issue, issueStatus(x)]),
            { kicker: 'MOV tracker', colW: [2.2, 1.1, 6.6, 2.23] }
        )
    }
}
