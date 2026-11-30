import dayjs, { Dayjs } from 'dayjs'
import {
    EMPTY_INCIDENTS,
    INCIDENT_INDICATORS,
    STATUTORY_TRAININGS,
    addIncidents,
    riskSectorFor,
    totalIncidents,
    type IncidentCounts,
    type IncidentReport,
    type RiskSector,
    type SmeSafetyRecord
} from '@/lib/hseSafety'

/* ---------- SMEs ---------- */

export type IncidentSme = {
    id: string
    participantId?: string
    programId?: string
    smmeName: string
    sector: string
}

const pickFirst = (...values: any[]) => {
    for (const value of values) {
        if (value !== undefined && value !== null && String(value).trim() !== '') return value
    }
    return ''
}

export const normalizeKey = (value: any) => String(value || '').trim().toLowerCase()

export const buildSmes = (appDocs: any[], participants: Map<string, any>): IncidentSme[] =>
    appDocs.map(snap => {
        const data = snap.data() || {}
        const participantId = pickFirst(data.participantId, data.participantDocId, data.incubateeId) || undefined
        const participant = participants.get(normalizeKey(participantId)) || participants.get(normalizeKey(snap.id))
        return {
            id: snap.id,
            participantId,
            programId: data.programId || undefined,
            smmeName: pickFirst(data.beneficiaryName, data.companyName, data.businessName, data.enterpriseName, data.name) || 'Unnamed SME',
            sector: pickFirst(participant?.sector, participant?.industry, participant?.businessSector, participant?.sectorName, data.sector) || 'Unspecified'
        }
    })

/* ---------- reporting period ---------- */

export type Period = { start: Dayjs; end: Dayjs; label: string; months: string[] }

/**
 * The months the topbar reporting period covers. Reports are monthly, so a
 * window that touches a month counts that whole month; months still to come
 * aren't expected to have a report yet. All time (no range) runs from the
 * earliest report, or the current month when there are none.
 */
export const periodFromRange = (range: [Dayjs, Dayjs] | null, earliestMonth?: string): Period => {
    const thisMonth = dayjs().startOf('month')
    const start = range ? range[0].startOf('month') : earliestMonth ? dayjs(`${earliestMonth}-01`) : thisMonth
    const end = range ? range[1].endOf('month') : thisMonth.endOf('month')
    const months: string[] = []
    for (let m = start; !m.isAfter(end) && !m.isAfter(thisMonth); m = m.add(1, 'month')) months.push(m.format('YYYY-MM'))
    const first = months[0] ? dayjs(`${months[0]}-01`) : start
    const last = months[months.length - 1] ? dayjs(`${months[months.length - 1]}-01`) : start
    const label = !range
        ? 'All time'
        : months.length <= 1
            ? first.format('MMM YYYY')
            : first.isSame(last, 'year')
                ? `${first.format('MMM')} – ${last.format('MMM YYYY')}`
                : `${first.format('MMM YYYY')} – ${last.format('MMM YYYY')}`
    return { start, end, label, months }
}

/** The month a new report defaults to: the period's last month, never a future one. */
export const defaultReportMonth = (period: Period) => (period.end.isAfter(dayjs()) ? dayjs() : period.end).startOf('month')

/* ---------- one SME's view for the period ---------- */

export type IncidentStatus = 'incidents' | 'zero' | 'partial' | 'missing'

export const STATUS_META: Record<IncidentStatus, { label: string; color: string; tone: 'danger' | 'success' | 'warning' | 'neutral' }> = {
    incidents: { label: 'Incidents', color: 'red', tone: 'danger' },
    zero: { label: 'Zero incidents', color: 'green', tone: 'success' },
    partial: { label: 'Months missing', color: 'orange', tone: 'warning' },
    missing: { label: 'Not reported', color: 'default', tone: 'neutral' }
}

export type IncidentView = {
    sme: IncidentSme
    riskSector: RiskSector
    record?: SmeSafetyRecord
    reports: Map<string, IncidentReport>
    counts: IncidentCounts
    total: number
    /** Lost time injuries and fatalities. */
    serious: number
    reported: number
    expected: number
    status: IncidentStatus
    trainingsDone: number
}

export const buildView = (
    sme: IncidentSme,
    period: Period,
    reports: Map<string, IncidentReport> | undefined,
    record: SmeSafetyRecord | undefined
): IncidentView => {
    const byMonth = reports || new Map<string, IncidentReport>()
    const inPeriod = period.months.map(m => byMonth.get(m)).filter(Boolean) as IncidentReport[]
    const counts = inPeriod.reduce<IncidentCounts>((acc, r) => addIncidents(acc, r), { ...EMPTY_INCIDENTS })
    const total = totalIncidents(counts)
    const reported = inPeriod.length
    const expected = period.months.length
    const status: IncidentStatus = total > 0 ? 'incidents' : reported === 0 ? 'missing' : reported < expected ? 'partial' : 'zero'
    return {
        sme,
        riskSector: record?.riskSector || riskSectorFor(sme.sector),
        record,
        reports: byMonth,
        counts,
        total,
        serious: counts.fatalities + counts.lti,
        reported,
        expected,
        status,
        trainingsDone: STATUTORY_TRAININGS.filter(t => record?.trainings?.[t.key]).length
    }
}

/** "1 LTI · 2 FAC", or '' when there were none. */
export const breakdownText = (counts: IncidentCounts) =>
    INCIDENT_INDICATORS.filter(i => counts[i.key] > 0)
        .map(i => `${counts[i.key]} ${i.short}`)
        .join(' · ')

/* ---------- toolbar state ---------- */

export type StatusSegment = 'all' | 'incidents' | 'zero' | 'missing'

export const SEGMENT_OPTIONS: { value: StatusSegment; label: string; tone: string }[] = [
    { value: 'all', label: 'All', tone: 'neutral' },
    { value: 'incidents', label: 'Incidents', tone: 'danger' },
    { value: 'zero', label: 'Zero incidents', tone: 'success' },
    { value: 'missing', label: 'Not reported', tone: 'warning' }
]

export const inSegment = (view: IncidentView, segment: StatusSegment) =>
    segment === 'all' ||
    (segment === 'missing' ? view.status === 'missing' || view.status === 'partial' : view.status === segment)

export type IncidentSort = 'incidents' | 'missing' | 'name'

export const sortViews = (views: IncidentView[], sort: IncidentSort) =>
    [...views].sort((a, b) => {
        if (sort === 'incidents') return b.serious - a.serious || b.total - a.total || a.sme.smmeName.localeCompare(b.sme.smmeName)
        if (sort === 'missing') return a.reported / (a.expected || 1) - b.reported / (b.expected || 1) || a.sme.smmeName.localeCompare(b.sme.smmeName)
        return a.sme.smmeName.localeCompare(b.sme.smmeName)
    })

export type DetailSection = 'incidents' | 'risk' | 'training'
