import { incubationState, latestSmeActivity, normalizeSmeStatus } from '@/lib/smeIncubation'
import { applicationProgramId, isAcceptedApplication } from '@/lib/applicationPopulation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dayjs from 'dayjs'
import type { DashboardDateRange } from '@/lib/useDashboardDateRange'
import { buildPerformanceMonths, summarizePerformanceMonths } from './performanceMetrics'
import { message } from 'antd'
import { collection, getDocs, query, where, doc, getDoc, documentId } from 'firebase/firestore'
import { db } from '@/firebase'
import { isQuantilytixDomain } from '@/utils/quantilytixAccess'
import { hasSmeGapSubmission } from '@/utils/agreementStatus'
import { Application, MonthlyPerfRow, OwnershipSummary, Participant, ProgramDoc, SmeRow, chunkArray, extractNearestHubFromProfile, getOnboardedAt } from './participantsData'

type UseSmeRowsArgs = {
    user: any
    activeProgramId?: string | null
    isAllPrograms: boolean
    isQuantilytixViewer: boolean
    reportingRange: DashboardDateRange
    /** Called when the hub filter is hidden for this programme, so the page can clear it. */
    onHubFilterHidden: () => void
}

/**
 * Loads the accepted SMEs for the active programme (with their reported revenue/headcount),
 * the active-intervention count per SME, and the viewer's onboarding and hub-filter permissions.
 */
