#!/usr/bin/env node
/**
 * Backfill users/{uid}.lastSeenAt from every userSessions document, so the SME
 * Risk Register can stop reading the whole userSessions collection.
 *
 *   node scripts/backfill-last-login.cjs <service-account.json>            dry run (default)
 *   node scripts/backfill-last-login.cjs <service-account.json> --apply    write
 *
 * Run it AFTER deploying the onUserSessionLastSeen function (functions/src/lastSeen.ts),
 * so no session written in between is missed, and BEFORE deploying the app change.
 *
 * Rules (the same as functions/src/lastSeenLogic.ts and the register's riskEngine):
 *   a session belongs to trim(uid || userId); its activity is toDate(lastSeenAt || startedAt);
 *   users/{uid}.lastSeenAt = the latest activity of that uid's sessions.
 *   Incubatee users with no sessions get lastSeenAt: null ("checked, none"), so the
 *   register knows it need not read the sessions for them.
 * Writes only move a value forward (a transaction per user), so running it while
 * people use the app, or twice, is safe. Only existing users docs are updated.
 *
 * The report (written next to this script) also checks, for every accepted SME the
 * register shows, that the date it would show from the stored value equals the date
 * it shows today from all sessions, and lists the SMEs that still make the register
 * read every session (not linked to a login, or no incubatee users doc).
 */
const path = require('node:path')
const fs = require('node:fs')

const args = process.argv.slice(2)
const APPLY = args.includes('--apply')
const keyPath = args.find((arg) => !arg.startsWith('--'))
if (!keyPath) {
    console.error('Usage: node scripts/backfill-last-login.cjs <service-account.json> [--apply]')
    process.exit(1)
}

const admin = require(require.resolve('firebase-admin', {
    paths: [path.join(__dirname, '..', 'functions'), path.join(__dirname, '..')],
}))
const serviceAccount = JSON.parse(fs.readFileSync(path.resolve(keyPath), 'utf8'))
admin.initializeApp({ credential: admin.credential.cert(serviceAccount) })
const db = admin.firestore()

// ---- Copies of riskEngine.ts / lastSeenLogic.ts reads (keep in step) ----
const normalizeText = (value) => String(value ?? '').trim()
const normalizeLower = (value) => normalizeText(value).toLowerCase()
function firstNonEmpty(...values) {
    for (const value of values) {
        if (value === 0) return value
        if (value === false) return value
        if (value !== undefined && value !== null && String(value).trim() !== '') return value
    }
    return undefined
}
function toDate(value) {
    if (!value) return null
    if (value instanceof Date) return value
    if (typeof value?.toDate === 'function') return value.toDate()
    if (typeof value === 'string' || typeof value === 'number') {
        const d = new Date(value)
        return Number.isNaN(d.getTime()) ? null : d
    }
    if (typeof value === 'object' && typeof value.seconds === 'number') return new Date(value.seconds * 1000)
    return null
}
const sessionUid = (s) => normalizeText(firstNonEmpty(s?.uid, s?.userId))
const sessionSeenAt = (s) => toDate(firstNonEmpty(s?.lastSeenAt, s?.startedAt))
function getEmail(doc) {
    if (!doc) return undefined
    const value = firstNonEmpty(doc.email, doc.applicantEmail, doc.ownerEmail, doc.contactEmail, doc.userEmail, doc?.contactInfo?.email)
    return value ? String(value).trim().toLowerCase() : undefined
}
const getParticipantId = (doc) =>
    firstNonEmpty(doc.participantId, doc.participantID, doc.incubateeId, doc.smeId, doc.userId, doc.id) ?? ''
const getApplicationId = (doc) => firstNonEmpty(doc.applicationId, doc.applicationID, doc.appId)
const latest = (dates) => dates.filter(Boolean).sort((a, b) => b.getTime() - a.getTime())[0] ?? null
const saDay = (date) => (date ? new Date(date.getTime() + 2 * 3600_000).toISOString().slice(0, 10) : null)
const HOUR_MS = 3600_000

