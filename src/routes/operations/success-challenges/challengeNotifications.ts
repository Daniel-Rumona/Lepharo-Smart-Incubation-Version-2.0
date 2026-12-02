import { collection, getDocs, query, where } from 'firebase/firestore'
import dayjs from 'dayjs'
import { db } from '@/firebase'
import { departmentHasRole, loadDepartmentRoles } from '@/services/departmentRoles'
import { sendNotification } from '@/utils/sendNotification'

// In-app messages for operational challenges:
// - M&E follows up with the department that logged a challenge, linking
//   straight to its check-in (the same link the daily reminder job uses).
// - When a department checks in, M&E is told the outcome.

const clean = (value: unknown) => String(value ?? '').trim()
const lower = (value: unknown) => clean(value).toLowerCase()
const isActiveUser = (user: any) => !['inactive', 'disabled', 'deleted'].includes(lower(user?.status))

const checkInLink = (challengeId: string) => `/success-challenges?challenge=${encodeURIComponent(challengeId)}&checkin=1`
const viewLink = (challengeId: string) => `/success-challenges?challenge=${encodeURIComponent(challengeId)}`

const dueLabel = (dueDate: any) => {
    const date = dueDate?.toDate?.() ? dayjs(dueDate.toDate()) : null
    return date ? date.format('D MMM YYYY') : null
}

export type ChallengeForNotice = {
    id: string
    title?: string
    dueDate?: any
    departmentId?: string | null
    departmentName?: string | null
    createdById?: string | null
}

/**
 * Who answers for a challenge: the person who logged it and the department's
 * managers ("operations" role). Matches the daily reminder job's recipients.
 */
export const challengeOwnerIds = async (challenge: ChallengeForNotice): Promise<string[]> => {
    const ids = new Set<string>()
    const creatorId = clean(challenge.createdById)
    if (creatorId) ids.add(creatorId)
    const departmentId = clean(challenge.departmentId)
    if (departmentId) {
        const snap = await getDocs(query(collection(db, 'users'), where('departmentId', '==', departmentId)))
        snap.docs.forEach(item => {
            const user = item.data()
            if (lower(user.role) === 'operations' && isActiveUser(user)) ids.add(item.id)
        })
    }
    return Array.from(ids)
}

/** Everyone in the M&E department (and its sub-departments). */
export const monitoringUserIds = async (): Promise<string[]> => {
    const { roles, departments } = await loadDepartmentRoles()
    const departmentIds = departments
        .map(item => item.id)
        .filter(id => departmentHasRole(id, 'monitoring', roles, departments))
        .slice(0, 30)
    if (!departmentIds.length) return []
    const snap = await getDocs(query(collection(db, 'users'), where('departmentId', 'in', departmentIds)))
    return snap.docs.filter(item => isActiveUser(item.data())).map(item => item.id)
}

/** M&E asks the department whether an open challenge has been mitigated. */
export const sendChallengeFollowUp = async (
    challenge: ChallengeForNotice,
    note: string,
    senderName: string
): Promise<number> => {
    const recipientIds = await challengeOwnerIds(challenge)
    if (!recipientIds.length) return 0
    const title = clean(challenge.title) || 'Operational challenge'
    const due = dueLabel(challenge.dueDate)
    const overdue = !!challenge.dueDate?.toDate?.() && dayjs(challenge.dueDate.toDate()).isBefore(dayjs(), 'day')
    const timing = !due ? '' : overdue ? ` is overdue (was due ${due})` : ` is due ${due}`
    const extra = clean(note) ? ` Note from ${senderName}: ${clean(note)}` : ''
    await sendNotification({
        type: 'challenge_follow_up',
        message: `M&E follow-up: "${title}"${timing}. Has it been mitigated? Please complete the check-in.${extra}`,
        recipientIds,
        challengeId: challenge.id,
        challengeTitle: title,
        link: checkInLink(challenge.id)
    })
    return recipientIds.length
}

export type CheckInSummary = {
    outcome: 'mitigated' | 'in_progress' | 'not_mitigated'
    status: string
    resolutionNote?: string | null
    reasonCategory?: string | null
    reason?: string | null
    supportNeeded?: string | null
    newDueDate?: any
}

const OUTCOME_TEXT: Record<CheckInSummary['outcome'], string> = {
    mitigated: 'Reported it mitigated',
    in_progress: 'Reported partial completion',
    not_mitigated: 'Reported it not yet mitigated'
}

const clip = (value: string, max = 160) => (value.length > max ? `${value.slice(0, max - 1)}…` : value)

/** Tells M&E that a department has checked in on a challenge, and what it said. */
export const notifyMonitoringOfCheckIn = async (
    challenge: ChallengeForNotice,
    checkIn: CheckInSummary,
    excludeUid?: string | null
) => {
    const recipientIds = (await monitoringUserIds()).filter(id => id !== excludeUid)
    if (!recipientIds.length) return
    const title = clean(challenge.title) || 'Operational challenge'
    const department = clean(challenge.departmentName) || 'A department'
    const details = [
        `${OUTCOME_TEXT[checkIn.outcome]}.`,
        checkIn.outcome === 'mitigated' && clean(checkIn.resolutionNote) ? `Resolution: ${clip(clean(checkIn.resolutionNote))}.` : '',
        checkIn.outcome !== 'mitigated' && clean(checkIn.reasonCategory) ? `Reason: ${clean(checkIn.reasonCategory)}${clean(checkIn.reason) ? ` – ${clip(clean(checkIn.reason))}` : ''}.` : '',
        checkIn.outcome !== 'mitigated' && dueLabel(checkIn.newDueDate) ? `New target date: ${dueLabel(checkIn.newDueDate)}.` : '',
        clean(checkIn.supportNeeded) ? `Support needed: ${clip(clean(checkIn.supportNeeded))}.` : ''
    ].filter(Boolean).join(' ')
    await sendNotification({
        type: 'challenge_check_in',
        message: `${department} has checked in on "${title}". New status: ${checkIn.status}. ${details}`,
        recipientIds,
        challengeId: challenge.id,
        challengeTitle: title,
        link: viewLink(challenge.id)
    })
}
