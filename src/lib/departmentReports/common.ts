// Sections every department report has: KPIs (2), intervention delivery (3)
// and evidence (4). Scoped to the department (and its sub-departments) and to
// the programme, or every programme when none is selected.

import dayjs, { type Dayjs } from 'dayjs'
import { collection, getDocs, query, where } from 'firebase/firestore'
import { db } from '@/firebase'
import {
    computeRow,
    formatValue,
    periodLabel,
    readDef,
    readTarget,
    STATUS_META,
    STATUS_ORDER,
    type KpiRow,
    type TargetDoc
} from '@/routes/kpis/tracker/trackerModel'
import { withKpiDataCache } from '@/services/kpiCalculationService'
import { buildMovEngagementTracker } from '@/utils/movEngagementTracker'
import { dedupeAssignments, reportEventDate } from '@/utils/reportGroupAssignments'
import {
    nf,
    norm,
    pct,
    plural,
    toDate,
    within,
    type KpiReportRow,
    type ReportContext,
    type ReportSection,
    type ReportTile
} from './model'

// ---------------------------------------------------------------- KPIs

export type KpiResult = { rows: KpiReportRow[]; note: string; counts: Record<KpiRow['status'], number> }

/**
 * The department's KPIs judged at the report's last month (today while that
 * month is still running), as the KPI tracker shows them.
 */
export async function buildKpis(ctx: ReportContext): Promise<KpiResult> {
    const [defsSnap, targetSnap] = await Promise.all([
        getDocs(collection(db, 'kpiDefinitions')),
        getDocs(collection(db, 'kpiTargets'))
    ])
    const defs = defsSnap.docs
        .filter(d => (d.data() as any).active !== false)
        .map(d => readDef(d.id, d.data()))
        .filter(d => d.departmentId === ctx.departmentId)
        .filter(d => !ctx.programId || d.appliesToAllPrograms || d.programId === ctx.programId)
    const targetsByKpi: Record<string, TargetDoc[]> = {}
    targetSnap.docs.forEach(d => {
        const t = readTarget(d.id, d.data())
        ;(targetsByKpi[t.kpiId] ||= []).push(t)
    })

    const month = (ctx.end.isAfter(dayjs()) ? dayjs() : ctx.end).startOf('month')
    // One read per collection for all the KPIs, rather than one per KPI.
    const rows = (await withKpiDataCache(() => Promise.all(defs.map(d => computeRow(d, targetsByKpi[d.id] || [], month)))))
        .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.def.kpiLabel.localeCompare(b.def.kpiLabel))

    const counts = { achieved: 0, 'on-track': 0, behind: 0, 'to-update': 0, 'no-target': 0 } as KpiResult['counts']
    rows.forEach(r => (counts[r.status] += 1))

    const reportRows: KpiReportRow[] = rows.map(r => {
        const qualitative = r.def.kpiKind === 'qualitative'
        return {
            label: r.def.kpiLabel,
            period: periodLabel(r.periodType, r.periodKey),
            target: qualitative ? 'Done' : formatValue(r.def.unit, r.target),
            actual: qualitative ? (r.actual == null ? '—' : r.actual >= 1 ? 'Done' : 'Not done') : formatValue(r.def.unit, r.actual),
            percent: r.percent == null ? '—' : `${r.percent}%`,
            status: STATUS_META[r.status].label
        }
    })

    const note = !rows.length
        ? 'No KPIs are set up for this department yet. Add them in the KPI tracker so they appear here.'
        : `Judged at ${month.format('MMMM YYYY')} against each KPI's own target period; a period still running is judged against an even pace.`
    return { rows: reportRows, note, counts }
}

// ---------------------------------------------------------------- delivery

type Row = Record<string, any> & { id: string }

const lower = (v: unknown) => norm(v).toLowerCase()

const isDone = (r: Row) =>
    lower(r.assignmentStatus) === 'completed' ||
    lower(r.status) === 'completed' ||
    (lower(r.assigneeCompletionStatus) === 'completed' && lower(r.participantCompletionStatus) === 'confirmed') ||
    Number(r.computedProgress ?? r.progress ?? 0) >= 100

