import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
    Alert,
    Button,
    Card,
    Col,
    DatePicker,
    Divider,
    Drawer,
    Empty,
    Form,
    Image,
    Input,
    Modal,
    Pagination,
    Progress,
    Row,
    Segmented,
    Select,
    Skeleton,
    Space,
    Tag,
    Tooltip,
    Typography,
    Upload,
    message,
    theme
} from 'antd'
import './success-story.css'
import { listEvents, type EventRecord } from '@/services/eventService'
import { departmentHasRole, departmentNameOf, loadDepartmentRoles } from '@/services/departmentRoles'
import { getStoryInvitees } from './storyEvent'
import { SortSelect, type SortOption } from '@/components/workspace'
import './challenge-workspace.css'
import {
    BankOutlined,
    BellOutlined,
    ClockCircleOutlined,
    FieldTimeOutlined,
    HistoryOutlined,
    SortAscendingOutlined,
    PercentageOutlined,
    RiseOutlined,
    CalendarOutlined,
    CheckCircleOutlined,
    ArrowLeftOutlined,
    ArrowRightOutlined,
    CloseOutlined,
    ExclamationCircleOutlined,
    EyeOutlined,
    FilePdfOutlined,
    PictureOutlined,
    PlusOutlined,
    RightOutlined,
    TeamOutlined,
    RobotOutlined,
    SearchOutlined,
    TrophyOutlined,
    UploadOutlined,
    WarningOutlined
} from '@ant-design/icons'
import { Helmet } from 'react-helmet'
import dayjs from 'dayjs'
import { getAuth } from 'firebase/auth'
import { db, storage } from '@/firebase'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { useActiveProgramId } from '@/lib/useActiveProgramId'
import {
    addDoc,
    arrayUnion,
    collection,
    doc,
    getDoc,
    getDocs,
    query,
    Timestamp,
    updateDoc,
    where
} from 'firebase/firestore'
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage'
import { withOwner, type UploadOwner } from '@/lib/storageOwner'
import EventNatureCards, { natureFromFormat, type EventNature } from './EventNatureCards'
import ChallengeCheckInModal, { type CheckInValues } from './ChallengeCheckInModal'
import { notifyMonitoringOfCheckIn, sendChallengeFollowUp } from './challengeNotifications'
import ChallengeFormModal from './ChallengeFormModal'
import StoryReaderModal from './StoryReaderModal'
import ChallengeSummaryModal from './ChallengeSummaryModal'
import './story-reader.css'
import { MotionCard } from '@/components/dashboards/metrics/Header'
import { MetricsGrid, type DashboardMetric } from '@/components/dashboards/metrics/MetricsGrid'
import { useIsMobile } from '@/hooks/useIsMobile'
const { Paragraph } = Typography
const { TextArea } = Input

type SmeOption = {
    appId: string
    participantId: string
    companyName: string
    email?: string
    programId?: string
    application?: any
}

type InterventionOption = {
    id: string
    interventionId?: string
    interventionTitle: string
    departmentId?: string
    departmentName?: string
    assigneeId?: string
    assigneeName?: string
    status?: string
    assignmentIds?: string[]
    monthTags?: string[]
    occurrenceCount?: number
    completedAt?: any
}

type Attachment = {
    name: string
    url: string
    path: string
    type: string
    size: number
}

type SuccessStory = {
    id: string
    title?: string
    smeName: string
    interventionTitle?: string
    summary: string
    storyKind?: 'SMME' | 'Event'
    source?: 'SME' | 'Department'
    departmentName?: string
    programId?: string
    coverImageUrl?: string
    background?: string
    lepharoJourney?: string
    achievement?: string
    lepharoRole?: string
    eventBackground?: string
    attendees?: string
    attendeeCount?: number
    attendeeCountBasis?: 'invited'
    eventId?: string | null
    eventTitle?: string
    eventBenefits?: string
    eventNature?: EventNature | null
    smeComment?: string
    attachments?: Attachment[]
    createdAt?: any
}

type Challenge = {
    id: string
    title: string
    details: string
    challengeType?: ChallengeType
    smeIds?: string[]
    smeNames?: string[]
    communicationItems?: string[]
    communicationAttempts?: CommunicationAttempt[]
    mitigationSteps?: string[]
    dueDate?: any
    checkIns?: ChallengeCheckIn[]
    lastCheckInAt?: any
    followUps?: ChallengeFollowUp[]
    lastFollowUpAt?: any
    status?: string
    departmentId?: string
    departmentName?: string
    createdById?: string
    createdByName?: string
    createdAt?: any
}

type ChallengeFollowUp = {
    at?: any
    byId?: string | null
    byName?: string | null
    note?: string | null
}

type ChallengeCheckIn = {
    answeredAt?: any
    answeredByName?: string | null
    outcome: 'mitigated' | 'in_progress' | 'not_mitigated'
    resolutionNote?: string | null
    reasonCategory?: string | null
    reason?: string | null
    supportNeeded?: string | null
    previousDueDate?: any
    newDueDate?: any
}

type ChallengeStatus = 'Open' | 'In Progress' | 'Resolved' | 'Closed'
type ChallengeType = 'General' | 'Unresponsive SMEs'
type CommunicationAttempt = {
    channel: string
    attemptedAt?: any
    items?: string[]
    notes: string
}
type PageSegment = 'stories' | 'challenges'
type ChallengeSort = 'overdue' | 'due' | 'newest' | 'oldest' | 'title'

const CHALLENGE_SORT_OPTIONS: SortOption<ChallengeSort>[] = [
    { value: 'overdue', label: 'Overdue first', icon: <WarningOutlined /> },
    { value: 'due', label: 'Due soonest', icon: <CalendarOutlined /> },
    { value: 'newest', label: 'Newest', icon: <ClockCircleOutlined /> },
    { value: 'oldest', label: 'Oldest', icon: <HistoryOutlined /> },
    { value: 'title', label: 'Title A–Z', icon: <SortAscendingOutlined /> }
]
const CHALLENGE_PAGE_SIZE = 10

const acceptedStatuses = new Set(['accepted', 'approved', 'onboarded', 'active'])
const challengeStatuses: ChallengeStatus[] = ['Open', 'In Progress', 'Resolved', 'Closed']
const challengeTypes: ChallengeType[] = ['General', 'Unresponsive SMEs']
const communicationItemOptions = [
    'Unconfirmed completion of interventions',
    'Unconfirmed developmental plan',
    'Not accepting interventions',
    'Intervention scheduling',
    'Outstanding documents or information',
    'Other'
]
const newChallengeValues = () => ({
    challengeType: 'General',
    mitigationSteps: [],
    communicationAttempts: [{ channel: undefined, attemptedAt: dayjs(), items: [], notes: '' }],
    status: 'Open'
})
const communicationChannelOptions = ['Phone call', 'Email', 'WhatsApp', 'SMS', 'In person', 'Other']

const formatDateTime = (value: any) => {
    const date = value?.toDate?.() ? value.toDate() : value?.seconds ? new Date(value.seconds * 1000) : value
    return date && dayjs(date).isValid() ? dayjs(date).format('YYYY-MM-DD HH:mm') : '-'
}

const getCompanyName = (row: any) =>
    String(
        row.companyName ||
        row.registeredName ||
        row.businessName ||
        row.beneficiaryName ||
        row.name ||
        'Unknown SME'
    )

const clean = (value: any) => String(value || '').trim()
const norm = (value: any) => clean(value).toLowerCase().replace(/\s+/g, ' ')
const isClosedStatus = (value: any) => ['closed', 'resolved'].includes(norm(value))
const isCompletedIntervention = (row: any) => {
    const participantStatus = norm(row?.participantCompletionStatus || row?.beneficiaryCompletionStatus)
    return participantStatus === 'confirmed'
}

const firstText = (...values: any[]) => values.map(clean).find(Boolean) || ''

const getOnboardedDate = (app: any) =>
    dateLikeToDayjs(
        app?.signedAgreements?.['pre-incubation-contract']?.acceptedAt ||
        app?.onboardedAt ||
        app?.acceptedAt ||
        app?.updatedAt ||
        app?.createdAt
    )

const buildStoryPrefill = (sme: SmeOption, participant: any, completedRows: any[]) => {
    const app = sme.application || {}
    const company = sme.companyName
    const sector = firstText(participant?.sector, app?.sector, app?.businessSector, app?.industry)
    const description = firstText(
        participant?.businessDescription,
        participant?.companyDescription,
        participant?.businessOverview,
        participant?.natureOfBusiness,
        app?.businessDescription,
        app?.companyDescription,
        app?.businessOverview,
        app?.natureOfBusiness,
        app?.productsServices,
        app?.description
    )
    const founded = firstText(
        participant?.yearEstablished,
        participant?.yearFounded,
        participant?.foundedYear,
        app?.yearEstablished,
        app?.yearFounded,
        app?.foundedYear,
        app?.registrationDate,
        app?.incorporationDate
    )
    const town = firstText(participant?.town, participant?.city, app?.town, app?.city)
    const province = firstText(participant?.province, app?.province, app?.region)
    const location = [town, province].filter(Boolean).join(', ')

    const backgroundParts = [
        `${company} is${sector ? ` an SMME operating in the ${sector} sector` : ' an SMME'}.`,
        description ? description.replace(/\s+/g, ' ').trim().replace(/([^.!?])$/, '$1.') : '',
        founded ? `The business was established or registered in ${dayjs(founded).isValid() ? dayjs(founded).format('YYYY') : founded}.` : '',
        location ? `It operates from ${location}.` : ''
    ].filter(Boolean)

    const onboardedAt = getOnboardedDate(app)
    const completedTitles = Array.from(new Set(completedRows.map(row => firstText(row.interventionTitle, row.title, row.name)).filter(Boolean)))
    const departmentNames = Array.from(new Set(completedRows.map(row => firstText(row.departmentName)).filter(Boolean)))
    const journeyParts = [
        onboardedAt
            ? `${company} joined the Lepharo incubation programme in ${onboardedAt.format('MMMM YYYY')}.`
            : `${company} is participating in the Lepharo incubation programme.`,
        completedTitles.length
            ? `The SMME has completed ${completedTitles.join(', ')}${departmentNames.length ? ` with support from ${departmentNames.join(', ')}` : ''}.`
            : '',
        completedRows.length > 1 ? `A total of ${completedRows.length} completed intervention assignment${completedRows.length === 1 ? '' : 's'} is recorded for the SMME.` : ''
    ].filter(Boolean)

    return { background: backgroundParts.join(' '), lepharoJourney: journeyParts.join(' ') }
}

