import { db } from '@/firebase'
import dayjs from 'dayjs'
import {
    Document as DDocument,
    Packer,
    Paragraph,
    TextRun,
    Table as DTable,
    TableRow as DRow,
    TableCell as DCell,
    WidthType,
    AlignmentType,
    BorderStyle,
    TableLayoutType,
    ImageRun,
    Header,
    Footer,
    PageNumber,
    HeadingLevel
} from 'docx'
import { saveAs } from 'file-saver'
import { getDoc, doc } from 'firebase/firestore'
import { movCentreNote, movEmptyNote, movGap } from '@/utils/movEngagementTracker'
import { layoutFunders, type ReportFunder } from '@/lib/reportTemplates'

/** -----------------------------
 * Types (Phase 1: pure data input)
 * ------------------------------ */

export type ReportMeta = {
    departmentName: string
    periodLabel: string // "July 2025"
    scopeLabel?: string

    programId?: string
    name?: string

    formNo?: string
    revisionNo?: string
    effectiveDate?: string
    preparedBy?: string
    reviewedBy?: string
    approvedBy?: string
    companyName?: string
}

export type ReportChartImage = {
    key: "confirmation" | "typeStatus" | "gapVariance" | "reqVsCompleted" | "workload"
    title: string
    pngDataUrl: string // data:image/png;base64,...
    caption?: string
    width?: number
    height?: number
  }


export type KPIStatus = 'green' | 'amber' | 'red'

export type KPIItem = {
    kpi: string
    annualTarget?: number | string
    monthlyTarget?: number | string
    achieved?: number | string
    ytdTotal?: number | string
    status?: KPIStatus
    narrative?: string
}

export type BeneficiaryStats = {
    /** Interventions in the period. */
    totalAssigned?: number
    /** Interventions backed by evidence or confirmed complete. */
    servicedThisMonth?: number
    /** Interventions without evidence yet. */
    notServiced?: number
    /** SMEs (distinct participants) with interventions in the period. */
    smesReached?: number
    /** SMEs with at least one intervention backed by evidence. */
    smesServiced?: number
    notServicedReasons?: Array<{
        reason: string
        count?: number
        notes?: string
    }>
    distributions?: Array<{
        label: string // "By Centre", "By Stage", etc.
        rows: Array<{ name: string; value: number }>
    }>
}

export type InterventionRow = {
    smmeName: string
    contact?: string
    stage?: string
    sector?: string
    intervention: string
    movAttached?: boolean
    date?: string // ISO or display
}

export type RiskRow = {
    issue: string
    impact: string
    rootCause?: string
    mitigation: string
    owner?: string
    dueDate?: string
}

export type ActionRow = {
    action: string
    responsible: string
    deadline: string
}

export type SuccessStory = {
    title?: string
    context: string
    intervention: string
    /** One line: the key result or benefit. */
    outcome: string
    /** 'SMME story' or 'Event'. */
    kind?: string
    department?: string
    /** The SME, or the event (with attendance). */
    subject?: string
    /** When it was captured, e.g. "2 Oct 2026". */
    date?: string
}

export type MonthlyReportData = {
    meta: ReportMeta

    executiveSummary: string // keep it short (<= 1 page)
    introduction?: string

    kpis?: KPIItem[]

    charts?: ReportChartImage[]

    progressNarratives?: Array<{
        title: string // e.g. "KPI 1: Health Risk Assessments"
        body: string
    }>

    beneficiaryStats?: BeneficiaryStats

    /**
     * Consolidated MOV packs (one per department per month) touching this period.
     * "submitted" is every pack an HOD has submitted; "validated" is the subset
     * M&E has signed off on (approvals include a validation/me_validation/me_signature step).
     */
    movStats?: {
        /** MOV packs (one per department per month). */
        submitted: number
        validated: number
        /** Individual MOVs (interventions) bundled across those packs. */
        items: number
        itemsValidated: number
    }

    /** Programme funders shown in the footer (their logos, or names when there is no logo). */
    funders?: ReportFunder[]

    /** MOV engagement tracker (department × region, received vs approved, comparison, issues). */
    movTracker?: import('@/utils/movEngagementTracker').MovTrackerData

    /** Delivery totals by department, for a per-department summary rather than a raw row list. */
    interventionsByDepartment?: Array<{ department: string; count: number }>
    /** MOVs captured (a MOV document on the intervention) per department, in the period. */
    movsCapturedByDepartment?: Array<{ department: string; count: number }>

    /** Present only when a report spans every program at once (report-player only, currently). */
    programsBreakdown?: Array<{ programId: string; programName: string; count: number }>

    servicesCatalogue?: Array<{ name: string; description: string }>

    interventionsThisMonth?: InterventionRow[]
    engagementsWithoutMOV?: InterventionRow[]

    systemUsage?: {
        systemName: string // "Symphony"
        narrative?: string
        metrics?: Array<{ label: string; value: string | number }>
    }

    successStories?: SuccessStory[]

    challengesAndRisks?: RiskRow[]

    correctiveActionsNextMonth?: ActionRow[]

    conclusion?: string

    signOff?: {
        declarerName?: string
        declarerRole?: string // e.g. "HOD — Finance"
        declarerDate?: string

        reviewerName?: string
        reviewerRole?: string // e.g. "Programme Manager / ROM"
        reviewerDate?: string

        approverName?: string
        approverRole?: string // e.g. "CEO / Director"
        approverDate?: string
    }
}

export type ExportMonthlyReportParams = {
    logoUrl?: string // default: '/assets/images/lepharo.png'
    filenameBase?: string
    /** Row-per-SME tables (6.3 tracker, 6.4 engagements without MOV). Default true. */
    includeSmeLists?: boolean
}

