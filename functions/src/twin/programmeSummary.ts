// Programme summary: one record per programme (and one for all programmes) that
// says, in numbers, where the programme stands. Built from the same records the
// dashboards read and counted with the same rules (./assignmentCounting,
// ./lifecycle) and from the SMEs' saved digital twins (./rules), so a screen, a
// report, a funder view or a WhatsApp summary can read one document instead of
// downloading and adding up whole collections.
//
//   programmeSummaries/{programId}   one programme
//   programmeSummaries/all           every programme together
//
// Pure: no Firebase imports, so the Cloud Functions build it and the web app
// shares its types and period helpers (via the @twin alias).
import type { DigitalTwinRecord } from './rules'
import {
    assignmentPeriodDate,
    dedupeAssignedInterventionViews,
    getAssignedInterventionLifecycle,
    monthKeyOf
} from './assignmentCounting'

export const PROGRAMME_SUMMARY_SCHEMA_VERSION = 1
export const PROGRAMME_SUMMARIES_COLLECTION = 'programmeSummaries'
/** Document id of the summary across every programme. */
export const ALL_PROGRAMMES_SUMMARY_ID = 'all'

type AnyDoc = Record<string, any>

export type LifecycleCounts = {
    /** Every assignment counted (after duplicates are removed). */
    assigned: number
    inProgress: number
    completed: number
    declined: number
    cancelled: number
    needsReassignment: number
}

export type DepartmentSummary = LifecycleCounts & {
    name: string
    /** Required interventions on accepted applications that name this department. */
    required: number
    /** Counts by the month each assignment was made ("YYYY-MM", South African time). */
    byMonth: Record<string, LifecycleCounts>
}

export type PackCounts = {
    /** Every monthly MOV pack. */
    total: number
    /** Not yet submitted by the HOD. */
    draft: number
    /** Submitted, waiting for the centre coordinator. */
    withCc: number
    /** Confirmed by the CC, waiting for M&E. */
    withMe: number
    /** Validated by M&E. */
    verified: number
}

export type RiskLevelKey = 'Low' | 'Medium' | 'High' | 'Critical'
export type GrowthBandKey = 'Starting' | 'Building momentum' | 'On track' | 'Growth ready'

export type ProgrammeSummary = {
    schemaVersion: number
    programId: string
    programName: string
    /** When the numbers were counted (ISO). Month keys are South African time. */
    calculatedAt: string
    smes: {
        /** Accepted applications (one SME in one programme). */
        accepted: number
        /** Of those, how many have a saved digital twin (the source of the SME figures below). */
        withTwin: number
        byGroup: Record<'A' | 'B' | 'C' | 'Graduated', number>
        needsAttention: Record<RiskLevelKey, number>
        growth: { average: number | null; byBand: Record<GrowthBandKey, number> }
        /** The SMEs most in need of attention, highest score first (at most 10, never Low). */
        topNeedsAttention: Array<{
            participantId: string
            applicationId: string
            smeName: string
            score: number
            level: RiskLevelKey
            reason: string
        }>
    }
    interventions: {
        /** Required interventions on accepted applications (the programme-wide obligation). */
        required: number
        totals: LifecycleCounts
        /** Open past their due date, and waiting on the SME (from the twins). */
        overdue: number
        waitingOnSme: number
        byMonth: Record<string, LifecycleCounts>
        byDepartment: Record<string, DepartmentSummary>
        /**
         * The director dashboard's figures, with its rules (src/routes/directors/directorDashboard.tsx):
         * every assignment record (duplicates included), progress = progress.percentage ??
         * progressPercentage clamped to 0-100; past due = a due date before calculatedAt and
         * not completed/cancelled (status) nor confirmed (completionStatus || assigneeCompletionStatus).
         */
        progress: { sum: number; count: number }
        /** Past-due records by departmentId ("unknown" when missing). */
        pastDueByDepartment: Record<string, number>
    }
    /** MOV documents (from the twins). */
    evidence: { total: number; approved: number; awaitingSme: number; awaitingHod: number; draft: number }
    movPacks: PackCounts & {
        /** By the pack's month ("YYYY-MM"). */
        byMonth: Record<string, PackCounts>
        byDepartment: Record<string, PackCounts & { name: string }>
    }
    /** Compliance documents across the SMEs (from the twins). */
    compliance: {
        total: number
        covered: number
        expiringSoon: number
        pending: number
        missing: number
        expired: number
        queried: number
        rejected: number
    }
    plans: { smesWithPlan: number; finalConfirmed: number }
    business: {
        /** Sum of each SME's latest monthly revenue (ZAR) and how many SMEs it covers. */
        latestMonthlyRevenue: number
        smesWithRevenue: number
        jobsSustained: number
        jobsCreatedLast12Months: number
    }
}

