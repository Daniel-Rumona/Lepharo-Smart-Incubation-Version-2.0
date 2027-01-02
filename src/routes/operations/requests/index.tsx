// Intervention requests: SMEs ask a department for an intervention; the
// department accepts it into the SME's developmental plan or rejects it.
// Same two-panel workspace as the rest of the app: KPI tiles, status chips,
// a sortable list and the selected request beside it (a drawer on phones).
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, DatePicker, Drawer, Empty, Input, Pagination, Popconfirm, Tag, message } from 'antd'
import { Helmet } from 'react-helmet'
import {
  ArrowLeftOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  ClockCircleOutlined,
  CloseOutlined,
  FieldTimeOutlined,
  HourglassOutlined,
  PercentageOutlined,
  RollbackOutlined,
  SearchOutlined,
  SortAscendingOutlined
} from '@ant-design/icons'
import dayjs, { type Dayjs } from 'dayjs'
import { motion, useReducedMotion } from 'framer-motion'
import { collection, doc, documentId, getDocs, query, updateDoc, where } from 'firebase/firestore'
import { db } from '@/firebase'
import { useFullIdentity } from '@/hooks/useFullIdentity'
import { useIsMobile } from '@/hooks/useIsMobile'
import { useActiveProgramId } from '@/lib/useActiveProgramId'
import { useDepartmentRoles } from '@/services/departmentRoles'
import { DashboardFilterBar, MotionCard } from '@/components/dashboards/metrics/Header'
import { MetricsGrid, type DashboardMetric } from '@/components/dashboards/metrics/MetricsGrid'
import { EntityAvatar, SortSelect, type SortOption } from '@/components/workspace'
import { chunkArray } from '@/routes/shared/incubatees/participantsData'
import './requests.css'

type Status = 'pending' | 'accepted' | 'rejected'
type StatusFilter = Status | 'all'
type Sort = 'waiting' | 'newest' | 'sme' | 'intervention'

type InterventionRequest = {
  id: string
  participantId: string
  programId?: string
  interventionId?: string
  departmentId?: string
  interventionTitle: string
  reason?: string
  status: Status
  rejectionReason?: string
  smeName: string
  createdAt: Dayjs | null
  decidedAt: Dayjs | null
  decidedByName?: string
}

const STATUS_META: Record<Status, { label: string; color: string; dot: string }> = {
  pending: { label: 'Pending', color: 'gold', dot: '#fa8c16' },
  accepted: { label: 'Accepted', color: 'green', dot: '#52c41a' },
  rejected: { label: 'Rejected', color: 'red', dot: '#ff4d4f' }
}

const SORT_OPTIONS: SortOption<Sort>[] = [
  { value: 'waiting', label: 'Waiting longest', icon: <HourglassOutlined /> },
  { value: 'newest', label: 'Newest first', icon: <ClockCircleOutlined /> },
  { value: 'sme', label: 'SME A–Z', icon: <SortAscendingOutlined /> },
  { value: 'intervention', label: 'Intervention A–Z', icon: <SortAscendingOutlined /> }
]

const PAGE_SIZE = 10
const STALE_DAYS = 7

const toDay = (value: any): Dayjs | null => {
  if (!value) return null
  const raw = typeof value?.toDate === 'function' ? value.toDate() : value?.seconds ? new Date(value.seconds * 1000) : value
  const parsed = dayjs(raw)
  return parsed.isValid() ? parsed : null
}

const normaliseStatus = (value: unknown): Status => {
  const status = String(value || '').toLowerCase()
  if (status === 'accepted' || status === 'rejected') return status
  return 'pending'
}

const daysWaiting = (request: InterventionRequest) =>
  request.createdAt ? Math.max(0, dayjs().diff(request.createdAt, 'day')) : 0

const formatDate = (value: Dayjs | null) => (value ? value.format('D MMM YYYY') : '—')

