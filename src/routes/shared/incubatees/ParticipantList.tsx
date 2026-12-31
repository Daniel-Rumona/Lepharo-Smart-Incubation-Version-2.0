
import React, { useEffect, useState } from 'react'
import { Empty, Pagination, Skeleton, Tag } from 'antd'
import {
    ClockCircleOutlined,
    DollarCircleOutlined,
    SortAscendingOutlined,
    TeamOutlined
} from '@ant-design/icons'
import { motion, useReducedMotion } from 'framer-motion'
import { MotionCard } from '@/components/dashboards/metrics/Header'
import { EntityAvatar, SortSelect, type SortOption } from '@/components/workspace'
import type { SmeRow } from './participantsData'
import { smeStatusColor } from './SmeStatusPanel'

export type ParticipantSort = 'name' | 'revenue' | 'employees' | 'newest'

export const PARTICIPANT_SORT_OPTIONS: SortOption<ParticipantSort>[] = [
    { value: 'name', label: 'Company A–Z', icon: <SortAscendingOutlined /> },
    { value: 'revenue', label: 'Highest revenue', icon: <DollarCircleOutlined /> },
    { value: 'employees', label: 'Most employees', icon: <TeamOutlined /> },
    { value: 'newest', label: 'Newest onboarded', icon: <ClockCircleOutlined /> }
]

const PAGE_SIZE = 10

type Props = {
    rows: SmeRow[]
    loading: boolean
    selectedId?: string | null
    onSelect: (row: SmeRow) => void
    sort: ParticipantSort
    onSortChange: (sort: ParticipantSort) => void
    /** Changes whenever the filters do, so the list returns to page 1. */
    resetKey: string
    /** Phones: the rows sit straight on the page instead of inside a card. */
    flat?: boolean
}

