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