export type ProgrammeSummaryInput = {
    now: Date
    programs: AnyDoc[]
    departments: AnyDoc[]
    /** Accepted applications only. */
    applications: AnyDoc[]
    assignments: AnyDoc[]
    /** consolidatedMOVs (monthly packs). */
    packs: AnyDoc[]
    /** The current saved twin records (digitalTwins/{id}). */
    twins: Array<Partial<DigitalTwinRecord> & AnyDoc>
}

const clean = (value: unknown) => String(value ?? '').trim()
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

const emptyLifecycle = (): LifecycleCounts => ({
    assigned: 0,
    inProgress: 0,
    completed: 0,
    declined: 0,
    cancelled: 0,
    needsReassignment: 0
})

const emptyPacks = (): PackCounts => ({ total: 0, draft: 0, withCc: 0, withMe: 0, verified: 0 })

function addLifecycle(target: LifecycleCounts, bucket: ReturnType<typeof getAssignedInterventionLifecycle>) {
    target.assigned += 1
    if (bucket === 'completed') target.completed += 1
    else if (bucket === 'in-progress') target.inProgress += 1
    else if (bucket === 'declined') target.declined += 1
    else if (bucket === 'cancelled') target.cancelled += 1
    else if (bucket === 'needs-reassignment') target.needsReassignment += 1
}

/** Same stages as the MOV workspace (src/routes/operations/movs/movData.ts packStage). */
export function packStageOf(pack: AnyDoc): keyof Omit<PackCounts, 'total'> {
    const steps = (Array.isArray(pack?.approvals) ? pack.approvals : []).map((approval: AnyDoc) =>
        clean(approval?.step).toLowerCase()
    )
    if (steps.includes('validation')) return 'verified'
    if (steps.includes('final_confirmation')) return 'withMe'
    if (steps.includes('hod_submission')) return 'withCc'
    return 'draft'
}

function addPack(target: PackCounts, stage: keyof Omit<PackCounts, 'total'>) {
    target.total += 1
    target[stage] += 1
}

const programNameOf = (program: AnyDoc | undefined) =>
    clean(program?.name || program?.title || program?.programName || program?.code)

const departmentNameOf = (department: AnyDoc | undefined) =>
    clean(department?.name || department?.departmentName || department?.title)

const packDepartmentId = (pack: AnyDoc) =>
    clean(
        pack?.departmentId ||
        (Array.isArray(pack?.interventions) ? pack.interventions.find((item: AnyDoc) => item?.departmentId)?.departmentId : '') ||
        pack?.department
    )

const requiredDepartmentId = (entry: AnyDoc) =>
    clean(entry?.departmentId || entry?.department?.id || (typeof entry?.department === 'string' ? entry.department : ''))

const RISK_LEVELS: RiskLevelKey[] = ['Low', 'Medium', 'High', 'Critical']
const GROWTH_BANDS: GrowthBandKey[] = ['Starting', 'Building momentum', 'On track', 'Growth ready']

function emptySummary(programId: string, programName: string, now: Date): ProgrammeSummary {
    return {
        schemaVersion: PROGRAMME_SUMMARY_SCHEMA_VERSION,
        programId,
        programName,
        calculatedAt: now.toISOString(),
        smes: {
            accepted: 0,
            withTwin: 0,
            byGroup: { A: 0, B: 0, C: 0, Graduated: 0 },
            needsAttention: { Low: 0, Medium: 0, High: 0, Critical: 0 },
            growth: { average: null, byBand: { Starting: 0, 'Building momentum': 0, 'On track': 0, 'Growth ready': 0 } },
            topNeedsAttention: []
        },
        interventions: {
            required: 0,
            totals: emptyLifecycle(),
            overdue: 0,
            waitingOnSme: 0,
            byMonth: {},
            byDepartment: {},
            progress: { sum: 0, count: 0 },
            pastDueByDepartment: {}
        },
        evidence: { total: 0, approved: 0, awaitingSme: 0, awaitingHod: 0, draft: 0 },
        movPacks: { ...emptyPacks(), byMonth: {}, byDepartment: {} },
        compliance: { total: 0, covered: 0, expiringSoon: 0, pending: 0, missing: 0, expired: 0, queried: 0, rejected: 0 },
        plans: { smesWithPlan: 0, finalConfirmed: 0 },
        business: { latestMonthlyRevenue: 0, smesWithRevenue: 0, jobsSustained: 0, jobsCreatedLast12Months: 0 }
    }
}

/**
 * One summary per programme that has any accepted SME, assignment or pack, plus
 * the all-programmes summary (id "all"), which also counts records with no programme.
 */