/** -----------------------------
 * Main export
 * ------------------------------ */
export async function exportMonthlyDepartmentReportDocx(
    data: MonthlyReportData,
    params: ExportMonthlyReportParams = {}
) {
    const { logoUrl = '/assets/images/lepharo.png', includeSmeLists = true } = params

    const logoBuf = await safeFetchArrayBuffer(logoUrl)

    // MOV tracker charts (rendered here so callers only pass data). The tracker
    // replaces the older pack-level MOV figures so the report shows one MOV count.
    let trackerCharts: TrackerCharts | null = null
    if (data.movTracker) {
        try {
            const { renderMovTrackerCharts } = await import('@/utils/movTrackerCharts')
            const gapRows = [...movGap(data.movTracker, data.interventionsByDepartment, data.movsCapturedByDepartment).rows].sort((a, b) => b.recorded - a.recorded)
            trackerCharts = await renderMovTrackerCharts(data.movTracker, {
                labels: gapRows.map(r => r.department),
                series: [
                    { name: 'Interventions recorded', values: gapRows.map(r => r.recorded) },
                    { name: 'MOVs captured', values: gapRows.map(r => r.captured) },
                    { name: 'MOVs sent to M&E', values: gapRows.map(r => r.sent) }
                ]
            })
        } catch {
            trackerCharts = null
        }
    }
    // Numbered after the last section-6 subsection that is actually present.
    const lastSection6 = Math.max(
        data.interventionsByDepartment?.length ? 1 : 0,
        data.servicesCatalogue?.length ? 2 : 0,
        includeSmeLists ? 3 : 0,
        includeSmeLists && data.engagementsWithoutMOV?.length ? 4 : 0
    )
    const trackerNum = `6.${lastSection6 + 1}`

    const doc = new DDocument({
        sections: [
            {
                properties: {},
                headers: {
                    default: buildHeader(logoBuf, data.meta)
                },
                footers: {
                    default: buildFooter(data.funders)
                },
                children: [
                    ...buildCoverPage(data.meta),
                    pageBreak(),
                    ...buildTOCPlaceholder(),
                    pageBreak(),

                    heading('1. Executive Summary', 1),
                    para(data.executiveSummary),
                    spacer(),

                    heading('2. Introduction', 1),
                    para(
                        data.introduction ||
                        'This section outlines the department mandate and how it contributes to programme objectives.'
                    ),
                    spacer(),

                    // --- Section 3 (always present)
                    heading('3. Departmental KPIs & Performance Summary', 1),
                    ...(data.kpis?.length
                        ? [
                            ...buildKpiTable(data.kpis),
                            spacer(),
                            ...buildKpiNarratives(data.kpis)
                        ]
                        : [
                            para(
                                'No KPI performance data was captured for this reporting period.'
                            ),
                            spacer(6)
                        ]),

                    ...(data.charts?.length
                        ? [
                            heading('3.3 Performance Visualisations', 2),
                            ...buildChartsBlock(data.charts),
                            spacer()
                        ]
                        : [
                            para('No visualisations available for this reporting period.'),
                            spacer(6)
                        ]),

                    // --- Section 4 (always present)
                    heading('4. Progress To Date', 1),
                    ...(data.progressNarratives?.length
                        ? data.progressNarratives.flatMap(p => [
                            heading(p.title, 2),
                            para(p.body),
                            spacer(6)
                        ])
                        : [
                            para(
                                'Progress narratives will be added in the next iteration of reporting.'
                            ),
                            spacer()
                        ]),

                    // --- Section 5 (always present)
                    heading('5. Beneficiary / SMME Statistics', 1),
                    ...(data.beneficiaryStats
                        ? [...buildBeneficiaryBlock(data.beneficiaryStats), spacer()]
                        : [
                            para(
                                'Beneficiary statistics are not available for this reporting period.'
                            ),
                            spacer()
                        ]),

                    ...(data.movStats && !data.movTracker
                        ? [...buildMovStatsBlock(data.movStats), spacer()]
                        : []),

                    heading('6. Services & Interventions Delivered', 1),
                    ...(data.interventionsByDepartment?.length
                        ? [...buildDepartmentBreakdownTable(data.interventionsByDepartment), spacer()]
                        : []),
                    ...(data.servicesCatalogue?.length
                        ? [
                            heading('6.2 Service Catalogue', 2),
                            ...buildServicesCatalogueTable(data.servicesCatalogue),
                            spacer()
                        ]
                        : []),

                    ...(includeSmeLists
                        ? [
                            heading('6.3 Monthly Intervention Tracker', 2),
                            ...(data.interventionsThisMonth?.length
                                ? buildInterventionsTable(data.interventionsThisMonth)
                                : [para('No interventions recorded for this reporting period.')]),
                            spacer()
                        ]
                        : []),

                    ...(includeSmeLists && data.engagementsWithoutMOV?.length
                        ? [
                            heading('6.4 Engagements Without MOV', 2),
                            ...buildInterventionsTable(data.engagementsWithoutMOV, 'Status')
                        ]
                        : []),

                    ...(data.movTracker
                        ? [spacer(4), ...buildMovTrackerBlock(data.movTracker, trackerCharts, trackerNum, data.interventionsByDepartment, data.movsCapturedByDepartment)]
                        : []),

                    ...(data.systemUsage
                        ? [
                            spacer(),
                            heading(`7. ${data.systemUsage.systemName} Usage`, 1),
                            ...(data.systemUsage.narrative
                                ? [para(data.systemUsage.narrative)]
                                : []),
                            ...(data.systemUsage.metrics?.length
                                ? buildKeyValueTable(data.systemUsage.metrics)
                                : [])
                        ]
                        : []),

                    ...(data.successStories?.length
                        ? [
                            spacer(),
                            heading('8. Success Stories & Events', 1),
                            para(storiesSummaryLine(data.successStories)),
                            ...buildStoriesTable(data.successStories),
                            spacer(6)
                        ]
                        : []),

                    ...(data.challengesAndRisks?.length
                        ? [
                            heading('9. Challenges & Risks', 1),
                            ...buildRisksTable(data.challengesAndRisks)
                        ]
                        : []),

                    ...(data.correctiveActionsNextMonth?.length
                        ? [
                            spacer(),
                            heading('10. Corrective Actions & Next Month Plan', 1),
                            ...buildActionsTable(data.correctiveActionsNextMonth)
                        ]
                        : []),

                    spacer(),
                    heading('11. Conclusion', 1),
                    para(
                        data.conclusion ||
                        'Overall performance for the reporting period is noted above. The department will focus on the corrective actions outlined to improve delivery next month.'
                    ),

                    spacer(),
                    heading('12. Sign-off', 1),
                    ...buildSignOff(data)
                ]
            }
        ]
    })

    const blob = await Packer.toBlob(doc)
    const base =
        params.filenameBase ||
        `${safeFile(data.meta.departmentName)}-${safeFile(
            data.meta.periodLabel
        )}-Monthly-Report`
    saveAs(blob, `${base}.docx`)
}

