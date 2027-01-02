import React, { useEffect, useMemo, useState } from 'react'
import { Button, Drawer, Empty, Grid, Input, Pagination, Select, Space, Tag, Tooltip, Typography } from 'antd'
import {
    CheckCircleOutlined,
    ExclamationCircleOutlined,
    FileTextOutlined,
    HourglassOutlined,
    SafetyCertificateOutlined,
    TeamOutlined,
    ArrowLeftOutlined,
    SearchOutlined,
    SortAscendingOutlined,
    FieldTimeOutlined,
    PercentageOutlined,
    RiseOutlined
} from '@ant-design/icons'
import { collection, documentId, getDocs, query, where } from 'firebase/firestore'
import { photoOf } from '@/lib/smePhoto'
import { Helmet } from 'react-helmet'
import { db } from '@/firebase'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { useActiveProgramId } from '@/lib/useActiveProgramId'
import { useDepartmentRoles } from '@/services/departmentRoles'
import { DashboardFilterBar, MotionCard } from '@/components/dashboards/metrics/Header'
import { MetricsGrid, type DashboardMetric } from '@/components/dashboards/metrics/MetricsGrid'
import { EntityAvatar, SortSelect, type SortOption } from '@/components/workspace'
import './verified.css'
import { chunk } from '@/types/mov'
import { filterMovRecords } from '@/utils/reportVisibility'
import { fmtDate, monthLabel, packItems, packStage, resolveMovCompletionDate, safeToDate, type Mov } from '@/routes/operations/movs/movData'
import { MovViewerModal } from './MovViewerModal'

const { Text } = Typography

/**
 * SMEs and the interventions they have received, counting only MOVs M&E has
 * validated (movDocuments.monitoringApproved, set when M&E validates the
 * monthly pack), beside what each SME still needs from their latest
 * developmental (diagnostic) plan.
 *
 * Scope: a department sees its own interventions; M&E, the project admin
 * (centre coordinator), directors and admins see every department and can
 * filter by one.
 */

type Received = {
    movId: string
    key: string
    title: string
    departmentId: string
    departmentName: string
    facilitator: string
    deliveredAt: Date | null
    verifiedAt: Date | null
    /** The MOV document itself, opened in the viewer. */
    mov: Mov
}

type Need = {
    key: string
    title: string
    departmentId: string
    departmentName: string
    /** Where its MOV is when it has been delivered but not yet validated; null when not started. */
    stage: string | null
    mov: Mov | null
}

type SmeRow = {
    participantId: string
    name: string
    contact: string
    received: Received[]
    needs: Need[]
}

const awaitingOf = (r: SmeRow) => r.needs.filter(n => n.stage).length
const notStartedOf = (r: SmeRow) => r.needs.filter(n => !n.stage).length

type Coverage = 'all' | 'outstanding' | 'served'
type DbSort = 'name' | 'outstanding' | 'received' | 'recent'
const SORTS: SortOption<DbSort>[] = [
    { value: 'name', label: 'SME A–Z', icon: <SortAscendingOutlined /> },
    { value: 'outstanding', label: 'Most still needed', icon: <ExclamationCircleOutlined /> },
    { value: 'received', label: 'Most received', icon: <SafetyCertificateOutlined /> },
    { value: 'recent', label: 'Recently validated', icon: <FieldTimeOutlined /> }
]
const PAGE_SIZE = 10
/** Share of an SME's plan delivered and validated. */
const deliveredShare = (r: { received: unknown[]; needs: unknown[] }) => {
    const total = r.received.length + r.needs.length
    return total ? Math.round((r.received.length / total) * 100) : 100
}

const clean = (v: unknown) => String(v ?? '').trim()
const lower = (v: unknown) => clean(v).toLowerCase()

const ALL_DEPARTMENT_ROLES = new Set(['projectadmin', 'director', 'system_admin', 'admin'])

/** "HSE (Health, Safety & Environment) and Labour Compliance" → "HSE"; the full name shows on hover. */
const shortDepartment = (name: string) => clean(name.split(' (')[0]) || name

const participantIdOf = (mov: any) => clean(mov?.participantId || mov?.beneficiaryId || mov?.smmeId)

/** One intervention's identity: its id when stored, otherwise its title. */
const interventionKey = (id: unknown, title: unknown) => (clean(id) ? `id:${clean(id)}` : lower(title) ? `title:${lower(title)}` : '')