async function main() {
    console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}: reading userSessions, users, accepted applications, participants...`)
    const [sessionsSnap, usersSnap, applicationsSnap, participantsSnap] = await Promise.all([
        db.collection('userSessions').select('uid', 'userId', 'email', 'lastSeenAt', 'startedAt').get(),
        db.collection('users').select('role', 'lastSeenAt').get(),
        db.collection('applications').where('applicationStatus', '==', 'accepted').get(),
        db.collection('participants').get(),
    ])
    const sessions = sessionsSnap.docs.map((d) => ({ id: d.id, ...d.data() }))

    // Latest activity per login.
    const latestByUid = new Map()
    let sessionsWithoutLogin = 0
    let sessionsWithoutDate = 0
    sessions.forEach((s) => {
        const uid = sessionUid(s)
        const seen = sessionSeenAt(s)
        if (!uid) sessionsWithoutLogin++
        if (!seen) sessionsWithoutDate++
        if (!uid || !seen) return
        const current = latestByUid.get(uid)
        if (!current || seen.getTime() > current.getTime()) latestByUid.set(uid, seen)
    })

    // What to write.
    const plan = []
    const existingLaterThanSessions = []
    let unchanged = 0
    usersSnap.docs.forEach((d) => {
        const data = d.data()
        const has = Object.prototype.hasOwnProperty.call(data, 'lastSeenAt')
        const existing = toDate(data.lastSeenAt)
        const computed = latestByUid.get(d.id) ?? null
        if (computed) {
            if (existing && existing.getTime() > computed.getTime()) {
                if (Math.floor(existing.getTime() / HOUR_MS) > Math.floor(computed.getTime() / HOUR_MS))
                    existingLaterThanSessions.push({ uid: d.id, existing: existing.toISOString(), sessions: computed.toISOString() })
                unchanged++
            } else if (existing && existing.getTime() === computed.getTime()) unchanged++
            else plan.push({ uid: d.id, value: computed })
        } else if (data.role === 'incubatee' && !has) {
            plan.push({ uid: d.id, value: null })
        } else unchanged++
    })
    const userIds = new Set(usersSnap.docs.map((d) => d.id))
    const sessionLoginsWithoutUserDoc = [...latestByUid.keys()].filter((uid) => !userIds.has(uid)).length

    // The register, row by row: today's date (all sessions) vs the stored value.
    const participants = participantsSnap.docs.map((d) => ({ id: d.id, ...d.data() }))
    const byPid = new Map()
    const byAppId = new Map()
    participants.forEach((p) => {
        const pid = getParticipantId(p)
        const appId = getApplicationId(p)
        if (pid) byPid.set(pid, p)
        if (appId) byAppId.set(appId, p)
    })
    const incubatees = new Map(usersSnap.docs.filter((d) => d.data().role === 'incubatee').map((d) => [d.id, d]))
    const needFullRead = []
    const differs = []
    let linkedRows = 0
    applicationsSnap.docs.forEach((d) => {
        const application = { id: d.id, ...d.data() }
        if (normalizeLower(application.applicationStatus) !== 'accepted') return
        const participant = byPid.get(getParticipantId(application)) || byAppId.get(getApplicationId(application) || '') || {}
        const linkedUid = normalizeText(firstNonEmpty(participant.uid, application.uid))
        if (!linkedUid || !incubatees.has(linkedUid)) {
            needFullRead.push({ applicationId: d.id, reason: linkedUid ? 'login has no incubatee users doc' : 'not linked to a login' })
            return
        }
        linkedRows++
        const email = getEmail(application) ?? getEmail(participant)
        // riskEngine.getSystemAccessInfo for a linked SME: uid sessions, plus sessions
        // without any uid/userId whose email matches.
        const today = latest(
            sessions
                .filter((s) => {
                    const su = sessionUid(s)
                    if (su) return su === linkedUid
                    return !!email && getEmail(s) === email
                })
                .map(sessionSeenAt)
        )
        // What the register will read once this has run: the later of any value
        // already on the users doc and the sessions' latest.
        const stored = latest([latestByUid.get(linkedUid) ?? null, toDate(incubatees.get(linkedUid).data().lastSeenAt)])
        if (saDay(today) !== saDay(stored))
            differs.push({ applicationId: d.id, uid: linkedUid, today: today?.toISOString() ?? null, stored: stored?.toISOString() ?? null })
    })

    const report = {
        mode: APPLY ? 'apply' : 'dry-run',
        ranAt: new Date().toISOString(),
        sessions: sessions.length,
        sessionsWithoutLogin,
        sessionsWithoutDate,
        loginsWithSessions: latestByUid.size,
        sessionLoginsWithoutUserDoc,
        users: usersSnap.size,
        toWriteDate: plan.filter((p) => p.value).length,
        toWriteNull: plan.filter((p) => !p.value).length,
        unchanged,
        existingLaterThanSessions,
        register: {
            acceptedSmes: applicationsSnap.size,
            linkedRowsUsingStoredValue: linkedRows,
            rowsWhoseDateWouldDiffer: differs,
            rowsThatStillNeedTheFullSessionsRead: needFullRead,
        },
    }

    console.log(`sessions: ${report.sessions} (without uid/userId: ${sessionsWithoutLogin}, without a date: ${sessionsWithoutDate})`)
    console.log(`logins with sessions: ${report.loginsWithSessions} (no users doc: ${sessionLoginsWithoutUserDoc})`)
    console.log(`users: ${report.users}; to write a date: ${report.toWriteDate}; to write null: ${report.toWriteNull}; unchanged: ${unchanged}`)
    console.log(`users whose existing lastSeenAt is later than their sessions: ${existingLaterThanSessions.length}`)
    console.log(`register rows: ${linkedRows} linked; dates that would differ: ${differs.length}; rows still needing the full read: ${needFullRead.length}`)
    if (needFullRead.length) console.log('  (while any row needs the full read, the register keeps reading every session, as today)')

    if (APPLY) {
        let written = 0
        const queue = [...plan]
        const worker = async () => {
            while (queue.length) {
                const item = queue.shift()
                const ref = db.collection('users').doc(item.uid)
                const did = await db.runTransaction(async (tx) => {
                    const snap = await tx.get(ref)
                    if (!snap.exists) return false
                    const data = snap.data()
                    if (item.value === null) {
                        if (Object.prototype.hasOwnProperty.call(data, 'lastSeenAt')) return false
                        tx.update(ref, { lastSeenAt: null })
                        return true
                    }
                    const existing = toDate(data.lastSeenAt)
                    if (existing && existing.getTime() >= item.value.getTime()) return false
                    tx.update(ref, { lastSeenAt: admin.firestore.Timestamp.fromDate(item.value) })
                    return true
                })
                if (did) written++
            }
        }
        await Promise.all(Array.from({ length: 10 }, worker))
        report.written = written
        console.log(`written: ${written}`)
    } else {
        console.log('Dry run: nothing written. Re-run with --apply to write.')
    }

    const reportPath = path.join(__dirname, `backfill-last-login-${APPLY ? 'apply' : 'dry-run'}-report.json`)
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2))
    console.log(`report: ${reportPath}`)
}

main().then(
    () => process.exit(0),
    (error) => {
        console.error(error)
        process.exit(1)
    }
)
