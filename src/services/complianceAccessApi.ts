import { httpsCallable } from 'firebase/functions'
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore'
import { db, functions } from '@/firebase'

/**
 * Access requests, flags and the access log for programme compliance
 * documents. Writes go through functions/src/complianceAccess.ts.
 */

export type ComplianceAccessRequest = {
    id: string
    programId: string
    programName?: string
    requirementKey: string
    documentTitle: string
    departmentId: string
    departmentName?: string
    ownerDepartmentId?: string | null
    ownerDepartmentName?: string | null
    reason: string
    status: 'pending' | 'approved' | 'declined'
    requestedBy: string
    requestedByName?: string
    createdAt?: any
    decidedByName?: string
    decidedAt?: any
    decisionNote?: string | null
}

export type ComplianceFlag = {
    id: string
    programId: string
    programName?: string
    participantId: string
    participantName?: string | null
    requirementKey: string
    documentTitle: string
    ownerDepartmentId?: string | null
    ownerDepartmentName?: string | null
    departmentId?: string | null
    departmentName?: string
    note: string
    status: 'open' | 'resolved'
    raisedBy: string
    raisedByName?: string
    createdAt?: any
    resolution?: string | null
    resolvedByName?: string
    resolvedAt?: any
}

export type ComplianceAccessLogEntry = {
    id: string
    programId?: string | null
    participantId?: string | null
    participantName?: string | null
    requirementKey?: string | null
    documentTitle?: string | null
    action: 'view' | 'download'
    uid: string
    userName?: string
    departmentName?: string | null
    at?: any
}

const call = <I, O>(name: string) => (data: I) =>
    httpsCallable<I, O>(functions, name)(data).then(result => result.data)

export const requestComplianceDocumentAccess = call<
    { programId: string; requirementKey: string; reason: string },
    { requestId: string; alreadyPending: boolean }
>('requestComplianceDocumentAccess')

export const decideComplianceDocumentAccess = call<
    { requestId: string; approve: boolean; note?: string },
    { ok: true }
>('decideComplianceDocumentAccess')

export const flagComplianceDocument = call<
    { programId: string; requirementKey: string; participantId: string; participantName?: string; note: string },
    { flagId: string }
>('flagComplianceDocument')

export const resolveComplianceFlag = call<
    { flagId: string; resolution?: string },
    { ok: true }
>('resolveComplianceFlag')

const logAccess = call<
    {
        programId?: string
        participantId?: string
        participantName?: string
        requirementKey?: string
        documentTitle?: string
        action: 'view' | 'download'
    },
    { ok: true }
>('logComplianceDocumentAccess')

/** Records that staff opened or downloaded a file. Never blocks or fails the open. */
export const logComplianceDocumentAccess = (entry: Parameters<typeof logAccess>[0]) => {
    logAccess(entry).catch(error => console.warn('Could not record document access', error))
}

const withId = <T,>(snapshot: Awaited<ReturnType<typeof getDocs>>) =>
    snapshot.docs.map(item => ({ id: item.id, ...(item.data() as any) }) as T)

/** Pending access requests one department has made. */
export const loadPendingRequestsFor = async (departmentId: string) =>
    departmentId
        ? withId<ComplianceAccessRequest>(await getDocs(query(
            collection(db, 'complianceAccessRequests'),
            where('departmentId', '==', departmentId),
            where('status', '==', 'pending')
        )))
        : []

/** Newest access requests, every status, for the project admin. */
export const loadAccessRequests = async () =>
    withId<ComplianceAccessRequest>(await getDocs(query(
        collection(db, 'complianceAccessRequests'),
        orderBy('createdAt', 'desc'),
        limit(200)
    )))

export const loadOpenFlags = async () =>
    withId<ComplianceFlag>(await getDocs(query(
        collection(db, 'complianceFlags'),
        where('status', '==', 'open')
    )))

/** The newest file opens and downloads (project admin and operations only). */
export const loadAccessLog = async () =>
    withId<ComplianceAccessLogEntry>(await getDocs(query(
        collection(db, 'complianceAccessLog'),
        orderBy('at', 'desc'),
        limit(300)
    )))

export const asDate = (value: any): Date | null => {
    if (!value) return null
    if (typeof value?.toDate === 'function') return value.toDate()
    if (typeof value?.seconds === 'number') return new Date(value.seconds * 1000)
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

// ── Department documents ─────────────────────────────────────────────────────

export type DepartmentDocumentInput = {
    programId: string
    title: string
    description?: string
    hasExpiry: boolean
    expiryMonths?: number | null
}

export const addDepartmentComplianceDocument = call<
    DepartmentDocumentInput,
    { requirementKey: string }
>('addDepartmentComplianceDocument')

export const updateDepartmentComplianceDocument = call<
    DepartmentDocumentInput & { requirementKey: string },
    { ok: true }
>('updateDepartmentComplianceDocument')

export const removeDepartmentComplianceDocument = call<
    { programId: string; requirementKey: string },
    { ok: true }
>('removeDepartmentComplianceDocument')

// ── Opening files ────────────────────────────────────────────────────────────

type OpenFileResult =
    | { url: string; expiresInSeconds?: number }
    | { data: string; contentType: string; fileName: string }

const openFileCall = call<
    { applicationId: string; file: string; action: 'view' | 'download' },
    OpenFileResult
>('openComplianceFile')

/** The stored link or path of an uploaded compliance document. */
export const storedFileRef = (document: any): string =>
    String(
        document?.url || document?.storagePath || document?.fileUrl || document?.fileURL ||
        document?.downloadURL || document?.filePath || document?.path || ''
    ).trim()

/**
 * Opens (or downloads) an SME's compliance upload. The server checks the
 * caller may see it, logs the open, and returns a link that expires in
 * minutes. The tab is opened before the request so browsers don't block it.
 */
export const openComplianceFile = async (
    input: { applicationId: string; file: string; action?: 'view' | 'download'; fileName?: string }
) => {
    const action = input.action ?? 'view'
    const tab = action === 'view' ? window.open('', '_blank') : null
    if (tab) tab.opener = null
    try {
        const result = await openFileCall({ applicationId: input.applicationId, file: input.file, action })
        let href: string
        let fileName = input.fileName || 'document'
        if ('url' in result) {
            href = result.url
        } else {
            const bytes = Uint8Array.from(atob(result.data), char => char.charCodeAt(0))
            href = URL.createObjectURL(new Blob([bytes], { type: result.contentType }))
            fileName = input.fileName || result.fileName
            setTimeout(() => URL.revokeObjectURL(href), 60_000)
        }
        if (action === 'view') {
            if (tab) tab.location.href = href
            else window.open(href, '_blank', 'noopener,noreferrer')
            return
        }
        const link = document.createElement('a')
        link.href = href
        link.download = fileName
        link.rel = 'noopener'
        document.body.appendChild(link)
        link.click()
        link.remove()
    } catch (error) {
        tab?.close()
        throw error
    }
}