/**
 * The SME's current developmental plan: this programme's latest, or a legacy
 * plan without a programme when the programme has none (as the plan builder
 * and the confirmed-plan page pick it).
 */
const latestPlanFor = (plans: any[], programId?: string) => {
    const inScope = plans.filter(p => !programId || !clean(p.programId) || clean(p.programId) === programId)
    const own = programId ? inScope.filter(p => clean(p.programId) === programId) : []
    const candidates = own.length ? own : inScope
    return candidates.reduce<any>((best, p) =>
        !best || (safeToDate(p.createdAt)?.getTime() || 0) >= (safeToDate(best.createdAt)?.getTime() || 0) ? p : best, null)
}

/**
 * Where a delivered but not yet validated MOV is, with a rank so the furthest
 * along wins when an intervention has several MOVs.
 */
const pendingStageOf = (mov: any, pack: any): { label: string; rank: number } => {
    if (pack) {
        const stage = packStage(pack)
        const month = monthLabel(pack.month, 'MMM YYYY')
        if (stage === 'me') return { label: `In the ${month} pack · with M&E`, rank: 6 }
        if (stage === 'cc') return { label: `In the ${month} pack · with the Center Coordinator`, rank: 5 }
        return { label: `In the ${month} pack`, rank: 5 }
    }
    if (mov?.approvedByHod === true) return { label: 'Approved by the HOD · not yet in a pack', rank: 4 }
    const status = lower(mov?.status)
    if (status === 'queried') return { label: 'Queried', rank: 3 }
    if (status === 'awaiting_smme') return { label: 'Awaiting the SME’s sign-off', rank: 1 }
    return { label: 'With the HOD', rank: 2 }
}

