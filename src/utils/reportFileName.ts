// File names for exported reports: "<Programme> <Report> - <Period>", e.g.
//   SRMCDT M&E Report - November 2026
//   All Programmes M&E Report - Jul-Sep 2026
//   Tharisa Executive Report - Oct 2026-Mar 2027
// The extension is added by the exporter.

import dayjs, { type Dayjs } from 'dayjs'

/**
 * Whole months: "November 2026", "Jul-Sep 2026" or "Nov 2026-Jan 2027".
 * Other ranges (a week, a custom span): "23-29 November 2026" or "28 Oct-3 Nov 2026".
 */
export const reportPeriodName = (start: Dayjs | Date | string, end: Dayjs | Date | string) => {
    const from = dayjs(start)
    const to = dayjs(end)
    const wholeMonths = from.isSame(from.startOf('month'), 'day') && to.isSame(to.endOf('month'), 'day')
    if (!wholeMonths) {
        if (from.isSame(to, 'day')) return from.format('D MMMM YYYY')
        if (from.isSame(to, 'month')) return `${from.format('D')}-${to.format('D MMMM YYYY')}`
        if (from.isSame(to, 'year')) return `${from.format('D MMM')}-${to.format('D MMM YYYY')}`
        return `${from.format('D MMM YYYY')}-${to.format('D MMM YYYY')}`
    }
    if (from.isSame(to, 'month')) return from.format('MMMM YYYY')
    if (from.isSame(to, 'year')) return `${from.format('MMM')}-${to.format('MMM YYYY')}`
    return `${from.format('MMM YYYY')}-${to.format('MMM YYYY')}`
}

/** Programme name without a trailing "Project"/"Programme"; "All Programmes" when none. */
export const programmeShortName = (name?: string | null) => {
    const clean = String(name ?? '').replace(/\s+/g, ' ').trim()
    if (!clean) return 'All Programmes'
    return clean.replace(/\s+(Project|Programme|Program)$/i, '') || clean
}

/** Removes characters Windows and macOS do not allow in file names. */
const safe = (value: string) =>
    value
        .replace(/[\\/:*?"<>|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

export const reportFileName = (opts: {
    programme?: string | null
    report: string
    start: Dayjs | Date | string
    end: Dayjs | Date | string
}) => safe(`${programmeShortName(opts.programme)} ${opts.report} - ${reportPeriodName(opts.start, opts.end)}`)
