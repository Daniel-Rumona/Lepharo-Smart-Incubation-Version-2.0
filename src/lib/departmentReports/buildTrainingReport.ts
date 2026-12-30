// The training report: the same figures as the Training report page (from
// buildTrainingView, which the training dashboard also uses), laid out for the
// shared report renderer so it exports as PDF, PowerPoint and Word like the
// department and M&E reports.
//
//   1. Summary            headline tiles and a few plain sentences
//   2. Delivery           sessions against plan, attendance by session
//   3. Attendance         by SME, with who is below 75%
//   4. Courses            completion and assessments (only when linked)
//   5. Enrolment and certificates
//   6. Follow-ups         SMEs flagged on the report page, and next steps

import dayjs, { type Dayjs } from 'dayjs'
import type { Training } from '@/components/trainings/trainingStorage'
import type { TrainingCertificate } from '@/components/trainings/certification'
import { planSessionLabel } from '@/components/trainings/trainingPlan'
import { buildTrainingView, pct, type SmeRow, type TrainingProgramData } from '@/components/dashboards/training/useTrainingProgram'
import { reportPeriodName } from '@/utils/reportFileName'
import { nf, plural, type DepartmentReport, type ReportSection, type ReportTile } from './model'

/** Slides keep this many SME rows (one slide); PDF and Word list them all. */
const DECK_SME_ROWS = 10
/** The attendance chart shows the latest sessions; the table lists every one. */
const CHART_SESSIONS = 12

export type BuildTrainingReportParams = {
    training: Training
    data: TrainingProgramData
    /** Null when the viewer can't read certificates: the report then leaves them out. */
    certificates: TrainingCertificate[] | null
    range: [Dayjs, Dayjs]
    preparedBy: string
    /** The viewer's department, for the cover. */
    departmentName?: string
}

const smeName = (r: SmeRow) => r.sme.companyName && r.sme.companyName !== r.sme.name ? `${r.sme.name} (${r.sme.companyName})` : r.sme.name
const rate = (attended: number, of: number) => (of ? pct(attended, of) : null)
const pctText = (v: number | null) => (v === null ? '—' : `${v}%`)