const VerifiedInterventions: React.FC = () => {
    const { user } = useFullIdentity()
    const { activeProgramId } = useActiveProgramId()
    const { hasRole, nameOf, loading: rolesLoading } = useDepartmentRoles()

    const role = lower((user as any)?.role)
    const ownDepartmentId = clean((user as any)?.departmentId)
    const seesAll = ALL_DEPARTMENT_ROLES.has(role) || (role === 'operations' && hasRole(ownDepartmentId, 'monitoring'))
    const scopeDepartmentId = seesAll ? '' : ownDepartmentId

    const [rows, setRows] = useState<SmeRow[]>([])
    // Each SME's email and stored logo, from its participant record, so the
    // shared avatar lookup (lib/smePhoto) can find logins with no participantId.
    const [smeRefs, setSmeRefs] = useState<Record<string, { email?: string; photo?: string }>>({})
    const [loading, setLoading] = useState(true)
    const [search, setSearch] = useState('')
    const [department, setDepartment] = useState('all')
    const [coverage, setCoverage] = useState<Coverage>('all')
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [viewingMov, setViewingMov] = useState<Mov | null>(null)
    const [sort, setSort] = useState<DbSort>('name')
    const [page, setPage] = useState(1)
    const isPhone = !Grid.useBreakpoint().md

    // After the list is on screen: one read per 30 SMEs. A failed read only
    // means initials for those SMEs.
    useEffect(() => {
        const ids = rows.map(r => r.participantId).filter(id => id && !(id in smeRefs))
        if (!ids.length) return
        let cancelled = false
        void (async () => {
            const next: Record<string, { email?: string; photo?: string }> = {}
            ids.forEach(id => { next[id] = {} })
            await Promise.all(chunk(ids, 30).map(async group => {
                try {
                    const snap = await getDocs(query(collection(db, 'participants'), where(documentId(), 'in', group)))
                    snap.docs.forEach(d => {
                        const data = d.data() as any
                        next[d.id] = {
                            email: lower(data.email || data.participantEmail || data.contactEmail || data.contactInfo?.email) || undefined,
                            photo: photoOf(data)
                        }
                    })
                } catch (error) {
                    console.warn('Could not load SME details for avatars', error)
                }
            }))
            if (!cancelled) setSmeRefs(prev => ({ ...prev, ...next }))
        })()
        return () => { cancelled = true }
    }, [rows]) // eslint-disable-line react-hooks/exhaustive-deps

    const avatarOf = (r: SmeRow, size: number) => (
        <EntityAvatar
            name={r.name}
            size={size}
            photo={smeRefs[r.participantId]?.photo}
            sme={{ participantId: r.participantId, email: smeRefs[r.participantId]?.email || null }}
        />
    )

    useEffect(() => {
        if (!user || rolesLoading) return
        // A department user without a department has nothing of their own to show.
        if (!seesAll && !scopeDepartmentId) {
            setRows([])
            setLoading(false)
            return
        }
        let cancelled = false
        const load = async () => {
            setLoading(true)
            const filters = [where('monitoringApproved', '==', true)]
            if (scopeDepartmentId) filters.push(where('departmentId', '==', scopeDepartmentId))
            if (activeProgramId) filters.push(where('programId', '==', activeProgramId))
            const snap = await getDocs(query(collection(db, 'movDocuments'), ...filters))
            const movs = filterMovRecords(snap.docs.map(d => ({ id: d.id, ...(d.data() as any) })), (user as any)?.email)

            const bySme = new Map<string, SmeRow>()
            movs.forEach((mov: any) => {
                const pid = participantIdOf(mov)
                if (!pid) return
                const row = bySme.get(pid) || {
                    participantId: pid,
                    name: clean(mov.smmeCompanyName) || clean(mov.smmeName) || 'Unnamed SME',
                    contact: clean(mov.smmeName),
                    received: [],
                    needs: []
                }
                const departmentId = clean(mov.departmentId)
                row.received.push({
                    movId: mov.id,
                    key: interventionKey(mov.interventionId, mov.interventionTitle),
                    title: clean(mov.interventionTitle) || 'Untitled intervention',
                    departmentId,
                    departmentName: nameOf(departmentId, clean(mov.departmentName) || '—'),
                    facilitator: clean(mov.facilitatorName),
                    deliveredAt: resolveMovCompletionDate(mov),
                    verifiedAt: safeToDate(mov.monitoringApprovedAt || mov.monitoringValidation?.validatedAt),
                    mov
                })
                bySme.set(pid, row)
            })

            // What each SME still needs: the interventions on their developmental
            // (diagnostic) plan not yet received with an M&E-validated MOV.
            const ids = Array.from(bySme.keys())
            const planSnaps = await Promise.all(
                chunk(ids, 30).map(group => getDocs(query(collection(db, 'diagnosticPlans'), where('participantId', 'in', group))).catch(() => null))
            )
            const requiredBySme = new Map<string, any[]>()
            const plansBySme = new Map<string, any[]>()
            planSnaps.forEach(s => s?.docs.forEach(d => {
                const plan = d.data() as any
                const pid = clean(plan.participantId)
                if (pid) plansBySme.set(pid, [...(plansBySme.get(pid) || []), plan])
            }))
            plansBySme.forEach((plans, pid) => {
                const plan = latestPlanFor(plans, activeProgramId)
                if (plan && Array.isArray(plan.interventions)) requiredBySme.set(pid, plan.interventions)
            })

            // Delivered but not yet validated: the SMEs' other MOVs (any status
            // short of M&E validation, except rejected), and the packs they sit in.
            const pendingSnaps = await Promise.all(
                chunk(ids, 30).flatMap(group => ['participantId', 'smmeId'].map(field =>
                    getDocs(query(collection(db, 'movDocuments'), where(field, 'in', group))).catch(() => null)
                ))
            )
            const pendingById = new Map<string, any>()
            pendingSnaps.forEach(s => s?.docs.forEach(d => {
                const mov = { id: d.id, ...(d.data() as any) }
                if (mov.monitoringApproved === true || lower(mov.status) === 'rejected') return
                if (activeProgramId && clean(mov.programId) && clean(mov.programId) !== activeProgramId) return
                if (scopeDepartmentId && clean(mov.departmentId) !== scopeDepartmentId) return
                pendingById.set(d.id, mov)
            }))
            const packFilters = []
            if (scopeDepartmentId) packFilters.push(where('departmentId', '==', scopeDepartmentId))
            if (activeProgramId) packFilters.push(where('programId', '==', activeProgramId))
            const packSnap = await getDocs(query(collection(db, 'consolidatedMOVs'), ...packFilters)).catch(() => null)
            const packOfMov = new Map<string, any>()
            packSnap?.docs.forEach(d => {
                const pack = { id: d.id, ...(d.data() as any) }
                const movIds = [...(Array.isArray(pack.movIds) ? pack.movIds : []), ...packItems(pack).map((m: any) => m?.id)]
                movIds.forEach((id: any) => id && packOfMov.set(String(id), pack))
            })
            // Per SME and intervention key / title: the furthest-along pending MOV.
            const pendingBySme = new Map<string, Map<string, { label: string; rank: number; mov: Mov }>>()
            pendingById.forEach(mov => {
                const pid = participantIdOf(mov)
                const stage = pendingStageOf(mov, packOfMov.get(mov.id))
                const byKey = pendingBySme.get(pid) || new Map()
                ;[interventionKey(mov.interventionId, mov.interventionTitle), `title:${lower(mov.interventionTitle)}`].forEach(k => {
                    if (!k || k === 'title:') return
                    const prev = byKey.get(k)
                    if (!prev || stage.rank > prev.rank) byKey.set(k, { ...stage, mov })
                })
                pendingBySme.set(pid, byKey)
            })

            bySme.forEach((row, pid) => {
                const receivedKeys = new Set(row.received.map(r => r.key))
                const receivedTitles = new Set(row.received.map(r => lower(r.title)))
                const pending = pendingBySme.get(pid)
                const seen = new Set<string>()
                row.needs = (requiredBySme.get(pid) || [])
                    .map((item: any): Need => {
                        const departmentId = clean(item?.departmentId)
                        const key = interventionKey(item?.id || item?.interventionId, item?.title || item?.interventionTitle || item?.name)
                        const title = clean(item?.title || item?.interventionTitle || item?.name) || 'Untitled intervention'
                        const found = pending?.get(key) || pending?.get(`title:${lower(title)}`)
                        return {
                            key,
                            title,
                            departmentId,
                            departmentName: nameOf(departmentId, clean(item?.departmentName || item?.area) || '—'),
                            stage: found?.label || null,
                            mov: found?.mov || null
                        }
                    })
                    .filter(need => {
                        if (!need.key || seen.has(need.key)) return false
                        seen.add(need.key)
                        if (scopeDepartmentId && need.departmentId !== scopeDepartmentId) return false
                        return !receivedKeys.has(need.key) && !receivedTitles.has(lower(need.title))
                    })
                    // Awaiting validation first, then not started.
                    .sort((a, b) => Number(!a.stage) - Number(!b.stage))
                row.received.sort((a, b) => (b.verifiedAt?.getTime() || 0) - (a.verifiedAt?.getTime() || 0))
            })

            if (!cancelled) setRows(Array.from(bySme.values()).sort((a, b) => a.name.localeCompare(b.name)))
        }
        load()
            .catch(error => {
                console.error('[Verified interventions] Failed to load', error)
                if (!cancelled) setRows([])
            })
            .finally(() => {
                if (!cancelled) setLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [user, rolesLoading, seesAll, scopeDepartmentId, activeProgramId]) // eslint-disable-line react-hooks/exhaustive-deps

    const departmentOptions = useMemo(() => {
        const names = new Map<string, string>()
        rows.forEach(r => r.received.forEach(i => i.departmentId && names.set(i.departmentId, i.departmentName)))
        return Array.from(names, ([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label))
    }, [rows])

    // The department filter narrows each SME to that department's interventions and needs.
    const scoped = useMemo<SmeRow[]>(() => {
        if (department === 'all') return rows
        return rows
            .map(r => ({
                ...r,
                received: r.received.filter(i => i.departmentId === department),
                needs: r.needs.filter(n => n.departmentId === department)
            }))
            .filter(r => r.received.length > 0)
    }, [rows, department])

    const visible = useMemo(() => {
        const q = lower(search)
        return scoped.filter(r => {
            if (coverage === 'outstanding' && !r.needs.length) return false
            if (coverage === 'served' && r.needs.length) return false
            if (!q) return true
            return [r.name, r.contact, ...r.received.map(i => i.title), ...r.needs.map(n => n.title)].some(v => lower(v).includes(q))
        })
    }, [scoped, search, coverage])

    const totals = useMemo(() => ({
        smes: scoped.length,
        received: scoped.reduce((n, r) => n + r.received.length, 0),
        outstanding: scoped.filter(r => r.needs.length).length,
        awaiting: scoped.reduce((n, r) => n + awaitingOf(r), 0),
        notStarted: scoped.reduce((n, r) => n + notStartedOf(r), 0)
    }), [scoped])

    // KPIs: how much of the SMEs' plans has been delivered and validated, and
    // how quickly. Coverage counts live in the chips that filter the list.
    const kpis = useMemo(() => {
        const planned = totals.received + totals.awaiting + totals.notStarted
        const lags = scoped.flatMap(r => r.received)
            .filter(i => i.deliveredAt && i.verifiedAt)
            .map(i => Math.max(0, (i.verifiedAt!.getTime() - i.deliveredAt!.getTime()) / 86_400_000))
        return {
            served: totals.smes ? Math.round(((totals.smes - totals.outstanding) / totals.smes) * 100) : null,
            delivered: planned ? Math.round((totals.received / planned) * 100) : null,
            lag: lags.length ? lags.reduce((sum, d) => sum + d, 0) / lags.length : null
        }
    }, [scoped, totals])
    const pct = (v: number | null) => (v == null ? '—' : `${v}%`)
    const metrics: DashboardMetric[] = [
        { key: 'delivered', title: 'Plan delivered', mobileTitle: 'Delivered', value: pct(kpis.delivered), subtitle: `${totals.received} validated of ${totals.received + totals.awaiting + totals.notStarted} planned`, icon: <PercentageOutlined />, tone: 'success', important: true, loading },
        { key: 'served', title: 'SMEs fully served', mobileTitle: 'Fully served', value: pct(kpis.served), subtitle: `${totals.smes - totals.outstanding} of ${totals.smes} SMEs`, icon: <CheckCircleOutlined />, tone: 'info', important: true, loading },
        { key: 'lag', title: 'Delivery to validation', value: kpis.lag == null ? '—' : `${kpis.lag < 10 ? kpis.lag.toFixed(1) : Math.round(kpis.lag)} days`, subtitle: 'Average wait for M&E', icon: <FieldTimeOutlined />, tone: 'accent', loading },
        { key: 'awaiting', title: 'Awaiting validation', value: totals.awaiting, subtitle: `${totals.notStarted} not started yet`, icon: <HourglassOutlined />, tone: 'warning', loading }
    ]

    const sortedVisible = useMemo(() => {
        const last = (r: SmeRow) => r.received[0]?.verifiedAt?.getTime() || 0
        const sorters: Record<DbSort, (a: SmeRow, b: SmeRow) => number> = {
            name: (a, b) => a.name.localeCompare(b.name),
            outstanding: (a, b) => b.needs.length - a.needs.length || a.name.localeCompare(b.name),
            received: (a, b) => b.received.length - a.received.length || a.name.localeCompare(b.name),
            recent: (a, b) => last(b) - last(a)
        }
        return [...visible].sort(sorters[sort])
    }, [visible, sort])

    useEffect(() => setPage(1), [search, department, coverage, sort])

    // Wider screens keep one SME open: the first in view by default.
    useEffect(() => {
        if (isPhone || loading) return
        if (!selectedId || !sortedVisible.some(r => r.participantId === selectedId)) setSelectedId(sortedVisible[0]?.participantId || null)
    }, [sortedVisible, selectedId, isPhone, loading])

    const coverageCounts: Record<Coverage, number> = {
        all: scoped.length,
        outstanding: totals.outstanding,
        served: totals.smes - totals.outstanding
    }

    // Looked up from the filtered list so the drawer follows the department filter.
    const selected = useMemo(() => scoped.find(r => r.participantId === selectedId) || null, [scoped, selectedId])

    const details = (r: SmeRow) => (
        <Space direction='vertical' size={24} style={{ width: '100%' }}>
            <div>
                <Text strong>Received ({r.received.length}) · Validated</Text>
                <div style={{ marginTop: 10, display: 'grid', gap: 12 }}>
                    {r.received.map(i => (
                        <div key={i.movId} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                            <CheckCircleOutlined style={{ color: 'var(--ant-color-success, #52c41a)', marginTop: 4 }} />
                            <div style={{ minWidth: 0, flex: 1 }}>
                                <div>{i.title}</div>
                                <Text type='secondary' style={{ fontSize: 12 }}>
                                    {[i.departmentName, i.facilitator, i.deliveredAt && `Delivered ${fmtDate(i.deliveredAt)}`, i.verifiedAt && `Validated ${fmtDate(i.verifiedAt)}`].filter(Boolean).join(' · ')}
                                </Text>
                            </div>
                            <Button size='small' icon={<FileTextOutlined />} onClick={() => setViewingMov(i.mov)}>
                                MOV
                            </Button>
                        </div>
                    ))}
                </div>
            </div>
            <div>
                <Text strong>Awaiting validation ({awaitingOf(r)})</Text>
                <div style={{ marginTop: 10, display: 'grid', gap: 12 }}>
                    {awaitingOf(r) ? r.needs.filter(n => n.stage).map(n => (
                        <div key={n.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                            <HourglassOutlined style={{ color: 'var(--ant-color-primary, #1677ff)', marginTop: 4 }} />
                            <div style={{ minWidth: 0, flex: 1 }}>
                                <div>{n.title}</div>
                                <Text type='secondary' style={{ fontSize: 12 }}>{[n.departmentName, n.stage].join(' · ')}</Text>
                            </div>
                            {n.mov && (
                                <Button size='small' icon={<FileTextOutlined />} onClick={() => setViewingMov(n.mov)}>
                                    MOV
                                </Button>
                            )}
                        </div>
                    )) : <Text type='secondary'>Nothing delivered is waiting on validation.</Text>}
                </div>
            </div>
            <div>
                <Text strong>Not started ({notStartedOf(r)})</Text>
                <div style={{ marginTop: 10, display: 'grid', gap: 12 }}>
                    {notStartedOf(r) ? r.needs.filter(n => !n.stage).map(n => (
                        <div key={n.key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                            <ExclamationCircleOutlined style={{ color: 'var(--ant-color-warning, #faad14)', marginTop: 4 }} />
                            <div style={{ minWidth: 0 }}>
                                <div>{n.title}</div>
                                <Text type='secondary' style={{ fontSize: 12 }}>{n.departmentName}</Text>
                            </div>
                        </div>
                    )) : <Text type='secondary'>Every intervention on the developmental plan has been delivered.</Text>}
                </div>
            </div>
        </Space>
    )

    const detailPanel = (r: SmeRow, onBack?: () => void) => (
        <div className={onBack ? 'ws-detail ws-phone-detail' : 'ws-detail'}>
            <MotionCard>
                {onBack && (
                    <div className='ws-sheet-bar'>
                        <button type='button' className='ws-sheet-back' onClick={onBack} aria-label='Back to SMEs'>
                            <ArrowLeftOutlined />
                        </button>
                        <span className='ws-sheet-bar-title'>SME interventions</span>
                    </div>
                )}
                <header className='ws-detail-head'>
                    {avatarOf(r, 52)}
                    <div className='ws-detail-identity'>
                        <h2 className='ws-detail-name'>{r.name}</h2>
                        {r.contact && r.contact !== r.name && <div className='ws-detail-sub'>{r.contact}</div>}
                        <div className='ws-detail-tags'>
                            {r.needs.length ? <Tag color='orange'>Still needs support</Tag> : <Tag color='green'>Fully served</Tag>}
                            {Array.from(new Set(r.received.map(i => i.departmentName))).map(name => (
                                <Tooltip key={name} title={shortDepartment(name) !== name ? name : undefined}>
                                    <Tag>{shortDepartment(name)}</Tag>
                                </Tooltip>
                            ))}
                        </div>
                        <div className='vfx-progress' aria-label={`${deliveredShare(r)}% of the plan delivered`}>
                            <div className='vfx-bar'><span style={{ width: `${deliveredShare(r)}%` }} /></div>
                            <span>{deliveredShare(r)}% of the plan delivered</span>
                        </div>
                    </div>
                </header>
                <div className='vfx-body'>{details(r)}</div>
            </MotionCard>
        </div>
    )

    const pageItems = sortedVisible.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
    const emptyList = (
        <Empty
            className='ws-list-empty'
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
                <Space direction='vertical' size={2}>
                    <Text strong>{search || coverage !== 'all' ? 'No matches' : 'No validated interventions yet'}</Text>
                    <Text type='secondary'>
                        {search || coverage !== 'all'
                            ? 'Try a different search or filter.'
                            : 'SMEs appear here once M&E validates the monthly pack holding their MOVs.'}
                    </Text>
                </Space>
            }
        />
    )
    const list = (
        <>
            <SortSelect value={sort} options={SORTS} onChange={setSort} label='Sort SMEs' />
            {sortedVisible.length === 0 ? emptyList : (
                <>
                    <div className='ws-rows' role='listbox' aria-label='SMEs'>
                        {pageItems.map(r => {
                            const awaiting = awaitingOf(r)
                            const notStarted = notStartedOf(r)
                            return (
                                <button
                                    key={r.participantId}
                                    type='button'
                                    role='option'
                                    aria-selected={r.participantId === selectedId}
                                    className={`ws-row vfx-row${!isPhone && r.participantId === selectedId ? ' is-selected' : ''}`}
                                    onClick={() => setSelectedId(r.participantId)}
                                >
                                    {avatarOf(r, 38)}
                                    <span className='ws-row-main'>
                                        <span className='ws-row-name'>{r.name}</span>
                                        <span className='vfx-counts'>
                                            <span className='is-received'><b>{r.received.length}</b> received</span>
                                            {awaiting > 0 && <span className='is-awaiting'><b>{awaiting}</b> awaiting</span>}
                                            {notStarted > 0 && <span className='is-not-started'><b>{notStarted}</b> not started</span>}
                                        </span>
                                        <span className='vfx-bar'><span style={{ width: `${deliveredShare(r)}%` }} /></span>
                                    </span>
                                </button>
                            )
                        })}
                    </div>
                    {sortedVisible.length > PAGE_SIZE && (
                        <div className='ws-pagination'>
                            <Pagination size='small' simple={isPhone} current={page} pageSize={PAGE_SIZE} total={sortedVisible.length} onChange={setPage} showSizeChanger={false} />
                        </div>
                    )}
                </>
            )}
        </>
    )

    const toolbar = (
        <div className='ws-toolbar'>
            <Input
                className='ws-toolbar-search'
                allowClear
                prefix={<SearchOutlined />}
                placeholder={isPhone ? 'Search' : 'Search SME or intervention'}
                value={search}
                onChange={e => setSearch(e.target.value)}
                aria-label='Search SMEs or interventions'
            />
            {seesAll && (
                <Select
                    className='vfx-department'
                    value={department}
                    onChange={setDepartment}
                    showSearch
                    optionFilterProp='label'
                    aria-label='Department'
                    options={[{ value: 'all', label: 'All departments' }, ...departmentOptions]}
                />
            )}
        </div>
    )

    return (
        <div className='ws-page'>
            <Helmet>
                <title>Database | Smart Incubation</title>
                <meta name='description' content='SMEs, the interventions M&E has validated for them, and what they still need.' />
            </Helmet>

            <div style={{ marginBottom: 12 }}>
                <MetricsGrid gutter={[12, 12]} metrics={metrics} />
            </div>

            {/* On a phone the search sits on the page, not in a card. */}
            {isPhone ? <div className='vfx-phone-toolbar'>{toolbar}</div> : <DashboardFilterBar>{toolbar}</DashboardFilterBar>}

            <div className='vfx-chips' role='group' aria-label='Filter by coverage'>
                {([['all', 'All'], ['outstanding', 'Still need support'], ['served', 'Fully served']] as Array<[Coverage, string]>).map(([key, label]) => (
                    <button
                        key={key}
                        type='button'
                        className={`vfx-chip${coverage === key ? ' is-active' : ''}`}
                        aria-pressed={coverage === key}
                        onClick={() => setCoverage(key)}
                    >
                        {label}
                        <span className='vfx-chip-count'>{loading ? '–' : coverageCounts[key]}</span>
                    </button>
                ))}
            </div>

            <div className='ws-layout'>
                {isPhone ? (
                    <div>{loading ? <MotionCard loading skeleton='list' skeletonRows={6}>{null}</MotionCard> : list}</div>
                ) : (
                    <MotionCard loading={loading} skeleton='list' skeletonRows={6}>{list}</MotionCard>
                )}
                {!isPhone && (
                    <div className='ws-detail-sticky'>
                        {selected ? detailPanel(selected) : (
                            <MotionCard loading={loading} skeleton='text' skeletonRows={8}>
                                <Empty className='ws-detail-empty' description='Select an SME to see their interventions' />
                            </MotionCard>
                        )}
                    </div>
                )}
            </div>

            {isPhone && (
                <Drawer
                    className='ws-drawer'
                    open={!!selected}
                    onClose={() => setSelectedId(null)}
                    placement='right'
                    width='100%'
                    title={null}
                    closable={false}
                >
                    {selected && detailPanel(selected, () => setSelectedId(null))}
                </Drawer>
            )}

            <MovViewerModal mov={viewingMov} activeProgramId={activeProgramId} onClose={() => setViewingMov(null)} />
        </div>
    )
}

export default VerifiedInterventions
