// Training Academy: trainings running in the period, the sessions held and
// their attendance, enrolments and certificates issued.

import dayjs from 'dayjs'
import { collection, documentId, getDocs, query, where } from 'firebase/firestore'
import { db } from '@/firebase'
import { nf, norm, pct, plural, toDate, within, type DepartmentModule, type ReportSection } from '../model'

const chunks = <T,>(list: T[], size = 30) => {
    const out: T[][] = []
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
    return out
}

/** Documents whose `field` is one of `values`, read 30 at a time. */
const whereIn = async (name: string, field: string, values: string[]) => {
    const rows: any[] = []
    for (const part of chunks(values)) {
        const snap = await getDocs(query(collection(db, name), where(field === 'id' ? documentId() : field, 'in', part)))
        snap.docs.forEach(d => rows.push({ id: d.id, ...(d.data() as any) }))
    }
    return rows
}

export const trainingModule: DepartmentModule = {
    title: 'Trainings',
    build: async ctx => {
        const trainingSnap = await getDocs(collection(db, 'trainings'))
        const allTrainings = trainingSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
        // A training can be picked as the active programme; then only that one counts.
        const picked = ctx.programId ? allTrainings.filter(t => t.id === ctx.programId) : []
        const trainings = (picked.length ? picked : allTrainings).filter(t => {
            const s = toDate(t.durationStart)
            const e = toDate(t.durationEnd)
            return (!s || s.getTime() <= ctx.end.valueOf()) && (!e || e.getTime() >= ctx.start.valueOf())
        })
        const ids = trainings.map(t => t.id)
        if (!ids.length)
            return {
                sections: [{ key: 'trainings', title: 'Trainings', empty: 'No trainings ran in this period.' }],
                highlights: ['No trainings ran in this period.']
            }

        // Sessions booked in the period, from each training's plan.
        const planned = trainings.flatMap(t =>
            (Array.isArray(t.plan) ? t.plan : [])
                .filter((s: any) => s.appointmentSessionId && within(toDate(s.startAt), ctx.start, ctx.end))
                .map((s: any) => ({ trainingId: t.id, title: norm(s.title) || 'Session', sessionId: String(s.appointmentSessionId), startAt: toDate(s.startAt)! }))
        )
        const [sessionDocs, enrollments, certificates] = await Promise.all([
            whereIn('appointmentSessions', 'id', Array.from(new Set(planned.map(p => p.sessionId)))),
            whereIn('trainingEnrollments', 'trainingId', ids),
            whereIn('trainingCertificates', 'trainingId', ids)
        ])
        const sessionsById = new Map(sessionDocs.map(s => [s.id, s]))
        const now = Date.now()
        const sessions = planned
            .map(p => {
                const s = sessionsById.get(p.sessionId)
                const start = toDate(s?.startAt) || p.startAt
                const held = s?.status !== 'cancelled' && s?.coverage?.held !== false && start.getTime() <= now
                return {
                    ...p,
                    start,
                    held,
                    invited: Number(s?.attendanceSummary?.invitedCount || 0),
                    attended: Number(s?.attendanceSummary?.attendedCount || 0)
                }
            })
            .sort((a, b) => a.start.getTime() - b.start.getTime())
        const held = sessions.filter(s => s.held)
        const invited = held.reduce((t, s) => t + s.invited, 0)
        const attended = held.reduce((t, s) => t + s.attended, 0)

        const enrolled = enrollments.filter(e => e.status === 'enrolled')
        const discontinued = enrollments.filter(e => e.status === 'discontinued' && within(toDate(e.discontinuedAt), ctx.start, ctx.end))
        const issued = certificates.filter(c => c.status === 'issued' && within(toDate(c.issuedAt), ctx.start, ctx.end))
        const awaitingSignature = certificates.filter(c => c.status === 'pending_signature')

        const nameOf = new Map(trainings.map(t => [t.id, norm(t.name) || 'Training']))
        const perTraining = trainings.map(t => {
            const own = held.filter(s => s.trainingId === t.id)
            const inv = own.reduce((n, s) => n + s.invited, 0)
            const att = own.reduce((n, s) => n + s.attended, 0)
            return [
                nameOf.get(t.id)!,
                own.length,
                inv ? `${pct(att, inv)}%` : '—',
                enrolled.filter(e => e.trainingId === t.id).length,
                issued.filter(c => c.trainingId === t.id).length
            ]
        })
        const lowAttendance = held.filter(s => s.invited >= 5 && s.attended / s.invited < 0.5)

        const section: ReportSection = {
            key: 'trainings',
            title: 'Trainings',
            intro: picked.length
                ? `The ${nameOf.get(picked[0].id)} training in this period.`
                : `${plural(trainings.length, 'training')} running in the period.`,
            tiles: [
                { label: 'Trainings running', value: nf(trainings.length) },
                { label: 'Sessions held', value: nf(held.length), note: sessions.length > held.length ? `${nf(sessions.length - held.length)} still to come or not held` : undefined },
                { label: 'Attendance', value: invited ? `${pct(attended, invited)}%` : '—', note: `${nf(attended)} of ${nf(invited)} invitations` },
                { label: 'SMEs enrolled', value: nf(enrolled.length), note: discontinued.length ? `${nf(discontinued.length)} discontinued in the period` : undefined },
                { label: 'Certificates issued', value: nf(issued.length), note: awaitingSignature.length ? `${nf(awaitingSignature.length)} awaiting signature` : undefined }
            ],
            charts: held.length
                ? [
                      {
                          title: 'Attendance by session',
                          type: 'column',
                          labels: held.slice(-12).map(s => `${dayjs(s.start).format('D MMM')} ${s.title}`),
                          series: [
                              { name: 'Invited', values: held.slice(-12).map(s => s.invited) },
                              { name: 'Attended', values: held.slice(-12).map(s => s.attended) }
                          ],
                          caption: held.length > 12 ? `The last 12 of ${held.length} sessions held.` : undefined
                      }
                  ]
                : [],
            tables: [
                { title: 'By training', head: ['Training', 'Sessions held', 'Attendance', 'SMEs enrolled', 'Certificates issued'], body: perTraining },
                ...(held.length
                    ? [
                          {
                              title: 'Sessions held',
                              head: ['Date', 'Training', 'Session', 'Invited', 'Attended'],
                              body: held.map(s => [dayjs(s.start).format('D MMM YYYY'), nameOf.get(s.trainingId)!, s.title, s.invited, s.attended])
                          }
                      ]
                    : [])
            ]
        }

        const highlights = [
            held.length
                ? `${plural(held.length, 'training session')} held across ${plural(trainings.length, 'training')}${invited ? `, with ${pct(attended, invited)}% attendance` : ''}.`
                : `${plural(trainings.length, 'training')} ran, but no sessions were held in the period.`,
            ...(issued.length ? [`${plural(issued.length, 'certificate')} issued.`] : [])
        ]
        const issues: string[] = []
        const nextSteps: string[] = []
        if (lowAttendance.length) {
            issues.push(`${plural(lowAttendance.length, 'session')} had under half of those invited attend.`)
            nextSteps.push('Contact the SMEs who missed the low-attendance sessions and book catch-ups.')
        }
        if (awaitingSignature.length) nextSteps.push(`Sign the ${plural(awaitingSignature.length, 'certificate')} awaiting signature.`)
        if (discontinued.length) issues.push(`${plural(discontinued.length, 'SME')} discontinued a training in the period.`)

        return {
            sections: [section],
            headline: [
                { label: 'Sessions held', value: nf(held.length) },
                { label: 'Attendance', value: invited ? `${pct(attended, invited)}%` : '—' }
            ],
            highlights,
            issues,
            nextSteps
        }
    }
}