export function buildTrainingReport(p: BuildTrainingReportParams): DepartmentReport {
    const { training, data, certificates } = p
    const start = p.range[0].startOf('day')
    const end = p.range[1].endOf('day')
    const view = buildTrainingView(data, training, [start.toDate(), end.toDate()])
    const periodLabel = reportPeriodName(start, end)
    const hasCourses = view.courses.length > 0

    // ---- sessions
    const sessions = view.held
        .map(s => {
            const invited = s.invites.length
            const attended = s.invites.filter(i => i.attendance?.status === 'attended').length
            return {
                title: planSessionLabel(s.plan),
                date: s.start,
                facilitator: s.plan.deliveredBy || s.plan.facilitatorName || '—',
                invited,
                attended,
                rate: rate(attended, invited)
            }
        })
        .sort((a, b) => (a.date?.getTime() || 0) - (b.date?.getTime() || 0))
    const unscheduled = view.live.filter(s => !s.booked).length
    const scheduled = view.live.length - unscheduled
    const notHeld = Math.max(scheduled - view.held.length - view.upcoming.length, 0)
    const lowSessions = sessions.filter(s => s.invited >= 3 && (s.rate ?? 100) < 50)

    // ---- SMEs
    const smeRate = (r: SmeRow) => rate(r.attended, r.held)
    const rows = [...view.rows].sort((a, b) => (smeRate(a) ?? 101) - (smeRate(b) ?? 101) || a.sme.name.localeCompare(b.sme.name))
    const withSessions = rows.filter(r => r.held > 0)
    const below = withSessions.filter(r => (smeRate(r) ?? 0) < 75)
    const full = withSessions.filter(r => smeRate(r) === 100)

    // ---- certificates in the period
    const issued = certificates?.filter(c => c.status === 'issued' && c.issuedAt && !dayjs(c.issuedAt).isBefore(start) && !dayjs(c.issuedAt).isAfter(end)) ?? null
    const awaitingSignature = certificates?.filter(c => c.status === 'pending_signature').length ?? 0

    // ---- flags
    const flagCounts = new Map<string, number>()
    view.attention.forEach(r => r.flags.forEach(f => flagCounts.set(f, (flagCounts.get(f) || 0) + 1)))
    const flagged = (f: string) => flagCounts.get(f) || 0

    const headline: ReportTile[] = [
        { label: 'Enrolled SMEs', value: nf(view.enrolled.length), note: view.discontinued ? `${nf(view.discontinued)} discontinued` : undefined },
        { label: 'Attendance', value: pctText(view.attendanceRate), note: 'Of people invited' },
        { label: 'Sessions held', value: `${nf(view.held.length)} of ${nf(scheduled)}`, note: unscheduled ? `${nf(unscheduled)} not scheduled yet` : 'Scheduled in the period' },
        ...(hasCourses ? [{ label: 'Course completion', value: pctText(view.courseAverage), note: 'Average across SMEs with a login' }] : []),
        ...(issued ? [{ label: 'Certificates issued', value: nf(issued.length), note: awaitingSignature ? `${nf(awaitingSignature)} awaiting signature` : undefined }] : [])
    ]

    const summary = [
        `This report covers the ${training.name} training for ${periodLabel}.`,
        view.held.length
            ? `${plural(view.held.length, 'session')} held of ${nf(scheduled)} scheduled${view.attendanceRate !== null ? `, with ${view.attendanceRate}% attendance` : ''}.`
            : 'No sessions were held in this period.',
        `${plural(view.enrolled.length, 'SME')} enrolled, ${nf(view.withLogin.length)} with a portal login${view.discontinued ? `; ${nf(view.discontinued)} discontinued` : ''}.`,
        ...(withSessions.length ? [`${nf(full.length)} of ${plural(withSessions.length, 'SME')} attended every session they were invited to; ${nf(below.length)} attended fewer than three in four.`] : []),
        ...(hasCourses && view.courseAverage !== null ? [`Average course completion is ${view.courseAverage}%${view.passRate !== null ? `, and ${view.passRate}% of assessment attempts passed` : ''}.`] : []),
        ...(issued ? [`${plural(issued.length, 'certificate')} issued in the period.`] : [])
    ]

    // ---- 2. Delivery
    const chartSessions = sessions.slice(-CHART_SESSIONS)
    const delivery: ReportSection = {
        key: 'delivery',
        title: 'Sessions against plan',
        intro: `${plural(view.plan.length, 'session')} planned for this training (${dayjs(training.durationStart).format('D MMM YYYY')} – ${dayjs(training.durationEnd).format('D MMM YYYY')}); these are the ones in the period.`,
        tiles: [
            { label: 'Held', value: nf(view.held.length) },
            { label: 'Upcoming', value: nf(view.upcoming.length) },
            { label: 'Not held yet', value: nf(notHeld), note: 'Date passed, not marked held' },
            { label: 'Not scheduled', value: nf(unscheduled), note: 'Planned, no date booked' }
        ],
        charts: chartSessions.length
            ? [
                  {
                      title: 'Attendance by session',
                      type: 'column',
                      labels: chartSessions.map(s => (s.date ? dayjs(s.date).format('D MMM') : s.title)),
                      series: [
                          { name: 'Invited', values: chartSessions.map(s => s.invited) },
                          { name: 'Attended', values: chartSessions.map(s => s.attended) }
                      ],
                      caption: sessions.length > chartSessions.length ? `The latest ${chartSessions.length} of ${sessions.length} sessions held; the table lists every one.` : undefined
                  }
              ]
            : [],
        tables: sessions.length
            ? [
                  {
                      title: 'Sessions held',
                      head: ['Date', 'Session', 'Facilitator', 'Invited', 'Attended', 'Attendance'],
                      body: sessions.map(s => [s.date ? dayjs(s.date).format('D MMM YYYY') : '—', s.title, s.facilitator, s.invited, s.attended, pctText(s.rate)]),
                      deckRows: DECK_SME_ROWS
                  }
              ]
            : [],
        empty: view.live.length ? undefined : 'No sessions are planned in this period.'
    }

    // ---- 3. Attendance by SME
    const attendance: ReportSection = {
        key: 'attendance',
        title: 'Attendance by SME',
        intro: 'An SME attended a session when any of its people did. People counts each person invited from the SME.',
        tiles: [
            { label: 'Attendance', value: pctText(view.attendanceRate) },
            { label: 'Full attendance', value: nf(full.length), note: 'Every session they were invited to' },
            { label: 'Below 75%', value: nf(below.length), note: 'Fewer than three in four sessions' },
            { label: 'Not invited yet', value: nf(rows.length - withSessions.length), note: 'No held session in the period' }
        ],
        tables: rows.length
            ? [
                  {
                      title: 'Attendance by SME',
                      head: ['SME', 'Sessions attended', 'People attended', 'Attendance'],
                      body: rows.map(r => [smeName(r), `${r.attended} of ${r.held}`, `${r.peopleAttended} of ${r.peopleInvited}`, pctText(smeRate(r))]),
                      note: 'Lowest attendance first.',
                      deckRows: DECK_SME_ROWS
                  }
              ]
            : [],
        empty: rows.length ? undefined : 'No SMEs are enrolled in this training.'
    }

    // ---- 4. Courses (only when the training has courses)
    const courses: ReportSection | null = hasCourses
        ? {
              key: 'courses',
              title: 'Courses and assessments',
              intro: 'Progress through the Academy courses linked to this training, for SMEs with a portal login.',
              tiles: [
                  { label: 'Course completion', value: pctText(view.courseAverage), note: 'Average across SMEs' },
                  { label: 'Assessment average', value: pctText(view.averageScore) },
                  { label: 'Assessments passed', value: pctText(view.passRate), note: 'Of attempts' },
                  { label: 'Courses not started', value: nf(flagged('Courses not started')) }
              ],
              charts: [
                  {
                      title: 'Average completion by course',
                      type: 'bar',
                      labels: view.courses.map(c => c.title),
                      series: [{ name: 'Average completion %', values: view.courses.map(c => c.average) }]
                  }
              ],
              tables: [
                  {
                      title: 'Courses',
                      head: ['Course', 'Average completion', 'Started', 'Completed'],
                      body: view.courses.map(c => [c.title, `${c.average}%`, c.started, c.completed])
                  },
                  {
                      title: 'Course progress by SME',
                      head: ['SME', 'Course completion', 'Assessment average'],
                      body: [...view.rows]
                          .sort((a, b) => (a.coursePercent ?? -1) - (b.coursePercent ?? -1))
                          .map(r => [smeName(r), r.coursePercent === null ? 'No login' : `${r.coursePercent}%`, pctText(r.averageScore)]),
                      note: 'Least progress first.',
                      deckRows: DECK_SME_ROWS
                  }
              ]
          }
        : null

    // ---- 5. Enrolment and certificates
    const enrolment: ReportSection = {
        key: 'enrolment',
        title: 'Enrolment and certificates',
        tiles: [
            { label: 'Enrolled', value: nf(view.enrolled.length) },
            { label: 'Portal login', value: nf(view.withLogin.length), note: `${pct(view.withLogin.length, view.enrolled.length)}% of enrolled` },
            { label: 'Discontinued', value: nf(view.discontinued) },
            ...(issued ? [{ label: 'Certificates issued', value: nf(issued.length), note: 'In the period' }] : []),
            ...(certificates ? [{ label: 'Awaiting signature', value: nf(awaitingSignature) }] : [])
        ],
        notes: certificates ? undefined : ['Certificates are not shown: they are Training Academy records this account cannot read.']
    }

    // ---- 6. Follow-ups
    const followUps: ReportSection = {
        key: 'follow-ups',
        title: 'SMEs needing follow-up',
        intro: 'Flagged for low attendance (under 75% of two or more sessions), no portal login, courses not started, or a failed assessment.',
        tables: view.attention.length
            ? [
                  {
                      title: `SMEs needing follow-up (${view.attention.length})`,
                      head: ['SME', 'Why', 'Attendance'],
                      body: view.attention.map(r => [smeName(r), r.flags.join(', '), pctText(smeRate(r))]),
                      deckRows: DECK_SME_ROWS
                  }
              ]
            : [],
        empty: view.attention.length ? undefined : 'No SMEs need follow-up.'
    }

    const issues: string[] = []
    const nextSteps: string[] = []
    if (below.length) {
        issues.push(`${plural(below.length, 'SME')} attended fewer than three in four of their sessions.`)
        nextSteps.push(`Contact the ${plural(below.length, 'SME')} with low attendance and book catch-up sessions where needed.`)
    }
    if (lowSessions.length) issues.push(`${plural(lowSessions.length, 'session')} had under half of those invited attend.`)
    if (notHeld) {
        issues.push(`${plural(notHeld, 'scheduled session')} ${notHeld === 1 ? 'has' : 'have'} passed without being marked held.`)
        nextSteps.push('Mark the past sessions held (with attendance) or reschedule them.')
    }
    if (unscheduled) nextSteps.push(`Book dates for the ${plural(unscheduled, 'planned session')} not scheduled yet.`)
    if (flagged('No portal login')) nextSteps.push(`Help the ${plural(flagged('No portal login'), 'SME')} without a portal login to sign in.`)
    if (flagged('Courses not started')) nextSteps.push(`Follow up the ${plural(flagged('Courses not started'), 'SME')} who haven't started their courses.`)
    if (flagged('Failed an assessment')) nextSteps.push(`Offer support or a resit to the ${plural(flagged('Failed an assessment'), 'SME')} who failed an assessment.`)
    if (awaitingSignature) nextSteps.push(`Sign the ${plural(awaitingSignature, 'certificate')} awaiting signature.`)

    return {
        labels: { title: 'Training Report', reportType: 'Training Academy', subtitle: training.name },
        meta: {
            departmentId: '',
            departmentName: p.departmentName || 'Training Academy',
            role: 'training',
            programmeId: training.id,
            programmeName: training.name,
            periodLabel,
            start: start.toISOString(),
            end: end.toISOString(),
            preparedBy: p.preparedBy,
            generatedAt: new Date().toISOString()
        },
        headline,
        summary,
        parts: [
            { title: 'Delivery', sections: [delivery] },
            { title: 'Attendance', sections: [attendance] },
            ...(courses ? [{ title: 'Courses', sections: [courses] }] : []),
            { title: 'Enrolment and certificates', sections: [enrolment] },
            { title: 'Follow-ups', sections: [followUps] }
        ],
        activity: [],
        activityTitle: '',
        issues,
        nextSteps,
        funders: []
    }
}