// The date an intervention belongs to: completed, else due, else assigned. Never
// updatedAt, which bulk edits move to today (see buildProgramSummaryReportWithCharts).
// A record from a monthly cycle stays in its cycle's month (see reportEventDate).
const eventDate = (r: Row) => reportEventDate({ ...r, completedAt: r.completedAt || r.assigneeCompletedAt }) || null

const titleOf = (r: Row) => norm(r.interventionTitle) || norm(r.title) || 'Untitled intervention'

export type DeliveryResult = {
    section: ReportSection
    headline: ReportTile[]
    highlights: string[]
    issues: string[]
    nextSteps: string[]
    totals: { inPeriod: number; completed: number; overdue: number; smes: number }
    /** Programmes the department had interventions in during the period. */
    programIds: string[]
}

/** The department's ids: itself and every sub-department under it. */
export const departmentFamily = (departmentId: string, departments: Array<{ id: string; parentDepartmentId?: string | null; parentDeptId?: string | null }>) => {
    const ids = new Set([departmentId])
    let grew = true
    while (grew) {
        grew = false
        departments.forEach(d => {
            const parent = norm(d.parentDepartmentId || d.parentDeptId)
            if (parent && ids.has(parent) && !ids.has(d.id)) {
                ids.add(d.id)
                grew = true
            }
        })
    }
    return ids
}