const InterventionsRequests: React.FC = () => {
  const { user } = useFullIdentity()
  const { activeProgramId } = useActiveProgramId()
  const { nameOf } = useDepartmentRoles()
  const isMobile = useIsMobile()
  const reduceMotion = useReducedMotion()
  const departmentId = String((user as any)?.departmentId || '').trim()
  const actorName = String((user as any)?.name || (user as any)?.email || '').trim()

  const [requests, setRequests] = useState<InterventionRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending')
  const [search, setSearch] = useState('')
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null)
  const [sort, setSort] = useState<Sort>('waiting')
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const [rejectionReason, setRejectionReason] = useState('')

  const load = useCallback(async () => {
    if (!departmentId) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const snap = await getDocs(query(collection(db, 'interventionRequests'), where('departmentId', '==', departmentId)))
      const raw = snap.docs.map(d => ({ id: d.id, ...(d.data() as any) }))
      // Names for the SMEs in view only, 30 per query, not every participant.
      const names = new Map<string, string>()
      const ids = Array.from(new Set(raw.map(r => String(r.participantId || '')).filter(Boolean)))
      for (const chunk of chunkArray(ids, 30)) {
        const people = await getDocs(query(collection(db, 'participants'), where(documentId(), 'in', chunk)))
        people.docs.forEach(p => {
          const data = p.data() as any
          names.set(p.id, data.beneficiaryName || data.businessName || data.companyName || '')
        })
      }
      setRequests(raw.map(r => ({
        id: r.id,
        participantId: String(r.participantId || ''),
        programId: r.programId || undefined,
        interventionId: r.interventionId || undefined,
        departmentId: r.departmentId || undefined,
        interventionTitle: r.interventionTitle || 'Untitled intervention',
        reason: r.reason || '',
        status: normaliseStatus(r.status),
        rejectionReason: r.rejectionReason || '',
        smeName: names.get(String(r.participantId)) || r.companyName || 'Unknown SME',
        createdAt: toDay(r.createdAt),
        decidedAt: toDay(r.decidedAt),
        decidedByName: r.decidedByName || undefined
      })))
    } catch (error) {
      console.error('Failed to load intervention requests', error)
      message.error('Could not load intervention requests.')
    } finally {
      setLoading(false)
    }
  }, [departmentId])

  useEffect(() => { void load() }, [load])

  // The selected programme's requests; ones that name no programme always show.
  const inProgramme = useMemo(
    () => requests.filter(r => !activeProgramId || !r.programId || r.programId === activeProgramId),
    [requests, activeProgramId]
  )

  const counts = useMemo(() => ({
    all: inProgramme.length,
    pending: inProgramme.filter(r => r.status === 'pending').length,
    accepted: inProgramme.filter(r => r.status === 'accepted').length,
    rejected: inProgramme.filter(r => r.status === 'rejected').length
  }), [inProgramme])

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase()
    const sorters: Record<Sort, (a: InterventionRequest, b: InterventionRequest) => number> = {
      waiting: (a, b) =>
        Number(b.status === 'pending') - Number(a.status === 'pending') ||
        (a.createdAt?.valueOf() ?? 0) - (b.createdAt?.valueOf() ?? 0),
      newest: (a, b) => (b.createdAt?.valueOf() ?? 0) - (a.createdAt?.valueOf() ?? 0),
      sme: (a, b) => a.smeName.localeCompare(b.smeName),
      intervention: (a, b) => a.interventionTitle.localeCompare(b.interventionTitle)
    }
    return inProgramme
      .filter(r => statusFilter === 'all' || r.status === statusFilter)
      .filter(r => !term || [r.smeName, r.interventionTitle, r.reason].some(v => String(v || '').toLowerCase().includes(term)))
      .filter(r => !range || (!!r.createdAt && !r.createdAt.isBefore(range[0].startOf('day')) && !r.createdAt.isAfter(range[1].endOf('day'))))
      .sort(sorters[sort])
  }, [inProgramme, statusFilter, search, range, sort])

  useEffect(() => setPage(1), [statusFilter, search, range, sort])

  // Desktop keeps a request open; the first one in view when the current one leaves.
  useEffect(() => {
    if (isMobile || loading) return
    if (!selectedId || !visible.some(r => r.id === selectedId)) setSelectedId(visible[0]?.id || null)
  }, [visible, selectedId, isMobile, loading])

  const selected = requests.find(r => r.id === selectedId) || null
  useEffect(() => { setRejecting(false); setRejectionReason('') }, [selectedId])

  // --- KPIs: how well requests are handled, not how many there are -----------
  const decided = inProgramme.filter(r => r.status !== 'pending')
  const timed = decided.filter(r => r.decidedAt && r.createdAt)
  const avgDecision = timed.length
    ? timed.reduce((sum, r) => sum + Math.max(0, r.decidedAt!.diff(r.createdAt!, 'hour') / 24), 0) / timed.length
    : null
  const pending = inProgramme.filter(r => r.status === 'pending')
  const oldestWaiting = pending.length ? Math.max(...pending.map(daysWaiting)) : 0
  const stale = pending.filter(r => daysWaiting(r) > STALE_DAYS).length
  const metrics: DashboardMetric[] = [
    { key: 'oldest', icon: <HourglassOutlined />, tone: oldestWaiting > STALE_DAYS ? 'danger' : 'warning', title: 'Oldest waiting', mobileTitle: 'Oldest waiting', value: pending.length ? `${oldestWaiting} day${oldestWaiting === 1 ? '' : 's'}` : '—', subtitle: pending.length ? `${pending.length} awaiting a decision` : 'Nothing waiting', important: true, loading },
    { key: 'rate', icon: <PercentageOutlined />, tone: 'success', title: 'Acceptance rate', mobileTitle: 'Accepted', value: decided.length ? `${Math.round((counts.accepted / decided.length) * 100)}%` : '—', subtitle: `${counts.accepted} of ${decided.length} decided`, important: true, loading },
    { key: 'speed', icon: <FieldTimeOutlined />, tone: 'info', title: 'Average decision time', value: avgDecision == null ? '—' : `${avgDecision < 10 ? avgDecision.toFixed(1) : Math.round(avgDecision)} days`, subtitle: timed.length ? 'Requested to decided' : 'Recorded from now on', loading },
    { key: 'stale', icon: <ClockCircleOutlined />, tone: stale ? 'danger' : 'neutral', title: `Waiting over ${STALE_DAYS} days`, value: stale, subtitle: 'Pending requests', loading }
  ]

  // --- Decisions --------------------------------------------------------------
  const decisionStamp = () => ({ decidedAt: new Date(), decidedByName: actorName || null })

  const accept = async (request: InterventionRequest) => {
    setBusy(`accept:${request.id}`)
    try {
      const snap = await getDocs(query(collection(db, 'applications'), where('participantId', '==', request.participantId)))
      if (snap.empty) {
        message.error('No application was found for this SME.')
        return
      }
      const appDoc = request.programId ? snap.docs.find(d => d.data()?.programId === request.programId) || snap.docs[0] : snap.docs[0]
      const reqDepartment = String(request.departmentId || '')
      if (!reqDepartment) {
        message.error('This request has no department, so it was not accepted.')
        return
      }
      const existing: any[] = (appDoc.data() as any).interventions?.required || []
      const item = { id: request.interventionId || request.id, requestId: request.id, title: request.interventionTitle, departmentId: reqDepartment }
      const index = existing.findIndex(i => i.requestId === request.id || i.id === item.id)
      const required = [...existing]
      if (index >= 0) required[index] = { ...required[index], ...item }
      else required.push(item)
      await updateDoc(doc(db, 'applications', appDoc.id), { 'interventions.required': required })
      await updateDoc(doc(db, 'interventionRequests', request.id), {
        status: 'accepted', rejectionReason: '', departmentId: reqDepartment, applicationId: appDoc.id, ...decisionStamp()
      })
      message.success('Accepted and added to the developmental plan.')
      await load()
    } catch (error) {
      console.error('Failed to accept intervention request', error)
      message.error('Could not accept the request.')
    } finally {
      setBusy(null)
    }
  }

  const reject = async (request: InterventionRequest) => {
    const reason = rejectionReason.trim()
    if (!reason) {
      message.warning('Give the SME a reason for the rejection.')
      return
    }
    setBusy(`reject:${request.id}`)
    try {
      await updateDoc(doc(db, 'interventionRequests', request.id), { status: 'rejected', rejectionReason: reason, ...decisionStamp() })
      message.success('Request rejected.')
      setRejecting(false)
      setRejectionReason('')
      await load()
    } catch (error) {
      console.error('Failed to reject intervention request', error)
      message.error('Could not reject the request.')
    } finally {
      setBusy(null)
    }
  }

  const revert = async (request: InterventionRequest) => {
    setBusy(`revert:${request.id}`)
    try {
      await updateDoc(doc(db, 'interventionRequests', request.id), { status: 'pending', rejectionReason: '', decidedAt: null, decidedByName: null })
      message.success('Moved back to pending.')
      await load()
    } catch (error) {
      console.error('Failed to revert intervention request', error)
      message.error('Could not move the request back to pending.')
    } finally {
      setBusy(null)
    }
  }

  const select = (request: InterventionRequest) => {
    setSelectedId(request.id)
    if (isMobile) setDrawerOpen(true)
  }

  const rise = (delay: number) =>
    reduceMotion ? {} : { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.3, ease: 'easeOut' as const, delay } }

  // --- Pieces -----------------------------------------------------------------
  const waitingBadge = (request: InterventionRequest) => {
    if (request.status !== 'pending') return <span className='rqx-when'>{formatDate(request.decidedAt || request.createdAt)}</span>
    const days = daysWaiting(request)
    return <span className={`rqx-when${days > STALE_DAYS ? ' is-stale' : ''}`}>{days === 0 ? 'Today' : `${days} day${days === 1 ? '' : 's'}`}</span>
  }

  const chips = (
    <div className='rqx-chips' role='group' aria-label='Filter by status'>
      {(['pending', 'accepted', 'rejected', 'all'] as StatusFilter[]).map(key => (
        <button
          key={key}
          type='button'
          className={`rqx-chip${statusFilter === key ? ' is-active' : ''}`}
          aria-pressed={statusFilter === key}
          onClick={() => setStatusFilter(key)}
        >
          {key !== 'all' && <span className='rqx-chip-dot' style={{ background: STATUS_META[key].dot }} aria-hidden='true' />}
          {key === 'all' ? 'All' : STATUS_META[key].label}
          <span className='rqx-chip-count'>{loading ? '–' : counts[key]}</span>
        </button>
      ))}
    </div>
  )

  const pageItems = visible.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const list = (
    <div className='rqx-list'>
      <SortSelect value={sort} options={SORT_OPTIONS} onChange={setSort} label='Sort requests' />
      {visible.length === 0 ? (
        <Empty className='ws-list-empty' description={statusFilter === 'pending' && !search && !range ? 'No requests waiting for a decision' : 'No requests match these filters'} />
      ) : (
        <>
          <div className='ws-rows' role='listbox' aria-label='Intervention requests'>
            {pageItems.map(request => (
              <button
                key={request.id}
                type='button'
                role='option'
                aria-selected={request.id === selectedId}
                className={`ws-row rqx-row${!isMobile && request.id === selectedId ? ' is-selected' : ''}`}
                onClick={() => select(request)}
              >
                <EntityAvatar name={request.smeName} size={38} sme={{ participantId: request.participantId }} />
                <span className='ws-row-main'>
                  <span className='ws-row-name'>{request.interventionTitle}</span>
                  <span className='ws-row-meta'>{request.smeName}</span>
                </span>
                <span className='ws-row-side'>
                  <Tag color={STATUS_META[request.status].color}>{STATUS_META[request.status].label}</Tag>
                  {waitingBadge(request)}
                </span>
              </button>
            ))}
          </div>
          {visible.length > PAGE_SIZE && (
            <div className='ws-pagination'>
              <Pagination size='small' simple={isMobile} current={page} pageSize={PAGE_SIZE} total={visible.length} onChange={setPage} showSizeChanger={false} />
            </div>
          )}
        </>
      )}
    </div>
  )

  const detail = (request: InterventionRequest, onBack?: () => void) => {
    const meta = STATUS_META[request.status]
    const isPending = request.status === 'pending'
    return (
      <div className={onBack ? 'ws-detail ws-phone-detail' : 'ws-detail'}>
        <MotionCard>
          {onBack && (
            <div className='ws-sheet-bar'>
              <button type='button' className='ws-sheet-back' onClick={onBack} aria-label='Back to requests'>
                <ArrowLeftOutlined />
              </button>
              <span className='ws-sheet-bar-title'>Request</span>
            </div>
          )}
          <motion.header key={`head-${request.id}`} className='ws-detail-head' {...rise(0)}>
            <EntityAvatar name={request.smeName} size={52} sme={{ participantId: request.participantId }} />
            <div className='ws-detail-identity'>
              <h2 className='ws-detail-name'>{request.interventionTitle}</h2>
              <div className='ws-detail-sub'>{request.smeName} · requested {formatDate(request.createdAt)}</div>
              <div className='ws-detail-tags'>
                <Tag color={meta.color}>{meta.label}</Tag>
                {request.departmentId && <Tag>{nameOf(request.departmentId, 'Department')}</Tag>}
                {isPending && daysWaiting(request) > STALE_DAYS && <Tag color='red'>Waiting {daysWaiting(request)} days</Tag>}
              </div>
            </div>
            <div className='ws-detail-actions'>
              {isPending ? (
                <>
                  <Button danger icon={<CloseOutlined />} disabled={!!busy} onClick={() => setRejecting(true)}>Reject</Button>
                  <Popconfirm
                    title='Accept this request?'
                    description="It's added to the SME's developmental plan for your department."
                    okText='Accept'
                    onConfirm={() => accept(request)}
                  >
                    <Button type='primary' icon={<CheckOutlined />} loading={busy === `accept:${request.id}`} disabled={!!busy && busy !== `accept:${request.id}`}>Accept</Button>
                  </Popconfirm>
                </>
              ) : (
                <Popconfirm title='Move this request back to pending?' okText='Move back' onConfirm={() => revert(request)}>
                  <Button icon={<RollbackOutlined />} loading={busy === `revert:${request.id}`} disabled={!!busy}>Back to pending</Button>
                </Popconfirm>
              )}
            </div>
          </motion.header>

          <motion.div key={`body-${request.id}`} className='ws-detail-body rqx-body' {...rise(0.06)}>
            {rejecting && isPending && (
              <section className='rqx-reject'>
                <h4 className='ws-section-title'>Reason for rejecting</h4>
                <Input.TextArea
                  autoFocus
                  rows={3}
                  maxLength={1000}
                  showCount
                  placeholder='The SME sees this reason.'
                  value={rejectionReason}
                  onChange={e => setRejectionReason(e.target.value)}
                />
                <div className='rqx-reject-actions'>
                  <Button onClick={() => { setRejecting(false); setRejectionReason('') }} disabled={busy === `reject:${request.id}`}>Cancel</Button>
                  <Button danger type='primary' loading={busy === `reject:${request.id}`} onClick={() => reject(request)}>Reject request</Button>
                </div>
              </section>
            )}

            <section>
              <h4 className='ws-section-title'>SME's motivation</h4>
              <p className={`rqx-text${request.reason ? '' : ' is-empty'}`}>{request.reason || 'No motivation was given.'}</p>
            </section>

            {request.status === 'rejected' && (
              <section>
                <h4 className='ws-section-title'>Rejection reason</h4>
                <p className='rqx-text'>{request.rejectionReason || '—'}</p>
              </section>
            )}

            <section>
              <h4 className='ws-section-title'>Request</h4>
              <dl className='ws-facts'>
                <div><dt>SME</dt><dd>{request.smeName}</dd></div>
                <div><dt>Requested</dt><dd>{formatDate(request.createdAt)}</dd></div>
                <div><dt>Status</dt><dd>{meta.label}</dd></div>
                <div><dt>{request.status === 'pending' ? 'Waiting' : 'Decided'}</dt><dd>{request.status === 'pending' ? `${daysWaiting(request)} days` : [formatDate(request.decidedAt), request.decidedByName].filter(v => v && v !== '—').join(' · ') || '—'}</dd></div>
              </dl>
            </section>
          </motion.div>
        </MotionCard>
      </div>
    )
  }

  return (
    <div className='ws-page rqx-page'>
      <Helmet>
        <title>Intervention Requests</title>
      </Helmet>

      <motion.div {...rise(0)} style={{ marginBottom: 12 }}>
        <MetricsGrid gutter={[12, 12]} metrics={metrics} />
      </motion.div>

      <motion.div {...rise(0.08)}>
        <DashboardFilterBar>
          <div className='ws-toolbar'>
            <Input
              className='ws-toolbar-search'
              placeholder='Search SME, intervention or motivation'
              prefix={<SearchOutlined />}
              value={search}
              onChange={e => setSearch(e.target.value)}
              allowClear
              aria-label='Search requests'
            />
            <DatePicker.RangePicker
              className='ws-toolbar-period'
              value={range}
              onChange={dates => setRange(dates && dates[0] && dates[1] ? [dates[0], dates[1]] : null)}
              allowClear
              placeholder={['Requested from', 'to']}
              inputReadOnly={isMobile}
            />
          </div>
        </DashboardFilterBar>
      </motion.div>

      {chips}

      <div className='ws-layout'>
        {isMobile ? (
          <div>{loading ? <MotionCard loading skeleton='list' skeletonRows={6}>{null}</MotionCard> : list}</div>
        ) : (
          <MotionCard loading={loading} skeleton='list' skeletonRows={6}>{list}</MotionCard>
        )}

        {!isMobile && (
          <div className='ws-detail-sticky'>
            {selected ? detail(selected) : (
              <MotionCard loading={loading} skeleton='text' skeletonRows={8}>
                <Empty className='ws-detail-empty' description={requests.length ? 'Select a request to see its details' : 'No intervention requests yet'} />
              </MotionCard>
            )}
          </div>
        )}
      </div>

      {isMobile && (
        <Drawer
          className='ws-drawer'
          open={drawerOpen && !!selected}
          onClose={() => setDrawerOpen(false)}
          placement='right'
          width='100%'
          title={null}
          closable={false}
        >
          {selected && detail(selected, () => setDrawerOpen(false))}
        </Drawer>
      )}
    </div>
  )
}

export default InterventionsRequests
