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
import { norm, plural, type DepartmentModule, type ModuleResult, type DepartmentReport, type ReportContext, type ReportTile } from './model'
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
