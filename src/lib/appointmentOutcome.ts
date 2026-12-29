/**
 * What another department's appointment came to, for the oversight calendar
 * (ROM and M&E). Oversight sees the outcome only, never the owning
 * department's follow-up work such as "Needs coverage".
 *
 * A meeting that ended with nothing closed off counts as Completed once
 * attendance has been recorded (the coverage notes may still be to come),
 * and stays Outcome pending until it has.
 */
export type AppointmentOutcome = 'upcoming' | 'completed' | 'pending' | 'missed' | 'declined' | 'cancelled'

export type AttendanceOutcome = 'attended' | 'partially_attended' | 'no_show' | 'unverified'

export const APPOINTMENT_OUTCOME_TEXT: Record<AppointmentOutcome, string> = {
    upcoming: 'Upcoming',
    completed: 'Completed',
    pending: 'Outcome pending',
    missed: 'Missed',
    declined: 'Declined',
    cancelled: 'Cancelled'
}

export const APPOINTMENT_OUTCOME_TONE: Record<AppointmentOutcome, string> = {
    upcoming: 'info',
    completed: 'success',
    pending: 'neutral',
    missed: 'danger',
    declined: 'warning',
    cancelled: 'neutral'
}

export const appointmentOutcome = (input: {
    /** The appointment's own status: scheduled, in_progress, awaiting_coverage, completed, not_held, cancelled, postponed. */
    status: string
    ended: boolean
    /** One entry per invited SME. */
    rsvps: string[]
    attendance: AttendanceOutcome[]
}): AppointmentOutcome => {
    const status = String(input.status || '').toLowerCase()
    if (status === 'cancelled' || status === 'postponed') return 'cancelled'
    if (status === 'completed') return 'completed'
    if (status === 'not_held') return 'missed'

    const rsvps = input.rsvps.map(value => String(value || '').toLowerCase())
    const everyoneDeclined = rsvps.length > 0 && rsvps.every(value => value === 'declined')
    if (!input.ended) return everyoneDeclined ? 'declined' : 'upcoming'

    const attendance = input.attendance
    if (attendance.some(value => value === 'attended' || value === 'partially_attended')) return 'completed'
    if (attendance.length > 0 && attendance.every(value => value === 'no_show')) return 'missed'
    if (everyoneDeclined) return 'declined'
    return 'pending'
}