export async function buildDelivery(ctx: ReportContext, familyIds: Set<string>): Promise<DeliveryResult> {
    // Only the department's own interventions (a programme's full set runs to
    // many megabytes); the programme is filtered here so no composite index is needed.
    const ids = Array.from(familyIds)
    const rows: Row[] = []
    for (let i = 0; i < ids.length; i += 30) {
        const snap = await getDocs(query(collection(db, 'assignedInterventions'), where('departmentId', 'in', ids.slice(i, i + 30))))
        snap.docs.forEach(d => rows.push({ id: d.id, ...(d.data() as any) }))
    }
    // Duplicate copies (same SME, intervention and cycle) count once.
    const mine = dedupeAssignments(rows.filter(r => !ctx.programId || norm(r.programId) === ctx.programId))
    const inPeriod = mine.filter(r => within(eventDate(r), ctx.start, ctx.end))
    const completed = inPeriod.filter(isDone)
    const open = inPeriod.filter(r => !isDone(r))

    // Overdue: anything open whose due date passed by the end of the period
    // (or today, for a period still running), wherever it was assigned.
    const asOf = ctx.end.isAfter(dayjs()) ? dayjs() : ctx.end
    const overdue = mine
        .filter(r => !isDone(r))
        .map(r => ({ r, due: toDate(r.dueDate) }))
        .filter(x => x.due && x.due.getTime() < asOf.startOf('day').valueOf())
        .sort((a, b) => a.due!.getTime() - b.due!.getTime())

    const smes = new Set(completed.map(r => norm(r.participantId)).filter(Boolean))
    const reached = new Set(inPeriod.map(r => norm(r.participantId)).filter(Boolean))

    const turnaround = completed
        .map(r => {
            const start = toDate(r.createdAt)
            const end = toDate(r.completedAt) || toDate(r.assigneeCompletedAt)
            return start && end ? Math.max(0, dayjs(end).diff(start, 'day')) : null
        })
        .filter((n): n is number => n != null)
    const avgTurnaround = turnaround.length ? Math.round(turnaround.reduce((a, b) => a + b, 0) / turnaround.length) : null

    // By intervention, most assigned first.
    // Counts, plus the distinct SMEs each intervention reached (and those for
    // whom it is completed), for the reach chart.
    const byTitle = new Map<string, { total: number; done: number; smes: Set<string>; doneSmes: Set<string> }>()
    inPeriod.forEach(r => {
        const key = titleOf(r)
        const cur = byTitle.get(key) || { total: 0, done: 0, smes: new Set<string>(), doneSmes: new Set<string>() }
        const sme = norm(r.participantId)
        cur.total += 1
        if (sme) cur.smes.add(sme)
        if (isDone(r)) {
            cur.done += 1
            if (sme) cur.doneSmes.add(sme)
        }
        byTitle.set(key, cur)
    })
    const titles = Array.from(byTitle.entries()).sort((a, b) => b[1].total - a[1].total)
    const top = [...titles].sort((a, b) => b[1].smes.size - a[1].smes.size).slice(0, 10)

    // By month, when the period spans more than one.
    const months: Dayjs[] = []
    for (let m = ctx.start.startOf('month'); !m.isAfter(ctx.end); m = m.add(1, 'month')) months.push(m)

    const tiles: ReportTile[] = [
        { label: 'Interventions', value: nf(inPeriod.length), note: 'In the period' },
        { label: 'Completed', value: nf(completed.length), note: `${pct(completed.length, inPeriod.length)}% of the period's` },
        { label: 'Still open', value: nf(open.length) },
        { label: 'Overdue', value: nf(overdue.length), note: overdue.length ? 'Open and past due, any period' : 'None past due' },
        { label: 'SMEs served', value: nf(smes.size), note: `${nf(reached.size)} reached` },
        ...(avgTurnaround != null ? [{ label: 'Average turnaround', value: `${avgTurnaround} days`, note: 'Assigned to completed' }] : [])
    ]

    const charts: ReportSection['charts'] = []
    if (top.length)
        charts.push({
            title: 'SMEs reached by intervention',
            type: 'stacked',
            labels: top.map(([t]) => t),
            series: [
                { name: 'Completed', values: top.map(([, v]) => v.doneSmes.size) },
                { name: 'Still open', values: top.map(([, v]) => v.smes.size - v.doneSmes.size) }
            ],
            caption: `Distinct SMEs each intervention reached in the period; an SME counts as completed once one of its assignments is done.${
                titles.length > top.length ? ` The ${top.length} with the widest reach of ${titles.length} interventions.` : ''
            }`
        })
    if (months.length > 1 && inPeriod.length)
        charts.push({
            title: 'Completed interventions by month',
            type: 'column',
            labels: months.map(m => m.format('MMM YYYY')),
            series: [{ name: 'Completed', values: months.map(m => completed.filter(r => dayjs(eventDate(r)!).isSame(m, 'month')).length) }]
        })

    const tables: ReportSection['tables'] = []
    if (titles.length)
        tables.push({
            title: 'Delivery by intervention',
            head: ['Intervention', 'SMEs', 'In period', 'Completed', 'Completion'],
            body: [
                ...titles.map(([t, v]) => [t, v.smes.size, v.total, v.done, `${pct(v.done, v.total)}%`]),
                ['Total', reached.size, inPeriod.length, completed.length, `${pct(completed.length, inPeriod.length)}%`]
            ],
            note: 'SMEs are distinct, so the total counts each SME once however many interventions it received.',
            totalRow: true
        })
    if (overdue.length)
        tables.push({
            title: 'Overdue interventions',
            head: ['SME', 'Intervention', 'Due', 'Days overdue'],
            body: overdue.slice(0, 15).map(({ r, due }) => [
                norm(r.beneficiaryName) || norm(r.participantName) || '—',
                titleOf(r),
                dayjs(due!).format('D MMM YYYY'),
                asOf.startOf('day').diff(dayjs(due!).startOf('day'), 'day')
            ]),
            note: overdue.length > 15 ? `The 15 longest overdue of ${overdue.length}.` : undefined
        })

    const highlights: string[] = []
    if (inPeriod.length)
        highlights.push(
            `${plural(completed.length, 'intervention')} completed of ${nf(inPeriod.length)} in the period (${pct(completed.length, inPeriod.length)}%), serving ${plural(smes.size, 'SME')}.`
        )
    // Departments that never deliver interventions (HR, finance, ...) say nothing here.
    else if (mine.length) highlights.push('No interventions fell in this period.')

    const issues: string[] = []
    const nextSteps: string[] = []
    if (overdue.length) {
        const oldest = overdue[0]
        issues.push(
            `${plural(overdue.length, 'intervention')} ${overdue.length === 1 ? 'is' : 'are'} overdue; the oldest, ${titleOf(oldest.r)} for ${norm(oldest.r.beneficiaryName) || 'an SME'}, was due ${dayjs(oldest.due!).format('D MMM YYYY')}.`
        )
        nextSteps.push(`Complete or reschedule the ${plural(overdue.length, 'overdue intervention')}, oldest first.`)
    }
    const lagging = titles.filter(([, v]) => v.total >= 5 && v.done / v.total < 0.5)
    lagging.slice(0, 2).forEach(([t, v]) =>
        issues.push(`${t}: ${nf(v.done)} of ${nf(v.total)} completed (${pct(v.done, v.total)}%).`)
    )

    return {
        section: {
            key: 'delivery',
            title: 'Intervention delivery',
            intro: `Interventions assigned to the department, counted in the month they were completed (or are due, when still open).`,
            tiles,
            charts,
            tables,
            empty: inPeriod.length || overdue.length ? undefined : 'No interventions were assigned to the department in this period.'
        },
        headline: tiles.slice(0, 2).concat(tiles[3]),
        highlights,
        issues,
        nextSteps,
        totals: { inPeriod: inPeriod.length, completed: completed.length, overdue: overdue.length, smes: smes.size },
        programIds: Array.from(new Set(inPeriod.map(r => norm(r.programId)).filter(Boolean)))
    }
}