/** -----------------------------
 * Header / Footer
 * ------------------------------ */

export function buildHeader(logoBuf: ArrayBuffer | null, meta: ReportMeta) {
    const title = meta.companyName || 'Departmental Monthly Report'

    // ✅ prefer name, fall back to scopeLabel, finally programId
    const programLabel =
    meta.name ||
    (meta.programId ? `Program: ${meta.programId}` : '')


    const subtitleParts = [
        meta.departmentName,
        meta.periodLabel,
        programLabel
    ].filter(Boolean)

    const subtitle = subtitleParts.join(' • ')

    const rightMetaRows: Array<[string, string]> = [
        ['Form No', meta.formNo || '—'],
        ['Rev No', meta.revisionNo || '—'],
        ['Effective Date', meta.effectiveDate || '—']
    ]

    return new Header({
        children: [
            new DTable({
                width: { size: 100, type: WidthType.PERCENTAGE },
                layout: TableLayoutType.FIXED,
                rows: [
                    new DRow({
                        children: [
                            new DCell({
                                width: { size: 25, type: WidthType.PERCENTAGE },
                                borders: noBorders(),
                                children: [
                                    new Paragraph({
                                        children: logoBuf
                                            ? [
                                                new ImageRun({
                                                    data: logoBuf,
                                                    transformation: { width: 90, height: 36 }
                                                })
                                            ]
                                            : [new TextRun({ text: '' })]
                                    })
                                ]
                            }),
                            new DCell({
                                width: { size: 50, type: WidthType.PERCENTAGE },
                                borders: noBorders(),
                                children: [
                                    new Paragraph({
                                        children: [
                                            new TextRun({ text: title, bold: true, size: 26 })
                                        ],
                                        alignment: AlignmentType.LEFT
                                    }),
                                    new Paragraph({
                                        children: [new TextRun({ text: subtitle, size: 20 })],
                                        alignment: AlignmentType.LEFT
                                    })
                                ]
                            }),
                            new DCell({
                                width: { size: 25, type: WidthType.PERCENTAGE },
                                borders: noBorders(),
                                children: rightMetaRows.map(
                                    ([k, v]) =>
                                        new Paragraph({
                                            children: [
                                                new TextRun({ text: `${k}: `, bold: true, size: 18 }),
                                                new TextRun({ text: v, size: 18 })
                                            ],
                                            alignment: AlignmentType.RIGHT
                                        })
                                )
                            })
                        ]
                    })
                ]
            }),
            // subtle divider line
            new Paragraph({
                children: [new TextRun({ text: ' ', size: 1 })],
                border: {
                    bottom: { style: BorderStyle.SINGLE, size: 2, color: 'D9D9D9' }
                }
            })
        ]
    })
}

function noBorders() {
    return {
        top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
        right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
    }
}

/** Each funder's logo (or name) on one line, with no label, sized like the PDF and deck. */
function funderLine(funders: ReportFunder[]) {
    const GAP = '    '
    const layout = layoutFunders(funders, {
        height: 26,
        // Text width is ~600px; leave room for the gaps.
        maxWidth: 520,
        gap: 0,
        textWidth: name => name.length * 6
    })
    const runs: Array<TextRun | ImageRun> = []
    layout.items.forEach((item, i) => {
        if (i) runs.push(new TextRun({ text: GAP }))
        const buf = item.funder.logo ? dataUrlToArrayBuffer(item.funder.logo.dataUrl) : null
        if (buf)
            runs.push(
                new ImageRun({
                    type: 'png',
                    data: buf,
                    transformation: { width: Math.round(item.w), height: Math.round(item.h) }
                })
            )
        else runs.push(new TextRun({ text: item.funder.name, bold: true, size: 15, color: '54595F' }))
    })
    return new Paragraph({ children: runs, alignment: AlignmentType.CENTER, spacing: { after: 80 } })
}

