// Financial Compliance: SME revenue from QuantNow (plus demo accounts on the
// test project), and whether SMEs' banking details are on file and verified.
// Only counts are reported for banking; no bank or account details.

import dayjs from 'dayjs'
import { collection, documentId, getDocs, query, where, type QueryConstraint } from 'firebase/firestore'
import { db } from '@/firebase'
import { monthStart } from '@/routes/operations/finance/financeMonths'
import { loadQuantNowRevenue, type RevenueMonth } from '@/services/smeRevenue'
import { loadSyntheticFinanceAccounts } from '@/services/syntheticFinance'
import { incubatingDuring } from '@/lib/applicationPopulation'
import { money, nf, norm, pct, plural, type DepartmentModule, type ReportSection } from '../model'

type Sme = { name: string; months: RevenueMonth[] }

export const financialComplianceModule: DepartmentModule = {
    title: 'SME finances',
    build: async ctx => {
        // ---- revenue
        let qxError = ''
        let smes: Sme[] = []
        const [qx, demo] = await Promise.all([
            loadQuantNowRevenue(ctx.programId).catch(err => {
                qxError = err?.message || 'QuantNow could not be reached.'
                return { clients: 0, entries: [] }
            }),
            loadSyntheticFinanceAccounts(ctx.programId).catch(() => [])
        ])
        smes = [
            ...qx.entries.map(e => ({ name: e.name, months: e.months })),
            ...demo.map(a => ({ name: a.name, months: a.months.map(m => ({ month: m.month, label: m.monthLabel, revenue: m.revenue })) }))
        ]

        const months: dayjs.Dayjs[] = []
        for (let m = ctx.start.startOf('month'); !m.isAfter(ctx.end); m = m.add(1, 'month')) months.push(m)
        const revenueIn = (s: Sme, m: dayjs.Dayjs) =>
            s.months.filter(x => monthStart(x)?.isSame(m, 'month')).reduce((t, x) => t + x.revenue, 0)
        const perSme = smes.map(s => ({ name: s.name, total: months.reduce((t, m) => t + revenueIn(s, m), 0), s }))
        const reporting = perSme.filter(x => x.total > 0)
        const total = reporting.reduce((t, x) => t + x.total, 0)
        // Nothing to show when QuantNow failed and there are no demo accounts either.
        const unavailable = !!qxError && !smes.length

        // Momentum: the period's last month against the month before it.
        const last = months[months.length - 1]
        const prev = last.subtract(1, 'month')
        let growing = 0
        let declining = 0
        reporting.forEach(x => {
            const a = revenueIn(x.s, last)
            const b = revenueIn(x.s, prev)
            if (a > b) growing += 1
            else if (a < b) declining += 1
        })

        const revenueSection: ReportSection = {
            key: 'revenue',
            title: 'SME revenue',
            intro: 'Revenue the SMEs recorded in QuantNow, the external finance system, for the months in the period.',
            tiles: [
                { label: 'Revenue in the period', value: unavailable ? 'Unavailable' : money(total), note: unavailable ? 'QuantNow not reached' : undefined },
                { label: 'SMEs with revenue', value: `${nf(reporting.length)} of ${nf(smes.length)}`, note: 'Linked to QuantNow' },
                { label: 'Average per SME', value: reporting.length ? money(total / reporting.length) : '—' },
                { label: 'Growing / declining', value: `${nf(growing)} / ${nf(declining)}`, note: `${last.format('MMM')} against ${prev.format('MMM')}` }
            ],
            charts: total
                ? [
                      {
                          title: 'Revenue by month',
                          type: 'column',
                          labels: months.map(m => m.format('MMM YYYY')),
                          series: [{ name: 'Revenue', values: months.map(m => smes.reduce((t, s) => t + revenueIn(s, m), 0)) }],
                          money: true
                      }
                  ]
                : [],
            tables: reporting.length
                ? [
                      {
                          title: 'Top SMEs by revenue',
                          head: ['SME', 'Revenue', 'Share'],
                          body: reporting
                              .sort((a, b) => b.total - a.total)
                              .slice(0, 10)
                              .map(x => [x.name, money(x.total), `${pct(x.total, total)}%`])
                      }
                  ]
                : [],
            notes: qxError ? [`QuantNow was not available when this report was made, so its figures are missing (${qxError}).`] : undefined,
            empty: smes.length ? undefined : qxError ? `Revenue is not available: QuantNow could not be reached (${qxError}).` : 'No SMEs are linked to QuantNow yet.'
        }

        // ---- banking details (counts only)
        const scope: QueryConstraint[] = ctx.programId ? [where('programId', '==', ctx.programId)] : []
        const appSnap = await getDocs(query(collection(db, 'applications'), ...scope, where('applicationStatus', 'in', ['accepted', 'Accepted'])))
        // SMEs that exited before the period began are left out (smeExit.ts).
        const participantIds = Array.from(new Set(appSnap.docs
            .filter(d => incubatingDuring(d.data(), ctx.start.toDate()))
            .map(d => norm((d.data() as any).participantId)).filter(Boolean)))
        let onFile = 0
        let verified = 0
        for (let i = 0; i < participantIds.length; i += 30) {
            const snap = await getDocs(query(collection(db, 'smeBankingDetails'), where(documentId(), 'in', participantIds.slice(i, i + 30))))
            snap.docs.forEach(d => {
                const x = d.data() as any
                if (norm(x.accountNumber) || norm(x.bankName)) onFile += 1
                if (x.verified) verified += 1
            })
        }
        const bankingSection: ReportSection = {
            key: 'banking',
            title: 'Banking details',
            intro: 'Whether each accepted SME has banking details on file and verified by finance. No account details are included.',
            tiles: [
                { label: 'SMEs', value: nf(participantIds.length) },
                { label: 'Details on file', value: nf(onFile), note: `${pct(onFile, participantIds.length)}%` },
                { label: 'Verified', value: nf(verified), note: `${pct(verified, participantIds.length)}%` }
            ],
            empty: participantIds.length ? undefined : 'There are no accepted SMEs to report on.'
        }

        const issues: string[] = []
        const nextSteps: string[] = []
        if (qxError) issues.push('QuantNow could not be reached, so SME revenue is missing from this report.')
        if (smes.length && reporting.length < smes.length) {
            issues.push(`${plural(smes.length - reporting.length, 'SME')} linked to QuantNow recorded no revenue in the period.`)
            nextSteps.push('Ask the SMEs with no revenue captured to bring their QuantNow books up to date.')
        }
        if (onFile > verified) nextSteps.push(`Verify the ${plural(onFile - verified, 'set')} of banking details still unverified.`)
        if (participantIds.length > onFile) nextSteps.push(`Collect banking details from the ${plural(participantIds.length - onFile, 'SME')} without any on file.`)

        return {
            sections: [revenueSection, bankingSection],
            headline: [{ label: 'SME revenue', value: unavailable ? 'Unavailable' : money(total) }],
            highlights: [
                qxError
                    ? 'SME revenue is unavailable because QuantNow could not be reached.'
                    : `SMEs recorded ${money(total)} in revenue (${plural(reporting.length, 'SME')} reporting); ${nf(growing)} grew and ${nf(declining)} declined in ${last.format('MMMM')}.`
            ],
            issues,
            nextSteps
        }
    }
}