export const useSmeRows = ({ user, activeProgramId, isAllPrograms, isQuantilytixViewer, reportingRange, onHubFilterHidden }: UseSmeRowsArgs) => {
    const [loading, setLoading] = useState(false)
    const [rows, setRows] = useState<SmeRow[]>([])
    const [activeInterventionsBySme, setActiveInterventionsBySme] = useState<Map<string, number>>(new Map())
    const [selectedAppId, setSelectedAppId] = useState<string | null>(null)
    const [showHubFilter, setShowHubFilter] = useState(false)
    const [hasOnboardingAccess, setHasOnboardingAccess] = useState(false)

    const onHubFilterHiddenRef = useRef(onHubFilterHidden)
    onHubFilterHiddenRef.current = onHubFilterHidden

    useEffect(() => {
        let cancelled = false

        const resolveOnboardingPermission = async () => {
            const departmentId = String(user?.departmentId || '').trim()

            try {
                let departmentData: any = null

                if (departmentId) {
                    const departmentSnap = await getDoc(doc(db, 'departments', departmentId))
                    if (departmentSnap.exists()) departmentData = departmentSnap.data()
                }

                if (!cancelled) setHasOnboardingAccess(departmentData?.isOnboarding === true)
            } catch (error) {
                console.error('Unable to resolve onboarding department permission.', error)
                if (!cancelled) setHasOnboardingAccess(false)
            }
        }

        resolveOnboardingPermission()
        return () => { cancelled = true }
    }, [user?.departmentId])

    useEffect(() => {
        const run = async () => {
            const uBranch = String((user as any)?.assignedBranch || '').trim()

            if (!activeProgramId) {
                setShowHubFilter(false)
                return
            }

            try {
                const snap = await getDoc(doc(db, 'programs', activeProgramId))
                if (!snap.exists()) {
                    setShowHubFilter(false)
                    return
                }

                const prog = snap.data() as any
                const isMulti = !!prog.isMultiBranch
                const programAssignedBranchId = String(prog?.assignedBranch?.id || '').trim()
                const programAssignedToMyBranch =
                    !!uBranch && !!programAssignedBranchId && uBranch === programAssignedBranchId

                const shouldShow = isMulti && programAssignedToMyBranch

                setShowHubFilter(shouldShow)

                if (!shouldShow) {
                    onHubFilterHiddenRef.current()
                }
            } catch (err) {
                console.error(err)
                setShowHubFilter(false)
            }
        }

        run()
    }, [activeProgramId, user?.uid])

    /**
     * Profile photos for SMEs whose record has none, from their logins, in a
     * few batched queries (by participant id, then email) after the list is
     * already on screen. A failure leaves the initials avatar.
     */
    const fillPhotos = useCallback(async (loaded: SmeRow[]) => {
        const missing = loaded.filter(row => !row.photoUrl)
        if (!missing.length) return
        const found = new Map<string, string>()
        try {
            const byParticipant = Array.from(new Set(missing.map(row => String(row.participantId || '').trim()).filter(Boolean)))
            for (const ids of chunkArray(byParticipant, 30)) {
                const snap = await getDocs(query(collection(db, 'users'), where('participantId', 'in', ids)))
                snap.docs.forEach(userDoc => {
                    const data = userDoc.data() as any
                    if (data?.photoURL && data.participantId && !found.has(`p:${data.participantId}`)) found.set(`p:${data.participantId}`, data.photoURL)
                })
            }
            // email fallback until Phase 4 (docs/sme-identity-migration-plan.md)
            const byEmail = Array.from(new Set(missing
                .filter(row => !found.has(`p:${row.participantId}`))
                .map(row => String(row.email || '').trim().toLowerCase())
                .filter(email => email.includes('@'))))
            for (const emails of chunkArray(byEmail, 30)) {
                const snap = await getDocs(query(collection(db, 'users'), where('email', 'in', emails)))
                snap.docs.forEach(userDoc => {
                    const data = userDoc.data() as any
                    const email = String(data?.email || '').trim().toLowerCase()
                    if (data?.photoURL && email && !found.has(`e:${email}`)) found.set(`e:${email}`, data.photoURL)
                })
            }
        } catch (error) {
            console.warn('Unable to load SME photos.', error)
        }
        if (!found.size) return
        setRows(current => current.map(row => {
            if (row.photoUrl) return row
            const photo = found.get(`p:${row.participantId}`) || found.get(`e:${String(row.email || '').trim().toLowerCase()}`)
            return photo ? { ...row, photoUrl: photo } : row
        }))
    }, [])

    const loadSMEs = useCallback(async () => {
        if (!activeProgramId && !isAllPrograms) return
        setLoading(true)

        try {
            const [appsResult, assignedResult, appointmentsResult] = await Promise.allSettled([
                getDocs(collection(db, 'applications')),
                getDocs(collection(db, 'assignedInterventions')),
                getDocs(collection(db, 'appointments'))
            ])

            if (appsResult.status === 'rejected') throw appsResult.reason
            const appsSnap = appsResult.value

            const activityAssignments = assignedResult.status === 'fulfilled' ? assignedResult.value.docs.map(d => d.data()) : []
            const activityAppointments = appointmentsResult.status === 'fulfilled' ? appointmentsResult.value.docs.map(d => d.data()) : []
            const activityLoaded = assignedResult.status === 'fulfilled' && appointmentsResult.status === 'fulfilled'
            const activeBySme = new Map<string, number>()
            if (assignedResult.status === 'fulfilled') {
                assignedResult.value.forEach(snapshot => {
                    const intervention = snapshot.data() as any
                    if (activeProgramId && applicationProgramId(intervention) && applicationProgramId(intervention) !== activeProgramId) return
                    const status = String(intervention.assignmentStatus || '').toLowerCase().trim()
                    if (['completed', 'cancelled', 'canceled'].includes(status)) return
                    const key = String(intervention.participantId || intervention.applicationId || '').trim()
                    if (key) activeBySme.set(key, (activeBySme.get(key) || 0) + 1)
                })
            } else {
                console.warn('Unable to load active SME interventions.', assignedResult.reason)
            }
            setActiveInterventionsBySme(activeBySme)

            const applications = appsSnap.docs
                .map(d => {
                    const data = d.data() as any
                    const normalizedProgramId = applicationProgramId(data)

                    return {
                        id: d.id,
                        ...data,
                        programId: normalizedProgramId || undefined
                    } as Application
                })
                .filter(isAcceptedApplication)
                .filter(app => !activeProgramId || app.programId === activeProgramId)
                .filter(app => (isQuantilytixDomain(app.email) ? isQuantilytixViewer : true))

            const programIds = Array.from(
                new Set(
                    applications
                        .map(app => String(app.programId || '').trim())
                        .filter(Boolean)
                )
            )

            const programMap = new Map<string, ProgramDoc>()
            const branchMap = new Map<string, string>()

            for (const idsChunk of chunkArray(programIds, 10)) {
                const programSnap = await getDocs(
                    query(collection(db, 'programs'), where(documentId(), 'in', idsChunk))
                )

                programSnap.forEach(d => {
                    programMap.set(d.id, {
                        id: d.id,
                        ...(d.data() as any)
                    })
                })
            }

            const branchesSnap = await getDocs(
                query(collection(db, 'branches'))
            )

            branchesSnap.forEach(d => {
                const data = d.data() as any
                const name = String(data.name || data.branchName || data.title || '').trim()
                if (name) branchMap.set(d.id, name)
            })

            const smeRows: SmeRow[] = await Promise.all(
                applications.map(async app => {
                    const participantId = app.participantId || null
                    let participant: Participant | null = null
                    let perfHistory: MonthlyPerfRow[] = []

                    if (participantId) {
                        const pDoc = await getDoc(doc(db, 'participants', participantId))
                        if (pDoc.exists()) {
                            participant = { id: pDoc.id, ...(pDoc.data() as any) }
                        }

                        const histSnap = await getDocs(
                            collection(db, `monthlyPerformance/${participantId}/history`)
                        )
                        perfHistory = histSnap.docs.map(h => h.data() as any)
                    }

                    const performanceMonths = buildPerformanceMonths(perfHistory, participant)

                    const ownership: OwnershipSummary = {
                        blackOwnedPercent: participant?.blackOwnedPercent ?? (app as any).blackOwnedPercent ?? undefined,
                        femaleOwnedPercent: participant?.femaleOwnedPercent ?? (app as any).femaleOwnedPercent ?? undefined,
                        youthOwnedPercent: participant?.youthOwnedPercent ?? (app as any).youthOwnedPercent ?? undefined
                    }

                    const companyName =
                        app.companyName ||
                        (app as any).registeredName ||
                        app.businessName ||
                        app.beneficiaryName ||
                        'Unknown SME'

                    const businessAddress =
                        participant?.businessAddress ||
                        app.businessAddress ||
                        (app as any).tradingAddress ||
                        (app as any).physicalAddress ||
                        (app as any).addressLine1

                    const beeLevel =
                        participant?.beeLevel ||
                        app.beeLevel ||
                        (app as any).beeLevel ||
                        (app as any).bbbEeLevel

                    // Only the photo already on the record here; the rest are
                    // looked up in batches after the list shows (fillPhotos).
                    const photoUrl = String((participant as any)?.photoURL || (app as any).photoURL || '').trim() || undefined

                    const derivedHub = String(app.hub || '').trim() || extractNearestHubFromProfile(app) || ''
                    const program = app.programId ? programMap.get(app.programId) : undefined
                    const programIsMultiBranch = !!program?.isMultiBranch
                    const resolvedBranchName = programIsMultiBranch
                        ? derivedHub || '—'
                        : String(program?.assignedBranch?.name || '').trim() || '—'
                    const resolvedBranchId = programIsMultiBranch
                        ? String(app.branchId || participant?.branchId || '').trim()
                        : String(program?.assignedBranch?.id || program?.branchId || app.branchId || participant?.branchId || '').trim()
                    const branchNameFromBranch = resolvedBranchId ? branchMap.get(resolvedBranchId) : ''
                    const displayBranchName =
                        branchNameFromBranch ||
                        String(app.branchName || participant?.branchName || '').trim() ||
                        resolvedBranchName

                    const sameSme = (record: any) =>
                        (!applicationProgramId(record) || applicationProgramId(record) === app.programId) &&
                        ((participantId && (record.participantId === participantId || record.smeId === participantId)) || record.applicationId === app.id)
                    const lastActivity = activityLoaded ? latestSmeActivity(activityAssignments.filter(sameSme), activityAppointments.filter(sameSme), Date.now()) : null
                    const statusState = incubationState(activityLoaded ? { ...app, lastParticipationAt: null } : app, participant || {}, lastActivity)
                    // An incomplete read is not evidence of inactivity for an unassessed legacy SME.
                    if (!activityLoaded && !(app as any).incubationStatusCheckedAt) {
                        statusState.status = normalizeSmeStatus((app as any).incubationStatus)
                        statusState.inactiveDays = null
                        statusState.exitQualified = false
                        statusState.inactivityBaselineSource = 'unknown'
                    }
                    return {
                        ...statusState,
                        incubationStatus: statusState.status,
                        incubationStatusReason: (app as any).incubationStatusReason || null,
                        departmentEngagement: (app as any).departmentEngagement || null,
                        serviceFreeze: (app as any).serviceFreeze || null,
                        appId: app.id,
                        participantId,
                        programId: app.programId,
                        smmeNo: String(app.smmeNo || '').trim() || undefined,
                        registrationNumber: String(participant?.registrationNumber || '').trim() || undefined,
                        idNumber: String(participant?.idNumber || participant?.nationalId || app.idNumber || '').trim() || undefined,
                        incomeTaxNumber: String(participant?.incomeTaxNumber || '').trim() || undefined,
                        vatNumber: String(participant?.vatNumber || '').trim() || undefined,
                        payeReference: String(participant?.payeReference || '').trim() || undefined,
                        csdNumber: String(participant?.csdNumber || '').trim() || undefined,
                        taxCompliancePin: String(participant?.taxCompliancePin || '').trim() || undefined,
                        companyName,
                        photoUrl,
                        sector: participant?.sector || (app as any).sector,
                        gender: participant?.gender || (app as any).gender,
                        town: participant?.town || (app as any).town || (app as any).city,
                        province: participant?.province || (app as any).province || (app as any).region,
                        location:
                            participant?.location ||
                            app.location ||
                            (app as any).location ||
                            (app as any).addressLine1,
                        email: app.email || participant?.email,
                        phone: participant?.phone || (app as any).phone || '—',
                        businessAddress,
                        beeLevel,
                        branchId: resolvedBranchId || undefined,
                        branchName: displayBranchName,
                        hub: derivedHub || undefined,
                        group: String(app.gapGroup || '').trim() || undefined,
                        recruitedAt: app.acceptedAt || app.updatedAt || null,
                        onboardedAt: getOnboardedAt(app),
                        manuallyCreated: (app as any).manuallyCreated === true,
                        gapCompleted: hasSmeGapSubmission({
                            application: app,
                            participant,
                            agreement: (app as any).signedAgreements?.['gap-analysis']
                        }),
                        ownership,
                        performanceMonths,
                        metrics: summarizePerformanceMonths(performanceMonths, null, dayjs().format('YYYY-MM'))
                    }
                })
            )

            setRows(smeRows)
            // The page chooses the initial SME after applying its filters and
            // sort. Firestore's return order must not decide the opening page.
            setSelectedAppId(current => current && smeRows.some(row => row.appId === current)
                ? current
                : null)
            void fillPhotos(smeRows)
        } catch (err) {
            console.error(err)
            message.error('Failed to load SME overview.')
        } finally {
            setLoading(false)
        }
    }, [activeProgramId, isAllPrograms, isQuantilytixViewer, fillPhotos])

    useEffect(() => {
        loadSMEs()
    }, [loadSMEs])

    // Recalculate locally when the reporting range changes; no new reads needed.
    const rangedRows = useMemo(() => rows.map(row => ({
        ...row,
        metrics: summarizePerformanceMonths(
            row.performanceMonths || [],
            reportingRange?.[0].format('YYYY-MM') || null,
            reportingRange?.[1].format('YYYY-MM') || dayjs().format('YYYY-MM')
        )
    })), [rows, reportingRange])

    return {
        loading,
        rows: rangedRows,
        setRows,
        activeInterventionsBySme,
        selectedAppId,
        setSelectedAppId,
        showHubFilter,
        hasOnboardingAccess,
        reload: loadSMEs
    }
}
