const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const Module = require('node:module')
const test = require('node:test')
const ts = require('typescript')

const load = (name, deps = {}) => {
    const file = join(__dirname, name)
    const mod = new Module(file, module)
    mod.require = dep => {
        if (deps[dep]) return deps[dep]
        throw new Error(`unexpected require ${dep}`)
    }
    mod._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
    }).outputText, file)
    return mod.exports
}
const status = load('smeIncubationLogic.ts')
const logic = load('smeEngagementLogic.ts', { './smeIncubationLogic': status })

const DAY = 86400000
const now = Date.parse('2026-12-01T00:00:00Z')
const ago = days => new Date(now - days * DAY).toISOString()
const attended = (departmentId, days, extra = {}) => ({
    departmentId, assignmentStatus: 'completed', completedAt: ago(days), createdAt: ago(days + 5), ...extra
})
const open = (departmentId, createdDays) => ({ departmentId, assignmentStatus: 'assigned', createdAt: ago(createdDays) })
const run = (overrides = {}) => logic.departmentEngagement({
    expectedDepartmentIds: ['a', 'b', 'c', 'd'],
    assignments: [], appointments: [], freezes: [], now, neglectDays: 60, freezeShare: 0.5,
    departmentName: id => id.toUpperCase(),
    ...overrides
})

test('settings fall back to safe defaults and per-programme lists win', () => {
    const settings = logic.normalizeEngagementSettings({ defaultDepartmentIds: ['a', 'a', ''], programs: { p1: ['b'], p2: [] }, freezeShare: 7, neglectDays: 2 })
    assert.deepEqual(settings.defaultDepartmentIds, ['a'])
    assert.equal(settings.freezeShare, 0.5)
    assert.equal(settings.neglectDays, 60)
    assert.deepEqual(logic.expectedDepartmentsFor(settings, 'p1'), ['b'])
    assert.deepEqual(logic.expectedDepartmentsFor(settings, 'p2'), ['a'])
    assert.deepEqual(logic.expectedDepartmentsFor(settings, 'none'), ['a'])
})

test('half of the expected departments freezing makes a Potential Exit', () => {
    const one = run({ freezes: [{ departmentId: 'a', status: 'active' }] })
    assert.equal(one.freezeExit, false)
    assert.equal(one.flagged, true)
    assert.deepEqual(one.flagReasons, ['Frozen by A'])
    const two = run({ freezes: [{ departmentId: 'a' }, { departmentId: 'b' }, { departmentId: 'c', status: 'lifted' }] })
    assert.equal(two.freezeThreshold, 2)
    assert.equal(two.frozenExpectedCount, 2)
    assert.equal(two.freezeExit, true)
    assert.deepEqual(two.flagReasons, ['Frozen by 2 of 4 departments'])
})

test('freezes from departments the SME is not expected to work with do not count', () => {
    const result = run({ freezes: [{ departmentId: 'x' }, { departmentId: 'y' }, { departmentId: 'a' }] })
    assert.equal(result.frozenExpectedCount, 1)
    assert.equal(result.freezeExit, false)
    assert.deepEqual(result.frozenDepartmentIds, ['x', 'y', 'a'])
})

test('an all-services freeze is a Potential Exit even without expected departments', () => {
    const result = run({ expectedDepartmentIds: [], freezes: [{ scope: 'all' }] })
    assert.equal(result.allServicesFrozen, true)
    assert.equal(result.freezeExit, true)
    assert.deepEqual(result.frozenDepartmentIds, [])
})

test('an SME active with one department but not another is flagged as neglecting it', () => {
    const result = run({
        assignments: [attended('a', 5), open('b', 90), open('c', 10)]
    })
    assert.deepEqual(result.engagedDepartmentIds, ['a', 'c'])
    assert.deepEqual(result.neglectedDepartmentIds, ['b'])
    assert.deepEqual(result.notStartedDepartmentIds, ['d'])
    assert.equal(result.neglectFlag, true)
    assert.equal(result.freezeExit, false)
    assert.deepEqual(result.flagReasons, ['Neglecting B'])
})

test('an SME inactive everywhere is left to the inactivity rule, not flagged as neglect', () => {
    const result = run({ assignments: [attended('a', 100), open('b', 120)] })
    assert.deepEqual(result.neglectedDepartmentIds, [])
    assert.equal(result.neglectFlag, false)
})

test('appointment attendance counts as engagement with that department', () => {
    const result = run({
        assignments: [attended('a', 3), open('b', 100)],
        appointments: [{ departmentId: 'b', attendance: { checkedInAt: ago(4) } }]
    })
    assert.deepEqual(result.neglectedDepartmentIds, [])
    assert.ok(result.engagedDepartmentIds.includes('b'))
})

test('incubationState holds a freeze exit and restores the earlier status once lifted', () => {
    const app = { acceptedAt: ago(30), incubationStatus: 'Inactive', departmentEngagement: { freezeExit: true } }
    assert.equal(status.incubationState(app, {}, now - 2 * DAY, now).status, 'Potential Exit')
    const held = { acceptedAt: ago(30), incubationStatus: 'Potential Exit', incubationStatusSource: 'department_freezes', statusBeforeFreezeExit: 'Inactive', departmentEngagement: { freezeExit: false } }
    assert.equal(status.incubationState(held, {}, now - 2 * DAY, now).status, 'Inactive')
    const old = { ...held, acceptedAt: ago(200) }
    assert.equal(status.incubationState(old, {}, null, now).status, 'Potential Exit')
    const exited = { acceptedAt: ago(30), incubationStatus: 'Exited', departmentEngagement: { freezeExit: true } }
    assert.equal(status.incubationState(exited, {}, null, now).status, 'Exited')
})
