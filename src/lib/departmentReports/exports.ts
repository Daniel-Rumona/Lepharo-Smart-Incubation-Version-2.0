// PDF, PowerPoint and Word for a DepartmentReport, in the Lepharo templates.
// Every department goes through the same code: only the sections differ.

import type Highcharts from 'highcharts'
import dayjs from 'dayjs'
import { AlignmentType, Document as DDocument, HeadingLevel, Packer, Paragraph, TextRun } from 'docx'
import { saveAs } from 'file-saver'
import { createLepharoDeck, createLepharoPdf, seriesColors, type DeckChart } from '@/lib/reportTemplates'
import { BRAND, brandBase, categoryAxis, valueAxis, valueLabels } from '@/utils/consolidatedReportCharts'
import {
    buildFooter,
    buildHeader,
    bulletList,
    chartImage,
    gridTable,
    heading,
    para,
    safeFetchArrayBuffer,
    spacer
} from '@/utils/monthlyReportDocx'
import { renderHighchartsToPngDataUrl } from '@/utils/reportChartRenderer'
import type { DepartmentReport, ReportChart, ReportSection, ReportTile } from './model'

export type DepartmentReportFormat = 'pdf' | 'pptx' | 'docx'

// Cover wording; a training report (or any other) passes its own through labels.
const titleOf = (r: DepartmentReport) => r.labels?.title || 'Department Report'
const reportTypeOf = (r: DepartmentReport) => r.labels?.reportType || 'Departmental reporting'

const subtitleOf = (r: DepartmentReport) =>
    r.labels?.subtitle || [r.meta.departmentName, r.meta.programmeName || 'All programmes'].join(' · ')

/** The report's sections in order, numbered. Section 5 only when the department has one. */
const outline = (r: DepartmentReport) => {
    if (r.parts) return r.parts
    const parts: Array<{ title: string; sections: ReportSection[] }> = [
        ...(r.delivery ? [{ title: r.delivery.title, sections: [r.delivery] }] : []),
        ...(r.evidence ? [{ title: r.evidence.title, sections: [r.evidence] }] : []),
        ...(r.activity.length ? [{ title: r.activityTitle || 'Department activity', sections: r.activity }] : [])
    ]
    return parts
}

const signers = (r: DepartmentReport) => [
    { label: 'Prepared by', name: r.meta.preparedBy, role: `${r.meta.departmentName}` },
    { label: 'Reviewed by', role: `Head of ${r.meta.departmentName}` },
    { label: 'Approved by', role: 'Director / CEO' }
]

const tilesPerRow = (n: number) => (n === 5 || n === 6 ? 3 : Math.min(n, 4))

// ---------------------------------------------------------------- charts as images (PDF, Word)

const cap = (s: string, max = 34) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

/** Leaves out series that are zero throughout, so the legend only names what is drawn. */
const withoutEmptySeries = (c: ReportChart): ReportChart => {
    const kept = c.series.filter(s => s.values.some(v => v))
    return { ...c, series: kept.length ? kept : c.series.slice(0, 1) }
}

