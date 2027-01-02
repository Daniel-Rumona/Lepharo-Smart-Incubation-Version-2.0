import React, { useEffect, useState } from 'react'
import { Button, Dropdown, Empty, Tag, Tooltip, Typography } from 'antd'
import { CommentOutlined, FileTextOutlined, MoreOutlined, WarningOutlined } from '@ant-design/icons'
import { EntityAvatar } from '@/components/workspace'
import { ratingColor, ratingLabel } from './ipm'
import { roleLine, type Person } from './people'
import './performance.css'

const { Text } = Typography

type Handlers = {
    onStep: (person: Person) => void
    onOpenCompact: (person: Person) => void
    onOpenCheckIns: (person: Person) => void
    onOpenPlan: (person: Person) => void
}

/**
 * Staff (for HR) or a manager's team: who they are, their rating and the one
 * next step. The same rows on phones and desktop; tapping the words opens the
 * next step (or the compact), and the menu holds the rest.
 */
export const PeopleList: React.FC<
    Handlers & {
        people: Person[]
        showLineManager: boolean
        nameOf: (uid?: string | null) => string | undefined
        emptyText: string
        pageSize?: number
    }
> = ({ people, showLineManager, nameOf, emptyText, pageSize = 20, onStep, onOpenCompact, onOpenCheckIns, onOpenPlan }) => {
    const [shown, setShown] = useState(pageSize)
    useEffect(() => setShown(pageSize), [people, pageSize])

    if (!people.length) {
        return <Empty className='ws-list-empty' image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />
    }

    const canOpen = (person: Person) => person.isSelf || person.canManage
    const open = (person: Person) => {
        if (person.step) return onStep(person)
        if (canOpen(person) && (person.compact || !person.isSelf)) onOpenCompact(person)
    }

    const stepLine = (person: Person) => {
        if (!person.step) {
            return person.compact ? (
                <span className='pf-step is-done'>Up to date</span>
            ) : (
                <span className='pf-step is-none'>No compact yet</span>
            )
        }
        const { text, mine, overdue } = person.step
        return (
            <span className={`pf-step${mine ? ' is-mine' : ''}${overdue ? ' is-overdue' : ''}`}>
                {mine ? 'Your step: ' : ''}
                {text}
                {overdue ? ' · overdue' : ''}
            </span>
        )
    }

    const menu = (person: Person) => {
        const selfWithoutCompact = person.isSelf && !person.compact
        return [
            {
                key: 'compact',
                icon: <FileTextOutlined />,
                label: selfWithoutCompact ? 'Compact (not started yet)' : 'Compact',
                disabled: selfWithoutCompact,
                onClick: () => onOpenCompact(person)
            },
            { key: 'checkins', icon: <CommentOutlined />, label: 'Check-ins', onClick: () => onOpenCheckIns(person) },
            ...(person.canManage || person.plans.length
                ? [{ key: 'plan', icon: <WarningOutlined />, label: 'Enhancement plan', onClick: () => onOpenPlan(person) }]
                : [])
        ]
    }

    return (
        <div className='pf-people'>
            <div className='ws-rows pf-rows'>
                {people.slice(0, shown).map(person => {
                    const meta = [
                        roleLine(person),
                        person.department,
                        showLineManager
                            ? person.lineManagerId
                                ? `Reports to ${nameOf(person.lineManagerId) || 'unknown'}`
                                : 'No line manager'
                            : null
                    ]
                        .filter(Boolean)
                        .join(' · ')
                    return (
                        <div key={person.id} className='ws-row is-static pf-row'>
                            <button type='button' className='pf-row-open' onClick={() => open(person)} disabled={!canOpen(person)}>
                                <EntityAvatar name={person.name || person.email || '?'} photo={person.photoUrl} size={40} />
                                <span className='ws-row-main'>
                                    <span className='ws-row-name'>
                                        {person.name || person.email || '—'}
                                        {person.isSelf ? <Tag color='purple' className='pf-you'>You</Tag> : null}
                                    </span>
                                    {meta ? <span className='ws-row-meta'>{meta}</span> : null}
                                    {stepLine(person)}
                                </span>
                            </button>
                            <div className='pf-row-side'>
                                {person.score !== null ? (
                                    <Tooltip title={ratingLabel(person.score)}>
                                        <Tag color={ratingColor(person.score)} className='pf-score'>
                                            {person.score.toFixed(2)}
                                        </Tag>
                                    </Tooltip>
                                ) : (
                                    <Text type='secondary' className='pf-unrated'>
                                        Not rated
                                    </Text>
                                )}
                                {canOpen(person) ? (
                                    <Dropdown trigger={['click']} menu={{ items: menu(person) }} placement='bottomRight'>
                                        <Button type='text' icon={<MoreOutlined />} aria-label={`More for ${person.name || 'this person'}`} />
                                    </Dropdown>
                                ) : null}
                            </div>
                        </div>
                    )
                })}
            </div>
            {people.length > shown ? (
                <Button block className='pf-more' onClick={() => setShown(n => n + pageSize)}>
                    {`Show more (${people.length - shown})`}
                </Button>
            ) : null}
        </div>
    )
}
