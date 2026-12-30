// node --test functions/src/twin/programmeSummary.test.cjs
// Compiles the TypeScript sources in memory, so nothing is written to functions/lib.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const test = require('node:test')
const ts = require('typescript')

require.extensions['.ts'] = (module, filename) => {
    const output = ts.transpileModule(readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText
    module._compile(output, filename)
}

const S = require('./programmeSummary.ts')
const C = require('./assignmentCounting.ts')

const ts_ = iso => ({ toDate: () => new Date(iso) })
const NOW = new Date('2026-12-14T08:00:00Z')

// Lifecycle fields as the shared rules read them (functions/src/twin/lifecycle.ts).
const completed = { assignmentStatus: 'completed', assigneeCompletionStatus: 'completed', participantCompletionStatus: 'confirmed' }
const inDelivery = { assignmentStatus: 'in-progress', assigneeAcceptanceStatus: 'accepted', participantAcceptanceStatus: 'accepted' }

const base = (over = {}) => ({
    now: NOW,
    programs: [{ id: 'p1', name: 'Programme One' }, { id: 'p2', name: 'Programme Two' }],
    departments: [{ id: 'fin', name: 'Financial Compliance' }, { id: 'legal', name: 'Legal' }],
    applications: [],
    assignments: [],
    packs: [],
    twins: [],
    ...over
})

const byId = summaries => Object.fromEntries(summaries.map(item => [item.programId, item]))

test('months are counted in South African time, whatever the machine zone', () => {
    // 22:30 UTC on 31 Jan is 00:30 on 1 Feb in South Africa.
    assert.equal(C.monthKeyOf(new Date('2026-01-31T22:30:00Z')), '2026-02')
    assert.equal(C.monthKeyOf(ts_('2026-03-15T10:00:00Z')), '2026-03')
    assert.equal(C.monthKeyOf(null), '')
    assert.equal(C.monthKeyOf('not a date'), '')
})

test('duplicates of one assignment count once, keeping the furthest along', () => {
    const shared = { participantId: 's1', interventionId: 'i1', cycleKey: '2026-12' }
    const rows = C.dedupeAssignedInterventionViews([
        { id: 'a', ...shared, ...inDelivery, updatedAt: ts_('2026-12-01T00:00:00Z') },
        { id: 'b', ...shared, ...completed, updatedAt: ts_('2026-11-01T00:00:00Z') },
        { id: 'c', participantId: 's1', interventionId: 'i2', cycleKey: '2026-12', ...inDelivery }
    ])
    assert.deepEqual(rows.map(row => row.id).sort(), ['b', 'c'])
})

test('each programme and "all" get the required, lifecycle, department and month counts', () => {
    const summaries = byId(S.buildProgrammeSummaries(base({
        applications: [
            { id: 'app1', programId: 'p1', interventions: { required: [{ id: 'r1', departmentId: 'fin' }, { id: 'r2', departmentId: 'legal' }] } },
            { id: 'app2', programId: 'p2', interventions: { required: [{ id: 'r3', departmentId: 'fin' }] } }
        ],
        assignments: [
            { id: 'x1', programId: 'p1', departmentId: 'fin', participantId: 's1', interventionId: 'i1', cycleKey: 'c', ...completed, assignedAt: ts_('2026-11-10T08:00:00Z') },
            { id: 'x2', programId: 'p1', departmentId: 'legal', participantId: 's1', interventionId: 'i2', cycleKey: 'c', ...inDelivery, assignedAt: ts_('2026-12-02T08:00:00Z') },
            { id: 'x3', programId: 'p2', departmentId: 'fin', participantId: 's2', interventionId: 'i1', cycleKey: 'c', ...inDelivery, createdAt: ts_('2026-12-05T08:00:00Z') }
        ]
    })))

    const p1 = summaries.p1
    assert.equal(p1.programName, 'Programme One')
    assert.equal(p1.smes.accepted, 1)
    assert.equal(p1.interventions.required, 2)
    assert.deepEqual(
        { assigned: p1.interventions.totals.assigned, completed: p1.interventions.totals.completed, inProgress: p1.interventions.totals.inProgress },
        { assigned: 2, completed: 1, inProgress: 1 }
    )
    assert.equal(p1.interventions.byMonth['2026-11'].completed, 1)
    assert.equal(p1.interventions.byMonth['2026-12'].inProgress, 1)
    assert.equal(p1.interventions.byDepartment.fin.name, 'Financial Compliance')
    assert.equal(p1.interventions.byDepartment.fin.required, 1)
    assert.equal(p1.interventions.byDepartment.fin.byMonth['2026-11'].completed, 1)

    const all = summaries.all
    assert.equal(all.programName, 'All programmes')
    assert.equal(all.smes.accepted, 2)
    assert.equal(all.interventions.required, 3)
    assert.equal(all.interventions.totals.assigned, 3)
    assert.equal(all.interventions.byDepartment.fin.assigned, 2)
})

test('MOV packs are staged like the MOV workspace', () => {
    const pack = (id, steps, month = '2026-11') => ({ id, programId: 'p1', departmentId: 'fin', month, approvals: steps.map(step => ({ step })) })
    const p1 = byId(S.buildProgrammeSummaries(base({
        packs: [
            pack('d', []),
            pack('cc', ['hod_submission']),
            pack('me', ['hod_submission', 'final_confirmation']),
            pack('v', ['hod_submission', 'final_confirmation', 'validation'], '2026-12')
        ]
    }))).p1
    assert.deepEqual(
        { total: p1.movPacks.total, draft: p1.movPacks.draft, withCc: p1.movPacks.withCc, withMe: p1.movPacks.withMe, verified: p1.movPacks.verified },
        { total: 4, draft: 1, withCc: 1, withMe: 1, verified: 1 }
    )
    assert.equal(p1.movPacks.byMonth['2026-12'].verified, 1)
    assert.equal(p1.movPacks.byDepartment.fin.total, 4)
})

test('SME figures add up the saved twins; the top list is never Low and highest first', () => {
    const twin = (participantId, level, score, over = {}) => ({
        participantId, applicationId: `app-${participantId}`, programId: 'p1', smeName: participantId.toUpperCase(),
        profile: { group: 'B' },
        needsAttention: { level, score, reasons: [{ label: 'small', delta: 1 }, { label: 'main reason', delta: 40 }] },
        growth: { total: score, band: 'On track' },
        delivery: { overdue: 1, waitingOnSme: 2 },
        evidence: { total: 3, approved: 2, awaitingSme: 1, awaitingHod: 0, draft: 0 },
        compliance: { total: 5, covered: 4, expiringSoon: 0, pending: 0, missing: 1, expired: 0, queried: 0, rejected: 0 },
        plan: { departments: 2, finalConfirmed: true },
        business: { revenue: { monthly: 1000 }, jobsSustained: 3, jobsCreatedLast12Months: 1 },
        ...over
    })
    const p1 = byId(S.buildProgrammeSummaries(base({
        twins: [twin('a', 'Low', 10), twin('b', 'Critical', 90), twin('c', 'High', 60, { business: { revenue: null, jobsSustained: 0, jobsCreatedLast12Months: 0 } })]
    }))).p1
    assert.equal(p1.smes.withTwin, 3)
    assert.equal(p1.smes.byGroup.B, 3)
    assert.deepEqual(p1.smes.needsAttention, { Low: 1, Medium: 0, High: 1, Critical: 1 })
    assert.deepEqual(p1.smes.topNeedsAttention.map(item => [item.smeName, item.reason]), [['B', 'main reason'], ['C', 'main reason']])
    assert.equal(p1.smes.growth.average, 53)
    assert.equal(p1.interventions.overdue, 3)
    assert.equal(p1.evidence.approved, 6)
    assert.equal(p1.compliance.missing, 3)
    assert.deepEqual(p1.plans, { smesWithPlan: 3, finalConfirmed: 3 })
    assert.deepEqual(p1.business, { latestMonthlyRevenue: 2000, smesWithRevenue: 2, jobsSustained: 6, jobsCreatedLast12Months: 2 })
})

test("the director dashboard's progress and past-due figures use its own rules, on every record", () => {
    const all = byId(S.buildProgrammeSummaries(base({
        assignments: [
            // duplicates of one assignment both count here, as on the director dashboard
            { id: 'a', programId: 'p1', departmentId: 'fin', participantId: 's', interventionId: 'i', cycleKey: 'c', progress: { percentage: 150 }, dueDate: ts_('2026-12-01T00:00:00Z') },
            { id: 'b', programId: 'p1', departmentId: 'fin', participantId: 's', interventionId: 'i', cycleKey: 'c', progressPercentage: 50, dueDate: '2026-12-10' },
            { id: 'c', programId: 'p1', departmentId: 'legal', progress: { percentage: 'x' }, dueDate: '2026-11-01', status: 'completed' },
            { id: 'd', programId: 'p2', progressPercentage: -5, dueDate: '2027-01-01' },
            { id: 'e', programId: 'p2', departmentId: 'legal', dueDate: '2026-11-01', assigneeCompletionStatus: 'confirmed' },
            { id: 'f', programId: 'p2', dueDate: '2026-11-01' }
        ]
    }))).all
    // 100 (clamped) + 50 + 0 (not a number) + 0 (clamped) + 0 + 0 over 6 records
    assert.deepEqual(all.interventions.progress, { sum: 150, count: 6 })
    assert.deepEqual(all.interventions.pastDueByDepartment, { fin: 2, unknown: 1 })
})

test('period helpers add whole months, across a year end', () => {
    assert.deepEqual(S.monthKeysBetween('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02'])
    const byMonth = {
        '2026-11': { assigned: 2, inProgress: 1, completed: 1, declined: 0, cancelled: 0, needsReassignment: 0 },
        '2026-12': { assigned: 3, inProgress: 3, completed: 0, declined: 0, cancelled: 0, needsReassignment: 0 },
        '2027-01': { assigned: 5, inProgress: 0, completed: 5, declined: 0, cancelled: 0, needsReassignment: 0 }
    }
    assert.equal(S.sumMonths(byMonth, S.emptyLifecycleCounts, { fromMonth: '2026-12', toMonth: '2026-12' }).assigned, 3)
    assert.equal(S.sumMonths(byMonth, S.emptyLifecycleCounts, { fromMonth: '2026-11', toMonth: '2026-12' }).completed, 1)
    assert.equal(S.sumMonths(byMonth, S.emptyLifecycleCounts).assigned, 10)
})
