// Builds a department's report: the common sections, plus the department's
// own section 5 chosen by its role (HSE, Training Academy, ...). Departments
// without a module get the common sections only.

import type { Dayjs } from 'dayjs'
import { doc, getDoc } from 'firebase/firestore'
import { db } from '@/firebase'
import { getDepartmentRole, type DepartmentRoleKey } from '@/services/departmentRoleLogic'
import { loadDepartmentRoles } from '@/services/departmentRoles'
import { loadReportFunders } from '@/utils/reportFunders'
import { reportPeriodName } from '@/utils/reportFileName'
import { buildDelivery, buildEvidence, buildKpis, departmentFamily } from './common'
import { norm, plural, shortDepartmentName, type DepartmentModule, type ModuleResult, type DepartmentReport, type ReportContext, type ReportSection, type ReportTile } from './model'
import { financialComplianceModule } from './modules/financialCompliance'
import { hrModule } from './modules/hr'
import { hseModule } from './modules/hse'
import { inhouseFinanceModule } from './modules/inhouseFinance'
import { marketLinkagesModule } from './modules/marketLinkages'
import { stakeholderModule } from './modules/stakeholder'
import { trainingModule } from './modules/training'

export const DEPARTMENT_MODULES: Partial<Record<DepartmentRoleKey, DepartmentModule>> = {
    hse: hseModule,
    training: trainingModule,
    inhouseFinance: inhouseFinanceModule,
    financialCompliance: financialComplianceModule,
    hr: hrModule,
    marketLinkages: marketLinkagesModule,
    stakeholder: stakeholderModule
}

export type BuildDepartmentReportParams = {
    departmentId: string
    /** Null or empty for every programme. */
    programId?: string | null
    start: Dayjs
    end: Dayjs
    preparedBy: string
    viewerEmail?: string | null
}

const programmeNameOf = async (programId: string | null) => {
    if (!programId) return null
    try {
        const snap = await getDoc(doc(db, 'programs', programId))
        if (snap.exists()) return norm((snap.data() as any).name) || programId
        // A training can be the active "programme".
        const training = await getDoc(doc(db, 'trainings', programId))
        return training.exists() ? norm((training.data() as any).name) || programId : programId
    } catch {
        return programId
    }
}

