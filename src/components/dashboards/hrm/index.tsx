import React, { useEffect, useMemo, useState } from 'react'
import {
    Card,
    Row,
    Col,
    Table,
    Tag,
    Space,
    Button,
    Typography,
    Form,
    Empty,
    Tooltip
} from 'antd'
import {
    TeamOutlined,
    CalendarOutlined,
    ReloadOutlined,
    FileTextOutlined,
    ApartmentOutlined,
    EnvironmentOutlined
} from '@ant-design/icons'
import { collection, getDocs, query, where, orderBy } from 'firebase/firestore'
import { db } from '@/firebase'
import dayjs, { Dayjs } from 'dayjs'
import { motion } from 'framer-motion'
import { useFullIdentity } from '@/hooks/useFullIdentity'

// charts (new)
import Highcharts from 'highcharts'
import HighchartsReact from 'highcharts-react-official'

// Event modals
import { GlobalEventModal } from '@/components/modals/Events'
import EventsCalendarModal from '@/components/modals/EventsCalender'
import EventDetailsModal from '@/components/modals/EventDetails'
import UpcomingAppointmentsCard from '@/components/modals/UpcomingAppointmentsCard'
import MetricsGrid from '@/components/dashboards/metrics/MetricsGrid'

const { Title, Text } = Typography

// disable credits/export
Highcharts.setOptions({
    credits: { enabled: false },
    exporting: { enabled: false }
})

/** Shared style + animation */
const cardStyle: React.CSSProperties = {
    boxShadow: '0 12px 32px rgba(0,0,0,0.12)',
    transition: 'all 0.3s ease',
    borderRadius: 8,
    border: '1px solid #d6e4ff'
}
const MotionCard: React.FC<React.ComponentProps<typeof Card>> = ({
    children,
    style,
    ...rest
}) => (
    <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
    >
        <Card {...rest} style={{ ...cardStyle, ...(style || {}) }}>
            {children}
        </Card>
    </motion.div>
)

