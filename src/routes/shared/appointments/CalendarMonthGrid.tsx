import React from 'react'
import { Button } from 'antd'
import { LeftOutlined, RightOutlined } from '@ant-design/icons'
import { Dayjs } from 'dayjs'

export type MonthGridEntry = {
    key: string
    /** YYYY-MM-DD */
    day: string
    label: string
    /** A qtx-tone-* name: the appointment's status, or event / task. */
    tone: string
    kind: 'appointment' | 'event' | 'task'
    /** Something here is the user's to act on. */
    needsAction?: boolean
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const SHOWN_PER_DAY = 2

/** The desktop oversight calendar: a month of days, each clickable. */
export const CalendarMonthGrid: React.FC<{
    month: Dayjs
    selectedDay: Dayjs
    today: Dayjs
    entries: MonthGridEntry[]
    onSelectDay: (day: Dayjs) => void
    onMonthChange: (month: Dayjs) => void
}> = ({ month, selectedDay, today, entries, onSelectDay, onMonthChange }) => {
    const byDay = new Map<string, MonthGridEntry[]>()
    entries.forEach(entry => {
        const list = byDay.get(entry.day)
        if (list) list.push(entry)
        else byDay.set(entry.day, [entry])
    })

    // Weeks start on Monday; show whole weeks from the 1st to the last day.
    const first = month.startOf('month')
    const gridStart = first.subtract((first.day() + 6) % 7, 'day')
    const last = month.endOf('month')
    const gridEnd = last.add((7 - ((last.day() + 6) % 7) - 1), 'day')
    const days: Dayjs[] = []
    for (let day = gridStart; !day.isAfter(gridEnd, 'day'); day = day.add(1, 'day')) days.push(day)

    return (
        <section className="ap-cal" aria-label={month.format('MMMM YYYY')}>
            <div className="ap-cal-head">
                <Button aria-label="Previous month" icon={<LeftOutlined />} onClick={() => onMonthChange(month.subtract(1, 'month'))} />
                <Button aria-label="Next month" icon={<RightOutlined />} onClick={() => onMonthChange(month.add(1, 'month'))} />
                <h2 className="ap-cal-title">{month.format('MMMM YYYY')}</h2>
                <Button onClick={() => { onMonthChange(today.startOf('month')); onSelectDay(today) }}>Today</Button>
                <div className="ap-cal-legend" aria-hidden="true">
                    <span><i className="ap-kind is-appointment" />Appointment</span>
                    <span><i className="ap-kind is-event" />Event</span>
                    <span><i className="ap-kind is-task" />Task</span>
                </div>
            </div>
            <div className="ap-cal-weekdays" aria-hidden="true">
                {WEEKDAYS.map(name => <span key={name}>{name}</span>)}
            </div>
            <div className="ap-cal-grid">
                {days.map(day => {
                    const key = day.format('YYYY-MM-DD')
                    const list = byDay.get(key) || []
                    const selected = day.isSame(selectedDay, 'day')
                    const isToday = day.isSame(today, 'day')
                    const outside = !day.isSame(month, 'month')
                    const needsAction = list.some(entry => entry.needsAction)
                    return (
                        <button
                            key={key}
                            type="button"
                            className={`ap-cal-day${selected ? ' is-selected' : ''}${outside ? ' is-outside' : ''}`}
                            aria-pressed={selected}
                            aria-label={`${day.format('dddd D MMMM')}${list.length ? `, ${list.length} ${list.length === 1 ? 'item' : 'items'}` : ''}${needsAction ? ', needs action' : ''}`}
                            onClick={() => onSelectDay(day)}
                        >
                            <span className="ap-cal-day-top">
                                <span className={`ap-cal-num${isToday ? ' is-today' : ''}`}>{day.date()}</span>
                                {needsAction && <span className="ap-cal-flag" title="Needs action" />}
                            </span>
                            {list.slice(0, SHOWN_PER_DAY).map(entry => (
                                <span key={entry.key} className={`ap-cal-chip qtx-tone-${entry.tone}`}>
                                    <i className={`ap-kind is-${entry.kind}`} aria-hidden="true" />
                                    <span className="ap-cal-chip-text">{entry.label}</span>
                                </span>
                            ))}
                            {list.length > SHOWN_PER_DAY && <span className="ap-cal-more">+{list.length - SHOWN_PER_DAY} more</span>}
                        </button>
                    )
                })}
            </div>
        </section>
    )
}

export default CalendarMonthGrid
