import { httpsCallable } from 'firebase/functions'
import { functions } from '@/firebase'
import type { WitnessSlot } from './witnessConfig'

export type WitnessMethod = 'in_person' | 'staff' | 'link'

export type WitnessStaffOption = { uid: string; name: string; role: string }

export type WitnessRequestView = {
    state: 'pending' | 'signed' | 'expired' | 'replaced'
    method: WitnessMethod
    slot: WitnessSlot
    agreementTitle: string
    companyName?: string
    /** Who signed: the SME's name, or Lepharo Incubation Programme. */
    party: string
    signerName?: string | null
    signerSignedAt?: string | null
    signerSignatureURL?: string | null
    signedFileURL?: string | null
    witnessName: string
    requiresStaffSignIn: boolean
    isStaffSelf: boolean
    savedSignatureURL?: string | null
}

const call = <I, O>(name: string) => (data: I) =>
    httpsCallable<I, O>(functions, name)(data).then(result => result.data)

export const listWitnessStaff = call<
    { applicationId: string; agreementId: string; slot: WitnessSlot },
    { centreName: string | null; staff: WitnessStaffOption[] }
>('listAgreementWitnessStaff')

export const requestWitness = call<
    {
        applicationId: string
        agreementId: string
        slot: WitnessSlot
        mode: WitnessMethod
        witnessName?: string
        witnessEmail?: string
        staffUid?: string
        signatureDataUrl?: string
    },
    { status: 'signed' | 'pending'; witnessName: string; emailed?: boolean }
>('requestAgreementWitness')

export const getWitnessRequest = call<{ token: string }, WitnessRequestView>(
    'getAgreementWitnessRequest'
)

export const signAsWitness = call<
    {
        token: string
        confirmed: boolean
        witnessName?: string
        signatureDataUrl?: string
        useSavedSignature?: boolean
    },
    { status: 'signed' }
>('signAgreementAsWitness')

/** Plain words for the errors these functions raise. */
export const witnessErrorText = (error: any) => {
    const text = String(error?.message || '').replace(/^FirebaseError:\s*/, '')
    return text && text !== 'internal' ? text : 'Something went wrong. Please try again.'
}
