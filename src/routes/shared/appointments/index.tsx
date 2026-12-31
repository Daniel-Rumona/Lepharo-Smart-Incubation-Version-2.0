import { hasMinimumPlannedCoverage, validatePlannedCoverage } from '@/lib/plannedCoverageValidation'
import CoverageTopicSelect from '@/components/appointments/CoverageTopicSelect'
import { buildCoverageTopicCatalog } from '@/lib/coverageTopics'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
    List,
    Button,
    Tag,
    Modal,
    Form,
    Select,
    DatePicker,
    Input,
    message,
    Space,
    Typography,
    Row,
    Col,
    Table,
    Grid,
    Divider,
    Alert,
    Descriptions,
    Popconfirm,
    Card,
    QRCode,
    Empty,
    Checkbox,
    Segmented,
    InputNumber,
    Steps,
    Pagination,
    Upload,
    Image,
    Progress,
    Avatar,
    Badge,
    Drawer,
    Popover
} from 'antd'
import { DashboardFilterBar } from '@/components/dashboards/metrics/Header'
import { FilterPanel, SortSelect, type SortOption } from '@/components/workspace'
import { StatusPill } from '@/routes/operations/movs/movParts'
import '@/routes/operations/movs/movs.css'
import './agenda.css'
import { ChoiceCards } from '@/components/queries/ChoiceCards'
import type { UploadFile } from 'antd/es/upload/interface'
import {
    CalendarOutlined,
    ClockCircleOutlined,
    UserOutlined,
    VideoCameraOutlined,
    HomeOutlined,
    PlusOutlined,
    CheckCircleOutlined,
    TeamOutlined,
    InfoCircleOutlined,
    AppstoreOutlined,
    CloseCircleOutlined,
    PhoneOutlined,
    LinkOutlined,
    EnvironmentOutlined,
    PhoneFilled,
    EditOutlined,
    EyeOutlined,
    QrcodeOutlined,
    SearchOutlined,
    FilterOutlined,
    StopOutlined,
    LoginOutlined,
    LogoutOutlined,
    BarChartOutlined,
    BookOutlined,
    FileDoneOutlined,
    UploadOutlined,
    DeleteOutlined,
    BulbOutlined,
    SortAscendingOutlined,
    FieldTimeOutlined,
    OrderedListOutlined
} from '@ant-design/icons'
import SessionBriefPanel from '@/components/appointments/SessionBriefPanel'
import CoverageNotesCopilot from '@/components/appointments/CoverageNotesCopilot'
import type { CoverageDraft } from '@/services/sessionCopilotService'
import { checkMovEvidenceInBackground } from '@/services/evidenceCheckService'
import {
    collection,
    query as fsQuery,
    where,
    getDocs,
    Timestamp,
    doc,
    documentId,
    getDoc,
    getDocFromServer,
    updateDoc,
    arrayUnion,
    writeBatch,
    runTransaction,
    type QueryConstraint
} from 'firebase/firestore'
import dayjs, { Dayjs } from 'dayjs'
import isBetween from 'dayjs/plugin/isBetween'
import isoWeek from 'dayjs/plugin/isoWeek'
import customParseFormat from 'dayjs/plugin/customParseFormat'
import { db, storage } from '@/firebase'
import { uploadCoveragePhotos, assertCoveragePhotosSaved } from '@/services/coveragePhotoService'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { useActiveProgramId } from '@/lib/useActiveProgramId'
import {
    guideTarget,
    usePageGuides,
    type PageGuideRegistration
} from '@/components/guide-me'
import { MotionCard } from '@/components/dashboards/metrics/Header'
import { TrainingPlanAppointmentModal } from '@/components/trainings/TrainingPlanAppointmentModal'
import { isTrainingInterventionId } from '@/components/trainings/trainingPlan'
import { ChangeInviteesModal, type InviteeCandidate, type InviteeMember } from '@/components/appointments/ChangeInviteesModal'
import type { InvitationDraft } from '@/services/sessionInviteesService'
import { MetricTile } from '@/components/dashboards/metrics/MetricTile'
import { Helmet } from 'react-helmet'
import SessionReviewModal from './SessionReviewModal'
import SetupSegmented from '@/components/shared/SetupSegmented'
import './appointment-detail.css'
import CoveragePhotoGallery from '@/components/appointments/CoveragePhotoGallery'
import { appointmentMemberStatus } from '@/lib/appointmentMemberStatus'
import { normalizeAssignmentGroupKey } from '@/lib/assignmentIdentity'
import { isCatchingUp } from '@/services/deliveryDisputeService'
import { groupDeliveryRef } from '@/services/groupInterventionDeliveryService'
import {
    assignmentCanOwnAppointment,
    assignmentDate,
    assignmentDateLabel,
    assignmentOptionLabel,
    distinctAppointmentAssignments,
    unambiguousAppointmentAssignment
} from '@/lib/appointmentAssignments'
import {
    acceptAppointmentRescheduleProposal,
    buildAppointmentGroupKey,
    getAppointmentGroupKey,
    titleCase
} from '@/services/appointmentService'
import { hydrateAppointmentViews } from '@/services/appointmentSessionService'
import {
    AppointmentSessionAlreadyExistsError,
    checkScheduleClash,
    scheduleAppointmentSession
} from '@/services/appointmentSchedulingService'
import {
    dedupeAssignedInterventionViews,
    toAssignedInterventionView
} from '@/services/assignedInterventionService'
import { resolveAssignmentLifecycle } from '@/services/assignmentLifecycleService'
import AppointmentDateTimeFields from '@/components/appointments/AppointmentDateTimeFields'
import {
    departmentUsesTrainingCoverage,
    getDepartmentDescendants
} from '@/services/departmentCapabilities'
import { completeIntervention, completionFailureEvidence, loadInterventionCompletionContext, interventionCompletionError, mergeCompletionFailureContext, uploadManualMovs, COMPLETION_SUCCESS_MESSAGE, type InterventionCompletionContext } from '@/services/interventionCompletionService'
import { splitMovRequirement } from '@/services/completionMovRules'
import InterventionCompletionFields from '@/components/interventions/InterventionCompletionFields'
import { useSearchParams } from 'react-router-dom'
import { GlobalEventModal } from '@/components/modals/Events'
import { appointmentOutcome, APPOINTMENT_OUTCOME_TEXT, APPOINTMENT_OUTCOME_TONE, type AppointmentOutcome } from '@/lib/appointmentOutcome'
import { useCalendarItems, type CalendarItem } from './useCalendarItems'
import { CalendarMonthGrid, type MonthGridEntry } from './CalendarMonthGrid'
import { isCurrentSme } from '@/lib/applicationPopulation'

const COVERAGE_ATTENDANCE_PAGE_SIZE = 5

dayjs.extend(isBetween)
dayjs.extend(isoWeek)
dayjs.extend(customParseFormat)

const { Option } = Select
const { RangePicker } = DatePicker
const { Text, Title, Paragraph } = Typography

const AGENDA_PAGE_SIZE = 12

type AgendaSort = 'default' | 'earliest' | 'latest' | 'title' | 'who'
const AGENDA_SORT_OPTIONS: SortOption<AgendaSort>[] = [
    { value: 'default', label: 'By view (soonest / newest)', icon: <OrderedListOutlined /> },
    { value: 'earliest', label: 'Earliest first', icon: <ClockCircleOutlined /> },
    { value: 'latest', label: 'Latest first', icon: <FieldTimeOutlined /> },
    { value: 'title', label: 'Title A–Z', icon: <SortAscendingOutlined /> },
    { value: 'who', label: 'SME A–Z', icon: <SortAscendingOutlined /> }
]
/** What's listed: what needs the facilitator first, then the day, what's next, what's done. */
type AgendaView = 'action' | 'today' | 'upcoming' | 'done' | 'cancelled' | 'all'
const AGENDA_SEGMENTS: { value: AgendaView; label: string; tone: string }[] = [
    { value: 'action', label: 'Needs action', tone: 'danger' },
    { value: 'today', label: 'Today', tone: 'info' },
    { value: 'upcoming', label: 'Upcoming', tone: 'info' },
    { value: 'done', label: 'Done', tone: 'success' },
    { value: 'cancelled', label: 'Cancelled', tone: 'neutral' },
    { value: 'all', label: 'All', tone: 'neutral' }
]
const { useBreakpoint } = Grid

type Delivery = 'in_person' | 'telephonically' | 'virtual'
type CompletionDelivery = Delivery | 'hybrid'

const APPOINTMENT_SAVE_TIMEOUT_MS = 30_000

const coverageNoteWordCount = (value: unknown) =>
    String(value || '').trim().split(/\s+/).filter(Boolean).length

const validateCoverageNotes = (_rule: unknown, value: unknown) =>
    coverageNoteWordCount(value) >= 5
        ? Promise.resolve()
        : Promise.reject(new Error('Enter at least 5 words.'))

const toAllocatedInterventionDeliveryMethod = (value: Delivery): string => {
    if (value === 'in_person') return 'in-person'
    if (value === 'virtual') return 'online'
    return 'telephonic'
}

const withAppointmentSaveTimeout = <T,>(promise: Promise<T>, operation: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
        const timeoutId = window.setTimeout(() => {
            reject(new Error(`${operation} timed out. Check your connection and try again.`))
        }, APPOINTMENT_SAVE_TIMEOUT_MS)

        promise.then(
            value => {
                window.clearTimeout(timeoutId)
                resolve(value)
            },
            error => {
                window.clearTimeout(timeoutId)
                reject(error)
            }
        )
    })
type Status = 'scheduled' | 'in_progress' | 'completed' | 'cancelled' | 'pending' | 'postponed'
type StatusFilter =
    | 'scheduled'
    | 'in_progress'
    | 'awaiting_coverage'
    | 'completed'
    | 'cancelled'
    | 'postponed'
    | 'all'
type UserConfirmation = 'pending' | 'confirmed' | 'declined'
type MeetingHeld = 'yes' | 'no'
type SmeAttendanceOutcome = 'attended' | 'partially_attended' | 'no_show' | 'unverified'
type IndividualSmeAttendanceOutcome = 'attended' | 'no_show' | 'unverified'
type ScheduleMode = 'individual' | 'group'

type FoodCategory = 'meal' | 'snack' | 'drink' | 'other'

type FoodMenuItem = {
    id: string
    name: string
    category: FoodCategory
    description?: string
    dietaryNote?: string
    quantityAvailable?: number | null
}

type FoodSelection = {
    participantId: string
    participantName: string
    participantEmail?: string
    itemId: string
    /** Canonical v5 invitation records store the chosen menu item under this key. */
    menuItemId?: string
    itemName: string
    category?: FoodCategory | string
    itemCategory?: FoodCategory | string
    quantity?: number
    selectedAt?: Timestamp
    selectedByEmail?: string
    selectedByName?: string
}

type SessionCoverageEntry = {
    held: boolean
    smeAttendance?: SmeAttendanceOutcome
    title?: string
    plannedCoverage?: string[]
    coveredPoints?: string[]
    notHeldReasonCategory?: 'rescheduled' | 'no-show' | 'cancelled' | 'other'
    reasonNotHeld?: string
    notes?: string
    /** Follow-ups agreed at the session, one per line; shown in the next prep brief. */
    actions?: string[]
    nextFocus?: string
    photos?: string[]
    interventionProgress?: number
    completionRequired?: boolean
    completionAssignmentIds?: string[]
    completionGroupKey?: string
    attendanceByParticipant?: Array<{
        participantId: string
        /** Training invitations: the person, since an SME sends several. */
        attendeeId?: string | null
        participantName: string
        participantEmail?: string
        outcome: IndividualSmeAttendanceOutcome
    }>
    createdAt: Timestamp
    createdByEmail?: string
    createdByName?: string
}

type SessionCoverage = {
    title?: string
    plannedTopics?: string[]
    plannedCoverage?: string[]
    latest?: SessionCoverageEntry | null
    history?: SessionCoverageEntry[]
}

type AttendanceSessionStatus = 'active' | 'closed'

type AttendanceSession = {
    token: string
    status: AttendanceSessionStatus
    startedAt: Timestamp
    expiresAt: Timestamp
    createdByEmail?: string
    createdByName?: string
    qrUrl?: string
}

type AttendanceSummary = {
    count?: number
    checkedOutCount?: number
    currentlyPresentCount?: number
    lastCheckInAt?: Timestamp
    lastCheckOutAt?: Timestamp
    checkedInEmails?: string[]
    checkedOutEmails?: string[]
    /** Member keys (participantId, or participantId|attendeeId); matched before the email lists. */
    checkedInMemberKeys?: string[]
    checkedOutMemberKeys?: string[]
}

type Appt = {
    /** A list row: one appointment, or a group session with its members. */
    _displayType?: 'single' | 'group'
    /** Schema v5: the session this SME invitation belongs to, and the SME's own attendance. */
    appointmentSessionId?: string
    attendance?: { status?: string; checkedInAt?: any; checkedOutAt?: any;[key: string]: any }
    id: string
    assigneeId: string
    assigneeName: string
    assigneeEmail?: string
    assigneeRole?: 'coordinator' | 'operations'
    participantId: string
    participantName: string
    participantEmail?: string
    departmentId?: string
    interventionId: string
    assignedInterventionId?: string
    assignmentAssignedAt?: Date | null
    interventionTitle: string
    deliveryMethod: Delivery
    date: string
    startTime: Date | Timestamp
    endTime: Date | Timestamp
    meetingLink?: string
    location?: string
    status: Status
    userConfirmation: UserConfirmation
    declineReason?: string
    smeRescheduleRequest?: any
    createdAt: Timestamp
    programId?: string
    programName?: string
    branchId?: string
    branchName?: string
    sessionTitle?: string
    plannedTopics?: string[]
    plannedCoverage?: string[]
    sessionCoverage?: SessionCoverage
    attendanceSession?: AttendanceSession
    attendanceSummary?: AttendanceSummary

    isGroupAppointment?: boolean
    groupKey?: string
    appointmentGroupKey?: string
    groupTemplateId?: string
    groupTitle?: string
    groupParticipantCount?: number

    foodMenuEnabled?: boolean
    foodMenu?: FoodMenuItem[]
    foodSelections?: FoodSelection[]

    attendanceSessionGroupEmails?: string[]
    attendanceSessionGroupParticipantIds?: string[]
    attendanceSessionGroupNames?: string[]
}

type DepartmentOption = {
    id: string
    name: string
    isParent?: boolean
    parentDepartmentId?: string
    usesTrainingCoverage?: boolean
}

const DELIVERY_METHODS = [
    { label: 'In Person', value: 'in_person', icon: <HomeOutlined /> },
    { label: 'Telephonically', value: 'telephonically', icon: <PhoneOutlined /> },
    { label: 'Virtual', value: 'virtual', icon: <VideoCameraOutlined /> }
] as const

/**
 * The delivery method as three cards, inside a Form.Item (which passes value and
 * onChange); onPicked applies the location / meeting-link defaults for the choice.
 */
const DeliveryChoice: React.FC<{ value?: Delivery; onChange?: (value: Delivery) => void; onPicked?: (value: Delivery) => void }> = ({ value, onChange, onPicked }) => (
    <ChoiceCards
        compact
        columns={3}
        label='Delivery method'
        value={value}
        onChange={(next: string) => {
            onChange?.(next as Delivery)
            onPicked?.(next as Delivery)
        }}
        options={DELIVERY_METHODS.map(method => ({ value: method.value, label: method.label === 'Telephonically' ? 'By phone' : method.label, icon: method.icon }))}
    />
)

const FOOD_CATEGORY_OPTIONS: Array<{ label: string; value: FoodCategory }> = [
    { label: 'Meal', value: 'meal' },
    { label: 'Snack', value: 'snack' },
    { label: 'Drink', value: 'drink' },
    { label: 'Other', value: 'other' }
]

const norm = (v: any) => String(v ?? '').trim().toLowerCase()

const isDifferentAppointmentLocation = (location?: string) => {
    const value = String(location || '').trim()

    return Boolean(value) && norm(value) !== 'at center'
}

const isQuantilytixUser = (email?: string) =>
    String(email || '').trim().toLowerCase().endsWith('@quantilytix.co.za')

const resolveParticipantEmail = async (
    appointment: Partial<Appt> & { participantId?: string; participantEmail?: string }
): Promise<string> => {
    const directEmail = String(appointment.participantEmail || '').trim().toLowerCase()
    if (directEmail) return directEmail

    const participantId = String(appointment.participantId || '').trim()
    if (!participantId) return ''

    try {
        const participantSnap = await getDoc(doc(db, 'participants', participantId))
        const data = participantSnap.data() as any

        return String(
            data?.email ||
            data?.participantEmail ||
            data?.contactEmail ||
            data?.contactInfo?.email ||
            ''
        ).trim().toLowerCase()
    } catch (error) {
        console.error('[EMAIL][ERROR]', participantId, error)
        return ''
    }
}

/**
 * Whether an SME attended, from their invitation's attendance: marked attended,
 * checked in or out, or a QR check-in time. The same rule as the interventions page.
 */
const isAttendedRecord = (attendance: any) =>
    ['attended', 'checked-in', 'checked-out'].includes(String(attendance?.status || '')) ||
    Boolean(attendance?.checkedInAt)

const toDateSafe = (value: any): Date | null => {
    if (!value) return null
    if (typeof value?.toDate === 'function') return value.toDate()
    if (value?.seconds) return new Date(value.seconds * 1000)
    if (value instanceof Date) return value

    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

const formatAttendanceTime = (value: any) => {
    const date = toDateSafe(value)
    return date ? dayjs(date).format('HH:mm') : '—'
}

const getAttendanceEntryForEmail = (
    appointment: Appt | null,
    email: string,
    type: 'checkin' | 'checkout'
) => {
    const normalizedEmail = String(email || '').trim().toLowerCase()
    if (!appointment || !normalizedEmail) return null

    const entries =
        type === 'checkin'
            ? [
                ...(((appointment as any)?.attendance?.checkIns as any[]) || []),
                ...(((appointment as any)?.attendeeCheckIns as any[]) || [])
            ]
            : [
                ...(((appointment as any)?.attendance?.checkOuts as any[]) || []),
                ...(((appointment as any)?.attendeeCheckOuts as any[]) || [])
            ]

    const matches = entries
        .filter(entry => String(entry?.email || '').trim().toLowerCase() === normalizedEmail)
        .sort((a, b) => {
            const aDate = toDateSafe(a.checkedInAt || a.checkedOutAt)?.getTime() || 0
            const bDate = toDateSafe(b.checkedInAt || b.checkedOutAt)?.getTime() || 0
            return bDate - aDate
        })

    return matches[0] || null
}

/**
 * The email that identifies a member's attendance. A Training Academy SME sends
 * several people, each on their own invitation (attendeeId) with their own
 * email. The page's email directory is keyed by participantId, which for them
 * is the SME, so it would give every person the company's email and one
 * check-in would mark them all. Their own invitation's email is the only one.
 */
const memberEmailOf = (member: Appt, participantEmails: Record<string, string>) =>
    String(
        (member as any)?.attendeeId
            ? member.participantEmail || ''
            : participantEmails[member.participantId] || member.participantEmail || ''
    ).trim()

/**
 * One member of a group session. Usually an SME (participantId); a Training
 * Academy SME sends several people, each on their own invitation, so theirs
 * is the SME plus the person (attendeeId).
 */
const memberKeyOf = (member: Appt) => {
    const participantId = String(member.participantId || member.id || '').trim()
    const attendeeId = String((member as any)?.attendeeId || '').trim()
    return attendeeId ? `${participantId}|${attendeeId}` : participantId
}

/** Recorded attendance per member: by SME and person for training invitations, by SME otherwise. */
type RecordedMemberAttendance = { participantId: string; attendeeId?: string | null; participantName: string; outcome: IndividualSmeAttendanceOutcome }
const findRecordedAttendance = <T extends RecordedMemberAttendance>(records: T[] | undefined, member: Appt): T | undefined => {
    const participantId = String(member.participantId || '')
    const attendeeId = String((member as any)?.attendeeId || '')
    const list = (records || []).filter(item => String(item.participantId || '') === participantId)
    if (!attendeeId) return list.find(item => !item.attendeeId)
    // Records saved before people were told apart carry no attendeeId; their name still does.
    return list.find(item => String(item.attendeeId || '') === attendeeId) ||
        list.find(item => !item.attendeeId && item.participantName === member.participantName)
}

const getAttendanceTimingForMember = (
    appointment: Appt | null,
    member: Appt,
    participantEmails: Record<string, string>
) => {
    const email = String(memberEmailOf(member, participantEmails))
        .trim()
        .toLowerCase()

    // Canonical appointments keep an SME's attendance directly on that SME's
    // appointment. The arrays below are only relevant to older session records.
    const directAttendance = (member as any)?.attendance
    const checkInEntry = directAttendance?.checkedInAt
        ? { checkedInAt: directAttendance.checkedInAt }
        : getAttendanceEntryForEmail(appointment, email, 'checkin')
    const checkOutEntry = directAttendance?.checkedOutAt
        ? { checkedOutAt: directAttendance.checkedOutAt }
        : getAttendanceEntryForEmail(appointment, email, 'checkout')

    const checkInDate = toDateSafe(checkInEntry?.checkedInAt)
    const checkOutDate = toDateSafe(checkOutEntry?.checkedOutAt)

    const minutesSpent =
        checkInDate && checkOutDate && checkOutDate.getTime() >= checkInDate.getTime()
            ? Math.round((checkOutDate.getTime() - checkInDate.getTime()) / 60000)
            : null

    return {
        email,
        checkInEntry,
        checkOutEntry,
        checkInTime: formatAttendanceTime(checkInEntry?.checkedInAt),
        checkOutTime: formatAttendanceTime(checkOutEntry?.checkedOutAt),
        minutesSpent
    }
}

const formatMinutesSpent = (minutes: number | null) => {
    if (minutes === null) return '—'
    if (minutes < 60) return `${minutes} min`

    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60

    return rest ? `${hours}h ${rest}m` : `${hours}h`
}

const makeFoodMenuItemId = () => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `food-${crypto.randomUUID().replace(/-/g, '')}`
    }

    return `food-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

const normalizeFoodMenuItems = (value: any): FoodMenuItem[] => {
    if (!Array.isArray(value)) return []

    return value
        .map(item => ({
            id: String(item?.id || makeFoodMenuItemId()),
            name: String(item?.name || '').trim(),
            category: (item?.category || 'meal') as FoodCategory,
            description: String(item?.description || '').trim(),
            dietaryNote: String(item?.dietaryNote || '').trim(),
            quantityAvailable:
                item?.quantityAvailable === undefined || item?.quantityAvailable === null || item?.quantityAvailable === ''
                    ? null
                    : Number(item.quantityAvailable)
        }))
        .filter(item => item.name)
}

const getFoodCategoryLabel = (value?: string) =>
    FOOD_CATEGORY_OPTIONS.find(item => item.value === value)?.label || 'Other'

const isGroupedIntervention = (ai: any) =>
    !!normalizeAssignmentGroupKey(ai)

const getRealGroupKey = (ai: any) =>
    normalizeAssignmentGroupKey(ai)

const getGroupKind = (ai: any): 'grouped_assignment' | 'grouped_by_cycle' | null => {
    if (isGroupedIntervention(ai)) return 'grouped_assignment'
    if (isEligibleForGroupScheduling(ai)) return 'grouped_by_cycle'
    return null
}

const getGroupKindLabel = (kind: ReturnType<typeof getGroupKind>) => {
    switch (kind) {
        case 'grouped_assignment':
            return 'Grouped Assignment'
        case 'grouped_by_cycle':
            return 'Grouped by Cycle'
        default:
            return ''
    }
}

/** The month the intervention is for: stored cycle if any, else the month of the appointment. */
const cycleLabelOf = (r: any) =>
    formatCycleLabel(r?._cycleKey) ||
    formatCycleLabel(r?.cycleKey) ||
    (dayjs(r?.date).isValid() ? dayjs(r.date).format('MMMM YYYY') : '')

const getCycleKey = (ai: any) =>
    String(
        ai?.cycleKey ||
        ai?.recurringCycleKey ||
        ai?.seriesCycleKey ||
        ''
    ).trim()

const NON_CYCLE_VALUES = new Set([
    'once',
    'one-time',
    'one_time',
    'single',
    'single-cycle',
    'single_cycle',
    'daily',
    'weekly',
    'biweekly',
    'bi-weekly',
    'monthly',
    'quarterly',
    'annually',
    'annual',
    'other'
])

const formatCycleLabel = (value: any) => {
    const dateValue = toDateSafe(value)
    if (dateValue) return dayjs(dateValue).format('MMMM YYYY')

    const raw = String(value || '').trim()
    if (!raw || NON_CYCLE_VALUES.has(raw.toLowerCase())) return ''

    const monthNames = [
        'January',
        'February',
        'March',
        'April',
        'May',
        'June',
        'July',
        'August',
        'September',
        'October',
        'November',
        'December'
    ]

    const yearMonth = raw.match(/^(\d{4})[-_/](\d{1,2})(?:\D|$)/)
    if (yearMonth) {
        const monthIndex = Number(yearMonth[2]) - 1
        if (monthIndex >= 0 && monthIndex < 12) {
            return `${monthNames[monthIndex]} ${yearMonth[1]}`
        }
    }

    const monthYear = raw.match(/^(\d{1,2})[-_/](\d{4})(?:\D|$)/)
    if (monthYear) {
        const monthIndex = Number(monthYear[1]) - 1
        if (monthIndex >= 0 && monthIndex < 12) {
            return `${monthNames[monthIndex]} ${monthYear[2]}`
        }
    }

    const parsed = dayjs(raw)
    return parsed.isValid() ? parsed.format('MMMM YYYY') : raw
}

const getCycleMonthKey = (value: any) => {
    const dateValue = toDateSafe(value)
    if (dateValue) return dayjs(dateValue).format('YYYY-MM')

    const raw = String(value || '').trim()
    return formatCycleLabel(raw) ? raw : ''
}

const getCycleDisplaySource = (ai: any) =>
    ai?.dueDate ||
    getCycleKey(ai)

const getCycleDisplayLabel = (ai: any) => formatCycleLabel(getCycleDisplaySource(ai))

const getCycleStorageKey = (ai: any) => {
    const directCycleKey = getCycleKey(ai)
    if (formatCycleLabel(directCycleKey)) return directCycleKey

    return getCycleMonthKey(getCycleDisplaySource(ai))
}

const getInterventionTemplateId = (ai: any) =>
    String(ai?.interventionId || ai?.id || '').trim()

const getSyntheticGroupKey = (ai: any) => {
    const interventionId = getInterventionTemplateId(ai)
    const cycleKey = getCycleStorageKey(ai) || 'single-cycle'
    const assigneeId = String(ai?.assigneeId || '').trim()
    const programId = String(ai?.programId || '').trim()
    const departmentId = String(ai?.departmentId || '').trim()

    if (!interventionId) return ''

    return [
        'synthetic',
        assigneeId || 'no-assignee',
        programId || 'no-program',
        departmentId || 'no-department',
        interventionId,
        cycleKey
    ].join('__')
}

const getSchedulableGroupKey = (ai: any) => getRealGroupKey(ai) || getSyntheticGroupKey(ai)

const getGroupOptionMeta = (
    groups: Array<{
        key: string
        title: string
        count: number
        interventionId: string
        cycleKey: string
        cycleLabel: string
        kind: 'grouped_assignment' | 'grouped_by_cycle'
    }>,
    pickedGroupKey?: string
) => groups.find(g => g.key === pickedGroupKey)

const isEligibleForGroupScheduling = (ai: any) => {
    if (!isSchedulableAssigned(ai)) return false

    if (isGroupedIntervention(ai)) return !!getRealGroupKey(ai)

    const interventionId = getInterventionTemplateId(ai)

    return !!interventionId
}

/**
 * Can still be booked: open work (not completed, cancelled or waiting for
 * reassignment), and not waiting on the SME's sign-off or on the facilitator's
 * response to a dispute. An SME who declined an appointment can be booked again.
 */
const isSchedulableAssigned = (row: any) => {
    const lifecycle = resolveAssignmentLifecycle(row)
    if (!lifecycle.isOpen) return false
    return !['awaiting-participant-confirmation', 'participant-rejected'].includes(lifecycle.key)
}

const belongsToCurrentUser = ({
    row,
    uid,
    email,
    coordinatorDocId
}: {
    row: any
    uid: string
    email: string
    coordinatorDocId: string | null
}) => {
    const assigneeId = String(row?.assigneeId || '')
    const assigneeEmail = String(row?.assigneeEmail || '').trim().toLowerCase()

    return (
        assigneeId === uid ||
        (!!coordinatorDocId && assigneeId === coordinatorDocId) ||
        (!!email && assigneeEmail === email)
    )
}

type AppointmentsProps = {
    /**
     * The oversight calendar (ROM and M&E, see routes/shared/calendar): every
     * department's appointments, other departments' read-only with just their
     * outcome, plus events and tasks; on desktop a month grid.
     */
    calendarMode?: boolean
    /** Calendar mode only: whether this department runs appointments (ROM) or only watches (M&E). */
    canSchedule?: boolean
}

const Appointments: React.FC<AppointmentsProps> = ({ calendarMode = false, canSchedule = true }) => {
    const { user } = useFullIdentity()
    const [searchParams, setSearchParams] = useSearchParams()
    const { activeProgramId, isAllPrograms } = useActiveProgramId()
    const guideRegistration = useMemo<PageGuideRegistration>(
        () => ({
            pageId: 'appointments',
            pageTitle: 'Appointments',
            guides: [
                {
                    id: 'appointments-overview',
                    title: 'Quick tour',
                    description:
                        'Understand appointment workload, filters, scheduling and the actions available for each session.',
                    kind: 'page',
                    order: 1,
                    steps: [
                        {
                            element: guideTarget('appointment-metrics'),
                            popover: {
                                title: 'Session overview',
                                description:
                                    'These metrics summarise sessions in the current programme, including upcoming and completed sessions and the SMEs involved.',
                                side: 'bottom',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('appointment-filters'),
                            popover: {
                                title: 'Filter appointments',
                                description:
                                    'Narrow the workspace by delivery method, beneficiary, workflow status, date range and department where applicable.',
                                side: 'bottom',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('appointment-table'),
                            popover: {
                                title: 'Appointment workspace',
                                description:
                                    'Each row combines the intervention and SME, schedule, delivery method, SME confirmation and the actions available for the current meeting state.',
                                side: 'top',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('schedule-appointment-action'),
                            popover: {
                                title: 'Schedule a session',
                                description:
                                    'Create an individual appointment or schedule a session for an existing grouped intervention.',
                                side: 'bottom',
                                align: 'end'
                            }
                        },
                        {
                            element: guideTarget('session-review-action'),
                            popover: {
                                title: 'Review delivery activity',
                                description:
                                    'Open Session Review to analyse attendance, delivery methods and coverage over a selected period.',
                                side: 'bottom',
                                align: 'end'
                            }
                        }
                    ]
                },
                {
                    id: 'schedule-appointment',
                    title: 'Schedule an appointment',
                    description:
                        'Walk through scheduling an individual or grouped intervention session.',
                    kind: 'task',
                    order: 2,
                    steps: [
                        {
                            element: guideTarget('schedule-appointment-action'),
                            advanceOnClick: true,
                            popover: {
                                title: 'Schedule',
                                description:
                                    'Select Schedule to open the appointment form.',
                                side: 'bottom',
                                align: 'end',
                                showButtons: ['close']
                            }
                        },
                        {
                            element: '.guide-schedule-appointment-modal',
                            waitForElement: 5000,
                            popover: {
                                title: 'Schedule appointment',
                                description:
                                    'The same workspace handles one-on-one and grouped intervention sessions.',
                                side: 'left',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('schedule-type'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Choose the schedule type',
                                description:
                                    'Use Individual for one SME or Group for an existing grouped intervention.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('schedule-target'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Choose who the session is for',
                                description:
                                    'For Individual, search for the SME. For Group, choose the grouped intervention and its eligible members are loaded automatically.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('schedule-intervention'),
                            waitForElement: 1500,
                            skipMissingElement: true,
                            popover: {
                                title: 'Choose the intervention',
                                description:
                                    'For an individual SME, select one of their currently assigned interventions. Group scheduling already knows the intervention from the selected group.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('schedule-session-title'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Session title',
                                description:
                                    'Give the session a clear title describing the activity being scheduled.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('schedule-coverage'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Plan the coverage',
                                description:
                                    'Describe what should be covered or achieved during the session. Training sessions may also require formal planned topics.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('schedule-delivery'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Delivery method',
                                description:
                                    'Choose in-person, telephonic or virtual delivery. The location or meeting-link fields adjust to the selected method.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('schedule-datetime'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Date and time',
                                description:
                                    'Set when the session starts and ends. The appointment must fall within the allowed scheduling hours.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('schedule-submit'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Save the appointment',
                                description:
                                    'Save the appointment when the details are complete. In-person sessions can optionally continue to the food-menu step before saving.',
                                side: 'top',
                                align: 'center'
                            }
                        }
                    ]
                },
                {
                    id: 'edit-appointment',
                    title: 'Edit an appointment',
                    description:
                        'Update the session details, delivery method or schedule and save the changes.',
                    kind: 'task',
                    order: 3,
                    steps: [
                        {
                            element: '[data-guide="appointment-edit-action"]',
                            waitForElement: 1500,
                            advanceOnClick: true,
                            skipMissingElement: true,
                            popover: {
                                title: 'Edit appointment',
                                description:
                                    'Select Edit to update a scheduled appointment. Meetings that have already started use the same form as a controlled reschedule.',
                                side: 'left',
                                align: 'center',
                                showButtons: ['close']
                            }
                        },
                        {
                            element: '.guide-edit-appointment-modal',
                            waitForElement: 5000,
                            popover: {
                                title: 'Edit appointment',
                                description:
                                    'Update the meeting details here. Material changes such as the schedule, delivery method, venue or meeting link require the SME to confirm again.',
                                side: 'left',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('edit-delivery'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Delivery details',
                                description:
                                    'Change how the session will be delivered. Venue or meeting-link fields adapt to the selected method.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('edit-session-content'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Session plan',
                                description:
                                    'Update the session title and planned coverage when the content of the appointment has changed.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('edit-datetime'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Date and time',
                                description:
                                    'Use the same appointment date and time controls used when scheduling to change the meeting slot.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('edit-reschedule-reason'),
                            waitForElement: 1500,
                            skipMissingElement: true,
                            popover: {
                                title: 'Reason',
                                description:
                                    'A reason is optional for normal future edits, but required when moving a meeting that has already started or ended.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: '.guide-edit-appointment-submit',
                            waitForElement: 5000,
                            popover: {
                                title: 'Save changes',
                                description:
                                    'Save the updated appointment. SMEs are asked to reconfirm whenever material meeting details changed.',
                                side: 'top',
                                align: 'center'
                            }
                        }
                    ]
                },
                {
                    id: 'postpone-appointment',
                    title: 'Postpone an appointment',
                    description:
                        'Move a scheduled meeting to a later date or time without cancelling it.',
                    kind: 'task',
                    order: 4,
                    steps: [
                        {
                            element: '[data-guide="appointment-postpone-action"]',
                            waitForElement: 1500,
                            advanceOnClick: true,
                            skipMissingElement: true,
                            popover: {
                                title: 'Postpone',
                                description:
                                    'Use Postpone when the meeting is still scheduled but must move to a later slot.',
                                side: 'left',
                                align: 'center',
                                showButtons: ['close']
                            }
                        },
                        {
                            element: '.guide-postpone-appointment-modal',
                            waitForElement: 5000,
                            popover: {
                                title: 'Choose a replacement slot',
                                description:
                                    'Postponing does not cancel the meeting. Choose the new date and time and the appointment remains scheduled.',
                                side: 'left',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('postpone-delivery'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Delivery method',
                                description:
                                    'The current meeting type is preselected. Keep it or choose a different delivery method for the postponed session.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('postpone-connection-details'),
                            waitForElement: 1200,
                            skipMissingElement: true,
                            popover: {
                                title: 'Meeting details',
                                description:
                                    'For virtual sessions, confirm or change the meeting link. For in-person sessions, keep At Center or choose a different location.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('postpone-datetime'),
                            waitForElement: 5000,
                            popover: {
                                title: 'New date and time',
                                description:
                                    'Use the same appointment date and time controls used when scheduling to select the replacement slot.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('postpone-reason'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Optional reason',
                                description:
                                    'Add a short reason when useful. The reason is saved in the appointment schedule history.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: '.guide-postpone-submit',
                            waitForElement: 5000,
                            popover: {
                                title: 'Confirm postponement',
                                description:
                                    'Save the new slot. The SME confirmation resets to pending so the updated meeting can be confirmed again.',
                                side: 'top',
                                align: 'center'
                            }
                        }
                    ]
                },
                {
                    id: 'appointment-coverage',
                    title: 'Record or review coverage',
                    description:
                        'Open meeting coverage after a session and record the delivery outcome.',
                    kind: 'task',
                    order: 5,
                    steps: [
                        {
                            element: '[data-guide="appointment-coverage-action"]',
                            waitForElement: 1500,
                            advanceOnClick: true,
                            skipMissingElement: true,
                            popover: {
                                title: 'Coverage',
                                description:
                                    'Use Coverage after a meeting ends. If coverage already exists, this opens the saved summary so it can be reviewed or edited.',
                                side: 'left',
                                align: 'center',
                                showButtons: ['close']
                            }
                        },
                        {
                            element: '.guide-coverage-modal',
                            waitForElement: 5000,
                            skipMissingElement: true,
                            popover: {
                                title: 'Meeting coverage',
                                description:
                                    'Coverage records whether the meeting happened, SME attendance and what was actually delivered.',
                                side: 'left',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('coverage-form'),
                            waitForElement: 1500,
                            skipMissingElement: true,
                            popover: {
                                title: 'Record the session outcome',
                                description:
                                    'Confirm attendance and capture the coverage summary. QR attendance is reused automatically when available, while telephonic sessions use manual attendance.',
                                side: 'right',
                                align: 'start'
                            }
                        },
                        {
                            element: '.guide-coverage-submit',
                            waitForElement: 1500,
                            skipMissingElement: true,
                            popover: {
                                title: 'Save coverage',
                                description:
                                    'Save the coverage record. Session-based intervention progress is then updated automatically from attended sessions.',
                                side: 'top',
                                align: 'center'
                            }
                        }
                    ]
                },
                {
                    id: 'session-review',
                    title: 'Review sessions',
                    description:
                        'Analyse appointment delivery and attendance using the Session Review workspace.',
                    kind: 'task',
                    order: 6,
                    steps: [
                        {
                            element: guideTarget('session-review-action'),
                            advanceOnClick: true,
                            popover: {
                                title: 'Open Session Review',
                                description:
                                    'Select Review to open the session analytics workspace.',
                                side: 'bottom',
                                align: 'end',
                                showButtons: ['close']
                            }
                        },
                        {
                            element: '.guide-session-review-modal',
                            waitForElement: 5000,
                            popover: {
                                title: 'Session Review',
                                description:
                                    'This is an external component, but Guide Me can continue inside it because the guide targets the rendered modal elements.',
                                side: 'left',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('session-review-controls'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Choose the review period',
                                description:
                                    'Switch between Data and Story views, then review daily, weekly, monthly, quarterly or custom date ranges.',
                                side: 'bottom',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('session-review-metrics'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Attendance summary',
                                description:
                                    'See sessions held, unique SMEs invited, unique SMEs attended and the resulting attendance rate.',
                                side: 'bottom',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('session-review-insights'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Delivery insights',
                                description:
                                    'Compare delivery methods and the topics most frequently captured in meeting coverage.',
                                side: 'top',
                                align: 'start'
                            }
                        },
                        {
                            element: guideTarget('session-review-table'),
                            waitForElement: 5000,
                            popover: {
                                title: 'Coverage details',
                                description:
                                    'Review the underlying sessions, attendance counts, delivery method and recorded coverage for the selected period.',
                                side: 'top',
                                align: 'start'
                            }
                        }
                    ]
                }
            ]
        }),
        []
    )

    usePageGuides(guideRegistration)

    const screens = useBreakpoint()
    const [participantEmails, setParticipantEmails] = useState<Record<string, string>>({})
    const [participantPhotos, setParticipantPhotos] = useState<Record<string, string>>({})
    const canScheduleForAssignedPeople = isQuantilytixUser(user?.email)

    const [qrModalOpen, setQrModalOpen] = useState(false)
    const [qrRecord, setQrRecord] = useState<Appt | null>(null)
    const [qrLoading, setQrLoading] = useState(false)

    const [checkoutLoading, setCheckoutLoading] = useState<string | null>(null)

    const [coverageModalOpen, setCoverageModalOpen] = useState(false)
    const [coverageRecord, setCoverageRecord] = useState<Appt | null>(null)
    const [coverageViewMode, setCoverageViewMode] = useState<'summary' | 'edit'>('edit')
    const [coverageAttendancePage, setCoverageAttendancePage] = useState(1)
    const [savingCoverage, setSavingCoverage] = useState(false)
    const savingCoverageRef = useRef(false)
    const [coverageForm] = Form.useForm()
    const [completionPrompt, setCompletionPrompt] = useState<{
        assignmentId: string
        assignmentIds: string[]
        groupKey?: string
        appointmentId: string
        interventionTitle: string
        sessionsCompleted: number
        plannedSessions: number
        deliveryMethod?: CompletionDelivery
    } | null>(null)
    const [appointmentCompletionStep, setAppointmentCompletionStep] = useState<0 | 1>(0)
    const [appointmentCompletionContext, setAppointmentCompletionContext] = useState<InterventionCompletionContext | null>(null)
    const [appointmentCompletionFailureMessage, setAppointmentCompletionFailureMessage] = useState('')
    const appointmentCompletionSavingRef = useRef(false)
    const [savingAppointmentCompletion, setSavingAppointmentCompletion] = useState(false)
    const [appointmentCompletionForm] = Form.useForm()
    // Optional photos for in-person sessions - never required.
    const [coveragePhotoFiles, setCoveragePhotoFiles] = useState<UploadFile[]>([])
    const coveragePhotoFilesRef = useRef<UploadFile[]>([])
    const [existingCoveragePhotoUrls, setExistingCoveragePhotoUrls] = useState<string[]>([])

    const [foodMenuModalOpen, setFoodMenuModalOpen] = useState(false)
    const [foodMenuRecord, setFoodMenuRecord] = useState<Appt | null>(null)
    const [foodMenuTab, setFoodMenuTab] = useState<'setup' | 'selections'>('setup')
    const [savingFoodMenu, setSavingFoodMenu] = useState(false)
    const [foodMenuForm] = Form.useForm()

    const [selectedCoverageRowKeys, setSelectedCoverageRowKeys] = useState<React.Key[]>([])
    const [selectedCoverageAppointmentIds, setSelectedCoverageAppointmentIds] = useState<string[]>([])
    const [coverageTargetMode, setCoverageTargetMode] = useState<'single' | 'same-day' | 'selected'>('single')

    const [monthReviewOpen, setMonthReviewOpen] = useState(false)
    const [reviewRange, setReviewRange] = useState<'day' | 'week' | 'month' | 'quarter'>('month')
    const [reviewDate, setReviewDate] = useState<Dayjs>(dayjs())
    const [clockNow, setClockNow] = useState<Dayjs>(() => dayjs())

    const [filterDelivery, setFilterDelivery] = useState<Delivery | undefined>()
    const [filterParticipant, setFilterParticipant] = useState<string | undefined>()
    const [filterDateRange, setFilterDateRange] = useState<[Dayjs, Dayjs] | null>(null)
    const [filterStatus, setFilterStatus] = useState<StatusFilter>('all')

    const [appointments, setAppointments] = useState<Appt[]>([])
    const [assignedInterventions, setAssignedInterventions] = useState<any[]>([])
    const [participantPhones, setParticipantPhones] = useState<Record<string, string>>({})
    const [coordinatorDocId, setCoordinatorDocId] = useState<string | null>(null)
    const [coordinatorAssigneeIds, setCoordinatorAssigneeIds] = useState<string[]>([])

    // Completion delivery is derived from the appointments attached to the
    // assignment. It is never entered or persisted on assignedInterventions.
    const deriveCompletionDelivery = (assignmentIds: string[], current?: Pick<Appt, 'id' | 'assignedInterventionId' | 'deliveryMethod'>): CompletionDelivery | '' => {
        const ids = new Set(assignmentIds.map(String))
        const methods = new Set<Delivery>()
        for (const appointment of appointments) {
            const matches = ids.has(String(appointment.assignedInterventionId || ''))
            const isRelevantStatus = !appointment.status || !['cancelled', 'postponed'].includes(appointment.status)
            if (matches && isRelevantStatus && appointment.deliveryMethod) methods.add(appointment.deliveryMethod)
        }
        if (current?.deliveryMethod) methods.add(current.deliveryMethod)
        if (methods.has('in_person') && methods.has('virtual')) return 'hybrid'
        if (methods.size === 1) return [...methods][0]
        return ''
    }

    const [scheduleMode, setScheduleMode] = useState<ScheduleMode>('individual')
    const [pickedParticipantId, setPickedParticipantId] = useState<string | undefined>()
    const [pickedGroupKey, setPickedGroupKey] = useState<string | undefined>()

    const [modalOpen, setModalOpen] = useState(false)
    // A training (Training Academy) programme books against its plan, not assigned interventions.
    const [activeProgramIsTraining, setActiveProgramIsTraining] = useState(false)
    const [trainingBookingOpen, setTrainingBookingOpen] = useState(false)
    const [createStep, setCreateStep] = useState(0)
    const [appointmentDetailsDraft, setAppointmentDetailsDraft] = useState<Record<string, any>>({})
    const [editModalOpen, setEditModalOpen] = useState(false)
    const [detailModalOpen, setDetailModalOpen] = useState(false)
    const [selectedAppt, setSelectedAppt] = useState<Appt | null>(null)
    const [detailModalTab, setDetailModalTab] = useState<'overview' | 'members' | 'coverage' | 'food' | 'brief'>('overview')


    const openAppointmentDetails = (appointment: Appt) => {
        setSelectedAppt(appointment)
        setDetailModalTab('overview')
        setDetailModalOpen(true)
    }
    const [loading, setLoading] = useState(false)
    const [editLoading, setEditLoading] = useState(false)
    const [rescheduleDecisionLoading, setRescheduleDecisionLoading] = useState<string | null>(null)

    const [appointmentsLoading, setAppointmentsLoading] = useState(false)
    const [assignedLoading, setAssignedLoading] = useState(false)
    const [coordinatorLoading, setCoordinatorLoading] = useState(false)
    const appointmentsRequestIdRef = useRef(0)
    const assignedRequestIdRef = useRef(0)
    const coverageQueryHandledRef = useRef('')

    const [form] = Form.useForm()
    const [editForm] = Form.useForm()
    const createDeliveryMethod = Form.useWatch('deliveryMethod', form) as Delivery | undefined
    const [departmentScopeOptions, setDepartmentScopeOptions] = useState<DepartmentOption[]>([])
    const [selectedDepartmentScope, setSelectedDepartmentScope] = useState<string>('all')
    const [isParentDepartmentView, setIsParentDepartmentView] = useState(false)
    const [allowedDepartmentIds, setAllowedDepartmentIds] = useState<string[]>([])
    // Calendar mode: the departments this user works in (theirs and any under
    // it). Everything else on the calendar is another department's.
    const [ownDepartmentIds, setOwnDepartmentIds] = useState<string[]>([])

    const departmentNameMap = useMemo(() => {
        return departmentScopeOptions.reduce<Record<string, string>>((acc, opt) => {
            acc[opt.id] = opt.name
            return acc
        }, {})
    }, [departmentScopeOptions])
    const isTrainingAcademyCoverage = departmentScopeOptions.find(
        option => option.id === String(coverageRecord?.departmentId || user?.departmentId || '')
    )?.usesTrainingCoverage === true

    useEffect(() => {
        // Ignore any slower response from the previous program or route while
        // retaining its rows until the next scope has finished loading.
        appointmentsRequestIdRef.current += 1
        assignedRequestIdRef.current += 1

        // A route/program change must never retain a mutation spinner from the
        // previous view, including when Firestore was waiting for connectivity.
        setLoading(false)
        setEditLoading(false)
        setSavingCoverage(false)
        setSavingFoodMenu(false)
        setAppointmentDetailsDraft({})

        form.resetFields()
        editForm.resetFields()

        setSelectedAppt(null)
        setDetailModalOpen(false)
        setEditModalOpen(false)
        setModalOpen(false)
        setCoverageModalOpen(false)
        setCoverageRecord(null)
        setCompletionPrompt(null)
        setCoverageViewMode('edit')
        setCoverageAttendancePage(1)
        coverageForm.resetFields()
        setFoodMenuModalOpen(false)
        setFoodMenuRecord(null)
        setFoodMenuTab('setup')
        foodMenuForm.resetFields()
        setMonthReviewOpen(false)
        setReviewRange('month')
        setReviewDate(dayjs())

        setFilterDelivery(undefined)
        setFilterParticipant(undefined)
        setFilterDateRange(null)
        setFilterStatus('all')

        setScheduleMode('individual')
        setPickedParticipantId(undefined)
        setPickedGroupKey(undefined)
        setSelectedCoverageRowKeys([])
        setSelectedCoverageAppointmentIds([])
        setCoverageTargetMode('single')
    }, [activeProgramId, form, editForm, coverageForm, foodMenuForm])

    useEffect(() => {
        const timer = window.setInterval(() => setClockNow(dayjs()), 30_000)
        return () => window.clearInterval(timer)
    }, [])

    const parseAppointmentTime = (value: any, dateKey?: string): Dayjs | null => {
        if (!value) return null

        if (dayjs.isDayjs(value)) {
            return value.isValid() ? value : null
        }

        const asDate = toDateSafe(value)
        if (asDate) {
            const parsed = dayjs(asDate)
            return parsed.isValid() ? parsed : null
        }

        const raw = String(value || '').trim()
        if (!raw) return null

        const parsedAsTime = dayjs(raw, ['HH:mm', 'H:mm', 'HH:mm:ss', 'h:mm A', 'hh:mm A'], true)
        if (parsedAsTime.isValid()) {
            const key = dateKey && dayjs(dateKey, 'YYYY-MM-DD', true).isValid()
                ? dateKey
                : dayjs().format('YYYY-MM-DD')

            return dayjs(`${key} ${parsedAsTime.format('HH:mm')}`, 'YYYY-MM-DD HH:mm', true)
        }

        const parsedAsDate = dayjs(raw)
        return parsedAsDate.isValid() ? parsedAsDate : null
    }

    const tsToDayjs = (t: Date | Timestamp | string, dateKey?: string): Dayjs =>
        parseAppointmentTime(t, dateKey) || dayjs('')

    const formatTime = (t: Date | Timestamp | string, dateKey?: string) => {
        const parsed = parseAppointmentTime(t, dateKey)
        return parsed?.isValid() ? parsed.format('HH:mm') : ''
    }

    /**
     * When it starts and ends, from the stored timestamps (the session's startAt /
     * endAt, or the appointment's own). Rebuilding "date + HH:mm" put a session
     * that runs past midnight on the wrong day.
     */
    const apptStart = (a: Appt) => {
        const at = toDateSafe((a as any).startAt || a.startTime)
        return at ? dayjs(at) : dayjs(`${a.date} ${formatTime(a.startTime)}`, 'YYYY-MM-DD HH:mm')
    }
    const apptEnd = (a: Appt) => {
        const at = toDateSafe((a as any).endAt || a.endTime)
        const end = at ? dayjs(at) : dayjs(`${a.date} ${formatTime(a.endTime)}`, 'YYYY-MM-DD HH:mm')
        const start = apptStart(a)
        // Times without a date that end "before" they start finish the next day.
        return end.isValid() && start.isValid() && end.isBefore(start) ? end.add(1, 'day') : end
    }

    const hasStarted = (a: Appt) => {
        const start = apptStart(a)
        return start.isValid() && start.isBefore(clockNow)
    }

    const hasEnded = (a: Appt) => {
        const end = apptEnd(a)
        return end.isValid() && end.isBefore(clockNow)
    }

    // After the correction window, the historical appointment must be closed
    // through coverage (held or not held), never retrospectively cancelled or moved.
    const isCoverageOnly = (a: Appt) => {
        const end = apptEnd(a)
        return end.isValid() && clockNow.isAfter(end.add(48, 'hour'))
    }

    // attendanceEvidence / canReschedule / rescheduleBlockReason are defined
    // below, next to getAttendanceCounts, which they depend on.

    const supportsQrAttendance = (a?: Appt | null) =>
        a?.deliveryMethod === 'in_person' || a?.deliveryMethod === 'virtual'

    const hasConfiguredFoodMenu = (a?: Appt | null) =>
        a?.deliveryMethod === 'in_person' &&
        Boolean(a.foodMenuEnabled) &&
        normalizeFoodMenuItems(a.foodMenu || []).length > 0

    const hasQrAttendance = (a?: Appt | null) =>
        Boolean(a && (
            (supportsQrAttendance(a) && a.attendanceSession?.token) ||
            a.attendance?.checkedInAt ||
            ((a as any)._groupMembers || []).some((member: Appt) => member.attendance?.checkedInAt)
        ))

    const canStartQrWindow = (a: Appt) => {
        const start = apptStart(a)
        if (!start.isValid()) return false
        return clockNow.isAfter(start.subtract(15, 'minute'))
    }

    const resolveDepartmentScope = async () => {
        const myDepartmentId = (user as any)?.departmentId as string | undefined

        let allowedDeptIds: string[] = []
        let scopeOptions: DepartmentOption[] = []
        let parentView = false

        if (myDepartmentId) {
            const depsSnap = await getDocs(
                collection(db, 'departments')
            )

            const allDepartments = depsSnap.docs.map(d => ({
                id: d.id,
                ...(d.data() as any)
            }))

            const myDepartment = allDepartments.find(d => d.id === myDepartmentId)
            const childDepartments = getDepartmentDescendants(myDepartmentId, allDepartments)

            parentView = childDepartments.length > 0
            setIsParentDepartmentView(parentView)

            if (parentView) {
                allowedDeptIds = Array.from(new Set([myDepartmentId, ...childDepartments.map(d => d.id)]))

                scopeOptions = [
                    { id: 'all', name: 'All Departments' },
                    ...(myDepartment
                        ? [
                            {
                                id: myDepartment.id,
                                name: myDepartment.name || 'Parent Department',
                                isParent: true,
                                parentDepartmentId: myDepartment.parentDepartmentId,
                                usesTrainingCoverage: departmentUsesTrainingCoverage(
                                    myDepartment.id,
                                    allDepartments
                                )
                            }
                        ]
                        : []),
                    ...childDepartments.map(d => ({
                        id: d.id,
                        name: d.name || 'Unnamed Department',
                        parentDepartmentId: d.parentDepartmentId,
                        usesTrainingCoverage: departmentUsesTrainingCoverage(d.id, allDepartments)
                    }))
                ]
            } else {
                allowedDeptIds = myDepartmentId ? [myDepartmentId] : []
                scopeOptions = myDepartment
                    ? [{
                        id: myDepartment.id,
                        name: myDepartment.name || 'Current Department',
                        parentDepartmentId: myDepartment.parentDepartmentId,
                        usesTrainingCoverage: departmentUsesTrainingCoverage(
                            myDepartment.id,
                            allDepartments
                        )
                    }]
                    : []
            }
        } else {
            const depsSnap = await getDocs(
                collection(db, 'departments')
            )

            const allDepartments = depsSnap.docs.map(d => ({
                id: d.id,
                ...(d.data() as any)
            }))

            allowedDeptIds = allDepartments.map(d => d.id)
            scopeOptions = [
                { id: 'all', name: 'All Departments' },
                ...allDepartments.map(d => ({
                    id: d.id,
                    name: d.name || 'Unnamed Department',
                    parentDepartmentId: d.parentDepartmentId,
                    usesTrainingCoverage: departmentUsesTrainingCoverage(d.id, allDepartments)
                }))
            ]
            setIsParentDepartmentView(true)
        }

        // Calendar mode watches every department; the user's own scope (above)
        // stays theirs to act on and to schedule from.
        const ownDeptIds = allowedDeptIds
        if (calendarMode && myDepartmentId) {
            const depsSnap = await getDocs(collection(db, 'departments'))
            const allDepartments = depsSnap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
            const ownSet = new Set(ownDeptIds)
            const optionOf = (d: any) => ({
                id: d.id,
                name: ownSet.has(d.id) ? `${d.name || 'Your department'} (yours)` : d.name || 'Unnamed Department',
                parentDepartmentId: d.parentDepartmentId,
                usesTrainingCoverage: departmentUsesTrainingCoverage(d.id, allDepartments)
            })
            const byName = (a: any, b: any) => String(a.name || '').localeCompare(String(b.name || ''))
            allowedDeptIds = allDepartments.map(d => d.id)
            scopeOptions = [
                { id: 'all', name: 'All departments' },
                ...allDepartments.filter(d => ownSet.has(d.id)).sort(byName).map(optionOf),
                ...allDepartments.filter(d => !ownSet.has(d.id)).sort(byName).map(optionOf)
            ]
            parentView = true
            setIsParentDepartmentView(true)
        }
        setOwnDepartmentIds(ownDeptIds)

        setAllowedDepartmentIds(allowedDeptIds)
        setDepartmentScopeOptions(scopeOptions)
        setSelectedDepartmentScope(prev => {
            if (!scopeOptions.length) return 'all'
            if (scopeOptions.some(opt => opt.id === prev)) return prev
            return scopeOptions.some(opt => opt.id === 'all') ? 'all' : scopeOptions[0].id
        })

        return { allowedDeptIds, scopeOptions, parentView, ownDeptIds }
    }

    const currentRole = String((user as any)?.role || '').toLowerCase()
    const isOperationsView = currentRole === 'operations'
    // The session prep brief is for the staff who run and oversee sessions.
    const canSeeSessionBrief = ['coordinator', 'operations', 'director', 'projectadmin', 'system_admin', 'superadmin'].includes(currentRole.replace(/\s+/g, '_'))

    const lastAddAppointmentDisabledLogRef = useRef('')

    const addAppointmentDisabledReasons = useMemo(() => {
        const reasons: string[] = []

        if (!activeProgramId) {
            reasons.push(
                isAllPrograms
                    ? 'All Programs is selected. Select one specific program before adding an appointment.'
                    : 'No active program is selected.'
            )
        }

        if (coordinatorLoading) {
            reasons.push('Assignee profile lookup is still loading.')
        }

        if (assignedLoading) {
            reasons.push('Assigned interventions are still loading.')
        }

        if (
            !isOperationsView &&
            !canScheduleForAssignedPeople &&
            !coordinatorDocId &&
            !coordinatorLoading
        ) {
            reasons.push('No matching coordinator record was found for this user/email.')
        }

        if (
            isOperationsView &&
            !allowedDepartmentIds.length &&
            !assignedLoading &&
            !coordinatorLoading
        ) {
            reasons.push('Operations user has no department scope available.')
        }

        return reasons
    }, [
        activeProgramId,
        isAllPrograms,
        coordinatorLoading,
        assignedLoading,
        canScheduleForAssignedPeople,
        coordinatorDocId,
        isOperationsView,
        allowedDepartmentIds.length
    ])

    useEffect(() => {
        if (!activeProgramId) {
            setActiveProgramIsTraining(false)
            return
        }
        let cancelled = false
        getDoc(doc(db, 'trainings', activeProgramId))
            .then(snap => { if (!cancelled) setActiveProgramIsTraining(snap.exists()) })
            .catch(() => { if (!cancelled) setActiveProgramIsTraining(false) })
        return () => { cancelled = true }
    }, [activeProgramId])

    // Training sessions don't need an assigned intervention or coordinator record.
    const isAddAppointmentDisabled = activeProgramIsTraining
        ? !activeProgramId
        : addAppointmentDisabledReasons.length > 0

    useEffect(() => {
        if (!isAddAppointmentDisabled) return

        const logPayload = {
            reasons: addAppointmentDisabledReasons,
            activeProgramId,
            isAllPrograms,
            coordinatorDocId,
            canScheduleForAssignedPeople,
            assignedLoading,
            coordinatorLoading,
            appointmentsLoading,
            assignedInterventionsCount: assignedInterventions.length,
            allowedDepartmentIds,
            user: {
                uid: user?.uid,
                email: user?.email,
                role: (user as any)?.role,
                departmentId: (user as any)?.departmentId
            }
        }

        const logKey = JSON.stringify(logPayload)

        if (lastAddAppointmentDisabledLogRef.current === logKey) return

        lastAddAppointmentDisabledLogRef.current = logKey

    }, [
        isAddAppointmentDisabled,
        addAppointmentDisabledReasons,
        activeProgramId,
        isAllPrograms,
        coordinatorDocId,
        canScheduleForAssignedPeople,
        assignedLoading,
        coordinatorLoading,
        appointmentsLoading,
        assignedInterventions.length,
        allowedDepartmentIds,
        user?.uid,
        user?.email,
        user?.departmentId,
        user?.role
    ])

    const DEFAULT_QR_DURATION_MINUTES = 90

    const generateQrToken = () => {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return crypto.randomUUID().replace(/-/g, '')
        }

        return `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
    }

    const buildQrUrl = (_appointmentSessionId: string, token: string) => {
        const origin =
            typeof window !== 'undefined' && window.location?.origin
                ? window.location.origin
                : ''

        // Session IDs are stable composite keys and can be very long for a
        // group intervention. Keep the QR small and reliably scannable; the
        // check-in page resolves the one active session from this random token.
        return `${origin}/meeting-checkin?token=${encodeURIComponent(token)}`
    }

    const isQrSessionActive = (a: Appt) => {
        const session = a.attendanceSession
        if (!session) return false
        if (session.status !== 'active') return false

        const expiresAt =
            typeof (session.expiresAt as any)?.toDate === 'function'
                ? (session.expiresAt as any).toDate()
                : session.expiresAt

        return dayjs(expiresAt).isAfter(dayjs())
    }

    const openQrModal = (appt: Appt) => {
        setQrRecord(appt)
        setQrModalOpen(true)
    }

    const closeQrModal = () => {
        setQrModalOpen(false)
        setQrRecord(null)
    }

    const startQrSession = async (appt: Appt) => {
        if (!user?.email) {
            message.error('You must be logged in.')
            return
        }

        if (!supportsQrAttendance(appt)) {
            message.warning('QR attendance is only available for in-person and online appointments.')
            return
        }

        if (!canStartQrWindow(appt)) {
            message.warning('QR attendance can only start 15 minutes before the meeting.')
            return
        }

        if (
            hasEnded(appt) ||
            appt.status === 'completed' ||
            appt.status === 'cancelled' ||
            appt.status === 'postponed'
        ) {
            message.warning('This appointment is no longer open for QR attendance.')
            return
        }

        // Already open: starting again would issue a new code and break the one on screen or printed.
        if (isQrSessionActive(appt)) {
            message.info('QR check-in is already open for this session. Use Show QR.')
            return
        }

        setQrLoading(true)
        try {
            const appointmentSessionId = String((appt as any).appointmentSessionId || '').trim()
            if (!appointmentSessionId) {
                throw new Error('This appointment is not linked to a session.')
            }
            const rawGroupMembers = Array.isArray((appt as any)?._groupMembers)
                ? (appt as any)._groupMembers
                : []

            const validGroupMembers = rawGroupMembers.filter((m: Appt) => {
                const pid = String(m.participantId || '').trim()
                if (!pid) return false
                if (pid.startsWith('group-')) return false
                if (/^\d+\s+participants?$/i.test(String(m.participantName || '').trim())) return false
                return true
            })

            // Emails already known on the page (no read per SME; they're only shown here).
            const resolvedGroupEmails: string[] = Array.from(new Set<string>(
                validGroupMembers
                    .map((m: Appt) => String(memberEmailOf(m, participantEmails) || '').trim().toLowerCase())
                    .filter(Boolean)
            ))
            const resolvedGroupParticipantIds: string[] = Array.from(new Set<string>(
                validGroupMembers.map((m: Appt) => String(m.participantId || '').trim()).filter(Boolean)
            ))

            const token = generateQrToken()
            // Open until the meeting ends (plus a little), and never less than the default window.
            const meetingEnd = toDateSafe((appt as any).endAt || appt.endTime)
            const expiresAt = Timestamp.fromDate(new Date(Math.max(
                dayjs().add(DEFAULT_QR_DURATION_MINUTES, 'minute').valueOf(),
                meetingEnd ? dayjs(meetingEnd).add(30, 'minute').valueOf() : 0
            )))
            const qrUrl = buildQrUrl(appointmentSessionId, token)

            const patch = {
                attendanceSession: {
                    token,
                    qrUrl,
                    status: 'active' as AttendanceSessionStatus,
                    startedAt: Timestamp.now(),
                    expiresAt,
                    closedAt: null
                },
                attendanceSessionGroupEmails: resolvedGroupEmails,
                attendanceSessionGroupParticipantIds: resolvedGroupParticipantIds,
                attendanceSessionGroupNames: validGroupMembers
                    .map((m: Appt) => m.participantName)
                    .filter(Boolean),
                status: 'in_progress' as Status,
                startedAt: Timestamp.now(),
                updatedAt: Timestamp.now()
            }

            const batch = writeBatch(db)
            batch.update(doc(db, 'appointmentSessions', appointmentSessionId), {
                attendanceSession: patch.attendanceSession,
                status: patch.status,
                updatedAt: patch.updatedAt
            })
            // Only SMEs still invited: cancelled, postponed or declined invitations stay as they are.
            appointments
                .filter(item => String((item as any).appointmentSessionId || '') === appointmentSessionId)
                .filter(item => !['cancelled', 'postponed', 'declined'].includes(String(item.status || '').toLowerCase()))
                .filter(item => String(item.userConfirmation || '').toLowerCase() !== 'declined')
                .forEach(item => batch.update(doc(db, 'appointments', item.id), {
                    status: 'in_progress',
                    updatedAt: patch.updatedAt
                }))
            await batch.commit()

            const updated: Appt = {
                ...appt,
                status: 'in_progress',
                attendanceSession: patch.attendanceSession,
                attendanceSessionGroupEmails: patch.attendanceSessionGroupEmails,
                attendanceSessionGroupParticipantIds: patch.attendanceSessionGroupParticipantIds,
                attendanceSessionGroupNames: patch.attendanceSessionGroupNames
            }

            setAppointments(prev => prev.map(a => (a.id === appt.id ? updated : a)))
            setQrRecord(updated)
            setQrModalOpen(true)

            message.success('QR attendance started.')
        } catch (e: any) {
            console.error(e)
            message.error('Failed to start QR attendance.')
        } finally {
            setQrLoading(false)
        }
    }

    const closeQrSession = async (appt: Appt) => {
        setQrLoading(true)
        try {
            const appointmentSessionId = String((appt as any).appointmentSessionId || '').trim()
            if (!appointmentSessionId) throw new Error('This appointment is not linked to a session.')
            const current = appt.attendanceSession

            if (!current) {
                message.warning('No active QR session found.')
                return
            }

            const updatedSession: AttendanceSession = {
                ...current,
                status: 'closed'
            }

            await updateDoc(doc(db, 'appointmentSessions', appointmentSessionId), {
                attendanceSession: { ...updatedSession, closedAt: Timestamp.now() },
                updatedAt: Timestamp.now()
            } as any)

            const updated: Appt = {
                ...appt,
                attendanceSession: updatedSession
            }

            setAppointments(prev =>
                prev.map(a => (a.id === appt.id ? updated : a))
            )

            if (qrRecord?.id === appt.id) {
                setQrRecord(updated)
            }

            if (selectedAppt?.id === appt.id) {
                setSelectedAppt(updated)
            }

            message.success('QR attendance closed.')
        } catch (e) {
            console.error(e)
            message.error('Failed to close QR attendance.')
        } finally {
            setQrLoading(false)
        }
    }

    const checkOutParticipant = async (
        appointmentRow: Appt,
        member?: Appt,
        options: { silent?: boolean; manageLoading?: boolean } = {}
    ): Promise<'checked_out' | 'not_checked_in' | 'already_checked_out' | 'failed'> => {
        const { silent = false, manageLoading = true } = options
        if (!user?.email) {
            if (!silent) message.error('You must be logged in.')
            return 'failed'
        }

        const isGroup =
            (appointmentRow as any)?._displayType === 'group' &&
            Array.isArray((appointmentRow as any)?._groupMembers)

        const targetMember = member || appointmentRow

        // A Training Academy SME can send several people, each with their own
        // invitation and email; the SME-wide lookup would give them all one.
        let targetEmail = String(memberEmailOf(targetMember, participantEmails))
            .trim()
            .toLowerCase()

        if (!targetEmail) {
            targetEmail = await resolveParticipantEmail(targetMember)
        }

        if (!targetEmail) {
            if (!silent) message.error(`Cannot check out ${targetMember.participantName || 'this SME'} because no email is available.`)
            return 'failed'
        }

        const appointmentIdToUpdate = targetMember.id
        const loadingKey = `${appointmentIdToUpdate}-${targetEmail}`

        if (manageLoading) setCheckoutLoading(loadingKey)

        try {
            // A display row can be an aggregate. Resolve the actual SME
            // appointment in this session before changing attendance.
            const memberSnapshot = await getDocs(fsQuery(
                collection(db, 'appointments'),
                where('appointmentSessionId', '==', appointmentRow.appointmentSessionId)
            ))
            // The row's own invitation first: people from one SME share its smeId.
            const matchingMember = memberSnapshot.docs.find(item => item.id === appointmentIdToUpdate) ||
                memberSnapshot.docs.find(item => {
                    const data = item.data() as any
                    return String(data.smeEmail || '').trim().toLowerCase() === targetEmail ||
                        (!data.attendeeId && String(data.smeId || '').trim() === String(targetMember.participantId || '').trim())
                })

            if (!matchingMember) {
                throw new Error('The SME appointment could not be found for this session.')
            }

            const ref = matchingMember.ref
            const sessionRef = doc(db, 'appointmentSessions', String(appointmentRow.appointmentSessionId))

            const result = await runTransaction(db, async transaction => {
                const [snap, sessionSnap] = await Promise.all([
                    transaction.get(ref),
                    transaction.get(sessionRef)
                ])

                if (!snap.exists()) {
                    throw new Error('Appointment not found.')
                }
                if (!sessionSnap.exists()) {
                    throw new Error('Appointment session not found.')
                }

                const raw = snap.data() as any
                const session = sessionSnap.data() as any
                const nowTs = Timestamp.now()
                if (!isAttendedRecord(raw.attendance)) {
                    return {
                        status: 'not_checked_in',
                        checkedInEmails: [],
                        checkedOutEmails: []
                    }
                }

                if (raw.attendance?.checkedOutAt) {
                    return {
                        status: 'already_checked_out',
                        checkedInEmails: [],
                        checkedOutEmails: []
                    }
                }

                const checkedInCount = Number(session.attendanceSummary?.checkedInCount || 0)
                const checkedOutCount = Number(session.attendanceSummary?.checkedOutCount || 0) + 1
                transaction.update(ref, {
                    attendance: { ...raw.attendance, checkedOutAt: nowTs },
                    updatedAt: nowTs
                })
                transaction.update(sessionRef, {
                    attendanceSummary: {
                        ...session.attendanceSummary,
                        checkedInCount,
                        checkedOutCount
                    },
                    updatedAt: nowTs
                })

                return {
                    status: 'checked_out',
                    checkedInEmails: [],
                    checkedOutEmails: [],
                    checkedInCount,
                    checkedOutCount
                }
            })

            if (result.status === 'not_checked_in') {
                if (!silent) message.warning('This SME has not checked in yet.')
                return 'not_checked_in'
            }

            if (result.status === 'already_checked_out') {
                if (!silent) message.info('This SME has already checked out.')
                return 'already_checked_out'
            }

            const checkedOutAt = Timestamp.now()
            const patchSummary: AttendanceSummary = {
                count: result.checkedInCount,
                checkedOutCount: result.checkedOutCount,
                currentlyPresentCount: Math.max(
                    result.checkedInCount - result.checkedOutCount,
                    0
                ),
                lastCheckOutAt: checkedOutAt
            }

            setAppointments(prev =>
                prev.map(a =>
                    a.id === appointmentIdToUpdate
                        ? {
                            ...a,
                            attendance: { ...(a.attendance || {}), checkedOutAt },
                            attendanceSummary: {
                                ...(a.attendanceSummary || {}),
                                ...patchSummary
                            }
                        }
                        : a
                )
            )

            if (selectedAppt?.id === appointmentIdToUpdate) {
                setSelectedAppt({
                    ...selectedAppt,
                    attendanceSummary: {
                        ...(selectedAppt.attendanceSummary || {}),
                        ...patchSummary
                    }
                })
            }

            if (qrRecord?.id === appointmentIdToUpdate) {
                setQrRecord({
                    ...qrRecord,
                    attendanceSummary: {
                        ...(qrRecord.attendanceSummary || {}),
                        ...patchSummary
                    }
                })
            }

            if (!silent) message.success('SME checked out.')
            return 'checked_out'
        } catch (e: any) {
            console.error(e)
            const errorText = String(e?.message || e?.code || '').toLowerCase()
            if (!silent) {
                message.error(
                    errorText.includes('network') || errorText.includes('unavailable') || errorText.includes('deadline')
                        ? 'Checkout could not reach the server. Check the connection and try again.'
                        : errorText.includes('permission')
                            ? 'Checkout was blocked by your account permissions.'
                            : `Failed to check out ${targetMember.participantName || 'SME'}. Please try again.`
                )
            }
            return 'failed'
        } finally {
            if (manageLoading) setCheckoutLoading(null)
        }
    }

    const getBulkCheckoutEligibility = (appointmentRow: Appt) => {
        const members = Array.isArray((appointmentRow as any)?._groupMembers)
            ? ((appointmentRow as any)._groupMembers as Appt[])
            : []

        const eligibleMembers: Appt[] = []
        let notCheckedInCount = 0
        let alreadyCheckedOutCount = 0
        let missingEmailCount = 0

        members.forEach(member => {
            if (!isGroupMemberCheckedIn(appointmentRow, member, participantEmails)) {
                notCheckedInCount += 1
                return
            }

            if (isGroupMemberCheckedOut(appointmentRow, member, participantEmails)) {
                alreadyCheckedOutCount += 1
                return
            }

            const email = String(memberEmailOf(member, participantEmails)).trim()

            if (!email) {
                missingEmailCount += 1
                return
            }

            eligibleMembers.push(member)
        })

        return {
            eligibleMembers,
            notCheckedInCount,
            alreadyCheckedOutCount,
            missingEmailCount,
            excludedCount: members.length - eligibleMembers.length
        }
    }

    const checkOutAllPresent = async (appointmentRow: Appt) => {
        const { eligibleMembers, missingEmailCount } = getBulkCheckoutEligibility(appointmentRow)

        if (!eligibleMembers.length) {
            message.info(
                missingEmailCount
                    ? 'No SMEs can be checked out. Add the missing email details first.'
                    : 'There are no checked-in SMEs waiting to be checked out.'
            )
            return
        }

        const bulkLoadingKey = `${appointmentRow.id}-bulk`
        setCheckoutLoading(bulkLoadingKey)
        try {
            const results: Array<Awaited<ReturnType<typeof checkOutParticipant>>> = []
            for (const member of eligibleMembers) {
                results.push(await checkOutParticipant(appointmentRow, member, {
                    silent: true,
                    manageLoading: false
                }))
            }

            const completed = results.filter(result => result === 'checked_out').length
            const failed = results.filter(result => result === 'failed').length
            if (completed) {
                message.success(`${completed} SME${completed === 1 ? '' : 's'} checked out successfully.`)
            }
            if (failed) {
                message.warning(`${failed} checkout${failed === 1 ? '' : 's'} could not be completed. Check the SME email details and connection, then try again.`)
            }
        } finally {
            setCheckoutLoading(null)
        }
    }

    // The meeting is over: its coverage is recorded (held or not held) or still due.
    // Read from the same status the list shows, so the two never disagree.
    const isApptDone = (a: Appt) => {
        if (String(a.userConfirmation || '').toLowerCase() === 'declined') return false
        return ['completed', 'not_held', 'awaiting_coverage'].includes(derivedStatus(a))
    }

    const derivedStatus = (
        a: Appt
    ): 'scheduled' | 'in_progress' | 'awaiting_coverage' | 'completed' | 'not_held' | 'cancelled' | 'postponed' => {
        if (a.status === 'cancelled') return 'cancelled'
        if (a.status === 'postponed') return 'postponed'
        if (a.sessionCoverage?.latest) return a.sessionCoverage.latest.held === false ? 'not_held' : 'completed'

        if (hasEnded(a)) return 'awaiting_coverage'
        if (a.status === 'completed') return 'completed'

        const started = hasStarted(a)
        const activeQr = isQrSessionActive(a)

        if (a.status === 'in_progress' || activeQr || started) {
            return 'in_progress'
        }

        return 'scheduled'
    }


    const displayStatus = (a: Appt) => {
        if (String(a.userConfirmation || '').toLowerCase() === 'declined') {
            return { label: 'SME DECLINED', color: 'red' as const, icon: <StopOutlined /> }
        }
        const status = derivedStatus(a)

        if (status === 'cancelled') {
            return { label: 'CANCELLED', color: 'red' as const, icon: <StopOutlined /> }
        }
        if (status === 'postponed') {
            return { label: 'POSTPONED', color: 'orange' as const, icon: <ClockCircleOutlined /> }
        }
        if (status === 'completed') {
            return { label: 'COMPLETED', color: 'green' as const, icon: <CheckCircleOutlined /> }
        }
        if (status === 'not_held') {
            return { label: 'NOT HELD', color: 'red' as const, icon: <StopOutlined /> }
        }
        if (status === 'awaiting_coverage') {
            return { label: 'AWAITING COVERAGE', color: 'gold' as const, icon: <FileDoneOutlined /> }
        }
        if (status === 'in_progress') {
            return { label: 'IN PROGRESS', color: 'processing' as const, icon: <ClockCircleOutlined /> }
        }

        return { label: 'SCHEDULED', color: 'blue' as const, icon: <CalendarOutlined /> }
    }


    const isGroupMemberCheckedIn = (
        groupAppt: Appt | null,
        member: Appt,
        participantEmails: Record<string, string>
    ) => {
        // Canonical v5 check-in is stored on each invitation. Do not rely on
        // an email list here: some valid SME invitations are linked by ID and
        // have no copied email address.
        if (isAttendedRecord((member as any)?.attendance)) {
            return true
        }

        const memberKey = memberKeyOf(member)
        if (memberKey && ((groupAppt as any)?.attendanceSummary?.checkedInMemberKeys || []).includes(memberKey)) {
            return true
        }

        // email fallback until Phase 4 (docs/sme-identity-migration-plan.md)
        const checkedInEmails = new Set(
            (((groupAppt as any)?.attendanceSummary?.checkedInEmails as string[]) || [])
                .map(email => String(email || '').trim().toLowerCase())
                .filter(Boolean)
        )

        const memberEmail = String(memberEmailOf(member, participantEmails))
            .trim()
            .toLowerCase()

        // No email to match: their own attendance (above) is the only evidence. The
        // session-wide count would mark them present whenever anyone checked in.
        if (!memberEmail) return false

        return checkedInEmails.has(memberEmail)
    }

    const getCheckedInEmails = (a?: Appt | null) =>
        Array.from(
            new Set(
                [
                    ...(((a as any)?.attendance?.summary?.checkedInEmails as string[]) || []),
                    ...(((a as any)?.attendanceSummary?.checkedInEmails as string[]) || [])
                ]
                    .map(email => String(email || '').trim().toLowerCase())
                    .filter(Boolean)
            )
        )

    const getCheckedOutEmails = (a?: Appt | null) =>
        Array.from(
            new Set(
                [
                    ...(((a as any)?.attendance?.summary?.checkedOutEmails as string[]) || []),
                    ...(((a as any)?.attendanceSummary?.checkedOutEmails as string[]) || [])
                ]
                    .map(email => String(email || '').trim().toLowerCase())
                    .filter(Boolean)
            )
        )

    const isGroupMemberCheckedOut = (
        groupAppt: Appt | null,
        member: Appt,
        participantEmails: Record<string, string>
    ) => {
        if ((member as any)?.attendance?.checkedOutAt) return true

        const memberKey = memberKeyOf(member)
        if (memberKey && ((groupAppt as any)?.attendanceSummary?.checkedOutMemberKeys || []).includes(memberKey)) {
            return true
        }

        // email fallback until Phase 4 (docs/sme-identity-migration-plan.md)
        const checkedOutEmails = new Set(getCheckedOutEmails(groupAppt))

        const memberEmail = String(memberEmailOf(member, participantEmails))
            .trim()
            .toLowerCase()

        if (!memberEmail) return false

        return checkedOutEmails.has(memberEmail)
    }

    const getAttendanceCounts = (appt: Appt | null) => {
        if (!appt) {
            return {
                confirmed: 0,
                total: 0,
                checkedIn: 0,
                checkedOut: 0,
                currentlyPresent: 0
            }
        }

        const isGroup =
            (appt as any)?._displayType === 'group' &&
            Array.isArray((appt as any)?._groupMembers)

        const members = isGroup ? ((appt as any)._groupMembers as Appt[]) : [appt]

        const confirmed = members.filter(m => m.userConfirmation === 'confirmed').length

        const checkedInEmails = getCheckedInEmails(appt)
        const checkedOutEmails = getCheckedOutEmails(appt)

        const checkedIn = isGroup
            ? members.filter(m => isGroupMemberCheckedIn(appt, m, participantEmails)).length
            : checkedInEmails.length > 0 || Number(appt.attendanceSummary?.count || 0) > 0
                ? 1
                : 0

        const checkedOut = isGroup
            ? members.filter(m => isGroupMemberCheckedOut(appt, m, participantEmails)).length
            : checkedOutEmails.length > 0
                ? 1
                : 0

        return {
            confirmed,
            total: members.length,
            checkedIn,
            checkedOut,
            currentlyPresent: Math.max(checkedIn - checkedOut, 0)
        }
    }

    /**
     * Evidence that this meeting actually ran, tied to its current date and time.
     *
     * Counts come from getAttendanceCounts, which resolves a group by asking
     * whether each *member* is checked in. Summing the per-member
     * attendanceSummary instead is wrong: every member of a group carries the
     * same merged summary, so a 29-SME meeting with 12 check-ins reported 348.
     */
    const attendanceEvidence = (a?: Appt | null) => {
        if (!a) return { checkedIn: 0, checkedOut: 0, total: 0, hasCoverage: false, has: false }

        const counts = getAttendanceCounts(a)

        const rows: Appt[] = Array.isArray((a as any)?._groupMembers) && (a as any)._groupMembers.length
            ? (a as any)._groupMembers
            : [a]
        const hasCoverage = rows.some(row => Boolean(row.sessionCoverage?.latest))

        return {
            checkedIn: counts.checkedIn,
            checkedOut: counts.checkedOut,
            total: counts.total,
            hasCoverage,
            has: counts.checkedIn > 0 || counts.checkedOut > 0 || hasCoverage
        }
    }

    /**
     * A meeting stops being movable once it has left evidence behind.
     *
     * Moving it rewrites date and time and clears attendanceSession, which would
     * orphan the check-ins recorded against the original slot — the record would
     * then claim people attended a session on a day it never ran. Such a meeting
     * is closed through Meeting Coverage instead.
     */
    const canReschedule = (a?: Appt | null) => {
        if (!a) return false
        if (isCoverageOnly(a)) return false
        return !attendanceEvidence(a).has
    }

    const rescheduleBlockReason = (a?: Appt | null) => {
        if (!a) return ''
        if (isCoverageOnly(a)) {
            return 'This meeting is outside the 48-hour correction window. Close it through Meeting Coverage.'
        }

        const evidence = attendanceEvidence(a)

        if (evidence.checkedIn > 0) {
            const who = evidence.total
                ? `${evidence.checkedIn} of ${evidence.total} attendees`
                : `${evidence.checkedIn} attendee${evidence.checkedIn === 1 ? '' : 's'}`
            return `${who} already checked in against this date and time. Record the outcome through Meeting Coverage rather than moving it.`
        }

        if (evidence.hasCoverage) {
            return 'Coverage has already been recorded for this meeting, so it cannot be moved. Update the coverage record instead.'
        }

        if (evidence.has) {
            return 'This meeting already has attendance recorded against its current date and time. Record the outcome through Meeting Coverage rather than moving it.'
        }

        return ''
    }

    const isMemberCheckedIn = (appt: Appt | null, member: Appt) => {
        if (!appt) return false

        const isGroup =
            (appt as any)?._displayType === 'group' &&
            Array.isArray((appt as any)?._groupMembers)

        if (isGroup) return isGroupMemberCheckedIn(appt, member, participantEmails)

        return getAttendanceCounts(appt).checkedIn > 0
    }

    // In-person and online sessions with a QR check-in already prove the
    // meeting happened and who attended, so the facilitator shouldn't be
    // asked to re-confirm it manually. Telephonic sessions have no QR
    // signal, so they keep the manual held/attendance fields.
    const getCoverageAttendanceMode = (appt: Appt | null): 'qr' | 'manual' => {
        const delivery = String(appt?.deliveryMethod || '').trim().toLowerCase()
        if (delivery.startsWith('telephon')) return 'manual'
        return getAttendanceCounts(appt).checkedIn > 0 ? 'qr' : 'manual'
    }

    const getSmeAttendanceOutcome = (appt: Appt | null): SmeAttendanceOutcome => {
        if (!appt) return 'unverified'

        const latest = appt.sessionCoverage?.latest
        if (latest?.smeAttendance) return latest.smeAttendance
        if (getAttendanceCounts(appt).checkedIn > 0) return 'attended'

        return 'unverified'
    }

    const smeAttendanceLabel = (outcome: SmeAttendanceOutcome) => {
        if (outcome === 'attended') return 'Attended'
        if (outcome === 'partially_attended') return 'Partially attended'
        if (outcome === 'no_show') return 'No-show'
        return 'Unverified'
    }

    const getMemberAttendanceOutcome = (appt: Appt, member: Appt): SmeAttendanceOutcome => {
        const recorded = findRecordedAttendance(appt.sessionCoverage?.latest?.attendanceByParticipant, member)?.outcome
        if (recorded) return recorded
        if ((appt as any)?._displayType === 'group') {
            return isGroupMemberCheckedIn(appt, member, participantEmails) ? 'attended' : 'unverified'
        }
        const invitationAttendance = String((member as any)?.attendance?.status || '').toLowerCase()
        if (['attended', 'checked-in', 'checked-out'].includes(invitationAttendance)) return 'attended'
        if (['absent', 'no-show', 'no_show'].includes(invitationAttendance)) return 'no_show'
        return getSmeAttendanceOutcome(appt)
    }

    const memberStatus = (appt: Appt, member: Appt) => appointmentMemberStatus(
        member.userConfirmation,
        getMemberAttendanceOutcome(appt, member),
        typeof appt.sessionCoverage?.latest?.held === 'boolean'
            ? appt.sessionCoverage.latest.held
            : null,
        // Once it has ended there is nothing left to wait for.
        hasEnded(appt)
    )

    const memberRsvpTag = (appt: Appt, member: Appt, includeOutcome = false) => {
        const status = memberStatus(appt, member)
        return (
            <Space wrap size={4}>
                <Tag color={status.rsvp.color}>{status.rsvp.label}</Tag>
                {includeOutcome && status.attendanceRecorded ? (
                    <Tag color={status.attendance.color}>{status.attendance.label}</Tag>
                ) : null}
            </Space>
        )
    }

    const memberAttendanceTag = (appt: Appt, member: Appt) => {
        const attendance = memberStatus(appt, member).attendance
        return <Tag color={attendance.color}>{attendance.label}</Tag>
    }

    const meetingOutcomeLabel = (appt: Appt | null) => {
        const latest = appt?.sessionCoverage?.latest
        if (!latest) return 'Not recorded'
        return latest.held ? 'Held' : 'Not held'
    }

    const buildAppointmentScopedAssignedQueries = ({
        assignedCol,
        activeProgramId,
        uid,
        email,
        coordinatorDocId
    }: {
        assignedCol: ReturnType<typeof collection>
        activeProgramId: string
        uid: string
        email: string
        coordinatorDocId: string | null
    }) => {
        const querySets: QueryConstraint[][] = []

        const pushSet = (constraints: QueryConstraint[]) => {
            querySets.push([
                ...constraints,
                where('programId', '==', activeProgramId)
            ])
        }

        pushSet([where('assigneeId', '==', uid)])

        if (email) {
            pushSet([where('assigneeEmail', '==', email)])
        }

        if (coordinatorDocId) {
            pushSet([where('assigneeId', '==', coordinatorDocId)])
        }

        return querySets.map(constraints => fsQuery(assignedCol, ...constraints))
    }

    const enrichAppointmentAssignmentDates = async (
        items: Appt[],
        knownAssignments?: Map<string, any>
    ): Promise<Appt[]> => {
        const byId = knownAssignments || new Map<string, any>()
        if (!knownAssignments) {
            const ids = [...new Set(items.map(item => item.assignedInterventionId).filter(Boolean))]
            for (let index = 0; index < ids.length; index += 10) {
                try {
                    const snapshot = await getDocs(fsQuery(
                        collection(db, 'assignedInterventions'),
                        where(documentId(), 'in', ids.slice(index, index + 10))
                    ))
                    snapshot.forEach(item => byId.set(item.id, item.data()))
                } catch (error) {
                    console.warn('Could not read linked assignment dates', error)
                }
            }
        }
        return items.map(item => ({
            ...item,
            assignmentAssignedAt: assignmentDate(byId.get(item.assignedInterventionId || '') || {})
        }))
    }

    const enrichAppointmentsWithBranches = async (items: Appt[]): Promise<Appt[]> => {
        if (!items.length) return items

        try {
            const [programsSnap, branchesSnap] = await Promise.all([
                getDocs(collection(db, 'programs')),
                getDocs(collection(db, 'branches'))
            ])

            const programsById = new Map<string, any>()
            const branchNamesById = new Map<string, string>()

            programsSnap.forEach(programDoc => {
                programsById.set(programDoc.id, programDoc.data() as any)
            })

            branchesSnap.forEach(branchDoc => {
                const data = branchDoc.data() as any
                const name = String(data.name || data.branchName || data.title || '').trim()
                if (name) branchNamesById.set(branchDoc.id, name)
            })

            return items.map(item => {
                const program = item.programId ? programsById.get(item.programId) : null
                const resolvedBranchId = String(
                    item.branchId ||
                    program?.branchId ||
                    program?.assignedBranch?.id ||
                    ''
                ).trim()

                const resolvedBranchName =
                    String(item.branchName || '').trim() ||
                    (resolvedBranchId ? branchNamesById.get(resolvedBranchId) : '') ||
                    String(program?.assignedBranch?.name || '').trim()
                const resolvedProgramName = String(
                    item.programName ||
                    program?.name ||
                    program?.programName ||
                    program?.title ||
                    ''
                ).trim()

                return {
                    ...item,
                    programName: resolvedProgramName || item.programName,
                    branchId: resolvedBranchId || item.branchId,
                    branchName: resolvedBranchName || item.branchName
                }
            })
        } catch (error) {
            console.warn('Failed to enrich appointments with branches', error)
            return items
        }
    }

    const loadAppointments = async (
        resolvedCoordinatorId?: string | null,
        resolvedDepartmentScope?: {
            allowedDeptIds: string[]
            parentView: boolean
            ownDeptIds?: string[]
        },
        resolvedAssigneeIds?: string[]
    ) => {
        const requestId = ++appointmentsRequestIdRef.current
        if (!user) {
            if (requestId === appointmentsRequestIdRef.current) setAppointments([])
            return
        }

        setAppointmentsLoading(true)
        try {
            if (isOperationsView) {
                const scopedDepartmentIds = resolvedDepartmentScope?.allowedDeptIds ?? allowedDepartmentIds
                const visibleDepartmentIds =
                    selectedDepartmentScope === 'all'
                        ? scopedDepartmentIds
                        : scopedDepartmentIds.includes(selectedDepartmentScope)
                            ? [selectedDepartmentScope]
                            : []

                if (!visibleDepartmentIds.length || (!activeProgramId && !isAllPrograms)) {
                    if (requestId === appointmentsRequestIdRef.current) setAppointments([])
                    return
                }

                const appointmentConstraints: QueryConstraint[] = []

                if (activeProgramId) {
                    appointmentConstraints.push(where('programId', '==', activeProgramId))
                }

                const assignmentConstraints: QueryConstraint[] = []
                if (activeProgramId) assignmentConstraints.push(where('programId', '==', activeProgramId))

                const [appointmentsSnap, assignmentsSnap] = await Promise.all([
                    getDocs(fsQuery(collection(db, 'appointments'), ...appointmentConstraints)),
                    getDocs(fsQuery(collection(db, 'assignedInterventions'), ...assignmentConstraints))
                ])

                const assignmentDepartmentById = new Map<string, string>()
                assignmentsSnap.forEach(assignmentDoc => {
                    const assignment = assignmentDoc.data() as any
                    const departmentId = String(assignment.departmentId || '').trim()
                    if (departmentId) assignmentDepartmentById.set(assignmentDoc.id, departmentId)
                })

                const canonicalRows = await hydrateAppointmentViews(
                    appointmentsSnap.docs.map(d => ({ id: d.id, data: d.data() as any }))
                )
                const visibleDepartmentSet = new Set(visibleDepartmentIds)
                const items = canonicalRows
                    .map(row => {
                        const assignmentDepartmentId = row.assignedInterventionId
                            ? assignmentDepartmentById.get(String(row.assignedInterventionId))
                            : ''
                        const resolvedDepartmentId = String(assignmentDepartmentId || row.departmentId || '').trim()

                        return {
                            ...row,
                            departmentId: resolvedDepartmentId || row.departmentId
                        }
                    })
                    .filter(row => visibleDepartmentSet.has(String(row.departmentId || '').trim()))

                const datedItems = await enrichAppointmentAssignmentDates(
                    items,
                    new Map(assignmentsSnap.docs.map(item => [item.id, item.data()]))
                )
                const enrichedItems = await enrichAppointmentsWithBranches(datedItems)
                if (requestId === appointmentsRequestIdRef.current) setAppointments(enrichedItems)
                return
            }

            const effectiveCoordinatorIds = Array.from(
                new Set(
                    [
                        ...(resolvedAssigneeIds || coordinatorAssigneeIds),
                        resolvedCoordinatorId ?? coordinatorDocId,
                        user.uid,
                        user.id,
                        user.assigneeId,
                        user.coordinatorId,
                        user.coordinatorDocId
                    ]
                        .map(value => String(value || '').trim())
                        .filter(Boolean)
                )
            )
            if (!effectiveCoordinatorIds.length || (!activeProgramId && !isAllPrograms)) {
                if (requestId === appointmentsRequestIdRef.current) setAppointments([])
                return
            }

            const snapshots = await Promise.all(
                effectiveCoordinatorIds.map(id => {
                    const appointmentConstraints: QueryConstraint[] = [
                        where('assigneeId', '==', id)
                    ]
                    if (activeProgramId) {
                        appointmentConstraints.push(where('programId', '==', activeProgramId))
                    }
                    return getDocs(
                        fsQuery(collection(db, 'appointments'), ...appointmentConstraints)
                    )
                })
            )
            const canonicalById = new Map<string, any>()
            snapshots.forEach(snapshot => {
                snapshot.docs.forEach(d => {
                    canonicalById.set(d.id, { id: d.id, data: d.data() as any })
                })
            })
            const items = await hydrateAppointmentViews(Array.from(canonicalById.values())) as Appt[]
            const enrichedItems = await enrichAppointmentsWithBranches(await enrichAppointmentAssignmentDates(items))
            if (requestId === appointmentsRequestIdRef.current) setAppointments(enrichedItems)
        } catch (e) {
            console.error(e)
            message.error('Failed to load appointments.')
        } finally {
            if (requestId === appointmentsRequestIdRef.current) setAppointmentsLoading(false)
        }
    }

    const loadAssignedInterventions = async (
        resolvedCoordinatorId?: string | null,
        resolvedDepartmentScope?: {
            allowedDeptIds: string[]
            parentView: boolean
            ownDeptIds?: string[]
        }
    ) => {
        const requestId = ++assignedRequestIdRef.current
        if (!user) {
            if (requestId === assignedRequestIdRef.current) setAssignedInterventions([])
            return
        }

        setAssignedLoading(true)
        try {
            const uid = user.uid
            const email = String(user.email || '').trim().toLowerCase()
            const effectiveCoordinatorId = resolvedCoordinatorId ?? coordinatorDocId
            const assignedCol = collection(db, 'assignedInterventions')

            if (isOperationsView) {
                const scopedDepartmentIds = resolvedDepartmentScope?.allowedDeptIds ?? allowedDepartmentIds
                // Calendar mode schedules only for the user's own departments,
                // whichever department the calendar is filtered to.
                const visibleDepartmentIds = calendarMode
                    ? (resolvedDepartmentScope?.ownDeptIds ?? ownDepartmentIds)
                    : selectedDepartmentScope === 'all'
                        ? scopedDepartmentIds
                        : scopedDepartmentIds.includes(selectedDepartmentScope)
                            ? [selectedDepartmentScope]
                            : []

                                if (!activeProgramId || !visibleDepartmentIds.length) {
                    if (requestId === assignedRequestIdRef.current) setAssignedInterventions([])
                    return
                }

                const [assignmentsSnap, applicationsSnap, diagnosticPlansSnap] = await Promise.all([
                    getDocs(fsQuery(assignedCol, where('programId', '==', activeProgramId))),
                    getDocs(fsQuery(collection(db, 'applications'), where('programId', '==', activeProgramId))),
                    getDocs(fsQuery(collection(db, 'diagnosticPlans'), where('programId', '==', activeProgramId)))
                ])

                // Keep the appointments picker aligned with the operations
                // assignment population: the SME must have an accepted
                // application and a Diagnostic Plan in the active programme.
                // The assigned-intervention intersection below also ensures
                // that every selectable SME has something that can actually
                // be scheduled.
                const acceptedParticipantIds = new Set(
                    applicationsSnap.docs
                        .map(applicationDoc => applicationDoc.data() as any)
                        .filter(application => norm(application?.applicationStatus) === 'accepted')
                        // Exited SMEs (smePopulationLogic.ts) are not offered for new sessions.
                        .filter(isCurrentSme)
                        .map(application => String(application?.participantId || '').trim())
                        .filter(Boolean)
                )
                const participantIdsWithDiagnosticPlans = new Set(
                    diagnosticPlansSnap.docs
                        .map(planDoc => String((planDoc.data() as any)?.participantId || '').trim())
                        .filter(Boolean)
                )
                const visibleDepartmentSet = new Set(visibleDepartmentIds)
                const rows = assignmentsSnap.docs
                    .map(d => ({ id: d.id, ...(d.data() as any) }))
                    .filter(row => visibleDepartmentSet.has(String(row.departmentId || '').trim()))
                    .filter(row => {
                        const participantId = String(row.participantId || row.beneficiaryId || '').trim()
                        return (
                            acceptedParticipantIds.has(participantId) &&
                            participantIdsWithDiagnosticPlans.has(participantId)
                        )
                    })
                    .filter(isSchedulableAssigned)

                if (requestId === assignedRequestIdRef.current) setAssignedInterventions(rows)
                return
            }

            if (!uid || !activeProgramId) {
                if (requestId === assignedRequestIdRef.current) setAssignedInterventions([])
                return
            }

            const queryRefs = buildAppointmentScopedAssignedQueries({
                assignedCol,
                activeProgramId,
                uid,
                email,
                coordinatorDocId: effectiveCoordinatorId
            })

            const queryResults = await Promise.all(
                queryRefs.map(async qRef => {
                    try {
                        const snap = await getDocs(qRef)
                        return snap.docs.map(d => toAssignedInterventionView(d.id, d.data() as any))
                    } catch (err) {
                        console.warn('assignedInterventions query failed', err)
                        return []
                    }
                })
            )
            const raw = queryResults.flat()

            const byId: Record<string, any> = {}
            raw.forEach(row => {
                byId[row.id] = row
            })

            // Distinct allocation IDs can share a template and cycle. Keep
            // each one, preserving ownership and open lifecycle checks.
            const ownedRows = Object.values(byId)
                .filter(row =>
                    belongsToCurrentUser({
                        row,
                        uid,
                        email,
                        coordinatorDocId: effectiveCoordinatorId
                    })
                )
                .filter(row => isSchedulableAssigned(row))
            const rows = distinctAppointmentAssignments([
                ...ownedRows.filter(row => !isGroupedIntervention(row)),
                ...dedupeAssignedInterventionViews(ownedRows.filter(isGroupedIntervention))
            ])

            if (requestId === assignedRequestIdRef.current) setAssignedInterventions(rows)
        } catch (e) {
            console.error(e)
            message.error('Failed to load assigned interventions.')
        } finally {
            if (requestId === assignedRequestIdRef.current) setAssignedLoading(false)
        }
    }

    const closeCreateModal = () => {
        setModalOpen(false)
        setCreateStep(0)
        setAppointmentDetailsDraft({})
        setScheduleMode('individual')
        setPickedParticipantId(undefined)
        setPickedGroupKey(undefined)
        form.resetFields()
    }

    const closeEditModal = () => {
        setEditModalOpen(false)
        editForm.resetFields()
    }

    const closeCoverageModal = () => {
        setCoverageModalOpen(false)
        setCoverageRecord(null)
        setCoverageViewMode('edit')
        setCoverageAttendancePage(1)
        setCoverageTargetMode('single')
        coverageForm.resetFields()
    }

    const closeFoodMenuModal = () => {
        setFoodMenuModalOpen(false)
        setFoodMenuRecord(null)
        setFoodMenuTab('setup')
        foodMenuForm.resetFields()
    }

    const getFoodMenuTargetRows = (source: Appt) => {
        const members = Array.isArray((source as any)?._groupMembers)
            ? ((source as any)._groupMembers as Appt[])
            : [source]

        const targetIds = Array.from(new Set(members.map(row => row.id).filter(Boolean)))
        return appointments.filter(row => targetIds.includes(row.id))
    }

    /**
     * A row only counts as a food selection once an SME has actually picked
     * something.
     *
     * Placeholder rows carrying a default category but no item were being
     * rendered as real choices, and the empty-name fallback labelled them
     * "Selected item" — which reads like a menu item of that name rather than
     * an SME who has not chosen yet.
     */
    const isRealFoodSelection = (selection?: FoodSelection | null) =>
        Boolean(
            String(selection?.itemId || '').trim() ||
            String(selection?.menuItemId || '').trim() ||
            String(selection?.itemName || '').trim()
        )

    const getFoodSelectionsForRecord = (source?: Appt | null): FoodSelection[] => {
        if (!source) return []

        const menuItems = Array.isArray(source.foodMenu) ? source.foodMenu : []
        const candidates: Array<{ selection: FoodSelection; owner: Appt }> = [
            ...(Array.isArray(source.foodSelections)
                ? source.foodSelections.map(selection => ({ selection, owner: source }))
                : []),
            ...(Array.isArray((source as any)?._groupMembers)
                ? ((source as any)._groupMembers as Appt[]).flatMap(member =>
                    Array.isArray(member.foodSelections)
                        ? member.foodSelections.map(selection => ({ selection, owner: member }))
                        : []
                )
                : [])
        ]

        const combined = candidates.flatMap(({ selection, owner }) => {
            if (!isRealFoodSelection(selection)) return []

            const itemId = String(selection.itemId || selection.menuItemId || '').trim()
            const menuItem = menuItems.find(item => item.id === itemId)

            return [{
                ...selection,
                participantId: selection.participantId || owner.participantId,
                participantName: selection.participantName || owner.participantName,
                participantEmail: selection.participantEmail || owner.participantEmail,
                itemId,
                itemName: selection.itemName || menuItem?.name || '',
                category: selection.category || selection.itemCategory || menuItem?.category,
                itemCategory: selection.itemCategory || selection.category || menuItem?.category
            }]
        })
        const seen = new Set<string>()

        return combined.filter(selection => {
            const key = [
                selection.participantId || '',
                selection.itemId || selection.menuItemId || ''
            ].join('|')

            if (seen.has(key)) return false
            seen.add(key)
            return true
        })
    }

    const getFoodSelectionCountForItem = (source: Appt, item: FoodMenuItem) => {
        const itemId = String(item.id || '').trim()
        const itemName = String(item.name || '').trim().toLowerCase()
        const itemCategory = String(item.category || '').trim().toLowerCase()

        return getFoodSelectionsForRecord(source).filter(selection => {
            const selectedItemId = String(selection.itemId || selection.menuItemId || '').trim()
            if (itemId && selectedItemId) return selectedItemId === itemId

            return (
                String(selection.itemName || '').trim().toLowerCase() === itemName &&
                String(selection.category || selection.itemCategory || '').trim().toLowerCase() === itemCategory
            )
        }).reduce((total, selection) => total + (Number(selection.quantity) || 1), 0)
    }

    const canManageFoodMenu = (appt?: Appt | null) => {
        if (!appt) return false
        if (appt.deliveryMethod !== 'in_person') return false
        const status = derivedStatus(appt)
        return !hasEnded(appt) && status !== 'completed' && status !== 'cancelled' && status !== 'awaiting_coverage'
    }

    const canViewFoodMenu = (appt?: Appt | null) => {
        return canManageFoodMenu(appt)
    }

    const openFoodMenu = (appt: Appt) => {
        const canManage = canManageFoodMenu(appt)
        const menu = normalizeFoodMenuItems(appt.foodMenu || [])

        if (!canManage) {
            message.info('Food menu changes are only available before the appointment is completed.')
            return
        }

        setFoodMenuRecord(appt)
        setFoodMenuTab('setup')
        foodMenuForm.setFieldsValue({
            foodMenuEnabled: appt.foodMenuEnabled === true || menu.length > 0,
            foodMenu: menu.length
                ? menu
                : [
                    {
                        id: makeFoodMenuItemId(),
                        name: '',
                        category: 'meal',
                        description: '',
                        dietaryNote: '',
                        quantityAvailable: null
                    }
                ]
        })
        setFoodMenuModalOpen(true)
    }

    const saveFoodMenu = async (values: any) => {
        if (!foodMenuRecord) return

        const enabled = values.foodMenuEnabled !== false
        const menu = normalizeFoodMenuItems(values.foodMenu)

        if (enabled && !menu.length) {
            message.warning('Add at least one menu item or disable SME food selection.')
            return
        }

        const appointmentSessionId = String((foodMenuRecord as any).appointmentSessionId || '').trim()
        if (!appointmentSessionId) {
            message.warning('This appointment is not linked to a session.')
            return
        }

        setSavingFoodMenu(true)
        try {
            const patch = {
                foodMenu: enabled ? menu : [],
                updatedAt: Timestamp.now()
            }

            await updateDoc(doc(db, 'appointmentSessions', appointmentSessionId), patch)

            setAppointments(prev =>
                prev.map(row =>
                    String((row as any).appointmentSessionId || '') === appointmentSessionId
                        ? {
                            ...row,
                            foodMenuEnabled: patch.foodMenu.length > 0,
                            foodMenu: patch.foodMenu
                        }
                        : row
                )
            )

            if (selectedAppt && String((selectedAppt as any).appointmentSessionId || '') === appointmentSessionId) {
                setSelectedAppt({
                    ...selectedAppt,
                    foodMenuEnabled: patch.foodMenu.length > 0,
                    foodMenu: patch.foodMenu
                })
            }

            message.success(
                'Food menu saved for this session.'
            )
            closeFoodMenuModal()
        } catch (e) {
            console.error(e)
            message.error('Failed to save food menu.')
        } finally {
            setSavingFoodMenu(false)
        }
    }

    const normalizePointList = (value: any): string[] => {
        const values = Array.isArray(value) ? value : [value]
        return Array.from(
            new Set(
                values
                    .map(item => String(item || '').trim())
                    .filter(Boolean)
            )
        )
    }

    // "Draft from my notes" fills the form; the facilitator still checks and saves it.
    const applyCoverageDraft = (draft: CoverageDraft) => {
        if (!coverageRecord) return
        const patch: Record<string, unknown> = {}
        if (draft.held && getCoverageAttendanceMode(coverageRecord) === 'manual') patch.held = draft.held
        if (draft.held === 'no') {
            if (draft.notHeldReason) patch.notHeldReasonCategory = draft.notHeldReason
            if (draft.reasonNotHeld) patch.reasonNotHeld = draft.reasonNotHeld
        }
        if (draft.smeAttendance) patch.smeAttendance = draft.smeAttendance
        if (draft.summary) {
            patch.notes = draft.summary
            patch.usePlannedCoverage = false
        }
        if (isTrainingAcademyCoverage && draft.topics.length) patch.coveredPoints = draft.topics
        if (draft.actions.length) patch.actionsText = draft.actions.join('\n')
        if (draft.nextFocus) patch.nextFocus = draft.nextFocus
        coverageForm.setFieldsValue(patch)
    }

    const openCoverage = (appt: Appt) => {
        setCoverageRecord(appt)
        setCoverageAttendancePage(1)
        const latest = (appt as any)?.sessionCoverage?.latest as SessionCoverageEntry | undefined
        setCoveragePhotoFiles([])
        coveragePhotoFilesRef.current = []
        setExistingCoveragePhotoUrls(latest?.photos || [])
        const attendanceMode = getCoverageAttendanceMode(appt)
        setCoverageViewMode(latest ? 'summary' : 'edit')
        const heldDefault: MeetingHeld = attendanceMode === 'qr' ? 'yes' : latest?.held === false ? 'no' : 'yes'

        const groupMembers = Array.isArray((appt as any)?._groupMembers)
            ? ((appt as any)._groupMembers as Appt[])
            : []
        const participantAttendance = groupMembers.reduce<Record<string, IndividualSmeAttendanceOutcome>>((result, member) => {
            const savedOutcome = findRecordedAttendance(latest?.attendanceByParticipant, member)?.outcome
            if (savedOutcome && savedOutcome !== 'unverified') {
                result[member.id] = savedOutcome
            } else if (isGroupMemberCheckedIn(appt, member, participantEmails)) {
                result[member.id] = 'attended'
            } else if (attendanceMode === 'qr') {
                // With QR check-in running, anyone who didn't scan starts as a
                // no-show; the facilitator can correct it in the form.
                result[member.id] = 'no_show'
            }
            return result
        }, {})
        const linkedAssignment = assignedInterventions.find(
            assignment =>
                String(assignment?.id || '') === String(appt.assignedInterventionId || '')
        )
        coverageForm.setFieldsValue({
            held: latest ? (latest.held ? 'yes' : 'no') : heldDefault,
            smeAttendance:
                latest?.smeAttendance && latest.smeAttendance !== 'unverified'
                    ? latest.smeAttendance
                    : attendanceMode === 'qr'
                        ? 'attended'
                        : undefined,
            participantAttendance,
            title: latest?.title || appt.sessionTitle || appt.interventionTitle || '',
            coveredPoints: latest?.coveredPoints || [],
            notHeldReasonCategory: latest?.notHeldReasonCategory || undefined,
            reasonNotHeld: latest?.reasonNotHeld || '',
            notes: latest?.notes || latest?.coveredPoints?.join('; ') || '',
            actionsText: (latest?.actions || []).join('\n'),
            nextFocus: latest?.nextFocus || '',
            usePlannedCoverage: false
        })

        if (!latest) coverageForm.setFieldsValue({ held: heldDefault })
        setCoverageModalOpen(true)
    }

    const resolveLinkedAssignments = async (appointmentRows: Appt[]) => {
        const directIds = Array.from(new Set(
            appointmentRows
                .map(row => String(row.assignedInterventionId || '').trim())
                .filter(Boolean)
        ))
        const directSnapshots = directIds.length
            ? await withAppointmentSaveTimeout(
                Promise.all(directIds.map(id => getDoc(doc(db, 'assignedInterventions', id)))),
                'Checking linked interventions'
            )
            : []
        const directAssignmentsById = new Map(
            directSnapshots
                .filter(snapshot => snapshot.exists())
                .map(snapshot => [snapshot.id, { id: snapshot.id, ...(snapshot.data() as any) }])
        )
        const candidatesByParticipant = new Map<string, any[]>()
        const queriedParticipantIds = new Set<string>()

        assignedInterventions.forEach(assignment => {
            const participantId = String(assignment?.participantId || assignment?.beneficiaryId || '').trim()
            if (!participantId) return
            const current = candidatesByParticipant.get(participantId) || []
            current.push(assignment)
            candidatesByParticipant.set(participantId, current)
        })

        const fetchParticipantCandidates = async (participantId: string) => {
            if (queriedParticipantIds.has(participantId)) {
                return candidatesByParticipant.get(participantId) || []
            }

            const snapshot = await withAppointmentSaveTimeout(
                getDocs(fsQuery(
                    collection(db, 'assignedInterventions'),
                    where('participantId', '==', participantId)
                )),
                'Finding the current linked intervention'
            )
            queriedParticipantIds.add(participantId)
            const candidatesById = new Map<string, any>()
                ; (candidatesByParticipant.get(participantId) || []).forEach(candidate => {
                    candidatesById.set(String(candidate.id || ''), candidate)
                })
            snapshot.docs.forEach(item => {
                candidatesById.set(item.id, { id: item.id, ...(item.data() as any) })
            })
            const candidates = Array.from(candidatesById.values())
            candidatesByParticipant.set(participantId, candidates)
            return candidates
        }

        const linkedByAppointmentId = new Map<string, string>()
        const repairedAppointmentIds: string[] = []
        const orphanAppointmentIds: string[] = []

        for (const appointment of appointmentRows) {
            const appointmentId = String(appointment.id || '').trim()
            const directId = String(appointment.assignedInterventionId || '').trim()

            // Training sessions are booked against a training's plan, not an
            // assigned intervention: there is nothing to link or progress.
            if (isTrainingInterventionId(appointment.interventionId)) continue

            const directAssignment = directAssignmentsById.get(directId)
            if (directAssignment && assignmentCanOwnAppointment(appointment, directAssignment)) {
                linkedByAppointmentId.set(appointmentId, directId)
                continue
            }

            const participantId = String(appointment.participantId || '').trim()
            const interventionId = String(appointment.interventionId || '').trim()
            if (!appointmentId || !participantId || !interventionId) {
                if (appointmentId) orphanAppointmentIds.push(appointmentId)
                continue
            }

            const replacement = unambiguousAppointmentAssignment(
                appointment,
                await fetchParticipantCandidates(participantId)
            )
            const replacementId = String(replacement?.id || '').trim()

            if (!replacementId) {
                orphanAppointmentIds.push(appointmentId)
                continue
            }

            linkedByAppointmentId.set(appointmentId, replacementId)
            repairedAppointmentIds.push(appointmentId)
        }

        // Every linked assignment as it is in Firestore now: progress is computed
        // from these, never from the page's copy (which can be stale, or missing).
        const assignmentIds = Array.from(new Set(linkedByAppointmentId.values()))
        const assignmentsById = new Map<string, any>(directAssignmentsById)
        const missing = assignmentIds.filter(id => !assignmentsById.has(id))
        if (missing.length) {
            const snapshots = await withAppointmentSaveTimeout(
                Promise.all(missing.map(id => getDoc(doc(db, 'assignedInterventions', id)))),
                'Checking linked interventions'
            )
            snapshots.forEach(snapshot => {
                if (snapshot.exists()) assignmentsById.set(snapshot.id, { id: snapshot.id, ...(snapshot.data() as any) })
            })
        }

        return {
            linkedByAppointmentId,
            assignmentIds,
            assignmentsById,
            repairedAppointmentIds,
            orphanAppointmentIds
        }
    }

    const saveCoverage = async (_submittedValues: any) => {
        if (!coverageRecord || savingCoverageRef.current) return

        // `true` includes values stored for fields that are not currently
        // rendered because the attendance list is paginated.
        const values = coverageForm.getFieldsValue(true)
        if (!user?.email) {
            message.error('You must be logged in.')
            return
        }

        const held: MeetingHeld = values.held
        const heldBool = held === 'yes'
        const coverageAppointmentRows: Appt[] =
            (coverageRecord as any)?._displayType === 'group' && Array.isArray((coverageRecord as any)._groupMembers)
                ? (coverageRecord as any)._groupMembers
                : [coverageRecord]
        // The same rule the form uses to show per-member attendance: a group
        // session with a single invitation (e.g. a training session with one
        // person attending) still records attendance per member.
        const isGroupCoverage =
            (coverageRecord as any)?._displayType === 'group' && Array.isArray((coverageRecord as any)._groupMembers)
        const participantAttendanceValues = (
            coverageForm.getFieldValue('participantAttendance') ||
            values.participantAttendance ||
            {}
        ) as Record<string, IndividualSmeAttendanceOutcome>
        const attendanceByParticipant = isGroupCoverage
            ? coverageAppointmentRows.map(member => ({
                participantId: String(member.participantId || ''),
                attendeeId: (member as any).attendeeId || null,
                participantName: member.participantName || '',
                participantEmail: String(memberEmailOf(member, participantEmails)).trim().toLowerCase(),
                outcome: participantAttendanceValues[member.id]
            }))
            : []
        const groupOutcomes = attendanceByParticipant.map(item => item.outcome).filter(Boolean)
        const smeAttendance: SmeAttendanceOutcome = isGroupCoverage
            ? groupOutcomes.length && groupOutcomes.every(outcome => outcome === 'attended')
                ? 'attended'
                : groupOutcomes.some(outcome => outcome === 'attended')
                    ? 'partially_attended'
                    : groupOutcomes.length && groupOutcomes.every(outcome => outcome === 'no_show')
                        ? 'no_show'
                        : 'unverified'
            : (values.smeAttendance || 'unverified') as SmeAttendanceOutcome
        const smeParticipated = smeAttendance === 'attended' || smeAttendance === 'partially_attended'
        const title = String(values.title || '').trim()
        const notHeldReasonCategory = String(values.notHeldReasonCategory || '').trim()
        const reasonNotHeld = String(values.reasonNotHeld || '').trim()
        const plannedCoverageForReuse = normalizePointList(
            coverageRecord.plannedCoverage || (coverageRecord as any)?.sessionCoverage?.plannedCoverage || []
        ).join(' ').trim()
        const notes = values.usePlannedCoverage === true
            ? plannedCoverageForReuse
            : String(values.notes || '').trim()
        const submittedTopics = normalizePointList(values.coveredPoints)
        // Preserve formal Training Academy module/unit-standard wording.
        // Other departments continue to complete only the summary field.
        const coveredPoints = isTrainingAcademyCoverage ? submittedTopics : notes ? [notes] : []
        const actions = String(values.actionsText || '')
            .split('\n')
            .map(line => line.replace(/^[\s\-•*]+/, '').trim())
            .filter(Boolean)
            .slice(0, 10)
        const nextFocus = String(values.nextFocus || '').trim()
        if (!held) {
            message.warning('Please indicate if the session was held.')
            return
        }

        if (!title) {
            message.warning('Please add a session title.')
            return
        }

        if (!heldBool) {
            if (!notHeldReasonCategory) {
                message.warning('Please select a reason why the session was not held.')
                return
            }
            if (notHeldReasonCategory === 'rescheduled') {
                message.warning('Use Reschedule to set the replacement date and time. Do not record it as a not-held outcome.')
                return
            }
        } else {
            // Attendance first (each SME for a group), then the same summary rules for both.
            if (isGroupCoverage) {
                const missingAttendance = coverageAppointmentRows.filter(
                    member => !participantAttendanceValues[member.id]
                )
                if (missingAttendance.length) {
                    message.warning(`Please record attendance for ${missingAttendance.length} SME${missingAttendance.length === 1 ? '' : 's'}.`)
                    return
                }
            } else if (!values.smeAttendance || values.smeAttendance === 'unverified') {
                message.warning('Please record the SME attendance outcome.')
                return
            }
        }
        if (!heldBool) {
            // Not held: nothing more to check.
        } else if (smeParticipated && isTrainingAcademyCoverage && !coveredPoints.length) {
            message.warning('Please add at least one formal topic or unit standard covered.')
            return
        } else if (values.usePlannedCoverage === true && !hasMinimumPlannedCoverage(plannedCoverageForReuse)) {
            message.warning('Planned coverage needs at least 5 words before it can be reused.')
            return
        } else if (!notes || coverageNoteWordCount(notes) < 5) {
            message.warning('Please add a coverage summary of at least 5 words.')
            return
        }

        savingCoverageRef.current = true
        setSavingCoverage(true)
        try {
            const plannedCoverage = normalizePointList(
                coverageRecord.plannedCoverage || (coverageRecord as any)?.sessionCoverage?.plannedCoverage || []
            )

            // Photos are entirely optional - only uploaded if the facilitator
            // chose to attach any, never required.
            const uploadedPhotoUrls = await withAppointmentSaveTimeout(
                uploadCoveragePhotos(storage, coverageRecord.id, coveragePhotoFilesRef.current),
                'Uploading coverage photos'
            )
            const photos = [...new Set([...existingCoveragePhotoUrls, ...uploadedPhotoUrls])]
            const removedPhotoUrls = (coverageRecord.sessionCoverage?.latest?.photos || [])
                .filter(url => !existingCoveragePhotoUrls.includes(url))

            const row = coverageRecord
            const appointmentRows = coverageAppointmentRows
            const linkedAssignments = await resolveLinkedAssignments(appointmentRows)
            const assignmentIds = linkedAssignments.assignmentIds
            if (linkedAssignments.orphanAppointmentIds.length) {
                throw new Error('An appointment has no unique linked assignment. Ask an administrator to link the correct assignment before saving coverage; no assignment has been guessed.')
            }

            // Progress is fully automatic now: held sessions vs. planned
            // sessions, no manually-typed percentage. Pre-compute per
            // assignment so we know up front whether any of them just hit
            // their planned count (drives the completion prompt below).
            const attendedParticipantIdsForPlan = new Set(
                attendanceByParticipant
                    .filter(item => item.outcome === 'attended')
                    .map(item => item.participantId)
            )
            const progressInfoByAssignmentId = new Map<
                string,
                { outcome: IndividualSmeAttendanceOutcome; attendedCount: number; plannedSessions: number; reachedPlan: boolean }
            >()
            assignmentIds.forEach(id => {
                const linkedAppointment = appointmentRows.find(appointmentRow =>
                    linkedAssignments.linkedByAppointmentId.get(appointmentRow.id) === id
                )
                const outcome: IndividualSmeAttendanceOutcome = !heldBool
                    ? 'unverified'
                    : isGroupCoverage
                        ? attendanceByParticipant.find(item =>
                            item.participantId === String(linkedAppointment?.participantId || '')
                        )?.outcome || 'unverified'
                        : smeAttendance === 'attended'
                            ? 'attended'
                            : smeAttendance === 'no_show'
                                ? 'no_show'
                                : 'unverified'
                const sessionAppointmentId = String(linkedAppointment?.id || row.id)
                const assignment = linkedAssignments.assignmentsById.get(id)
                const priorAttendance = ((assignment as any)?.sessionAttendanceByAppointment || {}) as Record<string, { outcome?: string }>
                const attendedCount = Object.entries(priorAttendance)
                    .filter(([apptId, record]) => apptId !== sessionAppointmentId && record?.outcome === 'attended')
                    .length + (outcome === 'attended' ? 1 : 0)
                const plannedSessions = Math.max(1, Number((assignment as any)?.plannedSessions) || 1)
                progressInfoByAssignmentId.set(id, {
                    outcome,
                    attendedCount,
                    plannedSessions,
                    reachedPlan: attendedCount >= plannedSessions
                })
            })
            const isEditingExistingCoverage = Boolean((coverageRecord as any)?.sessionCoverage?.latest)
            const appointmentSessionIdForGroup = String((row as any)?.appointmentSessionId || '').trim()

            // A grouped intervention is one delivery: its progress lives on the shared
            // group record (as the interventions page reads it), counted per session held.
            const groupKeyOf = (assignment: any) => (assignment && !isCatchingUp(assignment) ? normalizeAssignmentGroupKey(assignment) : '')
            const sharedGroupKey = assignmentIds.map(id => groupKeyOf(linkedAssignments.assignmentsById.get(id))).find(Boolean) || ''
            const groupDelivery = sharedGroupKey
                ? (await withAppointmentSaveTimeout(getDoc(groupDeliveryRef(db, sharedGroupKey)), 'Reading the group delivery')).data() as any
                : null
            const groupAlreadyCounted = ((groupDelivery?.progressUpdates || []) as any[])
                .some(update => String(update?.appointmentSessionId || '') === appointmentSessionIdForGroup)
            const groupPlanned = Math.max(1, Number(groupDelivery?.plannedSessions) || Math.max(1, ...assignmentIds.map(id => Number(linkedAssignments.assignmentsById.get(id)?.plannedSessions) || 1)))
            const groupHeld = Number(groupDelivery?.sessionsCompleted || 0) + (heldBool && smeParticipated && !groupAlreadyCounted ? 1 : 0)
            const groupProgress = sharedGroupKey
                ? Math.max(Number(groupDelivery?.progress || 0), Math.min(100, Math.round((groupHeld / groupPlanned) * 100)))
                : 0
            // SMEs catching up after a dispute are completed on their own, not with the group.
            const completionIds = assignmentIds.filter(id => !(sharedGroupKey && isCatchingUp(linkedAssignments.assignmentsById.get(id))))

            const completionRequested =
                heldBool &&
                smeParticipated &&
                !isEditingExistingCoverage &&
                completionIds.length > 0 &&
                (
                    sharedGroupKey
                        ? groupProgress >= 100
                        : Array.from(progressInfoByAssignmentId.values()).some(info => info.reachedPlan)
                )

            const entry: SessionCoverageEntry = {
                held: heldBool,
                ...(heldBool ? { smeAttendance } : {}),
                title,
                plannedCoverage,
                coveredPoints: heldBool && smeParticipated ? coveredPoints : [],
                photos,
                ...(heldBool
                    ? {}
                    : { notHeldReasonCategory: notHeldReasonCategory as SessionCoverageEntry['notHeldReasonCategory'] }),
                reasonNotHeld: heldBool ? '' : reasonNotHeld,
                notes: heldBool ? notes : '',
                ...(heldBool && actions.length ? { actions } : {}),
                ...(heldBool && nextFocus ? { nextFocus } : {}),
                ...(isGroupCoverage ? { attendanceByParticipant } : {}),
                createdAt: Timestamp.now(),
                createdByEmail: user.email,
                createdByName: user.name || ''
            }

            const appointmentSessionId = String((row as any)?.appointmentSessionId || '').trim()
            if (!appointmentSessionId) throw new Error('This appointment is not linked to a session.')
            const coverageRecordedAt = Timestamp.now()
            const rowPatch: any = heldBool
                ? { status: 'completed', completedAt: coverageRecordedAt, updatedAt: coverageRecordedAt }
                : { status: 'scheduled', completedAt: null, updatedAt: coverageRecordedAt }

            const completionGroupKey = sharedGroupKey
            if (completionRequested) {
                entry.completionRequired = true
                entry.completionAssignmentIds = completionIds
                if (completionGroupKey) entry.completionGroupKey = completionGroupKey
            }
            const attendedParticipantIds = new Set(
                attendanceByParticipant
                    .filter(item => item.outcome === 'attended')
                    .map(item => item.participantId)
            )
            const progressingAssignmentIds = new Set(
                appointmentRows
                    .filter(appointmentRow => !isGroupCoverage || attendedParticipantIds.has(String(appointmentRow.participantId || '')))
                    .map(appointmentRow => linkedAssignments.linkedByAppointmentId.get(appointmentRow.id))
                    .filter(Boolean) as string[]
            )

            if (linkedAssignments.repairedAppointmentIds.length) {
                console.info('[Appointments][Coverage] Repaired stale assignment links', {
                    appointmentId: row.id,
                    repairedAppointmentIds: linkedAssignments.repairedAppointmentIds,
                    assignmentIds
                })
            }
            if (linkedAssignments.orphanAppointmentIds.length) {
                console.warn('[Appointments][Coverage] Group members have no unique current assignment', {
                    appointmentId: row.id,
                    orphanAppointmentIds: linkedAssignments.orphanAppointmentIds
                })
            }

            if (appointmentRows.length + assignmentIds.length > 450) {
                throw new Error('This grouped coverage update is too large to save safely in one operation.')
            }

            const batch = writeBatch(db)
            batch.update(doc(db, 'appointmentSessions', appointmentSessionId), {
                title,
                plannedCoverage,
                coverage: {
                    held: heldBool,
                    outcomeSummary: heldBool ? notes : null,
                    actions: heldBool ? actions : [],
                    nextFocus: heldBool ? nextFocus || null : null,
                    coveredPoints: heldBool ? coveredPoints : [],
                    photos,
                    reasonNotHeld: heldBool ? null : reasonNotHeld || null,
                    recordedAt: coverageRecordedAt,
                    recordedById: user.uid || user.email || null,
                    smeAttendance: isGroupCoverage ? null : smeAttendance,
                    attendanceByParticipant: isGroupCoverage ? attendanceByParticipant : [],
                    completionRequired: completionRequested,
                    completionAssignmentIds: completionRequested ? completionIds : [],
                    completionGroupKey: completionRequested ? completionGroupKey || null : null
                },
                status: heldBool ? 'completed' : 'scheduled',
                ...(heldBool ? { completedAt: coverageRecordedAt } : {}),
                updatedAt: coverageRecordedAt
            })
            appointmentRows.forEach(appointmentRow => {
                const repairedAssignmentId = linkedAssignments.linkedByAppointmentId.get(appointmentRow.id)
                const recordedOutcome: IndividualSmeAttendanceOutcome = !heldBool
                    ? 'unverified'
                    : isGroupCoverage
                        ? participantAttendanceValues[appointmentRow.id] || 'unverified'
                        : smeAttendance === 'attended'
                            ? 'attended'
                            : smeAttendance === 'no_show'
                                ? 'no_show'
                                : 'unverified'
                batch.update(doc(db, 'appointments', appointmentRow.id), {
                    ...rowPatch,
                    // Coverage is where the facilitator records the final
                    // attendance outcome. Keep the canonical appointment in
                    // sync so the SME review and session progress agree.
                    attendance: {
                        ...(appointmentRow.attendance || {}),
                        status: recordedOutcome === 'attended'
                            ? 'attended'
                            : recordedOutcome === 'no_show'
                                ? 'absent'
                                : appointmentRow.attendance?.status || 'expected'
                    },
                    ...(repairedAssignmentId && repairedAssignmentId !== appointmentRow.assignedInterventionId
                        ? {
                            assignedInterventionId: repairedAssignmentId,
                            assignmentLinkRepairedAt: Timestamp.now()
                        }
                        : {})
                })
            })

            assignmentIds.forEach(id => {
                const linkedAppointment = appointmentRows.find(appointmentRow =>
                    linkedAssignments.linkedByAppointmentId.get(appointmentRow.id) === id
                )
                const info = progressInfoByAssignmentId.get(id)
                const participantOutcome: IndividualSmeAttendanceOutcome = info?.outcome || 'unverified'
                const sessionAppointmentId = String(linkedAppointment?.id || row.id)
                const sessionAttendanceRecord = {
                    appointmentId: sessionAppointmentId,
                    groupAppointmentId: row.id,
                    date: linkedAppointment?.date || row.date,
                    title,
                    outcome: participantOutcome,
                    held: heldBool,
                    coveredPoints: participantOutcome === 'attended' ? coveredPoints : [],
                    notes,
                    recordedAt: entry.createdAt,
                    recordedByEmail: user.email
                }

                // Progress derives automatically from held vs. planned
                // sessions - no manual percentage. Once the planned count is
                // reached, completionRequested routes to the completion flow
                // instead of writing a further progress update here.
                const assignment = linkedAssignments.assignmentsById.get(id)
                const existingProgress = Math.max(
                    Number(assignment?.computedProgress || 0),
                    Number(assignment?.progress || 0),
                    Number(assignment?.deliveryWorkProgress || 0),
                    ...((assignment?.progressUpdates || []) as any[]).map(update =>
                        Number(update?.computedProgress || update?.deliveryWorkProgress || 0)
                    )
                )
                const sessionMilestoneProgress = info
                    ? Math.min(100, (info.attendedCount / info.plannedSessions) * 100)
                    : 0
                const isSessionTracked = !assignment?.target?.mode || assignment.target.mode === 'sessions'
                // Attendance is the source of truth for a session-based
                // assignment. Never retain an old 100% after the target has
                // been extended for further delivery.
                const derivedProgress = Math.min(
                    100,
                    isSessionTracked
                        ? sessionMilestoneProgress
                        : Math.max(existingProgress, sessionMilestoneProgress)
                )
                // Only an SME who attended moves forward; a no-show adds nothing.
                const shouldTrackAttendedSession =
                    heldBool && participantOutcome === 'attended' && progressingAssignmentIds.has(id) && derivedProgress > 0
                // Saving coverage again must not log the same session twice.
                const alreadyLogged = ((assignment?.progressUpdates || []) as any[])
                    .some(update => update?.source === 'appointment' && String(update?.appointmentId || '') === String(row.id))
                // A group member's delivery progress is the group's (written once, below).
                const isSharedGroupMember = !!sharedGroupKey && groupKeyOf(assignment) === sharedGroupKey
                const progressPatch =
                    shouldTrackAttendedSession && isSharedGroupMember
                        ? { 'tracking.sessionsLogged': info?.attendedCount ?? 0 }
                        : shouldTrackAttendedSession && alreadyLogged
                            ? { 'tracking.sessionsLogged': info?.attendedCount ?? 0, computedProgress: derivedProgress }
                            : shouldTrackAttendedSession
                                ? {
                                    'tracking.sessionsLogged': info?.attendedCount ?? 0,
                                    progressUpdates: arrayUnion({
                                        by: user.uid || user.email,
                                        source: 'appointment',
                                        appointmentId: row.id,
                                        note: notes || coveredPoints.join('; '),
                                        createdAt: Timestamp.now(),
                                        resources: photos.map((url, index) => ({
                                            type: 'image',
                                            label: `Session photo ${index + 1}`,
                                            link: url
                                        })),
                                        computedProgress: derivedProgress
                                    }),
                                    computedProgress: derivedProgress
                                }
                                : {}

                batch.update(doc(db, 'assignedInterventions', id), {
                    // Every coverage outcome belongs to the intervention, even
                    // when the meeting was not held or the SME did not attend.
                    lastSessionCoverage: entry,
                    lastAppointmentId: row.id,
                    lastAppointmentAt: Timestamp.now(),
                    [`sessionAttendanceByAppointment.${sessionAppointmentId}`]: sessionAttendanceRecord,
                    updatedAt: Timestamp.now(),
                    ...progressPatch
                })
            })

            if (sharedGroupKey && heldBool && smeParticipated && !groupAlreadyCounted) {
                batch.set(groupDeliveryRef(db, sharedGroupKey), {
                    groupKey: sharedGroupKey,
                    progress: groupProgress,
                    deliveryStatus: groupProgress >= 100 ? 'completed' : 'in_progress',
                    sessionsCompleted: groupHeld,
                    plannedSessions: groupPlanned,
                    progressUpdates: arrayUnion({
                        by: user.uid || user.email,
                        source: 'appointment',
                        appointmentSessionId: appointmentSessionIdForGroup,
                        appointmentId: row.id,
                        note: notes || coveredPoints.join('; '),
                        computedProgress: groupProgress,
                        createdAt: Timestamp.now()
                    }),
                    updatedAt: Timestamp.now()
                }, { merge: true })
            }

            await withAppointmentSaveTimeout(batch.commit(), 'Saving appointment coverage')

            // Check the server record, not the optimistic local preview, before claiming success.
            if (photos.length || removedPhotoUrls.length) {
                const savedSession = await withAppointmentSaveTimeout(
                    getDocFromServer(doc(db, 'appointmentSessions', appointmentSessionId)),
                    'Verifying saved coverage photos'
                )
                assertCoveragePhotosSaved(photos, savedSession.data()?.coverage?.photos, removedPhotoUrls)
            }

            const appointmentIds = new Set(appointmentRows.map(appointmentRow => appointmentRow.id))
            setAppointments(prev =>
                prev.map(a => {
                    if (!appointmentIds.has(a.id)) return a
                    const priorHistory = ((((a as any)?.sessionCoverage?.history as any[]) || []) as SessionCoverageEntry[])
                    const nextPlannedCoverage = normalizePointList(
                        a.plannedCoverage || (a as any)?.sessionCoverage?.plannedCoverage || plannedCoverage
                    )

                    return {
                        ...a,
                        status: heldBool ? 'completed' : a.status,
                        sessionTitle: title,
                        sessionCoverage: {
                            title,
                            plannedCoverage: nextPlannedCoverage,
                            latest: entry,
                            history: [...priorHistory, entry]
                        }
                    }
                })
            )

            setSelectedAppt(prev => {
                if (!prev || !appointmentIds.has(prev.id)) return prev

                return {
                    ...prev,
                    status: heldBool ? 'completed' : prev.status,
                    sessionTitle: title,
                    sessionCoverage: {
                        title,
                        plannedCoverage: normalizePointList(
                            prev.plannedCoverage || prev.sessionCoverage?.plannedCoverage || plannedCoverage
                        ),
                        latest: entry,
                        history: [...((prev.sessionCoverage?.history || []) as SessionCoverageEntry[]), entry]
                    }
                }
            })

            message.success(completionRequested
                ? 'Coverage saved. Complete the intervention workflow to finalise 100% and create the MOV.'
                : heldBool && smeParticipated && progressingAssignmentIds.size
                    ? `Session saved and ${progressingAssignmentIds.size} attended SME intervention progress record(s) updated.`
                    : heldBool && smeParticipated
                        ? 'Session saved. No matching intervention assignment was found to update.'
                        : heldBool
                            ? 'Session outcome saved without changing intervention progress.'
                            : 'Session coverage saved.')
            if (photos.length) message.success(`${photos.length} coverage photo(s) saved and verified.`)
            if (removedPhotoUrls.length) message.success(`${removedPhotoUrls.length} photo(s) removed from coverage.`)
            closeCoverageModal()
            if (completionRequested && assignmentIds.length) {
                const completionInfo = Array.from(progressInfoByAssignmentId.values())
                    .sort((left, right) => right.attendedCount - left.attendedCount)[0]
                setCompletionPrompt({
                    assignmentId: assignmentIds[0],
                    assignmentIds,
                    groupKey: completionGroupKey || undefined,
                    appointmentId: row.id,
                    interventionTitle: row.interventionTitle || title,
                    sessionsCompleted: completionInfo?.attendedCount || 0,
                    plannedSessions: completionInfo?.plannedSessions || 1,
                    deliveryMethod: deriveCompletionDelivery(assignmentIds, row)
                })
            } else if (
                !isGroupCoverage &&
                heldBool &&
                smeAttendance === 'no_show' &&
                assignmentIds.length
            ) {
                Modal.confirm({
                    centered: true,
                    title: 'Schedule a replacement appointment?',
                    content: 'No intervention progress was added because the SME did not attend. You can schedule a replacement now or do it later.',
                    okText: 'Schedule replacement',
                    cancelText: 'Not now',
                    onOk: () => {
                        setScheduleMode('individual')
                        setPickedParticipantId(row.participantId)
                        setCreateStep(0)
                        setAppointmentDetailsDraft({})
                        setModalOpen(true)
                        window.setTimeout(() => {
                            const existingLocation =
                                row.deliveryMethod === 'in_person'
                                    ? String(row.location || '').trim()
                                    : ''

                            form.setFieldsValue({
                                assignedIntervention: assignmentIds[0],
                                sessionTitle:
                                    row.sessionTitle ||
                                    row.interventionTitle ||
                                    title,
                                plannedCoverage:
                                    row.plannedCoverage ||
                                    row.sessionCoverage?.plannedCoverage ||
                                    [],
                                deliveryMethod: row.deliveryMethod,
                                meetingLink:
                                    row.deliveryMethod === 'virtual'
                                        ? row.meetingLink
                                        : undefined,
                                useDifferentLocation:
                                    row.deliveryMethod === 'in_person' &&
                                    isDifferentAppointmentLocation(existingLocation),
                                location:
                                    row.deliveryMethod === 'in_person'
                                        ? existingLocation || 'At Center'
                                        : undefined
                            })
                        }, 0)
                    }
                })
            }
        } catch (e: any) {
            console.error(e)
            message.error(e?.message || 'Failed to save session coverage.')
        } finally {
            savingCoverageRef.current = false
            setSavingCoverage(false)
        }
    }

    const openAppointmentCompletionEvidence = async () => {
        if (!completionPrompt || appointmentCompletionSavingRef.current) return
        appointmentCompletionSavingRef.current = true
        setSavingAppointmentCompletion(true)
        try {
            const context = await loadInterventionCompletionContext(db, completionPrompt.assignmentIds)
            setAppointmentCompletionContext(context)
            setAppointmentCompletionFailureMessage('')
            appointmentCompletionForm.resetFields()
            setAppointmentCompletionStep(1)
        } catch (error) {
            message.error(interventionCompletionError(error))
        } finally {
            appointmentCompletionSavingRef.current = false
            setSavingAppointmentCompletion(false)
        }
    }

    const submitAppointmentCompletion = async (values: any) => {
        if (appointmentCompletionSavingRef.current) return
        if (!completionPrompt || !appointmentCompletionContext) {
            message.error('Reopen completion to load the selected assignments.')
            return
        }
        appointmentCompletionSavingRef.current = true
        setSavingAppointmentCompletion(true)
        try {
            // The MOV is compulsory for everyone who received the intervention; a POE is optional.
            const { required: movRows } = splitMovRequirement(appointmentCompletionContext.assignments)
            const manualMovs = await uploadManualMovs({
                storage,
                assignments: movRows,
                filesById: values.movs || {}
            })
            const result = await completeIntervention({
                db, storage,
                user: { uid: user?.uid, name: user?.name, email: user?.email, departmentName: user?.departmentName },
                assignmentIds: appointmentCompletionContext.assignments.map(row => row.id),
                files: values.files, notes: values.notes, recurrencePreset: values.recurrencePreset,
                deliveryMethod: completionPrompt.deliveryMethod,
                movAssignmentIds: movRows.map(row => row.id),
                manualMovs,
                poeOptional: true
            })
            // Check the new MOVs' evidence in the background, before anyone reviews them.
            checkMovEvidenceInBackground(result.movs.map(row => row.movDocumentId))
            message.success(COMPLETION_SUCCESS_MESSAGE)
            setAssignedInterventions(previous => previous.map(row => result.assignmentIds.includes(row.id)
                ? { ...row, computedProgress: 100, assigneeCompletionStatus: 'completed' } : row))
            setCompletionPrompt(null)
            setAppointmentCompletionContext(null)
            setAppointmentCompletionFailureMessage('')
            setAppointmentCompletionStep(0)
            appointmentCompletionForm.resetFields()
        } catch (error) {
            console.error('[Appointment intervention completion] Completion failed', error)
            const errorMessage = interventionCompletionError(error)
            setAppointmentCompletionFailureMessage(errorMessage)
            setAppointmentCompletionContext(previous => mergeCompletionFailureContext(previous, error))
            message.error({ content: errorMessage, duration: 8 })
            if (completionFailureEvidence(error).length) {
                void loadInterventionCompletionContext(
                    db,
                    appointmentCompletionContext.assignments.map(row => row.id)
                ).then(setAppointmentCompletionContext).catch(refreshError => {
                    console.error('[Appointment intervention completion] Could not refresh retained evidence', refreshError)
                })
            }
        } finally {
            appointmentCompletionSavingRef.current = false
            setSavingAppointmentCompletion(false)
        }
    }

    const continueAppointmentDelivery = async () => {
        if (!completionPrompt) return

        setSavingAppointmentCompletion(true)
        try {
            const updatedAt = Timestamp.now()
            await Promise.all(
                completionPrompt.assignmentIds.map(assignmentId => {
                    const assignment = assignedInterventions.find(item => String(item?.id || '') === assignmentId)
                    const currentPlannedSessions = Math.max(1, Number(assignment?.plannedSessions) || 1)
                    const currentTargetSessions = Number(assignment?.target?.sessionsEstimate || 0)
                    const nextPlannedSessions = currentPlannedSessions + 1
                    return updateDoc(doc(db, 'assignedInterventions', assignmentId), {
                        // The session target has been reached, but the
                        // facilitator has confirmed more delivery is needed.
                        // Add one further session to the plan so progress
                        // reflects the continuing work instead of staying at
                        // 100% (for example, 1/2 rather than 1/1).
                        assignmentStatus: 'in-progress',
                        plannedSessions: nextPlannedSessions,
                        ...(assignment?.target?.mode === 'sessions'
                            ? {
                                target: {
                                    ...assignment.target,
                                    sessionsEstimate: Math.max(currentTargetSessions, currentPlannedSessions) + 1
                                }
                            }
                            : {}),
                        updatedAt
                    })
                })
            )

            setAssignedInterventions(previous => previous.map(assignment =>
                completionPrompt.assignmentIds.includes(String(assignment?.id || ''))
                    ? {
                        ...assignment,
                        plannedSessions: Math.max(1, Number(assignment?.plannedSessions) || 1) + 1,
                        ...(assignment?.target?.mode === 'sessions'
                            ? {
                                target: {
                                    ...assignment.target,
                                    sessionsEstimate: Math.max(
                                        Number(assignment.target.sessionsEstimate || 0),
                                        Number(assignment.plannedSessions || 1)
                                    ) + 1
                                }
                            }
                            : {}),
                        updatedAt
                    }
                    : assignment
            ))
            setCompletionPrompt(null)
            setAppointmentCompletionStep(0)
            setAppointmentCompletionContext(null)
            setAppointmentCompletionFailureMessage('')
            appointmentCompletionForm.resetFields()
            message.info('Completion deferred. The intervention remains in delivery until it is ready for final evidence.')
        } catch (error) {
            console.error(error)
            message.error('Could not defer completion. Please try again.')
        } finally {
            setSavingAppointmentCompletion(false)
        }
    }

    useEffect(() => {
        const run = async () => {
            if (!user) {
                setAppointments([])
                setAssignedInterventions([])
                setCoordinatorDocId(null)
                setCoordinatorAssigneeIds([])
                return
            }

            try {
                setCoordinatorLoading(true)

                if (isOperationsView) {
                    setCoordinatorDocId(null)
                    setCoordinatorAssigneeIds([])
                    const departmentScope = await resolveDepartmentScope()
                    await Promise.all([
                        loadAppointments(null, departmentScope),
                        loadAssignedInterventions(null, departmentScope)
                    ])
                    return
                }

                // Coordinators do not use the Operations department scope to load
                // appointments, but scheduling still needs the full department
                // hierarchy to determine whether their department inherits the
                // Training Academy topic requirement.
                await resolveDepartmentScope()

                const snap = await getDocs(collection(db, 'coordinators'))
                let coordinatorId: string | null = null
                const identityIds = new Set(
                    [
                        user.uid,
                        user.id,
                        user.assigneeId,
                        user.coordinatorId,
                        user.coordinatorDocId,
                        user.profileId
                    ]
                        .map(value => String(value || '').trim())
                        .filter(Boolean)
                )
                const normalizedEmail = String(user.email || '').trim().toLowerCase()
                const matchedAssigneeIds = new Set<string>()
                const coordinatorDocs = snap.docs.map(docSnap => ({
                    docSnap,
                    data: docSnap.data() as any
                }))
                const linkedIdsFor = (docSnap: (typeof snap.docs)[number], data: any) => {
                    const migratedFrom = String(data?.migratedFrom || '').trim()
                    const migratedSourceId = migratedFrom.includes('/')
                        ? migratedFrom.split('/').filter(Boolean).pop()
                        : migratedFrom

                    return [
                        docSnap.id,
                        data?.id,
                        data?.uid,
                        data?.userId,
                        data?.authUid,
                        data?.assigneeId,
                        data?.coordinatorId,
                        data?.legacyAssigneeId,
                        migratedSourceId
                    ]
                        .map(value => String(value || '').trim())
                        .filter(Boolean)
                }

                let matchedCoordinatorDocs = coordinatorDocs.filter(({ docSnap, data }) => {
                    const linkedIds = linkedIdsFor(docSnap, data)
                    const matchesIdentity = linkedIds.some(id => identityIds.has(id))
                    const matchesEmail =
                        Boolean(normalizedEmail) &&
                        String(data?.email || '').trim().toLowerCase() === normalizedEmail
                    return matchesIdentity || matchesEmail
                })

                matchedCoordinatorDocs.forEach(({ docSnap, data }) => {
                    coordinatorId ||= docSnap.id
                    linkedIdsFor(docSnap, data).forEach(id => matchedAssigneeIds.add(id))
                })

                const resolvedAssigneeIds = Array.from(matchedAssigneeIds)
                setCoordinatorDocId(coordinatorId)
                setCoordinatorAssigneeIds(resolvedAssigneeIds)

                await Promise.all([
                    loadAppointments(coordinatorId, undefined, resolvedAssigneeIds),
                    loadAssignedInterventions(coordinatorId)
                ])
            } catch (e) {
                console.error(e)
                message.error('Failed to load appointments data.')
            } finally {
                setCoordinatorLoading(false)
            }
        }

        run()
    }, [user?.email, user?.uid, user?.departmentId, user?.role, activeProgramId, isAllPrograms, selectedDepartmentScope])


    useEffect(() => {
        let cancelled = false

        const fetchParticipantDirectory = async () => {
            try {
                const ids = Array.from(new Set(appointments.map(a => a.participantId).filter(Boolean))) as string[]
                const emails: Record<string, string> = {}
                const phones: Record<string, string> = {}

                await Promise.all(
                    ids.map(async pid => {
                        try {
                            const pdoc = await getDoc(doc(db, 'participants', pid))
                            const pdata = pdoc.data() as any

                            const phone = String(pdata?.phone || pdata?.contactInfo?.phone || '').trim()
                            if (phone) phones[pid] = phone

                            const resolved = String(
                                pdata?.email ||
                                pdata?.participantEmail ||
                                pdata?.contactEmail ||
                                pdata?.contactInfo?.email ||
                                ''
                            ).trim()

                            if (resolved) emails[pid] = resolved
                        } catch {
                            return null
                        }
                    })
                )

                if (!cancelled) {
                    setParticipantEmails(emails)
                    setParticipantPhones(phones)
                }

                // Photos live on users/{uid} only; match them to SMEs by users.participantId.
                try {
                    const photos: Record<string, string> = {}
                    for (let i = 0; i < ids.length; i += 10) {
                        const snap = await getDocs(fsQuery(collection(db, 'users'), where('participantId', 'in', ids.slice(i, i + 10))))
                        snap.docs.forEach(d => {
                            const u = d.data() as any
                            const url = String(u.photoURL || '').trim()
                            if (url && u.participantId) photos[u.participantId] = url
                        })
                    }
                    // email fallback until Phase 4 (docs/sme-identity-migration-plan.md)
                    const byEmail = new Map<string, string[]>()
                    Object.entries(emails).forEach(([pid, email]) => {
                        if (photos[pid]) return
                        const key = email.toLowerCase()
                        byEmail.set(key, [...(byEmail.get(key) || []), pid])
                    })
                    const keys = Array.from(byEmail.keys())
                    for (let i = 0; i < keys.length; i += 10) {
                        const snap = await getDocs(fsQuery(collection(db, 'users'), where('email', 'in', keys.slice(i, i + 10))))
                        snap.docs.forEach(d => {
                            const u = d.data() as any
                            const url = String(u.photoURL || '').trim()
                            if (!url || !u.email) return
                                ; (byEmail.get(String(u.email).toLowerCase()) || []).forEach(pid => { photos[pid] = url })
                        })
                    }
                    if (!cancelled) setParticipantPhotos(photos)
                } catch (photoError) {
                    console.warn('Could not load SME photos', photoError)
                }
            } catch (e) {
                console.error(e)
            }
        }

        if (appointments.length) {
            fetchParticipantDirectory()
        } else {
            setParticipantEmails({})
            setParticipantPhones({})
            setParticipantPhotos({})
        }

        return () => {
            cancelled = true
        }
    }, [appointments])

    const participantOptionsFromAssigned = useMemo(() => {
        const m = new Map<string, string>()

        assignedInterventions.forEach(ai => {
            const pid = String(ai?.participantId || ai?.beneficiaryId || '')
            if (!pid) return
            if (isGroupedIntervention(ai) && !isCatchingUp(ai)) return

            const name = String(
                ai?.participantName ||
                ai?.beneficiaryName ||
                ai?.participant?.name ||
                pid
            )

            if (!m.has(pid)) m.set(pid, name)
        })

        return Array.from(m.entries())
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => a.name.localeCompare(b.name))
    }, [assignedInterventions])


    // Each group's shared delivery status: a finished delivery takes no more sessions
    // (reopening it after a dispute sets it back to in progress).
    const [groupDeliveryStatus, setGroupDeliveryStatus] = useState<Record<string, string>>({})
    useEffect(() => {
        const keys = Array.from(new Set(assignedInterventions.map(ai => getRealGroupKey(ai)).filter(Boolean))) as string[]
        if (!keys.length) return
        let cancelled = false
        Promise.all(keys.map(key => getDoc(groupDeliveryRef(db, key)).then(snap => [key, String((snap.data() as any)?.deliveryStatus || '')] as const).catch(() => [key, ''] as const)))
            .then(entries => { if (!cancelled) setGroupDeliveryStatus(Object.fromEntries(entries)) })
        return () => { cancelled = true }
    }, [assignedInterventions])

    const groupOptions = useMemo(() => {
        const map = new Map<
            string,
            {
                key: string
                title: string
                count: number
                interventionId: string
                cycleKey: string
                cycleLabel: string
                kind: 'grouped_assignment' | 'grouped_by_cycle'
                participantIds: Set<string>
            }
        >()

        assignedInterventions.forEach(ai => {
            if (!isEligibleForGroupScheduling(ai)) return
            if (!isGroupedIntervention(ai)) return
            if (isCatchingUp(ai)) return
            if (groupDeliveryStatus[getRealGroupKey(ai)] === 'completed') return

            const key = getSchedulableGroupKey(ai)
            if (!key) return

            const interventionId = getInterventionTemplateId(ai)
            const cycleKey = getCycleStorageKey(ai)
            const cycleLabel = getCycleDisplayLabel(ai)
            const kind = getGroupKind(ai)

            if (!kind) return

            const title = String(
                ai?.groupName ||
                ai?.interventionTitle ||
                ai?.title ||
                interventionId ||
                'Grouped intervention'
            )

            const cur = map.get(key)
            const participantIds = cur?.participantIds || new Set<string>()
            const participantId = String(ai?.participantId || ai?.beneficiaryId || '').trim()
            if (participantId) participantIds.add(participantId)

            map.set(key, {
                key,
                title,
                count: participantIds.size || (cur?.count || 0) + 1,
                interventionId,
                cycleKey,
                cycleLabel,
                kind,
                participantIds
            })
        })

        return Array.from(map.values())
            .filter(item => item.count > 1)
            .sort((a, b) => b.count - a.count)
    }, [assignedInterventions, groupDeliveryStatus])

    const interventionsForPickedParticipant = useMemo(() => {
        if (!pickedParticipantId) return []

        return distinctAppointmentAssignments(assignedInterventions).filter(ai => {
            const pid = String(ai?.participantId || ai?.beneficiaryId || '')
            return pid === String(pickedParticipantId) && (!isGroupedIntervention(ai) || isCatchingUp(ai))
        })
    }, [assignedInterventions, pickedParticipantId])

    const interventionsForPickedGroup = useMemo(() => {
        if (!pickedGroupKey) return []

        return assignedInterventions.filter(ai => {
            if (!isEligibleForGroupScheduling(ai)) return false
            if (!isGroupedIntervention(ai)) return false
            if (isCatchingUp(ai)) return false
            return getSchedulableGroupKey(ai) === pickedGroupKey
        })
    }, [assignedInterventions, pickedGroupKey])

    const selectedScopeInterventions =
        scheduleMode === 'group' ? interventionsForPickedGroup : interventionsForPickedParticipant
    const watchedAssignedIntervention = Form.useWatch('assignedIntervention', form)
    const appointmentPlanningDepartmentId = useMemo(() => {
        const selected = scheduleMode === 'individual'
            ? selectedScopeInterventions.find(item => String(item.id || '') === String(watchedAssignedIntervention || ''))
            : selectedScopeInterventions[0]
        return String(selected?.departmentId || user?.departmentId || '')
    }, [scheduleMode, selectedScopeInterventions, watchedAssignedIntervention, user?.departmentId])
    const usesTrainingTopicsForPlanning = departmentScopeOptions.find(
        option => option.id === appointmentPlanningDepartmentId
    )?.usesTrainingCoverage === true
    const usesTrainingTopicsForEditing = departmentScopeOptions.find(
        option => option.id === String(selectedAppt?.departmentId || user?.departmentId || '')
    )?.usesTrainingCoverage === true

    const selectedGroupMeta = useMemo(() => {
        return getGroupOptionMeta(groupOptions, pickedGroupKey)
    }, [groupOptions, pickedGroupKey])

    const selectedScopeParticipants = useMemo(() => {
        const m = new Map<string, string>()
        selectedScopeInterventions.forEach(ai => {
            const pid = String(ai?.participantId || ai?.beneficiaryId || '')
            if (!pid) return
            const name = String(ai?.participantName || ai?.beneficiaryName || pid)
            if (!m.has(pid)) m.set(pid, name)
        })
        return Array.from(m.entries())
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => a.name.localeCompare(b.name))
    }, [selectedScopeInterventions])

    const goToCreateFoodMenuStep = async () => {
        if (scheduleMode === 'individual' && !pickedParticipantId) {
            message.warning('Pick an SME first.')
            return
        }

        if (scheduleMode === 'group' && (!pickedGroupKey || !selectedScopeInterventions.length)) {
            message.warning('Pick a group and at least two SMEs first.')
            return
        }

        try {
            await form.validateFields()
            // Step 0 is unmounted while the optional food-menu step is shown.
            // Keep an explicit snapshot instead of depending on Form preserve
            // behaviour across Ant Design versions/build optimisations.
            setAppointmentDetailsDraft(form.getFieldsValue(true))
            setCreateStep(1)
        } catch {
            message.warning('Complete the appointment details before continuing.')
        }
    }

    const handleAddAppointment = async (values: any) => {
        if (loading) return

        const liveFormValues = Object.fromEntries(
            Object.entries(form.getFieldsValue(true) || {}).filter(([, value]) => value !== undefined)
        )
        values = {
            ...appointmentDetailsDraft,
            ...liveFormValues,
            ...values
        }

        if (!user) {
            message.error('You must be logged in to schedule an appointment.')
            return
        }

        if (!isOperationsView && !coordinatorDocId && !canScheduleForAssignedPeople) {
            message.error('No coordinator profile found for this user.')
            return
        }

        if (!activeProgramId) {
            message.error('No active program selected. Please select a program and try again.')
            return
        }

        if (scheduleMode === 'individual' && !pickedParticipantId) {
            message.warning('Pick a participant first.')
            return
        }

        if (scheduleMode === 'group' && !pickedGroupKey) {
            message.warning('Pick a group assignment first.')
            return
        }

        const selectedStart = values.startsAt || values.startTime
        const selectedEnd = values.endsAt || values.endTime
        const selectedDate = values.startsAt || values.date

        if (!selectedDate || !selectedStart || !selectedEnd) {
            message.warning('Appointment date and times were not retained. Please review them and try again.')
            setCreateStep(0)
            return
        }

        const appointmentDate = dayjs(selectedDate)
        const appointmentStartTime = dayjs(selectedStart)
        const appointmentEndTime = dayjs(selectedEnd)
        if (!appointmentDate.isValid() || !appointmentStartTime.isValid() || !appointmentEndTime.isValid()) {
            message.warning('Please select a valid appointment date, start time, and end time.')
            setCreateStep(0)
            return
        }
        const appointmentLocation =
            values.deliveryMethod === 'in_person'
                ? String(values.location || 'At Center').trim() || 'At Center'
                : ''

        values = {
            ...values,
            date: appointmentDate,
            startTime: appointmentStartTime,
            endTime: appointmentEndTime
        }

        setLoading(true)

        try {
            const date = values.date.format('YYYY-MM-DD')
            const startTimeStr = values.startTime.format('HH:mm')

            const startMoment = dayjs(`${date} ${values.startTime.format('HH:mm')}`, 'YYYY-MM-DD HH:mm')
            const endMoment = dayjs(`${date} ${values.endTime.format('HH:mm')}`, 'YYYY-MM-DD HH:mm')

            if (!endMoment.isAfter(startMoment)) {
                message.error('End time must be after start time.')
                return
            }

            const sessionTitle = String(values.sessionTitle || '').trim()
            const plannedTopics = usesTrainingTopicsForPlanning
                ? normalizePointList(values.plannedTopics)
                : []
            const plannedCoverage = normalizePointList(values.plannedCoverage)
            const initialFoodMenu = values.deliveryMethod === 'in_person' && values.foodMenuEnabled
                ? normalizeFoodMenuItems(values.foodMenu)
                : []

            if (!sessionTitle) {
                message.warning('Please add a session title.')
                return
            }

            if (usesTrainingTopicsForPlanning && !plannedTopics.length) {
                message.warning('Please add at least one planned topic.')
                return
            }

            if (!plannedCoverage.length || !hasMinimumPlannedCoverage(plannedCoverage)) {
                message.warning('Planned coverage must contain at least 5 words.')
                return
            }

            const newStart = dayjs(`${date} ${startTimeStr}`, 'YYYY-MM-DD HH:mm')

            const clash = appointments.some(a => {
                if (['cancelled', 'postponed'].includes(String(a.status || '').toLowerCase())) return false
                const existingStart = apptStart(a)
                return existingStart.isValid() && existingStart.isSame(newStart)
            })
            if (clash) {
                message.error('You already have an appointment scheduled at this time.')
                return
            }

            const hour = Number(startTimeStr.split(':')[0])
            const minute = Number(startTimeStr.split(':')[1])
            if (hour < 6 || (hour === 18 && minute > 0) || hour > 18) {
                message.error('Appointment time must be between 06:00 and 18:00.')
                return
            }

            if (scheduleMode === 'individual') {
                const intervention = selectedScopeInterventions.find(i => i.id === values.assignedIntervention)
                if (!intervention) {
                    message.error('Selected intervention not found.')
                    return
                }

                if (!assignmentCanOwnAppointment({
                    date: appointmentDate.toDate(),
                    participantId: intervention?.participantId || intervention?.beneficiaryId,
                    interventionId: intervention?.interventionId,
                    programId: activeProgramId,
                    departmentId: intervention?.departmentId,
                    assigneeId: intervention?.assigneeId,
                    cycleKey: getCycleStorageKey(intervention) || null,
                    subInterventionId: intervention?.subInterventionId || null
                }, intervention)) {
                    message.error('The appointment date cannot be earlier than the selected assignment date.')
                    return
                }

                const participantId = String(intervention?.participantId || intervention?.beneficiaryId || '')
                const participantName = String(intervention?.participantName || intervention?.beneficiaryName || '')
                const participantEmail = await resolveParticipantEmail({
                    participantId,
                    participantEmail:
                        intervention?.participantEmail ||
                        intervention?.beneficiaryEmail ||
                        intervention?.email ||
                        ''
                })

                const responsibleRole = norm(intervention?.assigneeRole) === 'operations'
                    ? 'operations'
                    : 'coordinator'
                const responsibleId = String(intervention?.assigneeId || '').trim()
                const responsibleName = String(
                    intervention?.assigneeName ||
                    intervention?.assignedToName ||
                    ''
                ).trim()
                const responsibleEmail = String(intervention?.assigneeEmail || '').trim().toLowerCase()

                if (!responsibleId) {
                    message.error('This intervention has no responsible assignee. Assign it before scheduling an appointment.')
                    return
                }

                const clashMessage = await checkScheduleClash({
                    assigneeId: responsibleId,
                    startsAt: startMoment.toDate(),
                    endsAt: endMoment.toDate()
                })
                if (clashMessage) {
                    message.error(clashMessage)
                    return
                }

                const now = Timestamp.now()
                const startAt = Timestamp.fromDate(values.startTime.toDate())
                const endAt = Timestamp.fromDate(values.endTime.toDate())
                const sessionPayload = {
                    schemaVersion: 5,
                    programId: activeProgramId,
                    departmentId: String(intervention?.departmentId || user.departmentId || ''),
                    interventionId: String(intervention?.interventionId || intervention?.id || ''),
                    interventionTitle: String(intervention?.interventionTitle || intervention?.title || ''),
                    cycleKey: getCycleStorageKey(intervention) || null,
                    groupKey: null,
                    sessionType: 'individual',
                    assigneeId: responsibleId,
                    assigneeName: responsibleName,
                    assigneeEmail: responsibleEmail || null,
                    assigneeRole: responsibleRole,
                    title: sessionTitle,
                    startAt,
                    endAt,
                    deliveryMethod: values.deliveryMethod,
                    location: values.deliveryMethod === 'in_person' ? appointmentLocation || null : null,
                    meetingLink: values.deliveryMethod === 'virtual' ? values.meetingLink || null : null,
                    plannedTopics,
                    plannedCoverage,
                    coverage: {
                        held: null,
                        outcomeSummary: null,
                        coveredPoints: [],
                        reasonNotHeld: null,
                        recordedAt: null,
                        recordedById: null
                    },
                    attendanceSession: null,
                    attendanceSummary: { invitedCount: 1, attendedCount: 0, checkedInCount: 0, checkedOutCount: 0 },
                    foodMenu: initialFoodMenu,
                    status: 'scheduled',
                    createdAt: now,
                    updatedAt: now,
                    completedAt: null
                }
                const appointmentPayload = {
                    schemaVersion: 5,
                    programId: activeProgramId,
                    departmentId: sessionPayload.departmentId,
                    assignedInterventionId: String(intervention?.id || ''),
                    smeId: participantId,
                    smeName: participantName,
                    smeEmail: participantEmail || null,
                    interventionId: sessionPayload.interventionId,
                    interventionTitle: sessionPayload.interventionTitle,
                    subInterventionId: intervention?.subInterventionId || null,
                    subInterventionTitle: intervention?.subInterventionTitle || null,
                    cycleKey: sessionPayload.cycleKey,
                    assigneeId: responsibleId,
                    assigneeName: responsibleName,
                    assigneeEmail: responsibleEmail || null,
                    assigneeRole: responsibleRole,
                    groupKey: null,
                    status: 'scheduled',
                    smeConfirmation: 'pending',
                    smeDeclineReason: null,
                    attendance: { status: 'expected', checkedInAt: null, checkedOutAt: null },
                    foodSelections: [],
                    createdAt: now,
                    updatedAt: now,
                    completedAt: null
                }
                await scheduleAppointmentSession({
                    session: sessionPayload as any,
                    invitations: [appointmentPayload as any]
                })
                message.success('Appointment added successfully!')
                closeCreateModal()
                await loadAppointments()
                return
            }

            const groupInterventions = selectedScopeInterventions
            if (!groupInterventions.length) {
                message.error('No interventions found for this group.')
                return
            }

            const assignmentsAfterAppointment = groupInterventions.filter(intervention =>
                !assignmentCanOwnAppointment({
                    date: appointmentDate.toDate(),
                    participantId: intervention?.participantId || intervention?.beneficiaryId,
                    interventionId: intervention?.interventionId,
                    programId: activeProgramId,
                    departmentId: intervention?.departmentId,
                    assigneeId: intervention?.assigneeId,
                    cycleKey: getCycleStorageKey(intervention) || null,
                    subInterventionId: intervention?.subInterventionId || null
                }, intervention)
            )
            if (assignmentsAfterAppointment.length) {
                message.error('The appointment date cannot be earlier than the selected assignment date.')
                return
            }

            const template = groupInterventions[0]

            if (!template) {
                message.error('No valid group intervention found.')
                return
            }

            const assignmentsWithoutResponsiblePeople = groupInterventions.filter(
                intervention => !String(intervention?.assigneeId || '').trim()
            )
            if (assignmentsWithoutResponsiblePeople.length) {
                message.error(
                    `${assignmentsWithoutResponsiblePeople.length} selected intervention(s) have no responsible assignee. Assign them before scheduling this appointment.`
                )
                return
            }

            const groupClashMessage = await checkScheduleClash({
                assigneeId: String(template?.assigneeId || '').trim(),
                startsAt: startMoment.toDate(),
                endsAt: endMoment.toDate()
            })
            if (groupClashMessage) {
                message.error(groupClashMessage)
                return
            }

            const resolvedGroupKey = getSchedulableGroupKey(template) || pickedGroupKey
            const resolvedCycleKey = getCycleStorageKey(template)

            if (!resolvedGroupKey) {
                message.error('Could not resolve a valid group key for this appointment.')
                return
            }

            const invitations: any[] = []
            const now = Timestamp.now()
            const startAt = Timestamp.fromDate(values.startTime.toDate())
            const endAt = Timestamp.fromDate(values.endTime.toDate())
            const appointmentGroupKey = buildAppointmentGroupKey({
                groupKey: resolvedGroupKey,
                date,
                startTime: values.startTime.toDate(),
                endTime: values.endTime.toDate(),
                assigneeId: String(template?.assigneeId || '').trim()
            })
            const existingKeySet = new Set(
                appointments.map(a => `${a.participantId}__${a.date}__${formatTime(a.startTime)}`)
            )

            let created = 0
            let skipped = 0

            for (const ai of groupInterventions) {
                const participantId = String(ai?.participantId || ai?.beneficiaryId || '')
                if (!participantId) continue

                const key = `${participantId}__${date}__${startTimeStr}`
                if (existingKeySet.has(key)) {
                    skipped += 1
                    continue
                }

                const participantName = String(ai?.participantName || ai?.beneficiaryName || '')
                const participantEmail = await resolveParticipantEmail({
                    participantId,
                    participantEmail:
                        ai?.participantEmail ||
                        ai?.beneficiaryEmail ||
                        ai?.email ||
                        ''
                })

                const interventionId = String(
                    ai?.interventionId || ai?.id || template?.interventionId || template?.id || ''
                )

                const interventionTitle = String(
                    template?.interventionTitle ||
                    template?.title ||
                    ai?.interventionTitle ||
                    ai?.title ||
                    ''
                )

                const responsibleRole = norm(ai?.assigneeRole) === 'operations'
                    ? 'operations'
                    : 'coordinator'
                const responsibleId = String(ai?.assigneeId || '').trim()
                const responsibleName = String(
                    ai?.assigneeName ||
                    ai?.assignedToName ||
                    ''
                ).trim()
                const responsibleEmail = String(ai?.assigneeEmail || '').trim().toLowerCase()

                const payload = {
                    schemaVersion: 5,
                    programId: activeProgramId,
                    departmentId: String(ai?.departmentId || template?.departmentId || user.departmentId || ''),
                    assignedInterventionId: String(ai?.id || ''),
                    smeId: participantId,
                    smeName: participantName,
                    smeEmail: participantEmail || null,
                    interventionId,
                    interventionTitle,
                    subInterventionId: ai?.subInterventionId || null,
                    subInterventionTitle: ai?.subInterventionTitle || null,
                    cycleKey: resolvedCycleKey || null,
                    assigneeId: responsibleId,
                    assigneeName: responsibleName,
                    assigneeEmail: responsibleEmail || null,
                    assigneeRole: responsibleRole,
                    groupKey: resolvedGroupKey,
                    status: 'scheduled',
                    smeConfirmation: 'pending',
                    smeDeclineReason: null,
                    attendance: { status: 'expected', checkedInAt: null, checkedOutAt: null },
                    foodSelections: [],
                    createdAt: now,
                    updatedAt: now,
                    completedAt: null
                }

                invitations.push(payload)
                existingKeySet.add(key)
                created += 1
            }

            if (created === 0) {
                message.warning(
                    skipped > 0
                        ? `Nothing created (all ${skipped} already had an appointment at that slot).`
                        : 'Nothing created.'
                )
                return
            }

            const sessionPayload = {
                schemaVersion: 5,
                programId: activeProgramId,
                departmentId: String(template?.departmentId || user.departmentId || ''),
                interventionId: String(template?.interventionId || template?.id || ''),
                interventionTitle: String(template?.interventionTitle || template?.title || ''),
                cycleKey: resolvedCycleKey || null,
                groupKey: resolvedGroupKey,
                sessionType: 'group',
                assigneeId: String(template?.assigneeId || ''),
                assigneeName: String(template?.assigneeName || template?.assignedToName || ''),
                assigneeEmail: String(template?.assigneeEmail || '').trim().toLowerCase() || null,
                assigneeRole: norm(template?.assigneeRole) === 'operations' ? 'operations' : 'coordinator',
                title: sessionTitle,
                startAt,
                endAt,
                deliveryMethod: values.deliveryMethod,
                location: values.deliveryMethod === 'in_person' ? appointmentLocation || null : null,
                meetingLink: values.deliveryMethod === 'virtual' ? values.meetingLink || null : null,
                plannedTopics,
                plannedCoverage,
                coverage: { held: null, outcomeSummary: null, coveredPoints: [], reasonNotHeld: null, recordedAt: null, recordedById: null },
                attendanceSession: null,
                attendanceSummary: { invitedCount: created, attendedCount: 0, checkedInCount: 0, checkedOutCount: 0 },
                foodMenu: initialFoodMenu,
                status: 'scheduled',
                createdAt: now,
                updatedAt: now,
                completedAt: null
            }

            await scheduleAppointmentSession({ session: sessionPayload as any, invitations })
            message.success(`Scheduled ${created} appointment(s) for the group.${skipped ? ` Skipped ${skipped}.` : ''}`)
            closeCreateModal()
            await loadAppointments()
        } catch (e) {
            console.error(e)
            message.error(
                e instanceof AppointmentSessionAlreadyExistsError
                    ? 'This appointment already exists. No duplicate was created.'
                    : 'Failed to add appointment(s).'
            )
        } finally {
            setLoading(false)
        }
    }

    const openEdit = (appt: Appt) => {
        if (isCoverageOnly(appt)) {
            message.warning('This meeting is more than 48 hours past its end time. Record coverage as held or not held instead.')
            return
        }
        const existingLocation =
            appt.deliveryMethod === 'in_person'
                ? String(appt.location || '').trim()
                : ''

        setSelectedAppt(appt)

        editForm.setFieldsValue({
            deliveryMethod: appt.deliveryMethod,
            startsAt: tsToDayjs(appt.startTime, appt.date),
            endsAt: tsToDayjs(appt.endTime, appt.date),
            meetingLink: appt.meetingLink || '',
            location:
                appt.deliveryMethod === 'in_person'
                    ? existingLocation || 'At Center'
                    : '',
            useDifferentLocation:
                appt.deliveryMethod === 'in_person' &&
                isDifferentAppointmentLocation(existingLocation),
            sessionTitle:
                appt.sessionTitle ||
                appt.sessionCoverage?.title ||
                appt.interventionTitle ||
                '',
            plannedTopics:
                appt.plannedTopics ||
                appt.sessionCoverage?.plannedTopics ||
                // Training sessions created before this split stored their
                // topics in plannedCoverage. Keep them editable without
                // losing that schedule information.
                normalizePointList(
                    appt.plannedCoverage || appt.sessionCoverage?.plannedCoverage || []
                ),
            plannedCoverage: normalizePointList(
                appt.plannedCoverage || appt.sessionCoverage?.plannedCoverage || []
            ).join(' ')
        })

        setEditModalOpen(true)
    }

    const acceptProposedAppointmentTime = async (appt: Appt, proposal: any) => {
        const proposalId = String(proposal?.id || '').trim()
        if (!proposalId) return

        const proposedStart = toDateSafe(proposal?.startTime)
        const proposedEnd = toDateSafe(proposal?.endTime)
        if (proposedStart && proposedEnd) {
            const clashMessage = await checkScheduleClash({
                assigneeId: String((appt as any).assigneeId || ''),
                startsAt: proposedStart,
                endsAt: proposedEnd,
                excludeSessionId: String((appt as any).appointmentSessionId || '')
            })
            if (clashMessage) {
                message.error(clashMessage)
                return
            }
        }

        setRescheduleDecisionLoading(proposalId)
        try {
            await acceptAppointmentRescheduleProposal({
                appointment: appt as any,
                proposal,
                actor: {
                    id: user?.uid || user?.id,
                    name: user?.name || user?.displayName,
                    email: user?.email
                }
            })
            message.success('Proposed time accepted. The SME must confirm the updated appointment.')
            setDetailModalOpen(false)
            setSelectedAppt(null)
            await loadAppointments()
        } catch (error: any) {
            console.error(error)
            message.error(error?.message || 'Failed to accept the proposed time.')
        } finally {
            setRescheduleDecisionLoading(null)
        }
    }

    const handleEditAppointment = async (values: any) => {
        if (!selectedAppt) return
        setEditLoading(true)

        try {
            const selectedStart = values.startsAt || values.startTime
            const selectedEnd = values.endsAt || values.endTime
            const selectedDate = values.startsAt || values.date

            if (!selectedDate || !selectedStart || !selectedEnd) {
                message.warning('Please select a valid appointment date, start time and end time.')
                return
            }

            const nextDate = dayjs(selectedDate).format('YYYY-MM-DD')
            const startParsed = selectedStart
                ? dayjs(selectedStart)
                : parseAppointmentTime(values.startTime, nextDate)
            const endParsed = selectedEnd
                ? dayjs(selectedEnd)
                : parseAppointmentTime(values.endTime, nextDate)

            if (!startParsed?.isValid() || !endParsed?.isValid()) {
                message.warning('Please select a valid appointment date, start time and end time.')
                return
            }

            if (!endParsed.isAfter(startParsed)) {
                message.warning('End time must be after start time.')
                return
            }

            const nextStartTime = startParsed.toDate()
            const nextEndTime = endParsed.toDate()
            const sessionTitle = String(values.sessionTitle || '').trim()
            const plannedTopics = usesTrainingTopicsForEditing
                ? normalizePointList(values.plannedTopics)
                : []
            const plannedCoverage = normalizePointList(values.plannedCoverage)
            const appointmentLocation =
                values.deliveryMethod === 'in_person'
                    ? String(values.location || 'At Center').trim() || 'At Center'
                    : ''
            if (!sessionTitle) {
                message.warning('Please add a session title.')
                return
            }

            if (usesTrainingTopicsForEditing && !plannedTopics.length) {
                message.warning('Please add at least one planned topic.')
                return
            }

            if (!plannedCoverage.length || !hasMinimumPlannedCoverage(plannedCoverage)) {
                message.warning('Planned coverage must contain at least 5 words.')
                return
            }

            const scheduleChanged =
                String(selectedAppt.date || '') !== nextDate ||
                formatTime(selectedAppt.startTime, selectedAppt.date) !== formatTime(nextStartTime, nextDate) ||
                formatTime(selectedAppt.endTime, selectedAppt.date) !== formatTime(nextEndTime, nextDate)
            const rescheduleReason = String(values.rescheduleReason || '').trim()

            // The pickers are disabled in this case, but the guard belongs here
            // too — a disabled input is a UI affordance, not an invariant.
            if (scheduleChanged && !canReschedule(selectedAppt)) {
                message.warning(rescheduleBlockReason(selectedAppt))
                return
            }

            if (scheduleChanged && hasStarted(selectedAppt) && !rescheduleReason) {
                message.warning('Give a reason when moving a meeting that has started or ended.')
                return
            }

            if (scheduleChanged) {
                const clashMessage = await checkScheduleClash({
                    assigneeId: String((selectedAppt as any).assigneeId || ''),
                    startsAt: nextStartTime,
                    endsAt: nextEndTime,
                    excludeSessionId: String((selectedAppt as any).appointmentSessionId || '')
                })
                if (clashMessage) {
                    message.error(clashMessage)
                    return
                }
            }

            const sessionPatch = {
                deliveryMethod: values.deliveryMethod,
                startAt: Timestamp.fromDate(nextStartTime),
                endAt: Timestamp.fromDate(nextEndTime),
                meetingLink: values.deliveryMethod === 'virtual' ? values.meetingLink || null : null,
                location: appointmentLocation || null,
                title: sessionTitle,
                plannedTopics,
                plannedCoverage,
                ...(scheduleChanged
                    ? {
                        status: 'scheduled' as Status,
                        completedAt: null,
                        attendanceSession: null,
                        scheduleHistory: arrayUnion({
                            previousStartAt: selectedAppt.startTime,
                            previousEndAt: selectedAppt.endTime,
                            nextStartAt: Timestamp.fromDate(nextStartTime),
                            nextEndAt: Timestamp.fromDate(nextEndTime),
                            reason: rescheduleReason || 'Schedule updated before the meeting started.',
                            changedAt: Timestamp.now(),
                            changedById: user?.uid || user?.id || null
                        })
                    }
                    : {}),
                updatedAt: Timestamp.now()
            }

            const targetRows = Array.isArray((selectedAppt as any)?._groupMembers)
                ? (selectedAppt as any)._groupMembers
                : [selectedAppt]
            const targetIds = Array.from(new Set(targetRows.map((row: any) => String(row.id)).filter(Boolean))) as string[]

            if (!targetIds.length) {
                message.warning('No appointments found for this edit.')
                return
            }

            if (targetIds.length > 450) {
                throw new Error('This grouped appointment is too large to update safely in one operation.')
            }

            const batch = writeBatch(db)
            batch.update(doc(db, 'appointmentSessions', String(selectedAppt.appointmentSessionId)), sessionPatch as any)
            let reconfirmationCount = 0
            targetRows.forEach((targetRow: Appt) => {
                const materialDetailsChanged =
                    String(targetRow.deliveryMethod || '') !== String(values.deliveryMethod || '') ||
                    String(targetRow.date || '') !== nextDate ||
                    formatTime(targetRow.startTime, targetRow.date) !== formatTime(nextStartTime, nextDate) ||
                    formatTime(targetRow.endTime, targetRow.date) !== formatTime(nextEndTime, nextDate) ||
                    (
                        values.deliveryMethod === 'virtual' &&
                        String(targetRow.meetingLink || '').trim() !==
                        String(values.meetingLink || '').trim()
                    ) ||
                    (
                        values.deliveryMethod === 'in_person' &&
                        String(targetRow.location || '').trim() !== appointmentLocation
                    )
                const currentConfirmation = String(targetRow.userConfirmation || 'pending').toLowerCase()
                const requiresReconfirmation = materialDetailsChanged && currentConfirmation !== 'pending'
                if (requiresReconfirmation) reconfirmationCount += 1

                batch.update(doc(db as any, 'appointments', targetRow.id), {
                    ...(materialDetailsChanged
                        ? { smeConfirmation: 'pending', smeDeclineReason: null, smeRescheduleRequest: null }
                        : {}),
                    updatedAt: Timestamp.now(),
                    ...(materialDetailsChanged && !hasStarted(targetRow)
                        ? {
                            attendance: { status: 'expected', checkedInAt: null, checkedOutAt: null }
                        }
                        : {}),
                } as any)
            })

            await withAppointmentSaveTimeout(batch.commit(), 'Updating appointment details')
            message.success(
                targetIds.length > 1
                    ? `Updated ${targetIds.length} grouped appointments.`
                    : 'Appointment updated.'
            )
            if (reconfirmationCount > 0) {
                message.info(
                    reconfirmationCount > 1
                        ? `${reconfirmationCount} SMEs must confirm the updated meeting details again.`
                        : 'The SME must confirm the updated meeting details again.'
                )
            }
            closeEditModal()
            await loadAppointments()
        } catch (e: any) {
            console.error(e)
            message.error(e?.message || 'Failed to update appointment.')
        } finally {
            setEditLoading(false)
        }
    }

    const cancelAppointment = async (appt: Appt) => {
        if (!user?.email) {
            message.error('You must be logged in.')
            return
        }
        if (isCoverageOnly(appt)) {
            message.warning('This meeting is more than 48 hours past its end time. Record coverage as held or not held instead.')
            return
        }
        // People already checked in: it happened, at least in part. Record coverage instead of cancelling.
        if (attendanceEvidence(appt).checkedIn > 0) {
            message.warning('SMEs have already checked in to this meeting, so it can’t be cancelled. Record its coverage instead.')
            return
        }
        try {
            const now = Timestamp.now()
            const correctionReason = hasStarted(appt)
                ? window.prompt('Why is this meeting being cancelled after it started or ended?')?.trim()
                : ''
            if (hasStarted(appt) && !correctionReason) return
            const patch = { status: 'cancelled' as Status, updatedAt: now, completedAt: hasStarted(appt) ? now : null }
            const sessionPatch = hasStarted(appt)
                ? {
                    ...patch,
                    attendanceSession: null,
                    coverage: { held: false, outcomeSummary: null, coveredPoints: [], reasonNotHeld: correctionReason, recordedAt: now, recordedById: user?.uid || user?.id || null }
                }
                : patch

            const isGroupedRow =
                (appt as any)?._displayType === 'group' &&
                Array.isArray((appt as any)?._groupMembers) &&
                (appt as any)._groupMembers.length > 0

            if (isGroupedRow) {
                const members = (appt as any)._groupMembers as Appt[]
                const batch = writeBatch(db)

                members.forEach(member => {
                    batch.update(doc(db, 'appointments', member.id), patch as any)
                })
                batch.update(doc(db, 'appointmentSessions', String(appt.appointmentSessionId)), sessionPatch as any)

                await batch.commit()

                setAppointments(prev =>
                    prev.map(a =>
                        members.some(member => member.id === a.id)
                            ? { ...a, status: 'cancelled' }
                            : a
                    )
                )

                if (selectedAppt && members.some(member => member.id === selectedAppt.id)) {
                    setSelectedAppt({
                        ...selectedAppt,
                        status: 'cancelled'
                    })
                }

                message.success(`Cancelled ${members.length} grouped appointment(s).`)
                return
            }

            const batch = writeBatch(db)
            batch.update(doc(db, 'appointments', appt.id), patch as any)
            batch.update(doc(db, 'appointmentSessions', String(appt.appointmentSessionId)), sessionPatch as any)
            await batch.commit()

            setAppointments(prev =>
                prev.map(a => (a.id === appt.id ? { ...a, status: 'cancelled' } : a))
            )

            if (selectedAppt?.id === appt.id) {
                setSelectedAppt({
                    ...selectedAppt,
                    status: 'cancelled'
                })
            }

            message.success('Appointment cancelled.')
        } catch (e) {
            console.error(e)
            message.error('Failed to cancel appointment.')
        }
    }



    const rowMatchesFilters = (row: any) => {
        const members: Appt[] = row?._displayType === 'group' && Array.isArray(row._groupMembers) ? row._groupMembers : [row]
        if (filterDelivery && row.deliveryMethod !== filterDelivery) return false
        if (filterParticipant && !members.some(member => member.participantId === filterParticipant)) return false
        if (filterDateRange) {
            const d = dayjs(row.date, 'YYYY-MM-DD')
            if (!d.isBetween(filterDateRange[0], filterDateRange[1], 'day', '[]')) return false
        }
        return filterStatus === 'all' || filterStatus === derivedStatus(row)
    }

    const sortedAppointments = useMemo(() => {
        return [...appointments].sort((a, b) => {
            const da = dayjs(`${a.date} ${formatTime(a.startTime)}`, 'YYYY-MM-DD HH:mm')
            const dbb = dayjs(`${b.date} ${formatTime(b.startTime)}`, 'YYYY-MM-DD HH:mm')
            if (!da.isValid() && !dbb.isValid()) return String(a.id).localeCompare(String(b.id))
            if (!da.isValid()) return 1
            if (!dbb.isValid()) return -1

            return dbb.valueOf() - da.valueOf() || String(a.id).localeCompare(String(b.id))
        })
    }, [appointments])

    const allDisplayAppointments = useMemo(() => {
        const map = new Map<string, any>()

        sortedAppointments.forEach(appt => {
            const appointmentGroupKey = getAppointmentGroupKey(appt as any)
            const isGroup = Boolean(appt.isGroupAppointment && appointmentGroupKey)

            if (!isGroup) {
                map.set(`single-${appt.id}`, {
                    ...appt,
                    _displayType: 'single'
                })
                return
            }

            const storedCycleKey = String((appt as any).cycleKey || '').trim()
            const dateCycleKey = dayjs(appt.date, 'YYYY-MM-DD', true).isValid()
                ? dayjs(appt.date, 'YYYY-MM-DD').format('YYYY-MM')
                : ''
            const displayCycleKey = formatCycleLabel(storedCycleKey) ? storedCycleKey : dateCycleKey
            const displayGroupKey = [
                'synthetic',
                String(appt.assigneeId || 'no-assignee'),
                String(appt.programId || 'no-program'),
                String(appt.departmentId || 'no-department'),
                String(appt.interventionId || appt.groupTemplateId || 'unknown-intervention'),
                displayCycleKey || String(appt.groupKey || 'single-cycle')
            ].join('__')
            const key = `group-${appointmentGroupKey}`

            if (!map.has(key)) {
                map.set(key, {
                    ...appt,
                    _displayType: 'group',
                    _groupMembers: [appt],
                    _groupKind: (appt as any).syntheticGroup ? 'grouped_by_cycle' : 'grouped_assignment',
                    _cycleKey: displayCycleKey || (appt as any).cycleKey || '',
                    participantName: `${appt.groupParticipantCount || 1} Participants`,
                    participantId: displayGroupKey || appt.groupKey || appt.participantId,
                    participantEmail: '',
                    attendanceSummary: {
                        count: 0,
                        checkedInEmails: []
                    }
                })
            } else {
                const existing = map.get(key)
                existing._groupMembers.push(appt)
            }
        })

        return Array.from(map.values()).map(row => {
            if (row._displayType !== 'group') return row

            const memberBySmeId = new Map<string, Appt>()
                ; ((row._groupMembers || []) as Appt[]).forEach(member => {
                    const key = memberKeyOf(member)
                    if (!key) return
                    const existing = memberBySmeId.get(key)
                    // One member (an SME, or one of a training SME's people) has one
                    // invitation per session. Where old data has duplicate documents,
                    // retain the record with a meaningful response rather than
                    // counting the member twice.
                    const existingIsConfirmed = String(existing?.userConfirmation || '').toLowerCase() === 'confirmed'
                    const memberIsConfirmed = String(member.userConfirmation || '').toLowerCase() === 'confirmed'
                    if (!existing || (!existingIsConfirmed && memberIsConfirmed)) {
                        memberBySmeId.set(key, member)
                    }
                })
            const everyMember = Array.from(memberBySmeId.values())
                .sort((a, b) => String(a.participantName || '').localeCompare(String(b.participantName || '')))
            // Someone withdrawn from the session (Change who's invited) keeps a cancelled
            // invitation; leave them out unless the whole session was cancelled.
            const activeMembers = everyMember.filter(member => member.status !== 'cancelled')
            const members = activeMembers.length ? activeMembers : everyMember

            const allEmails = members
                .map((m: Appt) => m.participantEmail)
                .filter(Boolean)

            const checkedIn = members
                .filter((m: Appt) =>
                    ['attended', 'checked-in', 'checked-out'].includes(String((m as any)?.attendance?.status || ''))
                )
                .map((m: Appt) => m.participantEmail || memberKeyOf(m))
                .filter(Boolean)
            const checkedOut = members
                .filter((m: Appt) => Boolean((m as any)?.attendance?.checkedOutAt))
                .map((m: Appt) => m.participantEmail || memberKeyOf(m))
                .filter(Boolean)
            const checkedInMemberKeys = members
                .filter((m: Appt) =>
                    ['attended', 'checked-in', 'checked-out'].includes(String((m as any)?.attendance?.status || ''))
                )
                .map(memberKeyOf)
                .filter(Boolean)
            const checkedOutMemberKeys = members
                .filter((m: Appt) => Boolean((m as any)?.attendance?.checkedOutAt))
                .map(memberKeyOf)
                .filter(Boolean)

            const sessionOwner =
                members.find((m: Appt) => m.attendanceSession?.qrUrl) ||
                members[0]

            const anyCancelled = members.some((m: Appt) => m.status === 'cancelled' || m.status === 'postponed')
            const anyCompleted = members.some((m: Appt) => m.status === 'completed')
            const anyInProgress = members.some((m: Appt) => {
                if (m.status === 'in_progress') return true
                if (isQrSessionActive(m)) return true
                if (hasStarted(m) && !hasEnded(m) && m.status !== 'completed' && m.status !== 'cancelled' && m.status !== 'postponed') return true
                return false
            })

            let aggregateStatus: Status = 'scheduled'

            if (anyInProgress) {
                aggregateStatus = 'in_progress'
            } else if (
                members.every(
                    (m: Appt) => m.status === 'completed' || m.status === 'cancelled' || m.status === 'postponed'
                ) &&
                members.some((m: Appt) => m.status === 'completed')
            ) {
                aggregateStatus = 'completed'
            } else if (
                members.every((m: Appt) => m.status === 'cancelled' || m.status === 'postponed')
            ) {
                aggregateStatus = 'cancelled'
            }
            return {
                ...row,
                id: sessionOwner.id,
                status: aggregateStatus,
                participantName: `${new Set(members.map(memberKeyOf).filter(Boolean)).size || members.length} Participants`,
                _groupMembers: members,
                attendanceSummary: {
                    count: new Set(checkedIn).size,
                    checkedOutCount: new Set(checkedOut).size,
                    currentlyPresentCount: Math.max(new Set(checkedIn).size - new Set(checkedOut).size, 0),
                    checkedInEmails: Array.from(new Set(checkedIn)),
                    checkedOutEmails: Array.from(new Set(checkedOut)),
                    checkedInMemberKeys: Array.from(new Set(checkedInMemberKeys)),
                    checkedOutMemberKeys: Array.from(new Set(checkedOutMemberKeys))
                },
                _groupEmails: allEmails,
                _groupParticipantNames: members.map((m: Appt) => m.participantName),
                attendanceSession: sessionOwner.attendanceSession,
                attendanceSessionGroupEmails:
                    sessionOwner.attendanceSessionGroupEmails || Array.from(new Set(allEmails)),
                attendanceSessionGroupParticipantIds:
                    sessionOwner.attendanceSessionGroupParticipantIds ||
                    Array.from(new Set(members.map((m: Appt) => String(m.participantId || '').trim()).filter(Boolean))),
                attendanceSessionGroupNames:
                    sessionOwner.attendanceSessionGroupNames ||
                    members.map((m: Appt) => m.participantName)
            }
        })
    }, [sortedAppointments, clockNow])

    const coverageTopicCatalog = useMemo(() => buildCoverageTopicCatalog(
        allDisplayAppointments.flatMap(row => [
            ...(row.plannedTopics || row.sessionCoverage?.plannedTopics || []),
            ...(row.sessionCoverage?.latest?.coveredPoints || [])
        ])
    ), [allDisplayAppointments])

    const groupedDisplayAppointments = useMemo(
        () => allDisplayAppointments.filter(rowMatchesFilters),
        [allDisplayAppointments, clockNow, filterDelivery, filterParticipant, filterDateRange, filterStatus] // eslint-disable-line react-hooks/exhaustive-deps
    )

    useEffect(() => {
        const checkoutId = String(searchParams.get('checkout') || '').trim()
        const appointmentId = checkoutId || String(searchParams.get('coverage') || '').trim()
        const requestKey = `${checkoutId ? 'checkout' : 'coverage'}:${appointmentId}`
        if (!appointmentId) {
            coverageQueryHandledRef.current = ''
            return
        }
        if (coverageQueryHandledRef.current === requestKey) return
        if (appointmentsLoading || assignedLoading || coordinatorLoading) return

        const target = groupedDisplayAppointments.find(appointment => {
            if (String(appointment.id || '') === appointmentId) return true
            const members = Array.isArray((appointment as any)._groupMembers)
                ? (appointment as any)._groupMembers as Appt[]
                : []
            return members.some(member => String(member.id || '') === appointmentId)
        })
        if (!target) return

        coverageQueryHandledRef.current = requestKey
        if (checkoutId) {
            setSelectedAppt(target as Appt)
            setDetailModalTab('members')
            setDetailModalOpen(true)
        } else {
            openCoverage(target as Appt)
        }
        const nextParams = new URLSearchParams(searchParams)
        nextParams.delete('coverage')
        nextParams.delete('checkout')
        setSearchParams(nextParams, { replace: true })
    }, [
        appointmentsLoading,
        assignedLoading,
        coordinatorLoading,
        groupedDisplayAppointments,
        searchParams,
        setSearchParams
    ])


    const participantOptions = useMemo(() => {
        const m = new Map<string, string>()
        appointments.forEach(a => {
            if (a.participantId && !m.has(a.participantId)) m.set(a.participantId, a.participantName || a.participantId)
        })
        return Array.from(m.entries()).map(([id, name]) => ({ id, name }))
    }, [appointments])

    const getDisplayRowMembers = (appt: Appt): Appt[] => {
        const members = (appt as any)?._groupMembers
        return Array.isArray(members) && members.length ? members : [appt]
    }



    const canCancel = (r: Appt) =>
        !isCoverageOnly(r) && !['completed', 'cancelled', 'postponed'].includes(derivedStatus(r))

    // Change who's invited: a group session's guest list, until coverage is recorded.
    const [changingInvitees, setChangingInvitees] = useState<Appt | null>(null)
    const canChangeInvitees = (r: Appt) =>
        (r as any)?._displayType === 'group' && !!(r as any).appointmentSessionId && canCancel(r) && !r.sessionCoverage?.latest

    const inviteeMembersOf = (r: Appt): InviteeMember[] =>
        getDisplayRowMembers(r).map(member => ({
            id: member.id,
            smeId: String(member.participantId || ''),
            attendeeId: (member as any).attendeeId || null,
            name: member.participantName || 'SME',
            email: memberEmailOf(member, participantEmails) || undefined,
            checkedIn: isAttendedRecord((member as any).attendance) || !!(member as any).attendance?.checkedInAt
        }))

    /**
     * A programme group session can invite the other SMEs of its grouped
     * intervention (the same group key the booking used), each with an
     * invitation built the way group booking builds one. Training sessions
     * find their people in the dialog itself.
     */
    const programmeCandidatesOf = (r: Appt): InviteeCandidate[] => {
        if (isTrainingInterventionId(r.interventionId)) return []
        const groupKey = String((r as any).groupKey || '').trim()
        if (!groupKey) return []
        const seen = new Set<string>()
        return assignedInterventions
            .filter(ai => isEligibleForGroupScheduling(ai) && isGroupedIntervention(ai) && !isCatchingUp(ai) && getSchedulableGroupKey(ai) === groupKey)
            .flatMap(ai => {
                const participantId = String(ai?.participantId || ai?.beneficiaryId || '').trim()
                if (!participantId || seen.has(participantId)) return []
                seen.add(participantId)
                const name = String(ai?.participantName || ai?.beneficiaryName || participantId)
                const email = String(participantEmails[participantId] || ai?.participantEmail || ai?.beneficiaryEmail || ai?.email || '').trim()
                return [{
                    key: participantId,
                    name,
                    detail: email || undefined,
                    draft: () => ({
                        schemaVersion: 5,
                        programId: r.programId,
                        departmentId: String(ai?.departmentId || r.departmentId || ''),
                        assignedInterventionId: String(ai?.id || ''),
                        smeId: participantId,
                        smeName: name,
                        smeEmail: email || null,
                        interventionId: String(ai?.interventionId || r.interventionId || ''),
                        interventionTitle: String(r.interventionTitle || ai?.interventionTitle || ai?.title || ''),
                        subInterventionId: ai?.subInterventionId || null,
                        subInterventionTitle: ai?.subInterventionTitle || null,
                        cycleKey: (r as any).cycleKey ?? null,
                        // The session's facilitator and linkage are applied when the invitation is written.
                        assigneeId: String(r.assigneeId || ''),
                        assigneeName: String(r.assigneeName || ''),
                        assigneeEmail: r.assigneeEmail || null,
                        assigneeRole: (r as any).assigneeRole === 'operations' ? 'operations' : 'coordinator',
                        groupKey,
                        status: 'scheduled',
                        smeConfirmation: 'pending',
                        smeDeclineReason: null,
                        attendance: { status: 'expected', checkedInAt: null, checkedOutAt: null },
                        foodSelections: [],
                        completedAt: null
                    } as InvitationDraft)
                }]
            })
    }


    const pageLoading = coordinatorLoading || appointmentsLoading || assignedLoading
    const isInitialPageLoading = pageLoading && appointments.length === 0
    const hasAppointmentFilters = Boolean(
        filterDelivery || filterParticipant || filterDateRange || filterStatus !== 'all'
    )

    /** The open appointment's tabs (overview, members, coverage, food), shown in the side panel. */
    const detailBody = (
        <>
            {selectedAppt ? (
                <>
                    <div style={{ marginBottom: 14 }}>
                        <SetupSegmented
                            fullWidth
                            value={detailModalTab}
                            onChange={value => setDetailModalTab(value)}
                            // Phones drop the icons so the tabs share the width evenly.
                            options={[
                                { label: 'Overview', value: 'overview' as const, icon: <AppstoreOutlined /> },
                                {
                                    label: `Members (${getDisplayRowMembers(selectedAppt).length})`,
                                    value: 'members' as const,
                                    icon: <TeamOutlined />
                                },
                                { label: 'Coverage', value: 'coverage' as const, icon: <FileDoneOutlined /> },
                                ...(canSeeSessionBrief ? [{ label: 'Brief', value: 'brief' as const, icon: <BulbOutlined /> }] : []),
                                ...(hasConfiguredFoodMenu(selectedAppt)
                                    ? [{ label: 'Food Menu', value: 'food' as const, icon: <BookOutlined /> }]
                                    : [])
                            ].map(option => (screens.md ? option : { ...option, icon: undefined }))}
                        />
                    </div>

                    {detailModalTab === 'overview' && (selectedAppt as any)?._displayType === 'group' && (() => {
                        const stats = getAttendanceCounts(selectedAppt)

                        if (!hasQrAttendance(selectedAppt)) {
                            return (
                                <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
                                    <Col xs={12} md={8}>
                                        <MetricTile
                                            icon={<TeamOutlined />}
                                            tone='info'
                                            title='RSVP Confirmed'
                                            value={`${stats.confirmed}/${stats.total}`}
                                        />
                                    </Col>
                                    <Col xs={0} md={8}>
                                        <MetricTile
                                            icon={<CheckCircleOutlined />}
                                            tone='success'
                                            title='Meeting Outcome'
                                            value={meetingOutcomeLabel(selectedAppt)}
                                        />
                                    </Col>
                                    <Col xs={12} md={8}>
                                        <MetricTile
                                            icon={<UserOutlined />}
                                            tone='warning'
                                            title='SME Attendance'
                                            value={smeAttendanceLabel(getSmeAttendanceOutcome(selectedAppt))}
                                        />
                                    </Col>
                                </Row>
                            )
                        }

                        /*
                          Each tile is measured against the population the
                          number actually belongs to.

                          Checked Out previously read "0/29 invited", which
                          is unanswerable — someone who never arrived cannot
                          check out. Its denominator is the people who
                          checked in.
                        */
                        const pct = (part: number, whole: number) =>
                            whole > 0 ? Math.round((part / whole) * 100) : null

                        const turnout = pct(stats.checkedIn, stats.total)
                        const followThrough = pct(stats.checkedIn, stats.confirmed)
                        const noShows = Math.max(stats.confirmed - stats.checkedIn, 0)
                        const isGroupRow = (selectedAppt as any)?._displayType === 'group'

                        return (
                            <Row gutter={[8, 8]} style={{ marginBottom: 12 }}>
                                <Col xs={12} md={isGroupRow ? 6 : 6}>
                                    <MetricTile
                                        icon={<TeamOutlined />}
                                        tone='info'
                                        title='RSVP Confirmed'
                                        value={`${stats.confirmed}/${stats.total}`}
                                        subtitle='of those invited'
                                    />
                                </Col>

                                <Col xs={12} md={6}>
                                    <MetricTile
                                        icon={<LoginOutlined />}
                                        tone='success'
                                        title='Checked In'
                                        value={`${stats.checkedIn}/${stats.total}`}
                                        subtitle={turnout === null ? 'of those invited' : `${turnout}% of those invited`}
                                    />
                                </Col>

                                <Col xs={12} md={6}>
                                    <MetricTile
                                        icon={<LogoutOutlined />}
                                        tone='warning'
                                        title='Checked Out'
                                        value={`${stats.checkedOut}/${stats.checkedIn}`}
                                        subtitle='of those who checked in'
                                    />
                                </Col>

                                <Col xs={12} md={6}>
                                    <MetricTile
                                        icon={<ClockCircleOutlined />}
                                        tone='info'
                                        title='Still Present'
                                        value={stats.currentlyPresent}
                                        subtitle='checked in, not yet out'
                                    />
                                </Col>

                                {/*
                                      Follow-through, for group bookings only.

                                      Measured against SMEs who confirmed rather
                                      than everyone invited: confirming is the
                                      commitment, so a confirmed SME who never
                                      arrived is the one worth chasing. Turnout
                                      against the full invite list is on the
                                      Checked In tile, so both readings are
                                      available without conflating them.
                                    */}
                                {isGroupRow ? (
                                    <Col xs={24}>
                                        <MetricTile
                                            icon={<CheckCircleOutlined />}
                                            tone={
                                                followThrough === null
                                                    ? 'neutral'
                                                    : followThrough >= 80
                                                        ? 'success'
                                                        : followThrough >= 50
                                                            ? 'warning'
                                                            : 'danger'
                                            }
                                            title='Attendance follow-through'
                                            value={followThrough === null ? '—' : `${followThrough}%`}
                                            subtitle={
                                                stats.confirmed === 0
                                                    ? 'No SME confirmed this session yet'
                                                    : `${stats.checkedIn} of ${stats.confirmed} who confirmed attended · ${noShows} did not follow through`
                                            }
                                        />
                                    </Col>
                                ) : null}
                            </Row>
                        )
                    })()}

                    {detailModalTab === 'overview' && (selectedAppt as any)?._displayType === 'group' ? (
                        <Space wrap style={{ marginBottom: 12 }}>
                            <Tag color={(selectedAppt as any)._groupKind === 'grouped_assignment' ? 'purple' : 'cyan'}>
                                {(selectedAppt as any)._groupKind === 'grouped_assignment'
                                    ? 'Grouped Assignment'
                                    : 'Grouped by Cycle'}
                            </Tag>

                        </Space>
                    ) : null}

                    {detailModalTab === 'overview' && (() => {
                        const st = displayStatus(selectedAppt)
                        const dStatus = derivedStatus(selectedAppt)
                        const isGroupRow = (selectedAppt as any)?._displayType === 'group'
                        const deliveryMeta = DELIVERY_METHODS.find(m => m.value === selectedAppt.deliveryMethod)
                        const rsvp = String(selectedAppt.userConfirmation || '').toLowerCase()
                        const tone =
                            dStatus === 'completed'
                                ? 'is-completed'
                                : ['cancelled', 'postponed'].includes(dStatus) || rsvp === 'declined'
                                    ? 'is-cancelled'
                                    : dStatus === 'awaiting_coverage' || rsvp === 'pending' || !rsvp
                                        ? 'is-pending'
                                        : 'is-accepted'
                        const note =
                            dStatus === 'completed'
                                ? 'This appointment is complete. Add or review its coverage in the Coverage tab.'
                                : dStatus === 'cancelled'
                                    ? 'This appointment was cancelled.'
                                    : dStatus === 'postponed'
                                        ? 'This appointment was postponed.'
                                        : dStatus === 'awaiting_coverage'
                                            ? 'The meeting has ended. Record what happened in the Coverage tab.'
                                            : rsvp === 'declined'
                                                ? 'The SME declined this appointment. Reschedule it or choose a different time.'
                                                : isGroupRow
                                                    ? 'Each SME in the group confirms individually. See the Members tab for responses.'
                                                    : rsvp === 'confirmed'
                                                        ? 'This appointment is confirmed and ready to go ahead.'
                                                        : 'This appointment is awaiting confirmation from the SME. You can still record the outcome once the meeting takes place.'
                        return (
                            <div className={`apt-detail ${tone}`}>
                                <div className='apt-detail-head'>
                                    <span className='apt-detail-icon'>
                                        {isGroupRow ? (
                                            <TeamOutlined />
                                        ) : participantPhotos[selectedAppt.participantId] ? (
                                            <Avatar shape='square' size={40} src={participantPhotos[selectedAppt.participantId]} />
                                        ) : (
                                            deliveryMeta?.icon || <UserOutlined />
                                        )}
                                    </span>
                                    <div style={{ minWidth: 0 }}>
                                        <h3>{selectedAppt.participantName || '-'}</h3>
                                        {!isGroupRow && (memberEmailOf(selectedAppt, participantEmails)) ? (
                                            <small>{memberEmailOf(selectedAppt, participantEmails)}</small>
                                        ) : null}
                                    </div>
                                    <Tag bordered color={st.color} icon={st.icon} style={{ borderRadius: 999, marginInlineEnd: 0 }}>{st.label}</Tag>
                                </div>

                                <dl className='apt-detail-meta'>
                                    <div>
                                        <dt><CalendarOutlined />Date</dt>
                                        <dd>{dayjs(selectedAppt.date).format('dddd, DD MMMM YYYY')}</dd>
                                    </div>
                                    <div>
                                        <dt><ClockCircleOutlined />Time</dt>
                                        <dd>{formatTime(selectedAppt.startTime)} — {formatTime(selectedAppt.endTime)}</dd>
                                    </div>
                                    <div>
                                        <dt>{deliveryMeta?.icon}Format</dt>
                                        <dd>{deliveryMeta?.label || '—'}</dd>
                                    </div>
                                    <div>
                                        <dt>{isGroupRow ? <TeamOutlined /> : <UserOutlined />}{isGroupRow ? 'RSVP' : 'Appointment RSVP'}</dt>
                                        <dd>
                                            {isGroupRow
                                                ? (() => {
                                                    const stats = getAttendanceCounts(selectedAppt)
                                                    return `${stats.confirmed}/${stats.total} confirmed`
                                                })()
                                                : memberRsvpTag(selectedAppt, selectedAppt, true)}
                                        </dd>
                                    </div>
                                    <div className='is-wide'>
                                        <dt><EnvironmentOutlined />Details</dt>
                                        <dd>
                                            {selectedAppt.deliveryMethod === 'virtual' ? (
                                                isApptDone(selectedAppt) ? (
                                                    <Tag color={selectedAppt.sessionCoverage?.latest?.held ? 'green' : selectedAppt.sessionCoverage?.latest?.held === false ? 'red' : 'default'}>
                                                        {selectedAppt.sessionCoverage?.latest?.held
                                                            ? 'Session completed'
                                                            : selectedAppt.sessionCoverage?.latest?.held === false
                                                                ? 'Session not held'
                                                                : 'Meeting ended'}
                                                    </Tag>
                                                ) : selectedAppt.meetingLink ? (
                                                    <a href={selectedAppt.meetingLink} target='_blank' rel='noreferrer'>
                                                        <LinkOutlined /> Join link
                                                    </a>
                                                ) : (
                                                    <Text type='secondary'>No link provided</Text>
                                                )
                                            ) : selectedAppt.deliveryMethod === 'in_person' ? (
                                                selectedAppt.location ? (
                                                    <Space>
                                                        <EnvironmentOutlined />
                                                        <span>{selectedAppt.location}</span>
                                                    </Space>
                                                ) : (
                                                    <Text type='secondary'>No location provided</Text>
                                                )
                                            ) : (
                                                <Space>
                                                    <PhoneFilled />
                                                    <span>
                                                        {(selectedAppt as any)?._displayType === 'group'
                                                            ? 'See participant list below'
                                                            : participantPhones[selectedAppt.participantId] || 'No phone on file'}
                                                    </span>
                                                </Space>
                                            )}
                                        </dd>
                                    </div>
                                </dl>

                                <p className='apt-detail-note'><InfoCircleOutlined />{note}</p>
                            </div>
                        )
                    })()}

                    {detailModalTab === 'overview' && (selectedAppt as any)?._displayType !== 'group' &&
                        (selectedAppt as any)?.smeRescheduleRequest?.status === 'proposed' &&
                        Array.isArray((selectedAppt as any)?.smeRescheduleRequest?.proposals) ? (
                        <Card
                            size="small"
                            title="SME Proposed Times"
                            style={{ marginTop: 12, borderColor: '#faad14' }}
                        >
                            <Space direction="vertical" size={10} style={{ width: '100%' }}>
                                <Text type="secondary">
                                    Decline reason: {(selectedAppt as any).smeRescheduleRequest.reasonText || selectedAppt.declineReason || '-'}
                                </Text>
                                {(selectedAppt as any).smeRescheduleRequest.proposals.map((proposal: any, index: number) => (
                                    <Card key={proposal.id || index} size="small">
                                        <Space
                                            wrap
                                            style={{ width: '100%', justifyContent: 'space-between' }}
                                        >
                                            <Text>
                                                <CalendarOutlined /> {proposal.date || '-'}{' '}
                                                <ClockCircleOutlined /> {formatTime(proposal.startTime, proposal.date)} — {formatTime(proposal.endTime, proposal.date)}
                                            </Text>
                                            <Button
                                                type="primary"
                                                size="small"
                                                loading={rescheduleDecisionLoading === String(proposal.id || '')}
                                                onClick={() => acceptProposedAppointmentTime(selectedAppt, proposal)}
                                            >
                                                Accept This Time
                                            </Button>
                                        </Space>
                                    </Card>
                                ))}
                                <Button
                                    onClick={() => {
                                        openEdit(selectedAppt)
                                        setDetailModalOpen(false)
                                    }}
                                >
                                    Choose a Different Time
                                </Button>
                            </Space>
                        </Card>
                    ) : null}

                    {/*
                            Decline reasons on the overview tab.

                            This previously only handled a single appointment, so
                            on a group booking — where each SME confirms or
                            declines individually — the reasons were recorded but
                            never shown anywhere. Groups now get one alert
                            listing who declined and why.
                        */}
                    {detailModalTab === 'overview' &&
                        (selectedAppt as any)?.smeRescheduleRequest?.status !== 'proposed' ? (() => {
                            const declineReasonOf = (row: Appt) => String(
                                row.declineReason ||
                                (row as any)?.smeDeclineReason ||
                                (row as any)?.smeRescheduleRequest?.reasonText ||
                                ''
                            ).trim()

                            const members: Appt[] = Array.isArray((selectedAppt as any)?._groupMembers)
                                ? (selectedAppt as any)._groupMembers
                                : []

                            if ((selectedAppt as any)?._displayType === 'group' && members.length) {
                                const declined = members.filter(
                                    m => String(m.userConfirmation || '').toLowerCase() === 'declined'
                                )
                                if (!declined.length) return null

                                return (
                                    <Alert
                                        type='warning'
                                        showIcon
                                        style={{ marginTop: 12 }}
                                        message={`${declined.length} SME${declined.length === 1 ? '' : 's'} declined this appointment`}
                                        description={
                                            <Space direction='vertical' size={4} style={{ width: '100%' }}>
                                                {declined.map(m => (
                                                    <Text key={m.id} style={{ fontSize: 13 }}>
                                                        <Text strong>{m.participantName || 'SME'}</Text>
                                                        {' — '}
                                                        {declineReasonOf(m) || 'No reason was provided.'}
                                                    </Text>
                                                ))}
                                            </Space>
                                        }
                                    />
                                )
                            }

                            if (String(selectedAppt.userConfirmation || '').toLowerCase() !== 'declined') return null

                            return (
                                <Alert
                                    type='warning'
                                    showIcon
                                    style={{ marginTop: 12 }}
                                    message='SME declined this appointment'
                                    description={declineReasonOf(selectedAppt) || 'No reason was provided.'}
                                />
                            )
                        })() : null}

                    {detailModalTab === 'overview' && derivedStatus(selectedAppt) === 'completed' && getSmeAttendanceOutcome(selectedAppt) === 'unverified' ? (
                        <Alert
                            type='warning'
                            showIcon
                            style={{ marginTop: 12 }}
                            message='Completed session with unverified SME attendance'
                            description='Completion records the facilitator outcome; it does not prove that the SME attended. Update Meeting Coverage to record an attended or no-show outcome.'
                        />
                    ) : null}

                    {detailModalTab === 'members' && (selectedAppt as any)?._displayType !== 'group' ? (
                        (() => {
                            const qr = hasQrAttendance(selectedAppt)
                            const timing = qr ? getAttendanceTimingForMember(selectedAppt, selectedAppt, participantEmails) : null
                            const checkedIn = Boolean((selectedAppt as any)?.attendance?.checkedInAt) || Number(selectedAppt.attendanceSummary?.count || 0) > 0
                            const checkedOut = Boolean((selectedAppt as any)?.attendance?.checkedOutAt) || Boolean(getCheckedOutEmails(selectedAppt).length)
                            const email = memberEmailOf(selectedAppt, participantEmails) || ''
                            return (
                                <div className='apt-detail is-accepted'>
                                    <div className='apt-detail-head'>
                                        <span className='apt-detail-icon'>
                                            <Avatar shape='square' size={40} src={participantPhotos[selectedAppt.participantId]}>
                                                {String(selectedAppt.participantName || '?').trim().charAt(0).toUpperCase()}
                                            </Avatar>
                                        </span>
                                        <div style={{ minWidth: 0 }}>
                                            <h3>{selectedAppt.participantName || 'SME member'}</h3>
                                            {email ? <small>{email}</small> : null}
                                        </div>
                                        <span />
                                    </div>
                                    <dl className='apt-detail-meta'>
                                        <div>
                                            <dt><CheckCircleOutlined />Appointment RSVP</dt>
                                            <dd>{memberRsvpTag(selectedAppt, selectedAppt)}</dd>
                                        </div>
                                        <div>
                                            <dt><UserOutlined />Attendance</dt>
                                            <dd>{memberAttendanceTag(selectedAppt, selectedAppt)}</dd>
                                        </div>
                                        {timing ? (
                                            <>
                                                <div>
                                                    <dt><LoginOutlined />Check-in</dt>
                                                    <dd>{timing.checkInTime}</dd>
                                                </div>
                                                <div>
                                                    <dt><LogoutOutlined />Check-out</dt>
                                                    <dd>{timing.checkOutTime}</dd>
                                                </div>
                                                {checkedIn ? (
                                                    <div className='is-wide'>
                                                        <dt><ClockCircleOutlined />Time spent</dt>
                                                        <dd>{formatMinutesSpent(timing.minutesSpent)}</dd>
                                                    </div>
                                                ) : null}
                                            </>
                                        ) : null}
                                    </dl>
                                    {qr && checkedIn && !checkedOut ? (
                                        <Button
                                            block
                                            shape='round'
                                            icon={<LogoutOutlined />}
                                            loading={checkoutLoading === `${selectedAppt.id}-${String(memberEmailOf(selectedAppt, participantEmails) || '').trim().toLowerCase()}`}
                                            onClick={() => checkOutParticipant(selectedAppt)}
                                        >
                                            Check Out
                                        </Button>
                                    ) : null}
                                </div>
                            )
                        })()
                    ) : null}

                    {detailModalTab === 'members' && (selectedAppt as any)?._displayType === 'group' && Array.isArray((selectedAppt as any)?._groupMembers) ? (
                        <>
                            <Divider style={{ margin: '14px 0' }} />
                            <Space direction='vertical' style={{ width: '100%' }} size={10}>
                                <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                                    <Text strong>Participants in this group</Text>
                                    <Space wrap>
                                        <Tag color='purple'>
                                            {(selectedAppt as any)._groupMembers.length} SME(s)
                                        </Tag>
                                        {hasQrAttendance(selectedAppt) ? (() => {
                                            const eligibility = getBulkCheckoutEligibility(selectedAppt)
                                            const eligibleCount = eligibility.eligibleMembers.length
                                            const excludedReasons = [
                                                eligibility.notCheckedInCount
                                                    ? `${eligibility.notCheckedInCount} not checked in`
                                                    : '',
                                                eligibility.alreadyCheckedOutCount
                                                    ? `${eligibility.alreadyCheckedOutCount} already checked out`
                                                    : '',
                                                eligibility.missingEmailCount
                                                    ? `${eligibility.missingEmailCount} missing email`
                                                    : ''
                                            ].filter(Boolean)

                                            return (
                                                <Space direction="vertical" size={2} align="end">
                                                    <Popconfirm
                                                        title={`Check out ${eligibleCount} eligible SME${eligibleCount === 1 ? '' : 's'}?`}
                                                        description='Only checked-in SMEs with an email who have not checked out will be updated.'
                                                        okText='Check out eligible'
                                                        cancelText='Cancel'
                                                        disabled={!eligibleCount}
                                                        onConfirm={() => checkOutAllPresent(selectedAppt)}
                                                    >
                                                        <Button
                                                            size='small'
                                                            shape='round'
                                                            icon={<LogoutOutlined />}
                                                            disabled={!eligibleCount}
                                                            loading={checkoutLoading === `${selectedAppt.id}-bulk`}
                                                        >
                                                            Check Out Eligible ({eligibleCount})
                                                        </Button>
                                                    </Popconfirm>
                                                    {eligibility.excludedCount > 0 ? (
                                                        <Text type="secondary" style={{ fontSize: 11, textAlign: 'right' }}>
                                                            {eligibility.excludedCount} excluded: {excludedReasons.join(', ')}
                                                        </Text>
                                                    ) : null}
                                                </Space>
                                            )
                                        })() : null}
                                    </Space>
                                </Space>

                                {(() => {
                                    const memberColumns: any[] = [
                                        {
                                            title: 'SME',
                                            dataIndex: 'participantName',
                                            key: 'participantName',
                                            width: 220,
                                            render: (_: any, m: Appt) => (
                                                <Space direction="vertical" size={0}>
                                                    <Text strong>{m.participantName || '-'}</Text>
                                                    <Text type="secondary" style={{ fontSize: 12 }}>
                                                        {memberEmailOf(m, participantEmails) || 'No email on file'}
                                                    </Text>
                                                </Space>
                                            )
                                        },
                                        {
                                            title: 'Appointment RSVP',
                                            dataIndex: 'userConfirmation',
                                            key: 'userConfirmation',
                                            width: 200,
                                            render: (value: UserConfirmation, m: Appt) => {
                                                // A decline is only actionable if you can see why. The
                                                // reason was previously stored but never surfaced for
                                                // group members.
                                                const declined = String(value || '').toLowerCase() === 'declined'
                                                const reason = String(
                                                    m.declineReason ||
                                                    (m as any)?.smeDeclineReason ||
                                                    (m as any)?.smeRescheduleRequest?.reasonText ||
                                                    ''
                                                ).trim()

                                                return (
                                                    <Space direction="vertical" size={2}>
                                                        {memberRsvpTag(selectedAppt, m)}
                                                        {declined ? (
                                                            <Text
                                                                type="danger"
                                                                style={{ fontSize: 12 }}
                                                                title={reason || undefined}
                                                            >
                                                                {reason || 'No reason given'}
                                                            </Text>
                                                        ) : null}
                                                    </Space>
                                                )
                                            }
                                        },
                                        {
                                            title: 'Attendance',
                                            key: 'attendanceOutcome',
                                            width: 170,
                                            render: (_: any, m: Appt) => memberAttendanceTag(selectedAppt, m)
                                        },
                                        {
                                            title: 'Check-in',
                                            key: 'checkInTime',
                                            width: 150,
                                            hidden: !hasQrAttendance(selectedAppt),
                                            render: (_: any, m: Appt) => {
                                                const timing = getAttendanceTimingForMember(selectedAppt, m, participantEmails)
                                                const checkedIn = isGroupMemberCheckedIn(selectedAppt, m, participantEmails)

                                                return (
                                                    <Space direction="vertical" size={2}>
                                                        {checkedIn ? <Tag color="green">Checked In</Tag> : <Tag>Not checked in</Tag>}
                                                        <Text type="secondary" style={{ fontSize: 12 }}>
                                                            {timing.checkInTime}
                                                        </Text>
                                                    </Space>
                                                )
                                            }
                                        },
                                        {
                                            title: 'Checkout',
                                            key: 'checkOutTime',
                                            width: 150,
                                            hidden: !hasQrAttendance(selectedAppt),
                                            render: (_: any, m: Appt) => {
                                                const timing = getAttendanceTimingForMember(selectedAppt, m, participantEmails)
                                                const checkedOut = isGroupMemberCheckedOut(selectedAppt, m, participantEmails)

                                                return (
                                                    <Space direction="vertical" size={2}>
                                                        {checkedOut ? <Tag color="default">Checked Out</Tag> : <Tag color="gold">Not Out</Tag>}
                                                        <Text type="secondary" style={{ fontSize: 12 }}>
                                                            {timing.checkOutTime}
                                                        </Text>
                                                    </Space>
                                                )
                                            }
                                        },
                                        {
                                            title: 'Time Spent',
                                            key: 'timeSpent',
                                            width: 120,
                                            hidden: !hasQrAttendance(selectedAppt),
                                            render: (_: any, m: Appt) => {
                                                const timing = getAttendanceTimingForMember(selectedAppt, m, participantEmails)

                                                return (
                                                    <Text strong>
                                                        {formatMinutesSpent(timing.minutesSpent)}
                                                    </Text>
                                                )
                                            }
                                        },
                                        {
                                            title: 'Action',
                                            key: 'action',
                                            width: 140,
                                            hidden: !hasQrAttendance(selectedAppt),
                                            fixed: screens.md ? 'right' : undefined,
                                            render: (_: any, m: Appt) => {
                                                const checkedIn = isGroupMemberCheckedIn(selectedAppt, m, participantEmails)
                                                const checkedOut = isGroupMemberCheckedOut(selectedAppt, m, participantEmails)

                                                const targetEmail = String(memberEmailOf(m, participantEmails))
                                                    .trim()
                                                    .toLowerCase()

                                                const loadingKey = `${selectedAppt?.id}-${targetEmail}`

                                                return (
                                                    <Button
                                                        size="small"
                                                        shape="round"
                                                        icon={<LogoutOutlined />}
                                                        disabled={!checkedIn || checkedOut || !selectedAppt}
                                                        loading={checkoutLoading === loadingKey}
                                                        onClick={() => selectedAppt && checkOutParticipant(selectedAppt, m)}
                                                    >
                                                        Check Out
                                                    </Button>
                                                )
                                            }
                                        }
                                    ]
                                    const colOf = (key: string) => memberColumns.find(c => c.key === key)
                                    return (
                                        <List
                                            dataSource={(selectedAppt as any)._groupMembers as Appt[]}
                                            pagination={{ pageSize: 6, size: 'small', hideOnSinglePage: true, align: 'center', showSizeChanger: false }}
                                            renderItem={(m: Appt) => {
                                                const qr = hasQrAttendance(selectedAppt)
                                                const timing = qr ? getAttendanceTimingForMember(selectedAppt, m, participantEmails) : null
                                                const checkedIn = qr && isGroupMemberCheckedIn(selectedAppt, m, participantEmails)
                                                const checkedOut = qr && isGroupMemberCheckedOut(selectedAppt, m, participantEmails)
                                                const email = memberEmailOf(m, participantEmails) || 'No email on file'
                                                const targetEmail = String(memberEmailOf(m, participantEmails)).trim().toLowerCase()
                                                return (
                                                    <div
                                                        style={{
                                                            border: '1px solid rgba(128,128,128,0.28)',
                                                            borderRadius: 12,
                                                            padding: '8px 12px',
                                                            marginBottom: 8,
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: 12,
                                                            flexWrap: 'wrap'
                                                        }}
                                                    >
                                                        <Avatar size={32} src={participantPhotos[m.participantId]} style={{ flexShrink: 0 }}>
                                                            {String(m.participantName || '?').trim().charAt(0).toUpperCase()}
                                                        </Avatar>
                                                        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                                                            <Text strong ellipsis style={{ display: 'block' }}>{m.participantName || '-'}</Text>
                                                            <Text type='secondary' ellipsis style={{ display: 'block', fontSize: 12 }}>{email}</Text>
                                                        </div>
                                                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                                                            {colOf('userConfirmation')?.render(m.userConfirmation, m)}
                                                            {memberAttendanceTag(selectedAppt, m)}
                                                            {timing && (checkedIn || checkedOut) ? (
                                                                <Text type='secondary' style={{ fontSize: 12 }}>
                                                                    {timing.checkInTime} – {timing.checkOutTime} · {formatMinutesSpent(timing.minutesSpent)}
                                                                </Text>
                                                            ) : null}
                                                        </div>
                                                        {checkedIn && !checkedOut ? (
                                                            <Button
                                                                size='small'
                                                                shape='round'
                                                                icon={<LogoutOutlined />}
                                                                style={{ marginLeft: 'auto' }}
                                                                loading={checkoutLoading === `${selectedAppt?.id}-${targetEmail}`}
                                                                onClick={() => checkOutParticipant(selectedAppt, m)}
                                                            >
                                                                Check Out
                                                            </Button>
                                                        ) : null}
                                                    </div>
                                                )
                                            }}
                                        />
                                    )
                                })()}
                            </Space>
                        </>
                    ) : null}

                    {detailModalTab === 'food' && hasConfiguredFoodMenu(selectedAppt) ? (
                        <>
                            <Divider style={{ margin: '14px 0' }} />

                            <Space direction='vertical' style={{ width: '100%' }} size={10}>
                                <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                                    <Text strong>Food Menu</Text>
                                    {canManageFoodMenu(selectedAppt) ? (
                                        <Button
                                            size={screens.md ? 'middle' : 'small'}
                                            shape='round'
                                            icon={<BookOutlined />}
                                            onClick={() => openFoodMenu(selectedAppt)}
                                        >
                                            Manage Menu
                                        </Button>
                                    ) : (
                                        <Tag color='default'>Menu locked</Tag>
                                    )}
                                </Space>

                                {selectedAppt.foodMenuEnabled && normalizeFoodMenuItems(selectedAppt.foodMenu).length ? (
                                    <Table
                                        rowKey='id'
                                        size='small'
                                        pagination={false}
                                        dataSource={normalizeFoodMenuItems(selectedAppt.foodMenu)}
                                        columns={[
                                            {
                                                title: 'Item',
                                                dataIndex: 'name',
                                                key: 'name',
                                                width: 140,
                                                render: (name: string, item: FoodMenuItem) => (
                                                    <Space direction='vertical' size={0}>
                                                        <Text strong>{name}</Text>
                                                        {item.description ? (
                                                            <Text type='secondary' style={{ fontSize: 12 }}>
                                                                {item.description}
                                                            </Text>
                                                        ) : null}
                                                    </Space>
                                                )
                                            },
                                            {
                                                title: 'Category',
                                                dataIndex: 'category',
                                                key: 'category',
                                                width: 120,
                                                render: (category: FoodCategory) => <Tag>{getFoodCategoryLabel(category)}</Tag>
                                            },
                                            {
                                                title: 'Dietary Note',
                                                dataIndex: 'dietaryNote',
                                                key: 'dietaryNote',
                                                width: 180,
                                                hidden: !normalizeFoodMenuItems(selectedAppt.foodMenu).some(item =>
                                                    Boolean(String(item.dietaryNote || '').trim())
                                                ),
                                                render: (note: string) => note || <Text type='secondary'>—</Text>
                                            },
                                            {
                                                title: 'Qty',
                                                dataIndex: 'quantityAvailable',
                                                key: 'quantityAvailable',
                                                width: 80,
                                                render: (qty: number | null, item: FoodMenuItem) => (
                                                    <Space size={4}>
                                                        <span>{qty ?? '—'}</span>
                                                        <Text type='secondary'>
                                                            ({getFoodSelectionCountForItem(selectedAppt, item)} selected)
                                                        </Text>
                                                    </Space>
                                                )
                                            }
                                        ]}
                                        scroll={{ x: 640 }}
                                    />
                                ) : (
                                    <Text type='secondary'>No food menu listed for this appointment yet.</Text>
                                )}
                                {getFoodSelectionsForRecord(selectedAppt).length ? (
                                    <Card size='small' title='SME selections'>
                                        <Table
                                            rowKey={(row: FoodSelection, index?: number) =>
                                                `${row.participantId}-${row.itemId}-${index}`
                                            }
                                            size='small'
                                            pagination={{
                                                pageSize: 6,
                                                showSizeChanger: false,
                                                position: ['bottomCenter']
                                            }}
                                            scroll={{ x: 640 }}
                                            dataSource={getFoodSelectionsForRecord(selectedAppt)}
                                            columns={[
                                                {
                                                    title: 'SME',
                                                    dataIndex: 'participantName',
                                                    key: 'participantName',
                                                    render: (name: string) => <Text strong>{name || 'SME'}</Text>
                                                },
                                                {
                                                    title: 'Type',
                                                    key: 'category',
                                                    width: 110,
                                                    render: (_: any, row: FoodSelection) => (
                                                        <Tag color={String(row.category || row.itemCategory).toLowerCase() === 'drink' ? 'cyan' : 'green'}>
                                                            {getFoodCategoryLabel((row.category || row.itemCategory || 'meal') as FoodCategory)}
                                                        </Tag>
                                                    )
                                                },
                                                {
                                                    title: 'Selected Item',
                                                    dataIndex: 'itemName',
                                                    key: 'itemName',
                                                    // Empty rows are filtered out upstream, so a blank
                                                    // name here means the item was deleted from the menu
                                                    // after the SME chose it — say that, rather than
                                                    // inventing a name.
                                                    render: (name: string) => (
                                                        name
                                                            ? <Tag color='blue'>{name}</Tag>
                                                            : <Text type='secondary'>Item no longer on the menu</Text>
                                                    )
                                                },
                                            ]}
                                        />
                                    </Card>
                                ) : (
                                    <Text type='secondary'>No SME food selections captured yet.</Text>
                                )}
                            </Space>
                        </>
                    ) : null}

                    {detailModalTab === 'overview' && hasQrAttendance(selectedAppt) && !isApptDone(selectedAppt) ? (
                        <>
                            <Divider style={{ margin: '14px 0' }} />

                            <Space direction='vertical' style={{ width: '100%' }} size={10}>
                                <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                                    <Text strong>QR Attendance</Text>

                                    {selectedAppt &&
                                        canStartQrWindow(selectedAppt) &&
                                        derivedStatus(selectedAppt) !== 'completed' &&
                                        derivedStatus(selectedAppt) !== 'cancelled' &&
                                        derivedStatus(selectedAppt) !== 'postponed' &&
                                        derivedStatus(selectedAppt) !== 'awaiting_coverage' &&
                                        !isQrSessionActive(selectedAppt) ? (
                                        <Button
                                            size={screens.md ? 'middle' : 'small'}
                                            shape='round'
                                            icon={<QrcodeOutlined />}
                                            loading={qrLoading}
                                            onClick={() => startQrSession(selectedAppt)}
                                        >
                                            Start QR
                                        </Button>
                                    ) : null}

                                    {selectedAppt && isQrSessionActive(selectedAppt) ? (
                                        <Button
                                            size={screens.md ? 'middle' : 'small'}
                                            shape='round'
                                            icon={<QrcodeOutlined />}
                                            onClick={() => openQrModal(selectedAppt)}
                                        >
                                            Show QR
                                        </Button>
                                    ) : null}
                                </Space>

                                {selectedAppt && isQrSessionActive(selectedAppt) ? (
                                    <Alert
                                        type='success'
                                        showIcon
                                        message='QR attendance is active'
                                        description='Participants can scan with their phone camera to open the meeting check-in page.'
                                    />
                                ) : (
                                    <Text type='secondary'>
                                        QR attendance becomes available 15 minutes before the meeting and stays active until closed or expired.
                                    </Text>
                                )}
                            </Space>
                        </>
                    ) : null}

                    {detailModalTab === 'brief' && canSeeSessionBrief ? (
                        <SessionBriefPanel appointmentId={selectedAppt.id} />
                    ) : null}

                    {detailModalTab === 'coverage' && (() => {
                        const latest = (selectedAppt as any)?.sessionCoverage?.latest as SessionCoverageEntry | undefined
                        const done = isApptDone(selectedAppt)
                        const savedAt = latest ? toDateSafe((latest as any).createdAt) : null
                        const smeOutcome = getSmeAttendanceOutcome(selectedAppt)
                        const tone = !latest ? 'is-pending' : latest.held ? 'is-completed' : 'is-cancelled'
                        const hasText = Boolean(latest && (latest.notes || latest.coveredPoints?.length))
                        return (
                            <div className={`apt-detail ${tone}`}>
                                <div className='apt-detail-head'>
                                    <span className='apt-detail-icon'>
                                        {!latest ? <FileDoneOutlined /> : latest.held ? <CheckCircleOutlined /> : <StopOutlined />}
                                    </span>
                                    <div style={{ minWidth: 0 }}>
                                        <h3>{!latest ? 'No coverage yet' : latest.held ? 'Session held' : 'Session not held'}</h3>
                                        <small>
                                            {latest
                                                ? latest.title || selectedAppt.sessionTitle || selectedAppt.interventionTitle
                                                : done
                                                    ? 'Record what happened in this meeting'
                                                    : 'Available after the meeting'}
                                        </small>
                                    </div>
                                    {latest?.held ? (
                                        <Tag
                                            bordered
                                            color={latest.smeAttendance === 'no_show' ? 'red' : latest.smeAttendance === 'unverified' || !latest.smeAttendance ? 'gold' : 'blue'}
                                            style={{ borderRadius: 999, marginInlineEnd: 0 }}
                                        >
                                            SME: {smeAttendanceLabel(smeOutcome)}
                                        </Tag>
                                    ) : <span />}
                                </div>

                                {latest ? (
                                    <dl className='apt-detail-meta'>
                                        <div>
                                            <dt><CalendarOutlined />Saved</dt>
                                            <dd>{savedAt ? dayjs(savedAt).format('DD MMM YYYY, HH:mm') : '—'}</dd>
                                        </div>
                                        <div>
                                            <dt><UserOutlined />Recorded by</dt>
                                            <dd>{(latest as any).createdByName || '—'}</dd>
                                        </div>
                                        {!latest.held ? (
                                            <div className='is-wide'>
                                                <dt><InfoCircleOutlined />Reason</dt>
                                                <dd>{latest.reasonNotHeld || (latest as any).notHeldReasonCategory || '—'}</dd>
                                            </div>
                                        ) : null}
                                        {latest.held && hasText ? (
                                            <div className='is-wide'>
                                                <dt><FileDoneOutlined />{latest.smeAttendance === 'no_show' || latest.smeAttendance === 'unverified' ? 'Attendance notes' : 'Covered'}</dt>
                                                <dd style={{ fontWeight: 500, whiteSpace: 'pre-wrap' }}>{latest.notes || latest.coveredPoints?.join('; ')}</dd>
                                                {latest.coveredPoints?.some(point => norm(point) !== norm(latest.notes)) ? (
                                                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                                                        {latest.coveredPoints.map(point => (
                                                            <Tag key={point} bordered color='blue' style={{ borderRadius: 999, marginInlineEnd: 0 }}>{point}</Tag>
                                                        ))}
                                                    </div>
                                                ) : null}
                                            </div>
                                        ) : null}
                                    </dl>
                                ) : (
                                    <p className='apt-detail-note'>
                                        <InfoCircleOutlined />
                                        {done
                                            ? 'No coverage has been added for this meeting yet.'
                                            : 'Coverage can be added once the meeting has ended.'}
                                    </p>
                                )}

                                {latest ? <CoveragePhotoGallery row={selectedAppt} /> : null}

                                {done ? (
                                    <Button
                                        block
                                        shape='round'
                                        danger={!latest}
                                        type={latest ? 'default' : 'primary'}
                                        icon={latest ? <EyeOutlined /> : <CheckCircleOutlined />}
                                        onClick={() => openCoverage(selectedAppt)}
                                    >
                                        {latest ? 'View or edit coverage' : 'Add coverage'}
                                    </Button>
                                ) : null}
                            </div>
                        )
                    })()}
                </>
            ) : (
                <Text type='secondary'>No appointment selected.</Text>
            )}
        </>
    )

    // ---- Workspace: a day-by-day agenda beside the open appointment ----

    const isPhone = !screens.md
    const [agendaView, setAgendaView] = useState<AgendaView>('action')
    // On phones the status strip scrolls sideways (movs.css); keep the chosen tab in view.
    useEffect(() => {
        if (!isPhone) return
        const strip = document.querySelector<HTMLElement>('[data-guide="appointment-metrics"]')
        // By position: the selected class is briefly absent while the highlight slides.
        const index = AGENDA_SEGMENTS.findIndex(segment => segment.value === agendaView)
        const item = strip?.querySelectorAll<HTMLElement>('.ant-segmented-item')[index]
        if (!strip || !item) return
        strip.scrollTo({ left: item.offsetLeft - (strip.clientWidth - item.offsetWidth) / 2, behavior: 'smooth' })
    }, [agendaView, isPhone])
    const [agendaSearch, setAgendaSearch] = useState('')
    const [agendaPage, setAgendaPage] = useState(1)

    const rowKeyOf = (row: any) =>
        row?._displayType === 'group' ? `group-${getAppointmentGroupKey(row)}` : String(row?.id || '')

    // ---- Calendar mode: whose appointment it is, and what oversight sees ----

    const ownDepartmentSet = useMemo(() => new Set(ownDepartmentIds), [ownDepartmentIds])
    /** Whether the user's department runs it, and so may act on it. Outside calendar mode, always. */
    const isOwnAppointment = (row: Appt) =>
        !calendarMode || ownDepartmentSet.has(String((row as any)?.departmentId || '').trim())
    const departmentNameOf = (departmentId?: string | null) =>
        String(departmentNameMap[String(departmentId || '').trim()] || 'Another department').replace(/ \(yours\)$/, '')
    /** Another department's appointment as oversight sees it: just how it turned out. */
    const outcomeOf = (row: Appt): AppointmentOutcome => {
        const members = getDisplayRowMembers(row)
        return appointmentOutcome({
            status: derivedStatus(row),
            ended: hasEnded(row),
            rsvps: members.map(member => String(member.userConfirmation || '')),
            attendance: members.map(member => getMemberAttendanceOutcome(row, member))
        })
    }

    /** What the facilitator has to do about it now, if anything. */
    const needsActionReason = (row: Appt): string | null => {
        // Another department's appointment is theirs to follow up, not this user's.
        if (!isOwnAppointment(row)) return null
        const status = derivedStatus(row)
        if (status === 'awaiting_coverage') return 'Record coverage'
        if (['cancelled', 'postponed', 'completed', 'not_held'].includes(status)) return null
        const members = getDisplayRowMembers(row)
        if (members.some(member => (member as any).rescheduleRequest?.status === 'proposed')) return 'New time proposed'
        if (members.some(member => String(member.userConfirmation || '').toLowerCase() === 'declined')) return 'SME declined'
        return null
    }

    const agendaOf = (row: Appt): Exclude<AgendaView, 'all'> => {
        if (!isOwnAppointment(row)) {
            const outcome = outcomeOf(row)
            if (outcome === 'cancelled') return 'cancelled'
            if (hasEnded(row) || outcome === 'completed' || outcome === 'missed') return 'done'
            const start = apptStart(row)
            return start.isValid() && start.isAfter(clockNow.endOf('day')) ? 'upcoming' : 'today'
        }
        const status = derivedStatus(row)
        if (status === 'cancelled' || status === 'postponed') return 'cancelled'
        if (status === 'completed' || status === 'not_held') return 'done'
        if (needsActionReason(row)) return 'action'
        const start = apptStart(row)
        if (start.isValid() && start.isAfter(clockNow.endOf('day'))) return 'upcoming'
        return 'today'
    }

    const agendaBase = useMemo(() => {
        const text = agendaSearch.trim().toLowerCase()
        if (!text) return groupedDisplayAppointments
        return groupedDisplayAppointments.filter((row: any) =>
            [row.interventionTitle, row.sessionTitle, row.title, row.participantName, ...getDisplayRowMembers(row).map(member => member.participantName)]
                .some(value => String(value || '').toLowerCase().includes(text))
        )
    }, [groupedDisplayAppointments, agendaSearch]) // eslint-disable-line react-hooks/exhaustive-deps

    const agendaCounts = useMemo(() => {
        const counts: Record<AgendaView, number> = { action: 0, today: 0, upcoming: 0, done: 0, cancelled: 0, all: agendaBase.length }
        agendaBase.forEach((row: Appt) => { counts[agendaOf(row)] += 1 })
        return counts
    }, [agendaBase, clockNow]) // eslint-disable-line react-hooks/exhaustive-deps

    const [agendaSort, setAgendaSort] = useState<AgendaSort>('default')
    const agendaRows = useMemo(() => {
        const rows = agendaView === 'all' ? agendaBase : agendaBase.filter((row: Appt) => agendaOf(row) === agendaView)
        const byTime = (a: Appt, b: Appt) => (apptStart(a).valueOf() || 0) - (apptStart(b).valueOf() || 0)
        if (agendaSort === 'earliest') return [...rows].sort(byTime)
        if (agendaSort === 'latest') return [...rows].sort((a, b) => byTime(b, a))
        // Plain fields here: the display helpers (appointmentTitleOf, whoOf) are declared further down.
        const titleKey = (row: Appt) => String((row as any).sessionTitle || (row as any).title || row.interventionTitle || '').replace(/^training\s*:\s*/i, '').trim()
        const whoKey = (row: Appt) => row._displayType === 'group' ? '' : String(row.participantName || '')
        if (agendaSort === 'title') return [...rows].sort((a: Appt, b: Appt) => titleKey(a).localeCompare(titleKey(b)) || byTime(a, b))
        if (agendaSort === 'who') return [...rows].sort((a: Appt, b: Appt) => whoKey(a).localeCompare(whoKey(b)) || byTime(a, b))
        // What's coming reads forwards; what's past reads newest first.
        const forwards = ['action', 'today', 'upcoming'].includes(agendaView)
        return [...rows].sort((a: Appt, b: Appt) => (forwards ? byTime(a, b) : byTime(b, a)))
    }, [agendaBase, agendaView, clockNow, agendaSort]) // eslint-disable-line react-hooks/exhaustive-deps

    // Start where the work is: "Needs action" when there's anything in it, else today, else what's next.
    const [agendaStarted, setAgendaStarted] = useState(false)
    useEffect(() => {
        if (agendaStarted || isInitialPageLoading) return
        setAgendaStarted(true)
        if (!agendaCounts.action) setAgendaView(agendaCounts.today ? 'today' : agendaCounts.upcoming ? 'upcoming' : 'all')
    }, [isInitialPageLoading]) // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => setAgendaPage(1), [agendaView, agendaSearch, filterDelivery, filterParticipant, filterDateRange, agendaSort])

    // The open appointment follows reloads; on wider screens the first row opens by itself.
    useEffect(() => {
        if (selectedAppt) {
            const key = rowKeyOf(selectedAppt)
            const fresh = groupedDisplayAppointments.find((row: any) => rowKeyOf(row) === key)
            if (fresh && fresh !== selectedAppt) setSelectedAppt(fresh)
            if (fresh && agendaRows.some((row: any) => rowKeyOf(row) === key)) return
        }
        // Calendar mode opens only what the user picks (the desktop month starts on a day, not a row).
        if (isPhone || calendarMode) return
        if (agendaRows[0]) {
            setSelectedAppt(agendaRows[0])
            setDetailModalTab('overview')
        } else {
            setSelectedAppt(null)
        }
    }, [groupedDisplayAppointments, agendaRows]) // eslint-disable-line react-hooks/exhaustive-deps

    /** The one thing this appointment is waiting for, then everything else that can be done. */
    const appointmentActions = (row: Appt) => {
        const status = derivedStatus(row)
        const closed = ['completed', 'not_held', 'cancelled', 'postponed'].includes(status)
        const qrActive = supportsQrAttendance(row) && isQrSessionActive(row)
        const qrStartable = supportsQrAttendance(row) && canStartQrWindow(row) && !closed && status !== 'awaiting_coverage' && !qrActive
        const reason = needsActionReason(row)
        type Action = { key: string; label: string; icon: React.ReactNode; onClick: () => void; danger?: boolean; loading?: boolean }
        const primary: Action | null =
            status === 'awaiting_coverage'
                ? { key: 'coverage', label: 'Record coverage', icon: <CheckCircleOutlined />, onClick: () => openCoverage(row) }
                : qrActive
                    ? { key: 'qr', label: 'Show QR', icon: <QrcodeOutlined />, onClick: () => openQrModal(row) }
                    : qrStartable
                        ? { key: 'startQr', label: 'Start QR check-in', icon: <QrcodeOutlined />, onClick: () => void startQrSession(row), loading: qrLoading }
                        : reason === 'New time proposed' || reason === 'SME declined'
                            ? { key: 'reschedule', label: 'Choose a new time', icon: <ClockCircleOutlined />, onClick: () => openEdit(row) }
                            : null
        const secondary: Action[] = []
        if (row.sessionCoverage?.latest && primary?.key !== 'coverage') {
            secondary.push({ key: 'coverage', label: 'Coverage', icon: <EyeOutlined />, onClick: () => openCoverage(row) })
        }
        if (!isCoverageOnly(row) && !closed && primary?.key !== 'reschedule') {
            secondary.push({ key: 'edit', label: 'Change time or place', icon: <EditOutlined />, onClick: () => openEdit(row) })
        }
        if (canChangeInvitees(row)) {
            secondary.push({ key: 'invitees', label: 'Change who’s invited', icon: <TeamOutlined />, onClick: () => setChangingInvitees(row) })
        }
        if (canViewFoodMenu(row)) secondary.push({ key: 'food', label: 'Food menu', icon: <BookOutlined />, onClick: () => openFoodMenu(row) })
        if (canCancel(row)) {
            secondary.push({
                key: 'cancel',
                label: 'Cancel',
                icon: <CloseCircleOutlined />,
                danger: true,
                onClick: () => Modal.confirm({
                    centered: true,
                    title: 'Cancel this appointment?',
                    content: row._displayType === 'group' ? 'Every SME invited to this session is told it’s cancelled.' : 'The SME is told it’s cancelled.',
                    okText: 'Cancel appointment',
                    cancelText: 'Keep it',
                    okButtonProps: { danger: true },
                    onOk: () => cancelAppointment(row)
                })
            })
        }
        return { primary, secondary }
    }

    const STATUS_TONE: Record<string, string> = {
        scheduled: 'info',
        in_progress: 'info',
        awaiting_coverage: 'warning',
        completed: 'success',
        not_held: 'danger',
        cancelled: 'neutral',
        postponed: 'neutral'
    }
    const STATUS_TEXT: Record<string, string> = {
        scheduled: 'Scheduled',
        in_progress: 'In progress',
        awaiting_coverage: 'Needs coverage',
        completed: 'Held',
        not_held: 'Not held',
        cancelled: 'Cancelled',
        postponed: 'Postponed'
    }

    const timeRangeOf = (row: Appt) => {
        const start = apptStart(row)
        const end = apptEnd(row)
        return start.isValid() ? `${start.format('HH:mm')}${end.isValid() ? `–${end.format('HH:mm')}` : ''}` : '—'
    }
    const whoOf = (row: Appt) => {
        if (row._displayType !== 'group') return row.participantName || 'SME'
        const members = getDisplayRowMembers(row)
        const confirmed = members.filter(member => String(member.userConfirmation || '').toLowerCase() === 'confirmed').length
        return `${members.length} SMEs · ${confirmed}/${members.length} confirmed`
    }
    // Training names may be saved with a generic prefix; display just the meaningful title.
    const appointmentTitleOf = (row: Appt) =>
        String((row as any).sessionTitle || (row as any).title || row.interventionTitle || 'Appointment')
            .replace(/^training\s*:\s*/i, '')
            .trim() || 'Appointment'

    // Full calendar dates keep a mixed past/upcoming action list unambiguous.
    const dayLabel = (day: Dayjs) => {
        const fullDate = day.format('dddd D MMMM YYYY')
        if (day.isSame(clockNow, 'day')) return `Today · ${fullDate}`
        if (day.isSame(clockNow.add(1, 'day'), 'day')) return `Tomorrow · ${fullDate}`
        if (day.isSame(clockNow.subtract(1, 'day'), 'day')) return `Yesterday · ${fullDate}`
        return day.isBefore(clockNow, 'day') ? `Past · ${fullDate}` : fullDate
    }

    // Phones show the list and the open appointment straight on the page or
    // sheet: the card's own border, shadow and fill only cost space there.
    const PHONE_FLAT_CARD: React.CSSProperties = { border: 0, boxShadow: 'none', background: 'transparent', borderRadius: 0 }

    // ---- Calendar mode: events and tasks beside the appointments ----

    const { items: calendarItems, reload: reloadCalendarItems } = useCalendarItems({
        enabled: calendarMode,
        activeProgramId,
        isAllPrograms,
        uid: user?.uid,
        ownDepartmentIds
    })
    const [selectedItem, setSelectedItem] = useState<CalendarItem | null>(null)
    const [eventModalOpen, setEventModalOpen] = useState(false)
    const [eventForm] = Form.useForm()
    const [calendarMonth, setCalendarMonth] = useState<Dayjs>(() => dayjs().startOf('month'))
    const [calendarDay, setCalendarDay] = useState<Dayjs>(() => dayjs())
    // Desktop month: show only what's the user's to act on.
    const [actionOnly, setActionOnly] = useState(false)

    /** Events and tasks sort into the same tabs; an overdue open task needs action. */
    const itemAgendaOf = (item: CalendarItem): Exclude<AgendaView, 'all'> => {
        if (item.kind === 'task' && !item.done && item.start.isBefore(clockNow.startOf('day'))) return 'action'
        if (item.start.isSame(clockNow, 'day')) return 'today'
        if (item.start.isAfter(clockNow.endOf('day'))) return 'upcoming'
        return 'done'
    }

    const visibleCalendarItems = useMemo(() => {
        if (!calendarMode) return []
        // The delivery and SME filters are about appointments: while one is on, only appointments show.
        if (filterDelivery || filterParticipant) return []
        const text = agendaSearch.trim().toLowerCase()
        return calendarItems.filter(item =>
            (selectedDepartmentScope === 'all' || item.departmentIds.includes(selectedDepartmentScope)) &&
            (!text || [item.title, item.sub].some(value => value.toLowerCase().includes(text)))
        )
    }, [calendarMode, calendarItems, agendaSearch, selectedDepartmentScope, filterDelivery, filterParticipant])

    type CalendarEntry = { key: string; start: Dayjs; appt?: Appt; item?: CalendarItem }
    const sortEntries = (entries: CalendarEntry[], view: AgendaView) => {
        const time = (entry: CalendarEntry) => (entry.start.isValid() ? entry.start.valueOf() : 0)
        if (view === 'all') {
            // Coming up first, soonest at the top; then the past, most recent first.
            const now = clockNow.startOf('day').valueOf()
            return [...entries].sort((a, b) => {
                const aNext = time(a) >= now
                const bNext = time(b) >= now
                if (aNext !== bNext) return aNext ? -1 : 1
                return aNext ? time(a) - time(b) : time(b) - time(a)
            })
        }
        const forwards = ['action', 'today', 'upcoming'].includes(view)
        return [...entries].sort((a, b) => (forwards ? time(a) - time(b) : time(b) - time(a)))
    }

    /** Calendar mode's list (phones): appointments, events and tasks in one agenda. */
    const calendarEntries = useMemo((): CalendarEntry[] => {
        if (!calendarMode) return []
        const appointments = (agendaView === 'all' ? agendaBase : agendaBase.filter((row: Appt) => agendaOf(row) === agendaView))
            .map((row: Appt) => ({ key: rowKeyOf(row), start: apptStart(row), appt: row }))
        const items = visibleCalendarItems
            .filter(item => agendaView === 'all' || itemAgendaOf(item) === agendaView)
            .map(item => ({ key: item.key, start: item.start, item }))
        const entries = [...appointments, ...items]
        // The same sort control as Appointments; events and tasks sort by their title
        // and, having no SME, come first under "SME A–Z".
        const time = (entry: CalendarEntry) => (entry.start.isValid() ? entry.start.valueOf() : 0)
        const titleKey = (entry: CalendarEntry) => entry.item
            ? entry.item.title
            : String((entry.appt as any).sessionTitle || (entry.appt as any).title || entry.appt!.interventionTitle || '').replace(/^training\s*:\s*/i, '').trim()
        const whoKey = (entry: CalendarEntry) => entry.appt && entry.appt._displayType !== 'group' ? String(entry.appt.participantName || '') : ''
        if (agendaSort === 'earliest') return entries.sort((a, b) => time(a) - time(b))
        if (agendaSort === 'latest') return entries.sort((a, b) => time(b) - time(a))
        if (agendaSort === 'title') return entries.sort((a, b) => titleKey(a).localeCompare(titleKey(b)) || time(a) - time(b))
        if (agendaSort === 'who') return entries.sort((a, b) => whoKey(a).localeCompare(whoKey(b)) || time(a) - time(b))
        return sortEntries(entries, agendaView)
    }, [calendarMode, agendaBase, agendaView, visibleCalendarItems, clockNow, ownDepartmentSet, agendaSort]) // eslint-disable-line react-hooks/exhaustive-deps

    const calendarCounts = useMemo(() => {
        const counts = { ...agendaCounts }
        visibleCalendarItems.forEach(item => {
            counts[itemAgendaOf(item)] += 1
            counts.all += 1
        })
        return counts
    }, [agendaCounts, visibleCalendarItems, clockNow]) // eslint-disable-line react-hooks/exhaustive-deps
    const segmentCounts = calendarMode ? calendarCounts : agendaCounts

    const appointmentNeedsAction = (row: Appt) => Boolean(needsActionReason(row))
    /** Everything on the desktop month, after the department, search and "needs action" filters. */
    const monthEntries = useMemo((): CalendarEntry[] => {
        if (!calendarMode) return []
        return [
            ...agendaBase
                .filter((row: Appt) => !actionOnly || appointmentNeedsAction(row))
                .map((row: Appt) => ({ key: rowKeyOf(row), start: apptStart(row), appt: row })),
            ...visibleCalendarItems
                .filter(item => !actionOnly || itemAgendaOf(item) === 'action')
                .map(item => ({ key: item.key, start: item.start, item }))
        ]
    }, [calendarMode, agendaBase, visibleCalendarItems, actionOnly, clockNow, ownDepartmentSet]) // eslint-disable-line react-hooks/exhaustive-deps

    const appointmentToneOf = (row: Appt) =>
        isOwnAppointment(row) ? STATUS_TONE[derivedStatus(row)] || 'neutral' : APPOINTMENT_OUTCOME_TONE[outcomeOf(row)]
    const itemToneOf = (item: CalendarItem) => (item.kind === 'event' ? 'event' : item.done ? 'success' : 'info')

    const monthGridEntries = useMemo((): MonthGridEntry[] =>
        monthEntries
            .filter(entry => entry.start.isValid())
            .sort((a, b) => a.start.valueOf() - b.start.valueOf())
            .map(entry => entry.appt
                ? {
                    key: entry.key,
                    day: entry.start.format('YYYY-MM-DD'),
                    label: `${entry.start.format('HH:mm')} ${appointmentTitleOf(entry.appt)}`,
                    tone: appointmentToneOf(entry.appt),
                    kind: 'appointment' as const,
                    needsAction: appointmentNeedsAction(entry.appt)
                }
                : {
                    key: entry.key,
                    day: entry.start.format('YYYY-MM-DD'),
                    label: entry.item!.kind === 'event' && !entry.item!.allDay ? `${entry.start.format('HH:mm')} ${entry.item!.title}` : entry.item!.title,
                    tone: itemToneOf(entry.item!),
                    kind: entry.item!.kind,
                    needsAction: itemAgendaOf(entry.item!) === 'action'
                }),
    [monthEntries]) // eslint-disable-line react-hooks/exhaustive-deps

    const calendarDayEntries = useMemo(() =>
        monthEntries
            .filter(entry => entry.start.isValid() && entry.start.isSame(calendarDay, 'day'))
            .sort((a, b) => a.start.valueOf() - b.start.valueOf()),
    [monthEntries, calendarDay])

    const openCalendarAppointment = (row: Appt) => {
        setSelectedItem(null)
        openAppointmentDetails(row)
    }
    const openCalendarItem = (item: CalendarItem) => {
        setSelectedAppt(null)
        setSelectedItem(item)
        setDetailModalOpen(true)
    }
    const pickCalendarDay = (day: Dayjs) => {
        setCalendarDay(day)
        if (!day.isSame(calendarMonth, 'month')) setCalendarMonth(day.startOf('month'))
        setSelectedItem(null)
        setSelectedAppt(null)
    }

    const itemTimeOf = (item: CalendarItem) => {
        if (item.kind === 'task') return item.start.hour() || item.start.minute() ? `Due ${item.start.format('HH:mm')}` : 'Due'
        if (item.allDay) return 'All day'
        return `${item.start.format('HH:mm')}${item.end && item.end.isValid() ? `–${item.end.format('HH:mm')}` : ''}`
    }
    const itemDepartmentOf = (item: CalendarItem) => {
        if (!item.departmentIds.length) return item.kind === 'event' ? 'All departments' : 'Assigned to you'
        if (item.departmentIds.some(id => ownDepartmentSet.has(id))) return 'Your department'
        return departmentNameOf(item.departmentIds[0])
    }

    const renderAppointmentRow = (row: Appt) => {
        const key = rowKeyOf(row)
        const own = isOwnAppointment(row)
        const status = derivedStatus(row)
        const reason = needsActionReason(row)
        const outcome = own ? null : outcomeOf(row)
        const selected = !selectedItem && !!selectedAppt && rowKeyOf(selectedAppt) === key
        return (
            <button
                key={key}
                type="button"
                role="option"
                aria-selected={selected}
                className={`ws-row ap-row${selected ? ' is-selected' : ''}`}
                onClick={() => (calendarMode ? openCalendarAppointment(row) : openAppointmentDetails(row))}
            >
                <span className="ap-time">
                    {calendarMode && <i className="ap-kind is-appointment" aria-hidden="true" />}
                    {timeRangeOf(row)}
                </span>
                <div className="ws-row-main">
                    <div className="ws-row-name">{appointmentTitleOf(row)}</div>
                    <div className="ws-row-meta">
                        {calendarMode && <><span className="ap-dept">{own ? 'Your department' : departmentNameOf((row as any).departmentId)}</span> · </>}
                        {whoOf(row)}
                    </div>
                    {own && (reason || (supportsQrAttendance(row) && isQrSessionActive(row))) && (
                        <div className="mv-row-flags">
                            {reason && <span className="mv-flag is-warning">{reason}</span>}
                            {supportsQrAttendance(row) && isQrSessionActive(row) && <span className="mv-flag is-info">QR check-in open</span>}
                        </div>
                    )}
                </div>
                <div className="ws-row-side">
                    {outcome
                        ? <StatusPill tone={APPOINTMENT_OUTCOME_TONE[outcome]}>{APPOINTMENT_OUTCOME_TEXT[outcome]}</StatusPill>
                        : <StatusPill tone={STATUS_TONE[status] || 'neutral'}>{STATUS_TEXT[status] || status}</StatusPill>}
                </div>
            </button>
        )
    }

    const renderItemRow = (item: CalendarItem) => {
        const selected = selectedItem?.key === item.key
        return (
            <button
                key={item.key}
                type="button"
                role="option"
                aria-selected={selected}
                className={`ws-row ap-row${selected ? ' is-selected' : ''}`}
                onClick={() => openCalendarItem(item)}
            >
                <span className="ap-time">
                    <i className={`ap-kind is-${item.kind}`} aria-hidden="true" />
                    {itemTimeOf(item)}
                </span>
                <div className="ws-row-main">
                    <div className="ws-row-name">{item.title}</div>
                    <div className="ws-row-meta">
                        <span className="ap-dept">{itemDepartmentOf(item)}</span>
                        {item.sub ? ` · ${item.sub}` : ''}
                    </div>
                </div>
                <div className="ws-row-side">
                    <StatusPill tone={itemToneOf(item)}>{item.kind === 'event' ? 'Event' : item.done ? 'Task done' : 'Task'}</StatusPill>
                </div>
            </button>
        )
    }

    const renderEntry = (entry: CalendarEntry) => (entry.appt ? renderAppointmentRow(entry.appt) : renderItemRow(entry.item!))

    const renderAgenda = () => {
        const listEntries: CalendarEntry[] = calendarMode
            ? calendarEntries
            : agendaRows.map((row: Appt) => ({ key: rowKeyOf(row), start: apptStart(row), appt: row }))
        const pageEntries = listEntries.slice((agendaPage - 1) * AGENDA_PAGE_SIZE, agendaPage * AGENDA_PAGE_SIZE)
        const days: { key: string; day: Dayjs; entries: CalendarEntry[] }[] = []
        // Sorted by name, the list is one run, not split into days.
        const byDay = agendaSort !== 'title' && agendaSort !== 'who'
        pageEntries.forEach(entry => {
            if (!byDay) {
                if (!days.length) days.push({ key: 'sorted', day: entry.start, entries: [] })
                days[0].entries.push(entry)
                return
            }
            const day = entry.start
            const key = day.isValid() ? day.format('YYYY-MM-DD') : 'unknown'
            const last = days[days.length - 1]
            if (last && last.key === key) last.entries.push(entry)
            else days.push({ key, day, entries: [entry] })
        })
        return (
            <div data-guide="appointment-table" className="ap-agenda">
                <MotionCard
                    loading={isInitialPageLoading}
                    skeleton='list'
                    skeletonRows={6}
                    {...(isPhone ? { style: PHONE_FLAT_CARD, styles: { body: { padding: 0 } } } : {})}
                >
                    <SortSelect value={agendaSort} options={AGENDA_SORT_OPTIONS} onChange={setAgendaSort} label={calendarMode ? 'Sort the calendar' : 'Sort appointments'} />
                    {listEntries.length === 0 ? (
                        <Empty
                            className="ws-list-empty"
                            description={agendaView === 'action' ? 'Nothing needs your attention.' : agendaView === 'today' ? 'Nothing scheduled today.' : agendaSearch || hasAppointmentFilters ? (calendarMode ? 'Nothing matches.' : 'No appointments match.') : calendarMode ? 'Nothing here.' : 'No appointments here.'}
                        />
                    ) : (
                        <>
                            {days.map(group => (
                                <section key={group.key} className="ap-day">
                                    {group.key !== 'sorted' && <h3 className="ap-day-label">{group.key === 'unknown' ? 'No date' : dayLabel(group.day)}</h3>}
                                    <div className="ws-rows" role="listbox" aria-label={group.key}>
                                        {group.entries.map(renderEntry)}
                                    </div>
                                </section>
                            ))}
                            {listEntries.length > AGENDA_PAGE_SIZE && (
                                <div className="ws-pagination">
                                    <Pagination size="small" current={agendaPage} pageSize={AGENDA_PAGE_SIZE} total={listEntries.length} onChange={setAgendaPage} showSizeChanger={false} showLessItems />
                                </div>
                            )}
                        </>
                    )}
                </MotionCard>
            </div>
        )
    }

    /** Another department's appointment: who runs it and how it went, nothing to change. */
    const renderOversightPanel = (row: Appt) => {
        const outcome = outcomeOf(row)
        const start = apptStart(row)
        const members = getDisplayRowMembers(row)
        const department = departmentNameOf((row as any).departmentId)
        const delivery = DELIVERY_METHODS.find(method => method.value === row.deliveryMethod)?.label
        const memberLabel = (member: Appt) => {
            const attendance = getMemberAttendanceOutcome(row, member)
            if (attendance === 'attended') return { tone: 'success', text: 'Attended' }
            if (attendance === 'partially_attended') return { tone: 'success', text: 'Partly attended' }
            if (attendance === 'no_show') return { tone: 'danger', text: 'Did not attend' }
            const rsvp = String(member.userConfirmation || '').toLowerCase()
            if (rsvp === 'declined') return { tone: 'warning', text: 'Declined' }
            if (hasEnded(row)) return { tone: 'neutral', text: 'Not recorded' }
            if (rsvp === 'confirmed' || rsvp === 'accepted') return { tone: 'info', text: 'Coming' }
            return { tone: 'neutral', text: 'No reply yet' }
        }
        return (
            <div className="ws-detail">
                <MotionCard {...(isPhone ? { style: PHONE_FLAT_CARD } : {})}>
                    <header className="ws-detail-head ap-detail-head">
                        {row._displayType === 'group'
                            ? <Avatar size={isPhone ? 44 : 52} icon={<TeamOutlined />} className="ap-avatar" />
                            : <Avatar size={isPhone ? 44 : 52} src={participantPhotos[row.participantId] || undefined} icon={<UserOutlined />} className="ap-avatar" />}
                        <div className="ws-detail-identity">
                            <h2 className="ws-detail-name">{appointmentTitleOf(row)}</h2>
                            <div className="ws-detail-sub">
                                {[start.isValid() ? `${start.format('ddd D MMM')} · ${timeRangeOf(row)}` : null, department].filter(Boolean).join(' · ')}
                            </div>
                            <div className="ws-detail-tags">
                                <StatusPill tone={APPOINTMENT_OUTCOME_TONE[outcome]}>{APPOINTMENT_OUTCOME_TEXT[outcome]}</StatusPill>
                                {delivery ? <StatusPill tone="neutral">{delivery}</StatusPill> : null}
                            </div>
                        </div>
                    </header>
                    <div className="mv-detail-body">
                        <p className="ap-readonly-note">Run by {department}. You can see it here but not change it.</p>
                        <p className="ap-roster-summary">
                            {(() => {
                                const attended = members.filter(member => ['attended', 'partially_attended'].includes(getMemberAttendanceOutcome(row, member))).length
                                const recorded = members.some(member => getMemberAttendanceOutcome(row, member) !== 'unverified')
                                return recorded
                                    ? `${attended} of ${members.length} ${members.length === 1 ? 'SME' : 'SMEs'} attended`
                                    : `${members.length} ${members.length === 1 ? 'SME' : 'SMEs'} invited`
                            })()}
                        </p>
                        <ul className="ap-roster">
                            {members.map(member => {
                                const label = memberLabel(member)
                                return (
                                    <li key={member.id || member.participantId} className="ap-roster-item">
                                        <div className="ap-roster-main">
                                            <div className="ap-roster-name">{member.participantName || 'SME'}</div>
                                            {member.interventionTitle && <div className="ap-roster-meta">{member.interventionTitle}</div>}
                                        </div>
                                        <StatusPill tone={label.tone}>{label.text}</StatusPill>
                                    </li>
                                )
                            })}
                        </ul>
                    </div>
                </MotionCard>
            </div>
        )
    }

    /** An event or a task on the calendar. */
    const renderItemPanel = (item: CalendarItem) => (
        <div className="ws-detail">
            <MotionCard {...(isPhone ? { style: PHONE_FLAT_CARD } : {})}>
                <header className="ws-detail-head ap-detail-head">
                    <div className="ws-detail-identity">
                        <h2 className="ws-detail-name">{item.title}</h2>
                        <div className="ws-detail-sub">
                            {[`${item.start.format('ddd D MMM')} · ${itemTimeOf(item)}`, itemDepartmentOf(item)].join(' · ')}
                        </div>
                        <div className="ws-detail-tags">
                            <StatusPill tone={itemToneOf(item)}>{item.kind === 'event' ? 'Event' : item.done ? 'Task done' : 'Task'}</StatusPill>
                            {item.sub ? <StatusPill tone="neutral">{item.sub}</StatusPill> : null}
                        </div>
                    </div>
                </header>
                <div className="mv-detail-body">
                    <p className="ap-readonly-note">
                        {item.kind === 'event'
                            ? 'Events are managed from the events list.'
                            : 'Tasks are updated from your tasks list.'}
                    </p>
                </div>
            </MotionCard>
        </div>
    )

    /** Whatever is open: an appointment (the user's own, or another department's) or an event or task. */
    const renderSelectedPanel = () => {
        if (selectedItem) return renderItemPanel(selectedItem)
        if (!selectedAppt) return null
        return isOwnAppointment(selectedAppt) ? renderAppointmentPanel(selectedAppt) : renderOversightPanel(selectedAppt)
    }

    const renderAppointmentPanel = (row: Appt) => {
        const { primary, secondary } = appointmentActions(row)
        const status = derivedStatus(row)
        const reason = needsActionReason(row)
        const start = apptStart(row)
        return (
            <div className="ws-detail">
                <MotionCard {...(isPhone ? { style: PHONE_FLAT_CARD } : {})}>
                    <header className="ws-detail-head ap-detail-head">
                        {row._displayType === 'group'
                            ? <Avatar size={isPhone ? 44 : 52} icon={<TeamOutlined />} className="ap-avatar" />
                            : <Avatar size={isPhone ? 44 : 52} src={participantPhotos[row.participantId] || undefined} icon={<UserOutlined />} className="ap-avatar" />}
                        <div className="ws-detail-identity">
                            <h2 className="ws-detail-name">{(row as any).sessionTitle || (row as any).title || row.interventionTitle || 'Appointment'}</h2>
                            <div className="ws-detail-sub">
                                {[start.isValid() ? `${start.format('ddd D MMM')} · ${timeRangeOf(row)}` : null, whoOf(row)].filter(Boolean).join(' · ')}
                            </div>
                            <div className="ws-detail-tags">
                                <StatusPill tone={STATUS_TONE[status] || 'neutral'}>{STATUS_TEXT[status] || status}</StatusPill>
                                {cycleLabelOf(row) ? <StatusPill tone="neutral">{cycleLabelOf(row)}</StatusPill> : null}
                            </div>
                        </div>
                    </header>
                    <div className="mv-detail-body">
                        {(primary || secondary.length > 0) && (
                            <div className="mv-actions">
                                {primary && (
                                    <Button type="primary" icon={primary.icon} loading={primary.loading} onClick={primary.onClick}>
                                        {primary.label}
                                    </Button>
                                )}
                                {secondary.map(action => (
                                    <Button key={action.key} icon={action.icon} danger={action.danger} onClick={action.onClick}>
                                        {action.label}
                                    </Button>
                                ))}
                            </div>
                        )}
                        {(reason === 'New time proposed' || reason === 'SME declined') && (
                            <Alert type="warning" showIcon message={reason === 'New time proposed' ? 'The SME proposed a new time' : 'The SME declined this time'} description="Open the members or overview below to see their response, then choose a new time." />
                        )}
                        {detailBody}
                    </div>
                </MotionCard>
            </div>
        )
    }


    const reviewButton = (
        <Button
            data-guide="session-review-action"
            size="small"
            icon={<BarChartOutlined />}
            onClick={() => setMonthReviewOpen(true)}
            disabled={pageLoading}
            style={{
                height: 34,
                width: 'auto',
                flex: '0 0 auto',
                borderRadius: 8,
                paddingInline: 12
            }}
        >
            Review
        </Button>
    )

    /** Desktop calendar: the month on the left, the picked day and what's open on the right. */
    const renderCalendarDesktop = () => {
        const open = renderSelectedPanel()
        return (
            <div className="ap-cal-layout">
                <div className="ap-cal-main">
                    <CalendarMonthGrid
                        month={calendarMonth}
                        selectedDay={calendarDay}
                        today={clockNow}
                        entries={monthGridEntries}
                        onSelectDay={pickCalendarDay}
                        onMonthChange={setCalendarMonth}
                    />
                </div>
                <div className="ap-cal-side">
                    <MotionCard>
                        <h3 className="ap-cal-dayhead">
                            {calendarDay.isSame(clockNow, 'day') ? 'Today · ' : ''}{calendarDay.format('dddd D MMMM')}
                        </h3>
                        {isInitialPageLoading ? (
                            <Empty className="ws-list-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description="Loading…" />
                        ) : calendarDayEntries.length ? (
                            <div className="ws-rows" role="listbox" aria-label={calendarDay.format('dddd D MMMM')}>
                                {calendarDayEntries.map(renderEntry)}
                            </div>
                        ) : (
                            <Empty className="ws-list-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description={actionOnly ? 'Nothing needs action this day.' : 'Nothing on this day.'} />
                        )}
                    </MotionCard>
                    {open}
                </div>
            </div>
        )
    }

    return (
        <div className={`ws-page${isPhone ? ' ap-page-phone' : ''}${calendarMode ? ' ap-page-calendar' : ''}`}>
            <Helmet>
                <title>{calendarMode ? 'Calendar' : 'Appointments'} | Smart Incubation</title>
            </Helmet>

            {/* On a phone the toolbar and the list sit straight on the page, without cards. */}
            <DashboardFilterBar
                {...(isPhone
                    ? { padding: 0, background: 'transparent', borderColor: 'transparent', boxShadow: 'none', marginBottom: 12, style: { overflow: 'visible' } }
                    : {})}
            >

                <div className="ws-toolbar" data-guide="appointment-filters">
                    {calendarMode && !isPhone && canSchedule && (
                        <Button
                            size="small"
                            type={actionOnly ? 'primary' : 'default'}
                            aria-pressed={actionOnly}
                            onClick={() => setActionOnly(value => !value)}
                            style={{ height: 34, flex: '0 0 auto', paddingInline: 12 }}
                        >
                            Needs action
                            {!isInitialPageLoading && <span className="mv-seg-count qtx-tone-warning" style={{ marginInlineStart: 6 }}>{calendarCounts.action}</span>}
                        </Button>
                    )}
                    {!(calendarMode && !isPhone) && (
                    <Segmented
                        data-guide="appointment-metrics"
                        className="ws-toolbar-status mv-status-strip"
                        block
                        value={agendaView}
                        onChange={value => setAgendaView(value as AgendaView)}
                        aria-label="Show"
                        options={AGENDA_SEGMENTS.filter(segment => !calendarMode || canSchedule || segment.value !== 'action').map(segment => ({
                            value: segment.value,
                            label: (
                                <span className="mv-seg">
                                    {segment.label}
                                    {!isInitialPageLoading && (
                                        <span className={`mv-seg-count qtx-tone-${segment.tone}`}>
                                            {segmentCounts[segment.value]}
                                        </span>
                                    )}
                                </span>
                            )
                        }))}
                    />
                    )}

                    <Input
                        className="ws-toolbar-search"
                        allowClear
                        prefix={<SearchOutlined />}
                        placeholder="Search session, intervention or SME"
                        value={agendaSearch}
                        onChange={event => setAgendaSearch(event.target.value)}
                        aria-label="Search appointments"
                        style={{
                            height: 34,
                            minWidth: 180,
                            flex: screens.lg ? '1 1 260px' : '1 1 100%'
                        }}
                    />

                    {calendarMode && (
                        <div className="ap-toolbar-dept">
                            <Select
                                aria-label="Department"
                                value={selectedDepartmentScope}
                                onChange={setSelectedDepartmentScope}
                                optionFilterProp="label"
                                showSearch
                                popupMatchSelectWidth={false}
                                options={departmentScopeOptions.map(option => ({ value: option.id, label: option.name }))}
                                style={{ height: 34, minWidth: 0, flex: '1 1 200px' }}
                            />
                            {isPhone && canSchedule && reviewButton}
                        </div>
                    )}

                    {!calendarMode && (
                    <RangePicker
                        aria-label="Appointment date range"
                        allowClear
                        size="small"
                        value={filterDateRange}
                        onChange={value =>
                            setFilterDateRange(
                                value && value[0] && value[1]
                                    ? [value[0], value[1]]
                                    : null
                            )
                        }
                        format="D MMM YYYY"
                        placeholder={['From date', 'To date']}
                        style={{
                            height: 34,
                            width: screens.md ? 250 : '100%',
                            minWidth: 0,
                            flex: screens.md ? '0 1 250px' : '1 1 100%',
                            borderRadius: 8
                        }}
                    />
                    )}

                    <div className="ap-toolbar-actions">
                    <Popover
                        trigger="click"
                        placement="bottomLeft"
                        title="Filters"
                        content={
                            <FilterPanel
                                canReset={Boolean(
                                    filterDelivery ||
                                    filterParticipant ||
                                    (
                                        !calendarMode &&
                                        isOperationsView &&
                                        isParentDepartmentView &&
                                        selectedDepartmentScope !== 'all'
                                    )
                                )}
                                onReset={() => {
                                    setFilterDelivery(undefined)
                                    setFilterParticipant(undefined)

                                    if (!calendarMode && isOperationsView && isParentDepartmentView) {
                                        setSelectedDepartmentScope('all')
                                    }
                                }}
                            >
                                {!calendarMode &&
                                    isOperationsView &&
                                    isParentDepartmentView &&
                                    departmentScopeOptions.length > 0 && (
                                        <div>
                                            <label
                                                className="ws-filter-label"
                                                htmlFor="ap-department"
                                            >
                                                Department
                                            </label>
                                            <Select
                                                id="ap-department"
                                                value={selectedDepartmentScope}
                                                onChange={setSelectedDepartmentScope}
                                                style={{ width: '100%' }}
                                                optionFilterProp="label"
                                                showSearch
                                                options={departmentScopeOptions.map(option => ({
                                                    value: option.id,
                                                    label: option.name
                                                }))}
                                            />
                                        </div>
                                    )}

                                <div>
                                    <label className="ws-filter-label" htmlFor="ap-delivery">
                                        Delivery
                                    </label>
                                    <Select
                                        id="ap-delivery"
                                        allowClear
                                        placeholder="Any"
                                        style={{ width: '100%' }}
                                        value={filterDelivery}
                                        onChange={(value: Delivery | undefined) =>
                                            setFilterDelivery(value)
                                        }
                                        options={DELIVERY_METHODS.map(method => ({
                                            value: method.value,
                                            label: method.label
                                        }))}
                                    />
                                </div>

                                <div>
                                    <label className="ws-filter-label" htmlFor="ap-sme">
                                        SME
                                    </label>
                                    <Select
                                        id="ap-sme"
                                        allowClear
                                        showSearch
                                        placeholder="Any"
                                        style={{ width: '100%' }}
                                        value={filterParticipant}
                                        onChange={(value: string | undefined) =>
                                            setFilterParticipant(value)
                                        }
                                        optionFilterProp="label"
                                        options={participantOptions.map(participant => ({
                                            value: participant.id,
                                            label: participant.name
                                        }))}
                                    />
                                </div>
                            </FilterPanel>
                        }
                    >
                        <Badge
                            count={[
                                filterDelivery,
                                filterParticipant,
                                !calendarMode &&
                                isOperationsView &&
                                isParentDepartmentView &&
                                selectedDepartmentScope !== 'all'
                            ].filter(Boolean).length}
                            size="small"
                            offset={[-5, 3]}
                            style={{
                                boxShadow: 'none'
                            }}
                        >
                            <Button
                                size="small"
                                icon={<FilterOutlined />}
                                style={{
                                    height: 34,
                                    width: 'auto',
                                    borderRadius: 8,
                                    paddingInline: 12
                                }}
                            >
                                Filters
                            </Button>
                        </Badge>
                    </Popover>

                    {(!calendarMode || (canSchedule && !isPhone)) && reviewButton}

                    {calendarMode && (
                        <Button
                            size="small"
                            icon={<PlusOutlined />}
                            onClick={() => setEventModalOpen(true)}
                            style={{ height: 34, width: 'auto', flex: '0 0 auto', borderRadius: 8, paddingInline: 12 }}
                        >
                            Event
                        </Button>
                    )}

                    {(!calendarMode || canSchedule) && (
                    <Button
                        data-guide="schedule-appointment-action"
                        type="primary"
                        size="small"
                        icon={<PlusOutlined />}
                        onClick={() =>
                            activeProgramIsTraining
                                ? setTrainingBookingOpen(true)
                                : setModalOpen(true)
                        }
                        disabled={isAddAppointmentDisabled}
                        style={{
                            height: 34,
                            width: 'auto',
                            flex: '0 0 auto',
                            borderRadius: 8,
                            paddingInline: 12
                        }}
                    >
                        Schedule
                    </Button>
                    )}
                    </div>
                </div>

            </DashboardFilterBar>

            {calendarMode && !isPhone ? renderCalendarDesktop() : (
            <div className="ws-layout">
                {renderAgenda()}
                {!isPhone && (
                    <div className="ws-detail-sticky">
                        {isInitialPageLoading ? (
                            <MotionCard loading skeleton="text" skeletonRows={10}>{null}</MotionCard>
                        ) : selectedAppt ? renderAppointmentPanel(selectedAppt) : (
                            <MotionCard>
                                <Empty className="ws-detail-empty" description="Select an appointment to see it here." />
                            </MotionCard>
                        )}
                    </div>
                )}
            </div>
            )}

            {isPhone && (
                <Drawer
                    className="ws-drawer ws-sheet"
                    rootClassName="ap-sheet"
                    open={detailModalOpen && (!!selectedAppt || (calendarMode && !!selectedItem))}
                    onClose={() => setDetailModalOpen(false)}
                    placement="bottom"
                    // Sized to what's in it (up to 92% of the screen), so a short tab
                    // doesn't leave an empty band below it.
                    height="auto"
                    // No title: the panel's own header names the appointment just below.
                    title={null}
                    aria-label={selectedItem && calendarMode ? selectedItem.title : selectedAppt ? (selectedAppt as any).sessionTitle || selectedAppt.interventionTitle : 'Appointment'}
                >
                    {calendarMode ? renderSelectedPanel() : selectedAppt && renderAppointmentPanel(selectedAppt)}
                </Drawer>
            )}

            {calendarMode && (
                <GlobalEventModal
                    open={eventModalOpen}
                    form={eventForm}
                    onCancel={() => setEventModalOpen(false)}
                    onSuccess={() => {
                        setEventModalOpen(false)
                        void reloadCalendarItems()
                    }}
                />
            )}


            {changingInvitees && (
                <ChangeInviteesModal
                    open
                    sessionId={String((changingInvitees as any).appointmentSessionId || '')}
                    sessionTitle={(changingInvitees as any).sessionTitle || changingInvitees.interventionTitle || 'Session'}
                    interventionId={String(changingInvitees.interventionId || '')}
                    members={inviteeMembersOf(changingInvitees)}
                    programmeCandidates={programmeCandidatesOf(changingInvitees)}
                    onClose={() => setChangingInvitees(null)}
                    onSaved={() => {
                        setChangingInvitees(null)
                        void loadAppointments()
                    }}
                />
            )}

            {activeProgramIsTraining && activeProgramId && (
                <TrainingPlanAppointmentModal
                    open={trainingBookingOpen}
                    trainingId={activeProgramId}
                    onClose={() => setTrainingBookingOpen(false)}
                    onBooked={() => {
                        setTrainingBookingOpen(false)
                        void loadAppointments()
                    }}
                />
            )}

            <Modal
                wrapClassName="mobile-sheet"
                className="guide-schedule-appointment-modal"
                centered
                title="Schedule Appointment"
                open={modalOpen}
                onCancel={closeCreateModal}
                footer={null}
                destroyOnClose
                width={800}
            >
                {!activeProgramId ? (
                    <Alert
                        type="warning"
                        showIcon
                        message="No active program selected"
                        description="Select an active program to schedule appointments."
                        style={{ marginBottom: 12 }}
                    />
                ) : null}

                {assignedLoading ? (
                    <Alert
                        type="info"
                        showIcon
                        message="Loading assigned interventions..."
                        style={{ marginBottom: 12 }}
                    />
                ) : null}

                {(createDeliveryMethod === 'in_person' || createStep === 1) && (
                    <div className="ap-steps">
                        <Steps
                            current={createStep}
                            size="small"
                            responsive={false}
                            progressDot
                            labelPlacement="vertical"
                            items={[
                                {
                                    title: 'Details'
                                },
                                {
                                    title: 'Food Menu'
                                }
                            ]}
                        />

                        <Text
                            type="secondary"
                            style={{
                                display: 'block',
                                marginTop: 6,
                                textAlign: 'center',
                                fontSize: 12
                            }}
                        >
                            {createStep === 0
                                ? 'Enter the appointment details'
                                : 'Food menu setup is optional'}
                        </Text>
                    </div>
                )}

                {createStep === 0 ? (
                    <>
                        <div data-guide="schedule-type" className="ap-schedule-section">
                            <h4 className="qc-section-title">Who is it for?</h4>
                            <div>
                                <ChoiceCards
                                    compact
                                    columns={2}
                                    label='Who is it for?'
                                    value={scheduleMode}
                                    onChange={(next: string) => {
                                        setScheduleMode(next as ScheduleMode)
                                        setAppointmentDetailsDraft({})
                                        setPickedParticipantId(undefined)
                                        setPickedGroupKey(undefined)
                                        form.resetFields()
                                    }}
                                    options={[
                                        { value: 'individual', label: 'One SME', detail: 'A session for a single SME', icon: <UserOutlined /> },
                                        { value: 'group', label: 'A group', detail: 'One session for a grouped intervention', icon: <TeamOutlined /> }
                                    ]}
                                />
                            </div>
                        </div>

                        <div data-guide="schedule-target">
                            {scheduleMode === 'individual' ? (
                                <>
                                    <Form.Item label="SME" required>
                                        <Select
                                            style={{ width: '100%' }}
                                            showSearch
                                            optionFilterProp="children"
                                            placeholder="Search for the SME"
                                            value={pickedParticipantId}
                                            onChange={v => {
                                                setPickedParticipantId(v)
                                                form.resetFields(['assignedIntervention'])
                                            }}
                                            disabled={!activeProgramId}
                                        >
                                            {participantOptionsFromAssigned.map(p => (
                                                <Option key={p.id} value={p.id}>
                                                    {p.name}
                                                </Option>
                                            ))}
                                        </Select>

                                        <Text type="secondary" style={{ display: 'block', marginTop: 6 }}>
                                            {pickedParticipantId
                                                ? `Assigned interventions found: ${selectedScopeInterventions.length || 0}`
                                                : 'Pick a participant to load their assigned interventions.'}
                                        </Text>
                                    </Form.Item>
                                </>
                            ) : (
                                <Form.Item label="Group" required>
                                    <Select
                                        style={{ width: '100%' }}
                                        showSearch
                                        optionFilterProp="label"
                                        optionLabelProp="label"
                                        placeholder="Choose the grouped intervention"
                                        value={pickedGroupKey}
                                        onChange={setPickedGroupKey}
                                        disabled={!activeProgramId}
                                    >
                                        {groupOptions.map(g => (
                                            <Option
                                                key={g.key}
                                                value={g.key}
                                                label={g.cycleLabel ? `${g.title} ${g.cycleLabel}` : g.title}
                                            >
                                                <Space wrap size={6}>
                                                    <span>{g.title}</span>
                                                    {g.cycleLabel ? (
                                                        <Tag color="geekblue" style={{ marginInlineEnd: 0 }}>
                                                            {g.cycleLabel}
                                                        </Tag>
                                                    ) : null}
                                                </Space>
                                            </Option>
                                        ))}
                                    </Select>

                                    <Text type="secondary" style={{ display: 'block', marginTop: 6 }}>
                                        {pickedGroupKey && selectedGroupMeta
                                            ? `${getGroupKindLabel(selectedGroupMeta.kind)} • ${selectedScopeParticipants.length || 0} participant(s)${selectedGroupMeta.cycleLabel
                                                ? ` • ${selectedGroupMeta.cycleLabel}`
                                                : ''
                                            }`
                                            : 'Pick a group to load participants.'}
                                    </Text>
                                </Form.Item>
                            )}
                        </div>
                    </>
                ) : null}

                <Form
                    layout="vertical"
                    form={form}
                    onFinish={handleAddAppointment}
                >
                    {createStep === 0 ? (
                        <>
                            {scheduleMode === 'individual' ? (
                                <>
                                    {pickedParticipantId ? (
                                        <div data-guide="schedule-intervention">
                                            <Form.Item
                                                name="assignedIntervention"
                                                label={`Intervention assignment (${selectedScopeInterventions.length} open)`}
                                                extra="Each option is a separate assignment. Check the assigned date and cycle before scheduling."
                                                rules={[{ required: true, message: 'Please select an intervention.' }]}
                                            >
                                                <Select
                                                    placeholder="Select the assignment you are working on"
                                                    optionFilterProp="children"
                                                    showSearch
                                                    disabled={!activeProgramId || !pickedParticipantId}
                                                >
                                                    {selectedScopeInterventions.map(interv => (
                                                        <Option key={interv.id} value={interv.id}>
                                                            {assignmentOptionLabel(interv)}
                                                        </Option>
                                                    ))}
                                                </Select>
                                            </Form.Item>
                                        </div>
                                    ) : null}
                                </>
                            ) : (
                                <>
                                    {pickedGroupKey ? (
                                        <>
                                            <div className="ap-members">
                                                <span className="ap-members-title">
                                                    {selectedScopeParticipants.length || 0} SME{selectedScopeParticipants.length === 1 ? '' : 's'} will be invited
                                                </span>
                                                <div className="ap-members-list">
                                                    {selectedScopeParticipants.map((participant: any) => (
                                                        <span key={participant.id} className="ap-member">{participant.name}</span>
                                                    ))}
                                                </div>
                                            </div>
                                        </>
                                    ) : null}
                                </>
                            )}


                            <h4 className="qc-section-title ap-schedule-heading">What</h4>
                            <div data-guide="schedule-session-title">
                                <Form.Item
                                    name="sessionTitle"
                                    label="Session Title"
                                    rules={[{ required: true, message: 'Please add a session title.' }]}
                                >
                                    <Input placeholder="e.g. Introduction to Maths" />
                                </Form.Item>
                            </div>

                            <div data-guide="schedule-coverage">
                                {usesTrainingTopicsForPlanning ? (
                                    <>
                                        <Form.Item
                                            name="plannedTopics"
                                            label="Planned topics"
                                            rules={[{ required: true, message: 'Please add at least one topic.' }]}
                                            extra="Choose an existing topic or add a new one. Actual topics are recorded after delivery."
                                        >
                                            <CoverageTopicSelect topics={coverageTopicCatalog} />
                                        </Form.Item>
                                        <Form.Item
                                            name="plannedCoverage"
                                            label="Planned coverage description"
                                            rules={[{ required: true, whitespace: true, message: 'Please describe what the training will cover.' }, { validator: validatePlannedCoverage }]}
                                            extra="At least 5 words. Explain the intended learning, activity or outcome."
                                        >
                                            <Input.TextArea rows={3} placeholder="Describe what participants will learn, work through or achieve in this session." />
                                        </Form.Item>
                                    </>
                                ) : (
                                    <Form.Item
                                        name="plannedCoverage"
                                        label="Planned coverage"
                                        rules={[{ required: true, whitespace: true, message: 'Please describe what will be covered.' }, { validator: validatePlannedCoverage }]}
                                        extra="At least 5 words. You can reuse this description as the coverage record after the session."
                                    >
                                        <Input.TextArea rows={3} placeholder="Describe the work, support, discussion or outcome planned for this session." />
                                    </Form.Item>
                                )}
                            </div>

                            <h4 className="qc-section-title ap-schedule-heading">When &amp; where</h4>
                            <div data-guide="schedule-delivery">
                                <Form.Item
                                    name="deliveryMethod"
                                    label="How will it be delivered?"
                                    rules={[
                                        {
                                            required: true,
                                            message: 'Please select a delivery method.'
                                        }
                                    ]}
                                >
                                    <DeliveryChoice
                                        onPicked={(value: Delivery) => {
                                            if (value === 'in_person') {
                                                form.setFieldsValue({
                                                    useDifferentLocation: false,
                                                    location: 'At Center',
                                                    meetingLink: undefined
                                                })
                                                return
                                            }

                                            if (value === 'virtual') {
                                                form.setFieldsValue({
                                                    useDifferentLocation: false,
                                                    location: undefined
                                                })
                                                return
                                            }

                                            form.setFieldsValue({
                                                useDifferentLocation: false,
                                                location: undefined,
                                                meetingLink: undefined
                                            })
                                        }}
                                    />
                                </Form.Item>
                            </div>

                            <div data-guide="schedule-datetime">
                                <AppointmentDateTimeFields form={form} />
                            </div>

                            <Form.Item
                                noStyle
                                shouldUpdate={(prev, cur) =>
                                    prev.deliveryMethod !== cur.deliveryMethod ||
                                    prev.useDifferentLocation !== cur.useDifferentLocation
                                }
                            >
                                {({ getFieldValue }) => {
                                    const deliveryMethod = getFieldValue('deliveryMethod')
                                    const useDifferentLocation =
                                        !!getFieldValue('useDifferentLocation')

                                    if (deliveryMethod === 'virtual') {
                                        return (
                                            <Form.Item
                                                name="meetingLink"
                                                label="Meeting Link"
                                                rules={[
                                                    {
                                                        required: true,
                                                        message: 'Please provide a meeting link for virtual appointments.'
                                                    }
                                                ]}
                                            >
                                                <Input placeholder="Paste meeting link here" />
                                            </Form.Item>
                                        )
                                    }

                                    if (deliveryMethod === 'in_person') {
                                        return (
                                            <Row gutter={[12, 8]} align="middle">
                                                <Col xs={24} md={16}>
                                                    <Form.Item
                                                        name="location"
                                                        label="Location"
                                                        rules={[
                                                            {
                                                                required: true,
                                                                whitespace: true,
                                                                message: 'Please provide the appointment location.'
                                                            }
                                                        ]}
                                                    >
                                                        <Input
                                                            disabled={!useDifferentLocation}
                                                            placeholder={
                                                                useDifferentLocation
                                                                    ? 'Enter venue or address'
                                                                    : 'At Center'
                                                            }
                                                        />
                                                    </Form.Item>
                                                </Col>

                                                <Col xs={24} md={8}>
                                                    <Form.Item
                                                        name="useDifferentLocation"
                                                        valuePropName="checked"
                                                        style={{
                                                            marginTop: screens.md ? 30 : 0,
                                                            marginBottom: 24
                                                        }}
                                                    >
                                                        <Checkbox
                                                            onChange={event => {
                                                                form.setFieldsValue({
                                                                    location: event.target.checked
                                                                        ? ''
                                                                        : 'At Center'
                                                                })
                                                            }}
                                                        >
                                                            Use different location
                                                        </Checkbox>
                                                    </Form.Item>
                                                </Col>
                                            </Row>
                                        )
                                    }

                                    return null
                                }}
                            </Form.Item>
                        </>
                    ) : (
                        <>
                            <Alert
                                type='info'
                                showIcon
                                message='Set up the food menu now or skip it'
                                description='The appointment and menu will be saved together. You can add or edit menu items later.'
                                style={{ marginBottom: 16 }}
                            />

                            <Form.Item
                                name='foodMenuEnabled'
                                valuePropName='checked'
                                initialValue={false}
                            >
                                <Checkbox>Enable a food menu for this in-person appointment</Checkbox>
                            </Form.Item>

                            <Form.Item noStyle shouldUpdate={(prev, cur) => prev.foodMenuEnabled !== cur.foodMenuEnabled}>
                                {({ getFieldValue }) => getFieldValue('foodMenuEnabled') ? (
                                    <Form.List
                                        name='foodMenu'
                                        rules={[
                                            {
                                                validator: async (_, items) => {
                                                    if (!items?.length) throw new Error('Add at least one menu item or disable the food menu.')
                                                }
                                            }
                                        ]}
                                    >
                                        {(fields, { add, remove }, { errors }) => (
                                            <Space direction='vertical' size={12} style={{ width: '100%' }}>
                                                {fields.map((field, index) => (
                                                    <Card
                                                        key={field.key}
                                                        size='small'
                                                        title={`Menu item ${index + 1}`}
                                                        extra={
                                                            <Button danger type='text' onClick={() => remove(field.name)}>
                                                                Remove
                                                            </Button>
                                                        }
                                                    >
                                                        <Form.Item name={[field.name, 'id']} hidden>
                                                            <Input />
                                                        </Form.Item>
                                                        <Form.Item
                                                            name={[field.name, 'name']}
                                                            label='Item name'
                                                            rules={[{ required: true, whitespace: true, message: 'Enter the item name.' }]}
                                                        >
                                                            <Input placeholder='e.g. Chicken wrap' />
                                                        </Form.Item>
                                                        <Row gutter={12}>
                                                            <Col xs={24} sm={12}>
                                                                <Form.Item
                                                                    name={[field.name, 'category']}
                                                                    label='Category'
                                                                    initialValue='meal'
                                                                    rules={[{ required: true }]}
                                                                >
                                                                    <Select options={FOOD_CATEGORY_OPTIONS} />
                                                                </Form.Item>
                                                            </Col>
                                                            <Col xs={24} sm={12}>
                                                                <Form.Item name={[field.name, 'quantityAvailable']} label='Quantity available'>
                                                                    <InputNumber min={1} precision={0} style={{ width: '100%' }} placeholder='Optional' />
                                                                </Form.Item>
                                                            </Col>
                                                        </Row>
                                                        <Form.Item name={[field.name, 'description']} label='Description'>
                                                            <Input.TextArea rows={2} placeholder='Optional description' />
                                                        </Form.Item>
                                                        <Form.Item name={[field.name, 'dietaryNote']} label='Dietary note'>
                                                            <Input placeholder='e.g. Vegetarian, contains nuts' />
                                                        </Form.Item>
                                                    </Card>
                                                ))}

                                                <Button
                                                    type='dashed'
                                                    block
                                                    icon={<PlusOutlined />}
                                                    onClick={() => add({ id: makeFoodMenuItemId(), category: 'meal' })}
                                                >
                                                    Add menu item
                                                </Button>
                                                <Form.ErrorList errors={errors} />
                                            </Space>
                                        )}
                                    </Form.List>
                                ) : null}
                            </Form.Item>
                        </>
                    )}

                    <Form.Item style={{ marginTop: createStep === 1 ? 24 : undefined, marginBottom: 0 }}>
                        {createStep === 0 ? (
                            <Button
                                data-guide="schedule-submit"
                                type='primary'
                                htmlType={createDeliveryMethod === 'in_person' ? 'button' : 'submit'}
                                onClick={createDeliveryMethod === 'in_person' ? goToCreateFoodMenuStep : undefined}
                                loading={loading}
                                block
                                disabled={
                                    !activeProgramId ||
                                    (scheduleMode === 'individual'
                                        ? !pickedParticipantId
                                        : !pickedGroupKey || !selectedScopeInterventions.length)
                                }
                            >
                                {createDeliveryMethod === 'in_person'
                                    ? 'Next: Food Menu'
                                    : scheduleMode === 'group'
                                        ? 'Save Group Appointments'
                                        : 'Save Appointment'}
                            </Button>
                        ) : (
                            <Row gutter={[12, 12]} style={{ width: '100%' }}>
                                <Col xs={24} sm={12}>
                                    <Button block onClick={() => setCreateStep(0)} disabled={loading}>
                                        Back
                                    </Button>
                                </Col>
                                <Col xs={24} sm={12}>
                                    <Button data-guide="schedule-submit" block type='primary' htmlType='submit' loading={loading}>
                                        {scheduleMode === 'group' ? 'Save Group Appointments' : 'Save Appointment'}
                                    </Button>
                                </Col>
                            </Row>
                        )}
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                wrapClassName="mobile-sheet"
                className="guide-edit-appointment-modal"
                centered
                title='Change time or place'
                open={editModalOpen}
                onCancel={closeEditModal}
                footer={
                    <div className='ap-dialog-footer'>
                        <p className='ap-dialog-note'>SMEs who already confirmed are asked to confirm again when the time or place changes, and get an updated invite.</p>
                        <Button block type='primary' className='guide-edit-appointment-submit' loading={editLoading} onClick={() => editForm.submit()}>
                            Save changes
                        </Button>
                    </div>
                }
                destroyOnClose
            >
                <Form layout='vertical' form={editForm} onFinish={handleEditAppointment}>
                    <div data-guide="edit-delivery">
                        <Form.Item
                            name="deliveryMethod"
                            label="How will it be delivered?"
                            rules={[
                                {
                                    required: true,
                                    message: 'Please select a delivery method.'
                                }
                            ]}
                        >
                            <DeliveryChoice
                                onPicked={(value: Delivery) => {
                                    if (value === 'in_person') {
                                        const existingLocation = String(
                                            editForm.getFieldValue('location') || ''
                                        ).trim()

                                        editForm.setFieldsValue({
                                            useDifferentLocation:
                                                isDifferentAppointmentLocation(existingLocation),
                                            location: existingLocation || 'At Center',
                                            meetingLink: undefined
                                        })
                                        return
                                    }

                                    if (value === 'virtual') {
                                        editForm.setFieldsValue({
                                            useDifferentLocation: false,
                                            location: undefined
                                        })
                                        return
                                    }

                                    editForm.setFieldsValue({
                                        useDifferentLocation: false,
                                        location: undefined,
                                        meetingLink: undefined
                                    })
                                }}
                            />
                        </Form.Item>
                        <Form.Item
                            noStyle
                            shouldUpdate={(prev, cur) =>
                                prev.deliveryMethod !== cur.deliveryMethod ||
                                prev.useDifferentLocation !== cur.useDifferentLocation
                            }
                        >
                            {({ getFieldValue }) => {
                                const deliveryMethod = getFieldValue('deliveryMethod')
                                const useDifferentLocation =
                                    !!getFieldValue('useDifferentLocation')

                                if (deliveryMethod === 'virtual') {
                                    return (
                                        <Form.Item
                                            name="meetingLink"
                                            label="Meeting Link"
                                            rules={[
                                                {
                                                    required: true,
                                                    message: 'Please provide the meeting link.'
                                                }
                                            ]}
                                        >
                                            <Input placeholder="Paste meeting link here" />
                                        </Form.Item>
                                    )
                                }

                                if (deliveryMethod === 'in_person') {
                                    return (
                                        <Row gutter={[12, 8]} align="middle">
                                            <Col xs={24} md={16}>
                                                <Form.Item
                                                    name="location"
                                                    label="Location"
                                                    rules={[
                                                        {
                                                            required: true,
                                                            whitespace: true,
                                                            message: 'Please provide the appointment location.'
                                                        }
                                                    ]}
                                                >
                                                    <Input
                                                        disabled={!useDifferentLocation}
                                                        placeholder={
                                                            useDifferentLocation
                                                                ? 'Enter venue or address'
                                                                : 'At Center'
                                                        }
                                                    />
                                                </Form.Item>
                                            </Col>

                                            <Col xs={24} md={8}>
                                                <Form.Item
                                                    name="useDifferentLocation"
                                                    valuePropName="checked"
                                                    style={{
                                                        marginTop: screens.md ? 30 : 0,
                                                        marginBottom: 24
                                                    }}
                                                >
                                                    <Checkbox
                                                        onChange={event => {
                                                            editForm.setFieldsValue({
                                                                location: event.target.checked
                                                                    ? ''
                                                                    : 'At Center'
                                                            })
                                                        }}
                                                    >
                                                        Use different location
                                                    </Checkbox>
                                                </Form.Item>
                                            </Col>
                                        </Row>
                                    )
                                }

                                return null
                            }}
                        </Form.Item>
                    </div>

                    <div data-guide="edit-session-content">
                        <Form.Item
                            name='sessionTitle'
                            label='Session Title'
                            rules={[{ required: true, message: 'Please add a session title.' }]}
                        >
                            <Input placeholder='e.g. Introduction to Maths' />
                        </Form.Item>

                        {usesTrainingTopicsForEditing ? (
                            <>
                                <Form.Item
                                    name='plannedTopics'
                                    label='Planned topics'
                                    rules={[{ required: true, message: 'Please add at least one topic.' }]}
                                    extra='These are planned training topics. Record the actual topics delivered in Meeting Coverage.'
                                >
                                    <CoverageTopicSelect topics={coverageTopicCatalog} />
                                </Form.Item>
                                <Form.Item
                                    name='plannedCoverage'
                                    label='Planned coverage description'
                                    rules={[{ required: true, whitespace: true, message: 'Please describe what the training will cover.' }, { validator: validatePlannedCoverage }]}
                                    extra='At least 5 words. Explain the intended learning, activity or outcome.'
                                >
                                    <Input.TextArea rows={3} placeholder='Describe what participants will learn, work through or achieve in this session.' />
                                </Form.Item>
                            </>
                        ) : (
                            <Form.Item
                                name='plannedCoverage'
                                label='Planned coverage'
                                rules={[{ required: true, whitespace: true, message: 'Please describe what will be covered.' }, { validator: validatePlannedCoverage }]}
                                extra='At least 5 words. This can be reused as the coverage record after the session.'
                            >
                                <Input.TextArea rows={3} placeholder='Describe the work, support, discussion or outcome planned for this session.' />
                            </Form.Item>
                        )}

                    </div>

                    {/*
                        A meeting that already has attendance or coverage keeps
                        its slot. Everything else on this form stays editable —
                        the title and planned coverage are still worth
                        correcting — but moving the date would orphan the
                        check-ins recorded against the original one.
                    */}
                    {selectedAppt && !canReschedule(selectedAppt) ? (
                        <Alert
                            type='info'
                            showIcon
                            style={{ marginBottom: 12 }}
                            message='The date and time are locked'
                            description={rescheduleBlockReason(selectedAppt)}
                        />
                    ) : null}

                    <div data-guide="edit-datetime">
                        <AppointmentDateTimeFields
                            form={editForm}
                            allowPast
                            disabled={Boolean(selectedAppt && !canReschedule(selectedAppt))}
                        />
                    </div>

                    {/*
                        Only a genuine reschedule asks for a reason.

                        This used to render unconditionally, so editing the title
                        or the planned coverage of an untouched future meeting
                        still demanded an explanation for a move that was not
                        happening. It now appears when the meeting has already
                        started AND the date or time in the form differs from
                        what was loaded — which is exactly when the submit
                        handler requires it.
                    */}
                    <Form.Item noStyle shouldUpdate>
                        {({ getFieldsValue }) => {
                            if (!selectedAppt || !hasStarted(selectedAppt)) return null

                            const { startsAt, endsAt } = getFieldsValue(['startsAt', 'endsAt']) as {
                                startsAt?: Dayjs
                                endsAt?: Dayjs
                            }
                            if (!startsAt?.isValid?.() || !endsAt?.isValid?.()) return null

                            const originalStart = tsToDayjs(selectedAppt.startTime, selectedAppt.date)
                            const originalEnd = tsToDayjs(selectedAppt.endTime, selectedAppt.date)
                            const moved =
                                !originalStart.isSame(startsAt, 'minute') ||
                                !originalEnd.isSame(endsAt, 'minute')

                            if (!moved) return null

                            return (
                                <div data-guide="edit-reschedule-reason">
                                    <Form.Item
                                        name='rescheduleReason'
                                        label='Reason for rescheduling'
                                        rules={[{ required: true, whitespace: true, message: 'Give a reason for moving a meeting that has already started.' }]}
                                        extra='This meeting has already started, so the change is recorded as a reschedule.'
                                    >
                                        <Input.TextArea rows={2} placeholder='Why is this session moving?' />
                                    </Form.Item>
                                </div>
                            )
                        }}
                    </Form.Item>
                </Form>
            </Modal>



            <SessionReviewModal
                open={monthReviewOpen}
                onClose={() => setMonthReviewOpen(false)}
                reviewRange={reviewRange}
                reviewDate={reviewDate}
                onRangeChange={setReviewRange}
                onDateChange={value => setReviewDate(value || dayjs())}
                // All sessions: the review has its own date range, and the list's filters mustn't narrow the report.
                // Calendar mode: the user's own department's sessions, not every department they can see.
                groupedDisplayAppointments={calendarMode ? allDisplayAppointments.filter(isOwnAppointment) : allDisplayAppointments}
                derivedStatus={derivedStatus as any}
                getDisplayRowMembers={getDisplayRowMembers as any}
                getAttendanceCounts={getAttendanceCounts as any}
                isMemberCheckedIn={isMemberCheckedIn as any}
                deliveryMethods={DELIVERY_METHODS.map(({ label, value }) => ({ label, value }))}
            />



            <Modal
                wrapClassName="mobile-sheet"
                centered
                title={foodMenuRecord ? `Food Menu — ${foodMenuRecord.interventionTitle}` : 'Food Menu'}
                open={foodMenuModalOpen}
                onCancel={closeFoodMenuModal}
                footer={foodMenuTab === 'setup' && canManageFoodMenu(foodMenuRecord) ? (
                    <Button block type='primary' loading={savingFoodMenu} onClick={() => foodMenuForm.submit()}>Save food menu</Button>
                ) : null}
                width={screens.lg ? 900 : screens.md ? 760 : '100%'}
                style={screens.md ? undefined : { maxWidth: '100vw' }}
                destroyOnClose
            >
                {foodMenuRecord ? (
                    <Space direction='vertical' size={12} style={{ width: '100%' }}>
                        <Alert
                            type='info'
                            showIcon
                            message={canManageFoodMenu(foodMenuRecord) ? 'List what SMEs can choose for this meeting.' : 'Food menu for this appointment'}
                            description={
                                !canManageFoodMenu(foodMenuRecord)
                                    ? 'This appointment has passed, so the menu is shown as read-only.'
                                    : Array.isArray((foodMenuRecord as any)?._groupMembers)
                                        ? 'This menu will be saved to every appointment in this grouped session so each SME sees the same choices.'
                                        : 'This menu will be saved to this appointment so the SME can choose from the listed items.'
                            }
                        />

                        <Descriptions bordered size='small' column={screens.md ? 2 : 1}>
                            <Descriptions.Item label='Date'>
                                {dayjs(foodMenuRecord.date).format('YYYY-MM-DD')}
                            </Descriptions.Item>
                            <Descriptions.Item label='Time'>
                                {formatTime(foodMenuRecord.startTime)} — {formatTime(foodMenuRecord.endTime)}
                            </Descriptions.Item>
                            <Descriptions.Item label='Session'>
                                {foodMenuRecord.sessionTitle || foodMenuRecord.interventionTitle}
                            </Descriptions.Item>
                            <Descriptions.Item label='Participants'>
                                {Array.isArray((foodMenuRecord as any)?._groupMembers)
                                    ? `${(foodMenuRecord as any)._groupMembers.length} SMEs`
                                    : foodMenuRecord.participantName}
                            </Descriptions.Item>
                        </Descriptions>

                        <Segmented
                            block
                            value={foodMenuTab}
                            onChange={value => setFoodMenuTab(value as 'setup' | 'selections')}
                            options={[
                                { label: 'Menu Setup', value: 'setup' },
                                {
                                    label: `SME Choices (${getFoodSelectionsForRecord(foodMenuRecord).length})`,
                                    value: 'selections'
                                }
                            ]}
                        />

                        {foodMenuTab === 'setup' ? (
                            <Form
                                layout='vertical'
                                form={foodMenuForm}
                                onFinish={saveFoodMenu}
                                disabled={!canManageFoodMenu(foodMenuRecord)}
                            >
                                <Form.Item name='foodMenuEnabled' valuePropName='checked'>
                                    <Checkbox>Allow SMEs to select a food option for this appointment</Checkbox>
                                </Form.Item>

                                <Form.List name='foodMenu'>
                                    {(fields, { add, remove }) => (
                                        <Space direction='vertical' style={{ width: '100%' }} size={12}>
                                            {fields.map(field => (
                                                <Card
                                                    key={field.key}
                                                    size='small'
                                                    title={`Menu Item ${field.name + 1}`}
                                                    extra={
                                                        canManageFoodMenu(foodMenuRecord) && fields.length > 1 ? (
                                                            <Button danger size='small' onClick={() => remove(field.name)}>
                                                                Remove
                                                            </Button>
                                                        ) : null
                                                    }
                                                >
                                                    <Form.Item name={[field.name, 'id']} hidden>
                                                        <Input />
                                                    </Form.Item>

                                                    <Row gutter={[12, 0]}>
                                                        <Col xs={24} md={12}>
                                                            <Form.Item
                                                                name={[field.name, 'name']}
                                                                label='Food / Drink Item'
                                                                rules={[{ required: true, message: 'Add the food item name.' }]}
                                                            >
                                                                <Input placeholder='e.g. Chicken wrap, vegetarian sandwich, bottled water' />
                                                            </Form.Item>
                                                        </Col>

                                                        <Col xs={24} md={6}>
                                                            <Form.Item
                                                                name={[field.name, 'category']}
                                                                label='Category'
                                                                rules={[{ required: true, message: 'Select category.' }]}
                                                            >
                                                                <Select options={FOOD_CATEGORY_OPTIONS} />
                                                            </Form.Item>
                                                        </Col>

                                                        <Col xs={24} md={6}>
                                                            <Form.Item name={[field.name, 'quantityAvailable']} label='Quantity'>
                                                                <Input type='number' min={0} placeholder='Optional' />
                                                            </Form.Item>
                                                        </Col>

                                                        <Col xs={24} md={12}>
                                                            <Form.Item name={[field.name, 'dietaryNote']} label='Dietary Note'>
                                                                <Input placeholder='e.g. Halal, vegetarian, contains nuts, sugar-free' />
                                                            </Form.Item>
                                                        </Col>

                                                        <Col xs={24} md={12}>
                                                            <Form.Item name={[field.name, 'description']} label='Description'>
                                                                <Input placeholder='Optional extra details' />
                                                            </Form.Item>
                                                        </Col>
                                                    </Row>
                                                </Card>
                                            ))}

                                            {canManageFoodMenu(foodMenuRecord) ? (
                                                <Button
                                                    block
                                                    icon={<PlusOutlined />}
                                                    onClick={() =>
                                                        add({
                                                            id: makeFoodMenuItemId(),
                                                            name: '',
                                                            category: 'meal',
                                                            description: '',
                                                            dietaryNote: '',
                                                            quantityAvailable: null
                                                        })
                                                    }
                                                >
                                                    Add Menu Item
                                                </Button>
                                            ) : null}
                                        </Space>
                                    )}
                                </Form.List>
                            </Form>
                        ) : getFoodSelectionsForRecord(foodMenuRecord).length > 0 ? (
                            <Card size='small' title='SME Food Choices'>
                                <Table
                                    rowKey={(row: FoodSelection, index?: number) => `${row.participantId}-${row.itemId}-${index}`}
                                    size='small'
                                    pagination={{ pageSize: 6, showSizeChanger: false }}
                                    scroll={{ x: 640 }}
                                    dataSource={getFoodSelectionsForRecord(foodMenuRecord)}
                                    columns={[
                                        {
                                            title: 'SME',
                                            dataIndex: 'participantName',
                                            key: 'participantName',
                                            render: (name: string, row: FoodSelection) => (
                                                <Space direction='vertical' size={0}>
                                                    <Text strong>{name || '-'}</Text>
                                                    <Text type='secondary' style={{ fontSize: 12 }}>
                                                        {row.participantEmail || 'No email on file'}
                                                    </Text>
                                                </Space>
                                            )
                                        },
                                        {
                                            title: 'Type',
                                            key: 'category',
                                            width: 110,
                                            render: (_: any, row: FoodSelection) => (
                                                <Tag color={String(row.category || row.itemCategory).toLowerCase() === 'drink' ? 'cyan' : 'green'}>
                                                    {getFoodCategoryLabel((row.category || row.itemCategory || 'meal') as FoodCategory)}
                                                </Tag>
                                            )
                                        },
                                        {
                                            title: 'Selected Item',
                                            dataIndex: 'itemName',
                                            key: 'itemName',
                                            render: (name: string) => <Tag color='blue'>{name}</Tag>
                                        },
                                    ]}
                                />
                            </Card>
                        ) : (
                            <Empty description='No SME food choices captured yet.' />
                        )}
                    </Space>
                ) : (
                    <Text type='secondary'>No appointment selected.</Text>
                )}
            </Modal>

            <Modal
                wrapClassName="mobile-sheet"
                centered
                title='Attendance QR'
                open={qrModalOpen}
                onCancel={closeQrModal}
                footer={
                    qrRecord
                        ? [
                            qrRecord.attendanceSession?.qrUrl ? (
                                <Button
                                    key='copy-link'
                                    icon={<LinkOutlined />}
                                    onClick={async () => {
                                        try {
                                            await navigator.clipboard.writeText(qrRecord.attendanceSession?.qrUrl || '')
                                            message.success('Check-in link copied.')
                                        } catch {
                                            message.error('Failed to copy link.')
                                        }
                                    }}
                                >
                                    Copy link
                                </Button>
                            ) : null,
                            isQrSessionActive(qrRecord) ? (
                                <Button
                                    key='close-qr'
                                    danger
                                    icon={<StopOutlined />}
                                    loading={qrLoading}
                                    onClick={() => closeQrSession(qrRecord)}
                                >
                                    Close check-in
                                </Button>
                            ) : null,
                        ].filter(Boolean)
                        : null
                }
                destroyOnClose
            >
                {qrRecord ? (
                    <Space direction='vertical' size={16} style={{ width: '100%' }}>
                        <Alert
                            type={isQrSessionActive(qrRecord) ? 'success' : 'warning'}
                            showIcon
                            message={
                                isQrSessionActive(qrRecord)
                                    ? 'Participants can scan this with a normal phone camera.'
                                    : 'This QR session is not active.'
                            }
                        />
                        <div className='ap-qr'>
                            {qrRecord.attendanceSession?.qrUrl ? (
                                <QRCode
                                    value={qrRecord.attendanceSession.qrUrl}
                                    size={260}
                                    errorLevel='M'
                                    status={isQrSessionActive(qrRecord) ? 'active' : 'expired'}
                                />
                            ) : (
                                <Text type='secondary'>No QR available.</Text>
                            )}
                        </div>
                        <p className='ap-qr-count'>
                            {getAttendanceCounts(qrRecord).checkedIn} of {getAttendanceCounts(qrRecord).total} checked in
                            {getAttendanceCounts(qrRecord).checkedIn ? ` · ${getAttendanceCounts(qrRecord).currentlyPresent} still here` : ''}
                        </p>
                    </Space>
                ) : (
                    <Text type='secondary'>No appointment selected.</Text>
                )}
            </Modal>

            <Modal
                wrapClassName="mobile-sheet"
                centered
                open={Boolean(completionPrompt)}
                title={null}
                closable={false}
                maskClosable={false}
                keyboard={false}
                width={680}
                footer={
                    <Row gutter={[12, 12]}>
                        <Col xs={24} sm={10}>
                            <Button
                                block
                                onClick={() => {
                                    if (appointmentCompletionStep === 1) {
                                        setAppointmentCompletionStep(0)
                                        setAppointmentCompletionFailureMessage('')
                                        appointmentCompletionForm.resetFields()
                                    } else {
                                        void continueAppointmentDelivery()
                                    }
                                }}
                                loading={savingAppointmentCompletion}
                            >
                                {appointmentCompletionStep === 1 ? 'Back' : 'Continue working'}
                            </Button>
                        </Col>
                        <Col xs={24} sm={14}>
                            <Button
                                block
                                type='primary'
                                icon={<CheckCircleOutlined />}
                                loading={savingAppointmentCompletion}
                                onClick={() =>
                                    appointmentCompletionStep === 0
                                        ? void openAppointmentCompletionEvidence()
                                        : appointmentCompletionForm.submit()
                                }
                            >
                                {appointmentCompletionStep === 0
                                    ? 'Continue to completion'
                                    : 'Complete intervention'}
                            </Button>
                        </Col>
                    </Row>
                }
            >
                <Steps
                    current={appointmentCompletionStep}
                    size='small'
                    items={[
                        { title: 'Review' },
                        { title: 'Evidence & completion' }
                    ]}
                    style={{ marginBottom: 20 }}
                />
                {appointmentCompletionStep === 0 ? (
                    <>
                        <style>{`
                    @media (prefers-reduced-motion: reduce) { [aria-hidden='true'][style*='completionRibbonFall'] { animation: none !important; display: none; } }
                    @keyframes completionRibbonFall {
                        0% { transform: translateY(-32px) rotate(0deg); opacity: 0; }
                        18% { opacity: 1; }
                        100% { transform: translateY(245px) rotate(250deg); opacity: 0; }
                    }
                `}</style>
                        <div style={{ position: 'relative', overflow: 'hidden', borderRadius: 16 }}>
                            {['#1677ff', '#52c41a', '#faad14', '#722ed1', '#eb2f96', '#13c2c2'].flatMap(
                                (color, colorIndex) => [0, 1].map(copy => (
                                    <span
                                        key={`${color}-${copy}`}
                                        aria-hidden='true'
                                        style={{
                                            position: 'absolute',
                                            zIndex: 0,
                                            top: -26,
                                            left: `${7 + colorIndex * 15 + copy * 5}%`,
                                            width: 8,
                                            height: 20,
                                            borderRadius: 3,
                                            background: color,
                                            animation: `completionRibbonFall ${2.2 + copy * 0.45}s ease-in ${colorIndex * 0.12}s 1 both`
                                        }}
                                    />
                                ))
                            )}

                            <div style={{ position: 'relative', zIndex: 1, padding: '8px 6px 4px' }}>
                                <div style={{ textAlign: 'center', marginBottom: 20 }}>
                                    <CheckCircleOutlined style={{ fontSize: 48, color: '#52c41a' }} />
                                    <Title level={3} style={{ margin: '10px 0 4px' }}>
                                        Planned sessions delivered
                                    </Title>
                                    <Text type='secondary'>
                                        {completionPrompt?.interventionTitle}
                                    </Text>
                                </div>

                                <Progress
                                    percent={Math.min(100, Math.round(((completionPrompt?.sessionsCompleted || 0) / Math.max(1, completionPrompt?.plannedSessions || 1)) * 100))}
                                    status='success'
                                    strokeWidth={12}
                                />
                                <Text type='secondary' style={{ display: 'block', textAlign: 'center' }}>
                                    {completionPrompt?.sessionsCompleted || 0}/{completionPrompt?.plannedSessions || 1} planned sessions attended
                                </Text>

                                <Row gutter={[12, 12]} style={{ marginTop: 18 }}>
                                    {[
                                        ['1', 'Review the carried-forward session notes and photos.'],
                                        ['2', 'Add the required evidence or completion summary.'],
                                        ['3', 'Confirm delivery details to create the MOV and request SME confirmation.']
                                    ].map(([step, text]) => (
                                        <Col xs={24} sm={8} key={step}>
                                            <Card size='small' style={{ height: '100%', background: 'var(--app-surface-sunken)' }}>
                                                <Tag color='blue' style={{ marginBottom: 8 }}>Step {step}</Tag>
                                                <Paragraph style={{ marginBottom: 0 }}>{text}</Paragraph>
                                            </Card>
                                        </Col>
                                    ))}
                                </Row>

                                <Alert
                                    type='warning'
                                    showIcon
                                    style={{ marginTop: 16 }}
                                    message='Reaching 100% does not close the intervention automatically.'
                                    description='Continue when the work is genuinely complete and ready for final evidence and SME confirmation. Choose “Continue working” if more delivery is still needed.'
                                />
                            </div>
                        </div>
                    </>
                ) : (
                    <Form
                        form={appointmentCompletionForm}
                        layout='vertical'
                        onFinish={submitAppointmentCompletion}
                        onFinishFailed={({ errorFields }) => message.warning(errorFields[0]?.errors?.[0] || 'Check the required completion fields.')}
                        scrollToFirstError
                    >
                        <Card size='small' style={{ marginBottom: 16, borderRadius: 12 }}>
                            <Text type='secondary'>Delivery method from appointment</Text>
                            <br />
                            <Text strong>
                                {DELIVERY_METHODS.find(
                                    method => method.value === completionPrompt?.deliveryMethod
                                )?.label || titleCase(completionPrompt?.deliveryMethod || '')}
                            </Text>
                        </Card>

                        <InterventionCompletionFields
                            context={appointmentCompletionContext}
                            failureMessage={appointmentCompletionFailureMessage}
                        />
                    </Form>
                )}
            </Modal>

            <Modal
                wrapClassName="mobile-sheet"
                className="guide-coverage-modal"
                centered
                width={600}
                title={coverageRecord?.sessionCoverage?.latest && coverageViewMode === 'summary'
                    ? 'Coverage saved'
                    : coverageRecord?.sessionCoverage?.latest
                        ? 'Update meeting coverage'
                        : 'Add meeting coverage'}
                open={coverageModalOpen}
                footer={coverageRecord && isApptDone(coverageRecord) ? (
                    <Button
                        block
                        type='primary'
                        className='guide-coverage-submit'
                        icon={coverageViewMode === 'summary' ? <EditOutlined /> : <CheckCircleOutlined />}
                        loading={savingCoverage}
                        onClick={coverageViewMode === 'summary' ? () => setCoverageViewMode('edit') : () => coverageForm.submit()}
                    >
                        {coverageViewMode === 'summary' ? 'Edit coverage' : coverageRecord?.sessionCoverage?.latest ? 'Save changes' : 'Save coverage'}
                    </Button>
                ) : null}
                onCancel={() => { if (!savingCoverageRef.current) closeCoverageModal() }}
                closable={!savingCoverage}
                maskClosable={!savingCoverage}
                keyboard={!savingCoverage}
                destroyOnClose
            >
                {coverageRecord && !isApptDone(coverageRecord) ? (
                    <Alert
                        type='info'
                        showIcon
                        message='Coverage is available after the meeting ends.'
                        style={{ marginBottom: 12 }}
                    />
                ) : null}

                {coverageViewMode === 'summary' && coverageRecord?.sessionCoverage?.latest ? (
                    <div>
                        {(() => {
                            const latest = coverageRecord.sessionCoverage?.latest as SessionCoverageEntry
                            const appointmentAttendance = String(coverageRecord.attendance?.status || '').toLowerCase()
                            const displayedSmeAttendance =
                                latest.smeAttendance && latest.smeAttendance !== 'unverified'
                                    ? latest.smeAttendance
                                    : appointmentAttendance === 'attended'
                                        ? 'attended'
                                        : appointmentAttendance === 'absent'
                                            ? 'no_show'
                                            : 'unverified'
                            const participated = displayedSmeAttendance === 'attended' || displayedSmeAttendance === 'partially_attended'
                            const linkedAssignment = assignedInterventions.find(
                                assignment => String(assignment?.id || '') === String(coverageRecord.assignedInterventionId || '')
                            )
                            const isReadyForCompletion = Boolean(
                                latest.completionRequired ||
                                (participated &&
                                    Number(linkedAssignment?.tracking?.sessionsLogged || 0) >=
                                    Math.max(1, Number(linkedAssignment?.plannedSessions) || 1))
                            )
                            const savedAt = toDateSafe(latest.createdAt)

                            return (
                                <Space direction='vertical' size={16} style={{ width: '100%' }}>
                                    <div
                                        style={{
                                            border: `1px solid ${latest.held ? '#b7eb8f' : '#ffccc7'}`,
                                            borderRadius: 12,
                                            padding: '12px 14px',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: 8
                                        }}
                                    >
                                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                            <Tag bordered color={latest.held ? 'green' : 'red'} style={{ borderRadius: 999, marginInlineEnd: 0 }}>{latest.held ? 'Session held' : 'Session not held'}</Tag>
                                            {latest.held ? (
                                                <Tag bordered color={participated ? 'blue' : displayedSmeAttendance === 'no_show' ? 'red' : 'gold'} style={{ borderRadius: 999, marginInlineEnd: 0 }}>
                                                    SME: {smeAttendanceLabel(displayedSmeAttendance)}
                                                </Tag>
                                            ) : null}
                                        </div>
                                        <Typography.Title level={5} style={{ margin: 0 }}>
                                            {latest.title || coverageRecord.sessionTitle || coverageRecord.interventionTitle}
                                        </Typography.Title>
                                        {savedAt ? (
                                            <Text type='secondary' style={{ fontSize: 12 }}>
                                                <CheckCircleOutlined style={{ color: '#52c41a' }} /> Saved {dayjs(savedAt).format('DD MMM YYYY, HH:mm')}{latest.createdByName ? ` by ${latest.createdByName}` : ''}
                                            </Text>
                                        ) : null}
                                    </div>

                                    {isReadyForCompletion ? (
                                        <div
                                            style={{
                                                border: '1px solid #ffe58f',
                                                borderRadius: 12,
                                                padding: '10px 14px',
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                gap: 12,
                                                flexWrap: 'wrap'
                                            }}
                                        >
                                            <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                                                <Text strong style={{ display: 'block' }}>Ready for completion</Text>
                                                <Text type='secondary' style={{ fontSize: 12 }}>Finish the completion checks and MOV setup, or add another session.</Text>
                                            </div>
                                            <Button
                                                type='primary'
                                                shape='round'
                                                style={{ flex: '1 1 160px' }}
                                                onClick={() => {
                                                    const assignmentIds = latest.completionAssignmentIds?.length
                                                        ? latest.completionAssignmentIds
                                                        : [String(coverageRecord.assignedInterventionId || '')].filter(Boolean)
                                                    setCompletionPrompt({
                                                        assignmentId: assignmentIds[0],
                                                        assignmentIds,
                                                        groupKey: latest.completionGroupKey,
                                                        appointmentId: coverageRecord.id,
                                                        interventionTitle:
                                                            coverageRecord.interventionTitle ||
                                                            latest.title ||
                                                            'Intervention',
                                                        sessionsCompleted: Number(linkedAssignment?.tracking?.sessionsLogged || 0),
                                                        plannedSessions: Math.max(1, Number(linkedAssignment?.plannedSessions) || 1),
                                                        deliveryMethod: deriveCompletionDelivery(assignmentIds, coverageRecord)
                                                    })
                                                    setAppointmentCompletionStep(0)
                                                    closeCoverageModal()
                                                }}
                                            >
                                                Complete Intervention
                                            </Button>
                                        </div>
                                    ) : null}

                                    {latest.held && latest.attendanceByParticipant?.length ? (
                                        <div>
                                            <Text strong>Attendance by SME</Text>
                                            <Table
                                                // A training SME's people share its participantId.
                                                rowKey={(item: any) => (item.attendeeId ? `${item.participantId}|${item.attendeeId}` : item.participantId)}
                                                size='small'
                                                style={{ marginTop: 6 }}
                                                dataSource={latest.attendanceByParticipant}
                                                pagination={{ pageSize: COVERAGE_ATTENDANCE_PAGE_SIZE, showSizeChanger: false, hideOnSinglePage: true, position: ['bottomCenter'] }}
                                                columns={[
                                                    {
                                                        title: 'SME', dataIndex: 'participantName',
                                                        render: (name: string, item: any) => (
                                                            <Space direction='vertical' size={0}>
                                                                <Text strong>{name || 'Unnamed SME'}</Text>
                                                                {item.participantEmail ? <Text type='secondary'>{item.participantEmail}</Text> : null}
                                                            </Space>
                                                        )
                                                    },
                                                    {
                                                        title: 'Attendance', dataIndex: 'outcome', width: 135,
                                                        render: (outcome: string) => (
                                                            <Tag color={outcome === 'attended' ? 'green' : outcome === 'no_show' ? 'red' : 'gold'}>
                                                                {outcome === 'attended' ? 'Attended' : outcome === 'no_show' ? 'No-show' : 'Unverified'}
                                                            </Tag>
                                                        )
                                                    }
                                                ]}
                                            />
                                        </div>
                                    ) : null}

                                    {!latest.held ? (
                                        <Descriptions size='small' column={1} bordered>
                                            <Descriptions.Item label='Reason'>
                                                {latest.notHeldReasonCategory
                                                    ? titleCase(latest.notHeldReasonCategory)
                                                    : '-'}
                                            </Descriptions.Item>
                                            <Descriptions.Item label='Additional details'>{latest.reasonNotHeld || '-'}</Descriptions.Item>
                                        </Descriptions>
                                    ) : participated ? (
                                        <>
                                            {(() => {
                                                const pct = Number(linkedAssignment?.computedProgress ?? linkedAssignment?.progress)
                                                const hasPct = Number.isFinite(pct)
                                                return (
                                                    <div style={{ border: '1px solid rgba(128,128,128,0.28)', borderRadius: 12, padding: '10px 14px' }}>
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
                                                            <Text type='secondary'>Intervention progress</Text>
                                                            <Text strong>
                                                                {hasPct ? `${Math.round(pct)}%` : 'Not recorded'}
                                                                {hasPct ? (
                                                                    <Text type='secondary' style={{ fontWeight: 400, fontSize: 12 }}>
                                                                        {' '}· {linkedAssignment?.tracking?.sessionsLogged ?? 0}/{linkedAssignment?.plannedSessions ?? 1} sessions
                                                                    </Text>
                                                                ) : null}
                                                            </Text>
                                                        </div>
                                                        {hasPct ? (
                                                            <Progress percent={Math.round(pct)} showInfo={false} size='small' style={{ margin: 0 }} />
                                                        ) : null}
                                                    </div>
                                                )
                                            })()}
                                            <div style={{ border: '1px solid rgba(128,128,128,0.28)', borderRadius: 12, padding: '10px 14px' }}>
                                                <Text type='secondary' style={{ display: 'block', marginBottom: 4 }}>What was covered and achieved</Text>
                                                <Text style={{ whiteSpace: 'pre-wrap' }}>
                                                    {latest.notes || latest.coveredPoints?.join('; ') || '-'}
                                                </Text>
                                            </div>
                                            {latest.coveredPoints?.some(point =>
                                                norm(point) !== norm(latest.notes)
                                            ) ? (
                                                <div>
                                                    <Text type='secondary' style={{ display: 'block', marginBottom: 6 }}>Formal topics covered</Text>
                                                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                                        {latest.coveredPoints.map(point => (
                                                            <Tag key={point} bordered color='blue' style={{ borderRadius: 999, marginInlineEnd: 0 }}>{point}</Tag>
                                                        ))}
                                                    </div>
                                                </div>
                                            ) : null}
                                        </>
                                    ) : (
                                        <Descriptions size='small' column={1} bordered>
                                            <Descriptions.Item label='Attendance notes'>{latest.notes || '-'}</Descriptions.Item>
                                        </Descriptions>
                                    )}

                                    {latest.held && (latest.actions?.length || latest.nextFocus) ? (
                                        <Descriptions size='small' column={1} bordered>
                                            {latest.actions?.length ? (
                                                <Descriptions.Item label='Agreed actions'>
                                                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                                                        {latest.actions.map(action => <li key={action}>{action}</li>)}
                                                    </ul>
                                                </Descriptions.Item>
                                            ) : null}
                                            {latest.nextFocus ? (
                                                <Descriptions.Item label='Next session focus'>{latest.nextFocus}</Descriptions.Item>
                                            ) : null}
                                        </Descriptions>
                                    ) : null}

                                    <CoveragePhotoGallery row={coverageRecord} />

                                    <Text type='secondary'>Session progress is calculated automatically from recorded SME attendance.</Text>
                                </Space>
                            )
                        })()}
                    </div>
                ) : (
                    <Form data-guide="coverage-form" layout='vertical' form={coverageForm} onFinish={saveCoverage}>
                        <CoverageNotesCopilot
                            sessionTitle={String(coverageRecord?.sessionTitle || coverageRecord?.interventionTitle || '')}
                            interventionTitle={String(coverageRecord?.interventionTitle || '')}
                            plannedCoverage={normalizePointList(
                                coverageRecord?.plannedCoverage || coverageRecord?.sessionCoverage?.plannedCoverage || []
                            )}
                            formalTopics={Boolean(isTrainingAcademyCoverage)}
                            attendanceLocked={
                                (coverageRecord as any)?._displayType === 'group' ||
                                getCoverageAttendanceMode(coverageRecord) === 'qr'
                            }
                            onDraft={applyCoverageDraft}
                        />
                        {getCoverageAttendanceMode(coverageRecord) === 'manual' ? (
                            <Form.Item
                                name='held'
                                label='Was the session held?'
                                rules={[{ required: true, message: 'Please select yes or no.' }]}
                            >
                                <ChoiceCards
                                    compact
                                    columns={2}
                                    label='Was the session held?'
                                    options={[
                                        { value: 'yes', label: 'Yes, it was held', icon: <CheckCircleOutlined /> },
                                        { value: 'no', label: 'No, it wasn’t', icon: <StopOutlined /> }
                                    ]}
                                />
                            </Form.Item>
                        ) : (
                            <Alert
                                type='success'
                                showIcon
                                message='Held - confirmed via QR attendance'
                                style={{ marginBottom: 16 }}
                            />
                        )}

                        <Form.Item noStyle shouldUpdate={(prev, cur) => prev.held !== cur.held}>
                            {({ getFieldValue }) => {
                                const held = getFieldValue('held') as MeetingHeld | undefined

                                if (held === 'no') {
                                    return (
                                        <>
                                            <Form.Item
                                                name='notHeldReasonCategory'
                                                label='Why wasn’t it held?'
                                                rules={[{ required: true, message: 'Please select a reason.' }]}
                                            >
                                                <ChoiceCards
                                                    compact
                                                    columns={3}
                                                    label='Why wasn’t it held?'
                                                    options={[
                                                        { value: 'no-show', label: 'Nobody came', icon: <UserOutlined /> },
                                                        { value: 'cancelled', label: 'Called off', icon: <StopOutlined /> },
                                                        { value: 'other', label: 'Something else', icon: <InfoCircleOutlined /> }
                                                    ]}
                                                />
                                            </Form.Item>
                                            <Form.Item
                                                name='reasonNotHeld'
                                                label='Additional details (optional)'
                                            >
                                                <Input.TextArea rows={3} placeholder='e.g. Participant unavailable, network issues, etc.' />
                                            </Form.Item>
                                        </>
                                    )
                                }

                                return (
                                    <>
                                        <Form.Item name='title' label='Session Title'>
                                            <Input disabled />
                                        </Form.Item>

                                        {(coverageRecord as any)?._displayType === 'group' && Array.isArray((coverageRecord as any)?._groupMembers) ? (
                                            <div style={{ marginBottom: 20 }}>
                                                <Space direction='vertical' size={8} style={{ width: '100%', marginBottom: 10 }}>
                                                    <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
                                                        <Text strong>Attendance by SME</Text>
                                                        {(
                                                            <Button
                                                                size='small'
                                                                icon={<CheckCircleOutlined />}
                                                                onClick={() => {
                                                                    const members = ((coverageRecord as any)?._groupMembers || []) as Appt[]

                                                                    const allAttended = members.reduce<
                                                                        Record<string, IndividualSmeAttendanceOutcome>
                                                                    >((result, member) => {
                                                                        result[member.id] = 'attended'
                                                                        return result
                                                                    }, {})

                                                                    coverageForm.setFieldsValue({
                                                                        participantAttendance: allAttended
                                                                    })
                                                                }}
                                                            >
                                                                Mark all attended
                                                            </Button>
                                                        )}
                                                    </Space>
                                                    {getCoverageAttendanceMode(coverageRecord) === 'qr' ? (
                                                        <Text type='secondary'>Filled in from QR check-in. Correct anyone who was there but didn’t scan.</Text>
                                                    ) : null}
                                                </Space>
                                                <Table<Appt>
                                                    rowKey='id'
                                                    size='small'
                                                    dataSource={(coverageRecord as any)._groupMembers as Appt[]}
                                                    pagination={{
                                                        current: coverageAttendancePage,
                                                        pageSize: COVERAGE_ATTENDANCE_PAGE_SIZE,
                                                        showSizeChanger: false,
                                                        hideOnSinglePage: true,
                                                        position: ['bottomCenter'],
                                                        onChange: setCoverageAttendancePage
                                                    }}
                                                    scroll={{ x: 480 }}
                                                    columns={[
                                                        {
                                                            title: 'SME', key: 'participant',
                                                            render: (_: unknown, member: Appt) => (
                                                                <Space direction='vertical' size={0}>
                                                                    <Text strong>{member.participantName || 'Unnamed SME'}</Text>
                                                                    <Text type='secondary' style={{ fontSize: 12 }}>
                                                                        {memberEmailOf(member, participantEmails) || 'No email on file'}
                                                                    </Text>
                                                                </Space>
                                                            )
                                                        },
                                                        {
                                                            title: 'Attendance', key: 'attendance', width: 220,
                                                            render: (_: unknown, member: Appt) => (
                                                                <Form.Item
                                                                    name={['participantAttendance', member.id]}
                                                                    preserve
                                                                    rules={[{ required: true, message: 'Choose one.' }]}
                                                                    style={{ marginBottom: 0 }}
                                                                    extra={getCoverageAttendanceMode(coverageRecord) === 'qr' && isGroupMemberCheckedIn(coverageRecord, member, participantEmails) ? 'Checked in by QR' : undefined}
                                                                >
                                                                    <Segmented
                                                                        size='small'
                                                                        aria-label={'Attendance for ' + (member.participantName || 'SME')}
                                                                        options={[
                                                                            { label: 'Attended', value: 'attended' },
                                                                            { label: 'No-show', value: 'no_show' }
                                                                        ]}
                                                                    />
                                                                </Form.Item>
                                                            )
                                                        }
                                                    ]}
                                                />
                                            </div>
                                        ) : (
                                            <Form.Item
                                                name='smeAttendance'
                                                label='Did the SME attend?'
                                                rules={[{ required: true, message: 'Please record whether the SME attended.' }]}
                                                extra={getCoverageAttendanceMode(coverageRecord) === 'qr' ? 'Filled in from QR check-in.' : undefined}
                                            >
                                                <ChoiceCards
                                                    compact
                                                    columns={2}
                                                    label='Did the SME attend?'
                                                    options={[
                                                        { value: 'attended', label: 'Attended', icon: <CheckCircleOutlined /> },
                                                        { value: 'no_show', label: 'No-show', icon: <StopOutlined /> }
                                                    ]}
                                                />
                                            </Form.Item>
                                        )}

                                        <Form.Item noStyle shouldUpdate={(prev, cur) =>
                                            prev.smeAttendance !== cur.smeAttendance ||
                                            prev.participantAttendance !== cur.participantAttendance
                                        }>
                                            {({ getFieldValue: getAttendanceField }) => {
                                                const attendance = getAttendanceField('smeAttendance') as SmeAttendanceOutcome | undefined
                                                const groupAttendance = Object.values(
                                                    (getAttendanceField('participantAttendance') || {}) as Record<string, IndividualSmeAttendanceOutcome>
                                                )
                                                const participated = (coverageRecord as any)?._displayType === 'group'
                                                    ? groupAttendance.some(outcome => outcome === 'attended')
                                                    : attendance === 'attended' || attendance === 'partially_attended'

                                                if (!participated) {
                                                    const hasNonAttendanceOutcome =
                                                        (coverageRecord as any)?._displayType === 'group'
                                                            ? groupAttendance.some(outcome => outcome === 'no_show')
                                                            : attendance === 'no_show'
                                                    if (!hasNonAttendanceOutcome) return null

                                                    return (
                                                        <>
                                                            <Alert
                                                                type='info'
                                                                showIcon
                                                                message='No-show - no intervention progress will be added.'
                                                                style={{ marginBottom: 16 }}
                                                            />
                                                            <Form.Item
                                                                name='notes'
                                                                label='Attendance notes'
                                                                rules={[
                                                                    { required: true, whitespace: true, message: 'Please explain the attendance outcome.' },
                                                                    { validator: validateCoverageNotes }
                                                                ]}
                                                                extra='At least 5 words. Explain what happened and the follow-up needed.'
                                                            >
                                                                <Input.TextArea rows={3} placeholder='What happened and what follow-up is needed?' />
                                                            </Form.Item>
                                                        </>
                                                    )
                                                }

                                                return (
                                                    <>
                                                        {isTrainingAcademyCoverage ? (
                                                            <Form.Item
                                                                name='coveredPoints'
                                                                label='Formal topics / unit standards covered'
                                                                rules={[{ required: true, message: 'Please add at least one topic or unit standard.' }]}
                                                                extra='Choose an existing topic or unit standard. If none matches, type its full wording and choose Add new topic.'
                                                            >
                                                                <CoverageTopicSelect topics={coverageTopicCatalog} />
                                                            </Form.Item>
                                                        ) : null}

                                                        {(() => {
                                                            const planned = normalizePointList(
                                                                coverageRecord?.plannedCoverage || coverageRecord?.sessionCoverage?.plannedCoverage || []
                                                            ).join(' ').trim()
                                                            if (!planned) return null
                                                            return (
                                                                <div className='qc-quote ap-planned'>
                                                                    <div className='qc-quote-head'>
                                                                        <span className='qc-quote-who'>What was planned</span>
                                                                        <Button
                                                                            size='small'
                                                                            type='link'
                                                                            onClick={() => coverageForm.setFieldsValue({ notes: planned, usePlannedCoverage: false })}
                                                                        >
                                                                            Start from the plan
                                                                        </Button>
                                                                    </div>
                                                                    <p className='qc-quote-text'>{planned}</p>
                                                                </div>
                                                            )
                                                        })()}

                                                        <Form.Item noStyle shouldUpdate={(prev, cur) =>
                                                            prev.usePlannedCoverage !== cur.usePlannedCoverage
                                                        }>
                                                            {({ getFieldValue }) => {
                                                                const usingPlannedCoverage = getFieldValue('usePlannedCoverage') === true
                                                                return (
                                                                    <Form.Item
                                                                        name='notes'
                                                                        label='What was covered and achieved?'
                                                                        rules={usingPlannedCoverage
                                                                            ? []
                                                                            : [
                                                                                { required: true, whitespace: true, message: 'Please describe what was covered and achieved.' },
                                                                                { validator: validateCoverageNotes }
                                                                            ]}
                                                                        extra={usingPlannedCoverage
                                                                            ? 'The saved planned coverage will become this session\'s coverage record.'
                                                                            : isTrainingAcademyCoverage
                                                                                ? 'At least 5 words. Briefly explain how the listed topics were covered and applied.'
                                                                                : 'At least 5 words. Include the work completed, outcome, progress made, or next steps.'}
                                                                    >
                                                                        <Input.TextArea
                                                                            rows={5}
                                                                            disabled={usingPlannedCoverage}
                                                                            placeholder='Describe the work completed, outcome, progress made, and recommended next steps'
                                                                        />
                                                                    </Form.Item>
                                                                )
                                                            }}
                                                        </Form.Item>

                                                        <Form.Item
                                                            name='actionsText'
                                                            label='Agreed actions (optional)'
                                                            extra="One per line: who does what, by when. They show in the next session's brief."
                                                        >
                                                            <Input.TextArea
                                                                autoSize={{ minRows: 2, maxRows: 6 }}
                                                                placeholder={'Thandi to send 3 months of bank statements by Friday'}
                                                            />
                                                        </Form.Item>
                                                        <Form.Item name='nextFocus' label='Next session focus (optional)'>
                                                            <Input placeholder='e.g. Build a three-month cash flow forecast' maxLength={300} />
                                                        </Form.Item>
                                                    </>
                                                )
                                            }}
                                        </Form.Item>

                                        {(coverageRecord?.deliveryMethod === 'in_person' || coverageRecord?.sessionCoverage?.latest?.photos?.length) ? (
                                            <Form.Item
                                                label='Photos (optional)'
                                                extra={`${coveragePhotoFiles.length} new, ${existingCoveragePhotoUrls.length} saved. Changes apply when you save; closing discards them. Up to 8.`}
                                            >
                                                <Upload
                                                    listType='picture-card'
                                                    fileList={coveragePhotoFiles}
                                                    onChange={({ fileList }) => {
                                                        coveragePhotoFilesRef.current = fileList
                                                        setCoveragePhotoFiles(fileList)
                                                    }}
                                                    disabled={savingCoverage}
                                                    beforeUpload={() => false}
                                                    multiple
                                                    accept='image/*'
                                                >
                                                    {coveragePhotoFiles.length + existingCoveragePhotoUrls.length >= 8 ? null : (
                                                        <div>
                                                            <UploadOutlined />
                                                            <div style={{ marginTop: 8 }}>Add photo</div>
                                                        </div>
                                                    )}
                                                </Upload>
                                                {existingCoveragePhotoUrls.length > 0 && (
                                                    <Space wrap style={{ marginTop: 8 }}>
                                                        {existingCoveragePhotoUrls.map((url, index) => (
                                                            <Space key={url} direction='vertical' size={4} align='center'>
                                                                <Image
                                                                    src={url}
                                                                    alt={`Saved coverage photo ${index + 1}`}
                                                                    width={80}
                                                                    height={80}
                                                                    style={{ objectFit: 'cover', borderRadius: 6 }}
                                                                />
                                                                <Button
                                                                    size='small'
                                                                    danger
                                                                    icon={<DeleteOutlined />}
                                                                    aria-label={`Remove saved coverage photo ${index + 1}`}
                                                                    disabled={savingCoverage}
                                                                    onClick={() => setExistingCoveragePhotoUrls(current => current.filter(savedUrl => savedUrl !== url))}
                                                                >
                                                                    Remove
                                                                </Button>
                                                            </Space>
                                                        ))}
                                                    </Space>
                                                )}
                                            </Form.Item>
                                        ) : null}
                                    </>
                                )
                            }}
                        </Form.Item>
                    </Form>
                )}
            </Modal>
        </div >
    )
}

export default Appointments
