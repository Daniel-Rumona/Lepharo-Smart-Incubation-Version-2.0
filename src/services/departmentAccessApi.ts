import { httpsCallable } from 'firebase/functions'
import { functions } from '@/firebase'

/*
 * Working in more than one department. The server (functions/src/
 * departmentAccess.ts) decides who may give which departments; the rules
 * themselves are in functions/src/departmentAccessLogic.ts.
 */

const call = <I, O>(name: string) => (data: I) =>
    httpsCallable<I, O>(functions, name)(data).then(result => result.data)

/** Sets every department a staff member may switch into (their current one always stays). */
export const setUserDepartmentAccess = call<
    { userId: string; departmentIds: string[] },
    { departmentIds: string[]; added: string[]; removed: string[] }
>('setUserDepartmentAccess')

/** Moves the signed-in person's current department to another one on their list. */
export const switchDepartment = call<{ departmentId: string }, { departmentId: string; departmentName: string }>(
    'switchDepartment'
)

const clean = (value: unknown) => String(value ?? '').trim()

/** Every department a person may work in: their list plus the one they are in now. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const allowedDepartmentIds = (user: any) => {
    if (!user) return []
    const list = Array.isArray(user.departmentIds) ? user.departmentIds.map(clean) : []
    return Array.from(new Set([clean(user.departmentId), ...list].filter(Boolean)))
}

const roleKey = (role: unknown) => clean(role).toLowerCase().replace(/[\s_-]+/g, '')
export const isAdminRole = (role: unknown) => ['systemadmin', 'superadmin', 'admin'].includes(roleKey(role))
export const isHodRole = (role: unknown) => ['operations', 'headofdepartment', 'hod'].includes(roleKey(role))
/** Roles an HOD may pass their departments on to. */
export const isHodGrantableRole = (role: unknown) => ['coordinator', 'employee', 'receptionist'].includes(roleKey(role))

/** A readable message from a failed callable; the server's own reason when it gives one. */
export const callableErrorMessage = (error: unknown, fallback: string) => {
    const message = clean((error as any)?.message)
    const code = clean((error as any)?.code)
    // "internal" and "not-found" for the function itself mean the server side isn't reachable.
    if (!message || /^(internal|not-found|unavailable)$/i.test(message) || code.endsWith('/internal')) return fallback
    return message
}
