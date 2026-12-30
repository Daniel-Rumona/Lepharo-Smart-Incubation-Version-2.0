// How assignments are counted: which records are the same assignment, which of
// them wins, and which lifecycle bucket it falls in. Shared by the web app
// (re-exported from src/services/assignedInterventionService.ts) and the Cloud
// Functions (the programme summary), so a dashboard tile and the saved summary
// count the same records the same way. Imports only ./lifecycle, which is itself
// import-free, so both builds can compile it.
import { resolveAssignmentLifecycle } from './lifecycle'

const clean = (value: unknown) => String(value ?? '').trim()

/** The lifecycle bucket dashboards count by. */
export function getAssignedInterventionLifecycle(data: Record<string, any>) {
    const lifecycle = resolveAssignmentLifecycle(data)
    if (lifecycle.key === 'completed') return 'completed' as const
    if (lifecycle.key === 'cancelled') return 'cancelled' as const
    if (lifecycle.key === 'needs-reassignment') return 'needs-reassignment' as const
    if (lifecycle.isDeclined) return 'declined' as const
    return 'in-progress' as const
}

export type AssignedInterventionBucket = ReturnType<typeof getAssignedInterventionLifecycle>

/** A Firestore Timestamp (web or admin SDK), Date, ISO string or millis as a Date, else null. */
export function toDateValue(value: any): Date | null {
    if (!value) return null
    const date =
        typeof value?.toDate === 'function'
            ? value.toDate()
            : value instanceof Date
                ? value
                : typeof value === 'string' || typeof value === 'number'
                    ? new Date(value)
                    : typeof value?.seconds === 'number'
                        ? new Date(value.seconds * 1000)
                        : null
    return date && !Number.isNaN(date.getTime()) ? date : null
}

// South Africa has no daylight saving, so a fixed offset is exact. Counting in
// SAST, not the machine's zone, keeps a server (UTC) and a browser in South Africa
// on the same month for something done just after midnight on the 1st.
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000

/** "YYYY-MM" of a date in South African time, or '' when there is no date. */
export function monthKeyOf(value: any): string {
    const date = toDateValue(value)
    if (!date) return ''
    const sast = new Date(date.getTime() + SAST_OFFSET_MS)
    return `${sast.getUTCFullYear()}-${String(sast.getUTCMonth() + 1).padStart(2, '0')}`
}

export function assignedInterventionIdentityKey(data: Record<string, any>) {
    const participantId = clean(data.participantId)
    const interventionId = clean(data.interventionId)
    if (!participantId || !interventionId) return ''
    const subInterventionId = clean(data.subInterventionId) || 'nosub'
    const cycleKey = clean(data.cycleKey) || monthKeyOf(data.createdAt) || 'missing-cycle'
    return [participantId, interventionId, subInterventionId, cycleKey].join('|')
}

const millisOf = (value: any) => toDateValue(value)?.getTime() || 0

function assignmentRank(data: Record<string, any>) {
    const lifecycleRank = {
        completed: 5,
        'in-progress': 4,
        declined: 2,
        'needs-reassignment': 1,
        cancelled: 0
    }[getAssignedInterventionLifecycle(data)]
    const timestamp = millisOf(data.updatedAt) || millisOf(data.createdAt)
    return lifecycleRank * 10 ** 15 + timestamp
}

/** One record per assignment: duplicates of the same SME, intervention, sub-intervention and cycle keep the furthest along. */
export function dedupeAssignedInterventionViews<T extends Record<string, any>>(rows: T[]): T[] {
    const byIdentity = new Map<string, T>()
    const withoutIdentity: T[] = []
    for (const row of rows) {
        const key = assignedInterventionIdentityKey(row)
        if (!key) {
            withoutIdentity.push(row)
            continue
        }
        const current = byIdentity.get(key)
        if (!current || assignmentRank(row) > assignmentRank(current)) byIdentity.set(key, row)
    }
    return [...byIdentity.values(), ...withoutIdentity]
}

/** The date an assignment counts in a reporting period by, as the dashboards do. */
export function assignmentPeriodDate(data: Record<string, any>): Date | null {
    return (
        toDateValue(data.assignedAtResolved) ||
        toDateValue(data.assignedAt) ||
        toDateValue(data.createdAt) ||
        toDateValue(data.startDate)
    )
}
