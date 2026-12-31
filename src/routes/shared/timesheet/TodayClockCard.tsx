import React, { useEffect, useState } from 'react'
import { Button, theme } from 'antd'
import {
    CoffeeOutlined,
    EnvironmentOutlined,
    LoadingOutlined,
    PlayCircleOutlined,
    PoweroffOutlined,
    ReloadOutlined,
    WarningOutlined
} from '@ant-design/icons'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import dayjs from 'dayjs'
import type { BranchDayHours } from '@/utils/branchOperatingHours'
import { formatMinutes } from './timesheetUtils'
import './today-clock.css'

/**
 * Today on the timesheet: a live clock, a ring that fills as the session
 * covers today's shift, one main action (clock in / clock out), the break
 * toggle, where the device is, and today's flags. Presentation only: the page
 * (ClockInPage) owns the data and every write.
 */

type Status = 'checked_out' | 'checked_in' | 'on_break'
type LocationStatus = 'idle' | 'detecting' | 'ready' | 'denied' | 'error' | 'unsupported'

export type TodayClockCardProps = {
    firstName?: string
    status: Status
    /** HH:MM:SS of the current session. */
    elapsed: string
    workedMinutes: number
    shift: BranchDayHours
    checkIn?: string | null
    checkOut?: string | null
    dayEnded: boolean
    canClockIn: boolean
    location: {
        status: LocationStatus
        label: string
        accuracy: number | null
        atCenter: boolean | null
    }
    onRefreshLocation: () => void
    breakInfo: { running: string | null; startedAt?: string; minutesToday: number }
    flags: Array<{ label: string; tone: 'warning' | 'info' | 'success' | 'error' }>
    onAction: (action: 'check_in' | 'check_out' | 'break_start' | 'break_end') => void
}

const clockMinutes = (value?: string) => {
    const [h, m] = String(value || '').split(':').map(Number)
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null
}