export function buildFooter(funders: ReportFunder[] = []) {
    return new Footer({
        children: [
            ...(funders.length ? [funderLine(funders)] : []),
            new Paragraph({
                children: [new TextRun({ children: ['Page ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES], size: 16 })],
                alignment: AlignmentType.CENTER
            })
        ]
    })
}

function periodEndDateFromLabel(periodLabel: string) {
    // expects "July 2025"
    const parsed = dayjs(periodLabel, 'MMMM YYYY', true)
    if (!parsed.isValid()) return dayjs().format('DD MMM YYYY')
    return parsed.endOf('month').format('DD MMM YYYY')
}
const fetchProgramTitle = async (programId: string) => {
    try {
      const snap = await getDoc(doc(db, 'programs', programId))
      if (!snap.exists()) return programId
      const data = snap.data() as any
      return (data?.name || data?.programName || data?.title || programId).toString().trim()
    } catch {
      return programId
    }
  }

/** -----------------------------
 * Cover page
 * ------------------------------ */

function buildCoverPage(meta: ReportMeta) {
    const lines = [
        { label: 'Department', value: meta.departmentName },
        { label: 'Reporting Period', value: meta.periodLabel },
        ...(meta.name ? [{ label: 'Programme', value: meta.name }] : []),
        ...(meta.formNo ? [{ label: 'Form No', value: meta.formNo }] : []),
        ...(meta.revisionNo
            ? [{ label: 'Revision No', value: meta.revisionNo }]
            : []),
        ...(meta.effectiveDate
            ? [{ label: 'Effective Date', value: meta.effectiveDate }]
            : []),
        ...(meta.preparedBy
            ? [{ label: 'Prepared By', value: meta.preparedBy }]
            : []),
        ...(meta.reviewedBy
            ? [{ label: 'Reviewed By', value: meta.reviewedBy }]
            : []),
        ...(meta.approvedBy
            ? [{ label: 'Approved By', value: meta.approvedBy }]
            : [])
    ]

    return [
        new Paragraph({
            text: 'DEPARTMENTAL MONTHLY REPORT',
            heading: HeadingLevel.TITLE,
            alignment: AlignmentType.CENTER
        }),
        spacer(18),
        new Paragraph({
            text: meta.departmentName.toUpperCase(),
            heading: HeadingLevel.HEADING_1,
            alignment: AlignmentType.CENTER
        }),
        spacer(18),
        new DTable({
            width: { size: 100, type: WidthType.PERCENTAGE },
            layout: TableLayoutType.FIXED,
            rows: lines.map(
                x =>
                    new DRow({
                        children: [
                            cell(x.label, { bold: true, shading: 'F3F5F7' }),
                            cell(x.value || '—')
                        ]
                    })
            )
        })
    ]
}

/** -----------------------------
 * TOC placeholder
 * docx supports TOC fields but rendering varies; we keep a placeholder heading.
 * ------------------------------ */
function buildTOCPlaceholder() {
    return [
        new Paragraph({
            text: 'TABLE OF CONTENTS',
            heading: HeadingLevel.HEADING_1
        }),
        para(
            'If you need an auto-updating TOC, open the file in Word and Update Fields (Ctrl+A → F9).'
        )
    ]
}

/** -----------------------------
 * KPI section
 * ------------------------------ */
function buildKpiTable(kpis: KPIItem[]) {
    const head = new DRow({
        children: [
            headerCell('KPI'),
            headerCell('Annual Target'),
            headerCell('Monthly Target'),
            headerCell('Achieved'),
            headerCell('YTD Total'),
            headerCell('Status')
        ]
    })

    const rows = kpis.map(
        k =>
            new DRow({
                children: [
                    cell(k.kpi),
                    cell(val(k.annualTarget)),
                    cell(val(k.monthlyTarget)),
                    cell(val(k.achieved)),
                    cell(val(k.ytdTotal)),
                    cell(statusLabel(k.status), { align: AlignmentType.CENTER })
                ]
            })
    )

    return [
        heading('3.1 KPI Performance Overview', 2),
        new DTable({
            width: { size: 100, type: WidthType.PERCENTAGE },
            layout: TableLayoutType.FIXED,
            rows: [head, ...rows]
        })
    ]
}

function buildKpiNarratives(kpis: KPIItem[]) {
    const narr = kpis.filter(k => (k.narrative || '').trim().length > 0)
    if (!narr.length) return []
    return [
        heading('3.2 KPI Progress Narrative', 2),
        ...narr.flatMap(k => [heading(k.kpi, 3), para(k.narrative!), spacer(6)])
    ]
}

function buildChartsBlock(charts: ReportChartImage[]) {
    return charts.flatMap(c => [
        heading(c.title, 3),
        chartImage(c.pngDataUrl, c.width ?? 620, c.height ?? 320),
        ...(c.caption ? [para(c.caption)] : []),
        spacer(6)
    ])
}

export function chartImage(dataUrl: string, width: number, height: number) {
    const buf = dataUrlToArrayBuffer(dataUrl)
    if (!buf) return para('Chart unavailable.')

    return new Paragraph({
        children: [
            new ImageRun({
                data: buf,
                transformation: { width, height }
            })
        ],
        alignment: AlignmentType.CENTER,
        spacing: { after: 240 }
    })
}

function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer | null {
    try {
        const base64 = dataUrl.split(',')[1]
        if (!base64) return null
        const binary = atob(base64)
        const len = binary.length
        const bytes = new Uint8Array(len)
        for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i)
        return bytes.buffer
    } catch {
        return null
    }
}

/** -----------------------------
 * Beneficiary / SMME Stats
 * ------------------------------ */
function buildKeyValueTable(
    rows: Array<{ label: string; value: string | number }>,
    opts?: { columns?: 2 | 3 }
  ) {
    const cols = opts?.columns ?? 2
    const safeRows = (rows || []).filter(r => String(r?.label || "").trim().length > 0)

    if (!safeRows.length) return [para("No statistics available.")]

    // chunk rows into groups of `cols`
    const chunked: Array<Array<{ label: string; value: string | number }>> = []
    for (let i = 0; i < safeRows.length; i += cols) chunked.push(safeRows.slice(i, i + cols))

    return [
      new DTable({
        width: { size: 100, type: WidthType.PERCENTAGE },
        layout: TableLayoutType.FIXED,
        rows: chunked.map(group => {
          const cells: DCell[] = []

          group.forEach(item => {
            cells.push(cell(item.label, { bold: true, shading: "F3F5F7" }))
            cells.push(cell(String(item.value ?? "—")))
          })

          // If last row has fewer than cols, pad empty pairs
          const missing = cols - group.length
          for (let i = 0; i < missing; i++) {
            cells.push(cell("", { bold: true, shading: "F3F5F7" }))
            cells.push(cell("—"))
          }

          return new DRow({ children: cells })
        })
      })
    ]
  }


function buildMovStatsBlock(stats: NonNullable<MonthlyReportData['movStats']>) {
    const packRate = stats.submitted > 0 ? Math.round((stats.validated / stats.submitted) * 100) : 0
    const itemRate = stats.items > 0 ? Math.round((stats.itemsValidated / stats.items) * 100) : 0
    return [
        heading('5.2 MOV Submission & Validation', 2),
        ...buildKeyValueTable([
            { label: 'MOV packs submitted', value: val(stats.submitted) },
            { label: 'MOV packs validated', value: val(stats.validated) },
            { label: 'Pack validation rate', value: `${packRate}%` },
            { label: 'Individual MOVs submitted', value: val(stats.items) },
            { label: 'Individual MOVs validated', value: val(stats.itemsValidated) },
            { label: 'MOV validation rate', value: `${itemRate}%` }
        ])
    ]
}

function buildDepartmentBreakdownTable(rows: NonNullable<MonthlyReportData['interventionsByDepartment']>) {
    const total = rows.reduce((sum, r) => sum + r.count, 0)
    return [
        heading('6.1 Delivery by Department', 2),
        new DTable({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
                new DRow({ children: [headerCell('Department'), headerCell('Interventions')] }),
                ...rows.map(
                    r =>
                        new DRow({
                            children: [cell(r.department), cell(val(r.count))]
                        })
                ),
                new DRow({
                    children: [cell('Total', { bold: true }), cell(val(total), { bold: true })]
                })
            ]
        })
    ]
}

function buildBeneficiaryBlock(stats: BeneficiaryStats) {
    const quick = [
        ...(stats.smesReached != null
            ? [
                { label: 'SMEs Reached', value: stats.smesReached },
                { label: 'SMEs Serviced', value: stats.smesServiced }
            ]
            : []),
        { label: 'Interventions in Period', value: stats.totalAssigned },
        { label: 'Interventions Serviced', value: stats.servicedThisMonth },
        { label: 'Interventions Not Serviced', value: stats.notServiced }
    ]

    const blocks: any[] = [
        heading('5.1 Beneficiary Coverage', 2),
        ...buildKeyValueTable(
            quick.map(x => ({ label: x.label, value: val(x.value) }))
        )
    ]

    if (stats.notServicedReasons?.length) {
        blocks.push(spacer(6))
        blocks.push(heading('Not Serviced Reasons', 3))
        blocks.push(
            new DTable({
                width: { size: 100, type: WidthType.PERCENTAGE },
                rows: [
                    new DRow({
                        children: [
                            headerCell('Reason'),
                            headerCell('Count'),
                            headerCell('Notes')
                        ]
                    }),
                    ...stats.notServicedReasons.map(
                        r =>
                            new DRow({
                                children: [
                                    cell(r.reason),
                                    cell(val(r.count)),
                                    cell(r.notes || '—')
                                ]
                            })
                    )
                ]
            })
        )
    }

    if (stats.distributions?.length) {
        blocks.push(spacer())
        blocks.push(heading('5.2 Distribution Analysis', 2))
        stats.distributions.forEach(d => {
            blocks.push(heading(d.label, 3))
            blocks.push(
                new DTable({
                    width: { size: 100, type: WidthType.PERCENTAGE },
                    rows: [
                        new DRow({
                            children: [headerCell('Category'), headerCell('Value')]
                        }),
                        ...d.rows.map(
                            r => new DRow({ children: [cell(r.name), cell(String(r.value))] })
                        )
                    ]
                })
            )
            blocks.push(spacer(6))
        })
    }

    return blocks
}

/** -----------------------------
 * Services catalogue
 * ------------------------------ */
function buildServicesCatalogueTable(
    items: Array<{ name: string; description: string }>
) {
    return [
        new DTable({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
                new DRow({
                    children: [
                        headerCell('Service / Intervention'),
                        headerCell('Description')
                    ]
                }),
                ...items.map(
                    i => new DRow({ children: [cell(i.name), cell(i.description)] })
                )
            ]
        })
    ]
}

/** -----------------------------
 * Intervention tracker table
 * ------------------------------ */
function buildInterventionsTable(rows: InterventionRow[], stageLabel = 'Stage') {
    return [
        new DTable({
            width: { size: 100, type: WidthType.PERCENTAGE },
            layout: TableLayoutType.FIXED,
            rows: [
                new DRow({
                    children: [
                        headerCell('SMME'),
                        headerCell('Contact'),
                        headerCell(stageLabel),
                        headerCell('Sector'),
                        headerCell('Intervention'),
                        headerCell('MOV'),
                        headerCell('Date')
                    ]
                }),
                ...rows.map(
                    r =>
                        new DRow({
                            children: [
                                cell(r.smmeName),
                                cell(r.contact || '—'),
                                cell(r.stage || '—'),
                                cell(r.sector || '—'),
                                cell(r.intervention),
                                cell(r.movAttached ? 'Yes' : 'No', {
                                    align: AlignmentType.CENTER
                                }),
                                cell(r.date ? formatDate(r.date) : '—')
                            ]
                        })
                )
            ]
        })
    ]
}

/** -----------------------------
 * Risks & actions
 * ------------------------------ */
/** "5 success stories and 2 events were captured across 4 departments." */
export function storiesSummaryLine(stories: SuccessStory[]) {
    const events = stories.filter(s => s.kind === 'Event').length
    const smmeStories = stories.length - events
    const departments = new Set(stories.map(s => s.department).filter(Boolean)).size
    const parts = [
        smmeStories ? `${smmeStories} success ${smmeStories === 1 ? 'story' : 'stories'}` : '',
        events ? `${events} ${events === 1 ? 'event' : 'events'}` : ''
    ].filter(Boolean).join(' and ')
    const verb = stories.length === 1 ? 'was' : 'were'
    return `${parts} ${verb} captured this period${departments > 1 ? ` across ${departments} departments` : ''}.`.replace(/^./, c => c.toUpperCase())
}

/** One row per story or event: the headline only, not the full write-up. */
export const storyTableRow = (s: SuccessStory) => [
    s.date || '—',
    s.kind || 'Story',
    s.department || '—',
    s.subject ? `${s.title || '—'} (${s.subject})` : s.title || '—',
    s.outcome || '—'
]

function buildStoriesTable(rows: SuccessStory[]) {
    return [
        new DTable({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
                new DRow({
                    children: ['Date', 'Type', 'Department', 'Story / event', 'Key result'].map(headerCell)
                }),
                ...rows.map(r => new DRow({ children: storyTableRow(r).map(value => cell(value)) }))
            ]
        })
    ]
}

