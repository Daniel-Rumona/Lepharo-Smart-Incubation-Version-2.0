// HSE safety records: monthly incident statistics, the baseline risk
// assessment per SME (grouped by sector), and OHS statutory training.
//
// Collections (staff-only by the firestore.rules catch-all):
//  - hseIncidentReports/{applicationId}_{YYYY-MM}: one report per SME per month.
//  - hseSmeSafety/{applicationId}: the SME's risk assessment and training record.

export type IncidentIndicatorKey = 'fatalities' | 'lti' | 'mtc' | 'fac' | 'nearMisses' | 'propertyDamage'

export const INCIDENT_INDICATORS: { key: IncidentIndicatorKey; label: string; short: string; measurement: string }[] = [
    { key: 'fatalities', label: 'Fatalities', short: 'Fatalities', measurement: 'Number of work-related deaths' },
    { key: 'lti', label: 'Lost Time Injuries (LTI)', short: 'LTI', measurement: 'Injuries resulting in lost work time' },
    { key: 'mtc', label: 'Medical Treatment Cases (MTC)', short: 'MTC', measurement: 'Injuries requiring medical treatment' },
    { key: 'fac', label: 'First Aid Cases (FAC)', short: 'FAC', measurement: 'Injuries treated with first aid' },
    { key: 'nearMisses', label: 'Near Misses', short: 'Near misses', measurement: 'Events that could have caused injury or damage' },
    { key: 'propertyDamage', label: 'Property Damage', short: 'Property damage', measurement: 'Number of damage incidents' }
]

export type IncidentCounts = Record<IncidentIndicatorKey, number>

export const EMPTY_INCIDENTS: IncidentCounts = { fatalities: 0, lti: 0, mtc: 0, fac: 0, nearMisses: 0, propertyDamage: 0 }

export type IncidentReport = IncidentCounts & {
    id: string
    applicationId: string
    participantId?: string | null
    programId?: string | null
    smmeName?: string
    /** YYYY-MM */
    month: string
    notes?: string
}

export const incidentReportId = (applicationId: string, month: string) => `${applicationId}_${month}`

export const countsOf = (data: any): IncidentCounts =>
    INCIDENT_INDICATORS.reduce((acc, i) => ({ ...acc, [i.key]: Math.max(0, Number(data?.[i.key]) || 0) }), { ...EMPTY_INCIDENTS })

export const totalIncidents = (c: IncidentCounts) => INCIDENT_INDICATORS.reduce((sum, i) => sum + (c[i.key] || 0), 0)

export const addIncidents = (a: IncidentCounts, b: IncidentCounts): IncidentCounts =>
    INCIDENT_INDICATORS.reduce((acc, i) => ({ ...acc, [i.key]: a[i.key] + b[i.key] }), { ...EMPTY_INCIDENTS })

/** "Zero Incidents": a report was filed and every indicator is 0. */
export const isZeroIncident = (c: IncidentCounts) => totalIncidents(c) === 0

/* ---------- baseline risk assessment sectors ---------- */

export const RISK_SECTORS = [
    'Construction',
    'Agriculture',
    'Wholesale and Retail Trade',
    'Information Technology',
    'Electricity, Gas and Water',
    'Manufacturing',
    'Mining',
    'Engineering',
    'Green Economy',
    'Mining Supply',
    'Supply Chain Industry',
    'Transport, Storage and Communication',
    'Textile',
    'Automotive',
    'Tourism and Hospitality',
    'Other'
] as const

export type RiskSector = (typeof RISK_SECTORS)[number]

// Most specific first: "mining supply" must win over "mining".
const SECTOR_KEYWORDS: [RiskSector, string[]][] = [
    ['Mining Supply', ['mining supply', 'mine supply', 'mining services']],
    ['Mining', ['mining', 'mine', 'quarry']],
    ['Construction', ['construction', 'building', 'civil']],
    ['Agriculture', ['agri', 'farm', 'forestry', 'fishing']],
    ['Wholesale and Retail Trade', ['wholesale', 'retail', 'trade', 'shop']],
    ['Information Technology', ['information technology', ' ict ', ' it ','software', 'tech', 'digital']],
    ['Electricity, Gas and Water', ['electric', 'gas', 'water', 'energy', 'utilit']],
    ['Green Economy', ['green', 'renewable', 'solar', 'recycl', 'environment']],
    ['Supply Chain Industry', ['supply chain', 'procurement', 'distribution']],
    ['Transport, Storage and Communication', ['transport', 'logistic', 'storage', 'communication', 'courier']],
    ['Textile', ['textile', 'clothing', 'apparel', 'garment', 'fashion']],
    ['Automotive', ['automotive', 'motor', 'vehicle', 'auto ']],
    ['Tourism and Hospitality', ['tourism', 'hospitality', 'hotel', 'catering', 'restaurant', 'food service']],
    ['Engineering', ['engineering']],
    ['Manufacturing', ['manufactur', 'production', 'fabricat']]
]

/** Maps a free-text profile sector onto the baseline risk assessment list. */
export const riskSectorFor = (sector?: string | null): RiskSector => {
    const s = ` ${String(sector || '').toLowerCase().trim()} `
    if (!s.trim()) return 'Other'
    const exact = RISK_SECTORS.find(r => r.toLowerCase() === s.trim())
    if (exact) return exact
    for (const [target, words] of SECTOR_KEYWORDS) {
        if (words.some(w => s.includes(w))) return target
    }
    return 'Other'
}

/* ---------- OHS statutory training ---------- */

export type StatutoryTrainingKey =
    | 'legalLiability'
    | 'hira'
    | 'safetyPrinciples'
    | 'fireFighting'
    | 'firstAid'
    | 'hseRep'

export const STATUTORY_TRAININGS: { key: StatutoryTrainingKey; label: string; short: string }[] = [
    { key: 'legalLiability', label: 'Legal Liability for Directors', short: 'Legal liability' },
    { key: 'hira', label: 'Hazard Identification & Risk Assessment', short: 'HIRA' },
    { key: 'safetyPrinciples', label: 'Safety Practice and Principles for Directors', short: 'Safety principles' },
    { key: 'fireFighting', label: 'Fire Fighting Training', short: 'Fire fighting' },
    { key: 'firstAid', label: 'Basic First Aid Training', short: 'First aid' },
    { key: 'hseRep', label: 'HSE Rep Training', short: 'HSE rep' }
]

export type SmeSafetyRecord = {
    id: string
    applicationId: string
    participantId?: string | null
    programId?: string | null
    /** HSE's pick from RISK_SECTORS; falls back to the profile sector. */
    riskSector?: RiskSector | null
    riskAssessmentDone?: boolean
    riskAssessmentDate?: any
    trainings?: Partial<Record<StatutoryTrainingKey, boolean>>
}
