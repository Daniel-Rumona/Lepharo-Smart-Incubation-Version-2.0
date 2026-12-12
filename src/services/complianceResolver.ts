import {
    collection,
    doc,
    getDoc,
    getDocs
} from 'firebase/firestore'
import { db } from '@/firebase'
import { departmentHasRole, departmentLineage, loadDepartmentRoles } from './departmentRoles'

export type ComplianceRequirementKind = 'upload' | 'agreement'

export type ComplianceRequirement = {
    id: string
    key: string
    title: string
    kind: ComplianceRequirementKind
    type: ComplianceRequirementKind
    agreementId?: string
    presetId?: string
    hasExpiry: boolean
    expiryMonths: number | null
    requiredAtApplication: boolean
    departmentId?: string

    /**
     * The department that verifies, invalidates and queries this document for
     * every SME. Set by the project admin on the programme (Programs page).
     * undefined: not decided yet (see resolveRequirementOwners); null: left
     * unassigned on purpose, so M&E handles it.
     */
    ownerDepartmentId?: string | null
    /** Where ownerDepartmentId came from once resolved. */
    ownerSource?: RequirementOwnerSource
    /** Departments that may open the file, without changing its status. */
    viewerDepartmentIds?: string[]
    /** What the department asking may do with it (department views only). */
    access?: RequirementAccess
    /**
     * Set when a department added the document itself (Compliance page, Add
     * document) rather than the project admin. Shown to the SME as "Required by".
     */
    addedByDepartmentId?: string
    addedByDepartmentName?: string
    /** What the document is, for the SME. */
    description?: string

    /**
     * Stored by /programs on every requirement, so it no longer decides who
     * sees what: only agreements are limited to ROM and M&E (see
     * isOnboardingComplianceRequirement).
     */
    isOnboarding?: boolean
}

/**
 * manage: verify, invalidate, query, upload on the SME's behalf.
 * view: open and download the file, nothing else.
 * status: see the document's status only.
 */
export type RequirementAccess = 'manage' | 'view' | 'status'

/**
 * assigned: set by the project admin. department-setup: not assigned yet, but
 * exactly one department tracked it in the old department setup. none: no
 * owner, so M&E handles it.
 */
export type RequirementOwnerSource = 'assigned' | 'department-setup' | 'none'

export type AgreementTemplate = {
    id: string
    agreementId: string
    title: string
    active: boolean
    renderer?: 'pre-incubation' | 'moa' | 'gap-analysis' | 'mov' | 'generic'
    signingRoute?: string
    availabilityDelayMonths?: number | null
    formNo?: string
    revisionNo?: string
    effectiveDate?: string
    version?: string
}

type ResolveOptions = {
    departmentId?: string
    /**
     * SME-facing views: the full programme list. Departments see the same
     * list; ownership only decides what each may do with a document.
     */
    includeAllDepartments?: boolean
}

type DepartmentComplianceScope = {
    id: string
    isOnboarding: boolean
    isMonitoring: boolean
    canSeeOnboardingRequirements: boolean
}

export const normalizeComplianceId = (value?: unknown) =>
    String(value ?? '')
        .trim()
        .toLowerCase()
        .replace(/[_\s]+/g, '-')
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')

export const canonicalAgreementId = (value?: unknown) =>
    normalizeComplianceId(value)

export const COMPLIANCE_EXPIRING_SOON_DAYS = 30

export type ResolvedComplianceStatus =
    | 'signed'
    | 'valid'
    | 'expiring-soon'
    | 'expired'
    | 'missing'
    | 'pending'
    | 'invalid'
    | 'queried'
    | string