function buildRisksTable(rows: RiskRow[]) {
    return [
        new DTable({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
                new DRow({
                    children: [
                        headerCell('Issue'),
                        headerCell('Impact'),
                        headerCell('Root Cause'),
                        headerCell('Mitigation')
                    ]
                }),
                ...rows.map(
                    r =>
                        new DRow({
                            children: [
                                cell(r.issue),
                                cell(r.impact),
                                cell(r.rootCause || '—'),
                                cell(r.mitigation)
                            ]
                        })
                )
            ]
        })
    ]
}

function buildActionsTable(rows: ActionRow[]) {
    return [
        new DTable({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
                new DRow({
                    children: [
                        headerCell('Action'),
                        headerCell('Responsible'),
                        headerCell('Deadline')
                    ]
                }),
                ...rows.map(
                    a =>
                        new DRow({
                            children: [cell(a.action), cell(a.responsible), cell(a.deadline)]
                        })
                )
            ]
        })
    ]
}

/** -----------------------------
 * Sign-off
 * ------------------------------ */
function buildSignOff(data: MonthlyReportData) {
    const s = data.signOff || {}

    // ✅ default dates to end of reporting month (NOT "today")
    const defaultDate = data.meta?.periodLabel
        ? periodEndDateFromLabel(data.meta.periodLabel)
        : dayjs().format('DD MMM YYYY')

    const declDate = s.declarerDate || defaultDate
    const revDate = s.reviewerDate || defaultDate
    const appDate = s.approverDate || defaultDate

    const declaration = s.declarerName
        ? `I, ${s.declarerName}, acknowledge that the information provided herein is a true reflection of the performance for the period indicated.`
        : 'I hereby acknowledge that the information provided herein is a true reflection of the performance for the period indicated.'

    // ✅ defaults (no more forced "M&E HOD")
    const declRole = s.declarerRole || `HOD — ${data.meta.departmentName}`
    const revRole = s.reviewerRole || 'Programme Manager / ROM'
    const appRole = s.approverRole || 'Director / CEO'

    return [
        para(declaration),
        spacer(6),

        new DTable({
            width: { size: 100, type: WidthType.PERCENTAGE },
            layout: TableLayoutType.FIXED,
            rows: [
                new DRow({
                    children: [
                        cell('Declared By', { bold: true, shading: 'F3F5F7' }),
                        cell(s.declarerName || '—'),
                        cell('Date', { bold: true, shading: 'F3F5F7' }),
                        cell(declDate)
                    ]
                }),
                new DRow({
                    children: [
                        cell('Role', { bold: true, shading: 'F3F5F7' }),
                        cell(declRole),
                        cell('Signature', { bold: true, shading: 'F3F5F7' }),
                        cell('_____________________')
                    ]
                }),

                new DRow({
                    children: [
                        cell('Reviewed By', { bold: true, shading: 'F3F5F7' }),
                        cell(s.reviewerName || '—'),
                        cell('Date', { bold: true, shading: 'F3F5F7' }),
                        cell(revDate)
                    ]
                }),
                new DRow({
                    children: [
                        cell('Role', { bold: true, shading: 'F3F5F7' }),
                        cell(revRole),
                        cell('Signature', { bold: true, shading: 'F3F5F7' }),
                        cell('_____________________')
                    ]
                }),

                new DRow({
                    children: [
                        cell('Approved By', { bold: true, shading: 'F3F5F7' }),
                        cell(s.approverName || '—'),
                        cell('Date', { bold: true, shading: 'F3F5F7' }),
                        cell(appDate)
                    ]
                }),
                new DRow({
                    children: [
                        cell('Role', { bold: true, shading: 'F3F5F7' }),
                        cell(appRole),
                        cell('Signature', { bold: true, shading: 'F3F5F7' }),
                        cell('_____________________')
                    ]
                })
            ]
        })
    ]
}

