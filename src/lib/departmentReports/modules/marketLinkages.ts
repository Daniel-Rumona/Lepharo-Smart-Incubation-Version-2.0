// Market Linkages: opportunities shared with SMEs, the bids that followed and
// the supply contracts won.

import { collection, getDocs } from 'firebase/firestore'
import { db } from '@/firebase'
import { BID_STAGE_META, contractTotals, isMilestoneOverdue, listContracts, listOpportunities, type InterestStatus } from '@/services/marketLinkage'
import { money, nf, norm, pct, plural, toDate, within, type DepartmentModule, type ReportSection } from '../model'

export const marketLinkagesModule: DepartmentModule = {
    title: 'Market access',
    build: async ctx => {
        const scope = ctx.programId || 'all'
        const [opportunities, contracts, interestSnap] = await Promise.all([
            listOpportunities(scope),
            listContracts(scope),
            getDocs(collection(db, 'opportunityInterests'))
        ])
        const oppIds = new Set(opportunities.map(o => o.id))
        const interests = interestSnap.docs
            .map(d => d.data() as any)
            .filter(i => oppIds.has(norm(i.opportunityId)))

        const newOpps = opportunities.filter(o => within(o.createdAt, ctx.start, ctx.end))
        const openOpps = opportunities.filter(o => o.status === 'open')
        const invitedInPeriod = interests.filter(i => within(toDate(i.invitedAt), ctx.start, ctx.end))
        const moved = interests.filter(i => within(toDate(i.stageChangedAt) || toDate(i.respondedAt), ctx.start, ctx.end))
        const countStage = (list: any[], s: InterestStatus) => list.filter(i => i.status === s).length
        const stages: InterestStatus[] = ['interested', 'shortlisted', 'submitted', 'awarded', 'lost', 'declined']

        const won = contracts.filter(c => within(c.createdAt, ctx.start, ctx.end))
        const activeContracts = contracts.filter(c => c.status === 'active')
        const wonValue = won.reduce((t, c) => t + c.value, 0)
        const totals = activeContracts.map(c => ({ c, t: contractTotals(c) }))
        const activeValue = totals.reduce((t, x) => t + x.c.value, 0)
        const paid = totals.reduce((t, x) => t + x.t.paid, 0)
        const overdue = activeContracts.flatMap(c => c.milestones.filter(isMilestoneOverdue).map(m => ({ c, m })))

        const section: ReportSection = {
            key: 'market',
            title: 'Opportunities and contracts',
            intro: 'Procurement opportunities shared with SMEs, how the SMEs responded, and the supply contracts awarded.',
            tiles: [
                { label: 'New opportunities', value: nf(newOpps.length), note: `${nf(openOpps.length)} open now` },
                { label: 'SMEs invited', value: nf(invitedInPeriod.length), note: 'Invitations in the period' },
                { label: 'Bids submitted', value: nf(countStage(moved, 'submitted') + countStage(moved, 'awarded') + countStage(moved, 'lost')) },
                { label: 'Contracts won', value: nf(won.length), note: money(wonValue) },
                { label: 'Active contract value', value: money(activeValue), note: `${money(paid)} paid (${pct(paid, activeValue)}%)` }
            ],
            charts: moved.length
                ? [
                      {
                          title: 'Bid outcomes in the period',
                          type: 'bar',
                          labels: stages.map(s => BID_STAGE_META[s].label),
                          series: [{ name: 'Bids', values: stages.map(s => countStage(moved, s)) }]
                      }
                  ]
                : [],
            tables: [
                ...(won.length
                    ? [{ title: 'Contracts awarded', head: ['SME', 'Contract', 'Buyer', 'Value'], body: won.map(c => [c.participantName, c.title, c.buyer || '—', money(c.value)]) }]
                    : []),
                ...(overdue.length
                    ? [
                          {
                              title: 'Overdue contract milestones',
                              head: ['SME', 'Contract', 'Milestone', 'Due', 'Amount'],
                              body: overdue.slice(0, 15).map(({ c, m }) => [c.participantName, c.title, m.title, m.dueDate ? m.dueDate.toLocaleDateString('en-ZA') : '—', money(m.amount)])
                          }
                      ]
                    : [])
            ],
            empty: opportunities.length || contracts.length ? undefined : 'No opportunities or contracts are recorded yet.'
        }

        const issues: string[] = []
        const nextSteps: string[] = []
        if (overdue.length) {
            issues.push(`${plural(overdue.length, 'contract milestone')} past due and not delivered.`)
            nextSteps.push('Check with the SMEs behind on contract milestones and agree catch-up dates with the buyers.')
        }
        const closingSoon = openOpps.filter(o => o.closingDate && o.closingDate.getTime() - Date.now() < 14 * 86400000 && o.closingDate.getTime() > Date.now())
        if (closingSoon.length) nextSteps.push(`Support bids for the ${plural(closingSoon.length, 'opportunity', 'opportunities')} closing in the next two weeks.`)

        return {
            sections: [section],
            headline: [{ label: 'Contracts won', value: nf(won.length) }],
            highlights: [
                newOpps.length || won.length
                    ? `${plural(newOpps.length, 'new opportunity', 'new opportunities')} shared and ${plural(won.length, 'contract')} won${won.length ? ` (${money(wonValue)})` : ''}.`
                    : `No new opportunities were shared and no contracts won in the period${
                          openOpps.length ? `; ${plural(openOpps.length, 'opportunity is', 'opportunities are')} still open` : ''
                      }.`
            ],
            issues,
            nextSteps
        }
    }
}