const chartOptions = (chart: ReportChart): { options: Highcharts.Options; height: number } => {
    const c = withoutEmptySeries(chart)
    // Status names (Completed, Open, Attended…) get status colours; slices by label, bars by series.
    const round = c.type === 'pie' || c.type === 'doughnut'
    const colors = seriesColors(round ? c.labels : c.series.map(s => s.name)).map(x => `#${x}`)
    // No label on empty values (a 0 on every bar's empty segment is noise).
    const fmt = {
        formatter(this: any) {
            if (!this.y) return null
            return c.money ? `R ${Math.round(this.y).toLocaleString('en-ZA')}` : Math.round(this.y * 10) / 10
        }
    }
    if (c.type === 'pie' || c.type === 'doughnut') {
        const total = c.series[0]?.values.reduce((a, b) => a + b, 0) || 0
        return {
            height: 360,
            options: {
                ...brandBase,
                colors,
                chart: { ...brandBase.chart, type: 'pie' },
                legend: { ...(brandBase.legend as any), enabled: true, labelFormat: '{name}: {y}' },
                plotOptions: {
                    pie: {
                        innerSize: c.type === 'doughnut' ? '55%' : undefined,
                        showInLegend: true,
                        // Highcharts 13 only draws pie labels when given as an array (as the M&E donut does).
                        dataLabels: [
                            {
                                enabled: true,
                                distance: 18,
                                filter: { property: 'y', operator: '>', value: 0 },
                                format: '<b>{point.y}</b> ({point.percentage:.0f}%)',
                                style: { textOutline: 'none', color: BRAND.ink, fontSize: '14px', fontWeight: '400' },
                                connectorColor: BRAND.muted
                            }
                        ] as any
                    }
                },
                title: c.type === 'doughnut' ? { text: String(total), verticalAlign: 'middle', y: -10, style: { fontSize: '26px', fontWeight: '700', color: BRAND.ink } } : { text: undefined },
                series: [{ type: 'pie', name: c.series[0]?.name, data: c.labels.map((l, i) => ({ name: l, y: c.series[0]?.values[i] || 0 })) }]
            }
        }
    }
    const horizontal = c.type === 'bar' || (c.type === 'stacked' && c.labels.length > 6)
    const type = c.type === 'line' ? 'line' : horizontal ? 'bar' : 'column'
    const height = horizontal ? Math.max(260, Math.min(720, 90 + c.labels.length * 36)) : 380
    return {
        height,
        options: {
            ...brandBase,
            colors,
            chart: { ...brandBase.chart, type },
            legend: { ...(brandBase.legend as any), enabled: c.series.length > 1 },
            xAxis: categoryAxis(c.labels.map(l => cap(l, horizontal ? 34 : 22))),
            yAxis: valueAxis(c.money ? { labels: { formatter(this: any) { return `R ${Number(this.value).toLocaleString('en-ZA')}` } } } : {}),
            plotOptions: {
                series: {
                    stacking: c.type === 'stacked' ? 'normal' : undefined,
                    // Stacked labels sit inside the bars, so they need to be white.
                    dataLabels: {
                        ...valueLabels,
                        ...fmt,
                        ...(c.type === 'stacked' ? { style: { ...valueLabels.style, color: '#ffffff' } } : {})
                    } as any,
                    borderWidth: 0
                } as any,
                bar: { groupPadding: 0.12, pointPadding: 0.04 },
                column: { groupPadding: 0.12, pointPadding: 0.04 }
            },
            series: c.series.map((s, i) => ({ type, name: s.name, data: s.values, color: colors[i % colors.length] })) as any
        }
    }
}

const renderChart = async (c: ReportChart) => {
    const { options, height } = chartOptions(c)
    const width = 860
    return { png: await renderHighchartsToPngDataUrl(options, { width, height }), width, height }
}

const toDeckChart = (c: ReportChart): DeckChart => ({
    type: c.type,
    labels: c.labels.map(l => cap(l, 30)),
    series: withoutEmptySeries(c).series,
    // The empty third section hides labels on zero values.
    valueFormat: c.money ? 'R #,##0;-R #,##0;' : '#,##0;-#,##0;',
    roundShowsValues: true
})

// ---------------------------------------------------------------- PDF

async function exportPdf(r: DepartmentReport, filenameBase: string) {
    const pdf = await createLepharoPdf({
        title: titleOf(r),
        subtitle: subtitleOf(r),
        reportType: reportTypeOf(r),
        period: r.meta.periodLabel,
        preparedBy: r.meta.preparedBy,
        preparedFor: r.meta.departmentName,
        classification: 'Confidential',
        funders: r.funders
    })
    pdf.cover()
    let n = 0
    let figure = 0
    // A section heading needs room for its intro and first tiles, or it moves on.
    const h = (title: string) => {
        pdf.ensureSpace(70)
        pdf.heading(`${++n}. ${title}`)
    }
    const tiles = (t: ReportTile[]) => t.length && pdf.kpis(t, tilesPerRow(t.length))

    h('Summary')
    pdf.paragraph(r.summary[0])
    if (r.summary.length > 1) pdf.bullets(r.summary.slice(1))
    tiles(r.headline)

    if (r.kpis) {
        h('KPIs')
        if (r.kpis.rows.length)
            pdf.table({
                head: ['KPI', 'Period', 'Target', 'Actual', '%', 'Status'],
                body: r.kpis.rows.map(k => [k.label, k.period, k.target, k.actual, k.percent, k.status])
            })
        pdf.paragraph(r.kpis.note, { muted: true })
    }

    const renderSection = async (s: ReportSection, sub: boolean) => {
        if (sub) pdf.subheading(s.title)
        if (s.intro) pdf.paragraph(s.intro, { muted: true })
        if (s.empty) {
            pdf.callout(s.empty, { tone: 'info' })
            return
        }
        if (s.tiles?.length) tiles(s.tiles)
        for (const c of s.charts || []) {
            try {
                const img = await renderChart(c)
                pdf.image(img.png, { title: c.title, caption: `Figure ${++figure}. ${c.caption || c.title}` })
            } catch {
                pdf.paragraph(`${c.title}: chart unavailable.`, { muted: true })
            }
        }
        ;(s.tables || []).forEach(t => {
            pdf.table({
                caption: t.title,
                head: t.head,
                body: t.body,
                options: t.totalRow
                    ? { didParseCell: (d: any) => { if (d.section === 'body' && d.row.index === t.body.length - 1) d.cell.styles.fontStyle = 'bold' } }
                    : undefined
            })
            if (t.note) pdf.caption(t.note)
        })
        s.notes?.forEach(note => pdf.paragraph(note, { muted: true }))
    }

    for (const part of outline(r)) {
        h(part.title)
        for (const s of part.sections) await renderSection(s, part.sections.length > 1)
    }

    h('Issues and next steps')
    pdf.subheading('Issues')
    if (r.issues.length) pdf.bullets(r.issues)
    else pdf.paragraph('No open issues for the period.', { muted: true })
    pdf.subheading('Next steps')
    if (r.nextSteps.length) pdf.bullets(r.nextSteps)
    else pdf.paragraph('No follow-up actions came out of the period.', { muted: true })

    // No sign-off page in the PDF: it's generated, so nobody signs it. The Word
    // version keeps the sign-off table for a copy that does get signed.
    pdf.save(filenameBase)
}