/** -----------------------------
 * Small helpers
 * ------------------------------ */

export function heading(text: string, level: 1 | 2 | 3) {
    const map = {
        1: HeadingLevel.HEADING_1,
        2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3
    } as const
    return new Paragraph({ text, heading: map[level] })
}

export function para(text: string) {
    return new Paragraph({
        children: [new TextRun({ text: text || '', size: 22 })],
        spacing: { after: 180 }
    })
}

export function bulletList(items: string[]) {
    return items.map(i => new Paragraph({ text: i, bullet: { level: 0 } }))
}

export function spacer(lines: number = 10) {
    return new Paragraph({
        children: [new TextRun({ text: ' '.repeat(1) })],
        spacing: { after: lines * 120 }
    })
}

export function pageBreak() {
    return new Paragraph({ children: [new TextRun({ break: 1 })] })
}

function headerCell(text: string) {
    return cell(text, {
        bold: true,
        shading: 'EAF2FF',
        align: AlignmentType.CENTER
    })
}

export function cell(
    text: string,
    opts?: { bold?: boolean; shading?: string; align?: AlignmentType }
) {
    return new DCell({
        width: { size: 1, type: WidthType.AUTO },
        children: [
            new Paragraph({
                children: [
                    new TextRun({
                        text: String(text ?? ''),
                        bold: !!opts?.bold
                    })
                ],
                alignment: opts?.align
            })
        ],
        shading: opts?.shading ? { fill: opts.shading } : undefined,
        borders: {
            top: { style: BorderStyle.SINGLE, size: 1, color: 'D9D9D9' },
            bottom: { style: BorderStyle.SINGLE, size: 1, color: 'D9D9D9' },
            left: { style: BorderStyle.SINGLE, size: 1, color: 'D9D9D9' },
            right: { style: BorderStyle.SINGLE, size: 1, color: 'D9D9D9' }
        }
    })
}