/** Types */
interface HRUser {
    id: string
    name?: string
    email?: string
    role?: string
    status?: string
}
interface LeaveReq {
    id: string
    employeeName?: string
    type?: string
    from?: any
    to?: any
    days?: number
    status?: string
}
interface EventItem {
    id: string
    title: string
    date: string
    startTime?: string
    endTime?: string
    type?: string
    format?: string
    location?: string
    time?: Dayjs
    description?: string
    link?: string
}
/** HR Dashboard */
const HRDashboard: React.FC = () => {
    const { user } = useFullIdentity()
    const [employees, setEmployees] = useState<HRUser[]>([])
    const [leaveRequests, setLeaveRequests] = useState<LeaveReq[]>([])
    const [departmentCount, setDepartmentCount] = useState(0)
    const [centerCount, setCenterCount] = useState(0)
    const [events, setEvents] = useState<EventItem[]>([])
    const [loading, setLoading] = useState(true)

    // Event modals state
    const [calendarVisible, setCalendarVisible] = useState(false)
    const [eventModalOpen, setEventModalOpen] = useState(false)
    const [eventForm] = Form.useForm()
    const [selectedEvent, setSelectedEvent] = useState<EventItem | null>(null)
    const [detailsModalVisible, setDetailsModalVisible] = useState(false)

    const fetchAll = async () => {
        setLoading(true)

        // The reads do not depend on each other, so all start at once instead of
        // one after another. Each result is still awaited and applied in the old
        // order, so a failed read stops the later updates exactly as before.
        const usersRead = getDocs(
            query(
                collection(db, 'users'),
                where('role', 'not-in', ['incubatee', 'Incubatee', 'funder'])
            )
        )
        const leaveRead = getDocs(collection(db, 'leaveRequests'))
        const departmentsRead = getDocs(collection(db, 'departments'))
        const centersRead = getDocs(collection(db, 'branches'))
        // A read that fails after an earlier one already stopped this run was
        // never awaited before; keep it from surfacing as an unhandled rejection.
        for (const read of [leaveRead, departmentsRead, centersRead]) {
            read.catch(() => undefined)
        }

        // Employees (users)
        const usersSnap = await usersRead
        setEmployees(usersSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) })))

        // Leave requests
        const leaveSnap = await leaveRead
        setLeaveRequests(
            leaveSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
        )

        // Organization counts: centers are stored as branches.
        const [departmentsSnap, centersSnap] = await Promise.all([
            departmentsRead,
            centersRead
        ])
        setDepartmentCount(departmentsSnap.size)
        setCenterCount(centersSnap.size)

        // Events are not read: nothing on this dashboard shows them (the events
        // calendar and create-event modals below have no button that opens them,
        // and upcomingNext7 is not rendered), yet reading them downloaded the whole
        // events collection on every visit. If the calendar is wired to a button,
        // load events when it opens:
        //   getDocs(collection(db, 'events')) -> map to { id, ...data,
        //   time: dayjs(`${data.date}T${data.startTime || '00:00'}`) } -> setEvents

        setLoading(false)
    }

    useEffect(() => {
        fetchAll()
    }, [])

    // HR KPIs
    const totalEmployees = employees.length
    const activeEmployees = employees.filter(
        e => (e.status || 'Active').trim().toLowerCase() !== 'inactive'
    ).length
    const pendingLeave = leaveRequests.filter(l => l.status === 'pending').length
    // Upcoming events (Next 7 days)
    const upcomingNext7 = useMemo(() => {
        const start = dayjs().startOf('day')
        const end = dayjs().add(7, 'day').endOf('day')
        return events
            .map(e => ({
                ...e,
                _t: e.time || dayjs(`${e.date}T${e.startTime || '00:00'}`)
            }))
            .filter(e => e._t.isAfter(start) && e._t.isBefore(end))
            .sort((a, b) => a._t.valueOf() - b._t.valueOf())
    }, [events])

    const eventTypeTag = (t?: string) => {
        const type = (t || 'event').toLowerCase()
        const color =
            type === 'deadline'
                ? 'red'
                : type === 'meeting'
                    ? 'blue'
                    : type === 'workshop'
                        ? 'purple'
                        : 'green'
        return (
            <Tag color={color}>{type.charAt(0).toUpperCase() + type.slice(1)}</Tag>
        )
    }

    const upcomingCols = [
        {
            title: 'Date',
            key: 'date',
            render: (_: any, r: any) => r._t.format('YYYY-MM-DD'),
            width: 110
        },
        {
            title: 'Time',
            key: 'time',
            render: (_: any, r: any) =>
                [r.startTime, r.endTime].filter(Boolean).join(' – ') ||
                r._t.format('HH:mm'),
            width: 120
        },
        {
            title: 'Title',
            dataIndex: 'title',
            render: (t: string) => <Text strong>{t}</Text>
        },
        {
            title: 'Type',
            dataIndex: 'type',
            render: (t: string) => eventTypeTag(t),
            width: 120
        },
        { title: 'Location', dataIndex: 'location', width: 180, ellipsis: true }
    ]

    // ---------- NEW: Donut (Leave Status Breakdown) ----------
    const leaveStatusCounts = useMemo(() => {
        const c = { Approved: 0, Pending: 0, Rejected: 0 }
        leaveRequests.forEach(l => {
            const s = (l.status || 'pending').toLowerCase()
            if (s === 'approved') c.Approved++
            else if (s === 'rejected') c.Rejected++
            else c.Pending++
        })
        return c
    }, [leaveRequests])

    const leaveDonutOptions: Highcharts.Options = {
        chart: { type: 'pie' },
        title: { text: undefined },
        legend: {
            enabled: true,
            align: 'center',
            verticalAlign: 'bottom'
        },
        tooltip: { pointFormat: '<b>{point.y}</b> requests' },
        plotOptions: {
            pie: {
                innerSize: '60%',
                showInLegend: true, // <- show items in legend
                dataLabels: {
                    enabled: true,
                    format: '{point.name}: {point.y}',
                    // hide the label if its value is 0
                    filter: { property: 'y', operator: '>', value: 0 }
                }
            }
        },
        series: [
            {
                type: 'pie',
                name: 'Leave Status',
                data: [
                    { name: 'Approved', y: leaveStatusCounts.Approved, color: '#52c41a' },
                    { name: 'Pending', y: leaveStatusCounts.Pending, color: '#faad14' },
                    { name: 'Rejected', y: leaveStatusCounts.Rejected, color: '#f5222d' }
                ]
            }
        ]
    }

    return (
        <div style={{ padding: '5px 24px' }}>

            {/* HR KPIs */}
            <div style={{ marginTop: 12 }}>
                <MetricsGrid
                    metrics={[
                        {
                            key: 'employees',
                            title: 'Employees',
                            value: totalEmployees,
                            subtitle: activeEmployees < totalEmployees
                                ? `${activeEmployees} active | ${totalEmployees} all`
                                : undefined,
                            icon: <TeamOutlined />,
                            loading,
                            important: true
                        },
                        {
                            key: 'departments',
                            title: 'Departments',
                            value: departmentCount,
                            icon: <ApartmentOutlined />,
                            tone: 'success' as const,
                            loading,
                            important: true
                        },
                        {
                            key: 'pending-leave',
                            title: 'Pending Leave',
                            value: pendingLeave,
                            icon: <FileTextOutlined />,
                            tone: 'warning' as const,
                            loading,
                            important: true
                        },
                        {
                            key: 'centers',
                            title: 'Centers',
                            value: centerCount,
                            icon: <EnvironmentOutlined />,
                            tone: 'info' as const,
                            loading,
                            important: true
                        }
                    ]}
                />
            </div>

            {/* Donut replaces the old Payroll snapshot + Upcoming events */}
            <Row gutter={[16, 16]} style={{ marginTop: 12 }}>
                <Col xs={24} md={10}>
                    <MotionCard title='Leave Status Breakdown'>
                        {leaveRequests.length === 0 ? (
                            <Empty description='No leave data yet' />
                        ) : (
                            <HighchartsReact
                                highcharts={Highcharts}
                                options={leaveDonutOptions}
                            />
                        )}
                    </MotionCard>
                </Col>

                <Col xs={24} md={14}>
                    <UpcomingAppointmentsCard
                        departmentId={user?.departmentId}
                        limit={6}
                    />
                </Col>
            </Row>

            {/* Calendar Modal */}
            <EventsCalendarModal
                open={calendarVisible}
                onClose={() => setCalendarVisible(false)}
                events={events}
                onEventClick={ev => {
                    setSelectedEvent(ev as any)
                    setDetailsModalVisible(true)
                }}
            />

            {/* Event Details Modal */}
            <EventDetailsModal
                open={detailsModalVisible}
                onClose={() => setDetailsModalVisible(false)}
                event={selectedEvent as any}
            />

            {/* Create Event Modal */}
            <GlobalEventModal
                open={eventModalOpen}
                onCancel={() => setEventModalOpen(false)}
                form={eventForm}
                onSuccess={(newEvent: any) => setEvents(prev => [...prev, newEvent])}
            />
        </div>
    )
}

export default HRDashboard
