import { useEffect, useState } from 'react'
import { doc, getDoc, onSnapshot } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import type { Dayjs } from 'dayjs'
import { db, functions } from '@/firebase'
import {
    ALL_PROGRAMMES_SUMMARY_ID,
    PROGRAMME_SUMMARIES_COLLECTION,
    emptyLifecycleCounts,
    emptyPackCounts,
    monthKeysBetween,
    sumMonths,
    type LifecycleCounts,
    type PackCounts,
    type ProgrammeSummary
} from '@twin/programmeSummary'

/**
 * Programme summaries: one saved record per programme (and one for all of them)
 * with the counts dashboards, reports and funder views need, rebuilt hourly
 * through the working day by functions/src/programmeSummary.ts.
 *
 *   const { summary, loading } = useProgrammeSummary(activeProgramId)   // in a component
 *   const summary = await getProgrammeSummary(programId)                 // anywhere else
 *
 * Read one document instead of downloading and adding up whole collections.
 * Fields are documented on ProgrammeSummary (functions/src/twin/programmeSummary.ts).
 */
export type { LifecycleCounts, PackCounts, ProgrammeSummary }
export { emptyLifecycleCounts, emptyPackCounts, monthKeysBetween, sumMonths, ALL_PROGRAMMES_SUMMARY_ID }

/** The summary's document id: the programme's id, or "all" for every programme. */
export const programmeSummaryId = (programId?: string | null) => {
    const id = String(programId ?? '').trim()
    return id && id !== 'all' ? id : ALL_PROGRAMMES_SUMMARY_ID
}

const summaryRef = (programId?: string | null) =>
    doc(db, PROGRAMME_SUMMARIES_COLLECTION, programmeSummaryId(programId))

/** One read. Null when no summary has been built yet (or it cannot be read). */
export async function getProgrammeSummary(programId?: string | null): Promise<ProgrammeSummary | null> {
    try {
        const snapshot = await getDoc(summaryRef(programId))
        return snapshot.exists() ? (snapshot.data() as ProgrammeSummary) : null
    } catch (error) {
        console.warn('Could not read the programme summary', error)
        return null
    }
}

/**
 * The live summary for a programme ("all" or nothing for every programme). Shows the
 * locally cached copy straight away, then updates when a newer one is saved.
 */
export function useProgrammeSummary(programId?: string | null) {
    const id = programmeSummaryId(programId)
    const [state, setState] = useState<{ id: string; summary: ProgrammeSummary | null; loading: boolean; error: unknown }>({
        id,
        summary: null,
        loading: true,
        error: null
    })

    useEffect(() => {
        setState({ id, summary: null, loading: true, error: null })
        return onSnapshot(
            summaryRef(id),
            snapshot =>
                setState({
                    id,
                    summary: snapshot.exists() ? (snapshot.data() as ProgrammeSummary) : null,
                    loading: false,
                    error: null
                }),
            error => setState({ id, summary: null, loading: false, error })
        )
    }, [id])

    // Never hand back the previous programme's summary while the next one loads.
    return state.id === id ? state : { id, summary: null, loading: true, error: null }
}

/** Staff "refresh now": rebuilds the summaries (at most every two minutes) and resolves when saved. */
export async function refreshProgrammeSummaries(): Promise<{ refreshed: boolean; calculatedAt?: string }> {
    const result = await httpsCallable<unknown, { refreshed: boolean; calculatedAt?: string }>(
        functions,
        'refreshProgrammeSummaries'
    )()
    return result.data
}

/**
 * The months a reporting window covers, when it covers whole months only: the
 * summary counts by month, so it answers those exactly. A window that starts or
 * ends mid-month returns 'partial' (count live instead); no window means all time.
 */
export function wholeMonthsOf(range: [Dayjs, Dayjs] | null): { fromMonth: string; toMonth: string } | null | 'partial' {
    if (!range) return null
    const [from, to] = range
    const startsOnMonth = from.isSame(from.startOf('month'), 'second')
    const endsOnMonth = to.isSame(to.endOf('month'), 'second')
    if (!startsOnMonth || !endsOnMonth) return 'partial'
    return { fromMonth: from.format('YYYY-MM'), toMonth: to.format('YYYY-MM') }
}

/** Lifecycle counts for a reporting window from a summary, or null when the window is part of a month. */
export function interventionCountsFor(summary: ProgrammeSummary, range: [Dayjs, Dayjs] | null): LifecycleCounts | null {
    const months = wholeMonthsOf(range)
    if (months === 'partial') return null
    return months ? sumMonths(summary.interventions.byMonth, emptyLifecycleCounts, months) : summary.interventions.totals
}

/** How old a summary is, for an "Updated …" label. */
export const summaryAgeMinutes = (summary: Pick<ProgrammeSummary, 'calculatedAt'> | null) => {
    const at = summary ? Date.parse(summary.calculatedAt) : NaN
    return Number.isFinite(at) ? Math.max(0, Math.round((Date.now() - at) / 60000)) : null
}
