const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const Module = require('node:module')
const test = require('node:test')
const ts = require('typescript')

const sourcePath = join(__dirname, 'departmentAccessLogic.ts')
const mod = new Module(sourcePath, module)
mod._compile(ts.transpileModule(readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText, sourcePath)
const { decideDepartmentAccess, allowedDepartmentIds, canSwitchTo } = mod.exports

const known = new Set(['academy', 'qms', 'me', 'hr'])
const admin = { uid: 'admin', role: 'system_admin' }
const hod = { uid: 'hod', role: 'operations', departmentId: 'academy', departmentIds: ['academy', 'qms'] }
const coord = { uid: 'coord', role: 'coordinator', departmentId: 'academy' }
const decide = (caller, target, requested) => decideDepartmentAccess({ caller, target, requested, knownDepartmentIds: known })

test('allowed list always includes the current department', () => {
    assert.deepEqual(allowedDepartmentIds({ departmentId: 'qms', departmentIds: ['academy'] }), ['qms', 'academy'])
    assert.deepEqual(allowedDepartmentIds({ departmentId: 'qms' }), ['qms'])
})

test('an admin can give any staff member any department', () => {
    const r = decide(admin, { uid: 'h', role: 'hr', departmentId: 'hr' }, ['me', 'qms'])
    assert.equal(r.ok, true)
    assert.deepEqual(r.change.departmentIds, ['hr', 'me', 'qms'])
    assert.deepEqual(r.change.added, ['me', 'qms'])
})

test('the current department can never be removed', () => {
    const r = decide(admin, { uid: 'c', role: 'coordinator', departmentId: 'academy', departmentIds: ['academy', 'qms'] }, [])
    assert.equal(r.ok, true)
    assert.deepEqual(r.change.departmentIds, ['academy'])
    assert.deepEqual(r.change.removed, ['qms'])
})

test('an HOD can pass on a department they hold to a coordinator in their department', () => {
    const r = decide(hod, coord, ['qms'])
    assert.equal(r.ok, true)
    assert.deepEqual(r.change.added, ['qms'])
})

test('an HOD cannot give a department they do not hold', () => {
    const r = decide(hod, coord, ['me'])
    assert.equal(r.ok, false)
})

test('an HOD cannot take away a department they do not hold', () => {
    const r = decide(hod, { ...coord, departmentIds: ['academy', 'me'] }, [])
    assert.equal(r.ok, false)
})

test('an HOD cannot grant to another HOD, HR, a centre coordinator or an admin', () => {
    for (const role of ['operations', 'hr', 'projectadmin', 'director', 'system_admin']) {
        assert.equal(decide(hod, { uid: 'x', role, departmentId: 'academy' }, ['qms']).ok, false, role)
    }
})

test('an HOD cannot grant to someone outside their departments', () => {
    assert.equal(decide(hod, { uid: 'x', role: 'coordinator', departmentId: 'hr' }, ['qms']).ok, false)
})

test('an HOD cannot change their own departments', () => {
    assert.equal(decide(hod, hod, ['academy', 'qms', 'me']).ok, false)
})

test('coordinators and others cannot grant at all', () => {
    assert.equal(decide({ ...coord, departmentIds: ['academy', 'qms'] }, { uid: 'e', role: 'employee', departmentId: 'academy' }, ['qms']).ok, false)
})

test('SMEs and unknown departments are refused', () => {
    assert.equal(decide(admin, { uid: 's', role: 'incubatee', departmentId: 'academy' }, ['qms']).ok, false)
    assert.equal(decide(admin, { uid: 's', role: 'coordinator', participantId: 'p1', departmentId: 'academy' }, ['qms']).ok, false)
    assert.equal(decide(admin, coord, ['made-up']).ok, false)
})

test('a request that changes nothing is allowed for anyone and writes nothing new', () => {
    const r = decide({ uid: 'e', role: 'employee' }, coord, ['academy'])
    assert.equal(r.ok, true)
    assert.equal(r.change.added.length + r.change.removed.length, 0)
})

test('switching only into an allowed department', () => {
    const user = { role: 'coordinator', departmentId: 'academy', departmentIds: ['academy', 'qms'] }
    assert.equal(canSwitchTo(user, 'qms'), true)
    assert.equal(canSwitchTo(user, 'me'), false)
    assert.equal(canSwitchTo({ role: 'incubatee', departmentId: 'a', departmentIds: ['a', 'b'] }, 'b'), false)
})