export async function buildDepartmentReport(params: BuildDepartmentReportParams): Promise<DepartmentReport> {
    const programId = norm(params.programId) || null
    const start = params.start.startOf('day')
    const end = params.end.endOf('day')
    const [{ roles, departments }, programmeName] = await Promise.all([loadDepartmentRoles(), programmeNameOf(programId)])
    const dept = departments.find(d => d.id === params.departmentId)
    const role = getDepartmentRole(params.departmentId, roles, departments)
    const ctx: ReportContext = {
        departmentId: params.departmentId,
        departmentName: norm((dept as any)?.name) || 'Department',
        role,
        programId,
        programmeName,
        start,
        end,
        viewerEmail: params.viewerEmail
    }
    const module = role ? DEPARTMENT_MODULES[role] : undefined

    // A department with sub-departments (Training Academy with QMS and NVC)
    // reports each one separately rather than adding them together.
    const family = departmentFamily(params.departmentId, departments as any)
    if (family.size > 1) return buildSplitReport({ params, ctx, departments, module, start, end, family })

    const [kpis, delivery, moduleResult] = await Promise.all([
        buildKpis(ctx),
        buildDelivery(ctx, departmentFamily(params.departmentId, departments as any)),
        module
            ? module.build(ctx).catch((err): ModuleResult => {
                  console.error(`[departmentReport] ${role} section failed`, err)
                  return {
                      sections: [{ key: 'module', title: module.title, empty: `This section could not be built: ${err?.message || 'unknown error'}.` }],
                      issues: [`The ${module.title.toLowerCase()} section could not be built.`]
                  }
              })
            : Promise.resolve<ModuleResult | null>(null)
    ])
    const evidence = await buildEvidence(ctx, delivery.totals.completed)

    // Funders: this programme's, or those of every programme the department worked in.
    const funders = await loadReportFunders(programId ? [programId] : delivery.programIds).catch(() => [])

    const kpiTotal = kpis.rows.length
    const kpiLine = kpiTotal
        ? `${kpis.counts.achieved} of ${plural(kpiTotal, 'KPI')} achieved, ${kpis.counts['on-track']} on track and ${kpis.counts.behind} behind${kpis.counts['to-update'] ? `; ${kpis.counts['to-update']} need an update` : ''}.`
        : ''
    // Departments that don't deliver interventions (HR, finance, ...) lead with their own figures.
    const hasDelivery = delivery.totals.inPeriod > 0 || delivery.totals.overdue > 0
    const headline: ReportTile[] = [
        ...(hasDelivery ? delivery.headline : []),
        ...(moduleResult?.headline || []),
        ...(kpiTotal ? [{ label: 'KPIs achieved', value: `${kpis.counts.achieved} of ${kpiTotal}` }] : [])
    ].slice(0, 6)

    const scope = programmeName ? `the ${programmeName} programme` : 'all programmes'
    const summary = [
        `This report covers ${ctx.departmentName}${/s$/i.test(ctx.departmentName) ? '’' : '’s'} work for ${scope} in ${reportPeriodName(start, end)}.`,
        ...delivery.highlights,
        ...evidence.highlights,
        ...(moduleResult?.highlights || []),
        ...(kpiLine ? [kpiLine] : [])
    ]

    return {
        meta: {
            departmentId: ctx.departmentId,
            departmentName: ctx.departmentName,
            role,
            programmeId: programId,
            programmeName,
            periodLabel: reportPeriodName(start, end),
            start: start.toISOString(),
            end: end.toISOString(),
            preparedBy: params.preparedBy,
            generatedAt: new Date().toISOString()
        },
        headline,
        summary,
        kpis: { rows: kpis.rows, note: kpis.note },
        delivery: delivery.section,
        evidence: evidence.section,
        activity: moduleResult?.sections || [],
        activityTitle: module?.title || '',
        issues: [...delivery.issues, ...evidence.issues, ...(moduleResult?.issues || [])],
        nextSteps: [...delivery.nextSteps, ...evidence.nextSteps, ...(moduleResult?.nextSteps || [])],
        funders
    }
}

// ---------------------------------------------------------------- departments with sub-departments

type Unit = { id: string; name: string; short: string }

const kpiSection = (kpis: Awaited<ReturnType<typeof buildKpis>>): ReportSection => ({
    key: 'kpis',
    title: 'KPIs',
    tables: kpis.rows.length
        ? [
              {
                  head: ['KPI', 'Period', 'Target', 'Actual', '%', 'Status'],
                  body: kpis.rows.map(k => [k.label, k.period, k.target, k.actual, k.percent, k.status])
              }
          ]
        : [],
    notes: [kpis.note]
})

/**
 * One numbered part per unit: the department itself first (with its own
 * section such as trainings), then each sub-department. Each part has its own
 * KPIs, intervention delivery and evidence, counted for that unit alone.
 */
