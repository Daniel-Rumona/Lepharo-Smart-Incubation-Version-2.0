import { useEffect, useSyncExternalStore } from 'react'
import { collection, documentId, getDocs, query, where } from 'firebase/firestore'
import { db } from '@/firebase'

/**
 * Where an SME's picture can be stored. Logins keep it on users/{uid}.photoURL
 * (older ones as photoUrl); applications and participant records may carry an
 * uploaded company logo under one of the logo names. Every page that shows an
 * SME avatar reads the same fields in the same order, so an SME shows the same
 * picture everywhere.
 */
const PHOTO_FIELDS = ['photoURL', 'photoUrl', 'logoUrl', 'logoURL', 'companyLogoUrl'] as const

/** The first picture on any of the given records, in the order given. */
export const photoOf = (...records: Array<Record<string, any> | null | undefined>): string | undefined => {
    for (const record of records) {
        if (!record) continue
        for (const field of PHOTO_FIELDS) {
            const value = record[field]
            if (typeof value === 'string' && value.trim()) return value.trim()
        }
    }
    return undefined
}

const chunks = <T,>(items: T[], size: number) => {
    const out: T[][] = []
    for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
    return out
}

export type SmePhotoRef = { participantId?: string | null; email?: string | null; uid?: string | null }

/**
 * Profile photos for many SMEs at once, from their logins: users by uid, then
 * by participantId, in batches of 30, then by email for the rest (until Phase
 * 4 of docs/sme-identity-migration-plan.md). Keyed 'u:<uid>', 'p:<participantId>'
 * and 'e:<email>'. Reads every picture field (lib/smePhoto). One query per 30
 * SMEs, so call it after the list is on screen. A failed lookup means no photo.
 */
export const lookupSmePhotos = async (
    items: Array<{ participantId?: string | null; email?: string | null; uid?: string | null }>
): Promise<Map<string, string>> => {
    const found = new Map<string, string>()
    const has = (item: { participantId?: string | null; uid?: string | null }) =>
        found.has(`u:${item.uid}`) || found.has(`p:${item.participantId}`)
    try {
        const byUid = Array.from(new Set(items.map(item => String(item.uid || '').trim()).filter(Boolean)))
        // On its own: a role that may not read users by id still gets the other lookups.
        try {
            for (const ids of chunks(byUid, 30)) {
                const snap = await getDocs(query(collection(db, 'users'), where(documentId(), 'in', ids)))
                snap.docs.forEach(userDoc => {
                    const photo = photoOf(userDoc.data() as any)
                    if (photo) found.set(`u:${userDoc.id}`, photo)
                })
            }
        } catch (error) {
            console.warn('Unable to load SME photos by login.', error)
        }
        const byParticipant = Array.from(new Set(items
            .filter(item => !has(item))
            .map(item => String(item.participantId || '').trim())
            .filter(Boolean)))
        for (const ids of chunks(byParticipant, 30)) {
            const snap = await getDocs(query(collection(db, 'users'), where('participantId', 'in', ids)))
            snap.docs.forEach(userDoc => {
                const data = userDoc.data() as any
                const photo = photoOf(data)
                if (photo && data.participantId && !found.has(`p:${data.participantId}`)) found.set(`p:${data.participantId}`, photo)
            })
        }
        const byEmail = Array.from(new Set(items
            .filter(item => !has(item))
            .map(item => String(item.email || '').trim().toLowerCase())
            .filter(email => email.includes('@'))))
        for (const emails of chunks(byEmail, 30)) {
            const snap = await getDocs(query(collection(db, 'users'), where('email', 'in', emails)))
            snap.docs.forEach(userDoc => {
                const data = userDoc.data() as any
                const photo = photoOf(data)
                const email = String(data?.email || '').trim().toLowerCase()
                if (photo && email && !found.has(`e:${email}`)) found.set(`e:${email}`, photo)
            })
        }
    } catch (error) {
        console.warn('Unable to load SME photos.', error)
    }
    return found
}

/** The photo lookupSmePhotos found for one SME, if any. */
export const photoFrom = (
    found: Map<string, string>,
    item: { participantId?: string | null; email?: string | null; uid?: string | null }
) =>
    (item.uid ? found.get(`u:${item.uid}`) : undefined) ||
    found.get(`p:${item.participantId}`) ||
    found.get(`e:${String(item.email || '').trim().toLowerCase()}`)

/* --- Shared, batched photos for avatars ------------------------------------ */
// Every avatar that asks for an SME's photo joins one queue; the queue is
// looked up together shortly after, one query per 30 SMEs, and the answers
// are kept for the session so moving between pages costs nothing. An SME
// with no photo is remembered too, so it is not asked for again.

const keyOf = (ref: SmePhotoRef) =>
    [ref.uid && `u:${ref.uid}`, ref.participantId && `p:${ref.participantId}`, ref.email && `e:${String(ref.email).trim().toLowerCase()}`]
        .filter(Boolean)
        .join('|')

const answers = new Map<string, string | null>()
const queued = new Map<string, SmePhotoRef>()
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setTimeout> | null = null

const flush = async () => {
    timer = null
    const batch = Array.from(queued.entries())
    queued.clear()
    if (!batch.length) return
    const found = await lookupSmePhotos(batch.map(([, ref]) => ref))
    batch.forEach(([key, ref]) => answers.set(key, photoFrom(found, ref) || null))
    listeners.forEach(listener => listener())
}

const request = (ref: SmePhotoRef) => {
    const key = keyOf(ref)
    if (!key || answers.has(key) || queued.has(key)) return
    queued.set(key, ref)
    if (!timer) timer = setTimeout(flush, 40)
}

const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/**
 * An SME's photo from its login, looked up with every other avatar on screen.
 * Undefined until found, and when there is none; pass null to skip.
 */
export const useSmePhoto = (ref: SmePhotoRef | null | undefined): string | undefined => {
    const key = ref ? keyOf(ref) : ''
    useEffect(() => {
        if (ref && key) request(ref)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key])
    return useSyncExternalStore(subscribe, () => (key ? answers.get(key) ?? undefined : undefined))
}