export const ParticipantList: React.FC<Props> = ({
    rows,
    loading,
    selectedId,
    onSelect,
    sort,
    onSortChange,
    resetKey,
    flat = false
}) => {
    const [page, setPage] = useState(1)
    const reduceMotion = useReducedMotion()

    useEffect(() => setPage(1), [resetKey, sort])

    // Keep the selected SME's page in view when it changes from outside.
    useEffect(() => {
        if (!selectedId) return

        const index = rows.findIndex(r => r.appId === selectedId)

        if (index >= 0) {
            setPage(Math.floor(index / PAGE_SIZE) + 1)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedId])

    const currentPage = Math.min(page, Math.max(1, Math.ceil(rows.length / PAGE_SIZE)))
    const pageItems = rows.slice(
        (currentPage - 1) * PAGE_SIZE,
        currentPage * PAGE_SIZE
    )

    const content = (
        <>
                <SortSelect
                    value={sort}
                    options={PARTICIPANT_SORT_OPTIONS}
                    onChange={onSortChange}
                    label='Sort SMEs'
                />

                {rows.length === 0 ? (
                    <Empty
                        className='ws-list-empty'
                        description='No SMEs match these filters'
                    />
                ) : (
                    <>
                        <div
                            key={`${page}|${resetKey}|${sort}`}
                            className='ws-rows'
                            role='listbox'
                            aria-label='SMEs'
                        >
                            {pageItems.map((row, index) => {
                                const selected = row.appId === selectedId

                                const meta = [
                                    row.registrationNumber || row.smmeNo,
                                    row.province || row.town
                                ]
                                    .filter(Boolean)
                                    .join(' · ')

                                return (
                                    <motion.button
                                        key={row.appId}
                                        data-guide='sme-list-card'
                                        initial={
                                            reduceMotion
                                                ? false
                                                : { opacity: 0, y: 8 }
                                        }
                                        animate={{ opacity: 1, y: 0 }}
                                        transition={{
                                            duration: 0.24,
                                            ease: 'easeOut',
                                            delay: Math.min(index * 0.035, 0.3)
                                        }}
                                        type='button'
                                        role='option'
                                        aria-selected={selected}
                                        className={`ws-row${selected ? ' is-selected' : ''}`}
                                        onClick={() => onSelect(row)}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'flex-start',
                                            gap: 10,
                                            width: '100%'
                                        }}
                                    >
                                        <EntityAvatar
                                            name={row.companyName}
                                            photo={row.photoUrl}
                                            size={36}
                                        />

                                        <div
                                            className='ws-row-main'
                                            style={{
                                                flex: 1,
                                                minWidth: 0,
                                                display: 'flex',
                                                flexDirection: 'column',
                                                alignItems: 'flex-start',
                                                gap: 4
                                            }}
                                        >
                                            {/* SME identity */}
                                            <div
                                                className='ws-row-name'
                                                style={{
                                                    width: '100%',
                                                    textAlign: 'left'
                                                }}
                                            >
                                                {row.companyName}
                                            </div>

                                            <div
                                                className='ws-row-meta'
                                                style={{
                                                    width: '100%',
                                                    textAlign: 'left'
                                                }}
                                            >
                                                {meta || row.sector || '—'}
                                            </div>

                                            {/* Status, group and employees below identity */}
                                            <div
                                                className='ptx-row-badges'
                                                style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'flex-start',
                                                    flexWrap: 'wrap',
                                                    gap: 6,
                                                    width: '100%',
                                                    marginTop: 5,
                                                    textAlign: 'left'
                                                }}
                                            >
                                                <Tag
                                                    color={smeStatusColor(row.incubationStatus)}
                                                    style={{ marginInlineEnd: 0 }}
                                                >
                                                    {row.incubationStatus || 'Active'}
                                                </Tag>

                                                {row.group && (
                                                    <Tag
                                                        bordered={false}
                                                        className='ptx-group-tag'
                                                        style={{ marginInlineEnd: 0 }}
                                                    >
                                                        Group {row.group}
                                                    </Tag>
                                                )}

                                                <span
                                                    className='ptx-row-staff'
                                                    title='Current employees'
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: 5,
                                                        whiteSpace: 'nowrap'
                                                    }}
                                                >
                                                    <TeamOutlined aria-hidden='true' />
                                                    {row.metrics.currentEmployees || 0}
                                                </span>

                                                {row.exitQualified && (
                                                    <Tag
                                                        color='red'
                                                        style={{ marginInlineEnd: 0 }}
                                                    >
                                                        Exit review due
                                                    </Tag>
                                                )}

                                                {(row.serviceFreeze?.allServices || (row.serviceFreeze?.departmentIds?.length || 0) > 0) && (
                                                    <Tag color='volcano' style={{ marginInlineEnd: 0 }}>
                                                        {row.serviceFreeze?.allServices ? 'All services frozen' : `Frozen · ${row.serviceFreeze?.departmentIds?.length}`}
                                                    </Tag>
                                                )}

                                                {row.departmentEngagement?.neglectFlag && (
                                                    <Tag color='orange' style={{ marginInlineEnd: 0 }}>
                                                        Neglecting a department
                                                    </Tag>
                                                )}
                                            </div>
                                        </div>
                                    </motion.button>
                                )
                            })}
                        </div>

                        {rows.length > PAGE_SIZE && (
                            <div className='ws-pagination'>
                                <Pagination
                                    size='small'
                                    current={currentPage}
                                    pageSize={PAGE_SIZE}
                                    total={rows.length}
                                    onChange={setPage}
                                    showSizeChanger={false}
                                    showLessItems
                                />
                            </div>
                        )}
                    </>
                )}
        </>
    )

    if (flat) {
        return (
            <div data-guide='sme-overview-list' className='ptx-list-flat'>
                {loading ? <Skeleton active avatar paragraph={{ rows: 6 }} /> : content}
            </div>
        )
    }

    return (
        <div data-guide='sme-overview-list'>
            <MotionCard loading={loading} skeleton='list' skeletonRows={6}>
                {content}
            </MotionCard>
        </div>
    )
}
