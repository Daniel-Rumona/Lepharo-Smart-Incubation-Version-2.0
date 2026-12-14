// node --test functions/src/lastSeenLogic.test.cjs
// Compiles the TypeScript source in memory, so nothing is written to functions/lib.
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

const L = require('./lastSeenLogic.ts')

const ts_ = iso => ({ toDate: () => new Date(iso) })
const d = iso => new Date(iso)

test('a session belongs to its uid, else its userId, trimmed', () => {
    assert.equal(L.sessionUid({ uid: ' abc ', userId: 'x' }), 'abc')
    assert.equal(L.sessionUid({ uid: '', userId: 'legacy' }), 'legacy')
    assert.equal(L.sessionUid({ uid: '   ', userId: 'legacy' }), 'legacy')
    assert.equal(L.sessionUid({ email: 'a@b.co' }), '')
    assert.equal(L.sessionUid(null), '')
})

test('activity is lastSeenAt, else startedAt, read like the register reads it', () => {
    assert.deepEqual(L.sessionSeenAt({ startedAt: ts_('2026-01-01T08:00:00Z'), lastSeenAt: ts_('2026-01-02T09:00:00Z') }), d('2026-01-02T09:00:00Z'))
    assert.deepEqual(L.sessionSeenAt({ startedAt: ts_('2026-01-01T08:00:00Z') }), d('2026-01-01T08:00:00Z'))
    assert.deepEqual(L.sessionSeenAt({ startedAt: '2026-01-01T08:00:00Z', lastSeenAt: null }), d('2026-01-01T08:00:00Z'))
    assert.deepEqual(L.sessionSeenAt({ lastSeenAt: { seconds: 1767254400 } }), new Date(1767254400 * 1000))
    // A present but unreadable lastSeenAt does not fall back to startedAt (as in riskEngine).
    assert.equal(L.sessionSeenAt({ lastSeenAt: 'not a date', startedAt: ts_('2026-01-01T08:00:00Z') }), null)
    assert.equal(L.sessionSeenAt({ lastSeenAt: 0, startedAt: ts_('2026-01-01T08:00:00Z') }), null)
    assert.equal(L.sessionSeenAt({}), null)
})

test('the stored value only moves forward, and only into a later hour', () => {
    assert.equal(L.shouldAdvance(null, d('2026-01-01T08:00:00Z')), true)
    assert.equal(L.shouldAdvance(d('2026-01-01T08:05:00Z'), d('2026-01-01T08:59:00Z')), false)
    assert.equal(L.shouldAdvance(d('2026-01-01T08:59:00Z'), d('2026-01-01T09:00:00Z')), true)
    assert.equal(L.shouldAdvance(d('2026-01-02T08:00:00Z'), d('2026-01-01T09:00:00Z')), false)
    assert.equal(L.shouldAdvance(d('2026-01-01T08:00:00Z'), null), false)
})

test('the kept value stays in the same hour as the real last activity, so the shown day matches', () => {
    // A tab pinging every minute from 21:10 to 22:40 UTC (23:10 to 00:40 in South Africa).
    let stored = null
    let latest = null
    for (let t = Date.parse('2026-01-01T21:10:00Z'); t <= Date.parse('2026-01-01T22:40:00Z'); t += 60_000) {
        const next = new Date(t)
        latest = next
        if (L.shouldAdvance(stored, next)) stored = next
    }
    assert.deepEqual(stored, d('2026-01-01T22:00:00Z'))
    assert.equal(Math.floor(stored.getTime() / L.HOUR_MS), Math.floor(latest.getTime() / L.HOUR_MS))
    // Same calendar day in South Africa (UTC+2) for the kept and the real value.
    const saDay = date => new Date(date.getTime() + 2 * L.HOUR_MS).toISOString().slice(0, 10)
    assert.equal(saDay(stored), saDay(latest))
    assert.equal(saDay(latest), '2026-01-02')
})

test('a ping within the same hour skips the users read; a new hour or a new session does not', () => {
    const before = { uid: 'u1', startedAt: ts_('2026-01-01T08:00:00Z'), lastSeenAt: ts_('2026-01-01T08:10:00Z') }
    assert.equal(L.sessionChangeIsWithinSameHour(before, { ...before, lastSeenAt: ts_('2026-01-01T08:50:00Z') }), true)
    assert.equal(L.sessionChangeIsWithinSameHour(before, { ...before, endedAt: ts_('2026-01-01T09:30:00Z') }), true)
    assert.equal(L.sessionChangeIsWithinSameHour(before, { ...before, lastSeenAt: ts_('2026-01-01T09:01:00Z') }), false)
    assert.equal(L.sessionChangeIsWithinSameHour(null, before), false)
    assert.equal(L.sessionChangeIsWithinSameHour(before, { ...before, uid: 'u2' }), false)
})

test('latest activity per login over many sessions matches the register\'s pick', () => {
    const latest = L.latestSeenByUid([
        { uid: 'u1', startedAt: ts_('2026-01-01T08:00:00Z'), lastSeenAt: ts_('2026-01-01T09:00:00Z') },
        { uid: 'u1 ', startedAt: ts_('2026-02-01T08:00:00Z') },
        { userId: 'u2', startedAt: ts_('2025-05-01T08:00:00Z') },
        { uid: 'u3', lastSeenAt: 'garbage', startedAt: ts_('2026-01-01T08:00:00Z') },
        { email: 'nouid@x.co', startedAt: ts_('2026-03-01T08:00:00Z') },
    ])
    assert.deepEqual([...latest.keys()].sort(), ['u1', 'u2'])
    assert.deepEqual(latest.get('u1'), d('2026-02-01T08:00:00Z'))
    assert.deepEqual(latest.get('u2'), d('2025-05-01T08:00:00Z'))
})