const requestAiDraft = async (title: string, content: unknown, instruction: string) => {
    const currentUser = getAuth().currentUser
    if (!currentUser) throw new Error('Please sign in again to use AI drafting.')
    const baseUrl = String(import.meta.env.VITE_AI_BACKEND_URL || 'https://yoursdvniel-lepharo-smart-inc.hf.space').replace(/\/$/, '')
    const response = await fetch(`${baseUrl}/report-writing`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${await currentUser.getIdToken()}`
        },
        body: JSON.stringify({
            action: 'improve',
            title,
            sectionTitle: 'Success story',
            contentType: 'narrative',
            content,
            instruction
        })
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.detail || 'AI drafting is temporarily unavailable.')
    return clean(data.suggestion)
}

const resolveStoryDepartmentScope = async (user: any) => {
    const departmentId = clean(user?.departmentId)
    let departmentData: any = {}
    if (departmentId) {
        const departmentDoc = await getDoc(doc(db, 'departments', departmentId))
        departmentData = departmentDoc.exists() ? departmentDoc.data() : {}
    }
    const departmentName = firstText(
        departmentData?.name,
        departmentData?.title,
        departmentData?.departmentName,
        user?.departmentName,
        user?.department
    )
    const role = norm(user?.role)
    const isMainDepartment = departmentData?.isMain === true || departmentData?.is_main === true || departmentData?.isPrimary === true || departmentData?.primary === true
    const elevatedRole = ['projectadmin', 'project_admin', 'system_admin', 'superadmin', 'director'].includes(role)
    const canSeeAll = elevatedRole || (role === 'operations' && isMainDepartment)
    const belongsToDepartment = (row: any) => {
        if (canSeeAll) return true
        const userIds = [user?.id, user?.uid].map(clean).filter(Boolean)
        if (userIds.length && (userIds.includes(clean(row?.createdById)) || userIds.includes(clean(row?.createdBy)))) return true
        return !!departmentId && clean(row?.departmentId) === departmentId
    }
    // M&E oversees every department's challenges (not their stories).
    const { roles, departments } = await loadDepartmentRoles()
    const isMonitoring = role === 'operations' && !!departmentId && departmentHasRole(departmentId, 'monitoring', roles, departments)
    return { departmentId, departmentName, isMainDepartment, canSeeAll, isMonitoring, departments, belongsToDepartment }
}

const dateLikeToDayjs = (value: any) => {
    if (!value) return null
    const raw = typeof value?.toDate === 'function'
        ? value.toDate()
        : value?.seconds
            ? new Date(value.seconds * 1000)
            : value
    const parsed = dayjs(raw)
    return parsed.isValid() ? parsed : null
}

const getInterventionMonthTag = (row: any) => {
    const dateValue =
        dateLikeToDayjs(row?.cycleMonth) ||
        dateLikeToDayjs(row?.monthKey) ||
        dateLikeToDayjs(row?.periodKey) ||
        dateLikeToDayjs(row?.cycleDate) ||
        dateLikeToDayjs(row?.interventionDate) ||
        dateLikeToDayjs(row?.scheduledDate) ||
        dateLikeToDayjs(row?.dueDate) ||
        dateLikeToDayjs(row?.createdAt)

    if (dateValue) return dateValue.format('MMM YYYY')

    const raw = clean(row?.cycleKey || row?.cycleMonth || row?.monthKey || row?.periodKey)
    return raw && raw.length <= 20 ? raw : ''
}

const uploadFiles = async (files: any[], folder: string, owner?: UploadOwner): Promise<Attachment[]> => {
    const list = files
        .map(item => item?.originFileObj || item)
        .filter(Boolean) as File[]

    const uploaded = await Promise.all(
        list.map(async file => {
            const safeName = file.name.replace(/[^\w.\-]+/g, '_')
            const path = `${folder}/${Date.now()}_${safeName}`
            const storageRef = ref(storage, path)
            await uploadBytes(storageRef, file, withOwner({}, owner))
            const url = await getDownloadURL(storageRef)
            return {
                name: file.name,
                url,
                path,
                type: file.type || 'application/octet-stream',
                size: file.size || 0
            }
        })
    )

    return uploaded
}

const StoryImagePreview: React.FC<{ files: any[] }> = ({ files }) => {
    const [images, setImages] = useState<{ name: string; url: string }[]>([])
    useEffect(() => {
        const previews = files.filter(file => file.originFileObj).map(file => ({ name: file.name, url: URL.createObjectURL(file.originFileObj) }))
        setImages(previews)
        return () => previews.forEach(image => URL.revokeObjectURL(image.url))
    }, [files])
    return images.length ? <Image.PreviewGroup><div className='story-image-row'>{images.map(image => <Image key={image.url} src={image.url} alt={image.name} width={96} height={80} style={{ objectFit: 'cover', borderRadius: 8 }} />)}</div></Image.PreviewGroup> : <Paragraph type='secondary'>No images added.</Paragraph>
}

const StoryTypeQuestion: React.FC = () => {
    const question = 'What kind of success story would you like to tell?'
    const [visibleCharacters, setVisibleCharacters] = useState(0)

    useEffect(() => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            setVisibleCharacters(question.length)
            return
        }
        const timer = window.setInterval(() => {
            setVisibleCharacters(count => {
                if (count + 1 >= question.length) window.clearInterval(timer)
                return Math.min(count + 1, question.length)
            })
        }, 30)
        return () => window.clearInterval(timer)
    }, [])

    return <Typography.Title level={3} aria-label={question} style={{ minHeight: 64, marginTop: 8 }}>
        <span aria-hidden='true'>{question.slice(0, visibleCharacters)}</span>
    </Typography.Title>
}

const SuccessChallengesPage: React.FC = () => {
    const { token } = theme.useToken()
    const { user } = useFullIdentity()
    const { activeProgramId, isAllPrograms } = useActiveProgramId()

    const [successForm] = Form.useForm()
    const storyKind = Form.useWatch('storyKind', successForm) as 'SMME' | 'Event' | undefined
    const storyFormValues = Form.useWatch([], { form: successForm, preserve: true }) || {}

    const [smes, setSmes] = useState<SmeOption[]>([])
    const [challengeSmes, setChallengeSmes] = useState<SmeOption[]>([])
    const [selectedParticipantId, setSelectedParticipantId] = useState<string>()
    const [interventions, setInterventions] = useState<InterventionOption[]>([])
    const [storySourceContext, setStorySourceContext] = useState<{ participant: any; completedRows: any[] } | null>(null)
    const [storyEvents, setStoryEvents] = useState<EventRecord[]>([])
    const [eventsLoading, setEventsLoading] = useState(true)
    const [eventsError, setEventsError] = useState(false)
    const selectedEvent = storyEvents.find(event => event.id === storyFormValues.eventId)
    const eventInvitees = useMemo(() => getStoryInvitees(selectedEvent), [selectedEvent])
    const [stories, setStories] = useState<SuccessStory[]>([])
    const [challenges, setChallenges] = useState<Challenge[]>([])
    // Starts true so the first paint shows skeletons, not zeros.
    const [loading, setLoading] = useState(true)
    const [savingStory, setSavingStory] = useState(false)
    const storySubmitLock = useRef(false)
    const challengeSubmitLock = useRef(false)
    const checkInSubmitLock = useRef(false)
    const [draftingStory, setDraftingStory] = useState(false)
    const [savingChallenge, setSavingChallenge] = useState(false)
    const [storyModalOpen, setStoryModalOpen] = useState(false)
    const [storyStep, setStoryStep] = useState(-1)
    const [selectedStory, setSelectedStory] = useState<SuccessStory | null>(null)
    const [challengeModalOpen, setChallengeModalOpen] = useState(false)
    const [editingChallenge, setEditingChallenge] = useState<Challenge | null>(null)
    const [challengeInitial, setChallengeInitial] = useState<Record<string, any>>(newChallengeValues)
    const [viewChallenge, setViewChallenge] = useState<Challenge | null>(null)
    // Two-panel challenges: the selected one, list order and page; phones open it in a drawer.
    const [selectedChallengeId, setSelectedChallengeId] = useState<string | null>(null)
    const [challengeSort, setChallengeSort] = useState<ChallengeSort>('overdue')
    const [challengePage, setChallengePage] = useState(1)
    const [challengeDrawerOpen, setChallengeDrawerOpen] = useState(false)
    const [checkInChallenge, setCheckInChallenge] = useState<Challenge | null>(null)
    const [savingCheckIn, setSavingCheckIn] = useState(false)
    const [searchParams, setSearchParams] = useSearchParams()
    const deepLinkHandled = useRef(false)
    const [segment, setSegment] = useState<PageSegment>('stories')
    const isMobile = useIsMobile()
    const [storySearchText, setStorySearchText] = useState('')
    const [challengeSearchText, setChallengeSearchText] = useState('')
    const [storyKindFilter, setStoryKindFilter] = useState<'all' | 'SMME' | 'Event'>('all')
    const [storySourceFilter, setStorySourceFilter] = useState<'all' | 'SME' | 'Department'>('all')
    const [crossDepartmentStoryView, setCrossDepartmentStoryView] = useState(false)
    // M&E sees every department's challenges and follows up instead of checking in.
    const [monitoringView, setMonitoringView] = useState(false)
    const [myDepartmentId, setMyDepartmentId] = useState('')
    const [followUpChallenge, setFollowUpChallenge] = useState<Challenge | null>(null)
    const [followUpNote, setFollowUpNote] = useState('')
    const [sendingFollowUp, setSendingFollowUp] = useState(false)
    const [storyDepartmentLabel, setStoryDepartmentLabel] = useState('My department')
    const [statusFilter, setStatusFilter] = useState<ChallengeStatus | 'all'>('all')
    // Phones show challenges a page at a time with "Show more" (renderMobileChallenges).
    const [mobileChallengeCount, setMobileChallengeCount] = useState(10)
    const [challengeTypeFilter, setChallengeTypeFilter] = useState<ChallengeType | 'all'>('all')

    useEffect(() => {
        const run = async () => {
            if (!user) return
            setLoading(true)
            try {
                const scope = await resolveStoryDepartmentScope(user)
                setCrossDepartmentStoryView(scope.canSeeAll)
                setMonitoringView(scope.isMonitoring)
                setMyDepartmentId(scope.departmentId)
                setStoryDepartmentLabel(scope.departmentName || 'My department')
                const deptId = scope.departmentId
                const assignedConstraints: any[] = []
                if (!isAllPrograms && activeProgramId) {
                    assignedConstraints.push(where('programId', '==', activeProgramId))
                }

                const assignedSnap = await getDocs(query(collection(db, 'assignedInterventions'), ...assignedConstraints))
                const departmentAssignments = assignedSnap.docs
                    .map(d => ({ id: d.id, ...(d.data() as any) }))
                    .filter(scope.belongsToDepartment)
                    .filter(isCompletedIntervention)

                const assignedParticipantIds = new Set(
                    departmentAssignments
                        .map(row => clean(row.participantId))
                        .filter(Boolean)
                )

                const appConstraints: any[] = []
                if (!isAllPrograms && activeProgramId) {
                    appConstraints.push(where('programId', '==', activeProgramId))
                }

                const appsSnap = await getDocs(query(collection(db, 'applications'), ...appConstraints))
                const acceptedSmeRows = appsSnap.docs
                    .map(d => ({ id: d.id, ...(d.data() as any) }))
                    .filter(app => {
                        const status = String(app.applicationStatus || app.status || '').toLowerCase()
                        return !status || acceptedStatuses.has(status)
                    })
                    .map(app => ({
                        appId: app.id,
                        participantId: String(app.participantId || app.id),
                        companyName: getCompanyName(app),
                        email: app.email || app.applicantEmail,
                        programId: app.programId,
                        application: app
                    }))
                    .sort((a, b) => a.companyName.localeCompare(b.companyName))
                const acceptedSmes = Array.from(
                    new Map(acceptedSmeRows.map(app => [app.participantId, app])).values()
                )

                const rows = acceptedSmes.filter(app => assignedParticipantIds.has(app.participantId))

                setSmes(rows)
                setChallengeSmes(acceptedSmes)

                const storySnap = await getDocs(collection(db, 'successStories'))
                const storyRows = storySnap.docs
                    .map(d => ({ id: `department-${d.id}`, source: 'Department', ...(d.data() as any) })) as SuccessStory[]
                const smeStorySnap = await getDocs(collection(db, 'smeFeedback'))
                const smeStoryRows = smeStorySnap.docs
                    .map(d => ({ id: `sme-${d.id}`, ...(d.data() as any) }))
                    .filter((row: any) => row.type === 'success_story')
                    .map((row: any) => ({
                        ...row,
                        source: 'SME' as const,
                        storyKind: row.storyKind || 'SMME',
                        summary: row.summary || row.message || '',
                        attachments: row.attachments || []
                    })) as SuccessStory[]
                setStories(
                    [...storyRows, ...smeStoryRows]
                        .filter((row: any) => isAllPrograms || !activeProgramId || !clean(row.programId) || clean(row.programId) === clean(activeProgramId))
                        .filter(scope.belongsToDepartment)
                        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))
                )

                const challengeSnap = await getDocs(collection(db, 'operationalChallenges'))
                const challengeRows = challengeSnap.docs
                    .map(d => {
                        const row = { id: d.id, ...(d.data() as any) }
                        return { ...row, departmentName: firstText(row.departmentName, departmentNameOf(row.departmentId, scope.departments, '')) }
                    }) as Challenge[]
                setChallenges(
                    challengeRows
                        .filter((row: any) => {
                            if (!isAllPrograms && activeProgramId && clean(row.programId) && clean(row.programId) !== clean(activeProgramId)) return false
                            return scope.canSeeAll || scope.isMonitoring || (!!deptId && clean(row.departmentId) === deptId)
                        })
                        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))
                )
            } catch (error) {
                console.error(error)
                message.error('Failed to load success stories and challenges.')
            } finally {
                setLoading(false)
            }
        }
        run()
    }, [activeProgramId, isAllPrograms, user])

    useEffect(() => {
        let cancelled = false
        const run = async () => {
            if (!user || !selectedParticipantId) {
                setInterventions([])
                setStorySourceContext(null)
                return
            }

            try {
                const scope = await resolveStoryDepartmentScope(user)
                const [snap, { departments }] = await Promise.all([
                    getDocs(
                        query(
                            collection(db, 'assignedInterventions'),
                            where('participantId', '==', selectedParticipantId)
                        )
                    ),
                    loadDepartmentRoles()
                ])
                const allCompletedRows = snap.docs
                    .map(d => ({ id: d.id, ...(d.data() as any) }))
                    .map(row => ({ ...row, departmentName: departmentNameOf(row.departmentId, departments, '') }))
                    .filter(row => isAllPrograms || !activeProgramId || !clean(row.programId) || clean(row.programId) === clean(activeProgramId))
                    .filter(isCompletedIntervention)
                const scopedCompletedRows = allCompletedRows.filter(scope.belongsToDepartment)
                const rows = scopedCompletedRows
                    .map(row => ({
                        ...row,
                        interventionTitle: String(row.interventionTitle || row.title || row.name || 'Untitled intervention'),
                        departmentName: row.departmentName
                    }))
                    .sort((a, b) => a.interventionTitle.localeCompare(b.interventionTitle))

                const grouped = new Map<string, InterventionOption>()
                rows.forEach(row => {
                    const logicalId = clean(row.interventionId || row.interventionKey || row.interventionTitle || row.title || row.name || row.id)
                    const key = logicalId || row.id
                    const monthTag = getInterventionMonthTag(row)
                    const existing = grouped.get(key)

                    if (existing) {
                        existing.assignmentIds = [...(existing.assignmentIds || []), row.id]
                        existing.occurrenceCount = (existing.occurrenceCount || 1) + 1
                        if (monthTag && !existing.monthTags?.includes(monthTag)) {
                            existing.monthTags = [...(existing.monthTags || []), monthTag]
                        }
                        return
                    }

                    grouped.set(key, {
                        id: key,
                        interventionId: row.interventionId || row.interventionKey || null,
                        interventionTitle: row.interventionTitle,
                        departmentId: row.departmentId,
                        departmentName: row.departmentName,
                        assigneeId: row.assigneeId,
                        assigneeName: row.assigneeName,
                        status: row.assignmentStatus,
                        completedAt: row.completedAt || row.updatedAt || row.createdAt,
                        assignmentIds: [row.id],
                        monthTags: monthTag ? [monthTag] : [],
                        occurrenceCount: 1
                    })
                })

                if (cancelled) return
                setInterventions(Array.from(grouped.values()))

                const selected = smes.find(item => item.participantId === selectedParticipantId)
                const participantDoc = await getDoc(doc(db, 'participants', selectedParticipantId))
                let participant = participantDoc.exists() ? participantDoc.data() : {}
                // email fallback until Phase 4 (docs/sme-identity-migration-plan.md)
                if (!participantDoc.exists() && selected?.email) {
                    const participantByEmail = await getDocs(
                        query(collection(db, 'participants'), where('email', '==', selected.email))
                    )
                    participant = participantByEmail.docs[0]?.data() || {}
                }
                if (cancelled) return
                setStorySourceContext({ participant, completedRows: scopedCompletedRows })
                if (selected) {
                    const draft = buildStoryPrefill(selected, participant, scopedCompletedRows)
                    successForm.setFieldsValue(draft)
                }
            } catch (error) {
                console.error(error)
                message.error('Failed to load interventions for this SME.')
            }
        }
        run()
        return () => { cancelled = true }
    }, [activeProgramId, isAllPrograms, selectedParticipantId, smes, successForm, user])

    useEffect(() => {
        let cancelled = false
        setEventsLoading(true)
        setEventsError(false)
        setStoryEvents([])
        const load = async () => {
            try {
                if (!user) return
                const scope = await resolveStoryDepartmentScope(user)
                const events = await listEvents({ departmentId: scope.canSeeAll ? undefined : scope.departmentId || undefined })
                if (!cancelled) setStoryEvents(events.filter(scope.belongsToDepartment)
                    .filter(event => !event.deletedAt && !['cancelled', 'canceled', 'deleted'].includes(norm(event.status)))
                    .filter(event => isAllPrograms || !activeProgramId || !clean(event.programId) || event.programId === activeProgramId)
                    .sort((a, b) => clean(b.date).localeCompare(clean(a.date))))
            } catch (error) {
                console.error(error)
                if (!cancelled) setEventsError(true)
            } finally {
                if (!cancelled) setEventsLoading(false)
            }
        }
        load()
        return () => { cancelled = true }
    }, [user, activeProgramId, isAllPrograms])

    const openStoryModal = () => {
        successForm.resetFields()
        setSelectedParticipantId(undefined)
        setInterventions([])
        setStorySourceContext(null)
        setStoryStep(-1)
        setStoryModalOpen(true)
    }

    const selectedSme = useMemo(
        () => smes.find(item => item.participantId === selectedParticipantId),
        [selectedParticipantId, smes]
    )

    const handleAiStoryDraft = async () => {
        if (!selectedSme || !storySourceContext) return
        const current = successForm.getFieldsValue(['background', 'lepharoJourney'])
        setDraftingStory(true)
        try {
            const verifiedContext = {
                companyName: selectedSme.companyName,
                currentBackgroundDraft: current.background,
                currentJourneyDraft: current.lepharoJourney,
                onboardedAt: getOnboardedDate(selectedSme.application)?.format('MMMM YYYY') || '',
                completedInterventions: storySourceContext.completedRows.map(row => ({
                    title: firstText(row.interventionTitle, row.title, row.name),
                    department: firstText(row.departmentName),
                    completedAt: formatDateTime(row.completedAt || row.updatedAt || row.createdAt)
                }))
            }
            const [background, lepharoJourney] = await Promise.all([
                requestAiDraft(
                    'SMME background',
                    verifiedContext,
                    'Draft one factual paragraph describing the SMME, what it does, how long it has operated and its location. Use only supplied facts. Omit unavailable facts and do not invent achievements.'
                ),
                requestAiDraft(
                    crossDepartmentStoryView ? 'Journey with Lepharo' : `${storyDepartmentLabel} support journey`,
                    verifiedContext,
                    crossDepartmentStoryView
                        ? 'Draft one factual paragraph covering onboarding and the supplied completed Lepharo interventions. Use only supplied facts. Do not invent dates, support or outcomes.'
                        : `Draft one factual paragraph explaining how ${storyDepartmentLabel} supported the SMME through only the supplied SME-confirmed interventions. Do not mention services from other departments and do not invent dates, support or outcomes.`
                )
            ])
            Modal.confirm({
                title: 'Review AI-prepared draft',
                width: 720,
                okText: 'Apply to story',
                cancelText: 'Keep current draft',
                content: (
                    <Space direction='vertical' size={14} style={{ width: '100%' }}>
                        <Alert showIcon type='warning' message='AI may make mistakes. Confirm every statement against the source records before saving.' />
                        <div><strong>SMME background</strong><Paragraph style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{background}</Paragraph></div>
                        <div><strong>{crossDepartmentStoryView ? 'Journey with Lepharo' : `How ${storyDepartmentLabel} supported the SMME`}</strong><Paragraph style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{lepharoJourney}</Paragraph></div>
                    </Space>
                ),
                onOk: () => successForm.setFieldsValue({ background, lepharoJourney })
            })
        } catch (error: any) {
            console.error(error)
            message.error(error?.message || 'Unable to prepare the AI draft.')
        } finally {
            setDraftingStory(false)
        }
    }

    const handleStorySubmit = async (values: any) => {
        // A ref, not state: a fast second click runs before the re-render
        // that would make `savingStory` true, and would save a second copy.
        if (storyStep !== 3 || storySubmitLock.current) return
        const isEvent = values.storyKind === 'Event'
        if (!user || (!isEvent && !selectedSme)) return
        const event = isEvent && values.eventId ? storyEvents.find(item => item.id === values.eventId) : undefined
        if (isEvent && !event && !clean(values.eventTitle)) {
            message.error('Enter the event name before publishing.')
            setStoryStep(0)
            return
        }
        const invitees = getStoryInvitees(event)
        const eventFields = isEvent ? {
            eventId: event?.id || null,
            eventTitle: event?.title || clean(values.eventTitle),
            eventDate: event?.date || (values.eventDate ? dayjs(values.eventDate).format('YYYY-MM-DD') : null),
            invitedParticipants: invitees,
            attendees: invitees.map(person => person.label).join(', '),
            attendeeCount: invitees.length,
            attendeeCountBasis: 'invited' as const
        } : {}
        const departmentId = event?.departmentId || clean(user?.departmentId) || null
        const departmentName = firstText(event?.departmentName, event?.department, !crossDepartmentStoryView ? storyDepartmentLabel : '')
        storySubmitLock.current = true
        setSavingStory(true)
        try {
            const intervention = interventions.find(item => item.id === values.interventionId)
            const docRef = await addDoc(collection(db, 'successStories'), {
                programId: event?.programId || selectedSme?.programId || activeProgramId || null,
                applicationId: selectedSme?.appId || null,
                participantId: selectedSme?.participantId || null,
                smeName: selectedSme?.companyName || 'Lepharo event',
                smeEmail: selectedSme?.email || null,
                storyKind: values.storyKind || 'SMME',
                source: 'Department',
                title: values.title,
                interventionAssignmentId: null,
                interventionAssignmentIds: intervention?.assignmentIds || [],
                interventionId: intervention?.interventionId || null,
                interventionTitle: intervention?.interventionTitle || null,
                interventionOccurrenceCount: intervention?.occurrenceCount || 1,
                interventionMonthTags: intervention?.monthTags || [],
                departmentId: isEvent ? departmentId : intervention?.departmentId || null,
                departmentName: isEvent ? departmentName : intervention?.departmentName || null,
                assigneeId: intervention?.assigneeId || null,
                assigneeName: intervention?.assigneeName || null,
                background: values.background || '',
                lepharoJourney: values.lepharoJourney || '',
                achievement: values.achievement || '',
                lepharoRole: values.lepharoRole || '',
                eventBackground: values.eventBackground || '',
                eventNature: isEvent ? values.eventNature || null : null,
                attendees: values.attendees || '',
                attendeeCount: values.attendeeCount ? Number(values.attendeeCount) : null,
                eventBenefits: values.eventBenefits || '',
                summary: values.storyKind === 'Event' ? values.eventBenefits : values.achievement,
                smeComment: values.smeComment || '',
                ...eventFields,
                attachments: [],
                createdById: user.id || user.uid || null,
                createdByName: user.name || user.email || null,
                createdAt: Timestamp.now(),
                updatedAt: Timestamp.now()
            })

            const attachments = await uploadFiles(values.images || [], `success-stories/${docRef.id}/images`, { participantId: selectedSme?.participantId })
            const coverImageUrl = attachments[0]?.url || ''
            if (attachments.length) {
                await updateDoc(doc(db, 'successStories', docRef.id), {
                    attachments,
                    coverImageUrl,
                    updatedAt: Timestamp.now()
                })
            }
            if (attachments.length) {
                await addDoc(collection(db, 'successStoryAttachments'), {
                    storyId: docRef.id,
                    attachments,
                    createdAt: Timestamp.now()
                })
            }

            const record = {
                id: docRef.id,
                title: values.title,
                smeName: selectedSme?.companyName || 'Lepharo event',
                interventionTitle: intervention?.interventionTitle || '',
                storyKind: values.storyKind || 'SMME',
                source: 'Department' as const,
                departmentName: isEvent ? departmentName : intervention?.departmentName || '',
                programId: event?.programId || selectedSme?.programId || activeProgramId || undefined,
                coverImageUrl,
                background: values.background || '',
                lepharoJourney: values.lepharoJourney || '',
                achievement: values.achievement || '',
                lepharoRole: values.lepharoRole || '',
                eventBackground: values.eventBackground || '',
                eventNature: isEvent ? values.eventNature || null : null,
                attendees: values.attendees || '',
                attendeeCount: values.attendeeCount ? Number(values.attendeeCount) : undefined,
                eventBenefits: values.eventBenefits || '',
                summary: values.storyKind === 'Event' ? values.eventBenefits : values.achievement,
                smeComment: values.smeComment || '',
                ...eventFields,
                attachments,
                createdAt: Timestamp.now()
            }
            setStories(prev => [record, ...prev])
            successForm.resetFields()
            setSelectedParticipantId(undefined)
            setInterventions([])
            setStoryModalOpen(false)
            message.success('Success story captured.')
        } catch (error) {
            console.error(error)
            message.error('Failed to save success story.')
        } finally {
            storySubmitLock.current = false
            setSavingStory(false)
        }
    }

    const handleChallengeSubmit = async (values: any) => {
        if (!user || challengeSubmitLock.current) return
        challengeSubmitLock.current = true
        setSavingChallenge(true)
        try {
            const isUnresponsive = values.challengeType === 'Unresponsive SMEs'
            const mitigationSteps = (values.mitigationSteps || [])
                .map((step: any) => String(step?.text || '').trim())
                .filter(Boolean)
            const selectedSmes = isUnresponsive
                ? challengeSmes.filter(sme => (values.smeIds || []).includes(sme.participantId))
                : []
            const communicationAttempts = isUnresponsive
                ? (values.communicationAttempts || []).map((attempt: any) => ({
                    channel: clean(attempt.channel),
                    attemptedAt: attempt.attemptedAt ? Timestamp.fromDate(attempt.attemptedAt.toDate()) : null,
                    items: attempt.items || [],
                    notes: clean(attempt.notes)
                }))
                : []
            const communicationItems = Array.from(new Set(
                communicationAttempts.flatMap((attempt: CommunicationAttempt) => attempt.items || [])
            ))

            const payload = {
                programId: activeProgramId || null,
                departmentId: user.departmentId || null,
                departmentName: user.departmentName || (user as any)?.department || null,
                challengeType: (values.challengeType || 'General') as ChallengeType,
                title: isUnresponsive ? 'Unresponsive SMEs' : values.title,
                details: values.details,
                smeIds: selectedSmes.map(sme => sme.participantId),
                smeNames: selectedSmes.map(sme => sme.companyName),
                communicationItems,
                communicationAttempts,
                mitigationSteps,
                dueDate: values.dueDate ? Timestamp.fromDate(values.dueDate.toDate()) : null,
                status: values.status || 'Open',
                updatedAt: Timestamp.now()
            }

            if (editingChallenge) {
                await updateDoc(doc(db, 'operationalChallenges', editingChallenge.id), {
                    ...payload,
                    updatedById: user.id || user.uid || null,
                    updatedByName: user.name || user.email || null
                })
                setChallenges(prev => prev.map(item => item.id === editingChallenge.id ? { ...item, ...payload } : item))
                message.success('Challenge updated.')
            } else {
                const createPayload = {
                    ...payload,
                    createdById: user.id || user.uid || null,
                    createdByName: user.name || user.email || null,
                    createdAt: Timestamp.now()
                }
                const docRef = await addDoc(collection(db, 'operationalChallenges'), createPayload)
                setChallenges(prev => [{ id: docRef.id, ...createPayload }, ...prev])
                message.success('Challenge captured.')
            }

            setChallengeModalOpen(false)
            setEditingChallenge(null)
        } catch (error) {
            console.error(error)
            message.error('Failed to save challenge.')
        } finally {
            challengeSubmitLock.current = false
            setSavingChallenge(false)
        }
    }

    const openChallengeModal = (record?: Challenge) => {
        if (record && !ownsChallenge(record)) {
            message.info('Only the department that logged this challenge can update it.')
            return
        }
        setEditingChallenge(record || null)
        setChallengeInitial(record ? {
            challengeType: record.challengeType || 'General',
            title: record.title,
            details: record.details,
            smeIds: record.smeIds || [],
            communicationItems: record.communicationItems || [],
            communicationAttempts: record.communicationAttempts?.length
                ? record.communicationAttempts.map(attempt => ({
                    ...attempt,
                    items: attempt.items?.length ? attempt.items : (record.communicationItems || []),
                    attemptedAt: dateLikeToDayjs(attempt.attemptedAt)
                }))
                : [{ channel: undefined, attemptedAt: dayjs(), items: [], notes: '' }],
            mitigationSteps: record.mitigationSteps?.length
                ? record.mitigationSteps.map(text => ({ text }))
                : [],
            dueDate: record.dueDate?.toDate?.() ? dayjs(record.dueDate.toDate()) : null,
            status: record.status || 'Open'
        } : newChallengeValues())
        setChallengeModalOpen(true)
    }

    const handleCheckInSubmit = async (values: CheckInValues) => {
        if (!user || !checkInChallenge || checkInSubmitLock.current) return
        checkInSubmitLock.current = true
        setSavingCheckIn(true)
        try {
            const mitigated = values.outcome === 'mitigated'
            const nextDue = !mitigated && values.newDueDate ? Timestamp.fromDate(values.newDueDate.toDate()) : checkInChallenge.dueDate || null
            const entry: ChallengeCheckIn = {
                answeredAt: Timestamp.now(),
                answeredByName: user.name || user.email || null,
                outcome: values.outcome,
                resolutionNote: mitigated ? clean(values.resolutionNote) || null : null,
                reasonCategory: mitigated ? null : values.reasonCategory || null,
                reason: mitigated ? null : clean(values.reason) || null,
                supportNeeded: mitigated ? null : clean(values.supportNeeded) || null,
                previousDueDate: checkInChallenge.dueDate || null,
                newDueDate: mitigated ? null : nextDue
            }
            const update = {
                status: mitigated ? 'Resolved' : 'In Progress',
                dueDate: nextDue,
                lastCheckInAt: Timestamp.now(),
                updatedAt: Timestamp.now(),
                updatedById: user.id || user.uid || null,
                updatedByName: user.name || user.email || null
            }
            await updateDoc(doc(db, 'operationalChallenges', checkInChallenge.id), { ...update, checkIns: arrayUnion(entry) })
            setChallenges(prev => prev.map(item => item.id === checkInChallenge.id ? { ...item, ...update, checkIns: [...(item.checkIns || []), entry] } : item))
            // M&E hears what the department reported; a failed notice must not undo the check-in.
            try {
                await notifyMonitoringOfCheckIn(
                    checkInChallenge,
                    { ...entry, status: update.status },
                    getAuth().currentUser?.uid
                )
            } catch (notifyError) {
                console.error('Failed to notify M&E of the check-in', notifyError)
            }
            message.success(mitigated ? 'Marked as mitigated.' : 'Check-in saved and target date updated.')
            setCheckInChallenge(null)
        } catch (error) {
            console.error(error)
            message.error('Failed to save the check-in.')
        } finally {
            checkInSubmitLock.current = false
            setSavingCheckIn(false)
        }
    }

    // Reminder emails link here: ?challenge=<id>&checkin=1 opens that challenge's check-in.
    useEffect(() => {
        const challengeId = searchParams.get('challenge')
        if (!challengeId || loading || deepLinkHandled.current) return
        deepLinkHandled.current = true
        setSegment('challenges')
        const target = challenges.find(item => item.id === challengeId)
        if (!target) message.info('That challenge is not available in your current view.')
        else if (searchParams.get('checkin') && ownsChallenge(target) && !isClosedStatus(target.status)) setCheckInChallenge(target)
        else setViewChallenge(target)
        setSearchParams({}, { replace: true })
    }, [challenges, loading, searchParams, setSearchParams])

    const closeStoryModal = () => {
        setStoryModalOpen(false)
        setStoryStep(-1)
        successForm.resetFields()
        setSelectedParticipantId(undefined)
        setInterventions([])
        setStorySourceContext(null)
    }

    const closeChallengeModal = () => {
        setChallengeModalOpen(false)
        setEditingChallenge(null)
    }

    const getChallengeSections = (record: Challenge): Array<[string, string]> => {
        const attempts = (record.communicationAttempts || []).map((attempt, index) => [
            `${index + 1}. ${attempt.channel}`,
            attempt.attemptedAt ? dateLikeToDayjs(attempt.attemptedAt)?.format('YYYY-MM-DD HH:mm') : '',
            attempt.items?.length ? attempt.items.join(', ') : '',
            attempt.notes
        ].filter(Boolean).join(' - ')).join('\n')
        const mitigation = (record.mitigationSteps || []).map((step, index) => `${index + 1}. ${step}`).join('\n')
        const due = record.dueDate?.toDate?.() ? dayjs(record.dueDate.toDate()).format('YYYY-MM-DD') : ''
        const outcomeLabel = { mitigated: 'Mitigated', in_progress: 'Partly mitigated', not_mitigated: 'Not mitigated' }
        const checkIns = (record.checkIns || []).map(entry => [
            formatDateTime(entry.answeredAt),
            outcomeLabel[entry.outcome] || entry.outcome,
            entry.reasonCategory,
            entry.reason || entry.resolutionNote,
            entry.supportNeeded ? `Support needed: ${entry.supportNeeded}` : '',
            entry.newDueDate?.toDate?.() ? `New target ${dayjs(entry.newDueDate.toDate()).format('YYYY-MM-DD')}` : ''
        ].filter(Boolean).join(' - ')).join('\n')
        const followUps = (record.followUps || []).map(entry => [
            formatDateTime(entry.at),
            entry.byName,
            entry.note
        ].filter(Boolean).join(' - ')).join('\n')
        return ([
            ['Department', clean(record.departmentName)],
            ['What happened', clean(record.details)],
            ['SMEs involved', record.smeNames?.join(', ') || ''],
            ['Awaiting response on', record.communicationItems?.join(', ') || ''],
            ['Communication attempts', attempts],
            ['Proposed mitigation', mitigation],
            ['M&E follow-ups', followUps],
            ['Check-ins', checkIns],
            ['Status and timeline', [record.status || 'Open', due ? `Due ${due}` : ''].filter(Boolean).join(' - ')]
        ] as Array<[string, string]>).filter(([, value]) => !!clean(value))
    }

    const getStorySections = (record: SuccessStory) => {
        return record.storyKind === 'Event'
            ? [
                ['Event background', record.eventBackground || record.background],
                [record.attendeeCountBasis === 'invited' ? 'Invited participants' : 'Attendees', record.attendees],
                [record.attendeeCountBasis === 'invited' ? 'Number invited' : 'Attendance', record.attendeeCount != null ? `${record.attendeeCount} ${record.attendeeCountBasis === 'invited' ? 'invitees' : 'attendees'}` : ''],
                ['Benefits and long-term outcomes', record.eventBenefits || record.summary]
            ]
            : [
                ['SMME background', record.background],
                [crossDepartmentStoryView ? 'Journey with Lepharo' : `How ${storyDepartmentLabel} supported the SMME`, record.lepharoJourney],
                ['Achievement', record.achievement || record.summary],
                ["Lepharo's contribution", record.lepharoRole],
                ['SMME comment / testimonial', record.smeComment]
            ]
    }

    // Only the department that logged a challenge updates it or checks in on it.
    // Older challenges without a department belong to whoever logged them.
    const ownsChallenge = (record: Challenge) => {
        const departmentId = clean(record.departmentId)
        if (departmentId) return !!myDepartmentId && departmentId === myDepartmentId
        const myIds = [user?.id, user?.uid].map(clean).filter(Boolean)
        return !!clean(record.createdById) && myIds.includes(clean(record.createdById))
    }
    // Mitigated: marked resolved, or the latest check-in says so.
    const isMitigated = (record: Challenge) => {
        if (norm(record.status) === 'resolved') return true
        const checkIns = record.checkIns || []
        return checkIns[checkIns.length - 1]?.outcome === 'mitigated'
    }
    // M&E follows up on other departments' challenges.
    const followsUpOn = (record: Challenge) => monitoringView && !ownsChallenge(record)
    const showDepartmentColumn = monitoringView || crossDepartmentStoryView
    const isOverdue = (record: Challenge) =>
        !isClosedStatus(record.status) && !!record.dueDate?.toDate?.() && dayjs(record.dueDate.toDate()).isBefore(dayjs(), 'day')

    const handleSendFollowUp = async () => {
        const target = followUpChallenge
        if (!user || !target || sendingFollowUp) return
        setSendingFollowUp(true)
        try {
            const senderName = user.name || user.email || 'M&E'
            const sentTo = await sendChallengeFollowUp(target, followUpNote, senderName)
            if (!sentTo) {
                message.warning(`Nobody in ${target.departmentName || 'that department'} can receive this follow-up. Check who manages the department.`)
                return
            }
            const entry: ChallengeFollowUp = {
                at: Timestamp.now(),
                byId: user.id || user.uid || null,
                byName: senderName,
                note: clean(followUpNote) || null
            }
            await updateDoc(doc(db, 'operationalChallenges', target.id), {
                followUps: arrayUnion(entry),
                lastFollowUpAt: entry.at
            })
            setChallenges(prev => prev.map(item => item.id === target.id
                ? { ...item, followUps: [...(item.followUps || []), entry], lastFollowUpAt: entry.at }
                : item))
            message.success(`Follow-up sent to ${sentTo} ${sentTo === 1 ? 'person' : 'people'} in ${target.departmentName || 'the department'}.`)
            setFollowUpChallenge(null)
        } catch (error) {
            console.error(error)
            message.error('Failed to send the follow-up.')
        } finally {
            setSendingFollowUp(false)
        }
    }

    const STATUS_COLORS: Record<string, string> = { Open: '#fa8c16', 'In Progress': '#1677ff', Resolved: '#52c41a', Closed: '#8c8c8c' }
    const statusColor = (status?: string) => STATUS_COLORS[clean(status) || 'Open'] || STATUS_COLORS.Open
    const smeSummary = (names?: string[]) =>
        !names?.length ? '' : names.length === 1 ? names[0] : `${names[0]} +${names.length - 1}`

    /** Due date as a short phrase, flagged when it has passed or is today. */
    const dueBadge = (record: Challenge) => {
        const value: any = record.dueDate
        if (!value?.toDate?.()) return null
        const due = dayjs(value.toDate())
        const open = !isClosedStatus(record.status)
        if (open && due.isBefore(dayjs(), 'day')) return <span className='challenge-due is-overdue'><CalendarOutlined /> Overdue · {due.format('D MMM')}</span>
        if (open && due.isSame(dayjs(), 'day')) return <span className='challenge-due is-today'><CalendarOutlined /> Due today</span>
        return <span className='challenge-due'><CalendarOutlined /> Due {due.format('D MMM YYYY')}</span>
    }

    /**
     * The filter chips both segments use on phones, in place of the metric
     * tiles: one chip per option with its count; tapping one filters the list.
     */
    const renderFilterChips = <K extends string>(
        label: string,
        items: Array<{ key: K; label: string; count: number; dot?: string }>,
        active: K,
        onSelect: (key: K) => void
    ) => (
        <div className='challenge-chips' role='group' aria-label={label} style={{ fontFamily: token.fontFamily }}>
            {items.map(chip => (
                <button
                    key={chip.key}
                    type='button'
                    className={`challenge-chip${active === chip.key ? ' is-active' : ''}`}
                    aria-pressed={active === chip.key}
                    style={chip.dot ? { ['--chip-dot' as any]: chip.dot } : undefined}
                    onClick={() => onSelect(chip.key)}
                >
                    {chip.dot && <span className='challenge-chip-dot' aria-hidden='true' />}
                    {chip.label}
                    <span className='challenge-chip-count'>{chip.count}</span>
                </button>
            ))}
        </div>
    )

    /**
     * Challenges on phones: status chips that filter, then one tappable card per
     * challenge (tap opens it; Check in / Follow up / Update sit on the card).
     */
    const renderMobileChallenges = () => {
        if (loading) return <Space direction='vertical' size={12} style={{ width: '100%' }}>{[0, 1, 2].map(i => <Skeleton key={i} active paragraph={{ rows: 2 }} />)}</Space>
        const visible = sortedChallenges.slice(0, mobileChallengeCount)
        return (
            <div className='challenge-mobile' style={{ fontFamily: token.fontFamily }}>
                {totalChallenges > 0 && renderFilterChips('Filter by status', challengeChips, statusFilter, key => { setStatusFilter(key); setMobileChallengeCount(10) })}
                {totalChallenges > 0 && <SortSelect value={challengeSort} options={CHALLENGE_SORT_OPTIONS} onChange={value => { setChallengeSort(value); setMobileChallengeCount(10) }} label='Sort challenges' />}
                {visible.length === 0 ? (
                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={totalChallenges ? 'No challenges match these filters' : 'No challenges recorded yet'} />
                ) : (
                    <div className='challenge-cards'>
                        {visible.map(record => {
                            const followUp = !isClosedStatus(record.status) && !ownsChallenge(record) && followsUpOn(record)
                            const checkIn = !isClosedStatus(record.status) && ownsChallenge(record)
                            const sme = smeSummary(record.smeNames)
                            const steps = record.mitigationSteps?.length || 0
                            const meta = [showDepartmentColumn ? record.departmentName : '', record.challengeType && record.challengeType !== 'General' && record.challengeType !== 'Unresponsive SMEs' ? record.challengeType : '']
                                .map(clean).filter(Boolean)
                            return (
                                <article
                                    key={record.id}
                                    className={`challenge-mcard${isOverdue(record) ? ' is-overdue' : ''}`}
                                    style={{ ['--status-color' as any]: statusColor(record.status) }}
                                    role='button'
                                    tabIndex={0}
                                    aria-label={`${record.title}, ${record.status || 'Open'}. Open details`}
                                    onClick={() => openChallenge(record)}
                                    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openChallenge(record) } }}
                                >
                                    <div className='challenge-mcard-head'>
                                        <h3 className='challenge-mcard-title'>{record.title}</h3>
                                        <span className='challenge-mcard-status'>{record.status || 'Open'}</span>
                                    </div>
                                    {meta.length > 0 && <div className='challenge-mcard-meta'>{meta.join(' · ')}</div>}
                                    <div className='challenge-mcard-facts'>
                                        {dueBadge(record)}
                                        {record.challengeType === 'Unresponsive SMEs' && <span className='challenge-fact is-warn'>Unresponsive SMEs</span>}
                                        {sme && <span className='challenge-fact' title={record.smeNames?.join(', ')}><TeamOutlined /> {sme}</span>}
                                        {steps > 0 && <span className='challenge-fact'><CheckCircleOutlined /> {steps} mitigation {steps === 1 ? 'step' : 'steps'}</span>}
                                    </div>
                                    {(checkIn || followUp || ownsChallenge(record)) && (
                                        <div className='challenge-mcard-actions' onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
                                            {checkIn && <Button size='small' type='primary' ghost icon={<CheckCircleOutlined />} onClick={() => setCheckInChallenge(record)}>Check in</Button>}
                                            {followUp && <Button size='small' danger={isOverdue(record)} icon={<BellOutlined />} onClick={() => { setFollowUpNote(''); setFollowUpChallenge(record) }}>Follow up</Button>}
                                            {ownsChallenge(record) && <Button size='small' onClick={() => openChallengeModal(record)}>Update</Button>}
                                        </div>
                                    )}
                                    <RightOutlined className='challenge-mcard-chevron' aria-hidden='true' />
                                </article>
                            )
                        })}
                    </div>
                )}
                {filteredChallenges.length > visible.length && (
                    <Button block style={{ marginTop: 12 }} onClick={() => setMobileChallengeCount(count => count + 10)}>
                        Show more ({filteredChallenges.length - visible.length} left)
                    </Button>
                )}
            </div>
        )
    }

    const statusCount = (status: ChallengeStatus) => challenges.filter(item => clean(item.status || 'Open') === status).length
    const totalChallenges = challenges.length

    const filteredStories = useMemo(() => {
        const q = norm(storySearchText)
        return stories.filter(row => {
            if (storyKindFilter !== 'all' && (row.storyKind || 'SMME') !== storyKindFilter) return false
            if (storySourceFilter !== 'all' && (row.source || 'Department') !== storySourceFilter) return false
            if (!q) return true
            return norm(row.smeName).includes(q) ||
                norm(row.interventionTitle).includes(q) ||
                norm(row.title).includes(q) ||
                norm(row.departmentName).includes(q) ||
                norm(row.summary).includes(q) ||
                norm(row.smeComment).includes(q)
        })
    }, [stories, storyKindFilter, storySearchText, storySourceFilter])

    const filteredChallenges = useMemo(() => {
        const q = norm(challengeSearchText)
        return challenges.filter(row => {
            if (statusFilter !== 'all' && clean(row.status || 'Open') !== statusFilter) return false
            if (challengeTypeFilter !== 'all' && (row.challengeType || 'General') !== challengeTypeFilter) return false
            if (!q) return true
            return (
                norm(row.title).includes(q) ||
                norm(row.details).includes(q) ||
                norm(row.departmentName).includes(q) ||
                (row.smeNames || []).some(name => norm(name).includes(q)) ||
                (row.communicationItems || []).some(item => norm(item).includes(q)) ||
                (row.communicationAttempts || []).some(attempt => norm(`${attempt.channel} ${attempt.notes}`).includes(q)) ||
                (row.mitigationSteps || []).some(step => norm(step).includes(q))
            )
        })
    }, [challengeSearchText, challenges, challengeTypeFilter, statusFilter])

    const dueOf = (record: Challenge) => dateLikeToDayjs(record.dueDate)
    const createdOf = (record: Challenge) => dateLikeToDayjs(record.createdAt)?.valueOf() || 0
    const sortedChallenges = useMemo(() => {
        const byDue = (a: Challenge, b: Challenge) => {
            const da = dueOf(a), db = dueOf(b)
            if (da && db) return da.valueOf() - db.valueOf()
            return da ? -1 : db ? 1 : createdOf(b) - createdOf(a)
        }
        const sorters: Record<ChallengeSort, (a: Challenge, b: Challenge) => number> = {
            // Overdue first, then open work by due date, closed work last.
            overdue: (a, b) =>
                Number(isOverdue(b)) - Number(isOverdue(a)) ||
                Number(isClosedStatus(a.status)) - Number(isClosedStatus(b.status)) ||
                byDue(a, b),
            due: (a, b) => Number(isClosedStatus(a.status)) - Number(isClosedStatus(b.status)) || byDue(a, b),
            newest: (a, b) => createdOf(b) - createdOf(a),
            oldest: (a, b) => createdOf(a) - createdOf(b),
            title: (a, b) => clean(a.title).localeCompare(clean(b.title))
        }
        return [...filteredChallenges].sort(sorters[challengeSort])
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filteredChallenges, challengeSort])
    const selectedChallenge = challenges.find(item => item.id === selectedChallengeId) || null

    useEffect(() => setChallengePage(1), [challengeSearchText, challengeTypeFilter, statusFilter, challengeSort])
    // Desktop keeps one challenge open, as the other two-panel pages do.
    useEffect(() => {
        if (isMobile || segment !== 'challenges') return
        if (!sortedChallenges.length) { setSelectedChallengeId(null); return }
        if (!selectedChallengeId || !sortedChallenges.some(item => item.id === selectedChallengeId)) {
            setSelectedChallengeId(sortedChallenges[0].id)
        }
    }, [isMobile, segment, sortedChallenges, selectedChallengeId])

    const openChallenge = (record: Challenge) => {
        setSelectedChallengeId(record.id)
        if (isMobile) setChallengeDrawerOpen(true)
    }

    const challengeMeta = (record: Challenge) => [
        record.challengeType && record.challengeType !== 'General' ? record.challengeType : '',
        showDepartmentColumn ? record.departmentName : ''
    ].map(clean).filter(Boolean).join(' · ')

    const statusTag = (record: Challenge) => (
        <Tag color={isClosedStatus(record.status) ? 'green' : record.status === 'In Progress' ? 'blue' : 'gold'} style={{ marginInlineEnd: 0 }}>{record.status || 'Open'}</Tag>
    )
    const dueTag = (record: Challenge) => {
        const due = dueOf(record)
        if (!due) return null
        const open = !isClosedStatus(record.status)
        if (open && due.isBefore(dayjs(), 'day')) return <Tag color='red' style={{ marginInlineEnd: 0 }}>Overdue · {due.format('D MMM')}</Tag>
        if (open && due.isSame(dayjs(), 'day')) return <Tag color='orange' style={{ marginInlineEnd: 0 }}>Due today</Tag>
        return <span className='chx-row-due'>Due {due.format('D MMM YYYY')}</span>
    }

    const renderChallengeList = () => {
        const page = Math.min(challengePage, Math.max(1, Math.ceil(sortedChallenges.length / CHALLENGE_PAGE_SIZE)))
        const items = sortedChallenges.slice((page - 1) * CHALLENGE_PAGE_SIZE, page * CHALLENGE_PAGE_SIZE)
        return (
            <MotionCard loading={loading} skeleton='list' skeletonRows={6}>
                <SortSelect value={challengeSort} options={CHALLENGE_SORT_OPTIONS} onChange={setChallengeSort} label='Sort challenges' />
                {sortedChallenges.length === 0 ? (
                    <Empty className='ws-list-empty' description={totalChallenges ? 'No challenges match these filters' : 'No challenges recorded yet'} />
                ) : (
                    <>
                        <div className='ws-rows' role='listbox' aria-label='Challenges'>
                            {items.map(record => {
                                const meta = challengeMeta(record)
                                const sme = smeSummary(record.smeNames)
                                return (
                                    <button
                                        key={record.id}
                                        type='button'
                                        role='option'
                                        aria-selected={record.id === selectedChallengeId}
                                        className={`ws-row chx-row${record.id === selectedChallengeId ? ' is-selected' : ''}`}
                                        onClick={() => openChallenge(record)}
                                    >
                                        <span className='chx-dot' style={{ background: statusColor(record.status) }} aria-hidden='true' />
                                        <span className='ws-row-main'>
                                            <span className='ws-row-name'>{record.title}</span>
                                            {(meta || sme) && <span className='ws-row-meta'>{[meta, sme].filter(Boolean).join(' · ')}</span>}
                                        </span>
                                        <span className='ws-row-side'>
                                            {statusTag(record)}
                                            {dueTag(record)}
                                        </span>
                                    </button>
                                )
                            })}
                        </div>
                        {sortedChallenges.length > CHALLENGE_PAGE_SIZE && (
                            <div className='ws-pagination'>
                                <Pagination size='small' current={page} pageSize={CHALLENGE_PAGE_SIZE} total={sortedChallenges.length} onChange={setChallengePage} showSizeChanger={false} showLessItems />
                            </div>
                        )}
                    </>
                )}
            </MotionCard>
        )
    }

    const outcomeLabel: Record<ChallengeCheckIn['outcome'], { label: string; color: string }> = {
        mitigated: { label: 'Mitigated', color: 'green' },
        in_progress: { label: 'Still in progress', color: 'blue' },
        not_mitigated: { label: 'Not mitigated', color: 'red' }
    }

    const renderChallengeDetail = (record: Challenge | null, onBack?: () => void) => {
        if (!record) {
            return (
                <MotionCard loading={loading} skeleton='text' skeletonRows={8}>
                    <Empty className='ws-detail-empty' description='Select a challenge to see its details' />
                </MotionCard>
            )
        }
        const open = !isClosedStatus(record.status)
        const canCheckIn = open && ownsChallenge(record)
        const canFollowUp = open && followsUpOn(record)
        const sub = [
            record.departmentName,
            record.createdAt ? `Logged ${formatDateTime(record.createdAt)}` : '',
            record.createdByName ? `by ${record.createdByName}` : ''
        ].map(clean).filter(Boolean).join(' · ')
        type Entry = { key: string; at: number; when: string; title: React.ReactNode; body?: React.ReactNode }
        const timeline: Entry[] = [
            ...(record.checkIns || []).map((entry, index): Entry => {
                const outcome = outcomeLabel[entry.outcome] || outcomeLabel.in_progress
                const newDue = dateLikeToDayjs(entry.newDueDate)
                return {
                    key: `c${index}`,
                    at: dateLikeToDayjs(entry.answeredAt)?.valueOf() || 0,
                    when: formatDateTime(entry.answeredAt),
                    title: <><Tag color={outcome.color} style={{ marginInlineEnd: 6 }}>{outcome.label}</Tag>Check-in{entry.answeredByName ? ` by ${entry.answeredByName}` : ''}</>,
                    body: [
                        entry.resolutionNote,
                        entry.reasonCategory || entry.reason ? [entry.reasonCategory, entry.reason].map(clean).filter(Boolean).join(': ') : '',
                        entry.supportNeeded ? `Support needed: ${entry.supportNeeded}` : '',
                        newDue ? `New due date ${newDue.format('D MMM YYYY')}` : ''
                    ].map(clean).filter(Boolean).map((line, i) => <div key={i}>{line}</div>)
                }
            }),
            ...(record.followUps || []).map((entry, index): Entry => ({
                key: `f${index}`,
                at: dateLikeToDayjs(entry.at)?.valueOf() || 0,
                when: formatDateTime(entry.at),
                title: <><Tag color='purple' style={{ marginInlineEnd: 6 }}>Follow-up</Tag>{entry.byName ? `from ${entry.byName}` : 'Sent'}</>,
                body: entry.note ? <div>{entry.note}</div> : undefined
            }))
        ].sort((a, b) => b.at - a.at)

        return (
            <div className={onBack ? 'ws-detail ws-phone-detail' : 'ws-detail'}>
                <MotionCard>
                    {onBack && (
                        <div className='ws-sheet-bar'>
                            <button type='button' className='ws-sheet-back' onClick={onBack} aria-label='Back to challenges'>
                                <ArrowLeftOutlined />
                            </button>
                            <span className='ws-sheet-bar-title'>Challenge</span>
                        </div>
                    )}
                    <header className='ws-detail-head'>
                        <div className='ws-detail-identity'>
                            <h2 className='ws-detail-name'>{record.title}</h2>
                            {sub && <div className='ws-detail-sub'>{sub}</div>}
                            <div className='ws-detail-tags'>
                                {statusTag(record)}
                                {record.challengeType && record.challengeType !== 'General' && <Tag color={record.challengeType === 'Unresponsive SMEs' ? 'volcano' : undefined}>{record.challengeType}</Tag>}
                                {dueTag(record)}
                            </div>
                        </div>
                        {(canCheckIn || canFollowUp || ownsChallenge(record)) && (
                            <div className='ws-detail-actions'>
                                {canCheckIn && <Button type='primary' icon={<CheckCircleOutlined />} onClick={() => setCheckInChallenge(record)}>Check in</Button>}
                                {canFollowUp && (
                                    <Tooltip title={record.lastFollowUpAt ? `Last followed up ${formatDateTime(record.lastFollowUpAt)}` : 'Ask the department whether this has been mitigated'}>
                                        <Button danger={isOverdue(record)} icon={<BellOutlined />} onClick={() => { setFollowUpNote(''); setFollowUpChallenge(record) }}>Follow up</Button>
                                    </Tooltip>
                                )}
                                {ownsChallenge(record) && <Button onClick={() => openChallengeModal(record)}>Update</Button>}
                            </div>
                        )}
                    </header>
                    <div className='ws-detail-tabs'>
                        <div className='ws-detail-pane'>
                            <div className='ws-detail-body'>
                                <section>
                                    <h4 className='ws-section-title'>Details</h4>
                                    <p className='chx-text'>{clean(record.details) || <span className='ws-muted'>No details captured.</span>}</p>
                                </section>
                                {!!record.smeNames?.length && (
                                    <section>
                                        <h4 className='ws-section-title'>SMEs ({record.smeNames.length})</h4>
                                        <div className='chx-smes'>{record.smeNames.map(name => <Tag key={name} icon={<TeamOutlined />}>{name}</Tag>)}</div>
                                    </section>
                                )}
                                <section>
                                    <h4 className='ws-section-title'>Mitigation steps</h4>
                                    {record.mitigationSteps?.length ? (
                                        <ol className='chx-steps'>{record.mitigationSteps.map((step, index) => <li key={index}>{step}</li>)}</ol>
                                    ) : <span className='ws-muted'>No mitigation steps listed.</span>}
                                </section>
                                {(!!record.communicationAttempts?.length || !!record.communicationItems?.length) && (
                                    <section>
                                        <h4 className='ws-section-title'>Communication attempts</h4>
                                        {!!record.communicationItems?.length && <p className='chx-text'>Unanswered: {record.communicationItems.join(', ')}</p>}
                                        <ul className='chx-timeline'>
                                            {(record.communicationAttempts || []).map((attempt, index) => (
                                                <li key={index}>
                                                    <div className='chx-timeline-head'><strong>{attempt.channel}</strong><time>{attempt.attemptedAt ? formatDateTime(attempt.attemptedAt) : ''}</time></div>
                                                    <div className='chx-timeline-body'>
                                                        {attempt.items?.length ? <div>{attempt.items.join(', ')}</div> : null}
                                                        {attempt.notes && <div>{attempt.notes}</div>}
                                                    </div>
                                                </li>
                                            ))}
                                        </ul>
                                    </section>
                                )}
                                <section>
                                    <h4 className='ws-section-title'>Timeline</h4>
                                    {timeline.length ? (
                                        <ul className='chx-timeline'>
                                            {timeline.map(entry => (
                                                <li key={entry.key}>
                                                    <div className='chx-timeline-head'><span>{entry.title}</span><time>{entry.when}</time></div>
                                                    {entry.body && <div className='chx-timeline-body'>{entry.body}</div>}
                                                </li>
                                            ))}
                                        </ul>
                                    ) : <span className='ws-muted'>No check-ins or follow-ups yet.</span>}
                                </section>
                            </div>
                        </div>
                    </div>
                </MotionCard>
            </div>
        )
    }

    const resetStoryFilters = () => {
        setStorySearchText('')
        setStoryKindFilter('all')
        setStorySourceFilter('all')
    }





    const storyCover = (record: SuccessStory) =>
        record.coverImageUrl || record.attachments?.find(file => file.type?.startsWith('image/'))?.url || ''
    const requiredStoryFields = storyKind === 'Event'
        ? ['storyKind', storyFormValues.eventId ? 'eventId' : 'eventTitle', 'eventNature', 'title', 'eventBackground', 'eventBenefits']
        : ['storyKind', 'title', 'participantId', 'interventionId', 'background', 'lepharoJourney', 'achievement', 'lepharoRole']
    const completedStoryFields = requiredStoryFields.filter(field => {
        const value = storyFormValues[field]
        return Array.isArray(value) ? value.length > 0 : !!clean(value)
    }).length
    const storyCompletionPercent = Math.round((completedStoryFields / requiredStoryFields.length) * 100)

    const storyStepFields = () => {
        if (storyStep === 0) return storyKind === 'Event'
            ? ['storyKind', ...(storyFormValues.eventId ? [] : ['eventTitle']), 'eventNature', 'title']
            : ['storyKind', 'title', 'participantId', 'interventionId']
        if (storyStep === 1) return storyKind === 'Event'
            ? ['eventBackground', 'eventBenefits']
            : ['background', 'lepharoJourney', 'achievement', 'lepharoRole']
        return ['images']
    }

    const goToNextStoryStep = async () => {
        try {
            await successForm.validateFields(storyStepFields())
            setStoryStep(current => Math.min(3, current + 1))
        } catch {
            message.warning('Complete the required fields before continuing.')
        }
    }

    const renderStoryCard = (record: SuccessStory) => {
        const cover = storyCover(record)
        const excerpt = record.storyKind === 'Event'
            ? record.eventBenefits || record.summary
            : record.achievement || record.summary
        return (
            <Card
                hoverable
                size='small'
                className='story-card-slim'
                style={{ height: '100%', overflow: 'hidden', borderRadius: 16 }}
                cover={cover ? (
                    <img src={cover} alt={`${record.title || record.smeName} cover`} style={{ height: 130, width: '100%', objectFit: 'cover' }} />
                ) : (
                    <div style={{ height: 130, display: 'grid', placeItems: 'center', background: 'linear-gradient(135deg, #e6f4ff, #f6ffed)' }}>
                        <PictureOutlined style={{ fontSize: 32, color: '#1677ff' }} />
                    </div>
                )}
                actions={[<Button type='link' key='read' onClick={() => setSelectedStory(record)}>Read full story</Button>]}
            >
                <Space direction='vertical' size={6} style={{ width: '100%' }}>
                    <Space size={4} wrap>
                        <Tag color={record.storyKind === 'Event' ? 'purple' : 'blue'}>{record.storyKind || 'SMME'}</Tag>
                        <Tag color={record.source === 'SME' ? 'cyan' : 'gold'}>{record.source || 'Department'} submitted</Tag>
                        {record.eventNature && <Tag color='geekblue'>{record.eventNature}</Tag>}
                    </Space>
                    <Typography.Title level={5} ellipsis={{ rows: 2 }} style={{ margin: 0 }}>{record.title || record.smeName || 'Success story'}</Typography.Title>
                    <Typography.Text type='secondary' style={{ fontSize: 12 }}>{record.smeName || 'Lepharo event'}</Typography.Text>
                    <Paragraph ellipsis={{ rows: 2 }} style={{ marginBottom: 0 }}>{excerpt || 'Open this story to read the full case study.'}</Paragraph>
                    <Space size={4} wrap>
                        {record.departmentName && <Tag>{record.departmentName}</Tag>}
                        <Typography.Text type='secondary' style={{ fontSize: 12 }}>{formatDateTime(record.createdAt)}</Typography.Text>
                    </Space>
                </Space>
            </Card>
        )
    }

    // KPIs, not counts: the per-status and per-type counts live in the chips.
    const resolvedAtOf = (record: Challenge) => {
        const mitigated = [...(record.checkIns || [])].reverse().find(entry => entry.outcome === 'mitigated')
        if (mitigated) return { at: dateLikeToDayjs(mitigated.answeredAt), due: dateLikeToDayjs(mitigated.previousDueDate) || dateLikeToDayjs(record.dueDate) }
        if (isClosedStatus(record.status)) return { at: dateLikeToDayjs((record as any).updatedAt), due: dateLikeToDayjs(record.dueDate) }
        return null
    }
    const resolvedChallenges = challenges
        .map(record => ({ record, resolved: resolvedAtOf(record), created: dateLikeToDayjs(record.createdAt) }))
        .filter(item => item.resolved?.at)
    const turnaroundDays = resolvedChallenges
        .filter(item => item.created)
        .map(item => Math.max(0, item.resolved!.at!.diff(item.created!, 'hour') / 24))
    const avgTurnaround = turnaroundDays.length ? turnaroundDays.reduce((sum, days) => sum + days, 0) / turnaroundDays.length : null
    const withDue = resolvedChallenges.filter(item => item.resolved!.due)
    const onTime = withDue.filter(item => !item.resolved!.at!.isAfter(item.resolved!.due!.endOf('day'))).length
    const closedCount = challenges.filter(item => isClosedStatus(item.status)).length
    const pct = (part: number, whole: number) => whole ? `${Math.round((part / whole) * 100)}%` : '—'
    const challengeKpis: DashboardMetric[] = [
        { key: 'turnaround', icon: <FieldTimeOutlined />, tone: 'info', title: 'Average turnaround', mobileTitle: 'Turnaround', value: avgTurnaround == null ? '—' : `${avgTurnaround < 10 ? avgTurnaround.toFixed(1) : Math.round(avgTurnaround)} days`, subtitle: 'Logged to resolved', important: true, loading },
        { key: 'rate', icon: <PercentageOutlined />, tone: 'success', title: 'Resolution rate', mobileTitle: 'Resolved', value: pct(closedCount, challenges.length), subtitle: `${closedCount} of ${challenges.length} challenges`, important: true, loading },
        { key: 'ontime', icon: <CheckCircleOutlined />, tone: 'accent', title: 'Resolved on time', value: pct(onTime, withDue.length), subtitle: 'By the due date at resolution', loading },
        { key: 'overdue', icon: <ClockCircleOutlined />, tone: 'danger', title: 'Overdue now', value: challenges.filter(isOverdue).length, subtitle: 'Open past their due date', loading }
    ]
    const featuredSmes = new Set(stories.filter(item => (item.storyKind || 'SMME') === 'SMME').map(item => clean(item.smeName).toLowerCase()).filter(Boolean)).size
    const peopleReached = stories.filter(item => item.storyKind === 'Event').reduce((sum, item) => sum + (Number(item.attendeeCount) || 0), 0)
    const recentStories = stories.filter(item => { const at = dateLikeToDayjs(item.createdAt); return !!at && at.isAfter(dayjs().subtract(90, 'day')) }).length
    const storyKpis: DashboardMetric[] = [
        { key: 'smes', icon: <BankOutlined />, tone: 'info', title: 'SMEs featured', mobileTitle: 'SMEs featured', value: featuredSmes, subtitle: 'With at least one story', important: true, loading },
        { key: 'reach', icon: <TeamOutlined />, tone: 'accent', title: 'People reached', mobileTitle: 'Reached', value: peopleReached.toLocaleString('en-ZA'), subtitle: 'Attendees across event stories', important: true, loading },
        { key: 'recent', icon: <RiseOutlined />, tone: 'success', title: 'Last 90 days', value: recentStories, subtitle: 'Stories captured', loading }
    ]
    const challengeChips: Array<{ key: ChallengeStatus | 'all'; label: string; count: number; dot?: string }> = [
        { key: 'all', label: 'All', count: totalChallenges },
        ...(['Open', 'In Progress', 'Resolved', 'Closed'] as ChallengeStatus[])
            .map(status => ({ key: status, label: status, count: statusCount(status), dot: statusColor(status) }))
            .filter(chip => chip.count > 0 || chip.key === statusFilter)
    ]

    return (
        <div className='success-challenges-page' style={{ padding: isMobile ? '16px 12px' : 24, minHeight: '100vh' }}>
            <Helmet>
                <title>Success Stories & Challenges</title>
            </Helmet>

            <Space direction='vertical' size={16} style={{ width: '100%' }}>
                {/* KPIs for the segment; phones show the first two (MetricsGrid).
                    Status and type counts are the chips that filter the list. */}
                <MetricsGrid gutter={[12, 12]} metrics={segment === 'stories' ? storyKpis : challengeKpis} />

                <Segmented<PageSegment>
                    block
                    value={segment}
                    onChange={value => setSegment(value as PageSegment)}
                    options={[
                        { label: 'Success Stories', value: 'stories', icon: <TrophyOutlined /> },
                        { label: 'Challenges', value: 'challenges', icon: <WarningOutlined /> }
                    ]}
                />

                {/* Toolbar sits on the page itself, not in a card. */}
                {segment === 'stories' ? (
                    <div className='success-page-toolbar'>
                        <Input aria-label='Search success stories' allowClear prefix={<SearchOutlined />} placeholder='Search stories...' value={storySearchText} onChange={event => setStorySearchText(event.target.value)} />
                        <Select aria-label='Story source' value={storySourceFilter} onChange={setStorySourceFilter} options={[{ value: 'all', label: 'All sources' }, { value: 'SME', label: 'SME submitted' }, { value: 'Department', label: 'Department submitted' }]} />
                        <Button type='primary' icon={<PlusOutlined />} disabled={loading} onClick={openStoryModal}>{isMobile ? 'Add story' : 'Add Story or Event'}</Button>
                    </div>
                ) : (
                    <div className='success-page-toolbar'>
                        <Input aria-label='Search challenges' allowClear prefix={<SearchOutlined />} placeholder='Search challenges...' value={challengeSearchText} onChange={event => setChallengeSearchText(event.target.value)} />
                        <Select aria-label='Nature of challenge' value={challengeTypeFilter} onChange={setChallengeTypeFilter} popupMatchSelectWidth={false} options={[{ value: 'all', label: isMobile ? 'All natures' : 'All natures of challenge' }, ...challengeTypes.map(type => ({ value: type, label: type }))]} />
                        <Button type='primary' icon={<PlusOutlined />} onClick={() => openChallengeModal()}>Add Challenge</Button>
                    </div>
                )}

                <div>
                    {segment === 'stories' && !loading && stories.length > 0 && renderFilterChips<'all' | 'SMME' | 'Event'>('Filter by story type', [
                        { key: 'all', label: 'All', count: stories.length },
                        { key: 'SMME', label: 'SMME', count: stories.filter(item => (item.storyKind || 'SMME') === 'SMME').length },
                        { key: 'Event', label: 'Events', count: stories.filter(item => item.storyKind === 'Event').length }
                    ], storyKindFilter, setStoryKindFilter)}
                    {segment === 'stories' ? (
                        loading ? (
                            <Row gutter={[16, 16]}>
                                {[0, 1, 2].map(index => (
                                    <Col xs={24} md={12} xl={8} key={index}>
                                        <Card style={{ borderRadius: 14 }} styles={{ body: { padding: 16 } }}>
                                            <Skeleton.Node active style={{ width: '100%', height: 160 }}><span /></Skeleton.Node>
                                            <Skeleton active title paragraph={{ rows: 3 }} style={{ marginTop: 16 }} />
                                        </Card>
                                    </Col>
                                ))}
                            </Row>
                        ) : filteredStories.length ? (
                            <Row gutter={[16, 16]}>{filteredStories.map(record => <Col xs={24} md={12} xl={8} key={record.id}>{renderStoryCard(record)}</Col>)}</Row>
                        ) : (
                            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description='No success stories match these filters'>
                                <Button type='primary' icon={<PlusOutlined />} onClick={() => { resetStoryFilters(); openStoryModal() }}>Create the first story or event</Button>
                            </Empty>
                        )
                    ) : isMobile ? renderMobileChallenges() : (
                        <>
                        {!loading && totalChallenges > 0 && renderFilterChips('Filter by status', challengeChips, statusFilter, setStatusFilter)}
                        <div className='ws-layout'>
                            {renderChallengeList()}
                            <div className='ws-detail-sticky'>
                                {renderChallengeDetail(selectedChallenge)}
                            </div>
                        </div>
                        </>
                    )}
                </div>
            </Space>

            {isMobile && (
                <Drawer
                    className='ws-drawer'
                    open={challengeDrawerOpen && !!selectedChallenge}
                    onClose={() => setChallengeDrawerOpen(false)}
                    placement='right'
                    width='100%'
                    title={null}
                    closable={false}
                >
                    {renderChallengeDetail(selectedChallenge, () => setChallengeDrawerOpen(false))}
                </Drawer>
            )}

            <StoryReaderModal
                story={selectedStory}
                sections={selectedStory ? getStorySections(selectedStory).filter(([, value]) => clean(value)).map(([label, value]) => [String(label), String(value)] as [string, string]) : []}
                cover={selectedStory ? storyCover(selectedStory) : ''}
                subtitle={selectedStory ? [selectedStory.storyKind === 'Event' ? selectedStory.eventTitle : selectedStory.smeName, selectedStory.createdAt ? `Captured ${formatDateTime(selectedStory.createdAt)}` : ''].filter(Boolean).join(' · ') : ''}
                onClose={() => setSelectedStory(null)}
            />

            {eventsError && <Alert type='error' showIcon message='Recorded events could not be loaded. You can still add an event story by entering the event details manually.' />}
            <Modal title='Create Success Story' className='story-create-modal' open={storyModalOpen} onCancel={closeStoryModal} footer={null} width={900} destroyOnClose>
                {storyStep >= 0 && <div style={{ background: '#f5f7fb', borderRadius: 12, padding: '10px 14px', marginBottom: 18 }}>
                    <Space direction='vertical' size={4} style={{ width: '100%' }}>
                        <Space style={{ width: '100%', justifyContent: 'space-between' }}><Typography.Text strong>Story completeness</Typography.Text><Typography.Text>{completedStoryFields} of {requiredStoryFields.length} required sections</Typography.Text></Space>
                        <Progress percent={storyCompletionPercent} size='small' status={storyCompletionPercent === 100 ? 'success' : 'active'} />
                    </Space>
                </div>}
                <Form form={successForm} layout='vertical' onFinish={() => handleStorySubmit(successForm.getFieldsValue(true))} initialValues={{ storyKind: 'SMME' }}>
                    <Form.Item name='storyKind' hidden><Input /></Form.Item>
                    {storyStep === -1 && <div style={{ padding: '16px 0 8px' }}>
                        <StoryTypeQuestion />
                        <Paragraph type='secondary'>Choose a business journey or an event worth sharing.</Paragraph>
                        <Row gutter={[16, 16]}>
                            {([
                                { kind: 'SMME', title: 'An SMME success', description: 'Celebrate a business achievement and the support behind it.', icon: <BankOutlined /> },
                                { kind: 'Event', title: 'An event success', description: 'Share who came together, what happened and the outcomes.', icon: <CalendarOutlined /> }
                            ] as const).map(option => <Col xs={24} sm={12} key={option.kind}>
                                <Button block onClick={() => {
                                    if (storyKind !== option.kind) {
                                        successForm.resetFields()
                                        setSelectedParticipantId(undefined)
                                        setInterventions([])
                                        setStorySourceContext(null)
                                    }
                                    successForm.setFieldValue('storyKind', option.kind)
                                    setStoryStep(0)
                                }} className='story-type-card'>
                                    <span className='story-type-card-icon'>{option.icon}</span>
                                    <span className='story-type-card-copy'>
                                        <Typography.Text strong>{option.title}</Typography.Text>
                                        <Typography.Text type='secondary'>{option.description}</Typography.Text>
                                    </span>
                                    <ArrowRightOutlined className='story-type-card-arrow' />
                                </Button>
                            </Col>)}
                        </Row>
                    </div>}
                    {storyStep === 0 && <>
                        <Typography.Title level={4}>Tell us about {storyKind === 'Event' ? 'the event' : 'the business and its success'}.</Typography.Title>
                        {storyKind === 'Event' && <Form.Item label='Link a recorded event (optional)' name='eventId'>
                            <Select allowClear showSearch optionFilterProp='label' placeholder={storyEvents.length ? 'Select a recorded event' : 'No recorded events - enter the event details below'} options={storyEvents.map(event => ({ value: event.id, label: `${event.title}${event.date ? ` · ${event.date}` : ''}` }))} onChange={id => {
                                const event = storyEvents.find(item => item.id === id)
                                successForm.setFieldsValue({ title: event?.title || '', eventBackground: event?.description || '', eventNature: natureFromFormat(event?.format) || successForm.getFieldValue('eventNature') })
                            }} />
                        </Form.Item>}
                        {storyKind === 'Event' && !storyFormValues.eventId && <Row gutter={12}>
                            <Col xs={24} sm={16}><Form.Item label='Event name' name='eventTitle' rules={[{ required: true, whitespace: true, message: 'Enter the event name' }]}><Input placeholder='E.g. AI Skills Online Training' /></Form.Item></Col>
                            <Col xs={24} sm={8}><Form.Item label='Event date' name='eventDate'><DatePicker style={{ width: '100%' }} format='YYYY-MM-DD' disabledDate={current => !!current && current.isAfter(dayjs(), 'day')} /></Form.Item></Col>
                        </Row>}
                        {storyKind === 'Event' && <Form.Item label='Nature of the event' name='eventNature' rules={[{ required: true, message: 'Select how the event was held' }]}><EventNatureCards /></Form.Item>}
                        <Form.Item label='Story title' name='title' rules={[{ required: true, whitespace: true, message: 'Add a clear story title' }]}><Input placeholder={storyKind === 'Event' ? 'E.g. Supplier Readiness Day connects SMMEs to buyers' : 'E.g. Safe Lifestyle grows turnover after incubation support'} /></Form.Item>
                        {storyKind !== 'Event' && <Form.Item label='SME' name='participantId' rules={[{ required: true, message: 'Select an SME' }]}><Select showSearch placeholder='Select an SME with completed interventions' optionFilterProp='label' loading={loading} onChange={value => { setSelectedParticipantId(value); successForm.setFieldValue('interventionId', undefined) }} options={smes.map(item => ({ label: item.companyName, value: item.participantId }))} notFoundContent='No SMEs with SME-confirmed interventions were found for this department.' /></Form.Item>}
                        {storyKind !== 'Event' && <Form.Item label='SME-confirmed intervention' name='interventionId' rules={[{ required: true, message: 'Select a confirmed intervention' }]}><Select showSearch placeholder='Select confirmed intervention' optionFilterProp='search' optionLabelProp='selectedLabel' disabled={!selectedParticipantId} options={interventions.map(item => ({ selectedLabel: item.interventionTitle, search: `${item.interventionTitle} ${item.departmentName || ''} ${(item.monthTags || []).join(' ')}`, label: <Space direction='vertical' size={2}><span>{item.interventionTitle}{item.departmentName ? ` - ${item.departmentName}` : ''}</span><Space size={4} wrap>{(item.occurrenceCount || 0) > 1 && <Tag color='blue'>{item.occurrenceCount} sessions</Tag>}{(item.monthTags || []).slice(0, 4).map(month => <Tag key={month}>{month}</Tag>)}</Space></Space>, value: item.id }))} /></Form.Item>}
                    </>}
                    {storyStep === 1 && (storyKind !== 'Event' ? <>
                        {selectedSme && <Alert showIcon type='success' style={{ marginBottom: 16 }} message='Prefilled from SME records' description={<Space direction='vertical' size={8}><span>Review the sourced draft and edit anything that needs context.</span><Button size='small' icon={<RobotOutlined />} loading={draftingStory} onClick={handleAiStoryDraft}>Prepare improved draft with AI</Button></Space>} />}
                        <Form.Item label={<span>Background on the SMME <Tag color='blue'>From SME records</Tag></span>} name='background' rules={[{ required: true, whitespace: true }]}><TextArea rows={3} placeholder='What the business does, when it started, sector, founder and relevant context.' /></Form.Item>
                        <Form.Item label={<span>{crossDepartmentStoryView ? 'Journey with Lepharo' : `How ${storyDepartmentLabel} supported the SMME`} <Tag color='blue'>From SME-confirmed interventions</Tag></span>} name='lepharoJourney' rules={[{ required: true, whitespace: true }]}><TextArea rows={4} placeholder={crossDepartmentStoryView ? 'When the SMME joined, completed interventions and current position.' : `Describe the SME-confirmed interventions serviced by ${storyDepartmentLabel} and how they supported progress.`} /></Form.Item>
                        <Form.Item label='Detailed achievement' name='achievement' rules={[{ required: true, whitespace: true }]}><TextArea rows={4} placeholder='Describe the award, contract, funding, turnover growth, jobs or other measurable result.' /></Form.Item>
                        <Form.Item label="How did this support help make the achievement possible?" extra="Connect the support to the result rather than listing interventions again. If the achievement was independent of the support, say so." name='lepharoRole' rules={[{ required: true, whitespace: true }]}><TextArea rows={3} placeholder='E.g. The legal advice helped the business meet the contract requirements and secure its first supply agreement.' /></Form.Item>
                    </> : <>
                        <Form.Item label='Event background' name='eventBackground' rules={[{ required: true, whitespace: true }]}><TextArea rows={4} placeholder='When and why it was hosted or attended, intended beneficiaries and immediate outcomes.' /></Form.Item>
                        <Card size='small' title='Invited participants' extra={<Tag color='blue'>{eventInvitees.length} invited</Tag>} style={{ marginBottom: 24 }}>
                            <Paragraph type='secondary'>From the selected event’s invitation list. This count does not confirm attendance.</Paragraph>
                            <div style={{ maxHeight: 180, overflowY: 'auto' }}><Space wrap>{eventInvitees.map(person => <Tag key={person.key}>{person.label}</Tag>)}</Space></div>
                            {!eventInvitees.length && <Typography.Text type='secondary'>No invitees recorded for this event.</Typography.Text>}
                        </Card>
                        <Form.Item label='Benefits and long-term outcomes' name='eventBenefits' rules={[{ required: true, whitespace: true }]}><TextArea rows={4} placeholder='Benefits, follow-on opportunities and expected long-term outcomes.' /></Form.Item>
                    </>)}
                    {storyStep === 2 && <>
                        <Typography.Title level={4}>Add images to your story</Typography.Title>
                        <Form.Item label='Images (optional)' name='images' valuePropName='fileList' getValueFromEvent={e => e?.fileList || []}>
                            <Upload.Dragger className='story-images-upload' beforeUpload={file => {
                                if (file.type.startsWith('image/')) return false
                                message.error('Please choose an image file.')
                                return Upload.LIST_IGNORE
                            }} multiple accept='image/*' listType='picture-card'>
                                <Space><UploadOutlined style={{ fontSize: 20 }} /><span>Drop images here or click to browse</span></Space>
                            </Upload.Dragger>
                        </Form.Item>
                        {storyKind !== 'Event' && <Form.Item label="SME's comment or testimonial (optional)" name='smeComment'><TextArea rows={3} placeholder='Capture the SME comment or testimonial.' /></Form.Item>}
                    </>}
                    {storyStep === 3 && <div className='story-review'>
                        <Typography.Title level={4}>Ready to share your story?</Typography.Title>
                        <Paragraph type='secondary'>Review the details below. Use Back to make changes before publishing.</Paragraph>
                        <Card style={{ borderRadius: 12 }}>
                            <Space wrap><Tag color={storyKind === 'Event' ? 'purple' : 'blue'}>{storyKind} success story</Tag><Typography.Text type='secondary'>{storyKind === 'Event' ? selectedEvent?.title || storyFormValues.eventTitle : selectedSme?.companyName}</Typography.Text></Space>
                            <Typography.Title level={3}>{storyFormValues.title}</Typography.Title>
                            {storyKind === 'Event' ? <>
                                <Paragraph type='secondary'>{[selectedEvent?.date || (storyFormValues.eventDate ? dayjs(storyFormValues.eventDate).format('YYYY-MM-DD') : ''), selectedEvent?.location].filter(Boolean).join(' · ')}</Paragraph>
                                {storyFormValues.eventNature && <Tag color='geekblue'>{storyFormValues.eventNature}</Tag>}
                                <Tag>{eventInvitees.length} invited participants</Tag>
                            </> : <Tag style={{ whiteSpace: 'normal' }}>{interventions.find(item => item.id === storyFormValues.interventionId)?.interventionTitle}</Tag>}
                            <Divider />
                            {(storyKind === 'Event' ? [
                                ['Event background', storyFormValues.eventBackground],
                                ['Invited participants', eventInvitees.map(person => person.label).join(', ') || 'No invitees recorded'],
                                ['Benefits and long-term outcomes', storyFormValues.eventBenefits]
                            ] : [
                                ['SMME background', storyFormValues.background],
                                [crossDepartmentStoryView ? 'Journey with Lepharo' : `Support from ${storyDepartmentLabel}`, storyFormValues.lepharoJourney],
                                ['Achievement', storyFormValues.achievement],
                                ['How the support helped', storyFormValues.lepharoRole],
                                ['SME comment', storyFormValues.smeComment]
                            ]).filter(([, content]) => !!content).map(([label, content]) => <section key={label} style={{ marginBottom: 20 }}>
                                <Typography.Text strong>{label}</Typography.Text><Paragraph style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{content}</Paragraph>
                            </section>)}
                            <Divider />
                            <Typography.Text strong>Images</Typography.Text>
                            <StoryImagePreview files={storyFormValues.images || []} />
                        </Card>
                    </div>}
                    <Row gutter={12} style={{ marginTop: 20 }}>
                        <Col span={storyStep === -1 ? 24 : 8}><Button block icon={storyStep === -1 ? <CloseOutlined /> : <ArrowLeftOutlined />} onClick={storyStep === -1 ? closeStoryModal : () => setStoryStep(current => current - 1)}>{storyStep === -1 ? 'Cancel' : 'Back'}</Button></Col>
                        {storyStep >= 0 && <Col span={16}>{storyStep < 3 ? <Button block type='primary' icon={storyStep === 2 ? <EyeOutlined /> : <ArrowRightOutlined />} iconPosition='end' onClick={goToNextStoryStep}>{storyStep === 2 ? 'Review story' : 'Continue'}</Button> : <Button block type='primary' loading={savingStory} icon={<PlusOutlined />} onClick={() => successForm.submit()}>Publish Success Story</Button>}</Col>}
                    </Row>
                </Form>
            </Modal>

            <ChallengeFormModal
                open={challengeModalOpen}
                editing={!!editingChallenge}
                saving={savingChallenge}
                initialValues={challengeInitial}
                smes={challengeSmes}
                statuses={challengeStatuses}
                channels={communicationChannelOptions}
                items={communicationItemOptions}
                onCancel={closeChallengeModal}
                onSubmit={handleChallengeSubmit}
            />

            <ChallengeCheckInModal
                open={!!checkInChallenge}
                saving={savingCheckIn}
                challenge={checkInChallenge}
                onCancel={() => setCheckInChallenge(null)}
                onSubmit={handleCheckInSubmit}
            />

            <Modal
                title='Follow up on this challenge'
                open={!!followUpChallenge}
                onCancel={() => setFollowUpChallenge(null)}
                okText='Send follow-up'
                okButtonProps={{ icon: <BellOutlined />, loading: sendingFollowUp }}
                onOk={handleSendFollowUp}
                destroyOnClose
            >
                {followUpChallenge && (() => {
                    const due = followUpChallenge.dueDate?.toDate?.() ? dayjs(followUpChallenge.dueDate.toDate()) : null
                    const overdue = isOverdue(followUpChallenge)
                    return (
                        <Space direction='vertical' size={12} style={{ width: '100%' }}>
                            <div>
                                <Space wrap size={6}>
                                    <Tag>{followUpChallenge.departmentName || 'Unknown department'}</Tag>
                                    <Tag color={overdue ? 'red' : 'gold'} icon={<CalendarOutlined />}>
                                        {due ? `${overdue ? 'Overdue since' : 'Due'} ${due.format('D MMM YYYY')}` : 'No due date'}
                                    </Tag>
                                </Space>
                                <Typography.Title level={5} style={{ margin: '8px 0 0' }}>{followUpChallenge.title}</Typography.Title>
                            </div>
                            <Typography.Text type='secondary'>
                                The department gets an in-app message asking whether this has been mitigated, with a link straight to its check-in.
                                You'll be notified when they check in.
                            </Typography.Text>
                            {followUpChallenge.lastFollowUpAt && (
                                <Alert type='info' showIcon message={`Last followed up ${formatDateTime(followUpChallenge.lastFollowUpAt)}${followUpChallenge.followUps?.length ? ` (${followUpChallenge.followUps.length} so far)` : ''}.`} />
                            )}
                            <TextArea
                                rows={3}
                                maxLength={300}
                                showCount
                                placeholder='Add a note (optional), e.g. "Please include the revised timeline."'
                                value={followUpNote}
                                onChange={event => setFollowUpNote(event.target.value)}
                            />
                        </Space>
                    )
                })()}
            </Modal>

            <ChallengeSummaryModal
                challenge={viewChallenge && !isMitigated(viewChallenge) ? viewChallenge : null}
                onClose={() => setViewChallenge(null)}
                onCheckIn={viewChallenge && ownsChallenge(viewChallenge) && !isClosedStatus(viewChallenge.status)
                    ? () => { const target = viewChallenge; setViewChallenge(null); setCheckInChallenge(target) }
                    : undefined}
                onFollowUp={viewChallenge && !isClosedStatus(viewChallenge.status) && followsUpOn(viewChallenge)
                    ? () => { const target = viewChallenge; setViewChallenge(null); setFollowUpNote(''); setFollowUpChallenge(target) }
                    : undefined}
                onUpdate={viewChallenge && ownsChallenge(viewChallenge)
                    ? () => { const target = viewChallenge; setViewChallenge(null); openChallengeModal(target) }
                    : undefined}
            />

            {/* The story view is kept for challenges that were mitigated. */}
            <StoryReaderModal
                story={viewChallenge && isMitigated(viewChallenge) ? { title: viewChallenge.title, attachments: [] } : null}
                modalTitle='Challenge'
                sections={viewChallenge ? getChallengeSections(viewChallenge) : []}
                cover=''
                subtitle={viewChallenge ? [viewChallenge.departmentName, viewChallenge.createdAt ? `Logged ${formatDateTime(viewChallenge.createdAt)}` : ''].filter(Boolean).join(' · ') : ''}
                tags={viewChallenge ? <>
                    <Tag color={viewChallenge.challengeType === 'Unresponsive SMEs' ? 'volcano' : 'gold'}>{viewChallenge.challengeType || 'General'}</Tag>
                    <Tag color={isClosedStatus(viewChallenge.status) ? 'green' : viewChallenge.status === 'In Progress' ? 'blue' : 'gold'}>{viewChallenge.status || 'Open'}</Tag>
                </> : undefined}
                outcomeLabels={['Proposed mitigation']}
                celebrate
                finaleHeading='Challenge resolved'
                onClose={() => setViewChallenge(null)}
            />
        </div>
    )
}

export default SuccessChallengesPage
