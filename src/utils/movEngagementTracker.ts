// MOV engagement tracker for the M&E programme report: the department ×
// region breakdown, received vs approved, a period comparison, a month-by-month
// table and the MOV issues raised as queries.
//
//   received  = MOVs in consolidated packs submitted for the month (pack.month)
//   approved  = those whose POE M&E has validated (poeValidations / monitoringValidation)
//   region    = centre: a single-centre programme's assigned centre, or the MOV's own
//               centre for multi-centre programmes; the all-programmes report
//               combines each centre's programmes
//   issues    = workflowQueries raised on those packs, grouped by region and wording
//
// Departments are matched by id only: the MOV item's departmentId, else its
// assigned intervention's, else the department of the other MOVs in the same
// pack (a pack is one department's month). Names come from the departments
// collection.

import dayjs from 'dayjs'
import { collection, documentId, getDocs, query, where } from 'firebase/firestore'
import { db } from '@/firebase'

export type MovComparisonMode = 'previous' | 'lastYear' | 'none'

export type MovCounts = { received: number; approved: number }

export type MovIssueRow = {
    region: string
    issue: string
    count: number
    resolved: number
    ongoing: number
}

export type MovTrackerData = {
    scope: 'programme' | 'all'
    regionLabel: 'Region' | 'Centre'
    /** Programmes combined under each centre (centre name -> programme names). */
    regionPrograms?: Record<string, string[]>
    periodLabel: string
    months: string[] // YYYY-MM, in order
    departments: string[]
    regions: string[]
    /** matrix[department][region] */
    matrix: Record<string, Record<string, MovCounts>>
    byDepartment: Record<string, MovCounts>
    byRegion: Record<string, MovCounts>
    /** byMonth[department][YYYY-MM] (approved MOVs) */
    byMonth: Record<string, Record<string, number>>
    totals: MovCounts
    comparison: null | {
        mode: Exclude<MovComparisonMode, 'none'>
        label: string
        hasData: boolean
        byDepartment: Record<string, MovCounts>
        byRegion: Record<string, MovCounts>
        totals: MovCounts
    }
    issues: MovIssueRow[]
}

export type MovGapRow = { department: string; recorded: number; captured: number; sent: number; approved: number }

/**
 * Interventions each department recorded in the period, the MOVs it captured
 * (a MOV document on the intervention) and the MOVs it sent to M&E for review
 * in a pack: the report's main MOV table and the sentence that says plainly
 * where evidence is missing. `recorded` and `captured` map department name →
 * count (MonthlyReportData.interventionsByDepartment / movsCapturedByDepartment).
 */
export const movGap = (
    t: MovTrackerData,
    recorded: Array<{ department: string; count: number }> = [],
    captured: Array<{ department: string; count: number }> = []
) => {
    const recordedBy = new Map(recorded.map(r => [r.department, r.count]))
    const capturedBy = new Map(captured.map(r => [r.department, r.count]))
    const departments = Array.from(new Set([...recorded.map(r => r.department), ...t.departments]))
    const rows: MovGapRow[] = departments
        .map(department => ({
            department,
            recorded: recordedBy.get(department) || 0,
            captured: capturedBy.get(department) || 0,
            sent: t.byDepartment[department]?.received || 0,
            approved: t.byDepartment[department]?.approved || 0
        }))
        .filter(r => r.recorded || r.sent || r.captured)
        .sort((a, b) => b.recorded - b.sent - (a.recorded - a.sent) || b.recorded - a.recorded)
    const totals = rows.reduce(
        (acc, r) => ({
            recorded: acc.recorded + r.recorded,
            captured: acc.captured + r.captured,
            sent: acc.sent + r.sent,
            approved: acc.approved + r.approved
        }),
        { recorded: 0, captured: 0, sent: 0, approved: 0 }
    )
    const nf = (n: number) => n.toLocaleString('en-ZA')
    const share = totals.recorded ? Math.round((totals.sent / totals.recorded) * 100) : 0
    const silent = rows.filter(r => r.recorded > 0 && r.sent === 0)
    const short = rows.filter(r => r.sent > 0 && r.sent < r.recorded)
    const capturedNote = captured.length
        ? ` ${nf(totals.captured)} of them have a MOV captured${totals.captured > totals.sent ? `, so ${nf(totals.captured - totals.sent)} captured MOVs are still to be sent` : ''}.`
        : ''
    const statement = !totals.recorded
        ? ''
        : [
              `Departments recorded ${nf(totals.recorded)} interventions in ${t.periodLabel} but sent ${nf(totals.sent)} MOVs (${share}%) to M&E for review.${capturedNote}`,
              silent.length
                  ? `${silent.map(r => `${r.department} (${nf(r.recorded)} recorded)`).join(', ')} sent none.`
                  : '',
              short.length
                  ? `Others sent fewer MOVs than interventions recorded: ${short.map(r => `${r.department} ${nf(r.sent)} of ${nf(r.recorded)}`).join(', ')}.`
                  : ''
          ]
              .filter(Boolean)
              .join(' ')
    return { rows, totals, share, silent, statement }
}

