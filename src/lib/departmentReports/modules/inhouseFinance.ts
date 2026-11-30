// In-house Finance: internal purchase requests and department MOV-pack
// invoices, counted as the Finance analytics page counts them.

import dayjs from 'dayjs'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '@/firebase'
import { FINANCE_ACTION_STAGES, PAID_STAGES } from '@/lib/financeActions'
import { stageInfo } from '@/lib/internalRequests'
import { isSmeRequest } from '@/lib/resourceRequests'
import { money, nf, norm, pct, plural, toDate, within, type DepartmentModule, type ReportSection } from '../model'

type Stage = { stage: string; timestamp?: any }

const lastStageAt = (progress: Stage[], stages?: string[]) =>
    progress
        .filter(p => !stages || stages.includes(p.stage))
        .map(p => toDate(p.timestamp))
        .filter((d): d is Date => !!d)
        .sort((a, b) => b.getTime() - a.getTime())[0] || null

export const inhouseFinanceModule: DepartmentModule = {
    title: 'Finance operations',
    build: async ctx => {
        const [reqSnap, packSnap, invSnap, branchSnap] = await Promise.all([
            getDocs(collection(db, 'resourceRequests')),
            getDocs(collection(db, 'consolidatedMOVs')),
            getDocs(collection(db, 'invoices')),
            getDocs(collection(db, 'branches'))
        ])
        const branchName = new Map(branchSnap.docs.map(d => [d.id, norm((d.data() as any).name) || 'Unnamed branch']))

        const requests = reqSnap.docs
            .filter(d => !isSmeRequest(d.data() as any))
            .map(d => {
                const x = d.data() as any
                const progress: Stage[] = Array.isArray(x.progress) ? x.progress : []
                const status = norm(x.status) || progress[progress.length - 1]?.stage || 'pending_purchase_approval'
                return {
                    id: d.id,
                    name: norm(x.resourceName || x.resource) || 'Unnamed request',
                    status,
                    amount: typeof x.amount === 'number' ? x.amount : null,
                    branch: norm(x.requestedFrom),
                    createdAt: toDate(x.createdAt),
                    paidAt: toDate(x.paidAt) || lastStageAt(progress, PAID_STAGES),
                    lastAt: lastStageAt(progress) || toDate(x.createdAt),
                    progress
                }
            })

        // Pack invoices: the latest decision per pack.
        const decisions = new Map<string, { decision: string; amount: number | null; decidedAt: Date | null; department: string }>()
        invSnap.docs.forEach(d => {
            const x = d.data() as any
            if (!x.packId) return
            const at = toDate(x.decidedAt)
            const prev = decisions.get(x.packId)
            if (!prev || (at?.getTime() ?? 0) >= (prev.decidedAt?.getTime() ?? 0))
                decisions.set(x.packId, { decision: norm(x.decision), amount: typeof x.amount === 'number' ? x.amount : null, decidedAt: at, department: norm(x.department) })
        })
        const packDept = new Map(packSnap.docs.map(d => [d.id, norm((d.data() as any).department)]))

        const payments = [
            ...requests
                .filter(r => PAID_STAGES.includes(r.status) && r.paidAt && r.amount != null)
                .map(r => ({ date: r.paidAt!, amount: r.amount!, source: 'Purchase requests', branch: r.branch, days: r.createdAt ? Math.max(0, dayjs(r.paidAt!).diff(r.createdAt, 'day')) : null })),
            ...Array.from(decisions.entries())
                .filter(([, p]) => p.decision === 'approved' && p.decidedAt && p.amount != null)
                .map(([packId, p]) => ({ date: p.decidedAt!, amount: p.amount!, source: `Department invoices`, branch: '', days: null as number | null, department: p.department || packDept.get(packId) || '' }))
        ].filter(p => within(p.date, ctx.start, ctx.end))

        const paidTotal = payments.reduce((t, p) => t + p.amount, 0)
        const open = requests.filter(r => !PAID_STAGES.includes(r.status) && r.status !== 'rejected')
        const pipeline = open.reduce((t, r) => t + (r.amount ?? 0), 0)
        const timed = payments.filter(p => p.days != null)
        const avgDays = timed.length ? Math.round(timed.reduce((t, p) => t + (p.days ?? 0), 0) / timed.length) : null
        const decided = requests.filter(r => (PAID_STAGES.includes(r.status) || r.status === 'rejected') && within(r.lastAt, ctx.start, ctx.end))
        const rejected = decided.filter(r => r.status === 'rejected').length
        const waiting = requests.filter(r => FINANCE_ACTION_STAGES.includes(r.status))
        const waitingLong = waiting.filter(r => r.lastAt && dayjs().diff(r.lastAt, 'day') > 7)

        const months: dayjs.Dayjs[] = []
        for (let m = ctx.start.startOf('month'); !m.isAfter(ctx.end); m = m.add(1, 'month')) months.push(m)
        const sumIn = (source: string, m: dayjs.Dayjs) =>
            payments.filter(p => p.source === source && dayjs(p.date).isSame(m, 'month')).reduce((t, p) => t + p.amount, 0)

        const byBranch = new Map<string, number>()
        payments.filter(p => p.source === 'Purchase requests').forEach(p => {
            const name = branchName.get(p.branch) || 'Unassigned'
            byBranch.set(name, (byBranch.get(name) || 0) + p.amount)
        })
        const byStage = new Map<string, { count: number; amount: number }>()
        open.forEach(r => {
            const label = stageInfo(r.status).label
            const cur = byStage.get(label) || { count: 0, amount: 0 }
            cur.count += 1
            cur.amount += r.amount ?? 0
            byStage.set(label, cur)
        })

        const section: ReportSection = {
            key: 'finance-ops',
            title: 'Payments and requests',
            intro: 'Internal purchase requests and department MOV-pack invoices. Payments count in the month they were paid.',
            tiles: [
                { label: 'Paid', value: money(paidTotal), note: plural(payments.length, 'payment') },
                { label: 'Open pipeline', value: money(pipeline), note: plural(open.length, 'open request') },
                { label: 'Average time to pay', value: avgDays == null ? '—' : `${avgDays} days`, note: 'Request to payment' },
                { label: 'Rejected', value: decided.length ? `${pct(rejected, decided.length)}%` : '—', note: `${nf(rejected)} of ${nf(decided.length)} decided` },
                { label: 'Waiting on finance', value: nf(waiting.length), note: waitingLong.length ? `${nf(waitingLong.length)} for over a week` : undefined }
            ],
            charts: payments.length
                ? [
                      {
                          title: 'Payments by month',
                          type: 'stacked',
                          labels: months.map(m => m.format('MMM YYYY')),
                          series: [
                              { name: 'Purchase requests', values: months.map(m => sumIn('Purchase requests', m)) },
                              { name: 'Department invoices', values: months.map(m => sumIn('Department invoices', m)) }
                          ],
                          money: true
                      }
                  ]
                : [],
            tables: [
                ...(byBranch.size
                    ? [{ title: 'Purchase payments by branch', head: ['Branch', 'Paid'], body: Array.from(byBranch.entries()).sort((a, b) => b[1] - a[1]).map(([n, a]) => [n, money(a)]) }]
                    : []),
                ...(byStage.size
                    ? [{ title: 'Open requests by stage', head: ['Stage', 'Requests', 'Value'], body: Array.from(byStage.entries()).map(([s, v]) => [s, v.count, money(v.amount)]) }]
                    : [])
            ],
            empty: payments.length || open.length ? undefined : 'No payments or open requests in this period.'
        }

        const issues: string[] = []
        const nextSteps: string[] = []
        if (waitingLong.length) {
            issues.push(`${plural(waitingLong.length, 'request')} ${waitingLong.length === 1 ? 'has' : 'have'} waited on finance for more than a week.`)
            nextSteps.push(`Clear the ${plural(waitingLong.length, 'request')} waiting on finance for over a week, oldest first.`)
        }
        return {
            sections: [section],
            headline: [{ label: 'Paid', value: money(paidTotal) }],
            highlights: [
                `${payments.length ? `${money(paidTotal)} paid in ${plural(payments.length, 'payment')}` : 'No payments were made in the period'}; ${
                    !open.length
                        ? 'no requests are open'
                        : pipeline
                          ? `${money(pipeline)} still in the pipeline across ${plural(open.length, 'open request')}`
                          : `${plural(open.length, 'request')} open, none quoted yet`
                }.`
            ],
            issues,
            nextSteps
        }
    }
}
