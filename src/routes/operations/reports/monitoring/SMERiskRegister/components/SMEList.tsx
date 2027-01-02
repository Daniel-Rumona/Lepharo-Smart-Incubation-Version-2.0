import { useEffect, useRef } from 'react'
import '../riskRegister.css'
import { Button, Empty } from 'antd'
import {
    ArrowDownOutlined,
    ArrowUpOutlined,
    ClockCircleOutlined,
    DeploymentUnitOutlined,
    PieChartOutlined,
    SortAscendingOutlined,
    ThunderboltOutlined
} from '@ant-design/icons'
import dayjs from 'dayjs'
import { useNavigate } from 'react-router-dom'

import { EntityAvatar, SortSelect, type SortOption } from '@/components/workspace'
import { SAMPLE_TWIN_ID } from '@/services/digitalTwinService'
import {
    isOverdueForService,
    RISK_LEVEL_COLORS,
    RISK_LEVEL_TINTS,
    riskMovement,
    serviceGapText,
    type RiskMovement
} from '../riskEngine'
import type { SMERow } from '../types'

export type ListMode = 'attention' | 'all'
export type ListSort = 'risk' | 'last_service' | 'coverage' | 'name'

export const SORT_OPTIONS: SortOption<ListSort>[] = [
    { value: 'risk', label: 'Most urgent', icon: <ThunderboltOutlined /> },
    { value: 'last_service', label: 'Longest without service', icon: <ClockCircleOutlined /> },
    { value: 'coverage', label: 'Lowest coverage', icon: <PieChartOutlined /> },
    { value: 'name', label: 'Name A–Z', icon: <SortAscendingOutlined /> }
]

// Escalated first, then rising, then new, then the rest; higher scores first within each.
const MOVEMENT_ORDER: Record<RiskMovement['kind'], number> = {
    escalated: 0,
    up: 1,
    new: 2,
    same: 3,
    down: 4
}

const coverageOf = (row: SMERow) =>
    row.expectedDepartmentsCount
        ? row.servicedDepartmentsCount / row.expectedDepartmentsCount
        : 1

export const isAttentionRow = (row: SMERow) =>
    row.riskLevel === 'High' || row.riskLevel === 'Critical'

/** The rows the list shows, in the order it shows them. Most urgent: escalated, then rising, then the highest score. */
export function orderRows(rows: SMERow[], mode: ListMode, sort: ListSort): SMERow[] {
    const today = dayjs()
    const inMode = mode === 'attention' ? rows.filter(isAttentionRow) : [...rows]

    if (sort === 'risk') {
        return inMode
            .map(row => ({ row, kind: riskMovement(row, today).kind }))
            .sort(
                (a, b) =>
                    MOVEMENT_ORDER[a.kind] - MOVEMENT_ORDER[b.kind] ||
                    b.row.riskScore - a.row.riskScore
            )
            .map(item => item.row)
    }
    if (sort === 'name') return inMode.sort((a, b) => a.smeName.localeCompare(b.smeName))
    if (sort === 'coverage') {
        return inMode.sort((a, b) => coverageOf(a) - coverageOf(b) || b.riskScore - a.riskScore)
    }
    // Longest without service: never serviced first, then the longest gap.
    const gap = (row: SMERow) =>
        row.lastInterventionDate ? row.daysSinceLastService ?? 0 : Number.POSITIVE_INFINITY
    return inMode.sort((a, b) => gap(b) - gap(a) || b.riskScore - a.riskScore)
}

export const getAttentionSummary = (row: SMERow, isDepartmentScopedView: boolean) => {
    const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

    const pendingDepartmentReviews = row.expectedDepartments.filter(
        department => !department.deptConfirmed
    ).length
    const pendingSmmeConfirmations = row.expectedDepartments.filter(
        department => department.deptConfirmed && !department.smmeConfirmed
    ).length
    const readyWithoutService = row.expectedDepartments.filter(
        department =>
            department.deptConfirmed &&
            department.smmeConfirmed &&
            Number(department.servicedCount || 0) === 0
    ).length

    if (pendingDepartmentReviews > 0) {
        return isDepartmentScopedView
            ? 'Developmental Plan review pending'
            : `${plural(pendingDepartmentReviews, 'DP review')} pending`
    }
    if (pendingSmmeConfirmations > 0) {
        return `${plural(pendingSmmeConfirmations, 'SME confirmation')} pending`
    }
    if (readyWithoutService > 0) {
        return `${plural(readyWithoutService, 'department')} awaiting service`
    }
    if (row.smePendingAcceptanceCount > 0) {
        return `${plural(row.smePendingAcceptanceCount, 'intervention')} awaiting SME acceptance`
    }
    if (row.smePendingConfirmationCount > 0) {
        return `${plural(row.smePendingConfirmationCount, 'completion')} awaiting SME confirmation`
    }
    if (row.missingDepartmentsCount > 0) {
        return `${plural(row.missingDepartmentsCount, 'outstanding department action')}`
    }
    if (isOverdueForService(row)) return serviceGapText(row)
    return 'No immediate action required'
}