// ---------------------------------------------------------------- evidence

export type EvidenceResult = { section: ReportSection; highlights: string[]; issues: string[]; nextSteps: string[] }

/** The department's MOVs from the engagement tracker (sent to M&E vs approved, by centre). */
export async function buildEvidence(ctx: ReportContext, delivered: number): Promise<EvidenceResult> {
    const t = await buildMovEngagementTracker({ programId: ctx.programId, start: ctx.start, end: ctx.end, comparison: 'previous' })
    const name = ctx.departmentName
    const own = t.byDepartment[name] || { received: 0, approved: 0 }
    const prev = t.comparison?.byDepartment[name]
    const byCentre = Object.entries(t.matrix[name] || {}).filter(([, c]) => c.received > 0)

    const tiles: ReportTile[] = [
        { label: 'MOVs sent', value: nf(own.received), note: 'Sent to M&E' },
        { label: 'MOVs approved', value: nf(own.approved), note: `${pct(own.approved, own.received)}% of sent` },
        { label: 'Awaiting approval', value: nf(Math.max(0, own.received - own.approved)) },
        ...(prev && t.comparison?.hasData
            ? [{ label: t.comparison.label, value: nf(prev.approved), note: 'Approved then' }]
            : [])
    ]

    const highlights: string[] = []
    const issues: string[] = []
    const nextSteps: string[] = []
    if (own.received) highlights.push(`${plural(own.approved, 'MOV')} approved of ${nf(own.received)} sent to M&E.`)
    const waiting = own.received - own.approved
    if (waiting > 0) {
        issues.push(`${plural(waiting, 'MOV')} sent to M&E but not yet approved.`)
        nextSteps.push(`Follow up the ${plural(waiting, 'MOV')} waiting on M&E approval.`)
    }
    if (delivered > 0 && own.received < delivered) {
        const missing = delivered - own.received
        issues.push(`${plural(missing, 'completed intervention')} ${missing === 1 ? 'has' : 'have'} no MOV sent to M&E yet.`)
        nextSteps.push(`Send MOVs to M&E for the ${plural(missing, 'completed intervention')} still without one.`)
    }

    return {
        section: {
            key: 'evidence',
            title: 'Evidence (MOVs)',
            intro: 'Means of verification in the MOV packs the department sent to M&E for the period, and how many M&E approved.',
            tiles,
            tables: byCentre.length
                ? [
                      {
                          title: 'By centre',
                          head: ['Centre', 'Sent', 'Approved', 'Approval'],
                          body: byCentre.map(([centre, c]) => [centre, c.received, c.approved, `${pct(c.approved, c.received)}%`])
                      }
                  ]
                : [],
            empty: own.received ? undefined : 'No MOV packs were sent to M&E for this period yet.'
        },
        highlights,
        issues,
        nextSteps
    }
}