const complianceDate = (value: any): Date | null => {
    if (!value) return null
    if (typeof value?.toDate === 'function') return value.toDate()
    if (typeof value?.seconds === 'number') {
        return new Date(value.seconds * 1000)
    }
    if (value instanceof Date) return value

    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

/**
 * When an uploaded document expires. The requirement's validity period applied
 * to the document's issue date wins; otherwise the stored expiryDate. This is
 * the rule the staff Compliance page uses (computeExpiryDate), and the expiry
 * reminder function in functions/src/complianceExpiry.ts mirrors it.
 */
export const complianceEffectiveExpiry = (
    document: any,
    requirement?: { hasExpiry?: boolean; expiryMonths?: number | null } | null
): Date | null => {
    const months = requirement?.hasExpiry
        ? Number(requirement.expiryMonths) || 0
        : 0
    const issued = complianceDate(document?.issueDate)

    if (months > 0 && issued) {
        // Clamp to the month's last day (31 Jan + 1 month = 28/29 Feb), as dayjs does.
        const expiry = new Date(issued)
        expiry.setDate(1)
        expiry.setMonth(expiry.getMonth() + months)
        const lastDay = new Date(expiry.getFullYear(), expiry.getMonth() + 1, 0).getDate()
        expiry.setDate(Math.min(issued.getDate(), lastDay))
        return expiry
    }

    return complianceDate(document?.expiryDate)
}

export const resolveComplianceDocumentStatus = (
    document: any,
    effectiveExpiry?: unknown,
    now = new Date(),
    expiringSoonDays = COMPLIANCE_EXPIRING_SOON_DAYS
): ResolvedComplianceStatus => {
    const storedStatus = String(document?.status || 'pending')
        .trim()
        .toLowerCase()

    if (storedStatus === 'missing') return 'missing'

    const expiry = complianceDate(
        effectiveExpiry ?? document?.expiryDate
    )

    if (expiry && expiry.getTime() < now.getTime()) {
        return 'expired'
    }

    if (['invalid', 'rejected', 'queried'].includes(storedStatus)) {
        return storedStatus
    }

    if (
        ['valid', 'approved', 'verified', 'accepted'].includes(
            storedStatus
        )
    ) {
        if (
            expiry &&
            expiry.getTime() <=
                now.getTime() +
                    expiringSoonDays * 24 * 60 * 60 * 1000
        ) {
            return 'expiring-soon'
        }

        return 'valid'
    }

    return storedStatus
}

export const complianceStatusCountsAsCovered = (
    status: unknown
) =>
    ['valid', 'expiring-soon', 'signed'].includes(
        String(status || '').trim().toLowerCase()
    )

export const complianceStatusLabel = (status: unknown) => {
    const normalized = String(status || 'missing')
        .trim()
        .toLowerCase()

    const labels: Record<string, string> = {
        signed: 'Signed',
        valid: 'Valid',
        'expiring-soon': 'Expiring soon',
        expired: 'Expired',
        missing: 'Not uploaded',
        pending: 'Awaiting verification',
        invalid: 'Invalid',
        rejected: 'Rejected',
        queried: 'Needs correction',
        'not-configured': 'Not configured'
    }

    return (
        labels[normalized] ||
        normalized.replace(
            /(^|-)(\w)/g,
            (_, separator, letter) =>
                `${separator ? ' ' : ''}${letter.toUpperCase()}`
        )
    )
}

const mapAgreementTemplate = (
    id: string,
    data: any
): AgreementTemplate => {
    const agreementId = normalizeComplianceId(
        data.agreementId || id
    )

    return {
        id,
        agreementId,
        title: String(data.title || agreementId),
        active: data.active !== false,
        renderer: data.renderer,
        signingRoute: data.signingRoute,
        availabilityDelayMonths:
            data.availabilityDelayMonths ?? null,
        formNo: data.formNo,
        revisionNo: data.revisionNo,
        effectiveDate: data.effectiveDate,
        version: data.version
    }
}

const rawOnboardingFlag = (
    raw: any,
    kind: ComplianceRequirementKind
): boolean | undefined => {
    // Agreements are always onboarding/monitoring requirements.
    if (kind === 'agreement') return true

    if (raw?.isOnboarding === true) return true
    if (raw?.isOnboarding === false) return false

    return undefined
}

const cleanId = (value: unknown) => String(value ?? '').trim()

/** The ownership fields as stored on a programme requirement row. */
export const ownershipFieldsOf = (raw: any) => {
    const out: Pick<ComplianceRequirement, 'ownerDepartmentId' | 'viewerDepartmentIds'> = {}
    if (raw && Object.prototype.hasOwnProperty.call(raw, 'ownerDepartmentId')) {
        out.ownerDepartmentId = cleanId(raw.ownerDepartmentId) || null
    }
    if (Array.isArray(raw?.viewerDepartmentIds)) {
        out.viewerDepartmentIds = Array.from(new Set(
            raw.viewerDepartmentIds.map(cleanId).filter(Boolean)
        ))
    }
    return out
}

/** Department-added document fields, as stored on a programme requirement row. */
export const addedByFieldsOf = (raw: any) => {
    const out: Pick<ComplianceRequirement, 'addedByDepartmentId' | 'addedByDepartmentName' | 'description'> = {}
    if (cleanId(raw?.addedByDepartmentId)) {
        out.addedByDepartmentId = cleanId(raw.addedByDepartmentId)
        out.addedByDepartmentName = cleanId(raw.addedByDepartmentName) || undefined
    }
    if (cleanId(raw?.description)) out.description = cleanId(raw.description)
    return out
}

export const normalizeComplianceRequirement = (
    raw: any,
    templates: AgreementTemplate[] = []
): ComplianceRequirement => {
    const rawKind = String(
        raw?.kind || raw?.type || ''
    ).toLowerCase()

    const looksLikeAgreement =
        rawKind === 'agreement' ||
        Boolean(raw?.agreementId)

    const kind: ComplianceRequirementKind =
        looksLikeAgreement ? 'agreement' : 'upload'

    const agreementId =
        kind === 'agreement'
            ? canonicalAgreementId(
                raw?.agreementId || raw?.id
            )
            : undefined

    const uploadId = normalizeComplianceId(
        raw?.presetId ||
            raw?.key ||
            raw?.preset ||
            raw?.id ||
            raw?.title
    )

    const id = agreementId || uploadId

    const agreement = agreementId
        ? templates.find(
            item =>
                item.agreementId === agreementId ||
                item.id === agreementId
        )
        : undefined

    const isOnboarding = rawOnboardingFlag(raw, kind)

    return {
        id,
        key: id,
        title:
            agreement?.title ||
            String(
                raw?.title ||
                    raw?.name ||
                    id ||
                    'Untitled'
            ),
        kind,
        type: kind,
        agreementId,
        presetId:
            kind === 'upload'
                ? uploadId
                : undefined,
        hasExpiry: Boolean(
            raw?.hasExpiry || raw?.expiryRule
        ),
        expiryMonths:
            raw?.hasExpiry || raw?.expiryRule
                ? raw?.expiryMonths ??
                  raw?.expiryRule?.months ??
                  null
                : null,
        requiredAtApplication: Boolean(
            raw?.requiredAtApplication
        ),
        departmentId: raw?.departmentId,
        ...ownershipFieldsOf(raw),
        ...addedByFieldsOf(raw),
        ...(isOnboarding !== undefined
            ? { isOnboarding }
            : {})
    }
}

export const complianceRequirementKey = (
    raw: any,
    templates: AgreementTemplate[] = []
) => {
    const requirement =
        normalizeComplianceRequirement(raw, templates)

    return `${requirement.kind}:${requirement.id}`
}

export const complianceDocumentKey = (
    raw: any,
    templates: AgreementTemplate[] = []
) => {
    const isAgreement =
        raw?.kind === 'agreement' ||
        raw?.type === 'agreement' ||
        Boolean(raw?.agreementId)

    const value = isAgreement
        ? raw?.agreementId || raw?.id
        : raw?.presetId ||
          raw?.templateId ||
          raw?.type ||
          raw?.title ||
          raw?.documentName ||
          raw?.name

    const id = isAgreement
        ? canonicalAgreementId(value)
        : normalizeComplianceId(value)

    return `${
        isAgreement ? 'agreement' : 'upload'
    }:${id}`
}

/**
 * Loose title comparison for uploads saved with only a title (older SME
 * uploads store "B-BBEE Certificate/Affidavit" where the requirement key is
 * BEE_CERT). Used as a fallback after the key, by every compliance view.
 */
export const complianceTitleKey = (value: unknown) =>
    String(value ?? '')
        .toLowerCase()
        .replace(/\(signed\)/g, '')
        .replace(/\b(docs|documents)\b/g, 'document')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()

export const normalizeComplianceRequirements = (
    rows: any[] = [],
    templates: AgreementTemplate[] = []
) => {
    const unique = new Map<
        string,
        ComplianceRequirement
    >()

    rows.forEach(row => {
        const requirement =
            normalizeComplianceRequirement(
                row,
                templates
            )

        if (!requirement.id) return

        const key = complianceRequirementKey(
            requirement,
            templates
        )

        const existing = unique.get(key)

        if (!existing) {
            unique.set(key, requirement)
            return
        }

        unique.set(key, {
            ...existing,
            ...requirement,

            // Never let an old copied requirement that omitted
            // `isOnboarding` erase the canonical metadata.
            isOnboarding:
                requirement.kind === 'agreement'
                    ? true
                    : requirement.isOnboarding ??
                      existing.isOnboarding,

            departmentId:
                requirement.departmentId ??
                existing.departmentId,

            ownerDepartmentId:
                requirement.ownerDepartmentId !== undefined
                    ? requirement.ownerDepartmentId
                    : existing.ownerDepartmentId,

            viewerDepartmentIds:
                requirement.viewerDepartmentIds ??
                existing.viewerDepartmentIds
        })
    })

    return [...unique.values()]
}

/**
 * What the old department setups (programs/{id}/deptRequirements) say about
 * each programme requirement: which departments tracked it, and the expiry
 * each used. Before owners were assigned on the programme, a department chose
 * the documents it tracked there; a requirement exactly one department chose
 * is taken as that department's until the project admin assigns an owner.
 */
export type DepartmentSetupUse = {
    departmentIds: string[]
    expiryMonthsByDepartment: Record<string, number | null>
}

export const loadDepartmentSetupUse = async (
    programId: string,
    templates: AgreementTemplate[] = []
): Promise<Map<string, DepartmentSetupUse>> => {
    const uses = new Map<string, DepartmentSetupUse>()
    if (!programId) return uses

    try {
        const snapshot = await getDocs(
            collection(db, 'programs', programId, 'deptRequirements')
        )
        snapshot.docs.forEach(item => {
            const rows = (item.data() as any)?.requiredDocuments
            if (!Array.isArray(rows)) return
            normalizeComplianceRequirements(rows, templates).forEach(requirement => {
                const key = complianceRequirementKey(requirement, templates)
                const use = uses.get(key) || { departmentIds: [], expiryMonthsByDepartment: {} }
                if (!use.departmentIds.includes(item.id)) use.departmentIds.push(item.id)
                use.expiryMonthsByDepartment[item.id] = requirement.hasExpiry
                    ? requirement.expiryMonths ?? null
                    : null
                uses.set(key, use)
            })
        })
    } catch (error) {
        console.warn('Department compliance setups could not be loaded.', programId, error)
    }

    return uses
}

/**
 * Each requirement with its owner settled: the one the project admin assigned,
 * else the single department whose old setup tracked it, else none (M&E).
 * Agreements are ROM's and have no department owner.
 */
export const resolveRequirementOwners = <T extends {
    ownerDepartmentId?: string | null
    ownerSource?: RequirementOwnerSource
}>(
    requirements: T[],
    keyOf: (requirement: T) => string,
    setupUse: Map<string, DepartmentSetupUse>,
    isAgreement: (requirement: T) => boolean
): T[] =>
    requirements.map(requirement => {
        if (isAgreement(requirement)) {
            return { ...requirement, ownerDepartmentId: null, ownerSource: 'none' as const }
        }
        if (requirement.ownerDepartmentId !== undefined) {
            return {
                ...requirement,
                ownerSource: requirement.ownerDepartmentId ? 'assigned' as const : 'none' as const
            }
        }
        const users = setupUse.get(keyOf(requirement))?.departmentIds || []
        return users.length === 1
            ? { ...requirement, ownerDepartmentId: users[0], ownerSource: 'department-setup' as const }
            : { ...requirement, ownerDepartmentId: null, ownerSource: 'none' as const }
    })

export type RequirementAccessContext = {
    /** The department and its parents: a sub-department shares its parent's documents. */
    lineage: string[]
    isMonitoring: boolean
    isRom: boolean
}

/**
 * What a department may do with one requirement. M&E manages everything
 * (and so every document without an owner); ROM manages agreements; the
 * owner manages its documents; viewers may open the file; everyone else sees
 * the status.
 */
export const requirementAccessFor = (
    requirement: {
        ownerDepartmentId?: string | null
        viewerDepartmentIds?: string[]
    },
    isAgreement: boolean,
    context: RequirementAccessContext
): RequirementAccess => {
    if (context.isMonitoring) return 'manage'
    if (isAgreement) return context.isRom ? 'manage' : 'status'

    const owner = requirement.ownerDepartmentId
    if (owner && context.lineage.includes(owner)) return 'manage'
    if ((requirement.viewerDepartmentIds || []).some(id => context.lineage.includes(id))) {
        return 'view'
    }
    return 'status'
}

/**
 * Programme requirements live on programs/{id}.programRequirements. Older
 * programmes only have the requiredDocs subcollection, which /programs still
 * mirrors, so fall back to it when the array is empty.
 */
/**
 * The shared requirement list for programmes that have none of their own, in
 * the same shape as programs/{id}.programRequirements. Set from the Programs
 * page ("Use as default requirements").
 */
export const DEFAULT_PROGRAM_REQUIREMENTS_DOC = doc(db, 'systemSettings', 'defaultProgramRequirements')

export type RequirementsSource = 'programme' | 'default' | 'none'

export const loadDefaultProgramRequirements = async (): Promise<any[]> => {
    try {
        const snapshot = await getDoc(DEFAULT_PROGRAM_REQUIREMENTS_DOC)
        const rows = snapshot.exists() ? (snapshot.data() as any).requirements : null
        return Array.isArray(rows) ? rows : []
    } catch (error) {
        console.error('Unable to load the default programme requirements', error)
        return []
    }
}

/** The programme's own list (or its legacy requiredDocs), else the shared default. */
const loadProgramRequirementRows = async (
    programId: string,
    program: any
): Promise<{ rows: any[]; source: RequirementsSource }> => {
    if (
        Array.isArray(program?.programRequirements) &&
        program.programRequirements.length
    ) {
        return { rows: program.programRequirements, source: 'programme' }
    }

    const legacy = await getDocs(
        collection(db, 'programs', programId, 'requiredDocs')
    )

    if (legacy.empty) {
        const rows = await loadDefaultProgramRequirements()
        return { rows, source: rows.length ? 'default' : 'none' }
    }

    return { source: 'programme', rows: legacy.docs.map(item => {
        const row = item.data() as any
        const isAgreement = row.type === 'agreement'
        return {
            key: item.id,
            title: row.title || item.id,
            kind: isAgreement ? 'agreement' : 'upload',
            ...(isAgreement
                ? { agreementId: row.agreementId || item.id }
                : {}),
            hasExpiry: Boolean(row.expiryRule),
            expiryMonths: row.expiryRule?.months ?? null,
            requiredAtApplication: Boolean(row.mandatory),
            ...(typeof row.isOnboarding === 'boolean'
                ? { isOnboarding: row.isOnboarding }
                : {})
        }
    }) }
}

// ROM owns the agreements and M&E sees everything; both come from the
// department roles (sub-departments inherit), never department flags.
const getDepartmentComplianceScope = async (
    departmentId: string
): Promise<DepartmentComplianceScope> => {
    const { roles, departments } = await loadDepartmentRoles()

    const isOnboarding =
        departmentHasRole(departmentId, 'rom', roles, departments)

    const isMonitoring =
        departmentHasRole(departmentId, 'monitoring', roles, departments)

    return {
        id: departmentId,
        isOnboarding,
        isMonitoring,
        canSeeOnboardingRequirements:
            isOnboarding || isMonitoring
    }
}

// Only agreements are held back from ordinary departments. The isOnboarding
// flag is not used: /programs sets it on every programme requirement.
export const isOnboardingComplianceRequirement = (
    requirement: ComplianceRequirement
) =>
    requirement.kind === 'agreement' ||
    requirement.type === 'agreement'

export const filterComplianceRequirementsForDepartment = (
    requirements: ComplianceRequirement[],
    scope: Pick<
        DepartmentComplianceScope,
        'canSeeOnboardingRequirements'
    >
) =>
    requirements.filter(requirement => {
        if (
            !isOnboardingComplianceRequirement(
                requirement
            )
        ) {
            return true
        }

        return scope.canSeeOnboardingRequirements
    })

export async function listAgreementTemplates() {
    const snapshot = await getDocs(
        collection(db, 'agreementTemplates')
    )

    return snapshot.docs
        .map(item =>
            mapAgreementTemplate(
                item.id,
                item.data()
            )
        )
        .filter(item => item.active)
}

export async function getAgreementTemplate(
    agreementIdValue: string
) {
    const agreementId =
        canonicalAgreementId(agreementIdValue)

    if (!agreementId) return null

    const snapshot = await getDoc(
        doc(
            db,
            'agreementTemplates',
            agreementId
        )
    )

    if (!snapshot.exists()) return null

    const template = mapAgreementTemplate(
        snapshot.id,
        snapshot.data()
    )

    return template.active ? template : null
}

export async function resolveComplianceRequirements(
    programId: string,
    options: ResolveOptions = {}
) {
    if (!programId) {
        return {
            requirements: [],
            agreements: [],
            departmentScope: null,
            source: 'none' as RequirementsSource
        }
    }

    const programSnapshot = await getDoc(
        doc(db, 'programs', programId)
    )

    if (!programSnapshot.exists()) {
        return {
            requirements: [],
            agreements: [],
            departmentScope: null,
            source: 'none' as RequirementsSource
        }
    }

    const program =
        programSnapshot.data() as any

    const agreements =
        await listAgreementTemplates()

    const { rows, source } =
        await loadProgramRequirementRows(
            programId,
            program
        )

    const programRequirements =
        normalizeComplianceRequirements(
            rows,
            agreements
        )

    if (options.departmentId) {
        const [
            setupUse,
            departmentScope
        ] = await Promise.all([
            loadDepartmentSetupUse(programId, agreements),
            getDepartmentComplianceScope(
                options.departmentId
            )
        ])

        const { departments } = await loadDepartmentRoles()
        const context: RequirementAccessContext = {
            lineage: departmentLineage(options.departmentId, departments),
            isMonitoring: departmentScope.isMonitoring,
            isRom: departmentScope.isOnboarding
        }

        const owned = resolveRequirementOwners(
            programRequirements,
            requirement => complianceRequirementKey(requirement, agreements),
            setupUse,
            isOnboardingComplianceRequirement
        )

        // Every department sees every programme upload (at least its status);
        // agreements stay with ROM and M&E.
        const visibleRequirements =
            filterComplianceRequirementsForDepartment(
                owned,
                departmentScope
            ).map(requirement => ({
                ...requirement,
                access: requirementAccessFor(
                    requirement,
                    isOnboardingComplianceRequirement(requirement),
                    context
                )
            }))

        return {
            requirements: visibleRequirements,

            // Do not expose agreement templates to ordinary departments.
            agreements:
                departmentScope.canSeeOnboardingRequirements
                    ? agreements
                    : [],

            departmentScope,
            source
        }
    }

    return {
        requirements: programRequirements,
        agreements,
        departmentScope: null,
        source
    }
}
