// One way to count MOVs, on every page.
//
//   1. "MOVs" always means individual MOVs (one per completed intervention).
//   2. A MOV belongs to its pack's month. One not submitted to the CC yet
//      belongs to its due month - the month the HOD would pack it into.
//   3. Packs are always labelled as packs, with the MOVs inside:
//      "4 packs (50 MOVs)".
//
// A pack is never counted as a MOV, and never "1" when its item list is missing.

import dayjs, { type Dayjs } from 'dayjs'
import { resolveMovDueMonth } from '@/routes/operations/movs/movData'

export type CountRange = [Dayjs, Dayjs] | null

const clean = (value: unknown) => String(value ?? '').trim()

/** Does a YYYY-MM month overlap the range? No range (All time) or no month: yes. */
export const monthInRange = (month: string | null | undefined, range: CountRange): boolean => {
    if (!range) return true
    const m = clean(month)
    if (!m) return true
    const start = dayjs(`${m}-01`)
    if (!start.isValid()) return true
    return !start.endOf('month').isBefore(range[0].startOf('day')) && !start.isAfter(range[1].endOf('day'))
}

/** Ids of the MOVs a pack holds: its movIds, else the ids in its snapshot. */
export const packMovIds = (pack: any): string[] => {
    const fromIds: any[] = Array.isArray(pack?.movIds) ? pack.movIds : []
    const snapshot: any[] = pack?.interventions || pack?.interventionsSnapshot || []
    const ids = (fromIds.length ? fromIds : snapshot.map(m => m?.id)).map(clean).filter(Boolean)
    return Array.from(new Set(ids))
}

/** How many MOVs a pack holds. 0, never 1, when the pack lists none. */
export const packMovCount = (pack: any): number => {
    const ids = packMovIds(pack).length
    if (ids) return ids
    const total = Number(pack?.totalItems)
    return Number.isFinite(total) && total > 0 ? total : 0
}

/** MOV id -> the pack it is in. A MOV re-submitted later lives in the latest pack. */
export const indexPacksByMov = (packs: any[]): Map<string, any> => {
    const created = (p: any) => {
        const v = p?.createdAt
        return typeof v?.toMillis === 'function' ? v.toMillis() : v instanceof Date ? v.getTime() : typeof v?.seconds === 'number' ? v.seconds * 1000 : 0
    }
    const index = new Map<string, any>()
    for (const pack of packs) {
        for (const id of packMovIds(pack)) {
            const existing = index.get(id)
            if (!existing || created(pack) >= created(existing)) index.set(id, pack)
        }
    }
    return index
}

/** The month a MOV counts in: its pack's month, else its due month. */
export const movCountMonth = (mov: any, pack?: any): string | null => clean(pack?.month) || resolveMovDueMonth(mov)

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** "4 packs (50 MOVs)" */
export const packsWithMovs = (packs: number, movs: number) => `${plural(packs, 'pack')} (${plural(movs, 'MOV')})`

/** "50 MOVs" */
export const movsLabel = (movs: number) => plural(movs, 'MOV')
