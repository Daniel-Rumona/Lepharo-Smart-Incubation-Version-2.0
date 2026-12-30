import { useEffect, useMemo, useState } from 'react'
import { App } from 'antd'
import {
    collection,
    getDocs,
    query,
    where,
    type DocumentData,
    type Query,
    type QueryDocumentSnapshot,
} from 'firebase/firestore'

import { db } from '@/firebase'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { useActiveProgramId } from '@/lib/useActiveProgramId'
import { canViewControlReportData } from '@/utils/reportVisibility'
import { useDepartmentRoles } from '@/services/departmentRoles'
import { isCurrentSme } from '@/lib/applicationPopulation'

import {
    buildRow,
    firstNonEmpty,
    getApplicationId,
    getBounceStatus as getBounceStatusFor,
    getCommunicationAttempts as getCommunicationAttemptsFor,
    getEmail,
    getInterventionParticipantId,
    getParticipantId,
    getReminderEmails as getReminderEmailsFor,
    getSMEChallenges as getSMEChallengesFor,
    isInternalQuantilytixEmail,
    normalizeLower,
    normalizeText,
    toDate,
} from './riskEngine'
import type { AnyDoc, BounceStatus, OperationalChallenge, ReminderEmailLog, SMERow } from './types'

type Docs = QueryDocumentSnapshot<DocumentData>[]

// Keep in sync with the SME reminder types tagged in functions/src (emailDevPlan.ts,
// workflowEmailFunctions.ts, emailCampaigns.ts, complianceExpiry.ts).
const REMINDER_EMAIL_TYPES = [
    'DEV_PLAN_SME_REMINDER',
    'INTERVENTION_REMINDER',
    'COMPLIANCE_REMINDER',
    'COMPLIANCE_EXPIRY_REMINDER',
]

// Firestore orders document ids by UTF-8 bytes, which is code point order.
function compareDocIds(a: string, b: string): number {
    const left = Array.from(a)
    const right = Array.from(b)
    for (let i = 0; i < left.length && i < right.length; i++) {
        const diff = left[i].codePointAt(0)! - right[i].codePointAt(0)!
        if (diff !== 0) return diff
    }
    return left.length - right.length
}

/**
 * The values a stored participantId can hold and still String()-match one of
 * these ids, as the communication lookups compare them: the id itself, and the
 * number for an id that is a plain number.
 */
function participantIdValues(ids: string[]): Array<string | number> {
    const values = new Set<string | number>()
    ids.forEach((id) => {
        values.add(id)
        const asNumber = Number(id)
        if (id.trim() !== '' && String(asNumber) === id) values.add(asNumber)
    })
    return Array.from(values)
}

/**
 * Runs one query per chunk of values in parallel and returns the matching docs
 * once each, in document id order: the order one query over the whole
 * collection returns them in.
 */
async function readChunked(
    values: Array<string | number>,
    chunkSize: number,
    queryFor: (chunk: Array<string | number>) => Query<DocumentData>
): Promise<Docs> {
    const chunks: Array<Array<string | number>> = []
    for (let i = 0; i < values.length; i += chunkSize) chunks.push(values.slice(i, i + chunkSize))
    const snaps = await Promise.all(chunks.map((chunk) => getDocs(queryFor(chunk))))
    const byId = new Map<string, QueryDocumentSnapshot<DocumentData>>()
    snaps.forEach((snap) => snap.docs.forEach((d) => byId.set(d.id, d)))
    return Array.from(byId.values()).sort((a, b) => compareDocIds(a.id, b.id))
}

/** Finds the participant a row is built with, as the rows below look it up. */
function participantFinder(participants: AnyDoc[]) {
    const byParticipantId = new Map<string, AnyDoc>()
    const byApplicationId = new Map<string, AnyDoc>()
    participants.forEach((participant) => {
        const participantId = getParticipantId(participant)
        const applicationId = getApplicationId(participant)
        if (participantId) byParticipantId.set(participantId, participant)
        if (applicationId) byApplicationId.set(applicationId, participant)
    })
    return (application: AnyDoc): AnyDoc | undefined =>
        byParticipantId.get(getParticipantId(application)) ||
        byApplicationId.get(getApplicationId(application) || '')
}

