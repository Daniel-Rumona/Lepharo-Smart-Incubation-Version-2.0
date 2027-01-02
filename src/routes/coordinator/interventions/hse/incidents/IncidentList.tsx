import React, { useEffect, useState } from 'react'
import { Empty, Pagination, Tag } from 'antd'
import { ExclamationCircleOutlined, SortAscendingOutlined, WarningOutlined } from '@ant-design/icons'
import { motion, useReducedMotion } from 'framer-motion'
import { EntityAvatar, SortSelect, type SortOption } from '@/components/workspace'
import { MotionCard } from '@/components/dashboards/metrics/Header'
import { STATUS_META, breakdownText, type IncidentSort, type IncidentView } from './incidentWorkspace'
import './incidents.css'

const PAGE_SIZE = 12

const SORT_OPTIONS: SortOption<IncidentSort>[] = [
    { value: 'incidents', label: 'Most serious', icon: <WarningOutlined /> },
    { value: 'missing', label: 'Not reported first', icon: <ExclamationCircleOutlined /> },
    { value: 'name', label: 'Name A–Z', icon: <SortAscendingOutlined /> }
]

type Props = {
    views: IncidentView[]
    loading: boolean
    selectedId: string | null
    onSelect: (view: IncidentView) => void
    sort: IncidentSort
    onSortChange: (sort: IncidentSort) => void
    /** Changes whenever the filters do, so the list returns to page 1. */
    resetKey: string
    emptyText: string
}

export const IncidentList: React.FC<Props> = ({ views, loading, selectedId, onSelect, sort, onSortChange, resetKey, emptyText }) => {
    const [page, setPage] = useState(1)
    const reduceMotion = useReducedMotion()

    useEffect(() => setPage(1), [resetKey, sort])
    // Keep the selected SME's page in view when it changes from outside.
    useEffect(() => {
        const index = views.findIndex(v => v.sme.id === selectedId)
        if (index >= 0) setPage(Math.floor(index / PAGE_SIZE) + 1)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedId])

    const pageItems = views.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

    return (
        <div data-guide='incident-list'>
        <MotionCard loading={loading} skeleton='list' skeletonRows={6}>
            <SortSelect value={sort} options={SORT_OPTIONS} onChange={onSortChange} label='Sort SMEs' />
            {views.length === 0 ? (
                <Empty className='ws-list-empty' description={emptyText} />
            ) : (
                <>
                    <div key={`${page}|${resetKey}|${sort}`} className='ws-rows' role='listbox' aria-label='SMEs'>
                        {pageItems.map((view, index) => {
                            const selected = view.sme.id === selectedId
                            const meta = STATUS_META[view.status]
                            const breakdown = breakdownText(view.counts)
                            return (
                                <motion.button
                                    key={view.sme.id}
                                    data-guide={index === 0 ? 'incident-view-action' : undefined}
                                    initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    transition={{ duration: 0.24, ease: 'easeOut', delay: Math.min(index * 0.035, 0.3) }}
                                    type='button'
                                    role='option'
                                    aria-selected={selected}
                                    className={`ws-row${selected ? ' is-selected' : ''}`}
                                    onClick={() => onSelect(view)}
                                >
                                    <EntityAvatar name={view.sme.smmeName} size={36} sme={{ participantId: view.sme.participantId }} />
                                    <div className='ws-row-main'>
                                        <div className='ws-row-name'>{view.sme.smmeName}</div>
                                        <div className='ws-row-meta'>{breakdown || view.riskSector}</div>
                                    </div>
                                    <div className='ws-row-side'>
                                        <Tag color={meta.color} bordered={false}>
                                            {view.status === 'incidents' ? `${view.total} incident${view.total === 1 ? '' : 's'}` : meta.label}
                                        </Tag>
                                        {view.expected > 1 && (
                                            <span className='inc-reported' title={`${view.reported} of ${view.expected} months reported`}>
                                                {view.reported}/{view.expected} mo
                                            </span>
                                        )}
                                    </div>
                                </motion.button>
                            )
                        })}
                    </div>
                    {views.length > PAGE_SIZE && (
                        <div className='ws-pagination'>
                            <Pagination size='small' current={page} pageSize={PAGE_SIZE} total={views.length} onChange={setPage} showSizeChanger={false} showLessItems />
                        </div>
                    )}
                </>
            )}
        </MotionCard>
        </div>
    )
}
