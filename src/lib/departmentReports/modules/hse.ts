// HSE: jobs created and kept (from job contracts) and the SMEs' monthly
// incident returns, using the same counting rules as the HSE pages.

import dayjs from 'dayjs'
import { collection, getDocs, query, where, type QueryConstraint } from 'firebase/firestore'
import { db } from '@/firebase'
import { countProgrammeInPeriod, expiringWithin } from '@/lib/jobs'
import { asOfPeriodEnd, baselineNumbers, loadProgrammeJobs } from '@/lib/jobsData'
import {
    addIncidents,
    countsOf,
    EMPTY_INCIDENTS,
    INCIDENT_INDICATORS,
    totalIncidents,
    type IncidentCounts
} from '@/lib/hseSafety'
import { nf, norm, pct, plural, type DepartmentModule, type ReportSection } from '../model'

const smeName = (app: any) =>
    norm(app.beneficiaryName) || norm(app.companyName) || norm(app.businessName) || norm(app.enterpriseName) || 'Unnamed SME'

export const hseModule: DepartmentModule = {
    title: 'Jobs and safety',
    build: async ctx => {
        const scope: QueryConstraint[] = ctx.programId ? [where('programId', '==', ctx.programId)] : []
        const asOf = asOfPeriodEnd(ctx.start, ctx.end)
        const [{ jobs, applications, baselines }, reportSnap, safetySnap] = await Promise.all([
            loadProgrammeJobs(ctx.programId),
            getDocs(query(collection(db, 'hseIncidentReports'), ...scope)),
            getDocs(query(collection(db, 'hseSmeSafety'), ...scope))
        ])
        const appIds = applications.map(a => a.id)
        const names = new Map(applications.map(a => [a.id, smeName(a)]))

        // ---- jobs
        const total = countProgrammeInPeriod(jobs, baselineNumbers(baselines), ctx.start, asOf, appIds)
        const expiring = expiringWithin(jobs.filter(j => names.has(j.applicationId)), asOf, 30)
        const jobsSection: ReportSection = {
            key: 'jobs',
            title: 'Jobs',
            intro: `Jobs at the accepted SMEs as at ${asOf.format('D MMMM YYYY')}, from the job contracts HSE records. "Created" is net growth above each SME's starting headcount.`,
            tiles: [
                { label: 'Jobs on record', value: nf(total.active), note: `${nf(total.permanent)} permanent · ${nf(total.temporary)} temporary` },
                { label: 'Jobs created', value: nf(total.created), note: `${nf(total.createdInPeriod)} in the period` },
                { label: 'Jobs sustained', value: nf(total.sustained), note: 'Within starting headcount' },
                { label: 'Started / ended', value: `${nf(total.started)} / ${nf(total.lost)}`, note: 'Contracts in the period' },
                { label: 'Expiring in 30 days', value: nf(expiring.length), note: 'Temporary contracts' }
            ],
            charts: total.active
                ? [
                      {
                          title: 'Jobs by contract type',
                          type: 'doughnut',
                          labels: ['Permanent', 'Temporary'],
                          series: [{ name: 'Jobs', values: [total.permanent, total.temporary] }]
                      }
                  ]
                : [],
            tables: expiring.length
                ? [
                      {
                          title: 'Contracts ending in the next 30 days',
                          head: ['SME', 'Employee', 'Position', 'Ends'],
                          body: expiring
                              .sort((a, b) => a.contractExpiry!.valueOf() - b.contractExpiry!.valueOf())
                              .slice(0, 15)
                              .map(j => [names.get(j.applicationId) || '—', j.employeeName || '—', j.position || '—', j.contractExpiry!.format('D MMM YYYY')])
                      }
                  ]
                : [],
            empty: total.active || total.lost ? undefined : 'No job contracts are recorded for these SMEs yet.'
        }

        // ---- incidents: one return per SME per month
        const months: string[] = []
        for (let m = ctx.start.startOf('month'); !m.isAfter(ctx.end) && !m.isAfter(dayjs(), 'month'); m = m.add(1, 'month'))
            months.push(m.format('YYYY-MM'))
        const monthSet = new Set(months)
        const returns = reportSnap.docs.map(d => d.data() as any).filter(r => monthSet.has(norm(r.month)) && names.has(norm(r.applicationId)))
        const bySme = new Map<string, { counts: IncidentCounts; filed: number }>()
        returns.forEach(r => {
            const id = norm(r.applicationId)
            const cur = bySme.get(id) || { counts: { ...EMPTY_INCIDENTS }, filed: 0 }
            cur.counts = addIncidents(cur.counts, countsOf(r))
            cur.filed += 1
            bySme.set(id, cur)
        })
        const all = Array.from(bySme.values()).reduce<IncidentCounts>((acc, x) => addIncidents(acc, x.counts), { ...EMPTY_INCIDENTS })
        const incidents = totalIncidents(all)
        const serious = all.fatalities + all.lti
        const expected = appIds.length * months.length
        const missingSmes = appIds.filter(id => (bySme.get(id)?.filed || 0) < months.length)
        const zeroSmes = appIds.filter(id => bySme.get(id)?.filed === months.length && totalIncidents(bySme.get(id)!.counts) === 0)
        const withIncidents = Array.from(bySme.entries())
            .filter(([, x]) => totalIncidents(x.counts) > 0)
            .sort((a, b) => totalIncidents(b[1].counts) - totalIncidents(a[1].counts))

        const safety = safetySnap.docs.map(d => ({ id: d.id, ...(d.data() as any) })).filter(s => names.has(s.id))
        const assessed = safety.filter(s => s.riskAssessmentDone).length

        const incidentsSection: ReportSection = {
            key: 'incidents',
            title: 'Incidents and safety',
            intro: `Monthly incident returns from the ${plural(appIds.length, 'accepted SME')} for ${plural(months.length, 'month')}.`,
            tiles: [
                { label: 'Incidents', value: nf(incidents), note: incidents ? INCIDENT_INDICATORS.filter(i => all[i.key]).map(i => `${all[i.key]} ${i.short}`).join(' · ') : 'None reported' },
                { label: 'LTI and fatalities', value: nf(serious) },
                { label: 'Returns filed', value: `${nf(returns.length)} of ${nf(expected)}`, note: `${pct(returns.length, expected)}% of expected` },
                { label: 'Zero-incident SMEs', value: nf(zeroSmes.length), note: 'Filed every month, nothing reported' },
                { label: 'Risk assessments done', value: `${nf(assessed)} of ${nf(appIds.length)}` }
            ],
            charts: incidents
                ? [
                      {
                          title: 'Incidents by type',
                          type: 'bar',
                          labels: INCIDENT_INDICATORS.map(i => i.short),
                          series: [{ name: 'Incidents', values: INCIDENT_INDICATORS.map(i => all[i.key]) }]
                      }
                  ]
                : [],
            tables: withIncidents.length
                ? [
                      {
                          title: 'SMEs that reported incidents',
                          head: ['SME', ...INCIDENT_INDICATORS.map(i => i.short), 'Total'],
                          body: withIncidents.slice(0, 15).map(([id, x]) => [
                              names.get(id) || '—',
                              ...INCIDENT_INDICATORS.map(i => x.counts[i.key]),
                              totalIncidents(x.counts)
                          ])
                      }
                  ]
                : [],
            empty: appIds.length ? undefined : 'There are no accepted SMEs to report on.'
        }

        // ---- summary lines
        const highlights = [
            `${plural(total.active, 'job')} on record at the SMEs, ${nf(total.created)} created above their starting headcount (${nf(total.createdInPeriod)} in this period).`,
            incidents
                ? `${plural(incidents, 'incident')} reported, ${nf(serious)} of them lost-time injuries or fatalities.`
                : returns.length
                  ? `No incidents reported in ${plural(returns.length, 'monthly return')}.`
                  : 'No incident returns were filed for the period.'
        ]
        const issues: string[] = []
        const nextSteps: string[] = []
        if (missingSmes.length) {
            issues.push(`${plural(missingSmes.length, 'SME')} did not file every monthly incident return (${nf(expected - returns.length)} returns missing).`)
            nextSteps.push(
                `Collect the missing incident returns from ${missingSmes.slice(0, 3).map(id => names.get(id)).join(', ')}${missingSmes.length > 3 ? ` and ${nf(missingSmes.length - 3)} more` : ''}.`
            )
        }
        if (serious) {
            issues.push(`${plural(serious, 'lost-time injury or fatality', 'lost-time injuries or fatalities')} reported.`)
            nextSteps.push('Confirm an investigation and corrective action is on file for each lost-time injury or fatality.')
        }
        if (expiring.length) nextSteps.push(`Follow up the ${plural(expiring.length, 'temporary contract')} ending in the next 30 days to confirm renewals.`)
        if (appIds.length && assessed < appIds.length)
            nextSteps.push(`Complete risk assessments for the ${plural(appIds.length - assessed, 'SME')} without one.`)

        return {
            sections: [jobsSection, incidentsSection],
            headline: [
                { label: 'Jobs created', value: nf(total.created) },
                { label: 'Incidents', value: nf(incidents) }
            ],
            highlights,
            issues,
            nextSteps
        }
    }
}