// ---------------------------------------------------------------- PowerPoint

const DECK_TABLE_ROWS = 10

async function exportPptx(r: DepartmentReport, filenameBase: string) {
    const d = await createLepharoDeck({
        title: titleOf(r),
        subtitle: subtitleOf(r),
        reportType: reportTypeOf(r),
        period: r.meta.periodLabel,
        presenter: r.meta.preparedBy,
        classification: 'Confidential',
        funders: r.funders
    })
    d.titleSlide()
    let part = 0
    const divider = (title: string, blurb?: string) => d.sectionSlide(String(++part).padStart(2, '0'), title, blurb)
    const table = (title: string, head: string[], allRows: (string | number)[][], kicker: string, limit?: number) => {
        // Long per-SME lists keep only the first rows on slides; PDF and Word carry the full list.
        const rows = limit && allRows.length > limit ? allRows.slice(0, limit) : allRows
        if (rows.length < allRows.length) title = `${title} (first ${rows.length} of ${allRows.length})`
        for (let i = 0; i < rows.length; i += DECK_TABLE_ROWS) {
            const pages = Math.ceil(rows.length / DECK_TABLE_ROWS)
            d.tableSlide(pages > 1 ? `${title} (${i / DECK_TABLE_ROWS + 1} of ${pages})` : title, head, rows.slice(i, i + DECK_TABLE_ROWS), { kicker })
        }
    }

    if (r.headline.length) d.kpiSlide('The period at a glance', r.headline, { kicker: 'Summary' })
    d.bulletSlide('Summary', r.summary, { kicker: 'Summary' })

    if (r.kpis) {
        divider('KPIs', r.kpis.note)
        if (r.kpis.rows.length)
            table('KPI performance', ['KPI', 'Period', 'Target', 'Actual', '%', 'Status'], r.kpis.rows.map(k => [k.label, k.period, k.target, k.actual, k.percent, k.status]), 'KPIs')
    }

    for (const p of outline(r)) {
        divider(p.title, p.sections.length === 1 ? p.sections[0].intro : undefined)
        for (const s of p.sections) {
            const kicker = p.title
            if (s.empty) {
                d.bulletSlide(s.title, [s.empty], { kicker })
                continue
            }
            if (s.tiles?.length) d.kpiSlide(s.title, s.tiles, { kicker, commentary: p.sections.length > 1 ? s.intro : undefined })
            ;(s.charts || []).forEach(c => d.chartSlide(c.title, toDeckChart(c), { kicker, notes: c.caption ? [c.caption] : undefined }))
            ;(s.tables || []).forEach(t => table(t.title || s.title, t.head, t.body, kicker, t.deckRows))
            if (s.notes?.length) d.bulletSlide(`${s.title}: notes`, s.notes, { kicker })
        }
    }

    divider('Issues and next steps')
    d.bulletSlide('Issues', r.issues.length ? r.issues : ['No open issues for the period.'], { kicker: 'Issues and next steps' })
    d.bulletSlide('Next steps', r.nextSteps.length ? r.nextSteps : ['No follow-up actions came out of the period.'], { kicker: 'Issues and next steps' })
    d.closingSlide('Thank you')
    await d.save(filenameBase)
}

// ---------------------------------------------------------------- Word