/**
 * The sessions each row's "last accessed" date is worked out from
 * (riskEngine.getSystemAccessInfo), without reading every userSessions doc
 * when that gives the same answer.
 *
 * users/{uid}.lastSeenAt is the latest activity of that login's sessions, kept
 * by functions/src/lastSeen.ts and filled for older sessions by
 * scripts/backfill-last-login.cjs (null there: no sessions). An SME linked to
 * its login (participants.uid or applications.uid) is matched on that uid
 * alone, so one stand-in session per linked login, carrying the stored date,
 * gives the same date as all of that login's sessions.
 *
 * Any other row (not linked, so matched by email too, which only the full
 * collection can reproduce; or its login's users doc has no lastSeenAt yet,
 * as before the backfill) reads the whole collection, as before, for every
 * row. Returns null when that is needed.
 */
function storedSessionsFor(applications: AnyDoc[], participants: AnyDoc[], smeUsers: AnyDoc[] | null): AnyDoc[] | null {
    if (!smeUsers) return null
    const usersById = new Map(smeUsers.map((smeUser) => [String(smeUser.id), smeUser]))
    const findParticipant = participantFinder(participants)
    const standIns = new Map<string, AnyDoc>()
    for (const application of applications) {
        if (normalizeLower(application.applicationStatus) !== 'accepted') continue
        const participant = findParticipant(application) ?? {}
        const linkedUid = normalizeText(firstNonEmpty(participant.uid, application.uid))
        const login = linkedUid ? usersById.get(linkedUid) : undefined
        if (!login || !Object.prototype.hasOwnProperty.call(login, 'lastSeenAt')) return null
        const seenAt = toDate(login.lastSeenAt)
        if (seenAt) standIns.set(linkedUid, { id: `stored:${linkedUid}`, uid: linkedUid, lastSeenAt: seenAt })
    }
    return Array.from(standIns.values())
}

/**
 * A narrowed read that is refused (rules or a missing index) falls back to the
 * full read so the register still loads -- and says so, because otherwise the
 * only symptom would be the page getting slow again.
 */
function fallBackTo(what: string, readAll: () => Promise<Docs>) {
    return (error: unknown) => {
        console.warn(`[Risk register] Narrowed ${what} read failed; reading all instead.`, error)
        return readAll()
    }
}

type RiskRegisterOptions = {
    /**
     * Operational challenges, reminder emails and bounces, used only by the
     * register's SME panels (getSMEChallenges, getCommunicationAttempts,
     * getReminderEmails, getBounceStatus). A screen that shows only the rows can
     * skip them. Default true.
     */
    includeCommunications?: boolean
}

