import { useCallback, useEffect, useState } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import dayjs, { Dayjs } from 'dayjs'
import { db } from '@/firebase'

/** An event or task shown on the oversight calendar beside the appointments. */
export type CalendarItem = {
    key: string
    id: string
    kind: 'event' | 'task'
    title: string
    start: Dayjs
    end: Dayjs | null
    allDay: boolean
    /** Where it is (events) or its priority (tasks). */
    sub: string
    departmentIds: string[]
    /** Tasks only. */
    done: boolean
}

const toDayjs = (value: any): Dayjs | null => {
    if (!value) return null
    const date = typeof value?.toDate === 'function' ? value.toDate() : value
    const parsed = dayjs(date)
    return parsed.isValid() ? parsed : null
}

// "2026-12-10" plus a time stored as a timestamp.
const onDate = (date?: string, time?: any): Dayjs | null => {
    if (!date) return null
    const day = dayjs(date)
    if (!day.isValid()) return null
    const clock = toDayjs(time)
    return clock ? day.hour(clock.hour()).minute(clock.minute()) : day.startOf('day')
}

const departmentIdsOf = (data: any): string[] => {
    const ids = [data?.departmentId, data?.department?.id, ...(Array.isArray(data?.departmentIds) ? data.departmentIds : [])]
    return Array.from(new Set(ids.map(id => String(id || '').trim()).filter(Boolean)))
}

/**
 * Events in the programme (every department's: the calendar oversees them
 * all) and the tasks given to this user or their own departments. Read the
 * same way as the shared calendar page reads them.
 */
export const useCalendarItems = ({
    enabled,
    activeProgramId,
    isAllPrograms,
    uid,
    ownDepartmentIds
}: {
    enabled: boolean
    activeProgramId?: string | null
    isAllPrograms?: boolean
    uid?: string | null
    ownDepartmentIds: string[]
}) => {
    const [items, setItems] = useState<CalendarItem[]>([])
    const [loading, setLoading] = useState(false)
    const ownKey = ownDepartmentIds.join('|')

    const load = useCallback(async () => {
        if (!enabled || !uid) {
            setItems([])
            return
        }
        const inProgram = (programId: any) =>
            isAllPrograms || !activeProgramId || String(programId || '').trim() === String(activeProgramId).trim()
        const own = new Set(ownKey ? ownKey.split('|') : [])
        setLoading(true)
        try {
            const [eventsSnap, tasksSnap] = await Promise.all([
                getDocs(collection(db, 'events')),
                getDocs(collection(db, 'tasks'))
            ])
            const next: CalendarItem[] = []
            eventsSnap.forEach(docSnap => {
                const data = docSnap.data() as any
                if (!inProgram(data?.programId)) return
                const start = toDayjs(data.start) || toDayjs(data.startDate) || onDate(data.date, data.startTime)
                if (!start) return
                const end = toDayjs(data.end) || toDayjs(data.endDate) || onDate(data.date, data.endTime)
                next.push({
                    key: `event-${docSnap.id}`,
                    id: docSnap.id,
                    kind: 'event',
                    title: String(data.title || data.name || 'Event'),
                    start,
                    end,
                    allDay: Boolean(data.allDay) || (!data.startTime && !data.start && !data.startDate),
                    sub: String(data.location || data.venue || data.type || ''),
                    departmentIds: departmentIdsOf(data),
                    done: false
                })
            })
            tasksSnap.forEach(docSnap => {
                const data = docSnap.data() as any
                if (!inProgram(data?.programId)) return
                if (String(data?.status || '').toLowerCase() === 'cancelled') return
                const assignees = Array.isArray(data?.assignees) ? data.assignees : []
                const mine = assignees.some((assignee: any) =>
                    String(assignee?.userId || '').trim() === uid ||
                    own.has(String(assignee?.departmentId || '').trim())
                )
                if (!mine) return
                const start = toDayjs(data.dueAt) || toDayjs(data.startAt) || toDayjs(data.createdAt)
                if (!start) return
                next.push({
                    key: `task-${docSnap.id}`,
                    id: docSnap.id,
                    kind: 'task',
                    title: String(data.title || 'Task'),
                    start,
                    end: null,
                    allDay: false,
                    sub: data.priority ? `${String(data.priority).charAt(0).toUpperCase()}${String(data.priority).slice(1)} priority` : '',
                    departmentIds: departmentIdsOf(data).concat(
                        assignees.map((assignee: any) => String(assignee?.departmentId || '').trim()).filter(Boolean)
                    ),
                    done: String(data?.status || '').toLowerCase() === 'done'
                })
            })
            setItems(next)
        } catch (error) {
            // Appointments still show; only the events and tasks are missing.
            console.error('Failed to load calendar events and tasks:', error)
            setItems([])
        } finally {
            setLoading(false)
        }
    }, [enabled, uid, activeProgramId, isAllPrograms, ownKey])

    useEffect(() => { void load() }, [load])

    return { items, loading, reload: load }
}