async function buildSplitReport(args: {
    params: BuildDepartmentReportParams
    ctx: ReportContext
    departments: Array<{ id: string; name?: string; parentDepartmentId?: string | null; parentDeptId?: string | null }>
    module: DepartmentModule | undefined
    start: Dayjs
    end: Dayjs
    family: Set<string>
}): Promise<DepartmentReport> {
    const { params, ctx, departments, module, start, end, family } = args
    const nameOf = (id: string) => norm(departments.find(d => d.id === id)?.name) || 'Department'
    const units: Unit[] = [
        ctx.departmentId,
        ...Array.from(family)
            .filter(id => id !== ctx.departmentId)
            .sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
    ].map(id => ({ id, name: nameOf(id), short: shortDepartmentName(nameOf(id)) }))

    const moduleResult: ModuleResult | null = module
        ? await module.build(ctx).catch((err): ModuleResult => {
              console.error(`[departmentReport] ${ctx.role} section failed`, err)
              return {
                  sections: [{ key: 'module', title: module.title, empty: `This section could not be built: ${err?.message || 'unknown error'}.` }],
                  issues: [`The ${module.title.toLowerCase()} section could not be built.`]
              }
          })
        : null

    const built = await Promise.all(
        units.map(async unit => {
            const unitCtx: ReportContext = { ...ctx, departmentId: unit.id, departmentName: unit.name }
            const [kpis, delivery] = await Promise.all([buildKpis(unitCtx), buildDelivery(unitCtx, new Set([unit.id]))])
            const evidence = await buildEvidence(unitCtx, delivery.totals.completed)
            return { unit, kpis, delivery, evidence }
        })
    )

    const programIds = Array.from(new Set(built.flatMap(b => b.delivery.programIds)))
    const funders = await loadReportFunders(ctx.programId ? [ctx.programId] : programIds).catch(() => [])

    // Lines about one unit say which one.
    const tag = (unit: Unit, lines: string[] = []) => lines.map(line => `${unit.short}: ${line}`)
    const parent = built[0]
    const subs = built.slice(1)

    const kpiTotals = built.reduce(
        (t, b) => ({ total: t.total + b.kpis.rows.length, achieved: t.achieved + b.kpis.counts.achieved }),
        { total: 0, achieved: 0 }
    )
    const headline: ReportTile[] = [
        ...(moduleResult?.headline || []),
        ...built
            .filter(b => b.delivery.totals.inPeriod > 0)
            .map(b => ({
                label: `${b.unit.short} interventions`,
                value: `${b.delivery.totals.completed} of ${b.delivery.totals.inPeriod}`,
                note: 'Completed in the period'
            })),
        ...(kpiTotals.total ? [{ label: 'KPIs achieved', value: `${kpiTotals.achieved} of ${kpiTotals.total}` }] : [])
    ].slice(0, 6)

    const scope = ctx.programmeName ? `the ${ctx.programmeName} programme` : 'all programmes'
    const summary = [
        `This report covers ${ctx.departmentName} and its sub-departments, ${subs.map(s => s.unit.name).join(' and ')}, for ${scope} in ${reportPeriodName(start, end)}. Each is reported on its own; ${module ? `${module.title.toLowerCase()} belong to ${ctx.departmentName}` : 'figures are not added together'}.`,
        ...tag(parent.unit, moduleResult?.highlights),
        ...built.flatMap(b => (b.delivery.totals.inPeriod || b.delivery.totals.overdue ? tag(b.unit, [...b.delivery.highlights, ...b.evidence.highlights]) : [])),
        ...built
            .filter(b => b.kpis.rows.length)
            .map(b => `${b.unit.short}: ${b.kpis.counts.achieved} of ${plural(b.kpis.rows.length, 'KPI')} achieved, ${b.kpis.counts.behind} behind.`)
    ]

    // A unit's KPI, delivery and MOV sections only show when they have something
    // in them (Training Academy has no interventions of its own, only trainings).
    // A unit with nothing at all still keeps its part, with one line saying so.
    const unitPart = (b: (typeof built)[number], extra: ReportSection[] = []) => {
        const sections = [
            ...(b.kpis.rows.length ? [kpiSection(b.kpis)] : []),
            ...(b.delivery.section.empty ? [] : [b.delivery.section]),
            ...(b.evidence.section.empty ? [] : [b.evidence.section]),
            ...extra
        ]
        return {
            title: b.unit.name,
            sections: sections.length
                ? sections
                : [{ key: 'nothing', title: b.unit.name, empty: `${b.unit.name} had no KPIs, interventions or MOVs in this period.` }]
        }
    }

    return {
        meta: {
            departmentId: ctx.departmentId,
            departmentName: ctx.departmentName,
            role: ctx.role,
            programmeId: ctx.programId,
            programmeName: ctx.programmeName,
            periodLabel: reportPeriodName(start, end),
            start: start.toISOString(),
            end: end.toISOString(),
            preparedBy: params.preparedBy,
            generatedAt: new Date().toISOString()
        },
        headline,
        summary,
        parts: [unitPart(parent, moduleResult?.sections || []), ...subs.map(b => unitPart(b))],
        activity: [],
        activityTitle: '',
        issues: [
            ...tag(parent.unit, moduleResult?.issues),
            ...built.flatMap(b => tag(b.unit, [...b.delivery.issues, ...b.evidence.issues]))
        ],
        nextSteps: [
            ...tag(parent.unit, moduleResult?.nextSteps),
            ...built.flatMap(b => tag(b.unit, [...b.delivery.nextSteps, ...b.evidence.nextSteps]))
        ],
        funders
    }
}