export function useSMERiskRegisterData(programIdProp?: string, options: RiskRegisterOptions = {}) {
    const includeCommunications = options.includeCommunications !== false
    const { message } = App.useApp()
    const { user } = useFullIdentity()
    const { hasRole } = useDepartmentRoles()
    const { programId: activeProgramId, isAllPrograms } = useActiveProgramId()

    const resolvedProgramId =
        programIdProp !== undefined ? programIdProp : isAllPrograms ? undefined : activeProgramId

    const [loading, setLoading] = useState(true)
    const [participants, setParticipants] = useState<AnyDoc[]>([])
    const [applications, setApplications] = useState<AnyDoc[]>([])
    const [diagnosticPlans, setDiagnosticPlans] = useState<AnyDoc[]>([])
    const [assignments, setAssignments] = useState<AnyDoc[]>([])
    // Support an HOD closed, including services that were closed before any assignment existed.
    const [closures, setClosures] = useState<AnyDoc[]>([])
    const [riskSnapshots, setRiskSnapshots] = useState<Map<string, AnyDoc>>(new Map())
    const [smeUsers, setSmeUsers] = useState<AnyDoc[]>([])
    const [departments, setDepartments] = useState<AnyDoc[]>([])
    const [sessions, setSessions] = useState<AnyDoc[]>([])
    const [operationalChallenges, setOperationalChallenges] = useState<OperationalChallenge[]>([])
    const [reminderEmails, setReminderEmails] = useState<ReminderEmailLog[]>([])
    const [emailSuppressions, setEmailSuppressions] = useState<BounceStatus[]>([])
    // Programmes (their required uploads) and each accepted SME's uploads, so documents
    // count as they do on the Compliance page and in the digital twin.
    const [programs, setPrograms] = useState<AnyDoc[]>([])
    const [complianceUploads, setComplianceUploads] = useState<Map<string, AnyDoc[]>>(new Map())

    const currentDepartment = useMemo(() => {
        if (!user?.departmentId) return undefined
        return departments.find((dep) => String(dep.id) === String(user.departmentId))
    }, [departments, user?.departmentId])

    // Monitoring departments own the consolidated risk view in the same way as
    // the main department. Other departments remain limited to their services.
    const canViewAllDepartments =
        currentDepartment?.isMain === true ||
        currentDepartment?.isMonitoring === true ||
        hasRole(user?.departmentId, 'monitoring')
    const isDepartmentScopedView = !!user?.departmentId && !canViewAllDepartments
    const scopedDepartment = useMemo(() => {
        if (!isDepartmentScopedView || !user?.departmentId) return undefined

        const name = normalizeText(
            firstNonEmpty(
                currentDepartment?.name,
                currentDepartment?.title,
                currentDepartment?.displayName,
                user?.departmentName
            )
        )

        return {
            departmentId: String(user.departmentId),
            departmentName: name || String(user?.departmentName || 'My Department'),
        }
    }, [currentDepartment, isDepartmentScopedView, user?.departmentId, user?.departmentName])

    const departmentScopeLabel = scopedDepartment?.departmentName || 'My Department'
    const expectedDepartmentsLabel = isDepartmentScopedView
        ? 'Department Services'
        : 'DP Departments'
    const servicedDepartmentsLabel = isDepartmentScopedView
        ? 'Services Delivered'
        : 'Serviced Departments'
    const missingDepartmentsLabel = isDepartmentScopedView
        ? 'Needs My Follow-Up'
        : 'Departments Needing Follow-Up'

    useEffect(() => {
        setLoading(true)
        let cancelled = false

        const participantsRef = collection(db, 'participants')
        const participantsQuery = query(participantsRef)

        const applicationsRef = collection(db, 'applications')
        const applicationConstraints = [where('applicationStatus', '==', 'accepted')]
        if (resolvedProgramId)
            applicationConstraints.push(where('programId', '==', resolvedProgramId))
        const applicationsQuery = query(applicationsRef, ...applicationConstraints)

        const diagnosticPlansRef = collection(db, 'diagnosticPlans')
        const diagnosticPlansQuery = resolvedProgramId
            ? query(diagnosticPlansRef, where('programId', '==', resolvedProgramId))
            : query(diagnosticPlansRef)

        const assignmentsRef = collection(db, 'assignedInterventions')
        const assignmentConstraints = []
        if (resolvedProgramId)
            assignmentConstraints.push(where('programId', '==', resolvedProgramId))
        const assignmentsQuery = query(assignmentsRef, ...assignmentConstraints)

        const departmentsQuery = query(collection(db, 'departments'))

        const sessionsRef = collection(db, 'userSessions')

        const challengesRef = collection(db, 'operationalChallenges')

        const emailLogsRef = collection(db, 'emailLogs')
        const reminderEmailsQuery = query(emailLogsRef, where('type', 'in', REMINDER_EMAIL_TYPES))

        const emailSuppressionsRef = collection(db, 'emailSuppressions')

        // The communication records the SME panels look up, by participant id. With a
        // programme selected, only those of the programme's accepted SMEs (the only ids
        // the panels ask for) are fetched; if such a read is refused, the whole
        // collection is read as before. Without a programme, every record is read.
        const readAllChallenges = () => getDocs(challengesRef).then((snap) => snap.docs)
        const readAllReminderEmails = () => getDocs(reminderEmailsQuery).then((snap) => snap.docs)
        const readAllEmailSuppressions = () => getDocs(emailSuppressionsRef).then((snap) => snap.docs)
        const loadCommunications = (participantIds?: string[]): Promise<[Docs, Docs, Docs]> => {
            if (!includeCommunications) return Promise.resolve([[], [], []])
            if (!participantIds)
                return Promise.all([readAllChallenges(), readAllReminderEmails(), readAllEmailSuppressions()])
            const values = participantIdValues(participantIds)
            return Promise.all([
                readChunked(values, 30, (chunk) =>
                    query(challengesRef, where('smeIds', 'array-contains-any', chunk))
                ).catch(fallBackTo('operationalChallenges', readAllChallenges)),
                // 4 types x 7 ids keeps each query within Firestore's 30 disjunctions.
                readChunked(values, 7, (chunk) =>
                    query(emailLogsRef, where('type', 'in', REMINDER_EMAIL_TYPES), where('participantId', 'in', chunk))
                ).catch(fallBackTo('reminder emailLogs', readAllReminderEmails)),
                readChunked(values, 30, (chunk) =>
                    query(emailSuppressionsRef, where('participantId', 'in', chunk))
                ).catch(fallBackTo('emailSuppressions', readAllEmailSuppressions)),
            ])
        }

        const load = async () => {
            try {
                const [
                    participantsSnap,
                    applicationsSnap,
                    diagnosticPlansSnap,
                    assignmentsSnap,
                    departmentsSnap,
                    allCommunications,
                    closuresSnap,
                    snapshotsSnap,
                    smeUsersSnap,
                ] = await Promise.all([
                    getDocs(participantsQuery),
                    getDocs(applicationsQuery),
                    getDocs(diagnosticPlansQuery),
                    getDocs(assignmentsQuery),
                    getDocs(departmentsQuery),
                    resolvedProgramId ? Promise.resolve(null) : loadCommunications(),
                    // Optional: the register must still load if this collection is not readable yet.
                    getDocs(
                        resolvedProgramId
                            ? query(collection(db, 'interventionClosures'), where('programId', '==', resolvedProgramId))
                            : collection(db, 'interventionClosures')
                    ).catch(() => null),
                    // The nightly early-warning snapshots supply the signals this page doesn't
                    // load. Optional too: without them rows score from live data alone.
                    getDocs(
                        resolvedProgramId
                            ? query(collection(db, 'smeRiskSnapshots'), where('programId', '==', resolvedProgramId))
                            : collection(db, 'smeRiskSnapshots')
                    ).catch(() => null),
                    // SME logins, for the profile photo each SME sets (users/{uid}.photoURL)
                    // and the last activity the server keeps on them (lastSeenAt).
                    getDocs(query(collection(db, 'users'), where('role', '==', 'incubatee'))).catch(() => null),
                ])

                // Every login session ever is read only when some row cannot use the
                // stored last activity (see storedSessionsFor).
                const storedSessions = storedSessionsFor(
                    applicationsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
                    participantsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
                    smeUsersSnap ? smeUsersSnap.docs.map((d) => ({ ...d.data(), id: d.id })) : null
                )
                const sessionsRead: Promise<AnyDoc[]> = storedSessions
                    ? Promise.resolve(storedSessions)
                    : getDocs(sessionsRef).then((snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() })))

                // The participant ids the rows are built with (see `rows` below).
                const acceptedParticipantIds = Array.from(
                    new Set(
                        applicationsSnap.docs
                            .map((d) => ({ id: d.id, ...d.data() }) as AnyDoc)
                            .filter((app) => normalizeLower(app.applicationStatus) === 'accepted')
                            .map((app) => String(getParticipantId(app)))
                    )
                )
                // A role that cannot read programmes or uploads still gets the register,
                // with the legacy document reading for those SMEs.
                const [programsSnap, uploadsByApplication, communications, sessionDocs] = await Promise.all([
                    getDocs(collection(db, 'programs')).catch(() => null),
                    Promise.all(
                        applicationsSnap.docs
                            .filter((d) => normalizeLower(d.data()?.applicationStatus) === 'accepted' && isCurrentSme(d.data()))
                            .map(async (d) => {
                                const uploads = await getDocs(collection(db, 'applications', d.id, 'complianceDocuments'))
                                    .then((snap) => snap.docs.map((item) => ({ id: item.id, ...item.data() }) as AnyDoc))
                                    .catch(() => [] as AnyDoc[])
                                return [d.id, uploads] as const
                            })
                    ),
                    allCommunications ?? loadCommunications(acceptedParticipantIds),
                    sessionsRead,
                ])
                const [challengeDocs, reminderEmailDocs, emailSuppressionDocs] = communications

                if (cancelled) return

                setPrograms(programsSnap ? programsSnap.docs.map((d) => ({ id: d.id, ...d.data() })) : [])
                setComplianceUploads(new Map(uploadsByApplication))
                setParticipants(participantsSnap.docs.map((d) => ({ id: d.id, ...d.data() })))
                setApplications(applicationsSnap.docs.map((d) => ({ id: d.id, ...d.data() })))
                setDiagnosticPlans(diagnosticPlansSnap.docs.map((d) => ({ id: d.id, ...d.data() })))
                setAssignments(assignmentsSnap.docs.map((d) => ({ id: d.id, ...d.data() })))
                setClosures(
                    (closuresSnap?.docs ?? [])
                        .map((d) => ({ id: d.id, ...d.data() }) as AnyDoc)
                        .filter((item) => normalizeLower(item?.status) === 'closed')
                )
                setDepartments(departmentsSnap.docs.map((d) => ({ id: d.id, ...d.data() })))
                setRiskSnapshots(new Map((snapshotsSnap?.docs ?? []).map((d) => [d.id, d.data() as AnyDoc])))
                setSmeUsers((smeUsersSnap?.docs ?? []).map((d) => ({ id: d.id, ...d.data() })))
                setSessions(sessionDocs)
                setOperationalChallenges(
                    challengeDocs.map(
                        (d) => ({ id: d.id, ...d.data() } as OperationalChallenge)
                    )
                )
                setReminderEmails(
                    reminderEmailDocs.map((d) => {
                        const data = d.data() as AnyDoc
                        return {
                            id: d.id,
                            ...data,
                            createdAt: toDate(data.createdAt),
                        } as ReminderEmailLog
                    })
                )
                setEmailSuppressions(
                    emailSuppressionDocs.map((d) => {
                        const data = d.data() as AnyDoc
                        return {
                            ...data,
                            updatedAt: toDate(data.updatedAt),
                        } as BounceStatus
                    })
                )
            } catch (error) {
                console.error('Failed to load SME risk register data', error)
                if (!cancelled) message.error('Failed to load SME risk register data')
            } finally {
                if (!cancelled) setLoading(false)
            }
        }

        load()

        return () => {
            cancelled = true
        }
    }, [resolvedProgramId, includeCommunications])

    const rows = useMemo<SMERow[]>(() => {
        const findParticipant = participantFinder(participants)
        const diagnosticPlanByParticipantId = new Map<string, AnyDoc>()
        const assignmentsByParticipant = new Map<string, AnyDoc[]>()

        const departmentsById: Record<string, AnyDoc> = {}
        const programsById = new Map(programs.map((program) => [String(program.id), program]))

        departments.forEach((dep) => {
            departmentsById[String(dep.id)] = dep
        })

        diagnosticPlans.forEach((dp) => {
            const pid = normalizeText(dp?.participantId)
            if (pid) diagnosticPlanByParticipantId.set(pid, dp)
        })

        const closedByParticipant = new Map<string, Set<string>>()
        closures.forEach((closure) => {
            const pid = normalizeText(closure?.participantId)
            const ivId = normalizeText(closure?.interventionId)
            if (!pid || !ivId) return
            if (!closedByParticipant.has(pid)) closedByParticipant.set(pid, new Set())
            closedByParticipant.get(pid)!.add(ivId)
        })

        assignments.forEach((item) => {
            const pid = getInterventionParticipantId(item)
            if (!pid) return
            if (!assignmentsByParticipant.has(pid)) assignmentsByParticipant.set(pid, [])
            assignmentsByParticipant.get(pid)!.push(item)
        })

        // An SME's photo: its own login's profile photo (linked by participantId or uid,
        // never by email), else a logo or photo on the application or participant.
        const photoByParticipant = new Map<string, string>()
        const photoByUid = new Map<string, string>()
        smeUsers.forEach((smeUser) => {
            const photo = normalizeText(smeUser.photoURL || smeUser.photoUrl)
            if (!photo) return
            const uid = normalizeText(smeUser.uid) || String(smeUser.id)
            photoByUid.set(uid, photo)
            const pid = normalizeText(smeUser.participantId)
            if (pid) photoByParticipant.set(pid, photo)
        })
        const photoFor = (participantId: string, participant?: AnyDoc, application?: AnyDoc) =>
            photoByParticipant.get(participantId) ||
            photoByUid.get(normalizeText(participant?.uid)) ||
            [
                application?.photoURL, application?.logoUrl, application?.logoURL, application?.companyLogoUrl,
                participant?.photoURL, participant?.logoUrl
            ].map(normalizeText).find(Boolean) ||
            undefined

        const builtRows = applications
            // A current list: exited SMEs (smeExit.ts) are kept elsewhere, not risk-rated.
            .filter((app) => normalizeLower(app.applicationStatus) === 'accepted' && isCurrentSme(app))
            .map((application) => {
                const participantId = getParticipantId(application)
                const linkedParticipant = findParticipant(application)

                const email = getEmail(application) ?? getEmail(linkedParticipant)
                if (isInternalQuantilytixEmail(email) && !canViewControlReportData(user?.email))
                    return null

                const dp = diagnosticPlanByParticipantId.get(participantId)
                const relatedAssignments = assignmentsByParticipant.get(participantId) ?? []

                const row = buildRow({
                    participant: linkedParticipant ?? {},
                    application,
                    diagnosticPlan: dp,
                    assignments: relatedAssignments,
                    closedInterventionIds: closedByParticipant.get(participantId),
                    snapshot: riskSnapshots.get(participantId),
                    sessions,
                    departmentsById,
                    scopedDepartment,
                    program: programsById.get(normalizeText(application.programId)) ?? null,
                    complianceUploads: complianceUploads.get(application.id) ?? [],
                })
                return { ...row, photoUrl: photoFor(participantId, linkedParticipant, application) }
            })
            .filter(Boolean) as SMERow[]

        return builtRows.filter((row) => !scopedDepartment || row.expectedDepartmentsCount > 0)
    }, [
        participants,
        applications,
        diagnosticPlans,
        assignments,
        closures,
        riskSnapshots,
        smeUsers,
        departments,
        sessions,
        scopedDepartment,
        programs,
        complianceUploads,
    ])

    const getSMEChallenges = (participantId: string) =>
        getSMEChallengesFor(operationalChallenges, participantId, resolvedProgramId)

    const getCommunicationAttempts = (participantId: string) =>
        getCommunicationAttemptsFor(operationalChallenges, participantId, resolvedProgramId)

    const getReminderEmails = (participantId: string) =>
        getReminderEmailsFor(reminderEmails, participantId)

    const getBounceStatus = (participantId: string) =>
        getBounceStatusFor(emailSuppressions, participantId)

    return {
        loading,
        rows,
        departments,
        operationalChallenges,
        resolvedProgramId,
        isDepartmentScopedView,
        scopedDepartment,
        departmentScopeLabel,
        expectedDepartmentsLabel,
        servicedDepartmentsLabel,
        missingDepartmentsLabel,
        getSMEChallenges,
        getCommunicationAttempts,
        getReminderEmails,
        getBounceStatus,
    }
}