function statusLabel(s?: KPIStatus) {
    if (s === 'green') return '🟢'
    if (s === 'amber') return '🟠'
    if (s === 'red') return '🔴'
    return '—'
}

function val(v: any) {
    if (v === 0) return '0'
    return v == null || v === '' ? '—' : String(v)
}

function formatDate(d: string) {
    const parsed = dayjs(d)
    return parsed.isValid() ? parsed.format('DD MMM YYYY') : d
}

function safeFile(s: string) {
    return String(s || 'Report')
        .replace(/[^\w\s.-]+/g, '')
        .replace(/\s+/g, '-')
        .trim()
}

export async function safeFetchArrayBuffer(url: string) {
    try {
        const res = await fetch(url)
        if (!res.ok) return null
        return await res.arrayBuffer()
    } catch {
        return null
    }
}

/** -----------------------------
 * MOV engagement tracker (department × region, received vs approved,
 * period comparison, month-by-month, MOV issues)
 * ------------------------------ */
type MovTracker = import('@/utils/movEngagementTracker').MovTrackerData
type MovCountsRow = { received: number; approved: number }
type TrackerCharts = import('@/utils/movTrackerCharts').MovTrackerChartImages

const nf = (n: number) => Number(n || 0).toLocaleString('en-ZA')
const movAccuracy = (c?: MovCountsRow) => (c && c.received ? `${Math.round((c.approved / c.received) * 100)}%` : '—')
const movChange = (now: number, before: number) => {
    if (!before) return now ? 'New' : '—'
    const diff = Math.round(((now - before) / before) * 100)
    return `${diff > 0 ? '+' : ''}${diff}%`
}

/** Header row + body; first column left-aligned, the rest centred, last row bold when `totalRow`. */
export function gridTable(head: string[], body: string[][], opts: { totalRow?: boolean } = {}) {
    const lastIndex = body.length - 1
    return new DTable({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
            new DRow({ tableHeader: true, children: head.map(h => headerCell(h)) }),
            ...body.map(
                (row, ri) =>
                    new DRow({
                        children: row.map((v, ci) => {
                            const total = !!opts.totalRow && ri === lastIndex
                            return cell(v, {
                                bold: total,
                                shading: total ? 'FBF6F6' : undefined,
                                align: ci === 0 ? AlignmentType.LEFT : AlignmentType.CENTER
                            })
                        })
                    })
            )
        ]
    })
}

/** Scale a rendered chart to the page width, capped in height. */
function fitChart(img: { png: string; width: number; height: number }, maxHeight: number) {
    const width = 600
    const height = Math.min(maxHeight, Math.round((img.height / img.width) * width))
    return chartImage(img.png, width, height)
}

