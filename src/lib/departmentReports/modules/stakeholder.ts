// Stakeholder Engagement: engagements held in the period, by stakeholder type
// and mode.

import dayjs from 'dayjs'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '@/firebase'
import { nf, norm, plural, toDate, within, type DepartmentModule, type ReportSection } from '../model'

export const stakeholderModule: DepartmentModule = {
    title: 'Stakeholder engagement',
    build: async ctx => {
        const snap = await getDocs(collection(db, 'stakeholderEngagements'))
        const all = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
        const inPeriod = all
            .map(e => ({ ...e, when: toDate(e.date) || toDate(e.createdAt) }))
            .filter(e => within(e.when, ctx.start, ctx.end))
            .sort((a, b) => a.when!.getTime() - b.when!.getTime())

        const count = (key: string) => {
            const map = new Map<string, number>()
            inPeriod.forEach(e => {
                const k = norm(e[key]) || 'Other'
                map.set(k, (map.get(k) || 0) + 1)
            })
            return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
        }
        const byType = count('stakeholderType')
        const byMode = count('mode')
        const organisations = new Set(inPeriod.map(e => norm(e.stakeholder).toLowerCase()).filter(Boolean))
        const attendees = inPeriod.reduce((t, e) => t + (Array.isArray(e.attendees) ? e.attendees.length : 0), 0)
        const noNotes = inPeriod.filter(e => !norm(e.notes))

        const section: ReportSection = {
            key: 'engagements',
            title: 'Engagements',
            intro: 'Meetings and engagements with funders, government, corporates, communities and SMEs recorded in the period.',
            tiles: [
                { label: 'Engagements', value: nf(inPeriod.length) },
                { label: 'Stakeholders met', value: nf(organisations.size) },
                { label: 'Attendees', value: nf(attendees) },
                { label: 'Most engaged', value: byType[0]?.[0] || '—', note: byType[0] ? plural(byType[0][1], 'engagement') : undefined }
            ],
            charts: byType.length
                ? [
                      { title: 'Engagements by stakeholder type', type: 'bar', labels: byType.map(([k]) => k), series: [{ name: 'Engagements', values: byType.map(([, v]) => v) }] },
                      { title: 'Engagements by mode', type: 'doughnut', labels: byMode.map(([k]) => k), series: [{ name: 'Engagements', values: byMode.map(([, v]) => v) }] }
                  ]
                : [],
            tables: inPeriod.length
                ? [
                      {
                          title: 'Engagements held',
                          head: ['Date', 'Engagement', 'Stakeholder', 'Type', 'Mode'],
                          body: inPeriod.map(e => [dayjs(e.when!).format('D MMM YYYY'), norm(e.title) || '—', norm(e.stakeholder) || '—', norm(e.stakeholderType) || '—', norm(e.mode) || '—'])
                      }
                  ]
                : [],
            empty: inPeriod.length ? undefined : 'No stakeholder engagements were recorded in this period.'
        }

        const nextSteps: string[] = []
        if (noNotes.length) nextSteps.push(`Add notes or minutes to the ${plural(noNotes.length, 'engagement')} recorded without any.`)
        return {
            sections: [section],
            headline: [{ label: 'Engagements', value: nf(inPeriod.length) }],
            highlights: [
                inPeriod.length
                    ? `${plural(inPeriod.length, 'stakeholder engagement')} held with ${plural(organisations.size, 'stakeholder')}.`
                    : 'No stakeholder engagements were recorded in the period.'
            ],
            issues: [],
            nextSteps
        }
    }
}