async function exportDocx(r: DepartmentReport, filenameBase: string) {
    const logo = await safeFetchArrayBuffer('/assets/images/lepharo.png')
    let n = 0
    let figure = 0
    const h = (title: string) => heading(`${++n}. ${title}`, 1)
    const children: any[] = []
    const tileTable = (t: ReportTile[]) =>
        gridTable(['Measure', 'Value', 'Note'], t.map(x => [x.label, String(x.value), x.note || '']))

    // Cover
    children.push(
        new Paragraph({ text: titleOf(r).toUpperCase(), heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER }),
        spacer(10),
        new Paragraph({ text: (r.meta.programmeName && r.parts ? r.meta.programmeName : r.meta.departmentName).toUpperCase(), heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER }),
        spacer(10),
        gridTable(
            ['Detail', ''],
            [
                ['Department', r.meta.departmentName],
                [r.parts ? 'Training' : 'Programme', r.meta.programmeName || 'All programmes'],
                ['Reporting period', r.meta.periodLabel],
                ['Prepared by', r.meta.preparedBy],
                ['Date', dayjs(r.meta.generatedAt).format('D MMMM YYYY')]
            ]
        ),
        new Paragraph({ children: [], pageBreakBefore: true })
    )

    children.push(h('Summary'), ...r.summary.slice(0, 1).map(para), ...bulletList(r.summary.slice(1)), spacer(4))
    if (r.headline.length) children.push(tileTable(r.headline), spacer(6))

    if (r.kpis) {
        children.push(h('KPIs'))
        if (r.kpis.rows.length)
            children.push(gridTable(['KPI', 'Period', 'Target', 'Actual', '%', 'Status'], r.kpis.rows.map(k => [k.label, k.period, k.target, k.actual, k.percent, k.status])), spacer(4))
        children.push(para(r.kpis.note))
    }

    const section = async (s: ReportSection, sub: boolean) => {
        if (sub) children.push(heading(s.title, 2))
        if (s.intro) children.push(para(s.intro))
        if (s.empty) {
            children.push(para(s.empty))
            return
        }
        if (s.tiles?.length) children.push(tileTable(s.tiles), spacer(6))
        for (const c of s.charts || []) {
            try {
                const img = await renderChart(c)
                const width = 600
                const height = Math.min(520, Math.round((img.height / img.width) * width))
                children.push(heading(c.title, 3), chartImage(img.png, width, height), new Paragraph({ children: [new TextRun({ text: `Figure ${++figure}. ${c.caption || c.title}`, italics: true, size: 18, color: '7A7A7A' })], spacing: { after: 200 } }))
            } catch {
                children.push(para(`${c.title}: chart unavailable.`))
            }
        }
        for (const t of s.tables || []) {
            if (t.title) children.push(heading(t.title, 3))
            children.push(gridTable(t.head, t.body.map(row => row.map(v => String(v ?? ''))), { totalRow: t.totalRow }), spacer(4))
            if (t.note) children.push(para(t.note))
        }
        s.notes?.forEach(note => children.push(para(note)))
    }

    for (const p of outline(r)) {
        children.push(h(p.title))
        for (const s of p.sections) await section(s, p.sections.length > 1)
    }

    children.push(
        h('Issues and next steps'),
        heading('Issues', 2),
        ...(r.issues.length ? bulletList(r.issues) : [para('No open issues for the period.')]),
        heading('Next steps', 2),
        ...(r.nextSteps.length ? bulletList(r.nextSteps) : [para('No follow-up actions came out of the period.')])
    )

    children.push(
        h('Sign-off'),
        para('I confirm that the information in this report is a true reflection of the department’s performance for the period indicated.'),
        gridTable(
            ['', 'Name', 'Role', 'Signature', 'Date'],
            signers(r).map(s => [s.label, s.name || '', s.role || '', '', ''])
        )
    )

    const doc = new DDocument({
        sections: [
            {
                properties: {},
                headers: {
                    default: buildHeader(logo, {
                        companyName: titleOf(r),
                        departmentName: r.meta.departmentName,
                        periodLabel: r.meta.periodLabel,
                        name: r.meta.programmeName || 'All programmes'
                    })
                },
                footers: { default: buildFooter(r.funders) },
                children
            }
        ]
    })
    const blob = await Packer.toBlob(doc)
    saveAs(blob, filenameBase.endsWith('.docx') ? filenameBase : `${filenameBase}.docx`)
}

// ----------------------------------------------------------------

export async function exportDepartmentReport(r: DepartmentReport, format: DepartmentReportFormat, filenameBase: string) {
    if (format === 'pdf') return exportPdf(r, filenameBase)
    if (format === 'pptx') return exportPptx(r, filenameBase)
    return exportDocx(r, filenameBase)
}
