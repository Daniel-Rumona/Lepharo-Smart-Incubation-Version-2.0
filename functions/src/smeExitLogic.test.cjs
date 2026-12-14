const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const Module = require('node:module')
const test = require('node:test')
const ts = require('typescript')

const file = join(__dirname, 'smeExitLogic.ts')
const mod = new Module(file, module)
mod._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText, file)
const logic = mod.exports
const now = Date.parse('2026-12-01T00:00:00Z')

test('the 112 F questionnaire asks the five QMS questions and the SMME sign-off', () => {
    const labels = logic.QMS_112F_FIELDS.map(f => f.label)
    for (const q of ['1. Reason(s) for leaving incubation?', '2. Most satisfying interventions with the incubation?',
        '3. Least satisfying interventions with the incubation?', '4. Would you recommend the programme to other SMMEs?', '5. Comments']) {
        assert.ok(labels.includes(q), q)
    }
    assert.ok(labels.includes('SMME name & surname'))
    assert.equal(new Set(logic.QMS_112F_FIELDS.map(f => f.id)).size, logic.QMS_112F_FIELDS.length)
})

test('the questionnaire draft fills the SMME details', () => {
    const draft = logic.questionnaireDraft({ smmeNo: ' LPH-1 ', companyName: 'Acme', representative: 'Thandi', startedAt: new Date('2025-03-04T10:00:00Z'), endsAt: new Date('2026-12-01T00:00:00Z') })
    assert.deepEqual(draft, { incubation_code: 'LPH-1', company_name: 'Acme', representative: 'Thandi', incubation_start: '2025-03-04', incubation_end: '2026-12-01' })
})

test('ROM signs off a voluntary exit only after the SME responded', () => {
    const base = { type: 'voluntary', status: 'awaiting_response', uploads: [] }
    assert.match(logic.signatureBlocker(base, 'rom', 'r', now), /Wait for the SME/)
    assert.equal(logic.signatureBlocker({ ...base, status: 'response_received', responseReceivedAt: new Date() }, 'rom', 'r', now), null)
    assert.equal(logic.signatureBlocker({ ...base, uploads: [{ kind: 'signed_form' }] }, 'rom', 'r', now), null)
    assert.match(logic.signatureBlocker({ ...base, responseReceivedAt: new Date() }, 'coordinator', 'c', now), /signed off by ROM/)
    assert.equal(logic.statusAfterSignature('rom'), 'exited')
})

test('160 F needs proof, then the coordinator, then a different ROM signatory after any notice period', () => {
    const base = { type: 'non_responsive', status: 'awaiting_response', uploads: [], signatures: {} }
    assert.match(logic.signatureBlocker(base, 'coordinator', 'c', now), /Attach proof/)
    const proof = { ...base, uploads: [{ kind: 'proof' }] }
    assert.equal(logic.signatureBlocker(proof, 'coordinator', 'c', now), null)
    assert.match(logic.signatureBlocker(proof, 'rom', 'r', now), /Co-ordinator signs the declaration first/)
    const signed = { ...proof, status: 'awaiting_rom', signatures: { coordinator: { uid: 'c' } } }
    assert.match(logic.signatureBlocker(signed, 'coordinator', 'c', now), /already signed/)
    assert.match(logic.signatureBlocker(signed, 'rom', 'c', now), /different person/)
    assert.equal(logic.signatureBlocker(signed, 'rom', 'r', now), null)
    const noticed = { ...signed, finalNotice: { deadline: new Date(now + 86400000).toISOString() } }
    assert.match(logic.signatureBlocker(noticed, 'rom', 'r', now), /has until 2026-12-02/)
    assert.equal(logic.signatureBlocker({ ...noticed, finalNotice: { deadline: new Date(now - 1).toISOString() } }, 'rom', 'r', now), null)
    assert.match(logic.signatureBlocker({ ...signed, status: 'cancelled' }, 'rom', 'r', now), /closed/)
})

test('exit reasons name the QMS form', () => {
    assert.equal(logic.exitReasonText('voluntary'), 'Voluntary exit (LEP QMS 112 F)')
    assert.equal(logic.exitReasonText('non_responsive', 'death_of_director'), 'Automatic exit: Death of the Director (LEP QMS 160 F)')
})

test('population rules keep exits in history and out of current figures', () => {
    const statusFile = join(__dirname, 'smeIncubationLogic.ts')
    const statusMod = new Module(statusFile, module)
    statusMod._compile(ts.transpileModule(readFileSync(statusFile, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, statusFile)
    const popFile = join(__dirname, 'smePopulationLogic.ts')
    const pop = new Module(popFile, module)
    pop.require = dep => { if (dep === './smeIncubationLogic') return statusMod.exports; throw new Error(dep) }
    pop._compile(ts.transpileModule(readFileSync(popFile, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, popFile)
    const p = pop.exports
    const exited = { incubationStatus: 'Exited', exitedAt: '2026-06-15T00:00:00Z' }
    const active = { incubationStatus: 'Potential Exit' }
    assert.equal(p.isCurrentSme(active), true)
    assert.equal(p.isCurrentSme(exited), false)
    assert.equal(p.incubatingDuring(exited, '2026-06-01'), true)
    assert.equal(p.incubatingDuring(exited, '2026-07-01'), false)
    assert.equal(p.incubatingDuring(exited, null), true)
    assert.equal(p.incubatingDuring({ incubationStatus: 'exited' }, '2020-01-01'), false)
    assert.equal(p.incubatingDuring({ incubationStatus: 'Exited', incubationStatusChangedAt: '2026-08-01' }, '2026-07-01'), true)
    assert.equal(p.exitedBetween(exited, '2026-06-01', '2026-06-30'), true)
    assert.equal(p.exitedBetween(exited, '2026-07-01', null), false)
    assert.equal(p.participantExited({ exitedProgramIds: ['p1'] }, 'p1'), true)
    assert.equal(p.participantExited({ exitedProgramIds: ['p1'] }, 'p2'), false)
})
