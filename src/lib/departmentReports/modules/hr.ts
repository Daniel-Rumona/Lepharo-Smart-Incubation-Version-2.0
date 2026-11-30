// HR: staff headcount by department, people who joined, and leave taken in
// the period. Staff only (SMEs and trainees are not employees); control
// accounts are hidden as they are on the HR reports page.

import dayjs from 'dayjs'
import { collection, getDocs } from 'firebase/firestore'
import { db } from '@/firebase'
import { isStaffRole } from '@/lib/roleLabels'
import { filterReportRecords } from '@/utils/reportVisibility'
import { nf, norm, plural, toDate, type DepartmentModule, type ReportSection } from '../model'

const LEAVE_LABEL: Record<string, string> = {
    annual: 'Annual',
    sick: 'Sick',
    family: 'Family responsibility',
    study: 'Study',
    maternity: 'Maternity',
    parental: 'Parental',
    personal: 'Personal'
}

export const hrModule: DepartmentModule = {
    title: 'People',
    build: async ctx => {
        const [userSnap, leaveSnap, deptSnap] = await Promise.all([
            getDocs(collection(db, 'users')),
            getDocs(collection(db, 'leaveRequests')),
            getDocs(collection(db, 'departments'))
        ])
        const deptName = new Map(deptSnap.docs.map(d => [d.id, norm((d.data() as any).name)]))
        const users = filterReportRecords(
            userSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) })),
            ctx.viewerEmail
        ).filter(u => isStaffRole(String(u.role || '')))
        const active = users.filter(u => u.status !== 'Inactive')
        const staffIds = new Set(users.map(u => u.id))
        const joined = active.filter(u => {
            const d = toDate(u.startDate) || toDate(u.createdAt)
            return !!d && d.getTime() >= ctx.start.valueOf() && d.getTime() <= ctx.end.valueOf()
        })
        const interns = active.filter(u => (u.workerType || u.employmentType) === 'intern').length

        const byDept = new Map<string, number>()
        active.forEach(u => {
            const name = deptName.get(norm(u.departmentId)) || norm(u.departmentName || u.departmentname) || 'No department'
            byDept.set(name, (byDept.get(name) || 0) + 1)
        })

        // Leave overlapping the period; days are the request's working days.
        const s = ctx.start.format('YYYY-MM-DD')
        const e = ctx.end.format('YYYY-MM-DD')
        const leave = leaveSnap.docs
            .map(d => d.data() as any)
            .filter(l => staffIds.has(norm(l.employeeId)) || !l.employeeId)
            .filter(l => norm(l.from) && norm(l.from) <= e && (norm(l.to) || norm(l.from)) >= s)
        const approved = leave.filter(l => l.status === 'approved')
        const pending = leave.filter(l => l.status === 'pending')
        const daysTaken = approved.reduce((t, l) => t + (Number(l.days) || 0), 0)
        const byType = new Map<string, { requests: number; days: number }>()
        approved.forEach(l => {
            const label = LEAVE_LABEL[l.type] || 'Other'
            const cur = byType.get(label) || { requests: 0, days: 0 }
            cur.requests += 1
            cur.days += Number(l.days) || 0
            byType.set(label, cur)
        })
        const sickDays = byType.get('Sick')?.days || 0
        const oldPending = pending.filter(l => dayjs().diff(dayjs(l.appliedDate || l.from), 'day') > 5)

        const section: ReportSection = {
            key: 'people',
            title: 'Staff and leave',
            intro: 'Staff headcount as at the end of the period, and leave that falls within it.',
            tiles: [
                { label: 'Staff', value: nf(active.length), note: interns ? `${nf(interns)} interns` : undefined },
                { label: 'Joined in the period', value: nf(joined.length) },
                { label: 'Leave days taken', value: nf(daysTaken), note: plural(approved.length, 'approved request') },
                { label: 'Sick leave days', value: nf(sickDays) },
                { label: 'Pending leave', value: nf(pending.length), note: oldPending.length ? `${nf(oldPending.length)} waiting over 5 days` : undefined }
            ],
            charts: byType.size
                ? [
                      {
                          title: 'Leave days by type',
                          type: 'bar',
                          labels: Array.from(byType.keys()),
                          series: [{ name: 'Days', values: Array.from(byType.values()).map(v => v.days) }]
                      }
                  ]
                : [],
            tables: [
                {
                    title: 'Staff by department',
                    head: ['Department', 'Staff'],
                    body: [...Array.from(byDept.entries()).sort((a, b) => b[1] - a[1]), ['Total', active.length]],
                    totalRow: true
                },
                ...(byType.size
                    ? [{ title: 'Approved leave by type', head: ['Type', 'Requests', 'Days'], body: Array.from(byType.entries()).map(([t, v]) => [t, v.requests, v.days]) }]
                    : [])
            ]
        }

        const issues: string[] = []
        const nextSteps: string[] = []
        if (oldPending.length) {
            issues.push(`${plural(oldPending.length, 'leave request')} ${oldPending.length === 1 ? 'has' : 'have'} waited more than five days for a decision.`)
            nextSteps.push(`Decide the ${plural(oldPending.length, 'pending leave request')} waiting over five days.`)
        }
        const noDept = byDept.get('No department') || 0
        if (noDept) nextSteps.push(`Assign a department to the ${plural(noDept, 'staff member')} without one.`)

        return {
            sections: [section],
            headline: [{ label: 'Staff', value: nf(active.length) }],
            highlights: [
                `${plural(active.length, 'staff member')} on record${joined.length ? `, ${nf(joined.length)} joined in the period` : ''}; ${daysTaken ? `${plural(daysTaken, 'leave day')} taken` : 'no approved leave fell in the period'}.`
            ],
            issues,
            nextSteps
        }
    }
}
