const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const ts = require('typescript')

const filename = path.join(__dirname, 'appointmentOutcome.ts')
const loaded = new Module(filename, module)
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText, filename)
const { appointmentOutcome } = loaded.exports

const outcome = (status, ended, rsvps, attendance) => appointmentOutcome({ status, ended, rsvps, attendance })

test('closed appointments keep their outcome', () => {
    assert.equal(outcome('completed', true, ['confirmed'], ['attended']), 'completed')
    assert.equal(outcome('not_held', true, ['confirmed'], ['unverified']), 'missed')
    assert.equal(outcome('cancelled', false, ['confirmed'], ['unverified']), 'cancelled')
    assert.equal(outcome('postponed', false, ['pending'], ['unverified']), 'cancelled')
})

test('ended with attendance recorded is completed, even without coverage notes', () => {
    assert.equal(outcome('awaiting_coverage', true, ['confirmed'], ['attended']), 'completed')
    assert.equal(outcome('awaiting_coverage', true, ['pending', 'confirmed'], ['unverified', 'partially_attended']), 'completed')
})

test('ended with no attendance recorded is outcome pending, never "Needs coverage"', () => {
    assert.equal(outcome('awaiting_coverage', true, ['confirmed'], ['unverified']), 'pending')
})

test('ended with every SME a no-show is missed', () => {
    assert.equal(outcome('awaiting_coverage', true, ['confirmed', 'pending'], ['no_show', 'no_show']), 'missed')
})

test('declines', () => {
    assert.equal(outcome('scheduled', false, ['declined'], ['unverified']), 'declined')
    assert.equal(outcome('scheduled', false, ['declined', 'confirmed'], ['unverified', 'unverified']), 'upcoming')
    assert.equal(outcome('awaiting_coverage', true, ['declined'], ['unverified']), 'declined')
})

test('not yet ended is upcoming', () => {
    assert.equal(outcome('scheduled', false, ['pending'], ['unverified']), 'upcoming')
    assert.equal(outcome('in_progress', false, ['confirmed'], ['unverified']), 'upcoming')
})