/** One sentence explaining the centre split, for the report intros. */
export const movCentreNote = (t: MovTrackerData) => {
    if (t.scope === 'all') {
        const parts = t.regions
            .filter(r => t.regionPrograms?.[r]?.length)
            .map(r => `${r} (${t.regionPrograms![r].join(', ')})`)
        return parts.length ? `Each centre combines its programmes: ${parts.join('; ')}.` : 'MOVs are grouped by centre.'
    }
    if (t.regions.length <= 1) return t.regions[0] ? `All of this programme's MOVs come from ${t.regions[0]}.` : ''
    return 'Centres are where each MOV was delivered.'
}

/** Text for a period with no MOVs submitted yet (null when there are MOVs). */
export const movEmptyNote = (t: MovTrackerData) => {
    if (t.totals.received > 0) return null
    const c = t.comparison
    return (
        `No MOVs have been submitted to M&E for ${t.periodLabel} yet.` +
        (c?.hasData
            ? ` For comparison, ${c.label} had ${c.totals.received.toLocaleString('en-ZA')} sent and ${c.totals.approved.toLocaleString('en-ZA')} approved.`
            : '')
    )
}

const norm = (v: unknown) => String(v ?? '').trim()
const chunk = <T,>(items: T[], size: number) =>
    Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size))

const NO_DEPARTMENT = 'No department recorded'
const NO_CENTRE = 'No centre recorded'

export const monthsBetween = (start: dayjs.Dayjs, end: dayjs.Dayjs) => {
    const out: string[] = []
    for (let m = start.startOf('month'); !m.isAfter(end, 'month'); m = m.add(1, 'month')) out.push(m.format('YYYY-MM'))
    return out
}

const periodLabelOf = (months: string[]) => {
    if (!months.length) return ''
    const first = dayjs(`${months[0]}-01`)
    const last = dayjs(`${months[months.length - 1]}-01`)
    return months.length === 1 ? first.format('MMMM YYYY') : `${first.format('MMMM YYYY')} – ${last.format('MMMM YYYY')}`
}

export const comparisonMonths = (months: string[], mode: MovComparisonMode): string[] => {
    if (mode === 'none' || !months.length) return []
    const shift = mode === 'lastYear' ? 12 : months.length
    return months.map(m => dayjs(`${m}-01`).subtract(shift, 'month').format('YYYY-MM'))
}

const isValidated = (pack: any, item: any) =>
    norm(pack?.poeValidations?.[item?.id]?.status).toLowerCase() === 'validated' ||
    norm(item?.monitoringValidation?.status).toLowerCase() === 'validated' ||
    item?.monitoringApproved === true

const add = (target: Record<string, MovCounts>, key: string, approved: boolean) => {
    const row = (target[key] ||= { received: 0, approved: 0 })
    row.received += 1
    if (approved) row.approved += 1
}

type LoadedItem = { packId: string; month: string; department: string; region: string; approved: boolean }