export function buildProgrammeSummaries(input: ProgrammeSummaryInput): ProgrammeSummary[] {
    const { now } = input
    const programsById = new Map(input.programs.map(program => [clean(program.id), program]))
    const departmentsById = new Map(input.departments.map(department => [clean(department.id), department]))
    const summaries = new Map<string, ProgrammeSummary>()
    const growthTotals = new Map<string, { sum: number; count: number }>()

    const summaryFor = (programId: string) => {
        let summary = summaries.get(programId)
        if (!summary) {
            const name = programId === ALL_PROGRAMMES_SUMMARY_ID ? 'All programmes' : programNameOf(programsById.get(programId)) || programId
            summary = emptySummary(programId, name, now)
            summaries.set(programId, summary)
        }
        return summary
    }
    // Every record counts towards its programme and towards "all".
    const targetsFor = (programId: unknown) => {
        const id = clean(programId)
        return id && id !== ALL_PROGRAMMES_SUMMARY_ID
            ? [summaryFor(id), summaryFor(ALL_PROGRAMMES_SUMMARY_ID)]
            : [summaryFor(ALL_PROGRAMMES_SUMMARY_ID)]
    }
    const departmentFor = (summary: ProgrammeSummary, departmentId: string) => {
        const key = departmentId || 'unassigned'
        let department = summary.interventions.byDepartment[key]
        if (!department) {
            department = {
                ...emptyLifecycle(),
                name: departmentNameOf(departmentsById.get(departmentId)) || departmentId || 'Unassigned',
                required: 0,
                byMonth: {}
            }
            summary.interventions.byDepartment[key] = department
        }
        return department
    }

    // Accepted applications: SME counts and the required interventions.
    input.applications.forEach(application => {
        const required = Array.isArray(application?.interventions?.required) ? application.interventions.required : []
        targetsFor(application.programId).forEach(summary => {
            summary.smes.accepted += 1
            summary.interventions.required += required.length
            required.forEach((entry: AnyDoc) => {
                departmentFor(summary, requiredDepartmentId(entry)).required += 1
            })
        })
    })

    // Assignments: one per assignment (duplicates removed), counted by lifecycle,
    // department and the month it was assigned, exactly as the dashboards count.
    dedupeAssignedInterventionViews(input.assignments).forEach(assignment => {
        const bucket = getAssignedInterventionLifecycle(assignment)
        const month = monthKeyOf(assignmentPeriodDate(assignment))
        const departmentId = clean(assignment.departmentId)
        targetsFor(assignment.programId).forEach(summary => {
            addLifecycle(summary.interventions.totals, bucket)
            const department = departmentFor(summary, departmentId)
            addLifecycle(department, bucket)
            if (month) {
                addLifecycle((summary.interventions.byMonth[month] ??= emptyLifecycle()), bucket)
                addLifecycle((department.byMonth[month] ??= emptyLifecycle()), bucket)
            }
        })
    })

    // The director dashboard's progress and past-due figures: every record, its rules
    // (including its tsToDate: Timestamp, Date, or anything new Date() parses).
    const directorDate = (value: any): Date | null => {
        if (!value) return null
        if (typeof value?.toDate === 'function') return value.toDate()
        if (value instanceof Date) return value
        const parsed = new Date(value)
        return Number.isNaN(parsed.getTime()) ? null : parsed
    }
    input.assignments.forEach(assignment => {
        const raw = Number(assignment?.progress?.percentage ?? assignment?.progressPercentage ?? 0)
        const progress = Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : 0
        const dueDate = directorDate(assignment.dueDate)
        const status = clean(assignment.status).toLowerCase()
        const completionStatus = clean(assignment.completionStatus || assignment.assigneeCompletionStatus).toLowerCase()
        const isComplete = status === 'completed' || status === 'cancelled' || completionStatus === 'confirmed'
        const pastDue = Boolean(dueDate && dueDate < now && !isComplete)
        const departmentKey = String(assignment.departmentId || 'unknown')
        targetsFor(assignment.programId).forEach(summary => {
            summary.interventions.progress.sum += progress
            summary.interventions.progress.count += 1
            if (pastDue) {
                summary.interventions.pastDueByDepartment[departmentKey] =
                    (summary.interventions.pastDueByDepartment[departmentKey] || 0) + 1
            }
        })
    })

    // Monthly MOV packs by stage.
    input.packs.forEach(pack => {
        const stage = packStageOf(pack)
        const month = clean(pack.month)
        const departmentId = packDepartmentId(pack)
        targetsFor(pack.programId).forEach(summary => {
            addPack(summary.movPacks, stage)
            if (month) addPack((summary.movPacks.byMonth[month] ??= emptyPacks()), stage)
            const key = departmentId || 'unassigned'
            const department = (summary.movPacks.byDepartment[key] ??= {
                ...emptyPacks(),
                name: departmentNameOf(departmentsById.get(departmentId)) || departmentId || 'Unassigned'
            })
            addPack(department, stage)
        })
    })

    // SME figures from the saved twins.
    const candidates = new Map<string, ProgrammeSummary['smes']['topNeedsAttention']>()
    input.twins.forEach(twin => {
        targetsFor(twin.programId).forEach(summary => {
            const smes = summary.smes
            smes.withTwin += 1
            const group = (twin.profile?.group || 'A') as keyof typeof smes.byGroup
            if (group in smes.byGroup) smes.byGroup[group] += 1

            const level = twin.needsAttention?.level as RiskLevelKey | undefined
            if (level && RISK_LEVELS.includes(level)) smes.needsAttention[level] += 1
            if (level && level !== 'Low') {
                const reasons = [...(twin.needsAttention?.reasons || [])].sort((a, b) => num(b?.delta) - num(a?.delta))
                const list = candidates.get(summary.programId) || []
                list.push({
                    participantId: clean(twin.participantId),
                    applicationId: clean(twin.applicationId),
                    smeName: clean(twin.smeName),
                    score: num(twin.needsAttention?.score),
                    level,
                    reason: clean(reasons[0]?.label)
                })
                candidates.set(summary.programId, list)
            }

            const band = twin.growth?.band as GrowthBandKey | undefined
            if (band && GROWTH_BANDS.includes(band)) smes.growth.byBand[band] += 1
            if (typeof twin.growth?.total === 'number') {
                const totals = growthTotals.get(summary.programId) || { sum: 0, count: 0 }
                totals.sum += twin.growth.total
                totals.count += 1
                growthTotals.set(summary.programId, totals)
            }

            summary.interventions.overdue += num(twin.delivery?.overdue)
            summary.interventions.waitingOnSme += num(twin.delivery?.waitingOnSme)

            const evidence = twin.evidence || ({} as AnyDoc)
            summary.evidence.total += num(evidence.total)
            summary.evidence.approved += num(evidence.approved)
            summary.evidence.awaitingSme += num(evidence.awaitingSme)
            summary.evidence.awaitingHod += num(evidence.awaitingHod)
            summary.evidence.draft += num(evidence.draft)

            const compliance = twin.compliance || ({} as AnyDoc)
            ;(Object.keys(summary.compliance) as Array<keyof ProgrammeSummary['compliance']>).forEach(key => {
                summary.compliance[key] += num(compliance[key])
            })

            if (num(twin.plan?.departments) > 0) summary.plans.smesWithPlan += 1
            if (twin.plan?.finalConfirmed === true) summary.plans.finalConfirmed += 1

            const revenue = twin.business?.revenue
            if (revenue && typeof revenue.monthly === 'number') {
                summary.business.latestMonthlyRevenue += revenue.monthly
                summary.business.smesWithRevenue += 1
            }
            summary.business.jobsSustained += num(twin.business?.jobsSustained)
            summary.business.jobsCreatedLast12Months += num(twin.business?.jobsCreatedLast12Months)
        })
    })

    summaries.forEach((summary, programId) => {
        const totals = growthTotals.get(programId)
        summary.smes.growth.average = totals && totals.count ? Math.round(totals.sum / totals.count) : null
        summary.smes.topNeedsAttention = (candidates.get(programId) || [])
            .sort((a, b) => b.score - a.score || a.smeName.localeCompare(b.smeName))
            .slice(0, 10)
    })

    return Array.from(summaries.values())
}

