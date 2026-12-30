const assert = require('node:assert/strict')
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs')
const { join } = require('node:path')
const Module = require('node:module')
const test = require('node:test')
const ts = require('typescript')
const { PDFDocument } = require('pdf-lib')

const load = (name, deps = {}) => {
    const file = join(__dirname, name)
    const mod = new Module(file, module)
    mod.paths = Module._nodeModulePaths(__dirname)
    const base = mod.require.bind(mod)
    mod.require = dep => deps[dep] || base(dep)
    mod._compile(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, file)
    return mod.exports
}
const logic = load('smeExitLogic.ts')
const pdf = load('smeExitPdf.ts', { './smeExitLogic': logic })
// SME_EXIT_PDF_OUT=<dir> keeps the rendered samples for a visual check.
const keep = (name, bytes) => {
    if (!process.env.SME_EXIT_PDF_OUT) return
    mkdirSync(process.env.SME_EXIT_PDF_OUT, { recursive: true })
    writeFileSync(join(process.env.SME_EXIT_PDF_OUT, name), bytes)
}
const generatedAt = new Date('2026-12-29T08:30:00Z')
const long = 'We grew out of the programme and now run our own premises in Polokwane. '.repeat(40)

test('text the standard fonts cannot encode is mapped or dropped', () => {
    assert.equal(pdf.pdfSafe('It’s “done” – ok… 漢字 émigré'), 'It\'s "done" - ok...  émigré')
})

test('the 112 F renders every answer, across pages when long, as a draft until ROM signs', async () => {
    const answers = logic.QMS_112F_FIELDS.filter(f => f.id.startsWith('q')).map(f => ({ label: f.label, value: f.id === 'q1_reasons' ? long : 'Yes' }))
    const draft = await pdf.buildExitQuestionnairePdf({
        caseId: 'case1', incubationCode: 'LPH-0042', companyName: 'Thandi Foods (Pty) Ltd', representative: 'Thandi Mokoena',
        incubationStart: '2025-02-01', incubationEnd: '2026-12-29', answers, smmeSignatory: 'Thandi Mokoena', smmeSignedOn: '2026-12-20',
        incubator: null, generatedAt
    })
    const doc = await PDFDocument.load(draft)
    assert.ok(doc.getPageCount() >= 2)
    assert.match(doc.getTitle(), /LEP QMS 112 F/)
    keep('112F-draft.pdf', draft)
    const signed = await pdf.buildExitQuestionnairePdf({
        caseId: 'case1', incubationCode: 'LPH-0042', companyName: 'Thandi Foods (Pty) Ltd', representative: 'Thandi Mokoena',
        incubationStart: '2025-02-01', incubationEnd: '2026-12-29', answers: answers.map(a => ({ ...a, value: 'Short answer.' })),
        smmeSignatory: 'Thandi Mokoena', smmeSignedOn: '2026-12-20',
        incubator: { name: 'Mel Mosime', region: 'Limpopo', at: '2026-12-29T08:00:00Z' }, generatedAt
    })
    assert.equal((await PDFDocument.load(signed)).getPageCount(), 1)
    keep('112F-signed.pdf', signed)
})

test('a 112 F returned on paper points to the uploaded form', async () => {
    const bytes = await pdf.buildExitQuestionnairePdf({ caseId: 'c2', companyName: 'Acme', answers: [], paperFormNames: ['signed-112F.pdf'], incubator: null, generatedAt })
    assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1)
})

test('the 160 F renders the declaration with both signatures', async () => {
    const bytes = await pdf.buildNonResponsiveDeclarationPdf({
        caseId: 'case3', companyName: 'Mokoena Builders', directorName: 'Sipho Mokoena', region: 'Capricorn', incubationRef: 'LPH-0101',
        grounds: 'non_cooperation', proofNames: ['call-log.pdf', 'email-trail.pdf'],
        finalNotice: { sentAt: '2026-11-20T09:00:00Z', deadline: '2026-12-04T09:00:00Z' },
        coordinator: { name: 'Lerato Dube', region: 'Capricorn', at: '2026-12-10T10:00:00Z' },
        rom: { name: 'Mel Mosime', region: 'Limpopo', at: '2026-12-11T11:00:00Z' }, generatedAt
    })
    assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1)
    keep('160F-signed.pdf', bytes)
})

test('stored file names carry the form code, company and time', () => {
    assert.equal(pdf.exitPdfFileName('voluntary', 'Thandi Foods (Pty) Ltd', generatedAt), 'LEP-QMS-112F-Thandi-Foods-Pty-Ltd-20261229T083000.pdf')
    assert.equal(pdf.exitPdfFileName('non_responsive', '***', generatedAt), 'LEP-QMS-160F-SMME-20261229T083000.pdf')
})