function buildMovTrackerBlock(
    t: MovTracker,
    charts: TrackerCharts | null,
    num: string,
    recorded: MonthlyReportData['interventionsByDepartment'] = [],
    captured: MonthlyReportData['movsCapturedByDepartment'] = []
) {
    const regionWord = t.regionLabel.toLowerCase()
    const c = t.comparison
    const gap = movGap(t, recorded, captured)
    const out: Array<Paragraph | DTable> = []
    let sub = 0
    const h3 = (text: string) => heading(`${num}.${++sub} ${text}`, 3)

    const empty = movEmptyNote(t)
    if (empty && !gap.rows.length) return [heading(`${num} MOV Engagement Tracker`, 2), para(empty), spacer()]

    out.push(
        heading(`${num} MOV Engagement Tracker`, 2),
        para(
            `MOVs departments sent to M&E for review for ${t.periodLabel}, one per SME per department per month, set against the interventions they recorded. ` +
                'Approved means M&E has validated the evidence. ' +
                movCentreNote(t)
        ),
        ...(gap.statement ? [new Paragraph({ children: [new TextRun({ text: gap.statement, bold: true, size: 22 })], spacing: { after: 180 } })] : []),
        ...buildKeyValueTable([
            ...(gap.totals.recorded ? [{ label: 'Interventions recorded', value: nf(gap.totals.recorded) }] : []),
            ...(gap.totals.recorded ? [{ label: 'MOVs captured', value: `${nf(gap.totals.captured)} (${Math.round((gap.totals.captured / gap.totals.recorded) * 100)}% of recorded)` }] : []),
            {
                label: 'MOVs sent to M&E',
                value: gap.totals.recorded ? `${nf(t.totals.received)} (${gap.share}% of recorded)` : nf(t.totals.received)
            },
            { label: 'MOVs approved', value: `${nf(t.totals.approved)} (${movAccuracy(t.totals)} of those sent)` },
            ...(c?.hasData
                ? [
                    {
                        label: `Change vs ${c.label}`,
                        value: `${movChange(t.totals.approved, c.totals.approved)} (${nf(c.totals.approved)} approved)`
                    }
                ]
                : [])
        ]),
        spacer(4)
    )

    if (charts?.recordedVsSent) out.push(h3('Interventions recorded, MOVs captured and sent'), fitChart(charts.recordedVsSent, 480))

    if (gap.rows.length) {
        const acc = (sent: number, approved: number) => (sent ? `${Math.round((approved / sent) * 100)}%` : '—')
        out.push(
            h3('MOVs by department'),
            gridTable(
                ['Department', 'Recorded', 'MOVs captured', 'Sent to M&E', 'Approved', 'Accuracy', 'Not sent'],
                [
                    ...gap.rows.map(r => [r.department, nf(r.recorded), nf(r.captured), nf(r.sent), nf(r.approved), acc(r.sent, r.approved), nf(Math.max(0, r.recorded - r.sent))]),
                    [
                        'Total',
                        nf(gap.totals.recorded),
                        nf(gap.totals.captured),
                        nf(gap.totals.sent),
                        nf(gap.totals.approved),
                        acc(gap.totals.sent, gap.totals.approved),
                        nf(Math.max(0, gap.totals.recorded - gap.totals.sent))
                    ]
                ],
                { totalRow: true }
            ),
            spacer(4)
        )
    }

    // Centres only matter when there is more than one.
    if (t.regions.length > 1) {
        out.push(
            h3(`Approved MOVs by department and ${regionWord}`),
            gridTable(
                ['Department', ...t.regions, 'Total'],
                [
                    ...t.departments.map(dep => [
                        dep,
                        ...t.regions.map(reg => nf(t.matrix[dep]?.[reg]?.approved || 0)),
                        nf(t.byDepartment[dep]?.approved || 0)
                    ]),
                    ['Total', ...t.regions.map(reg => nf(t.byRegion[reg]?.approved || 0)), nf(t.totals.approved)]
                ],
                { totalRow: true }
            ),
            spacer(4)
        )
        if (charts) out.push(h3(`Approved MOVs by ${regionWord}`), fitChart(charts.byRegion, 360))
        out.push(
            h3(`MOVs sent vs approved by ${regionWord}`),
            gridTable(
                [t.regionLabel, 'Sent', 'Approved', 'Accuracy'],
                [
                    ...t.regions.map(k => [k, nf(t.byRegion[k]?.received || 0), nf(t.byRegion[k]?.approved || 0), movAccuracy(t.byRegion[k])]),
                    ['Total', nf(t.totals.received), nf(t.totals.approved), movAccuracy(t.totals)]
                ],
                { totalRow: true }
            ),
            spacer(4)
        )
    }

    if (c) {
        out.push(h3(`${t.periodLabel} vs ${c.label}`))
        if (!c.hasData) {
            out.push(para(`No MOVs were recorded for ${c.label}, so there is nothing to compare against yet.`))
        } else {
            if (charts?.comparison) out.push(fitChart(charts.comparison, 420))
            out.push(
                gridTable(
                    ['Department', c.label, t.periodLabel, 'Change'],
                    [
                        ...t.departments.map(dep => [
                            dep,
                            nf(c.byDepartment[dep]?.approved || 0),
                            nf(t.byDepartment[dep]?.approved || 0),
                            movChange(t.byDepartment[dep]?.approved || 0, c.byDepartment[dep]?.approved || 0)
                        ]),
                        ['Total', nf(c.totals.approved), nf(t.totals.approved), movChange(t.totals.approved, c.totals.approved)]
                    ],
                    { totalRow: true }
                )
            )
        }
        out.push(spacer(4))
    }

    if (t.months.length > 1) {
        const rows = t.departments.map(dep => {
            const vals = t.months.map(m => t.byMonth[dep]?.[m] || 0)
            return [dep, ...vals.map(nf), nf(vals.reduce((a, b) => a + b, 0))]
        })
        const colTotals = t.months.map(m => t.departments.reduce((s, dep) => s + (t.byMonth[dep]?.[m] || 0), 0))
        rows.push(['Total', ...colTotals.map(nf), nf(colTotals.reduce((a, b) => a + b, 0))])
        out.push(
            h3('Approved MOVs per department by month'),
            gridTable(['Department', ...t.months.map(m => dayjs(`${m}-01`).format('MMM YYYY')), 'Total'], rows, { totalRow: true }),
            spacer(4)
        )
    }

    if (!t.issues.length) {
        out.push(h3(`MOV issues – ${t.periodLabel}`), para('No queries were raised on the MOVs for this period.'))
    } else {
        const top = [...t.issues].sort((a, b) => b.count - a.count).slice(0, 8)
        out.push(
            h3(`Top MOV issues – ${t.periodLabel}`),
            para('These are the top issues raised on the period’s MOVs.'),
            gridTable(
                [t.regionLabel, 'Issues', 'Type of issue', 'Status'],
                top.map(x => [
                    x.region,
                    nf(x.count),
                    x.issue,
                    x.ongoing && x.resolved ? `${x.resolved} resolved, ${x.ongoing} ongoing` : x.ongoing ? 'Ongoing' : 'Resolved'
                ])
            )
        )
    }
    out.push(spacer())
    return out
}