// ---- period helpers (used by screens reading a summary) ----------------------------

/** Month keys from `fromMonth` to `toMonth` inclusive ("YYYY-MM"). */
export function monthKeysBetween(fromMonth: string, toMonth: string): string[] {
    const [fromYear, fromIndex] = fromMonth.split('-').map(Number)
    const [toYear, toIndex] = toMonth.split('-').map(Number)
    if (!fromYear || !fromIndex || !toYear || !toIndex) return []
    const keys: string[] = []
    for (let year = fromYear, month = fromIndex; year < toYear || (year === toYear && month <= toIndex); ) {
        keys.push(`${year}-${String(month).padStart(2, '0')}`)
        month += 1
        if (month > 12) {
            month = 1
            year += 1
        }
        if (keys.length > 600) break
    }
    return keys
}

/** Adds the month buckets in [fromMonth, toMonth]; with no range, adds every month. */
export function sumMonths<T extends Record<string, number>>(
    byMonth: Record<string, T>,
    empty: () => T,
    range?: { fromMonth: string; toMonth: string } | null
): T {
    const keys = range ? monthKeysBetween(range.fromMonth, range.toMonth) : Object.keys(byMonth)
    const total = empty()
    keys.forEach(key => {
        const bucket = byMonth[key]
        if (!bucket) return
        ;(Object.keys(total) as Array<keyof T>).forEach(field => {
            total[field] = ((total[field] as number) + (bucket[field] || 0)) as T[keyof T]
        })
    })
    return total
}

export const emptyLifecycleCounts = emptyLifecycle
export const emptyPackCounts = emptyPacks
