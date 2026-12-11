import { useEffect, useState } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '@/firebase'
import { canonicalAgreementId } from '@/services/complianceResolver'

/**
 * Which agreements carry witness lines, and where a witness's details live.
 *
 * Each signing party can have a witness line under their signature:
 *  - incubatee: the SME's signature (witnessName, witnessSignatureURL, ...)
 *  - incubator: Lepharo's signature (romWitnessName, romWitnessSignatureURL, ...)
 *
 * Built-in agreements know their own lines. Any other agreement gets them from
 * its template in Compliance > Agreement Templates ("Witness lines"), so a new
 * document only needs its layout to print the fields read by readWitness().
 * functions/src/agreementWitnessConfig.ts mirrors this file for the server.
 */
export type WitnessSlot = 'incubatee' | 'incubator'

export const WITNESS_SLOTS: WitnessSlot[] = ['incubatee', 'incubator']

export const WITNESS_SLOT_LABEL: Record<WitnessSlot, string> = {
    incubatee: 'SME witness',
    incubator: 'Lepharo witness'
}

export const BUILT_IN_WITNESS_SLOTS: Record<string, WitnessSlot[]> = {
    'pre-incubation-contract': ['incubatee'],
    moa: ['incubatee', 'incubator']
}

const isSlot = (value: unknown): value is WitnessSlot => value === 'incubatee' || value === 'incubator'

/** A template's own setting wins; otherwise the built-in default; otherwise none. */
export function witnessSlotsFor (agreementId: string, templateWitnesses?: unknown): WitnessSlot[] {
    if (Array.isArray(templateWitnesses)) return templateWitnesses.filter(isSlot)
    return BUILT_IN_WITNESS_SLOTS[canonicalAgreementId(agreementId)] || []
}

/** Field names on the agreement record for one witness line. */
export const witnessFieldNames = (slot: WitnessSlot) => {
    const prefix = slot === 'incubator' ? 'romWitness' : 'witness'
    return {
        name: `${prefix}Name`,
        signatureURL: `${prefix}SignatureURL`,
        signedAt: `${prefix}SignedAt`,
        status: `${prefix}Status`,
        method: `${prefix}Method`
    }
}

export type WitnessState = {
    name?: string
    signatureURL?: string
    signedAt?: string
    /** signed: on the document. pending: asked, not yet signed. undefined: nobody named. */
    status?: 'signed' | 'pending'
    method?: string
}

export function readWitness (meta: any, slot: WitnessSlot): WitnessState {
    const f = witnessFieldNames(slot)
    const signatureURL = meta?.[f.signatureURL] ? String(meta[f.signatureURL]) : undefined
    return {
        name: meta?.[f.name] ? String(meta[f.name]) : undefined,
        signatureURL,
        signedAt: meta?.[f.signedAt] ? String(meta[f.signedAt]) : undefined,
        status: signatureURL ? 'signed' : meta?.[f.status] === 'pending' ? 'pending' : undefined,
        method: meta?.[f.method] ? String(meta[f.method]) : undefined
    }
}

/** Whether the party a witness line belongs to has signed yet (a witness signs after them). */
export function partyHasSigned (meta: any, slot: WitnessSlot): boolean {
    if (!meta) return false
    if (slot === 'incubator') {
        return Boolean(meta.romSigned || meta.romSignatureURL || meta.romSignatureUrl || meta.romSignedAt)
    }
    return Boolean(
        meta.participantSigned ||
        meta.participantSignatureURL ||
        meta.participantSignedAt ||
        (meta.signed && (meta.signatureURL || meta.userSignatureURL || meta.signerName))
    )
}

/** Witness lines that still need someone: the party signed, the witness hasn't. */
export function openWitnessSlots (agreementId: string, meta: any, templateWitnesses?: unknown): WitnessSlot[] {
    return witnessSlotsFor(agreementId, templateWitnesses).filter(
        slot => partyHasSigned(meta, slot) && readWitness(meta, slot).status !== 'signed'
    )
}

// Templates change rarely; read them once per page load.
let templatesPromise: Promise<Record<string, WitnessSlot[] | undefined>> | null = null

function loadTemplateWitnesses () {
    if (!templatesPromise) {
        templatesPromise = getDocs(collection(db, 'agreementTemplates'))
            .then(snap => {
                const map: Record<string, WitnessSlot[] | undefined> = {}
                snap.forEach(d => {
                    const data = d.data() as any
                    const id = canonicalAgreementId(data.agreementId || d.id)
                    if (Array.isArray(data.witnesses)) map[id] = data.witnesses.filter(isSlot)
                })
                return map
            })
            .catch(() => {
                templatesPromise = null
                return {}
            })
    }
    return templatesPromise
}

/** (agreementId) => witness lines, including what admins set on templates. */
export function useWitnessSlots () {
    const [templates, setTemplates] = useState<Record<string, WitnessSlot[] | undefined>>({})
    useEffect(() => {
        let live = true
        void loadTemplateWitnesses().then(map => live && setTemplates(map))
        return () => {
            live = false
        }
    }, [])
    return (agreementId: string) => {
        const id = canonicalAgreementId(agreementId)
        return witnessSlotsFor(id, templates[id])
    }
}
