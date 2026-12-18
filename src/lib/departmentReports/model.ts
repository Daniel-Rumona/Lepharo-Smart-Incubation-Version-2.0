// Department reports: one structure for every department, with the
// department's own work in section 5.
//
//   1. Summary            headline figures and what they mean
//   2. KPIs               the department's KPI tracker rows for the period
//   3. Intervention delivery
//   4. Evidence (MOVs)
//   5. <the department's own activity>, e.g. HSE jobs and incidents
//   6. Issues and next steps
//   7. Sign-off
//
// Builders produce a DepartmentReport (plain data); the exporters turn it into
// PDF, PowerPoint and Word. Sections are generic (tiles, charts, tables, notes)
// so a department module never touches the file formats.

import type { Dayjs } from 'dayjs'
import type { ReportFunder } from '@/lib/reportTemplates'
import type { DepartmentRoleKey } from '@/services/departmentRoleLogic'

export type ReportTile = { label: string; value: string | number; note?: string }

export type ReportChart = {
    title: string
    type: 'bar' | 'column' | 'line' | 'pie' | 'doughnut' | 'stacked'
    labels: string[]
    series: { name: string; values: number[] }[]
    caption?: string
    /** Values are rand amounts. */
    money?: boolean
}

export type ReportTable = {
    title?: string
    head: string[]
    body: (string | number)[][]
    /** Last row is a total (bold). */
    totalRow?: boolean
    note?: string
    /** Slides show only this many rows (long per-SME lists); PDF and Word show all. */
    deckRows?: number
}

export type ReportSection = {
    key: string
    title: string
    intro?: string
    tiles?: ReportTile[]
    charts?: ReportChart[]
    tables?: ReportTable[]
    notes?: string[]
    /** Shown instead of the content when the period has nothing to report. */
    empty?: string
}

export type KpiReportRow = {
    label: string
    period: string
    target: string
    actual: string
    percent: string
    status: string
}

export type DepartmentReport = {
    /** Cover wording when this isn't a department report (e.g. a training report). */
    labels?: { title?: string; reportType?: string; subtitle?: string }
    meta: {
        departmentId: string
        departmentName: string
        role: DepartmentRoleKey | null
        programmeId: string | null
        /** Null when the report covers every programme. */
        programmeName: string | null
        periodLabel: string
        start: string
        end: string
        preparedBy: string
        generatedAt: string
    }
    /** Section 1: headline figures and a few plain sentences. */
    headline: ReportTile[]
    summary: string[]
    /** Section 2 (left out when absent). */
    kpis?: { rows: KpiReportRow[]; note: string }
    /** Sections 3 and 4. */
    delivery?: ReportSection
    evidence?: ReportSection
    /** Numbered parts in place of delivery / evidence / activity, for reports with their own structure. */
    parts?: Array<{ title: string; sections: ReportSection[] }>
    /** Section 5: the department's own work (empty for departments without a module). */
    activity: ReportSection[]
    activityTitle: string
    /** Section 6. */
    issues: string[]
    nextSteps: string[]
    funders: ReportFunder[]
}

/** What every builder gets. */
export type ReportContext = {
    departmentId: string
    departmentName: string
    role: DepartmentRoleKey | null
    programId: string | null
    programmeName: string | null
    start: Dayjs
    end: Dayjs
    /** Control accounts are hidden from reports unless the viewer may see them. */
    viewerEmail?: string | null
}

/** A department module's contribution: section 5, plus lines for sections 1 and 6. */
export type ModuleResult = {
    sections: ReportSection[]
    headline?: ReportTile[]
    highlights?: string[]
    issues?: string[]
    nextSteps?: string[]
}

export type DepartmentModule = {
    title: string
    build: (ctx: ReportContext) => Promise<ModuleResult>
}

// ---- small shared formatters ----

export const nf = (n: number | null | undefined) =>
    n == null || Number.isNaN(n) ? '—' : new Intl.NumberFormat('en-ZA', { maximumFractionDigits: 1 }).format(n)

export const money = (n: number | null | undefined) =>
    n == null || Number.isNaN(n)
        ? '—'
        : new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 }).format(n)

export const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0)

export const plural = (n: number, one: string, many = `${one}s`) => `${nf(n)} ${n === 1 ? one : many}`

/** Dates may be Timestamps, {seconds} maps, Dates or ISO strings. */
export const toDate = (v: any): Date | null => {
    if (!v) return null
    if (typeof v?.toDate === 'function') return v.toDate()
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v
    if (typeof v === 'object' && Number.isFinite(v.seconds)) return new Date(v.seconds * 1000)
    if (typeof v === 'string' || typeof v === 'number') {
        const d = new Date(v)
        return Number.isNaN(d.getTime()) ? null : d
    }
    return null
}

export const within = (d: Date | null, start: Dayjs, end: Dayjs) =>
    !!d && d.getTime() >= start.valueOf() && d.getTime() <= end.valueOf()

export const norm = (v: unknown) => String(v ?? '').trim()

/**
 * A department's short name for file names: "HSE (Health, Safety & Environment)
 * and Labour Compliance" → "HSE", "Recruitment, Onboarding & Maintenance (ROM)"
 * → "ROM"; names without an abbreviation stay as they are.
 */
export const shortDepartmentName = (name: string) =>
    name.match(/^([A-Z][A-Z&]{1,9})\s*\(/)?.[1] || name.match(/\(([A-Z][A-Z&]{1,9})\)\s*$/)?.[1] || name