type Props = {
    rows: SMERow[]
    mode: ListMode
    onModeChange: (mode: ListMode) => void
    allCount: number
    sort: ListSort
    onSortChange: (sort: ListSort) => void
    selectedKey: string | null
    onSelect: (row: SMERow) => void
    isDepartmentScopedView: boolean
    height: number | string
}

/** The register's left panel: the SMEs in view as compact rows; arrow keys move the selection. */
export default function SMEList({
    rows,
    mode,
    onModeChange,
    allCount,
    sort,
    onSortChange,
    selectedKey,
    onSelect,
    isDepartmentScopedView,
    height
}: Props) {
    const navigate = useNavigate()
    const itemRefs = useRef(new Map<string, HTMLButtonElement>())

    useEffect(() => {
        if (!selectedKey) return
        itemRefs.current.get(selectedKey)?.scrollIntoView({ block: 'nearest' })
    }, [selectedKey])

    const move = (step: number) => {
        if (!rows.length) return
        const index = rows.findIndex(row => row.key === selectedKey)
        const next = rows[Math.min(rows.length - 1, Math.max(0, index + step))]
        if (next) {
            onSelect(next)
            itemRefs.current.get(next.key)?.focus()
        }
    }

    return (
        <div className="rr-list" style={{ height }}>
            <div className="rr-list-sort">
                <SortSelect value={sort} options={SORT_OPTIONS} onChange={onSortChange} label="Sort SMEs" />
            </div>

            <div
                role="listbox"
                aria-label="SMEs"
                className="rr-list-rows ws-rows"
                onKeyDown={event => {
                    if (event.key === 'ArrowDown') {
                        event.preventDefault()
                        move(1)
                    }
                    if (event.key === 'ArrowUp') {
                        event.preventDefault()
                        move(-1)
                    }
                }}
            >
                {!rows.length ? (
                    <Empty
                        style={{ padding: '40px 12px' }}
                        description={
                            mode === 'attention'
                                ? 'No High or Critical SMEs in this view'
                                : 'No SMEs found for this risk view'
                        }
                    >
                        {mode === 'attention' && allCount ? (
                            <Button onClick={() => onModeChange('all')}>Show all {allCount}</Button>
                        ) : !allCount ? (
                            <Button
                                icon={<DeploymentUnitOutlined />}
                                onClick={() => navigate(`/twin/${SAMPLE_TWIN_ID}`)}
                            >
                                Preview digital twin with sample data
                            </Button>
                        ) : null}
                    </Empty>
                ) : (
                    rows.map(row => {
                        const selected = row.key === selectedKey
                        const movement = riskMovement(row)
                        return (
                            <button
                                key={row.key}
                                ref={element => {
                                    if (element) itemRefs.current.set(row.key, element)
                                    else itemRefs.current.delete(row.key)
                                }}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                tabIndex={selected || (!selectedKey && row === rows[0]) ? 0 : -1}
                                onClick={() => onSelect(row)}
                                aria-label={`${row.smeName}, ${row.riskLevel} risk, score ${row.riskScore}`}
                                className={`ws-row rr-row${selected ? ' is-selected' : ''}`}
                            >
                                <EntityAvatar name={row.smeName} photo={row.photoUrl} size={36} />
                                <div className="ws-row-main">
                                    <div className="ws-row-name">{row.smeName}</div>
                                    <div className="ws-row-meta">
                                        {getAttentionSummary(row, isDepartmentScopedView)}
                                    </div>
                                </div>
                                <div className="rr-row-side">
                                    <span
                                        className="rr-score"
                                        title={`${row.riskLevel} risk`}
                                        style={{
                                            color: RISK_LEVEL_COLORS[row.riskLevel],
                                            background: RISK_LEVEL_TINTS[row.riskLevel]
                                        }}
                                    >
                                        {row.riskScore}
                                    </span>
                                    <MovementMark movement={movement} />
                                </div>
                            </button>
                        )
                    })
                )}
            </div>
        </div>
    )
}

/** How the risk moved in the last 7 days: up a level ("was High"), or by 5+ points. */
function MovementMark({ movement }: { movement: RiskMovement }) {
    const week = 'in the last 7 days'
    if (movement.kind === 'escalated') {
        return (
            <span className="rr-move is-up" title={`Moved up from ${movement.previousLevel ?? 'a lower level'} ${week}`}>
                <ArrowUpOutlined /> {movement.previousLevel ? `was ${movement.previousLevel}` : 'new'}
            </span>
        )
    }
    if (movement.kind === 'up') {
        return (
            <span className="rr-move is-up" title={`Score up ${movement.delta} points ${week}`}>
                <ArrowUpOutlined /> {movement.delta} pts
            </span>
        )
    }
    if (movement.kind === 'down') {
        return (
            <span className="rr-move is-down" title={`Score down ${-movement.delta} points ${week}`}>
                <ArrowDownOutlined /> {-movement.delta} pts
            </span>
        )
    }
    return null
}
