import type { DepartmentRoleKey } from '@/services/departmentRoleLogic'

/**
 * ROM and M&E oversee every department, so their Calendar is the Appointments
 * workspace in calendar mode: their own appointments with every action, other
 * departments' read-only with just the outcome, plus events and tasks.
 * ROM schedules its own interventions there (it has no separate Appointments
 * page); M&E has no appointments of its own, so its calendar only watches.
 */
export const OVERSIGHT_CALENDAR_DEPARTMENTS: DepartmentRoleKey[] = ['rom', 'monitoring']

export const usesOversightCalendar = (role: string | null | undefined, departmentRole: DepartmentRoleKey | null | undefined) =>
    String(role || '').toLowerCase() === 'operations' &&
    !!departmentRole &&
    OVERSIGHT_CALENDAR_DEPARTMENTS.includes(departmentRole)

/** Only ROM runs appointments from its calendar. */
export const oversightCalendarSchedules = (departmentRole: DepartmentRoleKey | null | undefined) => departmentRole === 'rom'
