import React, { lazy, Suspense } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { Spin } from 'antd'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { useDepartmentRoles } from '@/services/departmentRoles'
import { oversightCalendarSchedules, usesOversightCalendar } from './oversightCalendar'

const MyCalendarPage = lazy(() => import('./index'))
const Appointments = lazy(() => import('../appointments'))

const Loading = () => (
    <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
        <Spin />
    </div>
)

/** Which department this user is working in, once the role map has loaded. */
const useOversight = () => {
    const { user } = useFullIdentity()
    const { roleOf, loading } = useDepartmentRoles()
    const departmentRole = roleOf((user as any)?.departmentId)
    return {
        loading: !user || loading,
        oversight: usesOversightCalendar((user as any)?.role, departmentRole),
        schedules: oversightCalendarSchedules(departmentRole)
    }
}

/** /calendar: the oversight calendar for ROM and M&E, the shared calendar for everyone else. */
export const CalendarRoute: React.FC = () => {
    const { loading, oversight, schedules } = useOversight()
    if (loading) return <Loading />
    return (
        <Suspense fallback={<Loading />}>
            {oversight ? <Appointments calendarMode canSchedule={schedules} /> : <MyCalendarPage />}
        </Suspense>
    )
}

/**
 * /interventions/appointments: ROM and M&E work from their calendar, so older
 * links (dashboards, notifications, "?coverage=" deep links) land there.
 */
export const AppointmentsRoute: React.FC = () => {
    const { loading, oversight } = useOversight()
    const location = useLocation()
    if (loading) return <Loading />
    if (oversight) return <Navigate to={`/calendar${location.search}`} replace />
    return (
        <Suspense fallback={<Loading />}>
            <Appointments />
        </Suspense>
    )
}