export async function buildMovEngagementTracker(params: {
    programId?: string | null
    start: dayjs.Dayjs
    end: dayjs.Dayjs
    comparison?: MovComparisonMode
}): Promise<MovTrackerData> {
    const programId = norm(params.programId) || null
    const mode = params.comparison ?? 'previous'
    const months = monthsBetween(params.start, params.end)
    const compareMonths = comparisonMonths(months, mode)
    const wanted = new Set([...months, ...compareMonths])

    const [packSnap, depSnap, programSnap, branchSnap] = await Promise.all([
        getDocs(programId ? query(collection(db, 'consolidatedMOVs'), where('programId', '==', programId)) : collection(db, 'consolidatedMOVs')),
        getDocs(collection(db, 'departments')),
        getDocs(collection(db, 'programs')),
        getDocs(collection(db, 'branches')).catch(() => null)
    ])

    const depName = new Map(depSnap.docs.map(d => [d.id, norm((d.data() as any).name ?? (d.data() as any).title)]))
    const interventionsDeps = depSnap.docs.filter(d => (d.data() as any).interventionsDepartment).map(d => d.id)
    const programs = new Map(programSnap.docs.map(d => [d.id, d.data() as any]))
    const programName = new Map(programSnap.docs.map(d => [d.id, norm((d.data() as any).name) || d.id]))
    const branchName = new Map((branchSnap?.docs || []).map(d => [d.id, norm((d.data() as any).name) || d.id]))
    const branchIdByName = new Map(Array.from(branchName.entries()).map(([id, name]) => [name.toLowerCase(), id]))

    const packs = packSnap.docs
        .map(d => ({ id: d.id, ...(d.data() as any) }))
        .filter(p => !p.isDemo && wanted.has(norm(p.month)))

    // Department ids through the assigned intervention, for MOVs that carry none.
    const needAssigned = new Set<string>()
    packs.forEach(p => (p.interventions || []).forEach((i: any) => {
        if (!norm(i.departmentId) && norm(i.assignedInterventionId)) needAssigned.add(norm(i.assignedInterventionId))
    }))
    const assignedDept = new Map<string, string>()
    await Promise.all(
        chunk(Array.from(needAssigned), 30).map(async ids => {
            const snap = await getDocs(query(collection(db, 'assignedInterventions'), where(documentId(), 'in', ids)))
            snap.docs.forEach(d => assignedDept.set(d.id, norm((d.data() as any).departmentId)))
        })
    )

    // Centre of a MOV, by id. A single-centre programme's MOVs all belong to its
    // assigned centre (office labels on items are ignored). A multi-centre
    // programme uses the MOV's own centre, kept to the centres it supports.
    const regionOf = (pack: any, item: any) => {
        const program = programs.get(norm(pack.programId)) || {}
        const assignedId = norm(program.assignedBranch?.id)
        const assignedName = branchName.get(assignedId) || norm(program.assignedBranch?.name)
        if (!program.isMultiBranch && assignedName) return assignedName
        const itemId =
            norm(item?.branchId) ||
            branchIdByName.get(norm(item?.branchName).toLowerCase()) ||
            branchIdByName.get(norm(item?.officeAreaName).toLowerCase()) ||
            ''
        const supported: string[] = Array.isArray(program.supportedBranchIds) ? program.supportedBranchIds : []
        if (itemId && (!supported.length || supported.includes(itemId) || itemId === assignedId))
            return branchName.get(itemId) || NO_CENTRE
        return assignedName || NO_CENTRE
    }
    const regionPrograms: Record<string, Set<string>> = {}

    const items: LoadedItem[] = []
    for (const pack of packs) {
        const raw: any[] = Array.isArray(pack.interventions) ? pack.interventions : []
        const ids = raw.map(i => norm(i.departmentId) || assignedDept.get(norm(i.assignedInterventionId)) || '')
        // The pack's department, by id, from whichever of its MOVs resolve.
        const counts = new Map<string, number>()
        ids.filter(Boolean).forEach(id => counts.set(id, (counts.get(id) || 0) + 1))
        const packDept = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || ''
        raw.forEach((item, index) => {
            const id = ids[index] || packDept
            const region = regionOf(pack, item)
            if (months.includes(norm(pack.month)))
                (regionPrograms[region] ||= new Set()).add(programName.get(norm(pack.programId)) || 'Unknown programme')
            items.push({
                packId: pack.id,
                month: norm(pack.month),
                department: (id && depName.get(id)) || NO_DEPARTMENT,
                region,
                approved: isValidated(pack, item)
            })
        })
    }

    const current = items.filter(i => months.includes(i.month))
    const previous = items.filter(i => compareMonths.includes(i.month))

    const matrix: MovTrackerData['matrix'] = {}
    const byDepartment: Record<string, MovCounts> = {}
    const byRegion: Record<string, MovCounts> = {}
    const byMonth: MovTrackerData['byMonth'] = {}
    const totals: MovCounts = { received: 0, approved: 0 }
    current.forEach(i => {
        add((matrix[i.department] ||= {}), i.region, i.approved)
        add(byDepartment, i.department, i.approved)
        add(byRegion, i.region, i.approved)
        totals.received += 1
        if (i.approved) {
            totals.approved += 1
            const row = (byMonth[i.department] ||= {})
            row[i.month] = (row[i.month] || 0) + 1
        }
    })

    const prevDept: Record<string, MovCounts> = {}
    const prevRegion: Record<string, MovCounts> = {}
    const prevTotals: MovCounts = { received: 0, approved: 0 }
    previous.forEach(i => {
        add(prevDept, i.department, i.approved)
        add(prevRegion, i.region, i.approved)
        prevTotals.received += 1
        if (i.approved) prevTotals.approved += 1
    })

    // Every interventions department appears (zeros included), busiest first.
    const departmentNames = new Set<string>([
        ...interventionsDeps.map(id => depName.get(id) || '').filter(Boolean),
        ...Object.keys(byDepartment),
        ...Object.keys(prevDept)
    ])
    const departments = Array.from(departmentNames).sort(
        (a, b) =>
            (byDepartment[b]?.approved || 0) - (byDepartment[a]?.approved || 0) ||
            (byDepartment[b]?.received || 0) - (byDepartment[a]?.received || 0) ||
            a.localeCompare(b)
    )
    const regions = Array.from(new Set([...Object.keys(byRegion), ...Object.keys(prevRegion)])).sort(
        (a, b) => (byRegion[b]?.received || 0) - (byRegion[a]?.received || 0) || a.localeCompare(b)
    )

    // Issues: queries raised on the period's packs, grouped by region and wording.
    const packRegion = new Map<string, string>()
    current.forEach(i => { if (!packRegion.has(i.packId)) packRegion.set(i.packId, i.region) })
    const packIds = Array.from(new Set(current.map(i => i.packId)))
    const queryDocs: any[] = []
    await Promise.all(
        chunk(packIds, 30).map(async ids => {
            const snap = await getDocs(query(collection(db, 'workflowQueries'), where('context.consolidatedMovId', 'in', ids)))
            snap.docs.forEach(d => queryDocs.push({ id: d.id, ...(d.data() as any) }))
        })
    )
    const issueMap = new Map<string, MovIssueRow>()
    queryDocs.forEach(q => {
        const status = norm(q.status).toLowerCase()
        if (status === 'cancelled') return
        const region = packRegion.get(norm(q.context?.consolidatedMovId)) || 'Unknown'
        const issue = norm(q.message).replace(/\s+/g, ' ') || 'No details given'
        const key = `${region}\u0000${issue.toLowerCase()}`
        const row = issueMap.get(key) || { region, issue, count: 0, resolved: 0, ongoing: 0 }
        row.count += 1
        if (status === 'resolved') row.resolved += 1
        else row.ongoing += 1
        issueMap.set(key, row)
    })
    const issues = Array.from(issueMap.values()).sort(
        (a, b) => (byRegion[b.region]?.received || 0) - (byRegion[a.region]?.received || 0) || a.region.localeCompare(b.region) || b.count - a.count
    )

    return {
        scope: programId ? 'programme' : 'all',
        regionLabel: 'Centre',
        regionPrograms: Object.fromEntries(
            Object.entries(regionPrograms).map(([centre, names]) => [centre, Array.from(names).sort()])
        ),
        periodLabel: periodLabelOf(months),
        months,
        departments,
        regions,
        matrix,
        byDepartment,
        byRegion,
        byMonth,
        totals,
        comparison:
            mode === 'none'
                ? null
                : {
                    mode,
                    label: periodLabelOf(compareMonths),
                    hasData: previous.length > 0,
                    byDepartment: prevDept,
                    byRegion: prevRegion,
                    totals: prevTotals
                },
        issues
    }
}