const greeting = (hour: number) => (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening')

const RING = 104 // radius
const CIRCUMFERENCE = 2 * Math.PI * RING

const TodayClockCard: React.FC<TodayClockCardProps> = props => {
    const { status, elapsed, workedMinutes, shift, dayEnded, canClockIn, location, breakInfo, flags } = props
    const { token } = theme.useToken()
    const reduceMotion = useReducedMotion()
    const [now, setNow] = useState(() => dayjs())
    useEffect(() => {
        const id = window.setInterval(() => setNow(dayjs()), 1000)
        return () => window.clearInterval(id)
    }, [])

    const working = status === 'checked_in' || status === 'on_break'
    const onBreak = status === 'on_break'
    const planned = shift.closed ? 0 : Math.max(0, (clockMinutes(shift.closes) ?? 0) - (clockMinutes(shift.opens) ?? 0))
    // The ring: share of today's shift covered (worked time), capped at a full turn.
    const progress = planned > 0 ? Math.min(1, workedMinutes / planned) : 0
    const overtime = planned > 0 && workedMinutes > planned
    const locationProblem = ['denied', 'error', 'unsupported'].includes(location.status)
    const locating = location.status === 'idle' || location.status === 'detecting'
    const mainDisabled = !working && (!canClockIn || dayEnded)

    const ringColour = onBreak ? token.colorWarning : overtime ? token.colorSuccess : working ? token.colorPrimary : token.colorBorder
    const statusLabel = onBreak ? 'On a break' : working ? 'Clocked in' : props.checkOut ? 'Day complete' : 'Not clocked in'
    const statusTone = onBreak ? 'warning' : working ? 'live' : props.checkOut ? 'done' : 'idle'

    const centre = working ? elapsed : now.format('HH:mm')
    const centreCaption = working
        ? onBreak ? `Break ${breakInfo.running || ''}`.trim() : `Since ${props.checkIn}`
        : props.checkOut
            ? `Worked ${formatMinutes(workedMinutes)}`
            : shift.closed ? 'No shift today' : `Shift ${shift.opens}–${shift.closes}`

    const fade = reduceMotion ? {} : { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -6 }, transition: { duration: 0.22 } }

    return (
        <section className={`today-clock is-${statusTone}`} style={{ fontFamily: token.fontFamily }} aria-label='Today'>
            <header className='today-clock-head'>
                <div>
                    <div className='today-clock-greeting'>
                        {greeting(now.hour())}{props.firstName ? `, ${props.firstName}` : ''}
                    </div>
                    <div className='today-clock-date'>{now.format('dddd, D MMMM')}</div>
                </div>
                <span className={`today-clock-status tone-${statusTone}`}>
                    <span className='today-clock-status-dot' aria-hidden='true' />
                    {statusLabel}
                </span>
            </header>

            <div className='today-clock-ring-wrap'>
                <svg className='today-clock-ring' viewBox='0 0 240 240' role='img'
                    aria-label={planned ? `${Math.round(progress * 100)}% of today's ${formatMinutes(planned)} shift` : 'No shift today'}>
                    <circle cx='120' cy='120' r={RING} className='today-clock-ring-track' />
                    <motion.circle
                        cx='120' cy='120' r={RING}
                        className='today-clock-ring-bar'
                        stroke={ringColour}
                        strokeDasharray={CIRCUMFERENCE}
                        initial={false}
                        animate={{ strokeDashoffset: CIRCUMFERENCE * (1 - progress) }}
                        transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 60, damping: 18 }}
                    />
                </svg>
                <div className='today-clock-centre'>
                    <AnimatePresence mode='wait' initial={false}>
                        <motion.div key={working ? 'session' : 'clock'} {...fade}>
                            <div className='today-clock-time'>{centre}</div>
                            <div className='today-clock-caption'>{centreCaption}</div>
                            {planned > 0 && (working || props.checkOut) && (
                                <div className={`today-clock-pct${overtime ? ' is-over' : ''}`}>
                                    {overtime ? `+${formatMinutes(workedMinutes - planned)} overtime` : `${Math.round(progress * 100)}% of shift`}
                                </div>
                            )}
                        </motion.div>
                    </AnimatePresence>
                </div>
            </div>

            <div className='today-clock-actions'>
                <motion.div className='today-clock-main' whileTap={reduceMotion || mainDisabled ? undefined : { scale: 0.97 }}>
                    <Button
                        type='primary'
                        danger={working}
                        size='large'
                        block
                        disabled={mainDisabled}
                        icon={working ? <PoweroffOutlined /> : <PlayCircleOutlined />}
                        onClick={() => props.onAction(working ? 'check_out' : 'check_in')}
                    >
                        {working ? 'Clock out' : dayEnded ? `Closed at ${shift.closes}` : 'Clock in'}
                    </Button>
                </motion.div>
                <AnimatePresence initial={false}>
                    {working && (
                        <motion.div
                            className='today-clock-break'
                            initial={reduceMotion ? false : { opacity: 0, width: 0 }}
                            animate={{ opacity: 1, width: 'auto' }}
                            exit={reduceMotion ? undefined : { opacity: 0, width: 0 }}
                        >
                            <Button
                                size='large'
                                block
                                type={onBreak ? 'primary' : 'default'}
                                icon={onBreak ? <PlayCircleOutlined /> : <CoffeeOutlined />}
                                onClick={() => props.onAction(onBreak ? 'break_end' : 'break_start')}
                            >
                                {onBreak ? 'Resume' : 'Break'}
                            </Button>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
            {!working && !dayEnded && !canClockIn && !locating && (
                <div className='today-clock-hint'>Confirm your location to clock in.</div>
            )}
            {dayEnded && (
                <div className='today-clock-hint'>Today&rsquo;s window closed at {shift.closes}. Clock in opens again tomorrow.</div>
            )}

            {(working || !dayEnded) && (
                <button
                    type='button'
                    className={`today-clock-location${locationProblem ? ' is-problem' : location.status === 'ready' ? ' is-ready' : ''}`}
                    onClick={props.onRefreshLocation}
                    aria-label={locationProblem ? 'Request location' : 'Refresh location'}
                >
                    <span className='today-clock-location-icon'>
                        {locating ? <LoadingOutlined /> : locationProblem ? <WarningOutlined /> : <EnvironmentOutlined />}
                    </span>
                    <span className='today-clock-location-text'>
                        <strong>
                            {locating ? 'Confirming location…'
                                : locationProblem ? (location.status === 'denied' ? 'Allow location to clock in' : 'Location not confirmed')
                                    : location.atCenter === true ? 'At your center'
                                        : location.atCenter === false ? 'Outside your center' : 'Location confirmed'}
                            {location.status === 'ready' && typeof location.accuracy === 'number' && location.accuracy > 150 && (
                                <em> · GPS ±{Math.round(location.accuracy)}m</em>
                            )}
                        </strong>
                        <span>
                            {locationProblem
                                ? location.status === 'denied'
                                    ? 'Allow Location in your browser, then tap here.'
                                    : 'Turn on location, move near a window, then tap here.'
                                : location.label}
                        </span>
                    </span>
                    {!locating && <ReloadOutlined className='today-clock-location-refresh' />}
                </button>
            )}

            {(flags.length > 0 || breakInfo.minutesToday > 0) && (
                <div className='today-clock-flags'>
                    {breakInfo.minutesToday > 0 && !onBreak && (
                        <span className='today-clock-flag tone-info'><CoffeeOutlined /> {formatMinutes(breakInfo.minutesToday)} on break</span>
                    )}
                    {flags.map(flag => <span key={flag.label} className={`today-clock-flag tone-${flag.tone}`}>{flag.label}</span>)}
                </div>
            )}
        </section>
    )
}

export default TodayClockCard
